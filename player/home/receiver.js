// 公開画面では Excel 操作を始めたときだけライブラリを読み込む。
let excelLoading;
function loadExcel() {
  if (window.XLSX) return Promise.resolve();
  if (!excelLoading) {
    excelLoading = new Promise((resolve, reject) => {
      const script = el("script");
      script.src = "../vendor/xlsx-0.20.3.min.js";
      script.onload = () => (window.XLSX ? resolve() : script.onerror());
      script.onerror = () => {
        excelLoading = null;
        script.remove();
        reject(Error("Excel機能を読み込めません。通信環境を確認して再度お試しください。"));
      };
      document.head.append(script);
    });
  }
  return excelLoading;
}

"use strict";
async function receive(resource) {
  const res = await fetch(homeLink.url(resource), { cache: "no-store", signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw Error("PCに接続できません。");
  return res.json();
}
function updateSharedTabs(saved) {
  const old = new Map(customTabs.map((t) => [t.id, t]));
  customTabs = (saved || []).map((data) => {
    const next = unpackTab(data);
    // Keep the identity of each occurrence, including duplicate entries.
    const entries = new Map();
    for (const e of old.get(next.id)?.entries || []) {
      if (!entries.has(e.ref)) entries.set(e.ref, []);
      entries.get(e.ref).push(e);
    }
    next.entries = next.entries.map((e) => {
      const before = entries.get(e.ref)?.shift();
      if (!before) return e;
      before.originalIndex = e.originalIndex;
      return before;
    });
    return next;
  });
}
async function loadSharedLibrary() {
  try {
    const state = await receive("library.json");
    const data = state.Data;
    const rows = checkVideos(normalizeRows(data.Songs || []));
    const rank = new Map((data.All || []).map((k, i) => [k, i]));
    rows.sort((a, b) => (rank.get(key(a)) ?? rank.size) - (rank.get(key(b)) ?? rank.size));
    catalog = songs = rows;
    localMedia.setFiles(state.Files);
    indexSongs();
    updateSharedTabs(data.Tabs);
    orders.all = { column: "", direction: 1 };
    delete manualOrders.all;
    $("status").textContent = "";
  } catch (e) {
    $("status").textContent = homeLink
      ? "PCに接続できません。同じWi-Fiでローカルネットワークへのアクセスを許可し、最新のQRコードから開き直してください。接続できない場合はPCでローカル版を選び、接続設定を保存してください。"
      : "PCの配信設定で「GitHub版」を選び、接続設定を保存してから、QRコードまたは「GitHub版を開く」で接続してください。";
  }
}
$("export").onclick = async () => {
  if (!songs.length) return notify("出力する曲がありません。");
  $("export").disabled = true;
  try {
    await loadExcel();
    writeSongSheet(
      songs.map((r) => ({ ...r, 登録元: "共有曲" })),
      "game-song-player.xlsx",
    );
  } catch (e) {
    notify("Excel出力に失敗しました。" + e.message);
  } finally {
    $("export").disabled = false;
  }
};

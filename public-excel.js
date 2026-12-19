// 公開画面では Excel 操作を始めたときだけライブラリを読み込む。
let excelLoading;
function loadExcel() {
  if (window.XLSX) return Promise.resolve();
  if (!excelLoading) {
    excelLoading = new Promise((resolve, reject) => {
      const script = el("script");
      script.src = "vendor/xlsx-0.20.3.min.js";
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

function ensurePersonalData() {
  if (personalBlocked || changesBlocked)
    throw Error("個人データを読み込めません。保存設定を確認してください。");
  checkChangesStorage();
  const saved = validatePersonalList(JSON.parse(localStorage.getItem(personalStorage) || "[]"));
  if (JSON.stringify(saved) !== JSON.stringify(personalSongs))
    throw Error("別の画面で個人曲が更新されました。再読み込みしてください。");
}

$("export").onclick = async () => {
  $("export").disabled = true;
  try {
    await loadExcel();
    ensurePersonalData();
    const rows = [
      ...publicSongs.map((r) => ({ ...r, 登録元: "公開曲", 公開: "" })),
      ...personalSongs.map((r) => ({ ...r, 登録元: "個人追加曲", 公開: "非公式" })),
    ];
    if (!rows.length) return notify("出力できる公開曲・個人追加曲がありません");
    writeSongSheet(rows, [...cols, "公開", "登録元"], "game-song-player.xlsx");
    notify(`公開曲 ${publicSongs.length}曲・個人追加曲 ${personalSongs.length}曲を出力しました`);
  } catch (e) {
    notify("Excel出力に失敗しました。" + e.message);
  } finally {
    $("export").disabled = false;
  }
};

// ID が空の行を同じファイルから再入力しても同じ曲を増やさない。
function importIdentity(r) {
  return JSON.stringify([legacyKey(r), vid(r.動画URL), seconds(r.開始秒) ?? 0, seconds(r.終了秒)]);
}
function planPersonalImport({ headers, rows, fieldsAt, dateAt, firstRow }) {
  for (const name of ["曲名", "動画URL"]) {
    if (!headers.includes(name) && !headers.includes("曲ID"))
      throw Error(`1行目に「${name}」の見出しが必要です。`);
  }
  const personal = new Map(personalSongs.map((r) => [key(r), r]));
  const match = sheetLookup(personalSongs);
  const protectedKeys = new Set([...catalog, ...publicSongs].map(key));
  for (const [id, change] of publicChanges) {
    const r = originals.get(id);
    if (r) protectedKeys.add(key({ ...r, ...change.fields }));
  }
  const identities = new Set([...catalog, ...personalSongs].map(importIdentity));
  const seen = new Set();
  const added = [],
    updated = [];
  let skipped = 0;
  const origin = headers.indexOf("登録元");
  for (const [index, row] of rows.entries()) {
    if (!row.some((x) => String(x).trim())) continue;
    const fields = fieldsAt(row);
    const id = songId(fields);
    if (String(row[origin] ?? "").trim() === "公開曲" || fields.動画URL === "") {
      skipped++;
      continue;
    }
    try {
      const old = match(fields);
      const ref = key(old ?? fields);
      if (protectedKeys.has(ref) || !(fields.動画URL ?? old?.動画URL)) {
        skipped++;
        continue;
      }
      if (id && seen.has(ref))
        throw Error("ファイル内で曲IDと動画の組み合わせが重複しています（" + id + "）");
      if (id) seen.add(ref);
      if (fields.発売日) fields.発売日 = dateAt(index, fields.発売日);
      const song = validatePersonal({ ...old, ...fields, 曲ID: id || newPersonalId() });
      const identity = importIdentity(song);
      if ((!id && identities.has(identity)) || (old && cols.every((c) => song[c] === old[c]))) {
        skipped++;
        continue;
      }
      identities.add(identity);
      personal.set(key(song), song);
      (old ? updated : added).push(song);
    } catch (e) {
      throw Error(`${firstRow + index}行目　${e.message}`);
    }
  }
  return { songs: [...personal.values()], added, updated, skipped };
}

const importDialog = $("importDialog");
let pendingImport = null;
function clearImport() {
  pendingImport = null;
  $("import").disabled = true;
  $("importError").textContent = "";
  $("importPreview").replaceChildren();
}
$("openImport").onclick = () => {
  clearImport();
  $("file").value = "";
  importDialog.showModal();
};
$("cancelImport").onclick = () => importDialog.close();
importDialog.addEventListener("close", clearImport);
$("file").onchange = async () => {
  clearImport();
  const file = $("file").files[0];
  if (!file) return;
  const stillSelected = () => importDialog.open && $("file").files[0] === file;
  const preview = $("importPreview");
  preview.textContent = "内容を確認しています…";
  try {
    await loadExcel();
    const sheet = await readSongSheet(file);
    if (!stillSelected()) return;
    ensurePersonalData();
    const plan = planPersonalImport(sheet);
    const { added, updated, skipped } = plan;
    preview.textContent = `追加 ${added.length}曲　更新 ${updated.length}曲　スキップ ${skipped}曲`;
    if (!added.length && !updated.length) {
      preview.append(el("p", "追加・更新する曲がありません。"));
      return;
    }
    if (updated.length) {
      const detail = el("details");
      detail.append(el("summary", "更新する個人曲を確認"));
      for (const r of updated) detail.append(el("div", songId(r) + "　" + r.曲名));
      preview.append(detail);
    }
    pendingImport = plan;
    $("import").disabled = false;
  } catch (e) {
    if (!stillSelected()) return;
    preview.replaceChildren();
    $("importError").textContent = e.message;
  }
};
$("import").onclick = () => {
  if (!pendingImport) return;
  try {
    ensurePersonalData();
    const { songs, added, updated } = pendingImport;
    if (!personalCommit(songs))
      throw Error("保存できません。ブラウザの空き容量と保存設定を確認してください。");
    importDialog.close();
    resetLibrary();
    notify(`個人追加曲を保存しました　追加 ${added.length}曲・更新 ${updated.length}曲`);
  } catch (e) {
    $("importError").textContent = e.message;
  }
};

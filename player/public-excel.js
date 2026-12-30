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

$("export").onclick = async () => {
  $("export").disabled = true;
  try {
    await loadExcel();
    ensurePersonalData();
    const rows = [
      ...publicSongs.map((r) => ({ ...r, 登録元: "公開曲" })),
      ...personalSongs.map((r) => ({ ...r, 登録元: "個人追加曲" })),
    ];
    if (!rows.length) return notify("出力できる公開曲・個人追加曲がありません");
    writeSongSheet(rows, "game-song-player.xlsx");
    notify(`公開曲 ${publicSongs.length}曲・個人追加曲 ${personalSongs.length}曲を出力しました`);
  } catch (e) {
    notify("Excel出力に失敗しました。" + e.message);
  } finally {
    $("export").disabled = false;
  }
};

function planPersonalImport({ headers, rows, fieldsAt, dateAt, firstRow }, mp3) {
  const personal = new Map(personalSongs.map((r) => [key(r), r]));
  const protectedKeys = publicVideoIds();
  const added = [],
    updated = [];
  let skipped = 0, blank = 0;
  const ids = new Set();
  const origin = headers.indexOf("登録元");
  for (const [index, row] of rows.entries()) {
    if (!row.some((x) => String(x).trim())) continue;
    const fields = fieldsAt(row);
    if (!fields.動画URL) blank++;
    if (String(row[origin] ?? "").trim() === "公開曲" || fields.動画URL === "") {
      skipped++;
      continue;
    }
    try {
      const ref = key(fields);
      if (protectedKeys.has(ref)) {
        skipped++;
        continue;
      }
      ids.add(ref);
      const old = personal.get(ref);
      if (fields.発売日) fields.発売日 = dateAt(index, fields.発売日);
      mp3.fill(fields, old);
      const song = validatePersonal({ ...old, ...fields });
      if (old && songColumns.every((c) => song[c] === old[c])) {
        skipped++;
        continue;
      }
      personal.set(key(song), song);
      (old ? updated : added).push(song);
    } catch (e) {
      throw Error(`${firstRow + index}行目　${e.message}`);
    }
  }
  return { songs: [...personal.values()], added, updated, skipped, ids, blank };
}

const importDialog = $("importDialog");
let pendingImport = null,
  previewVersion = 0;
function clearImport() {
  previewVersion++;
  pendingImport = null;
  $("fullImport").disabled = $("import").disabled = true;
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
  const version = previewVersion;
  const stillSelected = () => version === previewVersion && importDialog.open && $("file").files[0] === file;
  const preview = $("importPreview");
  preview.textContent = "内容を確認しています…";
  try {
    await loadExcel();
    const sheet = await readSongSheet(file);
    if (!stillSelected()) return;
    ensurePersonalData();
    const mp3 = await prepareMp3Import(sheet, personalSongs, stillSelected);
    if (!stillSelected()) return;
    ensurePersonalData();
    const plan = planPersonalImport(sheet, mp3);
    const { added, updated, skipped } = plan;
    preview.textContent =
      `追加 ${added.length}曲　更新 ${updated.length}曲　スキップ ${skipped}曲` + mp3.summary;
    pendingImport = { ...plan, mp3, before: personalSongs };
    $("fullImport").disabled = !plan.ids.size;
    if (!added.length && !updated.length) {
      preview.append(el("p", "追加・更新する曲がありません。"));
      return;
    }
    if (updated.length) {
      const detail = el("details");
      detail.append(el("summary", "更新する個人曲を確認"));
      for (const r of updated) detail.append(el("div", r.曲名 + "　" + r.動画URL));
      preview.append(detail);
    }
    $("import").disabled = false;
  } catch (e) {
    if (!stillSelected()) return;
    preview.replaceChildren();
    $("importError").textContent = e.message;
  }
};
installFullUpdate(async full => {
  if (!pendingImport) return;
  try {
    ensurePersonalData();
    const plan = pendingImport;
    let { songs, added, updated, mp3, ids, blank, before } = plan;
    if (before !== personalSongs) throw Error("個人曲が変更されました。ファイルを選び直してください。");
    let deleted = 0;
    if (full) {
      const kept = await fullUpdateRows(before, songs, ids, added.length, updated.length, blank);
      if (!kept || plan !== pendingImport || !importDialog.open) return;
      deleted = songs.length - kept.length;
      const old = new Map(before.map(r => [key(r), r]));
      songs = kept.map(r => {
        const fields = { ...r };
        keepPlaybackTimes(fields, old.get(key(r)));
        return validatePersonal(fields);
      });
    }
    if (!personalCommit(songs))
      throw Error("保存できません。ブラウザの空き容量と保存設定を確認してください。");
    importDialog.close();
    resetLibrary();
    const message = `個人追加曲を保存しました　追加 ${added.length}曲・更新 ${updated.length}曲`;
    const summary = message + (full ? "・削除 " + deleted + "曲" : "");
    const isLocal = (r) => localVideoId(r.動画URL);
    if (added.some(isLocal) || updated.some(isLocal)) void mp3.rescan(summary + mp3.summary);
    else notify(summary);
  } catch (e) {
    $("importError").textContent = e.message;
  }
});

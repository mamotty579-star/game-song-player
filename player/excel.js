const aliases = {
  ...Object.fromEntries(Object.entries(mediaTools.gsp).flatMap(([name,code]) =>
    [[code,name],[code.slice(5),name]])),
  URL: "動画URL",
  ブランドカナ: "ブランド名カナ",
  ゲームタイトルカナ: "ゲーム名カナ",
  歌手カナ: "歌手名カナ",
  ブランド: "ブランド名",
  ゲームタイトル: "ゲーム名",
  歌手: "歌手名",
  作詞: "作詞者",
  作曲: "作曲者",
};
async function readWorkbook(file) {
  const buffer = await file.arrayBuffer();
  if (!/\.csv$/i.test(file.name)) return XLSX.read(buffer, { type: "array" });
  let csv;
  try {
    csv = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    csv = new TextDecoder("shift_jis", { fatal: true }).decode(buffer);
  }
  return XLSX.read(csv, { type: "string", raw: true });
}

// 管理画面と公開画面で、見出しの別名と Excel 日付の解釈を揃える。
async function readSongSheet(file) {
  const workbook = await readWorkbook(file);
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.["!ref"]) throw Error("先頭シートにデータがありません");
  const first = XLSX.utils.decode_range(sheet["!ref"]).s;
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false });
  const headers = (rows.shift() || []).map((value) => {
    const raw = currentColumn(String(value).trim());
    const name = /^(TXXX:)?GSP_/i.test(raw) ? raw.toUpperCase() : raw;
    return Object.hasOwn(aliases, name) ? aliases[name] : name;
  });
  for (const name of [...songColumns, "登録元"]) {
    if (headers.indexOf(name) !== headers.lastIndexOf(name))
      throw Error(`「${name}」の列が重複しています。`);
  }
  // 見出しのある列は空のセルも取り込む。ファイルにない列は更新しない。
  const columns = headers.map((name, index) => [name, index]).filter(([name]) => songColumns.includes(name));
  function fieldsAt(row) {
    const fields = Object.fromEntries(columns.map(([name, i]) => [name, String(row[i] ?? "").trim()]));
    if (localVideoId(fields.動画URL)) fields.動画URL = localVideoId(fields.動画URL);
    return fields;
  }
  function dateAt(index, value) {
    const cell =
      sheet[XLSX.utils.encode_cell({ r: first.r + index + 1, c: first.c + headers.indexOf("発売日") })];
    return normalizeDate(
      cell?.t === "n" && !/^[1-9]\d{3}$/.test(value) ? cell.v : value,
      !!workbook.Workbook?.WBProps?.date1904,
    );
  }
  if (!headers.includes("動画URL")) throw Error("「動画URL」の見出しが必要です。");
  const firstRow = first.r + 2;
  const seen = new Map();
  for (const [index, row] of rows.entries()) {
    const id = mediaId(String(row[headers.indexOf("動画URL")] ?? "").trim());
    if (!id) continue;
    if (seen.has(id))
      throw Error(
        seen.get(id) +
          "行目と" +
          (firstRow + index) +
          "行目で動画または音声が重複しています（" +
          id +
          "）。",
      );
    seen.set(id, firstRow + index);
  }
  return { headers, rows, fieldsAt, dateAt, firstRow };
}

if (localMedia.tagsForImport && $("importDialog")) {
  const help = el("details");
  help.append(
    el("summary", "MP3の空欄はタグから自動補完します"),
    el("p", "動画・音声フォルダ設定の「MP3一覧をExcel出力」で入力用の表を作れます。動画URLの例は #Key/曲.mp3 です。従来の #00005 も使えます。"),
    action("MP3タグの割り当て", mediaTools.mapping),
    el(
      "p",
      "Excelの入力値が優先されます。既存曲では列を省くと元の値を保持します。IDが重複する場合やタグを読めない場合、空欄はそのまま取り込みます。",
    ),
  );
  $("importDialog").querySelector("h2")?.after(help);
}

// 列を省いた既存曲の更新では、その項目の保存値を維持する。
// 新規曲なら列がない項目も補える。必須チェックは補完後に行う。
async function prepareMp3Import(sheet, existing, active) {
  const ids = new Set();
  const mapping = mediaTools.currentMapping();
  const known = new Set(existing.map(key));
  const origin = sheet.headers.indexOf("登録元");
  for (const row of sheet.rows) {
    if (!management && String(row[origin] ?? "").trim() === "公開曲") continue;
    const fields = sheet.fieldsAt(row);
    const id = localVideoId(fields.動画URL);
    if (!id) continue;
    const fresh = !known.has(id);
    if (Object.keys(mapping).some((c) => fields[c] === "" || (fresh && fields[c] == null))) ids.add(id);
  }
  const result = localMedia.tagsForImport
    ? await localMedia.tagsForImport(ids, active, mapping)
    : { tags: new Map() };
  let tracks = 0,
    cells = 0;
  function fill(fields, old) {
    const tags = result.tags.get(fields.動画URL);
    if (!tags) return;
    const before = cells;
    for (const [name, value] of Object.entries(tags)) {
      if (fields[name] || (old && !Object.hasOwn(fields, name))) continue;
      fields[name] = value;
      cells++;
    }
    if (cells !== before) tracks++;
  }
  return {
    fill,
    get summary() {
      return tracks ? "　MP3タグで補完 " + tracks + "曲・" + cells + "項目" : "";
    },
    rescan(message) {
      return localMedia.rescanAfterImport(message, result);
    },
  };
}

function writeSongSheet(songs, filename, leading = []) {
  const headers = [...new Set([...leading, ...songColumns])];
  if (!management) headers.push("登録元");
  headers.push("評価");
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    headers,
    ...songs.map((song) => headers.map((column) => column === "評価" ? (libraryTools.score(song) || "") : (song[column] ?? ""))),
  ]);
  const widths = {
    曲名: 34,
    ゲーム名: 34,
    歌手名: 24,
    作詞者: 24,
    作曲者: 24,
    ブランド名: 22,
    ファイル名: 44,
    フォルダ名: 38,
    ファイルID: 40,
    動画URL: 44,
    発売日: 15,
  };
  sheet["!cols"] = headers.map((name) => ({ wch: widths[name] || 16 }));
  sheet["!autofilter"] = { ref: sheet["!ref"] };
  XLSX.utils.book_append_sheet(workbook, sheet, "楽曲");
  XLSX.writeFile(workbook, filename);
}

function installFullUpdate(run) {
  const normal = $("import");
  const full = btn("全更新", () => run(true));
  full.id = "fullImport";
  full.type = "button";
  full.disabled = normal.disabled;
  normal.after(full);
  normal.onclick = () => run(false);
  $("importError").before(el("p", "全更新では先頭シートにない曲を" +
    (management ? "下書き" : "個人追加曲") + "から削除します。実行前に削除対象を確認できます。"));
}
async function fullUpdateRows(before, next, ids, added, updated, blank) {
  const kept = next.filter(r => ids.has(key(r)));
  if (!kept.length) throw Error("先頭シートに取り込める曲がないため、全更新を中止しました。");
  const removed = before.filter(r => !ids.has(key(r)));
  const d = modal("全更新の確認");
  d.id = "fullUpdateReview";
  d.append(el("p", "追加 " + added + "曲　更新 " + updated + "曲　削除 " + removed.length + "曲"),
    el("p", (management ? "下書き" : "個人追加曲") + "は全更新後に " + kept.length + "曲になります。"));
  if (blank) d.append(el("p", "URLが空欄の " + blank + "行は照合できません。削除対象を確認してください。"));
  if (removed.length) {
    const list = div("fullUpdateList");
    list.style.cssText = "max-height:32vh;overflow:auto;overflow-wrap:anywhere";
    list.append(el("strong", "削除する曲"));
    for (const r of removed) list.append(el("p", r.曲名 + "　" + r.動画URL));
    d.append(list);
  }
  d.append(el("p", "元ファイル、再生履歴、評価、公式チャンネル登録は残ります。開始秒・終了秒は空欄なら現在の値を維持します。"));
  const ok = btn(removed.length ? removed.length + "曲を削除して全更新" : "全更新を実行", () => d.close("apply"));
  ok.className = "primary";
  const cancel = btn("戻る", () => d.close());
  d.append(div("row", cancel, ok));
  cancel.focus();
  return new Promise(resolve => d.addEventListener("close", () =>
    resolve(d.returnValue === "apply" ? kept : null), { once: true }));
}
function keepPlaybackTimes(fields, old) {
  if (old) for (const c of ["開始秒", "終了秒"]) if (!fields[c]) fields[c] = old[c] ?? "";
}

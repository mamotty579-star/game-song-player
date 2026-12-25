const aliases = {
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
    const name = currentColumn(String(value).trim());
    return Object.hasOwn(aliases, name) ? aliases[name] : name;
  });
  // 新しい見出しを優先する。旧ファイルだけ「公開」を「再生」として扱う。
  const playHeader = headers.includes("再生") ? "再生" : "公開";
  if (playHeader === "公開") {
    headers.forEach((name, i) => {
      if (name === "公開") headers[i] = "再生";
    });
  }
  for (const name of [...songColumns, "再生", "登録元"]) {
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
  const playColumn = headers.indexOf("再生");
  const skipRow = (row) => playColumn >= 0 && String(row[playColumn] ?? "").trim() !== "";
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
  return { headers, rows, fieldsAt, dateAt, skipRow, playHeader, firstRow };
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
    if (sheet.skipRow(row) || (!management && String(row[origin] ?? "").trim() === "公開曲")) continue;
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

// 「再生」は入力時の判定専用。出力時は空欄にして、同じファイルを再入力できるようにする。
function writeSongSheet(songs, filename) {
  const headers = [...songColumns.filter((c) => !videoColumns.includes(c)), "再生", ...videoColumns];
  if (!management) headers.push("登録元");
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    headers,
    ...songs.map((song) => headers.map((column) => (column === "再生" ? "" : (song[column] ?? "")))),
  ]);
  const widths = {
    曲名: 34,
    ゲーム名: 34,
    歌手名: 24,
    作詞者: 24,
    作曲者: 24,
    ブランド名: 22,
    動画URL: 44,
    発売日: 15,
  };
  sheet["!cols"] = headers.map((name) => ({ wch: widths[name] || 16 }));
  sheet["!autofilter"] = { ref: sheet["!ref"] };
  XLSX.utils.book_append_sheet(workbook, sheet, "楽曲");
  XLSX.writeFile(workbook, filename);
}

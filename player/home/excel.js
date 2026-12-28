const aliases = {
  URL: "動画URL",
  ブランドカナ: "ブランド名カナ",
  ゲームタイトルカナ: "ゲーム名カナ",
  歌手カナ: "歌手名カナ",
  ブランド: "ブランド名",
  ゲームタイトル: "ゲーム名",
  歌手: "歌手名",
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
  for (const name of [...cols, "登録元"]) {
    if (headers.indexOf(name) !== headers.lastIndexOf(name))
      throw Error(`「${name}」の列が重複しています。`);
  }
  // 見出しのある列は空のセルも取り込む。ファイルにない列は更新しない。
  const columns = headers.map((name, index) => [name, index]).filter(([name]) => cols.includes(name));
  function fieldsAt(row) {
    return Object.fromEntries(columns.map(([name, i]) => [name, String(row[i] ?? "").trim()]));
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
        seen.get(id) + "行目と" + (firstRow + index) + "行目で動画または音声が重複しています（" + id + "）。",
      );
    seen.set(id, firstRow + index);
  }
  return { headers, rows, fieldsAt, dateAt, firstRow };
}

function writeSongSheet(songs, filename) {
  const headers = [...cols];
  if (!management) headers.push("登録元");
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    headers,
    ...songs.map((song) => headers.map((column) => song[column] ?? "")),
  ]);
  const widths = {
    曲名: 34,
    ゲーム名: 34,
    歌手名: 24,
    ブランド名: 22,
    動画URL: 44,
    発売日: 15,
  };
  sheet["!cols"] = headers.map((name) => ({ wch: widths[name] || 16 }));
  sheet["!autofilter"] = { ref: sheet["!ref"] };
  XLSX.utils.book_append_sheet(workbook, sheet, "楽曲");
  XLSX.writeFile(workbook, filename);
}

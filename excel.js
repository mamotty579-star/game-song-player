const aliases = {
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
    const name = String(value).trim();
    return Object.hasOwn(aliases, name) ? aliases[name] : name;
  });
  // 新しい見出しを優先する。旧ファイルだけ「公開」を「再生」として扱う。
  const playHeader = headers.includes("再生") ? "再生" : "公開";
  if (playHeader === "公開") {
    headers.forEach((name, i) => {
      if (name === "公開") headers[i] = "再生";
    });
  }
  for (const name of [...cols, "再生", "登録元"]) {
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
  const playColumn = headers.indexOf("再生");
  const skipRow = (row) => playColumn >= 0 && String(row[playColumn] ?? "").trim() !== "";
  return { headers, rows, fieldsAt, dateAt, skipRow, playHeader, firstRow: first.r + 2 };
}

// 動画URLを省いた差分ファイルは、曲IDだけで一意に決まる場合に限って受け付ける。
function sheetLookup(rows) {
  const exact = new Map(),
    byId = new Map();
  for (const r of rows) {
    uniqueEntry(exact, key(r), r);
    uniqueEntry(byId, songId(r), r);
  }
  return (fields) => {
    const id = songId(fields);
    if (!id) return;
    const old = fields.動画URL ? exact.get(key(fields)) : byId.get(id);
    if (old === null) throw Error("曲ID " + id + " に複数の曲があります。動画URLを確認してください");
    return old;
  };
}

// 「再生」は入力時の判定専用。出力時は空欄にして、同じファイルを再入力できるようにする。
function writeSongSheet(songs, filename) {
  const headers = [...cols.filter((c) => !videoColumns.includes(c)), "再生", ...videoColumns];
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
    ブランド名: 22,
    動画URL: 44,
    曲ID: 28,
    発売日: 15,
  };
  sheet["!cols"] = headers.map((name) => ({ wch: widths[name] || 16 }));
  sheet["!autofilter"] = { ref: sheet["!ref"] };
  XLSX.utils.book_append_sheet(workbook, sheet, "楽曲");
  XLSX.writeFile(workbook, filename);
}

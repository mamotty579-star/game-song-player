const creditColumns = ["作詞者", "作曲者"];
const videoColumns = ["公式区分", "映像種別"];
const extraColumns = ["流通", "年齢", "媒体", "関係ブランド", ...videoColumns];
// 旧ファイルと保存済みの編集内容を読み込む際に列名だけを移行する。
const oldBrandColumn = "関連ブランド";
const currentColumn = (name) => (name === oldBrandColumn ? "関係ブランド" : name);
function migrateBrandColumn(row) {
  if (!Object.hasOwn(row, oldBrandColumn)) return row;
  const { [oldBrandColumn]: value, ...fields } = row;
  if (!Object.hasOwn(fields, "関係ブランド")) fields.関係ブランド = value;
  return fields;
}
const $ = (x) => document.getElementById(x),
  songColumns = [
    "発売日",
    "ブランド名",
    "ブランド名カナ",
    "ゲーム名",
    "ゲーム名カナ",
    "曲名",
    "曲名カナ",
    "歌手名",
    "歌手名カナ",
    ...creditColumns,
    "動画URL",
    "開始秒",
    "終了秒",
    "楽曲区分",
    "タグ",
    ...extraColumns,
  ];
// GameSongHome 2.5.0 以前の拡張機能は cols のみ読み取る。未対応の列を送ると同期全体が失敗する。
const cols = songColumns.filter((c) => !creditColumns.includes(c));
let songs = [],
  current = null,
  player,
  ready = false,
  active = false;
const norm = (x) =>
    String(x ?? "")
      .normalize("NFKC")
      .trim()
      .toLowerCase(),
  legacyKey = (r) => ["ブランド名", "ゲーム名", "曲名", "歌手名"].map((c) => norm(r[c])).join("\u001f");
// 通常URL・短縮URL・開始位置の違いを吸収する。動画IDの大文字小文字は区別する。
function localVideoId(value) {
  const raw = String(value ?? "").trim().replace(/\\/g, "/");
  if (/^#\d+$/.test(raw)) return raw;
  const path = raw.replace(/^#/, "");
  if (!/\.mp3$/i.test(path) || /[:*?"<>|\x00-\x1f]/.test(path)) return null;
  if (path.split("/").some((s) => !s || s.startsWith(".") || /[ .]$/.test(s))) return null;
  return "#" + path;
}
function isPathMp3(value) {
  return /\.mp3$/i.test(localVideoId(value) || "");
}
function driveId(value) {
  const id=String(value??"").trim();
  return typeof drive!=="undefined" && /^gdrive:[\w-]{8,200}$/.test(id) ? id : null;
}
function mediaId(value) {
  return driveId(value) || localVideoId(value) || vid(value);
}
function validPersonalVideo(value) {
  return localVideoId(value) || (/^https:\/\//i.test(value) && vid(value));
}
function key(r) {
  const demo = demoSongs.indexOf(r);
  return demo >= 0 ? "id:demo-" + demo : mediaId(r.動画URL);
}
const duplicateVideo = "同じ動画または音声がすでに登録されています。";
// 旧版の「任意の接頭辞-動画ID」を末尾から読む。動画ID内のハイフンも保持する。
function videoRef(ref) {
  if (driveId(ref) || typeof ref !== "string" || ref.includes("\u001f")) return ref;
  return ref.match(/^.+-([\w-]{11})$/)?.[1] ?? ref;
}
const oldRefs = new Map();
function rememberRefs(rows, map = oldRefs) {
  for (const r of rows) {
    const old = String(r?.曲ID ?? "").trim();
    const id = vid(r?.動画URL);
    if (old && id && (!map.has(old) || map.get(old) !== id)) uniqueEntry(map, old, id);
  }
}
function checkVideos(rows, reserved = new Set()) {
  const seen = new Set(reserved);
  for (const [i, r] of rows.entries()) {
    const id = key(r);
    if (!id) throw Error(i + 1 + "曲目の動画URLまたは動画・音声ファイルのIDを確認してください。");
    if (seen.has(id)) throw Error(i + 1 + "曲目の動画または音声が重複しています（" + id + "）。");
    seen.add(id);
  }
  return rows;
}
// 大きな曲一覧だけ圧縮する。保存は従来通り1キーの置き換えで、失敗しても元の一覧を残す。
// バックアップ・Chrome連携には展開後の通常の曲データを渡す。
function encodeSongRows(rows) {
  const json = JSON.stringify(rows);
  if (json.length < 512 * 1024) return json;
  const bytes = songCompression.zlibSync(new TextEncoder().encode(json), { level: 3 });
  let binary = "";
  for (let i = 0; i < bytes.length; i += 16384)
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  const packed = "z1:" + btoa(binary);
  return packed.length < json.length ? packed : json;
}
function decodeSongRows(raw) {
  if (!raw?.startsWith("z1:")) return JSON.parse(raw ?? "[]");
  const binary = atob(raw.slice(3));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(songCompression.unzlibSync(bytes)));
}
// 保存済みデータの移行時だけ、重複やURL不明の行を別に保管する。
function migrateStored(name, raw, rows, reserved = new Set()) {
  const archive = name + ".videoConflicts";
  const seen = new Set(reserved);
  const kept = [],
    skipped = [];
  for (const row of rows) {
    const id = key(row);
    if (!id || seen.has(id)) skipped.push(row);
    else {
      seen.add(id);
      kept.push(row);
    }
  }
  const previous = localStorage.getItem(archive);
  const conflicts = JSON.parse(previous || "[]")
    .map(migrateBrandColumn)
    .concat(skipped);
  const next = encodeSongRows(kept);
  if (raw !== null && next !== raw) {
    if (localStorage.getItem(name) !== raw) throw Error("別の画面でデータが変更されました。");
    if (skipped.length) localStorage.setItem(archive, JSON.stringify(conflicts));
    try {
      localStorage.setItem(name, next);
    } catch (error) {
      if (skipped.length) {
        if (previous === null) localStorage.removeItem(archive);
        else localStorage.setItem(archive, previous);
      }
      throw error;
    }
  }
  if (conflicts.length) {
    const label = "動画の重複・URL不明で保留した曲 " + conflicts.length + "件";
    const exportRows = btn("保留した曲をExcel出力", async () => {
      try {
        if (!management) await loadExcel();
        writeSongSheet(conflicts, "video-conflicts.xlsx");
      } catch (error) {
        alert(error.message);
      }
    });
    $("data").append(
      el("p", label + "。URLを確認し、必要な曲を修正して取り込んでください。"),
      exportRows,
    );
    if (skipped.length) notify(label + "。「データ管理」から保存できます。");
  }
  return { rows: kept, raw: raw === null ? null : next };
}
const lookup = new Map();
const aliasesByKey = new Map();
function uniqueEntry(map, name, value) {
  map.set(name, map.has(name) ? null : value);
}
function migrateKey(k) {
  const ref = videoRef(k);
  if (lookup.has(ref)) return ref;
  if (typeof ref === "string" && ref.startsWith("id:")) return oldRefs.get(ref.slice(3)) ?? ref;
  return aliasesByKey.get(ref) ?? ref;
}
function resolveKey(k) {
  return lookup.get(migrateKey(k));
}
function migrateKeys(keys) {
  return keys.map(migrateKey);
}
function vid(s) {
  try {
    let u = new URL(s),
      h = u.hostname.toLowerCase(),
      v =
        h === "youtu.be"
          ? u.pathname.split("/")[1]
          : ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(h)
            ? u.searchParams.get("v") || u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1]
            : null;
    return ["http:", "https:"].includes(u.protocol) && /^[\w-]{11}$/.test(v || "") ? v : null;
  } catch {
    return null;
  }
}
function el(tag, text) {
  let n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  return n;
}
function btn(t, f) {
  let b = el("button", t);
  b.onclick = f;
  return b;
}
function normalizeDate(v, date1904 = false) {
  const s = String(v ?? "")
    .normalize("NFKC")
    .trim();
  if (!s) return "";
  if (/^[1-9]\d{3}$/.test(s)) return s;
  let y, m, d;
  const a = s.match(
    /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i,
  );
  if (a) {
    [, y, m, d] = a.map(Number);
  } else if (/^\d{8}$/.test(s)) {
    y = +s.slice(0, 4);
    m = +s.slice(4, 6);
    d = +s.slice(6, 8);
  } else if (/^\d{1,7}(?:\.\d+)?$/.test(s)) {
    let n = Math.floor(Number(s));
    if (!date1904 && n === 60) throw Error("存在しないExcel日付：" + s);
    let t = new Date(
      Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 31) +
        (n - (!date1904 && n > 60 ? 1 : 0)) * 86400000,
    );
    y = t.getUTCFullYear();
    m = t.getUTCMonth() + 1;
    d = t.getUTCDate();
  } else throw Error("発売日の形式が不正です：" + s);
  let t = new Date(0);
  t.setUTCFullYear(y, m - 1, d);
  if (
    y < 1000 ||
    y > 9999 ||
    t.getUTCFullYear() !== y ||
    t.getUTCMonth() + 1 !== m ||
    t.getUTCDate() !== d
  )
    throw Error("発売日が不正です：" + s);
  return `${y}/${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")}`;
}
function normalizeRows(a) {
  return a.map((r) => {
    let copy = { ...migrateBrandColumn(r), 発売日: normalizeDate(r["発売日"]) };
    if (!copy["楽曲区分"]) copy["楽曲区分"] = r["使用"] ?? "";
    if (!copy["ブランド名カナ"]) copy["ブランド名カナ"] = copy["ブランドカナ"] ?? "";
    delete copy["ブランドカナ"];
    delete copy["使用"];
    // 旧「公開」の空欄から公式とは判定しない。
    if (!Object.hasOwn(copy, "公式区分") && String(copy.公開 ?? "").trim() === "非公式")
      copy.公式区分 = "非公式";
    delete copy.公開;
    if (localVideoId(copy.動画URL)) copy.動画URL = localVideoId(copy.動画URL);
    delete copy.曲ID;
    return copy;
  });
}
function displayDate(v) {
  return v ?? "";
}
const kanaCols = {
  ブランド名: "ブランド名カナ",
  ゲーム名: "ゲーム名カナ",
  曲名: "曲名カナ",
  歌手名: "歌手名カナ",
};
function sortValue(r, c) {
  let v = norm(r[kanaCols[c]]) || norm(r[c]);
  return kanaCols[c] ? v.replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 96)) : v;
}
function searchKana(v) {
  return norm(v).replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 96));
}
function matchesFilter(r, c, q) {
  if (!norm(q)) return true;
  if (c === "ブランド名" && searchKana(r.関係ブランド).includes(searchKana(q))) return true;
  if (kanaCols[c]) return [r[c], r[kanaCols[c]]].some((v) => searchKana(v).includes(searchKana(q)));
  return norm(r[c]).includes(norm(q)) || (c === "発売日" && norm(displayDate(r[c])).includes(norm(q)));
}
const personalStorage = "gameSongPlayer.personal.v1";
let publicSongs = [],
  personalSongs = [],
  personalBlocked = false;
const prefStore = "gameSongPlayer.preferences.v1";
let favorites = new Set(),
  history = new Map();
function parsePrefs(a) {
  if (
    !a ||
    !Array.isArray(a.favorites) ||
    !Array.isArray(a.history) ||
    !a.favorites.every((k) => typeof k === "string") ||
    !a.history.every(
      (x) =>
        Array.isArray(x) &&
        typeof x[0] === "string" &&
        Number.isSafeInteger(x[1]?.count) &&
        x[1].count > 0 &&
        Number.isFinite(x[1].last),
    )
  )
    throw Error("お気に入り・履歴形式が不正");
  return a;
}
refreshPrefs();
function prefData() {
  return { favorites: [...favorites], history: [...history] };
}

function savePrefs() {
  try {
    localStorage.setItem(prefStore, JSON.stringify(prefData()));
  } catch (e) {
    personalMessage("お気に入り・履歴の保存失敗");
  }
}
function refreshPrefs(remap = migrateKey, persist = false) {
  try {
    let a = parsePrefs(JSON.parse(localStorage.getItem(prefStore) || '{"favorites":[],"history":[]}'));
    favorites = new Set(a.favorites.map(remap));
    history = new Map();
    for (const [ref, value] of a.history) {
      const id = remap(ref);
      const old = history.get(id);
      if (!old) history.set(id, value);
      else {
        const latest = value.last >= old.last ? value : old;
        history.set(id, {
          ...latest,
          count: old.count + value.count,
          monthCount:
            old.month === value.month
              ? (old.monthCount || 0) + (value.monthCount || 0)
              : latest.monthCount,
        });
      }
    }
    if (persist && (a.favorites.some((k) => remap(k) !== k) || a.history.some(([k]) => remap(k) !== k)))
      savePrefs();
  } catch (e) {
    console.warn(e);
  }
}
window.addEventListener("storage", (e) => {
  if (e.key === prefStore || e.key === null) {
    refreshPrefs();
    libraryTools.updateSmart(true);
    render();
  }
});
function recordPlay() {
  if (current.counted) return;
  current.counted = true;
  refreshPrefs();
  let k = key(current.r),
    old = history.get(k);
  history.set(k, {
    count: (old?.count || 0) + 1,
    last: Date.now(),
    month: monthKey(),
    monthCount: (old?.month === monthKey() ? old.monthCount || 0 : 0) + 1,
  });
  savePrefs();
  libraryTools.updateSmart(true);
}
function personalMessage(t) {
  if (!$("data")?.open) notify(t);
  if ($("personalStatus")) $("personalStatus").textContent = t;
}
function isPersonal(r) {
  return personalSongs.includes(r);
}
// 公開曲の元データと、このブラウザだけの変更を分けて管理する。
const changesStorage = "gameSongPlayer.publicChanges.v1";
let catalog = [];
const originals = new Map();
const originalKeys = new WeakMap();
// 自分用に動画を差し替えても、編集設定は公開元の動画に紐づける。
const originalKey = (r) => originalKeys.get(r) ?? key(r);
let publicChanges = new Map(),
  changesSnapshot = null,
  changesBlocked = false;
function parseChanges(rows) {
  if (!Array.isArray(rows)) throw Error("公開曲の設定が不正です");
  const changes = new Map();
  for (const row of rows) {
    if (
      !row ||
      typeof row.id !== "string" ||
      !row.id.trim() ||
      changes.has(row.id) ||
      typeof row.hidden !== "boolean" ||
      !row.fields ||
      typeof row.fields !== "object" ||
      Array.isArray(row.fields)
    )
      throw Error("公開曲の設定が不正です");
    const fields = {};
    for (const [c, value] of Object.entries(migrateBrandColumn(row.fields))) {
      if (!songColumns.includes(c) || typeof value !== "string" || value.length > 4096)
        throw Error("公開曲の項目が不正です");
      fields[c] = value.trim();
    }
    if (Object.hasOwn(fields, "曲名") && !fields.曲名) throw Error("曲名を入力してください");
    if (Object.hasOwn(fields, "発売日")) fields.発売日 = normalizeDate(fields.発売日);
    if (Object.hasOwn(fields, "動画URL") && !validPersonalVideo(fields.動画URL))
      throw Error("動画URLにはYouTubeのHTTPS URLまたは動画・音声ファイルのID（例　#00005、#Key/曲.mp3）を入力してください");
    const start = seconds(fields.開始秒),
      end = seconds(fields.終了秒);
    if (Number.isNaN(start) || Number.isNaN(end) || (end !== null && end <= (start ?? 0)))
      throw Error("再生区間が不正です");
    const id = originals.has(row.id) ? row.id : (oldRefs.get(row.id) ?? videoRef(row.id));
    if (changes.has(id)) throw Error("公開曲の設定が重複しています");
    if (row.hidden || Object.keys(fields).length) changes.set(id, { id, hidden: row.hidden, fields });
  }
  return changes;
}
function initPublicChanges() {
  for (const r of catalog) originals.set(key(r), r);
  try {
    changesSnapshot = localStorage.getItem(changesStorage);
    const saved = JSON.parse(changesSnapshot ?? "[]");
    publicChanges = parseChanges(saved);
    publicVideoIds(publicChanges);
    if (saved.some((row) => !publicChanges.has(row.id) || Object.hasOwn(row.fields, oldBrandColumn))) {
      const migrated = JSON.stringify([...publicChanges.values()]);
      checkChangesStorage();
      localStorage.setItem(changesStorage, migrated);
      changesSnapshot = migrated;
    }
  } catch (e) {
    publicChanges.clear();
    changesBlocked = true;
    personalMessage("公開曲の設定を読み込めません。元の設定は保持されています。");
  }
  rebuildPublicSongs();
  $("dataMenu").disabled = false;
  $("openImport").disabled = $("export").disabled = false;
}
// 非表示中・個人用に差し替えた公開曲も再登録させない。
function publicVideoIds(changes = publicChanges) {
  const ids = new Set(originals.keys());
  for (const [id, change] of changes) {
    if (!originals.has(id) || !change.fields.動画URL) continue;
    const video = mediaId(change.fields.動画URL);
    if (video === id) continue;
    if (ids.has(video)) throw Error(duplicateVideo);
    ids.add(video);
  }
  return ids;
}
function rebuildPublicSongs() {
  publicSongs = [];
  for (const r of catalog) {
    const id = key(r);
    const change = originals.get(id) && publicChanges.get(id);
    if (change?.hidden) continue;
    const song = change ? { ...r, ...change.fields } : r;
    originalKeys.set(song, id);
    publicSongs.push(song);
  }
}
function checkChangesStorage() {
  if (changesBlocked) throw Error("公開曲の設定を読み込めません");
  if (localStorage.getItem(changesStorage) !== changesSnapshot)
    throw Error("別の画面で公開曲の設定が更新されました。再読み込みしてください。");
}
function applyPublicChanges(changes) {
  const replacements = new Map();
  for (const r of catalog) {
    const id = key(r);
    const before = key({ ...r, ...publicChanges.get(id)?.fields });
    const after = key({ ...r, ...changes.get(id)?.fields });
    if (before !== after) replacements.set(before, after);
  }
  publicChanges = changes;
  rebuildPublicSongs();
  mergePersonal();
  syncSongs(replacements);
  render();
}
function updatePublicChange(id, fields, hidden = false) {
  checkChangesStorage();
  const changes = new Map(publicChanges);
  const entry = parseChanges([{ id, fields, hidden }]).get(id);
  if (entry) changes.set(id, entry);
  else changes.delete(id);
  checkVideos(personalSongs, publicVideoIds(changes));
  const json = JSON.stringify([...changes.values()]);
  try {
    localStorage.setItem(changesStorage, json);
  } catch {
    throw Error("保存できません。ブラウザの空き容量をご確認ください。");
  }
  changesSnapshot = json;
  applyPublicChanges(changes);
}
function editPublicSong(old, values) {
  const id = originalKey(old);
  const original = originals.get(id);
  if (!original) throw Error("元の公開曲を確認してください");
  const fields = {};
  for (const [c, v] of Object.entries(values)) {
    const value = v.trim();
    if (value !== String(original[c] ?? "").trim()) fields[c] = value;
  }
  const start = seconds(values.開始秒),
    end = seconds(values.終了秒);
  if (Number.isNaN(start) || Number.isNaN(end) || (end !== null && end <= (start ?? 0)))
    throw Error("再生区間が不正です");
  updatePublicChange(id, fields);
}
function mergePersonal() {
  songs = [...publicSongs, ...personalSongs, ...demoSongs];
  indexSongs();
}
function indexSongs() {
  lookup.clear();
  aliasesByKey.clear();
  for (const r of songs) {
    const ref = key(r);
    uniqueEntry(lookup, ref, r);
    uniqueEntry(aliasesByKey, legacyKey(r), ref);
  }
}
function validatePersonal(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) throw Error("曲データ形式が不正");
  r = migrateBrandColumn(r);
  let a = {};
  for (let c of songColumns) {
    let v = r[c] ?? (c === "ブランド名カナ" ? r["ブランドカナ"] : "") ?? "";
    if (typeof v !== "string" && typeof v !== "number") throw Error(c + "が不正");
    a[c] = String(v).trim();
    if (a[c].length > 4096) throw Error(c + "が長すぎます");
  }
  if (!a["曲名"]) throw Error("曲名を入力してください");
  if (!validPersonalVideo(a.動画URL))
    throw Error("動画URLにはYouTubeのHTTPS URLまたは動画・音声ファイルのID（例　#00005、#Key/曲.mp3）を入力してください");
  if (a["発売日"] && !normalizeDate(a["発売日"])) throw Error("発売日が不正");
  a["発売日"] = normalizeDate(a["発売日"]);
  let x = seconds(a["開始秒"]),
    y = seconds(a["終了秒"]);
  if (Number.isNaN(x) || Number.isNaN(y) || (y !== null && y <= (x ?? 0))) throw Error("再生区間が不正");
  return a;
}
function validatePersonalList(a) {
  if (!Array.isArray(a)) throw Error("曲一覧が不正");
  return checkVideos(a.map(validatePersonal));
}
function initPersonal() {
  try {
    const raw = localStorage.getItem(personalStorage);
    const saved = decodeSongRows(raw);
    rememberRefs(saved);
    personalSongs = migrateStored(personalStorage, raw, saved.map(validatePersonal), publicVideoIds()).rows;
  } catch (e) {
    personalBlocked = true;
    personalMessage("個人データ読込失敗：" + e.message + "（元データは保持）");
  }
}
function ensurePersonalData() {
  if (personalBlocked || changesBlocked)
    throw Error("個人データを読み込めません。保存設定を確認してください。");
  checkChangesStorage();
  const saved = validatePersonalList(decodeSongRows(localStorage.getItem(personalStorage)));
  if (JSON.stringify(saved) !== JSON.stringify(personalSongs))
    throw Error("別の画面で個人曲が更新されました。再読み込みしてください。");
}

function personalCommit(a, replacements) {
  if (personalBlocked) {
    personalMessage("保存できません。既存データの確認が必要です");
    return false;
  }
  try {
    ensurePersonalData();
    checkVideos(a, publicVideoIds());
    localStorage.setItem(personalStorage, encodeSongRows(a));
  } catch (e) {
    personalMessage(e.name === "Error" ? e.message : "保存失敗：容量・保存設定を確認してください");
    return false;
  }
  personalSongs = a;
  mergePersonal();
  syncSongs(replacements);
  render();
  return true;
}
function personalBrandSuggestions(c) {
  const kanaCol = c.startsWith("歌手名") ? "歌手名カナ" : "ブランド名カナ";
  const names = new Map();
  for (const r of songs) {
    if (isDemo(r)) continue;
    const v = String(r[c] ?? "").trim();
    if (!v) continue;
    const kana = String(r[kanaCol] ?? "").trim();
    if (!names.has(v)) names.set(v, new Set());
    if (kana) names.get(v).add(kana);
  }
  const reading = (v) => [...names.get(v)].sort(collator.compare)[0] || v;
  return [...names.keys()].sort((a, b) =>
    c !== kanaCol
      ? collator.compare(searchKana(reading(a)), searchKana(reading(b))) || collator.compare(a, b)
      : collator.compare(a, b),
  );
}
// 本体とは別のプレイヤーで、入力中のURLだけを確認する。確認結果は登録条件にしない。
function addPlaybackCheck(dialog, input) {
  const check = btn("再生確認", start);
  const status = el("span");
  status.setAttribute("role", "status");
  const preview = div("checkVideo");
  const section = div("playCheck", div("row", check, status), preview);
  input.closest("label").after(section);
  let instance, timer, generation = 0;
  function clear() {
    generation++;
    clearTimeout(timer);
    instance?.destroy();
    instance = null;
    preview.replaceChildren();
    check.disabled = false;
  }
  function update() {
    clear();
    const value = input.value.trim();
    section.hidden = !value || !!localVideoId(value);
    check.disabled = !validPersonalVideo(value);
    check.textContent = "再生確認";
    status.dataset.state = "";
    status.textContent = check.disabled ? "YouTubeのHTTPS URLを入力してください" : "任意 · 確認せずに保存できます";
  }
  async function start() {
    const id = vid(input.value.trim());
    if (!id) return;
    clear();
    const token = generation;
    const valid = () => dialog.open && token === generation;
    function show(message, state = "") {
      if (!valid()) return;
      status.dataset.state = state;
      status.textContent = message;
      check.disabled = false;
      check.textContent = "再確認";
      clearTimeout(timer);
    }
    const unknown = "確認できませんでした。保存後も「…」からURLを変更できます";
    check.disabled = true;
    status.dataset.state = "";
    status.textContent = "YouTubeに接続中…";
    try {
      await youtubeApi();
      if (!valid()) return;
      const mount = el("div");
      preview.append(mount);
      timer = setTimeout(() => show(unknown), 15000);
      instance = new YT.Player(mount, {
        width: "100%", height: "100%", videoId: id,
        playerVars: { playsinline: 1 },
        events: {
          onReady: () => {
            if (!status.dataset.state) show("動画内の再生ボタンを押してください");
          },
          onStateChange: ({ data }) => {
            if (!valid()) return;
            if (data === 1) {
              if (isPlaying()) togglePlay();
              show("再生可能 · このブラウザで再生を確認しました", "ok");
            } else if (data === 3 && !status.dataset.state) {
              show("再生を確認中…");
              timer = setTimeout(() => show(unknown), 15000);
            }
          },
          onError: ({ data }) => {
            const reason = { 100: "非公開・削除など", 101: "埋め込み制限", 150: "埋め込み制限" }[data];
            if (reason) show("再生不可（" + reason + "）。そのまま保存し、後でURLを変更できます", "error");
            else show(unknown + "（エラー " + data + "）", "unknown");
          },
        },
      });
    } catch {
      show(unknown, "unknown");
    }
  }
  input.addEventListener("input", update);
  dialog.addEventListener("close", clear, { once: true });
  update();
}
function personalEdit(old = null) {
  const editingPublic = old && publicSongs.includes(old);
  let d = el("dialog");
  d.className = "personal-dialog";
  d.append(el("h3", editingPublic ? "公開曲を自分用に編集" : old ? "個人追加曲を編集" : "新規登録"));
  if (editingPublic)
    d.append(el("small", "変更はこのブラウザだけに保存されます。公開曲の元データは変わりません。"));
  let fields = {};
  for (const c of songColumns) {
    let l = el("label", c),
      i = el("input");
    i.name = c;
    i.value = old?.[c] ?? "";
    i.maxLength = 4096;
    if (c === "楽曲区分") i.setAttribute("list", "kinds");
    if (c === "タグ") i.setAttribute("list", "tags");
    if (c === "公式区分") i.setAttribute("list", "officialOptions");
    i.placeholder =
      {
        歌手名: "複数の場合は「 / 」で区切る",
        関係ブランド: "複数の場合は「 / 」で区切る",
        発売日: "yyyy/mm/dd、yyyy、空欄",
        楽曲区分: "OP、ED、挿入歌など",
        タグ: "泣き曲, フル など",
        公式区分: "公式・非公式など",
        映像種別: "例　ムービー、静止画",
        曲名: "曲名を入力",
        動画URL: "YouTubeのURL、#00005、#Key/曲.mp3",
        開始秒: "空欄の場合は最初から再生",
        終了秒: "空欄の場合は最後まで再生",
      }[c] ?? "不明の場合は空欄";
    l.append(i);
    d.append(l);
    fields[c] = i;
  }
  for (const c of ["ブランド名", "ブランド名カナ", "歌手名", "歌手名カナ"]) {
    const list = el("datalist");
    list.id = "personal-suggest-" + c;
    for (const v of personalBrandSuggestions(c)) {
      const o = el("option");
      o.value = v;
      list.append(o);
    }
    fields[c].setAttribute("list", list.id);
    d.append(list);
  }
  addPlaybackCheck(d, fields.動画URL);
  if (old) audioArtwork.preview(d, fields.動画URL);
  fields["ブランド名"].addEventListener("change", () => {
    const values = [
      ...new Set(
        songs
          .filter((r) => norm(r["ブランド名"]) === norm(fields["ブランド名"].value))
          .map((r) => r["ブランド名カナ"])
          .filter(Boolean),
      ),
    ];
    if (values.length === 1 && !fields["ブランド名カナ"].value)
      fields["ブランド名カナ"].value = values[0];
  });
  fields["歌手名"].addEventListener("change", () => {
    const values = [
      ...new Set(
        songs
          .filter((r) => norm(r["歌手名"]) === norm(fields["歌手名"].value))
          .map((r) => r["歌手名カナ"])
          .filter(Boolean),
      ),
    ];
    if (values.length === 1 && !fields["歌手名カナ"].value) fields["歌手名カナ"].value = values[0];
  });
  const kinds = el("datalist");
  kinds.id = "kinds";
  for (let o of $("kind").options) if (o.value) kinds.append(el("option", o.value));
  d.append(kinds);
  let err = el("p");
  d.append(
    el("small", "権利を侵害する動画へのリンクの登録・配布は禁止です。"),
    err,
    btn("保存", () => {
      try {
        const values = Object.fromEntries(Object.entries(fields).map(([c, i]) => [c, i.value]));
        if (editingPublic) {
          editPublicSong(old, values);
          d.close();
          personalMessage("このブラウザに保存しました");
          return;
        }
        const r = validatePersonal(values);
        if (publicVideoIds().has(key(r)) || personalSongs.some((p) => p !== old && key(p) === key(r)))
          throw Error(duplicateVideo);
        if (
          personalCommit(
            old ? personalSongs.map((p) => (p === old ? r : p)) : [...personalSongs, r],
            old && key(old) !== key(r) ? new Map([[key(old), key(r)]]) : undefined,
          )
        ) {
          d.close();
          personalMessage("保存しました");
        }
      } catch (e) {
        err.textContent = e.message;
      }
    }),
    btn("キャンセル", () => d.close()),
  );
  d.addEventListener("close", () => d.remove(), { once: true });
  document.body.append(d);
  d.showModal();
}
function personalDelete(r) {
  if (!confirm("個人追加曲「" + r["曲名"] + "」を削除しますか？")) return;
  if (personalCommit(personalSongs.filter((p) => p !== r))) {
    personalMessage("削除しました");
  }
}
if ($("personalAdd")) $("personalAdd").onclick = () => personalEdit();
function readBackupState() {
  checkChangesStorage();
  if (personalBlocked) throw Error("個人データを読み込めません");
  let rows = validatePersonalList(decodeSongRows(localStorage.getItem(personalStorage))),
    lists = JSON.parse(localStorage.getItem(plStorage) || "[]");
  if (!plValid(lists) || tabsSnapshot === undefined) throw Error("既存タブの形式が不正");
  if (localStorage.getItem(plStorage) !== tabsSnapshot)
    throw Error("タブが別の画面で変更されました。再読み込みしてください。");
  return { rows, lists };
}
function mergeBackup(rows, lists, data, changes, legacy) {
  const merged = [...rows],
    out = lists.slice(),
    map = new Map();
  const reserved = publicVideoIds(changes);
  checkVideos(rows, reserved);
  const known = new Set([...reserved, ...rows.map(key)]);
  for (const r of data.songs) {
    if (!known.has(key(r))) merged.push(r);
  }
  for (const [alias, ref] of legacy) if (ref) map.set("id:" + alias, ref);
  for (let p of data.playlists) {
    let keys = p.keys.map((k) => map.get(k) ?? migrateKey(k)),
      name = p.name;
    if (out.some((q) => q.name === name && JSON.stringify(q.keys) === JSON.stringify(keys))) continue;
    let n = 2;
    while (name === "すべて" || out.some((q) => q.name === name)) name = p.name + " (" + n++ + ")";
    const id =
      typeof p.id === "string" &&
      /^(selected|favorites|[a-f0-9-]{36})$/.test(p.id) &&
      !out.some((q) => q.id === p.id)
        ? p.id
        : crypto.randomUUID();
    out.push({ id, name, keys, order: p.order });
  }
  return { rows: merged, lists: out, map };
}
if ($("personalBackup"))
  $("personalBackup").onclick = () => {
    try {
      refreshPrefs();
      let { rows, lists } = readBackupState(),
        blob = new Blob(
          [
            JSON.stringify(
              {
                format: "gameSongPlayer.backup.v2",
                songs: rows,
                publicChanges: [...publicChanges.values()],
                playlists: lists,
                preferences: { ...prefData(), favorites: [] },
                custom: customBackup(),
              },
              null,
              2,
            ),
          ],
          { type: "application/json" },
        ),
        u = URL.createObjectURL(blob),
        a = el("a");
      a.href = u;
      a.download = "game-song-player-backup.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 1000);
      personalMessage(
        "バックアップしました：個人追加曲 " +
          rows.length +
          "曲・公開曲の設定 " +
          publicChanges.size +
          "件・タブ " +
          lists.length +
          "件",
      );
    } catch (e) {
      personalMessage("バックアップ失敗：" + e.message);
    }
  };
if ($("personalRestore")) $("personalRestore").onclick = () => $("personalFile").click();
if ($("personalFile"))
  $("personalFile").onchange = async () => {
    let f = $("personalFile").files[0];
    $("personalFile").value = "";
    if (!f) return;
    try {
      if (f.size > 10000000) throw Error("ファイルが大きすぎます");
      let data = JSON.parse(await f.text());
      refreshPrefs();
      if (!["gameSongPlayer.personal.v1", "gameSongPlayer.backup.v2"].includes(data.format))
        throw Error("バックアップ形式が不正");
      const legacy = new Map();
      rememberRefs(data.songs, legacy);
      data.songs = validatePersonalList(data.songs);
      const incoming = parseChanges(data.publicChanges ?? []);
      const changes = new Map([...incoming, ...publicChanges]);
      const added = changes.size - publicChanges.size;
      data.playlists = data.format === "gameSongPlayer.personal.v1" ? [] : data.playlists;
      if (!plValid(data.playlists)) throw Error("タブの形式が不正");
      if (data.preferences) {
        parsePrefs(data.preferences);
        if (data.preferences.favorites.length)
          data.playlists.push({ name: "お気に入り", keys: data.preferences.favorites });
      }
      const { rows, lists } = readBackupState();
      const result = mergeBackup(rows, lists, data, changes, legacy);
      const newCount = result.rows.length - rows.length;
      if (
        !confirm(
          "個人追加曲 " +
            newCount +
            "曲・タブ " +
            data.playlists.length +
            "件・公開曲の設定 " +
            added +
            "件を追加復元しますか？（登録済みの動画は既存データを保持）",
        )
      )
        return;
      const writes = [
        [personalStorage, encodeSongRows(result.rows)],
        [plStorage, JSON.stringify(result.lists)],
      ];
      const json = JSON.stringify([...changes.values()]);
      if (added) writes.push([changesStorage, json]);
      const previous = [];
      try {
        for (const [name, value] of writes) {
          const old = localStorage.getItem(name);
          localStorage.setItem(name, value);
          previous.push([name, old]);
        }
      } catch {
        for (const [name, old] of previous.reverse()) {
          if (old === null) localStorage.removeItem(name);
          else localStorage.setItem(name, old);
        }
        throw Error("保存失敗：容量・保存設定を確認してください");
      }
      if (added) changesSnapshot = json;
      let existing = new Map(personalSongs.map((r) => [key(r), r]));
      personalSongs = result.rows.map((r) => {
        let prev = existing.get(key(r));
        return prev && JSON.stringify(prev) === JSON.stringify(r) ? prev : r;
      });
      readTabs();
      if (data.preferences) {
        for (let [k, h] of data.preferences.history) {
          k = result.map.get(k) ?? migrateKey(k);
          let old = history.get(k);
          history.set(k, {
            ...((old?.last || 0) > h.last ? old : h),
            count: Math.max(old?.count || 0, h.count),
          });
        }
        savePrefs();
      }
      restoreCustom(data.custom);
      applyPublicChanges(changes);
      drawTabs();
      personalMessage(
        "復元しました：個人追加曲 " +
          (result.rows.length - rows.length) +
          "曲・タブ " +
          (result.lists.length - lists.length) +
          "件・公開曲の設定 " +
          added +
          "件を追加",
      );
    } catch (e) {
      personalMessage("復元失敗：" + e.message);
    }
  };
const plStorage = document.body.hasAttribute("data-admin")
  ? "gameSongPlayer.tabs.admin.v1"
  : "gameSongPlayer.tabs.public.v1";
function plValid(a) {
  return (
    Array.isArray(a) &&
    a.every(
      (p) =>
        p &&
        typeof p.name === "string" &&
        p.name.trim() &&
        Array.isArray(p.keys) &&
        p.keys.every((k) => typeof k === "string"),
    )
  );
}

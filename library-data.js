const $ = (x) => document.getElementById(x),
  cols = [
    "発売日",
    "ブランド名",
    "ブランド名カナ",
    "ゲーム名",
    "ゲーム名カナ",
    "曲名",
    "曲名カナ",
    "歌手名",
    "歌手名カナ",
    "動画URL",
    "開始秒",
    "終了秒",
    "曲ID",
    "楽曲区分",
    "タグ",
  ];
let songs = [],
  queue = [],
  queueCursor = -1,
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
const songId = (r) => String(r["曲ID"] ?? "").trim(),
  key = (r) => (songId(r) ? "id:" + songId(r) : legacyKey(r));
const lookup = new Map();
function resolveKey(k) {
  return lookup.get(k);
}
function migrateKeys(keys) {
  return keys.map((k) => {
    let r = resolveKey(k);
    return r && songId(r) ? key(r) : k;
  });
}
function migratePlaylists() {
  let a = playlists.map((p) => ({ ...p, keys: migrateKeys(p.keys) }));
  if (JSON.stringify(a) !== JSON.stringify(playlists))
    plCommit(a, plIndex(), "旧プレイリストを移行しました");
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
    return /^[\w-]{11}$/.test(v || "") ? v : null;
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
    let copy = { ...r, 発売日: normalizeDate(r["発売日"]) };
    if (!copy["楽曲区分"]) copy["楽曲区分"] = r["使用"] ?? "";
    if (!copy["ブランド名カナ"]) copy["ブランド名カナ"] = copy["ブランドカナ"] ?? "";
    delete copy["ブランドカナ"];
    delete copy["使用"];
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
try {
  let a = parsePrefs(JSON.parse(localStorage.getItem(prefStore) || '{"favorites":[],"history":[]}'));
  favorites = new Set(a.favorites);
  history = new Map(a.history);
} catch (e) {
  console.warn(e);
}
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
function refreshPrefs() {
  try {
    let a = parsePrefs(JSON.parse(localStorage.getItem(prefStore) || '{"favorites":[],"history":[]}'));
    favorites = new Set(a.favorites);
    history = new Map(a.history);
  } catch (e) {
    console.warn(e);
  }
}
window.addEventListener("storage", (e) => {
  if (e.key === prefStore || e.key === null) {
    refreshPrefs();
    render();
    renderQueue();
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
    for (const [c, value] of Object.entries(row.fields)) {
      if (c === "曲ID" || !cols.includes(c) || typeof value !== "string" || value.length > 4096)
        throw Error("公開曲の項目が不正です");
      fields[c] = value.trim();
    }
    if (Object.hasOwn(fields, "曲名") && !fields.曲名) throw Error("曲名を入力してください");
    if (Object.hasOwn(fields, "発売日")) fields.発売日 = normalizeDate(fields.発売日);
    if (
      Object.hasOwn(fields, "動画URL") &&
      (!/^https:\/\//i.test(fields.動画URL) || !vid(fields.動画URL))
    )
      throw Error("有効なYouTube HTTPS URLを入力してください");
    const start = seconds(fields.開始秒),
      end = seconds(fields.終了秒);
    if (Number.isNaN(start) || Number.isNaN(end) || (end !== null && end <= (start ?? 0)))
      throw Error("再生区間が不正です");
    if (row.hidden || Object.keys(fields).length)
      changes.set(row.id, { id: row.id, hidden: row.hidden, fields });
  }
  return changes;
}
function initPublicChanges() {
  for (const r of catalog) {
    const id = songId(r);
    if (id) originals.set(id, originals.has(id) ? null : r);
  }
  try {
    changesSnapshot = localStorage.getItem(changesStorage);
    publicChanges = parseChanges(JSON.parse(changesSnapshot ?? "[]"));
  } catch (e) {
    changesBlocked = true;
    personalMessage("公開曲の設定を読み込めません。元の設定は保持されています。");
  }
  rebuildPublicSongs();
  $("dataMenu").disabled = false;
}
function rebuildPublicSongs() {
  publicSongs = [];
  for (const r of catalog) {
    const id = songId(r);
    const change = originals.get(id) && publicChanges.get(id);
    if (!change?.hidden) publicSongs.push(change ? { ...r, ...change.fields } : r);
  }
}
function checkChangesStorage() {
  if (changesBlocked) throw Error("公開曲の設定を読み込めません");
  if (localStorage.getItem(changesStorage) !== changesSnapshot)
    throw Error("別の画面で公開曲の設定が更新されました。再読み込みしてください。");
}
function applyPublicChanges(changes) {
  publicChanges = changes;
  rebuildPublicSongs();
  mergePersonal();
  syncQueueSongs();
  render();
  renderQueue();
}
function updatePublicChange(id, fields, hidden = false) {
  checkChangesStorage();
  const changes = new Map(publicChanges);
  const entry = parseChanges([{ id, fields, hidden }]).get(id);
  if (entry) changes.set(id, entry);
  else changes.delete(id);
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
  const id = songId(old);
  const original = originals.get(id);
  if (!original) throw Error("曲IDを確認してください");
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
  const ids = new Set(catalog.map(songId));
  songs = [...publicSongs, ...personalSongs.filter((r) => !ids.has(songId(r))), ...demoSongs];
  indexSongs();
}
function indexSongs() {
  lookup.clear();
  for (const r of songs)
    for (const k of new Set([key(r), legacyKey(r)])) lookup.set(k, lookup.has(k) ? null : r);
}
function validatePersonal(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) throw Error("曲データ形式が不正");
  let a = {};
  for (let c of cols) {
    let v = r[c] ?? (c === "ブランド名カナ" ? r["ブランドカナ"] : "") ?? "";
    if (typeof v !== "string" && typeof v !== "number") throw Error(c + "が不正");
    a[c] = String(v).trim();
    if (a[c].length > 4096) throw Error(c + "が長すぎます");
  }
  if (!/^[AK][0-9]+$/.test(a["曲ID"])) throw Error("個人曲IDが不正");
  if (!a["曲名"]) throw Error("曲名を入力してください");
  if (!/^https:\/\//i.test(a["動画URL"]) || !vid(a["動画URL"]))
    throw Error("有効なYouTube HTTPS URLを入力してください");
  if (a["発売日"] && !normalizeDate(a["発売日"])) throw Error("発売日が不正");
  a["発売日"] = normalizeDate(a["発売日"]);
  let x = seconds(a["開始秒"]),
    y = seconds(a["終了秒"]);
  if (Number.isNaN(x) || Number.isNaN(y) || (y !== null && y <= (x ?? 0))) throw Error("再生区間が不正");
  return a;
}
function validatePersonalList(a) {
  if (!Array.isArray(a)) throw Error("曲一覧が不正");
  let rows = a.map(validatePersonal);
  if (new Set(rows.map(songId)).size !== rows.length) throw Error("曲IDが重複しています");
  return rows;
}
function initPersonal() {
  try {
    personalSongs = validatePersonalList(JSON.parse(localStorage.getItem(personalStorage) || "[]"));
  } catch (e) {
    personalBlocked = true;
    personalMessage("個人データ読込失敗：" + e.message + "（元データは保持）");
  }
  mergePersonal();
}
function newPersonalId(extra = []) {
  let id;
  do {
    id =
      "K" +
      Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => String(n).padStart(10, "0")).join(
        "",
      );
  } while (
    [...songs, ...extra].some((r) => songId(r) === id) ||
    playlists.some((p) => p.keys.includes("id:" + id))
  );
  return id;
}
function personalCommit(a) {
  if (personalBlocked) {
    personalMessage("保存できません。既存データの確認が必要です");
    return false;
  }
  try {
    localStorage.setItem(personalStorage, JSON.stringify(a));
  } catch (e) {
    personalMessage("保存失敗：容量・保存設定を確認してください");
    return false;
  }
  personalSongs = a;
  mergePersonal();
  render();
  renderQueue();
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
function personalEdit(old = null) {
  const editingPublic = old && publicSongs.includes(old);
  let d = el("dialog");
  d.className = "personal-dialog";
  d.append(el("h3", editingPublic ? "公開曲を自分用に編集" : old ? "個人追加曲を編集" : "新規登録"));
  if (editingPublic)
    d.append(el("small", "変更はこのブラウザだけに保存されます。公開曲の元データは変わりません。"));
  let fields = {};
  for (let c of cols.filter((c) => c !== "曲ID")) {
    let l = el("label", c),
      i = el("input");
    i.value = old?.[c] ?? "";
    i.maxLength = 4096;
    if (c === "楽曲区分") i.setAttribute("list", "kinds");
    if (c === "タグ") i.setAttribute("list", "tags");
    i.placeholder =
      {
        発売日: "yyyy/mm/dd、yyyy、空欄",
        楽曲区分: "OP、ED、挿入歌など",
        タグ: "泣き曲, フル など",
        曲名: "曲名を入力",
        動画URL: "YouTubeの動画URLを入力",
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
        let r = validatePersonal({
          ...values,
          曲ID: old ? songId(old) : newPersonalId(),
        });
        if (
          personalCommit(old ? personalSongs.map((p) => (p === old ? r : p)) : [...personalSongs, r])
        ) {
          if (old) {
            for (let e of queue) if (e.song === old) e.song = r;
            if (current?.r === old) current.r = r;
            renderQueue();
          }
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
    let old = queue[queueCursor],
      before = queue.slice(0, Math.max(0, queueCursor)).filter((e) => e.song !== r).length;
    queue = queue.filter((e) => e.song !== r);
    if (old && queue.includes(old)) queueCursor = queue.indexOf(old);
    else if (old) {
      queueCursor = before - 1;
      if (current) current.detached = true;
    }
    renderQueue();
    personalMessage("削除しました");
  }
}
if ($("personalAdd")) $("personalAdd").onclick = () => personalEdit();
function readBackupState() {
  checkChangesStorage();
  if (personalBlocked) throw Error("個人データを読み込めません");
  let rows = validatePersonalList(JSON.parse(localStorage.getItem(personalStorage) || "[]")),
    lists = JSON.parse(localStorage.getItem(plStorage) || "[]");
  if (!plValid(lists)) throw Error("既存プレイリストの形式が不正");
  return { rows, lists };
}
function mergeBackup(rows, lists, data) {
  let merged = [...rows],
    out = lists.map((p) => ({ name: p.name, keys: [...p.keys] })),
    map = new Map(),
    reserved = new Set([...rows, ...data.songs, ...catalog].map(songId));
  for (let p of [...lists, ...data.playlists])
    for (let k of p.keys) if (k.startsWith("id:")) reserved.add(k.slice(3));
  for (let r of data.songs) {
    let id = songId(r),
      old = merged.find((p) => songId(p) === id);
    if (old && JSON.stringify(old) === JSON.stringify(r)) {
      map.set("id:" + id, "id:" + id);
      continue;
    }
    if (old || originals.has(id) || lists.some((p) => p.keys.includes("id:" + id))) {
      let fresh;
      do {
        fresh = newPersonalId(merged);
      } while (reserved.has(fresh));
      reserved.add(fresh);
      r = { ...r, 曲ID: fresh };
    }
    map.set("id:" + id, key(r));
    merged.push(r);
  }
  for (let p of data.playlists) {
    let keys = p.keys.map((k) => map.get(k) ?? k),
      name = p.name;
    if (out.some((q) => q.name === name && JSON.stringify(q.keys) === JSON.stringify(keys))) continue;
    let n = 2;
    while (out.some((q) => q.name === name)) name = p.name + " (" + n++ + ")";
    out.push({ name, keys });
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
                preferences: prefData(),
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
          "件・プレイリスト " +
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
      data.songs = validatePersonalList(data.songs);
      const incoming = parseChanges(data.publicChanges ?? []);
      const changes = new Map([...incoming, ...publicChanges]);
      const added = changes.size - publicChanges.size;
      data.playlists = data.format === "gameSongPlayer.personal.v1" ? [] : data.playlists;
      if (!plValid(data.playlists)) throw Error("プレイリスト形式が不正");
      if (data.preferences) parsePrefs(data.preferences);
      if (
        !confirm(
          "個人追加曲 " +
            data.songs.length +
            "曲・プレイリスト " +
            data.playlists.length +
            "件・公開曲の設定 " +
            added +
            "件を追加復元しますか？（既存データは保持）",
        )
      )
        return;
      let { rows, lists } = readBackupState(),
        result = mergeBackup(rows, lists, data);
      const writes = [
        [personalStorage, JSON.stringify(result.rows)],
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
      let existing = new Map(personalSongs.map((r) => [songId(r), r]));
      personalSongs = result.rows.map((r) => {
        let prev = existing.get(songId(r));
        return prev && JSON.stringify(prev) === JSON.stringify(r) ? prev : r;
      });
      playlists = result.lists;
      if (data.preferences) {
        for (let k of data.preferences.favorites) favorites.add(result.map.get(k) ?? k);
        for (let [k, h] of data.preferences.history) {
          k = result.map.get(k) ?? k;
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
      plRefresh();
      personalMessage(
        "復元しました：個人追加曲 " +
          (result.rows.length - rows.length) +
          "曲・プレイリスト " +
          (result.lists.length - lists.length) +
          "件・公開曲の設定 " +
          added +
          "件を追加",
      );
    } catch (e) {
      personalMessage("復元失敗：" + e.message);
    }
  };
const queueSelection = new Set();
let selectionAnchor = null;
function reorderSelected(list, selected, mode) {
  let a = list.slice();
  if (mode === "top" || mode === "bottom") {
    let yes = a.filter((e) => selected.has(e)),
      no = a.filter((e) => !selected.has(e));
    return mode === "top" ? [...yes, ...no] : [...no, ...yes];
  }
  if (mode === "up") {
    for (let i = 1; i < a.length; i++)
      if (selected.has(a[i]) && !selected.has(a[i - 1])) [a[i - 1], a[i]] = [a[i], a[i - 1]];
  } else if (mode === "down") {
    for (let i = a.length - 2; i >= 0; i--)
      if (selected.has(a[i]) && !selected.has(a[i + 1])) [a[i], a[i + 1]] = [a[i + 1], a[i]];
  }
  return a;
}
function moveSelection(mode) {
  unresolvedQueue = false;
  let old = queue[queueCursor],
    cursor = queueCursor;
  queueOrder = null;
  queue = reorderSelected(queue, queueSelection, mode);
  if (old) queueCursor = queue.indexOf(old);
  else if (cursor >= queue.length) queueCursor = queue.length;
  renderQueue();
  $("queue").children[queue.findIndex((e) => queueSelection.has(e))]?.scrollIntoView({
    block: "nearest",
  });
}
for (let [id, mode] of [
  ["moveTop", "top"],
  ["moveUp", "up"],
  ["moveDown", "down"],
  ["moveBottom", "bottom"],
])
  $(id).onclick = () => moveSelection(mode);
$("clearQueueSelection").onclick = () => {
  queueSelection.clear();
  selectionAnchor = null;
  renderQueue();
};
$("deleteSelectedQueue").onclick = () => {
  if (!queueSelection.size) return;
  unresolvedQueue = false;
  rememberQueue();
  let old = queue[queueCursor],
    before = queue.slice(0, Math.max(0, queueCursor)).filter((e) => !queueSelection.has(e)).length;
  for (let e of queueSelection) visited.delete(e);
  queue = queue.filter((e) => !queueSelection.has(e));
  if (old && queue.includes(old)) queueCursor = queue.indexOf(old);
  else if (old) {
    queueCursor = before - 1;
    if (current) current.detached = true;
  } else if (queueCursor >= 0) queueCursor = queue.length;
  queueSelection.clear();
  selectionAnchor = null;
  renderQueue();
};
const plStorage = "gameSongPlayer.playlists.v1";
let playlists = [];
function plMessage(t) {
  $("plStatus").textContent = t;
}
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
try {
  let a = JSON.parse(localStorage.getItem(plStorage) || "[]");
  if (plValid(a)) playlists = a;
  else plMessage("保存データの形式が不正です");
} catch (e) {
  plMessage("保存データを読み込めません");
}
function plRefresh(i = 0) {
  let select = $("plSelect");
  select.replaceChildren();
  if (!playlists.length) {
    let o = el("option", "保存済みなし");
    o.value = "";
    select.append(o);
  } else
    playlists.forEach((p, j) => {
      let o = el("option", p.name + "（" + p.keys.length + "曲）");
      o.value = String(j);
      select.append(o);
    });
  if (playlists.length) select.selectedIndex = Math.max(0, Math.min(i, playlists.length - 1));
  for (let id of ["plLoad", "plRename", "plDelete"]) $(id).disabled = !playlists.length;
}
function plCommit(a, i, msg) {
  try {
    localStorage.setItem(plStorage, JSON.stringify(a));
    playlists = a;
    plRefresh(i);
    plMessage(msg);
    return true;
  } catch (e) {
    plMessage("保存できません：ブラウザの保存設定・容量を確認してください");
    return false;
  }
}
function plIndex() {
  return $("plSelect").selectedIndex;
}
function plName(old = "") {
  let n = prompt("プレイリスト名", old);
  return n === null ? null : n.trim() || null;
}
function plKeys() {
  return queue.map((e) => key(e.song));
}
function plSaveNew() {
  if (!queue.length) return plMessage("再生キューが空です");
  if (queue.some((e) => !songId(e.song))) return plMessage("曲ID未設定の曲があります");
  let n = plName();
  if (!n) return;
  if (playlists.some((p) => p.name === n)) return plMessage("同じ名前が存在します");
  plCommit([...playlists, { name: n, keys: plKeys() }], playlists.length, "保存しました");
}
function plSaveOverwrite() {
  let i = plIndex();
  if (!playlists[i] || !queue.length) return plMessage("再生キューが空です");
  if (queue.some((e) => !songId(e.song))) return plMessage("曲ID未設定の曲があります");
  if (confirm("「" + playlists[i].name + "」を上書きしますか？"))
    plCommit(
      playlists.map((p, j) => (j === i ? { ...p, keys: plKeys() } : p)),
      i,
      "上書きしました",
    );
}
$("plSave").onclick = () => {
  if (!queue.length) return plMessage("再生キューが空です");
  if (queue.some((e) => !songId(e.song))) return plMessage("曲ID未設定の曲があります");
  if (!playlists[plIndex()]) return plSaveNew();
  let d = document.createElement("dialog");
  d.style.cssText = "max-width:90vw;padding:20px;border:1px solid #aaa;border-radius:8px";
  let t = document.createElement("p");
  t.textContent = "「" + playlists[plIndex()].name + "」への上書き、または新規保存を選択してください。";
  d.append(t);
  for (const [label, action] of [
    ["新規保存", plSaveNew],
    ["上書き", plSaveOverwrite],
    ["キャンセル", () => {}],
  ]) {
    let b = document.createElement("button");
    b.textContent = label;
    b.style.marginRight = "8px";
    b.onclick = () => {
      d.close();
      action();
    };
    d.append(b);
  }
  d.addEventListener("close", () => d.remove(), { once: true });
  document.body.append(d);
  d.showModal();
};
$("plRename").onclick = () => {
  let i = plIndex(),
    p = playlists[i];
  if (!p) return;
  let n = plName(p.name);
  if (!n) return;
  if (playlists.some((p, j) => j !== i && p.name === n)) return plMessage("同じ名前が存在します");
  plCommit(
    playlists.map((p, j) => (j === i ? { ...p, name: n } : p)),
    i,
    "名前を変更しました",
  );
};
$("plDelete").onclick = () => {
  let i = plIndex(),
    p = playlists[i];
  if (p && confirm("「" + p.name + "」を削除しますか？"))
    plCommit(
      playlists.filter((_, j) => j !== i),
      i,
      "削除しました",
    );
};
$("plLoad").onclick = () => {
  let p = playlists[plIndex()];
  if (!p) return;
  if (!songs.length) return plMessage("曲データが読み込まれていません");
  migratePlaylists();
  p = playlists[plIndex()];
  let found = p.keys.map(resolveKey).filter(Boolean);
  if (!found.length) return plMessage("一致する曲がありません");
  if (queue.length && !confirm("現在の再生キューを置き換えますか？")) return;
  replaceQueue(found, false);
  plMessage(
    found.length +
      "曲を読み込みました" +
      (found.length < p.keys.length
        ? "（未登録・変更された曲 " + (p.keys.length - found.length) + "曲）"
        : ""),
  );
};
window.addEventListener("storage", (e) => {
  if (e.key === plStorage) {
    try {
      let a = JSON.parse(e.newValue || "[]");
      if (plValid(a)) {
        playlists = a;
        plRefresh();
      }
    } catch {}
  }
});
plRefresh();

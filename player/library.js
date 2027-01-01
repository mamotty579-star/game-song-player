const management = document.body.hasAttribute("data-admin");
const paths = {
  database: "M3 6a9 3 0 0 0 18 0 9 3 0 0 0-18 0v12a9 3 0 0 0 18 0V6M3 12a9 3 0 0 0 18 0",
  logout: "M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  list: "M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13",
  organize: "M4 4h16v6H4zM4 14h16v6H4zM8 7h1m-1 10h1",
  music: "M9 18V5l12-3v13M9 18a3 3 0 1 1-3-3h3m12 0a3 3 0 1 1-3-3h3",
  pin: "M15 3l6 6-3 1-4 5v4l-9-9h4l5-4zM9.5 14.5 3 21",
  edit: "M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  upload: "M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5",
  sheet: "M5 2h10l5 5v15H5zM14 2v6h6M9 12l6 6m-6 0 6-6",
  refresh: "M20 10a8 8 0 1 0-1 7M20 4v6h-6",
  check: "M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9ZM8 12l3 3 5-6",
  help: "M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2.2c-1.7 1.1-2 1.4-2 2.8M12 17h.1",
  collapse: "M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6",
  expand: "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6",

  play: "M6 4v16l13-8Z",
  pause: "M6 5h4v14H6zm8 0h4v14h-4z",
  prev: "M5 5v14M19 5 8 12l11 7z",
  next: "M19 5v14M5 5l11 7-11 7z",
  search: "M18 10a8 8 0 1 0-16 0 8 8 0 1 0 16 0M16 16l5 5",
  filter: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zm6 10h4v4h-4z",
  plus: "M5 12h14M12 5v14",
  close: "M6 6l12 12M6 18 18 6",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  stats: "M5 19V9m7 10V4m7 15v-7",
  moon: "M21 14A9 9 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z",
  sun: "M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  gear: "M15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0M10 2h4l1 3 2 1 3-.5 2 4-2 2v2l2 2-2 4-3-.5-2 1-1 2h-4l-1-2-2-1-3 .5-2-4 2-2v-2l-2-2 2-4 3 .5 2-1Z",
  listPlus: "M3 5h16M3 11h10M3 17h7m8-4v8m-4-4h8",
  more: "M4 12h.3m7.7 0h.3m7.7 0h.3",
  chevron: "m6 9 6 6 6-6",
  down: "M12 4v16m-6-6 6 6 6-6",
  up: "M12 20V4m-6 6 6-6 6 6",
  screen: "M2 5h20v14H2z",
  repeat: "M4 11V9q0-3 3-3h13l-3-3m3 3-3 3M20 13v2q0 3-3 3H4l3 3m-3-3 3-3",
};
function icon(n) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML =
    '<path d="' +
    paths[n] +
    '" stroke-width="' +
    (n === "more" ? 4 : 1.85) +
    '" fill="' +
    (["play", "pause", "next", "prev"].includes(n) ? "currentColor" : "none") +
    '"/>';
  return svg;
}
function mark(b, n, title) {
  b.replaceChildren(icon(n));
  b.title = title;
  b.setAttribute("aria-label", title);
  return b;
}
function ib(n, title, fn) {
  return mark(btn("", fn), n, title);
}
for (const b of document.querySelectorAll("[data-icon]")) {
  if (!b.textContent && b.title) mark(b, b.dataset.icon, b.title);
  else b.prepend(icon(b.dataset.icon));
}
function read(k, other) {
  try {
    return JSON.parse(localStorage.getItem("gameSongPlayer." + k) ?? "null") ?? other;
  } catch {
    return other;
  }
}
function write(k, v) {
  try {
    localStorage.setItem("gameSongPlayer." + k, JSON.stringify(v));
    return true;
  } catch {
    notify("保存できません。ブラウザの空き容量をご確認ください");
    return false;
  }
}
let timeout;
function notify(t, undo) {
  clearTimeout(timeout);
  const box = $("toast");
  box.hidden = false;
  box.replaceChildren(el("span", t));
  if (undo)
    box.append(
      btn("元に戻す", () => {
        box.hidden = true;
        undo();
      }),
    );
  timeout = setTimeout(() => (box.hidden = true), undo ? 8000 : 3500);
}
function closeButton(d) {
  let b = ib("close", "閉じる", () => d.close());
  b.className = "close";
  d.prepend(b);
}
document.querySelectorAll("dialog").forEach(closeButton);
function modal(title) {
  let d = el("dialog");
  d.append(el("h2", title));
  closeButton(d);
  document.body.append(d);
  d.onclose = () => d.remove();
  d.showModal();
  return d;
}
function div(cls, ...children) {
  let d = el("div");
  d.className = cls;
  d.append(...children);
  return d;
}
function action(label, fn) {
  let b = btn(label, fn);
  b.className = "action";
  return b;
}
function paintTheme(dark) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}
$("theme")?.remove();
paintTheme(read("dark", matchMedia("(prefers-color-scheme:dark)").matches));
const useWindowFill = () => read("windowFill.v1", false);
function fullscreenSetting() {
  const label = el("label"), check = el("input");
  check.id = "useWindowFill";
  check.type = "checkbox";
  check.checked = useWindowFill();
  check.onchange = () => {
    if (!write("windowFill.v1", check.checked)) check.checked = useWindowFill();
  };
  label.className = "themeSetting";
  label.append(check, "疑似全画面表示を使用する");
  return div("", label, el("small", "ブラウザの表示領域に広げます。PCでは先にF11を押すとアドレスバーも隠せます。"));
}
function themeSetting() {
  const label = el("label"), check = el("input");
  check.id = "theme";
  check.type = "checkbox";
  check.checked = document.documentElement.dataset.theme === "dark";
  check.onchange = () => {
    paintTheme(check.checked);
    write("dark", check.checked);
  };
  label.className = "themeSetting";
  label.append(check, "ダークモード");
  return label;
}
for (const [id, dialog] of [
  ["dataMenu", "data"],
  ["terms", "legal"],
  ["contactMenu", "contact"],
])
  if ($(id)) $(id).onclick = () => $(dialog).showModal();
const isDemo = (r) => demoSongs.includes(r);
const fields = {
  game: "ゲーム名",
  brand: "ブランド名",
  singer: "歌手名",
  lyricist: "作詞者",
  composer: "作曲者",
  titleFilter: "曲名",
  tag: "タグ",
  release: "発売日",
  distribution: "流通",
  age: "年齢",
  medium: "媒体",
  officialClass: "公式区分",
  videoType: "映像種別",
  relatedBrand: "関係ブランド",
};
// 公開画面とログイン後の管理画面で同じ絞り込み・並べ替えを提供。
for (const id of ["lyricist", "composer"]) {
  const label = el("label", fields[id]);
  const input = el("input");
  input.id = id;
  label.append(input);
  const anchor = $("titleFilter")?.closest("label");
  if (anchor) anchor.before(label);
  else $("filterFields").append(label);
  $("sort").add(new Option(fields[id], fields[id]), $("sort").querySelector('[value="shuffle"]'));
}
// 再生形式は端末の索引から得る表示専用項目。Excel・曲の保存データには追加しない。
const formatColumn = "再生形式";
const audioFormats = new Set(["MP3", "M4A", "FLAC"]);
const videoFormats = new Set(["MP4", "WebM", "AVI", "MPG", "MPEG", "WMV", "MKV"]);
function playbackFormat(r) {
  if (isDemo(r)) return "デモ";
  const cloud = driveId(r.動画URL);
  if (cloud) {
    const format = drive.format(cloud);
    return format === "WEBM" ? "WebM" : format;
  }
  const id = localVideoId(r.動画URL);
  if (!id) return "YouTube";
  const value = localMedia.format(id);
  return value === "WEBM" ? "WebM" : value || "未検出";
}
function formatMatches(r, filter) {
  const value = playbackFormat(r);
  if (filter === "audio") return audioFormats.has(value);
  if (filter === "video") return videoFormats.has(value);
  return value === filter;
}
const formatFilter = el("select");
formatFilter.id = "playbackFormat";
formatFilter.add(new Option("すべて", ""));
formatFilter.add(new Option("動画のみ（PC）", "video"));
formatFilter.add(new Option("音声のみ", "audio"));
formatFilter.add(new Option("YouTubeのみ", "YouTube"));
const formatLabel = el("label", formatColumn);
formatLabel.append(formatFilter);
const kindLabel = $("kind")?.closest("label");
if (kindLabel) kindLabel.before(formatLabel);
else $("filterFields").prepend(formatLabel);
$("sort").add(new Option(formatColumn, formatColumn), $("sort").querySelector('[value="shuffle"]'));
const ratingFilter=el("select");
ratingFilter.id="ratingFilter";
ratingFilter.add(new Option("指定なし",""));
ratingFilter.add(new Option("未評価","0"));
for(let i=1;i<=5;i++)ratingFilter.add(new Option("★ "+i+" 以上",String(i)));
const ratingLabel=el("label","評価");
ratingLabel.append(ratingFilter);
$("filterFields").append(ratingLabel);
$("sort").add(new Option("評価","評価"),$("sort").querySelector('[value="shuffle"]'));
const inputs = [...$("filterFields").querySelectorAll("input,select")];
const defaults = Object.fromEntries(inputs.map((i) => [i.id, i.value]));
let filters = { ...defaults },
  tab = "all",
  limit = 60,
  results = [],
  tabSongs = [],
  tabEntries = [];
const orderKey = management ? "order.admin.v1" : "order.index.v1";
const poolDirection = management ? -1 : 1;
function initialDirection(column) {
  if (!column) return poolDirection;
  return column === "評価" || column === "発売日" ? -1 : 1;
}
function loadOrders() {
  const saved = read(orderKey, {});
  const allowed = new Set(Array.from($("sort").options, (option) => option.value));
  return Object.fromEntries(
    ["all", "favoriteFilter"].map((id) => {
      const order = saved[id];
      if (id === "all" && order?.column === "shuffle" && Array.isArray(order.keys))
        return [id, { column: "shuffle", direction: 1, keys: order.keys }];
      const valid =
        order?.column !== "shuffle" && (order?.column !== "manual" || Array.isArray(manualOrders[id]));
      if (valid && allowed.has(order?.column) && [1, -1].includes(order.direction))
        return [id, { column: order.column, direction: order.direction }];
      const column = "";
      return [id, { column, direction: initialDirection(column) }];
    }),
  );
}
const manualKey = management ? "positions.admin.v1" : "positions.index.v1";
const manualOrders = read(manualKey, {}) || {};
const orders = loadOrders();
const oldColKey = management ? "columns.admin.v2" : "columns.index.v2";
const colKey = management ? "columns.admin.v3" : "columns.index.v3";
const base = [
  "ブランド名",
  "ゲーム名",
  "楽曲区分",
  "歌手名",
  "発売日",
  formatColumn,
  "タグ",
  ...creditColumns,
  ...extraColumns,
  ...(management ? ["公開"] : []),
];
const initialCols = {
  order: base.slice(),
  shown: base.slice(0, 6),
};
function loadColumns() {
  // 旧設定の2番目がライブラリ。表示列と並び順をそのまま全タブで使う。
  const config = read(colKey, null) ?? read(oldColKey, null)?.[1];
  if (!Array.isArray(config?.order) || !Array.isArray(config.shown)) return structuredClone(initialCols);
  const order = [...new Set(config.order.map(currentColumn).filter((c) => base.includes(c)))];
  const visible = new Set(config.shown.map(currentColumn));
  const shown = order.filter((c) => visible.has(c));
  for (const c of base) {
    if (order.includes(c)) continue;
    if (c === formatColumn) order.splice(order.indexOf("発売日") + 1, 0, c);
    else order.push(c);
    if (initialCols.shown.includes(c)) shown.push(c);
  }
  if (config.order.includes(oldBrandColumn) || config.shown.includes(oldBrandColumn))
    write(colKey, { order, shown });
  return { order, shown };
}
let columns = loadColumns();
function customBackup() {
  flush();
  return { metrics: read("metrics", {}) };
}
function restoreCustom(data) {
  if (data?.metrics && typeof data.metrics === "object") {
    let m = read("metrics", {});
    for (const [k, v] of Object.entries(data.metrics))
      if (/^(seconds|\d{4}-\d{2})$/.test(k) && Number.isFinite(v)) m[k] = Math.max(m[k] || 0, v);
    write("metrics", m);
  }
}
function category(r) {
  return r.楽曲区分 || r.使用 || "";
}
function releaseYear(r) {
  return (
    String(r.発売日 ?? "")
      .trim()
      .match(/^[1-9]\d{3}/)?.[0] ?? ""
  );
}
function tags(r) {
  return String(r.タグ || "")
    .split(/[,、，;；]/)
    .map((v) => v.trim())
    .filter(Boolean);
}
function demoMode() {
  return !management && !catalog.length && !personalSongs.length;
}
function pool(source = filters.source) {
  if (management) return adminPool(source);
  if (source === "demo") return demoSongs;
  if (source === "public") return publicSongs;
  if (source === "personal") return personalSongs;
  return demoMode() ? demoSongs : songs.filter((r) => !isDemo(r));
}
const searchColumns = songColumns;
const searchIndex = new WeakMap();
function singerText(r) {
  return String(r.歌手名 ?? "").trim() || "歌手不明";
}
function matchSong(criteria, query) {
  const words = searchKana(query).split(/\s+/).filter(Boolean);
  const filters = criteria;
  return (r) => {
    if (filters.ratingFilter && (filters.ratingFilter === "0" ? libraryTools.score(r)>0 : libraryTools.score(r)<+filters.ratingFilter)) return false;
    if (filters.playbackFormat && !formatMatches(r, filters.playbackFormat)) return false;
    const year = Number(String(r.発売日 || "").slice(0, 4));
    if ((filters.from && year < +filters.from) || (filters.until && (!year || year > +filters.until)))
      return false;
    if (
      filters.kind &&
      !(filters.kind === "その他"
        ? !["OP", "ED", "挿入歌", "イメージソング", "BGM"].includes(category(r))
        : norm(category(r)) === norm(filters.kind))
    )
      return false;
    if (
      !Object.entries(fields).every(([k, c]) => {
        const value = filters[k];
        if (!value) return true;
        if (c === "歌手名" && !norm(r.歌手名)) return singerText(r).includes(value);
        if (c === "公式区分") return norm(r[c]) === norm(value);
        return matchesFilter(r, c, value);
      })
    )
      return false;
    if (!words.length) return true;
    if (!searchIndex.has(r))
      searchIndex.set(
        r,
        searchKana(searchColumns.map((c) => (c === "歌手名" ? singerText(r) : r[c])).join(" ")),
      );
    return words.every((w) => searchIndex.get(r).includes(w));
  };
}
function hasFilters(f) {
  return Object.keys(defaults).some((k) => f[k] !== defaults[k]);
}
function orderedSongs(rows, id = "all") {
  const { column: col, direction } = orders[id];
  if (!col) return direction === poolDirection ? rows : rows.reverse();
  if (col === "manual" || col === "shuffle") {
    const keys = col === "shuffle" ? orders[id].keys : manualOrders[id];
    const rank = new Map((keys || []).map((k, i) => [k, i]));
    return rows.sort(
      (a, b) => direction * ((rank.get(key(a)) ?? rank.size) - (rank.get(key(b)) ?? rank.size)),
    );
  }
  return rows.sort((r, s) => compareSongs(r, s, col, direction));
}
function compareSongs(r, s, col, direction) {
  if (col === "評価") return direction*(libraryTools.score(r)-libraryTools.score(s));
  if (col === formatColumn) return direction * collator.compare(playbackFormat(r), playbackFormat(s));
  const x = sortValue(r, col),
    y = sortValue(s, col);
  return !x || !y ? Number(!x) - Number(!y) : direction * collator.compare(x, y);
}
function names(value, column) {
  const separator = column === "関係ブランド" ? /\s+[/／]\s+|[,、，;；]/ : /\s+[/／]\s+/;
  return String(value ?? "")
    .split(separator)
    .map((v) => v.trim())
    .filter(Boolean);
}
function relatedValues(r, c) {
  if (c === formatColumn) return [playbackFormat(r)];
  if (c === "発売日") return [releaseYear(r)].filter(Boolean);
  if (c === "歌手名") return names(singerText(r), c);
  if (c === "関係ブランド" || creditColumns.includes(c)) return names(r[c], c);
  if (c === "楽曲区分") return [String(category(r)).trim()].filter(Boolean);
  if (c === "タグ") return tags(r);
  if (c === "公開") return [isOfficial(r) ? "公開対象" : "対象外"];
  return [String(r[c] ?? "").trim()].filter(Boolean);
}
// 一覧とスマートタブで同じ一致条件を使用する。
function relatedMatch({ field: c, value, brand, demo, stats }) {
  const target = norm(value);
  if (stats) return r => {
    const h = history.get(key(r));
    if (stats === "metric") {
      if (value === "今月の再生") return h?.month === monthKey();
      if (isDemo(r) !== demo) return false;
      return value === "登録曲" || (value === "再生済み" ? !!h : !h);
    }
    const listening = stats === "listening";
    if (listening ? !statWeight(h, c) : isDemo(r)) return false;
    if (c === "ゲーム名" && norm(brand) !== norm(r.ブランド名)) return false;
    return statValues(r, c, listening).some(v => norm(v) === target);
  };
  return (s) => {
    if (demo !== isDemo(s)) return false;
    if (c === "ブランド名" || c === "関係ブランド")
      return norm(s.ブランド名) === target || relatedValues(s, "関係ブランド").some((v) => norm(v) === target);
    if (c === "ゲーム名" && norm(brand) !== norm(s.ブランド名)) return false;
    return relatedValues(s, c).some((v) => norm(v) === target);
  };
}
function related(r, c, value) {
  const related = { field: c, value, demo: isDemo(r) };
  if (c === "ゲーム名") related.brand = r.ブランド名 || "";
  const rows = songs.filter(relatedMatch(related));
  const label = c + "「" + value + "」" + (related.brand ? "（" + related.brand + "）" : "");
  showTracks(c === "発売日" ? value + "年発売の曲" : value, rows, undefined, value,
    { related, label, filters: {}, query: "" });
}
function showTracks(title, rows, playIndex = (i) => startList(rows, rows[i], null, i), suggestedName = "", rule) {
  const d = modal(title);
  d.className = "trackList";
  d.querySelector("h2").append(el("small", rows.length + "曲"));
  const play = (index) => {
    d.close();
    playIndex(index);
  };
  const list = div("trackResults");
  d.append(
    div(
      "row",
      btn("全曲再生", () => play(0)),
      btn("タブに一括登録", () => {
        d.close();
        chooseTabs(rows, suggestedName, rule);
      }),
    ),
    list,
  );
  for (const [index, s] of rows.entries()) {
    const info = trackInfo(s);
    info.onclick = (event) => {
      if (!event.target.closest("button")) play(index);
    };
    list.append(
      div(
        "row detail",
        ib("play", s.曲名 + " を再生", () => play(index)),
        info,
        ib("plus", "タブに追加", () => {
          d.close();
          chooseTabs([s]);
        }),
      ),
    );
  }
}
function addPublicActions(d, r) {
  const id = originalKey(r);
  if (!originals.get(id)) {
    d.append(el("p", "元の公開曲が見つからないため、この曲は自分用に変更できません。"));
    return;
  }
  const fields = publicChanges.get(id)?.fields || {};
  const message = el(
    "p",
    Object.keys(fields).length
      ? "このブラウザで編集した公開曲です。"
      : "公開曲への変更はこのブラウザだけに反映されます。",
  );
  message.setAttribute("role", "status");
  d.append(
    message,
    action("自分用に編集", () => {
      d.close();
      personalEdit(r);
    }),
    action("この曲を非表示にする", () => {
      if (
        !confirm(
          "「" + r.曲名 + "」を非表示にしますか？ 各タブでも非表示になります。「整理・管理」から再表示できます。",
        )
      )
        return;
      try {
        updatePublicChange(id, fields, true);
        d.close();
        notify("非表示にしました。「整理・管理」から再表示できます");
      } catch (e) {
        message.textContent = e.message;
      }
    }),
  );
  if (Object.keys(fields).length)
    d.append(
      action("元の曲情報に戻す", () => {
        if (!confirm("「" + r.曲名 + "」の編集を取り消して公開中の情報に戻しますか？")) return;
        try {
          updatePublicChange(id, {});
          d.close();
          notify("元の曲情報に戻しました");
        } catch (e) {
          message.textContent = e.message;
        }
      }),
    );
}
function managePublicChanges() {
  const d = modal("公開曲の編集・非表示");
  const list = div("publicChanges");
  const message = el("p");
  message.setAttribute("role", "status");
  d.append(list, message);
  function draw() {
    list.replaceChildren();
    if (!publicChanges.size) list.append(el("p", "編集・非表示にした公開曲はありません。"));
    for (const { id, fields, hidden } of publicChanges.values()) {
      const original = originals.get(id);
      const name = fields.曲名 || original?.曲名 || "配信停止中の曲";
      const info = div(
        "trackInfo",
        el("strong", name),
        div(
          "meta",
          el(
            "span",
            [
              original?.ゲーム名,
              original && singerText(original),
              hidden && "非表示",
              Object.keys(fields).length && "編集済み",
              !original && "現在は未配信",
            ]
              .filter(Boolean)
              .join(" ・ "),
          ),
        ),
      );
      function change(restore) {
        if (!restore && !confirm("「" + name + "」の自分用の設定を解除しますか？")) return;
        try {
          updatePublicChange(id, restore ? fields : {});
          message.textContent = restore ? "非表示を解除しました" : "自分用の設定を解除しました";
          draw();
        } catch (e) {
          message.textContent = e.message;
        }
      }
      const row = div("row", info);
      if (hidden) row.append(btn("再表示", () => change(true)));
      if (Object.keys(fields).length) row.append(btn("元に戻す", () => change(false)));
      list.append(row);
    }
  }
  draw();
}
function details(r) {
  const d = modal(r.曲名);
  const summary = div("meta");
  if (r.発売日) summary.append(el("span", r.発売日));
  for (const c of [
    formatColumn,
    "楽曲区分",
    "タグ",
    "流通",
    "年齢",
    "媒体",
    ...videoColumns,
    ...(management ? ["公開"] : []),
  ]) {
    if (relatedValues(r, c).length) summary.append(relatedLinks(r, c));
  }
  d.append(summary);
  for (const c of ["ゲーム名", "歌手名", ...creditColumns, "ブランド名", "関係ブランド", "発売日"])
    for (const value of relatedValues(r, c))
      d.append(
        action((c === "発売日" ? "発売年" : c) + "　" + value + "　›", () => {
          d.close();
          related(r, c, value);
        }),
      );
  d.append(
    action("次に再生", () => {
      playNext(r);
      d.close();
    }),
    action("タブを選んで追加", () => {
      d.close();
      chooseTabs([r]);
    }),
  );
  if (management) addAdminActions(d, r);
  else if (publicSongs.includes(r)) addPublicActions(d, r);
  if (isPersonal(r))
    d.append(
      action("曲を編集", () => {
        d.close();
        personalEdit(r);
      }),
      action("曲を削除", () => {
        d.close();
        personalDelete(r);
      }),
    );
}
function relatedLinks(r, c, values = relatedValues(r, c)) {
  const container = el("span");
  values.forEach((value, i) => {
    if (i) container.append(c === "タグ" ? "、" : " / ");
    const button = btn(value, (event) => {
      event.stopPropagation();
      button.closest("dialog")?.close();
      related(r, c, value);
    });
    button.className = "creditLink";
    button.title = value + " の曲一覧";
    container.append(button);
  });
  return container;
}
// ライブラリ・関連曲一覧・プレイヤーで同じ表示設定と値を使う。
function displayedFields(r) {
  // 曲名は常に先頭に表示し、残りの項目だけ表示設定に従う。
  const visible = columns.order.filter((c) => columns.shown.includes(c));
  return ["曲名", ...visible].map((c) => [c, relatedValues(r, c)]).filter(([, values]) => values.length);
}
function trackInfo(r, jacket = false) {
  const fields = jacket
    ? ["曲名", "歌手名"].map(c => [c, relatedValues(r, c)])
    : displayedFields(r);
  const main = fields[0];
  const title = el("strong");
  const d = div("trackInfo", div("songTitle", title));
  if (!main) {
    title.textContent = "未設定";
    return d;
  }
  const meta = div("meta");
  for (const field of fields) {
    const [c, values] = field;
    if (c === "曲名") {
      title.textContent = values[0];
      continue;
    }
    const item = relatedLinks(r, c, values);
    if (c === "楽曲区分") item.className = "category";
    if (c === "ブランド名") item.className = "secondary";
    if (c === "発売日") item.className = "releaseYear";
    if (c === "タグ") item.className = "trackTags";
    if (field === main) title.append(item);
    else meta.append(item);
  }
  if (jacket) {
    const game = relatedValues(r, "ゲーム名");
    if (game.length) {
      const line = relatedLinks(r, "ゲーム名", game);
      line.className = "jacketGame";
      d.append(line);
    }
    title.title = r.曲名;
    meta.title = singerText(r);
  }
  if (meta.childElementCount) d.append(meta);
  return d;
}
function isCurrentRow(entry) {
  return sequence?.source === tab && (tab === "all" ? current?.r === entry.song : current?.entry === entry);
}
function songRow(entry, index) {
  const r = entry.song;
  const live = isCurrentRow(entry);
  const playButton = ib(live && isPlaying() ? "pause" : "play", r.曲名 + " を再生／一時停止", () => {
    if (live && active) togglePlay();
    else startList(tabSongs, r, tab, index);
  });
  playButton.className = "coverBtn";
  libraryPictures.watch(playButton, r);
  const jacket = $("rows").classList.contains("jackets");
  const info = trackInfo(r, jacket);
  if (!moving && !isDemo(r)) libraryTools.actions(info,r);
  if (entry?.error) info.append(el("small", "再生不可 ・ " + entry.error));
  info.title = r.曲名 + " を再生";
  info.onclick = (event) => {
    if (event.target.closest("button")) return;
    if (moving) info.parentElement.querySelector(".moveCheck input")?.click();
    else if (!live || !isPlaying()) playButton.click();
  };
  const row = div(
    "song" + (live ? " live" : ""),
    playButton,
    info,
    tab === "all" || getTab(tab)?.rule ? addButton(r) : ib("close", "このタブから外す", () => removeEntries(new Set([entry]))),
    management
      ? ib("more", r.曲名 + " を編集", () => edit(r))
      : isPersonal(r) || (publicSongs.includes(r) && originals.has(originalKey(r)))
        ? ib("more", isPersonal(r) ? "個人追加曲を編集" : "自分用に編集", () => personalEdit(r))
        : ib("more", "曲の詳細・次に再生", () => details(r)),
  );
  if (jacket) {
    const rating = info.querySelector(".rateSong");
    if (rating) info.after(rating);
    const error = info.querySelector("small");
    if (error) error.title = error.textContent;
  }
  if (management) row.lastElementChild.className = "editSong";
  attachPositionControls(row, tab === "all" ? r : entry);
  return row;
}
const views = new Map();
const mobile = matchMedia("(max-width:980px)");
function visibleEntries(list, criteria, query) {
  const match = matchSong(criteria, query);
  if (!list) return orderedSongs(pool(criteria.source).filter(match)).map((song) => ({ song }));
  const allowed = criteria.source === "all" ? null : new Set(pool(criteria.source));
  const visible = list.entries.filter((e) => e.song && (!allowed || allowed.has(e.song)) && match(e.song));
  // 再検索・変換版の切替後も、端末で使用する形式の順を再生順に反映する。
  if ([formatColumn,"評価"].includes(list.order?.column))
    visible.sort((a, b) => compareSongs(a.song, b.song, list.order.column, list.order.direction));
  return visible;
}
function render() {
  if (!initialized) return;
  const list = getTab(tab);
  tabEntries = visibleEntries(list, filters, $("query").value);
  syncTabOrder();
  tabSongs = results = tabEntries.map((e) => e.song);
  updateDeck();
  if (management) updateAdminControls();
  const filtered = hasFilters(filters);
  $("count").textContent = results.length + "曲";
  $("filter").setAttribute("aria-pressed", filtered);
  $("reset").hidden = !filtered && !$("query").value;
  $("selectionMenu").disabled = !moving && !results.length;
  $("addall").disabled = !results.length;
  updatePositionTools(list ? tabEntries : results);
  const missing = list?.entries.filter((e) => !e.song).length;
  $("notice").textContent = missing
    ? "現在この画面で利用できない曲が" + missing + "曲あります"
    : !list && (filters.source === "demo" || (demoMode() && filters.source === "all"))
      ? "デモ曲を表示中 ・ 「曲を登録」で自分の曲を登録"
      : "";
  const pane = $("rows");
  libraryTools.layout();
  libraryPictures.reset();
  pane.replaceChildren();
  if (!results.length) {
    pane.append(
      div(
        "empty",
        list && !list.rule && !list.entries.length
          ? "タブ名の右の曲数で追加先を指定し、「すべて」で曲の＋を押してください"
          : "該当する曲がありません",
      ),
    );
    if (!management && [...publicChanges.values()].some((change) => change.hidden))
      pane.append(action("非表示にした公開曲を確認", managePublicChanges));
  }
  tabEntries.slice(0, limit).forEach((entry, index) => pane.append(songRow(entry, index)));
  $("more").hidden = results.length <= limit;
}
function refresh() {
  limit = 60;
  render();
}
function setTab(id) {
  if (id !== "all" && !getTab(id)) return;
  clearTimeout(delay);
  stopMoving();
  views.set(tab, { filters, query: $("query").value });
  tab = id;
  const view = views.get(tab);
  filters = view?.filters || { ...defaults };
  $("query").value = view?.query || "";
  syncOrder();
  drawTabs();
  refresh();
}
$("more").onclick = () => {
  limit += 60;
  render();
};
let delay;
$("query").oninput = () => {
  clearTimeout(delay);
  delay = setTimeout(refresh, 110);
};
// 選択中の値をもう一度選んでも change が起きないため、シャッフル時だけ再実行用の項目を出す。
const shuffleAgain = new Option("再シャッフル", "reshuffle");
shuffleAgain.hidden = true;
$("sort").add(shuffleAgain, $("sort").querySelector('[value="manual"]'));
function syncOrder() {
  const list = getTab(tab);
  const { column, direction } = list ? list.order || { column: "", direction: 1 } : orders.all;
  $("sort").options[0].textContent = list ? "元の順番" : "登録順";
  $("sort").querySelector('[value="manual"]').hidden = !!list || !Array.isArray(manualOrders.all);
  shuffleAgain.hidden = column !== "shuffle";
  $("direction").hidden = column === "shuffle";
  $("sort").value = column;
  showDirection($("direction"), direction);
}
function showDirection(button, direction) {
  button.dataset.icon = direction === 1 ? "down" : "up";
  mark(button, button.dataset.icon, direction === 1 ? "昇順（降順に変更）" : "降順（昇順に変更）");
}
function revealCurrentRow() {
  if (!current || sequence?.source !== tab) return;
  const index = tabEntries.findIndex(isCurrentRow);
  if (index < 0) return;
  // 60曲ずつの追加表示をまたいでも、再生行と次の行まで表示できるようにする。
  if (index + 1 >= limit && limit < tabEntries.length) {
    limit = Math.ceil((index + 2) / 60) * 60;
    render();
  }
  const playingEntry = current.entry;
  requestAnimationFrame(() => {
    if (current?.entry !== playingEntry || document.querySelector("dialog[open]")) return;
    const row = $("rows").querySelector(".song.live");
    if (!row || !row.getClientRects().length) return;
    const rect = row.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > innerHeight) row.scrollIntoView({ block: "center" });
  });
}
function setOrder(column, direction) {
  clearTimeout(delay);
  if (column === "shuffle" || column === "reshuffle") {
    shuffleTab();
  } else if (tab !== "all") {
    sortTab(column, direction);
  } else {
    orders.all = { column, direction };
    write(orderKey, orders);
    refresh();
  }
  syncOrder();
  revealCurrentRow();
}
$("sort").onchange = () => {
  const column = $("sort").value;
  setOrder(column, tab !== "all" && !column ? 1 : initialDirection(column));
};
$("direction").onclick = () => setOrder($("sort").value, $("direction").dataset.icon === "down" ? -1 : 1);
function fill(f) {
  formatFilter.length = 4;
  const detected = new Set(songs.map(playbackFormat));
  for (const format of [...videoFormats, ...audioFormats, "未検出", "ID重複", "デモ"]) {
    if (detected.has(format) || f.playbackFormat === format)
      formatFilter.add(new Option(format, format));
  }
  const kind = $("kind");
  const options = new Set([...kind.options].map((o) => o.value));
  for (const value of [...songs.map(category), f.kind]) {
    if (!value || options.has(value)) continue;
    options.add(value);
    kind.append(el("option", value));
  }
  for (const i of inputs) i.value = f[i.id] ?? defaults[i.id];
  $("filterError").textContent = "";
}
$("filter").onclick = () => {
  for (const [id, col] of [
    ["distributions", "流通"],
    ["ages", "年齢"],
    ["mediaTypes", "媒体"],
    ["videoTypes", "映像種別"],
    ["officialClasses", "公式区分"],
  ]) {
    const values = [...new Set(songs.map((r) => String(r[col] ?? "").trim()).filter(Boolean))];
    $(id).replaceChildren(...values.sort(collator.compare).map((v) => el("option", v)));
  }
  $("tags").replaceChildren(...[...new Set(songs.flatMap(tags))].map((t) => el("option", t)));
  fill(filters);
  $("filters").showModal();
  $("filterFields").scrollTop = 0;
};
$("apply").onclick = () => {
  if (!inputs.every((i) => i.reportValidity())) return;
  if ($("from").value && $("until").value && +$("from").value > +$("until").value) {
    $("filterError").textContent = "開始年は終了年以前にしてください";
    return;
  }
  const next = Object.fromEntries(inputs.map((i) => [i.id, i.value.trim()]));
  if (next.release) {
    try {
      if (next.release.length < 4) throw Error();
      next.release = normalizeDate(next.release);
    } catch {
      $("filterError").textContent = "発売日は年または年月日で入力してください（例 2025、2025/07/25）";
      $("release").focus();
      return;
    }
  }
  filters = next;
  $("filters").close();
  refresh();
};
function resetLibrary() {
  setTab("all");
  $("reset").click();
}
$("reset").onclick = () => {
  $("query").value = "";
  filters = { ...defaults };
  refresh();
};
$("filterClear").onclick = () => fill(defaults);
const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });
const captionKey = management ? "captionAbove.admin" : "captionAbove.index";
function placeCaption(above) {
  // iframe 自体を移動すると動画が再読み込みされるので、曲情報だけを移動する。
  const screen = $("screen");
  const caption = document.querySelector("#deck .caption");
  if (above) screen.before(caption);
  else screen.after(caption);
}
placeCaption(read(captionKey, false) === true);
function captionSetting() {
  const controls = div("captionOptions");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "曲情報の位置");
  for (const [above, label] of [
    [true, "画面の上"],
    [false, "画面の下"],
  ]) {
    const button = btn(label, () => {
      placeCaption(above);
      write(captionKey, above);
      update();
    });
    controls.append(button);
  }
  function update() {
    const above = $("screen").previousElementSibling?.classList.contains("caption") ?? false;
    controls.children[0].setAttribute("aria-pressed", above);
    controls.children[1].setAttribute("aria-pressed", !above);
  }
  update();
  return div("captionSetting", el("strong", "曲情報の位置"), controls);
}
$("settings").onclick = () => {
  const d = modal("設定");
  const panel = div("settings");
  const section = el("section");
  const list = div("columnList");
  const selected = new Set();
  let arranging = false;
  const toggle = btn("", () => setArranging(!arranging));
  const heading = el("h3", "表示項目");
  heading.append(el("small", "全タブ共通"));
  const controls = moveControls("項目", selected, () => columns.order, draw, move);
  const toolbar = div("row columnToolbar", heading, controls.tools, toggle);
  const note = el("p", "リスト表示の項目と並び順を設定します。ジャケット一覧には適用されません。");
  section.append(toolbar, note, list);
  panel.append(section);
  const nav = div("preferenceNav");
  nav.setAttribute("aria-label", "設定の分類");
  const pages = div("preferencePages");
  d.append(nav, pages);
  function page(label, ...items) {
    const content = div("preferencePage", ...items);
    const button = btn(label, () => {
      for (const b of nav.children) b.setAttribute("aria-pressed", String(b === button));
      for (const child of pages.children) child.hidden = child !== content;
    });
    nav.append(button);
    pages.append(content);
  }
  page("画面表示", themeSetting(), libraryPictures.setting(), fullscreenSetting(), captionSetting(), tabRowSetting());
  page("表示項目", panel, action("列を初期設定に戻す", () => {
    columns = structuredClone(initialCols);
    setArranging(false);
    save();
  }));
  page("動画・音声", action("動画・音声フォルダ設定", localMedia.open),
    ...(typeof drive==="undefined" ? [] : [action("Googleドライブ設定", drive.open)]),
    action("MP3タグの割り当て", mediaTools.mapping));
  page("その他", el("h3", "キーボードショートカット"),
    ...["Space　再生・停止", "← ／ →　前の曲・次の曲", "R　リピート", "F　シアターモード", "/　検索"].map(t => el("p", t)));
  nav.firstChild.click();

  function save() {
    write(colKey, columns);
    render();
  }
  function setArranging(on) {
    arranging = on;
    selected.clear();
    panel.classList.toggle("arranging", on);
    toggle.replaceChildren(...(on ? ["完了"] : [icon("edit"), "位置を変更"]));
    toggle.classList.toggle("primary", on);
    controls.tools.hidden = !on;
    draw();
  }
  function move(direction) {
    columns.order = reorderSelected(columns.order, selected, direction);
    draw();
    save();
    const active = list.querySelectorAll("input:enabled:checked");
    const edge = direction === "up" ? active[0] : active[active.length - 1];
    edge?.parentElement.scrollIntoView({ block: "nearest" });
  }
  function draw() {
    list.replaceChildren();
    const { order, shown } = columns;
    for (const col of order) {
      const box = el("input");
      box.type = "checkbox";
      box.checked = shown.includes(col);
      box.disabled = arranging;
      box.id = "visible-" + col;
      const label = el("label", col);
      const row = div("columnItem", box, label);
      if (arranging) {
        const select = controls.checkbox(col, col);
        select.id = "move-" + col;
        label.htmlFor = select.id;
        box.setAttribute("aria-label", col + "の表示設定");
        row.prepend(select);
      } else {
        label.htmlFor = box.id;
        box.onchange = () => {
          if (box.checked) shown.push(col);
          else shown.splice(shown.indexOf(col), 1);
          save();
        };
      }
      list.append(row);
    }
    controls.update();
  }
  setArranging(false);
};
function historyList() {
  return [...history].map(([k, v]) => [resolveKey(k), v]).filter(([r]) => r);
}
$("history").onclick = () => {
  refreshPrefs();
  const d = modal("再生履歴"),
    list = div("history"),
    sort = el("select");
  sort.setAttribute("aria-label", "履歴の順序");
  sort.append(el("option", "最近再生した曲"), el("option", "再生回数ランキング"));
  const clear = btn("履歴をクリア", () => {
    if (confirm("再生履歴・回数・再生時間を消去しますか？")) {
      history.clear();
      savePrefs();
      libraryTools.updateSmart(true);
      render();
      elapsedSeconds = 0;
      write("metrics", {});
      paint();
    }
  });
  d.append(div("row", sort, clear), list);
  function paint() {
    const a = historyList().sort((a, b) =>
      sort.selectedIndex ? b[1].count - a[1].count : b[1].last - a[1].last,
    );
    list.replaceChildren();
    if (!a.length) list.append(el("p", "まだ再生履歴がありません"));
    for (const [r, h] of a)
      list.append(
        action(
          r.曲名 +
            " ／ " +
            singerText(r) +
            "　" +
            h.count +
            "回　" +
            new Date(h.last).toLocaleDateString("ja-JP"),
          () => {
            d.close();
            single(r);
          },
        ),
      );
  }
  sort.onchange = paint;
  paint();
};
function monthKey() {
  let d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}
// 集計の数値と、一覧・タブへ渡す曲を同じグループから作る。
function statWeight(h, field) {
  if (field === "今月の曲") return h?.month === monthKey() ? h.monthCount : 0;
  return h?.count;
}
function statValues(r, field, listening) {
  let values;
  if (field === "年代") {
    const year = releaseYear(r);
    values = year ? [year.slice(0, 3) + "0年代"] : [];
  } else if (field === "今月の曲") values = [r.曲名];
  else if (listening && field === "歌手名") values = [singerText(r)];
  else values = relatedValues(r, field);
  return !values.length && !listening ? ["未設定"] : values;
}
function statGroups(rows, field, listening = false) {
  const groups = new Map();
  for (const r of rows) {
    const weight = listening ? statWeight(history.get(key(r)), field) : 1;
    if (!weight) continue;
    const values = statValues(r, field, listening);
    const seen = new Set();
    for (const value of values) {
      const detail = field === "ゲーム名" ? r.ブランド名 || "" : "";
      const id = JSON.stringify([norm(value), norm(detail)]);
      if (!value || seen.has(id)) continue;
      seen.add(id);
      if (!groups.has(id)) groups.set(id, { name: value, detail, field, listening, count: 0, tracks: [] });
      const group = groups.get(id);
      group.count += weight;
      group.tracks.push(r);
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || collator.compare(a.name, b.name));
}
$("stats").onclick = () => {
  flush();
  refreshPrefs();
  const d = modal("統計");
  d.className = "statsDialog";
  d.setAttribute("aria-label", "統計");
  const library = orderedSongs(pool("all").filter((r) => !isDemo(r)));
  const listened = historyList()
    .sort((a, b) => b[1].count - a[1].count)
    .map(([r]) => r);
  const played = library.filter((r) => history.has(key(r)));
  const unplayed = library.filter((r) => !history.has(key(r)));
  const listening = btn("リスニング統計", () => draw(true));
  const registered = btn("登録曲統計", () => draw(false));
  const content = div("statsContent");
  d.append(div("statsSwitch", listening, registered), content);
  function browse(label, tracks, field = "", brand = "", stats = "metric") {
    d.close();
    const related = { stats, field, brand, value: label, demo: isDemo(tracks[0]) };
    const prefix = stats === "listening" ? "リスニング統計" : "登録曲統計";
    const title = field ? prefix + "・" + field + "「" + label + "」" + (brand ? "（" + brand + "）" : "") : label;
    showTracks(label, tracks, undefined, label, { related, label: title, filters: {}, query: "" });
  }
  function metric(label, value, tracks) {
    const tile = tracks ? btn("", () => browse(label, tracks)) : el("div");
    if (tracks) tile.disabled = !tracks.length;
    tile.append(el("small", label), el("strong", value));
    return tile;
  }
  function row({ name, detail, count, tracks, field, listening }, max, unit) {
    const b = btn("", () => browse(name, tracks, field, detail, listening ? "listening" : "registered"));
    b.className = "statLabel";
    const title = el("span", name);
    if (detail) title.append(el("small", detail));
    const amount = el("strong", count.toLocaleString("ja-JP") + unit);
    const bar = div("statBar", el("i"));
    bar.firstChild.style.width = (100 * count) / max + "%";
    b.append(title, amount, bar);
    return div("statRow", b);
  }
  function draw(isListening) {
    listening.setAttribute("aria-pressed", isListening);
    registered.setAttribute("aria-pressed", !isListening);
    content.replaceChildren();
    const list = div("statResults");
    if (isListening) {
      const m = read("metrics", {}),
        seconds = m.seconds || 0;
      const month = listened.filter((r) => history.get(key(r))?.month === monthKey());
      const all = demoMode() ? demoSongs : library;
      const playedHere = demoMode() ? all.filter((r) => history.has(key(r))) : played;
      const total = playedHere.length;
      content.append(
        div(
          "statTiles",
          metric("総再生時間", Math.floor(seconds / 60) + "分 " + Math.floor(seconds % 60) + "秒"),
          metric("今月の再生", (m[monthKey()] || 0) + "回", month),
          metric("再生済み", total + " / " + all.length + "曲", playedHere),
        ),
        div(
          "statHeading",
          el(
            "small",
            "再生履歴 " +
              listened.length +
              "曲　ライブラリの " +
              Math.round((100 * total) / Math.max(1, all.length)) +
              "% を再生",
          ),
        ),
        list,
      );
      if (!listened.length) list.append(el("p", "再生するとランキングが表示されます。"));
      for (const c of ["歌手名", "ブランド名", "年代", "今月の曲"]) {
        const top = statGroups(listened, c, true).slice(0, 5);
        if (!top.length) continue;
        const title = c + "ランキング";
        list.append(
          div("statHeading", el("h3", title)),
        );
        for (const group of top) list.append(row(group, top[0].count, "回"));
      }
    } else {
      const field = el("select");
      field.setAttribute("aria-label", "集計項目");
      for (const c of [
        "ブランド名",
        "ゲーム名",
        "歌手名",
        ...creditColumns,
        "発売日",
        "年代",
        formatColumn,
        "楽曲区分",
        "タグ",
        ...extraColumns,
        ...(management ? ["公開"] : []),
      ]) {
        const option = el("option", c === "発売日" ? "発売年" : c);
        option.value = c;
        field.append(option);
      }
      const search = el("input");
      search.type = "search";
      search.placeholder = "集計結果を検索";
      search.setAttribute("aria-label", search.placeholder);
      const summary = div("statHeading");
      content.append(
        div(
          "statTiles",
          metric("登録曲", library.length + "曲", library),
          metric("再生済み", played.length + "曲", played),
          metric("未再生", unplayed.length + "曲", unplayed),
        ),
        div("statControls", field, search),
        summary,
        list,
      );
      let groups;
      function filter() {
        const q = searchKana(search.value.trim());
        const shown = groups.filter((g) => searchKana(g.name + " " + g.detail).includes(q));
        const matches = new Set(shown.flatMap((g) => g.tracks));
        const label = field.selectedOptions[0].textContent;
        summary.replaceChildren(
          el("small", label + " " + shown.length + "件　対象 " + matches.size + "曲"),
        );
        list.replaceChildren();
        if (!shown.length)
          list.append(el("p", library.length ? "該当する項目がありません。" : "登録曲はありません。"));
        for (const group of shown) list.append(row(group, shown[0].count, "曲"));
        list.scrollTop = 0;
      }
      function regroup() {
        groups = statGroups(library, field.value);
        search.value = "";
        filter();
      }
      field.onchange = regroup;
      search.oninput = filter;
      regroup();
    }
    content.scrollTop = 0;
  }
  draw(true);
};
(() => {
  const layout = document.querySelector(".layout"),
    handle = document.getElementById("layoutResizer");
  const key = "gameSongPlayer.layoutRatio.v1",
    initial = 0.355,
    desktop = matchMedia("(min-width:981px)");
  let ratio = initial,
    dragging = false;
  try {
    const v = Number(localStorage.getItem(key));
    if (v > 0 && v < 1) ratio = v;
  } catch {}
  function bounds() {
    const c = getComputedStyle(layout);
    const width = layout.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - 16;
    return { width, min: 356, max: Math.max(356, width - 550) };
  }
  function apply() {
    if (!desktop.matches) {
      layout.style.removeProperty("--player-width");
      return;
    }
    const { width, min, max } = bounds();
    const px = Math.max(min, Math.min(max, width * ratio));
    layout.style.setProperty("--player-width", px + "px");
    handle.setAttribute("aria-valuemin", Math.round((100 * min) / width));
    handle.setAttribute("aria-valuemax", Math.round((100 * max) / width));
    handle.setAttribute("aria-valuenow", Math.round((100 * px) / width));
  }
  function save() {
    try {
      localStorage.setItem(key, String(ratio));
    } catch {}
  }
  function change(px) {
    const { width, min, max } = bounds();
    ratio = Math.max(min, Math.min(max, px)) / width;
    apply();
  }
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !desktop.matches) return;
    e.preventDefault();
    dragging = true;
    handle.setPointerCapture(e.pointerId);
    handle.classList.add("dragging");
    document.body.classList.add("layout-resizing");
  });
  handle.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const c = getComputedStyle(layout);
    change(
      e.clientX - layout.getBoundingClientRect().left - layout.clientLeft - parseFloat(c.paddingLeft) - 8,
    );
  });
  function finish() {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove("dragging");
    document.body.classList.remove("layout-resizing");
    save();
  }
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"])
    handle.addEventListener(event, finish);
  handle.addEventListener("dblclick", () => {
    ratio = initial;
    apply();
    save();
  });
  handle.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(e.key)) return;
    e.preventDefault();
    const { width, min, max } = bounds();
    if (e.key === "Enter") {
      ratio = initial;
      apply();
    } else
      change(
        e.key === "Home"
          ? min
          : e.key === "End"
            ? max
            : Math.max(min, Math.min(max, width * ratio)) + (e.key === "ArrowLeft" ? -16 : 16),
      );
    save();
  });
  new ResizeObserver(apply).observe(layout);
  desktop.addEventListener("change", apply);
  apply();
})();

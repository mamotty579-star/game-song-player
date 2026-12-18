const management = document.body.hasAttribute("data-admin");
const paths = {
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6M12 7v.5",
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
  star: "m12 2 3 6.6 7 .9-5.1 4.9 1.3 7.1L12 18l-6.2 3.5 1.3-7.1L2 9.5l7-.9z",
  search: "M18 10a8 8 0 1 0-16 0 8 8 0 1 0 16 0M16 16l5 5",
  filter: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zm6 10h4v4h-4z",
  plus: "M5 12h14M12 5v14",
  close: "M6 6l12 12M6 18 18 6",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  stats: "M5 19V9m7 10V4m7 15v-7",
  moon: "M21 14A9 9 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z",
  sun: "M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  gear: "M15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0M10 2h4l1 3 2 1 3-.5 2 4-2 2v2l2 2-2 4-3-.5-2 1-1 2h-4l-1-2-2-1-3 .5-2-4 2-2v-2l-2-2 2-4 3 .5 2-1Z",
  list: "M3 6h18M3 12h12M3 18h7m9-8v8a3 2 0 1 1-3-2h3",
  listPlus: "M3 5h16M3 11h10M3 17h7m8-4v8m-4-4h8",
  more: "M4 12h.3m7.7 0h.3m7.7 0h.3",
  folder: "M2 5h8l2 3h10v12H2Z",
  chevron: "m6 9 6 6 6-6",
  down: "M12 4v16m-6-6 6 6 6-6",
  up: "M12 20V4m-6 6 6-6 6 6",
  screen: "M2 5h20v14H2z",
  repeat: "M4 11V9q0-3 3-3h13l-3-3m3 3-3 3M20 13v2q0 3-3 3H4l3 3m-3-3 3-3",
  shuffle: "M3 6h3c6 0 6 12 12 12h3l-3-3m3 3-3 3M3 18h3q2 0 4-3m4-6q2-3 4-3h3l-3-3m3 3-3 3",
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
  mark($("theme"), dark ? "sun" : "moon", dark ? "ライトモード" : "ダークモード");
}
paintTheme(read("dark", matchMedia("(prefers-color-scheme:dark)").matches));
$("theme").onclick = () => {
  const dark = document.documentElement.dataset.theme !== "dark";
  paintTheme(dark);
  write("dark", dark);
};
for (const [id, dialog] of [
  ["dataMenu", "data"],
  ["terms", "legal"],
  ["playlistMenu", "playlistDialog"],
])
  if ($(id)) $(id).onclick = () => $(dialog).showModal();
const isDemo = (r) => demoSongs.includes(r);
const fields = {
  game: "ゲーム名",
  brand: "ブランド名",
  singer: "歌手名",
  titleFilter: "曲名",
  tag: "タグ",
  filterId: "曲ID",
  release: "発売日",
  distribution: "流通",
  age: "年齢",
  medium: "媒体",
  relatedBrand: "関連ブランド",
};
const inputs = [...$("filterFields").querySelectorAll("input,select")];
const defaults = Object.fromEntries(inputs.map((i) => [i.id, i.value]));
let filters = { ...defaults },
  queueFilters = { ...defaults },
  libraryQuery = "",
  queueQuery = "",
  tab = "all",
  limit = 60,
  queueLimit = 60,
  smart = read(management ? "smart.admin" : "smart", []),
  results = [],
  tabSongs = [],
  tabEntries = [];
const libraryTabs = ["all", "favoriteFilter", "brands", "works", "playlistTab"];
let playlistFilters = { ...defaults },
  playlistQuery = "";
function selectedPlaylist() {
  return playlists[$("playlistPicker").selectedIndex];
}
function tabSource() {
  return tab === "playlistTab" ? selectedPlaylist() : tab;
}
$("playlistPicker").onchange = () => {
  if (tab === "playlistTab") refresh();
};
$("manageLists").onclick = () => {
  $("plSelect").selectedIndex = $("playlistPicker").selectedIndex;
  $("playlistDialog").showModal();
};
const orderKey = management ? "order.admin.v1" : "order.index.v1";
const poolDirection = management ? -1 : 1; // 管理画面は曲ID降順、公開画面は登録順
function initialDirection(column) {
  if (!column) return poolDirection;
  return column === "発売日" ? -1 : 1;
}
function loadOrders() {
  const saved = read(orderKey, {});
  const allowed = new Set(Array.from($("sort").options, (option) => option.value));
  return Object.fromEntries(
    libraryTabs.map((id) => {
      const order = saved[id];
      const valid = order?.column !== "manual" || Array.isArray(manualOrders[id]);
      if (valid && allowed.has(order?.column) && [1, -1].includes(order.direction))
        return [id, { column: order.column, direction: order.direction }];
      const column = id === "brands" ? "ブランド名" : id === "works" ? "ゲーム名" : "";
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
  "曲名",
  "楽曲区分",
  "ゲーム名",
  "歌手名",
  "発売日",
  "ブランド名",
  "タグ",
  "曲ID",
  ...extraColumns,
  ...(management ? ["公開"] : []),
];
const initialCols = {
  order: base.slice(),
  shown: ["曲名", "楽曲区分", "ゲーム名", "歌手名", "発売日", "ブランド名"],
};
function loadColumns() {
  // 旧設定の2番目がライブラリ。表示列と並び順をそのまま全タブで使う。
  const config = read(colKey, null) ?? read(oldColKey, null)?.[1];
  if (!Array.isArray(config?.order) || !Array.isArray(config.shown)) return structuredClone(initialCols);
  const order = [...new Set(config.order.filter((c) => base.includes(c)))];
  const shown = order.filter((c) => config.shown.includes(c));
  for (const c of base) {
    if (order.includes(c)) continue;
    order.push(c);
    if (initialCols.shown.includes(c)) shown.push(c);
  }
  return shown.length ? { order, shown } : structuredClone(initialCols);
}
let columns = loadColumns();
function customBackup() {
  flush();
  return { smart, metrics: read("metrics", {}) };
}
function restoreCustom(data) {
  if (Array.isArray(data?.smart))
    for (const s of data.smart)
      if (
        typeof s?.name === "string" &&
        s.filters &&
        typeof s.query === "string" &&
        !smart.some((p) => p.name === s.name)
      )
        smart.push(s);
  if (data?.metrics && typeof data.metrics === "object") {
    let m = read("metrics", {});
    for (const [k, v] of Object.entries(data.metrics))
      if (/^(seconds|\d{4}-\d{2})$/.test(k) && Number.isFinite(v)) m[k] = Math.max(m[k] || 0, v);
    write("metrics", m);
  }
  write(management ? "smart.admin" : "smart", smart);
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
const searchColumns = management ? cols.filter((c) => c !== "曲ID") : cols;
const searchIndex = new WeakMap();
function inQueue() {
  return !$("queueBox").hidden;
}
function singerText(r) {
  return String(r.歌手名 ?? "").trim() || "歌手不明";
}
function matchSong(criteria, query) {
  const words = searchKana(query).split(/\s+/).filter(Boolean);
  const filters = criteria;
  return (r) => {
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
        if (c === "曲ID") return norm(songId(r)) === norm(value.replace(/^#/, ""));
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
function filteredQueue() {
  const query = inQueue() ? $("query").value : queueQuery;
  if (!query && !hasFilters(queueFilters)) return queue;
  const matches = matchSong(queueFilters, query);
  const allowed = queueFilters.source === "all" ? null : new Set(pool(queueFilters.source));
  return queue.filter((e) => (!allowed || allowed.has(e.song)) && matches(e.song));
}
function hasFilters(f) {
  return Object.keys(defaults).some((k) => f[k] !== defaults[k]);
}
function orderedSongs(rows) {
  const { column: col, direction } = orders[tab];
  if (!col) return direction === poolDirection ? rows : rows.reverse();
  if (col === "manual") {
    const rank = new Map((manualOrders[tab] || []).map((k, i) => [k, i]));
    return rows.sort(
      (a, b) => direction * ((rank.get(key(a)) ?? rank.size) - (rank.get(key(b)) ?? rank.size)),
    );
  }
  return rows.sort((r, s) => compareSongs(r, s, col, direction));
}
// 同じ曲を複数回保存した場合も、リスト内の位置で各行を区別する。
function playlistEntries() {
  const saved = selectedPlaylist();
  if (!saved) return [];
  const match = matchSong(filters, inQueue() ? libraryQuery : $("query").value);
  const allowed = filters.source === "all" ? null : new Set(pool());
  return saved.keys
    .map((k, slot) => ({ song: resolveKey(k), slot }))
    .filter(({ song }) => song && (!allowed || allowed.has(song)) && match(song));
}
function visible() {
  const match = matchSong(filters, inQueue() ? libraryQuery : $("query").value);
  return orderedSongs(
    pool().filter((r) => (tab !== "favoriteFilter" || favorites.has(key(r))) && match(r)),
  );
}
function compareSongs(r, s, col, direction) {
  const x = sortValue(r, col),
    y = sortValue(s, col);
  return !x || !y ? Number(!x) - Number(!y) : direction * collator.compare(x, y);
}
function toggleFavorite(r) {
  const k = key(r);
  refreshPrefs();
  if (favorites.has(k)) favorites.delete(k);
  else favorites.add(k);
  savePrefs();
  render();
  renderQueue();
}
function favoriteStar(r) {
  const on = favorites.has(key(r)),
    b = ib("star", r.曲名 + " をお気に入り" + (on ? "から解除" : "に追加"), () => toggleFavorite(r));
  b.className = "star";
  b.setAttribute("aria-pressed", on);
  return b;
}
function groupBy(rows, c) {
  const groups = new Map();
  for (const r of rows) {
    const k = JSON.stringify([c, norm(r[c]), c === "ゲーム名" ? norm(r.ブランド名) : ""]);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return groups;
}
function names(value, column) {
  const separator = column === "関連ブランド" ? /\s+[/／]\s+|[,、，;；]/ : /\s+[/／]\s+/;
  return String(value ?? "")
    .split(separator)
    .map((v) => v.trim())
    .filter(Boolean);
}
function relatedValues(r, c) {
  if (c === "発売日") return [releaseYear(r)].filter(Boolean);
  if (c === "歌手名") return names(singerText(r), c);
  if (c === "関連ブランド") return names(r[c], c);
  return [String(r[c] ?? "").trim()].filter(Boolean);
}
function related(r, c, value) {
  const target = norm(value);
  const rows = songs.filter((s) => {
    if (isDemo(r) !== isDemo(s)) return false;
    if (c === "ブランド名" || c === "関連ブランド")
      return (
        norm(s.ブランド名) === target || relatedValues(s, "関連ブランド").some((v) => norm(v) === target)
      );
    if (c === "ゲーム名" && norm(r.ブランド名) !== norm(s.ブランド名)) return false;
    return relatedValues(s, c).some((v) => norm(v) === target);
  });
  showTracks(
    c === "発売日" ? value + "年発売の曲" : value,
    rows,
    c === "ゲーム名" ? [r.ブランド名, r.発売日].filter(Boolean).join(" ・ ") : "",
  );
}
function showTracks(title, rows, subtitle = "") {
  const d = modal(title);
  if (subtitle) d.append(el("p", subtitle));
  d.append(
    div(
      "row",
      btn("全曲再生", () => {
        d.close();
        startList(rows);
      }),
      btn("「選択した曲」に追加", () => {
        enqueue(rows);
        d.close();
      }),
    ),
  );
  for (let s of rows)
    d.append(
      div(
        "row detail",
        ib("play", s.曲名 + " を再生", () => {
          d.close();
          startList(rows, s);
        }),
        el("span", [category(s), s.曲名, singerText(s)].filter(Boolean).join(" ・ ")),
        ib("plus", "「選択した曲」に追加", () => {
          enqueue([s]);
          d.close();
        }),
      ),
    );
}
function addPublicActions(d, r) {
  const id = songId(r);
  if (!originals.get(id)) {
    d.append(el("p", "一意の曲IDがないため、この曲は自分用に変更できません。"));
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
          "「" +
            r.曲名 +
            "」を非表示にしますか？ 選択した曲からも外れます。表示設定から再表示できます。",
        )
      )
        return;
      try {
        updatePublicChange(id, fields, true);
        d.close();
        notify("非表示にしました。表示設定から再表示できます");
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
      const name = fields.曲名 || original?.曲名 || "曲ID " + id;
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
  d.append(el("p", [r.発売日, category(r), ...tags(r)].filter(Boolean).join(" ・ ")));
  for (const c of ["ゲーム名", "歌手名", "ブランド名", "関連ブランド", "発売日"])
    for (const value of relatedValues(r, c))
      d.append(
        action((c === "発売日" ? "発売年" : c) + "　" + value + "　›", () => {
          d.close();
          related(r, c, value);
        }),
      );
  d.append(
    action("次に再生", () => {
      enqueue([r], true);
      d.close();
    }),
    action("「選択した曲」の末尾に追加", () => {
      enqueue([r]);
      d.close();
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
function relatedLinks(r, c) {
  const container = el("span");
  relatedValues(r, c).forEach((value, i) => {
    if (i) container.append(" / ");
    const button = btn(value, (event) => {
      event.stopPropagation();
      related(r, c, value);
    });
    button.className = "creditLink";
    container.append(button);
  });
  return container;
}
function trackInfo(r) {
  const conf = columns;
  const visible = conf.order.filter((c) => conf.shown.includes(c));
  const value = (c) => {
    if (c === "歌手名") return singerText(r);
    if (c === "曲ID") return songId(r) ? "#" + songId(r) : "ID未設定";
    if (c === "発売日") return releaseYear(r);
    if (c === "公開") return isPrivate(r) ? "非公式" : "公開対象";
    if (c === "楽曲区分") return category(r);
    if (c === "タグ") return tags(r).join("、");
    return r[c];
  };
  const main = visible.includes("曲名") ? "曲名" : visible.find((c) => value(c)) || visible[0];
  const linked = (c) => ["ブランド名", "ゲーム名", "歌手名", "発売日", "関連ブランド"].includes(c);
  const title = el("strong");
  if (linked(main) && value(main)) title.append(relatedLinks(r, main));
  else title.textContent = value(main) || "未設定";
  if (main === "曲ID") title.className = "songId";
  const d = div("trackInfo", div("songTitle", title));
  const meta = div("meta");
  for (const c of visible) {
    if (c === main) continue;
    const text = value(c);
    if (!text) continue;
    if (c === "楽曲区分") {
      const badge = el("small", text);
      badge.className = "category";
      if (!meta.childElementCount) d.firstChild.append(badge);
      else meta.append(badge);
      continue;
    }
    const item = linked(c) ? relatedLinks(r, c) : el("span", text);
    if (c === "ブランド名") item.className = "secondary";
    if (c === "発売日") item.className = "releaseYear";
    if (c === "曲ID") item.className = "songId";
    if (c === "タグ") item.className = "trackTags";
    meta.append(item);
  }
  if (meta.childElementCount) d.append(meta);
  return d;
}
function songRow(r, entry = null, index) {
  const live = entry
    ? !sequence && queue[queueCursor] === entry && !current?.detached
    : current?.r === r &&
      sequence?.source === tabSource() &&
      (tab !== "playlistTab" || current.entry.slot === tabEntries[index]?.slot);
  const playButton = ib(live && isPlaying() ? "pause" : "play", r.曲名 + " を再生／一時停止", () => {
    if (live && active) togglePlay();
    else if (entry) playQueue(queue.indexOf(entry));
    else startList(tabSongs, r, tabSource(), index);
  });
  playButton.className = "coverBtn";
  const info = trackInfo(r);
  if (entry?.error) info.append(el("small", "再生不可 ・ " + entry.error));
  info.title = r.曲名 + " を再生";
  info.onclick = (event) => {
    if (event.target.closest("button")) return;
    if (moving) info.parentElement.querySelector(".moveCheck input")?.click();
    else if (!live || !isPlaying()) playButton.click();
  };
  const moreInfo = ib("info", "曲の詳細・次に再生", () => details(r));
  moreInfo.className = "songDetails";
  info.firstChild.append(moreInfo);
  const row = div(
    "song" + (live ? " live" : ""),
    playButton,
    info,
    favoriteStar(r),
    entry
      ? ib("close", "「選択した曲」から削除", () => {
          queueSelection.clear();
          queueSelection.add(entry);
          $("deleteSelectedQueue").onclick();
        })
      : ib("plus", "「選択した曲」の末尾に追加", () => enqueue([r])),
    management
      ? ib("more", r.曲名 + " を編集", () => edit(r))
      : isPersonal(r) || (publicSongs.includes(r) && originals.has(songId(r)))
        ? ib("more", isPersonal(r) ? "個人追加曲を編集" : "自分用に編集", () => personalEdit(r))
        : ib("more", "曲の詳細・次に再生", () => details(r)),
  );
  if (management) row.lastElementChild.className = "editSong";
  if (entry || tab !== "playlistTab") attachPositionControls(row, entry || r, !!entry);
  return row;
}
const collapsedGroups = new Set();
function songGroup(column, id, rows, index) {
  const first = rows[0];
  const name = String(first[column] ?? "").trim() || column + "未設定";
  const label = column === "ゲーム名" && first.ブランド名 ? name + "（" + first.ブランド名 + "）" : name;
  const expanded = !collapsedGroups.has(id);
  const section = el("section");
  section.className = "songGroup";
  const toggle = btn("", () => {
    if (expanded) collapsedGroups.add(id);
    else collapsedGroups.delete(id);
    render();
    $("rows").children[index]?.querySelector(".groupToggle")?.focus({ preventScroll: true });
  });
  toggle.className = "groupToggle";
  toggle.setAttribute("aria-expanded", expanded);
  const heading = div("groupLabel", el("strong", name));
  if (column === "ゲーム名" && first.ブランド名) heading.append(el("small", first.ブランド名));
  toggle.append(icon("chevron"), heading, el("small", rows.length + "曲"));
  const play = ib("play", label + " を全曲再生", () => startList(rows));
  const add = ib("listPlus", label + " をまとめて「選択した曲」に追加", () => enqueue(rows));
  const head = div("groupHead", toggle);
  if (moving && !inQueue()) {
    const up = ib("up", label + " を上へ", () => moveGroup(id, "up"));
    const down = ib("down", label + " を下へ", () => moveGroup(id, "down"));
    up.disabled = index === 0;
    down.disabled = index === activeGroups.size - 1;
    head.append(up, down);
  } else head.append(play, add);
  section.append(head);
  return section;
}
let activeGroups = null;
function updateTools(count, list) {
  const selected = inQueue();
  const filtered = hasFilters(selected ? queueFilters : filters);
  $("count").textContent = count;
  $("filter").setAttribute("aria-pressed", filtered);
  $("reset").hidden = !filtered && !$("query").value;
  $("selectionMenu").hidden = !selected && tab === "playlistTab";
  $("selectionMenu").disabled = !moving && !list.length && (selected || !activeGroups?.size);
  updatePositionTools(list);
}
function render() {
  const savedEntries = tab === "playlistTab" ? playlistEntries() : null;
  const matches = savedEntries ? savedEntries.map((e) => e.song) : visible();
  const column = tab === "works" ? "ゲーム名" : tab === "brands" ? "ブランド名" : null;
  const groups = column && groupBy(matches, column);
  activeGroups = groups;
  results = groups ? [...groups.values()].flat() : matches;
  tabSongs =
    groups && collapsedGroups.size
      ? [...groups].flatMap(([id, rows]) => (collapsedGroups.has(id) ? [] : rows))
      : results;
  tabEntries = savedEntries || tabSongs.map((song) => ({ song }));
  syncTabOrder();
  updateDeck();
  if (management) updateAdminControls();
  if (!inQueue())
    updateTools(
      groups ? groups.size + (tab === "works" ? "作品" : "ブランド") : results.length + "曲",
      tabSongs,
    );
  $("addall").disabled = !tabSongs.length;
  $("notice").textContent =
    filters.source === "demo" || (demoMode() && filters.source === "all")
      ? "デモ曲を表示中 ・ 「曲を追加」で自分の曲を登録"
      : "";
  if (savedEntries) {
    const missing = selectedPlaylist()?.keys.filter((k) => !resolveKey(k)).length || 0;
    $("notice").textContent = missing ? "この画面に登録されていない曲が" + missing + "曲あります" : "";
  }
  const list = $("rows");
  list.replaceChildren();
  if (!results.length)
    list.append(
      div(
        "empty",
        tab === "playlistTab" && !selectedPlaylist()
          ? "「選択した曲」に曲を追加し、「管理」からプレイリストを保存できます"
          : tab === "favoriteFilter"
            ? "☆ を押すとお気に入りに登録できます"
            : "該当する曲がありません",
      ),
    );
  if (!results.length && !management && [...publicChanges.values()].some((change) => change.hidden))
    list.append(action("非表示にした公開曲を確認", managePublicChanges));
  if (!groups) {
    results.slice(0, limit).forEach((r, i) => list.append(songRow(r, null, i)));
    $("more").hidden = results.length <= limit;
    return;
  }
  let remaining = limit;
  for (const [id, rows] of groups) {
    const collapsed = collapsedGroups.has(id);
    if (remaining > 0) {
      const section = songGroup(column, id, rows, list.childElementCount);
      if (!collapsed) {
        for (const r of rows.slice(0, remaining)) section.append(songRow(r));
      }
      list.append(section);
    }
    remaining -= collapsed ? 1 : rows.length;
  }
  $("more").hidden = remaining >= 0;
}
function refresh() {
  limit = 60;
  collapsedGroups.clear();
  render();
}
function refreshActive() {
  if (inQueue()) {
    queueLimit = 60;
    if (management) updateAdminControls();
    renderQueue();
  } else refresh();
}
function setTab(t) {
  if (tab !== t) stopMoving();
  if ((tab === "playlistTab") !== (t === "playlistTab")) {
    if (inQueue()) showQueue(false);
    [filters, playlistFilters] = [playlistFilters, filters];
    [$("query").value, playlistQuery] = [playlistQuery, $("query").value];
  }
  tab = t;
  syncOrder();
  showQueue(false);
  refresh();
}
const mobile = matchMedia("(max-width:980px)");
function showQueue(open) {
  if (open !== inQueue()) {
    stopMoving();
    if (open) libraryQuery = $("query").value;
    else queueQuery = $("query").value;
    $("query").value = open ? queueQuery : libraryQuery;
  }
  $("queueBox").hidden = !open;
  $("playlistBar").hidden = open || tab !== "playlistTab";
  $("sort").hidden = $("direction").hidden = tab === "playlistTab";
  if (initialized) {
    if (management) updateAdminControls();
    if (open) renderQueue();
    else updateDeck();
  }
  $("library").classList.toggle("showQueue", open);
  $("queueTab").setAttribute("aria-pressed", open);
  for (const id of libraryTabs) $(id).setAttribute("aria-pressed", !open && tab === id);
}
$("queueTab").onclick = () => showQueue(true);
$("upNext").onclick = () => {
  if (sequence || (!current && $("queueBox").hidden)) {
    const rows = sequence ? sequence.entries.map((e) => e.song) : tabSongs;
    return showTracks("再生順", rows);
  }
  showQueue(true);
  $("queueTab").focus({ preventScroll: true });
  $("queueTab").scrollIntoView({ block: "nearest" });
};
for (const id of libraryTabs) $(id).onclick = () => setTab(id);
$("queueMore").onclick = () => {
  queueLimit += 60;
  renderQueue();
};
$("more").onclick = () => {
  limit += 60;
  render();
};
let delay;
$("query").oninput = () => {
  clearTimeout(delay);
  delay = setTimeout(refreshActive, 110);
};
function syncOrder() {
  const { column, direction } = orders[tab];
  $("sort").querySelector('[value="manual"]').hidden = !Array.isArray(manualOrders[tab]);
  $("sort").value = column;
  showDirection($("direction"), direction);
}
function showDirection(button, direction) {
  button.dataset.icon = direction === 1 ? "down" : "up";
  mark(button, button.dataset.icon, direction === 1 ? "昇順（降順に変更）" : "降順（昇順に変更）");
}
function setOrder(column, direction) {
  orders[tab] = { column, direction };
  write(orderKey, orders);
  syncOrder();
  refresh();
}
$("sort").onchange = () => setOrder($("sort").value, initialDirection($("sort").value));
$("direction").onclick = () => setOrder(orders[tab].column, -orders[tab].direction);
syncOrder();
function fill(f) {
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
  ]) {
    const values = [...new Set(songs.map((r) => String(r[col] ?? "").trim()).filter(Boolean))];
    $(id).replaceChildren(...values.sort(collator.compare).map((v) => el("option", v)));
  }
  $("tags").replaceChildren(...[...new Set(songs.flatMap(tags))].map((t) => el("option", t)));
  fill(inQueue() ? queueFilters : filters);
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
  if (inQueue()) queueFilters = next;
  else filters = next;
  $("filters").close();
  refreshActive();
};
function resetLibrary() {
  if (tab === "playlistTab") setTab("all");
  showQueue(false);
  $("query").value = "";
  filters = { ...defaults };
  setTab("all");
}
$("reset").onclick = () => {
  if (!inQueue()) {
    if (tab !== "playlistTab") return resetLibrary();
    $("query").value = "";
    filters = { ...defaults };
    return refresh();
  }
  $("query").value = "";
  queueFilters = { ...defaults };
  refreshActive();
};
$("filterClear").onclick = () => fill(defaults);
$("addall").onclick = () => {
  clearTimeout(delay);
  render();
  enqueue(tabSongs);
};
$("smart").onclick = () => {
  const d = modal("スマートプレイリスト");
  d.append(
    el("p", "検索・絞り込み・お気に入りの条件を保存します。新しい曲も条件に合えば自動で表示されます。"),
  );
  function paint() {
    menu.replaceChildren();
    for (const s of smart)
      menu.append(
        div(
          "row detail",
          btn(s.name, () => {
            if (tab === "playlistTab") setTab("all");
            showQueue(false);
            fill(s.filters);
            $("apply").click();
            $("query").value = s.query;
            setTab(s.fav ? "favoriteFilter" : "all");
            d.close();
          }),
          ib("close", "条件を削除", () => {
            if (confirm("「" + s.name + "」を削除しますか？")) {
              smart = smart.filter((t) => t !== s);
              write(management ? "smart.admin" : "smart", smart);
              paint();
            }
          }),
        ),
      );
  }
  const menu = div("saved");
  d.append(
    action("現在の条件を保存", () => {
      let name = prompt("条件の名前")?.trim();
      if (!name) return;
      if (smart.some((s) => s.name === name)) return alert("同じ名前が存在します");
      smart.push({
        name,
        filters: { ...(inQueue() ? queueFilters : filters) },
        query: $("query").value,
        fav: !inQueue() && tab === "favoriteFilter",
      });
      write(management ? "smart.admin" : "smart", smart);
      paint();
    }),
    menu,
  );
  paint();
};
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
  const d = modal("表示設定");
  const panel = div("settings");
  d.append(
    captionSetting(),
    panel,
    action("列を初期設定に戻す", () => {
      columns = structuredClone(initialCols);
      update();
    }),
    el(
      "p",
      "ショートカット　Space 再生・停止 ／ ← 前の曲 ／ → 次の曲 ／ R リピート ／ F シアター ／ / 検索",
    ),
  );
  if (!management) panel.before(action("公開曲の編集・非表示を管理", managePublicChanges));
  function update() {
    write(colKey, columns);
    draw();
    render();
    renderQueue();
  }
  function draw() {
    panel.replaceChildren();
    const { order, shown } = columns;
    const section = el("section");
    section.append(el("h3", "表示項目（全タブ共通）"));
    panel.append(section);
    order.forEach((col, j) => {
      const l = el("label", col),
        box = el("input");
      box.type = "checkbox";
      box.checked = shown.includes(col);
      l.prepend(box);
      box.onchange = () => {
        if (!box.checked && shown.length === 1) {
          box.checked = true;
          return;
        }
        if (box.checked) shown.push(col);
        else shown.splice(shown.indexOf(col), 1);
        update();
      };
      const line = div("row", l);
      for (const delta of [-1, 1]) {
        const b = ib(delta === 1 ? "down" : "up", col + (delta === 1 ? "を下へ" : "を上へ"), () => {
          [order[j], order[j + delta]] = [order[j + delta], order[j]];
          update();
        });
        b.disabled = !order[j + delta];
        line.append(b);
      }
      section.append(line);
    });
  }
  draw();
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
$("stats").onclick = () => {
  flush();
  refreshPrefs();
  const d = modal("リスニング統計"),
    m = read("metrics", {}),
    rows = historyList();
  const seconds = m.seconds || 0;
  d.append(
    el("p", "総再生時間　" + Math.floor(seconds / 60) + "分 " + Math.floor(seconds % 60) + "秒"),
    el("p", "今月の再生　" + (m[monthKey()] || 0) + "回"),
  );
  const all = songs.filter((r) => demoMode() || !isDemo(r)),
    played = all.filter((r) => history.has(key(r))).length;
  d.append(
    el(
      "p",
      "ライブラリ　" +
        played +
        " / " +
        all.length +
        " 曲を再生（" +
        Math.round((played * 100) / Math.max(1, all.length)) +
        "%）",
    ),
  );
  for (const c of ["歌手名", "ブランド名", "年代", "今月の曲"]) {
    const map = new Map();
    for (const [r, h] of rows) {
      let name =
        c === "年代"
          ? r.発売日
            ? String(r.発売日).slice(0, 3) + "0年代"
            : ""
          : c === "今月の曲"
            ? r.曲名
            : c === "歌手名"
              ? singerText(r)
              : r[c];
      const n = c === "今月の曲" ? (h.month === monthKey() ? h.monthCount : 0) : h.count;
      if (name && n) map.set(name, (map.get(name) || 0) + n);
    }
    if (map.size) {
      d.append(el("h3", c + "ランキング"));
      for (const [k, n] of [...map].sort((a, b) => b[1] - a[1]).slice(0, 5))
        d.append(div("row detail", el("span", k), el("strong", n + "回")));
    }
  }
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
      e.clientX -
        layout.getBoundingClientRect().left -
        layout.clientLeft -
        parseFloat(c.paddingLeft) -
        8,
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

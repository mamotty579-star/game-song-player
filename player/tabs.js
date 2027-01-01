// タブは曲そのものを複製せず、内部IDの並びを保存する。重複する行は別々の項目として扱う。
let customTabs = [];
let tabsSnapshot;
const mode = management ? "admin" : "public";
const targetKey = "destination." + mode;
const sessionKey = "tabPlayback." + mode;
let destination = read(targetKey, "");
const getTab = (id) => customTabs.find((t) => t.id === id);
const makeEntry = (song) => ({ ref: key(song), song });
const makeTab = (name, entries = []) => ({ id: crypto.randomUUID(), name, entries });
function packTabs(lists) {
  return lists.map(({ id, name, entries, order, rule }) => ({
    rule,
    id,
    name,
    keys: entries.map((e) => e.ref),
    order: order && { ...order, indices: entries.map((e) => e.originalIndex) },
  }));
}
function validClause(clause) {
  if (typeof clause?.query !== "string" || !clause.filters ||
      !Object.values(clause.filters).every(v => typeof v === "string")) return false;
  const link = clause.related;
  return !link || (typeof link.field === "string" && typeof link.value === "string" &&
    typeof link.demo === "boolean");
}
function unpackTab(saved) {
  const { order, keys } = saved;
  const sorted =
    order &&
    [...$("sort").options].some((o) => o.value === order.column && o.value !== "manual") &&
    [1, -1].includes(order.direction) &&
    Array.isArray(order.indices) &&
    order.indices.length === keys.length &&
    order.indices.every(Number.isSafeInteger) &&
    new Set(order.indices).size === keys.length;
  const entries = keys.map((ref, i) => ({
    ref,
    song: resolveKey(ref),
    originalIndex: sorted ? order.indices[i] : i,
  }));
  return {
    id: saved.id,
    rule: validClause(saved.rule) && (!saved.rule.also ||
      (Array.isArray(saved.rule.also) && saved.rule.also.every(validClause))) ? saved.rule : undefined,
    name: saved.name,
    entries,
    order: sorted ? { column: order.column, direction: order.direction } : null,
  };
}
function legacyTabs() {
  const queue = JSON.parse(localStorage.getItem("gameSongPlayer.queue." + mode + ".v1") || "null");
  const lists = JSON.parse(localStorage.getItem("gameSongPlayer.playlists.v1") || "[]");
  if (!plValid(lists) || (queue && !plValid([{ ...queue, name: "旧一覧" }]))) throw Error();
  const migrated = [];
  function add(id, name, keys, order) {
    let unique = name;
    for (let i = 2; unique === "すべて" || migrated.some((t) => t.name === unique); i++)
      unique = name + " (" + i + ")";
    migrated.push({ id, name: unique, keys: migrateKeys(keys), order });
  }
  if (queue?.keys.length) add("selected", "選択した曲", queue.keys, queue.order);
  if (favorites.size) {
    const ids = new Set(migrateKeys([...favorites]));
    const known = orderedSongs(
      (management ? adminPool("all") : songs).filter((r) => ids.has(key(r))),
      "favoriteFilter",
    );
    const keys = known.map(key);
    for (const k of keys) ids.delete(k);
    add("favorites", "お気に入り", [...keys, ...ids]);
  }
  for (const p of lists) add(crypto.randomUUID(), p.name, p.keys);
  if (queue)
    write(sessionKey, {
      tab: Number.isFinite(queue.pos) && queue.cursor >= 0 ? "selected" : "all",
      index: queue.cursor,
      ref: queue.keys[queue.cursor],
      pos: queue.pos,
      repeat: queue.one ? 2 : queue.repeat ? 1 : 0,
    });
  return migrated;
}
function readTabs() {
  try {
    const raw = localStorage.getItem(plStorage);
    const saved = raw === null ? legacyTabs() : JSON.parse(raw);
    if (
      !plValid(saved) ||
      saved.some((t) => typeof t.id !== "string" || !t.id || t.id === "all") ||
      new Set(saved.map((t) => t.id)).size !== saved.length
    )
      throw Error();
    // 復元で追加されたタブ以外は再生中・移動中の行をそのまま保つ。
    const existing = new Map(customTabs.map((t) => [t.id, t]));
    customTabs = saved.map((t) => {
      const old = existing.get(t.id);
      if (
        old &&
        old.name === t.name && JSON.stringify(old.rule)===JSON.stringify(t.rule) &&
        old.entries.length === t.keys.length &&
        old.entries.every((e, i) => e.ref === t.keys[i])
      )
        return old;
      return unpackTab(t);
    });
    tabsSnapshot = raw;
    if (raw === null) commitTabs(customTabs);
  } catch {
    tabsSnapshot = undefined;
    notify("タブを読み込めませんでした。元のデータは保持しています。");
  }
}
function commitTabs(next) {
  try {
    if (tabsSnapshot === undefined || localStorage.getItem(plStorage) !== tabsSnapshot) {
      notify("タブが別画面で変更されたか、読み込めません。再読み込みしてください。");
      return false;
    }
    const json = JSON.stringify(packTabs(next));
    localStorage.setItem(plStorage, json);
    tabsSnapshot = json;
    if (typeof drive !== "undefined") drive.changed();
    customTabs = next;
    return true;
  } catch {
    notify("タブを保存できません。ブラウザの空き容量と保存設定をご確認ください。");
    return false;
  }
}
function changeList(list, entries, order = null) {
  if (!commitTabs(customTabs.map((t) => (t === list ? { ...list, entries, order } : t)))) return false;
  syncOrder();
  drawTabs();
  render();
  return true;
}
function sortTab(column, direction) {
  const list = getTab(tab);
  if (!list) return;
  const initial = new Map(list.entries.map((e, i) => [e, list.order ? e.originalIndex : i]));
  const entries = list.entries.slice().sort((a, b) => {
    const diff = initial.get(a) - initial.get(b);
    if (!column) return direction * diff;
    if (!a.song || !b.song) return Number(!a.song) - Number(!b.song) || diff;
    return compareSongs(a.song, b.song, column, direction) || diff;
  });
  for (const e of entries) e.originalIndex = initial.get(e);
  changeList(list, entries, !column && direction === 1 ? null : { column, direction });
}
function removeEntries(selection) {
  const list = getTab(tab);
  if (!list || !selection.size) return;
  const entries = list.entries.filter((e) => !selection.has(e));
  if (!changeList(list, entries, list.order)) return;
  notify("「" + list.name + "」から" + (list.entries.length - entries.length) + "曲を外しました", () => {
    const latest = getTab(list.id);
    if (latest?.entries !== entries) return;
    for (const e of list.entries) e.song = resolveKey(e.ref);
    changeList(latest, list.entries, list.order);
  });
}
$("clear").onclick = () => {
  if (
    tabEntries.length &&
    confirm("表示中の" + tabEntries.length + "曲をこのタブから外しますか？\n「すべて」の曲は残ります。")
  )
    removeEntries(new Set(tabEntries));
};
function toggleDestination(t) {
  const next = destination === t.id ? "" : t.id;
  if (!write(targetKey, next)) return;
  destination = next;
  updateDestinations();
  layoutTabs();
  notify(next ? "追加先を「" + t.name + "」に設定しました" : "追加先の指定を解除しました");
}
function updateDestinations() {
  for (const count of $("tabStrip").querySelectorAll(".tabCount")) {
    const t = getTab(count.dataset.target);
    const selected = t.id === destination;
    count.setAttribute("aria-pressed", selected);
    count.title = "「" + t.name + "」" + (selected ? "の追加先指定を解除" : "を追加先に指定");
    if(t.rule) {
      count.title="スマートタブの条件　"+t.rule.label;
      count.onclick=()=>notify(count.title);
    }
    count.setAttribute("aria-label", t.entries.length + "曲、" + count.title);
  }
}
// 行数は端末の幅に応じた初期値を使い、明示的に選んだ値だけを保存する。
const tabRowKey = "tabRows.v1";
const phoneTabs = matchMedia("(max-width: 780px)");
const tabStrip = $("tabStrip");
let tabsExpanded = false;
const foldTabs = btn("", () => {
  tabsExpanded = !tabsExpanded;
  layoutTabs();
  if (!tabsExpanded) foldTabs.scrollIntoView({ block: "nearest" });
});
foldTabs.id = "foldTabs";
foldTabs.hidden = true;
foldTabs.setAttribute("aria-controls", "tabStrip");
tabStrip.parentElement.after(foldTabs);
function tabRowLimit() {
  const value = read(tabRowKey, null);
  return Number.isInteger(value) && value >= 0 && value <= 5 ? value : phoneTabs.matches ? 2 : 3;
}
function tabRowSetting() {
  const select = el("select");
  select.id = "tabRows";
  for (const n of [1, 2, 3, 4, 5, 0]) select.add(new Option(n ? n + "行" : "無制限", n));
  select.value = tabRowLimit();
  select.onchange = () => {
    if (!write(tabRowKey, Number(select.value))) select.value = tabRowLimit();
    tabsExpanded = false;
    layoutTabs();
  };
  const label = el("label", "タブの表示行数");
  label.className = "tabRowSetting";
  label.append(select);
  return label;
}
function layoutTabs() {
  const limit = tabRowLimit();
  const items = [...tabStrip.children];
  if (!items.length || !tabStrip.clientWidth) return;
  tabStrip.classList.remove("compactTabs");
  const candidates = [];
  for (const item of items) {
    item.hidden = false;
    item.style.removeProperty("max-width");
    const id = item.dataset.tabId || item.querySelector("[data-tab-id]").dataset.tabId;
    if (id !== "all" && id !== tab && id !== destination) candidates.push(item);
  }
  // タブの幅をまとめて測定し、表示中・追加先・すべてを残して表示範囲を決める。
  const width = tabStrip.getBoundingClientRect().width;
  const gap = parseFloat(getComputedStyle(tabStrip).columnGap);
  const sizes = items.map(item => item.getBoundingClientRect().width);
  const priority = items.length - candidates.length;
  function fits(count) {
    let lines = 1, used = 0, index = 0;
    for (let i = 0; i < items.length; i++) {
      if (items[i] === candidates[index]) {
        index++;
        if (index > count) continue;
      }
      if (used && used + gap + sizes[i] > width + 0.01) {
        lines++;
        used = 0;
      }
      used += (used ? gap : 0) + sizes[i];
      if (lines > limit) return false;
    }
    return true;
  }
  const overflow = limit && !fits(candidates.length);
  if (!overflow) tabsExpanded = false;
  foldTabs.hidden = !overflow || !candidates.length;
  if (!overflow) return;
  let count = 0;
  if (!tabsExpanded) {
    if (!fits(0)) {
      tabStrip.classList.add("compactTabs");
      const perLine = Math.ceil(priority / limit);
      const max = Math.floor((width - gap * (perLine - 1)) / perLine);
      for (const item of items) item.style.maxWidth = max + "px";
    } else {
      let high = candidates.length;
      while (count + 1 < high) {
        const mid = Math.floor((count + high) / 2);
        if (fits(mid)) count = mid;
        else high = mid;
      }
    }
    for (const item of candidates.slice(count)) item.hidden = true;
  }
  foldTabs.setAttribute("aria-expanded", tabsExpanded);
  foldTabs.replaceChildren(tabsExpanded ? "折りたたむ" : "すべて表示（残り" + (candidates.length - count) + "件）", icon(tabsExpanded ? "up" : "down"));
}
let tabWidth = -1;
new ResizeObserver(([entry]) => {
  if (entry.contentRect.width === tabWidth) return;
  tabWidth = entry.contentRect.width;
  layoutTabs();
}).observe(tabStrip);
phoneTabs.addEventListener("change", layoutTabs);
document.fonts.ready.then(layoutTabs);
function drawTabs() {
  const strip = $("tabStrip");
  if (destination && (!getTab(destination)||getTab(destination).rule)) {
    destination = "";
    write(targetKey, "");
  }
  strip.replaceChildren();
  for (const t of [{ id: "all", name: "すべて" }, ...customTabs]) {
    const button = btn("", () => setTab(t.id));
    button.append(el("span", (t.rule?"✦ ":"")+t.name));
    button.dataset.tabId = t.id;
    button.title = t.rule ? "スマートタブ　"+t.rule.label : t.name;
    button.setAttribute("aria-pressed", t.id === tab);
    if (t.id === "all") button.id = "all";
    else {
      const count = btn("", () => toggleDestination(t));
      count.className = "tabCount";
      count.dataset.target = t.id;
      count.append(el("small", t.entries.length));
      strip.append(div("tabPair", button, count));
      enableTabDrag(button, t.id);
      continue;
    }
    strip.append(button);
  }
  $("manageTabs").disabled = !customTabs.length;
  updateDestinations();
  layoutTabs();
}
function revealTab(id) {
  const button = [...tabStrip.querySelectorAll("[data-tab-id]")].find(b => b.dataset.tabId === id);
  if (button?.closest("[hidden]")) {
    tabsExpanded = true;
    layoutTabs();
  }
}
function reorderTabs(id, to) {
  const from = customTabs.findIndex((t) => t.id === id);
  if (from === to || from < 0 || to < 0 || to >= customTabs.length) return;
  const next = customTabs.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  if (commitTabs(next)) {
    drawTabs();
    revealTab(id);
  }
}
let draggingTab = null;
function enableTabDrag(button, id) {
  button.draggable = true;
  button.ondragstart = (e) => {
    draggingTab = id;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id);
  };
  button.ondragend = () => {
    draggingTab = null;
  };
  button.ondragover = (e) => {
    if (!draggingTab) return;
    e.preventDefault();
    button.classList.add("dropTarget");
  };
  button.ondragleave = () => button.classList.remove("dropTarget");
  button.ondrop = (e) => {
    e.preventDefault();
    button.classList.remove("dropTarget");
    if (draggingTab) reorderTabs(draggingTab, customTabs.indexOf(getTab(id)));
    draggingTab = null;
  };
}
function nameDialog(list = null) {
  const d = modal(list ? "タブ名を変更" : "タブを追加");
  const input = el("input");
  input.placeholder = "例　通勤用";
  input.setAttribute("aria-label", "タブ名");
  input.value = list?.name || "";
  const form = el("form");
  const message = el("p");
  message.setAttribute("role", "alert");
  const ok = el("button", list ? "変更" : "作成");
  ok.className = "primary";
  const cancel = btn("キャンセル", () => d.close());
  cancel.type = "button";
  form.append(input, message, div("row tabActions", cancel, ok));
  form.onsubmit = (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!validName(name, list)) {
      message.textContent = "空欄や使用中の名前は指定できません。";
      return;
    }
    const added = list ? null : makeTab(name);
    if (
      !commitTabs(
        list ? customTabs.map((t) => (t === list ? { ...t, name } : t)) : [...customTabs, added],
      )
    ) {
      message.textContent = $("toast").textContent;
      return;
    }
    d.close();
    drawTabs();
    if (added) {
      const hidden = tabStrip.lastElementChild.hidden;
      notify("「" + name + "」を作成しました" + (hidden ? "。「すべて表示」で確認できます" : ""));
    }
  };
  d.className = "tabDialog";
  d.append(form);
  input.focus();
  input.select();
}
function validName(name, except) {
  return name && name !== "すべて" && !customTabs.some((t) => t !== except && t.name === name);
}
$("newTab").onclick = () => {
  const d = modal("タブを作成");
  d.append(action("通常タブを作成", () => { d.close(); nameDialog(); }),
    action("スマートタブを作成", () => {
      d.close();
      if (tab !== "all") setTab("all");
      libraryTools.smartDialog();
    }));
  if (tab !== "all") d.append(el("p", "スマートタブは「すべて」の検索・絞り込み条件で作成します。"));
};
$("manageTabs").onclick = () => {
  const d = modal("タブの管理");
  if (getTab(tab)?.rule) d.append(action("スマートタブの条件を確認", () => {
    d.close();
    libraryTools.smartDialog();
  }));
  const rows = div("manageRows");
  const selected = new Set();
  const controls = moveControls("タブ", selected, () => customTabs, draw, move);
  d.append(
    el(
      "p",
      "移動したいタブを選んで矢印で並べ替えます。ライブラリではタブ名をドラッグしても移動できます。",
    ),
    div("row columnToolbar", controls.tools),
    rows,
  );
  function move(direction) {
    if (!commitTabs(reorderSelected(customTabs, selected, direction))) return;
    drawTabs();
    draw();
    const active = customTabs.filter((t) => selected.has(t));
    const edge = direction === "up" ? active[0] : active.at(-1);
    revealTab(edge.id);
    rows.children[customTabs.indexOf(edge)].scrollIntoView({ block: "nearest" });
  }
  function draw() {
    rows.replaceChildren();
    customTabs.forEach((t) => {
      const rename = ib("edit", t.name + "の名前を変更", () => {
        d.close();
        nameDialog(t);
      });
      const remove = ib("trash", t.name + "を削除", () => {
        if (
          !confirm(
            "タブ「" +
              t.name +
              "」（" +
              t.entries.length +
              "曲）を削除しますか？\n曲は「すべて」と他のタブに残ります。",
          )
        )
          return;
        if (!commitTabs(customTabs.filter((v) => v !== t))) return;
        selected.delete(t);
        if (sequence?.source === t.id) {
          sequence.follow = false;
          sequence.source = null;
        }
        views.delete(t.id);
        if (tab === t.id) setTab("all");
        else drawTabs();
        if (!customTabs.length) d.close();
        else draw();
      });
      const name = el("span", t.name + "（" + t.entries.length + "）");
      const label = el("label");
      label.append(controls.checkbox(t, t.name), name);
      rows.append(div("tabLine", label, rename, remove));
    });
    controls.update();
  }
  draw();
};

function appendTracks(rows, ids, added = null) {
  if (!rows.length) return false;
  const tabs = added ? [...customTabs, added] : customTabs;
  const targets = tabs.filter((t) => ids.has(t.id));
  if (!targets.length) return false;
  const next = tabs.map((t) =>
    ids.has(t.id) ? { ...t, order: null, entries: t.entries.concat(rows.map(makeEntry)) } : t,
  );
  if (!commitTabs(next)) return false;
  drawTabs();
  if (ids.has(tab)) {
    syncOrder();
    render();
  } else if (sequence?.follow && ids.has(sequence.source)) {
    syncTabOrder();
    updateDeck();
  }
  const label = targets.length === 1 ? "「" + targets[0].name + "」" : targets.length + "個のタブ";
  notify(label + "に" + rows.length + "曲を追加しました");
  return true;
}
function chooseTabs(rows, suggestedName = "", rule, pinned) {
  if (!rows.length) return;
  const d = modal("追加先を選択");
  d.className = "tabDialog";
  const choices = div("tabChoices");
  d.append(el("p", rows.length === 1 ? rows[0].曲名 : rows.length + "曲をまとめて追加"), choices);
  const checks = [];
  for (const t of customTabs) {
    if(t.rule) continue;
    const label = el("label");
    const box = el("input");
    box.type = "checkbox";
    box.value = t.id;
    box.checked = pinned === t.id;
    checks.push(box);
    label.append(box, el("span", t.name), el("small", t.entries.length + "曲"));
    choices.append(label);
  }
  const input = el("input");
  input.placeholder = "＋ 新しいタブ名";
  input.setAttribute("aria-label", "新しいタブ名");
  input.value = pinned ? "" : suggestedName;
  const existing = customTabs.find((t) => !t.rule && t.name === suggestedName);
  let edited = false;
  input.oninput = () => {
    edited = true;
  };
  choices.onchange = () => {
    if (!edited) input.value = checks.some((c) => c.checked) ? "" : suggestedName;
  };
  const error = el("p");
  error.setAttribute("role", "alert");
  const ok = btn("追加", () => {
    let name = input.value.trim();
    const ids = new Set(checks.filter((c) => c.checked).map((c) => c.value));
    if (existing && name === suggestedName) {
      ids.add(existing.id);
      name = "";
    }
    if (name && !validName(name)) {
      error.textContent = "そのタブ名は使用中です。";
      return;
    }
    const added = name ? makeTab(name) : null;
    if (added) ids.add(added.id);
    if (!ids.size) {
      error.textContent = "追加先を選ぶか、新しいタブ名を入力してください。";
      return;
    }
    if (appendTracks(rows, ids, added)) d.close();
    else error.textContent = $("toast").textContent;
  });
  ok.className = "primary";
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      ok.click();
    }
  };
  d.append(
    input,
    error,
    div(
      "row tabActions",
      btn("キャンセル", () => d.close()),
      ok,
    ),
  );
  if (rule) {
    const smart = btn("自動追加", () => {
      const base = input.value.trim() || suggestedName || rule.label || "全曲";
      let name = base;
      for (let i = 2; !validName(name); i++) name = base + " (" + i + ")";
      if (libraryTools.saveSmart(rule, name)) d.close();
      else error.textContent = $("toast").textContent;
    });
    smart.id = "bulkSmart";
    smart.title = "条件に合う曲を自動で追加する新しいスマートタブを作成";
    ok.after(smart);
    input.after(el("small", "自動追加の条件　" + rule.label));
  }
  if (existing && !pinned)
    input.after(el("small", "同じ名前のタブがあります。「追加」を押すと既存のタブに入ります。"));
  if (!customTabs.length) input.focus();
}
// 長押しの後にブラウザが合成するクリックで、追加が二重にならないようにする。
function bindAdd(button, getRows, suggestName = () => "", getRule) {
  let timer,
    origin,
    opened = false;
  const cancel = () => {
    clearTimeout(timer);
    origin = null;
  };
  function open() {
    cancel();
    if (opened) return;
    opened = true;
    chooseTabs(getRows(), suggestName(), getRule?.());
  }
  button.onpointerdown = (e) => {
    opened = false;
    if (e.button !== 0) return;
    origin = [e.clientX, e.clientY];
    timer = setTimeout(open, 500);
  };
  button.onpointermove = (e) => {
    if (origin && Math.hypot(e.clientX - origin[0], e.clientY - origin[1]) > 10) cancel();
  };
  button.onpointercancel = button.onpointerup = button.onpointerleave = cancel;
  button.onkeydown = (e) => {
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      opened = false;
      open();
    }
  };
  button.oncontextmenu = (e) => {
    e.preventDefault();
    open();
  };
  button.onclick = (e) => {
    cancel();
    if (opened && e.detail) {
      opened = false;
      return;
    }
    const rows = getRows();
    if (getRule || !getTab(destination)) chooseTabs(rows, suggestName(), getRule?.(), destination);
    else appendTracks(rows, new Set([destination]));
  };
}
function addButton(song) {
  const b = ib("plus", "タブに追加（長押し・右クリックで複数選択）", null);
  b.className = "addTrack";
  bindAdd(b, () => [song]);
  return b;
}
// ダイアログで編集中の値は使わず、一覧に適用中の条件を画面順に並べる。
function bulkTabName() {
  const parts = [$("query").value.trim()];
  for (const input of inputs) {
    const value = filters[input.id];
    if (!value || value === defaults[input.id]) continue;
    const option = input.options && [...input.options].find((o) => o.value === value);
    parts.push(option?.label.trim() || value);
  }
  return parts.filter(Boolean).join(" ");
}
bindAdd(
  $("addall"),
  () => {
    clearTimeout(delay);
    render();
    return tabSongs;
  },
  bulkTabName,
  () => libraryTools.bulkRule(),
);

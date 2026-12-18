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

let moving = false;
let dragged = null;
const librarySelection = new Set();
function currentSelection() {
  return inQueue() ? queueSelection : librarySelection;
}
function stopMoving() {
  moving = false;
  dragged = selectionAnchor = null;
  librarySelection.clear();
  queueSelection.clear();
}
function updatePositionTools(list) {
  const selected = currentSelection();
  const visible = new Set(list);
  for (const item of selected) if (!visible.has(item)) selected.delete(item);
  if (!visible.has(selectionAnchor)) selectionAnchor = null;
  $("editQueue").hidden = !moving;
  $("selectionMenu").setAttribute("aria-pressed", moving);
  $("selectionCount").textContent = selected.size + "曲選択";
  for (const id of [
    "moveTop",
    "moveUp",
    "moveDown",
    "moveBottom",
    "clearQueueSelection",
    "deleteSelectedQueue",
  ])
    $(id).disabled = !selected.size;
  for (const id of ["deleteSelectedQueue", "dedupe", "clear"]) $(id).hidden = !inQueue();
  $("moveHint").textContent =
    !inQueue() && activeGroups
      ? "曲はグループ内で移動します。全曲を選ぶか、見出しの矢印を押すとグループごと移動できます。"
      : "移動する曲を選んでください。ドラッグでも移動できます。";
}
function redrawPositions() {
  if (inQueue()) renderQueue();
  else render();
}
$("selectionMenu").onclick = () => {
  if (moving) stopMoving();
  else moving = true;
  redrawPositions();
};
$("clearQueueSelection").onclick = () => {
  currentSelection().clear();
  selectionAnchor = null;
  redrawPositions();
};

// 絞り込んだときも、表示されていない曲の位置は動かさない。
function replaceVisible(all, order) {
  const changed = new Set(order);
  let index = 0;
  return all.map((item) => (changed.has(item) ? order[index++] : item));
}
function applyPositions(order) {
  if (inQueue()) {
    const playingEntry = queue[queueCursor];
    queue = replaceVisible(queue, order);
    const moved = order.findIndex((entry) => queueSelection.has(entry));
    if (moved >= queueLimit) queueLimit = moved + 1;
    if (playingEntry) queueCursor = queue.indexOf(playingEntry);
    unresolvedQueue = false;
    queueOrder = null;
    renderQueue();
    return;
  }
  // 手動順はタブごとに曲IDで記録する。元の楽曲データには触れない。
  const all = orderedSongs(management ? adminPool("all") : [...songs]);
  let ordered;
  if (activeGroups) {
    const column = tab === "brands" ? "ブランド名" : "ゲーム名";
    const groups = groupBy(all, column);
    const changed = groupBy(order, column);
    const ids = replaceVisible([...groups.keys()], [...changed.keys()]);
    ordered = ids.flatMap((id) => replaceVisible(groups.get(id), changed.get(id) || []));
  } else ordered = replaceVisible(all, order);
  const keys = ordered.map(key);
  if (!write(manualKey, { ...manualOrders, [tab]: keys })) return;
  manualOrders[tab] = keys;
  orders[tab] = { column: "manual", direction: 1 };
  write(orderKey, orders);
  syncOrder();
  const moved = order.findIndex((r) => librarySelection.has(r));
  if (moved >= limit) limit = moved + 1;
  render();
}
function moveGroup(id, mode) {
  const ids = reorderSelected([...activeGroups.keys()], new Set([id]), mode);
  applyPositions(ids.flatMap((k) => activeGroups.get(k)));
  $("rows").children[ids.indexOf(id)]?.scrollIntoView({ block: "nearest" });
}
function moveSelection(mode) {
  const selected = currentSelection();
  if (!selected.size) return;
  if (inQueue()) applyPositions(reorderSelected(filteredQueue(), selected, mode));
  else if (!activeGroups) applyPositions(reorderSelected(tabSongs, selected, mode));
  else {
    const groups = [...activeGroups.values()];
    const complete = new Set(groups.filter((rows) => rows.every((r) => selected.has(r))));
    const reordered = reorderSelected(groups, complete, mode);
    applyPositions(reordered.flatMap((rows) => reorderSelected(rows, selected, mode)));
  }
  const pane = inQueue() ? $("queue") : $("rows");
  pane.querySelector("input:checked")?.scrollIntoView({ block: "nearest" });
}
for (const [id, mode] of [
  ["moveTop", "top"],
  ["moveUp", "up"],
  ["moveDown", "down"],
  ["moveBottom", "bottom"],
])
  $(id).onclick = () => moveSelection(mode);

function attachPositionControls(row, item, queued) {
  if (queued !== inQueue() || (!queued && !moving)) return;
  const selected = currentSelection();
  row.draggable = true;
  row.ondragstart = (event) => {
    dragged = item;
    event.dataTransfer.setData("text/plain", (queued ? item.song : item).曲名);
  };
  row.ondragend = () => (dragged = null);
  row.ondragover = (event) => {
    if (dragged) event.preventDefault();
  };
  row.ondrop = (event) => {
    event.preventDefault();
    const list = queued ? filteredQueue() : tabSongs;
    const from = list.indexOf(dragged),
      to = list.indexOf(item);
    dragged = null;
    if (from < 0 || to < 0 || from === to) return;
    if (
      !queued &&
      activeGroups &&
      ![...activeGroups.values()].some((rows) => rows.includes(list[from]) && rows.includes(item))
    )
      return notify("別のグループへの移動はできません。見出しの矢印で順番を変更できます。");
    const order = list.slice();
    order.splice(from, 1);
    order.splice(to, 0, list[from]);
    applyPositions(order);
  };
  if (!moving) return;
  const check = el("input");
  check.type = "checkbox";
  check.checked = selected.has(item);
  check.setAttribute("aria-label", (queued ? item.song : item).曲名 + "を選択");
  check.onclick = (event) => {
    const list = queued ? filteredQueue() : tabSongs;
    const end = list.indexOf(item);
    const start = event.shiftKey && selectionAnchor ? list.indexOf(selectionAnchor) : end;
    for (let i = Math.min(start, end); i <= Math.max(start, end); i++)
      if (check.checked) selected.add(list[i]);
      else selected.delete(list[i]);
    selectionAnchor = item;
    redrawPositions();
  };
  const label = el("label");
  label.className = "moveCheck";
  label.append(check);
  row.firstChild.replaceWith(label);
}

const selectedItems = new Set();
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

// 表示項目とタブの移動には同じ選択・境界判定を使う。
function moveControls(noun, selected, items, draw, move) {
  const up = ib("up", "選択した" + noun + "を上へ", () => move("up"));
  const down = ib("down", "選択した" + noun + "を下へ", () => move("down"));
  const clear = btn("選択解除", () => {
    selected.clear();
    draw();
  });
  const tools = div("row columnMoves", up, down, clear);
  function update() {
    const order = items();
    const canMove = (delta) =>
      order.some(
        (item, i) =>
          selected.has(item) && order[i + delta] !== undefined && !selected.has(order[i + delta]),
      );
    up.disabled = !canMove(-1);
    down.disabled = !canMove(1);
    clear.disabled = !selected.size;
  }
  function checkbox(item, name) {
    const box = el("input");
    box.type = "checkbox";
    box.checked = selected.has(item);
    box.setAttribute("aria-label", name + "を選択");
    box.onchange = () => {
      if (box.checked) selected.add(item);
      else selected.delete(item);
      update();
    };
    return box;
  }
  return { tools, update, checkbox };
}

// 管理画面の保存済みテンプレートも同じ配置にする。
const positionBar = $("editQueue");
for (const id of ["clearQueueSelection", "deleteSelectedQueue", "dedupe", "moveHint"])
  $(id)?.remove();
$("sort").before(positionBar);
$("moveUp").setAttribute("aria-label", "選択した曲を上へ");
$("moveDown").setAttribute("aria-label", "選択した曲を下へ");
const clearTitle = $("clear").textContent;
$("clear").setAttribute("aria-label", clearTitle);
$("clear").title = clearTitle;
$("clear").replaceChildren(icon("trash"), el("span", clearTitle));
let moving = false;
let dragged = null;
function stopMoving() {
  moving = false;
  dragged = selectionAnchor = null;
  selectedItems.clear();
}
function updatePositionTools(list) {
  const selected = selectedItems;
  const visible = new Set(list);
  for (const item of selected) if (!visible.has(item)) selected.delete(item);
  if (!visible.has(selectionAnchor)) selectionAnchor = null;
  positionBar.hidden = !moving;
  positionBar.parentElement.classList.toggle("moving", moving);
  $("selectionMenu").setAttribute("aria-pressed", moving);
  $("selectionCount").textContent = selected.size + "曲選択";
  for (const id of ["moveTop", "moveUp", "moveDown", "moveBottom"]) $(id).disabled = !selected.size;
  $("clear").hidden = tab === "all" || !!getTab(tab)?.rule;
}
$("selectionMenu").onclick = () => {
  if (moving) stopMoving();
  else moving = true;
  render();
};
// 絞り込んだときも、表示されていない曲の位置は動かさない。
function replaceVisible(all, order) {
  const changed = new Set(order);
  let index = 0;
  return all.map((item) => (changed.has(item) ? order[index++] : item));
}
function applyPositions(order) {
  const moved = order.findIndex((e) => selectedItems.has(e));
  if (moved >= limit) limit = moved + 1;
  const list = getTab(tab);
  if (list) return changeList(list, replaceVisible(list.entries, order));
  const all = orderedSongs(management ? adminPool("all") : [...songs]);
  const keys = replaceVisible(all, order).map(key);
  if (!write(manualKey, { ...manualOrders, all: keys })) return;
  manualOrders.all = keys;
  orders.all = { column: "manual", direction: 1 };
  write(orderKey, orders);
  syncOrder();
  render();
}
function moveSelection(mode) {
  if (!selectedItems.size) return;
  applyPositions(reorderSelected(tab === "all" ? tabSongs : tabEntries, selectedItems, mode));
  $("rows").querySelector("input:checked")?.scrollIntoView({ block: "nearest" });
}
for (const [id, mode] of [
  ["moveTop", "top"],
  ["moveUp", "up"],
  ["moveDown", "down"],
  ["moveBottom", "bottom"],
])
  $(id).onclick = () => moveSelection(mode);

function attachPositionControls(row, item) {
  const queued = tab !== "all";
  if (!queued && !moving) return;
  const selected = selectedItems;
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
    const list = queued ? tabEntries : tabSongs;
    const from = list.indexOf(dragged),
      to = list.indexOf(item);
    dragged = null;
    if (from < 0 || to < 0 || from === to) return;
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
    const list = queued ? tabEntries : tabSongs;
    const end = list.indexOf(item);
    const start = event.shiftKey && selectionAnchor ? list.indexOf(selectionAnchor) : end;
    for (let i = Math.min(start, end); i <= Math.max(start, end); i++)
      if (check.checked) selected.add(list[i]);
      else selected.delete(list[i]);
    selectionAnchor = item;
    render();
  };
  const label = el("label");
  label.className = "moveCheck coverBtn";
  label.append(check);
  row.firstChild.replaceWith(label);
}

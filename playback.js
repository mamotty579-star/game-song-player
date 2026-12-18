const audio = new Audio(),
  queueStore = document.body.hasAttribute("data-admin")
    ? "gameSongPlayer.queue.admin.v1"
    : "gameSongPlayer.queue.public.v1";
let unresolvedQueue = false;
// タブからの連続再生は、手動で選んだ曲やその保存順を変更しない。
let sequence = null;
function startList(rows, song = rows[0], source = null) {
  const index = rows.indexOf(song);
  if (index < 0) return notify("再生できる曲がありません");
  sequence = { source, follow: !!source, entries: rows.map((song) => ({ song })), cursor: index };
  queueCursor = -1;
  playAt(index);
}
function syncTabOrder() {
  if (!sequence?.follow || sequence.source !== tab || !$("queueBox").hidden) return;
  const previous = sequence.entries;
  if (previous.length === tabSongs.length && previous.every((e, i) => e.song === tabSongs[i])) return;
  const bySong = new Map(previous.map((e) => [e.song, e]));
  if (current?.entry) bySong.set(current.r, current.entry);
  sequence.entries = tabSongs.map((song) => bySong.get(song) || { song });
  const index = sequence.entries.indexOf(current?.entry);
  if (index >= 0) {
    sequence.cursor = index;
    return;
  }
  // お気に入りを外した場合などは、消えた行のすぐ後から続ける。
  const remaining = new Set(sequence.entries);
  const next = previous.slice(sequence.cursor + 1).find((e) => remaining.has(e));
  sequence.cursor = next
    ? sequence.entries.indexOf(next) - 1
    : Math.max(-1, Math.min(sequence.cursor, sequence.entries.length) - 1);
}
function playbackOrder() {
  if (sequence) return sequence;
  if (!current && $("queueBox").hidden) return { entries: tabEntries, cursor: -1 };
  return { entries: queue, cursor: queueCursor };
}
let visited = new Set(),
  repeat = 0,
  attempt = 0,
  editingQueue = false,
  resumePoint = null,
  initialized = false;
let dragEntry,
  apiPromise,
  playing = false,
  progressTime = 0,
  elapsedSeconds = 0;
function seconds(x) {
  if (!String(x ?? "").trim()) return null;
  const n = Number(x);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}
function isPlaying() {
  return active && playing;
}
function time(t) {
  return Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
}
function position() {
  return current?.demo ? audio.currentTime : ready ? player.getCurrentTime() || 0 : 0;
}
// 選択した曲の項目単位で元の位置を保持し、同じ曲が複数あっても区別する。
let queueOrder = null;
function restoreQueueOrder(order, entries) {
  if (
    !order ||
    !Array.from($("queueSort").options).some((option) => option.value === order.column) ||
    ![1, -1].includes(order.direction) ||
    !Array.isArray(order.indices) ||
    order.indices.length !== entries.length ||
    !order.indices.every(Number.isSafeInteger) ||
    new Set(order.indices).size !== entries.length
  )
    return;
  entries.forEach((entry, i) => {
    if (entry) entry.originalIndex = order.indices[i];
  });
  queueOrder = { column: order.column, direction: order.direction };
}
function sortQueue(column, direction) {
  if (queue.length < 2) return;
  const playingEntry = queue[queueCursor];
  if (!queueOrder) queue.forEach((entry, i) => (entry.originalIndex = i));
  queue.sort((a, b) => {
    const original = a.originalIndex - b.originalIndex;
    if (!column) return direction * original;
    return compareSongs(a.song, b.song, column, direction) || original;
  });
  queueOrder = !column && direction === 1 ? null : { column, direction };
  if (playingEntry) queueCursor = queue.indexOf(playingEntry);
  unresolvedQueue = false;
  renderQueue();
  $("queue").scrollTop = 0;
}
$("queueSort").onchange = () => {
  const column = $("queueSort").value;
  sortQueue(column, column ? initialDirection(column) : 1);
};
$("queueDirection").onclick = () => sortQueue(queueOrder?.column ?? "", -(queueOrder?.direction ?? 1));
function saveQueueState() {
  if (!initialized || unresolvedQueue) return;
  try {
    const pos =
      current?.entry && current.entry === queue[queueCursor] && current.started
        ? position()
        : resumePoint?.entry && resumePoint.entry === queue[queueCursor]
          ? resumePoint.pos
          : null;
    localStorage.setItem(
      queueStore,
      JSON.stringify({
        keys: queue.map((e) => key(e.song)),
        order: queueOrder && { ...queueOrder, indices: queue.map((entry) => entry.originalIndex) },
        cursor: queueCursor,
        pos,
        repeat: repeat === 1,
        one: repeat === 2,
        visited: queue.flatMap((e, i) => (visited.has(e) ? [i] : [])),
      }),
    );
  } catch {
    notify("選択した曲の保存に失敗しました");
  }
}
function restoreQueueState() {
  try {
    const a = JSON.parse(localStorage.getItem(queueStore));
    if (a && Array.isArray(a.keys) && !queue.length) {
      const entries = a.keys.map((k) => resolveKey(k)).map((song) => (song ? { song } : null));
      queue = entries.filter(Boolean);
      restoreQueueOrder(a.order, entries);
      unresolvedQueue = queue.length < a.keys.length;
      if (unresolvedQueue) notify("一部の曲が見つかりません。一覧を編集するまで元データを保持します");
      queueCursor = entries[a.cursor] ? queue.indexOf(entries[a.cursor]) : -1;
      if (queueCursor >= 0 && Number.isFinite(a.pos))
        resumePoint = { entry: queue[queueCursor], pos: a.pos };
      repeat = a.one ? 2 : a.repeat ? 1 : 0;
      visited = new Set((a.visited || []).map((i) => entries[i]).filter(Boolean));
    }
  } catch {
    notify("選択した曲を復元できませんでした");
  }
}
function playbackChanged(a, b) {
  return ["動画URL", "開始秒", "終了秒"].some((c) => String(a[c] ?? "") !== String(b[c] ?? ""));
}
function syncQueueSongs() {
  const oldEntry = queue[queueCursor];
  const oldPosition = queueCursor;
  const oldQueue = queue;
  // 再生中の曲と選択した曲を更新後の楽曲データにつなぎ直す。
  for (const item of sequence ? [...queue, ...sequence.entries] : queue) {
    const nextSong = resolveKey(key(item.song));
    if (nextSong) {
      if (playbackChanged(item.song, nextSong)) {
        item.error = null;
        if (resumePoint?.entry === item) resumePoint = null;
      }
      item.song = nextSong;
    }
  }
  if (sequence) {
    const before = sequence.entries.slice(0, sequence.cursor + 1);
    sequence.entries = sequence.entries.filter((e) => resolveKey(key(e.song)));
    sequence.cursor = before.filter((e) => resolveKey(key(e.song))).length - 1;
  }
  queue = oldQueue.filter((item) => resolveKey(key(item.song)));
  if (oldEntry) {
    queueCursor = queue.indexOf(oldEntry);
    if (queueCursor < 0) {
      queueCursor = oldQueue.slice(0, oldPosition).filter((e) => queue.includes(e)).length - 1;
      if (current && !sequence) current.detached = true;
    }
  }
  if (current) {
    const replacement = resolveKey(key(current.r));
    if (!replacement || playbackChanged(current.r, replacement)) {
      stop();
      current = null;
      sequence = null;
      queueCursor = -1;
      resumePoint = null;
    } else current.r = replacement;
  }
  if (resumePoint && !queue.includes(resumePoint.entry)) resumePoint = null;
  visited = new Set([...visited].filter((e) => queue.includes(e)));
}
function rememberQueue() {
  const copy = queue.slice(),
    cursor = queueCursor,
    oldOrder = queueOrder,
    oldCurrent = current,
    oldVisited = new Set(visited),
    wasDetached = current?.detached;
  notify("「選択した曲」から削除しました", () => {
    const entry = queue[queueCursor];
    queue = copy;
    queueOrder = oldOrder;
    visited = oldVisited;
    if (current === oldCurrent) {
      queueCursor = cursor;
      if (current) current.detached = wasDetached;
    } else queueCursor = queue.indexOf(entry);
    renderQueue();
  });
}
function mix(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}
function enqueue(rows, first = false) {
  if (!rows.length) return;
  if (first && sequence) {
    sequence.follow = false;
    sequence.entries.splice(sequence.cursor + 1, 0, ...rows.map((song) => ({ song })));
    updateDeck();
    return notify("次に再生 ・ " + rows[0].曲名);
  }
  unresolvedQueue = false;
  queueOrder = null;
  const insert = rows.map((song) => ({ song }));
  if (queueCursor >= queue.length) queueCursor = queue.length - 1;
  const i = first ? queueCursor + 1 : queue.length;
  queue = queue.slice(0, i).concat(insert, queue.slice(i));
  renderQueue();
  notify(first ? "次に再生 ・ " + rows[0].曲名 : rows.length + "曲を「選択した曲」に追加しました");
}
function replaceQueue(rows) {
  if (!rows.length) return false;
  sequence = null;
  unresolvedQueue = false;
  $("toast").hidden = true;
  stop();
  current = null;
  visited.clear();
  resumePoint = null;
  queueCursor = -1;
  queueOrder = null;
  queue = rows.map((song) => ({ song }));
  renderQueue();
  render();
  return true;
}
$("shuffle").onclick = () => {
  if (sequence || (!current && $("queueBox").hidden)) {
    const { entries, cursor } = playbackOrder();
    const rest = entries.slice(cursor + 1);
    if (rest.length < 2) return notify("未再生の曲が2曲以上必要です");
    mix(rest);
    if (!sequence) startList(rest.map((e) => e.song));
    else {
      sequence.follow = false;
      sequence.entries = entries.slice(0, cursor + 1).concat(rest);
      updateDeck();
    }
    return notify("未再生曲をシャッフルしました");
  }
  const slots = queue.map((e, i) => (i > queueCursor && !visited.has(e) ? i : -1)).filter((i) => i >= 0);
  if (slots.length < 2) return notify("未再生の曲が2曲以上必要です");
  const entries = slots.map((i) => queue[i]);
  queueOrder = null;
  mix(entries);
  slots.forEach((i, j) => (queue[i] = entries[j]));
  renderQueue();
  notify("未再生曲をシャッフルしました");
};
$("selectionMenu").onclick = () => {
  editingQueue = !editingQueue;
  renderQueue();
};
$("clear").onclick = () => {
  if (!queue.length || !confirm("選択した曲をすべて外しますか？")) return;
  unresolvedQueue = false;
  rememberQueue();
  queue = [];
  queueCursor = -1;
  if (current && !sequence) current.detached = true;
  visited.clear();
  renderQueue();
};
$("dedupe").onclick = () => {
  const keep = new Map();
  if (queue[queueCursor]) keep.set(key(queue[queueCursor].song), queue[queueCursor]);
  queueSelection.clear();
  for (const e of queue) {
    const k = key(e.song);
    if (keep.has(k) && keep.get(k) !== e) queueSelection.add(e);
    else keep.set(k, e);
  }
  if (!queueSelection.size) return notify("重複はありません");
  $("deleteSelectedQueue").onclick();
};
let captionSong;
function updateCredits(r) {
  const credits = $("credits");
  if (captionSong === r) return;
  captionSong = r;
  const parts = [];
  for (const c of ["ブランド名", "ゲーム名", "曲名", "歌手名", "発売日"]) {
    if (!r || !relatedValues(r, c).length) continue;
    const part =
      c === "曲名"
        ? el("span", "♫" + String(r.曲名).trim())
        : relatedLinks(r, c, c === "歌手名" ? "🎤" : "");
    if (parts.length) parts.at(-1).append("｜");
    parts.push(part);
  }
  credits.replaceChildren(...(parts.length ? parts : ["曲を選んでください"]));
}
function updateDeck() {
  const { entries, cursor } = playbackOrder();
  const index = current ? cursor : Math.max(0, cursor);
  const r = current?.r || entries[index]?.song;
  const upcoming =
    repeat === 2 && current && active && !current.detached
      ? r
      : entries[index + 1]?.song ||
        (repeat === 1 && entries.some((e) => !e.error) ? entries[0]?.song : null);
  updateCredits(r);
  $("upNext").hidden = !upcoming;
  $("nextTitle").textContent = upcoming?.曲名 || "";
  $("upNext").title = upcoming ? "再生順を開く ・ " + upcoming.曲名 : "";
  $("video").hidden = !(current && !current.demo && active);
  $("progress").hidden = !current?.demo;
  const star = $("starNow");
  star.hidden = !r;
  star.className = "star";
  star.setAttribute("aria-pressed", !!r && favorites.has(key(r)));
  star.onclick = () => favoriteStar(r).click();
  mark($("start"), isPlaying() ? "pause" : "play", isPlaying() ? "一時停止" : "再生");
  $("repeat").setAttribute("aria-pressed", repeat > 0);
  $("repeat").dataset.mode = repeat;
  $("repeat").title = ["リピート オフ", "全曲リピート", "1曲リピート"][repeat];
  $("repeat").setAttribute("aria-label", $("repeat").title);
}
function renderQueue() {
  if (queue.length < 2) queueOrder = null;
  $("queueSort").disabled = $("queueDirection").disabled = queue.length < 2;
  $("queueSort").value = queueOrder?.column ?? "";
  showDirection($("queueDirection"), queueOrder?.direction ?? 1);
  saveQueueState();
  updateDeck();
  const pane = $("queue"),
    offset = pane.scrollTop;
  pane.replaceChildren();
  for (const e of queueSelection) if (!queue.includes(e)) queueSelection.delete(e);
  if (!queue.includes(selectionAnchor)) selectionAnchor = null;
  $("queueCount").textContent = queue.length + "曲";
  $("queueBadge").textContent = queue.length;
  $("queueTab").setAttribute("aria-label", "選択した曲 " + queue.length + "曲");
  $("editQueue").hidden = !editingQueue;
  $("selectionMenu").setAttribute("aria-pressed", editingQueue);
  $("selectionCount").textContent = queueSelection.size + "曲選択";
  for (const id of [
    "moveTop",
    "moveUp",
    "moveDown",
    "moveBottom",
    "deleteSelectedQueue",
    "clearQueueSelection",
  ])
    $(id).disabled = !queueSelection.size;
  if (!queue.length) pane.append(div("empty", "＋ で曲を追加できます"));
  queue.forEach((e, i) => {
    const live = !sequence && i === queueCursor && !current?.detached;
    const row = div("song" + (live ? " live" : ""));
    row.draggable = true;
    row.ondragstart = (event) => {
      dragEntry = e;
      event.dataTransfer.setData("text/plain", String(i));
    };
    row.ondragend = () => (dragEntry = null);
    row.ondragover = (event) => {
      if (dragEntry) event.preventDefault();
    };
    row.ondrop = (event) => {
      event.preventDefault();
      const old = queue[queueCursor],
        from = queue.indexOf(dragEntry);
      if (from === -1 || i === from) return;
      queueOrder = null;
      queue.splice(from, 1);
      queue.splice(i, 0, dragEntry);
      if (old) queueCursor = queue.indexOf(old);
      renderQueue();
    };
    if (editingQueue) {
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = queueSelection.has(e);
      cb.setAttribute("aria-label", e.song.曲名 + "を選択");
      cb.onclick = (event) => {
        const start = event.shiftKey && selectionAnchor ? queue.indexOf(selectionAnchor) : i;
        for (let j = Math.min(start, i); j <= Math.max(i, start); j++)
          if (cb.checked) queueSelection.add(queue[j]);
          else queueSelection.delete(queue[j]);
        selectionAnchor = e;
        renderQueue();
      };
      row.append(cb);
    } else row.append(el("small", live ? "▶" : String(i + 1).padStart(2, "0")));
    const button = div("queued");
    const playSelected = () => playQueue(i);
    button.onclick = playSelected;
    const info = trackInfo(e.song, true, playSelected);
    if (e.error) info.append(el("small", "再生不可 ・ " + e.error));
    button.append(info);
    row.append(
      button,
      favoriteStar(e.song),
      ib("close", "「選択した曲」から削除", () => {
        queueSelection.clear();
        queueSelection.add(e);
        $("deleteSelectedQueue").onclick();
      }),
    );
    pane.append(row);
  });
  pane.scrollTop = offset;
}
function stop() {
  ++attempt;
  active = false;
  playing = false;
  audio.pause();
  if (audio.getAttribute("src")) {
    URL.revokeObjectURL(audio.src);
    audio.removeAttribute("src");
    audio.load();
  }
  if (ready) player.stopVideo();
}
function single(r) {
  startList([r]);
}
function playQueue(i) {
  sequence = null;
  playAt(i);
}
function playAt(i) {
  const entries = sequence?.entries || queue;
  if (i < 0 || i >= entries.length) {
    stop();
    sequence = null;
    current = null;
    queueCursor = -1;
    visited.clear();
    render();
    renderQueue();
    return;
  }
  if (sequence) {
    sequence.cursor = i;
    const entry = entries[i];
    play(entry.song, entry);
    return;
  }
  queueCursor = i;
  const e = queue[i];
  visited.add(e);
  play(e.song, e);
  const el = $("queue").children[i],
    pane = $("queue");
  if (el) pane.scrollTop = Math.max(0, el.offsetTop - 6);
}
function next(auto = false) {
  if (auto && repeat === 2 && current?.started && !current.detached) {
    play(current.r, current.entry);
    return;
  }
  const { entries, cursor } = playbackOrder();
  let i = cursor + 1;
  if (i >= entries.length && repeat === 1 && entries.some((e) => !e.error)) {
    visited.clear();
    i = 0;
  }
  playAt(i);
}
function fail(reason) {
  if (!active || !current) return;
  const token = attempt;
  active = false;
  playing = false;
  if (current.entry) current.entry.error = reason;
  notify("再生不可 ・ " + reason);
  renderQueue();
  render();
  const { entries, cursor } = playbackOrder();
  if (current.entry && (cursor + 1 < entries.length || repeat === 1) && entries.some((e) => !e.error))
    setTimeout(() => {
      if (token === attempt && !active) next();
    }, 1700);
}
function loaded() {
  if (!active || !current) return;
  if (!current.counted) {
    const m = read("metrics", {});
    m[monthKey()] = (m[monthKey()] || 0) + 1;
    write("metrics", m);
    recordPlay();
  }
  current.started = true;
  playing = true;
  progressTime = performance.now();
  if (current.entry) current.entry.error = null;
  renderQueue();
  render();
}
function paused() {
  if (!active) return;
  playing = false;
  renderQueue();
  render();
}
function youtube() {
  if (ready) return Promise.resolve();
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("YouTubeの接続を確認してください")), 15000);
    window.onYouTubeIframeAPIReady = () => {
      player = new YT.Player("player", {
        width: "100%",
        height: "100%",
        playerVars: { playsinline: 1 },
        events: {
          onReady: () => {
            ready = true;
            clearTimeout(timer);
            resolve();
          },
          onStateChange: (e) => {
            if (!active || current?.demo) return;
            if (e.data === 1) loaded();
            if (e.data === 2) paused();
            if (e.data === 0 && current.started) next(true);
          },
          onError: (e) => {
            if (!current?.demo) fail("YouTube エラー " + e.data);
          },
          onAutoplayBlocked: () => {
            if (!current?.demo) notify("動画内の再生ボタンを押してください");
          },
        },
      });
    };
    if (window.YT?.Player) window.onYouTubeIframeAPIReady();
    else {
      const script = el("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.onerror = () => {
        clearTimeout(timer);
        reject(Error("YouTubeに接続できません"));
      };
      document.head.append(script);
    }
  }).catch((e) => {
    apiPromise = null;
    throw e;
  });
  return apiPromise;
}
async function play(r, entry) {
  stop();
  const token = attempt;
  const demo = isDemo(r),
    start = seconds(r.開始秒) ?? 0,
    end = seconds(r.終了秒),
    id = vid(r.動画URL);
  let pos = start;
  if (
    entry &&
    resumePoint?.entry === entry &&
    Number.isFinite(resumePoint.pos) &&
    resumePoint.pos >= start &&
    (end === null || resumePoint.pos < end)
  )
    pos = resumePoint.pos;
  resumePoint = null;
  current = { r, entry, demo, end };
  active = true;
  renderQueue();
  render();
  if (!demo && mobile.matches) $("deck").scrollIntoView({ block: "start" });
  try {
    if (demo) {
      audio.src = demoAudio(demoSongs.indexOf(r));
      audio.currentTime = pos;
      audio.onplaying = () => {
        if (token === attempt) loaded();
      };
      audio.onpause = () => {
        if (token === attempt && audio.paused && !audio.ended) paused();
      };
      audio.onended = () => {
        if (token === attempt && audio.ended) next(true);
      };
      await audio.play();
    } else {
      if (!id || !Number.isFinite(start) || (end !== null && (!Number.isFinite(end) || end <= start)))
        return fail("URLまたは再生区間が不正です");
      await youtube();
      if (token !== attempt) return;
      const opts = { videoId: id, startSeconds: pos };
      if (end !== null) opts.endSeconds = end;
      player.loadVideoById(opts);
    }
  } catch (e) {
    if (token === attempt) fail(e.message);
  }
}
function togglePlay() {
  const changedTab = $("queueBox").hidden
    ? !sequence || (sequence.source && sequence.source !== tab)
    : !!sequence;
  if (!active || (!playing && changedTab)) {
    if ($("queueBox").hidden) return startList(tabSongs, tabSongs[0], tab);
    if (current && !sequence && !current.detached) return play(current.r, current.entry);
    if (resumePoint && queue.includes(resumePoint.entry))
      return playQueue(queue.indexOf(resumePoint.entry));
    if (queue.length) return playQueue(0);
    return notify("曲を選んでください");
  }
  if (current.demo) {
    if (audio.paused) audio.play().catch((e) => fail(e.message));
    else audio.pause();
  } else if (ready) {
    if (playing) player.pauseVideo();
    else player.playVideo();
  }
}
$("start").onclick = togglePlay;
function skipTrack(delta) {
  const { entries, cursor } = playbackOrder();
  if (!entries.length && !current) return notify("再生できる曲がありません");
  if (!current && $("queueBox").hidden) {
    return startList(tabSongs, tabSongs[delta > 0 && tabSongs.length > 1 ? 1 : 0], tab);
  }
  if (!current && cursor < 0) return playQueue(delta > 0 && entries.length > 1 ? 1 : 0);
  if (delta > 0) next();
  else playAt(Math.max(0, cursor - 1));
}
$("next").onclick = () => skipTrack(1);
$("prev").onclick = () => skipTrack(-1);
$("repeat").onclick = () => {
  repeat = (repeat + 1) % 3;
  renderQueue();
  notify($("repeat").title);
};
$("seek").oninput = () => {
  if (current?.demo) audio.currentTime = +$("seek").value;
};
const clockFormat = new Intl.DateTimeFormat("ja-JP", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
function showTime() {
  const time = clockFormat.format(new Date());
  if ($("realClock").textContent !== time) $("realClock").textContent = time;
}
showTime();
setInterval(showTime, 1000);
document.addEventListener("visibilitychange", showTime);

const deck = $("deck");
const fullscreenButton = $("playerFullscreen");
function updateFullscreen() {
  const on = document.fullscreenElement === deck || deck.classList.contains("windowFill");
  deck.classList.toggle("expanded", on);
  mark(fullscreenButton, on ? "collapse" : "expand", on ? "全画面表示を終了" : "全画面表示");
  fullscreenButton.setAttribute("aria-pressed", on);
}
document.addEventListener("fullscreenchange", updateFullscreen);
fullscreenButton.onclick = async () => {
  if (deck.classList.contains("windowFill")) {
    deck.classList.remove("windowFill");
    updateFullscreen();
  } else if (document.fullscreenElement === deck) {
    await document.exitFullscreen();
  } else {
    // 要素の全画面表示に対応しない端末ではブラウザの表示領域まで広げる。
    try {
      await deck.requestFullscreen();
    } catch {
      deck.classList.add("windowFill");
    }
    updateFullscreen();
  }
};
updateFullscreen();
$("theaterToggle").onclick = () => {
  if (deck.classList.contains("expanded")) return;
  const on = document.body.classList.toggle("theater");
  $("theaterToggle").setAttribute("aria-pressed", on);
  if (on) {
    $("deck").scrollIntoView({ block: "start" });
  }
};
document.addEventListener("keydown", (e) => {
  if (
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.isComposing ||
    document.querySelector("dialog[open]") ||
    e.target.closest("input,select,textarea,[role=separator]") ||
    (e.key === " " && e.target.closest("button"))
  )
    return;
  const b = {
    " ": "start",
    ArrowLeft: "prev",
    ArrowRight: "next",
    r: "repeat",
    f: "theaterToggle",
  }[e.key];
  if (e.key === "Escape" && deck.classList.contains("expanded")) {
    if (deck.classList.contains("windowFill")) fullscreenButton.click();
    return;
  }
  if (e.key === "/" && !deck.classList.contains("expanded")) {
    e.preventDefault();
    $("query").focus();
  }
  if (b) {
    e.preventDefault();
    $(b).click();
  }
  if (e.key === "Escape" && document.body.classList.contains("theater")) $("theaterToggle").click();
});
function flush() {
  saveQueueState();
  if (elapsedSeconds > 0) {
    const m = read("metrics", {});
    m.seconds = (m.seconds || 0) + elapsedSeconds;
    write("metrics", m);
    elapsedSeconds = 0;
  }
}
window.addEventListener("pagehide", flush);
setInterval(flush, 5000);
setInterval(() => {
  if (!isPlaying()) return;
  const t = performance.now();
  elapsedSeconds += Math.min(60, (t - progressTime) / 1000);
  progressTime = t;
  if (current.demo) {
    const n = audio.duration || 0;
    $("seek").max = n;
    $("seek").value = audio.currentTime;
    $("elapsed").textContent = time(audio.currentTime);
    $("duration").textContent = time(n);
  } else if (current.end !== null && position() >= current.end) next(true);
}, 250);
async function loadPublicLibrary() {
  initPersonal();
  try {
    if (location.protocol === "file:") throw Error("ローカル表示");
    const res = await fetch("songs.json", {
      cache: "no-cache",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok && res.status !== 404) throw Error("HTTP " + res.status);
    const data = res.status === 404 ? [] : await res.json();
    if (!Array.isArray(data) || data.some((r) => !r?.曲名)) throw Error("データ形式が不正です");
    catalog = normalizeRows(data);
  } catch (e) {
    $("status").textContent = "公開曲を読み込めません（" + e.message + "）";
  }
  initPublicChanges();
  mergePersonal();
}
async function init() {
  document.querySelector("main").inert = true;
  if (document.body.hasAttribute("data-admin")) await initAdmin();
  else await loadPublicLibrary();
  document.querySelector("main").inert = false;
  migratePlaylists();
  restoreQueueState();
  initialized = true;
  render();
  renderQueue();
  showQueue(!!resumePoint);
}
init();

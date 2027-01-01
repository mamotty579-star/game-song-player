const audio = new Audio();
let sequence = null;
function startList(rows, song = rows[0], source = null, index = rows.indexOf(song), followRow = true) {
  if (index < 0 || index >= rows.length) return notify("再生できる曲がありません");
  const entries = source && rows === tabSongs ? tabEntries.slice() : rows.map((song) => ({ song }));
  sequence = { source, follow: !!source, entries, cursor: index };
  playAt(index, followRow);
}
// タブを切り替えても再生元の順番を追跡する。同じ曲が複数あるときは行で区別する。
function syncTabOrder() {
  if (!sequence) return;
  const source = sequence.source;
  const list = getTab(source);
  if (source !== "all" && !list) return;
  if (!sequence.follow) {
    if (!list) return;
    const remaining = new Set(list.entries);
    const keep = (e) => !e.ref || remaining.has(e);
    if (current) current.detached = !keep(current.entry);
    sequence.cursor = sequence.entries.slice(0, sequence.cursor + 1).filter(keep).length - 1;
    sequence.entries = sequence.entries.filter(keep);
    return;
  }
  const view = views.get(source);
  const entries =
    source === tab ? tabEntries : visibleEntries(list, view?.filters || defaults, view?.query || "");
  const previous = sequence.entries;
  if (list) sequence.entries = entries.slice();
  else {
    const bySong = new Map(previous.map((e) => [e.song, e]));
    if (current?.entry) bySong.set(current.r, current.entry);
    sequence.entries = entries.map((e) => bySong.get(e.song) || e);
  }
  if (previous.length === sequence.entries.length && previous.every((e, i) => e === sequence.entries[i]))
    return;
  const index = sequence.entries.indexOf(current?.entry);
  if (current) current.detached = index < 0;
  if (index >= 0) {
    sequence.cursor = index;
    return;
  }
  // 再生中の行を外したときは、その直後の曲から続ける。
  const remaining = new Set(sequence.entries);
  const next = previous.slice(sequence.cursor + 1).find((e) => remaining.has(e));
  sequence.cursor = next
    ? sequence.entries.indexOf(next) - 1
    : Math.max(-1, Math.min(sequence.cursor, sequence.entries.length) - 1);
}
function playbackOrder() {
  if (sequence) return sequence;
  return { entries: tabEntries, cursor: resumePoint ? tabEntries.indexOf(resumePoint.entry) : -1 };
}
let repeat = 0,
  attempt = 0,
  resumePoint = null,
  initialized = false;
let apiPromise,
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
  if (current?.local) return localVideo?.currentTime || 0;
  return current?.demo ? audio.currentTime : ready ? player.getCurrentTime() || 0 : 0;
}
function savePlayback() {
  if (!initialized) return;
  const list = getTab(sequence?.source || tab);
  const entry = current?.entry || resumePoint?.entry;
  const index = list?.entries.indexOf(entry) ?? -1;
  write(sessionKey, {
    tab: list?.id || tab,
    repeat,
    index,
    ref: entry?.ref,
    pos: index >= 0 ? (current?.started ? position() : resumePoint?.pos) : null,
  });
}
function restorePlayback() {
  const saved = read(sessionKey, {}) || {};
  repeat = [1, 2].includes(saved.repeat) ? saved.repeat : 0;
  const list = getTab(saved.tab);
  const entry = list?.entries[saved.index];
  if (list) tab = list.id;
  if (entry?.song && entry.ref === migrateKey(saved.ref) && Number.isFinite(saved.pos))
    resumePoint = { entry, pos: saved.pos };
}
function playbackChanged(a, b) {
  return ["動画URL", "開始秒", "終了秒"].some((c) => String(a[c] ?? "") !== String(b[c] ?? ""));
}
// 旧形式の参照と、編集で差し替えた動画の参照を更新する。
function syncSongs(replacements = new Map()) {
  const remap = (k) => replacements.get(k) ?? migrateKey(k);
  for (const [state, name, prop] of [
    [manualOrders, manualKey, "all"],
    [orders.all, orderKey, "keys"],
  ]) {
    const refs = state[prop];
    if (!Array.isArray(refs)) continue;
    const next = refs.map(remap);
    if (next.some((k, i) => k !== refs[i])) {
      state[prop] = next;
      write(name, name === manualKey ? manualOrders : orders);
    }
  }
  refreshPrefs(remap, true);
  let migrated = false;
  const entries = new Set(sequence?.entries || []);
  for (const list of customTabs) for (const e of list.entries) entries.add(e);
  for (const e of entries) {
    const ref = remap(e.ref || (e.song && key(e.song)));
    const next = resolveKey(ref);
    if (!next || !e.song || playbackChanged(e.song, next)) {
      e.error = null;
      if (resumePoint?.entry === e) resumePoint = null;
    }
    e.song = next;
    if (e.ref && e.ref !== ref) {
      e.ref = ref;
      migrated = true;
    }
  }
  libraryTools.migrate(replacements);
  libraryTools.updateSmart();
  if (migrated) commitTabs(customTabs);
  if (current) {
    const replacement = resolveKey(key(current.r));
    if (!replacement || playbackChanged(current.r, replacement)) {
      stop();
      current = null;
      sequence = null;
      resumePoint = null;
    } else current.r = replacement;
  }
  if (sequence && !sequence.follow) {
    sequence.cursor = sequence.entries.slice(0, sequence.cursor + 1).filter((e) => e.song).length - 1;
    sequence.entries = sequence.entries.filter((e) => e.song);
  }
}
function mix(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}
function playNext(song) {
  if (!sequence) return single(song);
  sequence.follow = false;
  sequence.entries.splice(sequence.cursor + 1, 0, { song, temporary: true });
  updateDeck();
  notify("次に再生 ・ " + song.曲名);
}
// 手動順とタブの元の順番を残し、フィルターで隠れている行は動かさない。
function saveShuffle(source, entries) {
  const rows = entries.filter((e) => !e.temporary);
  if (source === "all") {
    const all = orderedSongs(management ? adminPool("all") : [...songs]);
    const keys = replaceVisible(
      all,
      rows.map((e) => e.song),
    ).map(key);
    const order = { column: "shuffle", direction: 1, keys };
    if (!write(orderKey, { ...orders, all: order })) return false;
    orders.all = order;
    syncOrder();
    render();
    return true;
  }
  const list = getTab(source);
  if (!list) return false;
  if (!list.order) list.entries.forEach((e, i) => (e.originalIndex = i));
  return changeList(list, replaceVisible(list.entries, rows), { column: "shuffle", direction: 1 });
}
function shuffleTab() {
  if (!initialized) return;
  render();
  // 並べ替えは開いているタブが対象。別タブでの再生順はそのままにする。
  const here = sequence?.source === tab;
  const { entries, cursor } = !sequence || here ? playbackOrder() : { entries: tabEntries, cursor: -1 };
  const rest = entries.slice(cursor + 1);
  if (rest.length < 2) return notify("残りの曲が2曲以上必要です");
  mix(rest);
  // 偶然同じ表示順になった場合は、異なる2曲を入れ替える。
  if (rest.every((e, i) => e.song === entries[cursor + 1 + i].song)) {
    const other = rest.findIndex((e) => e.song !== rest[0].song);
    if (other < 0) return notify("残りはすべて同じ曲です");
    [rest[0], rest[other]] = [rest[other], rest[0]];
  }
  const source = tab;
  const order = entries.slice(0, cursor + 1).concat(rest);
  if (!saveShuffle(source, order)) return;

  if (!sequence) {
    // 再生開始前は並べ替え後の一覧から開始。再開位置があればその曲を保つ。
    const index = Math.max(0, cursor);
    startList(tabSongs, tabSongs[index], tab, index);
  } else if (here) {
    // 「次に再生」の一時的な行も含め、現在の曲は読み込み直さない。
    if (!sequence.follow) sequence.entries = order;
    sequence.cursor = cursor;
    updateDeck();
    savePlayback();
  }
  const name = source === "all" ? "すべて" : getTab(source)?.name || "再生順";
  notify("「" + name + "」の残り" + rest.length + "曲をシャッフルしました");
}
let captionSong, captionLayout;
function updateCredits(r) {
  const fields = r ? displayedFields(r) : [];
  const layout = JSON.stringify(fields);
  if (captionSong === r && captionLayout === layout) return;
  captionSong = r;
  captionLayout = layout;
  const parts = [];
  for (const [c, values] of fields) {
    if (parts.length) parts.push("　");
    parts.push(c === "曲名" ? el("strong", values[0]) : relatedLinks(r, c, values));
  }
  $("credits").replaceChildren(...(parts.length ? parts : [r ? "未設定" : "曲を選んでください"]));
}
function updateDeck() {
  const { entries, cursor } = playbackOrder();
  const index = current ? cursor : Math.max(0, cursor);
  const r = current?.r || entries[index]?.song;
  updateCredits(r);
  $("screen").hidden = isDemo(r);
  $("video").hidden = !(current && !current.demo && !current.local && active);
  $("progress").hidden = !current?.demo;
  mark($("start"), isPlaying() ? "pause" : "play", isPlaying() ? "一時停止" : "再生");
  $("repeat").setAttribute("aria-pressed", repeat > 0);
  $("repeat").dataset.mode = repeat;
  $("repeat").title = ["リピート オフ", "全曲リピート", "1曲リピート"][repeat];
  $("repeat").setAttribute("aria-label", $("repeat").title);
}
function stop(switching = false, keepId = null) {
  if (typeof drive!=="undefined") drive.cancel(keepId);
  ++attempt;
  active = false;
  playing = false;
  audio.pause();
  if (audio.getAttribute("src")) {
    URL.revokeObjectURL(audio.src);
    audio.removeAttribute("src");
    audio.load();
  }
  releaseLocalVideo(switching);
  if (ready) player.stopVideo();
}
function single(r) {
  startList([r]);
}
function playAt(i, followRow = true) {
  const entries = sequence.entries;
  if (i < 0 || i >= entries.length) {
    stop();
    sequence = null;
    current = null;
    resumePoint = null;
    render();
    return;
  }
  sequence.cursor = i;
  play(entries[i].song, entries[i], followRow);
}
function next(auto = false) {
  if (auto && repeat === 2 && current?.started && !current.detached) {
    play(current.r, current.entry);
    return;
  }
  const { entries, cursor } = playbackOrder();
  let i = cursor + 1;
  if (i >= entries.length && repeat === 1 && entries.some((e) => !e.error)) {
    i = 0;
  }
  playAt(i);
}
function fail(reason) {
  if (!active || !current) return;
  const token = attempt;
  active = false;
  playing = false;
  if (driveId(current.local)) drive.cancel();
  releaseLocalVideo();
  if (current.entry) current.entry.error = reason;
  notify("再生不可 ・ " + reason);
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
  savePlayback();
  render();
}
function paused() {
  if (!active) return;
  playing = false;
  render();
}
let localVideo = null;
// 音声ファイルはイコライザーの前段でフェードする。
let fadeContext;
const audioFades = new WeakMap();
function prepareFade(media) {
  let gain, input, timer;
  try {
    fadeContext ??= new AudioContext();
    if (fadeContext.state !== "running") void fadeContext.resume().catch(() => {});
    if (fadeContext.state === "running") {
      const node = fadeContext.createGain();
      node.gain.value = 0;
      equalizer.connectFade(media, node);
      input = fadeContext.createMediaElementSource(media);
      input.connect(node);
      gain = node;
    }
  } catch {
    // Web Audio が使えない場合は要素の音量で調整する。
  }
  if (!gain) media.volume = 0;
  function ramp(target, ms) {
    if (gain) {
      const now = fadeContext.currentTime;
      const param = gain.gain;
      const value = param.value;
      param.cancelScheduledValues(now);
      param.setValueAtTime(value, now);
      const end = now + ms / 1000;
      param.linearRampToValueAtTime(target, end);
      return end;
    }
    clearInterval(timer);
    const start = performance.now();
    const from = media.volume;
    timer = setInterval(() => {
      const fraction = Math.min(1, (performance.now() - start) / ms);
      media.volume = from + (target - from) * fraction;
      if (fraction === 1) clearInterval(timer);
    }, 5);
  }
  media.addEventListener("playing", () => {
    if (media === localVideo) ramp(1, 30);
  }, { once: true });
  audioFades.set(media, {
    ramp,
    close() {
      clearInterval(timer);
      input?.disconnect();
      gain?.disconnect();
      audioFades.delete(media);
    },
  });
}
function releaseLocalVideo(switching = false) {
  if (!localVideo) return;
  const media = localVideo;
  localVideo = null;
  soundTools.stop(media);
  libraryTools.layout();
  localLyrics.clear();
  $("audioArtwork")?.remove();
  const fade = audioFades.get(media);
  if (switching && fade && !media.paused && !media.ended && media.readyState >= 2) {
    // 音量がゼロになるまで旧要素を残す。連打時もこの曲だけを破棄する。
    media.hidden = true;
    media.removeAttribute("id");
    const end = fade.ramp(0, 50);
    const deadline = performance.now() + 250;
    // 負荷が高いと音声の時計が遅れる。出力がゼロになるまで数フレームの余裕を持たせる。
    setTimeout(function finish() {
      if (end && fadeContext.state === "running" && fadeContext.currentTime < end + 0.006 &&
          performance.now() < deadline) {
        setTimeout(finish, 10);
        return;
      }
      disposeLocal(media);
    }, 60);
  } else disposeLocal(media);
}
function disposeLocal(media) {
  media.pause();
  audioFades.get(media)?.close();
  equalizer.release(media);
  URL.revokeObjectURL(media.src);
  media.removeAttribute("src");
  media.load();
  media.remove();
}
function resumeLocal(media) {
  equalizer.warm();
  media.play().catch((error) => {
    if (media !== localVideo || error.name === "AbortError") return;
    if (error.name === "NotAllowedError") notify("プレイヤー内の再生ボタンを押してください");
    else fail("ファイルを再生できません。ブラウザが対応している形式か確認してください。");
  });
}
async function playLocal(id, pos, start, token) {
  equalizer.warm();
  const source = driveId(id) ? await drive.source(id) : await localMedia.source(id);
  if (token !== attempt) return;
  const media = source.preparedMedia || el(source.audioOnly ? "audio" : "video");
  localVideo = media;
  libraryTools.layout();
  media.id = source.audioOnly ? "localAudio" : "localVideo";
  media.controls = media.playsInline = true;
  soundTools.start(media, source, id);
  if (source.audioOnly) prepareFade(media);
  equalizer.attach();
  function begin() {
    if (media !== localVideo) return;
    media.onloadedmetadata = null;
    if (start >= media.duration) return fail("開始秒がファイルの長さ以上です");
    const target = pos < media.duration ? pos : start;
    if (media.currentTime !== target) media.currentTime = target;
    resumeLocal(media);
  }
  media.onloadedmetadata = begin;
  let planned = null;
  if (source.url) media.onwaiting = () => source.buffering(true);
  if (driveId(id)) media.addEventListener("timeupdate", () => {
    if (media !== localVideo || media.paused) return;
    const {entries, cursor} = playbackOrder();
    const following = entries[cursor + 1] || (repeat === 1 && entries[0]);
    const target = driveId(following?.song?.動画URL);
    const remaining = Math.min(current.end ?? Infinity, media.duration) - media.currentTime;
    const prepare = target && target !== id && repeat !== 2 &&
      remaining <= (drive.format(target) === "MP4" ? 30 : 15);
    const offset = seconds(following?.song?.開始秒) || 0;
    const plan = prepare ? target + ":" + offset : null;
    if (planned === plan) return;
    planned = plan;
    void drive.prefetch(prepare ? target : null, offset);
  });
  media.onplaying = () => {
    source.buffering?.(false);
    if (media === localVideo) loaded();
  };
  media.onpause = () => {
    if (media === localVideo && !media.ended) paused();
  };
  media.onended = () => {
    if (media === localVideo) next(true);
  };
  let streaming = !!source.url;
  media.onerror = async () => {
    if (media !== localVideo) return;
    if (!streaming) return fail("ファイルを読み込めません。形式や保存先を確認してください。");
    streaming = false;
    media.onloadedmetadata = begin;
    pos = media.currentTime || pos;
    source.buffering(true);
    notify("ストリーミングを利用できないため、全体を読み込みます。");
    try {
      const file = await source.fallback();
      if (media === localVideo) media.src = URL.createObjectURL(file);
    } catch (error) {
      if (media === localVideo) fail(error.message);
    }
  };
  if (!source.preparedMedia) media.src = source.url || URL.createObjectURL(source.file);
  $("screen").append(media);
  if (source.preparedMedia && media.readyState >= 1) begin();
  if (source.audioOnly) void audioArtwork.show(source, media);
  void localLyrics.show(source, media, id, start, current.end);
}
// 再生確認と通常再生でロードを共有し、APIの準備完了通知を上書きしない。
let youtubeLoading;
function youtubeApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (youtubeLoading) return youtubeLoading;
  youtubeLoading = new Promise((resolve, reject) => {
    const script = el("script");
    function failLoad() {
      clearTimeout(timer);
      script.remove();
      reject(Error("YouTubeに接続できません"));
    }
    const timer = setTimeout(failLoad, 15000);
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer);
      resolve();
    };
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = failLoad;
    document.head.append(script);
  }).catch((error) => {
    youtubeLoading = null;
    throw error;
  });
  return youtubeLoading;
}
function youtube() {
  if (ready) return Promise.resolve();
  if (apiPromise) return apiPromise;
  apiPromise = youtubeApi().then(() => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("YouTubeの接続を確認してください")), 15000);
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
          if (!active || current?.demo || current?.local) return;
          if (e.data === 1) loaded();
          if (e.data === 2) paused();
          if (e.data === 0 && current.started) next(true);
        },
        onError: (e) => {
          if (active && !current?.demo && !current?.local) fail("YouTube エラー " + e.data);
        },
        onAutoplayBlocked: () => {
          if (active && !current?.demo && !current?.local)
            notify("動画内の再生ボタンを押してください");
        },
      },
    });
  })).catch((e) => {
    apiPromise = null;
    throw e;
  });
  return apiPromise;
}
// 一覧を見ているときだけ次の1曲まで表示する。行の高さは折り返しや見出しで変わる。
function followPlayingRow(token, wasVisible) {
  if (
    token !== attempt ||
    moving ||
    document.querySelector("dialog[open]") ||
    deck.classList.contains("expanded") ||
    document.body.classList.contains("theater")
  )
    return;
  const pane = $("rows");
  const rows = pane.querySelectorAll(".song");
  const index = Array.from(rows).findIndex((row) => row.classList.contains("live"));
  if (index < 0) return;
  const rect = rows[index].getBoundingClientRect();
  if (rect.bottom <= 0 || (!wasVisible && rect.top >= innerHeight)) return;
  if (index === rows.length - 1 && !$("more").hidden) {
    $("more").click();
  }
  const next = rows[index + 1] || pane.querySelectorAll(".song")[index + 1];
  const bottom = next?.getBoundingClientRect().bottom ?? rect.bottom;
  if (bottom > innerHeight) window.scrollBy(0, Math.ceil(Math.min(bottom - innerHeight, rect.top)));
}
async function play(r, entry, followRow = true) {
  stop(true, driveId(r.動画URL));
  const token = attempt;
  const demo = isDemo(r),
    start = seconds(r.開始秒) ?? 0,
    end = seconds(r.終了秒),
    local = driveId(r.動画URL) || localVideoId(r.動画URL),
    id = local || vid(r.動画URL);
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
  current = { r, entry, demo, end, local };
  active = true;
  const following = sequence?.source === tab;
  const previousRow = following && $("rows").querySelectorAll(".song")[playbackOrder().cursor];
  const before = previousRow && previousRow.getBoundingClientRect();
  const wasVisible = before && before.top < innerHeight && before.bottom > 0;
  render();
  if (following) {
    if (followRow) requestAnimationFrame(() => followPlayingRow(token, wasVisible));
  } else if (!demo && mobile.matches) $("deck").scrollIntoView({ block: "start" });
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
      if (local) return await playLocal(local, pos, start, token);
      await youtube();
      if (token !== attempt) return;
      const opts = { videoId: id, startSeconds: pos };
      if (end !== null) opts.endSeconds = end;
      player.loadVideoById(opts);
    }
  } catch (e) {
    if (token === attempt) {
      if (driveId(local)) {
        stop();
        notify(e.message);
        render();
      } else fail(e.message);
    }
  }
}
function togglePlay() {
  const changedTab =
    sequence?.source && (sequence.source !== tab || !sequence.entries.includes(current?.entry));
  if (!active || (!playing && changedTab)) {
    const index = resumePoint ? tabEntries.indexOf(resumePoint.entry) : -1;
    // プレイヤーから再生したときは一覧へスクロールせず、操作位置を保つ。
    return startList(tabSongs, tabSongs[Math.max(0, index)], tab, Math.max(0, index), false);
  }
  if (current.demo) {
    if (audio.paused) audio.play().catch((e) => fail(e.message));
    else audio.pause();
  } else if (current.local) {
    if (!localVideo) return;
    if (localVideo.paused) resumeLocal(localVideo);
    else localVideo.pause();
  } else if (ready) {
    if (playing) player.pauseVideo();
    else player.playVideo();
  }
}
$("start").onclick = togglePlay;
function skipTrack(delta) {
  const { entries, cursor } = playbackOrder();
  if (!entries.length && !current) return notify("再生できる曲がありません");
  if (!sequence) {
    const index = Math.max(0, Math.min(entries.length - 1, Math.max(0, cursor) + delta));
    return startList(tabSongs, tabSongs[index], tab, index);
  }
  if (delta > 0) next();
  else playAt(Math.max(0, cursor - 1));
}
$("next").onclick = () => skipTrack(1);
$("prev").onclick = () => skipTrack(-1);
$("repeat").onclick = () => {
  repeat = (repeat + 1) % 3;
  updateDeck();
  savePlayback();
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
// 管理画面の保存済みHTMLには従来のボタンが残っている。
$("theaterToggle")?.remove();
const displayModes = [
  ["full", "全画面表示", "expand"],
  ["window", "疑似全画面表示", "windowFill"],
  ["theater", "シアターモード", "screen"],
];
const modeKey = "displayMode.v1";
let preferredMode = read(modeKey, read("windowFill.v1", false) ? "window" : "full");
if (!displayModes.some(([id]) => id === preferredMode)) preferredMode = "full";
function activeMode() {
  if (document.fullscreenElement === deck) return "full";
  if (deck.classList.contains("windowFill")) return "window";
  if (document.body.classList.contains("theater")) return "theater";
  return null;
}
function updateFullscreen() {
  const active = activeMode();
  const [, name, glyph] = displayModes.find(([id]) => id === (active || preferredMode));
  deck.classList.toggle("expanded", active === "full" || active === "window");
  const label = active ? name + "を終了" : name;
  mark(fullscreenButton, active === "full" ? "collapse" : glyph, label);
  fullscreenButton.title = label + "（クリックで切替／長押し・右クリックでモード選択）";
  fullscreenButton.setAttribute("aria-pressed", !!active);
}
async function switchMode(mode) {
  if (mode) {
    preferredMode = mode;
    write(modeKey, mode);
  }
  if (document.fullscreenElement === deck && mode !== "full") {
    try { await document.exitFullscreen(); }
    catch { updateFullscreen(); return; }
  }
  document.body.classList.toggle("theater", mode === "theater");
  deck.classList.toggle("windowFill", mode === "window");
  if (mode === "full" && document.fullscreenElement !== deck) {
    try { await deck.requestFullscreen(); }
    catch { deck.classList.add("windowFill"); }
  }
  updateFullscreen();
  if (mode === "theater") deck.scrollIntoView({ block: "start" });
}
document.addEventListener("fullscreenchange", updateFullscreen);
updateFullscreen();

const modePicker = el("dialog");
modePicker.className = "modePicker";
modePicker.setAttribute("aria-label", "表示モードを選択");
deck.append(modePicker);
fullscreenButton.setAttribute("aria-haspopup", "dialog");
function openModePicker() {
  if (modePicker.open) return;
  const rect = fullscreenButton.getBoundingClientRect();
  modePicker.replaceChildren();
  for (const [id, name, glyph] of displayModes) {
    const item = btn("", () => {
      modePicker.close();
      switchMode(id);
    });
    item.append(icon(glyph), name);
    item.setAttribute("aria-pressed", id === preferredMode);
    if (id === preferredMode) item.append(icon("check"));
    modePicker.append(item);
  }
  modePicker.showModal();
  const x = Math.max(6, rect.right - modePicker.offsetWidth);
  const y = rect.top - modePicker.offsetHeight - 6;
  modePicker.style.left = x + "px";
  modePicker.style.top = Math.max(6, y >= 6 ? y : Math.min(rect.bottom + 6, innerHeight - modePicker.offsetHeight - 6)) + "px";
  modePicker.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
}
modePicker.onpointerdown = e => {
  if (e.target === modePicker) modePicker.close();
};
let holdTimer, held = false;
function cancelHold() { clearTimeout(holdTimer); }
fullscreenButton.onpointerdown = e => {
  if (!e.isPrimary || e.button !== 0) return;
  cancelHold();
  held = false;
  holdTimer = setTimeout(() => {
    held = true;
    openModePicker();
  }, 500);
};
for (const event of ["pointerup", "pointercancel", "pointerleave"])
  fullscreenButton.addEventListener(event, cancelHold);
fullscreenButton.oncontextmenu = e => {
  e.preventDefault();
  cancelHold();
  openModePicker();
};
fullscreenButton.onkeydown = e => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    openModePicker();
  }
};
fullscreenButton.onclick = e => {
  if (!modePicker.open && !(held && e.detail)) switchMode(activeMode() ? null : preferredMode);
  held = false;
};
document.addEventListener("keydown", (e) => {
  if (
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.isComposing ||
    document.querySelector("dialog[open]")
  ) return;
  if (e.key === "Escape" && activeMode()) {
    switchMode(null);
    return;
  }
  if (
    e.target.closest("video,audio,input,select,textarea,[role=separator]") ||
    (e.key === " " && e.target.closest("button"))
  )
    return;
  const b = {
    " ": "start",
    ArrowLeft: "prev",
    ArrowRight: "next",
    r: "repeat",

  }[e.key];
  if (e.key === "/" && !deck.classList.contains("expanded")) {
    e.preventDefault();
    $("query").focus();
  }
  if (b) {
    e.preventDefault();
    $(b).click();
  }
  if (e.key === "f" && !deck.classList.contains("expanded")) switchMode(activeMode() ? null : "theater");
});
function flush() {
  savePlayback();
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
let publicCatalogReady = false;
async function loadPublicLibrary() {
  publicCatalogReady = false;
  try {
    if (location.protocol === "file:") throw Error("ローカル表示");
    const res = await fetch("songs.json", {
      cache: "no-cache",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok && res.status !== 404) throw Error("HTTP " + res.status);
    const data = res.status === 404 ? [] : await res.json();
    if (!Array.isArray(data) || data.some((r) => !r?.曲名)) throw Error("データ形式が不正です");
    catalog = checkVideos(normalizeRows(data).filter((r) => !localVideoId(r.動画URL)));
    rememberRefs(data);
    publicCatalogReady = res.ok;
  } catch (e) {
    $("status").textContent = "公開曲を読み込めません（" + e.message + "）";
  }
  initPublicChanges();
  initPersonal();
  mergePersonal();
}
async function init() {
  document.querySelector("main").inert = true;
  if (document.body.hasAttribute("data-admin")) await initAdmin();
  else await loadPublicLibrary();
  await localMedia.loadFormats();
  document.querySelector("main").inert = false;
  readTabs();
  syncSongs();
  restorePlayback();
  initialized = true;
  setTab(tab);
}
init();

// 履歴は公開・管理で共通。別画面のリセット前の再生時間を次の保存に含めない。
window.addEventListener("storage", (event) => {
  if (event.key === prefStore && event.newValue === null) {
    elapsedSeconds = 0;
    progressTime = performance.now();
  }
});

const resetButton = $(management ? "adminReset" : "personalReset");
if (resetButton) {
  const dialog = $("resetDialog");
  resetButton.onclick = () => {
    $("resetError").textContent = "";
    dialog.showModal();
  };
  $("cancelReset").onclick = () => dialog.close();

  function reloadAfterReset() {
    // pagehide の flush でリセット前の再生位置や時間を書き戻さない。
    initialized = false;
    playing = active = false;
    elapsedSeconds = 0;
    location.reload();
  }

  $("confirmReset").onclick = () => {
    // 再生履歴・統計だけが共通。下書きと公開プレイヤーの個人曲は別々に扱う。
    const keys = management
      ? [
          storage,
          storage + ".empty",
          storage + ".videoConflicts",
          "gameSongPlayer.officialReview.v1",
          "gameSongPlayer.audit.last",
        ]
      : [personalStorage, personalStorage + ".videoConflicts", changesStorage, "gameSongPlayer.playlists.v1"];
    keys.push(
      prefStore,
      "gameSongPlayer.metrics",
      "gameSongPlayer.queue." + mode + ".v1",
      ...["stars."+mode,"jackets."+mode,targetKey, sessionKey, manualKey, orderKey].map((k) => "gameSongPlayer." + k),
      plStorage,
    );
    try {
      for (const key of keys) localStorage.removeItem(key);
      // 公開側の旧プレイリストを管理用タブとして再移行させない。
      if (management) localStorage.setItem(plStorage, "[]");
    } catch {
      $("resetError").textContent = "リセットを完了できませんでした。ブラウザの保存設定をご確認ください。";
      return;
    }
    reloadAfterReset();
  };

  // 通常のタブ編集では空でも [] を保存し、リセット時だけキー自体を最後に削除する。
  window.addEventListener("storage", (event) => {
    if (event.key === plStorage && event.newValue === null) reloadAfterReset();
  });
}

// ローカルメディア専用。ファイルの内容をHTMLとして解釈せず、再生中だけ保持する。
const localLyrics = (() => {
  let dispose, controls, menuDialog;
  function menu() {
    const d = menuDialog = modal("歌詞");
    const option = (title, run) => d.append(action(title, () => { d.close(); run(); }));
    controls?.(option);
    if (current?.local?.startsWith("gdrive:")) {
      if (!controls) d.append(el("p","この曲には表示できる歌詞がありません。"));
      return;
    }
    option("歌詞編集・タイミング登録", () => editLyrics());
    d.append(el("p", "編集画面から歌詞をフォルダに保存・ダウンロードできます。"));
  }
  function clear() {
    controls = null;
    menuDialog?.close();
    dispose?.();
    dispose = null;
  }
  function decode(bytes) {
    if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder("utf-16be").decode(bytes);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder("shift_jis", { fatal: true }).decode(bytes);
    }
  }
  function lrc(text) {
    const offset = Number(text.match(/\[offset:\s*([+-]?\d{1,8})\s*\]/i)?.[1] || 0) / 1000;
    const cues = [];
    let total = 0;
    const stamp = /\[(\d{1,4}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
    for (const line of text.split("\n")) {
      const times = [...line.matchAll(stamp)];
      if (!times.length) continue;
      const words = line.replace(stamp, "").replace(/<\d+:\d+(?:\.\d+)?>/g, "").trim();
      total += times.length * words.length;
      if (total > 1024 * 1024 || cues.length + times.length > 10000) throw Error("歌詞が長すぎます");
      for (const [, minutes, seconds, fraction] of times) {
        const start = Number(minutes) * 60 + Number(seconds) + Number("0." + (fraction || 0)) - offset;
        cues.push({ start, text: words });
      }
    }
    return cues;
  }
  function vtt(text) {
    const seconds = (t) => t.split(":").reduce((a, v) => a * 60 + Number(v), 0);
    const entities = { lt: "<", gt: ">", amp: "&", nbsp: " ", lrm: "\u200e", rlm: "\u200f" };
    const cues = [];
    for (const block of text.split(/\n[ \t]*\n+/)) {
      const lines = block.trim().split("\n");
      if (/^(WEBVTT|NOTE|STYLE|REGION)(\s|$)/.test(lines[0])) continue;
      if (!lines[0].includes("-->")) lines.shift();
      const times = lines.shift()?.match(/^([\d:.]+)\s+-->\s+([\d:.]+)(?:\s|$)/);
      if (!times) continue;
      const start = seconds(times[1]), end = seconds(times[2]);
      const words = lines.join("\n").replace(/<[^<>\n]*>/g, "")
        .replace(/&(lt|gt|amp|nbsp|lrm|rlm);/g, (_, k) => entities[k]);
      if (Number.isFinite(end) && end > start && words) cues.push({ start, end, text: words });
    }
    return cues;
  }
  function parse(name, raw, embedded) {
    const normalized = raw?.replace(/\r\n?/g, "\n").replace(/\0/g, "") || "";
    const text = normalized.trim();
    const web = /\.vtt$/i.test(name) || /^WEBVTT(\s|$)/.test(text);
    const cues = embedded || (web ? vtt(text) : lrc(text));
    if (!cues.some((c) => c.text)) {
      if (text && !web && !/\.lrc$/i.test(name)) {
        // TXTは先頭・途中の空行もスクロールに含める。末尾の改行1つは行の終端。
        return { name, text: /\.txt$/i.test(name) ? normalized.replace(/\n$/, "") : text };
      }
      return;
    }
    cues.sort((a, b) => a.start - b.start);
    // 同じ時刻の訳詞を一緒に表示。空の時刻行は直前の歌詞を消す。
    const rows = [];
    for (const cue of cues) {
      const last = rows.at(-1);
      if (last && last.start === cue.start && last.end === cue.end) {
        if (cue.text) last.text = [last.text, cue.text].filter(Boolean).join("\n");
      } else rows.push(cue);
    }
    rows.forEach((cue, i) => (cue.end ??= rows[i + 1]?.start ?? Infinity));
    return { name, cues: rows };
  }
  async function load(source, signal) {
    const saved=source.preferredLyrics;
    if(saved && !saved.includes("/") && !saved.includes("\\") && /\.(txt|lrc|vtt)$/i.test(saved)) source.lyrics=[saved,...source.lyrics.filter(n=>n!==saved)];
    for (const name of source.lyrics || []) {
      if (signal.aborted) return;
      try {
        const file = source.lyricFile
          ? await source.lyricFile(name, signal)
          : await (await source.dir.getFileHandle(name)).getFile();
        if (!file.size || file.size > 1024 * 1024) continue;
        const data = parse(name, decode(new Uint8Array(await file.arrayBuffer())));
        if (data) return data;
      } catch {
        // 移動・削除、読み込みエラーがあれば次の候補へ。
      }
    }
    if (!signal.aborted && /\.mp3$/i.test(source.file.name)) {
      const lyrics = await audioArtwork.mp3Lyrics(source.file);
      if (lyrics) return parse("MP3の埋め込み歌詞", lyrics.text, lyrics.cues);
    }
  }
  async function show(source, media, id, start, end) {
    clear();
    const controller = new AbortController();
    const { signal } = controller;
    dispose = () => controller.abort();
    const data = await load(source, signal).catch(() => null);
    if (signal.aborted || !media.isConnected) return;
    if (!data) {
      if (source.lyrics?.length) notify("歌詞を読み込めません。ファイルと再検索結果をご確認ください。");
      return;
    }
    const { cues, text } = data;
    // pre-wrap で最後の空行にも高さを持たせる。字幕用の元データは変更しない。
    const words = el("div", text?.endsWith("\n") ? text + "\u200b" : text);
    const overlay = div(cues ? "lyricCues" : "lyricScroll", words);
    overlay.id = "localLyrics";
    media.after(overlay);
    const key = "lyricTiming." + id;
    const prefs = read(key, {});
    let on = read("showLyrics", true), frame, dialog;
    controls = (option) => {
      option(on ? "歌詞を隠す" : "歌詞を表示", () => {
        on = !on;
        write("showLyrics", on);
        update();
      });
      if (on) option("歌詞の調整", settings);
      if (on && anchor) option("歌詞の位置をリセット", () => { anchor = null; update(); });
    };
    const until = () => Math.min(end ?? Infinity, media.duration);
    function progress() {
      const from = start + (prefs.intro || 0);
      const length = until() - (prefs.outro || 0) - from;
      return length > 0 ? Math.min(1, Math.max(0, (media.currentTime - from) / length)) : 0;
    }
    // 補正は今回の再生だけ。操作した時刻と位置を基準に、残り時間で最終行まで送る。
    let anchor = null, drag = null;
    const clamp = (p) => Math.max(0, Math.min(1, p));
    function scrollPosition() {
      if (drag?.moved) return drag.position;
      const p = progress();
      if (!anchor) return p;
      const { time, position } = anchor;
      if (p === time) return position;
      if (p < time) return position * p / time;
      return position + (1 - position) * (p - time) / (1 - time);
    }
    if (!cues) {
      overlay.title = "ホイール・上下スワイプで歌詞の位置を調整";
      const distance = () => words.getBoundingClientRect().height - parseFloat(getComputedStyle(words).lineHeight);
      function resumeAt(position) {
        anchor = { time: progress(), position: clamp(position) };

        draw();
      }
      overlay.addEventListener("wheel", (e) => {
        if (e.ctrlKey || e.metaKey || !e.deltaY || drag) return;
        const travel = distance();
        if (travel < 1) return;
        e.preventDefault();
        const scale = e.deltaMode === 1 ? parseFloat(getComputedStyle(words).lineHeight)
          : e.deltaMode === 2 ? overlay.clientHeight : 1;
        resumeAt(scrollPosition() + e.deltaY * scale / travel);
      }, { passive: false, signal });
      overlay.addEventListener("pointerdown", (e) => {
        if (!e.isPrimary || e.button !== 0 || drag) return;
        const travel = distance();
        if (travel < 1) return;
        overlay.setPointerCapture(e.pointerId);
        drag = { id: e.pointerId, y: e.clientY, position: scrollPosition(), travel, moved: false };
      }, { signal });
      overlay.addEventListener("pointermove", (e) => {
        if (drag?.id !== e.pointerId) return;
        const delta = drag.y - e.clientY;
        if (!drag.moved && Math.abs(delta) < 3) return;
        drag.moved = true;
        drag.position = clamp(drag.position + delta / drag.travel);
        drag.y = e.clientY;
        draw();
      }, { signal });
      function finish(e) {
        if (drag?.id !== e.pointerId) return;
        const { moved, position } = drag;
        drag = null;
        if (moved) resumeAt(position);
      }
      for (const event of ["pointerup", "pointercancel", "lostpointercapture"])
        overlay.addEventListener(event, finish, { signal });
    }
    // 同じ歌詞の表示中は走査しない。巻き戻しや時間補正時は現在位置から再判定する。
    let lastTime = Infinity, nextTime = 0;
    function draw() {
      cancelAnimationFrame(frame);
      if (!on || signal.aborted) return;
      if (cues) {
        const time = media.currentTime - (prefs.delay || 0);
        if (time < lastTime || time >= nextTime) {
          const lines = [];
          nextTime = Infinity;
          for (const cue of cues) {
            if (cue.start > time) {
              nextTime = Math.min(nextTime, cue.start);
              break;
            }
            if (time < cue.end) {
              lines.push(cue.text);
              nextTime = Math.min(nextTime, cue.end);
            }
          }
          words.textContent = lines.join("\n");
        }
        lastTime = time;
        overlay.hidden = !words.textContent;
      } else {
        // 文字の折り返しや全画面への切替後も、先頭から最終行の中央まで同じ割合で送る。
        const p = scrollPosition();
        words.style.transform = "translateY(calc(" + (-100 * p) + "% + " + (p - 0.5) * 1.7 + "em))";
      }
      if (!media.paused && !media.ended) frame = requestAnimationFrame(draw);
    }
    // 動画だけが全画面のときは、重ねた要素の代わりにブラウザ標準の字幕を使う。
    let track;
    function nativeCaptions() {
      if (media.tagName !== "VIDEO" || !window.VTTCue) return;
      const full = document.fullscreenElement === media || media.webkitDisplayingFullscreen;
      if (track) track.mode = "disabled";
      if (!on || !full || !Number.isFinite(until())) return;
      try {
        track ??= media.addTextTrack("captions", "歌詞", "ja");
        track.mode = "hidden";
        for (const cue of Array.from(track.cues || [])) track.removeCue(cue);
        const lines = cues ? null : text.split("\n");
        const from = start + (prefs.intro || 0);
        const step = lines && (until() - (prefs.outro || 0) - from) / lines.length;
        const rows = cues || lines.map((text, i) => ({ text, start: from + i * step, end: from + (i + 1) * step }));
        const offset = cues ? prefs.delay || 0 : 0;
        for (const row of rows) {
          const a = Math.max(0, row.start + offset), b = Math.min(until(), row.end + offset);
          if (b > a && row.text) track.addCue(new VTTCue(a, b, row.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")));
        }
        track.mode = "showing";
      } catch {
        // 標準字幕に非対応でもプレイヤー側の全画面表示は利用できる。
      }
    }
    function update() {
      overlay.hidden = !on;
      overlay.style.setProperty("--lyric-scale", read("lyricSize", 100) / 100);
      draw();
      nativeCaptions();
    }
    function settings() {
      dialog = modal("歌詞の調整");
      dialog.classList.add("lyricSettings");
      dialog.append(el("p", data.name + (cues ? "　時刻に同期" : "　自動スクロール")));
      const form = el("form");
      const fields = {};
      function field(label, name, value, min, max, step) {
        const input = el("input");
        Object.assign(input, { type: "number", min, max, step, value, required: true });
        const row = el("label", label);
        row.append(input);
        form.append(row);
        fields[name] = input;
      }
      field("文字サイズ（%・全曲共通）", "size", read("lyricSize", 100), 70, 160, 5);
      if (cues) {
        field("表示を遅らせる秒数（負の値で早める）", "delay", prefs.delay || 0, -600, 600, 0.1);
      } else {
        form.append(el("small", "歌詞を上下にスワイプ、ドラッグ、またはホイールで調整できます。操作後はその位置から自動で進みます。補正は今回の再生中だけ有効です。"));
        if (/\.txt$/i.test(data.name))
          form.append(el("small", "TXTの空行も1行分スクロールします。先頭に空行を入れると歌い出しを遅らせられます。"));
        field("前奏（秒）", "intro", prefs.intro || 0, 0, 3600, 0.1);
        field("後奏（秒）", "outro", prefs.outro || 0, 0, 3600, 0.1);
      }
      const message = el("small", "タイミングはこの曲だけに適用します。");
      const save = btn("適用", null);
      save.className = "primary";
      const reset = btn("初期値に戻す", () => {
        for (const [name, input] of Object.entries(fields)) input.value = name === "size" ? 100 : 0;
      });
      reset.type = "button";
      form.append(message, div("row", reset, save));
      form.onsubmit = (e) => {
        e.preventDefault();
        if (!cues && +fields.intro.value + +fields.outro.value >= until() - start) {
          message.textContent = "前奏と後奏の合計を再生時間より短くしてください。";
          return;
        }
        if (!cues && (+fields.intro.value !== (prefs.intro || 0) || +fields.outro.value !== (prefs.outro || 0)))
          anchor = null;
        for (const [name, input] of Object.entries(fields)) {
          if (name === "size") write("lyricSize", +input.value);
          else prefs[name] = +input.value;
        }
        write(key, prefs);
        update();
        dialog.close();
      };
      dialog.append(form);
    }
    for (const event of ["playing", "pause", "seeking", "seeked", "loadedmetadata", "durationchange"])
      media.addEventListener(event, draw, { signal });
    for (const event of ["webkitbeginfullscreen", "webkitendfullscreen"])
      media.addEventListener(event, nativeCaptions, { signal });
    document.addEventListener("fullscreenchange", nativeCaptions, { signal });
    dispose = () => {
      controller.abort();
      cancelAnimationFrame(frame);
      dialog?.close();

      overlay.remove();
    };
    update();
  }
  return { menu, show, clear, parse, decode, load };
})();

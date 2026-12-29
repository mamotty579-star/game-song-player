// 外部歌詞を編集。埋め込み歌詞の変更は行わず、同じフォルダへ書き出す。
async function editLyrics() {
  const media = localVideo,
    track = current,
    id = track?.local;
  if (!media || !id) return notify("PC内の曲を再生してから開いてください");
  const d = modal("歌詞編集・タイミング登録");
  d.className = "lyricEditor";
  const msg = el("p", "歌詞を読み込んでいます…");
  d.append(msg);
  let source, data;
  try {
    source = await localMedia.source(id);
    data = await localLyrics.load(source, new AbortController().signal);
  } catch (e) {
    msg.textContent = e.message;
    return;
  }
  if (!d.open) return;
  const pad = (n) => String(n).padStart(2, "0");
  function stamp(s) {
    const t = Math.max(0, Math.round(s * 100));
    return "[" + pad(Math.floor(t / 6000)) + ":" + pad(Math.floor(t / 100) % 60) + "." + pad(t % 100) + "]";
  }
  const text = el("textarea");
  text.placeholder = "歌詞を1行ずつ入力";
  text.setAttribute("aria-label", "歌詞");
  const select = el("select");
  select.setAttribute("aria-label", "歌詞ファイル");
  if (source.preferredLyrics && !source.lyrics.includes(source.preferredLyrics))
    source.lyrics.unshift(source.preferredLyrics);
  const names = source.lyrics.filter((n) => /\.(txt|vtt|lrc)$/i.test(n));
  const stem = /^#\d+$/.test(id) ? id : source.file.name.replace(/\.[^.]+$/, "");
  for (const name of names) select.add(new Option(name, name));
  for (const ext of ["txt", "lrc"])
    if (!names.some((n) => n.toLowerCase() === stem.toLowerCase() + "." + ext))
      select.add(new Option("新規　" + stem + "." + ext, stem + "." + ext));
  const embedded = data?.cues?.map((c) => stamp(c.start) + c.text).join("\n") || data?.text || "";
  const preferred = names.includes(data?.name) ? data.name : stem + (data?.cues ? ".lrc" : ".txt");
  select.value =
    [...select.options].find((o) => o.value.toLowerCase() === preferred.toLowerCase())?.value ||
    select.options[0].value;
  let name,
    original,
    dirty = false,
    idx = 0,
    record = false;
  const clock = el("span"),
    meter = el("input");
  meter.type = "range";
  meter.step = ".01";
  meter.min = 0;
  meter.setAttribute("aria-label", "再生位置");
  const play = btn("再生", () => (media.paused ? resumeLocal(media) : media.pause()));
  const mark = btn("時刻を記録", capture),
    toggle = btn("タイミング登録", () => mode(!record));
  const save = btn("フォルダに保存", store),
    download = btn("ダウンロード", () => {
      const a = el("a");
      a.download = filename();
      a.href = URL.createObjectURL(blob());
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    });
  const position = el("div"),
    undo = btn("1行戻る", () => {
      idx = Math.max(0, idx - 1);
      focusLine();
    });
  function focusLine() {
    const lines = text.value.split("\n");
    position.textContent =
      idx >= lines.length
        ? "全行を登録しました"
        : idx + 1 + " / " + lines.length + "　" + (lines[idx] || "（空行）");
    mark.disabled = idx >= lines.length || media !== localVideo;
    undo.disabled = !idx;
    const start = lines.slice(0, idx).reduce((n, s) => n + s.length + 1, 0);
    text.setSelectionRange(start, start + (lines[idx]?.length || 0));
    text.scrollTop = Math.max(0, (idx - 3) * 24);
  }
  function mode(on) {
    record = on;
    text.readOnly = on;
    toggle.textContent = on ? "入力に戻る" : "タイミング登録";
    mark.hidden = undo.hidden = position.hidden = !on;
    if (on) {
      idx = text.value.slice(0, text.selectionStart).split("\n").length - 1;
      focusLine();
      mark.focus();
    }
  }
  function capture() {
    if (!record || media !== localVideo || mark.disabled) return;
    const lines = text.value.split("\n");
    const prev = idx && lines[idx - 1].match(/^\[(\d+):(\d+(?:\.\d+)?)\]/);
    if (prev && +prev[1] * 60 + +prev[2] >= media.currentTime) {
      msg.textContent = "前の行より後の時刻に進めてください。";
      return;
    }
    lines[idx] = stamp(media.currentTime) + lines[idx].replace(/^(?:\[\d+:\d+(?:[.:]\d+)?\])+/, "");
    text.value = lines.join("\n");
    dirty = true;
    idx++;
    focusLine();
    msg.textContent = "時刻付きの歌詞はLRCで保存します。";
  }
  d.addEventListener("keydown", (e) => {
    if (record && e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) capture();
    }
  });
  function filename() {
    return /\[\d+:\d+(?:[.:]\d+)?\]/.test(text.value) && /\.txt$/i.test(name)
      ? name.replace(/\.txt$/i, ".lrc")
      : name;
  }
  const blob = () => new Blob([text.value], { type: "text/plain;charset=utf-8" });
  async function load(first = false) {
    if (dirty && !confirm("保存していない変更を破棄しますか？")) {
      select.value = name;
      return;
    }
    name = select.value;
    text.disabled = save.disabled = select.disabled = toggle.disabled = download.disabled = true;
    mode(false);
    try {
      original = null;
      try {
        original = await (await source.dir.getFileHandle(name)).getFile();
      } catch (e) {
        if (e.name !== "NotFoundError") throw e;
      }
      if (original?.size > 1048576) throw Error("1MBを超えるファイルは編集できません。");
      text.value = original
        ? localLyrics.decode(new Uint8Array(await original.arrayBuffer()))
        : first && !names.includes(data?.name)
          ? embedded
          : "";
      text.setSelectionRange(0, 0);
      dirty = false;
      msg.textContent =
        "登録開始行にカーソルを置き、タイミング登録中にスペースキーまたは「時刻を記録」を押します。";
      text.disabled = save.disabled = download.disabled = false;
      toggle.disabled = /\.vtt$/i.test(name);
    } catch (e) {
      msg.textContent = e.message;
    } finally {
      select.disabled = false;
    }
  }
  async function store() {
    const target = filename(),
      body = blob();
    let valid = false;
    try {
      valid = body.size <= 1048576 && !!localLyrics.parse(target, text.value);
    } catch {}
    if (!text.value.trim() || !valid) {
      msg.textContent = "歌詞の形式・時刻、または容量（1MBまで）を確認してください。";
      return;
    }
    if (!/\.(txt|lrc|vtt)$/i.test(target) || /[\\/]/.test(target)) return;
    if (!confirm(target + " をUTF-8で保存しますか？")) return;
    d.querySelector(".close").disabled = true;
    save.disabled = select.disabled = text.disabled = toggle.disabled = true;
    mode(false);
    let stream;
    try {
      if ((await source.dir.requestPermission({ mode: "readwrite" })) !== "granted")
        throw Error("書き込みが許可されませんでした。");
      let h;
      try {
        h = await source.dir.getFileHandle(target);
      } catch (e) {
        if (e.name !== "NotFoundError") throw e;
      }
      if (h && (target !== name || !original))
        throw Error("同名のファイルがあります。開き直すかダウンロードしてください。");
      if (!h && original && name === target) throw Error("元のファイルが移動されています。");
      h ??= await source.dir.getFileHandle(target, { create: true });
      stream = await h.createWritable({ mode: "exclusive" });
      const before = await h.getFile();
      if (
        original && target === name
          ? before.lastModified !== original.lastModified || before.size !== original.size
          : before.size
      )
        throw Error("ファイルが変更されました。開き直してください。");
      await stream.write(body);
      await stream.close();
      stream = null;
      dirty = false;
      const files = [target, ...source.lyrics.filter((n) => n !== target)];
      write("lyricsFile." + id, target);
      if (media === localVideo)
        await localLyrics.show(
          { ...source, preferredLyrics: target, lyrics: files },
          media,
          id,
          seconds(track.r.開始秒) || 0,
          track.end,
        );
      d.close();
      notify(target + " を保存しました");
    } catch (e) {
      await stream?.abort().catch(() => {});
      msg.textContent = e.message;
    } finally {
      d.querySelector(".close").disabled = false;
      save.disabled = select.disabled = text.disabled = false;
      toggle.disabled = /\.vtt$/i.test(name);
    }
  }
  select.onchange = () => load();
  text.oninput = () => (dirty = true);
  meter.oninput = () => {
    if (media === localVideo) media.currentTime = +meter.value;
  };
  function tick() {
    const active = media === localVideo;
    play.disabled = meter.disabled = !active;
    if (!active) {
      clock.textContent = "曲が切り替わりました";
      mark.disabled = true;
      return;
    }
    play.textContent = media.paused ? "再生" : "一時停止";
    clock.textContent = stamp(media.currentTime);
    meter.max = media.duration || 0;
    meter.value = media.currentTime;
  }
  const timer = setInterval(tick, 100);
  d.addEventListener("close", () => clearInterval(timer));
  d.addEventListener("cancel", (e) => {
    if (d.querySelector(".close").disabled || (dirty && !confirm("未保存の歌詞を破棄しますか？")))
      e.preventDefault();
  });
  d.querySelector(".close").onclick = () => {
    if (!dirty || confirm("未保存の歌詞を破棄しますか？")) d.close();
  };
  save.className = "primary";
  d.append(
    el("strong", track.r.曲名),
    select,
    div("row", play, clock, meter),
    text,
    position,
    div("row", toggle, undo, mark),
    div("row", download, save),
  );
  tick();
  await load(true);
}

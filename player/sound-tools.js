// ローカル再生専用。音源を変更せず、再生中に測った平均電力を次回の初期値に使う。
const soundTools = (() => {
  const prefs = read("localSound.v1", {});
  const wanted = () => prefs.level || prefs.spectrum || prefs.center;
  let graph, media, file, frame, last, power, samples, storage, lastSave;
  const canvas = el("canvas");
  canvas.id = "spectrum";
  canvas.width = 720;
  canvas.height = 96;
  canvas.setAttribute("aria-hidden", "true");
  function connect(ctx) {
    const meter = ctx.createAnalyser(),
      volume = ctx.createGain(),
      center = ctx.createGain();
    const split = ctx.createChannelSplitter(2),
      swap = ctx.createChannelMerger(2);
    const output = ctx.createGain(),
      bands = ctx.createAnalyser(),
      compressor = ctx.createDynamicsCompressor();
    meter.fftSize = 4096;
    bands.fftSize = 2048;
    bands.smoothingTimeConstant = 0.76;
    // 左右を入れ替え逆相で加算。中央の楽器も弱まるため信号を一部残す。
    volume.channelCountMode = "explicit";
    volume.channelCount = 2;
    meter.connect(volume);
    volume.connect(split);
    split.connect(swap, 0, 1);
    split.connect(swap, 1, 0);
    swap.connect(center).connect(output);
    volume.connect(output);
    compressor.threshold.value = -5;
    compressor.ratio.value = 10;
    compressor.knee.value = 4;
    compressor.attack.value = 0.003;
    const dry = ctx.createGain(),
      wet = ctx.createGain();
    dry.gain.value = prefs.level ? 0 : 1;
    wet.gain.value = prefs.level ? 1 : 0;
    center.gain.value = prefs.center ? -0.78 : 0;
    volume.gain.value = level();
    output.connect(dry).connect(bands);
    output.connect(compressor).connect(wet).connect(bands);
    graph = {
      ctx,
      meter,
      volume,
      center,
      bands,
      dry,
      wet,
      signal: new Float32Array(meter.fftSize),
      bins: new Uint8Array(bands.frequencyBinCount),
    };
    apply();
    return { input: meter, output: bands };
  }
  function gain(node, value, delay = 0.025) {
    const now = graph.ctx.currentTime;
    node.gain.cancelScheduledValues(now);
    node.gain.setTargetAtTime(value, now, delay);
  }
  function level() {
    // 目標 -18 dB RMS、最大増幅 9.5 dB。曲中の抑揚を保つため緩やかに調整する。
    return prefs.level && samples ? Math.min(3, Math.max(0.2, 0.126 / Math.sqrt(power))) : 1;
  }
  function remember() {
    if (!storage || samples < 5) return;
    const cache = read("trackLevels.v1", []);
    const updated = [
      [storage, power, Math.min(samples, 300)],
      ...cache.filter((x) => x[0] !== storage).slice(0, 999),
    ];
    write("trackLevels.v1", updated);
    lastSave = samples;
  }
  function draw(now) {
    if (!graph || !media || media.paused || !wanted()) return;
    frame = requestAnimationFrame(draw);
    const { meter, bands, signal, bins, volume } = graph;
    if (prefs.level && now - last > 200 && !media.seeking) {
      last = now;
      meter.getFloatTimeDomainData(signal);
      let sum = 0;
      for (const v of signal) sum += v * v;
      const p = sum / signal.length;
      if (p > 0.00003) {
        power += (p - power) / Math.min(++samples, 300);
        if (samples >= 5) gain(volume, level(), 0.65);
        if (samples === 15 || samples - lastSave >= 120) remember();
      }
    }
    if (!prefs.spectrum) return;
    bands.getByteFrequencyData(bins);
    const c = canvas.getContext("2d");
    c.clearRect(0, 0, 720, 96);
    c.fillStyle = "#bcb6ff";
    let start = 1;
    for (let i = 0; i < 60; i++) {
      const end = Math.max(start + 1, Math.round(800 ** ((i + 1) / 60)));
      let max = 0;
      for (let k = start; k < end; k++) max = Math.max(max, bins[k]);
      const h = 2 + 90 * (max / 255) ** 2;
      c.fillRect(i * 12 + 2, 96 - h, 8, h);
      start = end;
    }
  }
  function animate() {
    cancelAnimationFrame(frame);
    if (graph && media && !media.paused && wanted()) frame = requestAnimationFrame(draw);
  }
  function apply() {
    if (!graph) return;
    gain(graph.volume, level());
    gain(graph.center, prefs.center ? -0.78 : 0);
    gain(graph.dry, prefs.level ? 0 : 1);
    gain(graph.wet, prefs.level ? 1 : 0);
    if (prefs.spectrum && media) $("screen").append(canvas);
    else canvas.remove();
    animate();
  }
  function start(element, source, id) {
    media = element;
    file = source.file;
    storage = JSON.stringify([id, file.size, file.lastModified]);
    const old = read("trackLevels.v1", []).find((x) => x[0] === storage);
    power = old?.[1] || 0;
    samples = lastSave = old?.[2] || 0;
    last = 0;
    media.addEventListener("playing", animate);
    media.addEventListener("pause", animate);
    apply();
  }
  function stop(element) {
    if (media !== element) return;
    media.removeEventListener("playing", animate);
    media.removeEventListener("pause", animate);
    if (samples > lastSave) remember();
    media = file = storage = null;
    canvas.remove();
    cancelAnimationFrame(frame);
  }
  function controls(change) {
    const area = div("soundOptions");
    for (const [id, name] of [
      ["level", "音量の自動均一化"],
      ["spectrum", "スペクトラムアナライザー"],
      ["center", "ボーカル低減"],
    ]) {
      const label = el("label"),
        check = el("input");
      check.type = "checkbox";
      check.checked = !!prefs[id];
      check.onchange = () => {
        prefs[id] = check.checked;
        write("localSound.v1", prefs);
        change();
        apply();
      };
      label.append(check, name);
      area.append(label);
    }
    area.append(
      el(
        "small",
        "EQがOFFでも使えます。再生しながら音量を測定します。ボーカル低減は中央の音を弱めるため、モノラルや楽器にも影響します。",
      ),
    );
    return area;
  }
  window.addEventListener("pagehide", () => {
    if (initialized && samples > lastSave) remember();
  });
  return { connect, apply, wanted, controls, start, stop };
})();

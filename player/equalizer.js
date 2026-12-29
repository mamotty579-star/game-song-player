// ローカル音声と動画の共通出力。YouTube の iframe は接続しない。
const equalizer = (() => {
  const hz = [32,64,125,250,500,1000,2000,4000,8000,16000];
  const flat = hz.map(() => 0);
  const presets = [
    ["フラット", flat],
    ["低音強調", [6,5,4,2,0,0,0,0,0,0]],
    ["高音強調", [0,0,0,0,0,0,1,3,5,5]],
    ["ボーカル強調", [-3,-2,-1,0,1,3,4,2,0,-1]],
    ["ロック", [4,3,2,-1,-2,0,2,3,4,3]],
    ["ポップス", [1,2,2,0,1,3,3,1,2,1]],
    ["アニソン・ゲームソング", [2,3,1,-1,0,2,3,2,3,2]],
  ];
  const key = "equalizer.v1";
  const state = read(key, {});
  const valid = a => Array.isArray(a) && a.length === hz.length && a.every(v => Number.isInteger(v) && Math.abs(v)<=12);
  let enabled = state.enabled === true;
  let values = valid(state.values) ? state.values : [...flat];
  const saved = Array.isArray(state.saved) ? state.saved.filter(x => typeof x?.name === "string" && valid(x.values)) : [];
  let selection = Number.isInteger(state.selection) ? state.selection : 0;
  const sources = new WeakMap();
  let trim, head, filters, refresh;
  const button = ib("filter", "イコライザー", open);
  button.id = "equalizer";
  button.querySelector("path").setAttribute("d","M4 3v10m0 4v4M12 3v4m0 4v10M20 3v9m0 4v5M2 13h4v4H2zM10 7h4v4h-4zM18 12h4v4h-4z");
  $("realClock").before(button);
  function paint() {
    button.classList.toggle("activeEQ", needed());
    button.title = "イコライザー・音声設定" + (needed() ? "（使用中）" : "");
  }
  const needed = () => enabled || soundTools.wanted();
  paint();
  function warm() {
    if (!needed()) return;
    try {
      fadeContext ??= new AudioContext();
      if (fadeContext.state !== "running") fadeContext.resume().then(attach).catch(() => refresh?.());
    } catch { refresh?.(); }
  }
  function output() {
    if (!head) {
      const ctx = fadeContext;
      const input = ctx.createGain();
      filters = hz.map(f => {
        const node = ctx.createBiquadFilter();
        node.type = "peaking";
        node.frequency.value = Math.min(f, ctx.sampleRate / 2 - 1);
        node.Q.value = 1.41;
        return node;
      });
      const tools = soundTools.connect(ctx);
      tools.output.connect(input);
      filters.reduce((last, node) => last.connect(node), input).connect(ctx.destination);
      head = tools.input;
      trim = input;
      tune();
    }
    return head;
  }
  function tune() {
    if (!head) return;
    // 隣の帯域の重なりも考慮して、増幅分を入力側で抑える。
    let peak = 0;
    filters.forEach((node,i) => {
      const gain = enabled ? values[i] : 0;
      peak = Math.max(peak, gain + 0.25 * (Math.max(0,values[i-1] || 0) + Math.max(0,values[i+1] || 0)));
      node.gain.setTargetAtTime(gain, fadeContext.currentTime, 0.012);
    });
    trim.gain.setTargetAtTime(enabled ? 10 ** (-peak / 20) : 1, fadeContext.currentTime, 0.012);
  }
  function attach() {
    const media = localVideo;
    if (needed() && media && !sources.has(media) && fadeContext?.state === "running") {
      try {
        const dest = output();
        const node = fadeContext.createMediaElementSource(media);
        node.connect(dest);
        sources.set(media,node);
        soundTools.apply();
      } catch { /* 未対応環境は通常再生を維持 */ }
    }
    refresh?.();
  }
  function connectFade(media,node) {
    node.connect(output());
    sources.set(media,node);
  }
  function release(media) {
    sources.get(media)?.disconnect();
    sources.delete(media);
    refresh?.();
  }
  function open() {
    const d = modal("イコライザー・音声設定");
    d.className = "eqDialog";
    const toggle = btn("", () => {
      enabled = !enabled;
      warm();
      attach();
      update();
    });
    const select = el("select");
    select.setAttribute("aria-label","プリセット");
    const status = el("p");
    status.setAttribute("role","status");
    const grid = div("eqBands");
    const sliders = hz.map((f,i) => {
      const bar = el("input"), value = el("output");
      bar.type = "range";
      bar.min = -12;
      bar.max = 12;
      bar.setAttribute("aria-label", f + " Hz");
      bar.oninput = () => {
        values[i] = Number(bar.value);
        selection = -1;
        update();
      };
      const label = el("label");
      label.append(value,bar,el("span", f>=1000 ? f/1000+"k" : f));
      grid.append(label);
      return {bar,value};
    });
    const custom = () => saved[selection - presets.length];
    function options() {
      select.replaceChildren(new Option("カスタム", "-1"), ...presets.map(([name],i)=>new Option(name,i)),
        ...saved.map((x,i)=>new Option("★ " + x.name, i+presets.length)));
      if (!presets[selection] && !custom()) selection = -1;
    }
    select.onchange = () => {
      selection = Number(select.value);
      values = [...(custom()?.values || presets[selection]?.[1] || values)];
      update();
    };
    function nameFor(item) {
      const name = prompt("プリセット名",item?.name || "")?.trim();
      if (!name) return;
      if (saved.some(x=>x!==item && x.name===name)) return alert("同じ名前が登録されています。");
      if (item) item.name = name;
      else selection = presets.length + saved.push({name,values:[...values]}) - 1;
      options();
      update();
    }
    const rename = btn("名前を変更",()=>nameFor(custom()));
    const remove = btn("削除",()=>{
      if (!confirm("「"+custom().name+"」を削除しますか？")) return;
      saved.splice(selection-presets.length,1);
      selection = -1;
      options();
      update();
    });
    const reset = btn("初期状態に戻す",()=>{
      selection = 0;
      enabled = false;
      values = [...flat];
      update();
    });
    refresh = () => {
      status.textContent = needed() && localVideo && !sources.has(localVideo)
        ? "この環境では音声調整を開始できません。もう一度オンにしてください。"
        : "PC内の音声・動画に適用します。YouTubeは対象外です。";
    };
    d.addEventListener("close",()=>{refresh = null;});
    function update(save = true) {
      toggle.textContent = enabled ? "ON" : "OFF";
      toggle.classList.toggle("primary",enabled);
      toggle.setAttribute("aria-pressed", enabled);
      toggle.setAttribute("aria-label","イコライザーを有効にする");
      select.value = selection;
      rename.hidden = remove.hidden = !custom();
      sliders.forEach(({bar,value},i)=>{
        bar.value = values[i];
        bar.setAttribute("aria-valuetext",values[i]+" dB");
        value.textContent = (values[i]>0?"+":"")+values[i];
      });
      paint();
      tune();
      refresh();
      if (save && !write(key,{enabled,values,saved,selection})) status.textContent = "設定を保存できませんでした。";
    }
    d.append(div("row",toggle,select),status,grid,el("p","周波数（Hz）　音量 ±12 dB　自動音量補正付き"),
      div("row",btn("名前を付けて保存",()=>nameFor()),rename,remove,reset));
    d.append(soundTools.controls(() => { warm(); attach(); paint(); }));
    options();
    update(false);
  }
  return {warm,attach,connectFade,release};
})();

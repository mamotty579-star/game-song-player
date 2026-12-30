// 設定はこのブラウザの管理画面・公開画面で共通。MP3自体は変更しない。
const mediaTools = (() => {
  const storageKey = "mp3Mapping.v1";
  const defaults = {
    曲名: "TIT2",
    歌手名: "TPE1",
    ゲーム名: "TALB",
    ブランド名: "TPE2",
    作詞者: "TEXT",
    作曲者: "TCOM",
    発売日: "YEAR",
    楽曲区分: "TCON",
    タグ: "COMM",
  };
  const gsp = {
    ゲーム名:"TXXX:GSP_GAME", ブランド名:"TXXX:GSP_BRAND",
    関係ブランド:"TXXX:GSP_RELATEDBRAND", 楽曲区分:"TXXX:GSP_TYPE",
    発売日:"TXXX:GSP_DATE", 流通:"TXXX:GSP_DISTRIBUTION",
    年齢:"TXXX:GSP_AGE", 媒体:"TXXX:GSP_MEDIA",
    曲名カナ:"TXXX:GSP_TITLEKANA", 歌手名カナ:"TXXX:GSP_ARTISTKANA",
    ゲーム名カナ:"TXXX:GSP_GAMEKANA", ブランド名カナ:"TXXX:GSP_BRANDKANA",
  };
  const recommended = {...defaults, ...gsp};
  const sources = {
    ...Object.fromEntries(Object.entries(gsp).map(([name,code]) => [code,name])),
    TIT2: "タイトル",
    TPE1: "アーティスト",
    TALB: "アルバム",
    TPE2: "アルバムアーティスト",
    TEXT: "作詞者",
    TCOM: "作曲者",
    YEAR: "年（発売日・録音日・年の順）",
    TCON: "ジャンル",
    COMM: "コメント",
    TPUB: "発行元・レーベル",
    TIT1: "グループ",
    TIT3: "サブタイトル",
    TRCK: "トラック番号",
    TPOS: "ディスク番号",
    TPE3: "指揮者",
    TPE4: "リミックス",
    TDRL: "発売日",
    TDRC: "録音日",
    TYER: "年",
    TDOR: "初出日",
    TCOP: "著作権",
    TSOT: "タイトルの読み",
    TSOP: "アーティストの読み",
    TSOA: "アルバムの読み",
    TSO2: "アルバムアーティストの読み",
    TBPM: "テンポ",
    TLAN: "言語",
  };
  const targets = songColumns.filter((name) => !["動画URL", "開始秒", "終了秒"].includes(name));
  function currentMapping() {
    const saved = read(storageKey, recommended);
    const result = {};
    for (const name of targets) {
      const code = saved?.[name];
      if (
        typeof code === "string" &&
        (Object.hasOwn(sources, code) || /^(?:T[A-Z0-9]{3}|TXXX:.{1,128})$/u.test(code))
      )
        result[name] = code;
    }
    return result;
  }
  function mapping() {
    const d = modal("MP3タグの割り当て");
    d.classList.add("mediaTools");
    const form = el("form"),
      grid = div("mappingGrid"),
      rows = new Map();
    const note = el("p");
    note.setAttribute("role", "status");
    function render(values) {
      for (const [name, { select, custom }] of rows) {
        if (values === gsp && !Object.hasOwn(gsp,name)) continue;
        const code = values[name] || "";
        const other = code && ![...select.options].some((o) => o.value === code);
        select.value = other ? "other" : code;
        custom.value = other ? code : "";
        custom.hidden = !other;
      }
    }
    for (const name of targets) {
      const select = el("select"),
        custom = el("input");
      select.setAttribute("aria-label", name + "の入力元");
      select.add(new Option("補完しない", ""));
      for (const [code, label] of Object.entries(sources))
        select.add(new Option(label + (code === "YEAR" ? "" : "  (" + code + ")"), code));
      select.add(new Option("その他の文字タグ…", "other"));
      custom.placeholder = "例　TXXX:ARRANGER";
      custom.maxLength = 133;
      custom.setAttribute("aria-label", name + "のタグ名");
      select.onchange = () => {
        custom.hidden = select.value !== "other";
        if (!custom.hidden) custom.focus();
      };
      grid.append(el("span", name), div("", select, custom));
      rows.set(name, { select, custom });
    }
    render(currentMapping());
    const preset = btn("GSPの12項目を適用", () => render(gsp));
    preset.type = "button";
    const reset = btn("従来の標準タグに戻す", () => render(defaults));
    reset.type = "button";
    const save = el("button", "保存");
    save.className = "primary";
    form.onsubmit = (e) => {
      e.preventDefault();
      const values = {};
      for (const [name, { select, custom }] of rows) {
        const code = select.value === "other" ? custom.value.trim().toUpperCase() : select.value;
        if (
          select.value === "other" &&
          (!/^(?:T[A-Z0-9]{3}|TXXX:.{1,128})$/u.test(code) || code === "TXXX")
        ) {
          note.textContent = name + "のタグ名を TXXX:ARRANGER または TIT2 のように入力してください。";
          custom.focus();
          return;
        }
        if (code) values[name] = code;
      }
      if (!write(storageKey, values)) {
        note.textContent = "設定を保存できません。ブラウザの保存設定を確認してください。";
        return;
      }
      d.close();
      notify("MP3タグの割り当てを保存しました");
      if (!management && $("importDialog")?.open && $("file").files.length) $("file").onchange();
    };
    const sample = el("input");
    sample.type = "file";
    sample.accept = ".mp3";
    sample.hidden = true;
    const inspect = btn("MP3からタグを確認", () => sample.click());
    const preview = el("p");
    sample.onchange = async () => {
      const file = sample.files[0];
      if (!file) return;
      try {
        const tags = await audioArtwork.readTags(file);
        preview.textContent =
          [...tags].map(([code, value]) => code + "　" + value.slice(0, 100)).join("\n") ||
          "読み取れる文字タグがありません。";
        for (const { select } of rows.values())
          for (const code of tags.keys())
            if (![...select.options].some((o) => o.value === code))
              select.add(new Option(code, code), select.options.length - 1);
      } catch {
        preview.textContent = "ファイルを読み取れませんでした。";
      }
    };
    form.append(grid, note, div("row mappingActions", reset, save));
    d.append(
      el(
        "p",
        "登録済みの曲には「動画・音声フォルダ設定」→「登録済みMP3のタグ情報を更新」で反映できます。Excel入力では空欄だけを補完します。GSP_DATEは年月日まで読み込みます。GSPタグがない場合は従来の標準タグで補完します。設定はこのブラウザの公開・管理画面で共通です。",
      ),
      sample,
      preset, inspect,
      preview,
      form,
    );
  }

  function convert() {
    const d = modal("MP4変換");
    d.classList.add("mediaTools");
    const input = el("input");
    input.type = "file";
    input.accept = ".mp4,.webm,.avi,.mpg,.mpeg,.wmv,.mkv";
    input.setAttribute("aria-label", "変換する動画");
    const quality = el("select");
    quality.setAttribute("aria-label", "変換画質");
    quality.add(new Option("軽量　最大720p・4 Mbps", "720"));
    quality.add(new Option("高画質　最大1080p・8 Mbps", "1080"));
    const status = el("p");
    status.setAttribute("role", "status");
    const progress = el("progress");
    progress.max = 100;
    progress.setAttribute("aria-label", "変換の進み具合");
    const save = el("a", "MP4を保存");
    save.className = "primary";
    const notice = el("p");
    let worker, output;
    const size = (n) => (n < 1000000 ? Math.ceil(n / 1000) + " KB" : (n / 1e6).toFixed(1) + " MB");
    function stop() {
      worker?.terminate();
      worker = null;
      input.disabled = quality.disabled = false;
      start.disabled = !input.files.length;
      cancel.hidden = progress.hidden = true;
    }
    function reset() {
      stop();
      save.hidden = notice.hidden = true;
      save.removeAttribute("href");
      if (output) URL.revokeObjectURL(output);
      output = null;
      status.textContent = "";
    }
    const cancel = btn("中止", () => {
      reset();
      status.textContent = "変換を中止しました。";
    });
    function fail(message) {
      stop();
      status.textContent = message;
    }
    const start = btn("変換を開始", () => {
      reset();
      const file = input.files[0];
      if (!file || !file.size || !/\.(mp4|webm|avi|mpg|mpeg|wmv|mkv)$/i.test(file.name))
        return fail("変換できる動画ファイルを選択してください。");
      try {
        worker = new Worker("mp4-worker.js?v=46");
        input.disabled = quality.disabled = start.disabled = true;
        progress.hidden = cancel.hidden = false;
        progress.removeAttribute("value");
        status.textContent = "変換ツールを準備しています…";
        worker.onmessage = ({ data }) => {
          if (data.error) return fail(data.error);
          if (data.bytes) {
            stop();
            const stem = file.name.replace(/\.[^.]+$/, "").replace(/^(#\d+)-/, "$1_");
            save.download = stem + "(変換済み).mp4";
            output = URL.createObjectURL(new Blob([data.bytes], { type: "video/mp4" }));
            save.href = output;
            save.hidden = notice.hidden = false;
            status.textContent = "変換完了　" + size(file.size) + " → " + size(data.bytes.length);
            notice.textContent =
              save.download +
              (/^#\d+-/.test(file.name)
                ? "\n元のフォルダにこの名前で保存し、「動画・音声フォルダ設定」で再検索すると、同じIDで変換版を再生できます。"
                : "\nライブラリで使うには「#00005-曲名.mp4」のように未使用のIDを付けてください。");
          } else {
            progress.value = data.progress;
            status.textContent = "変換中　" + data.progress + "%";
          }
        };
        worker.onerror = () =>
          fail("変換を続けられません。PCの空きメモリやブラウザの設定を確認してください。");
        worker.postMessage({ file, quality: quality.value });
      } catch {
        fail("このブラウザで変換を開始できません。");
      }
    });
    start.className = "primary";
    input.onchange = quality.onchange = reset;
    reset();
    d.addEventListener("close", reset);
    d.append(
      el(
        "p",
        "MP4・WebM・AVI・MPG・MPEG・WMV・MKVを、H.264のMP4に変換します。音声がある場合はAACになります。",
      ),
      input,
      quality,
      div("row", start, cancel),
      progress,
      status,
      save,
      notice,
      el(
        "p",
        "動画は端末内で処理され、元ファイルは残ります。初回は変換ツール（約32 MB）を取得します。大きな動画にはPC版Chromeをおすすめします。",
      ),
    );
  }
  return { gsp, defaults, currentMapping, mapping, convert };
})();

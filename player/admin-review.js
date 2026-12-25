// 管理ブラウザ専用。照合結果や手動確認を曲データ・公開JSONには混ぜない。
const officialReview = (() => {
  const store = "gameSongPlayer.officialReview.v1";
  const validChannel = (id) => /^UC[\w-]{22}$/.test(id);
  const brand = (r) => String(r.ブランド名 ?? "").trim();
  let channels = new Map(),
    videos = new Map(),
    audit = new Map(),
    approvals = new Map(),
    saved = null;
  let migrated = false;
  try {
    saved = localStorage.getItem(store);
    const data = JSON.parse(saved || "{}");
    channels = new Map(data.channels);
    videos = new Map(data.videos);
    audit = new Map(data.audit || []);
    const previous = new Map(data.approvals);
    approvals = migrateApprovals(previous);
    migrated = [...approvals.keys()].some((id) => !previous.has(id));
  } catch {
    channels.clear();
    videos.clear();
    approvals.clear();
    audit.clear();
  }
  // 旧確認は動画・ブランド・投稿元が変わっていない場合だけ引き継ぐ。
  function migrateApprovals(entries) {
    const result = new Map();
    for (const [ref, value] of entries) {
      try {
        const parts = JSON.parse(value);
        if (!Array.isArray(parts) || !parts.every((v) => typeof v === "string")) continue;
        if (parts.length === 4 && ref === parts[0] + "-" + parts[1]) parts.shift();
        if (parts.length !== 3 || videoRef(ref) !== parts[0]) continue;
        uniqueEntry(result, parts[0], JSON.stringify(parts));
      } catch {
        /* 壊れた確認記録は再確認する */
      }
    }
    return new Map([...result].filter(([, value]) => value));
  }
  if (migrated) {
    try {
      persist();
    } catch (error) {
      reportError(error);
    }
  }
  function snapshot() {
    return { channels: [...channels], videos: [...videos], approvals: [...approvals], audit: [...audit] };
  }
  function backup(rows) {
    if (localStorage.getItem(store) !== saved)
      throw Error("公式確認が更新されました。再読み込みしてください。");
    const ids = new Set(rows.map((r) => vid(r.動画URL)));
    const checked = new Set(rows.filter((r) => inspect(r).checked).map(key));
    return {
      channels: [...channels],
      videos: [...videos].filter(([id]) => ids.has(id)),
      audit: [...audit].filter(([ref]) => ids.has(ref)),
      approvals: [...approvals].filter(([ref]) => checked.has(ref)),
    };
  }
  // 外部ファイルの値をそのまま保存しない。重複や不正な照合データは復元前に検出する。
  function readBackup(data) {
    function entries(values, validate) {
      const result = new Map();
      const invalid = () => Error("公式チャンネルまたは動画の確認データが不正です。");
      if (!Array.isArray(values)) throw invalid();
      for (const pair of values) {
        if (!Array.isArray(pair) || pair.length !== 2) throw invalid();
        const [id, value] = pair;
        if (typeof id !== "string" || !id || result.has(id) || !validate(id, value)) throw invalid();
        result.set(id, value);
      }
      return result;
    }
    const text = (v) => typeof v === "string";
    const fields = (v, names) =>
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      Object.keys(v).length === names.length &&
      names.every((k) => text(v[k]));
    return {
      channels: entries(data?.channels, (id, v) => validChannel(id) && fields(v, ["name", "brand"])),
      videos: entries(
        data?.videos,
        (id, v) =>
          /^[\w-]{11}$/.test(id) &&
          ((fields(v, ["id"]) && v.id === "") || (fields(v, ["id", "name"]) && validChannel(v.id))),
      ),
      audit: entries(data.audit ?? [], (ref, v) => /^[\w-]{11}$/.test(ref) && text(v)),
      approvals: migrateApprovals(
        entries(data?.approvals, (_, v) => {
          if (!text(v)) return false;
          try {
            const a = JSON.parse(v);
            return Array.isArray(a) && [3, 4].includes(a.length) && a.every(text);
          } catch {
            return false;
          }
        }),
      ),
    };
  }
  function restore(rows, state) {
    const previous = { channels, videos, approvals, audit };
    try {
      ({ channels, videos, approvals, audit } = state);
      prune(rows);
      persist();
    } catch (error) {
      ({ channels, videos, approvals, audit } = previous);
      throw error;
    }
  }
  function persist() {
    if (localStorage.getItem(store) !== saved)
      throw Error("別の画面で公式確認が更新されました。再読み込みしてください。");
    const next = JSON.stringify(snapshot());
    localStorage.setItem(store, next);
    saved = next;
  }
  function reportError(error) {
    alert(
      error.name === "Error"
        ? error.message
        : "公式確認を保存できません。ブラウザの保存設定と空き容量を確認してください。",
    );
  }
  function inspect(r) {
    const id = vid(r.動画URL);
    const video = id && videos.get(id);
    const channel = video?.id;
    const registration = channel && channels.get(channel);
    const trusted = !!registration && (!registration.brand || registration.brand === brand(r));
    const official = isOfficial(r);
    const problem = !id
      ? "動画URLなし・不正"
      : !video
        ? "未照合"
        : !channel
          ? "投稿元を取得できません"
          : !registration
            ? "未登録チャンネル"
            : !trusted
              ? "登録ブランドと不一致"
              : official
                ? "登録チャンネルと一致"
                : "登録チャンネルの投稿・公式区分を確認";
    const warning = !channel || (official ? !trusted : !!registration);
    // 同じ動画を別の曲に付けた場合や、投稿元・ブランドが変わった場合は再確認。
    const fingerprint = JSON.stringify([id, brand(r), channel ?? (video ? "failed" : "unknown")]);
    const checked = !!id && official && approvals.get(key(r)) === fingerprint;
    return { id, video, channel, registration, trusted, problem, warning, fingerprint, checked };
  }
  function prune(rows) {
    const keep = new Set(rows.filter(isOfficial).map(key));
    for (const ref of approvals.keys()) if (!keep.has(ref)) approvals.delete(ref);
    for (const r of rows) {
      if (approvals.has(key(r)) && !inspect(r).checked) approvals.delete(key(r));
    }
    const ids = new Set(rows.map((r) => vid(r.動画URL)));
    for (const id of audit.keys()) if (!ids.has(id)) audit.delete(id);
    for (const id of videos.keys()) if (!ids.has(id)) videos.delete(id);
  }
  function sync(rows) {
    prune(rows);
    try {
      persist();
    } catch (e) {
      reportError(e);
    }
  }
  function record(id, snippet) {
    if (!id) return;
    const channel = snippet?.channelId;
    videos.set(
      id,
      validChannel(channel) ? { id: channel, name: String(snippet.channelTitle || channel) } : { id: "" },
    );
  }
  function link(text, path) {
    const a = el("a", text);
    a.href = "https://www.youtube.com/" + path;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }
  function channelLink(video) {
    const a = link(video.name || video.id, "channel/" + video.id);
    a.title = video.id;
    return a;
  }
  function songInfo(r) {
    const id = vid(r.動画URL);
    return div(
      "reviewSong",
      el("strong", r.曲名),
      el("small", [brand(r), r.ゲーム名].filter(Boolean).join(" ｜ ")),
      id ? link("動画を開く ↗　" + id, "watch?v=" + id) : el("span", "動画URLなし・不正"),
    );
  }
  function panel(title, id) {
    const d = modal(title);
    d.className = "reviewPanel";
    d.id = id;
    return d;
  }
  function primary(text, click) {
    const b = btn(text, click);
    b.className = "primary";
    b.type = "button";
    return b;
  }
  function field(title, placeholder) {
    const label = el("label", title);
    const input = el("input");
    input.placeholder = placeholder;
    label.append(input);
    return { label, input };
  }
  function saveChannel(value, next) {
    return saveChannels(new Map([[value, next]]));
  }
  function saveChannels(updates) {
    const previous = channels;
    channels = new Map(channels);
    const changed = new Set();
    for (const [id, next] of updates) {
      if (next?.brand !== previous.get(id)?.brand) changed.add(id);
      if (next) channels.set(id, next);
      else channels.delete(id);
    }
    const oldApprovals = approvals;
    approvals = new Map(approvals);
    for (const r of songs) if (changed.has(videos.get(vid(r.動画URL))?.id)) approvals.delete(key(r));
    try {
      persist();
    } catch (e) {
      channels = previous;
      approvals = oldApprovals;
      reportError(e);
      return false;
    }
    return true;
  }
  const channelHeaders = ["チャンネルID", "チャンネル名", "ブランド名"];
  function exportChannels() {
    if (!window.XLSX) return alert("Excelライブラリを読み込めませんでした。");
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      channelHeaders,
      ...Array.from(channels, ([id, info]) => [id, info.name, info.brand]),
    ]);
    sheet["!cols"] = [{ wch: 32 }, { wch: 40 }, { wch: 30 }];
    sheet["!autofilter"] = { ref: sheet["!ref"] };
    XLSX.utils.book_append_sheet(book, sheet, "公式チャンネル");
    XLSX.writeFile(book, "official_channels.xlsx");
  }
  async function readChannels(file) {
    if (!window.XLSX) throw Error("Excelライブラリを読み込めませんでした。");
    const book = await readWorkbook(file);
    const sheet = book.Sheets["公式チャンネル"] ?? book.Sheets[book.SheetNames[0]];
    if (!sheet?.["!ref"]) throw Error("チャンネル一覧がありません。");
    const start = XLSX.utils.decode_range(sheet["!ref"]).s;
    const data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false, blankrows: true });
    const headers = (data.shift() || [])
      .map((x) => String(x).trim())
      .map((h) => (h === "表示名" ? "チャンネル名" : h));
    const indexes = channelHeaders.map((h) => {
      const i = headers.indexOf(h);
      if (i < 0 || i !== headers.lastIndexOf(h))
        throw Error(
          "「" + h + "」列が未設定または重複しています。専用のExcel出力で見出しを確認してください。",
        );
      return i;
    });
    const records = new Map();
    for (const [i, row] of data.entries()) {
      const rowNumber = start.r + i + 2;
      const [id, name, brand] = indexes.map((j) => {
        const cell = sheet[XLSX.utils.encode_cell({ r: rowNumber - 1, c: start.c + j })];
        if (cell?.f || cell?.t === "e")
          throw Error(rowNumber + "行目に数式またはエラーがあります。値で入力してください。");
        return String(row[j] ?? "").trim();
      });
      if (!id && !name && !brand) continue;
      if (!validChannel(id))
        throw Error(rowNumber + "行目のチャンネルIDが不正です。UCから始まる24文字で入力してください。");
      if (records.has(id)) throw Error(rowNumber + "行目のチャンネルIDが重複しています。");
      records.set(id, { name, brand });
    }
    if (!records.size) throw Error("取り込めるチャンネルがありません。");
    return records;
  }
  function channelExcel(dialog) {
    const file = el("input");
    file.type = "file";
    file.id = "channelFile";
    file.accept = ".xlsx,.xls,.csv";
    file.hidden = true;
    const input = btn("Excel入力", () => file.click());
    const output = btn("Excel出力", exportChannels);
    input.id = "channelImport";
    output.id = "channelExport";
    const status = el("small");
    status.setAttribute("role", "status");
    file.onchange = async () => {
      const source = file.files[0];
      if (!source) return;
      file.value = "";
      input.disabled = true;
      status.textContent = "読み込み中…";
      try {
        const records = await readChannels(source);
        if (!dialog.open) return;
        const updates = new Map();
        const list = div("reviewList");
        let added = 0;
        for (const [id, next] of records) {
          const old = channels.get(id);
          if (old && old.name === next.name && old.brand === next.brand) continue;
          updates.set(id, next);
          if (!old) added++;
          const scope = next.brand || "全ブランド";
          const change = old ? (old.brand || "全ブランド") + " → " + scope : scope;
          const name =
            old && old.name !== next.name
              ? (old.name || "表示名なし") + " → " + (next.name || "表示名なし")
              : next.name || "表示名なし";
          const label = el("strong", change);
          if (!next.brand) label.className = "reviewWarning";
          list.append(
            div(
              "reviewCard",
              div("reviewSong", el("strong", name), channelLink({ id })),
              div("reviewSong", el("small", old ? "更新" : "追加"), label),
            ),
          );
        }
        status.textContent = "";
        if (!updates.size) {
          status.textContent = "全" + records.size + "件が登録済みです。変更はありません。";
          return;
        }
        const preview = panel("公式チャンネルのExcel入力", "channelPreview");
        const summary =
          "追加 " +
          added +
          "件　更新 " +
          (updates.size - added) +
          "件　変更なし " +
          (records.size - updates.size) +
          "件";
        preview.append(
          el("strong", summary),
          el(
            "p",
            "チャンネルIDが同じ行は空欄も含めて更新します。ブランド名が空欄の場合は全ブランドが対象です。ファイルにない登録は残ります。",
          ),
          list,
          div(
            "reviewFooter",
            btn("キャンセル", () => preview.close()),
            primary("追加・更新", () => {
              if (!saveChannels(updates)) return;
              preview.close();
              status.textContent = summary + "　保存しました。";
            }),
          ),
        );
      } catch (e) {
        status.textContent = e.message || "チャンネル一覧を読み込めませんでした。";
      } finally {
        input.disabled = false;
      }
    };
    return { input, output, file, status };
  }
  function manage(refresh, video, suggestedBrand = "") {
    const d = panel("公式チャンネル管理", "channelManager");
    const id = field("チャンネルID またはチャンネルURL", "UC… または youtube.com/channel/UC…");
    const name = field("表示名（任意）", "例　公式サイト名");
    const scope = field("ブランド名（任意）", "空欄なら全ブランド");
    const error = el("div");
    error.className = "error";
    error.setAttribute("role", "alert");
    const list = div("reviewList");
    const count = el("h3");
    const preview = div("reviewLinks");
    const form = el("form");
    function channelId() {
      const raw = id.input.value.trim();
      const path = raw.match(
        /^(?:https?:\/\/)?(?:(?:www|m)\.)?youtube\.com\/channel\/(UC[\w-]{22})(?:[/?#].*)?$/i,
      );
      return path?.[1] || raw;
    }
    function showLink() {
      preview.replaceChildren();
      const value = channelId();
      if (validChannel(value)) preview.append(channelLink({ id: value, name: "YouTubeで投稿元を確認 ↗" }));
    }
    id.input.oninput = showLink;
    function fill(value, title, company) {
      id.input.value = value;
      id.input.readOnly = channels.has(value);
      name.input.value = title;
      scope.input.value = company;
      showLink();
      error.textContent = "";
    }
    if (video) fill(video.id, video.name, suggestedBrand);
    function change(value, next) {
      if (!saveChannel(value, next)) return;
      if (next) d.close();
      else {
        fill("", "", "");
        draw();
      }
      refresh();
    }
    function draw() {
      count.textContent = "登録済み　" + channels.size + "件";
      list.replaceChildren();
      const { compare } = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });
      const sorted = [...channels].sort(
        ([idA, a], [idB, b]) =>
          compare(a.name || idA, b.name || idB) || compare(a.brand, b.brand) || idA.localeCompare(idB, "en"),
      );
      for (const [value, info] of sorted) {
        const editButton = btn("編集", () => {
          fill(value, info.name, info.brand);
          id.input.focus();
          d.scrollTop = 0;
        });
        const removeButton = btn("削除", () => {
          if (confirm("「" + (info.name || value) + "」を公式チャンネルから削除しますか？"))
            change(value, null);
        });
        list.append(
          div(
            "reviewCard",
            div(
              "reviewSong",
              channelLink({ id: value, name: info.name }),
              el("small", value),
              el("span", info.brand || "全ブランド"),
            ),
            div("reviewLinks", editButton, removeButton),
          ),
        );
      }
    }
    const submit = primary("登録・更新", null);
    submit.type = "submit";
    form.onsubmit = (e) => {
      e.preventDefault();
      const value = channelId();
      if (!validChannel(value)) {
        error.textContent = "UCから始まる24文字のIDを入力してください。@ハンドルは使用できません。";
        return;
      }
      const next = { name: name.input.value.trim(), brand: scope.input.value.trim() };
      change(value, next);
    };
    const reset = btn("新規入力", () => {
      fill("", "", "");
      id.input.focus();
    });
    reset.type = "button";
    form.append(id.label, name.label, scope.label, preview, error, div("reviewLinks", reset, submit));
    d.append(
      el(
        "p",
        "公式サイト等で投稿元を確認してから登録してください。ブランド名を指定すると完全一致の曲だけを自動確認します。このブラウザに保存します。",
      ),
      form,
      count,
      list,
      div(
        "reviewFooter",
        btn("閉じる", () => d.close()),
      ),
    );
    draw();
  }
  function manageButton(refresh = () => {}) {
    const button = btn("公式チャンネル管理", () => manage(refresh));
    button.type = "button";
    return button;
  }
  function markAudit(id, value) {
    const previous = audit;
    audit = new Map(audit);
    if (value) audit.set(id, value);
    else audit.delete(id);
    try {
      persist();
    } catch (error) {
      audit = previous;
      reportError(error);
    }
  }
  function channelInfo(r, info, refresh, correct) {
    const box = div("reviewChannel");
    if (info.channel) {
      box.append(channelLink(info.video), el("small", info.channel));
      if (info.registration && !info.trusted) {
        box.append(el("small", "登録ブランド　" + info.registration.brand));
      }
      if (info.warning && (info.registration || isOfficial(r))) {
        const button = info.registration
          ? btn("登録内容を確認", correct || (() =>
              manage(refresh, { id: info.channel, name: info.registration.name }, info.registration.brand)
            ))
          : btn("公式チャンネルに登録", () => {
              if (saveChannel(info.channel, { name: info.video.name, brand: brand(r) })) refresh();
            });
        button.type = "button";
        if (!info.registration) button.title = (brand(r) || "全ブランド") + "の公式チャンネルとして登録";
        box.append(button);
      }
    }
    return box;
  }
  async function fetchVideos(ids, api, signal, part = "snippet") {
    const u = new URL("https://www.googleapis.com/youtube/v3/videos");
    u.search = new URLSearchParams({ part, id: ids.join(","), key: api });
    const res = await fetch(u, { signal, cache: "no-store" });
    if (!res.ok) throw Error("API HTTP " + res.status);
    const data = await res.json();
    if (!Array.isArray(data.items)) throw Error("API応答異常");
    return data.items;
  }

  // 投稿元の取得とチャンネル登録は別の操作。登録は曲ごとのボタンからのみ行う。
  function importChannels(d, entries, submit) {
    const api = createApiKeyInput("YouTube Data API");
    const label = el("label", "APIキー");
    label.append(api);
    const status = el("span");
    status.setAttribute("role", "status");
    const batch = btn("投稿元を一括取得", () => lookup(missing()));
    const tools = div("reviewBar", label, batch, status);
    let request;
    function missing() {
      const ids = entries.map(({ r }) => inspect(r)).filter((info) => info.id && !info.channel);
      return [...new Set(ids.map((info) => info.id))];
    }
    function draw() {
      const pending = missing().length;
      tools.hidden = !pending;
      batch.disabled = submit.disabled = !!request;
      api.disabled = !!request;
      for (const { r, target } of entries) {
        const info = inspect(r);
        const state = el("span", info.trusted ? "登録済み" : info.problem);
        state.className = info.trusted ? "matched" : "reviewWarning";
        target.replaceChildren(state, channelInfo(r, info, draw));
        if (!info.channel && info.id) {
          target.append(btn("投稿元を取得", () => lookup([info.id])));
        }
        for (const button of target.querySelectorAll("button")) button.disabled = !!request;
      }
    }
    async function lookup(ids) {
      if (request || !ids.length) return;
      const key = api.value.trim();
      if (!key) {
        status.textContent = "投稿元の取得にはAPIキーを入力してください。";
        api.focus();
        return;
      }
      request = new AbortController();
      draw();
      try {
        for (let i = 0; i < ids.length; i += 50) {
          status.textContent = "投稿元を取得中　" + i + " / " + ids.length;
          const group = ids.slice(i, i + 50);
          const items = await fetchVideos(group, key, request.signal);
          if (!d.open) return;
          const found = new Map(items.map((item) => [item.id, item.snippet]));
          for (const id of group) record(id, found.get(id));
        }
        const unavailable = ids.filter((id) => !videos.get(id)?.id).length;
        status.textContent = unavailable ? unavailable + "件の投稿元を取得できませんでした。" : "";
      } catch (e) {
        status.textContent = "取得に失敗しました。APIキーと通信状況を確認してください。";
      } finally {
        request = null;
        if (d.open) draw();
      }
    }
    d.addEventListener(
      "close",
      () => {
        request?.abort();
        api.value = "";
      },
      { once: true },
    );
    draw();
    return tools;
  }
  function changes(before, after) {
    const exact = new Map(before.map((r) => [key(r), r]));
    const updated = [];
    const entries = [];
    for (const r of after) {
      const old = exact.get(key(r));
      const reasons = [];
      if (old) {
        if (isOfficial(old) !== isOfficial(r))
          reasons.push((old.公式区分 || "空欄") + " → " + (r.公式区分 || "空欄"));
        if (isOfficial(r) && old.動画URL !== r.動画URL) reasons.push("動画URL変更（同じ動画ID）");
        if (isOfficial(r) && brand(old) !== brand(r)) reasons.push("ブランド名変更");
      } else if (isOfficial(r)) {
        reasons.push("新規の公式曲");
      }
      if (!reasons.length) continue;
      const box = div("reviewSong", el("strong", reasons.join(" ・ ")));
      if (isOfficial(r)) {
        const target = div("reviewSong");
        entries.push({ r, target });
        box.append(target);
      }
      updated.push(div("reviewCard", songInfo(r), box));
    }
    if (!updated.length) return true;
    return new Promise((resolve) => {
      const d = panel("Excel入力 ｜ 公式区分の変更", "officialChanges");
      const list = div("reviewList");
      list.replaceChildren(...updated);
      const submit = primary("確認して取り込む", () => d.close("ok"));
      d.append(
        el(
          "p",
          updated.length +
            "曲の変更があります。動画IDが異なる場合は別の曲になります。チャンネル登録は即時保存され、曲の取り込みを中止しても残ります。",
        ),
        importChannels(d, entries, submit),
        list,
        div(
          "reviewFooter",
          btn("戻る", () => d.close()),
          submit,
        ),
      );
      d.addEventListener("close", () => resolve(d.returnValue === "ok"), { once: true });
    });
  }
  function review(rows, download) {
    const d = panel("JSON出力 ｜ 公式曲の確認", "officialExport");
    const summary = el("strong");
    summary.setAttribute("aria-live", "polite");
    const toggle = btn("", () => {
      all = !all;
      draw();
    });
    const list = div("reviewList");
    const selected = new Map();
    const remember = btn("確認を保存", () => save(false));
    const publish = primary("JSON出力", () => save(true));
    publish.id = "confirmPublish";
    let all = false;
    const accepted = (r, info) =>
      selected.has(key(r)) ? selected.get(key(r)) === info.fingerprint : info.checked;
    function pending(r) {
      const info = inspect(r);
      return !info.id || (!info.trusted && !accepted(r, info));
    }
    let count = 0;
    function update() {
      summary.textContent = "出力対象 " + rows.length + "曲　未確認 " + count + "曲";
      publish.disabled = !!count || !rows.length;
      remember.disabled = !selected.size;
    }
    function save(finish) {
      if (finish && (!rows.length || rows.some(pending))) return;
      const previous = approvals;
      approvals = new Map(approvals);
      for (const [ref, signature] of selected) {
        if (signature) approvals.set(ref, signature);
        else approvals.delete(ref);
      }
      try {
        if (localStorage.getItem(storage) !== lastSaved)
          throw Error("下書きが変更されました。再読み込みしてください。");
        persist();
      } catch (e) {
        approvals = previous;
        reportError(e);
        return;
      }
      selected.clear();
      if (finish) {
        d.close();
        download();
      } else {
        all = false;
        draw();
        return true;
      }
    }
    function draw() {
      list.replaceChildren();
      count = rows.filter(pending).length;
      toggle.textContent = all ? "未確認のみ" : "すべて表示";
      toggle.setAttribute("aria-pressed", String(all));
      for (const r of rows) {
        const info = inspect(r);
        if (!all && !pending(r)) continue;
        const status = el("strong", info.problem);
        status.className = info.trusted ? "matched" : "reviewWarning";
        const details = div(
          "reviewSong",
          status,
          channelInfo(r, info, () => {
            selected.delete(key(r));
            draw();
          }),
        );
        if (!info.id) details.append(el("span", "曲情報を編集して動画URLを修正してください。"));
        else if (!info.trusted) {
          const label = el("label");
          const check = el("input");
          check.type = "checkbox";
          check.checked = accepted(r, info);
          check.onchange = () => {
            if (check.checked === info.checked) selected.delete(key(r));
            else selected.set(key(r), check.checked ? info.fingerprint : null);
            count += check.checked ? -1 : 1;
            update();
          };
          label.append(check, "公式動画と確認した");
          details.append(label);
        }
        const song = songInfo(r);
        const editSong = btn("曲情報を編集", () => {
          if (selected.size && !save(false)) return;
          d.close();
          edit(r);
        });
        song.append(editSong);
        list.append(div("reviewCard", song, details));
      }
      if (!list.childElementCount)
        list.append(
          el("p", rows.length ? "未確認の曲はありません。" : "公式区分が「公式」の曲がありません。"),
        );
      update();
    }
    d.append(
      el(
        "p",
        "「公式」の曲だけを出力します。未照合の曲は「再生可否チェック」で投稿元を取得できます。個別に確認する場合は動画を開き、投稿元を確認してください。",
      ),
      div("reviewBar", summary, div("reviewLinks", manageButton(draw), toggle)),
      list,
      div(
        "reviewFooter",
        btn("戻る", () => d.close()),
        remember,
        publish,
      ),
    );
    draw();
  }
  return {
    inspect,
    record,
    sync,
    manageButton,
    channelExcel,
    channelInfo,
    editChannel(info, refresh) {
      manage(refresh, { id: info.channel, name: info.registration.name }, info.registration.brand);
    },
    auditValue: (id) => audit.get(id),
    markAudit,
    changes,
    review,
    fetchVideos,
    backup,
    readBackup,
    restore,
  };
})();

// ユーザー評価とスマートタブは曲ファイル・公開用JSONには書き込まない。
const libraryTools = (() => {
  const ratingKey = "stars." + mode;
  let ratings = new Map(read(ratingKey, []));
  const score = (r) => ratings.get(key(r)) || 0;
  function migrate(replacements) {
    if (!replacements.size) return;
    for (const [a, b] of replacements)
      if (ratings.has(a)) {
        ratings.set(b, ratings.get(a));
        ratings.delete(a);
      }
    write(ratingKey, [...ratings]);
  }
  function smartMatches(rule) {
    if (!rule.also) {
      if (rule.related) return songs.filter(relatedMatch(rule.related));
      const f = { ...defaults, ...rule.filters };
      return pool(f.source).filter(matchSong(f, rule.query));
    }
    const clauses = [rule, ...rule.also];
    const tests = clauses.map((clause) => {
      if (clause.related) return relatedMatch(clause.related);
      const f = { ...defaults, ...clause.filters };
      const allowed = new Set(pool(f.source));
      const match = matchSong(f, clause.query);
      return r => allowed.has(r) && match(r);
    });
    return songs.filter(r => tests.every(test => test(r)));
  }
  function bulkRule() {
    const label = bulkTabName();
    const parent = getTab(tab)?.rule;
    if (parent && !label) return parent;
    const rule = { filters: { ...filters }, query: $("query").value, label: label || "全曲" };
    if (parent) {
      const { also = [], ...base } = parent;
      rule.also = [base, ...also];
      rule.label = parent.label + " ＋ " + label;
    }
    return rule;
  }
  function updateSmart(historyOnly = false) {
    let changed = false;
    for (const t of customTabs) {
      if (!t.rule) continue;
      if (historyOnly && ![t.rule, ...(t.rule.also || [])].some(c =>
        ["listening", "metric"].includes(c.related?.stats))) continue;
      const matches = smartMatches(t.rule);
      const found = new Map(matches.map((r) => [key(r), r]));
      let index = 0;
      const next = t.entries.filter((e) => {
        const r = found.get(e.ref);
        if (!r) return false;
        e.song = r;
        found.delete(e.ref);
        index = Math.max(index, (e.originalIndex || 0) + 1);
        return true;
      });
      for (const r of found.values()) next.push({ ...makeEntry(r), originalIndex: index++ });
      if (t.order?.column && t.order.column !== "shuffle")
        next.sort((a, b) => compareSongs(a.song, b.song, t.order.column, t.order.direction));
      if (t.entries.length !== next.length || next.some((e, i) => e !== t.entries[i])) {
        changed = true;
        t.entries = next;
      }
    }
    if (changed && initialized) drawTabs();
  }
  function saveSmart(rule, name, existing) {
    const item = { ...(existing || makeTab(name)), rule };
    if (!commitTabs(existing ? customTabs.map((t) => (t === existing ? item : t)) : [...customTabs, item]))
      return false;
    updateSmart();
    views.delete(item.id);
    if (tab === item.id) {
      filters = { ...defaults };
      $("query").value = "";
    }
    setTab(item.id);
    return true;
  }
  function smartDialog() {
    const d = modal("スマートタブ");
    d.className = "studio";
    const t = getTab(tab);
    if (t) {
      d.append(el("p", "登録条件　" + t.rule.label));
      if (t.rule.related || t.rule.also) {
        d.append(action("条件に合う曲を表示", () => {
          d.close();
          showTracks(t.rule.label, smartMatches(t.rule), undefined, t.name, t.rule);
        }));
      } else {
        d.append(action("「すべて」で条件を開く", () => {
          d.close();
          setTab("all");
          filters = { ...defaults, ...t.rule.filters };
          $("query").value = t.rule.query;
          refresh();
        }));
      }
      return;
    }
    const rule = bulkRule();
    const name = el("input");
    const label = rule.label === "全曲" ? "" : rule.label;
    name.placeholder = "タブ名";
    name.value = label;
    for (let i = 2; label && !validName(name.value); i++) name.value = label + " (" + i + ")";
    const error = el("p");
    const target = el("select");
    target.setAttribute("aria-label", "条件の保存先");
    target.add(new Option("新しいスマートタブ", ""));
    for (const item of customTabs)
      if (item.rule) target.add(new Option(item.name + " の条件を更新", item.id));
    target.onchange = () => {
      name.hidden = !!target.value;
    };
    const ok = btn("条件を保存", () => {
      const existing = getTab(target.value);
      if (!existing && !validName(name.value.trim())) {
        error.textContent = "未使用のタブ名を入力してください。";
        return;
      }
      if (saveSmart(rule, name.value.trim(), existing)) d.close();
      else error.textContent = $("toast").textContent;
    });
    ok.className = "primary";
    d.append(
      el("p", "ライブラリ全体から、条件に合う曲を自動で追加・除外します。"),
      el("strong", rule.label + "　" + smartMatches(rule).length + "曲"),
      div("row", target, name),
      ok,
      error,
    );
  }
  const heading = $("count").closest("h2");
  const gridKey = "jackets." + mode;
  let grid = read(gridKey, false);
  const view = ib("grid", "ジャケット一覧", () => {
    grid = !grid;
    write(gridKey, grid);
    render();
  });
  view.id = "toggleJackets";
  heading.after(view);
  const register = $(management ? "newSong" : "personalAdd");
  mark(register, "plus", "曲を登録").append(el("span", "曲を登録"));
  const lyrics = ib("music", "歌詞", () => localLyrics.menu());
  lyrics.append(el("span", "歌詞"));
  lyrics.id = "lyricsMenu";
  $("equalizer").before(lyrics);
  lyrics.hidden = true;
  function layout() {
    $("rows").classList.toggle("jackets", !!grid && !moving);
    view.disabled = moving;
    mark(view, grid ? "list" : "grid", grid ? "リスト表示" : "ジャケット一覧");
    lyrics.hidden = !localVideo;
  }
  function actions(info, r) {
    const stars = btn(score(r) ? "★ " + score(r) : "☆", (e) => {
      e.stopPropagation();
      const d = modal("曲の評価");
      const row = div("row");
      for (let i = 0; i <= 5; i++) {
        const b = btn(i ? "★ " + i : "解除", () => {
          const next = new Map(ratings);
          if (i) next.set(key(r), i);
          else next.delete(key(r));
          if (!write(ratingKey, [...next])) return;
          if (typeof drive !== "undefined") drive.changed();
          ratings = next;
          d.close();
          updateSmart();
          render();
        });
        if (i === score(r)) b.className = "primary";
        row.append(b);
      }
      d.append(el("strong", r.曲名), row);
    });
    stars.className = "rateSong";
    stars.title = "曲の評価";
    stars.setAttribute("aria-label", r.曲名 + "の評価 " + score(r));
    info.querySelector(".songTitle").append(stars);
  }
  function open() {
    const d = modal("整理・管理");
    d.className = "studio";
    const group = (name, items) => {
      const section = div("studioButtons");
      for (const [title, fn] of items)
        section.append(
          action(title, () => {
            d.close();
            fn();
          }),
        );
      d.append(el("h3", name), section);
    };
    group("楽曲管理", [
      ["複数曲を一括編集", () => batch(tabSongs)],
      ["曲情報の自動補完", () => mp3Suggestions.open(commit)],
      ["ファイル情報", () => files(false)],
      ["MP4変換", mediaTools.convert],
      ...(!management ? [["公開曲の編集・非表示を管理", managePublicChanges]] : []),
    ]);
    group("登録曲のチェック", [
      ["重複曲", () => grouped(false)],
      ["表記揺れ", () => grouped(true)],
      ["画像未設定", () => files(true)],
      ["移動したMP3", relocate],
    ]);
    if (management) {
      group("YouTube管理", [
        ["再生可否チェック", () => $("auditOpen").click()],
        ["公式チャンネル管理", () => officialReview.manageButton().click()],
      ]);
      d.lastChild.firstChild.disabled = $("auditOpen").disabled;
    }
    d.append(el("p", "曲名横の☆で評価できます。チェックで元ファイルや曲を自動削除することはありません。"));
  }
  function tool(title) {
    const d = modal(title);
    d.className = "studio";
    return d;
  }
  function editOne(r) {
    if (management) edit(r);
    else personalEdit(r);
  }
  const editable = (r) => r && !isDemo(r) && (management || isPersonal(r) || originals.has(originalKey(r)));
  const desc = (r) =>
    [r.曲名, r.歌手名, r.ゲーム名, r.ブランド名, playbackFormat(r)].filter(Boolean).join("　");
  const normalize = (v) => searchKana(String(v || "")).replace(/[\s\p{P}\p{S}]/gu, "");
  function grouped(spelling) {
    const d = tool(spelling ? "表記揺れの候補" : "重複曲の候補");
    const field = el("select");
    for (const c of ["ブランド名", "歌手名", "ゲーム名", "曲名", "作詞者", "作曲者"])
      field.add(new Option(c, c));
    const note = el("p"),
      area = div("studioList");
    if (spelling) d.append(field);
    d.append(note, area);
    function draw() {
      const groups = new Map();
      for (const r of songs.filter(editable)) {
        const value = r[spelling ? field.value : "曲名"];
        const id = normalize(value);
        if (!id) continue;
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(r);
      }
      const groups2 = [...groups.values()].filter(
        (rows) => rows.length > 1 && (!spelling || new Set(rows.map((r) => r[field.value])).size > 1),
      );
      note.textContent =
        groups2.length +
        "組　空白・記号・全半角・かな・大小文字をそろえて比較" +
        (spelling ? "" : "（曲名）");
      area.replaceChildren();
      let n = 0;
      function more() {
        const end = Math.min(n + 40, groups2.length);
        while (n < end) {
          const rows = groups2[n++];
          const card = el("div");
          card.append(
            el(
              "strong",
              spelling ? [...new Set(rows.map((r) => r[field.value]))].join(" ／ ") : rows[0].曲名,
            ),
            action(rows.length + "曲を確認", () => batch(rows, spelling ? field.value : "")),
          );
          area.append(card);
        }
        if (n < groups2.length)
          area.append(
            btn("さらに表示", (e) => {
              e.currentTarget.remove();
              more();
            }),
          );
      }
      more();
    }
    field.onchange = draw;
    draw();
  }

  // 公開曲はブラウザの個人用差分だけを更新。複数ストアにまたがる変更は失敗時に戻す。
  function commit(changes) {
    const remap = new Map();
    for (const [old, r] of changes) {
      if (!songs.includes(old)) throw Error("一覧が更新されました。開き直してください。");
      if (key(old) !== key(r)) remap.set(key(old), key(r));
    }
    if (management) {
      applyDraft(
        songs.map((r) => changes.get(r) || r),
        changes.size + "曲を更新",
        remap,
      );
      return;
    }
    ensurePersonalData();
    const personal = personalSongs.map((r) => (changes.has(r) ? validatePersonal(changes.get(r)) : r));
    const next = new Map(publicChanges);
    for (const [r, v] of changes)
      if (!isPersonal(r)) {
        const id = originalKey(r),
          original = originals.get(id);
        if (!original) throw Error("この曲は変更できません。");
        const fields = {};
        for (const c of songColumns)
          if (String(v[c] ?? "") !== String(original[c] ?? "")) fields[c] = String(v[c] ?? "");
        const entry = parseChanges([{ id, fields, hidden: false }]).get(id);
        if (entry) next.set(id, entry);
        else next.delete(id);
      }
    checkVideos(personal, publicVideoIds(next));
    const json = JSON.stringify([...next.values()]);
    const before = localStorage.getItem(personalStorage);
    const personalChanged = [...changes.keys()].some(isPersonal);
    if (personalChanged) localStorage.setItem(personalStorage, encodeSongRows(personal));
    try {
      localStorage.setItem(changesStorage, json);
    } catch (e) {
      if (personalChanged) {
        if (before === null) localStorage.removeItem(personalStorage);
        else localStorage.setItem(personalStorage, before);
      }
      throw e;
    }
    changesSnapshot = json;
    personalSongs = personal;
    publicChanges = next;
    rebuildPublicSongs();
    mergePersonal();
    syncSongs(remap);
    render();
  }
  function batch(rows, initial = "") {
    const d = tool("複数曲を一括編集");
    const list = [...new Set(rows)].filter(editable),
      selected = new Set();
    const query = el("input"),
      field = el("select"),
      value = el("input"),
      note = el("p"),
      area = div("studioList"),
      status = el("p");
    query.placeholder = "対象曲を検索";
    value.placeholder = "変更後の値";
    value.maxLength = 4096;
    for (const c of songColumns)
      if (!["動画URL", "開始秒", "終了秒", "公式区分"].includes(c)) field.add(new Option(c, c));
    field.value = initial || "ブランド名";
    let visible = [];
    function count() {
      note.textContent = selected.size + "曲選択 ／ " + visible.length + "曲表示";
    }
    function draw() {
      visible = list.filter(matchSong(defaults, query.value));
      count();
      area.replaceChildren();
      let i = 0;
      function more() {
        const end = Math.min(visible.length, i + 100);
        while (i < end) {
          const r = visible[i++],
            check = el("input"),
            label = el("label");
          check.type = "checkbox";
          check.checked = selected.has(r);
          check.onchange = () => {
            if (check.checked) selected.add(r);
            else selected.delete(r);
            count();
          };
          label.append(
            check,
            div(
              "",
              el("strong", desc(r)),
              el("small", r.動画URL + "　" + field.value + "　" + (r[field.value] || "未入力")),
            ),
          );
          area.append(
            div(
              "",
              label,
              action("編集", () => editOne(r)),
            ),
          );
        }
        if (i < visible.length)
          area.append(
            btn("さらに表示", (e) => {
              e.currentTarget.remove();
              more();
            }),
          );
      }
      more();
    }
    const save = btn("一括変更", () => {
      try {
        if (!selected.size) throw Error("曲を選択してください。");
        const c = field.value,
          v = c === "発売日" ? normalizeDate(value.value.trim()) : value.value.trim();
        if (c === "曲名" && !v) throw Error("曲名を入力してください。");
        if (
          !confirm(
            "選択した" +
              selected.size +
              "曲の「" +
              c +
              "」を" +
              (v ? "「" + v + "」に変更" : "空欄に") +
              "しますか？",
          )
        )
          return;
        commit(new Map([...selected].map((r) => [r, { ...r, [c]: v }])));
        d.close();
        notify(selected.size + "曲を更新しました");
      } catch (e) {
        status.textContent = e.message;
      }
    });
    save.className = "primary";
    field.onchange = query.oninput = draw;
    d.append(
      div(
        "row",
        query,
        btn("検索結果を全選択", () => {
          visible.forEach((r) => selected.add(r));
          draw();
        }),
        btn("選択解除", () => {
          selected.clear();
          draw();
        }),
      ),
      note,
      area,
      div("row", field, value, save),
      status,
      el("small", "変更はブラウザに保存します。元ファイルのタグは変更しません。"),
    );
    draw();
  }
  async function technical(file) {
    const media = el("video"),
      url = URL.createObjectURL(file);
    try {
      media.preload = "metadata";
      await new Promise((resolve, reject) => {
        const timer = setTimeout(reject, 6000);
        media.onloadedmetadata = () => {
          clearTimeout(timer);
          resolve();
        };
        media.onerror = () => {
          clearTimeout(timer);
          reject();
        };
        media.src = url;
      });
      const seconds = media.duration;
      return [
        media.videoWidth ? media.videoWidth + " × " + media.videoHeight : "",
        isFinite(seconds) && seconds > 0
          ? time(seconds) + "　平均 " + Math.round((file.size * 0.008) / seconds) + " kbps"
          : "",
      ]
        .filter(Boolean)
        .join("　");
    } catch {
      return "詳細を取得できません";
    } finally {
      media.removeAttribute("src");
      media.load();
      URL.revokeObjectURL(url);
    }
  }
  function files(missing) {
    const d = tool(missing ? "画像未設定チェック" : "ファイル情報");
    const rows = [...new Set(missing ? songs : tabSongs)].filter(
      (r) => editable(r) && localVideoId(r.動画URL),
    );
    const list = div("studioList"),
      msg = el("p"),
      cancel = btn("中止", () => {
        running = false;
      });
    let running = false;
    const start = btn("チェック開始", scan);
    const query = el("input");
    query.placeholder = "曲名・パスで検索";
    d.append(
      el(
        "small",
        missing
          ? "登録済みのPC内の曲を対象に埋め込み画像と同じフォルダの画像を確認します。"
          : "表示中のPC内の曲が対象です。ビットレートはファイル全体の概算です。",
      ),
      div("row", query, start, cancel),
      msg,
      list,
    );
    cancel.hidden = true;
    start.hidden = !missing;
    query.hidden = missing;
    async function scan() {
      let done = 0,
        absent = 0,
        errors = 0;
      running = true;
      cancel.hidden = false;
      start.disabled = true;
      list.replaceChildren();
      const summary = () =>
        (msg.textContent = done + " / " + rows.length + "曲　画像なし " + absent + "　確認不可 " + errors);
      summary();
      for (const r of rows) {
        if (!running || !d.open) break;
        try {
          const source = await localMedia.source(key(r));
          if (!(await audioArtwork.readImage(source, () => d.open && running))) {
            if (!running || !d.open) break;
            absent++;
            list.append(
              div(
                "",
                el("span", desc(r)),
                action("編集", () => editOne(r)),
              ),
            );
          }
        } catch {
          errors++;
          list.append(
            div(
              "",
              el("span", "確認不可　" + desc(r)),
              action("編集", () => editOne(r)),
            ),
          );
        }
        done++;
        summary();
      }
      cancel.hidden = true;
      start.disabled = false;
    }
    function show() {
      const filtered = rows.filter((r) => norm(desc(r) + " " + key(r)).includes(norm(query.value)));
      msg.textContent = filtered.length + "曲";
      list.replaceChildren();
      let i = 0;
      async function page() {
        const end = Math.min(i + 25, filtered.length);
        while (i < end && d.open) {
          const r = filtered[i++],
            info = el("small", key(r));
          list.append(
            div(
              "",
              div("", el("strong", r.曲名), info),
              action("編集", () => editOne(r)),
            ),
          );
          try {
            const { file } = await localMedia.source(key(r));
            info.textContent =
              file.name + "　" + (file.size / 1e6).toFixed(2) + " MB　" + (await technical(file));
          } catch (e) {
            info.textContent = e.message;
          }
          if (!info.isConnected) return;
        }
        if (i < filtered.length)
          list.append(
            btn("さらに表示", (e) => {
              e.currentTarget.remove();
              page();
            }),
          );
      }
      page();
    }
    query.oninput = show;
    if (!missing) show();
    else msg.textContent = rows.length + "曲";
  }
  async function relocate() {
    const d = tool("移動したMP3");
    const msg = el("p"),
      area = div("studioList");
    d.append(
      el("p", "フォルダ設定で再検索した後に開いてください。未検出のMP3と同名の未登録ファイルを照合します。"),
      msg,
      area,
    );
    try {
      const entries = await localMedia.readIndex();
      const used = new Set(songs.map(key)),
        byName = new Map();
      for (const item of entries) {
        if (!item.id || !used.has(item.id)) continue;
        for (const path of item.paths) used.add("#" + path);
      }
      const baseName = (id) => norm(id.slice(1).split("/").pop());
      for (const { id } of entries)
        if (id && !used.has(id) && localMedia.format(id) === "MP3" && isPathMp3(id)) {
          const n = baseName(id);
          if (!byName.has(n)) byName.set(n, []);
          byName.get(n).push(id);
        }
      const missing = songs.filter((r) => editable(r) && isPathMp3(key(r)) && !localMedia.format(key(r)));
      let n = 0;
      for (const r of missing) {
        const ids = byName.get(baseName(key(r))) || [];
        const card = div("", el("strong", r.曲名), el("small", "旧　" + key(r)));
        if (ids.length) n++;
        for (const id of ids) {
          card.append(
            el("small", "候補　" + id),
            action("このパスに変更", async () => {
              if (!confirm(key(r) + " → " + id + " に変更しますか？")) return;
              try {
                await localMedia.source(id);
                commit(new Map([[r, { ...r, 動画URL: id }]]));
                d.close();
                notify("登録パスを変更しました");
              } catch (e) {
                msg.textContent = e.message;
              }
            }),
          );
        }
        if (!ids.length) card.append(action("候補なし・手動で編集", () => editOne(r)));
        area.append(card);
      }
      msg.textContent = "未検出 " + missing.length + "曲　候補あり " + n + "曲";
    } catch (e) {
      msg.textContent = e.message;
    }
  }
  return { score, migrate, updateSmart, layout, actions, open, smartDialog, saveSmart, bulkRule };
})();
// 既存のボタンとイベントを移し、入出力・復元の処理は各画面に任せる。
(() => {
  const dialog = $("data"), data = $("dataMenu");
  const backup = $(management ? "adminBackup" : "personalBackup");
  const reset = $(management ? "adminReset" : "personalReset");
  const heading = dialog.querySelector("h2") || el("h2");
  heading.textContent = "データ管理";
  const transfers = div("transferRows");
  function row(label, format, input, output, hint, stay = false) {
    const name = div("transferName", el("strong", label), el("small", format));
    for (const button of [input, output]) {
      const text = button === input ? "入力" : "出力";
      button.replaceChildren(icon(button === input ? "download" : "upload"), text);
      button.setAttribute("aria-label", label + " " + format + text);
      if (!stay) button.addEventListener("click", () => dialog.close(), {capture:true});
    }
    transfers.append(div("transferRow", name, input, output, el("small", hint)));
  }
  row("楽曲", "Excel", $("openImport"), $("export"), management
    ? "Excel・CSVから下書きを更新します。出力は非公式曲を含む全曲です。"
    : "個人追加曲として読み込みます。出力は公開曲と個人追加曲です。");
  const back = document.querySelector(".bar .back");
  if (management) {
    row("公開曲", "JSON", $("loadpublic"), $("publish"),
      "入力は公開中の曲で公式曲の下書きを置き換えます。出力はYouTube公式曲のみです。");
    const channel = officialReview.channelExcel(dialog);
    row("公式チャンネル", "Excel", channel.input, channel.output, "入力時は登録前に変更内容を確認できます。", true);
    transfers.append(channel.file, channel.status);
    dialog.addEventListener("close", () => { channel.status.textContent = ""; });
    $("adminFile").hidden = true;
    const audit = $("auditOpen");
    audit.hidden = true;
    document.body.append(audit);
    if (back) $("history").before(back);
    const logout = mark($("logout"), "logout", "ログアウト");
    logout.append(el("span", "ログアウト"));
    document.querySelector(".bar").append(logout);
  }
  dialog.querySelector(".close").after(heading, transfers, el("h3", "バックアップ・復元"));
  backup.textContent = "バックアップ作成";
  $(management ? "adminRestore" : "personalRestore").textContent = "バックアップから復元";
  reset.textContent = "データをリセット";
  dialog.append(div("dangerZone", reset));
  mark(data, "database", "データ管理").append(el("span", "データ管理"));
  const organize = ib("organize", "整理・管理", libraryTools.open);
  organize.id = "libraryTools";
  organize.append(el("span", "整理・管理"));
  $("history").before(data, organize);
  const oldTools = document.querySelector(".bar .excelTools, .bar .tools");
  if (oldTools) oldTools.hidden = true;
  const more = ib("more", "その他のメニュー", () => {
    const d = modal("メニュー");
    for (const item of [$("stats"), data, organize]) {
      const b = action(item === data ? "データ管理" : item === organize ? "整理・管理" : "統計", () => { d.close(); item.click(); });
      b.disabled = item.disabled;
      d.append(b);
    }
    if (back) d.append(action("公開プレイヤーへ", () => { d.close(); back.click(); }));
  });
  more.id = "headerMore";
  $("settings").after(more);
})();

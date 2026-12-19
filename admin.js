const storage = "erogeSongAdmin.v1";
function idDescending(rows) {
  return [...rows].sort((a, b) => {
    const x = songId(a),
      y = songId(b);
    if (!x || !y) return x ? -1 : y ? 1 : 0;
    const ax = /^A\d+$/.test(x),
      ay = /^A\d+$/.test(y);
    if (ax !== ay) return ax ? -1 : 1;
    return collator.compare(y, x);
  });
}
const isOfficial = (r) => String(r.公式区分 ?? "").trim() === "公式";
let storageBlocked = false;
let lastSaved = null;
function auditDraft(rows) {
  if (
    !Array.isArray(rows) ||
    rows.some((r) => !r || typeof r !== "object" || Array.isArray(r) || !r.ゲーム名 || !r.曲名)
  )
    throw Error("楽曲データの形式が正しくありません");
  return normalizeRows(rows);
}
async function loadCatalog() {
  const response = await fetch("songs.json", {
    cache: "no-cache",
    signal: AbortSignal.timeout(12000),
  });
  if (response.status === 404) return [];
  if (!response.ok) throw Error("HTTP " + response.status);
  return auditDraft(await response.json());
}
function statusMessage(message, warning = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", warning);
}
async function initAdmin() {
  try {
    lastSaved = localStorage.getItem(storage);
    songs = auditDraft(JSON.parse(lastSaved ?? "[]"));
    if (songs.length || localStorage.getItem(storage + ".empty") === "true") {
      statusMessage("このブラウザに保存した下書きを表示中");
    } else {
      try {
        songs = await loadCatalog();
        statusMessage(
          songs.length
            ? "公開曲を表示中 ・ 編集は下書きに保存"
            : "曲を追加するか、Excelを読み込んでください",
        );
      } catch (e) {
        statusMessage("公開曲の読み込みに失敗しました（" + e.message + "）", true);
      }
    }
  } catch (e) {
    storageBlocked = true;
    statusMessage("下書きを読み込めません。上書きを停止しています。" + e.message, true);
  }
  indexSongs();
  $("dataMenu").disabled = false;
  $("loadpublic").disabled = false;
  $("openImport").disabled = false;
  $("dataInput").disabled = $("dataOutput").disabled = false;
}
function applyDraft(rows, message, replacements, reviewState) {
  if (storageBlocked) throw Error("下書きを保存できません。ブラウザの保存設定を確認してください");
  const data = JSON.stringify(rows);
  if (localStorage.getItem(storage) !== lastSaved)
    throw Error("別の画面で下書きが更新されました。再読み込みしてください。");
  try {
    localStorage.setItem(storage, data);
  } catch {
    throw Error("保存に失敗しました。ブラウザの空き容量をご確認ください");
  }
  if (reviewState) {
    try {
      officialReview.restore(rows, reviewState);
    } catch (error) {
      // 照合結果を保存できなかったときは楽曲だけが置き換わるのを防ぐ。
      if (lastSaved === null) localStorage.removeItem(storage);
      else localStorage.setItem(storage, lastSaved);
      throw error.name === "Error"
        ? error
        : Error("公式確認の保存に失敗しました。ブラウザの空き容量をご確認ください。");
    }
  }
  lastSaved = data;
  try {
    localStorage.setItem(storage + ".empty", String(!rows.length));
  } catch {}
  songs = rows;
  if (!reviewState) officialReview.sync(rows);
  indexSongs();
  syncSongs(replacements);
  render();
  statusMessage("下書きを保存しました ・ " + message);
}
function adminPool(source) {
  return idDescending(songs.filter((r) => source === "all" || (source === "public") === isOfficial(r)));
}
// 既存の入出力処理とボタンの有効・無効の判定は各機能に任せる。
(() => {
  function menu(id, label, symbol) {
    const dialog = el("dialog");
    dialog.className = "transferMenu";
    dialog.id = id + "Dialog";
    dialog.setAttribute("aria-label", label);
    dialog.append(el("h2", label));
    closeButton(dialog);
    document.body.append(dialog);
    const trigger = btn(label, () => dialog.showModal());
    trigger.prepend(icon(symbol));
    trigger.id = id;
    trigger.disabled = true;
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-controls", dialog.id);
    $("auditOpen").before(trigger);
    return dialog;
  }
  function option(dialog, button, title, format, description, stay = false) {
    button.replaceChildren(
      div("transferLabel", el("strong", title), el("small", description)),
      el("span", format),
    );
    button.removeAttribute("title");
    button.setAttribute("aria-label", title + " " + format);
    if (!stay) button.addEventListener("click", () => dialog.close(), { capture: true });
    dialog.append(button);
  }
  const input = menu("dataInput", "入力", "download");
  const output = menu("dataOutput", "出力", "upload");
  const channel = officialReview.channelExcel(input);
  option(input, $("openImport"), "楽曲", "Excel", "Excel・CSVから下書きに追加・更新");
  option(input, $("loadpublic"), "公開曲", "JSON", "サイトの公開曲で公式曲の下書きを置き換え");
  option(input, channel.input, "公式チャンネル", "Excel", "登録一覧を読み込み、変更内容を確認", true);
  input.append(channel.file, channel.status);
  input.addEventListener("close", () => {
    channel.status.textContent = "";
  });
  option(output, $("export"), "楽曲", "Excel", "非公式曲を含む下書き全曲を保存");
  option(output, $("publish"), "公開曲", "JSON", "公式曲を確認して songs.json を保存");
  option(
    output,
    channel.output,
    "公式チャンネル",
    "Excel",
    "チャンネルID・チャンネル名・ブランド名を保存",
  );
})();
function updateAdminControls() {
  $("auditOpen").disabled = !songs.length;
  $("export").disabled = !songs.length;
  $("publish").disabled = !songs.length;
}
function addAdminActions(dialog, r) {
  dialog.append(
    action("曲情報を編集", () => {
      dialog.close();
      edit(r);
    }),
    action("下書きから削除", () => {
      dialog.close();
      removeSong(r);
    }),
  );
}
$("help").onclick = () => $("guide").showModal();
$("loadpublic").onclick = async () => {
  const b = $("loadpublic");
  b.disabled = true;
  try {
    const published = await loadCatalog();
    if (!published.length) throw Error("読み込める公開曲がありません");
    const kept = songs.filter((r) => !isOfficial(r));
    const ids = new Set(kept.map(key));
    const next = published.filter((r) => !ids.has(key(r)));
    if (!next.length)
      throw Error("読み込める曲はすべて保護対象の下書きと重複しています。下書きは変更していません。");
    if (
      songs.length &&
      !confirm(
        "下書きの公開対象曲を公開データ " +
          next.length +
          "曲で置き換えますか？ 公式以外の下書き " +
          kept.length +
          "曲は保持します。",
      )
    )
      return;
    applyDraft([...next, ...kept], next.length + "曲を読み込みました");
    resetLibrary();
  } catch (e) {
    statusMessage(e.message, true);
  } finally {
    b.disabled = false;
  }
};
const hints = {
  歌手名: "複数の場合は「 / 」で区切る",
  関連ブランド: "複数の場合は「 / 」で区切る",
  発売日: "例　2008/04/01 または 2008",
  タグ: "例　夏, 青春",
  楽曲区分: "OP・ED・挿入歌など",
  公式区分: "「公式」のみJSON出力対象",
  映像種別: "例　ムービー、静止画",
  開始秒: "先頭から",
  終了秒: "最後まで",
  動画URL: "https://youtu.be/…",
  曲ID: "曲IDと動画の組み合わせは重複不可",
};
let editing = null;
function edit(r = null) {
  editing = r;
  $("editorTitle").textContent = r ? "曲情報を編集" : "楽曲を追加";
  $("deleteSong").hidden = !r;
  $("editError").textContent = "";
  const form = $("fields");
  form.replaceChildren();
  const order = [
    "曲名",
    "曲名カナ",
    "ゲーム名",
    "ゲーム名カナ",
    "歌手名",
    "歌手名カナ",
    "ブランド名",
    "ブランド名カナ",
    "曲ID",
    "発売日",
    "楽曲区分",
    "タグ",
    ...extraColumns,
    "動画URL",
    "開始秒",
    "終了秒",
  ];
  for (const name of order) {
    const label = el("label", name);
    const input = el("input");
    input.name = name;
    if (name === "公式区分") input.setAttribute("list", "officialOptions");
    if (name === "動画URL") label.className = "full";
    if (name === "曲ID" && r && songId(r)) input.readOnly = true;
    if (["曲名", "ゲーム名", "曲ID"].includes(name)) {
      input.required = true;
      label.append(el("small", "必須"));
    }
    if (name === "楽曲区分") input.setAttribute("list", "kinds");
    if (name === "タグ") input.setAttribute("list", "tags");
    input.value = r?.[name] ?? "";
    if (hints[name]) input.placeholder = hints[name];
    if (name.endsWith("秒")) input.inputMode = "decimal";
    label.append(input);
    form.append(label);
  }
  $("editor").showModal();
  $("editor").scrollTop = 0;
  $("editform").elements.namedItem("曲名").focus({ preventScroll: true });
}
$("newSong").onclick = () => edit();
$("cancel").onclick = () => $("editor").close();
function removeSong(r) {
  if (!confirm("下書きから「" + r.曲名 + "」を削除しますか？")) return;
  try {
    applyDraft(
      songs.filter((x) => x !== r),
      "1曲を削除しました",
    );
    $("editor").close();
  } catch (e) {
    if ($("editor").open) $("editError").textContent = e.message;
    else statusMessage(e.message, true);
  }
}
$("deleteSong").onclick = () => removeSong(editing);
$("editform").onsubmit = (e) => {
  e.preventDefault();
  try {
    const r = {
      ...editing,
      ...Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, v.trim()])),
    };
    if (!r.ゲーム名 || !r.曲名 || !songId(r)) throw Error("ゲーム名・曲名・曲IDを入力してください");
    if (editing && songId(editing) && songId(editing) !== songId(r)) throw Error("曲IDは変更できません");
    if (songs.some((x) => x !== editing && key(x) === key(r)))
      throw Error("同じ曲IDと動画の組み合わせが登録されています");
    r.発売日 = normalizeDate(r.発売日);
    if (r.動画URL && !vid(r.動画URL)) throw Error("YouTubeの動画URLを確認してください");
    const a = seconds(r.開始秒),
      b = seconds(r.終了秒);
    if (Number.isNaN(a) || Number.isNaN(b) || (b !== null && b <= (a ?? 0)))
      throw Error("再生区間を確認してください");
    applyDraft(
      editing ? songs.map((s) => (s === editing ? r : s)) : [r, ...songs],
      editing ? "曲情報を更新しました" : "1曲を追加しました",
      editing && key(editing) !== key(r) ? new Map([[key(editing), key(r)]]) : undefined,
    );
    $("editor").close();
  } catch (error) {
    $("editError").textContent = error.message;
    $("editError").scrollIntoView({ block: "center" });
  }
};
$("openImport").onclick = () => {
  $("importError").textContent = "";
  $("file").value = "";
  $("importDialog").showModal();
};
$("cancelImport").onclick = () => $("importDialog").close();
$("import").onclick = async () => {
  $("import").disabled = true;
  try {
    if (!window.XLSX) throw Error("Excelライブラリの読み込み失敗");
    let f = $("file").files[0];
    if (!f) throw Error("ファイルを選択してください");
    const { headers, rows: a, fieldsAt, dateAt, skipRow, playHeader } = await readSongSheet(f);
    if (!headers.includes("曲ID")) throw Error("曲IDの見出しが必要です");
    let draft = songs.map((r) => ({ ...r })),
      seen = new Set(),
      added = 0,
      updated = 0,
      skipped = 0,
      deleted = 0;
    const match = sheetLookup(draft);
    const replacements = new Map();
    const excluded = new Set();
    for (const row of a) {
      if (!skipRow(row)) continue;
      const fields = fieldsAt(row);
      // 不明な曲や不正なURLで、別の動画を削除しない。
      if (!songId(fields) || (fields.動画URL && !vid(fields.動画URL))) continue;
      excluded.add(key(match(fields) ?? fields));
    }
    draft = draft.filter((r) => {
      if (excluded.has(key(r))) {
        deleted++;
        return false;
      }
      return true;
    });
    for (let [j, row] of a.entries()) {
      if (!row.some((x) => String(x ?? "").trim())) continue;
      if (skipRow(row)) {
        skipped++;
        continue;
      }
      const r = fieldsAt(row);
      const id = songId(r);
      if (r.動画URL && !vid(r.動画URL)) throw Error(`${j + 2}行目：動画URLが不正です`);
      let old = match(r);
      const ref = key(old ?? r);
      if (excluded.has(ref) || (!r.動画URL && !id)) {
        skipped++;
        continue;
      }
      if (r["発売日"]) {
        try {
          r["発売日"] = dateAt(j, r["発売日"]);
        } catch (e) {
          throw Error(`${j + 2}行目：${e.message}`);
        }
      }
      if (!id) throw Error(`${j + 2}行目：曲IDが空欄です`);
      if (seen.has(ref)) throw Error(`${j + 2}行目：曲IDと動画の組み合わせが重複しています ${id}`);
      seen.add(ref);
      if (!old && r["ゲーム名"] && r["曲名"]) {
        let legacy = draft.filter((x) => !songId(x) && legacyKey(x) === legacyKey(r));
        if (legacy.length > 1) throw Error("旧データの照合が曖昧です：" + id);
        old = legacy[0];
      }
      if (!old && !r.動画URL) {
        skipped++;
        continue;
      }
      const merged = { ...old, ...r };
      if (!merged["ゲーム名"] || !merged["曲名"] || (merged["動画URL"] && !vid(merged["動画URL"])))
        throw Error(`${j + 2}行目：曲情報またはURLが不正です`);
      if (old) {
        if (Object.keys(merged).every((c) => String(merged[c] ?? "") === String(old[c] ?? ""))) continue;
        if (key(old) !== key(merged)) replacements.set(key(old), key(merged));
        Object.assign(old, merged);
        updated++;
      } else {
        draft.push(merged);
        added++;
      }
    }
    if (
      deleted &&
      !confirm(
        "「" +
          playHeader +
          "」列に値があるため、一致する下書き " +
          deleted +
          " 曲を削除します。続行しますか？\nキャンセルすると、今回の取り込み全体を中止します。",
      )
    )
      return;
    if (!(await officialReview.changes(songs, draft))) return;
    applyDraft(
      draft,
      "追加 " + added + " ／ 更新 " + updated + " ／ 除外 " + skipped + " ／ 削除 " + deleted,
      replacements,
    );
    $("importDialog").close();
    resetLibrary();
  } catch (e) {
    $("importError").textContent = e.message;
  } finally {
    $("import").disabled = false;
  }
};
$("export").onclick = () => {
  if (!window.XLSX) return alert("Excelライブラリ未読込");
  writeSongSheet(idDescending(songs), "eroge_songs.xlsx");
};
function downloadJson(data, name) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const link = el("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const adminFormat = "gameSongPlayer.admin.v2";
const legacyAdminFormat = "gameSongPlayer.admin.v1";
const backupHelp = el(
  "p",
  "バックアップには下書き全曲、公式チャンネル、動画の照合結果と個別確認を含みます。APIキーは保存しません。",
);
$("data").append(backupHelp, div("reviewLinks", officialReview.manageButton()));
$("adminBackup").onclick = () => {
  try {
    if (storageBlocked || localStorage.getItem(storage) !== lastSaved)
      throw Error("下書きを確認できません。再読み込みしてください。");
    const review = officialReview.backup(songs);
    if (!songs.length && !review.channels.length) throw Error("バックアップするデータがありません。");
    downloadJson(
      { format: adminFormat, songs, officialReview: review },
      "game-song-player-admin-backup.json",
    );
    $("adminStatus").textContent =
      "下書き " +
      songs.length +
      "曲、公式チャンネル " +
      review.channels.length +
      "件と動画の確認結果を出力しました。";
  } catch (error) {
    $("adminStatus").textContent = error.message;
  }
};
$("adminRestore").onclick = () => $("adminFile").click();
$("adminFile").onchange = async () => {
  const file = $("adminFile").files[0];
  if (!file) return;
  $("adminFile").value = "";
  $("adminStatus").textContent = "";
  try {
    const data = JSON.parse(await file.text());
    const legacy = data?.format === legacyAdminFormat;
    if (!legacy && data?.format !== adminFormat)
      throw Error("管理画面で保存したバックアップを選んでください。");
    const rows = auditDraft(data.songs);
    const reviewState = legacy ? null : officialReview.readBackup(data.officialReview);
    if (!rows.length && !reviewState?.channels.size) throw Error("復元するデータがありません。");
    if (
      rows.some(
        (r) =>
          cols.some((field) => r[field] != null && !["string", "number"].includes(typeof r[field])) ||
          !norm(r.曲名) ||
          !norm(r.ゲーム名),
      )
    )
      throw Error("楽曲データの形式が正しくありません。");
    const ids = rows.filter(songId).map(key);
    if (new Set(ids).size !== ids.length) throw Error("曲IDと動画の組み合わせが重複しています。");
    if (
      !confirm(
        "現在の下書き " +
          songs.length +
          "曲をバックアップの " +
          rows.length +
          "曲（JSON出力対象外 " +
          rows.filter((r) => !isOfficial(r)).length +
          "曲を含む）で置き換えますか？\n" +
          (legacy
            ? "旧形式のため、現在の公式チャンネル登録は保持します。"
            : "公式チャンネルも " +
              reviewState.channels.size +
              "件に置き換え、動画の照合結果と個別確認を復元します。") +
          "\nこの操作は元に戻せません。",
      )
    )
      return;
    applyDraft(rows, rows.length + "曲を復元しました", undefined, reviewState);
    resetLibrary();
    $("adminStatus").textContent =
      rows.length +
      "曲を復元しました。" +
      (legacy
        ? "公式チャンネル登録は保持しました。"
        : "公式チャンネル " + reviewState.channels.size + "件と動画の確認結果を復元しました。");
  } catch (error) {
    $("adminStatus").textContent =
      error instanceof SyntaxError ? "JSONファイルを読み込めません。" : error.message;
  }
};
$("publish").onclick = () => {
  const eligible = songs.filter(isOfficial);
  if (eligible.some((r) => !songId(r)) || new Set(eligible.map(key)).size !== eligible.length)
    return alert("曲IDの空欄、または曲IDと動画の組み合わせの重複を解消してください");
  const ordered = idDescending(eligible);
  officialReview.review(ordered, () => {
    const published = ordered.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? ""])));
    downloadJson(published, "songs.json");
    notify(
      "公式曲 " + published.length + "曲を出力しました。公開には player/songs.json の更新が必要です。",
    );
  });
};
(() => {
  const d = $("auditDialog"),
    body = $("auditRows");
  let results = [],
    controller = null;
  const lastKey = "gameSongPlayer.audit.last";
  function last() {
    try {
      $("auditLast").textContent = localStorage.getItem(lastKey) || "未実施";
    } catch {}
  }
  function duration(s) {
    let m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(s || "");
    return m
      ? Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3] || 0) * 60 + Number(m[4] || 0)
      : null;
  }
  function assess(r, v, err) {
    let bad = [],
      warn = [],
      id = vid(r["動画URL"]),
      a = seconds(r["開始秒"]),
      b = seconds(r["終了秒"]);
    officialReview.record(id, v?.snippet);
    if (!id) bad.push("URL異常");
    else if (err) warn.push(err);
    else if (!v) bad.push("削除・非公開等（取得不可）");
    else {
      let c = v.contentDetails || {},
        s = v.status || {},
        g = c.regionRestriction || {},
        n = duration(c.duration);
      if (s.embeddable === false) bad.push("埋め込み禁止");
      if (s.privacyStatus === "private") bad.push("非公開");
      if (c.contentRating?.ytRating === "ytAgeRestricted") bad.push("年齢制限");
      if (g.blocked?.includes("JP") || (Array.isArray(g.allowed) && !g.allowed.includes("JP")))
        bad.push("日本で再生不可");
      if (n !== null && n > 0) {
        if (a !== null && a >= n) bad.push("開始秒が動画長以上");
        if (b !== null && b > n) bad.push("終了秒が動画長超過");
      }
      if (s.embeddable !== true && s.embeddable !== false) warn.push("埋め込み設定不明");
      if (v.snippet?.liveBroadcastContent && v.snippet.liveBroadcastContent !== "none")
        warn.push("ライブ・配信予定");
    }
    if (Number.isNaN(a) || Number.isNaN(b) || (b !== null && b <= (a ?? 0))) bad.push("区間指定異常");
    return {
      r,
      state: bad.length ? "再生不可" : warn.length ? "要確認" : "問題なし",
      reason: [...bad, ...warn].join(" / ") || "API上問題なし",
    };
  }
  // 管理画面のテンプレートにある旧見出しも、結果と同じ列定義にそろえる。
  const columns = [
    ["ブランド名", (x) => x.r.ブランド名 ?? ""],
    ["ゲーム名", (x) => x.r.ゲーム名],
    ["曲名", (x) => x.r.曲名],
    ["判定", (x) => x.state],
    ["理由", (x) => x.reason],
  ];
  const labels = el("tr");
  for (const [title] of columns) labels.append(el("th", title));
  body.closest("table").createTHead().replaceChildren(labels);
  const manage = officialReview.manageButton(() => paint(total));
  const summary = el("span");
  const tools = div("reviewBar", manage, summary);
  const heading = d.querySelector("h2");
  if (heading) heading.after(tools);
  else d.prepend(tools);
  function assessment(x) {
    const info = officialReview.inspect(x.r);
    const mismatch = info.warning;
    const state = mismatch && x.state === "問題なし" ? "要確認" : x.state;
    const reason = [x.reason, "公式区分 " + (x.r.公式区分 || "空欄"), info.problem].join(" / ");
    return { info, state, reason };
  }
  function paint(total) {
    let counts = { 問題なし: 0, 再生不可: 0, 要確認: 0 };
    const report = results.map((x) => ({ ...x, ...assessment(x) }));
    for (let x of report) counts[x.state]++;
    manage.disabled = !!controller;
    summary.textContent = "投稿元の照合　要確認 " + report.filter((x) => x.info.warning).length + "曲";
    $("auditProgress").max = Math.max(1, total);
    $("auditProgress").value = results.length;
    $("auditCount").textContent =
      `${results.length} / ${total}曲　問題なし ${counts["問題なし"]}　再生不可 ${counts["再生不可"]}　要確認 ${counts["要確認"]}`;
    body.replaceChildren();
    for (let x of report) {
      if (x.state === "問題なし" && !$("auditAll").checked) continue;
      let tr = el("tr");
      for (const [, value] of columns) tr.append(el("td", value(x)));
      const reason = tr.lastElementChild;
      if (x.info.id) {
        const detail = officialReview.channelInfo(x.r, x.info, () => paint(total));
        if (controller) detail.querySelectorAll("button").forEach((b) => (b.disabled = true));
        reason.append(detail);
      }
      body.append(tr);
    }
    $("auditExport").disabled = !results.length || !!controller;
  }
  let total = 0,
    checkedDraft;
  $("auditAll").onchange = () => paint(total);
  $("auditOpen").onclick = () => {
    last();
    if (checkedDraft !== songs) {
      results = [];
      total = 0;
      $("auditStatus").textContent = "チェックすると投稿チャンネルも照合します。";
    }
    paint(total);
    d.showModal();
  };
  d.onclose = () => {
    $("auditKey").value = "";
  };
  $("auditClose").onclick = () => d.close();
  d.addEventListener("cancel", (e) => {
    if (controller) e.preventDefault();
  });
  $("auditStop").onclick = () => controller?.abort();
  $("auditRun").onclick = async () => {
    if (controller) return;
    let api = $("auditKey").value.trim();
    if (!api) return alert("APIキーを入力してください");
    checkedDraft = songs;
    let snapshot = songs.map((r) => ({ ...r }));
    total = snapshot.length;
    results = [];
    controller = new AbortController();
    let signal = controller.signal;
    $("auditRun").disabled = true;
    $("auditClose").disabled = true;
    d.querySelector(".close").disabled = true;
    $("auditStop").disabled = false;
    $("auditStatus").textContent = "チェック中";
    paint(total);
    let groups = new Map();
    for (let r of snapshot) {
      let id = vid(r["動画URL"]);
      if (!id) results.push(assess(r, null));
      else {
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(r);
      }
    }
    let ids = [...groups.keys()];
    try {
      for (let i = 0; i < ids.length; i += 50) {
        if (signal.aborted) break;
        let batch = ids.slice(i, i + 50),
          data;
        try {
          data = await officialReview.fetchVideos(batch, api, signal, "status,contentDetails,snippet");
        } catch (e) {
          if (signal.aborted) break;
          for (let id of ids.slice(i))
            for (let r of groups.get(id)) results.push(assess(r, null, "API通信・取得エラー（未判定）"));
          $("auditStatus").textContent =
            "APIエラーで中断：" +
            (String(e.message).startsWith("API HTTP") ? e.message : "通信または応答異常");
          return;
        }
        let map = new Map(data.map((v) => [v.id, v]));
        for (let id of batch) for (let r of groups.get(id)) results.push(assess(r, map.get(id)));
        paint(total);
      }
      if (signal.aborted)
        $("auditStatus").textContent = "中止（未チェック " + (total - results.length) + "曲）";
      else {
        $("auditStatus").textContent = "完了（API判定は実再生を保証しません）";
        try {
          localStorage.setItem(lastKey, new Date().toLocaleString("ja-JP"));
        } catch {}
        last();
      }
    } finally {
      officialReview.sync(songs);
      controller = null;
      $("auditRun").disabled = false;
      $("auditClose").disabled = false;
      d.querySelector(".close").disabled = false;
      $("auditStop").disabled = true;
      paint(total);
    }
  };
  $("auditExport").onclick = () => {
    if (!window.XLSX) return alert("Excelライブラリ未読込");
    let w = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      w,
      XLSX.utils.aoa_to_sheet([
        [...cols, "判定", "理由", "投稿チャンネル", "チャンネルID"],
        ...results.map((x) => {
          const { info, state, reason } = assessment(x);
          return [
            ...cols.map((c) => x.r[c] ?? ""),
            state,
            reason,
            info.video?.name || "",
            info.channel || "",
          ];
        }),
      ]),
      "チェック結果",
    );
    XLSX.writeFile(w, "playability_check.xlsx");
  };
})();

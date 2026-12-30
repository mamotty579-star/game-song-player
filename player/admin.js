const storage = "erogeSongAdmin.v1";
const isOfficial = (r) => !localVideoId(r.動画URL) && String(r.公式区分 ?? "").trim() === "公式";
let storageBlocked = false;
let lastSaved = null;
function missingSongInfo(row) {
  return !norm(row.曲名);
}
function auditDraft(rows) {
  if (
    !Array.isArray(rows) ||
    rows.some((r) => !r || typeof r !== "object" || Array.isArray(r) || missingSongInfo(r))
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
  const raw = await response.json();
  const rows = checkVideos(auditDraft(raw).filter((r) => !localVideoId(r.動画URL)));
  rememberRefs(raw);
  return rows;
}
function statusMessage(message, warning = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", warning);
}
async function initAdmin() {
  try {
    lastSaved = localStorage.getItem(storage);
    const raw = decodeSongRows(lastSaved);
    const rows = auditDraft(raw);
    rememberRefs(raw);
    ({ rows: songs, raw: lastSaved } = migrateStored(storage, lastSaved, rows));
    if (
      songs.length ||
      raw.length ||
      localStorage.getItem(storage + ".videoConflicts") ||
      localStorage.getItem(storage + ".empty") === "true"
    ) {
      statusMessage("");
    } else {
      try {
        songs = await loadCatalog();
        statusMessage(
          songs.length
            ? "公開曲を表示中 ・ 編集は下書きに保存"
            : "曲を登録するか、Excelを読み込んでください",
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

}
function applyDraft(rows, message, replacements, reviewState) {
  if (storageBlocked) throw Error("下書きを保存できません。ブラウザの保存設定を確認してください");
  checkVideos(rows);
  const data = encodeSongRows(rows);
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
  return songs.filter((r) => source === "all" || (source === "public") === isOfficial(r));
}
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
          "曲で置き換えますか？ 対象外の下書き " +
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
  関係ブランド: "複数の場合は「 / 」で区切る",
  発売日: "例　2008/04/01 または 2008",
  タグ: "例　夏, 青春",
  楽曲区分: "OP・ED・挿入歌など",
  公式区分: "「公式」のみJSON出力対象",
  映像種別: "例　ムービー、静止画",
  開始秒: "先頭から",
  終了秒: "最後まで",
  動画URL: "YouTubeのURL、#00005、#Key/曲.mp3",
};
let editing = null;
function edit(r = null) {
  editing = r;
  $("editorTitle").textContent = r ? "曲情報を編集" : "曲を登録";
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
    ...creditColumns,
    "ブランド名",
    "ブランド名カナ",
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
    if (["曲名", "動画URL"].includes(name)) {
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
  if (r) audioArtwork.preview($("editor"), form.querySelector('[name="動画URL"]'));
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
    if (missingSongInfo(r)) throw Error("曲名を入力してください");
    if (!key(r))
      throw Error("YouTubeの動画URLまたは動画・音声ファイルのID（例　#00005、#Key/曲.mp3）を確認してください");
    const duplicate = songs.find((x) => x !== editing && key(x) === key(r));
    if (duplicate) throw Error(duplicateVideo + "（" + duplicate.曲名 + "）");
    r.発売日 = normalizeDate(r.発売日);
    const a = seconds(r.開始秒),
      b = seconds(r.終了秒);
    if (Number.isNaN(a) || Number.isNaN(b) || (b !== null && b <= (a ?? 0)))
      throw Error("再生区間を確認してください");
    applyDraft(
      editing ? songs.map((s) => (s === editing ? r : s)) : [r, ...songs],
      editing ? "曲情報を更新しました" : "1曲を登録しました",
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
installFullUpdate(async full => {
  $("fullImport").disabled = $("import").disabled = true;
  const ids = new Set();
  try {
    if (!window.XLSX) throw Error("Excelライブラリの読み込み失敗");
    let f = $("file").files[0];
    if (!f) throw Error("ファイルを選択してください");
    const active = () => $("importDialog").open && $("file").files[0] === f;
    $("importError").textContent = "";
    const sheet = await readSongSheet(f);
    if (!active()) return;
    $("import").setAttribute("aria-busy", "true");
    const mp3 = await prepareMp3Import(sheet, songs, active);
    if (!active()) return;
    const { rows: a, fieldsAt, dateAt, firstRow } = sheet;
    const draft = songs.map((r) => ({ ...r }));
    let added = 0,
      updated = 0,
      skipped = 0;
    const byVideo = new Map(draft.map((r) => [key(r), r]));
    let localVideoChanged = false;
    for (const [j, row] of a.entries()) {
      if (!row.some((x) => String(x ?? "").trim())) continue;
      const r = fieldsAt(row);
      const id = key(r);
      const old = byVideo.get(id);
      if (id) ids.add(id);
      if (full) keepPlaybackTimes(r, old);
      if (!r.動画URL) {
        skipped++;
        continue;
      }
      if (!id) throw Error(firstRow + j + "行目：動画URLが不正です");
      if (r["発売日"]) {
        try {
          r["発売日"] = dateAt(j, r["発売日"]);
        } catch (e) {
          throw Error(`${firstRow + j}行目：${e.message}`);
        }
      }
      mp3.fill(r, old);
      const merged = { ...old, ...r };
      if (full) {
        const start = seconds(merged.開始秒), end = seconds(merged.終了秒);
        if (Number.isNaN(start) || Number.isNaN(end) || (end !== null && end <= (start ?? 0)))
          throw Error((firstRow + j) + "行目の再生区間を確認してください。");
      }
      if (missingSongInfo(merged))
        throw Error(
          `${firstRow + j}行目：曲名が必要です。` +
            (localVideoId(r.動画URL)
              ? "MP3の場合はフォルダの読み取り許可、IDの重複、MP3タグの割り当てを確認してください。"
              : ""),
        );
      if (old) {
        if (Object.keys(merged).every((c) => String(merged[c] ?? "") === String(old[c] ?? ""))) continue;
        Object.assign(old, merged);
        updated++;
      } else {
        draft.push(merged);
        added++;
      }
      if (localVideoId(r.動画URL)) localVideoChanged = true;
    }
    checkVideos(draft);
    const blank = skipped;
    const pending = await videoAudit.preview(songs, draft);
    if (!pending || !active()) return;
    const previous = new Map();
    for (const x of pending) {
      if (x.include) continue;
      previous.set(x.r, x.old);
      skipped++;
      if (x.old) updated--;
      else added--;
    }
    let selectedRows = draft.map(r => previous.has(r) ? previous.get(r) : r).filter(Boolean);
    const selected = pending.filter(x => x.include);
    let deleted = 0;
    if (full) {
      const rows = await fullUpdateRows(songs, selectedRows, ids, added, updated, blank);
      if (!rows || !active()) return;
      deleted = selectedRows.length - rows.length;
      selectedRows = rows;
    }
    applyDraft(
      selectedRows,
      "追加 " + added + " ／ 更新 " + updated + " ／ 除外 " + skipped + (full ? " ／ 削除 " + deleted : "") + mp3.summary,
      undefined, selected.length ? officialReview.importState(selected) : undefined,
    );
    $("importDialog").close();
    resetLibrary();
    if (localVideoChanged) void mp3.rescan("曲を保存しました" + mp3.summary);
  } catch (e) {
    $("importError").textContent = e.message;
  } finally {
    $("import").removeAttribute("aria-busy");
    $("fullImport").disabled = $("import").disabled = false;
  }
});
$("export").onclick = () => {
  if (!window.XLSX) return alert("Excelライブラリ未読込");
  writeSongSheet(songs, "eroge_songs.xlsx");
};
function downloadJson(data, name) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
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
$("adminBackup").parentElement.before(backupHelp);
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
          songColumns.some((field) => r[field] != null && !["string", "number"].includes(typeof r[field])) ||
          missingSongInfo(r),
      )
    )
      throw Error("楽曲データの形式が正しくありません。");
    checkVideos(rows);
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
  try {
    checkVideos(eligible);
  } catch (error) {
    return alert(error.message);
  }
  officialReview.review(eligible, () => {
    const published = eligible.map((r) => Object.fromEntries(songColumns.map((c) => [c, r[c] ?? ""])));
    downloadJson(published, "songs.json");
    notify(
      "公式曲 " + published.length + "曲を出力しました。公開には player/songs.json の更新が必要です。",
    );
  });
};
const videoAudit = (() => {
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
      video: err ? undefined : officialReview.videoInfo(v?.snippet),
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
  const selected = new Set();
  const labels = el("tr");
  labels.append(el("th", "削除"));
  for (const [title] of columns) labels.append(el("th", title));
  body.closest("table").createTHead().replaceChildren(labels);
  const manage = officialReview.manageButton(() => paint(total));
  const summary = el("span");
  const tools = div("reviewBar", manage, summary);
  const heading = d.querySelector("h2");
  if (heading) heading.after(tools);
  else d.prepend(tools);
  const showChecked = el("input");
  showChecked.type = "checkbox";
  showChecked.id = "showChecked";
  const checkedLabel = el("label");
  checkedLabel.append(showChecked, " 確認済みも表示");
  $("auditAll").closest("label")?.after(checkedLabel);
  if (!checkedLabel.isConnected) $("auditAll").after(checkedLabel);
  showChecked.onchange = () => paint(total);
  // 確認済みは再生可否チェックの表示だけに使用。JSONの公開承認とは区別する。
  function assessment(x) {
    const info = officialReview.inspect(x.r, x.video);
    const mismatch = info.warning;
    const state = mismatch && x.state === "問題なし" ? "要確認" : x.state;
    const reason = [x.reason, "公式区分 " + (x.r.公式区分 || "空欄"), info.problem].join(" / ");
    const stamp = JSON.stringify([info.fingerprint, x.r.公式区分, x.r.開始秒, x.r.終了秒,
      info.registration?.brand, x.state, reason]);
    const confirmed = (x.confirmation === undefined ? officialReview.auditValue(info.id) : x.confirmation) === stamp;
    const checked = confirmed || (info.checked && x.state === "問題なし" && mismatch);
    return { info, state, reason, stamp, checked, confirmed };
  }
  function correctSong(x, previewRefresh) {
    const id = key(x.r);
    const dialog = modal("登録内容を確認");
    dialog.className = "reviewPanel";
    dialog.id = "auditCorrection";
    const type = el("select");
    const brand = el("input");
    const typeLabel = el("label", "この曲の公式区分");
    const brandLabel = el("label", "この曲のブランド名");
    for (const value of new Set(["", "公式", "非公式", x.r.公式区分 || ""])) {
      type.add(new Option(value || "空欄", value));
    }
    type.value = x.r.公式区分 || "";
    brand.value = x.r.ブランド名 || "";
    typeLabel.append(type);
    brandLabel.append(brand);
    const save = btn(previewRefresh ? "取込内容に反映" : "曲情報を保存", null);
    save.type = "submit";
    save.className = "primary";
    const error = div("error");
    const form = el("form");
    form.append(typeLabel, brandLabel, error, save);
    const info = x.info;
    const scope = info.registration.brand || "全ブランド";
    const channel = btn("チャンネル登録を編集", () => {
      dialog.close();
      officialReview.editChannel(info, previewRefresh || (() => paint(total)));
    });
    dialog.append(
      el("strong", [x.r.ゲーム名, x.r.曲名].filter(Boolean).join(" ／ ")),
      el("p", "投稿元　" + info.video.name + "　登録ブランド　" + scope),
      el("p", "「公式」に変更するとJSONの出力候補になります。非公式のまま残す場合は、一覧で「確認済みにする」を押してください。"),
      form, div("reviewFooter", channel, btn("閉じる", () => dialog.close())),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      try {
        if (previewRefresh) {
          Object.assign(x.r, { 公式区分: type.value, ブランド名: brand.value.trim() });
          dialog.close();
          previewRefresh();
          return;
        }
        const before = songs.find((r) => key(r) === id);
        if (!before || checkedDraft !== songs) throw Error("曲が更新されました。再チェックしてください。");
        const after = { ...before, 公式区分: type.value, ブランド名: brand.value.trim() };
        applyDraft(songs.map((r) => r === before ? after : r), "曲情報を更新しました");
        checkedDraft = songs;
        results.find((entry) => key(entry.r) === id).r = { ...after };
        selected.delete(id);
        dialog.close();
        paint(total);
        $("auditStatus").textContent = "曲情報を保存しました。元のExcelは変更されません。";
      } catch (e) {
        error.textContent = e.message;
      }
    };
  }
  const remove = btn("選択した曲を削除", () => {
    if (controller || !selected.size) return;
    if (checkedDraft !== songs) return alert("曲が更新されました。もう一度チェックしてください。");
    const targets = songs.filter((r) => selected.has(key(r)));
    if (targets.length !== selected.size)
      return alert("曲が更新されました。もう一度チェックしてください。");
    const names = targets.slice(0, 5).map((r) => "・" + r.曲名 + (r.ゲーム名 ? "（" + r.ゲーム名 + "）" : ""));
    if (targets.length > 5) names.push("ほか " + (targets.length - 5) + " 曲");
    if (
      !confirm(
        "下書きから " +
          targets.length +
          " 曲を削除しますか？\n" +
          names.join("\n") +
          "\n\n元のExcelや動画ファイルは削除されません。",
      )
    )
      return;
    try {
      const message = targets.length + " 曲を削除しました";
      applyDraft(
        songs.filter((r) => !selected.has(key(r))),
        message,
      );
      checkedDraft = songs;
      results = results.filter((x) => !selected.has(key(x.r)));
      total -= targets.length;
      selected.clear();
      $("auditStatus").textContent = message;
      $("auditRun").disabled = !songs.some(r => !localVideoId(r.動画URL));
      paint(total);
    } catch (e) {
      $("auditStatus").textContent = e.message;
    }
  });
  remove.type = "button";
  remove.id = "auditDelete";
  $("auditList").before(remove);
  function updateDelete() {
    remove.disabled = !!controller || !selected.size;
    remove.textContent = selected.size ? "選択した " + selected.size + " 曲を削除" : "選択した曲を削除";
  }
  function paint(total) {
    let counts = { 問題なし: 0, 再生不可: 0, 要確認: 0, 確認済み: 0 };
    const report = results.map((x) => ({ ...x, ...assessment(x) }));
    for (const x of report) counts[x.checked ? "確認済み" : x.state]++;
    manage.disabled = !!controller;
    summary.textContent = "投稿元の照合　要確認 " + report.filter((x) => !x.checked && x.info.warning).length + "曲";
    $("auditProgress").max = Math.max(1, total);
    $("auditProgress").value = results.length;
    $("auditCount").textContent =
      `${results.length} / ${total}曲　問題なし ${counts["問題なし"]}　再生不可 ${counts["再生不可"]}　要確認 ${counts["要確認"]}　確認済み ${counts["確認済み"]}`;
    body.replaceChildren();
    for (let x of report) {
      const id = key(x.r);
      if (x.checked ? !showChecked.checked : x.state === "問題なし" && !$("auditAll").checked) {
        selected.delete(id);
        continue;
      }
      let tr = el("tr");
      const box = el("input");
      box.type = "checkbox";
      box.disabled = !!controller;
      box.checked = selected.has(id);
      box.setAttribute("aria-label", x.r.曲名 + " を削除対象に選択");
      box.onchange = () => {
        if (box.checked) selected.add(id);
        else selected.delete(id);
        updateDelete();
      };
      const cell = el("td");
      const label = el("label");
      label.append(box, el("span", "削除"));
      cell.append(label);
      tr.append(cell);
      for (const [, value] of columns) tr.append(el("td", value(x)));
      const reason = tr.lastElementChild;
      if (x.time) reason.append(el("small", "　確認日時 " + new Date(x.time).toLocaleString("ja-JP")));
      if (x.info.id) {
        const detail = officialReview.channelInfo(x.r, x.info, () => paint(total), () => correctSong(x));
        if (x.checked) detail.append(el("strong", "確認済み"));
        if (x.confirmed || (!x.checked && x.state !== "問題なし" && !x.reason.includes("未判定"))) {
          detail.append(btn(x.confirmed ? "確認を取り消す" : "確認済みにする", () => {
            officialReview.markAudit(id, x.confirmed ? null : x.stamp);
            paint(total);
          }));
        }
        if (controller) detail.querySelectorAll("button").forEach((b) => (b.disabled = true));
        reason.append(detail);
      }
      body.append(tr);
    }
    updateDelete();
    $("auditExport").disabled = !results.length || !!controller;
  }
  let total = 0,
    checkedDraft;
  $("auditAll").onchange = () => paint(total);
  $("auditOpen").onclick = () => {
    last();
    $("auditRun").disabled = !songs.some((r) => !localVideoId(r.動画URL));
    if (checkedDraft !== songs) {
      checkedDraft = songs;
      const youtube = songs.filter(r => !localVideoId(r.動画URL));
      total = youtube.length;
      results = youtube.map(officialReview.cached).filter(Boolean);
      $("auditStatus").textContent = results.length
        ? "保存済みの判定を表示中。未チェック " + (total - results.length) + "曲。全曲チェックで最新の状態に更新できます。"
        :
        "YouTubeの投稿チャンネルも照合します。端末内の動画・音声は設定 → 動画・音声の「動画・音声フォルダ設定」で確認できます。";
    }
    paint(total);
    d.showModal();
  };
  d.onclose = () => {
    selected.clear();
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
    selected.clear();
    checkedDraft = songs;
    let snapshot = songs.filter((r) => !localVideoId(r.動画URL)).map((r) => ({ ...r }));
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
        for (let id of batch) for (let r of groups.get(id)) {
          const result = assess(r, map.get(id));
          officialReview.record(result);
          results.push(result);
        }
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
        [...songColumns, "判定", "理由", "投稿チャンネル", "チャンネルID"],
        ...results.map((x) => {
          const { info, state, reason } = assessment(x);
          return [
            ...songColumns.map((c) => x.r[c] ?? ""),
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
  function preview(before, draft) {
    const oldRows = new Map(before.map(r => [key(r), r]));
    const entries = [];
    for (const r of draft) {
      if (localVideoId(r.動画URL)) continue;
      const old = oldRows.get(key(r));
      const changes = () => old ? ["動画URL", "公式区分", "ブランド名"]
        .filter(field => (old[field] ?? "") !== (r[field] ?? ""))
        .map(field => field === "動画URL" ? "動画URL変更" :
          field + " " + (old[field] || "空欄") + " → " + (r[field] || "空欄")) : ["新規"];
      if (changes().length) entries.push({ r, old, include: true, changes });
    }
    if (!entries.length) return [];
    const dialog = modal("Excel入力 ｜ 動画チェック");
    dialog.id = "officialChanges";
    dialog.className = "reviewPanel";
    const api = createApiKeyInput("YouTube Data API");
    const apiLabel = el("label", "APIキー");
    apiLabel.append(api);
    const run = btn("一括チェック", check);
    run.id = "checkImport";
    const stop = btn("中止", () => request?.abort());
    const status = el("span", "APIキーを入力して一括チェックできます。未判定のまま取り込むこともできます。");
    status.setAttribute("role", "status");
    const summary = div("auditSummary");
    const count = el("span");
    const table = el("table");
    const head = table.createTHead().insertRow();
    for (const title of ["取込", ...columns.map(([title]) => title)]) head.append(el("th", title));
    const rows = table.createTBody();
    const list = div("importAuditList", table);
    const submit = btn("確認して取り込む", () => dialog.close("ok"));
    submit.className = "primary";
    const back = btn("戻る", () => dialog.close());
    const manage = officialReview.manageButton(draw);
    let request;
    function option(text) {
      const label = el("label");
      const box = el("input");
      box.type = "checkbox";
      box.onchange = draw;
      label.append(box, text);
      return label;
    }
    const all = option("問題なしも表示");
    const reviewed = option("確認済みも表示");
    dialog.append(
      el("p", "新規・変更のYouTube動画が対象です。チェックを外すと新規曲は除外し、登録済みの曲は変更しません。チャンネル登録は即時保存されます。"),
      div("reviewBar", apiLabel, run, stop, status),
      summary, div("reviewLinks", all, reviewed, manage), list,
      div("reviewFooter", back, count, submit)
    );
    function selection() {
      const n = entries.filter(x => x.include).length;
      count.textContent = "チェック対象のうち " + n + " / " + entries.length + "曲を取込";
    }
    function draw() {
      if (!dialog.open) return;
      const busy = !!request;
      api.disabled = run.disabled = submit.disabled = manage.disabled = busy;
      stop.disabled = !busy;
      const counts = { 未判定: 0, 問題なし: 0, 再生不可: 0, 要確認: 0, 確認済み: 0 };
      const fragment = document.createDocumentFragment();
      for (const x of entries) {
        const report = x.state ? assessment(x) : null;
        const state = report?.checked ? "確認済み" : report?.state || "未判定";
        counts[state]++;
        if ((state === "問題なし" && !all.firstChild.checked) ||
            (state === "確認済み" && !reviewed.firstChild.checked)) continue;
        const row = el("tr");
        const box = el("input");
        box.type = "checkbox";
        box.checked = x.include;
        box.setAttribute("aria-label", x.r.曲名 + " を取り込む");
        box.onchange = () => { x.include = box.checked; selection(); };
        const label = el("label");
        label.append(box, el("span", "取込"));
        const pick = el("td");
        pick.append(label);
        const song = el("td");
        const link = el("a", x.r.曲名);
        link.href = "https://www.youtube.com/watch?v=" + vid(x.r.動画URL);
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        song.append(link, el("small", x.changes().join(" ／ ")));
        const verdict = el("td", state);
        verdict.dataset.state = state;
        const reason = el("td", report?.reason || "公式区分 " + (x.r.公式区分 || "空欄"));
        if (report) {
          const detail = officialReview.channelInfo(x.r, report.info, draw, () =>
            correctSong({ ...x, info: report.info }, draw));
          if (report.confirmed || (!report.checked && report.state !== "問題なし")) {
            detail.append(btn(report.confirmed ? "確認を取り消す" : "確認済みにする", () => {
              x.confirmation = report.confirmed ? null : report.stamp;
              draw();
            }));
          }
          if (busy) detail.querySelectorAll("button").forEach(b => b.disabled = true);
          reason.append(detail);
        }
        row.append(pick, el("td", x.r.ブランド名 ?? ""), el("td", x.r.ゲーム名 ?? ""), song, verdict, reason);
        fragment.append(row);
      }
      if (!fragment.childNodes.length) {
        const empty = el("td", "表示対象はありません。上のチェックで非表示の曲も確認できます。");
        empty.colSpan = 6;
        const row = el("tr");
        row.append(empty);
        fragment.append(row);
      }
      rows.replaceChildren(fragment);
      summary.replaceChildren(...Object.entries(counts).map(([label, n]) => el("strong", label + " " + n)));
      selection();
    }
    async function check() {
      if (request) return;
      const apiKey = api.value.trim();
      if (!apiKey) {
        status.textContent = "APIキーを入力してください。";
        api.focus();
        return;
      }
      request = new AbortController();
      const { signal } = request;
      const groups = new Map();
      for (const x of entries) {
        const id = vid(x.r.動画URL);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(x);
        delete x.state;
        delete x.video;
      }
      const ids = [...groups.keys()];
      draw();
      try {
        for (let i = 0; i < ids.length; i += 50) {
          const batch = ids.slice(i, i + 50);
          status.textContent = "チェック中　" + i + " / " + ids.length;
          const data = await officialReview.fetchVideos(batch, apiKey, signal, "status,contentDetails,snippet");
          if (signal.aborted || !dialog.open) return;
          const map = new Map(data.map(v => [v.id, v]));
          for (const id of batch) for (const x of groups.get(id))
            Object.assign(x, assess(x.r, map.get(id)));
        }
        status.textContent = "完了（API判定は実際の再生を保証しません）";
      } catch (e) {
        status.textContent = signal.aborted ? "中止しました。" : "取得できませんでした。APIキーと通信状況を確認してください。";
      } finally {
        if (signal.aborted) status.textContent = "中止しました。";
        request = null;
        draw();
      }
    }
    draw();
    api.focus();
    return new Promise(resolve => {
      dialog.addEventListener("close", () => {
        request?.abort();
        api.value = "";
        resolve(dialog.returnValue === "ok" ? entries : null);
      }, { once: true });
    });
  }
  return { preview };
})();

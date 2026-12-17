const aliases = {
    ブランドカナ: "ブランド名カナ",
    ゲームタイトルカナ: "ゲーム名カナ",
    歌手カナ: "歌手名カナ",
    ブランド: "ブランド名",
    ゲームタイトル: "ゲーム名",
    歌手: "歌手名",
  },
  storage = "erogeSongAdmin.v1";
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
const isPrivate = (r) => String(r.公開 ?? "").trim() === "非公式";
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
  const response = await fetch("songs.json", { cache: "no-cache", signal: AbortSignal.timeout(12000) });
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
}
function applyDraft(rows, message) {
  if (storageBlocked) throw Error("下書きを保存できません。ブラウザの保存設定を確認してください");
  const data = JSON.stringify(rows);
  if (localStorage.getItem(storage) !== lastSaved)
    throw Error("別の画面で下書きが更新されました。再読み込みしてください。");
  try {
    localStorage.setItem(storage, data);
    lastSaved = data;
  } catch {
    throw Error("保存に失敗しました。ブラウザの空き容量をご確認ください");
  }
  try {
    localStorage.setItem(storage + ".empty", String(!rows.length));
  } catch {}
  const oldEntry = queue[queueCursor];
  const oldPosition = queueCursor;
  const oldQueue = queue;
  songs = rows;
  indexSongs();
  // 新しいレコードに置き換えたときも、曲IDでキューをつなぎ直す。
  for (const item of queue) {
    const nextSong = resolveKey(key(item.song));
    if (nextSong) {
      if (item.song.動画URL !== nextSong.動画URL) item.error = null;
      item.song = nextSong;
    }
  }
  queue = oldQueue.filter((item) => resolveKey(key(item.song)));
  if (oldEntry) {
    queueCursor = queue.indexOf(oldEntry);
    if (queueCursor < 0) {
      queueCursor = oldQueue.slice(0, oldPosition).filter((e) => queue.includes(e)).length - 1;
      if (current) current.detached = true;
    }
  }
  if (current) {
    const replacement = resolveKey(key(current.r));
    if (!replacement || ["動画URL", "開始秒", "終了秒"].some((c) => replacement[c] !== current.r[c])) {
      stop();
      current = null;
      queueCursor = -1;
      resumePoint = null;
    } else current.r = replacement;
  }
  if (resumePoint && !queue.includes(resumePoint.entry)) resumePoint = null;
  visited = new Set([...visited].filter((e) => queue.includes(e)));
  migratePlaylists();
  render();
  renderQueue();
  statusMessage("下書きを保存しました ・ " + message);
}
function adminPool(source) {
  return idDescending(songs.filter((r) => source === "all" || (source === "private") === isPrivate(r)));
}
function updateAdminControls() {
  const count = songs.filter(isPrivate).length;
  const select = $("visibility");
  select.options[0].textContent = "全区分 " + songs.length;
  select.options[1].textContent = "公開対象 " + (songs.length - count);
  select.options[2].textContent = "非公式 " + count;
  select.value = filters.source;
  $("auditOpen").disabled = !songs.length;
  $("export").disabled = !songs.length;
  $("publish").disabled = !songs.length;
}
$("visibility").onchange = () => {
  filters.source = $("visibility").value;
  showMobileQueue(false);
  refresh();
};
function addAdminActions(dialog, r) {
  dialog.append(
    action(favorites.has(key(r)) ? "お気に入りから解除" : "お気に入りに追加", () => {
      dialog.close();
      toggleFavorite(r);
    }),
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
function decorateAdminRow(row, r) {
  const title = row.querySelector(".songTitle");
  if (isPrivate(r)) {
    const flag = el("small", "非公式");
    flag.className = "private";
    title.prepend(flag);
  }
  const pencil = ib("edit", r.曲名 + " を編集", () => edit(r));
  pencil.className = "editSong";
  row.insertBefore(pencil, row.lastElementChild);
}
$("help").onclick = () => $("guide").showModal();
$("loadpublic").onclick = async () => {
  const b = $("loadpublic");
  b.disabled = true;
  try {
    const published = await loadCatalog();
    if (!published.length) throw Error("読み込める公開曲がありません");
    const kept = songs.filter(isPrivate);
    const ids = new Set(kept.map(songId));
    const next = published.filter((r) => !ids.has(songId(r)));
    if (
      songs.length &&
      !confirm(
        "下書きの公開対象曲を公開データ " +
          next.length +
          "曲で置き換えますか？ 非公式曲 " +
          kept.length +
          "曲は保持します。",
      )
    )
      return;
    applyDraft([...next, ...kept], next.length + "曲を読み込みました");
    $("reset").click();
  } catch (e) {
    statusMessage(e.message, true);
  } finally {
    b.disabled = false;
  }
};
const hints = {
  発売日: "例　2008/04/01 または 2008",
  タグ: "例　夏, 青春",
  楽曲区分: "OP・ED・挿入歌など",
  開始秒: "先頭から",
  終了秒: "最後まで",
  動画URL: "https://youtu.be/…",
  曲ID: "重複しないID",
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
    "曲ID",
    "ゲーム名",
    "歌手名",
    "ブランド名",
    "発売日",
    "楽曲区分",
    "タグ",
    "動画URL",
    "開始秒",
    "終了秒",
    "公開",
  ];
  const readings = el("details");
  readings.append(el("summary", "読み仮名（カナ）"));
  const kanaFields = div("fields");
  readings.append(kanaFields);
  for (const name of [...order, ...cols.filter((c) => c.endsWith("カナ"))]) {
    const label = el("label", name === "公開" ? "公開区分" : name);
    const input = el(name === "公開" ? "select" : "input");
    input.name = name;
    if (name === "公開") {
      input.add(new Option("公開対象", ""));
      input.add(new Option("非公式（公開用JSONから除外）", "非公式"));
    }
    if (name === "公開" || name === "動画URL") label.className = "full";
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
    if (name.endsWith("カナ")) kanaFields.append(label);
    else form.append(label);
  }
  form.append(readings);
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
    if (songs.some((x) => x !== editing && songId(x) === songId(r)))
      throw Error("同じ曲IDが登録されています");
    r.発売日 = normalizeDate(r.発売日);
    if (r.動画URL && !vid(r.動画URL)) throw Error("YouTubeの動画URLを確認してください");
    const a = seconds(r.開始秒),
      b = seconds(r.終了秒);
    if (Number.isNaN(a) || Number.isNaN(b) || (b !== null && b <= (a ?? 0)))
      throw Error("再生区間を確認してください");
    applyDraft(
      editing ? songs.map((s) => (s === editing ? r : s)) : [r, ...songs],
      editing ? "曲情報を更新しました" : "1曲を追加しました",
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
async function readWorkbook(file) {
  const buffer = await file.arrayBuffer();
  if (!/\.csv$/i.test(file.name)) return XLSX.read(buffer, { type: "array" });
  let csv;
  try {
    csv = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    csv = new TextDecoder("shift_jis", { fatal: true }).decode(buffer);
  }
  return XLSX.read(csv, { type: "string", raw: true });
}
$("import").onclick = async () => {
  $("import").disabled = true;
  try {
    if (!window.XLSX) throw Error("Excelライブラリの読み込み失敗");
    let f = $("file").files[0];
    if (!f) throw Error("ファイルを選択してください");
    let w = await readWorkbook(f),
      a = XLSX.utils.sheet_to_json(w.Sheets[w.SheetNames[0]], { header: 1, defval: "", raw: false });
    let sheet = w.Sheets[w.SheetNames[0]],
      first = XLSX.utils.decode_range(sheet["!ref"] || "A1").s;
    let headers = (a.shift() || []).map((x) => aliases[String(x).trim()] || String(x).trim());
    if (!headers.includes("曲ID")) throw Error("曲IDの見出しが必要です");
    let draft = songs.map((r) => ({ ...r })),
      seen = new Set(),
      added = 0,
      updated = 0,
      skipped = 0,
      deleted = 0;
    const excluded = new Set();
    for (const [j, row] of a.entries()) {
      const flag = String(row[headers.indexOf("公開")] ?? "").trim();
      if (!flag || flag === "非公式") continue;
      const id = String(row[headers.indexOf("曲ID")] ?? "").trim();
      if (!id) throw Error(`${j + 2}行目：公開除外には曲IDが必要です`);
      excluded.add(id);
    }
    draft = draft.filter((r) => {
      if (excluded.has(songId(r))) {
        deleted++;
        return false;
      }
      return true;
    });
    for (let [j, row] of a.entries()) {
      if (!row.some((x) => String(x ?? "").trim())) continue;
      let r = {};
      headers.forEach((c, i) => {
        if (cols.includes(c)) r[c] = String(row[i] ?? "").trim();
      });
      if (excluded.has(songId(r)) || !r["動画URL"]) {
        skipped++;
        continue;
      }
      if (r["発売日"]) {
        try {
          let cell =
            sheet[
              XLSX.utils.encode_cell({ r: first.r + j + 1, c: first.c + headers.indexOf("発売日") })
            ];
          r["発売日"] = normalizeDate(
            cell?.t === "n" && !/^[1-9]\d{3}$/.test(String(r["発売日"])) ? cell.v : r["発売日"],
            !!w.Workbook?.WBProps?.date1904,
          );
        } catch (e) {
          throw Error(`${j + 2}行目：${e.message}`);
        }
      }
      let id = songId(r);
      if (!id) throw Error(`${j + 2}行目：曲IDが空欄です`);
      if (seen.has(id)) throw Error(`${j + 2}行目：曲ID重複 ${id}`);
      seen.add(id);
      let matches = draft.filter((x) => songId(x) === id);
      if (matches.length > 1) throw Error("既存曲ID重複 " + id);
      let old = matches[0];
      if (!old && r["ゲーム名"] && r["曲名"]) {
        let legacy = draft.filter((x) => !songId(x) && legacyKey(x) === legacyKey(r));
        if (legacy.length > 1) throw Error("旧データの照合が曖昧です：" + id);
        old = legacy[0];
      }
      let merged = { ...old, ...Object.fromEntries(Object.entries(r).filter(([c, v]) => v !== "")) };
      if (headers.includes("公開"))
        merged["公開"] = String(row[headers.indexOf("公開")] ?? "").trim() === "非公式" ? "非公式" : "";
      if (!merged["ゲーム名"] || !merged["曲名"] || (merged["動画URL"] && !vid(merged["動画URL"])))
        throw Error(`${j + 2}行目：曲情報またはURLが不正です`);
      if (old) {
        Object.assign(old, merged);
        updated++;
      } else {
        draft.push(merged);
        added++;
      }
    }
    if (
      deleted &&
      !confirm("公開列の指定により下書きから " + deleted + " 曲を削除します。続行しますか？")
    )
      return;
    applyDraft(
      draft,
      "追加 " + added + " ／ 更新 " + updated + " ／ 除外 " + skipped + " ／ 削除 " + deleted,
    );
    $("importDialog").close();
    $("reset").click();
  } catch (e) {
    $("importError").textContent = e.message;
  } finally {
    $("import").disabled = false;
  }
};
$("export").onclick = () => {
  if (!window.XLSX) return alert("Excelライブラリ未読込");
  let w = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    w,
    XLSX.utils.aoa_to_sheet([
      [...cols, "公開"],
      ...idDescending(songs).map((r) => [...cols.map((c) => r[c] ?? ""), r["公開"] ?? ""]),
    ]),
    "楽曲",
  );
  XLSX.writeFile(w, "eroge_songs.xlsx");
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
const adminFormat = "gameSongPlayer.admin.v1";
$("adminBackup").onclick = () => {
  if (!songs.length) {
    $("adminStatus").textContent = "バックアップする曲がありません。";
    return;
  }
  downloadJson({ format: adminFormat, songs }, "game-song-player-admin-backup.json");
  $("adminStatus").textContent = songs.length + "曲の下書きを出力しました。";
};
$("adminRestore").onclick = () => $("adminFile").click();
$("adminFile").onchange = async () => {
  const file = $("adminFile").files[0];
  if (!file) return;
  $("adminFile").value = "";
  $("adminStatus").textContent = "";
  try {
    const data = JSON.parse(await file.text());
    if (data?.format !== adminFormat) throw Error("管理画面で保存したバックアップを選んでください。");
    const rows = auditDraft(data.songs);
    if (!rows.length) throw Error("復元する曲がありません。");
    const fields = [...cols, "公開"];
    if (
      rows.some(
        (r) =>
          fields.some((field) => r[field] != null && !["string", "number"].includes(typeof r[field])) ||
          !norm(r.曲名) ||
          !norm(r.ゲーム名),
      )
    )
      throw Error("楽曲データの形式が正しくありません。");
    const ids = rows.map(songId).filter(Boolean);
    if (new Set(ids).size !== ids.length) throw Error("曲IDが重複しています。");
    if (
      !confirm(
        "現在の下書き " +
          songs.length +
          "曲をバックアップの " +
          rows.length +
          "曲（非公式 " +
          rows.filter(isPrivate).length +
          "曲を含む）で置き換えますか？ この操作は元に戻せません。",
      )
    )
      return;
    applyDraft(rows, rows.length + "曲を復元しました");
    $("reset").click();
    $("adminStatus").textContent = rows.length + "曲を復元しました。";
  } catch (error) {
    $("adminStatus").textContent =
      error instanceof SyntaxError ? "JSONファイルを読み込めません。" : error.message;
  }
};
$("publish").onclick = () => {
  if (songs.some((r) => !songId(r)) || new Set(songs.map(songId)).size !== songs.length)
    return alert("曲IDの空欄・重複を解消してください");
  migratePlaylists();
  const published = idDescending(songs.filter((r) => !isPrivate(r))).map((r) =>
    Object.fromEntries(cols.map((c) => [c, r[c] ?? ""])),
  );
  downloadJson(published, "songs.json");
  notify("公開用JSONを出力します。公開には player/songs.json の更新が必要です。");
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
  function paint(total) {
    let counts = { 問題なし: 0, 再生不可: 0, 要確認: 0 };
    for (let x of results) counts[x.state]++;
    $("auditProgress").max = Math.max(1, total);
    $("auditProgress").value = results.length;
    $("auditCount").textContent =
      `${results.length} / ${total}曲　問題なし ${counts["問題なし"]}　再生不可 ${counts["再生不可"]}　要確認 ${counts["要確認"]}`;
    body.replaceChildren();
    for (let x of results) {
      if (x.state === "問題なし" && !$("auditAll").checked) continue;
      let tr = el("tr");
      for (let t of [songId(x.r), x.r["ゲーム名"], x.r["曲名"], x.state, x.reason])
        tr.append(el("td", t));
      let td = el("td");
      let live = () =>
        songs.find((r) => (songId(x.r) ? songId(r) === songId(x.r) : legacyKey(r) === legacyKey(x.r)));
      td.append(
        btn("再生", () => {
          let r = live();
          if (!r) return alert("曲が見つかりません");
          d.close();
          queueCursor = -1;
          play(r);
          renderQueue();
        }),
        btn("編集", () => {
          let r = live();
          if (!r) return alert("曲が見つかりません");
          d.close();
          edit(r);
        }),
      );
      tr.append(td);
      body.append(tr);
    }
    $("auditExport").disabled = !results.length || !!controller;
  }
  let total = 0;
  $("auditAll").onchange = () => paint(total);
  $("auditOpen").onclick = () => {
    last();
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
          let u = new URL("https://www.googleapis.com/youtube/v3/videos");
          u.search = new URLSearchParams({
            part: "status,contentDetails,snippet",
            id: batch.join(","),
            key: api,
          });
          let res = await fetch(u, { signal, cache: "no-store" });
          if (!res.ok) throw Error("API HTTP " + res.status);
          data = await res.json();
          if (!Array.isArray(data.items)) throw Error("API応答異常");
        } catch (e) {
          if (signal.aborted) break;
          for (let id of ids.slice(i))
            for (let r of groups.get(id)) results.push(assess(r, null, "API通信・取得エラー（未判定）"));
          $("auditStatus").textContent =
            "APIエラーで中断：" +
            (String(e.message).startsWith("API HTTP") ? e.message : "通信または応答異常");
          return;
        }
        let map = new Map(data.items.map((v) => [v.id, v]));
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
        [...cols, "判定", "理由"],
        ...results.map((x) => [...cols.map((c) => x.r[c] ?? ""), x.state, x.reason]),
      ]),
      "チェック結果",
    );
    XLSX.writeFile(w, "playability_check.xlsx");
  };
})();

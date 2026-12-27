// 公開・管理で共用する、このブラウザ専用の索引。ファイルの中身は保存しない。
const localMedia = (() => {
  const audioFile = /\.(?:mp3|m4a|flac)$/i;
  const imageFile = /\.(?:jpe?g|png|webp|gif|bmp|avif)$/i;
  const mp3 = (name) => /\.mp3$/i.test(name);
  const guide = "表示設定の「動画・音声フォルダ設定」";
  const supported = () => typeof window.showDirectoryPicker === "function";
  const permission = guide + "でフォルダの読み取りを許可してください。";
  const unsupported = "フォルダの読み取りにはパソコン版ChromeまたはEdgeをご利用ください。";
  // 旧版のフォルダ設定と索引を引き継ぐため、ブラウザの保存名と選択ダイアログのIDは維持する。
  // 設定（空キー）とIDごとの相対パスを同じトランザクションで読み書きする。
  async function access(mode, run) {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("gameSongPlayer.mp4", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("files");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("files", mode);
        tx.onabort = () => reject(tx.error || Error("索引の更新を中止しました。"));
        try {
          const result = run(tx.objectStore("files"));
          tx.oncomplete = () => resolve(result?.());
        } catch (error) {
          tx.abort();
          reject(error);
        }
      });
    } finally {
      db.close();
    }
  }
  // 再生と同じ索引・変換版設定から判定。描画や並べ替えのたびにはファイルを開かない。
  let formats = new Map();
  let channel;
  function setFormats(entries) {
    const converted = read("preferConverted", true);
    const next = new Map();
    for (const { id, paths, original } of entries) {
      if (!id) continue;
      if (paths.length !== 1) {
        next.set(id, "ID重複");
        continue;
      }
      const path = original && !converted ? original : paths[0];
      next.set(id, path.slice(path.lastIndexOf(".") + 1).toUpperCase());
    }
    formats = next;
    if (initialized) render();
  }
  async function loadFormats() {
    try {
      const entries = await readIndex();
      setFormats(entries);
    } catch {
      // 保存領域を利用できないブラウザでもYouTube曲は表示する。
    }
  }
  try {
    if ("BroadcastChannel" in window) {
      channel = new BroadcastChannel("gameSongPlayer.mediaIndex");
      channel.onmessage = loadFormats;
    }
  } catch {
    // タブ間の通知が使えない環境では、この画面内の再検索だけで更新する。
  }
  window.addEventListener("storage", (e) => {
    if (e.key === "gameSongPlayer.preferConverted") loadFormats();
  });
  async function save({ meta, files, images, originals, lyrics, companions } = {}) {
    const entries = [];
    await access("readwrite", (store) => {
      store.clear();
      if (!meta) return;
      store.put(meta, "");
      for (const [id, paths] of files) {
        const row = { id, paths, original: originals?.get(id) };
        if (paths.length === 1) {
          const split = paths[0].lastIndexOf("/") + 1;
          const folder = paths[0].slice(0, split);
          const stem = (row.original || paths[0]).slice(split).replace(/\.[^.]+$/, "");
          // 同じフォルダに複数ある場合は同名、IDのみ、その他の同一ID画像の順。
          const rank = (name) => {
            const base = name.slice(0, name.lastIndexOf("."));
            return base === stem ? 0 : base === id ? 1 : 2;
          };
          const byName = (a, b) => rank(a) - rank(b) || a.localeCompare(b, "ja");
          if (audioFile.test(paths[0]) || /\.(?:mp4|webm)$/i.test(paths[0])) row.images = (images.get(folder + id) || []).sort(byName);
          const same = companions.get(folder + stem) || [];
          if (mp3(paths[0])) row.images = [...new Set([...same.filter((name) => imageFile.test(name)), ...row.images])];
          const candidates = [...new Set([...(lyrics.get(folder + id) || []),
            ...(mp3(paths[0]) ? same.filter((name) => !imageFile.test(name)) : [])])];
          if (candidates.length) {
            const priority = (name) => ({ lrc: 0, vtt: 1, txt: 2 })[name.slice(-3).toLowerCase()];
            row.lyrics = candidates.sort((a, b) => priority(a) - priority(b) || byName(a, b));
          }
        }
        entries.push(row);
        store.put(row, id);
      }
    });
    setFormats(entries);
    channel?.postMessage("changed");
  }
  function readIndex() {
    return access("readonly", (store) => {
      const request = store.getAll();
      return () => request.result;
    });
  }
  async function source(id) {
    if (!supported()) throw Error(unsupported);
    const [meta, row] = await access("readonly", (store) => {
      const folder = store.get("");
      const entry = store.get(id);
      return () => [folder.result, entry.result];
    });
    if (!meta) throw Error(guide + "でフォルダを選択してください。");
    if (!row) throw Error(id + " が未検出です。" + guide + "で再検索してください。");
    if (row.paths.length !== 1) throw Error(id + " が重複しています。整理後に再検索してください。");
    let dir = meta.root;
    if ((await dir.queryPermission()) !== "granted") throw Error(permission);
    // 再生時は保存済みの1パスだけを開き、フォルダを列挙しない。
    const selected = row.original && !read("preferConverted", true) ? row.original : row.paths[0];
    const parts = selected.split("/");
    const name = parts.pop();
    try {
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
      const handle = await dir.getFileHandle(name);
      return {
        file: await handle.getFile(),
        audioOnly: audioFile.test(name),
        dir,
        images: row.images || [],
        imageRevision: row.images?.length ? meta.scanned : 0,
        lyrics: row.lyrics || [],
      };
    } catch (e) {
      if (e.name === "NotAllowedError") throw Error(permission);
      throw Error(id + " を開けません。" + guide + "で再検索してください。");
    }
  }
  // 公開・管理の別タブからの再検索とフォルダ変更が互いに上書きしないよう直列化する。
  function withIndexLock(job) {
    return navigator.locks ? navigator.locks.request("gameSongPlayer.mp4", job) : job();
  }
  async function collect(root, dialog, status, lookup) {
    if ((dialog && !dialog.open) || (lookup && !lookup.active())) return;
    const pending = [[root, ""]];
    const files = new Map();
    const images = new Map();
    const lyrics = new Map(), companions = new Map();
    const copies = [],
      originals = new Map();
    let count = 0;
    while (pending.length) {
      const [dir, prefix] = pending.pop();
      for await (const [name, handle] of dir.entries()) {
        if ((dialog && !dialog.open) || (lookup && !lookup.active())) return;
        if (name.startsWith(".")) continue;
        if (handle.kind === "directory") {
          pending.push([handle, prefix + name + "/"]);
          continue;
        }
        const converted = name.match(/^(#\d+)_(.*)\(変換済み\)\.mp4$/i);
        if (converted) {
          copies.push({
            id: converted[1],
            path: prefix + name,
            stem: prefix + converted[1] + "-" + converted[2],
          });
          continue;
        }
        const picture = imageFile.test(name);
        if (picture || /\.(?:lrc|vtt|txt)$/i.test(name)) {
          const stem = prefix + name.slice(0, name.lastIndexOf("."));
          if (!companions.has(stem)) companions.set(stem, []);
          companions.get(stem).push(name);
          const match = name.match(/^(#\d+)(?:-.*)?\.[^.]+$/);
          if (match) {
            const map = picture ? images : lyrics;
            const key = prefix + match[1];
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(name);
          }
          continue;
        }
        const path = prefix + name;
        const old = (audioFile.test(name) || /\.(?:mp4|webm)$/i.test(name)) && name.match(/^(#\d+)-/)?.[1];
        const ids = new Set([old, mp3(name) && localVideoId("#" + path)].filter(Boolean));
        if (!ids.size) continue;
        for (const id of ids) {
          if (!files.has(id)) files.set(id, []);
          files.get(id).push(path);
          if (lookup?.ids.has(id) && mp3(name)) lookup.handles.set(id, handle);
        }
        count++;
      }
      if (status) status.textContent = "検索中… " + count + " ファイル";
    }
    if ((dialog && !dialog.open) || (lookup && !lookup.active())) return;
    // 元動画と同じフォルダ・同じ名前の変換版だけを組にする。別の曲とのID衝突は残す。
    for (const { id, path, stem } of copies) {
      const paths = files.get(id) || [];
      const index = paths.findIndex(
        (p) => /\.(?:mp4|webm)$/i.test(p) && p.slice(0, p.lastIndexOf(".")) === stem,
      );
      if (index >= 0) {
        originals.set(id, paths[index]);
        paths[index] = path;
      } else {
        paths.push(path);
        count++;
      }
      files.set(id, paths);
    }
    return { meta: { root, count, scanned: Date.now() }, files, images, originals, lyrics, companions };
  }
  async function scan(root, dialog, status) {
    const index = await collect(root, dialog, status);
    if (!index) return;
    await save(index);
    return index.meta.count;
  }

  function savedFolder() {
    return access("readonly", (store) => {
      const request = store.get("");
      return () => request.result;
    });
  }

  // 追加直後や移動後のMP3も検索。確定するまでは既存の索引を変更しない。
  async function tagsForImport(ids, active, mapping) {
    const tags = new Map();
    if (!ids.size || !supported()) return { tags };
    try {
      return await withIndexLock(async () => {
        const saved = await savedFolder();
        if (!saved || (await saved.root.queryPermission()) !== "granted") return { tags };
        const handles = new Map();
        const index = await collect(saved.root, null, null, { ids, handles, active });
        if (!index) return { tags };
        for (const [id, handle] of handles) {
          if (!active()) return { tags };
          if (index.files.get(id).length !== 1) continue;
          try {
            const file = await handle.getFile();
            tags.set(id, await audioArtwork.mp3Tags(file, mapping));
          } catch {
            // 他の曲とExcelの内容はそのまま取り込む。
          }
        }
        return { tags, index, previous: saved.scanned };
      });
    } catch {
      return { tags };
    }
  }

  // 楽曲の保存が成功した後だけ実行する。検索失敗時も登録曲と前回の索引は保持する。
  async function rescanAfterImport(saved = "曲を保存しました", prepared) {
    const report = (message) => notify(saved + "　" + message);
    if (!supported()) return report(unsupported);
    report("動画・音声を再検索中…");
    try {
      await withIndexLock(async () => {
        const meta = await savedFolder();
        if (!meta) return report(guide + "でフォルダを選択してください。");
        if ((await meta.root.queryPermission()) !== "granted")
          return report(guide + "で「再検索」を押し、読み取りを許可してください。");
        let count;
        const index = prepared?.index;
        if (index && prepared.previous === meta.scanned && (await meta.root.isSameEntry(index.meta.root))) {
          await save(index);
          count = index.meta.count;
        } else count = await scan(meta.root);
        report("動画・音声の再検索が完了しました（" + count + "ファイル）");
      });
    } catch {
      report("動画・音声の再検索に失敗しました。" + guide + "で保存先と読み取り許可を確認してください。");
    }
  }
  function summarize(files) {
    const tracks = new Map();
    for (const song of songs) {
      const id = localVideoId(song.動画URL);
      if (id) tracks.set(id, song);
    }
    // 旧番号と相対パスの両方から検索できるが、一覧には同じファイルを二重に出さない。
    const shown = new Map();
    for (const [id, paths] of files) {
      const visible = paths.filter((path) => {
        if (!mp3(path)) return true;
        const old = path.split("/").pop().match(/^(#\d+)-/)?.[1];
        if (!old) return true;
        const preferred = tracks.has(old) && !tracks.has("#" + path) ? old : "#" + path;
        return id === preferred || tracks.has(id);
      });
      if (visible.length) shown.set(id, visible);
    }
    files = shown;
    const ids = new Set([...tracks.keys(), ...files.keys()]);
    const rows = [];
    let missing = 0,
      duplicate = 0,
      unused = 0;
    for (const id of [...ids].sort()) {
      const paths = files.get(id) || [];
      const song = tracks.get(id);
      if (!paths.length) missing++;
      if (paths.length > 1) duplicate++;
      if (!song) unused++;
      const state = !paths.length ? "未検出" : paths.length > 1 ? "ID重複" : song ? "一致" : "未登録";
      for (const path of paths.length ? paths : [""]) {
        rows.push({ id, state, path, song });
      }
    }
    return { rows, registered: tracks.size, missing, duplicate, unused };
  }
  async function exportIndex(rows) {
    if (!management) await loadExcel();
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["動画URL", "判定", "曲名", "ゲーム名", "相対パス"],
      ...rows.map(({ id, state, song, path }) => [id, state, song?.曲名 || "", song?.ゲーム名 || "", path]),
    ]);
    sheet["!cols"] = [16, 14, 34, 34, 65].map((wch) => ({ wch }));
    sheet["!autofilter"] = { ref: sheet["!ref"] };
    XLSX.utils.book_append_sheet(book, sheet, "動画・音声検索結果");
    XLSX.writeFile(book, "media-index.xlsx");
  }
  function titleFromPath(path) {
    const stem = path.split("/").pop().replace(/\.mp3$/i, "").trim();
    return stem.replace(/^#\d+-/, "").trim() || stem || path;
  }
  // 保存済みの索引だけを使う。同一フォルダを曲ごとに開き直さない。
  async function readMp3Batch(root, items, mapping, active, progress, transform) {
    const folders = new Map([["", Promise.resolve(root)]]);
    async function directory(path) {
      if (!folders.has(path)) {
        const slash = path.lastIndexOf("/");
        const parent = slash < 0 ? "" : path.slice(0, slash);
        folders.set(path, directory(parent).then((d) => d.getDirectoryHandle(path.slice(slash + 1))));
      }
      return folders.get(path);
    }
    const results = new Array(items.length);
    let cursor = 0, done = 0, failed = 0, firstError = "";
    // 読み込みは最大4件。結果は完了順にせず、検索結果の順に並べる。
    async function worker() {
      while (active() && cursor < items.length) {
        const index = cursor++;
        const { path } = items[index];
        const slash = path.lastIndexOf("/");
        try {
          const dir = await directory(slash < 0 ? "" : path.slice(0, slash));
          const handle = await dir.getFileHandle(path.slice(slash + 1));
          const file = await handle.getFile();
          if (!active()) return;
          const tags = await audioArtwork.mp3Tags(file, mapping);
          results[index] = transform(items[index], tags);
        } catch (e) {
          failed++;
          const reason = {
            NotFoundError: "ファイルが見つかりません",
            NotAllowedError: "読み取り許可が必要です",
            NotReadableError: "ファイルを読み取れません",
          };
          firstError ||= path + "（" + (reason[e.name] || e.message) + "）";
        }
        done++;
        if (active() && (done === items.length || done % 10 === 0)) progress(done);
      }
    }
    await Promise.all(Array.from({ length: Math.min(items.length, 4) }, worker));
    return { results: results.filter(Boolean), failed, firstError };
  }
  async function importMp3(root, items, active, progress) {
    let fallback = 0;
    const { results, failed, firstError } = await readMp3Batch(
      root, items, mediaTools.currentMapping(), active, progress, ({ id, path }, tags) => {
        if (!tags.曲名?.trim()) {
          tags.曲名 = titleFromPath(path);
          fallback++;
        }
        return validatePersonal({ ...tags, 動画URL: id });
      },
    );
    return { additions: results, fallback, failed, firstError };
  }
  function tagUpdate(items, meta, authorize, refresh) {
    const library = songs;
    const mapping = mediaTools.currentMapping();
    const d = modal("登録済みMP3のタグ情報を更新");
    d.className = "tagUpdate";
    d.append(el("p", "対象 " + items.length + "曲　" +
      (management ? "管理画面の下書き" : "このブラウザの個人追加曲") +
      "を更新します。タグのない項目とMP3ファイル自体は変更しません。"));
    if (!Object.keys(mapping).length) {
      d.append(el("p", "表示設定の「MP3タグの割り当て」で項目を選択してください。"));
      return;
    }
    const mode = el("select");
    mode.setAttribute("aria-label", "更新方法");
    mode.add(new Option("空欄だけ補完", "empty"));
    mode.add(new Option("指定した項目だけ上書き", "selected"));
    mode.add(new Option("割り当て済みの全項目を上書き", "all"));
    const fields = div("tagFields");
    const boxes = new Map();
    for (const [name, code] of Object.entries(mapping)) {
      const label = el("label");
      const input = el("input");
      input.type = "checkbox";
      input.value = name;
      input.checked = name === "楽曲区分";
      label.append(input, el("span", name), el("small", code));
      fields.append(label);
      boxes.set(name, input);
    }
    let changes, busy = false;
    const note = el("p");
    note.setAttribute("role", "status");
    const examples = div("tagPreview");
    const meter = el("progress");
    meter.max = items.length;
    meter.setAttribute("aria-label", "タグの確認進捗");
    const cancel = btn("キャンセル", () => d.close());
    const confirm = btn("変更を確認", () => perform());
    confirm.className = "primary";
    d.append(mode, fields, meter, note, examples, div("row", cancel, confirm));
    function draw() {
      const selected = mode.value === "selected";
      fields.hidden = !selected;
      mode.disabled = busy;
      for (const box of boxes.values()) box.disabled = busy;
      meter.hidden = !busy;
      cancel.textContent = busy ? "中止" : "キャンセル";
      confirm.disabled = busy || (selected && ![...boxes.values()].some((b) => b.checked));
      confirm.textContent = changes ? changes.size + "曲の更新を確定" : "変更を確認";
    }
    function reset() {
      changes = null;
      note.textContent = "";
      examples.replaceChildren();
      draw();
    }
    mode.onchange = fields.onchange = reset;
    reset();
    async function perform() {
      if (busy) return;
      busy = true;
      meter.value = 0;
      draw();
      try {
        if (!changes) await authorize();
        await withIndexLock(async () => {
          const current = await savedFolder();
          if (!d.open) return;
          if (!current || current.scanned !== meta.scanned || library !== songs)
            throw Error("フォルダかライブラリが変更されました。設定を開き直してください。");
          if (changes) {
            const message = "MP3のタグ情報を更新しました（" + changes.size + "曲）";
            const updated = (management ? songs : personalSongs).map((r) => changes.get(r) || r);
            if (management) applyDraft(updated, message);
            else if (!personalCommit(updated))
              throw Error($("personalStatus")?.textContent || "個人曲を保存できません。空き容量を確認してください。");
            d.close();
            refresh(message);
            return;
          }
          const use = Object.fromEntries(Object.entries(mapping).filter(
            ([name]) => mode.value !== "selected" || boxes.get(name).checked,
          ));
          const update = (n) => {
            note.textContent = "タグを確認中　" + n + " / " + items.length + "曲";
            meter.value = n;
          };
          examples.replaceChildren();
          update(0);
          const { results, failed, firstError } = await readMp3Batch(
            current.root, items, use, () => d.open, update, ({ song }, tags) => {
              const diff = Object.entries(tags).filter(([name, value]) => {
                const before = String(song[name] ?? "");
                return value.trim() && value !== before && (mode.value !== "empty" || !before.trim());
              });
              if (diff.length) return { song, diff };
            },
          );
          if (!d.open) return;
          if (results.length) {
            changes = new Map(results.map(({ song, diff }) => [song, { ...song, ...Object.fromEntries(diff) }]));
            examples.append(el("strong", "変更内容" + (results.length > 5 ? "（先頭5曲）" : "")));
            for (const { song, diff } of results.slice(0, 5)) {
              const line = div("", el("b", song.曲名));
              for (const [name, value] of diff)
                line.append(el("div", name + "　" + (song[name] || "空欄") + " → " + value));
              examples.append(line);
            }
          }
          note.textContent = "更新予定 " + results.length + "曲　変更なし " +
            (items.length - results.length - failed) + "曲" +
            (failed ? "　読込失敗 " + failed + "曲　" + firstError : "");
        });
      } catch (error) {
        note.textContent = error.message;
      } finally {
        busy = false;
        draw();
      }
    }
  }
  async function exportMp3(rows, status, dialog) {
    if (!management) await loadExcel();
    const items = rows.filter((row) => mp3(row.path));
    if (!items.length) throw Error("MP3がありません。フォルダを再検索してください。");
    const mapping = mediaTools.currentMapping();
    const output = [];
    for (const { song, id, path } of items) {
      if (!dialog.open) return;
      status.textContent = "MP3タグを読み込み中… " + (output.length + 1) + " / " + items.length;
      const { file } = await source("#" + path);
      const tags = await audioArtwork.mp3Tags(file, mapping).catch(() => ({}));
      const row = { ...song, 動画URL: id };
      for (const [col, value] of Object.entries(tags || {})) if (!row[col]) row[col] = value;
      row.曲名 ||= titleFromPath(path);
      output.push(row);
    }
    if (dialog.open) writeSongSheet(output, "MP3一覧.xlsx");
  }
  function open() {
    const d = modal("動画・音声フォルダ設定");
    d.className = "mp4Settings";
    d.append(
      el(
        "p",
        "MP3はファイル名を変更せず、動画URLに「#」と保存フォルダからの相対パスを入力できます。例　#Key/曲名.mp3",
      ),
      el("p", "MP4・WebM・M4A・FLAC と番号付きMP3は従来のIDにも対応します。例　#00005-曲名.mp4 → #00005"),
    );
    if (!supported()) {
      d.append(el("p", unsupported));
      return;
    }
    let meta,
      rows = [];
    const folder = div("mp4Folder");
    const status = el("p");
    status.setAttribute("role", "status");
    const summary = el("p");
    const list = div("mp4List");
    const pick = btn("フォルダを選択", () =>
      run(async () => {
        const root = await window.showDirectoryPicker({ mode: "read", id: "game-song-mp4" });
        await withIndexLock(() => scan(root, d, status));
      }),
    );
    pick.className = "primary";
    const allow = btn("読み取りを許可", () => run(authorize));
    const search = btn("再検索", () =>
      run(async () => {
        await authorize();
        await withIndexLock(() => scan(meta.root, d, status));
      }),
    );
    const forget = btn("設定を解除", () => {
      if (
        confirm("公開・管理画面で共通のフォルダ設定と検索結果を削除しますか？ ファイルと登録曲は残ります。")
      )
        run(() => withIndexLock(() => save()));
    });
    const download = btn("結果をExcel出力", () => run(() => exportIndex(rows)));
    const mp3Sheet = btn("MP3一覧をExcel出力", () => run(async () => {
      const current = await savedFolder();
      if (!current || current.scanned !== meta?.scanned) throw Error("フォルダの設定を開き直してください。");
      await authorize();
      await withIndexLock(() => exportMp3(rows, status, d));
    }));
    let pending = [], registered = [], cancelled = false;
    const updateTags = btn("登録済みMP3のタグ情報を更新", () =>
      tagUpdate(registered, meta, authorize, (message) => run(() => message)));
    updateTags.id = "updateMp3Tags";
    const meter = el("progress");
    meter.setAttribute("aria-label", "MP3の登録進捗");
    const cancel = btn("中止", () => {
      cancelled = true;
      cancel.disabled = true;
      status.textContent = "中止しています…";
    });
    const progress = div("row mp3Progress", meter, cancel);
    progress.hidden = true;
    const add = btn("未登録のMP3を一括登録", () => run(async () => {
      if (!pending.length) return;
      cancelled = false;
      cancel.disabled = false;
      const active = () => d.open && !cancelled;
      const items = pending;
      const library = songs;
      await authorize();
      return withIndexLock(async () => {
        const current = await savedFolder();
        if (!current || current.scanned !== meta.scanned) throw Error("フォルダの設定を開き直してください。");
        if (!active()) return "登録を中止しました。";
        progress.hidden = false;
        meter.max = items.length;
        function update(n) {
          meter.value = n;
          status.textContent = "MP3タグを読み込み中　" + n + " / " + items.length + "曲";
        }
        update(0);
        try {
          const result = await importMp3(current.root, items, active, update);
          if (!active()) return "登録を中止しました。曲は追加されていません。";
          const { additions, failed, firstError, fallback } = result;
          if (additions.length) {
            if (songs !== library) throw Error("ライブラリが変更されました。設定を開き直してください。");
            const message = "MP3を" + additions.length + "曲追加しました。";
            if (management) applyDraft([...songs, ...additions], message);
            else if (!personalCommit([...personalSongs, ...additions]))
              throw Error($("personalStatus")?.textContent || "個人曲を保存できません。容量を確認してください。");
          }
          return "追加 " + additions.length + "曲" +
            (fallback ? "　ファイル名を曲名に使用 " + fallback + "曲" : "") +
            (failed ? "　登録できなかった曲 " + failed + "件。再検索して再度お試しください。最初のエラー　" + firstError : "");
        } finally {
          progress.hidden = true;
        }
      });
    }));
    add.className = "primary";
    add.id = "bulkMp3";
    add.setAttribute("aria-describedby", "pendingMp3");
    const quantity = el("strong");
    quantity.id = "pendingMp3";
    const batch = div("mp3Batch",
      div("row", quantity, add),
      el("small", (management ? "管理画面の下書き" : "このブラウザの個人追加曲") +
        "に追加します。登録済みの曲は変更しません。タグに曲名がなければファイル名を使います。"),
      progress,
    );
    batch.hidden = true;
    const controls = div("row", pick, allow, search, forget);
    const filter = el("select");
    filter.setAttribute("aria-label", "検索結果の絞り込み");
    for (const label of ["すべて", "未検出", "ID重複", "未登録", "一致"])
      filter.add(new Option(label, label));
    filter.onchange = showRows;
    const results = div("row", filter, download, mp3Sheet);
    const prefer = el("input");
    prefer.type = "checkbox";
    prefer.checked = read("preferConverted", true);
    const choice = el("label");
    choice.className = "mediaPreference";
    choice.append(prefer, " 元動画と変換版がある場合は変換版を優先する");
    prefer.onchange = () => {
      if (!write("preferConverted", prefer.checked)) prefer.checked = !prefer.checked;
      run(loadFormats);
    };
    d.append(
      folder,
      controls,
      choice,
      summary,
      batch,
      updateTags,
      status,
      results,
      list,
      el(
        "p",
        "ライブラリのMP4画像は埋め込み画像を優先し、なければ同じフォルダの同じIDの画像を使います。WebMは同じフォルダの同名画像（#00005-曲名.jpg）を優先し、なければ同じIDの画像（#00005.jpg など）を使います。画像を追加したら再検索してください。再生中の音声は埋め込み画像を優先します。なければ同じフォルダの同じIDの画像（#00005-アイの庭.jpg や #00005.png など）を表示し、どちらもなければ無地になります。",
      ),
      el(
        "p",
        "相対パスのMP3は画像・歌詞の拡張子以外をMP3と同名にします。番号付きファイルの歌詞は同じフォルダに同じIDで保存してください（例　#00005.lrc、#00005-アイの庭.txt）。LRC、VTT、TXT、MP3の埋め込み歌詞の順に読み込みます。時刻のない歌詞は自動スクロールします。",
      ),
      el(
        "p",
        "「MP3一覧をExcel出力」でタグを読み込み、登録済みの値を優先した入力用の表を作れます。曲名とゲーム名を確認してからExcel入力してください。相対パスは移動・改名で変わります。Excel入力で動画・音声ファイルの曲を追加・更新すると、サブフォルダも自動で再検索します。ファイルだけを追加・移動・改名した場合は「再検索」を押してください。拡張子が違っても、IDが重複する動画・音声は再生できません。",
      ),
      el(
        "p",
        "フォルダ設定と検索結果はこのブラウザ内で公開・管理画面に共通です。動画・音声・画像・歌詞は送信されません。検索結果のExcelには相対パスが含まれます。",
      ),
    );
    async function authorize() {
      if ((await meta.root.requestPermission({ mode: "read" })) !== "granted")
        throw Error("フォルダの読み取りが許可されていません。");
    }
    function showRows() {
      list.replaceChildren();
      // 大量の登録後も一度に数万個の要素を作らない。
      const visible = filter.selectedIndex ? rows.filter((row) => row.state === filter.value) : rows;
      let offset = 0;
      const more = btn("さらに表示", appendPage);
      function appendPage() {
        more.remove();
        for (const { id, state, path, song } of visible.slice(offset, offset + 100)) {
          const label = el("span", state);
          if (state === "未検出" || state === "ID重複") label.className = "error";
          list.append(
            div("mp4Item", el("strong", id), label, div("", el("b", song?.曲名 || ""), el("small", path))),
          );
        }
        offset += 100;
        if (offset < visible.length) list.append(more);
      }
      list.scrollTop = 0;
      appendPage();
      if (!list.childElementCount) list.append(el("p", "該当する項目はありません。"));
    }
    async function refresh() {
      const [saved, ...entries] = await readIndex();
      meta = saved;
      const info = summarize(
        new Map(
          entries.map((r) => [
            r.id,
            r.original && r.paths.length === 1 && !prefer.checked ? [r.original] : r.paths,
          ]),
        ),
      );
      rows = info.rows;
      pending = rows.filter((r) => r.state === "未登録" && mp3(r.path) && r.id === "#" + r.path);
      const editable = new Set(management ? songs : personalSongs);
      registered = rows.filter((r) => r.state === "一致" && mp3(r.path) && editable.has(r.song));
      updateTags.hidden = !registered.length;
      batch.hidden = !pending.length;
      quantity.textContent = "未登録のMP3　" + pending.length + "曲";
      search.hidden = forget.hidden = !meta;
      allow.hidden = !meta || (await meta.root.queryPermission()) === "granted";
      folder.textContent = meta
        ? meta.root.name + "　最終検索 " + new Date(meta.scanned).toLocaleString("ja-JP")
        : "フォルダ未設定";
      summary.textContent =
        "検出 " +
        (meta?.count || 0) +
        " ファイル　登録 " +
        info.registered +
        " 曲　未検出 " +
        info.missing +
        " 件　重複 " +
        info.duplicate +
        " ID　未登録 " +
        info.unused +
        " ID";
      mp3Sheet.hidden = !rows.some((row) => mp3(row.path));
      list.hidden = results.hidden = !rows.length;
      filter.selectedIndex = 0;
      showRows();
    }
    async function run(job) {
      const buttons = [pick, allow, search, forget, download, mp3Sheet, add, updateTags, prefer];
      for (const b of buttons) b.disabled = true;
      status.textContent = "";
      try {
        const result = await job?.();
        if (d.open) await withIndexLock(refresh);
        status.textContent = typeof result === "string" ? result : "";
      } catch (e) {
        const message = {
          AbortError: "",
          NotAllowedError: "フォルダの読み取りを許可してください。",
          NotFoundError: "フォルダが見つかりません。保存先を選び直してください。",
          QuotaExceededError: "検索結果を保存できません。ブラウザの空き容量を確認してください。",
        };
        status.textContent = message[e.name] ?? "処理できませんでした。" + e.message;
      } finally {
        for (const b of buttons) b.disabled = false;
      }
    }
    run();
  }
  return { source, open, tagsForImport, rescanAfterImport, loadFormats, format: (id) => formats.get(id) };
})();

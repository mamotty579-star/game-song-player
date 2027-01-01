// 公開・管理で共用する、このブラウザ専用の索引。ファイルの中身は保存しない。
const localMedia = (() => {
  const audioFile = /\.(?:mp3|m4a|flac)$/i;
  const imageFile = /\.(?:jpe?g|png|webp|gif|bmp|avif)$/i;
  const mp3 = (name) => /\.mp3$/i.test(name);
  const guide = "設定 → 動画・音声の「動画・音声フォルダ設定」";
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
    const offline = new Set(roots(entries.find(r => !r.id)).filter(f => f.offline).map(f => f.code));
    for (const { id, paths, original, code } of entries) {
      if (!id) continue;
      if (paths.length !== 1) {
        next.set(id, "ID重複");
        continue;
      }
      if (offline.has(code || "A")) { next.set(id, "接続不可"); continue; }
      const path = original && !converted ? original : paths[0];
      next.set(id, path.slice(path.lastIndexOf(".") + 1).toUpperCase());
    }
    formats = next;
    if (initialized) { libraryTools.updateSmart(); render(); }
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
  const prefixFor = code => code === "A" ? "" : code + "/";
  function roots(meta) {
    return meta?.folders || (meta?.root ? [{code:"A", root:meta.root, scanned:meta.scanned, count:meta.count}] : []);
  }
  function letter(n) {
    let code = "";
    do { code = String.fromCharCode(65 + n % 26) + code; n = Math.floor(n / 26) - 1; } while (n >= 0);
    return code;
  }
  function rowsFor({files, images, originals, lyrics, companions}, code) {
      const entries = [];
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
        entries.push({...row, code});
      }
      return entries;
  }
  function combine(meta, parts) {
    const groups = new Map();
    for (const row of parts) {
      if (!groups.has(row.id)) groups.set(row.id, []);
      groups.get(row.id).push(row);
    }
    const entries = [], files = new Map();
    for (const [id, variants] of groups) {
      const row = variants.length === 1 ? variants[0] : {id, variants, paths:variants.flatMap(r => r.paths)};
      entries.push(row);
      files.set(id, row.paths);
    }
    return {meta, entries, files};
  }
  async function save({meta, entries}) {
    await access("readwrite", store => {
      store.clear();
      store.put(meta, "");
      for (const row of entries) store.put(row, row.id);
    });
    setFormats([meta, ...entries]);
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
    const code = row.code || "A";
    const sourceFolder = roots(meta).find(f => f.code === code);
    if (!sourceFolder || sourceFolder.offline) throw Error(code + " の保存先に接続できません。再検索してください。");
    let dir = sourceFolder.root;
    if ((await dir.queryPermission()) !== "granted") throw Error(permission);
    // 再生時は保存済みの1パスだけを開き、フォルダを列挙しない。
    const selected = row.original && !read("preferConverted", true) ? row.original : row.paths[0];
    const parts = selected.slice(prefixFor(code).length).split("/");
    const name = parts.pop();
    try {
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
      const handle = await dir.getFileHandle(name);
      return {
        handle,
        file: await handle.getFile(),
        audioOnly: audioFile.test(name),
        dir,
        images: row.images || [],
        imageRevision: row.images?.length ? sourceFolder.scanned : 0,
        preferredLyrics: read("lyricsFile."+id,""),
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
  async function collect(root, dialog, status, lookup, code) {
    if ((dialog && !dialog.open) || (lookup && !lookup.active())) return;
    const pending = [[root, prefixFor(code)]];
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
      if (status) status.textContent = code + "　検索中… " + count + " ファイル";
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
  // A single transaction commits the handles, the per-root results and the merged ID index.
  async function rebuild(previous, folders, target, dialog, status, lookup, next = previous?.next ?? roots(previous).length, replacing = false) {
    const [latest, ...old] = await readIndex();
    if (latest?.scanned !== previous?.scanned) throw Error("別の画面で変更されました。設定を開き直してください。");
    const parts = [];
    const cached = old.flatMap(r => r.variants || [r]);
    for (const f of folders) {
      if (!target || (Array.isArray(target) ? target.includes(f.code) : f.code === target)) {
        try {
          if (await f.root.queryPermission() !== "granted") throw Error(permission);
          const result = await collect(f.root, dialog, status, lookup, f.code);
          if (!result) return;
          parts.push(...rowsFor(result, f.code));
          Object.assign(f, result.meta, {offline:false});
          continue;
        } catch (error) {
          if (replacing || (dialog && !dialog.open) || error instanceof TypeError) throw error;
          f.offline = true;
        }
      }
      for (const r of cached) if ((r.code || "A") === f.code) parts.push(r);
    }
    const count = folders.reduce((n,f) => n + (f.offline ? 0 : f.count), 0);
    return combine({folders, count, next, scanned: Math.max(Date.now(), (previous?.scanned || 0)+1)}, parts);
  }
  async function uniqueFolder(root, others) {
    for (const f of others) {
      if (await f.root.isSameEntry(root) || await f.root.resolve(root) || await root.resolve(f.root))
        throw Error(f.code + " と同じフォルダまたは親子フォルダは追加できません。");
    }
  }
  function savedFolder() {
    return access("readonly", (store) => {
      const request = store.get("");
      return () => request.result;
    });
  }

  // 追加直後や移動後のMP3も検索。確定するまでは既存の索引を変更しない。
  // Keep tag data only for this page. A folder replacement or mapping change invalidates the key.
  const tagCache = new Map();
  async function cachedTags(file, mapping, id, meta) {
    const signature = JSON.stringify([roots(meta).map(f => [f.code, f.generation]), file.size, file.lastModified, mapping]);
    const old = tagCache.get(id);
    if (old?.signature === signature) return {...old.tags};
    const tags = await audioArtwork.mp3Tags(file, mapping);
    if (tagCache.size >= 12000) tagCache.delete(tagCache.keys().next().value);
    tagCache.set(id, {signature, tags:{...tags}});
    return tags;
  }
  async function tagsForImport(ids, active, mapping) {
    const tags = new Map();
    if (!ids.size || !supported()) return { tags };
    try {
      return await withIndexLock(async () => {
        const saved = await savedFolder();
        if (!roots(saved).length) return { tags };
        const handles = new Map();
        const index = await rebuild(saved, roots(saved), null, null, null, { ids, handles, active });
        if (!index) return { tags };
        for (const [id, handle] of handles) {
          if (!active()) return { tags };
          if (index.files.get(id).length !== 1) continue;
          try {
            const file = await handle.getFile();
            tags.set(id, await cachedTags(file, mapping, id, saved));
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
        if (!roots(meta).length) return report(guide + "でフォルダを選択してください。");
        const index = prepared?.index && prepared.previous === meta.scanned ? prepared.index :
          await rebuild(meta, roots(meta));
        await save(index);
        const offline = index.meta.folders.filter(f => f.offline).map(f => f.code);
        report("動画・音声の再検索が完了しました（" + index.meta.count + "ファイル）" +
          (offline.length ? "　接続不可・要許可 " + offline.join("、") : ""));
      });
    } catch {
      report("動画・音声の再検索に失敗しました。" + guide + "で保存先と読み取り許可を確認してください。");
    }
  }
  function summarize(files, entries, meta) {
    const tracks = new Map();
    for (const song of songs) {
      const id = localVideoId(song.動画URL);
      if (id) tracks.set(id, song);
    }
    // 旧番号と相対パスの両方から検索できるが、一覧には同じファイルを二重に出さない。
    const owners = new Map(entries.map(r => [r.id, (r.variants || [r]).flatMap(v => v.paths.map(() => v.code || "A"))]));
    const offline = new Set(roots(meta).filter(f => f.offline).map(f => f.code));
    const shown = new Map();
    for (const [id, paths] of files) {
      const visible = paths.filter((path) => {
        if (paths.length > 1 || !mp3(path)) return true;
        const old = path.split("/").pop().match(/^(#\d+)-/)?.[1];
        if (!old) return true;
        if ((files.get(old)?.length || 0) > 1) return id === old || tracks.has(id);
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
      const codes = owners.get(id) || [];
      const unavailable = codes.some(code => offline.has(code));
      if (!paths.length || unavailable) missing++;
      if (paths.length > 1) duplicate++;
      if (!song && !unavailable && paths.length===1) unused++;
      const state = !paths.length ? "未検出" : paths.length > 1 ? "ID重複" : unavailable ? "接続不可" : song ? "一致" : "未登録";
      for (const [i,path] of (paths.length ? paths : [""]).entries()) {
        rows.push({ id, state, path, song, code:codes[i] });
      }
    }
    return { rows, registered: tracks.size, missing, duplicate, unused };
  }
  async function exportIndex(rows) {
    if (!management) await loadExcel();
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["動画URL", "判定", "曲名", "ゲーム名", "相対パス", "保存先"],
      ...rows.map(({ id, state, song, path, code }) => [id, state, song?.曲名 || "", song?.ゲーム名 || "", path, code || ""]),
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
    const folders = new Map(roots(root).map(f => [f.code, Promise.resolve(f.root)]));
    function directory(path) {
      if (!folders.has(path)) {
        const slash = path.lastIndexOf("/");
        folders.set(path, directory(path.slice(0,slash)).then(d => d.getDirectoryHandle(path.slice(slash+1))));
      }
      return folders.get(path);
    }
    const results = new Array(items.length);
    let cursor = 0, done = 0, failed = 0, firstError = "";
    // 読み込みは最大4件。結果は完了順にせず、検索結果の順に並べる。
    async function worker() {
      while (active() && cursor < items.length) {
        const index = cursor++;
        const { path, code } = items[index];
        const slash = path.lastIndexOf("/");
        try {
          const parent = path.slice(prefixFor(code).length, Math.max(0, slash));
          const dir = await directory(parent ? code + "/" + parent : code);
          const handle = await dir.getFileHandle(path.slice(slash + 1));
          const file = await handle.getFile();
          if (!active()) return;
          const tags = await cachedTags(file, mapping, items[index].id, root);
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
      d.append(el("p", "設定 → 動画・音声の「MP3タグの割り当て」で項目を選択してください。"));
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
            current, items, use, () => d.open, update, ({ song }, tags) => {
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
  async function exportMp3(rows, status, dialog, raw) {
    if (!management) await loadExcel();
    const items = rows.filter(row => mp3(row.path) && ["一致","未登録"].includes(row.state));
    if (!items.length) throw Error("MP3がありません。フォルダを再検索してください。");
    const mapping = mediaTools.currentMapping();
    const output = [];
    for (const { song, id, path } of items) {
      if (!dialog.open) return;
      status.textContent = "MP3タグを読み込み中… " + (output.length + 1) + " / " + items.length;
      const { file } = await source(id);
      if (raw) {
        const tags = await audioArtwork.readTags(file);
        const fields = Object.values(mediaTools.gsp).map(code => tags.get(code) || "");
        output.push([id, tags.get("TIT2") || song?.曲名 || titleFromPath(path),
          tags.get("TPE1") || "", tags.get("TEXT") || "", tags.get("TCOM") || "", ...fields]);
        continue;
      }
      const tags = await audioArtwork.mp3Tags(file, mapping).catch(() => ({}));
      const row = { ...song, 動画URL: id };
      for (const [col, value] of Object.entries(tags || {})) if (!row[col]) row[col] = value;
      row.曲名 ||= titleFromPath(path);
      output.push(row);
    }
    if (!dialog.open) return;
    if (!raw) return writeSongSheet(output, "MP3一覧.xlsx");
    const book = XLSX.utils.book_new();
    const header = ["動画URL","曲名","歌手名","作詞者","作曲者", ...Object.values(mediaTools.gsp).map(c => c.slice(5))];
    const sheet = XLSX.utils.aoa_to_sheet([header,...output]);
    sheet["!cols"] = header.map((_,i) => ({wch:i ? 26 : 48}));
    sheet["!autofilter"] = {ref:sheet["!ref"]};
    XLSX.utils.book_append_sheet(book,sheet,"MP3タグ");
    XLSX.writeFile(book,"MP3タグ.xlsx");
  }
  // 検索結果と登録曲の両方が変わっていない場合だけ、一括で保存する。
  function reviewMissing(source, candidates, valid, done) {
    const library = () => management ? songs : personalSongs;
    const before = library();
    const targets = new Set(candidates);
    const rows = before.filter(r => targets.has(r));
    if (!rows.length) return;
    const dialog = modal(source + "の未検出の登録曲　" + rows.length + "曲");
    dialog.className = "mp4Settings";
    const selected = new Set();
    const count = el("strong");
    const list = div("missingSongs");
    list.style.cssText = "max-height:40dvh;overflow:auto;margin:10px 0";
    const message = el("p");
    message.setAttribute("role","status");
    const remove = btn("選択した曲をライブラリから削除", async () => {
      if (!selected.size || remove.disabled) return;
      const n = selected.size;
      if (!confirm("選択した " + n + " 曲をライブラリから削除しますか？\n元ファイルは削除しません。" +
          (management ? "同期すると他の端末のライブラリにも反映されます。" : ""))) return;
      remove.disabled = true;
      try {
        if (!await valid() || before !== library() || !dialog.open)
          throw Error("検索結果または登録曲が変わりました。再検索してください。");
        const keep = before.filter(r => !selected.has(r));
        const text = n + "曲をライブラリから削除しました。";
        if (management) applyDraft(keep, text);
        else if (!personalCommit(keep)) throw Error("個人曲の保存に失敗しました。");
        dialog.close();
        done(text);
      } catch (e) { message.textContent = e.message; }
    });
    remove.className = "primary";
    function update() {
      count.textContent = selected.size + " / " + rows.length + "曲を選択";
      remove.disabled = !selected.size;
    }
    const boxes = new Map();
    function selectAll(on) {
      selected.clear();
      if (on) for (const r of rows) selected.add(r);
      for (const [r, box] of boxes) box.checked = on;
      update();
    }
    const more = btn("続きを表示", page);
    function page() {
      for (const r of rows.slice(boxes.size, boxes.size + 100)) {
        const box = el("input");
        box.type = "checkbox";
        box.checked = selected.has(r);
        box.onchange = () => {
          if (box.checked) selected.add(r);
          else selected.delete(r);
          update();
        };
        boxes.set(r, box);
        const label = el("label");
        label.className = "mediaPreference";
        label.style.cssText = "padding:9px 4px;border-bottom:1px solid var(--line);cursor:pointer";
        label.append(box, div("", el("strong",r.曲名 || "曲名未設定"), el("br"),
          el("small",[r.ゲーム名,r.歌手名,r.動画URL].filter(Boolean).join("　"))));
        list.append(label);
      }
      more.hidden = boxes.size === rows.length;
    }
    page();
    update();
    dialog.append(el("p","設定フォルダ内で見つからない曲です。移動・改名・共有解除などでも未検出になります。元ファイルは削除しません。"),
      div("row",btn("全選択",()=>selectAll(true)),btn("選択解除",()=>selectAll(false)),count),
      list,more,message,div("row",btn("閉じる",()=>dialog.close()),remove));
  }
  function open() {
    const d = modal("動画・音声フォルダ設定");
    d.className = "mp4Settings";
    d.append(
      el(
        "p",
        "MP3はAでは #Key/曲名.mp3、B以降は #B/Key/曲名.mp3 の形式です。移動時は「変更」で識別子を維持してください。自宅配信にも同じ識別子で保存先を設定します。",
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
    folder.style.cssText = "max-height:32dvh;overflow:auto";
    const status = el("p");
    status.setAttribute("role", "status");
    const summary = el("p");
    const list = div("mp4List");
    async function allowDrop(root) {
      const access = await root.queryPermission({mode:"read"});
      if (access === "granted" || !d.open) return root;
      // ドロップだけでは読み取り権限が付与されない環境では、ユーザーの操作から許可を求める。
      const dialog = modal("フォルダの読み取り");
      const request = access === "prompt";
      dialog.append(el("p", "「" + root.name + "」" + (request
        ? "の読み取りを許可してください。"
        : "を直接読み取れません。同じフォルダを選び直してください。")));
      return new Promise((resolve, reject) => {
        const cancel = () => dialog.close();
        d.addEventListener("close",cancel,{once:true});
        dialog.addEventListener("close", () => {
          d.removeEventListener("close",cancel);
          reject(new DOMException("中止","AbortError"));
        }, {once:true});
        const ok = btn(request ? "読み取りを許可" : "フォルダを選択", async () => {
          ok.disabled = true;
          try {
            if (request) {
              if (await root.requestPermission({mode:"read"}) !== "granted") throw Error(permission);
              resolve(root);
            } else {
              const picked = await window.showDirectoryPicker({mode:"read",id:"game-song-mp4"});
              if (!await picked.isSameEntry(root)) throw Error("ドロップしたフォルダと異なるため追加しませんでした。");
              resolve(picked);
            }
          } catch (error) { reject(error); }
          finally { dialog.close(); }
        });
        ok.className = "primary";
        dialog.append(div("row",btn("キャンセル",cancel),ok));
      });
    }
    let verified;
    const missing = btn("", () => {
      const stamp = verified;
      reviewMissing("PC", rows.filter(r => r.state === "未検出").map(r => r.song),
        async () => !!stamp && stamp === verified && stamp === (await savedFolder())?.scanned,
        text => run(() => text));
    });
    missing.hidden = true;
    function change(code, op, dropped) {
      verified = null;
      missing.hidden = true;
      run(async () => {
        const chosen = dropped ? await Promise.all(dropped) : op === "pick"
          ? [await window.showDirectoryPicker({mode:"read",id:"game-song-mp4"})] : [];
        if (dropped && (!chosen.length || chosen.some(h => h?.kind !== "directory")))
          throw Error("フォルダだけをドロップしてください。");
        if (dropped) {
          for (const [i,root] of chosen.entries()) chosen[i] = await allowDrop(root);
        }
        if (!d.open) return;
        if (op === "remove" && !confirm(code + " の設定を解除しますか？ 登録曲とファイルは残ります。")) return;
        if (op === "scan") await authorize(code);
        return withIndexLock(async () => {
          let folders = roots(meta).map(f => ({...f})), next = meta?.next ?? folders.length;
          let target = chosen.length ? [] : code;
          if (op === "remove") folders = folders.filter(f => f.code !== code);
          for (const root of chosen) {
            await uniqueFolder(root, folders.filter(f => f.code !== code));
            if (!code) {
              const id = letter(next++);
              target.push(id);
              folders.push({code:id, root, generation:Date.now()});
            } else {
              target.push(code);
              Object.assign(folders.find(f => f.code === code), {root, generation:Date.now()});
            }
          }
          const result = await rebuild(meta, folders, target, d, status, null, next, chosen.length > 0);
          if (result && d.open) {
            await save(result);
            if (op === "scan" && (!code || folders.length === 1) && folders.every(f => !f.offline))
              verified = result.meta.scanned;
            if (op === "scan" && folders.some(f => f.offline))
              return "接続できないフォルダがあります。読み取りを許可して「すべて再検索」を押してください。";
          }
        });
      });
    }
    const pick = btn("フォルダを追加", () => change(null,"pick"));
    pick.className = "primary";
    const search = btn("すべて再検索", () => change(null,"scan"));
    const download = btn("結果をExcel出力", () => run(() => exportIndex(rows)));
    const exportButton = (label,raw) => btn(label, () => run(async () => {
      const current = await savedFolder();
      if (!current || current.scanned !== meta?.scanned) throw Error("フォルダの設定を開き直してください。");
      await authorize();
      await withIndexLock(() => exportMp3(rows, status, d, raw));
    }));
    const mp3Sheet = exportButton("MP3一覧をExcel出力",false);
    const tagSheet = exportButton("MP3タグをExcel出力",true);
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
          const result = await importMp3(current, items, active, update);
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
    const controls = div("row", pick, search);
    const drop = div("folderDrop", "ここにフォルダをドロップして追加（複数可）");
    drop.hidden = !window.DataTransferItem?.prototype.getAsFileSystemHandle;
    d.ondragover = event => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = pick.disabled || drop.hidden ? "none" : "copy";
      drop.classList.toggle("dragging", !pick.disabled);
    };
    d.ondragleave = event => {
      if (!d.contains(event.relatedTarget)) drop.classList.remove("dragging");
    };
    d.ondrop = event => {
      event.preventDefault();
      drop.classList.remove("dragging");
      if (pick.disabled || drop.hidden) return;
      // Chrome では drop イベント内で全ハンドルの取得を開始する必要がある。
      const items = [...event.dataTransfer.items].filter(item => item.kind === "file");
      change(null, "drop", items.map(item => item.getAsFileSystemHandle()));
    };
    controls.style.flexWrap = "wrap";
    const filter = el("select");
    filter.setAttribute("aria-label", "検索結果の絞り込み");
    for (const label of ["すべて", "未検出", "ID重複", "未登録", "一致", "接続不可"])
      filter.add(new Option(label, label));
    filter.onchange = showRows;
    const results = div("row", filter, download, tagSheet, mp3Sheet);
    results.style.flexWrap = "wrap";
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
      drop,
      choice,
      summary,
      missing,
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
        "「MP3タグをExcel出力」はファイルのGSPタグをそのまま出力します。Excel入力で取り込むと空欄も更新されるため、元の曲情報を残す場合は不要な列を削除してください。「MP3一覧をExcel出力」でタグを読み込み、登録済みの値を優先した入力用の表を作れます。曲名とゲーム名を確認してからExcel入力してください。相対パスは移動・改名で変わります。Excel入力で動画・音声ファイルの曲を追加・更新すると、サブフォルダも自動で再検索します。ファイルだけを追加・移動・改名した場合は「再検索」を押してください。拡張子が違っても、IDが重複する動画・音声は再生できません。",
      ),
      el(
        "p",
        "フォルダ設定と検索結果はこのブラウザ内で公開・管理画面に共通です。動画・音声・画像・歌詞は送信されません。検索結果のExcelには相対パスが含まれます。",
      ),
    );
    async function authorize(code) {
      for (const f of roots(meta)) {
        if (code && code !== f.code) continue;
        try { await f.root.requestPermission({mode:"read"}); } catch {}
      }
    }
    function showRows() {
      list.replaceChildren();
      // 大量の登録後も一度に数万個の要素を作らない。
      const visible = filter.selectedIndex ? rows.filter((row) => row.state === filter.value) : rows;
      let offset = 0;
      const more = btn("さらに表示", appendPage);
      function appendPage() {
        more.remove();
        for (const { id, state, path, song, code } of visible.slice(offset, offset + 100)) {
          const label = el("span", state);
          if (state === "未検出" || state === "ID重複") label.className = "error";
          list.append(
            div("mp4Item", el("strong", id), label, div("", el("b", song?.曲名 || ""), el("small", code ? code + "　" + path.slice(prefixFor(code).length) : path))),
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
        ), entries, meta,
      );
      rows = info.rows;
      pending = rows.filter((r) => r.state === "未登録" && mp3(r.path) && r.id === "#" + r.path);
      const editable = new Set(management ? songs : personalSongs);
      const absent = rows.filter(r => r.state === "未検出" && editable.has(r.song));
      missing.hidden = !verified || verified !== meta?.scanned || !absent.length;
      missing.textContent = "未検出の登録曲を確認（" + absent.length + "曲）";
      registered = rows.filter((r) => r.state === "一致" && mp3(r.path) && editable.has(r.song));
      updateTags.hidden = !registered.length;
      batch.hidden = !pending.length;
      quantity.textContent = "未登録のMP3　" + pending.length + "曲";
      search.hidden = !roots(meta).length;
      folder.replaceChildren();
      if (search.hidden) folder.textContent = "フォルダ未設定";
      for (const f of roots(meta)) {
        const info = f.offline ? "接続不可・要許可" : f.count + "件　" + new Date(f.scanned).toLocaleString("ja-JP");
        const line = div("row", el("strong", f.code + "　" + f.root.name), el("small", info),
          btn("再検索", () => change(f.code,"scan")), btn("変更", () => change(f.code,"pick")),
          btn("解除", () => change(f.code,"remove")));
        line.style.cssText = "flex-wrap:wrap;padding:6px 0";
        folder.append(line);
      }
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
        " ID" +
        (missing.hidden && absent.length && !search.hidden ? "　未検出の登録曲を整理するには「すべて再検索」を押してください。" : "");
      tagSheet.hidden = mp3Sheet.hidden = !rows.some(row => mp3(row.path) && ["一致","未登録"].includes(row.state));
      list.hidden = results.hidden = !rows.length;
      filter.selectedIndex = 0;
      showRows();
    }
    async function run(job) {
      const buttons = [...folder.querySelectorAll("button"), pick, search, missing, download, tagSheet, mp3Sheet, add, updateTags, prefer];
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
  return { reviewMissing, readIndex, source, open, tagsForImport, rescanAfterImport, loadFormats, format: (id) => formats.get(id) };
})();

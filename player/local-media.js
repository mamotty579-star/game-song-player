// 公開・管理で共用する、このブラウザ専用の索引。ファイルの中身は保存しない。
const localMedia = (() => {
  const audioFile = /\.(?:mp3|m4a|flac)$/i;
  const imageFile = /^(#\d+)(?:-.*)?\.(?:jpe?g|png|webp|gif|bmp|avif)$/i;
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
  function save({ meta, files, images, originals, lyrics } = {}) {
    return access("readwrite", (store) => {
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
          if (audioFile.test(paths[0])) row.images = (images.get(folder + id) || []).sort(byName);
          const candidates = lyrics.get(folder + id);
          if (candidates) {
            const priority = (name) => ({ lrc: 0, vtt: 1, txt: 2 })[name.slice(-3).toLowerCase()];
            row.lyrics = candidates.sort((a, b) => priority(a) - priority(b) || byName(a, b));
          }
        }
        store.put(row, id);
      }
    });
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
    const lyrics = new Map();
    const copies = [],
      originals = new Map();
    let count = 0;
    while (pending.length) {
      const [dir, prefix] = pending.pop();
      for await (const [name, handle] of dir.entries()) {
        if ((dialog && !dialog.open) || (lookup && !lookup.active())) return;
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
        const lyric = name.match(/^(#\d+)(?:-.*)?\.(?:lrc|vtt|txt)$/i);
        if (lyric) {
          const key = prefix + lyric[1];
          if (!lyrics.has(key)) lyrics.set(key, []);
          lyrics.get(key).push(name);
          continue;
        }
        const picture = name.match(imageFile);
        if (picture) {
          const key = prefix + picture[1];
          if (!images.has(key)) images.set(key, []);
          images.get(key).push(name);
          continue;
        }
        const id = (audioFile.test(name) || /\.(?:mp4|webm)$/i.test(name)) && name.match(/^(#\d+)-/)?.[1];
        if (!id) continue;
        if (!files.has(id)) files.set(id, []);
        files.get(id).push(prefix + name);
        if (lookup?.ids.has(id) && /\.mp3$/i.test(name)) lookup.handles.set(id, handle);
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
    return { meta: { root, count, scanned: Date.now() }, files, images, originals, lyrics };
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
  function open() {
    const d = modal("動画・音声フォルダ設定");
    d.className = "mp4Settings";
    d.append(
      el(
        "p",
        "MP4・WebM・MP3・M4A・FLAC に対応。ファイル名の先頭に「#」と半角数字、続けて「-」を付けてください。",
      ),
      el("p", "例　#00005-アイの庭.mp3 → 動画URLに #00005 と入力。先頭のゼロもIDに含みます。"),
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
    const controls = div("row", pick, allow, search, forget);
    const filter = el("select");
    filter.setAttribute("aria-label", "検索結果の絞り込み");
    for (const label of ["すべて", "未検出", "ID重複", "未登録", "一致"])
      filter.add(new Option(label, label));
    filter.onchange = showRows;
    const results = div("row", filter, download);
    const prefer = el("input");
    prefer.type = "checkbox";
    prefer.checked = read("preferConverted", true);
    const choice = el("label");
    choice.append(prefer, " 元動画と変換版がある場合は変換版を優先する");
    prefer.onchange = () => {
      if (!write("preferConverted", prefer.checked)) prefer.checked = !prefer.checked;
      run();
    };
    d.append(
      folder,
      controls,
      choice,
      status,
      summary,
      results,
      list,
      el(
        "p",
        "音声は埋め込み画像を優先します。なければ同じフォルダの同じIDの画像（#00005-アイの庭.jpg や #00005.png など）を表示し、どちらもなければ無地になります。",
      ),
      el(
        "p",
        "歌詞は動画・音声と同じフォルダに、同じIDで保存してください（例　#00005.lrc、#00005-アイの庭.txt）。LRC、VTT、TXT、MP3の埋め込み歌詞の順に読み込みます。時刻のない歌詞は自動スクロールします。",
      ),
      el(
        "p",
        "Excel入力で動画・音声ファイルの曲を追加・更新すると、サブフォルダも自動で再検索します。ファイルだけを追加・移動・改名した場合は「再検索」を押してください。拡張子が違っても、IDが重複する動画・音声は再生できません。",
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
      for (const { id, state, path, song } of rows) {
        if (filter.selectedIndex && filter.value !== state) continue;
        const label = el("span", state);
        if (state === "未検出" || state === "ID重複") label.className = "error";
        list.append(
          div("mp4Item", el("strong", id), label, div("", el("b", song?.曲名 || ""), el("small", path))),
        );
      }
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
      list.hidden = results.hidden = !rows.length;
      filter.selectedIndex = 0;
      showRows();
    }
    async function run(job) {
      const buttons = [pick, allow, search, forget, download];
      for (const b of buttons) b.disabled = true;
      status.textContent = "";
      try {
        if (job) await job();
        status.textContent = "";
        if (d.open) await withIndexLock(refresh);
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
  return { source, open, tagsForImport, rescanAfterImport };
})();

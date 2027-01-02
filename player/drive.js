// 管理画面のみ。認証情報はこのタブのメモリに限定する。
const drive = (() => {
  const readonly = "https://www.googleapis.com/auth/drive.readonly";
  const appdata = "https://www.googleapis.com/auth/drive.appdata";
  const base = "https://www.googleapis.com/drive/v3/";
  const valid = (id) => typeof id === "string" && /^[\w-]{8,200}$/.test(id);
  const ext = (name) => name.split(".").pop().toUpperCase();
  const media = /\.(mp3|m4a|flac|mp4|webm)$/i;
  const folderType = "application/vnd.google-apps.folder";
  const clientKey = "drive.client.v1";
  let session, loader, account, playback, expiryTimer;
  const index = new Map();
  // 有効期限の短いリンクは端末の保存データや同期データに含めない。
  let previews = new Map(), previewUntil = 0;
  const profiles = new Map();
  function connect() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("gameSongPlayer.drive.v1", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("libraries");
      req.onerror = () => reject(Error("ドライブの設定を開けません。"));
      req.onsuccess = () => resolve(req.result);
    });
  }
  async function profile(id, value) {
    const db = await connect();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("libraries", value ? "readwrite" : "readonly");
        const store = tx.objectStore("libraries");
        const req = value ? store.put(value, id) : store.get(id);
        tx.oncomplete = () => resolve(value || req.result || { folders: [], files: [] });
        tx.onabort = () => reject(Error("ドライブの設定を保存できません。"));
      });
    } finally {
      db.close();
    }
  }
  let differences = [], refreshing, staleTab = false;
  let indexRevision = 0;
  function install(data) {
    indexRevision++;
    differences = data.changes || [];
    index.clear();
    for (const f of data.files) index.set("gdrive:" + f.id, f);
    profiles.clear();
    for (const folder of data.folders) profiles.set(folder.id, folder);
    // 起動時のタブ復元より後に Drive の再生形式が確定する場合も、開いている一覧まで更新する。
    if (initialized) {
      libraryTools.updateSmart();
      render();
    }
  }
  function library() {
    return { files: [...index.values()], folders: [...profiles.values()], changes: differences };
  }
  const rememberedKey = "drive.previous.v1";
  let renewalTimer, pending, retry, redraw;
  function forget() {
    refreshing?.abort();
    background?.abort();
    clearTimeout(autoTimer);
    clearMedia();
    pending?.abort();
    clearTimeout(renewalTimer);
    clearTimeout(expiryTimer);
    write(rememberedKey, false);
    if (retry) retry.hidden = true;
  }
  function expired(auth) {
    if (session !== auth) return;
    session = null;
    clearTimeout(renewalTimer);
    retry.hidden = false;
    redraw?.();
  }
  function schedule(next) {
    clearTimeout(renewalTimer);
    clearTimeout(expiryTimer);
    const left = next.expiry - Date.now();
    expiryTimer = setTimeout(() => expired(next), Math.max(0, left));
    if (left > 120000) renewalTimer = setTimeout(() => reconnect(true), left - 120000);
  }
  async function reconnect(auto) {
    const last = read(rememberedKey, null);
    const client = read(clientKey, "");
    if (pending || !client || last?.client !== client || !last.id) return;
    const task = new AbortController();
    pending = task;
    retry.disabled = true;
    const timer = setTimeout(() => task.abort(), auto ? 12000 : 120000);
    try {
      if (!window.google?.accounts?.oauth2) await identity();
      task.signal.throwIfAborted();
      await authorize(client, last.sync, task.signal, last, auto);
    } catch (e) {
      if (pending === task && read(rememberedKey, null)) {
        retry.hidden = false;
        if (!auto) notify(task.signal.aborted ? "接続がタイムアウトしました。" : e.message);
      }
    } finally {
      clearTimeout(timer);
      if (pending === task) {
        pending = null;
        retry.disabled = false;
      }
    }
  }
  function start() {
    retry = document.createElement("button");
    retry.id = "driveReconnect";
    retry.className = "primary";
    retry.textContent = "Googleに再接続";
    retry.style.margin = "8px 4%";
    retry.hidden = true;
    retry.onclick = async () => {
      if (read(rememberedKey, null)) return reconnect(false);
      retry.disabled = true;
      try {
        await authorize(read(clientKey, ""), false, new AbortController().signal);
      } catch (e) {
        notify(e.message);
      } finally {
        retry.disabled = false;
      }
    };
    document.querySelector(".bar").after(retry);
    window.addEventListener("online", () => scheduleAuto(1000));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) scheduleAuto(1000); });
    window.addEventListener("storage", e => {
      if ([storage, plStorage, ratingKey, "gameSongPlayer.drive.owner"].includes(e.key)) {
        staleTab = true;
        background?.abort();
        putStatus("別のタブで変更されました。再読み込みしてください。");
      }
      if (e.key === "gameSongPlayer." + rememberedKey && (!e.newValue || e.newValue === "false")) disconnect();
    });
    // 旧版はクライアントIDだけ保存していたため、最初の一度はアカウントを選んでもらう。
    if (read(clientKey, "") && read(rememberedKey, null) === null) {
      retry.hidden = false;
      identity().catch(() => {});
    } else reconnect(true);
  }
  function disconnect() {
    refreshing?.abort();
    background?.abort();
    clearTimeout(autoTimer);
    syncMessage = "";
    clearMedia();
    if (current?.local?.startsWith("gdrive:")) stop();
    clearTimeout(expiryTimer);
    clearTimeout(renewalTimer);
    pending?.abort();
    retry.hidden = true;
    previews.clear();
    session = account = null;
    install({ files: [], folders: [] });
    redraw?.();
  }
  function identity() {
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    return (loader ||= new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.onload = resolve;
      s.onerror = () => {
        loader = null;
        s.remove();
        reject(Error("Googleログインを読み込めません。通信設定を確認してください。"));
      };
      document.head.append(s);
    }));
  }
  async function authorize(client, sync, signal, last = null, auto = false) {
    if (!last) pending?.abort();
    if (!/^\d+[\w-]*\.apps\.googleusercontent\.com$/.test(client))
      throw Error("ウェブ用のクライアントIDを入力してください。");
    if (!window.google?.accounts?.oauth2) {
      await identity();
      throw Error("準備ができました。もう一度ボタンを押してください。");
    }
    const auth = await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      const fail = () =>
        reject(Error("Googleの許可を確認できません。テストユーザーとポップアップの設定をご確認ください。"));
      const token = google.accounts.oauth2.initTokenClient({
        client_id: client,
        scope: sync ? readonly + " " + appdata : readonly,
        include_granted_scopes: false,
        prompt: last ? (auto ? "none" : "") : sync ? "consent" : "select_account",
        hint: last?.email || (sync ? account?.emailAddress : undefined),
        callback: (r) =>
          r.access_token && google.accounts.oauth2.hasGrantedAllScopes(r, readonly, ...(sync ? [appdata] : []))
            ? resolve(r)
            : fail(),
        error_callback: fail,
      });
      token.requestAccessToken();
    });
    signal.throwIfAborted();
    const next = { key: auth.access_token, expiry: Date.now() + Number(auth.expires_in) * 1000 - 30000, sync };
    const { user } = await json("about", { fields: "user(permissionId,emailAddress,displayName)" }, next, signal);
    if (!user?.permissionId || ((last || sync) && user.permissionId !== (last?.id || account?.permissionId)))
      throw Error("同じGoogleアカウントを選んでください。");
    const same = account?.permissionId === user.permissionId;
    const lib = same ? null : await profile(user.permissionId);
    signal.throwIfAborted();
    if (last && read(rememberedKey, null)?.id !== last.id) throw Error("接続が変更されました。");
    if (account && !same) disconnect();
    const signedAtStart = signed();
    session = next;
    account = user;
    schedule(next);
    write(clientKey, client);
    write(rememberedKey, { client, id: user.permissionId, email: user.emailAddress, sync });
    retry.hidden = true;
    if (lib) {
      install(lib);
      if (lib.folders.length) void refreshIndex();
    }
    else if (!signedAtStart) render();
    scheduleAuto();
    redraw?.();
  }
  function signed(auth = session) {
    return auth && auth.expiry > Date.now();
  }
  async function request(path, query, auth = session, options = {}) {
    if (!signed(auth)) throw Error("Googleに再接続してください。");
    const url = new URL(path, base);
    if (url.origin !== "https://www.googleapis.com") throw Error("接続先が不正です。");
    url.search = new URLSearchParams(query);
    const response = await fetch(url, {
      ...options,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      headers: { ...options.headers, Authorization: "Bearer " + auth.key },
    });
    if (response.status === 401) {
      auth.expiry = 0;
      expired(auth);
      throw Error("Googleの認証期限が切れました。再ログインしてください。");
    }
    if (!response.ok)
      throw Error(
        {
          403: "アクセス権、Drive APIの有効化と利用上限をご確認ください。",
          404: "見つかりません。フォルダや共有設定を確認してください。",
          429: "利用上限に達しました。時間をおいて再試行してください。",
        }[response.status] || "Drive API エラー " + response.status,
      );
    return response;
  }
  async function json(path, q, auth, signal) {
    return (await request(path, q, auth, { signal })).json();
  }
  async function scan(folders, signal, progress, unavailable) {
    const roots = [], links = new Map();
    for (const root of folders) {
      if (!valid(root.id)) throw Error("フォルダIDを確認してください。");
      const info = await json("files/" + root.id, {
        fields:"id,name,mimeType,trashed", supportsAllDrives:true
      }, session, signal);
      if (info.trashed || info.mimeType !== folderType)
        throw Error("フォルダを確認できません。移動先や共有設定を確認してください。");
      roots.push({id:root.id, name:info.name});
    }
    folders = roots;
    const queue = folders.map((f) => ({id:f.id, path:f.name})),
      visited = new Set(),
      files = new Map();
    for (const {id:parent, path} of queue) {
      if (visited.has(parent)) continue;
      visited.add(parent);
      if (!valid(parent)) throw Error("フォルダIDを確認してください。");
      let pageToken;
      const children = [];
      do {
        const result = await json(
          "files",
          {
            q: "'" + parent + "' in parents and trashed = false",
            fields:
              "nextPageToken,incompleteSearch,files(id,name,mimeType,size,modifiedTime,thumbnailLink,capabilities(canDownload))",
            pageSize: 1000,
            spaces: "drive",
            supportsAllDrives: true,
            includeItemsFromAllDrives: true,
            ...(pageToken ? { pageToken } : {}),
          },
          session,
          signal,
        );
        if (result.incompleteSearch) throw Error("検索が完了しませんでした。再検索してください。");
        if (unavailable) for (const f of result.files)
          if (f.capabilities?.canDownload === false) unavailable.add("gdrive:" + f.id);
        children.push(...result.files);
        pageToken = result.nextPageToken;
      } while (pageToken);
      const extra = new Map(), numbered = new Map();
      const number = stem => stem.match(/^#\d+(?=-|$)/)?.[0];
      function related(name) {
        const stem = name.replace(/\.[^.]+$/, ""), id = number(stem);
        const matches = [...(extra.get(stem) || [])];
        if (id) {
          if (stem !== id) matches.push(...(extra.get(id) || []));
          for (const other of numbered.get(id) || [])
            if (other !== stem) matches.push(...extra.get(other));
        }
        return matches;
      }
      for (const f of children) {
        if (!valid(f.id)) continue;
        if (f.mimeType === folderType) queue.push({id:f.id, path:path + "/" + f.name});
        if (!/\.(txt|lrc|vtt|jpg|jpeg|png|webp)$/i.test(f.name)) continue;
        const stem = f.name.replace(/\.[^.]+$/, "");
        if (f.capabilities?.canDownload === false) continue;
        if (!extra.has(stem)) {
          extra.set(stem, []);
          const id = number(stem);
          if (id && id !== stem) {
            if (!numbered.has(id)) numbered.set(id, []);
            numbered.get(id).push(stem);
          }
        }
        if (f.thumbnailLink) links.set(f.id, f.thumbnailLink);
        extra.get(stem).push({ id: f.id, name: f.name, size: f.size, modifiedTime:f.modifiedTime });
      }
      for (const group of numbered.values()) group.sort();
      const priority = f => ["lrc","vtt","txt","jpg","jpeg","png","webp"].indexOf(ext(f.name).toLowerCase());
      for (const group of extra.values()) group.sort((a,b) => priority(a)-priority(b) || a.id.localeCompare(b.id));
      for (const f of children) {
        if (
          !valid(f.id) ||
          !media.test(f.name) ||
          f.mimeType.startsWith("application/vnd.google-apps.") ||
          f.capabilities?.canDownload === false
        )
          continue;
        files.set(f.id, {
          id: f.id,
          name: f.name,
          folderPath: path,
          size: f.size,
          modifiedTime: f.modifiedTime,
          extra: related(f.name),
        });
      }
      progress(visited.size + "フォルダを検索　" + files.size + "件");
    }
    signal?.throwIfAborted();
    previews = links;
    previewUntil = Date.now() + 45 * 60000;
    return { folders, files: [...files.values()] };
  }
  async function blob(f, signal, range) {
    if (!valid(f.id)) throw Error("ファイルIDが不正です。");
    const owner = account;
    const auth = session;
    const response = await request("files/" + f.id, { alt: "media", supportsAllDrives: true }, auth, {
      signal,
      headers: range ? { Range: "bytes=" + range } : {},
    });
    if (range && response.status !== 206 && Number(f.size) > 8388608) {
      await response.body?.cancel();
      throw Error("部分読み込みに対応していません。");
    }
    const data = await response.blob();
    if (owner?.permissionId !== account?.permissionId) throw Error("接続が変更されました。");
    return new File([data], f.name, {
      type:
        { MP3: "audio/mpeg", M4A: "audio/mp4", MP4: "video/mp4", WEBM: "video/webm", FLAC: "audio/flac" }[
          ext(f.name)
        ] || data.type,
      lastModified: Date.parse(f.modifiedTime) || 0,
    });
  }
  // タグ確認では音声全体を転送しない。ID3v2の先頭部分のみ取得。
  async function head(f, signal) {
    const first = await blob(f, signal, "0-65535");
    const h = new Uint8Array(await first.slice(0, 10).arrayBuffer());
    if (String.fromCharCode(...h.slice(0, 3)) !== "ID3") return first;
    const n = h.slice(6).reduce((a, b) => a * 128 + b, 0) + 10;
    if (n > 8388608) throw Error("タグが8MBを超えています。");
    if (n <= first.size) return first;
    const rest = await blob(f, signal, first.size + "-" + (n - 1));
    return new File([first, rest], f.name);
  }
  const format = (id) => (index.has(id) ? ext(index.get(id).name) : "Google Drive");
  const chunk = 2 * 1024 * 1024, cache = new Map(), inflight = new Map();
  let stream, progress, warming, workerReady;
  function clearMedia() {
    cancel();
    cache.clear();
  }
  function discardWarm() {
    const old = warming;
    warming = null;
    if (!old) return;
    old.controller.abort();
    old.release?.();
    if (old.media) {
      old.media.onloadedmetadata = old.media.onerror = null;
      old.media.removeAttribute("src");
      old.media.load();
    }
  }
  function cancel(keepId = null) {
    playback?.abort();
    if (!keepId || warming?.id !== keepId || warming?.file !== index.get(keepId) ||
        !warming?.media || warming.media.error || !signed()) discardWarm();
    stream = null;
    for (const [key, job] of inflight) if (job.signal.aborted) inflight.delete(key);
    progress?.remove();
    progress = null;
  }
  function report(done, total, signal) {
    if (signal.aborted) return;
    if (!progress) {
      progress = el("div");
      progress.className = "driveProgress";
      progress.setAttribute("role", "status");
      $("screen").append(progress);
    }
    const mb = n => (n / 1e6).toFixed(1) + " MB";
    progress.textContent = "読み込み中　" + mb(done) + (total ? " / " + mb(total) : "");
  }
  function keyFor(f, start) {
    return JSON.stringify([account.permissionId, f.id, f.modifiedTime, f.size, start]);
  }
  function block(f, start, signal) {
    const key = keyFor(f, start);
    if (cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key);
      cache.set(key, hit);
      return Promise.resolve(hit);
    }
    const pendingBlock = inflight.get(key);
    if (pendingBlock && !pendingBlock.signal.aborted) return pendingBlock.promise;
    const end = Math.min(start + chunk, Number(f.size)) - 1;
    const job = blob(f, signal, start + "-" + end).then(data => {
      signal.throwIfAborted();
      if (data.size !== end - start + 1) throw Error("部分読み込みに失敗しました。");
      cache.set(key, data);
      if (cache.size > 16) cache.delete(cache.keys().next().value);
      return data;
    }).finally(() => {
      if (inflight.get(key)?.promise === job) inflight.delete(key);
    });
    inflight.set(key, {promise: job, signal});
    return job;
  }
  async function serveBlock(event) {
    const port = event.ports[0], msg = event.data;
    const item = msg?.url === stream?.url ? stream : warming;
    if (!port || msg?.type !== "drive-range") return;
    try {
      if (!item || event.source !== navigator.serviceWorker.controller || item.url !== msg.url || !signed())
        throw Error();
      const {file, signal} = item, size = Number(file.size), offset = msg.offset;
      if (offset === -1) return port.postMessage(size);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= size) throw Error();
      const start = offset - offset % chunk;
      // Count distinct ranges, including metadata at the end and the requested seek point.
      if (item === warming && !item.requested.has(start)) {
        if (item.requested.size >= 8) await item.promoted;
        signal.throwIfAborted();
        item.requested.add(start);
      }
      const data = await block(file, start, signal);
      const bytes = await data.slice(offset - start).arrayBuffer();
      signal.throwIfAborted();
      if (item !== stream && item !== warming) throw Error();
      if (!item.seen.has(start)) {
        item.seen.add(start);
        item.done += data.size;
        if (item === stream) report(item.done, size, signal);
      }
      port.postMessage(bytes, [bytes]);
    } catch {
      port.postMessage(null);
    } finally {
      port.close();
    }
  }
  async function enableStream() {
    const sw = navigator.serviceWorker;
    if (!sw || !crypto.randomUUID) return false;
    if (!workerReady) {
      sw.addEventListener("message", serveBlock);
      workerReady = sw.register("./drive-worker.js", {scope:"./admin.html"})
        .then(() => sw.ready).then(() => sw.controller || new Promise(resolve =>
          sw.addEventListener("controllerchange", resolve, {once:true}))).catch(() => false);
    }
    await Promise.race([workerReady, new Promise(resolve => setTimeout(resolve, 3000))]);
    return sw.controller?.scriptURL === new URL("./drive-worker.js", location.href).href;
  }
  function createStream(file, signal) {
    const url = new URL("./admin.html/media/" + crypto.randomUUID(), location.href).href;
    return {url, file, signal, seen:new Set(), done:0};
  }
  async function prefetch(id, start = 0) {
    discardWarm();
    const file = index.get(id), connection = navigator.connection;
    if (!signed() || !file || !valid(file.id) || !Number(file.size) || connection?.saveData ||
        (ext(file.name) !== "MP4" && Number(file.size) > 32 * 1024 * 1024) ||
        connection?.type === "cellular" || /2g/.test(connection?.effectiveType)) return;
    const controller = new AbortController(), signal = controller.signal;
    const item = warming = {id, file, controller, signal};
    try {
      if (ext(file.name) !== "MP4" || !await enableStream()) {
        signal.throwIfAborted();
        await block(file, 0, signal);
        return;
      }
      signal.throwIfAborted();
      Object.assign(item, createStream(file, signal));
      item.requested = new Set();
      item.promoted = new Promise(resolve => { item.release = resolve; });
      // Keep the paused element detached. Do not start audio, lyrics, or history here.
      const media = item.media = el("video");
      media.playsInline = true;
      media.preload = "auto";
      media.onloadedmetadata = () => {
        if (item === warming && start > 0 && start < media.duration) media.currentTime = start;
      };
      media.onerror = () => { if (item === warming) discardWarm(); };
      media.src = item.url;
      media.load();
    } catch {
      if (item === warming) discardWarm();
    }
  }
  async function download(f, signal) {
    const total = Number(f.size);
    // Reuse a prefetched first block for smaller audio files too.
    if (total && total <= 32 * 1024 * 1024 && cache.has(keyFor(f, 0))) {
      const parts = [];
      try {
        for (let start = 0; start < total; start += chunk) {
          const part = await block(f, start, signal);
          parts.push(part);
          report(start + part.size, total, signal);
        }
        return new File(parts, f.name, {type:parts[0].type, lastModified:parts[0].lastModified});
      } catch { signal.throwIfAborted(); }
    }
    if (!/\.mp4$/i.test(f.name)) return blob(f, signal);
    const response = await request("files/" + f.id, {alt:"media",supportsAllDrives:true}, session, {signal});
    const reader = response.body?.getReader();
    let count = 0;
    const body = reader ? new ReadableStream({
      async pull(controller) {
        const {value, done} = await reader.read();
        if (done) return controller.close();
        count += value.length;
        report(count, total, signal);
        controller.enqueue(value);
      },
      cancel() { return reader.cancel(); }
    }) : null;
    const full = body ? await new Response(body).blob() : await response.blob();
    return new File([full], f.name, {type:"video/mp4", lastModified:Date.parse(f.modifiedTime)||0});
  }
  async function source(id) {
    if (!signed()) throw Error("設定 → 動画・音声 → Googleドライブ設定でログインしてください。");
    const f = index.get(id);
    if (!f) throw Error("Googleドライブ設定で対象フォルダを登録・再検索してください。");
    cancel(id);
    const prepared = warming;
    warming = null;
    playback = prepared?.controller || new AbortController();
    const signal = playback.signal;
    if (!valid(f.id)) throw Error("ファイルIDが不正です。");
    const size = Number(f.size);
    let url, file;
    report(prepared?.done || 0, size, signal);
    const fallback = async () => {
      signal.throwIfAborted();
      stream = null;
      try { return await download(f, signal); }
      finally { if (!signal.aborted) progress?.remove(); }
    };
    if (prepared || (ext(f.name) === "MP4" && Number.isSafeInteger(size) && size > 0 && await enableStream())) {
      signal.throwIfAborted();
      stream = prepared || createStream(f, signal);
      url = stream.url;
      prepared?.release();
      file = {name:f.name, size, lastModified:Date.parse(f.modifiedTime)||0};
    } else file = await fallback();
    const extra = f.extra || [];
    const get = (name) => {
      const item = extra.find((x) => x.name === name);
      if (!item || Number(item.size) > 10485760) throw Error("関連ファイルを取得できません。");
      return blob(item, signal);
    };
    return {
      file, url, fallback, preparedMedia: prepared?.media,
      buffering(show) { if (!signal.aborted && progress) progress.hidden = !show; },
      audioOnly: /\.(mp3|flac|m4a)$/i.test(f.name),
      images: extra.filter((x) => /\.(jpg|jpeg|png|webp)$/i.test(x.name)).map((x) => x.name),
      cover: get,
      lyrics: extra.filter((x) => /\.(txt|lrc|vtt)$/i.test(x.name)).map((x) => x.name),
      lyricFile: get,
    };
  }
  // Read small windows around MP4 box headers, skipping the video payload.
  async function embeddedCover(f) {
    const size = Number(f.size), owner = account, windows = new Map();
    if (!Number.isSafeInteger(size) || size < 16) return;
    async function part(start, end) {
      if (account !== owner || end-start > 10485760) throw Error("画像の読み込みを中止しました。");
      const data = await blob(f, undefined, start + "-" + (end-1));
      if (data.size !== end-start) throw Error("部分取得に失敗しました。");
      return data;
    }
    async function header(start, end) {
      const offset = start - start % 65536;
      if (!windows.has(offset)) {
        if (windows.size >= 16) throw Error("画像の検索範囲を超えました。");
        windows.set(offset, await part(offset, Math.min(size,offset+65552)));
      }
      return windows.get(offset).slice(start-offset,end-offset).arrayBuffer();
    }
    return audioArtwork.mp4({
      size, readCover:part, slice(start,end) { return {arrayBuffer:() => header(start,end)}; }
    });
  }
  async function smallPicture(image, width) {
    const link = previews.get(image.id);
    if (!width || !link || Date.now() >= previewUntil || Number(image.size) < 98304) return;
    const url = new URL(link);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".googleusercontent.com")) return;
    const size = url.pathname.match(/=s(\d+)(?:-|$)/);
    if (size && Number(size[1]) < width) return;
    // 署名付きURLは変更しない。認証トークンはDrive APIだけに送る。
    const response = await fetch(url, {
      credentials:"omit", referrerPolicy:"no-referrer", signal:AbortSignal.timeout(2500)
    });
    if (!response.ok) return;
    const result = await response.blob();
    if (!result.type.startsWith("image/")) return;
    const img = new Image();
    img.src = URL.createObjectURL(result);
    try {
      await img.decode();
      if (Math.max(img.naturalWidth, img.naturalHeight) >= width) return result;
    } finally { URL.revokeObjectURL(img.src); }
  }
  async function picture(id, width = 0) {
    const f = index.get(id);
    if (!f || !signed()) return;
    if (/\.mp3$/i.test(f.name)) {
      const image = await audioArtwork.mp3(await head(f)).catch(() => null);
      if (image) return image;
    }
    for (const image of f.extra || []) {
      if (!/\.(jpg|jpeg|png|webp)$/i.test(image.name) || Number(image.size) > 10485760) continue;
      const small = await smallPicture(image, width).catch(() => null);
      if (index.get(id) !== f || !signed()) return;
      if (small) return small;
      const result = await blob(image).catch(() => null);
      if (result?.size) return result;
      if (width) return; // 通信エラー時に代替画像を長期保存しない
    }
    if (/\.mp4$/i.test(f.name)) return embeddedCover(f).catch(() => null);
  }
  const syncName = "game-song-library-v1.json";
  const ratingKey = "gameSongPlayer.stars.admin";
  function snapshot() {
    if (
      storageBlocked ||
      tabsSnapshot === undefined ||
      localStorage.getItem(storage) !== lastSaved ||
      localStorage.getItem(plStorage) !== tabsSnapshot
    )
      throw Error("下書きが変更されています。再読み込みしてください。");
    return {
      version: 1,
      songs: songs.map((r) =>
        Object.fromEntries(songColumns.filter((k) => r[k] != null).map((k) => [k, String(r[k])])),
      ),
      tabs: packTabs(customTabs),
      stars: songs.filter((r) => libraryTools.score(r)).map((r) => [key(r), libraryTools.score(r)]),
      folders: [...profiles.values()],
    };
  }
  function validate(data) {
    if (
      data?.version !== 1 ||
      !Array.isArray(data.songs) ||
      !plValid(data.tabs) ||
      data.tabs.some(
        (t) => !t.id || t.id === "all" || typeof t.id !== "string" || (t.rule && !unpackTab(t).rule),
      ) ||
      new Set(data.tabs.map((t) => t.id)).size !== data.tabs.length ||
      !Array.isArray(data.stars) ||
      data.stars.some(
        (v) => !Array.isArray(v) || typeof v[0] !== "string" || !Number.isInteger(v[1]) || v[1] < 1 || v[1] > 5,
      ) ||
      !Array.isArray(data.folders) ||
      data.folders.some((f) => !valid(f.id) || typeof f.name !== "string") ||
      data.songs.some(
        (r) => !r || Object.keys(r).some((k) => !songColumns.includes(k) || typeof r[k] !== "string"),
      )
    )
      throw Error("同期データの形式が正しくありません。");
    data.songs = checkVideos(auditDraft(data.songs));
    return data;
  }
  async function remote(signal) {
    const { files } = await json(
      "files",
      {
        spaces: "appDataFolder",
        q: "name = '" + syncName + "' and trashed = false",
        orderBy: "modifiedTime desc",
        pageSize: 1,
        fields: "files(id,modifiedTime,size,version)",
      },
      session,
      signal,
    );
    return files[0];
  }
  // Enable only after the user has chosen the authoritative copy on this browser.
  let autoTimer, busySync = false, background, syncMessage = "";
  const autoKey = () => "drive.sync.v1." + read(clientKey, "") + "." + account?.permissionId;
  const autoState = () => account && read(autoKey(), {});
  const revision = file => file && file.id + ":" + (file.version || file.modifiedTime);
  async function digest(data) {
    const stable = {
      songs: data.songs.map(r => songColumns.map(k => String(r[k] ?? ""))),
      tabs: data.tabs, stars: data.stars, folders: data.folders.map(f => f.id)
    };
    const bytes = new TextEncoder().encode(JSON.stringify(stable));
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))).join("-");
  }
  function scheduleAuto(delay = 4000) {
    clearTimeout(autoTimer);
    if (session?.sync && autoState()?.enabled) autoTimer = setTimeout(autoRun, delay);
  }
  function canReceive() {
    return !active && !moving && !document.hidden && !document.querySelector("dialog[open]") &&
      !document.activeElement?.matches("input,textarea,[contenteditable=true]");
  }
  function putStatus(text) {
    syncMessage = text;
    const label = document.getElementById("driveSyncStatus");
    if (label) label.textContent = text;
  }
  async function autoRun() {
    if (!session?.sync || !signed() || !autoState()?.enabled) return;
    try {
      if (document.hidden || !navigator.onLine || !initialized || busySync || refreshing ||
          document.querySelector(".driveSettings[open]")) return;
      background = new AbortController();
      await sync(null, background.signal, putStatus);
    } catch (error) {
      if (error.name !== "AbortError") {
        const msg = "自動同期を保留　" + error.message;
        if (syncMessage !== msg) notify(msg);
        putStatus(msg);
      }
    } finally {
      background = null;
      scheduleAuto(60000);
    }
  }
  async function sync(upload, signal, progress) {
    if (busySync) throw Error("同期中です。しばらくお待ちください。");
    busySync = true;
    try { return await transfer(upload, signal, progress); }
    finally { busySync = false; }
  }
  async function transfer(upload, signal, progress) {
    const automatic = upload === null;
    if (staleTab) throw Error("別のタブで変更されました。再読み込みしてください。");
    if (!automatic) refreshing?.abort();
    if (!session?.sync || !signed()) throw Error("同期を許可してください。");
    const settings = autoKey(), state = autoState();
    if (automatic && read("drive.owner","") !== settings) return;
    const check = () => {
      signal.throwIfAborted();
      if (staleTab || !signed() || !session.sync || autoKey() !== settings ||
          (automatic && (!autoState()?.enabled || autoState().revision !== state.revision)))
        throw Error("同期設定が変わりました。");
    };
    const prev = await remote(signal);
    check();
    const local = snapshot(), hash = await digest(local);
    const remember = (hash, file) => {
      if (!write(settings, {enabled:!!state.enabled && read("drive.owner","") === settings, hash, revision:revision(file)}))
        throw Error("同期の基準を保存できません。");
      putStatus("同期済み　" + new Date().toLocaleTimeString());
    };
    if (automatic) {
      if (!prev || !state.revision || !state.hash) throw Error("手動で送信または受信してください。");
      if (state.revision === revision(prev)) {
        if (hash === state.hash) return putStatus("同期済み　" + new Date().toLocaleTimeString());
        upload = true;
      } else {
        if (hash !== state.hash) throw Error("両方に変更があります。バックアップ後に送信か受信を選んでください。");
        if (!canReceive()) return putStatus("再生・編集終了後に受信します。");
        upload = false;
      }
    }
    if (upload) {
      if (!local.songs.length) throw Error("送信する曲がありません。");
      if (
        !automatic && !confirm(
          local.songs.length +
            "曲・" +
            local.tabs.length +
            "タブを送信します。PCの相対パスを含む曲情報、タブ、評価、Driveフォルダ情報が保存されます。" +
            (prev ? "クラウドの前回分を置き換えます。" : "") +
            "続けますか？",
        )
      )
        return;
      // Drive multipart/related は境界を明示する。
      const boundary = "gsp_" + crypto.randomUUID();
      const metadata = prev ? {} : { name: syncName, parents: ["appDataFolder"] };
      const payload = new Blob(
        [metadata, local]
          .map(
            (v) =>
              "--" +
              boundary +
              "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
              JSON.stringify(v) +
              "\r\n",
          )
          .concat("--" + boundary + "--\r\n"),
      );
      if (payload.size > 33554432) throw Error("同期データが大きすぎます。");
      check();
      let etag;
      if (prev) {
        const meta = await request("files/" + prev.id, {fields:"id,version,modifiedTime"}, session, {signal});
        etag = meta.headers.get("etag");
        if (revision(await meta.json()) !== revision(prev)) throw Error("他の端末から更新されました。");
      }
      check();
      const result = await request(
        "/upload/drive/v3/files" + (prev ? "/" + prev.id : ""),
        { uploadType: "multipart", fields:"id,version,modifiedTime" },
        session,
        {
          method: prev ? "PATCH" : "POST",
          headers: { "Content-Type": "multipart/related; boundary=" + boundary, ...(etag ? {"If-Match":etag} : {}) },
          body: await payload.arrayBuffer(),
          signal,
        },
      );
      const saved = await result.json();
      check();
      remember(hash, saved);
      return "送信しました。別の端末で同じアカウントにログインし、受信してください。";
    }
    if (!prev) throw Error("同期データがありません。先に元の端末から送信してください。");
    if (Number(prev.size) > 33554432) throw Error("同期データが大きすぎます。");
    const data = validate(await json("files/" + prev.id, { alt: "media" }, session, signal));
    if (
      !automatic && !confirm(
        new Date(prev.modifiedTime).toLocaleString() +
          " のデータを受信します。\nこの端末の下書き " +
          local.songs.length +
          "曲 → " +
          data.songs.length +
          "曲、タブ " +
          local.tabs.length +
          "件 → " +
          data.tabs.length +
          "件。評価とDriveフォルダ設定も置き換え、再読み込みします。端末だけの変更は失われます。受信後はGoogleへの再接続を試みます。続けますか？",
      )
    )
      return;
    check();
    const incoming = await digest(data);
    check();
    if (automatic && incoming === hash) return remember(hash, prev);
    const lib = await scan(data.folders, signal, progress);
    compareIndex(lib);
    if (revision(await remote(signal)) !== revision(prev)) throw Error("受信中にクラウドが変更されました。");
    check();
    signal.throwIfAborted();
    const before = library();
    const owner = account.permissionId;
    await profile(owner, lib);
    const rollback = [];
    try {
      check();
      if (automatic && !canReceive()) throw Error("再生・編集終了後に再試行します。");
      if (JSON.stringify(snapshot()) !== JSON.stringify(local))
        throw Error("受信中に変更がありました。もう一度お試しください。");
      for (const [k, v] of [
        [storage, encodeSongRows(data.songs)],
        [storage + ".empty", String(!data.songs.length)],
        [plStorage, JSON.stringify(data.tabs)],
        [ratingKey, JSON.stringify(data.stars)],
      ]) {
        rollback.push([k, localStorage.getItem(k)]);
        localStorage.setItem(k, v);
      }
      remember(incoming, prev);
    } catch (error) {
      for (const [k, v] of rollback.reverse())
        v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
      await profile(owner, before);
      throw error;
    }
    location.reload();
  }
  function compareIndex(data) {
    const changes = data.changes = [];
    const label = f => [f.folderPath, f.name].filter(Boolean).join("/");
    const remaining = new Map(index);
    for (const f of data.files) {
      const id = "gdrive:" + f.id, old = remaining.get(id);
      if (!old) changes.push(["新規", label(f)]);
      else if (label(old) !== label(f)) changes.push(["移動・改名", label(old) + " → " + label(f)]);
      else if (old.modifiedTime !== f.modifiedTime || JSON.stringify(old.extra)!==JSON.stringify(f.extra))
        changes.push(["更新", label(f)]);
      remaining.delete(id);
    }
    for (const f of remaining.values()) changes.push(["未検出", label(f)]);
  }
  // Refresh once after login. Never delete registered songs when a file disappears.
  async function refreshIndex() {
    refreshing?.abort();
    const task = refreshing = new AbortController();
    const owner = account.permissionId;
    try {
      const data = await scan([...profiles.values()], task.signal, () => {});
      task.signal.throwIfAborted();
      compareIndex(data);
      if (!data.changes.length && JSON.stringify(data.folders) === JSON.stringify([...profiles.values()])) return;
      await profile(owner, data);
      task.signal.throwIfAborted();
      install(data);
      redraw?.();
      if (differences.length) notify("Googleドライブの変更 " + differences.length + "件　設定で確認できます。");
    } catch (error) {
      if (!task.signal.aborted) notify("Driveの再検索を保留　" + error.message);
    } finally {
      if (refreshing === task) refreshing = null;
    }
  }
  function open() {
    const d = modal("Googleドライブ設定");
    d.className = "mediaTools driveSettings";
    const input = el("input"),
      folder = el("input"),
      status = el("p"),
      who = el("p"),
      list = div("driveFolders");
    input.placeholder = "ウェブ用クライアントID";
    input.value = read(clientKey, "");
    folder.placeholder = "GoogleドライブのフォルダURLまたはID";
    for (const i of [input, folder]) {
      i.autocomplete = "off";
      i.setAttribute("aria-label", i.placeholder);
    }
    status.setAttribute("role", "status");
    const say = (s) => (status.textContent = s);
    const controls = div("driveControls");
    const cancel = btn("中止", () => work?.abort());
    cancel.hidden = true;
    let work;
    d.addEventListener("close", () => work?.abort());
    const button = (label, fn) =>
      btn(label, async () => {
        if (work) return;
        work = new AbortController();
        const signal = work.signal;
        status.scrollIntoView({ block: "nearest" });
        for (const b of d.querySelectorAll("input,button:not(.close)")) b.disabled = true;
        cancel.disabled = false;
        cancel.hidden = false;
        say("処理中…");
        try {
          const message = await fn(signal);
          say(message || "");
        } catch (e) {
          say(e.name === "AbortError" ? "中止しました。" : e.message);
        } finally {
          work = null;
          cancel.hidden = true;
          for (const b of d.querySelectorAll("input,button")) b.disabled = false;
          draw();
        }
      });
    const login = button("Googleでログイン", (signal) => authorize(input.value.trim(), false, signal));
    login.className = "primary";
    const logout = button("接続を解除", () => {
      forget();
      disconnect();
      return "自動再接続を解除しました。登録曲は残ります。";
    });
    let verified, absent = [];
    const missing = btn("", () => {
      const stamp = verified;
      localMedia.reviewMissing("Googleドライブ", absent,
        () => signed() && stamp === indexRevision && stamp === verified && !work,
        text => { const kept = new Set(songs); absent = absent.filter(r => kept.has(r)); say(text); draw(); });
    });
    async function rebuild(folders, signal, review = false) {
      verified = null;
      const owner = account.permissionId;
      refreshing?.abort();
      const unavailable = new Set();
      const data = await scan(folders, signal, say, unavailable);
      signal.throwIfAborted();
      compareIndex(data);
      if (account?.permissionId !== owner) throw Error("接続が変更されました。");
      await profile(owner, data);
      signal.throwIfAborted();
      if (account?.permissionId !== owner) throw Error("接続が変更されました。");
      install(data);
      if (review && folders.length) {
        verified = indexRevision;
        absent = songs.filter(r => {
          const id = driveId(r.動画URL);
          return id && !index.has(id) && !unavailable.has(id);
        });
      }
      scheduleAuto();
      folder.value = "";
      return "検索完了　" + data.files.length + "件";
    }
    const add = button("フォルダを追加", async (signal) => {
      const text = folder.value.trim();
      let id = text;
      if (text.startsWith("https://")) {
        const u = new URL(text);
        id = u.hostname === "drive.google.com" && u.pathname.match(/\/folders\/([\w-]+)/)?.[1];
      }
      if (!valid(id)) throw Error("フォルダのリンクまたはIDを入力してください。");
      if (profiles.has(id)) throw Error("登録済みのフォルダです。");
      return rebuild([...profiles.values(), { id }], signal);
    });
    const changes = el("details");
    function showChanges() {
      const counts = new Map();
      for (const [kind] of differences) counts.set(kind, (counts.get(kind)||0)+1);
      const summary = el("summary", "前回の検索結果　" +
        ([...counts].map(([k,n]) => k+" "+n+"件").join("　") || "変更なし"));
      const rows = div("driveChanges");
      const more = btn("続きを表示", page);
      let cursor = 0;
      function page() {
        for (const [kind, text] of differences.slice(cursor,cursor+100))
          rows.append(el("p", kind + "　" + text));
        cursor += 100;
        more.hidden = cursor >= differences.length;
      }
      page();
      changes.replaceChildren(summary, el("p","未検出には削除・移動・共有解除などが含まれます。登録曲は自動削除しません。「再検索」で未検出の登録曲を確認できます。"), rows, more);
    }
    const rescan = button("再検索", (signal) => rebuild([...profiles.values()], signal, true));
    const exportList = button("Googleドライブ一覧をExcel出力", async (signal) => {
      if (!window.XLSX) throw Error("Excelライブラリを読み込めません。ページを再読み込みしてください。");
      // 旧版の検索結果にはフォルダ名がないため、初回のみ補う。
      if ([...index.values()].some(f => !f.folderPath))
        await rebuild([...profiles.values()], signal);
      signal.throwIfAborted();
      if (!index.size) return "対象の動画・音声がありません。";
      const known = new Map(songs.map(song => [key(song), song]));
      let added = 0;
      const rows = Array.from(index, ([id, f]) => {
        const song = known.get(id);
        if (!song) added++;
        return {
          ...song,
          登録状況: song ? "登録済み" : "未登録",
          ファイル名: f.name,
          フォルダ名: f.folderPath,
          ファイル形式: ext(f.name),
          ファイルID: f.id,
          動画URL: id,
          曲名: song?.曲名 || fileTitle(f),
        };
      });
      const compare = new Intl.Collator("ja", {numeric:true}).compare;
      rows.sort((a,b) => compare(a.フォルダ名,b.フォルダ名) || compare(a.ファイル名,b.ファイル名));
      writeSongSheet(rows, "GoogleDrive一覧.xlsx",
        ["登録状況", "ファイル名", "フォルダ名", "ファイル形式", "ファイルID", "動画URL", "曲名", "歌手名"]);
      return "Excel出力　" + rows.length + "件（未登録 " + added + "件）";
    });
    function fileTitle(f) {
      return f.name.replace(/\.[^.]+$/, "").trim() || f.name;
    }
    const register = button("未登録の曲を追加", () => {
      const known = new Set(songs.map(key)),
        rows = [];
      for (const [id, f] of index)
        if (!known.has(id)) rows.push({ 曲名: fileTitle(f), 動画URL: id });
      if (!rows.length) return "すべて登録済みです。";
      if (!confirm(rows.length + "曲をファイル名で下書きに追加しますか？")) return;
      applyDraft([...songs, ...normalizeRows(rows)], "Driveから" + rows.length + "曲追加");
      return rows.length + "曲を追加しました。";
    });
    register.className = "primary";
    const tags = button("MP3タグで補完", async (signal) => {
      const targets = songs.filter((r) => format(key(r)) === "MP3");
      if (!targets.length) return "登録済みのMP3がありません。";
      if (
        !confirm(
          targets.length +
            "曲のタグを読み込み、空欄とファイル名から付けた曲名を補完します。大量の通信が発生する場合があります。続けますか？",
        )
      )
        return;
      const mapping = mediaTools.currentMapping(),
        updates = new Map();
      let count = 0,
        failed = 0;
      for (const r of targets) {
        const f = index.get(key(r));
        say("MP3タグを確認中　" + ++count + " / " + targets.length);
        try {
          const values = await audioArtwork.mp3Tags(await head(f, signal), mapping);
          const next = { ...r };
          for (const [k, v] of Object.entries(values))
            if (!r[k] || (k === "曲名" && r[k] === f.name.slice(0, -4).trim())) next[k] = v;
          if (JSON.stringify(next) !== JSON.stringify(r)) updates.set(r, next);
        } catch (e) {
          if (!signed() || signal.aborted) throw e;
          failed++;
        }
      }
      signal.throwIfAborted();
      if (updates.size)
        applyDraft(
          songs.map((r) => updates.get(r) || r),
          "Driveのタグを補完",
        );
      return "更新 " + updates.size + "曲　読込失敗 " + failed + "曲";
    });
    const permit = button("端末間同期を許可", (signal) => authorize(input.value.trim(), true, signal));
    const send = button("この端末から送信", (s) => sync(true, s, say));
    const receive = button("この端末で受信", (s) => sync(false, s, say));
    const toggle = el("input");
    toggle.type = "checkbox";
    toggle.style.width = "auto";
    const label = el("label");
    label.append(toggle, " この端末で自動同期");
    const stateLabel = el("p");
    stateLabel.id = "driveSyncStatus";
    toggle.onchange = () => {
      const state = autoState();
      if (!state?.revision || !state.hash) {
        toggle.checked = false;
        return putStatus("まず、この端末から送信するか、他の端末のデータを受信してください。");
      }
      if (toggle.checked && !confirm("曲情報（PCの相対パスを含む）、タブ、評価、フォルダ設定を自動で送受信します。受信時は画面を再読み込みします。続けますか？")) {
        toggle.checked = false;
        return;
      }
      if (toggle.checked && !write("drive.owner", autoKey())) {
        toggle.checked = false;
        return;
      }
      if (!write(autoKey(), {...state, enabled:toggle.checked})) toggle.checked = !!state.enabled;
      if (!toggle.checked) background?.abort();
      putStatus(toggle.checked ? "自動同期を有効にしました。" : "自動同期を停止しました。");
      scheduleAuto(1000);
    };
    const syncRow = div("driveSync", div("row", send, receive), label, stateLabel);
    function draw() {
      const ok = signed();
      input.disabled = !!ok;
      login.hidden = !!ok;
      logout.hidden = !account && !read(rememberedKey, null);
      controls.hidden = !ok;
      who.textContent = ok
        ? (account.emailAddress || account.displayName || "接続中") + "　検出 " + index.size + "件"
        : "未接続";
      missing.hidden = !ok || verified !== indexRevision || !absent.length;
      missing.textContent = "未検出の登録曲を確認（" + absent.length + "曲）";
      showChanges();
      list.replaceChildren();
      for (const f of profiles.values()) {
        const remove = button("解除", (signal) => {
          if (!confirm(f.name + " を検索対象から外します。下書きの曲は残ります。")) return;
          return rebuild(
            [...profiles.values()].filter((x) => x.id !== f.id),
            signal,
          );
        });
        list.append(div("row", el("span", f.name), remove));
      }
      permit.hidden = !!session?.sync;
      syncRow.hidden = !session?.sync;
      toggle.checked = !!autoState()?.enabled && read("drive.owner","") === autoKey();
      stateLabel.textContent = syncMessage || (toggle.checked ? "自動同期中" : "初回は送信または受信後に自動同期を有効にできます。");
      exportList.disabled = register.disabled = !index.size;
      tags.disabled = !index.size;
    }
    controls.append(
      el("h3", "音楽フォルダ"),
      list,
      folder,
      div("row", add, rescan), missing, changes,
      el("p", "共有フォルダも指定できます。サブフォルダを含めて検索し、同じファイルIDは1曲にまとめます。"),
      div("row", register, tags),
      div("row", exportList),
      el("p", "検索結果を未登録の曲も含めて出力します。動画URLは変えずに曲情報を編集し、Excel入力の「追加・更新」で取り込んでください。「全更新」では一覧にない曲が削除対象になります。"),
      el("h3", "端末間同期"),
      el(
        "p",
        "同じGoogleアカウントのアプリ専用領域を使います。受信時は下書き・タブ・評価とDriveフォルダ設定を置き換えます。先にバックアップをおすすめします。",
      ),
      permit,
      syncRow,
    );
    d.append(
      el(
        "p",
        "Google Drive APIで音楽を読み取ります。Googleの閲覧許可はドライブ全体に及びます。元のファイルは変更しません。前回のアカウントをこのブラウザに記憶し、自動で再接続を試みます。「接続を解除」で停止できます。",
      ),
      input,
      div("row", login, logout),
      who,
      status,
      cancel,
      controls,
    );
    redraw = () => { if (!work) draw(); };
    d.addEventListener("close", () => { redraw = null; });
    draw();
    identity().catch((e) => say(e.message));
  }
  return { fileName: id => index.get(id)?.name, changed: () => scheduleAuto(), start, forget, open, prefetch, source, cancel, format, picture, version(id) {
    const file = index.get(id);
    return signed() && file && JSON.stringify(["drive3", account.permissionId, file.modifiedTime, file.size, file.extra?.filter(x => /\.(jpg|jpeg|png|webp)$/i.test(x.name))]);
  } };
})();

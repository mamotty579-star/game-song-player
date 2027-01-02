// GitHub Pages では、パスワードから導いた鍵で管理画面の本文を復号する。
// サーバー側のアクセス制御や、ブラウザ内の下書きの暗号化は行わない。
(() => {
  const sessionName = "gameSongPlayer.adminSession.v1";
  const form = document.getElementById("loginForm");
  const password = document.getElementById("adminPassword");
  const reveal = document.getElementById("showPassword");
  const submit = document.getElementById("loginSubmit");
  const message = document.getElementById("loginMessage");
  const payload = decode(document.getElementById("adminContent").textContent.trim());
  const salt = payload.slice(0, 16);
  const iv = payload.slice(16, 28);
  const scripts = [
    "vendor/xlsx-0.20.3.min.js",
    "demo.js?v=34",
    "vendor/fflate-0.8.2.min.js",
    "library-data.js?v=95",
    "local-media.js?v=104",
    "audio-artwork.js?v=103",
    "mp3-cover.js?v=89",
    "media-tools.js?v=89",
    "drive.js?v=108",
    "library.js?v=106",
    "excel.js?v=98",
    "admin-review.js?v=82",
    "admin.js?v=101",
    "tabs.js?v=101",
    "positions.js?v=77",
    "lyrics.js?v=95",
    "sound-tools.js?v=86",
    "lyric-editor.js?v=77",
    "equalizer.js?v=77",
    "web-credits.js?v=109",
    "mp3-suggestions.js?v=109",
    "library-tools.js?v=108",
    "playback.js?v=107",
  ];

  let dark = matchMedia("(prefers-color-scheme:dark)").matches;
  try {
    dark = JSON.parse(localStorage.getItem("gameSongPlayer.dark")) ?? dark;
  } catch {}
  document.documentElement.dataset.theme = dark ? "dark" : "light";

  function decode(text) {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  }
  async function derive(value) {
    const material = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(value),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    return new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
        material,
        256,
      ),
    );
  }
  function asKey(bytes) {
    return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["decrypt"]);
  }
  async function decrypt(key) {
    const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, payload.subarray(28));
    return new TextDecoder().decode(data);
  }
  // パスワードや鍵のバイト列を永続化せず、取り出し不可の CryptoKey を保存する。
  function savedKey(action, key) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("gameSongPlayer.login", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("keys");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction("keys", action === "get" ? "readonly" : "readwrite");
          const store = tx.objectStore("keys");
          const req = action === "put" ? store.put(key, "admin") : store[action]("admin");
          tx.oncomplete = () => resolve(req.result);
          tx.onabort = () => reject(tx.error);
        } catch (e) {
          reject(e);
        } finally {
          db.close();
        }
      };
    });
  }
  const logoutKey = sessionName + ".logout";
  function forget() {
    try { sessionStorage.removeItem(sessionName); } catch {}
  }
  let persistentLogin = false;
  async function logout() {
    try {
      await savedKey("delete");
    } catch {
      if (persistentLogin) {
        alert("ログイン情報を削除できませんでした。サイトの保存設定を確認してください。");
        return;
      }
    }
    if (typeof drive !== "undefined") drive.forget();
    forget();
    try { localStorage.setItem(logoutKey, String(Date.now())); } catch {}
    document.documentElement.hidden = true;
    location.reload();
  }
  window.addEventListener("storage", (event) => {
    if (event.key === logoutKey || event.key === null) {
      forget();
      if (document.body.hasAttribute("data-admin")) location.reload();
    }
  });
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.async = false;
      script.onload = resolve;
      script.onerror = reject;
      script.src = src;
      document.head.append(script);
    });
  }
  async function mount(markup) {
    const page = document.createElement("template");
    page.innerHTML = markup.replaceAll("関連ブランド", "関係ブランド");
    // 保存済みの管理画面テンプレートに残る旧ボタンを挿入前に除く。
    const root = page.content;
    root.getElementById("newSong").textContent = "曲を登録";
    root.getElementById("selectionMenu").after(root.getElementById("addall"));
    root.querySelector(".addTools")?.remove();

    // 検索をログインやAPIキーとは別のフォームとして、DOMに挿入する前に定義する。
    const query = root.getElementById("query");
    const search = document.createElement("form");
    search.setAttribute("role", "search");
    search.autocomplete = "off";
    search.onsubmit = (e) => e.preventDefault();
    query.type = "search";
    query.name = "q";
    query.autocomplete = "off";
    const label = query.closest("label") || query;
    label.before(search);
    search.append(label);

    const oldKey = root.getElementById("auditKey");
    const keyInput = createApiKeyInput(oldKey.placeholder);
    keyInput.id = oldKey.id;
    oldKey.replaceWith(keyInput);

    for (const node of root.querySelectorAll("#addNow, #help, #guide, #shuffle, #upNext")) node.remove();
    root.querySelector("#filterId")?.closest("label")?.remove();
    for (const option of root.querySelectorAll("#sort option")) {
      if (!option.value) option.textContent = "登録順";
      else if (option.value === "曲ID") option.remove();
      else if (option.value === "shuffle") {
        option.hidden = option.disabled = false;
        option.textContent = "シャッフル";
      }
    }
    for (const node of root.querySelectorAll("#importDialog p, #importDialog li")) {
      if (!node.textContent.includes("曲ID")) continue;
      node.textContent =
        node.tagName === "LI"
          ? "通常の追加・更新では入力ファイルに含まれていない曲も残ります。"
          : "「動画URL」列のURLまたはファイルIDで照合し、一致する曲は更新します。URLの空欄は読み飛ばし、ファイル内に重複があると取り込みを中止します。";
    }
    for (const note of root.querySelectorAll("#auditDialog p")) {
      if (note.firstChild?.nodeType === Node.TEXT_NODE)
        note.firstChild.data = note.firstChild.data.replace("全登録曲を対象に", "登録したYouTube動画を対象に");
    }
    const tip = document.createElement("p");
    tip.textContent = "動画URLにはYouTubeのURLまたは動画・音声ファイルのID（例　#00005、#Key/曲.mp3）を入力してください。";
    root.querySelector("#importDialog h2")?.after(tip);
    // 認証後のテンプレートにデータ管理とフッターの最新の項目を組み込む。
    const dialogs = document.getElementById("adminDialogs").content;
    const legal = root.getElementById("legal");
    if (legal) {
      legal.querySelectorAll('a[href*="mamo_jap"]').forEach((link) => link.remove());
      legal.innerHTML = legal.innerHTML.replaceAll("@mamo_jap", "");
      dialogs.getElementById("legal").remove();
    }
    root.getElementById("contact")?.remove();
    root.append(dialogs);
    function button(id, label) {
      const b = document.createElement("button");
      b.type = "button";
      b.id = id;
      b.textContent = label;
      return b;
    }
    const menu = root.getElementById("dataMenu");
    menu.textContent = "バックアップ・復元";
    for (const item of root.querySelectorAll("#terms, #contactMenu, footer a, footer button")) {
      if (item.matches("#terms, #contactMenu") || /^(利用規約|お問い合わせ)/.test(item.textContent.trim()))
        item.remove();
    }
    menu.after(button("terms", "利用規約"), button("contactMenu", "お問い合わせ"));
    const backup = root.getElementById("adminBackup");
    const restore = root.getElementById("adminRestore");
    const actions = document.createElement("div");
    actions.className = "row";
    backup.before(actions);
    const file = root.getElementById("adminFile");
    if (backup.contains(file) || restore.contains(file)) actions.after(file);
    backup.textContent = "バックアップ";
    restore.textContent = "復元";
    actions.append(backup, restore, button("adminReset", "リセット"));
    document.body.replaceChildren(root);
    document.body.dataset.admin = "";
    document.title = "ゲームソング管理画面";
    document.getElementById("logout").onclick = logout;
    // 戻る・進むでログアウト前の操作画面が表示されないようにする。
    window.addEventListener("pagehide", () => {
      document.documentElement.hidden = true;
    });
    window.addEventListener("pageshow", (e) => {
      if (e.persisted) location.reload();
    });
    try {
      await Promise.all(scripts.map(loadScript));
      drive.start();
    } catch {
      document.getElementById("status").textContent =
        "読み込みに失敗しました。ページを再読み込みしてください。";
    }
  }
  function busy(state) {
    password.disabled = reveal.disabled = submit.disabled = state;
    submit.textContent = state ? "確認中…" : "ログイン";
  }
  function show(visible) {
    password.type = visible ? "text" : "password";
    reveal.setAttribute("aria-pressed", String(visible));
    reveal.setAttribute("aria-label", visible ? "パスワードを隠す" : "パスワードを表示");
  }
  reveal.onclick = () => show(password.type === "password");
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    busy(true);
    show(false);
    message.textContent = "";
    let bytes, key, markup;
    try {
      bytes = await derive(password.value);
      key = await asKey(bytes);
      markup = await decrypt(key);
    } catch (err) {
      message.textContent =
        err.name === "OperationError"
          ? "パスワードが違います。"
          : "認証できません。ページを再読み込みしてください。";
      busy(false);
      password.focus();
      return;
    } finally {
      password.value = "";
    }
    let remembered = false;
    if (document.getElementById("rememberAdmin").checked) {
      try {
        await savedKey("put", key);
        persistentLogin = remembered = true;
        forget();
      } catch {
        alert("このブラウザではログイン状態を保存できません。このタブでのみログインします。");
      }
    }
    if (!remembered) {
      try { sessionStorage.setItem(sessionName, btoa(String.fromCharCode(...bytes))); } catch {}
    }
    bytes.fill(0);
    await mount(markup);
  };

  async function restore() {
    if (!window.crypto?.subtle) {
      message.textContent = "HTTPSに対応したブラウザで開いてください。";
      return;
    }
    let markup;
    try {
      const saved = await savedKey("get").catch(() => null);
      const temporary = !saved && sessionStorage.getItem(sessionName);
      persistentLogin = !!saved;
      if (saved || temporary) markup = await decrypt(saved || await asKey(decode(temporary)));
    } catch {
      if (persistentLogin) await savedKey("delete").catch(() => {});
      persistentLogin = false;
      forget();
    }
    if (markup) await mount(markup);
    else busy(false);
  }
  restore();
})();

// パスワード管理の対象になりにくい単一行のキー欄を両方のダイアログで使う。
function createApiKeyInput(placeholder) {
  const masked = CSS.supports("-webkit-text-security", "disc");
  const input = document.createElement(masked ? "textarea" : "input");
  if (masked) {
    input.rows = 1;
    input.wrap = "off";
    // スタイルシートの読み込みに失敗しても入力値を隠す。
    input.style.webkitTextSecurity = "disc";
    input.addEventListener("beforeinput", (e) => {
      if (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") e.preventDefault();
    });
    input.addEventListener("input", () => {
      if (input.value.includes("\n")) input.value = input.value.replaceAll("\n", "");
    });
    for (const event of ["copy", "cut", "dragstart"])
      input.addEventListener(event, (e) => e.preventDefault());
  } else {
    // 伏せ字に対応しない環境ではブラウザ標準のマスクを優先。
    input.type = "password";
  }
  input.className = "apiKeyInput";
  input.placeholder = placeholder;
  input.autocomplete = "off";
  input.autocapitalize = "off";
  input.setAttribute("autocorrect", "off");
  input.spellcheck = false;
  return input;
}

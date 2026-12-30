// 元のフレームを再エンコードせず、表紙1枚だけを差し替える。
const mp3Cover = (() => {
  const limit = 32 * 1024 * 1024;
  const ascii = s => new TextEncoder().encode(s);
  const number = (a, base) => a.reduce((n, b) => {
    if (b >= base) throw Error("タグのサイズが不正です。");
    return n * base + b;
  }, 0);
  const sizeBytes = (n, base) => Uint8Array.from([3,2,1,0], i => Math.floor(n / base ** i) % base);
  const bytes = async blob => new Uint8Array(await blob.arrayBuffer());
  const invalid = "未対応または破損したMP3タグのため、書き込みを中止しました。";

  async function inspect(file) {
    const h = await bytes(file.slice(0,10));
    const tagged = String.fromCharCode(...h.slice(0,3)) === "ID3";
    const version = tagged ? h[3] : 3;
    // 拡張ヘッダー・非同期化・フッター付きなどは安全のため読み取り専用。
    if (tagged && (![3,4].includes(version) || h[4] || h[5])) throw Error(invalid);
    const length = tagged ? number(h.slice(6),128) : 0;
    const offset = tagged ? 10 + length : 0;
    if (length > limit || offset + 4 > file.size) throw Error(invalid);
    const audio = file.slice(offset);
    const [a,b,c] = await bytes(audio.slice(0,4));
    if (a !== 255 || (b & 230) !== 226 || (b & 24) === 8 || (c & 12) === 12 || c >= 240)
      throw Error("MP3の音声開始位置を確認できません。");
    const tag = await bytes(file.slice(10,offset));
    const base = version === 4 ? 128 : 256;
    let pos = 0;
    const pictures = [];
    while (pos < length && tag[pos]) {
      const id = String.fromCharCode(...tag.subarray(pos,pos+4));
      if (pos+10 > length || !/^[A-Z0-9]{4}$/.test(id)) throw Error(invalid);
      const size = number(tag.subarray(pos+4,pos+8),base);
      const end = pos + 10 + size;
      if (!size || end > length || tag[pos+8] || tag[pos+9]) throw Error(invalid);
      if (id === "APIC") {
        const mimeEnd = tag.subarray(pos+11,end).indexOf(0);
        if (mimeEnd < 0 || pos+13+mimeEnd >= end) throw Error(invalid);
        pictures.push({pos,end,type:tag[pos+12+mimeEnd]});
      }
      pos = end;
    }
    if (tag.subarray(pos).some(b => b)) throw Error(invalid);
    const cover = pictures.find(pic => pic.type === 3) || pictures[0];
    return {version,base,tag,used:pos,cover,count:pictures.length,audio};
  }

  function build(info, image) {
    const {version,base,tag,used,cover,audio} = info;
    const parts = [tag.subarray(0,cover?.pos ?? used)];
    if (image) {
      const body = new Blob([new Uint8Array([0]),ascii(image.type),new Uint8Array([0,3,0]),image]);
      parts.push(ascii("APIC"),sizeBytes(body.size,base),new Uint8Array(2),body);
    }
    if (cover) parts.push(tag.subarray(cover.end,used));
    const frames = new Blob(parts);
    if (!frames.size) return audio;
    if (frames.size > limit) throw Error("タグ全体が32MBを超えるため保存できません。");
    return new Blob([ascii("ID3"),new Uint8Array([version,0,0]),sizeBytes(frames.size,128),frames,audio]);
  }

  async function same(a,b) {
    if (a.size !== b.size) return false;
    const step = 1024 * 1024;
    for (let i=0; i<a.size; i+=step) {
      const x = await bytes(a.slice(i,i+step)), y = await bytes(b.slice(i,i+step));
      for (let j=0; j<x.length; j++) if (x[j] !== y[j]) return false;
    }
    return true;
  }

  async function writeBlob(handle, blob, check) {
    const stream = await handle.createWritable({mode:"exclusive"});
    try {
      await check();
      await stream.write(blob);
      await check();
      await stream.close();
    } catch (error) {
      await stream.abort().catch(()=>{});
      throw error;
    }
  }

  async function backup(source, info) {
    const name = source.file.name + ".bak";
    let handle;
    try { handle = await source.dir.getFileHandle(name); }
    catch (e) { if (e.name !== "NotFoundError") throw e; }
    if (handle) {
      const original = await handle.getFile();
      const old = await inspect(original).catch(()=>null);
      if (!old || !await same(old.audio,info.audio))
        throw Error("既存の.bakと音声が一致しません。バックアップを別の場所に移してから再試行してください。");
      return "初回の.bakを保持しました。";
    }
    handle = await source.dir.getFileHandle(name,{create:true});
    await writeBlob(handle,source.file,async()=>{
      if ((await handle.getFile()).size) throw Error("バックアップ先が変更されました。");
    });
    if (!await same(await handle.getFile(),source.file)) throw Error("バックアップを検証できません。");
    return "元のMP3を.bakに保存しました。";
  }

  // 変更対象以外はフレーム単位で元のバイト列を維持する。
  function buildTags(info, changes) {
    const {version,base,tag,used,audio} = info;
    const parts = [], seen = new Set();
    for (let pos=0; pos<used;) {
      const end = pos + 10 + number(tag.subarray(pos+4,pos+8),base);
      let key;
      if (String.fromCharCode(...tag.subarray(pos,pos+4)) === "TXXX") {
        const enc = tag[pos+10];
        if (enc > 3) throw Error(invalid);
        const text = audioArtwork.decodeText(tag.subarray(pos+11,end),enc);
        if (!text.includes("\0")) throw Error(invalid);
        key = "TXXX:" + text.split("\0")[0].trim().toUpperCase();
      }
      if (!changes.has(key)) parts.push(tag.subarray(pos,end));
      else {
        if (seen.has(key)) throw Error(key + " が重複しています。");
        seen.add(key);
      }
      pos = end;
    }
    for (const [key,value] of changes) {
      if (!value) continue;
      if (value.length > 4096 || value.includes("\0")) throw Error(key + " の値が不正です。");
      const text = key.slice(5) + "\0" + value;
      let data;
      if (version === 4) data = new Blob([new Uint8Array([3]),ascii(text)]);
      else {
        const s = "\uFEFF" + text.replace("\0","\0\uFEFF");
        const buf = new DataView(new ArrayBuffer(s.length*2));
        for (let i=0; i<s.length; i++) buf.setUint16(i*2,s.charCodeAt(i),true);
        data = new Blob([new Uint8Array([1]),buf]);
      }
      parts.push(ascii("TXXX"),sizeBytes(data.size,base),new Uint8Array(2),data);
    }
    const frames = new Blob(parts);
    if (frames.size > limit) throw Error(invalid);
    return new Blob([ascii("ID3"),new Uint8Array([version,0,0]),sizeBytes(frames.size,128),frames,audio]);
  }

  async function writeTags(id,source,values,refresh) {
    const d = modal("MP3にGSPタグを書き込む");
    d.className = "gspWriter";
    const status = el("p","タグを確認中…");
    status.setAttribute("role","status");
    d.append(el("strong",source.file.name),status);
    try {
      const info = await inspect(source.file);
      const tags = await audioArtwork.readTags(source.file);
      if (!d.open) return;
      const rows = [];
      const list = div("gspChanges");
      for (const [name,key] of Object.entries(mediaTools.gsp)) {
        const old = tags.get(key) || "";
        const value = name === "発売日" ? normalizeDate(values[name]) : values[name];
        if (old === value) continue;
        const box = el("input");
        box.type = "checkbox";
        box.checked = !!value;
        const label = el("label");
        label.append(box,div("",el("strong",name+"　"+key.slice(5)),
          el("div",(old || "未設定")+" → "+(value || "削除"))));
        list.append(label);
        rows.push({box,key,value});
      }
      if (!rows.length) {
        status.textContent = "変更するGSPタグはありません。";
        return;
      }
      status.textContent = "選択した項目を元のMP3に保存します。初回は同じフォルダに .bak を作成します。曲情報の保存は別途必要です。";
      const footer = div("row");
      const cancel = btn("戻る",()=>d.close());
      const submit = btn("書き込む",async()=>{
        const changes = new Map(rows.filter(x=>x.box.checked).map(x=>[x.key,x.value]));
        if (!changes.size) return;
        d.oncancel = e=>e.preventDefault();
        for (const item of d.querySelectorAll("button,input")) item.disabled = true;
        try {
          const note = await save(id,source,info,null,true,changes);
          d.close();
          refresh("GSPタグを"+changes.size+"項目更新しました。"+note);
        } catch (error) {
          d.oncancel = null;
          for (const item of d.querySelectorAll("button,input")) item.disabled = false;
          status.textContent = error.message;
          d.scrollTop = 0;
        }
      });
      submit.className = "primary";
      const sync = () => { submit.disabled = !rows.some(x=>x.box.checked); };
      list.onchange = sync;
      sync();
      footer.append(cancel,submit);
      d.append(list,footer);
    } catch (error) { status.textContent = error.message; }
  }

  async function save(id,source,info,image,keep,changes) {
    const dir = source.dir;
    const permissionTarget = keep ? dir : source.handle;
    if (await permissionTarget.requestPermission({mode:"readwrite"}) !== "granted")
      throw Error("書き込みの許可が必要です。");
    const job = async () => {
      const file = source.file;
      const handle = source.handle;
      async function check() {
        if (current?.local === id && localVideo) throw Error("別の曲に切り替えてから書き込んでください。");
        const latest = await localMedia.source(id);
        if (!await handle.isSameEntry(latest.handle) || latest.file.name !== file.name ||
            latest.file.size !== file.size || latest.file.lastModified !== file.lastModified)
          throw Error("ファイルが変更されています。編集画面を開き直してください。");
      }
      await check();
      const result = changes ? buildTags(info,changes) : build(info,image);
      if (changes) {
        const tags = await audioArtwork.readTags(result);
        for (const [key,value] of changes)
          if ((tags.get(key) || "") !== value) throw Error(key+" の検証に失敗しました。");
      }
      const parsed = await inspect(result);
      if (parsed.count !== info.count + (changes ? 0 : Number(!!image) - Number(!!info.cover)) ||
          !await same(parsed.audio,info.audio)) throw Error(invalid);
      const note = keep ? await backup(source,info) : "バックアップは作成していません。";
      await writeBlob(handle,result,check);
      if (changes) {
        const written = await inspect(await handle.getFile());
        if (!await same(new Blob([written.tag]),new Blob([parsed.tag])))
          throw Error("書き込み後のタグを確認できません。バックアップをご確認ください。");
      }
      return note;
    };
    return navigator.locks ? navigator.locks.request("gameSongPlayer.mp4",job) : job();
  }

  // ID3内のMIME表記は実際の画像と異なる場合があるので、画像本体で判定する。
  async function pictureFormat(blob) {
    const h = await bytes(blob.slice(0,16));
    const signature = String.fromCharCode(...h);
    if (h[0] === 255 && h[1] === 216 && h[2] === 255) return "JPEG";
    if (h.slice(0,8).join() === "137,80,78,71,13,10,26,10") return "PNG";
    if (/^GIF8[79]a/.test(signature)) return "GIF";
    if (signature.startsWith("RIFF") && signature.slice(8,12) === "WEBP") return "WebP";
    if (signature.startsWith("BM")) return "BMP";
    if (/^ftypavi[fs]/.test(signature.slice(4))) return "AVIF";
    return "形式不明";
  }

  function capacity(n) {
    if (n < 1000) return n + " B";
    if (n < 1000000) return (n / 1000).toFixed(1) + " KB";
    return (n / 1000000).toFixed(2) + " MB";
  }

  // 透明な画像は白地に合成する。表示枠のサイズは使わない。
  async function asJpeg(img) {
    const canvas = el("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    try {
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0);
      const jpg = await new Promise(resolve => canvas.toBlob(resolve,"image/jpeg",0.95));
      if (jpg?.type !== "image/jpeg") throw Error();
      return jpg;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  async function open(id,source,refresh,initial) {
    const d = modal("MP3の埋め込み画像");
    d.className = "coverEditor";
    const box = div("editArtwork","読み込み中…");
    const message = el("p");
    message.setAttribute("role","status");
    const file = el("input");
    file.type = "file";
    file.accept = "image/png,image/jpeg";
    file.hidden = true;
    const keep = el("input");
    keep.type = "checkbox";
    keep.checked = read("mp3CoverBackup",true) !== false;
    keep.onchange = () => {
      if (!write("mp3CoverBackup",keep.checked)) keep.checked = !keep.checked;
    };
    const label = el("label");
    label.append(keep," 上書き前にバックアップを作成する");
    // 変更・削除のプレビュー中でもファイルに埋め込まれた元画像を保存する。
    let original, originalImage, format;
    const details = el("div");
    const png = btn("PNGのまま保存", () => extract("png",png));
    const jpg = btn("JPGで保存", () => extract("jpg",jpg));
    const exports = div("coverExports", details, div("row",png,jpg));
    exports.hidden = true;
    async function extract(ext, button) {
      button.disabled = true;
      try {
        const data = ext === "png" || format === "JPEG"
          ? original.slice(0,original.size,ext === "png" ? "image/png" : "image/jpeg")
          : await asJpeg(originalImage);
        if (!d.open) return;
        const link = el("a");
        link.href = URL.createObjectURL(data);
        link.download = source.file.name.replace(/\.mp3$/i,"") + "." + ext;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href),60000);
      } catch {
        message.textContent = "埋め込み画像を保存できませんでした。";
      } finally {
        button.disabled = false;
      }
    }
    const choose = btn("画像を選択",()=>file.click());
    const remove = btn("埋め込み画像を削除",()=>{
      ++token;
      box.textContent = "削除予定";
      pending = null;
      commit.disabled = false;
      message.textContent = info.count > 1 ? "表示中の1枚だけを削除します。" : "同じフォルダの画像は削除されません。";
    });
    const commit = btn("MP3ファイルに書き込む",submit);
    commit.className = "primary";
    const cancel = btn("キャンセル",()=>d.close());
    const close = d.querySelector(".close");
    let info, pending, token = 0, busy = false;
    commit.disabled = choose.disabled = remove.disabled = true;
    d.append(el("p",source.file.name),box,exports,el("p","JPEG・PNG（10MBまで）を選択、ドロップ、または Ctrl＋V で貼り付け"),
      file,div("row",choose,remove),label,el("p","同じフォルダに初回の .mp3.bak を1つ残します。既存のバックアップは上書きしません。"),
      message,div("row",cancel,commit));
    d.oncancel = e => { if (busy) e.preventDefault(); };
    d.ondragover = e => e.preventDefault();
    d.ondrop = e => { e.preventDefault(); pick(e.dataTransfer.files[0]); };
    d.onpaste = e => {
      if (e.clipboardData.files.length) {
        e.preventDefault();
        pick(e.clipboardData.files[0]);
      }
    };
    file.onchange = () => { pick(file.files[0]); file.value = ""; };
    async function display(blob,seq) {
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        img.alt = "埋め込み画像";
        img.src = url;
        await img.decode();
        if (seq === token) box.replaceChildren(img);
        return img;
      } finally { URL.revokeObjectURL(url); }
    }
    async function pick(blob) {
      if (!blob || !info || busy) return;
      const seq = ++token;
      commit.disabled = true;
      try {
        if (blob.size > 10*1024*1024) throw Error();
        const h = await bytes(blob.slice(0,8));
        const type = h[0]===255 && h[1]===216 && h[2]===255 ? "image/jpeg" :
          h.join() === "137,80,78,71,13,10,26,10" ? "image/png" : null;
        if (!type) throw Error();
        const image = blob.slice(0,blob.size,type);
        await display(image,seq);
        if (seq !== token) return;
        pending = image;
        message.textContent = "変更後のプレビューです。まだ書き込まれていません。";
        commit.disabled = false;
      } catch {
        if (seq === token) message.textContent = "10MB以下のJPEGまたはPNGを選んでください。";
      }
    }
    async function submit() {
      if (busy || commit.disabled || pending === undefined) return;
      busy = true;
      const controls = [choose,remove,keep,commit,cancel,close];
      controls.forEach(b=>b.disabled=true);
      message.textContent = "書き込み中です。画面を閉じないでください。";
      let note;
      try {
        note = await save(id,source,info,pending,keep.checked);
      } catch (error) {
        busy = false;
        controls.forEach(b=>b.disabled=false);
        remove.disabled = !info.cover;
        message.textContent = error.name === "NotAllowedError" ? "書き込みが許可されませんでした。" :
          "書き込めませんでした。" + error.message;
        return;
      }
      d.close();
      refresh(note);
      await libraryPictures.invalidate(id);
      render();
    }
    try {
      original = await audioArtwork.mp3(source.file);
      box.textContent = original ? "画像を表示できません" : "埋め込み画像はありません";
      if (original) {
        originalImage = await display(original,0).catch(()=>null);
        if (originalImage) {
          format = await pictureFormat(original);
          const {naturalWidth: w, naturalHeight: h} = originalImage;
          details.append(el("strong","現在の埋め込み画像"),el("span",format),
            el("span",w + " × " + h + " px"),el("span",capacity(original.size)));
          details.title = original.size.toLocaleString("ja-JP") + " バイト";
          png.hidden = format !== "PNG";
          if (format !== "JPEG") {
            jpg.textContent = "JPGに変換して保存";
            jpg.title = "透明部分は白になります";
          }
          exports.hidden = false;
        }
      }
      if (!d.open) return;
      const initialInfo = await inspect(source.file);
      if (initialInfo.cover && !original) throw Error(invalid);
      if (!d.open) return;
      info = initialInfo;
      choose.disabled = false;
      remove.disabled = !info.cover;
      if (info.count > 1) message.textContent = "複数の画像のうち、表示中の1枚だけを変更します。";
      if (initial) pick(initial);
    } catch (error) {
      if (!originalImage) box.textContent = "読み取り専用";
      message.textContent = error.message;
    }
  }
  return {open,writeTags};
})();

// 音声本体を丸ごと読み込まず、画像のあるタグ・ブロックだけを切り出す。
// タグに書かれた外部画像のURLにはアクセスしない。
const audioArtwork = (() => {
  const limit = 32 * 1024 * 1024;
  const read = async (file, start, length) =>
    new Uint8Array(await file.slice(start, start + length).arrayBuffer());
  const text = (data, pos, size) => String.fromCharCode(...data.subarray(pos, pos + size));
  const uint = (data, pos, size = 4, base = 256) => {
    let result = 0;
    for (let i = pos; i < pos + size; i++) result = result * base + data[i];
    return result;
  };
  // ID3v2の非同期化で挿入された 00 を外す。
  function decodeUnsync(data) {
    let count = 0;
    for (let i = 0; i < data.length; i++) {
      data[count++] = data[i];
      if (data[i] === 255 && data[i + 1] === 0) i++;
    }
    return data.subarray(0, count);
  }
  function picture(frame, short) {
    const type = short ? 4 : frame.indexOf(0, 1) + 1;
    if (!type || type >= frame.length) return null;
    const step = frame[0] === 1 || frame[0] === 2 ? 2 : 1;
    for (let i = type + 1; i + step <= frame.length; i += step) {
      if (frame[i] === 0 && (step === 1 || frame[i + 1] === 0))
        return { type: frame[type], blob: new Blob([frame.subarray(i + step)]) };
    }
    return null;
  }
  // ID3v2.2 PIC / ID3v2.3・2.4 APIC。表ジャケット（種類3）を優先。
  async function mp3(file) {
    const h = await read(file, 0, 10);
    const version = h[3];
    if (text(h, 0, 3) !== "ID3" || ![2, 3, 4].includes(version)) return;
    const short = version === 2,
      sync = version === 4;
    const unsync = h[5] & 128;
    let data = await read(file, 10, Math.min(limit, uint(h, 6, 4, 128)));
    if (unsync && !sync) data = decodeUnsync(data);
    let pos = 0,
      first;
    if (h[5] & 64) {
      if (short) return;
      pos = sync ? uint(data, 0, 4, 128) : 4 + uint(data, 0);
    }
    const header = short ? 6 : 10;
    while (pos + header <= data.length && data[pos]) {
      const id = text(data, pos, short ? 3 : 4);
      const size = short ? uint(data, pos + 3, 3) : uint(data, pos + 4, 4, sync ? 128 : 256);
      const flags = short ? 0 : data[pos + 9];
      pos += header;
      if (!size || pos + size > data.length) break;
      let frame = data.subarray(pos, pos + size);
      pos += size;
      if (id !== (short ? "PIC" : "APIC")) continue;
      if (flags & (sync ? 12 : 192)) continue; // 圧縮・暗号化フレーム
      if (sync && (unsync || flags & 2)) frame = decodeUnsync(frame);
      if (flags & (sync ? 64 : 32)) frame = frame.subarray(1);
      if (sync && flags & 1) frame = frame.subarray(4);
      const image = picture(frame, short);
      if (image?.type === 3) return image.blob;
      first ??= image?.blob;
    }
    return first;
  }
  // FLAC の PICTURE ブロック。MIME、説明と解像度の後ろに画像が続く。
  async function flac(file) {
    if (text(await read(file, 0, 4), 0, 4) !== "fLaC") return;
    let pos = 4,
      first;
    for (let n = 0; n < 512 && pos + 4 <= file.size; n++) {
      const h = await read(file, pos, 4);
      const size = uint(h, 1, 3);
      pos += 4;
      if (pos + size > file.size) break;
      if ((h[0] & 127) === 6 && size >= 32) {
        const data = await read(file, pos, size);
        const description = 8 + uint(data, 4);
        const length = description + 4 + uint(data, description) + 16;
        const bytes = uint(data, length);
        if (bytes > 0 && length + 4 + bytes <= size) {
          const blob = file.slice(pos + length + 4, pos + length + 4 + bytes);
          if (uint(data, 0) === 3) return blob;
          first ??= blob;
        }
      }
      if (h[0] & 128) break;
      pos += size;
    }
    return first;
  }
  // M4A の moov / udta / meta / ilst / covr / data。大きな mdat は読み飛ばす。
  async function m4a(file) {
    const children = {
      root: ["moov", "meta"],
      moov: ["udta", "meta"],
      udta: ["meta"],
      meta: ["ilst"],
      ilst: ["covr"],
      covr: ["data"],
    };
    let remaining = 4096;
    async function boxes(parent, pos, end) {
      while (pos + 8 <= end && --remaining >= 0) {
        const h = await read(file, pos, 16);
        const kind = text(h, 4, 4);
        let size = uint(h, 0);
        const header = size === 1 ? 16 : 8;
        if (size === 1) size = uint(h, 8, 8);
        else if (size === 0) size = end - pos;
        if (!Number.isSafeInteger(size) || size < header || pos + size > end) break;
        if (children[parent].includes(kind)) {
          if (kind === "data") {
            if (size > header + 8 && size - header - 8 <= limit)
              return file.slice(pos + header + 8, pos + size);
          } else {
            const result = await boxes(kind, pos + header + (kind === "meta" ? 4 : 0), pos + size);
            if (result) return result;
          }
        }
        pos += size;
      }
    }
    return boxes("root", 0, file.size);
  }
  // 画像が壊れていても再生は続け、次の候補を試す。曲の切替後には描画しない。
  async function show(source, player) {
    const parse = { mp3, m4a, flac }[source.file.name.split(".").pop().toLowerCase()];
    const embedded = await parse(source.file).catch(() => null);
    for (const name of [null, ...source.images]) {
      if (!player.isConnected) return;
      let url;
      try {
        const blob = name ? await (await source.dir.getFileHandle(name)).getFile() : embedded;
        if (!blob?.size || !player.isConnected) continue;
        const img = new Image();
        img.id = "audioArtwork";
        img.alt = "ジャケット画像";
        url = URL.createObjectURL(blob);
        img.src = url;
        await img.decode();
        if (player.isConnected) player.before(img);
        return;
      } catch {
        // 読める画像がないときはプレイヤーの無地の背景を残す。
      } finally {
        if (url) URL.revokeObjectURL(url);
      }
    }
  }
  return { show };
})();

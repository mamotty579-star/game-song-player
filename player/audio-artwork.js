// 音声本体を丸ごと読み込まず、必要なタグ・ブロックだけを切り出す。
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
  async function* id3Frames(file, textOnly = false) {
    const h = await read(file, 0, 10);
    const version = h[3];
    if (text(h, 0, 3) !== "ID3" || ![2, 3, 4].includes(version)) return;
    const short = version === 2,
      sync = version === 4;
    const unsync = h[5] & 128;
    // 一括登録ではジャケットを読み飛ばす。タグ全体の非同期化解除が必要な旧形式は一括で読む。
    let end = Math.min(limit, file.size - 10, uint(h, 6, 4, 128));
    const chunk = textOnly && !(unsync && !sync) ? 32768 : end;
    let start = 0;
    let data = await read(file, 10, Math.min(end, chunk));
    if (unsync && !sync) {
      data = decodeUnsync(data);
      end = data.length;
    }
    let pos = 0;
    if (h[5] & 64) {
      if (short) return;
      pos = sync ? uint(data, 0, 4, 128) : 4 + uint(data, 0);
    }
    const header = short ? 6 : 10;
    while (pos + header <= end) {
      if (pos + header > start + data.length) {
        start = pos;
        data = await read(file, 10 + start, Math.min(chunk, end - start));
      }
      const offset = pos - start;
      if (!data[offset] || offset + header > data.length) break;
      const id = text(data, offset, short ? 3 : 4);
      const size = short ? uint(data, offset + 3, 3) : uint(data, offset + 4, 4, sync ? 128 : 256);
      const flags = short ? 0 : data[offset + 9];
      pos += header;
      if (!size || pos + size > end) break;
      const from = pos;
      pos += size;
      if (textOnly && (size > 16384 || !(id.startsWith("T") || id === "COMM" || id === "COM"))) continue;
      let frame = pos <= start + data.length
        ? data.subarray(from - start, pos - start)
        : await read(file, 10 + from, size);
      if (flags & (sync ? 12 : 192)) continue; // 圧縮・暗号化フレーム
      if (sync && (unsync || flags & 2)) frame = decodeUnsync(frame);
      if (flags & (sync ? 64 : 32)) frame = frame.subarray(1);
      if (sync && flags & 1) frame = frame.subarray(4);
      yield { id, frame };
    }
  }
  // 画像表示とExcel入力で同じフレーム解析を使う。画像の後ろにある文字情報も読む。
  async function mp3(file) {
    let first;
    for await (const { id, frame } of id3Frames(file)) {
      if (id !== "PIC" && id !== "APIC") continue;
      const image = picture(frame, id === "PIC");
      if (image?.type === 3) return image.blob;
      first ??= image?.blob;
    }
    return first;
  }
  const shortFrames = {
    TT2: "TIT2",
    TP1: "TPE1",
    TAL: "TALB",
    TP2: "TPE2",
    TYE: "TYER",
    TCO: "TCON",
    COM: "COMM",
    TXT: "TEXT",
    TCM: "TCOM",
    TXX: "TXXX",
    TRK: "TRCK",
    TPA: "TPOS",
    TPB: "TPUB",
    TT1: "TIT1",
    TT3: "TIT3",
    TP3: "TPE3",
    TP4: "TPE4",
    TCR: "TCOP",
    TLA: "TLAN",
    TBP: "TBPM",
    TOR: "TORY",
  };
  function decodeText(bytes, encoding) {
    // 古い国内向けのタグでは、文字コード0にShift_JISが入っている場合がある。
    if (encoding === 0) {
      if (bytes.some((b) => b >= 128)) {
        try {
          const value = new TextDecoder("shift_jis", { fatal: true }).decode(bytes);
          if (/[ぁ-んァ-ン一-龠]/u.test(value)) return value;
        } catch {}
      }
      return new TextDecoder("iso-8859-1").decode(bytes);
    }
    const format =
      encoding === 3
        ? "utf-8"
        : encoding === 2 || (bytes[0] === 254 && bytes[1] === 255)
          ? "utf-16be"
          : "utf-16le";
    return new TextDecoder(format, { fatal: true }).decode(bytes);
  }
  // ID3の説明文と歌詞は、文字コードによって終端が1バイトまたは2バイト。
  function parseLyrics(frame, synced) {
    const encoding = frame[0];
    const step = encoding === 1 || encoding === 2 ? 2 : 1;
    let pos = synced ? 6 : 4;
    let bigEndian = encoding === 2;
    function string() {
      const begin = pos;
      while (pos + step <= frame.length && (frame[pos] || (step === 2 && frame[pos + 1]))) pos += step;
      const bytes = frame.subarray(begin, pos);
      pos += step;
      if (encoding === 1) {
        if (bytes[0] === 254 && bytes[1] === 255) bigEndian = true;
        if (bytes[0] === 255 && bytes[1] === 254) bigEndian = false;
      }
      return decodeText(bytes, bigEndian ? 2 : encoding);
    }
    string(); // 説明
    if (!synced) return { text: string().trim() };
    if (![0, 1].includes(frame[5]) || frame[4] !== 2) return; // ミリ秒単位の歌詞のみ
    const cues = [];
    while (pos < frame.length && cues.length < 10000) {
      const text = string();
      if (pos + 4 > frame.length) return;
      cues.push({ text, start: uint(frame, pos) / 1000 });
      pos += 4;
    }
    // 単語ごとに時刻がある場合、改行までをまとめて表示。
    if (!cues.some((cue) => /[\r\n]/.test(cue.text))) return { cues };
    const lines = [];
    let line;
    for (const cue of cues) {
      const parts = cue.text.split(/\r\n?|\n/);
      parts.forEach((part, i) => {
        if (i) line = null;
        if (!part) return;
        if (!line) lines.push((line = { start: cue.start, text: "" }));
        line.text += part;
      });
    }
    return { cues: lines };
  }
  async function mp3Lyrics(file) {
    let plain;
    for await (const { id, frame } of id3Frames(file)) {
      if (!["USLT", "ULT", "SYLT", "SLT"].includes(id) || frame.length > 1024 * 1024 || frame[0] > 3) continue;
      try {
        const data = parseLyrics(frame, id.startsWith("S"));
        if (data?.cues?.some((cue) => cue.text.trim())) return data;
        if (data?.text && !plain) plain = data;
      } catch {
        // 不正なフレームがあっても他の言語や形式の歌詞を試す。
      }
    }
    return plain;
  }
  async function readTags(file) {
    const tags = new Map();
    function add(name, value) {
      if (value && value.length <= 4096 && !tags.has(name)) tags.set(name, value);
    }
    for await (const { id, frame } of id3Frames(file, true)) {
      const code = shortFrames[id] || id;
      if (!/^T[A-Z0-9]{3}$|^COMM$/.test(code) || frame.length < 2 || frame.length > 16384 || frame[0] > 3)
        continue;
      try {
        const comment = code === "COMM";
        const parts = decodeText(frame.subarray(comment ? 4 : 1), frame[0]).split("\0");
        const desc = comment || code === "TXXX" ? parts.shift().trim() : "";
        if (comment && /^iTun/i.test(desc)) continue;
        const value = parts
          .map((s) => s.trim())
          .filter(Boolean)
          .join(" / ");
        if (code === "TXXX") {
          if (desc && desc.length <= 128) add("TXXX:" + desc.toUpperCase(), value);
        } else add(code, value);
      } catch {
        // 壊れたフレームは他の項目に影響させない。
      }
    }
    if (file.size >= 128) {
      const tail = await read(file, file.size - 128, 128);
      if (text(tail, 0, 3) === "TAG") {
        const field = (start, end) => decodeText(tail.subarray(start, end), 0).split("\0")[0].trim();
        add("TIT2", field(3, 33));
        add("TPE1", field(33, 63));
        add("TALB", field(63, 93));
        if (!tags.has("TDRC") && !tags.has("TDRL")) add("TYER", field(93, 97));
        if (!tags.has("TXXX:COMMENT")) add("COMM", field(97, 127));
        if (!tail[125] && tail[126]) add("TRCK", String(tail[126]));
      }
    }
    return tags;
  }
  async function mp3Tags(file, mapping = mediaTools.currentMapping()) {
    const tags = await readTags(file);
    const result = {};
    for (const [column, source] of Object.entries(mapping)) {
      const codes =
        source === "YEAR"
          ? ["TDRL", "TDRC", "TYER"]
          : source === "COMM"
            ? ["COMM", "TXXX:COMMENT"]
            : source === "TEXT"
              ? ["TEXT", "TXXX:LYRICIST"]
              : [source];
      for (const code of codes) {
        let value = tags.get(code);
        if (column === "発売日") value = value?.match(/^([1-9]\d{3})(?:$|[-/.年 ])/u)?.[1];
        if (!value) continue;
        result[column] = value;
        break;
      }
    }
    return result;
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
  return { show, mp3Tags, mp3Lyrics, readTags };
})();

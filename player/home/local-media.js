// Read selected ISO BMFF box headers only. Never fetch the full mdat to diagnose playback.
async function mp4Report(file) {
  const { size } = file;
  const read = async (at, n) => {
    if (at < 0 || at + n > size) throw Error("MP4の長さと内容が一致しません。");
    return new DataView(await file.slice(at, at + n).arrayBuffer());
  };
  const fourcc = (v, i) => String.fromCharCode(...new Uint8Array(v.buffer, i, 4));
  const wide = (v, i) => v.getUint32(i) * 4294967296 + v.getUint32(i + 4);
  let budget = 1024;
  async function boxes(from, to, visit) {
    let at = from;
    while (at + 8 <= to) {
      if (--budget < 0) throw Error("このMP4の構造は解析対象外です。");
      const h = await read(at, Math.min(16, to - at));
      const kind = fourcc(h, 4);
      const n = h.getUint32(0);
      const header = n === 1 ? 16 : 8;
      const length = n === 1 ? wide(h, 8) : n || to - at;
      if (length < header || at + length > to)
        throw Error("MP4の構造を確認できません。ファイルの破損やサイズ変更がないか確認してください。");
      if (await visit(kind, at + header, at + length)) return;
      at += length;
    }
  }
  const labels = {
    avc1: "H.264",
    avc3: "H.264",
    hvc1: "HEVC",
    hev1: "HEVC",
    av01: "AV1",
    vp09: "VP9",
    mp4v: "MPEG-4 Visual",
    mp4a: "MPEG-4 Audio（AACなど）",
    "ac-3": "AC-3",
    "ec-3": "E-AC-3",
    Opus: "Opus",
    alac: "ALAC",
    fLaC: "FLAC",
  };
  const tracks = [];
  let seconds = 0,
    mdat = 0,
    moov = 0;
  async function track(start, end, depth = 0) {
    const subtree = ["mdia", "minf", "stbl", "stsd"];
    await boxes(start, end, async (kind, a, b) => {
      if (kind !== subtree[depth]) return;
      if (kind !== "stsd") {
        await track(a, b, depth + 1);
        return true;
      }
      await boxes(a + 8, b, async (codec, first, last) => {
        let format = labels[codec] || codec;
        const visual = ["avc1", "avc3", "hvc1", "hev1", "av01", "vp09", "mp4v"].includes(codec);
        if (visual && last - first >= 78) {
          const v = await read(first, 28);
          format += "　" + v.getUint16(24) + "×" + v.getUint16(26);
          await boxes(first + 78, last, async (type, base, limit) => {
            if (type !== "avcC" || limit - base < 4) return;
            const avc = await read(base, 4);
            const profile = avc.getUint8(1);
            const level = avc.getUint8(3) / 10;
            const code = Array.from(new Uint8Array(avc.buffer, 1, 3), (x) =>
              x.toString(16).padStart(2, "0"),
            ).join("");
            format +=
              "　" +
              ({
                66: "Baseline",
                77: "Main",
                100: "High",
                110: "High 10",
                122: "High 4:2:2",
                244: "High 4:4:4",
              }[profile] || "Profile " + profile) +
              " L" +
              level.toFixed(1);
            if (
              !document.createElement("video").canPlayType('video/mp4; codecs="' + codec + "." + code + '"')
            )
              format += "（ブラウザで非対応の可能性）";
            return true;
          });
        }
        if (!["tmcd", "text", "tx3g", "wvtt"].includes(codec)) tracks.push(format + " [" + codec + "]");
      });
      return true;
    });
  }
  await read(size - 1, 1);
  await boxes(0, size, async (kind, a, b) => {
    if (kind === "mdat" && !mdat) mdat = a;
    if (kind !== "moov") return;
    moov = a;
    await boxes(a, b, async (child, x, y) => {
      if (child === "trak") await track(x, y);
      if (child === "mvhd" && y - x >= 20) {
        const h = await read(x, Math.min(y - x, 32));
        const v1 = h.getUint8(0) === 1;
        seconds = (v1 ? wide(h, 24) : h.getUint32(16)) / h.getUint32(v1 ? 20 : 12);
      }
    });
    return !!mdat;
  });
  const lines = ["先頭・末尾の部分読み込み　成功"];
  if (!moov) lines.push("再生情報（moov）が見つかりません。");
  else lines.push("再生情報　" + (mdat && moov > mdat ? "映像データの後ろ" : "映像データの前"));
  if (Number.isFinite(seconds) && seconds > 0) {
    lines.push(
      "長さ　" + Math.round(seconds) + "秒　平均 " + ((8 * size) / seconds / 1e6).toFixed(1) + " Mbps",
    );
  }
  return lines.concat(tracks).join("\n");
}

// The PC already indexed the files. Never request a directory on the phone.
const localMedia = (() => {
  let files = {},
    lastFailure = null;
  function recordError(id, media, error) {
    const code = media.error?.code;
    const reason =
      {
        1: "読み込みが中断されました",
        2: "通信エラー。Wi-FiとPCへの接続を確認してください",
        3: "デコードに失敗しました。映像・音声形式や破損を確認してください",
        4: "形式が非対応か、配信元からファイルを取得できません",
      }[code] || "ファイルを再生できません";
    lastFailure = { id, text: reason + (code ? "（エラー " + code + "）" : "（" + error?.name + "）") };
    return id + "　" + reason + "。設定の「自宅の配信サーバー」で詳細を確認できます。";
  }
  async function prepareCatalog(rows) {
    const response = await fetch(homeLink.url("files.json"), { cache: "no-store" });
    if (!response.ok) throw Error("PCとの接続を確認してください");
    files = await response.json();
    return rows;
  }

  // Read only the metadata ranges used by the same ID3, covr and FLAC parsers as on PC.
  function remoteFile(name, url, size) {
    let start = -1,
      cache;
    async function range(a, b) {
      b = Math.min(size, b);
      if (b <= a) return new ArrayBuffer(0);
      if (cache && a >= start && b <= start + cache.byteLength) return cache.slice(a - start, b - start);
      const end = Math.min(size, Math.max(b, a + 16384));
      const response = await fetch(url, {
        headers: { Range: "bytes=" + a + "-" + (end - 1) },
        signal: AbortSignal.timeout(12000),
      });
      if (response.status === 404) throw Error("ファイルを開けません。PCで再検索してください。");
      if (response.status !== 206)
        throw Error("部分読み込みに失敗しました（HTTP " + response.status + "）。");
      cache = await response.arrayBuffer();
      if (
        cache.byteLength !== end - a ||
        response.headers.get("Content-Range") !== "bytes " + a + "-" + (end - 1) + "/" + size
      )
        throw Error("ファイルのサイズが変更されています。PCで再検索してください。");
      start = a;
      return cache.slice(0, b - a);
    }
    return {
      name,
      size,
      slice: (a, b) => ({ arrayBuffer: () => range(a, b) }),
      picture: async (a, b) => new Blob([await range(a, b)]),
    };
  }

  function source(id) {
    const meta = files[id];
    if (!meta) throw Error(id + " はPCで配信されていません。配信設定とIDを確認してください。");
    const relative = /\.mp3$/i.test(id);
    const number = relative ? "mp3" : id.slice(1);
    const query = relative ? "?id=" + encodeURIComponent(id.slice(1)) : "";
    const url = homeLink.url("/media/" + number + (query || (meta.converted ? "?v=h264" : "?v=original")));
    return {
      url,
      audioOnly: [".mp3", ".flac", ".m4a"].includes(meta.ext),
      file: { ...remoteFile(id + meta.ext, url, meta.size), lastModified: meta.modified },
      lyrics: (meta.lyrics || []).map((ext, i) => id + "-" + i + ext),
      async lyricFile(name, signal) {
        const i = this.lyrics.indexOf(name);
        const response = await fetch(homeLink.url("/lyrics/" + number + "/" + i + query), {
          cache: "no-store",
          signal: AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : signal,
        });
        if (!response.ok) throw Error("歌詞を開けません");
        return response.blob();
      },
      imageRevision: meta.artRevision,
      images: Array.from({ length: meta.covers }, (_, i) => homeLink.url("/art/" + number + "/" + i + query)),
      async cover(path) {
        const response = await fetch(path);
        if (!response.ok) throw Error("画像を開けません");
        return response.blob();
      },
    };
  }
  function diagnostics(dialog) {
    if (lastFailure) dialog.append(el("p", "前回の再生エラー　" + lastFailure.id + "　" + lastFailure.text));
    const ids = Object.keys(files).filter((id) => files[id].ext === ".mp4");
    if (!ids.length) return;
    const label = el("label", "MP4の形式を確認");
    const list = el("select");
    list.style.cssText = "display:block;width:100%;margin:6px 0";
    for (const id of ids)
      list.add(
        new Option(
          id + "　" + (resolveKey(id)?.曲名 || "") + (files[id].converted ? "（H.264変換版）" : ""),
          id,
        ),
      );
    const selected = lastFailure?.id || current?.local;
    if (ids.includes(selected)) list.value = selected;
    label.append(list);
    const result = el("p");
    result.style.cssText = "white-space:pre-line;overflow-wrap:anywhere";
    list.onchange = () => {
      result.textContent = "";
    };
    const inspect = action("選んだMP4を調べる", async () => {
      list.disabled = inspect.disabled = true;
      const file = source(list.value).file;
      const summary = list.value + "　" + (file.size / 1e6).toFixed(1) + " MB\n";
      result.textContent = summary + "確認中…";
      try {
        result.textContent = summary + (await mp4Report(file));
      } catch (e) {
        result.textContent =
          summary +
          (e.name === "TimeoutError" || e.name === "TypeError"
            ? "通信または読み込みに失敗しました。PCとWi-Fiを確認してください。"
            : e.message);
      } finally {
        list.disabled = inspect.disabled = false;
      }
    });
    const direct = action("MP4の再生テスト", () => {
      if (typeof localVideo !== "undefined") localVideo?.pause();
      const viewer = modal("MP4の再生テスト");
      const video = document.createElement("video");
      video.controls = true;
      video.crossOrigin = "anonymous";
      video.style.width = "100%";
      video.src = source(list.value).url;
      viewer.append(video);
      viewer.addEventListener("close", () => video.pause(), {once:true});
    });
    dialog.append(label, inspect, result, direct);
  }
  function open() {
    const dialog = modal("自宅の配信サーバー");
    dialog.append(
      el("p", (homeLink?.host || "未接続") + "　動画・音声 " + Object.keys(files).length + "件"),
      el(
        "p",
        "PCで同期した曲とタブは、この画面を再読み込みすると反映されます。再生履歴と表示設定はこの端末に保存されます。",
      ),
    );
    diagnostics(dialog);
    dialog.append(action("PCから再読み込み", () => location.reload()));
  }
  return {
    has(id) { return !!files[id]; },
    format(id) { return files[id]?.ext?.slice(1).toUpperCase(); },
    setFiles(next) { files = next || {}; },
    source,
    open,
    prepareCatalog,
    recordError,
    rescanAfterImport: () => flushLibrary(),
  };
})();

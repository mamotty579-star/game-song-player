"use strict";
// 単一スレッド版。動画の内容・名前を配布元に送らず、取得したコードとWASMを検証してから起動する。
const base = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.";
async function asset(ext, digest) {
  const response = await fetch(base + ext, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw Error();
  const bytes = await response.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== digest) throw Error();
  return bytes;
}
async function init() {
  const [script, wasmBinary] = await Promise.all([
    asset("js", "b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21"),
    asset("wasm", "9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7"),
  ]);
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  try {
    importScripts(url);
    return await createFFmpegCore({ wasmBinary });
  } finally {
    URL.revokeObjectURL(url);
  }
}
self.onmessage = async ({ data: { file, quality } }) => {
  let message = "変換ツールを読み込めません。ネット接続とブラウザの設定を確認してください。";
  try {
    const ff = await init();
    message = "変換できません。動画形式や空きメモリを確認してください。";
    // WORKERFSで読み取り専用に開き、入力全体をWASMのメモリにコピーしない。
    ff.FS.mkdir("/in");
    ff.FS.mount(ff.FS.filesystems.WORKERFS, { blobs: [{ name: "video", data: file }] }, "/in");
    let last = -1;
    postMessage({ progress: 0 });
    ff.setProgress(({ progress }) => {
      const percent = Math.min(99, Math.floor(progress * 100));
      if (percent > last) postMessage({ progress: (last = percent) });
    });
    const hd = quality === "1080";
    const max = hd ? "8M" : "4M";
    const filter =
      "scale=w='min(" +
      (hd ? 1920 : 1280) +
      ",iw)':h='min(" +
      (hd ? 1080 : 720) +
      ",ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
    const code = ff.exec(
      "-hide_banner",
      "-protocol_whitelist",
      "file",
      "-i",
      "/in/video",
      "-map",
      "0:V:0",
      "-map",
      "0:a:0?",
      "-map_metadata",
      "-1",
      "-map_chapters",
      "-1",
      "-vf",
      filter,
      "-fpsmax",
      "30",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      hd ? "21" : "23",
      "-profile:v",
      "main",
      "-level:v",
      "4.1",
      "-pix_fmt",
      "yuv420p",
      "-maxrate",
      max,
      "-bufsize",
      hd ? "16M" : "8M",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-ac",
      "2",
      "-ar",
      "48000",
      "-movflags",
      "+faststart",
      "/output.mp4",
    );
    if (code !== 0) throw Error();
    const bytes = ff.FS.readFile("/output.mp4");
    if (!bytes.length) throw Error();
    postMessage({ bytes }, [bytes.buffer]);
  } catch {
    postMessage({ error: message });
  }
};

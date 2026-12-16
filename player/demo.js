// オリジナルの試聴曲。音声は再生時に端末内で合成する。
const demoSongs = [
  ["星の渡り舟", "夜明けの航路", "OP", "幻想的,夜", "2015", "澪", "銀河工房"],
  ["あの夏の続きを", "風待ちの丘", "ED", "夏,泣き曲", "2008", "凪", "風音スタジオ"],
  ["Blue Horizon", "夜明けの航路", "挿入歌", "爽快,冒険", "2015", "澪", "銀河工房"],
  ["空色レター", "風待ちの丘", "OP", "青春,爽快", "2008", "七瀬ひな", "風音スタジオ"],
  ["月のしおり", "星を編む街", "ED", "癒やし,夜", "2021", "凪", "銀河工房"],
  ["旅立ちのベル", "星を編む街", "BGM", "冒険,朝", "2021", "七瀬ひな", "銀河工房"],
  ["花びらの約束", "桜と秒針", "OP", "春,青春", "2003", "澪", "時雨堂"],
  ["夕暮れの帰り道", "桜と秒針", "ED", "泣き曲,夕暮れ", "2003", "凪", "時雨堂"],
].map(([曲名, ゲーム名, 楽曲区分, タグ, 発売日, 歌手名, ブランド名], i) => ({
  曲名,
  ゲーム名,
  楽曲区分,
  タグ,
  発売日,
  歌手名,
  ブランド名,
  曲ID: "demo-" + i,
}));
function demoAudio(index) {
  const rate = 22050,
    beat = 60 / [100, 82, 128, 114, 72, 132, 106, 86][index],
    samples = Math.floor(64 * beat * rate);
  const buf = new ArrayBuffer(44 + samples * 2),
    v = new DataView(buf),
    pcm = new Int16Array(buf, 44);
  function tag(pos, s) {
    [...s].forEach((c, i) => v.setUint8(pos + i, c.charCodeAt(0)));
  }
  tag(0, "RIFF");
  tag(8, "WAVEfmt ");
  tag(36, "data");
  for (const [pos, val] of [
    [4, buf.byteLength - 8],
    [16, 16],
    [24, rate],
    [28, rate * 2],
    [40, samples * 2],
  ])
    v.setUint32(pos, val, true);
  for (const [pos, val] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    v.setUint16(pos, val, true);
  const mode = [0, 2, 4, 5, 7, 9, 11],
    motifs = [
      [0, 2, 4, 7, 6, 4, 2, 1],
      [4, 3, 2, 0, 1, 2, 4, 3],
      [0, 4, 7, 8, 7, 4, 5, 6],
      [2, 1, 0, 4, 2, 4, 6, 5],
      [7, 4, 2, 0, 3, 2, 1, 0],
      [0, 1, 2, 4, 5, 4, 2, 4],
      [4, 2, 4, 5, 7, 6, 4, 1],
      [2, 4, 3, 2, 0, 1, 2, 0],
    ];
  function note(start, len, n, vol, color) {
    const midi = 60 + [0, -3, 2, 5, -5, 4, -2, -4][index] + 12 * Math.floor(n / 7) + mode[(n + 70) % 7];
    const freq = 440 * 2 ** ((midi - 69) / 12),
      offset = Math.floor(start * beat * rate);
    for (let i = 0; i < len * beat * rate && offset + i < samples; i++) {
      const t = i / rate,
        phase = t * freq * Math.PI * 2,
        env = Math.min(1, t * 120, (len * beat - t) * 10) * Math.exp(-t * 2.2);
      pcm[offset + i] +=
        vol * env * (Math.sin(phase) + color * Math.sin(phase * 3) + 0.09 * Math.sin(phase * 2));
    }
  }
  for (let bar = 0; bar < 16; bar++) {
    const base = bar === 15 ? 0 : [0, 4, 5, 3, 1, 5, 3, 4][(bar + index) % 8];
    for (let j = 0; j < 8; j++) {
      const t = bar * 4 + j / 2;
      if (j % 4 === 0) note(t, 2, base - 14, 4100, 0.35);
      note(t, 0.6, base - 7 + [0, 4, 2, 4][j % 4], 2400, 0.15);
      if (bar === 15) {
        if (!j) note(t, 4, 7, 6000, 0.12);
        continue;
      }
      if (j !== 3 && j !== 7)
        note(
          t,
          j % 4 === 2 ? 1 : 0.5,
          base + motifs[index][(j + (bar % 4 === 3 ? 4 : 0)) % 8],
          5300,
          0.21,
        );
    }
  }
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

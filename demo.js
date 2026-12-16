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
// 低解像度のドット絵を曲ごとに配色する。
function landscape(canvas, seed) {
  const c = canvas.getContext("2d"),
    w = 384,
    h = 216;
  canvas.width = w;
  canvas.height = h;
  let state = seed + 28;
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  function rect(x, y, a, b, col) {
    c.fillStyle = col;
    c.fillRect(Math.floor(x), Math.floor(y), a, b);
  }
  function grad(y, b, colors) {
    let g = c.createLinearGradient(0, y, 0, b);
    colors.forEach((s, i) => g.addColorStop(i / (colors.length - 1), s));
    rect(0, y, w, b - y, g);
  }
  grad(0, 143, ["#161947", "#40388b", "#8750b5", "#ed83ae", "#ffc693"]);
  for (let i = 0; i < 155; i++) {
    let x = rand() * w,
      y = rand() ** 1.6 * 110;
    rect(x, y, 1, 1, "#fffcebaf");
    if (i % 17 === 0) {
      rect(x - 2, y, 5, 1, "#fff9c8");
      rect(x, y - 2, 1, 5, "#fff9c8");
    }
  }
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 17; j++)
      rect((i * 97 - j * 2) % 384, 25 + i * 12 + j, 3, 1, "rgba(255,247,231," + j / 22 + ")");
  const sun = 215 + Math.floor(rand() * 68);
  for (let i = -28; i <= 28; i++) {
    let a = Math.round(Math.sqrt(28 ** 2 - i * i) / 2) * 2;
    rect(sun - a, 86 + i, a * 2, 1, "#fff7cd");
  }
  for (let i = 0; i < 25; i++) {
    let x = rand() * 410 - 44,
      y = rand() * 65 + 56;
    for (let j = 0; j < 7; j++)
      rect(
        x + rand() * 50,
        y + Math.floor(rand() * 4) * 2,
        10 + Math.floor(rand() * 30),
        2,
        j % 2 ? "#ffb3be70" : "#fa94c272",
      );
  }
  function ridge(base, amp, col) {
    let phase = rand() * 9;
    for (let x = 0; x < w; x += 2) {
      let y = base + amp * (0.7 * Math.sin(x / 31 + phase) + 0.27 * Math.cos(x / 13) + rand() * 0.15);
      rect(x, y, 2, 145, col);
    }
  }
  ridge(119, 19, "#895195");
  ridge(131, 11, "#533e82");
  grad(143, 216, ["#f694b7", "#906ccd", "#3c488c", "#27295d"]);
  for (let i = 0; i < 370; i++) {
    let y = rand() * 70;
    rect(rand() * w, 144 + y, Math.ceil(rand() * 19), 1, i % 2 ? "#ffa3bd72" : "#3e438d63");
    if (i % 3 === 0)
      rect(sun + (rand() - 0.5) * (y + 30) - 6, 144 + y, Math.ceil(rand() * 19), 1, "#ffdea992");
  }
  function pine(x, y, h) {
    rect(x - 1, y - h, 3, h, "#16193f");
    for (let a = 1; a < h * 0.87; a += 2) {
      let r = Math.floor(a * 0.18 + rand() * 3);
      rect(x - r, y - h + a, 2 * r + 1, 3, "#16193f");
    }
  }
  for (let x = 0; x < w; x += 2) {
    let y =
      207 -
      Math.max(0, 116 - x) * 0.47 -
      Math.max(0, x - 295) * 0.66 +
      Math.sin(x / 18) * 6 +
      rand() * 4;
    rect(x, y, 2, 80, "#16193f");
    if (x < 118 || x > 300)
      if (rand() < 0.52) pine(x, y + 3, (x < 30 || x > 350 ? 70 : 35) * rand() + 13);
  }
  for (let i = 0; i < 38; i++) rect(rand() * 384, 170 + rand() * 45, 2, 2, "#ffe5ac");
  canvas.style.filter = artFilter(seed);
}

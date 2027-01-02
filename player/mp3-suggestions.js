// 登録済みデータと検索済みのファイル名だけを使用。ファイル本体は開かない。
const mp3Suggestions = (() => {
  const names = ["ブランド名", "ゲーム名", "曲名", "歌手名"];
  const work = ["ブランド名", "発売日", "流通", "年齢", "媒体", "関係ブランド"];
  const track = ["ゲーム名", "歌手名", "作詞者", "作曲者", "楽曲区分", ...work];
  const fields = [...track, ...names.map(c => c + "カナ")];
  const clean = value => String(value ?? "").trim();
  const stem = file => file.split("/").pop().replace(/\.mp3$/i, "").replace(/^#\d+-/, "").trim();
  function parse(file, row) {
    const title = stem(file);
    const info = {};
    // ブランド (年月) ゲーム OP「曲名」歌手、ゲーム ED『曲名』歌手
    const m = title.match(/^(.*?)\s*[-_ ]?(OP|ED|IN|挿入歌)\s*[「『](.+?)[」』]\s*(.*)$/i);
    if (m) {
      const prefix = m[1].trim();
      const group = prefix.match(/^(.+?)\s*[（(](?:19|20)\d\d(?:[.\/-]\d{1,2}){0,2}[）)]\s*(.+)$/);
      if (group) info.ブランド名 = group[1].trim();
      info.ゲーム名 = group ? group[2] : prefix;
      info.楽曲区分 = m[2].toUpperCase();
      info.歌手名 = m[4].replace(/^(?:歌|歌手|歌唱|Vo\.?)\s*[:：]\s*/i, "");
      if (norm(row.曲名) !== norm(title) && norm(row.曲名) !== norm(m[3])) return {};
    } else {
      const parts = title.replace(/^\d{1,3}[. _-]+/, "").split(/\s+[-–－]\s+/);
      if (parts.length === 2) {
        if (norm(parts[1]) === norm(row.曲名)) info.歌手名 = parts[0];
        if (norm(parts[0]) === norm(row.曲名)) info.歌手名 = parts[1];
      }
    }
    return Object.keys(info).some(c => clean(row[c]) && norm(row[c]) !== norm(info[c])) ? {} : info;
  }
  // 一致グループごとに各項目の値を一度だけ集計。異なる値があれば null として除外する。
  function indexFor(rows, columns, fields) {
    const map = new Map();
    const id = r => JSON.stringify(columns.map(c => norm(r[c])));
    for (const r of rows) {
      if (!columns.every(c => clean(r[c]))) continue;
      const k = id(r);
      if (!map.has(k)) map.set(k, new Map());
      const group = map.get(k);
      for (const c of fields) {
        if (!clean(r[c])) continue;
        if (!group.has(c)) group.set(c, r);
        else if (group.get(c) && norm(group.get(c)[c]) !== norm(r[c])) group.set(c, null);
      }
    }
    return r => columns.every(c => clean(r[c])) ? map.get(id(r)) : undefined;
  }
  function analyze(rows, files, wanted) {
    const byGame = indexFor(rows, ["ゲーム名"], work);
    const bySinger = indexFor(rows, ["曲名", "歌手名"], track);
    const byTitle = indexFor(rows, ["曲名", "ゲーム名"], track);
    const readings = names.map(c => [c, indexFor(rows, [c], [c+"カナ"])]);
    const result = [];
    let incomplete = 0;
    for (const [r,file] of files) {
      if (!wanted.some(c => !clean(r[c]))) continue;
      incomplete++;
      const choices = new Map();
      function offer(c, value, source, rank) {
        value = clean(value);
        if (clean(r[c]) || !wanted.includes(c) || !value || value.length > 4096) return;
        const old = choices.get(c);
        if (old === null) return;
        if (old && norm(old.value) !== norm(value)) choices.set(c, null);
        else if (!old || old.rank < rank) choices.set(c, {r, file, c, value, source, rank});
      }
      function inherit(group, identity, reason, rank) {
        if (!group) return;
        for (const c of identity) {
          const ref = group.get(c);
          if (ref === null || (ref && clean(r[c]) && norm(r[c]) !== norm(ref[c]))) return;
        }
        for (const [c,ref] of group) {
          if (!ref) choices.set(c,null);
          else offer(c,ref[c],reason + " · " + ref.曲名,rank);
        }
      }
      inherit(bySinger(r), ["ゲーム名","ブランド名"], "曲名・歌手名が一致", 3);
      inherit(byTitle(r), ["歌手名","ブランド名"], "曲名・ゲーム名が一致", 3);
      inherit(byGame(r), ["ブランド名"], "ゲーム名が一致", 2);
      for (const [c, find] of readings) {
        const kana = c + "カナ";
        if (!wanted.includes(kana) || clean(r[kana]) || !clean(r[c])) continue;
        const ref = find(r)?.get(kana);
        if (ref === null) continue;
        if (ref) {
          offer(kana, ref[kana], c + "が一致 · " + ref.曲名, 3);
        } else {
          const text = clean(r[c]).normalize("NFKC");
          if (/^[ぁ-ゖァ-ヺー・ /]+$/.test(text) && /[ぁ-ゖァ-ヺ]/.test(text))
            offer(kana, text.replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0)+96)), "かなをカタカナに変換", 3);
        }
      }
      for (const [c,value] of Object.entries(parse(file,r))) offer(c, value, "ファイル名から推定", 1);
      for (const item of choices.values()) if (item) result.push(item);
    }
    return {incomplete, result};
  }
  async function open(commit) {
    const d = modal("曲情報の自動補完");
    d.className = "studio mp3Suggest";
    const status = el("p", "登録済みのMP3を確認中…");
    status.setAttribute("role","status");
    d.append(el("p","ライブラリとファイル名から空欄の候補を探します。元のMP3タグは変更しません。"), status);
    const before = songs;
    const rows = songs.filter(r => !isDemo(r));
    const targets = management ? rows : personalSongs;
    const files = new Map(), paths = new Map();
    if (targets.some(r => /^#\d+$/.test(key(r)))) {
      try {
        for (const entry of await localMedia.readIndex())
          if (entry.paths?.length === 1) paths.set(entry.id, entry.paths[0]);
      } catch { /* 相対パスとDriveの処理は続ける */ }
    }
    if (!d.open) return;
    for (const r of targets) {
      const id = key(r);
      const file = driveId(id) ? drive.fileName(id) : isPathMp3(id) ? id.slice(1) : paths.get(id);
      if (/\.mp3$/i.test(file || "")) files.set(r,file.split("/").pop());
    }
    if (!files.size) {
      status.textContent = "対象のMP3がありません。フォルダを再検索して曲を登録してください。";
      return;
    }
    const options = el("details"), grid = div("suggestFields"), boxes = [];
    options.append(el("summary","補完する項目を選択"),grid);
    for (const field of fields) {
      const check = el("input"), label = el("label");
      check.type = "checkbox";
      check.checked = true;
      check.value = field;
      boxes.push(check);
      label.append(check,field);
      grid.append(label);
    }
    const panel = div("suggestResults");
    const search = btn("一括調査", () => {
      if (before !== songs) return alert("一覧が変わりました。開き直してください。");
      const wanted = boxes.filter(b=>b.checked).map(b=>b.value);
      if (!wanted.length) { status.textContent = "補完する項目を選択してください。"; return; }
      options.open = false;
      const {incomplete,result} = analyze(rows, files, wanted);
      const n = new Set(result.map(x=>x.r)).size;
      status.textContent = "空欄あり " + incomplete + "曲　候補あり " + n + "曲（" + result.length + "項目）　候補なし " + (incomplete-n) + "曲";
      panel.replaceChildren();
      if (result.length) review(result);
    });
    search.className = "primary";
    const hint = "登録済みMP3 " + files.size + "曲　対象項目を選んで調査できます。";
    options.onchange = () => { panel.replaceChildren(); status.textContent = hint; };
    status.textContent = hint;
    const web = webCredits.setup(d,files,boxes,panel,status,review,()=>before===songs);
    d.append(options, search, web, panel);
    function review(items) {
      const chosen = new Set(), list = div("suggestList"), count = el("strong"), error = el("p");
      const labels = ["","低","中","高"];
      const prev = btn("前へ",()=>{offset-=50;draw();});
      const next = btn("次へ",()=>{offset+=50;draw();});
      const page = el("small");
      let offset = 0;
      function changes() {
        if (before !== songs) throw Error("一覧が変わりました。開き直してください。");
        const map = new Map();
        for (const {r,c,value} of chosen) {
          if (clean(r[c])) throw Error("入力済みの項目があります。再調査してください。");
          if (!map.has(r)) map.set(r,{...r});
          map.get(r)[c] = value;
        }
        return map;
      }
      const save = btn("一括反映",()=>{
        try {
          const map = changes();
          if (!confirm(map.size+"曲の空欄 "+chosen.size+"項目をライブラリに反映しますか？")) return;
          commit(map);
          d.close();
          notify(map.size+"曲の空欄を補完しました");
        } catch(e) { error.textContent = e.message; }
      });
      save.className = "primary";
      const excel = btn("Excel出力",async()=>{
        try {
          if (!management) await loadExcel();
          const output = [...changes().values()].map(r => management ? r : {...r,登録元:"個人追加曲"});
          if (output.length) writeSongSheet(output,"MP3補完候補.xlsx");
        } catch(e) { error.textContent = e.message; }
      });
      function update() {
        count.textContent = chosen.size+"項目を選択";
        save.disabled = excel.disabled = !chosen.size;
      }
      function draw() {
        list.replaceChildren();
        for (const item of items.slice(offset,offset+50)) {
          const box = el("input"), label = el("label");
          box.type = "checkbox";
          box.checked = chosen.has(item);
          box.onchange = () => {
            if (box.checked) chosen.add(item); else chosen.delete(item);
            update();
          };
          label.append(box, div("",el("small",item.r.曲名+"　"+item.file),el("strong",item.c+"　"+item.value),
            el("small","確度 "+labels[item.rank]+"　"+item.source)));
          if (item.url) {
            const source = el("a","出典を開く ↗");
            source.href=item.url;
            source.target="_blank";
            source.rel="noopener noreferrer";
            label.lastChild.append(source);
          }
          list.append(label);
        }
        list.scrollTop = 0;
        page.textContent = (offset+1)+"～"+Math.min(offset+50,items.length)+" / "+items.length;
        prev.disabled = offset === 0;
        next.disabled = offset+50 >= items.length;
        update();
      }
      function select(min) {
        chosen.clear();
        for (const item of items) if (item.rank >= min) chosen.add(item);
        draw();
      }
      panel.append(el("p","確度は一致条件による目安です。選択は全ページ共通です。"),
        div("row",btn("高のみ選択",()=>select(3)),btn("全選択",()=>select(1)),btn("選択解除",()=>select(4))),
        list,div("row",prev,page,next),div("row",count,excel,save),error,
        el("small","Excelには選択した曲だけを出力します。再入力時は「追加・更新」を使用してください。"));
      draw();
    }
  }
  return {open};
})();

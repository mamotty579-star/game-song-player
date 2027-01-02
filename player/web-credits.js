// 公開メタデータのみを検索。検索結果はこのページのメモリだけに保持する。
const webCredits = (() => {
  const fields = ["歌手名","作詞者","作曲者","楽曲区分","ゲーム名","ゲーム名カナ","ブランド名","発売日"];
  const wiki = "https://ja.wikipedia.org/w/api.php";
  const mb = "https://musicbrainz.org";
  const cache = new Map();
  let nextRequest = 0;
  async function get(url, signal) {
    signal.throwIfAborted();
    if (cache.has(url)) return cache.get(url);
    const start = Math.max(Date.now(), nextRequest);
    nextRequest = start + 1150;
    await new Promise(resolve => setTimeout(resolve, start - Date.now()));
    signal.throwIfAborted();
    const request = new AbortController(), abort = () => request.abort();
    signal.addEventListener("abort", abort);
    const timer = setTimeout(abort, 12000);
    try {
      const response = await fetch(url, {credentials:"omit",referrerPolicy:"no-referrer",signal:request.signal});
      if (!response.ok) throw Error(String(response.status));
      const data = await response.json();
      if (data.error) throw Error("API");
      if (cache.size >= 120) cache.delete(cache.keys().next().value);
      cache.set(url,data);
      return data;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort",abort);
    }
  }
  const query = (params,signal) => get(wiki+"?"+new URLSearchParams({
    action:"query",format:"json",formatversion:2,origin:"*",...params
  }),signal);
  const text = s => String(s ?? "").normalize("NFKC").trim();
  const same = (a,b) => norm(a) === norm(b);
  const gameTitle = name => name.replace(/\s*\((?:ゲーム|アダルトゲーム|美少女ゲーム|コンピュータゲーム)\)$/,"");
  function credits(line) {
    const result = {};
    const names = {作詞:"作詞者",作曲:"作曲者",歌:"歌手名",歌唱:"歌手名",ボーカル:"歌手名"};
    for (const part of line.split(/\s*[、,;/|]\s*(?=[^、,;/|]{1,18}\s*[:=–—-])/)) {
      const match = part.match(/^((?:作詞|作曲|歌唱|歌|ボーカル)(?:[・&](?:作詞|作曲|歌唱|歌))*)\s*(?:[:=]|[-–—])\s*(.+)$/);
      if (!match) continue;
      const value = match[2].split(/\s*[、,;/|]\s*/).map(s=>s.replace(/\s*\([^()]*\)$/,"").trim()).filter(Boolean).join(" / ");
      if (!value || value.length>60 || /[「」『』。:]/.test(value)) continue;
      for (const role of match[1].split(/[・&]/)) result[names[role]] = value;
    }
    return result;
  }
  function extract(page,r,offer) {
    const title = text(page.title), article = text(page.extract);
    const name = gameTitle(title);
    const game = (name !== title || /ゲーム/.test(article.slice(0,180))) &&
      (r.ゲーム名 ? same(name,r.ゲーム名) : article.startsWith("『"+name+"』"));
    const link = "https://ja.wikipedia.org/?curid="+page.pageid;
    const add = (c,v) => offer(c,v,"日本語版Wikipedia · "+title,link);
    const lines = article.split(/\n+/).map(s=>s.trim());
    for (let i=0;i<lines.length;i++) {
      const line = lines[i];
      const heading = line.match(/^(?:(オープニング|エンディング|挿入歌|主題歌|OP|ED)(?:テーマ(?:ソング)?|曲)?\s*[:\-]?\s*)?[「『](.+?)[」』]$/i);
      if (!same(heading?.[2] || line,r.曲名)) continue;
      const info = credits(lines[i+1] || "");
      if (r.歌手名 && !same(info.歌手名,r.歌手名)) continue;
      if (!game && (!r.歌手名 || !info.歌手名)) continue;
      if (!r.ゲーム名 && !r.歌手名) continue;
      if (r.ゲーム名 && !game && !norm(article).includes(norm(r.ゲーム名))) continue;
      for (const [c,v] of Object.entries(info)) add(c,v);
      if (!game) continue;
      const role = heading?.[1];
      if (role && role!=="主題歌") add("楽曲区分",({オープニング:"OP",エンディング:"ED",挿入歌:"IN"})[role]||role.toUpperCase());
      if (!r.ゲーム名) add("ゲーム名",name);
    }
    if (!game || !r.ゲーム名) return;
    const lead = article.slice(0,500);
    const intro = lead.match(/^『([^』]+)』(?:\(([ァ-ヺー・ ]+)\))?は、([^、。\s]{1,30}?)(?:が制作|制作による|が開発)/);
    if (intro && same(intro[1],name)) {
      if (intro[2]) add("ゲーム名カナ",intro[2]);
      add("ブランド名",intro[3]);
    }
    const date = lead.match(/(?:Windows用ゲームとして|PC版は|初回版は|初版は)(\d{4}年\d{1,2}月\d{1,2}日)に[^。]{0,100}発売/);
    if (date) {
      try { add("発売日",normalizeDate(date[1])); } catch {}
    }
  }
  async function wikipedia(r,signal,offer) {
    const quote = x => '"'+text(x).replaceAll('"',' ')+'"';
    const terms = [r.曲名,r.ゲーム名 || r.歌手名].filter(Boolean).map(quote).join(" ");
    const data = await query({list:"search",srsearch:terms,srlimit:6,srprop:""},signal);
    const hits = [...(data.query?.search || [])];
    if (r.ゲーム名) hits.sort((a,b)=>Number(same(gameTitle(text(b.title)),r.ゲーム名))-Number(same(gameTitle(text(a.title)),r.ゲーム名)));
    for (const hit of hits.slice(0,3)) {
      const info = await query({pageids:hit.pageid,prop:"extracts",explaintext:1,exsectionformat:"plain"},signal);
      const page = info.query?.pages?.[0];
      if (page?.extract) {
        extract(page,r,offer);
        if (r.ゲーム名 && same(gameTitle(text(page.title)),r.ゲーム名) && norm(page.extract).includes(norm(r.曲名))) break;
      }
    }
  }
  async function musicBrainz(r,signal,offer) {
    const base = mb+"/ws/2/recording/";
    const quote = s => '"'+text(s).replace(/["\\]/g," ")+'"';
    const q = "recording:"+quote(r.曲名)+(r.歌手名?" AND artist:"+quote(r.歌手名):"");
    const data = await get(base+"?"+new URLSearchParams({query:q,fmt:"json",limit:10}),signal);
    const matches = (data.recordings||[]).filter(x=>same(x.title,r.曲名) && /^[a-f0-9-]{36}$/.test(x.id));
    const names = new Set();
    let match;
    for (const x of matches) {
      const singer = (x["artist-credit"]||[]).map(a=>a.name||a.artist?.name).join(" / ");
      if (!singer || (r.歌手名 && !same(singer,r.歌手名))) continue;
      if (!r.歌手名 && (!r.ゲーム名 || !(x.releases||[]).some(a=>norm(a.title).includes(norm(r.ゲーム名))))) continue;
      names.add(singer);
      match ||= x;
    }
    if (names.size!==1) return;
    const add = (c,v)=>offer(c,v,"MusicBrainz · "+match.title,mb+"/recording/"+match.id);
    add("歌手名",[...names][0]);
    const detail = await get(base+match.id+"?inc=work-rels+work-level-rels+artist-rels&fmt=json",signal);
    for (const rel of detail.relations || []) {
      if (!rel.work || !same(rel.work.title,r.曲名)) continue;
      for (const [type,field] of [["composer","作曲者"],["lyricist","作詞者"]]) {
        const artists = (rel.work.relations||[]).filter(a=>a.type===type && a.artist?.name).map(a=>a.artist.name);
        if (artists.length) add(field,[...new Set(artists)].join(" / "));
      }
    }
  }
  function setup(d,files,boxes,panel,status,review,valid) {
    const web = el("details"), area = div("webChoices"), queryBox = el("input");
    web.className = "webCredits";
    queryBox.placeholder = "曲名・ゲーム名・歌手名で絞り込み";
    queryBox.type = "search";
    const progress = el("p"), count = el("strong"), selected = new Set();
    progress.setAttribute("role","status");
    const prev = btn("前へ",()=>{offset-=20;draw();}), next = btn("次へ",()=>{offset+=20;draw();});
    const page = el("small");
    let offset=0, filtered=[], task;
    const providers = [["Wikipedia",wikipedia],["MusicBrainz",musicBrainz]];
    const toggles = providers.map(([name])=>{
      const box = el("input"), label = el("label");
      box.type="checkbox"; box.checked=true; label.append(box,name);
      return {box,label};
    });
    const run = btn("選択した曲をWeb検索",start), stop = btn("中止",()=>task?.abort());
    stop.hidden=true;
    run.className="primary";
    const select = btn("このページを選択",()=>{
      for (const r of filtered.slice(offset,offset+20)) if (selected.size<20) selected.add(r);
      draw();
    });
    const clear = btn("選択解除",()=>{selected.clear();draw();});
    function update() {
      count.textContent = selected.size+" / 20曲を選択";
      run.disabled=!selected.size || !!task;
    }
    function draw() {
      area.replaceChildren();
      for (const r of filtered.slice(offset,offset+20)) {
        const box=el("input"), label=el("label");
        box.type="checkbox"; box.checked=selected.has(r);
        box.onchange=()=>{
          if (!box.checked) selected.delete(r);
          else if (selected.size<20) selected.add(r);
          else { box.checked=false; progress.textContent="一度に検索できるのは20曲までです。"; }
          update();
        };
        label.append(box,[r.曲名,r.ゲーム名,r.歌手名].filter(Boolean).join("　"));
        area.append(label);
      }
      area.scrollTop=0;
      page.textContent=filtered.length ? (offset+1)+"～"+Math.min(offset+20,filtered.length)+" / "+filtered.length+"曲" : "検索対象なし";
      prev.disabled=!offset; next.disabled=offset+20>=filtered.length;
      update();
    }
    const wanted = ()=>boxes.filter(b=>b.checked && fields.includes(b.value)).map(b=>b.value);
    function reset() {
      const cols=wanted();
      filtered=[...files.keys()].filter(r=>{
        const values=[r.曲名,r.ゲーム名,r.歌手名].filter(Boolean);
        return r.曲名 && (r.ゲーム名 || r.歌手名) && cols.some(c=>!text(r[c])) &&
          values.every(v=>v.length<=180 && !/https?:|gdrive:|^#|^\/|[A-Za-z]:\/|[\\\r\n]|\.mp3$/i.test(v)) &&
          norm(values.join(" ")).includes(norm(queryBox.value));
      });
      offset=0;
      selected.clear();
      draw();
    }
    queryBox.oninput=reset;
    web.ontoggle=()=>{if(web.open && !task) reset();};
    for (const b of boxes) b.addEventListener("change",reset);
    d.addEventListener("close",()=>task?.abort());
    async function start() {
      const sources=providers.filter((_,i)=>toggles[i].box.checked);
      if (task || !selected.size) return;
      if (!sources.length) { progress.textContent="検索先を選んでください。"; return; }
      if (!valid()) return alert("一覧が変わりました。開き直してください。");
      const targets=[...selected], cols=wanted();
      if (!confirm(targets.length+"曲の曲名・ゲーム名・歌手名のうち検索に必要な項目を "+sources.map(x=>x[0]).join("、")+" に送信します。曲名がファイル名の場合もそのまま送信します。続けますか？")) return;
      const disabled=[...d.querySelectorAll("button:not(.close),input")].filter(b=>!b.disabled);
      for (const b of disabled) b.disabled=true;
      task=new AbortController();
      const {signal}=task;
      stop.hidden=false; stop.disabled=false;
      panel.replaceChildren();
      const items=[], blocked=new Set(), failed=new Set();
      let finished=0;
      try {
        for (const r of targets) {
          if (signal.aborted || !valid()) break;
          const offers=new Map();
          function offer(c,value,source,url) {
            if (!cols.includes(c) || text(r[c]) || !text(value) || value.length>200) return;
            const old=offers.get(c);
            if (!old && old!==null) offers.set(c,{r,file:files.get(r),c,value,source,url,rank:1});
            else if (old && !same(old.value,value)) offers.set(c,null);
            else if (old && old.url!==url) old.rank=2;
          }
          for (const [name,lookup] of sources) {
            if (signal.aborted || blocked.has(name)) continue;
            progress.textContent=(finished+1)+" / "+targets.length+"曲　"+name+"　"+r.曲名;
            try { await lookup(r,signal,offer); }
            catch(e) {
              if (signal.aborted) break;
              failed.add(name);
              if (["429","503","403"].includes(e.message)) blocked.add(name);
            }
          }
          if (signal.aborted) break;
          items.push(...[...offers.values()].filter(Boolean));
          finished++;
          if (blocked.size===sources.length) break;
        }
      } finally {
        task=null;
        for (const b of disabled) b.disabled=false;
        stop.hidden=true;
      }
      if (!d.open) return;
      progress.textContent=(signal.aborted?"中止　":"")+finished+" / "+targets.length+"曲を調査"+
        (failed.size?"　取得失敗あり　"+[...failed].join("、"):"");
      status.textContent="Web検索　候補あり "+new Set(items.map(x=>x.r)).size+"曲（"+items.length+"項目）";
      if (items.length) {
        review(items);
        web.open=false;
        panel.scrollIntoView({block:"nearest"});
      } else progress.textContent+="　候補が見つかりませんでした。";
      if (failed.size || signal.aborted) status.textContent+="　"+progress.textContent;
    }
    web.append(el("summary","Web検索で補完（無料）"),
      el("p","曲名と、ゲーム名または歌手名があるMP3が対象です。選択した検索先に検索語を送ります。音声・動画URL・保存先は送信しません。"),
      el("small","対象項目　"+fields.join("、")),div("row",...toggles.map(x=>x.label)),queryBox,
      div("row",select,clear,count),area,div("row",prev,page,next),div("row",run,stop),progress);
    return web;
  }
  return {setup};
})();

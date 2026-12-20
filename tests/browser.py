"""Chromium smoke tests for the static player. No external account or YouTube API required."""
from playwright.sync_api import sync_playwright
import json, shutil, os, getpass
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from threading import Thread
root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(root)))
Thread(target=server.serve_forever, daemon=True).start()
url = 'http://127.0.0.1:%s/' % server.server_port
admin_password = os.environ.pop('GAME_SONG_ADMIN_PASSWORD', None) or getpass.getpass('管理画面の専用パスワード　')
errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=shutil.which('chromium'))

    def wait_ready(p):
        p.wait_for_function("typeof initialized !== 'undefined' && initialized")

    def create(w, rows=None, context=None):
        p = context.new_page() if context else b.new_page(viewport={'width': w, 'height': 880}, locale='ja-JP')
        p.set_default_timeout(10000)
        p.on('pageerror', lambda e: (errors.append(e), print('ERR', e, e.stack)))
        p.on('dialog', lambda d: d.accept('条件A') if d.type == 'prompt' else d.accept())
        if rows is not None:
            p.route('**/songs.json', lambda r: r.fulfill(json=rows))
        else:
            p.route('**/songs.json', lambda r: r.fulfill(status=404, body='Not Found'))
        p.route('**/iframe_api', lambda r: r.abort())
        p.route('https://**/*xlsx*', lambda r: r.abort())
        p.goto(url)
        wait_ready(p)
        return p
    def open_admin(p):
        p.goto(url+'admin.html')
        p.wait_for_selector('#loginSubmit:enabled, #logout')
        if p.is_visible('#loginSubmit'):
            p.fill('#adminPassword',admin_password)
            p.click('#loginSubmit')
        wait_ready(p)

    def transfer(p, target):
        if p.locator('#dataInput').count():
            p.click('#dataInput' if target in ['#loadpublic','#openImport','#channelImport'] else '#dataOutput')
        p.click(target)

    # No management scripts or draft reads before login. Log out without losing stored work.
    context = b.new_context(viewport={'width':390,'height':844}, locale='ja-JP')
    p = create(390, [], context)
    p.evaluate("""localStorage.setItem('erogeSongAdmin.v1',JSON.stringify([{
        動画URL:'https://youtu.be/abcdefghijk', 曲名:'保存した曲', ゲーム名:'作品', 公開:'非公式'
    }]))""")
    p.add_init_script("""{
        const read = Storage.prototype.getItem;
        window.draftRead = false;
        Storage.prototype.getItem = function(key) {
            if(key==='erogeSongAdmin.v1') window.draftRead=true;
            return read.call(this,key);
        };
    }""")
    seen = []
    p.on('request',lambda r:seen.append(r.url.split('?')[0]))
    p.goto(url+'admin.html')
    p.wait_for_selector('#loginSubmit:enabled')
    assert not p.locator('#library, #publish, #editor, #logout').count()
    assert 'noindex' in p.get_attribute('meta[name="robots"]','content')
    assert not p.evaluate('draftRead')
    assert '保存した曲' not in p.content()
    assert p.get_attribute('#adminPassword','type')=='password'
    assert p.get_attribute('#adminPassword','autocomplete')=='current-password'
    p.fill('#adminPassword','incorrect')
    p.click('#showPassword')
    assert p.get_attribute('#adminPassword','type')=='text'
    p.press('#adminPassword','Enter')
    p.wait_for_function("document.querySelector('#loginMessage').textContent.includes('違います')")
    assert not p.input_value('#adminPassword') and p.get_attribute('#adminPassword','type')=='password'
    assert not p.evaluate('draftRead') and not p.locator('#library').count()
    assert not any(x.endswith(('/admin.js','/library.js','/songs.json','/playback.js')) for x in seen)
    p.fill('#adminPassword',admin_password)
    p.press('#adminPassword','Enter')
    p.wait_for_selector('#rows .song')
    assert '保存した曲' in p.inner_text('#rows')
    assert p.evaluate("""() => {
        const q = $("query");
        return q.type==="search" && q.autocomplete==="off" && q.form.role==="search"
            && q.form.elements.length===1 && !document.querySelector('input[type="password"]');
    }""")
    p.fill('#query','該当しない曲')
    p.press('#query','Enter')
    p.wait_for_function('results.length===0')
    p.fill('#query','保存した曲')
    p.wait_for_function('results.length===1')
    assert not p.locator('#help').count() and not p.is_visible('.draftLine')
    assert p.evaluate('draftRead')
    assert admin_password not in p.evaluate('JSON.stringify([sessionStorage,localStorage])')
    p.reload()
    p.wait_for_selector('#rows .song')
    assert p.is_visible('#logout') and '保存した曲' in p.inner_text('#rows')
    other=p.context.new_page()
    other.goto(url+'admin.html')
    other.wait_for_selector('#loginSubmit:enabled',timeout=5000)
    assert not other.locator('#library').count()
    other.close()
    p.click('#logout')
    p.wait_for_selector('#loginSubmit:enabled')
    assert not p.locator('#library').count()
    assert p.evaluate("localStorage.getItem('erogeSongAdmin.v1').includes('保存した曲')")
    p.reload()
    p.wait_for_selector('#loginSubmit:enabled')
    assert not p.evaluate('draftRead')
    p.click('#loginPage a')
    p.wait_for_selector('#library')
    assert not p.locator('#adminPassword').count() and '保存した曲' not in p.inner_text('#rows')
    context.close()
    print("admin login, wrong password, session, logout, saved draft and public access passed")
    # MP4 and WebM lookup uses the browser's real directory handles and IndexedDB, with a test picker.
    import subprocess
    sample = subprocess.check_output(['ffmpeg','-loglevel','error','-f','lavfi','-i',
        'color=c=blue:s=160x90:r=10:d=5','-c:v','libx264','-pix_fmt','yuv420p',
        '-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'])
    from tempfile import TemporaryDirectory
    with TemporaryDirectory() as folder:
        path=Path(folder)/'test.webm'
        subprocess.run(['ffmpeg','-loglevel','error','-f','lavfi','-i','color=c=green:s=192x108:r=12:d=5',
            '-f','lavfi','-i','sine=frequency=440:duration=5','-c:v','libvpx-vp9','-c:a','libopus',
            '-b:a','16k',str(path)],check=True)
        webm=path.read_bytes()
    remote = dict(曲名='公開曲',ゲーム名='作品',公式区分='公式',動画URL='https://youtu.be/abcdefghijk')
    p = create(1280, [remote, dict(remote,動画URL='#00001')])
    assert p.evaluate('catalog.length===1 && !resolveKey("#00001")')
    p.evaluate("""async ([bytes,webm]) => {
        const root = await navigator.storage.getDirectory();
        const sub = await root.getDirectoryHandle("テスト",{create:true});
        window.showDirectoryPicker = async () => sub;
        const nested = await sub.getDirectoryHandle('作品',{create:true});
        const write = async (folder, name, data=bytes) => {
          const file = await folder.getFileHandle(name,{create:true});
          const writer = await file.createWritable();
          await writer.write(new Uint8Array(data));
          await writer.close();
        };
        await write(nested,'#00005-曲-A.MP4');
        await write(nested,'#00006-未登録.mp4');
        await write(sub,'#00005-a.txt');
        await write(sub,'#00005x-無効.mp4');
        await write(sub,'別名.mp4');
        await write(nested,'#00008-映像.WeBM',webm);
        await write(sub,'#00008-無効.webm.tmp');
        window.duplicate = () => write(sub,'#00005-曲-B.webm',webm);
    }""",[list(sample),list(webm)])
    def media_settings():
        p.click('#settings')
        p.get_by_text('動画・音声フォルダ設定',exact=True).click()
        p.wait_for_selector('.mp4Settings .primary:enabled')
    def close_settings():
        p.click('.mp4Settings .close')
        p.click('dialog[open] .close')
    def import_local():
        if not p.evaluate('management'): p.evaluate('loadExcel()')
        sheet=p.evaluate("""() => {
          const book=XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([
            ["動画URL","ゲーム名","曲名","公式区分","開始秒","終了秒"],
            ["#00005","作品","ローカル","公式",1,3],["#00007","作品","未検出の曲","",0,2],
            ["#00008","作品","WebM曲","公式",1,3]]),"曲");
          return Array.from(new Uint8Array(XLSX.write(book,{bookType:"xlsx",type:"array"})));
        }""")
        transfer(p,'#openImport')
        p.set_input_files('#file',dict(name='曲.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer=bytes(sheet)))
        p.click('#import')
        p.wait_for_function('!$("importDialog").open && resolveKey("#00005")?.曲名==="ローカル"')
        assert p.evaluate('!vid("#00005") && key(resolveKey("#00005"))==="#00005" && !resolveKey("#5")')
        assert p.evaluate("""async () => {
          try {await readSongSheet(new File(["曲名,URL\\nA,#00005\\nB,#00005"],"a.csv"));return false;}
          catch(e) {return e.message.includes("2行目と3行目");}
        }""")
        with p.expect_download() as book:
            transfer(p,'#export')
        assert p.evaluate("""data => {
          const wb=XLSX.read(new Uint8Array(data));
          const row=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]).find(r=>r.曲名==="ローカル");
          return row.動画URL==="#00005" && !JSON.stringify(row).includes(".MP4");
        }""",list(book.value.path().read_bytes()))
        p.click('#dataMenu')
        with p.expect_download() as backup:
            p.click('#adminBackup' if p.evaluate('management') else '#personalBackup')
        raw=backup.value.path().read_text()
        assert '#00005' in raw and '曲-A.MP4' not in raw
        p.click('#data .close')
    import_local()
    media_settings()
    p.click('.mp4Settings .primary')
    p.wait_for_function('document.querySelector(".mp4Settings").innerText.includes("検出 3 ファイル")')
    assert p.locator('.mp4Item').count()==4
    assert '作品/#00008-映像.WeBM' in p.inner_text('.mp4List')
    assert '作品/#00005-曲-A.MP4' in p.inner_text('.mp4List')
    assert '未登録 1 ID' in p.inner_text('.mp4Settings')
    assert '未検出 1 件' in p.inner_text('.mp4Settings')
    with p.expect_download() as report:
        p.get_by_text('結果をExcel出力',exact=True).click()
    assert p.evaluate("""data => {
        const wb=XLSX.read(new Uint8Array(data));
        const rows=XLSX.utils.sheet_to_json(wb.Sheets["動画・音声検索結果"]);
        return rows[0].相対パス==="作品/#00005-曲-A.MP4" &&
            rows.some(r=>r.動画URL==="#00008" && r.相対パス==="作品/#00008-映像.WeBM");
    }""",list(report.value.path().read_bytes()))
    p.set_viewport_size({'width':320,'height':720})
    assert p.evaluate('document.querySelector(".mp4Settings").scrollWidth<=document.querySelector(".mp4Settings").clientWidth')
    p.set_viewport_size({'width':1280,'height':880})
    close_settings()
    assert p.evaluate("""async () => {
      const proto = FileSystemHandle.prototype;
      const query = proto.queryPermission;
      try {
        proto.queryPermission = async () => "prompt";
        await localMedia.source("#00005");
        return false;
      } catch(e) {return e.message.includes("許可");}
      finally {proto.queryPermission=query;}
    }""")
    p.evaluate('duplicate()')
    p.reload()
    wait_ready(p)
    p.route('**/iframe_api',lambda r:r.fulfill(content_type='text/javascript',body="""window.YT={Player:class {
      constructor(el,o){this.events=o.events;setTimeout(o.events.onReady,5)}
      loadVideoById(){this.events.onStateChange({data:1})}
      stopVideo(){} getCurrentTime(){return 1}
    }};window.onYouTubeIframeAPIReady()"""))
    p.evaluate('startList([resolveKey("#00005"),resolveKey("#00008"),resolveKey("abcdefghijk"),resolveKey("#00005")])')
    p.wait_for_function('localVideo && playing && position()>=1')
    p.click('#start')
    p.wait_for_function('!playing && localVideo.paused')
    assert p.evaluate('history.get("#00005").count===1 && $("video").hidden')
    p.click('#start')
    p.wait_for_function('current?.local==="#00008" && playing && localVideo.videoWidth===192')
    assert p.evaluate('position()>=1 && position()<3 && current.end===3 && $("video").hidden')
    p.wait_for_function('current?.r.曲名==="公開曲" && playing && !localVideo && !$("video").hidden')
    p.evaluate('player.events.onStateChange({data:0})')
    p.wait_for_function('localVideo && playing')
    p.evaluate('player.events.onError({data:100})')
    assert p.evaluate('current?.local==="#00005" && active')
    p.evaluate('stop()')
    media_settings()
    p.get_by_text("再検索",exact=True).click()
    p.wait_for_function('document.querySelector(".mp4List").innerText.includes("ID重複")')
    close_settings()
    p.evaluate('single(resolveKey("#00005"))')
    p.wait_for_function('!active && current.entry.error.includes("重複")')
    p.evaluate("""async () => {
      const root=await navigator.storage.getDirectory();
      const sub=await root.getDirectoryHandle("テスト");
      await sub.removeEntry("作品",{recursive:true});
    }""")
    media_settings()
    p.get_by_text("再検索",exact=True).click()
    p.wait_for_function('document.querySelector(".mp4Settings").innerText.includes("検出 1 ファイル")')
    close_settings()
    open_admin(p)
    import_local()
    p.evaluate('single(resolveKey("#00005"))')
    p.wait_for_function('localVideo && playing')
    assert p.evaluate('!isOfficial(current.r) && songs.filter(isOfficial).length===1 && localVideo.videoWidth===192')
    p.evaluate('stop()')
    transfer(p,'#publish')
    assert 'ローカル' not in p.inner_text('#officialExport')
    p.click('#officialExport .close')
    media_settings()
    p.get_by_text("設定を解除",exact=True).click()
    p.wait_for_function('document.querySelector(".mp4Folder").innerText.includes("未設定")')
    assert p.evaluate('!!resolveKey("#00005")')
    p.close()
    print('Mixed MP4/WebM playback, cross-format duplicates, rescan, Excel, privacy and admin handoff passed')
    # Automatic local video rescan runs once after a successful song import in either library.
    for admin in [False,True]:
        p=create(1280,[])
        if admin: open_admin(p)
        else: p.evaluate('loadExcel()')
        p.evaluate("""async () => {
          const root=await navigator.storage.getDirectory();
          const folder=await root.getDirectoryHandle('テスト',{create:true});
          window.showDirectoryPicker=async()=>folder;
          const nested=await folder.getDirectoryHandle('作品',{create:true});
          const entries=FileSystemDirectoryHandle.prototype.entries;
          window.scans=0;
          window.failScan=false;
          FileSystemDirectoryHandle.prototype.entries=function(){
            if(this.name==='テスト') ++window.scans;
            if(window.failScan && this.name==='作品') throw Error('read error');
            return entries.call(this);
          };
          window.moveMovie=async () => {
            await folder.removeEntry('#01-旧.mp4');
            await nested.getFileHandle('#01-新.WEBM',{create:true});
          };
          await folder.getFileHandle('#01-旧.mp4',{create:true});
        }""")
        media_settings()
        p.click('.mp4Settings .primary')
        p.wait_for_selector('.mp4Item')
        close_settings()
        def import_table(rows, cancel=False):
            data=p.evaluate("""rows=>{
              const wb=XLSX.utils.book_new();
              const data=[["動画URL","ゲーム名","曲名","再生"],...rows];
              XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(data),"楽曲");
              return Array.from(new Uint8Array(XLSX.write(wb,{bookType:"xlsx",type:"array"})));
            }""",rows)
            transfer(p,'#openImport')
            p.set_input_files('#file',dict(name='入力.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer=bytes(data)))
            p.wait_for_selector('#import:enabled')
            p.click('#cancelImport' if cancel else '#import')
            p.wait_for_function('!$("importDialog").open')
        def check_scan(number, message='再検索が完了'):
            p.wait_for_function('message=>$("toast").textContent.includes(message)',arg=message)
            assert p.evaluate('scans')==number
        local_rows=[['#01','作品','A'],['#02','作品','B']]
        import_table(local_rows,True)
        assert p.evaluate('scans===1 && !resolveKey("#01")')
        import_table(local_rows)
        check_scan(2)
        assert p.evaluate('localMedia.source("#01").then(f=>f.file.name)')=='#01-旧.mp4'
        p.evaluate('moveMovie()')
        import_table([['https://youtu.be/12345678901','作品','YouTube'],['#03','作品','除外','×'],*local_rows])
        p.evaluate('navigator.locks.request("gameSongPlayer.mp4",()=>{})')
        assert p.evaluate('scans===2 && !resolveKey("#03") && !!resolveKey("12345678901")')
        import_table([['#01','作品','更新']])
        check_scan(3)
        assert p.evaluate('localMedia.source("#01").then(f=>f.file.name)')=='#01-新.WEBM'
        p.evaluate('failScan=true')
        import_table([['#01','作品','保存成功']])
        check_scan(4,'再検索に失敗')
        assert p.evaluate('resolveKey("#01").曲名==="保存成功"')
        assert p.evaluate('localMedia.source("#01").then(f=>f.file.name)')=='#01-新.WEBM'
        p.evaluate('FileSystemHandle.prototype.queryPermission=async()=>"prompt"')
        import_table([['#02','作品','許可待ち']])
        check_scan(4,'読み取りを許可')
        assert p.evaluate('resolveKey("#02").曲名==="許可待ち"')
        p.close()
    print('Automatic local video rescan after import, skip conditions, permission and failure recovery passed')
    # Audio files and artwork: local files only. Use a temporary picker and real ID3, covr and FLAC tags.
    import base64, subprocess
    from tempfile import TemporaryDirectory
    with TemporaryDirectory() as folder:
        work = Path(folder)
        def ff(*args):
            subprocess.run(['ffmpeg','-hide_banner','-loglevel','error',*args],check=True)
        def encoded(path):
            return base64.b64encode(path.read_bytes()).decode()
        cover = work/'cover.jpg'
        side = work/'side.png'
        ff('-f','lavfi','-i','color=c=orange:s=144x144','-frames:v','1','-threads','1',str(cover))
        ff('-f','lavfi','-i','color=c=purple:s=120x96','-frames:v','1','-threads','1',str(side))
        files={}
        for i, (ext,enc) in enumerate([('MP3','libmp3lame'),('m4a','aac'),('FLAC','flac')],1):
            src=work/('sample.'+ext)
            tagged=work/('tagged.'+ext)
            ff('-f','lavfi','-i','sine=frequency=440:duration=5','-c:a',enc,str(src))
            ff('-i',str(src),'-i',str(cover),'-map','0:a','-map','1:v','-c','copy','-disposition:v:0','attached_pic',
               '-metadata:s:v:0','comment=Cover (front)',str(tagged))
            files[f'#00{i}-埋込.{ext}']=encoded(tagged)
            files[f'#00{i+3}-音声.{ext}']=encoded(src)
        files.update({'#001-埋込.png':encoded(side),'#002.png':encoded(side),'#003-別名.png':encoded(side),
                      '#004-別名.PNG':encoded(side),'#005.jpg':encoded(cover),'#005-音声.png':encoded(side),
                      '#0060-別ID.png':encoded(side),'cover.jpg':encoded(cover),'folder.png':encoded(side)})
    for admin in [False,True]:
        p=create(1280,[])
        if admin: open_admin(p)
        p.evaluate("""async files=>{
          const root=await navigator.storage.getDirectory();
          const folder=await root.getDirectoryHandle("楽曲",{create:true});
          window.showDirectoryPicker=async()=>folder;
          const sub=await folder.getDirectoryHandle("作品",{create:true});
          const write = async (dir,name,data) => {
            const handle=await dir.getFileHandle(name,{create:true});
            const w=await handle.createWritable();
            await w.write(Uint8Array.from(atob(data),c=>c.charCodeAt(0)));
            await w.close();
          };
          await write(folder,"#006-別フォルダ.png",files["#001-埋込.png"]);
          for(const [name,data] of Object.entries(files))await write(sub,name,data);
        }""",files)
        p.click('#settings')
        p.get_by_text('動画・音声フォルダ設定',exact=True).click()
        p.click('.mp4Settings .primary')
        p.wait_for_function('document.querySelector(".mp4Settings").innerText.includes("検出 6 ファイル")')
        assert p.locator('.mp4Item').count()==6 and 'ID重複' not in p.inner_text('.mp4List')
        p.click('.mp4Settings .close')
        p.click('dialog[open] .close')
        transfer(p,'#openImport')
        csv='動画URL,ゲーム名,曲名,開始秒,終了秒,公式区分\n'+''.join(f'#00{i},作品,音声{i},1,4,公式\n' for i in range(1,7))
        p.set_input_files('#file',dict(name='楽曲.csv',mimeType='text/csv',buffer=csv.encode()))
        p.click('#import')
        p.wait_for_function('$("toast").textContent.includes("再検索が完了") && songs.filter(s=>localVideoId(s.動画URL)).length===6')
        assert p.evaluate('!management || (!songs.some(isOfficial) && songs.every(s=>!vid(s.動画URL)))')
        for i,width in enumerate([144,144,144,120,120,0],1):
            p.evaluate('id=>single(resolveKey(id))',f'#00{i}')
            p.wait_for_function('playing && $("localAudio") && position()>=1')
            if width:
                p.wait_for_function('width=>$("audioArtwork")?.naturalWidth===width',arg=width)
                assert p.evaluate('''() => {
                  const art = $("audioArtwork"), controls = $("localAudio");
                  return getComputedStyle(art).objectFit === "contain" &&
                    art.getBoundingClientRect().bottom<=controls.getBoundingClientRect().top+1;
                }''')
            else:
                p.wait_for_function('position()>1.35')
                assert not p.locator('#audioArtwork').count()
                assert p.evaluate('$("video").hidden && !$("screen").hidden && $("localAudio").controls')
        p.evaluate('startList([resolveKey("#002"),resolveKey("#006")])')
        p.wait_for_function('playing && $("audioArtwork") && current.local==="#002"')
        p.click('#start')
        p.wait_for_function('!playing && $("localAudio").paused')
        p.click('#start')
        p.wait_for_function('playing')
        p.evaluate('$("localAudio").currentTime=4.1')
        p.wait_for_function('current?.local==="#006" && playing')
        assert not p.locator('#audioArtwork').count()
        p.evaluate('stop()')
        assert not p.locator('#localAudio, #audioArtwork').count()
        p.close()
    print("MP3, M4A, FLAC playback, embedded and same-ID fallback artwork, blank, pause and next passed")
    # Video ID migration. Preserve repeated plays in tabs, never create duplicate library songs.
    for admin in [False,True]:
        p = create(1280, [])
        if admin: open_admin(p)
        p.evaluate("""() => {
          const ref = "18022-dlS3qYYqcqw";
          const row = {曲名:"元の曲",ゲーム名:"作品",曲ID:"18022",ブランド名:"Key",公式区分:"公式",動画URL:"https://youtu.be/dlS3qYYqcqw"};
          const dup = {...row,曲名:"重複した曲",曲ID:"20000",動画URL:"https://youtube.com/watch?v=dlS3qYYqcqw&t=50"};
          localStorage.setItem(management?storage:personalStorage, JSON.stringify([row,dup,{...row,曲ID:"300",曲名:"2曲目",動画URL:"https://youtu.be/-a-BdEfHijk"}]));
          localStorage.setItem(plStorage, JSON.stringify([{id:"selected",name:"保存",keys:[ref,"300--a-BdEfHijk",ref]}]));
          localStorage.setItem(prefStore, JSON.stringify({favorites:[],history:[[ref,{count:4,last:20}],["20000-dlS3qYYqcqw",{count:2,last:30}]]}));
          if (management) localStorage.setItem("gameSongPlayer.officialReview.v1", JSON.stringify({
            channels:[],videos:[],approvals:[[ref,JSON.stringify(["18022","dlS3qYYqcqw","Key","unknown"])]]
          }));
        }""")
        p.reload()
        wait_ready(p)
        assert p.evaluate('''() => {
          const list=JSON.parse(localStorage.getItem(management?storage:personalStorage));
          const refs=JSON.parse(localStorage.getItem(plStorage))[0].keys;
          return list.length===2 && list.every(r=>!("曲ID" in r)) && results.length===2 &&
            history.get("dlS3qYYqcqw").count===6 && refs.join(",")==="dlS3qYYqcqw,-a-BdEfHijk,dlS3qYYqcqw" &&
            customTabs[0].entries.every(e=>e.song && key(e.song)===e.ref) &&
            (!management || officialReview.inspect(songs[0]).checked);
        }''')
        assert not p.locator('#filterId').count() and '曲ID' not in p.locator('body').text_content()
        p.click('#dataMenu')
        with p.expect_download() as excluded:
            p.get_by_text('保留した曲をExcel出力').click()
        assert excluded.value.suggested_filename=='video-conflicts.xlsx'
        with p.expect_download() as saved:
            p.click('#adminBackup' if admin else '#personalBackup')
        dump=json.loads(saved.value.path().read_bytes())
        assert len(dump['songs'])==2 and '曲ID' not in str(dump) and '18022-' not in str(dump)
        p.click('#data .close')
        if admin:
            p.click('#newSong')
            for c,v in [('曲名','新曲'),('ゲーム名','作品'),('動画URL','https://www.youtube.com/embed/dlS3qYYqcqw')]:
                p.fill(f'#fields [name="{c}"]',v)
            p.click('#editform [type=submit]')
            assert '登録されています' in p.inner_text('#editError')
            p.click('#cancel')
        else:
            p.click('#personalAdd')
            form=p.locator('.personal-dialog')
            form.get_by_label('曲名',exact=True).fill('新曲')
            form.get_by_label('動画URL',exact=True).fill('https://www.youtube.com/shorts/dlS3qYYqcqw')
            form.get_by_text('保存',exact=True).click()
            assert '登録されています' in form.inner_text()
            form.get_by_text('キャンセル').click()
        transfer(p,'#openImport')
        p.set_input_files('#file',dict(name='重複.csv',mimeType='text/csv',
            buffer='曲名,動画URL,再生\n変更,https://youtu.be/dlS3qYYqcqw,\n除外,https://youtube.com/watch?v=dlS3qYYqcqw,×\n'.encode()))
        if admin:p.click('#import')
        p.wait_for_function('$("importError").textContent.includes("2行目と3行目")')
        assert p.evaluate('results.length===2 && resolveKey("dlS3qYYqcqw").曲名==="元の曲"')
        p.close()
    print("legacy video mapping, local conflict recovery, backup isolation and duplicate URL checks passed")
    # Combined UI. Check that opening a list or selecting a group uses the same tracks as its count.
    catalog=[dict(曲ID=str(i),曲名='曲'+str(i),ゲーム名='作品',ブランド名='Key' if i!=3 else '別会社',
                  動画URL='https://youtu.be/'+str(i)*11,公式区分='公式',発売日='202'+str(i)+'/01/01',
                  歌手名=singer,タグ='夏,夏祭り') for i,singer in enumerate(['甲 / 乙','甲','乙'],1)]
    for admin in (False,True):
        p=create(1280,catalog)
        if admin:
            open_admin(p)
            p.click('#dataInput')
            assert p.locator('#dataInputDialog .transferLabel').count()==3
            assert p.locator("#dataInputDialog #channelImport").is_visible()
            p.click('#loadpublic')
            p.wait_for_function('songs.length===3 && !$("loadpublic").disabled')
            assert not p.is_visible('#dataInputDialog')
        name=p.get_by_label('新しいタブ名',exact=True)
        for value in ['甲','2022','作品','Key']:
            p.locator('#rows').get_by_text(value,exact=True).first.click()
            p.locator('dialog.trackList').get_by_text('タブに一括登録').click()
            assert name.input_value()==value
            if value=='Key':
                p.click('.tabDialog .primary')
            else:
                p.click('.tabDialog .close')
        assert sorted(p.evaluate('customTabs[0].entries.map(e=>e.song.曲名)'))==['曲1','曲2']
        p.evaluate("""() => {
            history.set(key(songs.find(r=>r.曲名==='曲1')),{count:3,last:Date.now(),month:monthKey(),monthCount:2});
            savePrefs();
        }""")
        p.click('#stats')
        p.locator('.statRow').filter(has_text='Key').get_by_text('タブに一括登録').click()
        assert name.input_value()=='Key'
        p.click('.tabDialog .primary')
        assert p.evaluate('customTabs[0].entries.at(-1).song.曲名')=='曲1'
        p.click('#stats')
        p.get_by_text('登録曲統計',exact=True).click()
        assert p.locator('.statTiles strong').all_text_contents()==['3曲','1曲','2曲']
        assert p.locator('.statLabel strong').all_text_contents()==['2曲','1曲']
        for width in [320,390,1280]:
            p.set_viewport_size(dict(width=width,height=760))
            assert p.evaluate('''[document.documentElement,...document.querySelectorAll(".statsDialog,.statResults,.statLabel")].every(e=>e.scrollWidth<=e.clientWidth+1)''')
        p.select_option('.statControls select','タグ')
        p.fill('.statControls input','夏')
        assert '対象 3曲' in p.inner_text('.statHeading')
        assert p.locator('.statLabel strong').all_text_contents()==['3曲','3曲']
        p.fill('.statControls input','存在しないタグ')
        assert p.is_disabled('.statHeading .statsAdd')
        p.select_option('.statControls select','歌手名')
        assert p.locator('.statLabel strong').all_text_contents()==['2曲','2曲']
        p.fill('.statControls input','乙')
        assert '対象 2曲' in p.inner_text('.statHeading')
        p.click('.statHeading .statsAdd')
        assert name.input_value()=='乙'
        p.check('.tabChoices input')
        assert not name.input_value()
        p.uncheck('.tabChoices input')
        assert name.input_value()=='乙'
        p.click('.tabDialog .primary')
        assert sorted(p.evaluate('customTabs[1].entries.map(e=>e.song.曲名)'))==['曲1','曲3']
        p.click('#stats')
        p.get_by_text('登録曲統計',exact=True).click()
        p.select_option('.statControls select','発売日')
        p.locator('.statLabel').filter(has_text='2022').click()
        assert p.locator('.trackResults .detail').count()==1
        p.locator('.trackList').get_by_text('タブに一括登録').click()
        assert name.input_value()=='2022'
        p.close()
    print('common transfer menu, related lists, statistics and bulk tab actions passed')
    # Official review. Synthetic uploaders, no API key or live traffic.
    tracks = [dict(曲ID=str(i),曲名='曲'+str(i),ゲーム名='ゲーム',ブランド名='会社A' if i!=4 else '会社B',
                   動画URL='https://youtu.be/'+str(i)*11,公式区分=flag)
              for i,flag in enumerate(['非公式','公式','公式','', '公式'],1)]
    p=create(1280,tracks)
    open_admin(p)
    transfer(p,'#openImport')
    table=[['曲ID','ゲーム名','曲名','動画URL','公式区分','再生'],
           ['1','ゲーム','曲1','https://youtu.be/11111111111','公式',''],
           ['2','ゲーム','曲2','https://youtu.be/aaaaaaAAAAA','公式',''],
           ['4','ゲーム','曲4','https://youtu.be/44444444444','公式',''],
           ['6','ゲーム','曲6','https://youtu.be/66666666666','公式',''],
           ['7','ゲーム','曲7','https://youtu.be/77777777777','公式','×'],
           ['8','ゲーム','曲8','https://youtu.be/88888888888','非公式','']]
    buf=p.evaluate("""table=>{
        const book=XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(table),'楽曲');
        return Array.from(new Uint8Array(XLSX.write(book,{bookType:'xlsx',type:'array'})));
    }""",table)
    p.set_input_files('#file',dict(name='確認.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer=bytes(buf)))
    p.click('#import')
    changes=p.locator('#officialChanges')
    changes.wait_for()
    assert changes.locator('.reviewCard').count()==4
    for title in ['非公式 → 公式','空欄 → 公式','新規の公式曲']:
        assert title in changes.inner_text(),title
    changes.get_by_text('戻る',exact=True).click()
    assert p.evaluate('songs.length===5 && !isOfficial(songs[0])')
    p.click('#import')
    changes.get_by_text('確認して取り込む').click()
    p.wait_for_function('songs.length===8')
    transfer(p,'#publish')
    review=p.locator('#officialExport')
    assert p.is_disabled('#confirmPublish') and review.locator('input').count()==7
    review.locator('.close').click()
    channel='UC'+'a'*22
    other='UC'+'A'*22
    def youtube(route):
        from urllib.parse import urlparse,parse_qs
        ids=parse_qs(urlparse(route.request.url).query)['id'][0].split(',')
        assert len(ids)==8
        route.fulfill(json=dict(items=[dict(id=i,status=dict(embeddable=True),contentDetails=dict(duration='PT3M'),
            snippet=dict(channelId=channel if i[0] in '148' else other,channelTitle='同じ投稿者名')) for i in ids if i[0]!='6']))
    p.route('https://www.googleapis.com/youtube/v3/videos*',youtube)
    p.click('#auditOpen')
    p.fill('#auditKey','test-key-123')
    p.click('#auditRun')
    p.wait_for_function('!$("auditRun").disabled && $("auditStatus").textContent.includes("完了")')
    assert p.locator('#auditList th').all_text_contents()==['ブランド名','ゲーム名','曲名','判定','理由']
    row=p.locator('#auditRows tr').filter(has_text='曲1')
    assert row.locator('td').count()==5
    assert row.locator('td').all_text_contents()[:3]==['会社A','ゲーム','曲1']
    assert not p.locator('#auditRows td > button').count()
    cm=p.locator('#channelManager')
    p.evaluate('() => {window.realConfirm=window.confirm; window.confirm=()=>{throw Error("unexpected confirmation")}}')
    row.get_by_text('公式チャンネルに登録',exact=True).click()
    assert not cm.count()
    assert p.evaluate('JSON.parse(localStorage.getItem("gameSongPlayer.officialReview.v1")).channels')==[[channel,{"name":"同じ投稿者名","brand":"会社A"}]]
    p.evaluate('() => {window.confirm=window.realConfirm}')
    for width in [320,390,1280]:
        p.set_viewport_size(dict(width=width,height=730))
        assert p.locator('#auditList').evaluate('d=>d.scrollWidth<=d.clientWidth')
    assert '登録ブランドと不一致' in p.inner_text('#auditRows')
    assert '投稿元を取得できません' in p.inner_text('#auditRows')
    assert p.locator('#auditRows tr').filter(has_text='曲1').count()==0
    assert '要確認' in p.locator('#auditRows tr').filter(has_text='曲8').inner_text()
    p.click('#auditClose')
    transfer(p,'#publish')
    assert review.locator('input').count()==6
    assert review.locator('.reviewCard').filter(has_text='曲2').count()==2
    assert p.is_disabled('#confirmPublish')
    for width in [320,390,1280]:
        p.set_viewport_size(dict(width=width,height=730))
        assert review.evaluate('d=>d.scrollWidth<=d.clientWidth && d.querySelector(".reviewList").scrollWidth<=d.querySelector(".reviewList").clientWidth')
    review.locator('input').first.check()
    review.get_by_text('確認を保存',exact=True).click()
    assert review.locator('input').count()==5
    p.reload()
    wait_ready(p)
    transfer(p,'#publish')
    assert review.locator('input').count()==5
    for check in review.locator('input').all():check.check()
    with p.expect_download() as out:p.click('#confirmPublish')
    catalog=json.loads(out.value.path().read_bytes())
    assert len(catalog)==7 and all(r['公式区分']=='公式' for r in catalog)
    assert not any(s in str(catalog) for s in [channel,other,'test-key-123'])
    assert 'test-key-123' not in p.evaluate('JSON.stringify(localStorage)')
    transfer(p,'#publish')
    assert p.is_enabled('#confirmPublish')
    review.locator('.close').click()
    p.evaluate("""applyDraft(songs.map(s=>key(s)==='33333333333'?{...s,動画URL:'https://youtu.be/abcdefghijk'}:s),'変更')""")
    transfer(p,'#publish')
    assert p.is_disabled('#confirmPublish') and review.locator('input').count()==1
    assert 'abcdefghijk' in review.inner_text()
    review.locator('.close').click()
    p.click('#auditOpen')
    p.locator('#auditDialog').get_by_text('公式チャンネル管理').click()
    cm.get_by_text('削除',exact=True).click()
    cm.locator('.close').click()
    p.click('#auditClose')
    transfer(p,'#publish')
    assert '曲1' in review.inner_text() and p.is_disabled('#confirmPublish')
    review.locator('.reviewCard').filter(has_text='曲3').get_by_text('曲情報を編集').click()
    p.fill('#fields [name="公式区分"]','非公式')
    p.click('#editform [type="submit"]')
    transfer(p,'#publish')
    assert '曲3' not in review.inner_text()
    p.evaluate('() => {window.realConfirm=window.confirm; window.confirm=()=>{throw Error("unexpected confirmation")}}')
    review.locator('.reviewCard').filter(has_text='曲1').get_by_text('公式チャンネルに登録',exact=True).click()
    assert not cm.count() and '曲1' not in review.inner_text()
    p.evaluate('() => {window.confirm=window.realConfirm}')
    review.locator('.close').click()
    p.unroute('https://www.googleapis.com/youtube/v3/videos*')
    p.route('https://www.googleapis.com/youtube/v3/videos*',lambda route:route.fulfill(status=403,json={}))
    p.click('#auditOpen')
    p.fill('#auditKey','test-key-123')
    p.click('#auditRun')
    p.wait_for_function('!$("auditRun").disabled && $("auditStatus").textContent.includes("APIエラー")')
    p.click('#auditClose')
    transfer(p,'#publish')
    assert p.is_disabled('#confirmPublish') and '投稿元を取得できません' in review.inner_text()
    p.close()
    print("official channel ID, brand, Excel changes, approvals, JSON and video changes passed")
    # Register individual uploaders while reviewing the Excel import, before saving the draft.
    p=create(1280,[])
    open_admin(p)
    p.evaluate('() => {window.confirm=()=>{throw Error("unexpected confirmation")}}')
    channel='UC'+'x'*22
    other='UC'+'y'*22
    requests=[]
    def lookup_channels(route):
        from urllib.parse import urlparse,parse_qs
        query=parse_qs(urlparse(route.request.url).query)
        ids=query['id'][0].split(',')
        requests.append(ids)
        if query['key']==['failure']:
            route.fulfill(status=403,json={})
            return
        items=[dict(id=i,status=dict(embeddable=True),contentDetails=dict(duration='PT2M'),
                    snippet=dict(channelId=other if i[0]=='3' else channel,channelTitle='投稿元'+i[0])) for i in ids]
        route.fulfill(json=dict(items=items))
    p.route('https://www.googleapis.com/youtube/v3/videos*',lookup_channels)
    transfer(p,'#openImport')
    table=[['曲ID','ゲーム名','曲名','動画URL','ブランド名','公式区分']]+[
        [str(i),'作品'+str(i),'歌'+str(i),'https://youtu.be/'+str(i)*11,'会社'+str(i),'公式'] for i in range(1,4)]
    buf=p.evaluate("""table=>{
        const book=XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(table),'楽曲');
        return Array.from(new Uint8Array(XLSX.write(book,{bookType:'xlsx',type:'array'})));
    }""",table)
    p.set_input_files('#file',dict(name='登録.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer=bytes(buf)))
    p.click('#import')
    changes=p.locator('#officialChanges')
    first=changes.locator('.reviewCard').filter(has_text='歌1')
    first.get_by_text('投稿元を取得',exact=True).click()
    assert not requests and 'APIキーを入力' in changes.inner_text()
    def check_key(field):
        assert field.evaluate("""el => el.tagName==="TEXTAREA" && el.rows===1 &&
            el.autocomplete==="off" && !el.spellcheck && getComputedStyle(el).webkitTextSecurity==="disc" """)
        field.fill("test-key")
        field.press("End")
        field.press("Enter")
        assert field.input_value()=="test-key"
        assert field.evaluate("""el=>!el.dispatchEvent(new Event("copy",{cancelable:true}))""")
    key_input=changes.get_by_label("APIキー",exact=True)
    check_key(key_input)
    key_input.fill('failure')
    first.get_by_text('投稿元を取得',exact=True).click()
    changes.get_by_text('取得に失敗',exact=False).wait_for()
    assert not changes.get_by_text('公式チャンネルに登録').count()
    key_input.fill('temporary-key')
    first.get_by_text('投稿元を取得',exact=True).click()
    first.get_by_text('公式チャンネルに登録',exact=True).click()
    assert '登録済み' in first.inner_text() and p.evaluate('songs.length===0')
    assert requests==[['1'*11],['1'*11]]
    changes.get_by_text('投稿元を一括取得').click()
    changes.get_by_text('登録内容を確認').wait_for()
    assert requests[-1]==['2'*11,'3'*11]
    assert changes.get_by_text('公式チャンネルに登録').count()==1
    assert p.evaluate('JSON.parse(localStorage.getItem("gameSongPlayer.officialReview.v1")).channels')==[[channel,{"name":"投稿元1","brand":"会社1"}]]
    for width in [320,390,1280]:
        p.set_viewport_size(dict(width=width,height=790))
        assert changes.evaluate('d=>d.scrollWidth<=d.clientWidth')
    changes.get_by_text('戻る',exact=True).click()
    p.click('#import')
    first.get_by_text('登録済み').wait_for()
    changes.get_by_text('確認して取り込む').click()
    p.wait_for_function('songs.length===3')
    p.click('#auditOpen')
    check_key(p.locator('#auditKey'))
    p.fill('#auditKey','temporary-key')
    p.click('#auditRun')
    p.wait_for_function('!$("auditRun").disabled && $("auditStatus").textContent.includes("完了")')
    p.locator('#auditRows').get_by_text('登録内容を確認').click()
    cm=p.locator('#channelManager')
    save=cm.get_by_text('登録・更新',exact=True)
    for theme in ['dark','light']:
        p.evaluate('theme=>document.documentElement.dataset.theme=theme',theme)
        assert save.evaluate('b=>getComputedStyle(b).color==="rgb(255, 255, 255)" && getComputedStyle(b).fontWeight==="700"')
    cm.locator('input').nth(2).fill('')
    save.click()
    cm.wait_for(state='detached')
    assert p.is_visible('#auditDialog')
    assert '登録ブランドと不一致' not in p.inner_text('#auditRows')
    p.locator('#auditDialog').get_by_text('公式チャンネル管理').click()
    cm.locator('input').first.fill('bad-id')
    save.click()
    assert cm.is_visible() and '24文字' in cm.inner_text()
    cm.locator('input').first.fill(other)
    save.click()
    cm.wait_for(state='detached')
    assert p.is_visible('#auditDialog') and not p.locator('#auditRows tr').count()
    assert 'temporary-key' not in p.evaluate('JSON.stringify([localStorage,sessionStorage])')
    p.reload()
    wait_ready(p)
    transfer(p,'#publish')
    assert p.is_enabled('#confirmPublish')
    p.close()
    print('Excel uploader lookup, per-row registration and manager save without confirmation passed')
    # Full and legacy backups, and the dedicated channel workbook.
    source=[dict(曲ID=str(i),曲名='曲'+str(i),ゲーム名='作品',ブランド名='会社A',
                 動画URL='https://youtu.be/'+str(i)*11,公式区分='公式' if i<3 else '非公式') for i in [1,2,3]]
    p=create(1280,source)
    open_admin(p)
    cid='UC'+'a'*22
    cid2='UC'+'A'*22
    def current_review():
        return p.evaluate('JSON.parse(localStorage.getItem("gameSongPlayer.officialReview.v1"))')
    p.evaluate("""id=>{
        officialReview.record('11111111111',{channelId:id,channelTitle:'テスト公式'});
        officialReview.record('22222222222',null);
        officialReview.sync(songs);
        $("auditKey").value="secret-key-fixture";
    }""",cid)
    transfer(p,'#publish')
    p.locator('#officialExport').get_by_text('公式チャンネルに登録',exact=True).click()
    p.locator('#officialExport input').check()
    p.locator('#officialExport').get_by_text('確認を保存').click()
    p.click('#officialExport .close')
    p.click('#dataMenu')
    with p.expect_download() as backup:p.click('#adminBackup')
    contents=backup.value.path().read_bytes()
    saved=json.loads(contents)
    assert saved['format']=='gameSongPlayer.admin.v2' and len(saved['songs'])==3
    saved_review=saved['officialReview']
    assert saved_review==current_review()
    assert len(saved_review['channels'])==1 and len(saved_review['approvals'])==1 and len(saved_review['videos'])==2
    assert b'secret-key-fixture' not in contents and admin_password.encode() not in contents
    def manage_channels():
        p.locator('#data').get_by_text('公式チャンネル管理',exact=True).click()
        return p.locator('#channelManager')
    cm=manage_channels()
    assert not cm.locator('#channelFile').count()
    cm.locator('.close').click()
    p.click('#data .close')
    with p.expect_download() as xl:transfer(p,'#channelExport')
    xlsx=xl.value.path().read_bytes()
    sheet=p.evaluate("""buf=>{
        const wb=XLSX.read(new Uint8Array(buf), {type:"array"});
        return XLSX.utils.sheet_to_json(wb.Sheets["公式チャンネル"],{header:1,defval:""});
    }""",list(xlsx))
    assert sheet==[['チャンネルID','チャンネル名','ブランド名'],[cid,'テスト公式','会社A']]
    p.close()
    p=create(1280,[])
    open_admin(p)
    p.click('#dataInput')
    cm=p.locator('#dataInputDialog')
    def input_channels(buf):
        cm.locator('#channelFile').set_input_files(dict(name='公式チャンネル.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer=buf))
    def import_table(data):
        buf=p.evaluate("""table=>{
            const book=XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(table),'公式チャンネル');
            return Array.from(new Uint8Array(XLSX.write(book,{bookType:'xlsx',type:'array'})));
        }""",data)
        input_channels(bytes(buf))
    preview=p.locator('#channelPreview')
    input_channels(xlsx)
    preview.get_by_text('追加・更新',exact=True).click()
    assert current_review()['channels']==saved_review['channels']
    input_channels(xlsx)
    cm.get_by_text('全1件が登録済み',exact=False).wait_for()
    import_table(sheet+[sheet[1]])
    cm.get_by_text('重複しています',exact=False).wait_for()
    import_table(sheet+[['invalid','不正','']])
    cm.get_by_text('不正です',exact=False).wait_for()
    assert current_review()['channels']==saved_review['channels']
    changes=[sheet[0],[cid,'改名',''],[cid2,'別チャンネル','会社B']]
    import_table(changes)
    preview.wait_for()
    assert '全ブランド' in preview.inner_text() and '追加 1件' in preview.inner_text() and '更新 1件' in preview.inner_text()
    preview.get_by_text('キャンセル').click()
    assert current_review()['channels']==saved_review['channels']
    import_table(changes)
    preview.get_by_text('追加・更新').click()
    assert current_review()['channels']==[[cid,dict(name='改名',brand='')],[cid2,dict(name='別チャンネル',brand='会社B')]]
    input_channels(xlsx)
    preview.get_by_text('追加・更新').click()
    assert len(current_review()['channels'])==2
    for width in [320,390,1280]:
        p.set_viewport_size(dict(width=width,height=790))
        assert cm.evaluate('d=>d.scrollWidth<=d.clientWidth')
    cm.locator('.close').click()
    p.click('#dataMenu')
    with p.expect_download() as no_tracks:p.click('#adminBackup')
    assert len(json.loads(no_tracks.value.path().read_bytes())['officialReview']['channels'])==2
    def restore_data(data,message):
        p.evaluate('$("adminStatus").textContent=""')
        p.set_input_files('#adminFile',dict(name='backup.json',mimeType='application/json',buffer=json.dumps(data).encode()))
        p.wait_for_function('s=>$("adminStatus").textContent.includes(s)',arg=message)
    restore_data(dict(format='gameSongPlayer.admin.v1',songs=source[:1]),"保持しました")
    assert len(current_review()['channels'])==2 and p.evaluate('songs.length===1')
    bad=dict(saved_review,channels=[saved_review['channels'][0]]*2)
    restore_data(dict(saved,officialReview=bad),'不正')
    assert len(current_review()['channels'])==2 and p.evaluate('songs.length===1')
    p.evaluate("""()=>{window.writeStorage=Storage.prototype.setItem;
        Storage.prototype.setItem=function(k,v){
            if(k==="gameSongPlayer.officialReview.v1")throw new DOMException("full","QuotaExceededError");
            return writeStorage.call(this,k,v);
        }}""")
    restore_data(saved,'保存に失敗')
    p.evaluate("()=>{Storage.prototype.setItem=window.writeStorage}")
    assert len(current_review()['channels'])==2 and p.evaluate('songs.length===1 && JSON.parse(localStorage.getItem(storage)).length===1')
    restore_data(saved,'復元しました')
    assert current_review()==saved_review
    p.reload()
    wait_ready(p)
    assert current_review()==saved_review and p.evaluate('songs.length===3')
    transfer(p,'#publish')
    assert p.is_enabled('#confirmPublish')
    with p.expect_download() as published:p.click('#confirmPublish')
    public_data=published.value.path().read_bytes()
    assert len(json.loads(public_data))==2 and cid.encode() not in public_data and b'officialReview' not in public_data
    p.close()
    print('channel workbook, v2 recovery, v1 compatibility, rollback and public JSON isolation passed')
    # End official review
    # Real XLSX rows can omit the last cell. Only columns with a header may clear a stored value.
    for admin in (False, True):
        p = create(1280, [])
        if admin:
            open_admin(p)
            p.wait_for_function('typeof initialized !== "undefined" && initialized && window.XLSX')
        for button, direction in ([('dataInput','download'),('dataOutput','upload')] if admin else
                                  [('openImport','download'),('export','upload')]):
            assert p.evaluate("""([button, direction]) =>
              $(button).querySelector('svg path').getAttribute('d')===paths[direction]""", [button, direction])
        def input_xlsx(table):
            if not admin:
                p.evaluate('loadExcel()')
            buf = p.evaluate("""table => {
                const book = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(table), "楽曲");
                return Array.from(new Uint8Array(XLSX.write(book, {bookType:'xlsx',type:'array'})));
            }""", table)
            transfer(p,'#openImport')
            p.set_input_files('#file', dict(name='更新.xlsx', mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer=bytes(buf)))
            if not admin:
                p.wait_for_function('!!$("importError").textContent || $("importPreview").textContent.includes("スキップ")')
                assert not p.inner_text('#importError'), p.inner_text('#importError')
            p.click('#import')
            if admin:
                p.wait_for_function('!$("importDialog").open || $("officialChanges") || !!$("importError").textContent')
                if p.is_visible('#officialChanges'):p.click('#officialChanges .primary')
            p.wait_for_function('!$("importDialog").open || !!$("importError").textContent')
            assert not p.inner_text('#importError'), p.inner_text('#importError')
        input_xlsx([['曲ID','ゲーム名','曲名','動画URL','歌手','発売日','媒体','開始秒','終了秒','タグ'],
                    ['001','作品','曲','https://youtu.be/abcdefghijk','歌手','2024','CD',5,20,'タグ']])
        assert p.evaluate('resolveKey("abcdefghijk").開始秒==="5"')
        input_xlsx([['動画URL','歌手','発売日','終了秒','開始秒'],['https://youtu.be/abcdefghijk',None,None,25]])
        p.reload()
        wait_ready(p)
        song = p.evaluate('resolveKey("abcdefghijk")')
        assert all(song[k]=='' for k in ['開始秒','歌手名','発売日'])
        assert song['終了秒']=='25' and song['媒体']=='CD' and song['タグ']=='タグ'
        assert song['曲名']=='曲' and song['動画URL']=='https://youtu.be/abcdefghijk'
        assert '歌手不明' in p.inner_text('#rows')
        input_xlsx([['曲ID','曲名','ゲーム名','動画URL','開始秒','終了秒','タグ'],
                    ['001','新曲名','作品','https://youtu.be/abcdefghijk',0,None,None]])
        song = p.evaluate('resolveKey("abcdefghijk")')
        assert song['開始秒']=='0' and song['終了秒']==song['タグ']=='' and song['曲名']=='新曲名'
        assert song['媒体']=='CD'
        input_xlsx([['曲ID','ゲーム名','曲名','動画URL'],
                    ['18022','作品','短縮','https://youtu.be/dlS3qYYqcqw?t=10'],
                    ['18022','作品','別動画','https://www.youtube.com/watch?v=dlS3qYYqcqW']])
        input_xlsx([['曲ID','動画URL','曲名'],
                    ['18022','https://www.youtube.com/watch?v=dlS3qYYqcqw','変更後']])
        assert p.evaluate('resolveKey("18022-dlS3qYYqcqw").曲名==="変更後" && !resolveKey("id:18022")')
        assert p.evaluate('resolveKey("18022-dlS3qYYqcqW").曲名==="別動画"')
        p.evaluate('''() => {
          const rows = songs.filter(r => key(r).startsWith("dlS3"));
          commitTabs([makeTab('複数', rows.map(makeEntry))]);
        }''')
        p.reload()
        wait_ready(p)
        assert p.evaluate('customTabs[0].entries.map(e=>key(e.song))')==["dlS3qYYqcqw","dlS3qYYqcqW"]
        with p.expect_download() as result:
            transfer(p,'#export')
        sheet = p.evaluate('''buf => {
          const wb = XLSX.read(new Uint8Array(buf), {type:"array"});
          return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {header:1, raw:false});
        }''',list(result.value.path().read_bytes()))
        assert 'ID' not in sheet[0] and '動画URL' in sheet[0]
        assert '曲ID' not in sheet[0] and len(sheet)==4
        transfer(p,'#openImport')
        p.set_input_files('#file',dict(name='差分.csv',mimeType='text/csv',buffer='曲ID,曲名\n18022,不明\n'.encode()))
        if admin: p.click('#import')
        p.wait_for_function('$("importError").textContent.includes("動画URL")')
        p.click('#cancelImport')
        assert p.evaluate('resolveKey("18022-dlS3qYYqcqw").曲名==="変更後"')
        input_xlsx([['曲ID','ゲーム名','曲名','動画URL','再生','公式区分','映像種別'],
                    ['21','作品','公開用','https://youtu.be/2121212121x','','公式','PV'],
                    ['22','作品','個人用','https://youtu.be/2222222222x','　','非公式','静止画'],
                    ['23','作品','除外1','https://youtu.be/2323232323x','非公式','公式','PV'],
                    ['24','作品','除外2','https://youtu.be/2424242424x',0,'公式','PV'],
                    ['25','作品','除外3','不正なURL','×','公式','PV']])
        assert p.evaluate('resolveKey("2121212121x").映像種別==="PV" && resolveKey("2222222222x").公式区分==="非公式"')
        assert p.evaluate('!songs.some(r=>r.曲名.startsWith("除外"))')
        assert p.evaluate('songs.filter(matchSong({...defaults,officialClass:"公式"},"")).map(key)')==['2121212121x']
        assert p.evaluate('songs.filter(matchSong(defaults,"静止画")).map(key)')==['2222222222x']
        if admin:
            transfer(p,'#publish')
            p.check('#officialExport input')
            with p.expect_download() as export:
                p.click('#confirmPublish')
            catalog = json.loads(export.value.path().read_bytes())
            assert len(catalog)==1 and '曲ID' not in catalog[0] and catalog[0]['公式区分']=='公式'
            assert catalog[0]['映像種別']=='PV' and '再生' not in catalog[0] and '公開' not in catalog[0]
        with p.expect_download() as result:
            transfer(p,'#export')
        output = p.evaluate("""buf=>{
            const wb=XLSX.read(new Uint8Array(buf), {type:"array"});
            return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{defval:""});
        }""",list(result.value.path().read_bytes()))
        assert all('公開' not in r and r['再生']=='' and 'ID' not in r for r in output)
        assert any(r['公式区分']=='非公式' and r['映像種別']=='静止画' for r in output)
        flags = [['動画URL','曲名','再生','映像種別'], ['https://youtu.be/2121212121x','除外','×',''], ['https://youtu.be/2222222222x','更新後','','']]
        if admin:
            p.evaluate('() => {window.savedConfirm=window.confirm; window.confirm = text => {window.question=text; return false}}')
            transfer(p,'#openImport')
            p.set_input_files('#file',dict(name='確認.csv',mimeType='text/csv',
                buffer='動画URL,曲名,再生\nhttps://youtu.be/2121212121x,除外,×\nhttps://youtu.be/2222222222x,更新後,\n'.encode()))
            p.click('#import')
            p.wait_for_function('!$("import").disabled')
            assert p.evaluate('question.includes("再生") && question.includes("1 曲")')
            assert p.evaluate('resolveKey("2121212121x") && resolveKey("2222222222x").曲名==="個人用"')
            p.click('#cancelImport')
            p.evaluate('() => {window.confirm=window.savedConfirm}')
        input_xlsx(flags)
        p.reload()
        wait_ready(p)
        assert p.evaluate('!!resolveKey("2121212121x")') == (not admin)
        assert p.evaluate('resolveKey("2222222222x").映像種別==="" && resolveKey("2222222222x").曲名==="更新後"')
        p.close()
    print("XLSX blank cells, video keys, missing URLs, roundtrip and input/output icons passed")

    for admin in (False, True):
        p = create(390, [dict(曲ID='18022',曲名='元曲',ゲーム名='作品',動画URL='https://youtu.be/dlS3qYYqcqw')])
        if admin: open_admin(p)
        assert not p.locator('#smart').count()
        p.evaluate("""() => {
          const ref = "18022-dlS3qYYqcqw";
          localStorage.setItem(plStorage,JSON.stringify([{id:"selected",name:"旧",keys:[ref,ref]}]));
          localStorage.setItem(prefStore,JSON.stringify({favorites:[],history:[[ref,{count:8,last:123}]]}));
          write(orderKey,{all:{column:"shuffle",direction:1,keys:[ref]}});
          write(manualKey,{all:[ref]});
          write(sessionKey,{tab:"selected",ref,index:1,pos:13});
          initialized=false;
          if(!management) localStorage.setItem(changesStorage,JSON.stringify([{id:"18022-dlS3qYYqcqw",fields:{曲名:"旧編集"},hidden:false}]));
        }""")
        p.reload()
        wait_ready(p)
        assert p.evaluate('''() => {
          const ref = "dlS3qYYqcqw";
          return JSON.parse(localStorage.getItem(plStorage))[0].keys.every(k=>k===ref) &&
              history.get(ref).count===8 && orders.all.keys[0]===ref && manualOrders.all[0]===ref &&
              resumePoint.pos===13 && resumePoint.entry===customTabs[0].entries[1];
        }''')
        if admin:
            p.click('#rows .editSong')
            p.fill('#fields [name="動画URL"]','https://youtu.be/abcdefghijk')
            p.click('#editform [type="submit"]')
        else:
            assert p.evaluate('results[0].曲名==="旧編集"')
            p.click('#rows button[title="自分用に編集"]')
            edit = p.locator('dialog.personal-dialog')
            edit.get_by_label("動画URL", exact=True).fill('https://youtu.be/abcdefghijk')
            edit.get_by_text("保存", exact=True).click()
        p.reload()
        wait_ready(p)
        assert p.evaluate('''customTabs[0].entries.every(e=>e.ref==="abcdefghijk" && key(e.song)===e.ref)
          && history.get("abcdefghijk").count===8 && manualOrders.all[0]==="abcdefghijk"''')
        p.close()
    print("legacy tabs, resume, history, public changes, orders and video changes passed")

    def add_tab(name):
        p.click('#newTab')
        p.fill('dialog[open] input', name)
        p.click('dialog[open] .primary')
        assert p.inner_text('#destination option:checked') == name

    def tab_button(name):
        return p.locator('#tabStrip').get_by_title(name, exact=True)

    def names():
        return p.locator('#tabStrip span').all_text_contents()

    # Migrate the legacy lists once, including repeated songs and unavailable IDs.
    for page in ['', 'admin.html']:
        p = create(1280, [dict(曲ID=str(i), 曲名='曲'+str(i), ゲーム名='作品', 歌手名='歌手',
                               動画URL='https://youtu.be/'+str(i).zfill(11)) for i in range(4,0,-1)])
        if page:
            open_admin(p)
        assert p.is_visible('#credits') and not p.locator('#addNow, .caption > button').count()
        assert p.locator('#rows .addTrack').count()==4 and p.is_visible('#addall')
        assert names()==["すべて"] and not p.locator(".star, #favoriteFilter, #brands, #works, #queueTab, #playlistTab").count()
        p.evaluate("""() => {
          localStorage.removeItem(plStorage);
          localStorage.setItem("gameSongPlayer.queue."+mode+".v1",JSON.stringify({keys:["id:3","id:2","id:3"],cursor:-1}));
          localStorage.setItem(prefStore,JSON.stringify({favorites:["id:1","id:3"],history:[]}));
          localStorage.setItem("gameSongPlayer.playlists.v1",JSON.stringify([{name:"旧",keys:["id:4","id:4","id:missing"]}]));
        }""")
        p.reload()
        wait_ready(p)
        assert names()==["すべて","選択した曲","お気に入り","旧"],names()
        assert p.evaluate('tab==="all" && customTabs[1].entries.length===2 && customTabs[2].entries.length===3')
        tab_button("旧").click()
        assert p.locator("#rows .song").count()==2 and "1曲" in p.inner_text("#notice")
        tab_button("選択した曲").click()
        assert p.locator('#rows .songTitle strong').all_text_contents()==['曲3','曲2','曲3']
        p.click('#all')
        add_tab("通勤")
        p.click('#rows .addTrack')
        assert p.evaluate('customTabs[3].entries.length===1 && tab==="all"')
        p.locator('#rows .addTrack').nth(1).click(button='right')
        checks=p.locator('dialog[open] .tabChoices input')
        checks.first.check()
        checks.last.check()
        p.click('dialog[open] .primary')
        assert p.evaluate('customTabs[0].entries.length===4 && customTabs[3].entries.length===2')
        p.locator('#rows .addTrack').first.hover()
        p.mouse.down()
        p.wait_for_timeout(600)
        p.mouse.up()
        assert checks.count()==4
        p.fill('dialog[open] input[aria-label="新しいタブ名"]','作業中')
        p.click('dialog[open] .primary')
        assert p.evaluate('customTabs[4].entries.length===1 && customTabs[3].entries.length===2')
        p.select_option('#destination',label='通勤')
        p.fill('#query','曲2')
        p.wait_for_function("results.length===1")
        p.click('#addall')
        tab_button("通勤").click()
        assert p.locator('#rows .songTitle strong').all_text_contents()==['曲4','曲3','曲2']
        p.click('#selectionMenu')
        p.locator('#rows .moveCheck input').last.check()
        p.click('#moveTop')
        assert p.locator('#rows .songTitle strong').all_text_contents()==['曲2','曲4','曲3']
        p.click('#deleteSelectedQueue')
        assert p.evaluate('results.length===2')
        p.click('#toast button')
        p.click('#selectionMenu')
        p.click('#all')
        assert p.input_value('#query')=='曲2'
        p.click('#addall')
        p.click('#reset')
        tab_button("通勤").click()
        p.click('#selectionMenu')
        p.click('#dedupe')
        assert p.evaluate('results.length===3')
        p.fill('#query','曲4')
        p.wait_for_function('results.length===1')
        p.click('#clear')
        assert p.evaluate('!results.length && getTab(tab).entries.length===2')
        p.click('#reset')
        p.click('#selectionMenu')
        p.click('#rows button[title="このタブから外す"]')
        assert p.evaluate('results.length===1 && pool("all").length===4')
        p.click('#toast button')
        tab_button("通勤").drag_to(tab_button("作業中"))
        assert names()[-2:]==['作業中','通勤']
        p.click('#manageTabs')
        assert p.locator('.manageRows .tabLine button').count()==10
        moves = p.locator('dialog[open] .columnMoves')
        assert moves.locator('button:disabled').count()==3
        p.get_by_label('通勤を選択',exact=True).check()
        p.get_by_label('作業中を選択',exact=True).check()
        moves.get_by_title('選択したタブを上へ').click()
        assert names()[-3:]==['作業中','通勤','旧']
        moves.get_by_title('選択したタブを下へ').click()
        moves.get_by_text('選択解除').click()
        assert p.locator('.manageRows input:checked').count()==0
        p.get_by_label('通勤を選択',exact=True).check()
        moves.get_by_title('選択したタブを上へ').click()
        p.get_by_title('通勤の名前を変更',exact=True).click()
        p.fill('dialog[open] input','朝')
        p.click('dialog[open] .primary')
        p.click('#manageTabs')
        p.get_by_title('選択した曲を削除',exact=True).click()
        p.click('dialog[open] .close')
        p.reload()
        wait_ready(p)
        assert names()==['すべて','お気に入り','旧','朝','作業中']
        assert p.evaluate('pool("all").length===4 && customTabs[2].entries.length===2')
        assert p.evaluate('JSON.parse(localStorage.getItem("gameSongPlayer.queue."+mode+".v1")).keys.length===3')
        p.click('#all')
        p.evaluate('localStorage.setItem(plStorage, "[]")')
        p.click('#rows .addTrack')
        assert p.evaluate('localStorage.getItem(plStorage)==="[]"')
        assert '別画面' in p.inner_text('#toast')
        p.reload()
        wait_ready(p)
        assert names()==['すべて']
        p.close()
    print("tab migration, single, multi, hold, filtered bulk, move, undo, dedupe, rename and delete passed")

    for page in ['', 'admin.html']:
        p = create(1280, [dict(曲ID=str(100-i), 曲名='曲'+str(i), ゲーム名='作品', 歌手名='歌手',
                               動画URL='https://youtu.be/'+str(i).zfill(11)) for i in range(70)])
        if page:
            open_admin(p)
        assert not p.locator('#visibility').count()
        assert p.get_attribute('#selectionMenu','aria-label')=='位置を変更'
        p.click('#selectionMenu')
        p.locator('#rows .moveCheck input').nth(2).click()
        p.click('#moveTop')
        p.click('#selectionMenu')
        p.reload()
        wait_ready(p)
        assert p.evaluate('tabSongs[0].曲名==="曲2" && orders.all.column==="manual"')
        p.route('**/iframe_api',lambda r:r.fulfill(content_type='text/javascript',body="""window.YT={Player:class {
           constructor(id,opts){this.events=opts.events;setTimeout(opts.events.onReady,5)}
           loadVideoById(){this.events.onStateChange({data:1})}
           getCurrentTime(){return 1}
           stopVideo(){}
        }};window.onYouTubeIframeAPIReady();"""))
        # Place a row exactly on the bottom edge. After play, the following row should fit too.
        for active in (14,59):
            p.evaluate('''i=>{let row=$('rows').querySelectorAll('.song')[i];
                window.scrollBy(0,row.getBoundingClientRect().bottom-innerHeight)}''',active)
            p.locator('#rows .songTitle strong').nth(active).click()
            p.wait_for_function("""i=>{const rows=$('rows').querySelectorAll('.song');
                return rows[i].classList.contains('live') && rows[i+1]?.getBoundingClientRect().bottom<=innerHeight+1}""",arg=active)
            p.evaluate('player.events.onStateChange({data:0})')
            p.wait_for_function("""i=>{const rows=$('rows').querySelectorAll('.song');
                return rows[i+1].classList.contains('live') && rows[i+2].getBoundingClientRect().bottom<=innerHeight+1}""",arg=active)
        p.set_viewport_size({'width':390, 'height':840})
        add_tab("長い一覧")
        p.click('#addall')
        tab_button("長い一覧").click()
        p.evaluate("""() => {
          $("toast").hidden=true;
          const row=$("rows").querySelectorAll(".song")[59];
          window.scrollBy(0,row.getBoundingClientRect().bottom-innerHeight);
        }""")
        p.locator('#rows .songTitle strong').nth(59).click()
        p.wait_for_function("""() => {
          const rows=$("rows").querySelectorAll(".song");
          return rows[59].classList.contains("live") && rows[59].getBoundingClientRect().top > 0
              && rows[60]?.getBoundingClientRect().bottom<=innerHeight+1;
        }""")
        p.close()
    print("direct play, all-tab positions and scrolling passed")
    # Public Excel input is local to this browser. Existing public IDs are always protected.
    p = create(390, [
        dict(曲ID="123", 曲名="配信曲", ゲーム名="作品", 動画URL="https://youtu.be/abcdefghijk"),
        dict(曲ID="124", 曲名="非表示", ゲーム名="作品", 動画URL="https://youtu.be/12345678901"),
    ])
    p.evaluate('updatePublicChange("12345678901", {}, true)')
    p.evaluate('updatePublicChange("abcdefghijk", {曲名:"自分用の曲"})')
    p.evaluate('localStorage.setItem("erogeSongAdmin.v1", "untouched")')
    assert p.evaluate("!window.XLSX")
    for w in [320,390,670,768,841,980,1280]:
        p.set_viewport_size({'width': w, 'height': 850})
        assert p.is_visible('#export') and p.is_visible('#openImport')
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth && $("openImport").offsetTop===$("export").offsetTop')
    p.set_viewport_size({'width': 320, 'height': 820})
    def import_csv(csv, encoding='utf-8'):
        if not p.is_visible('#importDialog'):
            transfer(p,'#openImport')
        p.set_input_files('#file', dict(name='songs.csv', mimeType='text/csv', buffer=csv.encode(encoding)))
        p.wait_for_function('!!$("importError").textContent || $("importPreview").textContent.includes("スキップ")')
    header = "曲ID,曲名,動画URL,発売日,歌手名,関係ブランド,流通,年齢,媒体,再生\n"
    link = 'https://youtu.be/ZZZZZZZZZZZ'
    data = header + f"123,上書き不可,https://youtu.be/abcdefghijk\n124,上書き不可,https://youtu.be/12345678901\n001,個人曲,{link},2024/7/8,歌手,関連,一般,全年齢,DVD,\n,追加曲,https://youtu.be/YYYYYYYYYYY,2020\n99,未登録,\n"
    import_csv(data,'cp932')
    assert '追加 2曲　更新 0曲　スキップ 3曲' in p.inner_text('#importPreview')
    assert p.evaluate('personalSongs.length===0 && $("importDialog").scrollWidth <= $("importDialog").clientWidth')
    p.click('#cancelImport')
    assert p.evaluate('personalSongs.length===0')
    import_csv(data)
    p.click('#import')
    assert p.evaluate('personalSongs.length===2 && publicSongs.length===1 && publicSongs[0].曲名==="自分用の曲" && catalog[0].曲名==="配信曲"')
    assert p.evaluate('personalSongs[0].発売日==="2024/07/08" && personalSongs.every(r=>!("曲ID" in r))')
    p.reload()
    wait_ready(p)
    import_csv(data)
    assert p.is_disabled('#import') and 'スキップ 5曲' in p.inner_text('#importPreview')
    import_csv(header + f"002,新曲,{link}\n002,重複,{link}\n")
    assert p.is_disabled('#import') and '重複' in p.inner_text('#importError')
    import_csv(header + f"002,新曲,{link}\n003,不正,https://example.org/\n")
    assert p.is_disabled('#import') and '3行目' in p.inner_text('#importError')
    assert p.evaluate('personalSongs.length===2')
    import_csv(header + f"001,更新後,{link}\n")
    assert '更新 1曲' in p.inner_text('#importPreview')
    p.click('#import')
    assert p.evaluate('personalSongs.length===2 && personalSongs[0].曲名==="更新後" && personalSongs[0].媒体==="" && personalSongs[0].歌手名==="" && personalSongs[0].発売日===""')
    p.fill('#query','更新後')
    p.wait_for_function("results.length===1")
    with p.expect_download() as xlsx:
        transfer(p,'#export')
    assert xlsx.value.suggested_filename.endswith('.xlsx')
    transfer(p,'#openImport')
    p.set_input_files('#file', dict(name='export.xlsx', mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer=xlsx.value.path().read_bytes()))
    p.wait_for_function('$("importPreview").textContent.includes("スキップ 3曲")')
    assert p.is_disabled('#import')
    assert p.evaluate('localStorage.getItem("erogeSongAdmin.v1")==="untouched" && publicChanges.get("12345678901").hidden')
    p.close()
    print("public Excel/CSV preview, ID protection, edit, reload and round-trip passed")
    # Selected rows share the library view and edits. Unknown singers are a display fallback only.
    for admin in (False, True):
        sample = [dict(曲ID=str(100-i), 曲名="曲"+str(i), 歌手名="" if not i else "歌手",
                       ゲーム名="作品"+str(i//2), ブランド名="会社"+str(i//2),
                       発売日="2024/01/02", 関係ブランド="系列", 流通="一般", 年齢="全年齢",
                       媒体="DVD", 公式区分="公式", 映像種別="ムービー", 動画URL="https://youtu.be/abcdefghij"+str(i)) for i in range(4)]
        p = create(1280, sample)
        if admin:
            open_admin(p)
        assert p.inner_text('#credits') == "曲0　作品0　歌手不明　2024　会社0", p.inner_text('#credits')
        add_tab("一覧")
        before=p.locator("#rows .trackInfo").all_text_contents()
        p.click('#addall')
        tab_button("一覧").click()
        assert p.locator('#rows .trackInfo').all_text_contents()==before
        p.click('#filter')
        for field, value in [('singer','歌手不明'), ('release','2024/1/2'),
                             ('distribution','一般'), ('age','全年齢'), ('medium','DVD'), ('officialClass','公式'), ('videoType','ムービー'), ('relatedBrand','系列')]:
            p.fill('#'+field, value)
        if admin:
            p.select_option('#source','public')
        p.click('#apply')
        assert p.locator('#rows .song').count()==1
        assert p.evaluate('key(tabEntries[0].song)==="abcdefghij0" && customTabs[0].entries.length===4')
        p.click('#reset')
        assert p.is_visible('#rows') and p.locator('#rows .song').count()==4
        if admin:
            p.click('#rows .editSong')
            assert not p.input_value('#fields [name="歌手名"]')
            p.fill('#fields [name="曲名"]','編集済')
            p.click('dialog[open] button[type="submit"]')
        else:
            p.click('#rows button[title="自分用に編集"]')
            edit = p.locator('.personal-dialog')
            assert not edit.get_by_label('歌手名',exact=True).input_value()
            edit.get_by_label('曲名',exact=True).fill('編集済')
            edit.get_by_text("保存",exact=True).click()
        assert p.evaluate('customTabs[0].entries[0].song.曲名==="編集済" && !customTabs[0].entries[0].song.歌手名')
        assert '歌手不明' in p.inner_text('#rows')
        p.click('#all')
        assert p.evaluate('results[0].曲名==="編集済"')
        p.close()
    print("shared edits, filters and singer fallback passed")
    # Brand field rename across stored rows, edits, display preferences and export formats.
    for admin in (False, True):
        track=dict(曲名='曲A',ゲーム名='作品A',ブランド名='会社A',動画URL='https://youtu.be/abcdefghijk',関連ブランド='旧値',公式区分='公式')
        p=create(1280,[track])
        if admin: open_admin(p)
        assert p.evaluate('results[0].関係ブランド==="旧値" && !("関連ブランド" in results[0])')
        p.evaluate("""row=>{
            write(colKey,{order:["関連ブランド","ブランド名"],shown:["関連ブランド"]});
            if (management) localStorage.setItem(storage,JSON.stringify([{...row,関連ブランド:"別会社 / 系列"}]));
            else {
                localStorage.setItem(changesStorage,JSON.stringify([{id:key(row),hidden:false,fields:{関連ブランド:"別会社 / 系列"}}]));
                localStorage.setItem(personalStorage,JSON.stringify([{...row,曲名:"曲B",動画URL:"https://youtu.be/12345678901"}]));
            }
        }""",track)
        p.reload()
        wait_ready(p)
        assert p.evaluate('''columns.order[0]==="関係ブランド" && columns.shown.includes("関係ブランド")
            && resolveKey("abcdefghijk").関係ブランド==="別会社 / 系列"
            && !localStorage.getItem(management?storage:personalStorage).includes("関連ブランド")
            && (management || (personalSongs[0].関係ブランド==="旧値" && !localStorage.getItem(changesStorage).includes("関連ブランド")))''')
        assert p.locator('#relatedBrand').evaluate('el=>el.labels[0].textContent.trim()')=='関係ブランド'
        assert '関連ブランド' not in p.locator('body').text_content()
        p.click('#settings')
        assert p.locator('.settings').get_by_label('関係ブランド',exact=True).is_checked()
        p.click('dialog[open] .close')
        p.click('#stats')
        p.get_by_text('登録曲統計').click()
        p.select_option('.statControls select','関係ブランド')
        assert '別会社' in p.inner_text('.statResults') and '系列' in p.inner_text('.statResults')
        p.click('dialog[open] .close')
        with p.expect_download() as book: transfer(p,'#export')
        sheet=p.evaluate("""buf=>{
           const wb=XLSX.read(new Uint8Array(buf),{type:'array'});
           return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{defval:""});
        }""",list(book.value.path().read_bytes()))
        assert all('関連ブランド' not in row for row in sheet)
        assert sheet[0]['関係ブランド']=='別会社 / 系列'
        assert p.evaluate("""async () => {
            const wb=XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([["動画URL","関連ブランド"],["https://youtu.be/abcdefghijk","旧Excel"]]),"楽曲");
            const file=new File([XLSX.write(wb,{bookType:"xlsx",type:"array"})],"旧.xlsx");
            const sheet=await readSongSheet(file);
            return sheet.fieldsAt(sheet.rows[0]).関係ブランド==="旧Excel";
        }""")
        p.click('#dataMenu')
        with p.expect_download() as backup: p.click('#adminBackup' if admin else '#personalBackup')
        saved=backup.value.path().read_text()
        assert '関係ブランド' in saved and '関連ブランド' not in saved
        p.click('#data .close')
        if admin:
            transfer(p,'#publish')
            p.check('#officialExport input')
            with p.expect_download() as out:p.click('#confirmPublish')
            published=json.loads(out.value.path().read_bytes())
            assert published[0]['関係ブランド']=='別会社 / 系列' and '関連ブランド' not in published[0]
        p.close()
    print('brand migration, preferences, stats, old Excel headers and new exports passed')
    # Fixed title. Existing settings can have it hidden, moved to the end, or selected alone.
    for admin in (False, True):
        tracks=[dict(曲名="Moon light", ゲーム名="長い作品名の折り返しを確認する", 歌手名="歌手",
                     ブランド名="ブランド", 発売日="2025", 動画URL="https://youtu.be/dlS3qYYqcqw")]
        p=create(1280,tracks)
        if admin:
            open_admin(p)
            p.evaluate('localStorage.setItem(storage,JSON.stringify(songs))')
        p.evaluate('''write(colKey, {order:[...base.filter(c=>c!=="歌手名"),"歌手名","曲名"],
                  shown:["ブランド名","歌手名","ゲーム名","発売日"]})''')
        p.reload()
        wait_ready(p)
        if admin:
            assert not p.is_visible('.draftLine') and not p.locator('#help').count()
            assert not p.inner_text('#status')
            p.evaluate('statusMessage("テスト警告",true)')
            assert p.is_visible('#status.error')
            p.evaluate('statusMessage("")')
        for width in [1280,768,390,320]:
            p.set_viewport_size(dict(width=width,height=810))
            assert p.evaluate('''()=>{
                const title=$("credits").firstElementChild, row=document.querySelector("#rows .songTitle strong");
                const font=e=>getComputedStyle(e);
                return title.textContent==="Moon light" && title.textContent===row.textContent &&
                  ["fontWeight","fontFamily","fontSize","color"].every(field=>font(title)[field]===font(row)[field]) &&
                  parseFloat(font(title).fontSize)>parseFloat(font($("credits")).fontSize) &&
                  Math.abs(title.getBoundingClientRect().left-$("credits").getBoundingClientRect().left)<1 &&
                  $("credits").scrollWidth<=$("credits").clientWidth+1;
            }''')
        p.click('#settings')
        assert not p.locator('.settings').get_by_label('曲名',exact=True).count()
        p.get_by_text('画面の上',exact=True).click()
        assert p.locator('.caption + #screen').count()==1
        for box in p.locator('.columnList input:checked').all()[::-1]:
            box.uncheck()
        p.click('dialog[open] .close')
        p.reload()
        wait_ready(p)
        assert p.inner_text('#credits')=='Moon light' and not p.locator('#rows .meta').count()
        p.close()
    print('fixed title, mobile styles, saved display choices and draft notice passed')
    # Shared column controls must never modify the visibility of the selected fields.
    for page in ['', 'admin.html']:
        p = create(320, [dict(曲ID="1", ゲーム名="作品", 曲名="曲", 楽曲区分="OP", 歌手名="歌手",
                              発売日="2021", ブランド名="会社", 動画URL="https://youtu.be/abcdefghijk")])
        if page:
            open_admin(p)
        p.set_viewport_size(dict(width=320,height=510))
        p.click('#settings')
        section = p.locator('.settings section')
        def settings_button(name):
            return section.get_by_role('button', name=name, exact=True)
        up = settings_button('選択した項目を上へ')
        down = settings_button('選択した項目を下へ')
        clear = settings_button('選択解除')
        initial = p.evaluate('columns')
        order = initial['order']
        assert section.locator('.columnList button').count()==0
        def positions():
            return section.locator('.columnItem').evaluate_all("""rows => rows.map(r =>
                ['input:last-of-type','label'].map(sel => {
                    const rect = r.querySelector(sel).getBoundingClientRect();
                    return [rect.x,rect.y];
                }))""")
        before = positions()
        settings_button('位置を変更').click()
        assert positions()==before
        assert section.locator('input:disabled:checked').count()==len(initial['shown'])
        assert section.locator('input:enabled + input:disabled').count()==len(order)
        assert up.count()==down.count()==1 and up.is_disabled() and down.is_disabled()
        assert section.locator('input:enabled:checked').count()==0
        assert not section.get_by_label('曲名を選択', exact=True).count()
        section.get_by_label(order[0]+'を選択', exact=True).check()
        assert up.is_disabled() and down.is_enabled()
        clear.click()
        section.get_by_label(order[-1]+'を選択', exact=True).check()
        assert down.is_disabled() and up.is_enabled()
        assert p.evaluate("""() => {
            const d=document.querySelector("dialog[open]"), b=d.querySelector(".columnMoves").getBoundingClientRect();
            return d.scrollWidth===d.clientWidth && b.top>=d.getBoundingClientRect().top && b.bottom<=d.getBoundingClientRect().bottom;
        }""")
        clear.click()
        for c in ['楽曲区分','歌手名','タグ']:
            section.get_by_label(c+'を選択',exact=True).check()
        assert section.locator('input:enabled:checked').count()==3
        up.click()
        assert p.inner_text('#credits') == '曲　会社　OP　歌手　作品　2021'
        assert p.evaluate('columns.order.slice(0,6)')==['ブランド名','楽曲区分','歌手名','ゲーム名','タグ','発売日']
        assert p.locator('#rows .meta').first.inner_text().index('歌手')<p.locator('#rows .meta').first.inner_text().index('作品')
        down.click()
        assert p.evaluate('columns')==initial
        up.click()
        up.click()
        assert p.evaluate('columns.order.slice(0,6)')==['楽曲区分','歌手名','ブランド名','タグ','ゲーム名','発売日']
        assert section.locator('input:enabled:checked').count()==3
        settings_button('完了').click()
        assert not section.get_by_label('タグ',exact=True).is_checked()
        assert section.get_by_label('歌手名',exact=True).is_checked()
        assert p.evaluate('columns.shown')==initial['shown']
        saved = p.evaluate('columns.order')
        p.click('dialog[open] .close')
        p.reload()
        wait_ready(p)
        assert p.evaluate('columns.order')==saved
        assert set(p.evaluate('columns.shown'))==set(initial['shown'])
        p.click('#settings')
        settings_button('位置を変更').click()
        assert section.locator('input:enabled:checked').count()==0
        p.get_by_text('列を初期設定に戻す',exact=True).click()
        assert p.evaluate('columns')==initial
        assert settings_button('位置を変更').is_visible()
        p.close()
    print("shared field controls, hidden fields, multi-select, edges, mobile, persistence and reset passed")
    # Related lists use the same displayed values, labels and ordering as the library.
    samples = [
        dict(動画URL="https://youtu.be/00000000000", 曲名="曲A", ゲーム名="作品A", ブランド名="ブランドA", 歌手名="歌手A / 歌手B",
             楽曲区分="OP", 流通="商業", 年齢="非18禁", 媒体="PC", 公式区分="公式", 映像種別="PV", タグ="春, 夜", 発売日="2008/01/01"),
        dict(動画URL="https://youtu.be/11111111111", 曲名="曲B", ゲーム名="作品B", ブランド名="ブランドB", 関係ブランド="ブランドA", 歌手名="歌手A",
             使用="OP", 流通="同人", 年齢="18禁", 媒体="PC", 映像種別="PV", タグ="夜、夏", 発売日="2009", 公開="非公式"),
        dict(動画URL="https://youtu.be/22222222222", 曲名="曲C", ゲーム名="作品A", ブランド名="ブランドA", 歌手名="歌手C",
             楽曲区分="ED", 流通="商業", 年齢="非18禁", 媒体="CD", 公式区分="公式", 映像種別="静止画", タグ="夜空", 発売日="2008"),
    ]
    for page in ['', 'admin.html']:
        p = create(1280, samples)
        if page:
            open_admin(p)
        p.click('#settings')
        options = p.locator('.settings section')
        for label in ['流通','年齢','媒体','関係ブランド','公式区分','映像種別','タグ'] + (['公開'] if page else []):
            options.get_by_label(label, exact=True).check()
        options.get_by_label('歌手名', exact=True).uncheck()
        options.get_by_role('button',name='位置を変更',exact=True).click()
        options.get_by_label('年齢を選択', exact=True).check()
        options.get_by_title('選択した項目を上へ', exact=True).click()
        options.get_by_role('button',name='完了',exact=True).click()
        p.click('dialog[open] .close')
        table = p.locator('#rows .trackInfo')
        lists = p.locator('dialog[open] .detail .trackInfo')
        expected = table.all_text_contents()
        assert '歌手' not in expected[0] and expected[0].index("非18禁")<expected[0].index("商業")
        assert p.evaluate("""() => {
            const props = ['fontSize','color','fontFamily','fontWeight','backgroundColor','padding'];
            const style = sel => getComputedStyle(document.querySelector('#rows .meta '+sel));
            return props.every(k=>style('.category button')[k]===style('.creditLink:not(.category button)')[k])
                && style('.category').backgroundColor==='rgba(0, 0, 0, 0)';
        }""")
        cases = [('OP',[0,1]), ('商業',[0,2]), ('非18禁',[0,2]), ('PC',[0,1]), ('夜',[0,1]),
                 ('2008',[0,2]), ('ブランドA',[0,1,2]), ('作品A',[0,2])]
        cases += [('公式',[0,2]), ('非公式',[1]), ('PV',[0,1]), ('静止画',[2])]
        if page:
            cases += [('公開対象',[0,2]), ('対象外',[1])]
        for value, indices in cases:
            p.locator('#rows').get_by_role('button',name=value,exact=True).first.click()
            assert lists.all_text_contents()==[expected[i] for i in indices], value
            assert p.evaluate('!current')
            p.click('dialog[open] .close')
        p.set_viewport_size({'width':320,'height':680})
        assert not p.locator('#credits').get_by_role('button',name='歌手A',exact=True).count()
        assert '公式' in p.inner_text('#credits') and 'PV' in p.inner_text('#credits')
        p.locator('#credits').get_by_role('button',name='PV',exact=True).click()
        assert lists.all_text_contents()==expected[:2]
        lists.first.get_by_role('button',name='商業',exact=True).click()
        assert lists.all_text_contents()==expected[::2]
        assert p.locator('dialog[open]').count()==1
        assert p.evaluate("""[...document.querySelectorAll('dialog[open],dialog[open] .trackResults,dialog[open] .detail')].every(el=>el.scrollWidth<=el.clientWidth+1)""")
        p.click('dialog[open] .close')
        p.click('#settings')
        options.get_by_label('楽曲区分',exact=True).uncheck()
        assert not options.get_by_label('曲名',exact=True).count()
        p.click('dialog[open] .close')
        p.locator('#rows').get_by_role('button',name='作品A',exact=True).first.click()
        assert lists.all_text_contents()==table.all_text_contents()[::2]
        assert not lists.locator('.category').count() and '曲A' in lists.first.text_content()
        p.click('dialog[open] .close')
        p.close()
    print('related values, tag boundaries, displayed fields, publication status and mobile dialog passed')
    tracks = [
        dict(曲ID=str(i), 曲名=name, ゲーム名=game, ブランド名=brand, 関係ブランド=other, 歌手名=singer,
             発売日=date, 公式区分="公式", 流通="一般", 年齢="全年齢", 媒体="PC", 動画URL="https://youtu.be/"+str(i)*11)
        for i,name,game,brand,other,singer,date in [
            (5,"A","Y","Red","","山本美禰子 / 鈴湯","2024/05/01"),
            (4,"B","Z","Blue","Red / Green","鈴湯","2023"),
            (3,"C","Y","Red","","山本美禰子","2024/10/22"),
            (2,"D","X","Black","","他の歌手 / 山本美禰子","2003"),
            (1,"E","X","Black","","A/B","1998"),
        ]
    ]
    for page in ['', 'admin.html']:
        p = create(1280, tracks)
        if page:
            open_admin(p)
        p.route('**/iframe_api', lambda r: r.fulfill(content_type='text/javascript', body="""
            window.YT={Player:class {
              constructor(id,opts){this.events=opts.events; setTimeout(opts.events.onReady,1)}
              loadVideoById(){this.events.onStateChange({data:1})}
              getCurrentTime(){return 5}
              stopVideo(){}
              pauseVideo(){this.events.onStateChange({data:2})}
              playVideo(){this.events.onStateChange({data:1})}
            }};
            window.onYouTubeIframeAPIReady()"""))
        assert p.inner_text('#credits') == 'A　Y　山本美禰子 / 鈴湯　2024　Red'
        for label,count in [('山本美禰子',3),('鈴湯',2),('2024',2),('Red',3),('A/B',1)]:
            p.locator('#rows').get_by_role('button',name=label,exact=True).first.click()
            assert p.locator('dialog[open] .detail').count() == count, label
            p.click('dialog[open] .close')
        p.fill('#query','Green')
        p.wait_for_function('results.length === 1 && results[0].曲名==="B"')
        p.click('#reset')
        p.click('#settings')
        cols = p.locator('.settings section')
        assert cols.count() == 1
        for label in ['流通','年齢','媒体','関係ブランド'] + (['公開'] if page else []):
            cb = cols.get_by_label(label,exact=True)
            assert not cb.is_checked()
            cb.check()
        p.click('dialog[open] .close')
        assert '全年齢' in p.inner_text('#rows')
        assert ('公開対象' in p.inner_text('#rows')) == bool(page)
        add_tab("AC")
        p.locator("#rows .addTrack").nth(0).click()
        p.locator("#rows .addTrack").nth(2).click()
        tab_button("AC").click()
        p.click('#start')
        p.wait_for_function('isPlaying() && current.r.曲名==="A"')
        assert p.inner_text('#nextTitle') == 'C'
        p.click('#all')
        p.evaluate('player.events.onStateChange({data:0})')
        p.wait_for_function('isPlaying() && current.r.曲名==="C"')
        p.click('#prev')
        p.wait_for_function('isPlaying() && current.r.曲名==="A"')
        p.click('#next')
        p.evaluate('player.events.onStateChange({data:0})')
        p.close()
    print('tab playback, selected tracks, related brands, singers, years and optional columns passed')
    p = create(1280)
    assert p.inner_text('#credits') == '星の渡り舟　OP　夜明けの航路　澪　2015　銀河工房'
    for track, caption in [
        ({'曲名':'曲だけ'}, '曲だけ　歌手不明'),
        ({'ゲーム名':'作品','曲名':'曲','発売日':'2005'}, '曲　作品　歌手不明　2005'),
        ({'ブランド名':'ブランド','曲名':'曲','歌手名':'歌手'}, '曲　歌手　ブランド'),
        ({'曲名':'  ', '歌手名':'歌手', '発売日':'不明'}, '歌手'),
        (None, '曲を選んでください'),
    ]:
        p.evaluate('r => updateCredits(r)', track)
        assert p.inner_text('#credits') == caption
    p.evaluate('updateDeck()')
    p.evaluate("""() => {
        const order = ["歌手名", "ブランド名", "曲名", "ゲーム名", "発売日"];
        write(oldColKey, [{order, shown: ["ゲーム名"]}, {order, shown: ["歌手名", "曲名"]}]);
    }""")
    p.reload()
    wait_ready(p)
    assert p.evaluate('columns.order[0]==="歌手名" && !columns.shown.includes("ゲーム名")')
    for page in ['', 'admin.html']:
        if page:
            p.evaluate('localStorage.setItem("erogeSongAdmin.v1", JSON.stringify([{...demoSongs[0],動画URL:"https://youtu.be/abcdefghijk"}]))')
            open_admin(p)
        assert p.is_hidden('#video')
        assert p.locator('#scene, #rows .coverBtn img').count() == 0
        p.click('#settings')
        section = p.locator('.settings section')
        assert section.count()==1
        for target in ['#rows']:
            row = p.locator(target + ' .trackInfo').first
            assert row.locator('.category').text_content() == 'OP'
            assert row.locator('.trackTags, .songId').count() == 0
        assert not section.get_by_label('曲ID', exact=True).count()
        section.get_by_label('楽曲区分', exact=True).uncheck()
        section.get_by_label('タグ', exact=True).check()
        assert 'OP' not in p.inner_text('#credits')
        assert '幻想的、夜' in p.inner_text('#credits')
        for target in ['#rows']:
            row = p.locator(target + ' .trackInfo').first
            assert row.locator('.category').count() == 0
            assert row.locator('.trackTags').text_content() == '幻想的、夜'
        section.get_by_role('button',name='位置を変更',exact=True).click()
        section.get_by_label('タグを選択',exact=True).check()
        section.get_by_title('選択した項目を上へ').click()
        p.reload()
        wait_ready(p)
        assert p.evaluate('columns.order.indexOf("タグ")===columns.order.indexOf("流通")-2 && !columns.shown.includes("楽曲区分")')
        assert p.locator('#rows .trackTags').count() >= 1
        assert p.locator('.trackInfo .category').count() == 0
        assert not p.locator('#rows .songId').count()
        p.click('#settings')
        p.get_by_text('列を初期設定に戻す', exact=True).click()
        assert p.locator('.songId').count() == 0
    p.close()
    print('display settings and idle screens passed')
    data = [
        {'曲ID': str(i), '曲名': name, 'ゲーム名': work, 'ブランド名': brand, '歌手名': artist}
        for i, name, work, brand, artist in [(2,'B','C','A','C'), (1,'C','A','B','A'), (3,'A','B','C','B')]
    ]
    for page in ['', 'admin.html']:
        tracks = [dict(r, 動画URL='https://youtu.be/'+str(i)*11) for i,r in enumerate(data)]
        p = create(1280, tracks)
        if page:
            open_admin(p)
        p.route('**/iframe_api', lambda r: r.fulfill(content_type='text/javascript',body="""
        window.YT={Player:class {
          constructor(id,opts) {
            this.events=opts.events;
            const frame=document.createElement('iframe');
            document.getElementById(id).replaceWith(frame);
            frame.onload=()=>this.events.onReady();
            frame.srcdoc='<body style="background:#181e36"></body>';
          }
          loadVideoById(){window.starts=(window.starts||0)+1;this.events.onStateChange({data:1})}
          getCurrentTime(){return 31}
          stopVideo(){}
        }};
        window.onYouTubeIframeAPIReady()"""))
        assert p.locator('#sleep').count() == 0 and p.is_visible('#realClock')
        add_tab("並び")
        p.select_option('#sort','曲名')
        p.click('#addall')
        p.locator("#rows .addTrack").nth(1).click()
        tab_button("並び").click()
        def tab_titles():
            return ''.join(p.locator('#rows .songTitle strong').all_text_contents())
        assert tab_titles() == 'ABCB'
        assert p.is_visible('#screen') and p.is_hidden('#video')
        def deck_geometry():
            return p.evaluate("""['screen','start','playerFullscreen'].map(id=>{
               const rect=$(id).getBoundingClientRect();
               return [rect.x,rect.y,rect.width,rect.height]
            })""")
        idle = deck_geometry()
        assert idle[0][3]>=200
        p.locator('#rows .coverBtn').last.click()
        p.wait_for_function("isPlaying()")
        assert deck_geometry()==idle and p.is_visible('#video iframe')
        p.evaluate('window.activeEntry=current.entry; window.frameDoc=document.querySelector("#video iframe").contentDocument')
        assert p.evaluate('document.querySelector("#screen + .caption") !== null')
        p.select_option('#sort','曲名')
        assert tab_titles() == 'ABBC' and p.get_attribute('#direction','data-icon') == 'down'
        assert p.evaluate('sequence.cursor===2 && sequence.entries[2]===activeEntry && $("nextTitle").textContent==="C"')
        p.click('#direction')
        assert tab_titles() == 'CBBA' and p.get_attribute('#direction','data-icon') == 'up'
        p.select_option('#sort','ゲーム名')
        assert tab_titles() == 'CABB'
        p.select_option('#sort','ブランド名')
        assert tab_titles() == 'BBCA' and p.evaluate('sequence.cursor===1 && sequence.entries[1]===activeEntry')
        p.click('#all')
        assert p.input_value('#sort')=='曲名' and p.get_attribute('#direction','data-icon')=='down'
        p.click('#playerFullscreen')
        p.wait_for_function('document.fullscreenElement===deck && deck.classList.contains("expanded")')
        for w,h in [(854,512),(1000,600),(1024,768),(768,1024),(820,1180),(568,320),(1280,800)]:
            p.set_viewport_size({'width':w,'height':h})
            assert p.evaluate("""() => {
              const video = document.querySelector('#video iframe').getBoundingClientRect();
              const controls = ['.caption','#transport','.deckFoot'].map(s=>document.querySelector(s).getBoundingClientRect());
              return video.width >= innerWidth-1 && video.height >= innerHeight - 115 &&
                controls.every(r => r.top >= video.bottom - 1 && r.bottom <= innerHeight + 1) &&
                deck.scrollWidth <= innerWidth && deck.scrollHeight <= innerHeight;
            }"""), (w,h)
        p.click('#playerFullscreen')
        p.wait_for_function('!document.fullscreenElement')
        p.click('#settings')
        p.get_by_role('button',name='画面の上',exact=True).click()
        p.click('dialog[open] .close')
        assert p.evaluate('isPlaying() && current.entry===activeEntry && starts===1 && document.querySelector("#video iframe").contentDocument===frameDoc')
        assert p.evaluate('document.querySelector(".caption").getBoundingClientRect().bottom <= $("screen").getBoundingClientRect().top')
        p.set_viewport_size({'width':844,'height':390})
        p.click('#playerFullscreen')
        p.wait_for_function('document.fullscreenElement===deck')
        assert p.evaluate('document.querySelector(".caption").getBoundingClientRect().bottom <= $("screen").getBoundingClientRect().top && deck.scrollHeight<=innerHeight')
        p.click('#playerFullscreen')
        p.wait_for_function('!document.fullscreenElement')
        p.set_viewport_size({'width':1280,'height':880})
        p.reload()
        p.wait_for_function('typeof initialized !== "undefined" && initialized && results.length===4')
        assert tab_titles()=='BBCA' and p.evaluate('resumePoint.entry===tabEntries[1]')
        p.select_option('#sort','')
        assert tab_titles()=='ABCB'
        p.locator('#rows .songTitle strong').first.click()
        p.wait_for_function('isPlaying()')
        p.evaluate('Math.random=()=>0; window.before=current')
        p.click('#shuffle')
        assert tab_titles()=='ACBB'
        assert p.evaluate('sequence.cursor===0 && sequence.follow && current===before && starts===1')
        assert p.evaluate('sequence.entries.every((e,i)=>e===tabEntries[i])')
        p.click('#next')
        assert p.evaluate('current.r.曲名==="C"')
        p.evaluate('window.removedEntry=tabEntries[2]')
        p.locator('#rows button[title="このタブから外す"]').nth(2).click()
        assert p.evaluate('!sequence.entries.includes(removedEntry) && sequence.entries.length===3')
        assert tab_titles()=='ACB'
        p.reload()
        wait_ready(p)
        assert tab_titles()=='ACB' and p.input_value('#sort')=='shuffle'
        p.select_option('#sort','')
        assert tab_titles()=='ABC'
        assert p.evaluate('resumePoint.entry===tabEntries[2]')
        p.locator('#rows .coverBtn').nth(1).click()
        p.wait_for_function('isPlaying()')
        p.click('#upNext')
        p.locator('dialog[open] .detail button').first.click()
        assert p.evaluate('sequence.source===tab && sequence.cursor===0')
        p.set_viewport_size({'width':390,'height':825})
        p.reload()
        wait_ready(p)
        p.evaluate('window.scrollTo(0,0)')
        idle = deck_geometry()
        p.click('#start')
        p.wait_for_function("isPlaying()")
        assert deck_geometry()==idle and p.is_visible('#video iframe')
        p.close()
    print("independent sorting, duplicates, resume and fullscreen passed")
    # Shuffle the remainder in place. The deck and subsequent autoplay must follow the shown order.
    for page in ['', 'admin.html']:
        sample = [dict(曲ID=str(8-i), 曲名=name, ゲーム名="作品", 歌手名="除外" if i in (2,5) else "対象",
                       動画URL='https://youtu.be/abcdefghij'+str(i)) for i,name in enumerate('ABCDEFGH')]
        p = create(390,sample)
        if page:
            open_admin(p)
        p.route('**/iframe_api',lambda r:r.fulfill(content_type='text/javascript', body="""
            window.YT={Player:class {
              constructor(id,opts){this.events=opts.events; setTimeout(opts.events.onReady,1)}
              loadVideoById(){window.starts=(window.starts||0)+1;this.events.onStateChange({data:1})}
              stopVideo(){} getCurrentTime(){return 7}
              pauseVideo(){this.events.onStateChange({data:2})}
              playVideo(){this.events.onStateChange({data:1})}
            }};window.onYouTubeIframeAPIReady()"""))

        def titles():
            return ''.join(p.locator('#rows .songTitle strong').all_text_contents())

        def check_order():
            shown = titles()
            assert p.evaluate('sequence.entries.map(e=>e.song.曲名).join("")') == shown
            cursor = p.evaluate('sequence.cursor')
            assert p.inner_text('#rows .live .songTitle strong') == shown[cursor]
            if cursor < len(shown)-1:
                assert p.inner_text('#nextTitle') == shown[cursor+1]

        assert titles()=='ABCDEFGH'
        add_tab('保存')
        p.click('#addall')
        p.fill('#query','対象')
        p.wait_for_function('results.length===6')
        p.locator('#rows .coverBtn').nth(1).click()
        p.wait_for_function('isPlaying()')
        p.evaluate('window.before=current; Math.random=()=>0')
        p.click('#shuffle')
        assert titles()=='ABEGHD',titles()
        assert p.evaluate('current===before && starts===1 && sequence.cursor===1 && isPlaying()')
        assert p.input_value('#sort')=='shuffle'
        check_order()
        p.click('#upNext')
        assert ''.join(p.locator('dialog[open] .songTitle strong').all_text_contents())==titles()
        p.click('dialog[open] .close')
        p.evaluate('player.events.onStateChange({data:0})')
        assert p.evaluate('current.r.曲名==="E"')
        check_order()
        p.click('#start')
        p.click('#shuffle')
        assert titles()=='ABEHDG' and p.evaluate('!isPlaying() && starts===2')
        check_order()
        p.click('#reset')
        assert titles()=='ABCEHFDG',titles()
        check_order()
        tab_button('保存').click()
        assert titles()=='ABCDEFGH'
        p.click('#shuffle')
        assert titles()=='ABCDEFGH'
        p.click('#all')
        assert titles()=='ABCEFDGH'
        check_order()
        p.reload()
        wait_ready(p)
        assert titles()=='ABCEFDGH' and p.input_value('#sort')=='shuffle'
        p.select_option('#sort','')
        assert titles()=='ABCDEFGH'
        p.evaluate('Math.random=()=>0.99999')
        p.click('#shuffle')
        p.wait_for_function('isPlaying()')
        assert titles()=='BACDEFGH'
        check_order()
        p.locator('#rows .coverBtn').nth(6).click()
        p.click('#shuffle')
        assert titles()=='BACDEFGH' and p.evaluate('sequence.cursor===6')
        check_order()
        p.close()
    print("shuffle display, autoplay, filters, pause, tab independence, restore and boundary cases passed")
    catalog_rows = [
        {'曲ID': '123', '曲名': '元の曲', 'ゲーム名': '最初の作品', '歌手名': '原曲歌手', '動画URL': 'https://youtu.be/abcdefghijk'},
        {'曲ID': 'A9', '曲名': '次の曲名', 'ゲーム名': '別作品', '動画URL': 'https://youtu.be/lmnopqrstuv'},
    ]
    p = create(1366, catalog_rows)
    click = p.click
    add_tab('保存用')
    click('#addall')
    assert p.inner_text('#nextTitle') == '次の曲名'
    click('#upNext')
    assert p.locator('dialog[open] .detail').count() == 2
    click('dialog[open] .close')
    click('#rows button[title="自分用に編集"]')
    edit = p.locator('.personal-dialog')
    edit.get_by_label("曲名", exact=True).fill('私の曲')
    edit.get_by_label('動画URL', exact=True).fill('https://example.org/')
    edit.get_by_text("保存", exact=True).click()
    assert 'YouTube' in edit.locator('p').inner_text()
    edit.get_by_label("動画URL", exact=True).fill(catalog_rows[0]['動画URL'])
    edit.get_by_text("保存", exact=True).click()
    assert p.evaluate('catalog[0].曲名==="元の曲" && results[0].曲名==="私の曲" && customTabs[0].entries[0].song===results[0]')
    assert '私の曲' in p.inner_text('#credits')
    catalog_rows[0]['ゲーム名'] = '配信後の更新'
    p.reload()
    wait_ready(p)
    assert p.evaluate('results[0].ゲーム名==="配信後の更新" && results[0].曲名==="私の曲" && customTabs[0].entries[0].song===results[0]')
    click('#rows .songDetails')
    p.get_by_text('この曲を非表示にする', exact=True).click()
    assert p.evaluate('!resolveKey("id:123") && results.length===1 && !customTabs[0].entries[0].song')
    assert p.is_hidden('#upNext')
    click('#dataMenu')
    with p.expect_download() as info:
        click('#personalBackup')
    saved = json.loads(info.value.path().read_bytes())
    assert saved['publicChanges'] == [{'id': 'abcdefghijk', 'fields': {'曲名': '私の曲'}, 'hidden': True}]
    assert not saved['songs']
    open_admin(p)
    assert p.evaluate('songs[0].曲名==="元の曲" && songs.length===2')
    assert names()==["すべて"]
    p2 = create(390, catalog_rows)
    assert p2.evaluate('results[0].曲名==="元の曲" && results.length===2')
    p2.click('#dataMenu')
    p2.set_input_files('#personalFile', info.value.path())
    p2.wait_for_function('$("personalStatus").textContent.includes("復元しました")')
    p2.reload()
    wait_ready(p2)
    assert p2.evaluate('results.length===1 && !resolveKey("id:123")')
    p2.click('#settings')
    p2.get_by_text('公開曲の編集・非表示を管理', exact=True).click()
    p2.get_by_text('再表示', exact=True).click()
    p2.click('dialog:has(.publicChanges) .close')
    p2.click('dialog:has(.settings) .close')
    assert p2.evaluate('results[0].曲名==="私の曲" && customTabs[0].entries[0].song===results[0]')
    p2.click('#rows .songDetails')
    p2.get_by_text('元の曲情報に戻す', exact=True).click()
    assert p2.evaluate('publicChanges.size===0 && results[0].曲名==="元の曲"')
    p2.close()
    p.close()
    print('public overrides, hiding and tab backup roundtrip passed')
    p = create(390)
    assert p.evaluate('demoMode() && !$("status").textContent.includes("読み込めません")')
    open_admin(p)
    assert p.evaluate('songs.length === 0 && !$("status").classList.contains("error")')
    p.goto(url)
    wait_ready(p)
    click = p.click
    assert p.evaluate('$("realClock").textContent === clockFormat.format(new Date())')
    for width, height in [(390, 844), (844, 390)]:
        p.set_viewport_size({'width': width, 'height': height})
        click('#playerFullscreen')
        p.wait_for_function('document.fullscreenElement === deck && deck.classList.contains("expanded")')
        assert p.evaluate('deck.scrollWidth <= innerWidth && deck.scrollHeight <= innerHeight')
        click('#playerFullscreen')
        p.wait_for_function('!document.fullscreenElement && !deck.classList.contains("expanded")')
    p.set_viewport_size({'width': 390, 'height': 880})
    click('#theme')
    click('#rows .addTrack')
    p.fill('dialog[open] input[aria-label="新しいタブ名"]','デモ')
    click('dialog[open] .primary')
    p.locator('#rows .addTrack').nth(1).click()
    tab_button("デモ").click()
    p.locator('#rows .coverBtn').first.click()
    assert p.locator('#rows .song').count() == 2
    click('#rows .song button[title="このタブから外す"]')
    click('#toast button')
    assert p.locator('#rows .song').count() == 2
    click('#next')
    p.wait_for_function('sequence.cursor===1 && isPlaying()')
    click('#prev')
    p.wait_for_function('sequence.cursor===0&&isPlaying()')
    click('#repeat')
    click('#repeat')
    p.evaluate('audio.currentTime=audio.duration-0.09')
    p.wait_for_function('audio.currentTime<3 && isPlaying() && sequence.cursor===0')
    click('#start')
    p.wait_for_function('!isPlaying()')
    click('#all')
    click('#rows .song:nth-child(3) button[title^="曲の詳細"]')
    click('dialog[open] button:text-is("次に再生")')
    assert p.evaluate('sequence.entries[1].song.曲名') == 'Blue Horizon'
    click('#filter')
    p.select_option('#kind', 'OP')
    p.fill('#from', '2000')
    p.fill('#until', '2009')
    click('#apply')
    assert p.locator('#rows .song').count() == 2
    assert not p.locator('#smart').count()
    assert not p.locator('#radio').count()
    click('#start')
    p.wait_for_function('audio.currentTime>0.1')
    assert p.evaluate('sequence.entries.length === 2 && customTabs[0].entries.length === 2')
    assert p.locator('#elapsed').evaluate('(e)=>e.offsetHeight<25')
    click('#start')
    click('#stats')
    click('dialog[open] .close')
    click('#history')
    click('dialog[open] .close')
    tab_button("デモ").click()
    click('#rows .coverBtn')
    p.wait_for_function('audio.currentTime>0.1')
    p.reload()
    wait_ready(p)
    assert p.evaluate('!!resumePoint')
    click('#start')
    p.wait_for_function('audio.currentTime>0.1')
    click('#personalAdd')
    p.fill('.personal-dialog input[placeholder="曲名を入力"]', 'テスト')
    p.fill('.personal-dialog input[placeholder*="URL"]', 'https://www.youtube.com/watch?v=abcdefghijk')
    click('.personal-dialog button:text-is("保存")')
    assert p.evaluate('personalSongs.length') == 1
    click('#dataMenu')
    with p.expect_download() as info:
        click('#personalBackup')
    backup = json.load(open(info.value.path()))
    assert backup['songs'][0]['曲名'] == 'テスト' and 'smart' not in backup['custom']
    p.set_input_files('#personalFile', info.value.path())
    p.wait_for_function("document.getElementById('personalStatus').textContent.includes('復元しました')")
    assert p.evaluate('personalSongs.length') == 1
    p.close()
    print('mobile passed')
    rows = [{'公式区分': '公式', '曲ID': 'A' + str(i), '発売日': '2002', '曲名': '目を閉じた時に見えた長い長い物語 ' + str(i), '曲名カナ': 'メヲトジタ', 'ゲーム名': '旅の夜明けと夕暮れの果てに ～消えた町の物語～', 'タグ': '泣き曲, 夜', '歌手名': 'テスト', '動画URL': 'https://youtu.be/'+str(i).zfill(11), '開始秒': '12', '終了秒': '80'} for i in range(1000)]
    rows[-1]['ブランド名'] = 'テストブランド'
    rows[-1]['タグ'] += ', 星空'
    rows[-1]['発売日'] = '2002/11/23'
    expected = f"{rows[-1]['曲名']}　{rows[-1]['ゲーム名']}　テスト　2002　テストブランド"
    p = create(1366, rows)
    click = p.click
    assert p.locator('#rows .song').count() == 60
    click('#more')
    assert p.locator('#rows .song').count() == 120
    p.route('**/iframe_api', lambda r: r.fulfill(content_type='text/javascript', body='window.YT={Player:class {\n constructor(el,o){this.events=o.events;setTimeout(o.events.onReady,10)}\n loadVideoById(opts){window.args=opts;this.events.onStateChange({data:1})}\n stopVideo(){} getCurrentTime(){return 22} pauseVideo(){this.events.onStateChange({data:2})} playVideo(){this.events.onStateChange({data:1})}\n }};window.onYouTubeIframeAPIReady()'))
    p.fill('#query', 'めをとじた 999')
    p.wait_for_function('results.length===1')
    assert p.locator('#rows .coverBtn img').count() == 0
    click('#rows .coverBtn')
    p.wait_for_function('isPlaying()')
    assert p.evaluate('args.startSeconds===12&&args.endSeconds===80')
    assert p.inner_text('#rows .releaseYear') == '2002'
    assert p.is_visible('#screen') and p.is_visible('#video')
    assert p.locator('#playstatus, #nowFontSize').count() == 0
    assert p.inner_text('#credits') == expected
    click('#start')
    click('#start')
    click('#reset')
    click('#settings')
    click('.settings input')
    click('dialog[open] .close')
    click('#theaterToggle')
    click('#theaterToggle')
    click('#all')
    for width in [320, 375, 390, 410, 460, 670, 800, 980, 981, 1024, 1366]:
        p.set_viewport_size({'width': width, 'height': 820})
        p.wait_for_timeout(100)
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'), width
    click('#filter')
    p.fill('#tag', '泣き曲')
    click('#apply')
    assert p.evaluate('results.length') == 1000
    print('desktop and mocked YouTube passed')
    open_admin(p)
    p.wait_for_function('typeof initialized !== "undefined" && initialized && songs.length === 1000')
    p.select_option('#sort','発売日')
    assert p.locator('header .tools > *').all_text_contents() == [
        '公開プレイヤーへ', '入力', '出力', '再生可否チェック'
    ]
    assert p.evaluate('new Set([...document.querySelectorAll(".tools > *")].map(e => e.offsetTop)).size === 1')
    assert not p.locator('#library .tools, #library #publish').count()
    transfer(p,'#openImport')
    assert p.is_visible('#importDialog')
    click('#cancelImport')
    click('#auditOpen')
    assert p.is_visible('#auditDialog')
    click('#auditClose')
    assert p.get_attribute('#query', 'placeholder') == '曲名・作品・歌手・タグで検索'
    p.fill('#query', 'A999')
    p.wait_for_function('results.length === 0')
    p.fill('#query', '星空')
    p.wait_for_function('results.length === 1 && key(results[0]) === "00000000999"')
    click('#reset')
    assert p.inner_text('#rows .releaseYear') == '2002'
    assert '2002/11/23' not in p.locator('#rows .song').first.inner_text()
    assert p.locator('#playstatus, #nowFontSize').count() == 0
    assert p.inner_text('#credits') == expected
    assert p.evaluate("cols.includes('タグ')&&cols.includes('楽曲区分')")
    assert p.locator('#rows .coverBtn img').count() == 0
    click('#rows .coverBtn')
    p.wait_for_function('isPlaying()')
    click('#rows .coverBtn')
    p.wait_for_function('!isPlaying()')
    assert p.inner_text('#credits') == expected
    add_tab("下書き")
    click('#rows .addTrack')
    click('#rows .editSong')
    assert p.input_value('#fields [name="発売日"]') == '2002/11/23'
    p.fill('#fields [name="曲名"]', '下書きテスト')
    p.fill('#fields [name="公式区分"]', '非公式')
    click('#editform [type="submit"]')
    assert p.evaluate('customTabs[0].entries[0].song.曲名 === "下書きテスト"')
    p.reload()
    wait_ready(p)
    p.set_viewport_size({'width': 390, 'height': 844})
    assert not p.locator('#visibility').count()
    p.click('#filter')
    p.select_option('#source', 'private')
    p.click('#apply')
    assert '非公式' not in p.inner_text('#rows')
    assert p.locator('header .tools button').count() == 3
    assert p.evaluate('Array.from(document.querySelectorAll(".tools > *")).every(e => e.scrollWidth <= e.clientWidth + 1)')
    assert p.is_visible('#rows .releaseYear') and p.inner_text('#rows .releaseYear') == '2002'
    assert p.evaluate('results[0].発売日') == '2002/11/23'
    icon = p.locator('#rows .coverBtn svg').bounding_box()
    assert icon['width'] == icon['height'] >= 28
    assert p.evaluate('results.length === 1 && results[0].曲名 === "下書きテスト"')
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    transfer(p,'#publish')
    p.locator('#officialExport input').evaluate_all("boxes=>boxes.forEach(box=>box.click())")
    with p.expect_download() as info:
        click('#confirmPublish')
    published = json.loads(info.value.path().read_bytes())
    assert len(published) == 999 and all(r['曲名'] != '下書きテスト' for r in published)
    assert not p.locator('#radio').count()
    click('footer #terms')
    assert p.is_visible('#legal')
    click('#legal .close')
    assert p.get_attribute('footer a', 'href').endswith('/game-song-player/issues')
    click('footer #dataMenu')
    with p.expect_download() as backup:
        click('#adminBackup')
    draft = json.loads(backup.value.path().read_bytes())
    assert len(draft['songs']) == 1000 and any(r.get('公式区分') == '非公式' for r in draft['songs'])
    click('#data .close')
    click('#rows .editSong')
    click('#deleteSong')
    assert p.evaluate('songs.length === 999 && !customTabs[0].entries[0].song')
    click('footer #dataMenu')
    p.set_input_files('#adminFile', info.value.path())
    p.wait_for_function('$("adminStatus").textContent.includes("選んでください")')
    assert p.evaluate('songs.length === 999')
    invalid = dict(draft, songs=[draft['songs'][0]] * 2)
    p.set_input_files('#adminFile', {'name': 'duplicate.json', 'mimeType': 'application/json',
                                      'buffer': json.dumps(invalid).encode()})
    p.wait_for_function('$("adminStatus").textContent.includes("重複")')
    assert p.evaluate('songs.length === 999')
    p.set_input_files('#adminFile', backup.value.path())
    p.wait_for_function('$("adminStatus").textContent.includes("復元しました")')
    p.reload()
    p.wait_for_function('typeof initialized !== "undefined" && initialized && songs.length === 1000')
    assert p.evaluate('songs.some(r => !isOfficial(r) && r.曲名 === "下書きテスト")')
    print('admin drafts, backup, restore and public JSON export passed')
    b.close()
    assert not errors, errors

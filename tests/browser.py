"""Chromium smoke tests for the static player. No external account or YouTube API required."""
from playwright.sync_api import sync_playwright
import json, shutil
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from threading import Thread
root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(root)))
Thread(target=server.serve_forever, daemon=True).start()
url = 'http://127.0.0.1:%s/' % server.server_port
errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=shutil.which('chromium'))

    def create(w, rows=None):
        p = b.new_page(viewport={'width': w, 'height': 880}, locale='ja-JP')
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
        p.wait_for_function('initialized')
        return p
    # Real XLSX rows can omit the last cell. Only columns with a header may clear a stored value.
    for admin in (False, True):
        p = create(1280, [])
        if admin:
            p.goto(url + 'admin.html')
            p.wait_for_function('initialized && window.XLSX')
        for button, direction in [('openImport','download'),('export','upload')] + (
                [('loadpublic','download'),('publish','upload')] if admin else []):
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
            p.click('#openImport')
            p.set_input_files('#file', dict(name='更新.xlsx', mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer=bytes(buf)))
            if not admin:
                p.wait_for_function('!!$("importError").textContent || $("importPreview").textContent.includes("スキップ")')
                assert not p.inner_text('#importError')
            p.click('#import')
            p.wait_for_function('!$("importDialog").open || !!$("importError").textContent')
            assert not p.inner_text('#importError')
        input_xlsx([['曲ID','ゲーム名','曲名','動画URL','歌手','発売日','媒体','開始秒','終了秒','タグ'],
                    ['001','作品','曲','https://youtu.be/abcdefghijk','歌手','2024','CD',5,20,'タグ']])
        assert p.evaluate('resolveKey("id:001").開始秒==="5"')
        input_xlsx([['曲ID','歌手','発売日','終了秒','開始秒'],['001',None,None,25]])
        p.reload()
        p.wait_for_function("initialized")
        song = p.evaluate('resolveKey("id:001")')
        assert all(song[k]=='' for k in ['開始秒','歌手名','発売日'])
        assert song['終了秒']=='25' and song['媒体']=='CD' and song['タグ']=='タグ'
        assert song['曲名']=='曲' and song['動画URL']=='https://youtu.be/abcdefghijk'
        assert '歌手不明' in p.inner_text('#rows')
        input_xlsx([['曲ID','曲名','ゲーム名','動画URL','開始秒','終了秒','タグ'],
                    ['001','新曲名','作品','https://youtu.be/abcdefghijk',0,None,None]])
        song = p.evaluate('resolveKey("id:001")')
        assert song['開始秒']=='0' and song['終了秒']==song['タグ']=='' and song['曲名']=='新曲名'
        assert song['媒体']=='CD'
        p.close()
    print("XLSX blank cells, omitted columns, numeric zero, reload and input/output icons passed")

    # Play the exact saved occurrence and keep the manually selected tracks intact.
    for page in ['', 'admin.html']:
        p = create(1280, [dict(曲ID=str(100-i), 曲名='曲'+str(i), ゲーム名='作品', 歌手名='歌手',
                               動画URL='https://youtu.be/abcdefghijk') for i in range(70)])
        if page:
            p.goto(url+page)
            p.wait_for_function('initialized')
        assert not p.locator('#visibility').count()
        p.click('#playlistTab')
        assert p.is_disabled('#playlistPicker') and '保存' in p.inner_text('#rows')
        p.click('#all')
        assert p.get_attribute('#selectionMenu','aria-label')=='位置を変更'
        p.click('#selectionMenu')
        p.locator('#rows .moveCheck input').nth(2).click()
        p.click('#moveTop')
        p.click('#selectionMenu')
        p.reload()
        p.wait_for_function("initialized")
        assert p.evaluate('tabSongs[0].曲名==="曲2" && orders.all.column==="manual"')
        p.click('#rows button[title="「選択した曲」の末尾に追加"]')
        p.evaluate("""() => plCommit([{name:"1",keys:["id:100","id:99"]},
          {name:"2",keys:["id:99","id:100","id:99","id:unknown","id:98"]}],0,"")""")
        p.route('**/iframe_api',lambda r:r.fulfill(content_type='text/javascript',body="""window.YT={Player:class {
           constructor(id,opts){this.events=opts.events;setTimeout(opts.events.onReady,5)}
           loadVideoById(){this.events.onStateChange({data:1})}
           getCurrentTime(){return 1}
           stopVideo(){}
        }};window.onYouTubeIframeAPIReady();"""))
        p.click('#playlistTab')
        assert p.locator('#rows .song').count()==2
        p.select_option('#playlistPicker','1')
        assert p.locator('#rows .songTitle strong').all_text_contents()==['曲1','曲0','曲1','曲2']
        assert p.is_hidden('#sort') and p.is_hidden('#selectionMenu')
        p.locator('#rows .songTitle strong').nth(2).click()
        p.wait_for_function('isPlaying()')
        assert not p.locator('dialog[open]').count()
        assert p.evaluate('sequence.cursor===2 && current.r.曲名==="曲1" && queue.length===1')
        assert p.locator('#rows .live').count()==1
        assert p.inner_text('#nextTitle')=='曲2'
        p.evaluate('player.events.onStateChange({data:0})')
        assert p.evaluate('sequence.cursor===3 && current.r.曲名==="曲2"')
        p.select_option('#playlistPicker','0')
        assert p.evaluate('sequence.entries.length===4 && queue[0].song.曲名==="曲2"')
        p.click('#queueTab')
        p.click('#queue .songTitle strong')
        assert p.evaluate('!sequence && current.r.曲名==="曲2" && queue.length===1')
        p.click('#all')
        if page:
            p.click('#rows .editSong')
            assert p.locator('#fields input[name$="カナ"]:visible').count()==4
            assert p.locator('#fields details').count()==0
            p.click('#cancel')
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
        p.click('#addall')
        p.click('#queueTab')
        p.evaluate("""() => {
          $("toast").hidden=true;
          const row=$("queue").querySelectorAll(".song")[59];
          window.scrollBy(0,row.getBoundingClientRect().bottom-innerHeight);
        }""")
        p.locator('#queue .songTitle strong').nth(59).click()
        p.wait_for_function("""() => {
          const rows=$("queue").querySelectorAll(".song");
          return rows[59].classList.contains("live") && rows[59].getBoundingClientRect().top > 0
              && rows[60]?.getBoundingClientRect().bottom<=innerHeight+1;
        }""")
        p.close()
    print("saved playlist selection, duplicates, direct play, all-tab positions, kana and scrolling passed")

    # Public Excel input is local to this browser. Existing public IDs are always protected.
    p = create(390, [
        dict(曲ID="123", 曲名="配信曲", ゲーム名="作品", 動画URL="https://youtu.be/abcdefghijk"),
        dict(曲ID="124", 曲名="非表示", ゲーム名="作品", 動画URL="https://youtu.be/12345678901"),
    ])
    p.evaluate('updatePublicChange("124", {}, true)')
    p.evaluate('updatePublicChange("123", {曲名:"自分用の曲"})')
    p.evaluate('localStorage.setItem("erogeSongAdmin.v1", "untouched")')
    assert p.evaluate("!window.XLSX")
    for w in [320,390,670,768,841,980,1280]:
        p.set_viewport_size({'width': w, 'height': 850})
        assert p.is_visible('#export') and p.is_visible('#openImport')
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth && $("openImport").offsetTop===$("export").offsetTop')
    p.set_viewport_size({'width': 320, 'height': 820})
    def import_csv(csv, encoding='utf-8'):
        if not p.is_visible('#importDialog'):
            p.click('#openImport')
        p.set_input_files('#file', dict(name='songs.csv', mimeType='text/csv', buffer=csv.encode(encoding)))
        p.wait_for_function('!!$("importError").textContent || $("importPreview").textContent.includes("スキップ")')
    header = "曲ID,曲名,動画URL,発売日,歌手名,関連ブランド,流通,年齢,媒体,公開\n"
    link = 'https://youtu.be/abcdefghijk'
    data = header + f"123,上書き不可,{link}\n124,上書き不可,{link}\n001,個人曲,{link},2024/7/8,歌手,関連,一般,全年齢,DVD,削除\n,自動採番,{link},2020\n99,未登録,\n"
    import_csv(data,'cp932')
    assert '追加 2曲　更新 0曲　スキップ 3曲' in p.inner_text('#importPreview')
    assert p.evaluate('personalSongs.length===0 && $("importDialog").scrollWidth <= $("importDialog").clientWidth')
    p.click('#cancelImport')
    assert p.evaluate('personalSongs.length===0')
    import_csv(data)
    p.click('#import')
    assert p.evaluate('personalSongs.length===2 && publicSongs.length===1 && publicSongs[0].曲名==="自分用の曲" && catalog[0].曲名==="配信曲"')
    assert p.evaluate('personalSongs[0].曲ID==="001" && personalSongs[0].発売日==="2024/07/08" && personalSongs[1].曲ID.startsWith("K")')
    p.reload()
    p.wait_for_function('initialized')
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
        p.click('#export')
    assert xlsx.value.suggested_filename.endswith('.xlsx')
    p.click('#openImport')
    p.set_input_files('#file', dict(name='export.xlsx', mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer=xlsx.value.path().read_bytes()))
    p.wait_for_function('$("importPreview").textContent.includes("スキップ 3曲")')
    assert p.is_disabled('#import')
    assert p.evaluate('localStorage.getItem("erogeSongAdmin.v1")==="untouched" && publicChanges.get("124").hidden')
    p.close()
    print("public Excel/CSV preview, ID protection, edit, reload and round-trip passed")
    # Selected rows share the library view and edits. Unknown singers are a display fallback only.
    for admin in (False, True):
        sample = [dict(曲ID=str(100-i), 曲名="曲"+str(i), 歌手名="" if not i else "歌手",
                       ゲーム名="作品"+str(i//2), ブランド名="会社"+str(i//2),
                       発売日="2024/01/02", 関連ブランド="系列", 流通="一般", 年齢="全年齢",
                       媒体="DVD", 動画URL="https://youtu.be/abcdefghij"+str(i)) for i in range(4)]
        p = create(1280, sample)
        if admin:
            p.goto(url+"admin.html")
            p.wait_for_function("initialized")
        assert p.inner_text('#credits') == "2024　会社0　作品0　曲0　歌手不明", p.inner_text('#credits')
        for star in p.locator('#rows .star').all():
            star.click()
        p.click('#addall')
        p.click('#queueTab')
        assert p.locator('#rows .trackInfo').all_text_contents() == p.locator('#queue .trackInfo').all_text_contents()
        assert p.locator('#queue button[title="「選択した曲」から削除"]').count() == 4
        p.click('#filter')
        for field, value in [('filterId','100'), ('singer','歌手不明'), ('release','2024/1/2'),
                             ('distribution','一般'), ('age','全年齢'), ('medium','DVD'), ('relatedBrand','系列')]:
            p.fill('#'+field, value)
        if admin:
            p.select_option('#source','public')
        p.click('#apply')
        assert p.locator('#queue .song').count()==1
        assert p.evaluate('filteredQueue()[0].song.曲ID==="100" && queue.length===4')
        p.click('#reset')
        assert p.is_visible('#queue') and p.locator('#queue .song').count()==4
        if admin:
            p.click('#queue .editSong')
            assert not p.input_value('#fields [name="歌手名"]')
            p.fill('#fields [name="曲名"]','編集済')
            p.click('dialog[open] button[type="submit"]')
        else:
            p.click('#queue button[title="自分用に編集"]')
            edit = p.locator('.personal-dialog')
            assert not edit.get_by_label('歌手名',exact=True).input_value()
            edit.get_by_label('曲名',exact=True).fill('編集済')
            edit.get_by_text("保存",exact=True).click()
        assert p.evaluate('queue[0].song.曲名==="編集済" && !queue[0].song.歌手名')
        assert '歌手不明' in p.inner_text('#queue')
        p.click('#all')
        def titles():
            return p.locator('#rows .songTitle strong').all_text_contents()
        original = titles()
        orders = {}
        for t in ('favoriteFilter','brands','works'):
            p.click('#'+t)
            before = titles()
            p.click('#selectionMenu')
            p.locator('#rows input[type=checkbox]').nth(1).click()
            p.click('#moveTop')
            assert titles()==[before[1],before[0],*before[2:]], (titles(),before)
            if t!='favoriteFilter':
                p.click('#rows .groupHead button[title$="を下へ"]')
                assert titles()==[*before[2:],before[1],before[0]]
            orders[t]=titles()
            p.click('#selectionMenu')
            p.click('#all')
            assert titles()==original
        p.reload()
        p.wait_for_function("initialized")
        for t, expected in orders.items():
            p.click('#'+t)
            assert titles()==expected
        assert p.evaluate('songs.every(r=>r.歌手名!=="歌手不明")')
        p.close()
    print("shared rows, filters, blank singers, selected edits and independent manual ordering passed")

    p = create(390, [dict(曲ID=str(i), 曲名=f"曲{i}", 歌手名="該当" if i in (5,65) else "別",
                          動画URL="https://youtu.be/abcdefghijk") for i in range(1,66)])
    p.click('#addall')
    p.click('#queueTab')
    assert p.locator('#queue .song').count()==60 and p.evaluate("playbackOrder().entries.length===65")
    p.click('#queueMore')
    assert p.locator('#queue .song').count()==65
    p.fill('#query','該当')
    p.wait_for_function('$("queue").children.length===2')
    p.click('#selectionMenu')
    p.locator('#queue .moveCheck input').last.click()
    p.click('#moveTop')
    assert p.evaluate('queue[4].song.曲名==="曲65" && queue[64].song.曲名==="曲5" && queue[5].song.曲名==="曲6"')
    p.click('#selectionMenu')
    p.route('**/iframe_api',lambda r:r.fulfill(content_type='text/javascript',body="""window.YT={Player:class {
       constructor(id,opts){this.events=opts.events;setTimeout(opts.events.onReady,5)}
       loadVideoById(){this.events.onStateChange({data:1})}
       getCurrentTime(){return 1}
       stopVideo(){}
    }};window.onYouTubeIframeAPIReady();"""))
    p.click('#start')
    p.wait_for_function("isPlaying()")
    assert p.evaluate('current.r.曲名==="曲65"')
    p.evaluate('player.events.onStateChange({data:0})')
    assert p.evaluate('current.r.曲名==="曲5" && queueCursor===64')
    p.click('#reset')
    assert p.evaluate('queue.length===65 && filteredQueue().length===65')
    p.close()
    print("selected pagination and filtered move and autoplay passed")

    tracks = [
        dict(曲ID=str(i), 曲名=name, ゲーム名=game, ブランド名=brand, 関連ブランド=other, 歌手名=singer,
             発売日=date, 流通="一般", 年齢="全年齢", 媒体="PC", 動画URL="https://youtu.be/abcdefghijk")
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
            p.goto(url + page)
            p.wait_for_function('initialized')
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
        assert p.inner_text('#credits') == '2024　Red　Y　A　山本美禰子 / 鈴湯'
        for label,count in [('山本美禰子',3),('鈴湯',2),('2024',2),('Red',3),('A/B',1)]:
            p.locator('#rows').get_by_role('button',name=label,exact=True).first.click()
            assert p.locator('dialog[open] .detail').count() == count, label
            p.click('dialog[open] .close')
        p.fill('#query','Green')
        p.wait_for_function('results.length === 1 && results[0].曲名==="B"')
        p.click('#reset')
        p.locator('#rows .song').last.get_by_title('「選択した曲」の末尾に追加').click()
        p.click('#settings')
        cols = p.locator('.settings section')
        assert cols.count() == 1
        for label in ['流通','年齢','媒体','関連ブランド'] + (['公開'] if page else []):
            cb = cols.get_by_label(label,exact=True)
            assert not cb.is_checked()
            cb.check()
        p.click('dialog[open] .close')
        assert '全年齢' in p.inner_text('#rows')
        assert ('公開対象' in p.inner_text('#rows')) == bool(page)
        p.locator('#rows .star').nth(0).click()
        p.locator('#rows .star').nth(2).click()
        p.click('#favoriteFilter')
        p.click('#start')
        p.wait_for_function('isPlaying() && current.r.曲名==="A"')
        assert p.inner_text('#nextTitle') == 'C'
        p.evaluate('player.events.onStateChange({data:0})')
        p.wait_for_function('isPlaying() && current.r.曲名==="C"')
        p.click('#prev')
        p.wait_for_function('isPlaying() && current.r.曲名==="A"')
        p.click('#next')
        p.evaluate('player.events.onStateChange({data:0})')
        assert p.evaluate('!current && !active')
        for target in ('brands','works','all'):
            p.click('#' + target)
            displayed = p.locator('#rows .songTitle strong').all_text_contents()
            p.locator('#rows .coverBtn').nth(1).click()
            p.wait_for_function('isPlaying()')
            assert p.evaluate('current.r.曲名') == displayed[1]
            assert p.inner_text('#nextTitle') == displayed[2]
            p.evaluate('player.events.onStateChange({data:0})')
            assert p.evaluate('current.r.曲名') == displayed[2]
            p.click('#direction')
            updated = p.locator('#rows .songTitle strong').all_text_contents()
            assert p.evaluate('sequence.entries.map(e=>e.song.曲名)') == updated
        assert p.evaluate('queue.length===1 && queue[0].song.曲名==="E"')
        p.click('#start')
        p.click('#queueTab')
        p.click('#start')
        assert p.evaluate('current.r.曲名==="E" && !sequence')
        p.click('#queue .creditLink')
        assert p.is_visible('dialog[open]')
        p.close()
    print('tab playback, selected tracks, related brands, singers, years and optional columns passed')
    p = create(1280)
    assert p.inner_text('#credits') == '2015　銀河工房　夜明けの航路　星の渡り舟　澪'
    for track, caption in [
        ({'曲名':'曲だけ'}, '曲だけ　歌手不明'),
        ({'ゲーム名':'作品','曲名':'曲','発売日':'2005'}, '2005　作品　曲　歌手不明'),
        ({'ブランド名':'ブランド','曲名':'曲','歌手名':'歌手'}, 'ブランド　曲　歌手'),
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
    p.wait_for_function('initialized')
    assert p.evaluate('columns.order[0]==="歌手名" && !columns.shown.includes("ゲーム名")')
    for page in ['', 'admin.html']:
        if page:
            p.evaluate('localStorage.setItem("erogeSongAdmin.v1", JSON.stringify([demoSongs[0]]))')
            p.goto(url + page)
            p.wait_for_function('initialized')
        assert p.is_hidden('#screen')
        assert p.locator('#scene, #rows .coverBtn img').count() == 0
        p.click('#rows button[title="「選択した曲」の末尾に追加"]')
        p.click('#settings')
        section = p.locator('.settings section')
        assert section.count()==1
        for target in ['#queue', '#rows']:
            row = p.locator(target + ' .trackInfo').first
            assert row.locator('.category').text_content() == 'OP'
            assert row.locator('.trackTags, .songId').count() == 0
        section.get_by_label('曲ID', exact=True).check()
        section.get_by_label('楽曲区分', exact=True).uncheck()
        section.get_by_label('タグ', exact=True).check()
        for target in ['#queue', '#rows']:
            row = p.locator(target + ' .trackInfo').first
            assert row.locator('.songId').inner_text() == '#demo-0'
            assert row.locator('.category').count() == 0
            assert row.locator('.trackTags').text_content() == '幻想的、夜'
        section.get_by_title('タグを上へ').click()
        p.reload()
        p.wait_for_function('initialized')
        assert p.evaluate('columns.order.indexOf("タグ")===columns.order.indexOf("曲ID")-2 && !columns.shown.includes("楽曲区分")')
        assert p.locator('#rows .trackTags, #queue .trackTags').count() >= 2
        assert p.locator('.trackInfo .category').count() == 0
        assert p.locator('#rows .songId, #queue .songId').count() >= 2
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
        p = create(1280, data)
        if page:
            p.goto(url + page)
            p.wait_for_function('initialized')
        def check_order(column, icon, titles):
            assert p.input_value('#sort') == column
            assert p.get_attribute('#direction', 'data-icon') == icon
            assert p.locator('#rows .songTitle strong').all_text_contents() == list(titles)
        check_order('', 'up' if page else 'down', 'ABC' if page else 'BCA')
        p.click('#direction')
        check_order('', 'down' if page else 'up', 'CBA' if page else 'ACB')
        for star in p.locator('#rows .star').all():
            star.click()
        p.select_option('#sort', '曲名')
        check_order('曲名', 'down', 'ABC')
        p.click('#favoriteFilter')
        check_order('', 'up' if page else 'down', 'ABC' if page else 'BCA')
        p.select_option('#sort', '歌手名')
        p.click('#direction')
        check_order('歌手名', 'up', 'BAC')
        p.click('#brands')
        check_order('ブランド名', 'down', 'BCA')
        p.click('#direction')
        check_order('ブランド名', 'up', 'ACB')
        p.click('#works')
        check_order('ゲーム名', 'down', 'CAB')
        p.reload()
        p.wait_for_function('initialized')
        check_order('曲名', 'down', 'ABC')
        p.click('#brands')
        check_order('ブランド名', 'up', 'ACB')
        p.click('#works')
        check_order('ゲーム名', 'down', 'CAB')
        p.click('#favoriteFilter')
        check_order('歌手名', 'up', 'BAC')
        p.close()
    print('tab sort order and persistence passed')
    for page in ['', 'admin.html']:
        tracks = [dict(r, 動画URL='https://youtu.be/abcdefghijk') for r in data]
        p = create(1280, tracks)
        if page:
            p.goto(url + page)
            p.wait_for_function('initialized')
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
        assert p.is_visible('.tabs > #queueTab:first-child')
        assert p.get_attribute('#all','aria-pressed') == 'true'
        p.click('#queueTab')
        assert p.is_disabled('#queueSort')
        p.click('#all')
        p.select_option('#sort','曲名')
        p.click('#addall')
        p.locator('#rows button[title="「選択した曲」の末尾に追加"]').nth(1).click()
        p.click('#queueTab')
        def queue_titles():
            return ''.join(p.locator('#queue .songTitle strong').all_text_contents())
        assert queue_titles() == 'ABCB'
        p.locator('#queue .coverBtn').last.click()
        p.wait_for_function("isPlaying()")
        p.evaluate('window.activeEntry=current.entry; window.frameDoc=document.querySelector("#video iframe").contentDocument')
        assert p.evaluate('document.querySelector("#screen + .caption") !== null')
        p.select_option('#queueSort','曲名')
        assert queue_titles() == 'ABBC' and p.get_attribute('#queueDirection','data-icon') == 'down'
        assert p.evaluate('queueCursor===2 && queue[2]===activeEntry && $("nextTitle").textContent==="C"')
        p.click('#queueDirection')
        assert queue_titles() == 'CBBA' and p.get_attribute('#queueDirection','data-icon') == 'up'
        p.select_option('#queueSort','ゲーム名')
        assert queue_titles() == 'CABB'
        p.select_option('#queueSort','ブランド名')
        assert queue_titles() == 'BBCA' and p.evaluate('queueCursor===1 && queue[1]===activeEntry')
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
        p.wait_for_function('initialized && queue.length===4')
        assert p.evaluate('document.querySelector(".caption + #screen") && queueCursor===1 && resumePoint.pos===31')
        p.click('#queueTab')
        assert queue_titles()=='BBCA' and p.input_value('#queueSort')=='ブランド名'
        p.select_option('#queueSort','')
        assert queue_titles()=='ABCB' and p.evaluate('queueCursor===3 && resumePoint.entry===queue[3]')
        p.click('#selectionMenu')
        p.locator('#queue input').last.check()
        p.click('#moveTop')
        assert queue_titles()=='BABC'
        p.select_option('#queueSort','曲ID')
        assert queue_titles()=='CBBA'
        p.select_option('#queueSort','')
        assert queue_titles()=='BABC' and p.locator('#queue input').first.is_checked()
        p.set_viewport_size({'width':320,'height':860})
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        p.click('#settings')
        p.get_by_role('button',name='画面の下',exact=True).click()
        p.click('dialog[open] .close')
        assert p.evaluate('document.querySelector("#screen + .caption") !== null')
        p.close()
    print('queue sorting, duplicate tracks, playback continuity and caption position passed')
    catalog_rows = [
        {'曲ID': '123', '曲名': '元の曲', 'ゲーム名': '最初の作品', '歌手名': '原曲歌手', '動画URL': 'https://youtu.be/abcdefghijk'},
        {'曲ID': 'A9', '曲名': '次の曲名', 'ゲーム名': '別作品', '動画URL': 'https://youtu.be/lmnopqrstuv'},
    ]
    p = create(1366, catalog_rows)
    click = p.click
    click('#rows .star')
    click('#addall')
    assert p.is_hidden('#queueBox') and p.inner_text('#queueBadge') == '2'
    assert p.inner_text('#nextTitle') == '次の曲名'
    click('#upNext')
    assert p.locator('dialog[open] .detail').count() == 2
    click('dialog[open] .close')
    click('#queueTab')
    assert p.is_visible('#library #queueBox') and p.is_hidden('#rows')
    assert p.locator('#queue .song').count() == 2
    p.set_viewport_size({'width': 320, 'height': 860})
    assert p.is_visible('#queueBox') and p.locator('.tabs').bounding_box()['height'] < 85
    p.set_viewport_size({'width': 1280, 'height': 860})
    assert p.is_visible('#queueBox')
    click('#all')
    click('#rows button[title="自分用に編集"]')
    edit = p.locator('.personal-dialog')
    edit.get_by_label("曲名", exact=True).fill('私の曲')
    edit.get_by_label('動画URL', exact=True).fill('https://example.org/')
    edit.get_by_text("保存", exact=True).click()
    assert 'YouTube' in edit.locator('p').inner_text()
    edit.get_by_label("動画URL", exact=True).fill(catalog_rows[0]['動画URL'])
    edit.get_by_text("保存", exact=True).click()
    assert p.evaluate('catalog[0].曲名==="元の曲" && results[0].曲名==="私の曲" && queue[0].song===results[0]')
    assert '私の曲' in p.inner_text('#credits')
    catalog_rows[0]['ゲーム名'] = '配信後の更新'
    p.reload()
    p.wait_for_function('initialized')
    assert p.evaluate('results[0].ゲーム名==="配信後の更新" && results[0].曲名==="私の曲" && favorites.has(key(results[0]))')
    click('#rows .songDetails')
    p.get_by_text('この曲を非表示にする', exact=True).click()
    assert p.evaluate('!resolveKey("id:123") && results.length===1 && queue.length===1 && favorites.has("id:123")')
    assert p.is_hidden('#upNext')
    click('#dataMenu')
    with p.expect_download() as info:
        click('#personalBackup')
    saved = json.loads(info.value.path().read_bytes())
    assert saved['publicChanges'] == [{'id': '123', 'fields': {'曲名': '私の曲'}, 'hidden': True}]
    assert not saved['songs']
    p.goto(url + 'admin.html')
    p.wait_for_function('initialized')
    assert p.evaluate('songs[0].曲名==="元の曲" && songs.length===2')
    click('#addall')
    click('#queueTab')
    assert p.is_visible('#library #queueBox') and p.inner_text('#queueBadge')=='2'
    p2 = create(390, catalog_rows)
    assert p2.evaluate('results[0].曲名==="元の曲" && results.length===2')
    p2.click('#dataMenu')
    p2.set_input_files('#personalFile', info.value.path())
    p2.wait_for_function('$("personalStatus").textContent.includes("復元しました")')
    p2.reload()
    p2.wait_for_function('initialized')
    assert p2.evaluate('results.length===1 && !resolveKey("id:123")')
    p2.click('#settings')
    p2.get_by_text('公開曲の編集・非表示を管理', exact=True).click()
    p2.get_by_text('再表示', exact=True).click()
    p2.click('dialog:has(.publicChanges) .close')
    p2.click('dialog:has(.settings) .close')
    assert p2.evaluate('results[0].曲名==="私の曲" && favorites.has(key(results[0]))')
    p2.click('#rows .songDetails')
    p2.get_by_text('元の曲情報に戻す', exact=True).click()
    assert p2.evaluate('publicChanges.size===0 && results[0].曲名==="元の曲"')
    p2.close()
    p.close()
    print('public overrides, hiding, ID references, backup roundtrip and desktop queue passed')
    p = create(390)
    assert p.evaluate('demoMode() && !$("status").textContent.includes("読み込めません")')
    p.goto(url + 'admin.html')
    p.wait_for_function('initialized')
    assert p.evaluate('songs.length === 0 && !$("status").classList.contains("error")')
    p.goto(url)
    p.wait_for_function('initialized')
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
    click('#rows .star')
    click('#favoriteFilter')
    assert p.locator('#rows .song').count() == 1
    assert p.locator('.tabs button').evaluate_all('buttons=>buttons.slice(0,5).map(b=>b.id)') == ['queueTab','all','favoriteFilter','brands','works']
    favorite_row = p.locator('#rows .song').first.inner_html()
    click('#brands')
    assert p.inner_text('#count') == '3ブランド'
    assert p.locator('.songGroup').first.locator('.song').count() == 4
    assert p.locator('#rows .song').first.inner_html() == favorite_row
    click('.groupToggle')
    assert p.locator('#rows .song').count() == 4
    click('.groupToggle')
    assert p.locator('#rows .song').count() == 8
    click('#works')
    assert p.inner_text('#count') == '4作品'
    group = p.locator('.songGroup').filter(has_text='夜明けの航路')
    assert group.locator('.song').first.inner_html() == favorite_row
    group.locator('.groupHead button[title$="を全曲再生"]').click()
    p.wait_for_function('audio.currentTime>0')
    assert p.evaluate('queue.length === 0 && sequence.entries.length === 2')
    click('#next')
    p.wait_for_function('sequence.cursor===1 && isPlaying()')
    group.locator('.groupHead button[title$="をまとめて「選択した曲」に追加"]').click()
    click('#queueTab')
    p.locator('#queue .coverBtn').first.click()
    assert p.locator('#queue .song').count() == 2
    click('#queue .song button[title="「選択した曲」から削除"]')
    click('#toast button')
    assert p.locator('#queue .song').count() == 2
    click('#next')
    p.wait_for_function('queueCursor===1 && isPlaying()')
    click('#prev')
    p.wait_for_function('queueCursor===0&&isPlaying()')
    click('#repeat')
    click('#repeat')
    p.evaluate('audio.currentTime=audio.duration-0.09')
    p.wait_for_function('audio.currentTime<3 && isPlaying() && queueCursor===0')
    click('#start')
    p.wait_for_function('!isPlaying()')
    click('#all')
    click('#rows .song:nth-child(3) button[title^="曲の詳細"]')
    click('dialog[open] button:text-is("次に再生")')
    assert p.evaluate('queue[1].song.曲名') == 'Blue Horizon'
    click('#queueTab')
    click('#playlistMenu')
    click('#plSave')
    click('dialog[open] .close')
    click('#selectionMenu')
    click('#clear')
    assert not p.evaluate('queue.length')
    click('#playlistMenu')
    click('#plLoad')
    click('dialog[open] .close')
    assert p.evaluate('queue.length') == 3
    click('#all')
    click('#filter')
    p.select_option('#kind', 'OP')
    p.fill('#from', '2000')
    p.fill('#until', '2009')
    click('#apply')
    assert p.locator('#rows .song').count() == 2
    click('#smart')
    click('dialog[open] .action')
    click('dialog[open] .close')
    click('#reset')
    click('#smart')
    click('.saved .detail button')
    assert p.locator('#rows .song').count() == 2
    assert not p.locator('#radio').count()
    click('#start')
    p.wait_for_function('audio.currentTime>0.1')
    assert p.evaluate('sequence.entries.length === 2 && queue.length === 3')
    assert p.locator('#elapsed').evaluate('(e)=>e.offsetHeight<25')
    click('#start')
    click('#stats')
    click('dialog[open] .close')
    click('#history')
    click('dialog[open] .close')
    click('#queueTab')
    click('#queue .coverBtn')
    p.wait_for_function('audio.currentTime>0.1')
    p.reload()
    p.wait_for_function('initialized')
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
    assert backup['songs'][0]['曲名'] == 'テスト' and len(backup['custom']['smart']) == 1
    p.set_input_files('#personalFile', info.value.path())
    p.wait_for_function("document.getElementById('personalStatus').textContent.includes('復元しました')")
    assert p.evaluate('personalSongs.length') == 1
    p.close()
    print('mobile passed')
    rows = [{'曲ID': 'A' + str(i), '発売日': '2002', '曲名': '目を閉じた時に見えた長い長い物語 ' + str(i), '曲名カナ': 'メヲトジタ', 'ゲーム名': '旅の夜明けと夕暮れの果てに ～消えた町の物語～', 'タグ': '泣き曲, 夜', '歌手名': 'テスト', '動画URL': 'https://youtu.be/abcdefghijk', '開始秒': '12', '終了秒': '80'} for i in range(1000)]
    rows[-1]['ブランド名'] = 'テストブランド'
    rows[-1]['タグ'] += ', 星空'
    rows[-1]['発売日'] = '2002/11/23'
    expected = f"2002　テストブランド　{rows[-1]['ゲーム名']}　{rows[-1]['曲名']}　テスト"
    p = create(1366, rows)
    click = p.click
    assert p.locator('#rows .song').count() == 60
    click('#brands')
    assert p.inner_text('#count') == '2ブランド'
    assert p.locator('#rows .song').count() == 60
    click('#more')
    assert p.locator('#rows .song').count() == 120
    assert p.locator('.groupLabel strong').all_text_contents() == ['テストブランド', 'ブランド名未設定']
    p.locator('.groupToggle').filter(has_text='ブランド名未設定').click()
    assert p.locator('#rows .song').count() == 1
    click('#all')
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
    click('#rows .song .star')
    click('#favoriteFilter')
    click('#addall')
    click('#addall')
    click('#queueTab')
    click('#selectionMenu')
    click('#dedupe')
    assert p.evaluate('queue.length') == 1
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
    p.goto(url + 'admin.html', wait_until='domcontentloaded', timeout=30000)
    p.wait_for_function('initialized && songs.length === 1000')
    assert p.locator('header .tools > *').all_text_contents() == [
        '公開プレイヤーへ', 'JSON出力', 'JSON入力', 'Excel入力', 'Excel出力', '再生可否チェック'
    ]
    assert p.evaluate('new Set([...document.querySelectorAll(".tools > *")].map(e => e.offsetTop)).size === 1')
    assert not p.locator('#library .tools, #library #publish').count()
    click('#openImport')
    assert p.is_visible('#importDialog')
    click('#cancelImport')
    click('#auditOpen')
    assert p.is_visible('#auditDialog')
    click('#auditClose')
    assert p.get_attribute('#query', 'placeholder') == '曲名・作品・歌手・タグで検索'
    p.fill('#query', 'A999')
    p.wait_for_function('results.length === 0')
    p.fill('#query', '星空')
    p.wait_for_function('results.length === 1 && songId(results[0]) === "A999"')
    click('#reset')
    all_row = p.locator('#rows .song').first.inner_html()
    for group_tab in ['#works', '#brands']:
        click(group_tab)
        assert p.locator('.songGroup').count() == 2
        assert p.locator('#rows .song').first.inner_html() == all_row
        assert p.locator('#rows .editSong').count() == 60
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
    click('.groupHead button[title$="をまとめて「選択した曲」に追加"]')
    assert p.evaluate('queue.length === 1')
    click('#rows .editSong')
    assert p.input_value('#fields [name="発売日"]') == '2002/11/23'
    p.fill('#fields [name="曲名"]', '下書きテスト')
    p.select_option('#fields [name="公開"]', '非公式')
    click('#editform [type="submit"]')
    assert p.evaluate('queue[0].song.曲名 === "下書きテスト"')
    p.reload()
    p.wait_for_function('initialized')
    p.set_viewport_size({'width': 390, 'height': 844})
    assert not p.locator('#visibility').count()
    p.click('#filter')
    p.select_option('#source', 'private')
    p.click('#apply')
    assert '非公式' not in p.inner_text('#rows')
    assert p.locator('header .tools button').count() == 5
    assert p.evaluate('Array.from(document.querySelectorAll(".tools > *")).every(e => e.scrollWidth <= e.clientWidth + 1)')
    assert p.is_visible('#rows .releaseYear') and p.inner_text('#rows .releaseYear') == '2002'
    assert p.evaluate('results[0].発売日') == '2002/11/23'
    icon = p.locator('#rows .coverBtn svg').bounding_box()
    assert icon['width'] == icon['height'] >= 28
    assert p.evaluate('results.length === 1 && results[0].曲名 === "下書きテスト"')
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    with p.expect_download() as info:
        click('#publish')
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
    assert len(draft['songs']) == 1000 and any(r.get('公開') == '非公式' for r in draft['songs'])
    click('#data .close')
    click('#rows .editSong')
    click('#deleteSong')
    assert p.evaluate('songs.length === 999 && queue.length === 0')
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
    p.wait_for_function('initialized && songs.length === 1000')
    assert p.evaluate('songs.some(r => isPrivate(r) && r.曲名 === "下書きテスト")')
    print('admin drafts, backup, restore and public JSON export passed')
    b.close()
    assert not errors, errors

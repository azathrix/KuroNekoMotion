"""Short UI checks for the scene library and animation tools."""
import argparse,hashlib,json,zipfile
from playwright.sync_api import expect,sync_playwright

parser=argparse.ArgumentParser()
parser.add_argument('--url',default='http://127.0.0.1:3000/')
parser.add_argument('--channel',default='msedge')
parser.add_argument('--width',type=int,default=1440)
parser.add_argument('--bank',help='Save and verify a Godot Bank project ZIP')
args=parser.parse_args()
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel=args.channel,headless=True)
    p=browser.new_page(viewport={'width':args.width,'height':680 if args.width<1200 else 900})
    errors=[]
    p.on('pageerror',lambda error: errors.append(str(error)))
    p.set_default_timeout(6000)
    p.goto(args.url,wait_until='networkidle')
    p.click('#pmExamples');p.click('#pmOpenLayered');p.click('#pmCreateConfirm')
    p.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    row=p.locator('[data-pu-item^="preset:"]').first
    play=p.locator('#playBtn')
    def space_playback():
        p.keyboard.down('Space')
        expect(play).to_have_attribute('aria-label','暂停')
        p.keyboard.down('Space')
        p.keyboard.up('Space')
        expect(play).to_have_attribute('aria-label','暂停')
        expect(p.locator('#puPreview')).to_have_count(0)
        p.keyboard.press('Space')
        expect(play).to_have_attribute('aria-label','播放')
    for surface in ['#stageCanvas','#timelineTracks','.pu-file-list','#dockTab-animation','#dockTab-resources',
                    '#documentTabs .pu-document-tab.is-active [role=tab]']:
        p.focus(surface)
        space_playback()
    row.click()
    space_playback()
    p.fill('#projectAssets input[type=search]','A')
    p.keyboard.press('Space')
    assert p.input_value('#projectAssets input[type=search]')=='A '
    expect(play).to_have_attribute('aria-label','播放')
    p.fill('#projectAssets input[type=search]','')
    assert not errors,errors
    print('PASS Space playback, auto-repeat, text editing and resource selection',args.width)
    row.click();p.keyboard.press('Shift+Space');p.wait_for_selector('#puPreview')
    slider=p.locator('[aria-label="封面时间"]')
    slider.evaluate("s=>{s.value=0.4;s.dispatchEvent(new Event('input'))}")
    p.click('#puCover');p.wait_for_selector('[data-cover] img')
    row.click();p.keyboard.press('Shift+Space');assert abs(float(slider.input_value())-.4)<.001
    p.keyboard.press('Escape');p.wait_for_selector('#puPreview',state='detached')
    assert not errors,errors
    print('PASS scene cover, shortcut, reopen and close',args.width)
    p.click('#dockTab-tools');p.click('[data-editor-tool="animation.monitor"]')
    p.wait_for_selector('#playbackMonitor p');p.click('#playBtn')
    p.wait_for_function("()=> /粒子/.test(playbackMonitor.innerText)&&!playbackMonitor.innerText.includes('0.000 s')")
    p.click('#playBtn');assert not errors,errors
    print('PASS live clock and effect counts')
    p.get_by_role('menuitem',name='项目',exact=True).click()
    p.get_by_role('menuitem',name='对照恢复副本…',exact=True).click()
    p.wait_for_selector('#draftCopy');assert '0 项差异' in p.inner_text('#dialogRoot')
    p.keyboard.press('Escape');assert not errors,errors
    print('PASS compare draft against saved scene')
    p.fill('#trackSearch','hair_l');p.click('[data-track=hair_l]');p.fill('#trackSearch','')
    p.click('#dockTab-tools');p.click('[data-editor-tool="animation.poses"]')
    p.uncheck('#poseBranch');p.click('#poseSave');p.wait_for_selector('#poseList option',state='attached')
    p.check('#poseMirror');p.wait_for_selector('#poseProof')
    assert 'hair_r' in p.locator('#posePairs input').first.get_attribute('placeholder')
    p.click('#poseApply');p.wait_for_selector('#poseProof',state='detached')
    p.keyboard.press('Control+z');assert not errors,errors
    print('PASS save, mirror, apply and undo pose')
    if args.bank:
        p.wait_for_function('()=>!!navigator.serviceWorker.controller')
        p.evaluate('()=>navigator.serviceWorker.ready')
        cached=p.evaluate('''async()=> (await (await caches.open((await caches.keys()).find(k=>k.startsWith('atelier-motion-v')))).keys()).length''')
        print('Cached resources',cached)
        p.on('requestfailed',lambda req: print('Offline miss',req.url,req.failure))
        p.context.set_offline(True)
        p.reload(wait_until='networkidle')
        p.wait_for_selector('.pm-open, #app:not([inert]) #canvasWrap.is-ready')
        if p.locator('.pm-open').first.is_visible(): p.locator('.pm-open').first.click()
        try: p.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready',timeout=15000)
        except Exception:
            print(errors,p.inner_text('body')[:450]);raise
        p.get_by_role('menuitem',name='文件',exact=True).click()
        p.get_by_role('menuitem',name='导出场景…',exact=True).click()
        p.click('[data-export=bank]')
        assert not p.locator('#bankMode').is_visible()
        with p.expect_download(timeout=25000) as event:
            p.click('#exportConfirm')
        event.value.save_as(args.bank)
        with zipfile.ZipFile(args.bank) as archive:
            assert archive.testzip() is None
            pointer=json.loads(archive.read('motion_bank/bank.json'))
            def get(key):
                data=archive.read('motion_bank/objects/'+key+'.kmo')
                assert hashlib.sha256(data).hexdigest()==key
                return data
            manifest=json.loads(get(pointer['revision']))
            assert manifest['asset']==pointer['asset'] and len(manifest['animations'])==9
            get(manifest['layout'])
            for section in ('animations','subClips','textures'):
                for entry in manifest[section]: get(entry['hash'])
            assert 'addons/kuro_motion/plugin.cfg' in archive.namelist()
        assert not errors,errors
        print('PASS offline reload, Bank project ZIP, nine clips, plugin and dependency hashes')
        for name in ['文件','导出场景…']:
            p.get_by_role('menuitem',name=name,exact=True).click()
        p.click('[data-export=bank]')
        p.select_option('#bankScope','all')
        with p.expect_download(timeout=25000) as event:
            p.click('#exportConfirm')
        with zipfile.ZipFile(event.value.path()) as archive:
            pointer=json.loads(archive.read('motion_bank/bank.json'))
            catalogue=json.loads(get(pointer['revision']))
            assert pointer['version']==catalogue['version']==2
            active=next(item for item in catalogue['scenes'] if item['id']==catalogue['entry'])
            assert len(json.loads(get(active['revision']))['animations'])==9
        assert not errors,errors
        print('PASS offline project Bank v2 with saved scene and indexed manifest')
    browser.close()

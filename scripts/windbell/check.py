"""Edit a bone and a vertex through the real editor and check both exports."""
from pathlib import Path
from zipfile import ZipFile
import argparse
import json
from playwright.sync_api import expect, sync_playwright


def download(page, kind, path):
    page.locator('#exportBtn').click()
    with page.expect_download() as pending:
        page.locator(f'[data-export="{kind}"]').click()
    pending.value.save_as(path)
    if path.suffix == '.zip':
        with ZipFile(path) as bundle:
            assert bundle.testzip() is None
            bundle.extractall(path.with_suffix(''))
    else:
        return json.loads(path.read_text(encoding='utf-8'))


def example(page, name):
    page.locator('.dcc-menu-trigger', has_text='文件').click()
    page.get_by_text('打开示例与原画工具…', exact=True).click()
    page.locator(f'#{name}DemoOption').click()
    # The tree is drawn before the new tab has been persisted to IndexedDB.
    expect(page.locator(f'#{name}DemoOption')).not_to_be_visible()
    expect(page.locator('#saveState')).to_have_text('已保存到项目')


def check(browser, url, out):
    page = browser.new_page(viewport={'width': 1680, 'height': 1010})
    page.set_default_timeout(9000)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page.add_init_script('''window.atelierHost={platform:'electron'};window.markers=[];
        document.addEventListener('atelier:animation-event',e=>markers.push(e.detail.name),true)''')
    q = page.locator
    ready = q('#app:not([inert]) #canvasWrap.is-ready')
    page.goto(url, wait_until='networkidle')
    expect(q('#pmOpenDemo')).to_be_visible()
    q('#pmOpenWindbell').click()
    expect(ready).to_be_visible()
    expect(q('#gridFps')).to_have_value('30')
    expect(q('#actionSelect')).to_have_value('showcase')
    expect(q('[data-phase-time]')).to_have_count(7)
    q('[data-phase-time]').nth(2).click()
    expect(q('#timeDisplay')).to_have_text('3.50 / 9.00 s')
    page.screenshot(path=out/'editor.png')
    q('#bonesToggle').click()
    q('#meshToggle').click()
    q('[data-phase-time]').nth(5).click()
    page.screenshot(path=out/'overlay.png')
    q('#bonesToggle').click()
    q('#meshToggle').click()
    assert page.evaluate('markers') == []
    q('#actionSelect').select_option('strike')
    q('#playBtn').click()
    expect(q('#playBtn')).to_have_attribute('aria-label', '暂停')
    expect(q('#playBtn')).to_have_attribute('aria-label', '播放')
    assert page.evaluate('markers') == ['step', 'release']
    q('#actionSelect').select_option('showcase')
    q('[data-phase-time]').first.click()
    original = download(page, 'project', out/'original.atelier.json')
    download(page, 'windbell', out/'Windbell-Godot.zip')
    download(page, 'godot', out/'Windbell-Timeline.zip')
    print('PASS launcher, phase scrub, playback, timeline and scene export')

    def rotation(scene):
        return scene['animations'][0]['tracks']['forearm_l'][0]['rotation']

    def mesh(scene):
        return next(l['skin'] for l in scene['layers'] if l['id'] == 'silk')

    # Project pivot into the editor viewport, then rotate using its actual handle.
    q('[data-bone=forearm_l] .tree-name').click()
    q('#autoKeyBtn').click()
    expect(q('#autoKeyBtn')).to_have_attribute('aria-pressed', 'true')
    q('[data-tool=rotate]').click()
    world = page.evaluate('''async scene=>{const {samplePose,getBoneWorld}=await import('./engine.js');
        return getBoneWorld(scene,samplePose(scene,'showcase',0),'forearm_l')}''', original)
    view = q('#stageCanvas').bounding_box()
    zoom = min((view['width']-40)/1600, (view['height']-40)/900)
    x = view['x']+view['width']/2+(world['x']-800)*zoom
    y = view['y']+view['height']/2+(world['y']-450)*zoom
    page.mouse.move(x+48, y)
    page.mouse.down()
    page.mouse.move(x+42, y+24, steps=8)
    page.mouse.up()
    q('#autoKeyBtn').click()
    expect(q('#autoKeyBtn')).to_have_attribute('aria-pressed', 'false')
    q('[data-bone=forearm_l]').focus()
    page.keyboard.press('Control+z')
    undone = download(page, 'project', out/'undone.json')
    assert rotation(undone) == rotation(original)
    q('[data-bone=forearm_l]').focus()
    page.keyboard.press('Control+Shift+z')
    changed = download(page, 'project', out/'recorded.json')
    assert abs(rotation(changed)-rotation(original)) > 18
    print('PASS forearm drag, record, undo and redo', rotation(original), rotation(changed))

    q('[data-bone=silk] .tree-name').click()
    q('.dcc-menu-trigger', has_text='工具').click()
    page.get_by_text('柔性蒙皮…', exact=True).click()
    expect(q('[data-skn-canvas]')).to_be_visible()
    q('[data-skn-bone]').select_option('silk_mid')
    page.screenshot(path=out/'weights.png')
    page.get_by_text('渐变权重与双视图检查', exact=True).click()
    q('[data-skn-action=open-studio]').click()
    expect(q('#sk-layers')).to_have_value('silk')
    q('#sk-wire').click()
    page.screenshot(path=out/'studio.png')
    page.keyboard.press('Escape')
    expect(q('#sk-wire')).not_to_be_visible()
    brush = q('[data-skn-canvas]')
    brush.scroll_into_view_if_needed()
    rect = brush.bounding_box()
    x, y = rect['x']+rect['width']*.36, rect['y']+rect['height']*.5
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x-14,y+8,steps=4)
    page.mouse.up()
    q('[data-skn-action=apply-draft]').click()
    q('[data-bone=silk]').focus()
    page.keyboard.press('Control+s')
    expect(q('#saveState[data-status=ok]')).to_be_visible()
    page.reload()
    q('[data-pm-open]').click()
    expect(ready).to_be_visible()
    saved = download(page, 'project', out/'edited.atelier.json')
    assert rotation(saved) == rotation(changed) and mesh(saved) != mesh(original)
    download(page, 'godot', out/'Edited.zip')
    motion = next((out/'Edited').rglob('*.motion.json'))
    runtime = json.loads(motion.read_text(encoding='utf-8'))
    assert rotation(runtime) == rotation(changed) and mesh(runtime) == mesh(saved)
    download(page, 'windbell', out/'Edited-Game.zip')
    game = json.loads((out/'Edited-Game/mio.motion.json').read_text(encoding='utf-8'))
    assert rotation(game) == rotation(changed) and mesh(game) == mesh(saved)
    print('PASS weight brush, dual view, save/reload and edited Godot player')
    example(page, 'moonbell')
    expect(q('.pu-tab-button')).to_have_count(2)
    expect(q('[data-bone=moonbell]')).to_be_visible()
    q('.pu-tab-button').first.click()
    expect(q('[data-bone=silk]')).to_be_visible()
    assert not errors, errors
    page.close()

    web = browser.new_page(viewport={'width':1440,'height':900})
    web.goto(url,wait_until='networkidle')
    web.wait_for_function("() => navigator.serviceWorker.controller?.state === 'activated'")
    expect(web.locator('[data-bone=moonbell]')).to_be_visible()
    web.context.set_offline(True)
    example(web, 'windbell')
    expect(web.locator('[data-bone=silk]')).to_be_visible()
    web.reload()
    expect(web.locator('[data-bone=silk]')).to_be_visible()
    download(web, 'windbell', out/'Offline.zip')
    with ZipFile(out/'Offline.zip') as offline, ZipFile(out/'Windbell-Godot.zip') as online:
        assert set(offline.namelist()) == set(online.namelist())
        for name in online.namelist():
            assert offline.read(name) == online.read(name), name
    web.close()
    print('PASS Moonbell tab, original web startup and offline Windbell load')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:3000/')
    parser.add_argument('--channel')
    parser.add_argument('--out', type=Path, default=Path('release/windbell-check'))
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        try:
            check(browser, args.url, args.out)
        finally:
            browser.close()

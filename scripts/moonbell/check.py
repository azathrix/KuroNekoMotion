"""Check the real editor and save both Godot downloads in an isolated folder."""
import argparse
import json
from pathlib import Path
from zipfile import ZipFile
from playwright.sync_api import expect, sync_playwright

READY = '#app:not([inert]) #canvasWrap.is-ready'


def download(page, kind, path):
    page.locator('#exportBtn').click()
    page.locator(f'[data-export="{kind}"]').click()
    with page.expect_download() as pending:
        page.locator('#exportConfirm').click()
    pending.value.save_as(path)
    if path.suffix == '.zip':
        with ZipFile(path) as archive:
            assert archive.testzip() is None
            archive.extractall(path.with_suffix(''))


def check_offline(browser, url, out):
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.goto(url, wait_until='networkidle')
    page.wait_for_function("() => navigator.serviceWorker.controller?.state === 'activated'")
    assert page.evaluate("async () => !!await caches.match('./assets/moonbell/duel.json')")
    page.context.set_offline(True)
    page.reload()
    page.locator('#pmExamples').click()
    page.locator('#pmOpenDemo').click()
    page.locator('#pmCreateConfirm').click()
    expect(page.locator(READY)).to_be_visible()
    expect(page.locator('#actionSelect')).to_have_value('showcase')
    expect(page.locator('#gridFps')).to_have_value('30')
    expect(page.locator('[data-phase-time]')).to_have_count(7)
    page.locator('#exportBtn').click()
    page.locator('[data-export=moonbell]').click()
    with page.expect_download() as pending:
        page.locator('#exportConfirm').click()
    with ZipFile(pending.value.path()) as offline, ZipFile(out/'Moonbell-Godot.zip') as online:
        assert set(offline.namelist()) == set(online.namelist())
        for name in online.namelist():
            assert offline.read(name) == online.read(name), name
    page.close()
    print('PASS fresh web project, offline reload and matching playable Godot export')


def check(browser, url, out):
    page = browser.new_page(viewport={'width': 1680, 'height': 1010})
    page.set_default_timeout(12000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.add_init_script('''window.atelierHost = {platform:'electron'};
        window.markers=[];
        document.addEventListener('atelier:animation-event', e=>markers.push(e.detail.name), true)''')
    page.goto(url, wait_until='networkidle')
    locate = page.locator
    locate('#pmExamples').click()
    locate('#pmOpenDemo').click()
    locate('#pmCreateConfirm').click()
    expect(locate(READY)).to_be_visible()
    expect(locate('#gridFps')).to_have_value('30')
    expect(locate('#actionSelect')).to_have_value('showcase')
    expect(locate('[data-phase-time]')).to_have_count(7)
    viewport = locate('#canvasWrap').bounding_box()
    zoom = int(locate('#zoomLabel').inner_text().rstrip('%')) / 100
    fit = min(viewport['width']/1600, viewport['height']/900)
    assert 0.88 * fit < zoom <= fit, (viewport, zoom)
    locate('[data-phase-time="2"]').click()
    expect(locate('#timeDisplay')).to_have_text('2.00 / 4.80 s')
    page.screenshot(path=out/'editor.png')
    assert page.evaluate('markers') == []
    for name, contacts in [('combo', [1, 2, 3]), ('attack_01', [1]), ('attack_02', [2]), ('attack_03', [3])]:
        locate('#actionSelect').select_option(name)
        page.evaluate('markers.length=0')
        locate('#playBtn').click()
        expect(locate('#playBtn')).to_have_attribute('aria-label', '暂停')
        expect(locate('#playBtn')).to_have_attribute('aria-label', '播放', timeout=8000)
        actual = page.evaluate('markers.filter(m=>m.startsWith("hit_"))')
        assert actual == [f'hit_0{i}' for i in contacts], (name, actual)
    locate('#actionSelect').select_option('showcase')
    download(page, 'moonbell', out/'Moonbell-Godot.zip')
    download(page, 'godot', out/'Moonbell-Timeline.zip')
    download(page, 'project', out/'Scene.atelier.json')
    scene = json.loads((out/'Scene.atelier.json').read_text(encoding='utf-8'))
    assert all(t['src'].startswith('data:image/webp;base64,') for t in scene['textures'].values())
    # Exercise a real scene edit, then check it reached the exported player.
    locate('[data-bone="mio"] .tree-name').click()
    field = locate('#nodeSceneX')
    orig = field.input_value()
    changed = str(int(float(orig)) + 17)
    field.fill(changed)
    field.press('Tab')
    locate('[data-bone="mio"]').focus()
    page.keyboard.press('Control+z')
    expect(field).to_have_value(orig)
    page.keyboard.press('Control+Shift+z')
    expect(field).to_have_value(changed)
    page.keyboard.press('Control+s')
    expect(locate('#saveState[data-status=ok]')).to_be_visible()
    expect(locate(READY)).to_be_visible()
    page.reload()
    locate('[data-pm-open]').click()
    expect(locate(READY)).to_be_visible()
    expect(field).to_have_value(changed)
    expect(locate('#gridFps')).to_have_value('30')
    download(page, 'moonbell', out/'Edited.zip')
    def mio(folder):
        return json.loads((out/folder/'mio.motion.json').read_text(encoding='utf-8'))['bones'][0]
    assert mio('Edited') != mio('Moonbell-Godot')
    # Another project from the same template must start with the original art.
    page.get_by_role('menuitem', name='项目', exact=True).click()
    page.get_by_role('menuitem', name='示例工程…', exact=True).click()
    locate('#pmOpenDemo').click()
    locate('#pmNewName').fill('独立副本')
    locate('#pmCreateConfirm').click()
    expect(locate(READY)).to_be_visible()
    locate('[data-bone="mio"] .tree-name').click()
    expect(field).to_have_value(orig)
    page.reload()
    locate('[data-pm-open]').filter(has_text='枫庭连舞').click()
    expect(locate(READY)).to_be_visible()
    expect(field).to_have_value(changed)
    page.close()
    assert not errors, errors
    print('PASS launcher, phase seek, 4 actions, events, edit, undo/redo, reload, both Godot exports and template isolation')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:3000/')
    parser.add_argument('--channel')
    parser.add_argument('--out', type=Path, default=Path('release/moonbell-check'))
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        try:
            check(browser, args.url, args.out)
            check_offline(browser, args.url, args.out)
        finally:
            browser.close()

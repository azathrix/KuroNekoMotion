"""Exercise the dense timeline in an isolated browser profile with a local fixture."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
READY = '#app:not([inert]) #canvasWrap.is-ready'


def check(page, sample, width, output):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(8000)
    loc, click, key = page.locator, page.click, page.keyboard.press
    mouse = page.mouse

    def box(selector):
        return loc(selector).bounding_box()

    def frames():
        page.evaluate('() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))')

    def shot(name):
        if output:
            page.screenshot(path=output / f'{name}-{width}.png')

    def saved():
        page.wait_for_selector(READY)
        page.wait_for_function("() => saveState.textContent==='已保存到项目'")

    def selection(n, tracks=None):
        text = page.text_content('#keyStats')
        assert text == f'{tracks or n} 轨 · {n} 键', (text, n, tracks)

    def count(n):
        assert page.text_content('#trackCount') == f'{n} / 100', page.text_content('#trackCount')
        assert loc('[data-track]').count() == n

    def stored(clip):
        return page.evaluate('''async id=>{
          const {loadProjectWorkspace}=await import('./project-store.js');
          const p=await loadProjectWorkspace(),doc=p.documents[p.activeDocumentId];
          return p.assets[doc.assetId].scene.animations.find(a=>a.id===id);
        }''', clip)

    def shift(delta):
        click('#selMove')
        page.fill('#moveFrames', str(delta))
        key('Enter')
        page.wait_for_selector('#moveFrames', state='detached')

    def scrub_range():
        r = box('[data-ruler]')
        page.keyboard.down('Shift')
        # The playhead handle on the upper half always scrubs, even with Shift.
        mouse.move(r['x']+r['width']*59/180, r['y']+20)
        mouse.down()
        mouse.move(r['x']+r['width']*61/180, r['y']+20)
        mouse.up()
        page.keyboard.up('Shift')
        assert page.text_content('#selectSpan') == '1.967 – 2.033 s'
        assert page.get_attribute('#spanLoop', 'aria-pressed') == 'true'
        key('Control+a')
        selection(100)

    try:
        click('#pmNewToggle')
        click('#pmCreateConfirm')
        page.wait_for_selector(READY)
        page.set_input_files('#projectInput', sample)
        page.wait_for_selector('[data-track=T001]')
        saved()
        count(100)
        initial = loc('.t-key').count()
        assert 60 <= initial < 2000
        page.select_option('#gridFps', '30')
        click('#gridSnap')
        click('[data-fold-track=G01]')
        count(90)
        page.fill('#trackSearch', 'T007')
        count(1)
        key('Control+a')
        assert page.evaluate('trackSearch.selectionEnd-trackSearch.selectionStart') == 4
        page.fill('#trackSearch', '')
        count(90)
        page.fill('#trackSearch', 'T007')
        click('[data-track=T007]', button='right')
        page.get_by_role('menuitem', name='固定轨道', exact=True).click()
        page.fill('#trackSearch', '')
        count(91)
        page.eval_on_selector('#timelineTracks', 'e=>e.scrollTop=1300')
        frames()
        top = box('.t-pins [data-track=T007]')['y']
        assert box('[data-ruler]')['y']+48 <= top < box('#timelineTracks')['y']+90
        click('#zoomMore')
        page.eval_on_selector('#timelineTracks', 'e=>e.scrollLeft=185')
        frames()
        assert abs(box('.t-pins [data-bid=T007]:not([data-image-layer])')['x']-box('[data-ruler]')['x']) < 1
        key('Escape')
        click('#zoomReset')
        assert loc('.t-pins [data-track=T007]').count() == 1
        assert loc('.pu-tab-button .pu-dirty-dot').count() == 0
        shot('pins')
        click('[data-pin-track=T007]')
        page.eval_on_selector('#timelineTracks', 'e=>e.scrollTop=0')
        click('[data-fold-track=G01]')
        count(100)
        for i in range(2, 8):
            loc(f'[data-pin-track=T00{i}]').evaluate('el=>el.click()')
        frames()
        assert loc('.t-pins').evaluate('el=>el.scrollTop>0 && el.clientHeight<timelineTracks.clientHeight/2')
        assert loc('.t-pins [data-bid=T007] .t-key').count() == 60
        page.eval_on_selector('.t-pins', 'e=>e.scrollTop=0')
        frames()
        assert loc('.t-pins [data-bid=T002] .t-key').count() == 60
        for i in range(2, 8):
            loc(f'[data-pin-track=T00{i}]').evaluate('el=>el.click()')
        page.select_option('#actionSelect', 'mixed')
        click('#trackKeyed')
        count(3)
        assert loc('[data-image-key]').count() == loc('.t-key').count() == 4
        loc('.an-row .tree-name').filter(has_text='T003').click(button='right')
        page.get_by_role('menuitem', name='锁定节点', exact=True).click()
        count(3)
        assert loc('[data-bid=T003] button:disabled').count() == 4
        page.focus('#timelineTracks')
        key('Control+a')
        selection(4, 2)
        key('Control+z')
        assert not loc('[data-bid=T003] button:disabled').count()
        page.focus('#timelineTracks')
        key('Control+a')
        selection(8, 4)
        assert page.is_disabled('#selEase')
        page.fill('#trackSearch', 'T003')
        selection(4, 2)
        page.fill('#trackSearch', 'T002')
        assert loc('#timelineKeyActions').is_hidden()
        page.fill('#trackSearch', 'T003')
        k = loc('[data-bid=T003] [data-ki="0"]')
        image = loc('[data-image-layer=T003] [data-image-key="0"]')
        k.click()
        page.fill('#trackSearch', 'T002')
        page.focus('#timelineTracks')
        key('Delete')
        page.fill('#trackSearch', 'T003')
        assert '2 s' in k.get_attribute('title')
        k.click()
        image.click(modifiers=['Control'])
        click('[data-timeline=curves]')
        page.select_option('#channel', 'opacity')
        selection(2)
        k.scroll_into_view_if_needed()
        r = k.bounding_box()
        mouse.move(r['x']+7, r['y']+8)
        mouse.down()
        mouse.move(r['x']+7+box('[data-ruler]')['width']/90, r['y']+8)
        mouse.up()
        selection(2)
        assert all('2.06667 s' in item.get_attribute('title') for item in [k, image])
        key('Control+z')
        assert all('2 s' in item.get_attribute('title') for item in [k, image])
        page.select_option('#channel', 'rotation')
        k.click()
        image.click(modifiers=['Control'])
        selection(2)
        shift('-2')
        selection(2)
        assert page.text_content('#imageKeyStatus') == '保持'
        assert loc('.image-preview canvas').is_visible()
        k.scroll_into_view_if_needed()
        r = k.bounding_box()
        mouse.move(r['x']+7, r['y']+8)
        mouse.down()
        mouse.move(r['x']+7, r['y']+22)
        mouse.up()
        selection(2)
        shot('mixed')
        key('Control+s')
        saved()
        mixed = stored('mixed')
        original = json.loads(sample.read_text(encoding='utf-8'))['animations'][1]
        target = original['tracks']['T003'][0]
        target['time'] = original['imageTracks']['T003'][0]['time'] = round(58/30, 12)
        assert mixed['tracks']['T003'][0]['rotation'] != target['rotation']
        target['rotation'] = mixed['tracks']['T003'][0]['rotation']
        assert mixed == original, mixed
        key('Control+z')
        assert '30°' in k.get_attribute('title') and '1.93333 s' in k.get_attribute('title')
        assert page.text_content('#imageKeyStatus') == '已打键'
        assert loc('.image-preview canvas').is_visible()
        key('Control+z')
        assert '2 s' in k.get_attribute('title')
        assert page.text_content('#imageKeyStatus') == '基础图'
        assert not loc('#imageFrameTime').text_content()
        key('Control+s')
        saved()
        click('[data-timeline=keys]')
        page.select_option('#actionSelect', 'dense')
        count(100)
        page.eval_on_selector('#timelineTracks', 'e=>e.scrollTop=0')
        frames()
        start = box('[data-bid=T001]')
        end = box('#timelineTracks')
        x = start['x']+start['width']/3
        y = end['y']+end['height']+12
        page.evaluate('''() => document.addEventListener('pointerdown', e => window.testPointer=e.pointerId)''')
        mouse.move(x-4, start['y']+2)
        mouse.down()
        mouse.move(x+4, y)
        page.wait_for_function('() => timelineTracks.scrollTop + timelineTracks.clientHeight >= timelineTracks.scrollHeight-1')
        selection(100)
        mouse.move(x+4, y-73)
        assert '100 键' not in page.text_content('#keyStats')
        mouse.move(x+4, y)
        # The last move delivered before release can be at a different position.
        # Preview eight columns, then release the real mouse over just F60.
        page.evaluate('''([x,y])=>document.dispatchEvent(new PointerEvent('pointermove',{
          pointerId:window.testPointer,buttons:1,clientX:x,clientY:y}))''', [x+start['width']/8, y])
        selection(800, 100)
        page.evaluate("() => document.dispatchEvent(new PointerEvent('pointercancel',{pointerId:window.testPointer+1}))")
        selection(800, 100)
        mouse.up()
        selection(100)
        click('#selMove')
        for text in ['0', '1.5', '-62', '++2', '121']:
            page.fill('#moveFrames', text)
            assert page.is_disabled('#applyMove')
        page.fill('#moveFrames', '+3')
        key('Enter')
        assert '已有未选中' in page.text_content('#movePreview')
        key('Escape')
        selection(100)
        assert not loc('.pu-tab-button .pu-dirty-dot').count()
        for cancel in ['escape', 'pointercancel', 'blur']:
            k = loc('[data-bid=T100] [data-ki="20"]')
            r = k.bounding_box()
            mouse.move(r['x']+7, r['y']+8)
            mouse.down()
            mouse.move(r['x']+14, r['y']+8)
            if cancel == 'escape':
                key('Escape')
            else:
                page.evaluate("() => window.dispatchEvent(new Event('blur'))" if cancel == 'blur' else
                              "() => document.dispatchEvent(new PointerEvent('pointercancel',{pointerId:window.testPointer}))")
            mouse.up()
            selection(100)
            assert '2 s' in k.get_attribute('title') and not k.evaluate('e=>e.style.translate')
        key('Escape')
        page.eval_on_selector('#timelineTracks', 'e=>e.scrollTop=1000')
        frames()
        scrub_range()
        anchor = '''() => { const top=document.querySelector('.t-events').getBoundingClientRect().bottom;
          return [...document.querySelectorAll('.t-sheet > [data-row-id]')].find(e=>e.getBoundingClientRect().bottom>top).dataset.rowId }'''
        first = page.evaluate(anchor)
        for mode in ['curves', 'keys']:
            click(f'[data-timeline={mode}]')
            selection(100)
            assert first == page.evaluate(anchor), (first, page.evaluate(anchor))
            assert page.get_attribute('#spanLoop', 'aria-pressed') == 'true'
            assert page.text_content('#selectSpan') == '1.967 – 2.033 s'
            shot(mode)
        # The live offset has more digits than the count and must not move the
        # dragged row by wrapping the toolbar in a narrow dock.
        toolbar = box('.time-tools')['height']
        assert toolbar < 40
        rect = loc('.t-key.picked').evaluate_all('''els=>{
            const top=document.querySelector('.t-events').getBoundingClientRect().bottom;
            return els.map(e=>e.getBoundingClientRect()).find(r=>r.top>top).toJSON()
        }''')
        mouse.move(rect['x']+7, rect['y']+8)
        mouse.down()
        mouse.move(rect['x']+7+box('[data-ruler]')['width']/90, rect['y']+8)
        assert '+2 帧' in page.text_content('#keyStats')
        assert box('.time-tools')['height'] == toolbar
        key('Escape')
        mouse.up()
        selection(100)
        neighbor = loc('.t-key[data-ki="19"]').first.element_handle()
        shift('+2')
        selection(100)
        picked = loc('.t-key.picked').evaluate_all('els=>els.map(e=>[e.title,e.ariaPressed,e.style.translate])')
        assert picked and all('2.06667 s' in title and pressed == 'true' and not offset for title, pressed, offset in picked)
        key('Control+z')
        assert '2 s' in loc('.t-key[data-ki="20"]').first.get_attribute('title')
        assert not loc('.t-key.picked,.t-key[aria-pressed=true]').count()
        assert neighbor.evaluate("e=>e.isConnected && e.title.includes('1.9 s')")
        key('Control+y')
        key('Control+s')
        saved()
        expected = json.loads(sample.read_text(encoding='utf-8'))['animations'][0]
        for track in expected['tracks'].values():
            track[20]['time'] = round(62/30, 12)
        assert stored('dense') == expected
        page.reload()
        page.wait_for_selector('#pmNewToggle, #app:not([inert]) #canvasWrap.is-ready')
        if page.is_visible('#pmNewToggle'):
            click('.pm-open')
        saved()
        assert page.get_attribute('#trackKeyed', 'aria-pressed') == 'true'
        assert stored('dense') == expected
        assert not errors, errors
        print(f'PASS {width}px · {initial} mounted · hierarchy, scrolling pins, locks, hidden Delete, mixed curve edits, sweep, cancel, offset, history, reload')
    except Exception:
        shot('failure')
        print(page.text_content('#keyStats'), page.text_content('#toastRegion'), errors)
        raise


def contact_example(page):
    """Lock a support leg and try to retime the pelvis and a free hand together."""
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(8000)
    loc = page.locator
    page.click('#pmExamples')
    page.click('#pmOpenLayered')
    page.click('#pmCreateConfirm')
    page.wait_for_selector(READY)
    page.select_option('#actionSelect', 'heavy_attack')
    page.select_option('#gridFps', '30')
    page.fill('#trackSearch', '左大腿')
    assert loc('[data-track=thigh_l]').count() == 1
    assert loc('[data-bid=thigh_l] .t-key:enabled').count() == 0
    page.fill('#trackSearch', '')
    page.fill('#layerSearch', '左大腿')
    loc('.an-row .tree-name').filter(has_text='左大腿').click(button='right')
    page.get_by_role('menuitem', name='锁定节点', exact=True).click()
    keys = [loc(f'[data-bid={node}] .t-key[data-ki="5"]') for node in ['hand_l', 'root']]
    for index, cell in enumerate(keys):
        assert '0.74 s' in cell.get_attribute('title')
        cell.click(modifiers=['Control'] if index else [])
    assert page.text_content('#keyStats') == '2 轨 · 2 键'
    page.click('#selMove')
    page.fill('#moveFrames', '+1')
    page.click('#applyMove')
    assert '接地约束会失效' in page.text_content('#movePreview')
    page.keyboard.press('Escape')
    assert all('0.74 s' in cell.get_attribute('title') for cell in keys)
    page.keyboard.press('Control+z')
    assert not loc('.pu-tab-button .pu-dirty-dot').count()
    assert not errors, errors
    print('PASS SELENE Chinese search, automatic contacts, failed two-track rebake and undo')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:3000/')
    parser.add_argument('--channel', default='msedge')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as playwright:
        sample = Path(tmp) / 'Timeline-100.atelier.json'
        subprocess.run(['node', ROOT/'tests/helpers/timeline-fixture.mjs', sample], check=True)
        browser = playwright.chromium.launch(channel=args.channel or None)
        for width, height in [(1024, 680), (1440, 900)]:
            page = browser.new_page(viewport={'width': width, 'height': height}, service_workers='block')
            page.goto(args.url)
            check(page, sample, width, args.output)
            page.close()
        page = browser.new_page(viewport={'width': 1440, 'height': 900}, service_workers='block')
        page.goto(args.url)
        contact_example(page)
        browser.close()

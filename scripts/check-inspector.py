"""Verify Inspector gestures, action focus and phase markers in isolated demo projects."""
import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright


def open_example(browser, example, args):
    page = browser.new_page(viewport={'width': 1440, 'height': 900}, service_workers='block')
    page.set_default_timeout(8000)
    page.goto(args.url, wait_until='networkidle')
    page.click('#pmExamples')
    page.click('#pmOpen' + example)
    page.click('#pmCreateConfirm')
    page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    return page


def drag(page, selector, dx, fine=False, cancel=False):
    el = page.locator(selector)
    el.scroll_into_view_if_needed()
    box = el.bounding_box()
    x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
    if fine:
        page.keyboard.down('Shift')
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx, y, steps=6)
    if cancel:
        page.keyboard.press('Escape')
    page.mouse.up()
    if fine:
        page.keyboard.up('Shift')


def saved_scene(page):
    page.click('#saveBtn')
    page.wait_for_function("saveState.textContent==='已保存到项目'")
    return page.evaluate('''async()=>{
        const {loadProjectWorkspace}=await import('./project-store.js');
        const p=await loadProjectWorkspace(),scene=p.assets[p.documents[p.activeDocumentId].assetId].scene;
        return {bones:scene.bones,layers:scene.layers,animations:scene.animations};
    }''')


def capture(page, args, name):
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=args.output / (name + '.png'))


def preview_layout(p):
    p.set_viewport_size({'width': 1024, 'height': 680})
    p.click('.image-key-geometry summary')
    p.click('.image-import summary')
    scroll = p.locator('.inspector-properties-scroll')
    header = p.locator('.inspector-node-header')
    preview = p.locator('.image-preview')
    first_header = header.bounding_box()
    first_preview = preview.bounding_box()
    scroll.evaluate('(el) => el.scrollTop = el.scrollHeight')
    assert scroll.evaluate('(el) => el.scrollTop > 0 && Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight) < 2')
    assert header.bounding_box() == first_header and preview.bounding_box() == first_preview
    assert p.locator('#imageDetach').bounding_box()['y'] < first_preview['y']
    assert p.evaluate('rightContent.scrollTop') == 0
    p.fill('#layerSearch', '')
    p.click('[data-bone="moonbell"] .tree-name')
    assert preview.count() == 0
    p.fill('#layerSearch', '风 3')
    p.click('[data-bone="silk2"] .tree-name')


def preview_preferences(p, args):
    p.set_viewport_size({'width': 1440, 'height': 900})
    toggle = p.locator('#imagePreviewToggle')
    scroll = p.locator('.inspector-properties-scroll')
    canvas = p.locator('.image-preview canvas')
    grip = p.locator('.image-preview-resize')
    initial_height = canvas.bounding_box()['height']
    initial_scroll = scroll.bounding_box()['height']
    toggle.click()
    assert toggle.get_attribute('aria-expanded') == 'false' and not canvas.is_visible()
    assert scroll.bounding_box()['height'] > initial_scroll
    toggle.click()
    assert canvas.bounding_box()['height'] == initial_height

    def resize(cancel):
        box = grip.bounding_box()
        x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x, y - 35, steps=5)
        assert canvas.bounding_box()['height'] > initial_height
        if cancel:
            p.keyboard.press('Escape')
        p.mouse.up()

    saved_scene(p)
    resize(True)
    assert canvas.bounding_box()['height'] == initial_height
    resize(False)
    grown_height = canvas.bounding_box()['height']
    assert grown_height == initial_height + 35
    assert p.locator('#saveState').inner_text() == '已保存到项目'

    p.set_viewport_size({'width': 1024, 'height': 680})
    p.reload(wait_until='networkidle')
    p.locator('[data-pm-open]').first.dblclick()
    p.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    p.fill('#layerSearch', '风 3')
    p.click('[data-bone="silk2"] .tree-name')
    assert grip.get_attribute('aria-valuenow') == str(int(grown_height))
    assert canvas.bounding_box()['height'] <= grown_height
    assert scroll.bounding_box()['height'] > 0
    p.set_viewport_size({'width': 1440, 'height': 900})


def moonbell(browser, args):
    p = open_example(browser, 'Demo', args)
    if p.get_attribute('#togglePhases', 'aria-expanded') != 'true':
        p.click('#togglePhases')
    p.wait_for_selector('#phaseRail')
    assert p.locator('#phaseRail [data-phase-time]').count() > 1
    p.click('#playBtn')
    samples = p.evaluate('''async()=>{
        const marks=[...phaseRail.querySelectorAll('[data-phase-time]')], seen=[];
        while(seen.length<36){
            await new Promise(requestAnimationFrame);
            const t=parseFloat(timeDisplay.textContent);
            if(t>=Number(marks[0].dataset.phaseTime)-.01)break;
            seen.push([t,marks.filter(m=>m.classList.contains('active')).length]);
        }
        return seen;
    }''')
    assert len(set(t for t, _ in samples)) > 1 and not any(n for _, n in samples), samples
    p.locator('#phaseRail [data-phase-time]').nth(1).click()
    assert p.locator('#phaseRail .active').count() == 1
    p.focus('#actionSelect')
    p.select_option('#actionSelect', 'idle')
    assert p.evaluate('document.activeElement.id') == 'timelineTracks'
    p.keyboard.press('Space')
    p.wait_for_function("playBtn.ariaLabel==='暂停' && parseFloat(timeDisplay.textContent)>0")
    p.keyboard.press('Space')
    p.fill('#layerSearch', '风')
    p.keyboard.press('Space')
    assert p.input_value('#layerSearch') == '风 ' and p.get_attribute('#playBtn', 'aria-label') == '播放'
    for id_, name in [('silk3', '风 4'), ('silk2', '风 3')]:
        p.fill('#layerSearch', name)
        p.click(f'[data-bone="{id_}"] .tree-name')
        p.wait_for_selector('.t-image-base canvas', state='visible')
        p.locator('.t-image-base canvas').first.scroll_into_view_if_needed()
        assert p.evaluate('''()=>[...document.querySelectorAll('.image-preview canvas, .t-image-base canvas, .image-object canvas')]
            .filter(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(v=>v>0)).length''') == 3
    capture(p, args, 'Inspector-Sprite2D')
    p.set_viewport_size({'width':1024,'height':680})
    assert p.evaluate('rightContent.scrollWidth<=rightContent.clientWidth')
    capture(p, args, 'Inspector-Narrow')
    preview_layout(p)
    preview_preferences(p, args)
    p.set_viewport_size({'width':1440,'height':900})
    width = float(p.input_value('#imageKeyWidth'))
    p.click('#autoKeyBtn')
    drag(p, '#imageKeyWidth', 40, fine=True)
    assert float(p.input_value('#imageKeyWidth')) == width + 2
    assert p.locator('[data-image-key]').count() == 1
    p.click('#undoBtn')
    assert not p.locator('[data-image-key]').count() and float(p.input_value('#imageKeyWidth')) == width
    p.click('#redoBtn')
    assert float(p.input_value('#imageKeyWidth')) == width + 2
    p.check('#nodeHidden')
    doc = saved_scene(p)
    layer = next(l for l in doc['layers'] if l['bone']=='silk2')
    clip = next(a for a in doc['animations'] if a['id']=='idle')
    assert layer['width']==width and clip['imageTracks'][layer['id']][0]['width']==width+2
    assert next(n for n in doc['bones'] if n['id']=='silk2')['hidden']
    assert not p.page_errors(), p.page_errors()
    p.close()
    print('PASS Moonbell, phase boundaries, focus, crops, Shift, history and saved image key')


def effects(browser, args):
    p = open_example(browser, 'Properties', args)
    p.locator('.tree-name').filter(has_text='脉冲 · 发射速率').click()
    ident = p.get_attribute('.tree-row.selected', 'data-bone')
    p.click('#dockTab-inspector')
    p.click('#autoKeyBtn')
    assert float(p.input_value('#fx-param-rate'))==150
    drag(p, '#fx-param-rate', 40)
    assert float(p.input_value('#fx-param-rate'))==160
    p.click('#undoBtn')
    assert float(p.input_value('#fx-param-rate'))==150
    p.click('#redoBtn')
    p.click('#autoKeyBtn')
    assert float(p.input_value('#fx-param-rate'))==25
    drag(p, '#fx-start-0', 40, cancel=True)
    assert float(p.input_value('#fx-start-0'))==0
    drag(p, '#fx-start-0', 40)
    assert float(p.input_value('#fx-start-0'))==.1
    p.click('#undoBtn')
    assert float(p.input_value('#fx-start-0'))==0
    p.click('#manageClip')
    old = float(p.input_value('#clipDuration'))
    drag(p, '#clipDuration', 40)
    assert float(p.input_value('#clipDuration'))>old
    p.keyboard.press('Escape')
    doc = saved_scene(p)
    assert next(n for n in doc['bones'] if n['id']==ident)['emitter']['rate']==25
    track = doc['animations'][0]['propertyTracks'][ident]['emitter.rate']
    assert len(track)==5 and track[1]=={'time':.8,'value':160,'easing':'smooth'}
    assert doc['animations'][0]['duration']==old and not p.page_errors(), p.page_errors()
    p.close()
    print('PASS particle recording, easing preservation, schedule drag, Escape and dialog input')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:3000/')
    parser.add_argument('--channel', default='msedge')
    parser.add_argument('--output', type=Path)
    args=parser.parse_args()
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(channel=args.channel or None)
        try:
            moonbell(browser,args)
            effects(browser,args)
        finally:
            browser.close()

"""Exercise authored effect time windows in the Slash demo with headless Edge."""
from functools import partial
from http.server import ThreadingHTTPServer
from math import isclose
from pathlib import Path
from runpy import run_path
from threading import Thread
from types import SimpleNamespace

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
STATIC = run_path(str(HERE / 'check-local-frames.py'))['Static']
INSPECTOR = run_path(str(HERE / 'check-inspector.py'))


def drag(page, handle, seconds, cancel=False):
    handle.scroll_into_view_if_needed()
    box = handle.bounding_box()
    width = page.locator('[data-ruler]').bounding_box()['width']
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + seconds * width / 1.8, y, steps=5)
    if cancel:
        page.keyboard.press('Escape')
    page.mouse.up()


def right_click(page, item):
    item.scroll_into_view_if_needed()
    box = item.bounding_box()
    page.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2, button='right')


def check(page):
    expect(page.locator('#actionSelect option:checked')).to_have_text('弦月 · 斩击')
    page.click('#dockTab-inspector')
    trail_name = page.locator('[data-track]').filter(has_text='刀光 · 琥珀光晕')
    particle_name = page.locator('[data-track]').filter(has_text='刃尖 · 飞散星屑')
    burst_name = page.locator('[data-track]').filter(has_text='亮点 · 短促爆发')
    fx = lambda node: page.locator(f'[data-fx-window-lane="{node.get_attribute("data-track")}"]')
    trail, particle, burst = fx(trail_name), fx(particle_name), fx(burst_name)
    block = lambda track, number=0: track.locator(f'[data-fx-window="{number}"]')
    grip = lambda track, edge, number=0: block(track, number).locator(f'[data-fx-edge={edge}]')
    opened = lambda: page.locator('#fx-start-0').is_visible()
    read = lambda key: float(page.input_value('#fx-' + key + '-0'))
    near = lambda key, value: isclose(read(key), value, abs_tol=2e-5)
    menu = lambda label: page.get_by_role('menuitem', name=label, exact=True)

    expect(grip(trail, 'move')).to_have_text('拖尾采样')
    expect(grip(particle, 'move')).to_have_text('粒子发射')
    expect(grip(burst, 'move')).to_have_attribute('aria-label', '亮点 · 短促爆发 · 瞬发 · 0.49 s · 停止后自然消散')
    expect(block(burst)).to_have_class('t-fx-window is-point')
    page.click('#trackKeyed')
    expect(grip(burst, 'move')).to_be_attached()
    page.click('#trackKeyed')

    # While recording, seek draws before the previous Inspector is replaced.
    # Move across node types without clicking the target row or pressing Esc.
    other = page.locator('[data-fx-window-lane]').nth(1)
    page.click('#autoKeyBtn')
    for track in (particle, other, particle):
        handle = grip(track, 'move')
        drag(page, handle, .08)
        expect(page.locator('.fx-panel')).to_have_attribute('data-fx-owner', track.get_attribute('data-fx-window-lane'))
        assert near('start', .38) and near('end', .67)
        assert not page.page_errors(), page.page_errors()
        page.click('#undoBtn')
        assert near('start', .30)
    # Lose capture mid-drag and immediately select a different row.
    handle = grip(other, 'move')
    handle.scroll_into_view_if_needed()
    box = handle.bounding_box()
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.evaluate('''() => document.addEventListener('pointerdown', e=>window.dragPointer=e.pointerId, {once:true})''')
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+18,y,steps=3)
    host = page.locator('#timelineTracks')
    assert host.evaluate('el=>el.hasPointerCapture(window.dragPointer)')
    host.evaluate('el=>el.releasePointerCapture(window.dragPointer)')
    page.mouse.move(x+36,y)
    page.mouse.up()
    expect(page.locator('.t-fx-window.is-dragging')).to_have_count(0)
    handle.click()
    assert near('start', .30)
    grip(particle, 'move').click()
    expect(page.locator('#logicalNodeName')).to_have_value('刃尖 · 飞散星屑')
    page.click('#autoKeyBtn')
    page.locator('[data-ruler]').evaluate('el=>el.scrollIntoView({block:"start"})')
    grip(trail, 'move').click()
    assert opened() and near('start', .30) and near('end', .59)
    page.click('#gridSnap')
    drag(page, grip(trail, 'move'), .2, cancel=True)
    assert near('start', .30) and near('end', .59)
    drag(page, grip(trail, 'move'), .2)
    assert near('start', .50) and near('end', .79)
    page.click('#undoBtn')
    assert near('start', .30) and near('end', .59)
    page.click('#redoBtn')
    assert near('start', .50) and near('end', .79)
    drag(page, grip(trail, 'start'), -.085)
    assert near('start', 10 / 24) and near('end', .79)
    page.click('#autoKeyBtn')
    drag(page, grip(trail, 'end'), .11)
    assert near('start', 10 / 24) and near('end', 22 / 24)
    expect(page.locator('#autoKeyBtn')).to_have_attribute('aria-pressed', 'true')
    page.click('#autoKeyBtn')

    right_click(page, grip(trail, 'move'))
    menu('添加硬截断').click()
    assert near('cutoff', 22 / 24 + .2)
    drag(page, grip(trail, 'cutoff'), .11)
    assert near('cutoff', 29 / 24)
    page.click('#undoBtn')
    assert near('cutoff', 22 / 24 + .2)
    drag(page, grip(trail, 'end'), .4)
    assert near('end', 22 / 24 + .2) and near('cutoff', 22 / 24 + .2)
    page.click('#undoBtn')
    right_click(page, grip(trail, 'move'))
    menu('移除硬截断').click()
    expect(page.locator('#fx-cutoff-0')).to_have_count(0)

    trail_id = trail.get_attribute('data-fx-window-lane')
    page.locator(f'[data-bone="{trail_id}"] .tree-name').click(button='right')
    menu('锁定节点').click()
    expect(grip(trail, 'move')).to_have_attribute('aria-disabled', 'true')
    drag(page, grip(trail, 'move'), .2)
    assert near('start', 10 / 24) and near('end', 22 / 24)
    right_click(page, grip(trail, 'move'))
    expect(menu('删除此时段')).to_be_disabled()
    page.keyboard.press('Escape')
    page.locator(f'[data-bone="{trail_id}"] .tree-name').click(button='right')
    menu('解锁节点').click()

    trail.scroll_into_view_if_needed()
    trail.click(button='right', position={'x': trail.bounding_box()['width'] * .66, 'y': 10})
    menu('在此添加拖尾采样时段').click()
    expect(block(trail, 1)).to_be_attached()
    grip(trail, 'move', 1).click(button='right')
    menu('删除此时段').click()
    expect(block(trail, 1)).to_have_count(0)
    page.click('#undoBtn')
    expect(block(trail, 1)).to_be_attached()

    drag(page, grip(burst, 'move'), .18)
    assert near('start', 16 / 24) and near('end', 16 / 24)
    scene = INSPECTOR['saved_scene'](page)
    clip = next(item for item in scene['animations'] if item['id'] == 'slash')
    assert set(clip['effects'][burst.get_attribute('data-fx-window-lane')][0]) == {'start', 'end'}
    assert len(clip['effects'][trail_id]) == 2 and len(clip['tracks']['swing']) == 7
    page.reload(wait_until='networkidle')
    page.locator('[data-pm-open]').first.dblclick()
    page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    expect(block(trail, 1)).to_be_attached()
    assert '0.66667 s' in grip(burst, 'move').get_attribute('title')
    print('PASS Slash effect windows, snap, recording, cancel, undo/redo, cutoff, lock, add/remove and reload')


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(STATIC, directory=str(HERE.parent / 'dist'))) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(channel='msedge', headless=True)
        page = INSPECTOR['open_example'](browser, 'Slash', SimpleNamespace(url=f'http://127.0.0.1:{server.server_port}/'))
        try:
            check(page)
            assert not page.page_errors(), page.page_errors()
        finally:
            if page.page_errors():
                print(page.page_errors())
            browser.close()
            server.shutdown()

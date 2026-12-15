"""Exercise Trail2D Inspector editing in the actual slash example."""
from functools import partial
from http.server import ThreadingHTTPServer
from math import isclose
from pathlib import Path
from runpy import run_path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

here = Path(__file__).resolve().parent
static = run_path(str(here / 'check-local-frames.py'))['Static']
inspector = run_path(str(here / 'check-inspector.py'))


def enter(page, selector, value, key='Enter'):
    control = page.locator(selector)
    control.click()
    control.press('Control+a')
    control.press_sequentially(str(value))
    control.press(key)
    expect(control).to_have_value(str(value))


def check(page):
    page.click('#dockTab-inspector')
    expect(page.locator('#logicalNodeName')).to_have_value('刀光 · 琥珀光晕')
    expect(page.locator('#statusMiddle')).to_contain_text('弦月 · 斩击')
    expect(page.locator('#fxLive')).to_contain_text('轨迹已生成')
    before_scene = inspector['saved_scene'](page)
    original = next(node for node in before_scene['bones'] if node['name'] == '刀光 · 琥珀光晕')
    page.click('#autoKeyBtn')
    expect(page.locator('#autoKeyBtn')).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('.fx-panel .dcc-help,.fx-panel .fx-note')).to_have_count(0)
    expect(page.locator('#fx-param-life')).to_have_attribute('title', '修改节点基础值，所有动作共用。光带停止采样后可按此时长逐渐消散。')
    before = page.locator('#stageCanvas').evaluate('(el) => el.toDataURL()')
    enter(page, '#fx-param-life', .345, 'Control+s')
    expect(page.locator('#saveState')).to_have_text('已保存到项目')
    page.wait_for_function("(before) => stageCanvas.toDataURL() !== before", arg=before)
    enter(page, '#fx-param-samples', 24, 'Tab')
    label = 'label.field:has(#fx-param-samples) > span'
    inspector['drag'](page, label, 16, cancel=True)
    expect(page.locator('#fx-param-samples')).to_have_value('24')
    inspector['drag'](page, label, 16)
    expect(page.locator('#fx-param-samples')).to_have_value('28')
    page.click('#undoBtn')
    expect(page.locator('#fx-param-samples')).to_have_value('24')
    page.click('#redoBtn')
    expect(page.locator('#fx-param-samples')).to_have_value('28')
    print('PASS Trail2D base fields, Ctrl+S, preview, drag, cancel and history during recording')

    page.click('[data-fx-section=appearance] > summary')
    expect(page.locator('#fx-param-width')).to_have_attribute('data-fx-record', 'trail.width')
    enter(page, '#fx-param-width', 76.5)
    inspector['drag'](page, 'label.field:has(#fx-param-width) > span', 16)
    expect(page.locator('#fx-param-width')).to_have_value('80.5')
    page.click('#undoBtn')
    expect(page.locator('#fx-param-width')).to_have_value('76.5')
    page.click('#redoBtn')
    expect(page.locator('#fx-param-width')).to_have_value('80.5')
    scene = inspector['saved_scene'](page)
    node = next(node for node in scene['bones'] if node['name'] == '刀光 · 琥珀光晕')
    assert node['trail']['life'] == .345 and node['trail']['samples'] == 28, node['trail']
    assert node['trail']['width'] == original['trail']['width'], node['trail']
    slash = next(clip for clip in scene['animations'] if clip['id'] == 'slash')
    assert slash['propertyTracks'][node['id']] == {'trail.width': [{'time': .52, 'value': 80.5}]}, slash['propertyTracks']
    print('PASS animated field records only the current frame and keeps its base value')

    lane = page.locator(f'[data-fx-window-lane="{node["id"]}"]')
    expect(page.locator('.fx-schedule-heading')).to_contain_text('拖尾采样时段')
    enter(page, '#fx-start-0', .42)
    position = float(lane.locator('[data-fx-window="0"]').evaluate("(el) => parseFloat(el.style.getPropertyValue('--fx-start'))"))
    assert isclose(position, .42 / slash['duration'] * 100), position
    enter(page, '#fx-end-0', .57)
    page.click('#fxAddWindow')
    expect(page.locator('.fx-window')).to_have_count(2)
    expect(lane.locator('[data-fx-window]')).to_have_count(2)
    page.locator('[data-fx-remove="1"]').click()
    expect(page.locator('.fx-window')).to_have_count(1)
    expect(lane.locator('[data-fx-window]')).to_have_count(1)
    page.click('#undoBtn')
    expect(page.locator('.fx-window')).to_have_count(2)
    expect(lane.locator('[data-fx-window]')).to_have_count(2)
    inspector['drag'](page, 'label.field:has(#fx-start-0) > span', 56)
    expect(page.locator('#fx-start-0')).to_have_value('0.52')
    expect(page.locator('#fx-start-1')).to_have_value('0.56')
    expect(page.locator('#fx-end-1')).to_have_value('0.57')
    for i, start in enumerate((.52, .56)):
        position = float(lane.locator(f'[data-fx-window="{i}"]').evaluate("(el) => parseFloat(el.style.getPropertyValue('--fx-start'))"))
        assert isclose(position, start / slash['duration'] * 100), position
    expect(page.locator('#toastRegion .error')).to_have_count(0)
    print('PASS time fields, add/delete/undo and timeline synchronization')
    page.locator('.tree-name').filter(has_text='飞散星屑').first.click()
    page.locator('[data-fx-section="atlas"]:not([open]) summary').first.click()
    curve = page.locator('.fx-life-curve').first
    curve.scroll_into_view_if_needed()
    box = curve.bounding_box()
    field = page.locator('[data-life="sizeCurve"]')
    original = field.input_value()
    for cancel in (True, False):
        page.mouse.move(box['x']+box['width']/2, box['y']+4)
        page.mouse.down()
        page.mouse.move(box['x']+box['width']/2, box['y']+49)
        if cancel:
            page.keyboard.press('Escape')
        page.mouse.up()
        if cancel:
            expect(field).to_have_value(original)
    expect(field).not_to_have_value(original)
    page.click('#undoBtn')
    expect(field).to_have_value(original)
    print('PASS lifetime curve drag, cancel, commit and undo')


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(static, directory=str(here.parent / 'dist'))) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(channel='msedge')
        page = browser.new_page(viewport={'width': 1440, 'height': 900}, service_workers='block')
        page.set_default_timeout(8000)
        try:
            page.goto(f'http://127.0.0.1:{server.server_port}/', wait_until='networkidle')
            page.click('#pmExamples')
            page.click('#pmOpenSlash')
            page.click('#pmCreateConfirm')
            page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready', timeout=10000)
            check(page)
            assert not page.page_errors(), page.page_errors()
        except Exception:
            print(page.locator('#toastRegion').inner_text(), page.locator('#projectStartupScreen').inner_text()[-1200:])
            raise
        finally:
            if page.page_errors():
                print(page.page_errors())
            browser.close()
            server.shutdown()

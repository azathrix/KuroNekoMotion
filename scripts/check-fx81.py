"""Headless workflow test for procedural FX, using an isolated browser profile."""
from pathlib import Path
from runpy import run_path
from functools import partial
from http.server import ThreadingHTTPServer
from threading import Thread
from types import SimpleNamespace
from playwright.sync_api import sync_playwright, expect

here = Path(__file__).resolve().parent
static = run_path(str(here/'check-local-frames.py'))['Static']
demo = run_path(str(here/'check-inspector.py'))['open_example']


def command(p, group, label):
    p.locator('#appMenuBar').get_by_role('menuitem', name=group, exact=True).click()
    p.get_by_role('menuitem', name=label, exact=True).click()


def change(p, selector, value):
    p.fill(selector, str(value))
    p.press(selector, 'Enter')


def check(p):
    command(p, '节点', '添加月牙弧面')
    p.click('#dockTab-inspector')
    expect(p.locator('#arc-radius')).to_be_visible()
    old = p.input_value('#arc-angle')
    change(p, '#arc-angle', 212)
    expect(p.locator('#arc-angle')).to_have_value('212')
    p.click('#undoBtn')
    expect(p.locator('#arc-angle')).to_have_value(old)
    p.click('#redoBtn')
    expect(p.locator('#arc-angle')).to_have_value('212')
    p.click('#saveBtn')
    expect(p.locator('#saveState')).to_have_text('已保存到项目')
    p.reload(wait_until='networkidle')
    p.locator('[data-pm-open]').first.dblclick()
    p.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    p.fill('#layerSearch', '月牙弧面')
    p.locator('.tree-name').filter(has_text='月牙弧面').first.click()
    p.click('#dockTab-inspector')
    expect(p.locator('#arc-angle')).to_have_value('212')
    change(p, '#arc-bias', -.6)
    expect(p.locator('#arc-bias')).to_have_value('-0.6')
    box = p.locator('#arc-handles')
    box.scroll_into_view_if_needed()
    r = box.bounding_box()
    x, y = r['x']+r['width']/2, r['y']+r['height']/2
    for cancel in [True, False]:
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x+18, y, steps=4)
        if cancel:
            p.keyboard.press('Escape')
        p.mouse.up()
        assert (float(p.input_value('#arc-cx')) == 0) == cancel
    p.click('#undoBtn')
    assert float(p.input_value('#arc-cx')) == 0
    p.select_option('#arc-view', 'wire')
    p.select_option('#arc-view', 'uv')
    change(p, '#arc-tile', 45)
    p.check('#arc-reverse')
    expect(p.locator('#arc-view')).to_have_value('uv')
    p.select_option('#arc-view', '')
    p.click('[data-fxm-add]')
    p.fill('#fxm-name', '绯金')
    p.press('#fxm-name', 'Enter')
    expect(p.locator('[data-fxm-ref] option:checked')).to_have_text('绯金')
    change(p, '#fxm-alpha', .35)
    p.select_option('[data-fxm-mode]', 'shared')
    expect(p.locator('#fxm-alpha')).to_have_value('1')
    p.select_option('[data-fxm-mode]', 'instance')
    expect(p.locator('#fxm-alpha')).to_have_value('0.35')
    p.click('[data-fxm-reset]')
    expect(p.locator('#fxm-alpha')).to_have_value('1')
    p.locator('.fxm-group').filter(has_text='主纹理').first.evaluate('(el)=>el.open=true')
    change(p, '#fxm-mainSpeedX', -0.33)
    expect(p.locator('#fxm-mainSpeedX')).to_have_value('-0.33')
    p.locator('.fxm-group').filter(has_text='颜色').first.evaluate('(el)=>el.open=true')
    change(p, '#fxm-intensity', 1.15)
    expect(p.locator('#fxm-intensity')).to_have_value('1.15')
    p.locator('.fxm-group').filter(has_text='遮罩').first.evaluate('(el)=>el.open=true')
    change(p, '#fxm-maskStrength', 0.63)
    expect(p.locator('#fxm-maskStrength')).to_have_value('0.63')
    p.locator('.fxm-group').filter(has_text='溶解').first.evaluate('(el)=>el.open=true')
    change(p, '#fxm-progress', 0.45)
    expect(p.locator('#fxm-progress')).to_have_value('0.45')
    p.locator('.fxm-group').filter(has_text='扭曲').first.evaluate('(el)=>el.open=true')
    change(p, '#fxm-distort', 0.2)
    expect(p.locator('#fxm-distort')).to_have_value('0.2')
    p.click('#autoKeyBtn')
    change(p, '#fxm-alpha', .51)
    expect(p.locator('[data-fx-track]')).to_have_value('alpha')
    p.select_option('[data-fx-ease]', 'bezier')
    expect(p.locator('[data-fx-curve]')).to_be_visible()
    p.click('[data-key-remove]')
    expect(p.locator('[data-key-remove]')).to_be_disabled()
    p.click('#undoBtn')
    expect(p.locator('[data-fx-ease]')).to_have_value('bezier')
    p.click('#autoKeyBtn')
    p.click('[data-fx-solo]')
    expect(p.locator('[data-fx-solo]')).to_have_attribute('aria-pressed', 'true')
    p.keyboard.press('Escape')
    expect(p.locator('[data-fx-solo]')).to_have_attribute('aria-pressed', 'false')
    command(p, '工具', '角色与特效联合预览…')
    p.wait_for_selector('.fx-stage [data-role=characterClip] option', state='attached')
    p.wait_for_selector('.fx-stage [data-role=effectClip] option', state='attached')
    p.fill('[data-role=offset]', '-4')
    p.press('[data-role=offset]', 'Tab')
    p.click('[data-role=play]')
    p.click('[data-role=play]')
    p.select_option('[data-role=mode]', 'follow')
    p.select_option('[data-role=mode]', 'locked')
    p.select_option('[data-role=mode]', 'detach')
    for op in ['start', 'contact', 'stop', 'clear']:
        p.click('[data-role='+op+']')
    p.select_option('[data-role=speed]', '0.5')
    p.click('[data-role=frame]')
    p.click('[data-role=back]')
    p.click('#closeDialogBtn')
    expect(p.locator('.fx-stage')).to_have_count(0)
    command(p, '文件', '新建特效样例…')
    p.select_option('#fxSamplePalette', 'azure')
    p.press('#fxSamplePalette', 'Tab')
    p.locator('[form=fxSampleForm]').click()
    expect(p.locator('#fileName')).to_contain_text('流光')
    expect(p.locator('#arc-angle')).to_have_value('119')
    command(p, '工具', '角色与特效联合预览…')
    expect(p.locator('[data-role=effectClip]')).to_have_value('sweep')
    p.select_option('[data-role=scenario]', 'combo8')
    p.click('[data-role=simulate]')
    p.locator('[data-role=seek]').evaluate("(el)=>{el.value=el.max;el.dispatchEvent(new Event('input'))}")
    expect(p.locator('[data-role=status]')).to_contain_text('接触 8 / 8 · 峰值 4 · 回收 8')
    p.click('#closeDialogBtn')
    print('PASS editable sweep sample')
    command(p, '文件', '新建特效样例…')
    p.select_option('#fxSampleName', 'heavy')
    p.locator('[form=fxSampleForm]').click()
    expect(p.locator('#fileName')).to_contain_text('沉月')
    expect(p.locator('#arc-angle')).to_have_value('100')
    command(p, '工具', '角色与特效联合预览…')
    expect(p.locator('[data-role=effectClip]')).to_have_value('heavy')
    p.click('[data-role=simulate]')
    expect(p.locator('[data-role=status]')).to_contain_text('独立动作可直接播放')
    p.click('#closeDialogBtn')
    print('PASS independent heavy sample')
    print('PASS independent stage, offset and pause')
    print('PASS key recording, curve, delete and undo')
    print('PASS instance, shared material and reset')
    print('PASS arc handles, cancel, asymmetric shape and undo')
    print('PASS stationary arc, editing, undo/redo and project reopen')


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(static, directory=str(here.parent/'dist'))) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(channel='msedge')
        page = demo(browser, 'Properties', SimpleNamespace(url=f'http://127.0.0.1:{server.server_port}/'))
        try:
            check(page)
            assert not page.page_errors(), page.page_errors()
        finally:
            if page.page_errors():
                print(page.page_errors())
            browser.close()
            server.shutdown()

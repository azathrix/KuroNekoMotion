"""Field-local FX resources through real Inspector and project browser gestures."""
import os
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from runpy import run_path
from threading import Thread
from types import SimpleNamespace
from playwright.sync_api import expect, sync_playwright

here = Path(__file__).resolve().parent
static = run_path(str(here / 'check-local-frames.py'))['Static']
inspector = run_path(str(here / 'check-inspector.py'))


def check(p):
    def shot(name):
        if os.environ.get('FX_SHOTS'):
            p.locator('#rightContent').screenshot(path=str(Path(os.environ['FX_SHOTS']) / (name+'.png')))

    def save_local(selector, name):
        p.click(selector,button='right')
        p.get_by_text('保存到资源库…',exact=True).click()
        p.fill('#fxm-name',name)
        p.press('#fxm-name','Enter')

    def reopen():
        inspector['saved_scene'](p)
        p.reload(wait_until='networkidle')
        p.locator('[data-pm-open]').first.dblclick()
        p.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
        p.locator('.tree-name').filter(has_text='琥珀光晕').first.click()
        p.click('#dockTab-inspector')

    p.click('#dockTab-inspector')
    p.locator('.tree-name').filter(has_text='琥珀光晕').first.click()
    expect(p.locator('.selected-heading [data-fx-solo]')).to_have_count(1)
    p.click('[data-fx-solo]')
    expect(p.locator('[data-fx-solo]')).to_have_attribute('aria-pressed','true')
    p.keyboard.press('Escape')
    expect(p.locator('[data-fx-solo]')).to_have_attribute('aria-pressed','false')
    shot('empty')
    ref='[data-fxm-ref]'
    box=p.locator('[data-resource-kind=material]')
    assert abs(box.locator('.fx-ref-add').bounding_box()['y']-p.locator(ref).bounding_box()['y']) < 2
    p.click('[data-fxm-add]')
    expect(box).to_have_attribute('data-embedded','true')
    mat=p.locator('[data-pu-item^="material:"]')
    expect(mat).to_have_count(0)
    p.fill('#fxm-alpha','0.62')
    p.press('#fxm-alpha','Enter')
    key=p.input_value(ref)
    reopen()
    expect(p.locator(ref)).to_have_value(key)
    expect(p.locator('#fxm-alpha')).to_have_value('0.62')
    expect(mat).to_have_count(0)
    shot('local')
    browse=box.locator('.resource-browse')
    assert browse.bounding_box()['x'] < p.locator(ref).bounding_box()['x']
    browse.click()
    dialog=p.locator('.resource-picker')
    expect(dialog).to_have_attribute('data-kind','material')
    expect(dialog.locator('[role=option]')).to_have_count(0)
    expect(dialog.locator('.primary')).to_be_disabled()
    p.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    expect(p.locator(ref)).to_have_value(key)
    save_local(ref,'琥珀 · 共享')
    expect(mat).to_have_count(1)
    expect(p.locator(ref)).to_have_value(key)
    p.click('#undoBtn')
    expect(box).to_have_attribute('data-embedded','true')
    expect(mat).to_have_count(0)
    p.click('#redoBtn')
    expect(mat).to_have_count(1)
    p.locator('.tree-name').filter(has_text='明亮刃线').first.click()
    p.locator(ref).scroll_into_view_if_needed()
    browse.click()
    search=dialog.locator('input')
    expect(search).to_be_focused()
    search.fill('不存在')
    expect(dialog.locator('[role=option]')).to_have_count(0)
    search.fill('琥珀')
    expect(dialog.locator('[role=option]')).to_have_count(1)
    if os.environ.get('FX_SHOTS'):
        p.screenshot(path=str(Path(os.environ['FX_SHOTS'])/'picker.png'))
    search.press('Enter')
    expect(p.locator(ref)).to_have_value(key)
    p.click('#undoBtn')
    expect(p.locator(ref)).to_have_value('')
    mat.drag_to(p.locator(ref))
    expect(p.locator(ref)).to_have_value(key)
    expect(p.locator('#fxm-alpha')).to_have_value('0.62')
    p.click('#autoKeyBtn')
    p.select_option('#fxm-blend','add')
    expect(p.locator('#fxm-blend')).to_have_value('add')
    p.locator('.fxm-group').filter(has_text='遮罩').first.evaluate('(el)=>el.open=true')
    texture='#fxm-maskTexture'
    with p.expect_file_chooser() as picker:
        p.locator('[data-resource-kind=texture]').filter(has=p.locator(texture)).locator('.fx-ref-add').click()
    picker.value.set_files(str(here.parent/'dist/assets/layered/atlas_normal.png'))
    expect(p.locator(texture+' option:checked')).to_contain_text('内嵌')
    expect(p.locator('[data-pu-item^="texture:"]').filter(has_text='atlas_normal.png')).to_have_count(0)
    save_local(texture,'琥珀遮罩')
    expect(p.locator('[data-pu-item^="texture:"]').filter(has_text='琥珀遮罩')).to_have_count(1)
    shot('shared')
    for field in ['#fx-param-texture','#fxm-mainTexture','#fxm-maskTexture','#fxm-noiseTexture']:
        expect(p.locator('.fx-resource-field').filter(has=p.locator(field)).locator('.resource-browse')).to_have_count(1)
    p.locator('.fx-resource-field').filter(has=p.locator(texture)).locator('.resource-browse').click()
    expect(dialog).to_have_attribute('data-kind','texture')
    expect(dialog.get_by_text('琥珀 · 共享',exact=True)).to_have_count(0)
    expect(dialog.locator('[aria-selected=true]')).to_contain_text('琥珀遮罩')
    if os.environ.get('FX_SHOTS'):
        p.screenshot(path=str(Path(os.environ['FX_SHOTS'])/'textures.png'))
    dialog.locator('.secondary').click()
    expect(p.locator(texture+' option:checked')).to_have_text('琥珀遮罩')
    p.locator('.fx-resource-field').filter(has=p.locator(texture)).locator('.resource-browse').click()
    dialog.get_by_text('刀光 · 锐缘',exact=True).click()
    dialog.locator('.primary').click()
    expect(p.locator(texture+' option:checked')).to_have_text('刀光 · 锐缘')
    p.click('#undoBtn')
    expect(p.locator(texture+' option:checked')).to_have_text('琥珀遮罩')
    reopen()
    expect(p.locator(ref)).to_have_value(key)
    expect(mat).to_have_count(1)
    p.locator('.tree-name').filter(has_text='明亮刃线').first.click()
    expect(p.locator('#fxm-blend')).to_have_value('add')
    expect(p.locator(texture+' option:checked')).to_have_text('琥珀遮罩')
    p.click('#sceneCheckBtn')
    p.locator('.scene-bg .resource-browse').click()
    dialog.get_by_text('琥珀遮罩',exact=True).dblclick()
    expect(p.locator('#scene-background option:checked')).to_have_text('琥珀遮罩')
    p.click('#scene-back')
    print('PASS resource filtering, choose/cancel, publication, undo, drag, recording, background and reload')


if __name__=='__main__':
    with ThreadingHTTPServer(('127.0.0.1',0),partial(static,directory=str(here.parent/'dist'))) as srv, sync_playwright() as pw:
        Thread(target=srv.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='msedge',headless=True)
        page=inspector['open_example'](browser,'Slash',SimpleNamespace(url=f'http://127.0.0.1:{srv.server_port}/'))
        try:
            check(page)
            assert not page.page_errors(),page.page_errors()
        finally:
            if page.page_errors():
                print(page.page_errors())
            browser.close()
            srv.shutdown()

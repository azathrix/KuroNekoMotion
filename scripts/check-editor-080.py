"""Headless inspector checks on isolated demo projects."""
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from runpy import run_path
from threading import Thread
from types import SimpleNamespace
from playwright.sync_api import sync_playwright

here=Path(__file__).resolve().parent
static=run_path(str(here/'check-local-frames.py'))['Static']
demo=run_path(str(here/'check-inspector.py'))['open_example']


def visibility(p):
    def select(node):
        p.click(f'[data-bone="{node}"] .tree-name')
    p.fill('#layerSearch','月光倒影')
    select('pool')
    eye=p.locator('.selected-heading #nodeHidden')
    assert eye.count()==1 and p.locator('.node-base').count()==0
    eye.check()
    tree=p.locator('[data-visible="pool"]')
    assert tree.get_attribute('aria-pressed')=='true'
    tree.click()
    assert not eye.is_checked()
    p.click('#undoBtn')
    assert eye.is_checked()
    p.click('#redoBtn')
    select('garden')
    eye.check()
    select('pool')
    assert not eye.is_checked() and '父节点已隐藏' in p.inner_text('#rightContent')
    p.click('#autoKeyBtn')
    assert p.is_disabled('#imageKeyX')
    label=p.locator('#imageKeyX').locator('xpath=ancestor::label[1]/span[1]')
    label.scroll_into_view_if_needed()
    rect=label.bounding_box()
    p.mouse.click(rect['x']+5,rect['y']+5,button='right')
    assert p.locator('.context-menu').get_by_role('menuitem').all_text_contents()==['复制数值']
    p.keyboard.press('Escape')
    p.click('#autoKeyBtn')
    select('garden')
    eye.uncheck()
    select('pool')
    assert '父节点已隐藏' not in p.inner_text('#rightContent')
    print('PASS visibility, tree sync, history and inherited state')


def action(p,field,command):
    p.locator('#'+field).locator('xpath=ancestor::label[1]/span[1]').click(button='right')
    p.get_by_role('menuitem',name=command,exact=True).click()


def values(browser,args):
    p=demo(browser,'Demo',args)
    p.fill('#layerSearch','月光倒影')
    p.click('[data-bone=pool] .tree-name')
    w=float(p.input_value('#imageKeyWidth'))
    h=float(p.input_value('#imageKeyHeight'))
    assert w!=h
    action(p,'imageKeyWidth','复制数值')
    action(p,'imageKeyHeight','粘贴数值')
    assert float(p.input_value('#imageKeyHeight'))==w
    p.click('#undoBtn')
    assert float(p.input_value('#imageKeyHeight'))==h
    action(p,'imageKeyWidth','复制图片尺寸')
    p.fill('#layerSearch','风 3')
    p.click('[data-bone=silk2] .tree-name')
    old=[p.input_value('#imageKey'+k) for k in ['Width','Height']]
    action(p,'imageKeyWidth','粘贴图片尺寸')
    assert [float(p.input_value('#imageKey'+k)) for k in ['Width','Height']]==[w,h]
    p.click('#undoBtn')
    assert [p.input_value('#imageKey'+k) for k in ['Width','Height']]==old
    p.fill('#layerSearch','月光倒影')
    p.click('[data-bone=pool] .tree-name')
    p.fill('#imageKeyX','-9')
    p.press('#imageKeyX','Enter')
    action(p,'imageKeyX','重置基础值')
    assert float(p.input_value('#imageKeyX'))==-w/2
    p.click('#undoBtn')
    assert float(p.input_value('#imageKeyX'))==-9
    p.click('#autoKeyBtn')
    action(p,'imageKeyWidth','记录当前图片帧')
    action(p,'nodeSceneOpacity','重置当前键')
    assert float(p.input_value('#nodeSceneOpacity'))==100
    assert p.locator('[data-image-key]').count()>0
    assert not p.page_errors(),p.page_errors()
    p.close()
    p=demo(browser,'Properties',args)
    p.locator('.tree-name').filter(has_text='脉冲 · 发射速率').click()
    p.click('#dockTab-inspector')
    action(p,'fx-param-rate','复制数值')
    p.click('#autoKeyBtn')
    action(p,'fx-param-rate','粘贴数值')
    assert float(p.input_value('#fx-param-rate'))==25
    p.click('#undoBtn')
    assert float(p.input_value('#fx-param-rate'))==150
    action(p,'fx-param-rate','重置当前键')
    assert float(p.input_value('#fx-param-rate'))==25
    p.click('#autoKeyBtn')
    action(p,'fx-param-rate','重置基础值')
    assert float(p.input_value('#fx-param-rate'))==30
    assert not p.page_errors(),p.page_errors()
    p.close()
    print('PASS image and particle property menus, writes and undo')


if __name__=='__main__':
    with ThreadingHTTPServer(('127.0.0.1',0),partial(static,directory=str(here.parent/'dist'))) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='msedge')
        args=SimpleNamespace(url=f'http://127.0.0.1:{server.server_port}/')
        try:
            page=demo(browser,'Demo',args)
            visibility(page)
            values(browser,args)
            assert not page.page_errors(),page.page_errors()
        finally:
            browser.close()
            server.shutdown()

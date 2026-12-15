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
    select('garden')
    eye.uncheck()
    select('pool')
    assert '父节点已隐藏' not in p.inner_text('#rightContent')
    print('PASS visibility, tree sync, history and inherited state')


if __name__=='__main__':
    with ThreadingHTTPServer(('127.0.0.1',0),partial(static,directory=str(here.parent/'dist'))) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='msedge')
        args=SimpleNamespace(url=f'http://127.0.0.1:{server.server_port}/')
        try:
            page=demo(browser,'Demo',args)
            visibility(page)
            assert not page.page_errors(),page.page_errors()
        finally:
            browser.close()
            server.shutdown()

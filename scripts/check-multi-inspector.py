"""Verify shared Inspector fields using a two-image project in Edge."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright


class Static(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def reopen(page):
    page.reload(wait_until='networkidle')
    page.locator('[data-pm-open]').first.dblclick()
    page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')


def seed(page):
    page.evaluate('''async()=>{
      const {newPreset,addNode,addEmptyImageNode}=await import('./asset-model.js');
      const {createProject}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const image=document.createElement('canvas'); image.width=image.height=1;
      const scene=newPreset('generic','多选检查器',512,512,null,{rootKind:'group',rootOrigin:{x:0,y:0}});
      addEmptyImageNode(scene,'root','左图','left',40,80,image.toDataURL());
      addEmptyImageNode(scene,'root','右图','right',110,80,image.toDataURL());
      addNode(scene,'node','root','逻辑节点','logic',0,0);
      await saveProjectWorkspace(createProject(scene));
    }''')
    reopen(page)


def tree(page, node, more=False):
    page.locator(f'[data-bone="{node}"] .tree-name').click(modifiers=['Control'] if more else [])


def pair(page):
    tree(page, 'left')
    tree(page, 'right', more=True)


def check(page):
    seed(page)
    pair(page)
    x = page.locator('#multiNode_x')
    assert x.get_attribute('placeholder') == '混合值' and x.input_value() == ''
    assert page.input_value('#multiNode_y') == '80'
    tree(page, 'logic', more=True)
    assert x.count() == 0
    assert page.get_by_text('所选节点没有共同的变换属性。').is_visible()
    print('PASS two Sprite2D nodes, mixed X, shared Y, and no transform after adding Node')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--channel', default='msedge')
    parser.add_argument('--dist', type=Path, default=Path(__file__).resolve().parents[1] / 'dist')
    args = parser.parse_args()
    handler = partial(Static, directory=str(args.dist.resolve()))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as playwright:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = playwright.chromium.launch(channel=args.channel or None)
        page = browser.new_page(viewport={'width': 1440, 'height': 900}, service_workers='block')
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(f'http://127.0.0.1:{server.server_port}/', wait_until='networkidle')
        try:
            check(page)
            assert not errors, errors
        finally:
            if errors:
                print(errors)
            browser.close()
            server.shutdown()

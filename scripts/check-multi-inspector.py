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
      addEmptyImageNode(scene,'root','锁定图','locked',200,80,image.toDataURL()).locked=true;
      scene.animations[0].tracks={left:[{time:.5,x:5,y:6,channels:['x','y']}],right:[{time:.5,x:9,y:12,channels:['x','y']}]};
      await saveProjectWorkspace(createProject(scene));
    }''')
    reopen(page)


def tree(page, node, more=False):
    page.locator(f'[data-bone="{node}"] .tree-name').click(modifiers=['Control'] if more else [])


def pair(page):
    tree(page, 'left')
    tree(page, 'right', more=True)


def check_common(page):
    pair(page)
    x = page.locator('#multiNode_x')
    assert x.get_attribute('placeholder') == '混合值' and x.input_value() == ''
    assert page.input_value('#multiNode_y') == '80'
    tree(page, 'logic', more=True)
    assert x.count() == 0
    assert page.get_by_text('所选节点没有共同的变换属性。').is_visible()
    print('PASS two Sprite2D nodes, mixed X, shared Y, and no transform after adding Node')


def read_saved(page):
    page.click('#saveBtn')
    page.wait_for_function("saveState.textContent==='已保存到项目'")
    return page.evaluate('''async()=>{
      const {loadProjectWorkspace}=await import('./project-store.js');
      const {getNodeLocalTransform}=await import('./node-transform.js');
      const workspace=await loadProjectWorkspace();
      const scene=workspace.assets[workspace.documents[workspace.activeDocumentId].assetId].scene;
      return {local:['left','right'].map(id=>getNodeLocalTransform(scene,id)),clip:scene.animations[0]};
    }''')


def check_setup(page):
    pair(page)
    before = read_saved(page)
    page.fill('#multiNode_x', '117')
    page.press('#multiNode_x', 'Escape')
    assert page.input_value('#multiNode_x') == ''
    page.fill('#multiNode_x', '145')
    page.press('#multiNode_x', 'Enter')
    after = read_saved(page)
    assert after['local'] == [{**transform, 'x': 145} for transform in before['local']]
    assert after['clip'] == before['clip']
    page.click('#undoBtn')
    assert read_saved(page) == before
    page.click('#redoBtn')
    assert read_saved(page) == after

    tree(page, 'locked', more=True)
    assert page.locator('#multiNode_x').is_disabled()
    assert '锁定图' in page.inner_text('[data-multi-blocked]')
    assert read_saved(page) == after
    print('PASS setup X, Escape, whole-batch undo/redo, original Y/rotation/keys, selected lock')


def check(page):
    seed(page)
    check_common(page)
    check_setup(page)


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

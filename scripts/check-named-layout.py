"""Verify named layouts, Inspector preview sizing, and document state in Edge."""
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


def choose_layout_command(page, label):
    page.locator('#appMenuBar').get_by_role('menuitem', name='窗口', exact=True).click()
    page.get_by_role('menuitem', name='工作区布局', exact=True).click()
    page.locator('.context-submenu').get_by_text(label, exact=True).click()


def save_layout(page, name):
    choose_layout_command(page, '保存当前布局…')
    page.fill('#workspaceLayoutName', name)
    page.press('#workspaceLayoutName', 'Enter')
    page.wait_for_selector('#workspaceLayoutForm', state='detached')


def layout(page):
    return page.evaluate('app.workspaceController.getLayout()')


def preview_height(page):
    return int(page.get_attribute('.image-preview-resize', 'aria-valuenow'))


def editor_state(page):
    return page.evaluate('''()=>({
      tabs:[...documentTabs.querySelectorAll('[role=tab]')].map(tab=>[tab.textContent,tab.getAttribute('aria-selected')]),
      scene:fileName.textContent,clip:actionSelect.value,time:timeDisplay.textContent,
      nodes:[...document.querySelectorAll('#treeList [aria-selected=true]')].map(row=>row.dataset.bone),
      key:keyStats.textContent,undo:undoBtn.disabled,redo:redoBtn.disabled,save:saveState.textContent
    })''')


def check(page):
    sprite = page.evaluate('''async()=>{
      const {createProject,addPreset,activateDocument}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const {newPreset,addImageNode}=await import('./asset-model.js');
      const {defaultWorkspace}=await import('./workspace-layout.js');
      const scene=newPreset('generic','工作区验收',512,512,null,{rootKind:'group'});
      const texture=document.createElement('canvas');texture.width=128;texture.height=96;
      const ctx=texture.getContext('2d');ctx.fillStyle='#e09453';ctx.fillRect(0,0,128,96);
      const sprite=addImageNode(scene,'root',{src:texture.toDataURL(),name:'预览图片',width:128,height:96},32,24);
      const clip=scene.animations[0];clip.duration=2;
      clip.tracks[sprite.id]=[{time:.7,x:32,y:24,rotation:0,sx:1,sy:1,opacity:1}];
      const first=createProject(scene);
      const second=newPreset('generic','第二个标签',512,512,null,{rootKind:'group'});
      await saveProjectWorkspace(activateDocument(addPreset(first,second),first.activeDocumentId));
      const older=defaultWorkspace();older.sizes.right=317;
      localStorage.setItem('atelier-motion.workspace.2',JSON.stringify(older));
      return sprite.id;
    }''')
    reopen(page)
    assert layout(page)['sizes']['right'] == 317
    assert page.locator('#documentTabs [role=tab]').count() == 2
    sprite_row = page.locator(f'[data-bone="{sprite}"] .tree-name')
    sprite_row.click()
    page.wait_for_selector('.image-preview canvas', state='visible')
    page.click('#dockTab-resources', button='right')
    page.get_by_role('menuitem', name='停靠到左侧', exact=True).click()
    page.click('#dockTab-hierarchy')
    for _ in range(3):
        page.press('.image-preview-resize', 'ArrowUp')
    animation_height = preview_height(page)
    animation_layout = layout(page)
    save_layout(page, '动画')

    page.click('#dockTab-inspector', button='right')
    page.get_by_role('menuitem', name='设为浮动窗口', exact=True).click()
    page.press('#floatingTitle-inspector', 'Shift+ArrowRight')
    page.press('#floatingPanel-inspector [data-float-edge="se"]', 'Shift+ArrowLeft')
    for _ in range(5):
        page.press('.image-preview-resize', 'ArrowDown')
    mesh_height = preview_height(page)
    assert mesh_height < animation_height
    mesh_layout = layout(page)
    save_layout(page, '网格')
    choose_layout_command(page, '保存当前布局…')
    page.fill('#workspaceLayoutName', '动画')
    page.press('#workspaceLayoutName', 'Enter')
    assert '已存在' in page.inner_text('#workspaceLayoutError')
    page.click('#workspaceLayoutCancel')

    choose_layout_command(page, '动画')
    assert layout(page) == animation_layout and preview_height(page) == animation_height
    field = page.locator('#logicalNodeName')
    field.focus()
    page.evaluate("app.workspaceController.applyNamedLayout('网格')")
    assert page.evaluate('document.activeElement.id') == 'logicalNodeName'
    assert layout(page) == mesh_layout and preview_height(page) == mesh_height
    preview = page.locator('.image-preview-resize')
    box = preview.bounding_box()
    x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x, y - 58, steps=5)
    assert preview_height(page) != mesh_height
    page.evaluate("app.workspaceController.applyNamedLayout('动画')")
    page.mouse.up()
    assert preview_height(page) == animation_height

    page.check('#nodeHidden')
    page.uncheck('#nodeHidden')
    page.click('#undoBtn')
    assert page.is_checked('#nodeHidden')
    page.locator(f'[data-bid="{sprite}"] [data-ki="0"]').click()
    before = editor_state(page)
    assert '1 键' in before['key'] and before['nodes'] == [sprite] and not (before['undo'] or before['redo']), before
    choose_layout_command(page, '网格')
    assert editor_state(page) == before
    choose_layout_command(page, '动画')
    assert editor_state(page) == before
    page.click('#redoBtn')
    assert not page.is_checked('#nodeHidden')
    page.click('#undoBtn')
    assert page.is_checked('#nodeHidden')
    page.click('#redoBtn')
    page.click('#saveBtn')
    page.wait_for_function("saveState.textContent==='已保存到项目'")

    reopen(page)
    sprite_row.click()
    choose_layout_command(page, '网格')
    assert layout(page) == mesh_layout and preview_height(page) == mesh_height
    page.set_viewport_size({'width': 1024, 'height': 680})
    choose_layout_command(page, '动画')
    assert preview_height(page) == animation_height
    choose_layout_command(page, '网格')
    assert preview_height(page) == mesh_height
    editor = page.locator('.editor-grid').bounding_box()
    floating = page.locator('#floatingPanel-inspector').bounding_box()
    assert editor['x'] <= floating['x'] <= editor['x'] + editor['width'] - floating['width'] + 1
    assert editor['y'] <= floating['y'] <= editor['y'] + editor['height'] - floating['height'] + 1
    page.set_viewport_size({'width': 1440, 'height': 900})
    choose_layout_command(page, '网格')
    assert layout(page) == mesh_layout
    assert not page.page_errors(), page.page_errors()
    print('PASS named layouts, float placement, preview height, drag cancellation, focus, reload, and two-document history')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--channel', default='msedge')
    args = parser.parse_args()
    handler = partial(Static, directory=str(Path(__file__).resolve().parents[1] / 'dist'))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as playwright:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = playwright.chromium.launch(channel=args.channel or None)
        page = browser.new_page(viewport={'width': 1440, 'height': 900}, service_workers='block')
        page.set_default_timeout(8000)
        page.goto(f'http://127.0.0.1:{server.server_port}/', wait_until='networkidle')
        try:
            check(page)
        finally:
            browser.close()
            server.shutdown()

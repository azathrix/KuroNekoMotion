"""Verify hierarchy selection, canvas editing, locking and isolation in Edge."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


class Static(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def reopen(page):
    page.reload(wait_until='networkidle')
    page.locator('[data-pm-open]').first.dblclick()
    expect(page.locator('#app:not([inert]) #canvasWrap.is-ready')).to_be_visible()


def seed(page):
    nodes = page.evaluate('''async()=>{
      const {newPreset,addNode,addImageNode}=await import('./asset-model.js');
      const {createProject}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const scene=newPreset('generic','场景树和画布',512,300,null,{rootKind:'group',rootOrigin:{x:0,y:0}});
      function image(parent,name,color,x){
        const canvas=document.createElement('canvas');
        canvas.width=104; canvas.height=90;
        const ctx=canvas.getContext('2d');
        ctx.fillStyle=color;ctx.fillRect(0,0,canvas.width,canvas.height);
        return addImageNode(scene,parent,{src:canvas.toDataURL(),name,width:canvas.width,height:canvas.height},x,140).id;
      }
      const left=image('root','蓝色图片','#11a4f6',150);
      addNode(scene,'node','root','间隔容器','container');
      const right=image('container','粉色图片','#d626a9',360);
      scene.animations[0].tracks={[left]:[{time:.5,x:10,channels:['x']}],
        [right]:[{time:.5,rotation:12,channels:['rotation']}]};
      await saveProjectWorkspace(createProject(scene));
      return {left,right,layer:scene.layers[0].id};
    }''')
    reopen(page)
    return nodes


def row(page, node):
    return page.locator(f'#treeList [data-bone="{node}"]')


def select(page, node, modifier=None):
    row(page, node).locator('.tree-name').click(modifiers=[modifier] if modifier else [])


def pair(page, nodes):
    select(page, nodes['left'])
    select(page, nodes['right'], 'Control')


def selection(page, selected, primary):
    rows = page.locator('#treeList [data-bone][aria-selected=true]')
    expect(rows).to_have_count(len(selected))
    assert set(rows.evaluate_all('rows=>rows.map(row=>row.dataset.bone)')) == set(selected)
    expect(page.locator('#treeList .primary-selection')).to_have_attribute('data-bone', primary)
    if len(selected) > 1:
        expect(page.locator('#rightContent [data-batch-primary]')).to_have_attribute('data-batch-primary', primary)


def canvas_art(page):
    # Read the painted fixture rather than relying on zoom, device pixel ratio,
    # panel dimensions or a hard-coded screenshot coordinate.
    return page.locator('#stageCanvas').evaluate('''canvas=>{
      const {width,height}=canvas,r=canvas.getBoundingClientRect();
      const data=canvas.getContext('2d').getImageData(0,0,width,height).data;
      const tags={0x11a4f6:'left',0xd626a9:'right',0x292725:'gizmo',0x5b4631:'gizmo'};
      const found=Object.create(null);
      for(let i=0;i<data.length;i+=4){
        const name=tags[(data[i]<<16)|(data[i+1]<<8)|data[i+2]];
        if(!name)continue;
        const x=(i/4)%width,y=Math.floor(i/4/width);
        const bounds=found[name]??=[x,y,x,y,0];
        bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);
        bounds[2]=Math.max(bounds[2],x);bounds[3]=Math.max(bounds[3],y);bounds[4]++;
      }
      const result={};
      for(const [name,[x0,y0,x1,y1,count]] of Object.entries(found)){
        if(count<8)continue;
        result[name]={x:r.left+x0*r.width/width,y:r.top+y0*r.height/height,
          width:(x1-x0+1)*r.width/width,height:(y1-y0+1)*r.height/height};
      }
      return result;
    }''')


def point(bounds):
    return bounds['x'] + bounds['width'] * .25, bounds['y'] + bounds['height'] * .25


def assert_gizmo(artwork, primary):
    box, gizmo = artwork[primary], artwork['gizmo']
    x = gizmo['x'] + gizmo['width'] / 2
    assert box['x'] + box['width'] * .35 < x < box['x'] + box['width'] * .65, (primary, artwork)


def read_saved(page, include_view=False):
    page.click('#saveBtn')
    expect(page.locator('#saveState')).to_have_text('已保存到项目')
    return page.evaluate('''async includeView=>{
      const {loadProjectWorkspace}=await import('./project-store.js');
      const project=await loadProjectWorkspace();
      const document=project.documents[project.activeDocumentId];
      const {bones,layers,animations}=project.assets[document.assetId].scene;
      return {bones,layers,animations,...(includeView?{view:document.view}:{})};
    }''', include_view)


def check_selection(page, nodes):
    left, right = nodes['left'], nodes['right']
    before = read_saved(page)
    container = row(page, 'container')
    if container.get_attribute('aria-expanded') == 'false':
        container.locator('[data-fold]').click()
    pair(page, nodes)
    selection(page, [left, right], right)
    select(page, right, 'Control')
    selection(page, [left], left)
    select(page, left)
    select(page, right, 'Shift')
    selection(page, [left, 'container', right], right)
    select(page, 'container', 'Control')
    selection(page, [left, right], right)

    art = canvas_art(page)
    assert_gizmo(art, 'right')
    page.mouse.click(*point(art['left']))
    selection(page, [left, right], left)
    after = canvas_art(page)
    assert_gizmo(after, 'left')

    # Starting from a different selected node should restore the old primary on cancel.
    x, y = point(after['right'])
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 46, y + 24, steps=6)
    moved = canvas_art(page)
    assert moved['left']['x'] > after['left']['x'] + 20, (after, moved)
    assert moved['right']['x'] > after['right']['x'] + 20, (after, moved)
    page.keyboard.press('Escape')
    page.mouse.up()
    selection(page, [left, right], left)
    restored = canvas_art(page)
    assert all(restored[name] == after[name] for name in ('left', 'right')), (after, restored)
    assert read_saved(page) == before
    print('PASS tree Ctrl/Shift range, canvas primary and Inspector, canceled active drag and unchanged scene')


def check_lock(page, nodes):
    right = nodes['right']
    before = read_saved(page)
    select(page, right)
    row(page, right).locator('.tree-name').click(button='right')
    page.get_by_role('menuitem', name='锁定节点', exact=True).click()
    locked = read_saved(page)
    assert locked == {**before, 'bones': [
        {**node, 'locked': True} if node['id'] == right else node for node in before['bones']]}

    pair(page, nodes)
    expect(page.locator('#multiNode_x')).to_be_disabled()
    expect(page.locator('[data-multi-blocked]')).to_contain_text('粉色图片')
    artwork = canvas_art(page)
    assert {'left', 'right'} <= artwork.keys()
    x, y = point(artwork['left'])
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 46, y + 24, steps=6)
    page.mouse.up()
    after = canvas_art(page)
    assert all(after[name] == artwork[name] for name in ('left', 'right')), (artwork, after)
    assert read_saved(page) == locked

    select(page, right)
    row(page, right).locator('.tree-name').click(button='right')
    page.get_by_role('menuitem', name='解锁节点', exact=True).click()
    assert read_saved(page) == before
    print('PASS visible locked node blocks Inspector and entire canvas batch without changing scene or keys')


def open_attachment(page, layer):
    page.click('#drawOrderBtn')
    page.locator(f'[data-inspect-order="{layer}"]').click()
    expect(page.locator('#isolateLayerBtn')).to_contain_text('单独查看')


def check_visibility(page, nodes):
    right = nodes['right']
    before = read_saved(page)
    select(page, right)
    page.locator('.node-eye').click()
    expect(page.locator('#nodeHidden')).to_be_checked()
    expect(row(page, right).locator('[data-visible]')).to_have_attribute('aria-pressed', 'true')
    hidden = read_saved(page)
    assert hidden == {**before, 'bones': [
        {**node, 'hidden': True} if node['id'] == right else node for node in before['bones']]}
    assert set(canvas_art(page)) & {'left', 'right'} == {'left'}

    open_attachment(page, nodes['layer'])
    button = page.locator('#isolateLayerBtn')
    button.click()
    expect(button).to_contain_text('显示全部')
    expect(button).to_have_attribute('aria-pressed', 'true')
    assert read_saved(page) == hidden
    button.click()
    assert set(canvas_art(page)) & {'left', 'right'} == {'left'}
    assert read_saved(page) == hidden

    select(page, right)
    row(page, right).locator('[data-visible]').click()
    select(page, 'container')
    row(page, 'container').locator('[data-visible]').click()
    select(page, right)
    expect(page.locator('#nodeHidden')).not_to_be_checked()
    expect(page.locator('.node-eye')).to_have_attribute('title', '父节点已隐藏')
    assert set(canvas_art(page)) & {'left', 'right'} == {'left'}
    select(page, 'container')
    row(page, 'container').locator('[data-visible]').click()
    assert {'left', 'right'} <= canvas_art(page).keys()
    assert read_saved(page) == before

    open_attachment(page, nodes['layer'])
    button.click()
    assert set(canvas_art(page)) & {'left', 'right'} == {'left'}
    expect(page.locator('#saveState')).to_have_text('已保存到项目')
    page.keyboard.press('Escape')
    expect(button).to_have_attribute('aria-pressed', 'false')
    assert {'left', 'right'} <= canvas_art(page).keys()
    button.click()
    isolated = read_saved(page, include_view=True)
    assert isolated.pop('view', {}).get('isolate') is not True
    assert isolated == before
    reopen(page)
    assert {'left', 'right'} <= canvas_art(page).keys()
    assert read_saved(page) == before
    print('PASS own and inherited hiding, isolated preview, restoration, save and reopen without isolation')


def check(page):
    nodes = seed(page)
    check_selection(page, nodes)
    check_lock(page, nodes)
    check_visibility(page, nodes)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--channel', default='msedge')
    parser.add_argument('--dist', type=Path, default=Path(__file__).resolve().parents[1] / 'dist')
    parser.add_argument('--width', type=int, default=1440)
    args = parser.parse_args()
    handler = partial(Static, directory=str(args.dist.resolve()))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as playwright:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = playwright.chromium.launch(channel=args.channel or None)
        viewport = {'width': args.width, 'height': 680 if args.width <= 1024 else 900}
        page = browser.new_page(viewport=viewport, service_workers='block')
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        try:
            page.goto(f'http://127.0.0.1:{server.server_port}/', wait_until='networkidle')
            check(page)
            assert not errors, errors
        finally:
            if errors:
                print(errors)
            browser.close()
            server.shutdown()

"""Verify Inspector gestures, action focus and phase markers in isolated demo projects."""
import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright


def open_example(browser, example, args):
    page = browser.new_page(viewport={'width': 1440, 'height': 900}, service_workers='block')
    page.set_default_timeout(8000)
    page.goto(args.url, wait_until='networkidle')
    page.click('#pmExamples')
    page.click('#pmOpen' + example)
    page.click('#pmCreateConfirm')
    page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    return page


def drag(page, selector, dx, fine=False, cancel=False):
    el = page.locator(selector)
    el.scroll_into_view_if_needed()
    box = el.bounding_box()
    x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
    if fine:
        page.keyboard.down('Shift')
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx, y, steps=6)
    if cancel:
        page.keyboard.press('Escape')
    page.mouse.up()
    if fine:
        page.keyboard.up('Shift')


def saved_scene(page):
    page.click('#saveBtn')
    page.wait_for_function("saveState.textContent==='已保存到项目'")
    return page.evaluate('''async()=>{
        const {loadProjectWorkspace}=await import('./project-store.js');
        const p=await loadProjectWorkspace(),scene=p.assets[p.documents[p.activeDocumentId].assetId].scene;
        return {bones:scene.bones,layers:scene.layers,animations:scene.animations};
    }''')


def capture(page, args, name):
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=args.output / (name + '.png'))


def preview_layout(p):
    p.set_viewport_size({'width': 1024, 'height': 680})
    p.click('.image-key-geometry summary')
    p.click('.image-import summary')
    scroll = p.locator('.inspector-properties-scroll')
    header = p.locator('.inspector-node-header')
    preview = p.locator('.image-preview')
    first_header = header.bounding_box()
    first_preview = preview.bounding_box()
    scroll.evaluate('(el) => el.scrollTop = el.scrollHeight')
    assert scroll.evaluate('(el) => el.scrollTop > 0 && Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight) < 2')
    assert header.bounding_box() == first_header and preview.bounding_box() == first_preview
    assert p.locator('#imageDetach').bounding_box()['y'] < first_preview['y']
    assert p.evaluate('rightContent.scrollTop') == 0
    p.fill('#layerSearch', '')
    p.click('[data-bone="moonbell"] .tree-name')
    assert preview.count() == 0
    p.fill('#layerSearch', '风 3')
    p.click('[data-bone="silk2"] .tree-name')


def preview_preferences(p, args):
    p.set_viewport_size({'width': 1440, 'height': 900})
    toggle = p.locator('#imagePreviewToggle')
    scroll = p.locator('.inspector-properties-scroll')
    canvas = p.locator('.image-preview canvas')
    grip = p.locator('.image-preview-resize')
    initial_height = canvas.bounding_box()['height']
    initial_scroll = scroll.bounding_box()['height']
    toggle.click()
    assert toggle.get_attribute('aria-expanded') == 'false' and not canvas.is_visible()
    assert scroll.bounding_box()['height'] > initial_scroll
    toggle.click()
    assert canvas.bounding_box()['height'] == initial_height

    def resize(cancel):
        box = grip.bounding_box()
        x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x, y - 35, steps=5)
        assert canvas.bounding_box()['height'] > initial_height
        if cancel:
            p.keyboard.press('Escape')
        p.mouse.up()

    saved_scene(p)
    resize(True)
    assert canvas.bounding_box()['height'] == initial_height
    resize(False)
    grown_height = canvas.bounding_box()['height']
    assert grown_height == initial_height + 35
    assert p.locator('#saveState').inner_text() == '已保存到项目'

    p.set_viewport_size({'width': 1024, 'height': 680})
    p.reload(wait_until='networkidle')
    p.locator('[data-pm-open]').first.dblclick()
    p.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    p.fill('#layerSearch', '风 3')
    p.click('[data-bone="silk2"] .tree-name')
    assert grip.get_attribute('aria-valuenow') == str(int(grown_height))
    assert canvas.bounding_box()['height'] <= grown_height
    assert scroll.bounding_box()['height'] > 0
    p.set_viewport_size({'width': 1440, 'height': 900})


def moonbell(browser, args):
    p = open_example(browser, 'Demo', args)
    if p.get_attribute('#togglePhases', 'aria-expanded') != 'true':
        p.click('#togglePhases')
    p.wait_for_selector('#phaseRail')
    assert p.locator('#phaseRail [data-phase-time]').count() > 1
    p.click('#playBtn')
    samples = p.evaluate('''async()=>{
        const marks=[...phaseRail.querySelectorAll('[data-phase-time]')], seen=[];
        while(seen.length<36){
            await new Promise(requestAnimationFrame);
            const t=parseFloat(timeDisplay.textContent);
            if(t>=Number(marks[0].dataset.phaseTime)-.01)break;
            seen.push([t,marks.filter(m=>m.classList.contains('active')).length]);
        }
        return seen;
    }''')
    assert len(set(t for t, _ in samples)) > 1 and not any(n for _, n in samples), samples
    p.locator('#phaseRail [data-phase-time]').nth(1).click()
    assert p.locator('#phaseRail .active').count() == 1
    p.focus('#actionSelect')
    p.select_option('#actionSelect', 'idle')
    assert p.evaluate('document.activeElement.id') == 'timelineTracks'
    p.keyboard.press('Space')
    p.wait_for_function("playBtn.ariaLabel==='暂停' && parseFloat(timeDisplay.textContent)>0")
    p.keyboard.press('Space')
    p.fill('#layerSearch', '风')
    p.keyboard.press('Space')
    assert p.input_value('#layerSearch') == '风 ' and p.get_attribute('#playBtn', 'aria-label') == '播放'
    for id_, name in [('silk3', '风 4'), ('silk2', '风 3')]:
        p.fill('#layerSearch', name)
        p.click(f'[data-bone="{id_}"] .tree-name')
        p.wait_for_selector('.t-image-base canvas', state='visible')
        p.locator('.t-image-base canvas').first.scroll_into_view_if_needed()
        assert p.evaluate('''()=>[...document.querySelectorAll('.image-preview canvas, .t-image-base canvas, .image-object canvas')]
            .filter(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(v=>v>0)).length''') == 3
    capture(p, args, 'Inspector-Sprite2D')
    p.set_viewport_size({'width':1024,'height':680})
    assert p.evaluate('rightContent.scrollWidth<=rightContent.clientWidth')
    capture(p, args, 'Inspector-Narrow')
    preview_layout(p)
    preview_preferences(p, args)
    p.set_viewport_size({'width':1440,'height':900})
    width = float(p.input_value('#imageKeyWidth'))
    p.click('#autoKeyBtn')
    drag(p, '#imageKeyWidth', 40, fine=True)
    assert float(p.input_value('#imageKeyWidth')) == width + 2
    assert p.locator('[data-image-key]').count() == 1
    p.click('#undoBtn')
    assert not p.locator('[data-image-key]').count() and float(p.input_value('#imageKeyWidth')) == width
    p.click('#redoBtn')
    assert float(p.input_value('#imageKeyWidth')) == width + 2
    p.check('#nodeHidden')
    doc = saved_scene(p)
    layer = next(l for l in doc['layers'] if l['bone']=='silk2')
    clip = next(a for a in doc['animations'] if a['id']=='idle')
    assert layer['width']==width and clip['imageTracks'][layer['id']][0]['width']==width+2
    assert next(n for n in doc['bones'] if n['id']=='silk2')['hidden']
    assert not p.page_errors(), p.page_errors()
    p.close()
    print('PASS Moonbell, phase boundaries, focus, crops, Shift, history and saved image key')


def effects(browser, args):
    p = open_example(browser, 'Properties', args)
    p.locator('.tree-name').filter(has_text='脉冲 · 发射速率').click()
    ident = p.get_attribute('.tree-row.selected', 'data-bone')
    p.click('#dockTab-inspector')
    p.click('#autoKeyBtn')
    assert float(p.input_value('#fx-param-rate'))==150
    drag(p, '#fx-param-rate', 40)
    assert float(p.input_value('#fx-param-rate'))==160
    p.click('#undoBtn')
    assert float(p.input_value('#fx-param-rate'))==150
    p.click('#redoBtn')
    p.click('#autoKeyBtn')
    assert float(p.input_value('#fx-param-rate'))==25
    drag(p, '#fx-start-0', 40, cancel=True)
    assert float(p.input_value('#fx-start-0'))==0
    drag(p, '#fx-start-0', 40)
    assert float(p.input_value('#fx-start-0'))==.1
    p.click('#undoBtn')
    assert float(p.input_value('#fx-start-0'))==0
    p.click('#manageClip')
    old = float(p.input_value('#clipDuration'))
    drag(p, '#clipDuration', 40)
    assert float(p.input_value('#clipDuration'))>old
    p.keyboard.press('Escape')
    doc = saved_scene(p)
    assert next(n for n in doc['bones'] if n['id']==ident)['emitter']['rate']==25
    track = doc['animations'][0]['propertyTracks'][ident]['emitter.rate']
    assert len(track)==5 and track[1]=={'time':.8,'value':160,'easing':'smooth'}
    assert doc['animations'][0]['duration']==old and not p.page_errors(), p.page_errors()
    p.close()
    print('PASS particle recording, easing preservation, schedule drag, Escape and dialog input')


def image_refresh_and_focus(browser, args):
    p = browser.new_page(viewport={'width': 1024, 'height': 680}, service_workers='block')
    p.set_default_timeout(8000)
    p.goto(args.url, wait_until='networkidle')
    p.evaluate('''async()=>{
        const {createProject,addPreset,instantiateProjectAsset,saveDocument}=await import('./project-model.js');
        const {saveProjectWorkspace}=await import('./project-store.js');
        const {newPreset,addNode}=await import('./asset-model.js');
        function make(name,label){
          const scene=newPreset('generic',name,128,128,null,{rootKind:'group'}),a=scene.animations[0];
          Object.assign(a,{duration:1,loop:false});
          addNode(scene,'sprite','root',label,'face',64,64);
          for(const [id,textureName,color] of [['ink','基础红','#ff0000'],['atlas','换图绿','#008000'],['gold','衣装蓝','#0000ff']]){
            const c=document.createElement('canvas');c.width=16;c.height=12;
            const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,16,12);
            scene.textures[id]={name:textureName,src:c.toDataURL(),width:16,height:12};
          }
          scene.appearances.formal={name:'衣装',texture:null};
          scene.layers.push({id:'sleeve',name:label,bone:'face',texture:'ink',appearanceLinked:false,x:60,y:60,width:8,height:8,z:0,rect:{x:0,y:0,width:8,height:8}});
          a.imageTracks={sleeve:[{time:.2,texture:'atlas',textureOverrides:{formal:'gold'},rect:{x:4,y:2,width:5,height:6},width:9,height:10},{time:.6,texture:'ink'}]};
          return scene;
        }
        const host=make('主场景','本地袖口'),source=make('源场景','引用袖口');
        host.animations[0].wardrobe=[{time:.4,appearance:'formal',layers:{}}];
        const initial=addPreset(createProject(host,{assetId:'host'}),source,{assetId:'cloth'});
        const linked=instantiateProjectAsset(initial,'host','cloth',{appearance:'formal'});
        await saveProjectWorkspace(saveDocument(linked.project,'host'));
    }''')
    p.reload(wait_until='networkidle')
    p.locator('[data-pm-open]').first.dblclick()
    p.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    p.locator('#documentTabs [data-pu-open-tab="host"]').click()
    p.locator('.tree-name').get_by_text('本地袖口', exact=True).click()
    ruler = p.locator('[data-ruler]').bounding_box()
    y = ruler['y'] + ruler['height']/2

    def seek(time):
        p.mouse.move(ruler['x'] + ruler['width']*time, y)

    def frame(name, size, rgb):
        actual = p.locator('#imageFrameName').inner_text()
        assert actual == name, (actual, name, p.locator('#timeDisplay').inner_text())
        assert p.locator('#imageFrameSize').inner_text() == size
        assert p.locator('.image-preview canvas').evaluate('''c=>Array.from(c.getContext('2d')
            .getImageData(c.width/2,c.height/2,1,1).data)''') == rgb + [255]

    seek(.1)
    p.mouse.down()
    frame('基础红', '8 × 8 px', [255, 0, 0])
    seek(.24)
    frame('换图绿', '9 × 10 px · 裁区 5 × 6', [0, 128, 0])
    assert p.input_value('#imageCropX') == '4' and p.input_value('#imageCropY') == '2'
    seek(.44)
    frame('衣装蓝', '9 × 10 px · 裁区 5 × 6', [0, 0, 255])
    seek(.64)
    frame('基础红', '8 × 8 px · 裁区 16 × 12', [255, 0, 0])
    p.mouse.up()
    p.fill('#layerSearch', '引用袖口')
    p.locator('.tree-name').get_by_text('引用袖口', exact=True).click()
    seek(.24)
    p.mouse.down()
    p.mouse.up()
    frame('衣装蓝', '9 × 10 px · 裁区 5 × 6', [0, 0, 255])
    assert p.locator('#imageFrameTime').inner_text().startswith('引用')
    unchanged = saved_scene(p)
    assert unchanged['animations'][0]['imageTracks']['sleeve'] == [
        {'time': .2, 'texture': 'atlas', 'textureOverrides': {'formal': 'gold'},
         'rect': {'x': 4, 'y': 2, 'width': 5, 'height': 6}, 'width': 9, 'height': 10},
        {'time': .6, 'texture': 'ink'},
    ]
    assert not p.locator('#imageKeyWidth').count()

    p.fill('#layerSearch', '本地袖口')
    p.locator('.tree-name').get_by_text('本地袖口', exact=True).click()
    p.click('#exitAnimationPreview')
    p.click('.image-key-geometry summary')
    p.locator('#imageCropWidth').scroll_into_view_if_needed()
    area = p.locator('.inspector-properties-scroll')
    top = area.evaluate('el=>el.scrollTop')
    assert top > 0
    p.fill('#imageCropWidth', '6')
    p.keyboard.press('Tab')
    p.wait_for_function("document.activeElement.id==='imageCropHeight'")
    assert area.evaluate('el=>el.scrollTop') == top
    p.fill('#imageCropHeight', '5')
    p.keyboard.press('Escape')
    assert p.input_value('#imageCropHeight') == '8'
    assert p.evaluate('document.activeElement.id') == 'imageCropHeight'
    p.fill('#imageCropHeight', '4')
    p.keyboard.press('Control+s')
    p.wait_for_function("saveState.textContent==='已保存到项目' && document.activeElement.id==='imageCropHeight'")
    assert area.evaluate('el=>el.scrollTop') == top
    p.fill('#imageCropHeight', '3')
    p.keyboard.press('Control+Tab')
    p.wait_for_selector('#documentTabs [data-pu-open-tab="cloth"][aria-selected=true]')
    p.locator('.tree-name').get_by_text('引用袖口', exact=True).click()
    assert p.input_value('#imageCropHeight') == '8'
    p.keyboard.press('Control+Tab')
    p.wait_for_selector('#documentTabs [data-pu-open-tab="host"][aria-selected=true]')
    assert p.input_value('#imageCropHeight') == '4'
    assert p.evaluate('document.activeElement.id') != 'imageCropHeight'
    assert area.evaluate('el=>el.scrollTop') == top
    assert not p.page_errors(), p.page_errors()
    p.close()
    print('PASS frame-by-frame keyed crop and outfit, linked image, Tab, Escape, Ctrl S and document scroll')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:3000/')
    parser.add_argument('--channel', default='msedge')
    parser.add_argument('--output', type=Path)
    args=parser.parse_args()
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(channel=args.channel or None)
        try:
            moonbell(browser,args)
            effects(browser,args)
            image_refresh_and_focus(browser,args)
        finally:
            browser.close()

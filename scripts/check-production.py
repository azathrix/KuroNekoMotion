"""Headless checks for the authoring workflow on the local web editor."""
import argparse
import json
import zipfile
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright

helpers = runpy.run_path(str(Path(__file__).with_name('check-inspector.py')))

def field_keys(p):
    p.select_option('#actionSelect', 'idle')
    p.fill('#layerSearch', '风 3')
    p.click('[data-bone="silk2"] .tree-name')
    p.focus('#timelineTracks')
    p.keyboard.press('g')
    p.fill('#goFrame', '7')
    p.keyboard.press('Enter')
    p.click('#autoKeyBtn')
    p.fill('#nodeSceneOpacity','52')
    p.press('#nodeSceneOpacity','Tab')
    p.wait_for_selector('#nodeSceneOpacity[data-key-state=current]')
    p.locator('label:has(#nodeSceneOpacity)>span').click(button='right')
    p.get_by_role('menuitem',name='查看属性曲线').click()
    assert p.input_value('#channel') == 'opacity'
    assert p.locator('[data-bid=silk2] [data-ki]').count() > 0
    p.keyboard.press('Control+z')
    p.wait_for_selector('#nodeSceneOpacity:not([data-key-state=current])')
    p.keyboard.press('Control+y')
    p.wait_for_selector('#nodeSceneOpacity[data-key-state=current]')
    for item in ['工具','纹理查重与替换…']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    assert p.locator('.modal-body details').count()>0
    p.keyboard.press('Escape')
    scene=helpers['saved_scene'](p)
    keys=next(a for a in scene['animations'] if a['id']=='idle')['tracks']['silk2']
    assert any(k.get('channels')==['opacity'] and k.get('opacity')==.52 for k in keys)
    print('PASS texture audit, frame jump, independent opacity, curve navigation, history and save')

def draw_chain(p):
    for item in ['工具','连续画骨']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    box=p.locator('#stageCanvas').bounding_box()
    x,y=box['x']+box['width']*.35,box['y']+box['height']*.4
    for dx,dy in [(80,20),(36,70)]:
        p.mouse.move(x,y);p.mouse.down();x+=dx;y+=dy;p.mouse.move(x,y,steps=5);p.mouse.up()
    p.keyboard.press('Escape')
    scene=helpers['saved_scene'](p)
    a,b=scene['bones'][-2:]
    assert b['parent']==a['id'] and abs(b['x']-a['tipX'])<1e-5 and abs(b['y']-a['tipY'])<1e-5,(a,b)
    print('PASS continuous bone drawing and joint continuity')
    for item in ['工具','双骨骼 IK…']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    p.fill('#ikMix','68')
    p.click('#ikRecord')
    p.wait_for_selector('#ikRecord',state='detached')
    scene=helpers['saved_scene'](p)
    assert next(a for a in scene['animations'] if a['id']=='idle')['ikTargets'][b['id']]['keys'][0]['weight']==.68
    print('PASS IK target recording and save')

def mesh(p):
    p.fill('#layerSearch','山巅回廊')
    p.click('[data-bone="temple"] .tree-name')
    for item in ['工具','自由网格…']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    box=p.locator('#meshView').bounding_box()
    p.mouse.click(box['x']+.63*box['width'],box['y']+.43*box['height'])
    assert '5 个点' in p.inner_text('#meshStats')
    p.select_option('#meshBone','silk2')
    p.click('#meshAssign')
    assert '65.0%' in p.inner_text('#meshStats')
    p.click('#meshApply')
    scene=helpers['saved_scene'](p)
    assert len(next(l for l in scene['layers'] if l['id']=='temple')['surface']['triangles'])==4
    print('PASS indexed mesh edit and save')
    for item in ['工具','顶点变形…']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    p.wait_for_selector('#deformSave')
    box=p.locator('#meshView').bounding_box()
    x,y=box['x']+box['width']*(480-400*8/9)/960,box['y']+box['height']*70/540
    p.mouse.move(x,y);p.mouse.down();p.mouse.move(x+15,y+7,steps=3);p.mouse.up()
    p.click('#deformSave')
    scene=helpers['saved_scene'](p)
    assert any(next(a for a in scene['animations'] if a['id']=='idle')['meshMotion']['deform']['temple'][0]['values'])
    print('PASS weight assignment and vertex deformation')
    for item in ['工具','外观与遮挡键…']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    p.locator('div.mesh-bar').filter(has_text='山巅回廊').locator('input').fill('25')
    p.click('#keyCostume')
    for item in ['工具','图片材质…']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    p.fill('#mat4','45');p.click('#matKey')
    scene=helpers['saved_scene'](p)
    a=next(a for a in scene['animations'] if a['id']=='idle')
    assert a['materials']['temple'][0]['values'][4]==.45 and a['wardrobe'][0]['layers']['temple']['z']==25
    for item in ['工具','动作合成…']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    p.select_option('#mixScope','all');p.select_option('#mixFields','')
    p.fill('#bakeName','动作合成回归');p.click('#bakeConfirm')
    assert not p.locator('#bakeHelp').count(),p.inner_text('#bakeHelp')
    scene=helpers['saved_scene'](p)
    assert scene['animations'][-1]['name']=='动作合成回归' and scene['animations'][-1]['events']==a['events']
    print('PASS wardrobe, material key, composition and event ownership')

def reopen(p):
    p.reload(wait_until='networkidle')
    p.wait_for_selector('.pm-open, #app:not([inert]) #canvasWrap.is-ready')
    if p.locator('.pm-open').first.is_visible():
        p.locator('.pm-open').first.click()
    p.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')

def effects(p,args):
    def select(name,node):
        p.fill('#layerSearch',name)
        p.click(f'[data-bone="{node}"] .tree-name')
        if not p.locator('[data-fx-section=atlas][open]').count():
            p.click('[data-fx-section=atlas] > summary')
        p.select_option('#fx-param-texture','magic')
    def enter(selector,value):
        p.fill(selector,value)
        p.press(selector,'Tab')
    select('山萤','fireflies')
    for field,value in [('columns','2'),('rows','3'),('fps','12'),('spin','-45')]:
        enter('#fx-param-'+field,value)
    enter('[data-life=alphaCurve]','0 1 0.4 0')
    helpers['capture'](p,args,'Particles')
    select('流星轨迹','comet')
    enter('#fx-param-tileLength','60')
    enter('#fx-param-scroll','-1.5')
    p.click('#undoBtn')
    assert float(p.input_value('#fx-param-scroll'))==0
    p.click('#redoBtn')
    assert float(p.input_value('#fx-param-scroll'))==-1.5
    scene=helpers['saved_scene'](p)
    reopen(p)
    current=helpers['saved_scene'](p)
    assert current==scene
    nodes={b['id']:b for b in current['bones']}
    fx=nodes['fireflies']['emitter']
    assert [fx[k] for k in ['texture','columns','rows','fps','spin','alphaCurve']]==['magic',2,3,12,-45,[0,1,.4,0]],fx
    trail=nodes['comet']['trail']
    assert [trail[k] for k in ['texture','tileLength','scroll']]==['magic',60,-1.5],trail
    print('PASS particle atlas, rotation, lifetime curve, trail UV, undo, redo and reopen')

def spring_and_sequence(p,args):
    p.select_option('#actionSelect','idle')
    p.fill('#layerSearch','后发')
    p.click('[data-bone=hair_l] .tree-name')
    for item in ['工具','弹性跟随…']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    p.fill('#bakeName','后发 · 跟随')
    p.click('#bakeConfirm')
    p.wait_for_selector('#bakeConfirm',state='detached')
    scene=helpers['saved_scene'](p)
    action=scene['animations'][-1]
    assert action['name']=='后发 · 跟随' and len(action['tracks']['hair_l'])>=192
    reopen(p)
    p.select_option('#actionSelect',action['id'])
    assert helpers['saved_scene'](p)['animations']==scene['animations']
    print('PASS spring bake and restored key data')
    p.fill('#layerSearch','后发')
    p.click('[data-bone=hair_l] .tree-name')
    for item in ['视图','叠影','叠影设置…']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    p.select_option('#onionMode','keys')
    p.select_option('#onionDirection','before')
    p.check('#onionBranch')
    assert p.is_disabled('#onionFrames')
    p.click('#onionApply')
    p.wait_for_selector('#onionLegend')
    assert '相邻关键帧' in p.inner_text('#onionState')
    ruler=p.locator('[data-ruler]').bounding_box()
    x,y=ruler['x']+ruler['width']*.1,ruler['y']+20
    p.keyboard.down('Shift')
    p.mouse.move(x,y);p.mouse.down();p.mouse.move(x+100,y,steps=4);p.mouse.up()
    p.keyboard.up('Shift')
    p.click('#selectSpan')
    p.fill('#rangeStart','0.15')
    p.fill('#rangeEnd','0.65')
    p.click('#setSpan')
    p.click('#exportBtn')
    p.click('[data-export=sequence]')
    assert p.input_value('#sequenceRange')=='selection'
    p.select_option('#exportFps','12')
    assert '6 帧' in p.inner_text('#exportSummary')
    helpers['capture'](p,args,'Sequence')
    p.select_option('#sequenceRange','all')
    p.click('#exportConfirm')
    p.click('#exportCancel')
    p.wait_for_selector('#exportConfirm:enabled')
    assert not p.is_visible('#exportError')
    p.select_option('#sequenceRange','selection')
    with p.expect_download(timeout=25000) as event:
        p.click('#exportConfirm')
    with zipfile.ZipFile(event.value.path()) as z:
        assert z.testzip() is None
        m=json.loads(z.read('sequence.json'))
        assert m['count']==6 and m['start']==.15 and m['end']==.65 and m['animation']==action['id']
        assert len({z.read(f['file']) for f in m['frames']})>1
        if args.output:
            (args.output/'Contact.png').write_bytes(z.read(m['sheets'][0]['file']))
    print('PASS key-based branch onion skin, range, cancellation, six PNG frames and contact sheet')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url',default='http://127.0.0.1:3000/')
    parser.add_argument('--channel',default='msedge')
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel or None,headless=True)
        browser.on('context',lambda c:c.on('page',lambda p:p.on('pageerror',lambda e:print(e.stack))))
        try:
            p=helpers['open_example'](browser,'Demo',args)
            field_keys(p)
            draw_chain(p)
            mesh(p)
            assert not p.page_errors(),p.page_errors()
            p.close()
            p=helpers['open_example'](browser,'Demo',args)
            effects(p,args)
            assert not p.page_errors(),p.page_errors()
            p.close()
            p=helpers['open_example'](browser,'Layered',args)
            spring_and_sequence(p,args)
            assert not p.page_errors(),p.page_errors()
        finally:
            browser.close()

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import os
import sys
from playwright.sync_api import sync_playwright

class Static(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

def position(l):
    b=l.bounding_box()
    assert b, str(l)
    return b['x']+b['width']/2,b['y']+b['height']/2

def save(p):
    p.click('#saveBtn')
    p.wait_for_function("saveState.textContent==='已保存到项目'")
    return p.evaluate('''async()=>{
        const w=await (await import('./project-store.js')).loadProjectWorkspace();
        return w.assets[w.documents[w.activeDocumentId].assetId].scene.animations[0];
    }''')

def start(p,url):
    p.goto(url,wait_until='networkidle')
    p.evaluate('''async()=>{
      const {createProject}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const {newPreset,addNode}=await import('./asset-model.js');
      const scene=newPreset('generic','曲线试片',512,512,null,{rootKind:'group'});
      addNode(scene,'bone','root','手臂','arm',0,0);
      addNode(scene,'bone','arm','手腕','wrist',12,0);
      addNode(scene,'emitter','root','粒子','mist',0,0);
      const a=scene.animations[0];
      a.tracks.arm=[{time:0,x:-20,y:-5,rotation:0,opacity:.25},{time:.5,x:0,y:-5,rotation:10},{time:1.5,x:80,y:-5,rotation:30,opacity:.75}];
      a.tracks.wrist=[{time:.25,x:50,y:10,rotation:4},{time:1.25,x:70,y:35,rotation:18}];
      a.propertyTracks={mist:{'emitter.rate':[{time:.375,value:4},{time:1.1,value:42},{time:1.8,value:64}]}};
      a.events=[{name:'contact',time:.345}];
      await saveProjectWorkspace(createProject(scene));
    }''')
    open_project(p)

def open_project(p):
    p.reload(wait_until='networkidle')
    p.locator('[data-pm-open]').first.dblclick()
    p.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')

def choose(p,node,field):
    import json
    p.select_option('#compareActive',json.dumps([node,field],separators=(',',':')))

def tangent_checks(p):
    p.click('[data-timeline=curves]')
    p.select_option('#channel','x')
    lane=p.locator('.graph [data-bid=arm]')
    center=lane.locator('[data-ki="1"]')
    center.click()
    out=lane.locator('[data-tangent=out]')
    incoming=lane.locator('[data-tangent=in]')
    assert out.count()==incoming.count()==1
    center.click(button='right')
    p.get_by_role('menuitem',name='曲线切线',exact=True).hover()
    p.get_by_role('menuitemcheckbox',name='对齐切线').click()
    aligned=save(p)
    left,middle,right=aligned['tracks']['arm']
    assert 'x' in left['fieldEasing'] and 'x' in middle['fieldEasing']
    assert middle['opacity']==1 and right['opacity']==.75
    assert (left['rotation'],middle['rotation'],right['rotation'])==(0,10,30)
    assert (left['y'],middle['y'],right['y'])==(-5,-5,-5)
    assert aligned['events']==[{'name':'contact','time':.345}]
    x,y=position(out)
    p.mouse.move(x,y)
    p.mouse.down()
    p.mouse.move(x+30,y-11,steps=4)
    assert lane.locator('[data-tangent-preview=out]').get_attribute('d')
    p.keyboard.press('Escape')
    p.mouse.up()
    assert save(p)==aligned
    x,y=position(out)
    p.mouse.move(x,y)
    p.mouse.down()
    p.mouse.move(x+20,y+11,steps=4)
    p.mouse.up()
    dragged=save(p)
    assert dragged['tracks']['arm'][1]['fieldEasing']!=middle['fieldEasing']
    p.keyboard.press('Control+z')
    assert save(p)==aligned
    p.keyboard.press('Control+y')
    assert save(p)==dragged
    center.click()
    out.click(button='right')
    p.get_by_role('menuitemcheckbox',name='水平切线').click()
    flat=save(p)
    assert flat['tracks']['arm'][0]['fieldEasing']['x']['curve'][3]==1
    assert flat['tracks']['arm'][1]['fieldEasing']['x']['curve'][1]==0
    out.click(button='right')
    p.get_by_role('menuitemcheckbox',name='断开切线').click()
    out.press('ArrowDown')
    assert save(p)['tracks']['arm'][0]==flat['tracks']['arm'][0]
    p.click('#compareCurves')
    choose(p,'mist','emitter.rate')
    p.locator('[data-compare-key="1"]').click()
    p.locator('[data-comparison-lane] [data-tangent=out]').press('ArrowLeft')
    action=save(p)
    assert action['propertyTracks']['mist']['emitter.rate'][1]['easing']=='bezier'
    open_project(p)
    assert save(p)==action
    print('PASS direct curve handles, tangent modes, Esc, undo/redo, property handles and saved reload')


def comparison_checks(p):
    p.click('[data-timeline=curves]')
    if p.get_attribute('#compareCurves','aria-pressed')!='true':
        p.click('#compareCurves')
    choose(p,'wrist','x')
    p.click('#compareOverlay')
    choose(p,'arm','rotation')
    p.click('#compareOverlay')
    choose(p,'mist','emitter.rate')
    p.click('#compareOverlay')
    choose(p,'arm','y')
    p.click('#compareLock')
    choose(p,'arm','x')
    assert p.locator('[data-series]').count()==5
    assert p.locator('polyline[stroke-dasharray]').count()==1
    assert p.locator("[data-compare-curve='[\"arm\",\"y\"]']").count()==0

    lane=p.locator('[data-comparison-lane]')
    r=lane.bounding_box()
    def box():
        r=lane.bounding_box()
        x,y=r['x']+r['width']*.08,r['y']+3
        p.mouse.move(x,y)
        p.mouse.down()
        p.mouse.move(r['x']+r['width']*.7,r['y']+r['height']-3,steps=6)
        p.mouse.up()
        assert lane.locator('.picked').count()==6, lane.locator('.picked').evaluate_all("(nodes)=>nodes.map(n=>n.title)")
    before=save(p)
    box()
    assert p.locator('#compareValue').is_disabled()
    arm=lane.locator("[data-compare-curve='[\"arm\",\"x\"]'][data-compare-key='1']")
    x,y=position(arm)
    p.mouse.move(x,y)
    p.mouse.down()
    p.mouse.move(x,y-16,steps=5)
    assert arm.evaluate("el=>el.style.translate")!=''
    p.keyboard.press('Escape')
    p.mouse.up()
    assert save(p)==before

    box()
    x,y=position(arm)
    p.mouse.move(x,y)
    p.mouse.down()
    p.mouse.move(x,y-16,steps=5)
    p.mouse.up()
    changed=save(p)
    assert changed['tracks']['arm'][1]['rotation']>10
    assert changed['tracks']['arm'][1]['x']>0
    assert [k['y'] for k in changed['tracks']['arm']]==[-5,-5,-5]
    assert changed['tracks']['wrist'][1]['x']>before['tracks']['wrist'][1]['x']
    assert changed['propertyTracks']['mist']['emitter.rate'][1]['value']>42
    assert changed['events']==before['events']
    assert lane.locator('.picked').count()==6
    p.select_option('#selEase','smooth')
    eased=save(p)
    assert eased['tracks']['arm'][1]['fieldEasing']=={'x':{'easing':'smooth'},'rotation':{'easing':'smooth'}}
    assert eased['propertyTracks']['mist']['emitter.rate'][1]['easing']=='smooth'
    assert eased['tracks']['arm'][0]==before['tracks']['arm'][0]

    x,y=position(arm)
    p.mouse.move(x,y)
    p.mouse.down()
    p.mouse.move(x+40,y+1,steps=5)
    p.mouse.up()
    moved=save(p)
    assert any(k['time']>.5 and k['channels']==['rotation','x'] or k['time']>.5 and k['channels']==['x','rotation'] for k in moved['tracks']['arm'] if 'channels' in k)
    assert any(k['time']==.5 and k.get('y')==-5 for k in moved['tracks']['arm'])
    assert moved['propertyTracks']['mist']['emitter.rate'][1]['time']>1.1
    p.keyboard.press('Control+z')
    assert save(p)==eased
    p.keyboard.press('Control+y')
    assert save(p)==moved
    open_project(p)
    assert save(p)==moved
    print('PASS editable overlay, mixed-unit marquee, locked reference, Escape, easing, time/value groups and saved reload')


def offset_checks(p):
    p.click('[data-timeline=curves]')
    if p.get_attribute('#compareCurves','aria-pressed')!='true':
        p.click('#compareCurves')
    choose(p,'wrist','x')
    p.click('#compareOverlay')
    choose(p,'arm','x')
    lane=p.locator('[data-comparison-lane]')
    lane.scroll_into_view_if_needed()
    p.locator("[data-compare-curve='[\"arm\",\"x\"]'][data-compare-key='1']").click()
    p.locator("[data-compare-curve='[\"wrist\",\"x\"]'][data-compare-key='0']").click(modifiers=['Control'])
    assert lane.locator('.picked').count()==2, {'picked':lane.locator('.picked').evaluate_all('(nodes)=>nodes.map(n=>n.title)'), 'mode':p.input_value('#compareActive'), 'stats': p.locator('#keyStats').text_content(), 'dots':lane.locator('[data-compare-key]').evaluate_all('(nodes)=>nodes.map(n=>n.title)')}
    assert p.get_attribute('#compareValue','aria-label')=='所选键数值偏移'
    p.fill('#compareValue','7.25')
    p.press('#compareValue','Enter')
    changed=save(p)
    assert changed['tracks']['arm'][1]['x']==7.25
    assert changed['tracks']['wrist'][0]['x']==57.25
    assert changed['tracks']['arm'][0]['x']==-20
    assert changed['tracks']['wrist'][1]['x']==70
    print('PASS additive selection and typed shared-axis offset')

if __name__=='__main__':
    handler=partial(Static,directory=str(Path(sys.argv[1]).resolve()/'dist'))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='msedge',headless=True)
        p=browser.new_page(viewport={'width':int(os.getenv('CURVE_TEST_WIDTH',1440)),'height':int(os.getenv('CURVE_TEST_HEIGHT',900))},service_workers='block')
        p.set_default_timeout(5000)
        errors=[]
        p.on('pageerror',lambda e: errors.append(str(e)))
        try:
            if len(sys.argv)>2 and sys.argv[2]=='offset':
                start(p,f'http://127.0.0.1:{server.server_port}/')
                offset_checks(p)
                assert not errors,errors
                sys.exit(0)
            start(p,f'http://127.0.0.1:{server.server_port}/')
            tangent_checks(p)
            if len(sys.argv)>2 and sys.argv[2]=='both':
                p=browser.new_page(viewport={'width':int(os.getenv('CURVE_TEST_WIDTH',1440)),'height':int(os.getenv('CURVE_TEST_HEIGHT',900))},service_workers='block')
                p.set_default_timeout(5000)
                p.on('pageerror',lambda e: errors.append(str(e)))
                start(p,f'http://127.0.0.1:{server.server_port}/')
                comparison_checks(p)
            assert not errors,errors
        finally:
            if errors:
                print(errors)
            browser.close()
            server.shutdown()

"""Headless Edge checks using an isolated two-scene project."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright


class Static(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def reopen(p):
    p.reload(wait_until='networkidle')
    p.locator('[data-pm-open]').first.dblclick()
    p.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')


def check(p):
    p.evaluate('''async()=>{
      const {createProject,addPreset,activateDocument}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const {newPreset,addNode,addImageNode}=await import('./asset-model.js');
      function make(name){
        const scene=newPreset('generic',name,512,512,null,{rootKind:'group'});
        addNode(scene,'bone','root','手臂','arm',0,0);
        const a=scene.animations[0],t=23/30;
        a.events=[{name:'contact',time:.2},{name:'contact',time:t}];
        a.tracks.arm=[{time:t,x:2,y:3,rotation:14,sx:1,sy:1,opacity:.8},{time:25/30,x:5,channels:['x']}];
        const canvas=document.createElement('canvas');canvas.width=canvas.height=12;
        addImageNode(scene,'root',{src:canvas.toDataURL(),name:'袖口',width:12,height:12},0,0);
        const layer=scene.layers[0];
        layer.surface={version:1,active:true,hull:3,bind:[0,0,12,12],triangles:[[0,1,2]],
          uv:[{x:0,y:0},{x:1,y:0},{x:0,y:1}],weights:[[0,0],[12,0],[0,12]].map(([x,y])=>[{bone:'root',x,y,weight:1}])};
        a.meshMotion={version:1,order:[{time:0,ids:[layer.id]}],basis:{},deform:{[layer.id]:[{time:.4,values:Array(6).fill(0)},{time:t,values:Array(6).fill(1)}]}};
        addImageNode(scene,'root',{src:canvas.toDataURL(),name:'手',width:12,height:12},0,0);
        const hand=scene.layers[1];
        a.imageTracks={[hand.id]:[{time:t,texture:hand.texture}]};
        addNode(scene,'bone','arm','手腕','wrist',0,5);
        a.tracks.wrist=[{time:.1,x:10,rotation:0},{time:t,x:130,rotation:23,easing:'bezier',curve:[.2,.4,.7,.9]}];
        addNode(scene,'emitter','root','粒子','mist',0,0);
        a.propertyTracks={mist:{'emitter.rate':[{time:.1,value:4},{time:t,value:30}]}};
        return scene;
      }
      const initial=createProject(make('甲'));
      await saveProjectWorkspace(activateDocument(addPreset(initial,make('乙')),initial.activeDocumentId));
    }''')
    reopen(p)
    p.select_option('#gridFps','30')
    p.click('[data-bid=arm] [data-ki]')
    p.click('#findAction')
    p.fill('#actionQuery','contact')
    assert p.locator('[data-hit]').count()==2
    p.keyboard.press('Escape')
    assert p.locator('[data-bid=arm] .picked').count()==1
    p.click('#findAction')
    p.fill('#actionQuery','contact')
    p.check('#allActions')
    assert p.locator('[data-hit]').count()==4
    for _ in range(3):
        p.keyboard.press('ArrowDown')
    p.keyboard.press('Enter')
    p.wait_for_function("document.activeElement===timelineTracks && timeDisplay.textContent.startsWith('0.77')")
    assert '乙' in p.inner_text('#documentTabs [aria-selected=true]')
    print('PASS search, cancel, cross-document exact event and focus')
    p.click('#trackKeyed')
    p.click('[data-detail-name=deform] + .t-lane [data-point]')
    assert p.inner_text('#timeDisplay').startswith('0.40')
    p.keyboard.press('Escape')
    p.focus('#timelineTracks')
    p.keyboard.press(']')
    assert p.inner_text('#timeDisplay').startswith('0.77')
    p.keyboard.press('[')
    assert p.inner_text('#timeDisplay').startswith('0.40')
    print('PASS deform-only row and adjacent keys')
    p.select_option('#gridFps','30')
    p.click('[data-fields=arm]')
    rotation='[data-channel=rotation] + .t-lane [data-point]'
    p.click(rotation)
    p.click('#selMove')
    p.fill('#moveFrames','+2')
    p.keyboard.press('Enter')
    p.wait_for_selector('#moveFrames',state='detached')
    def position():
        return float(p.locator(rotation).evaluate("el=>parseFloat(el.style.left)"))
    assert abs(position()-100*25/60)<.001
    p.keyboard.press('Control+z')
    assert abs(position()-100*23/60)<.001
    p.keyboard.press('Control+y')
    assert abs(position()-100*25/60)<.001
    p.click('#saveBtn')
    p.wait_for_function("saveState.textContent==='已保存到项目'")
    reopen(p)
    def stored():
        return p.evaluate('''async()=>{
          const w=await (await import('./project-store.js')).loadProjectWorkspace();
          return w.assets[w.documents[w.activeDocumentId].assetId].scene.animations[0];
        }''')
    a=stored()
    first,second=a['tracks']['arm']
    assert 'rotation' not in first and second['rotation']==14 and second['x']==5
    assert first['time']==a['events'][1]['time']==next(iter(a['imageTracks'].values()))[0]['time']==23/30
    print('PASS F23 to F25, history, save and reload')
    p.select_option('#gridFps','30')
    # Select both transforms and a deform by sweeping through both rows.
    p.locator('[data-detail-name=deform]').scroll_into_view_if_needed()
    arm=p.locator('[data-bid=arm]').first.bounding_box()
    point=p.locator('[data-detail-name=deform] + .t-lane [data-point]').last.bounding_box()
    x=point['x']+point['width']/2
    p.mouse.move(x-17,arm['y']+5)
    p.mouse.down()
    p.mouse.move(x+10,point['y']+12,steps=6)
    p.mouse.up()
    assert '3 键' in p.text_content('#keyStats'),p.text_content('#keyStats')
    p.locator('[data-image-key]').first.click(modifiers=['Control'])
    assert '4 键' in p.text_content('#keyStats'),p.text_content('#keyStats')
    p.locator('[data-marker="1"]').click(modifiers=['Control'])
    assert '5 键' in p.text_content('#keyStats')
    p.locator('[data-marker="1"]').click(modifiers=['Control'])
    p.click('#selMove')
    p.fill('#moveFrames','+2')
    p.keyboard.press('Enter')
    p.wait_for_selector('#movePreview.t-range-error')
    assert stored()==a
    # Exclude the arm that already has an F25 key. Move wrist, image and deform together.
    p.keyboard.press('Escape')
    p.locator('[data-bid=arm] [data-ki="0"]').click(modifiers=['Control'])
    assert '3 键' in p.text_content('#keyStats')
    p.click('#selMove')
    p.fill('#moveFrames','+2')
    p.keyboard.press('Enter')
    p.wait_for_selector('#moveFrames',state='detached')
    p.click('#saveBtn')
    p.wait_for_function("saveState.textContent==='已保存到项目'")
    b=stored()
    assert b['tracks']['arm']==a['tracks']['arm']
    for t in [b['tracks']['wrist'][1]['time'],next(iter(b['meshMotion']['deform'].values()))[1]['time'],
              next(iter(b['imageTracks'].values()))[0]['time']]:
        assert abs(t-25/30)<1e-9,t
    assert b['events']==a['events']
    p.focus('#timelineTracks')
    p.keyboard.press('Control+z')
    p.click('#saveBtn')
    p.wait_for_function("saveState.textContent==='已保存到项目'")
    assert stored()==a
    print('PASS marquee, explicit event selection, mixed move and one undo')
    p.click('[data-timeline=curves]')
    p.click('#compareCurves')
    def choose(node,field):
        p.select_option('#compareActive',f'["{node}","{field}"]')
    choose('arm','rotation')
    p.click('#compareLock')
    choose('wrist','x')
    p.click('#compareLock')
    p.click('[data-compare-key="1"]')
    assert p.is_disabled('#compareValue') and p.is_disabled('#compareEase')
    choose('wrist','rotation')
    assert p.locator('[data-series]').count()==3
    assert 'px' in p.inner_text('.t-scales') and '°' in p.inner_text('.t-scales')
    p.click('[data-compare-key="1"]')
    p.fill('#compareValue','42')
    p.press('#compareValue','Enter')
    p.click('#compareEase')
    p.press('#easeHandle0','ArrowRight')
    p.click('#easeApply')
    p.wait_for_selector('#easeApply',state='detached')
    p.click('[data-timeline=keys]')
    assert p.inner_text('#timeDisplay').startswith('0.77')
    assert p.locator('[data-channel=rotation] + [data-bid=wrist] .picked').count()==1
    p.click('#saveBtn')
    p.wait_for_function("saveState.textContent==='已保存到项目'")
    c=stored()
    wrist=c['tracks']['wrist'][1]
    assert wrist['rotation']==42 and wrist['x']==130 and wrist['curve']==[.2,.4,.7,.9],wrist
    assert abs(wrist['fieldEasing']['rotation']['curve'][0]-.21)<1e-8
    assert c['tracks']['arm']==a['tracks']['arm']
    p.click('[data-timeline=curves]')
    choose('mist','emitter.rate')
    p.click('[data-compare-key="1"]')
    p.fill('#compareValue','60')
    p.press('#compareValue','Enter')
    p.click('#saveBtn')
    p.wait_for_function("saveState.textContent==='已保存到项目'")
    assert stored()['propertyTracks']['mist']['emitter.rate'][1]['value']==60
    print('PASS locked curve overlay, independent scales, value, easing handle, selection and property')


if __name__=='__main__':
    handler=partial(Static,directory=str(Path(__file__).resolve().parents[1]/'dist'))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='msedge')
        p=browser.new_page(viewport={'width':1440,'height':900},service_workers='block')
        p.set_default_timeout(4500)
        errors=[]
        p.on('pageerror',lambda e: errors.append(str(e)))
        p.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='networkidle')
        try:
            check(p)
            assert not errors,errors
        finally:
            if errors:
                print(errors)
            browser.close()
            server.shutdown()

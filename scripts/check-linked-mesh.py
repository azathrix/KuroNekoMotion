"""Drag the same free mesh twice in Edge, edit the source and reopen the project."""
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from runpy import run_path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

helpers = run_path(str(Path(__file__).with_name('check-local-frames.py')))


def seed(page):
    # Only prepare the two original assets. Create all references in the UI.
    page.evaluate('''async()=>{
      const {createProject,addPreset,activateDocument}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const {newPreset,addNode}=await import('./asset-model.js');
      const make=name=>newPreset('generic',name,512,512,null,{rootKind:'group'});
      const s=make('袖口'),a=s.animations[0];
      for(const [id,color] of [['ink','#dc5632'],['azure','#308cd8']]){
        const c=document.createElement('canvas');c.width=c.height=96;
        const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,96,96);
        s.textures[id]={src:c.toDataURL(),width:96,height:96};
      }
      s.appearances.blue={name:'靛蓝',texture:'azure'};
      addNode(s,'bone','root','手腕','wrist',256,256);
      addNode(s,'sprite','root','袖口布','cuff',256,256);
      s.layers.push({id:'cuff',name:'袖口布',bone:'cuff',texture:'ink',visible:true,z:0,
        x:208,y:208,width:96,height:96,rect:{x:0,y:0,width:96,height:96},
        surface:{version:1,active:true,bind:[208,208,96,96],hull:3,
          uv:[{x:0,y:0},{x:1,y:0},{x:0,y:1}],triangles:[[0,1,2]],
          weights:[[208,208],[304,208],[208,304]].map(([x,y])=>[{bone:'wrist',weight:1,x,y}])}});
      a.duration=1;
      a.events=[{name:'抬手',time:.125}];
      a.tracks.wrist=[{time:0,x:0},{time:1,x:8}];
      a.mask={boneIds:['wrist'],channels:['x']};
      a.materials={cuff:[{time:0,values:[1,1,1,0,0,0]},{time:1,values:[1,1,1,0,1,0]}]};
      a.meshMotion={version:1,order:[{time:0,ids:['cuff']}],basis:{},
        deform:{cuff:[{time:0,values:[16,0,0,0,0,0]},{time:1,values:[0,0,0,0,0,0]}]}};
      const w=addPreset(createProject(make('主场景'),{assetId:'host'}),s,{assetId:'cloth'});
      await saveProjectWorkspace(activateDocument(w,'host'));
    }''')
    helpers['reopen'](page)


def save(page):
    page.click('#saveBtn')
    page.wait_for_function("saveState.textContent==='已保存到项目'")
    page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')


def evaluate_links(page, edited):
    return page.evaluate('''async edited=>{
      const {loadProjectWorkspace}=await import('./project-store.js');
      const {samplePose,exportRuntime,getLayerTextureId}=await import('./engine.js');
      const {surfaceFrame,materialFrame}=await import('./mesh-motion.js');
      const {resolveImageLayer}=await import('./image-tracks.js');
      const {assertGodotExportSupported}=await import('./build-diagnostics.js');
      const p=(await loadProjectWorkspace()).documents.host.scene;
      assertGodotExportSupported(p);
      const pose=samplePose(p,'idle',.25),doc=exportRuntime(p);
      const rows=p.bones.filter(n=>n.sceneInstance).map(root=>{
        const ref=root.sceneInstance,{images,nodeMap}=ref.cache;
        const layer=p.layers.find(l=>l.id===images.layerMap.cuff);
        const texture=getLayerTextureId(p,resolveImageLayer(p,layer,pose));
        const track=doc.animations[0].childTracks.find(t=>t.id===root.id);
        const segment=track.segments[0],clip=doc.subClips[segment.clip];
        if(clip.meshMotion.order[0].ids[0]!==layer.id||
           clip.meshMotion.deform[layer.id][0].values[0]!== (edited?0:16)||
           clip.blendMask.bones[0]!==nodeMap.wrist||clip.events[0].name!=='抬手')
          throw Error('Runtime child mapping mismatch: '+root.id);
        return [ref.appearance,texture===images.textureMap.azure,segment.mode,segment.offset,
          pose[nodeMap.wrist].x,pose[surfaceFrame].deform.get(layer.id)[0],
          pose[materialFrame].get(layer.id)[4]];
      });
      return rows;
    }''',edited)


def check(page):
    seed(page)
    source=page.locator('.pu-file-row').filter(has=page.get_by_text('袖口',exact=True))
    instances=page.locator('.sc-instance-row')
    settings=[('-96','normal','sync'),('96','blue','independent')]
    for i,(x,appearance,mode) in enumerate(settings):
        source.drag_to(page.locator('.an-row').first)
        expect(instances).to_have_count(i+1)
        instances.nth(i).locator('.tree-name').click()
        page.fill('#nodeSceneX',x)
        page.press('#nodeSceneX','Tab')
        page.click('#sc-binding')
        page.select_option('#sc-appearance',appearance)
        page.click('#sc-ok')
        page.wait_for_selector('#sc-ok',state='detached')
        page.click('[data-sc-clip-edit]')
        page.fill('#ctOffset',str(.5*i))
        page.select_option('#ctMode',mode)
        page.click('#ctSave')
        page.wait_for_selector('#ctSave',state='detached')
        save(page)

    def verify(edited):
        expect(page.locator('#fileName')).to_have_text('主场景')
        expect(instances).to_have_count(2)
        expect(page.locator('.t-clip-block')).to_have_count(2)
        for i,(x,appearance,mode) in enumerate(settings):
            instances.nth(i).locator('.tree-name').click()
            expect(page.locator('#nodeSceneX')).to_have_value(x)
            page.click('#sc-binding')
            expect(page.locator('#sc-appearance')).to_have_value(appearance)
            page.click('#sc-cancel')
            page.click('[data-sc-clip-edit]')
            assert float(page.input_value('#ctOffset'))==.5*i
            expect(page.locator('#ctMode')).to_have_value(mode)
            page.click('#ctCancel')
        # At t=0, the second clip starts halfway through its flash track.
        # Look for both visible fills and measure their areas after reshaping.
        fills=page.locator('#stageCanvas').evaluate('''canvas=>{
          const ctx=canvas.getContext('2d'),width=canvas.width;
          const data=ctx.getImageData(0,0,width,canvas.height).data;
          const left={count:0,x:0},right={count:0,x:0};
          for(let i=0;i<data.length;i+=4){
            const rgb=(data[i]<<16)|(data[i+1]<<8)|data[i+2];
            const fill=rgb===0xdc5632?left:rgb===0x98c6ec?right:null;
            if(fill){fill.count++;fill.x+=(i/4)%width;}
          }
          return [left,right].map(o=>[o.count,o.x/o.count]);
        }''')
        assert min(row[0] for row in fills)>500 and fills[0][1]<fills[1][1],fills
        rows=evaluate_links(page,edited)
        assert rows==[['normal',False,'sync',0,2,0 if edited else 12,.25],
                      ['blue',True,'independent',.5,6,0 if edited else 4,.75]],rows

        return [row[0] for row in fills]

    before=verify(False)
    print('PASS drag twice, independent positions, appearance, clocks and runtime mappings')
    source.dblclick()
    expect(page.locator('#fileName')).to_have_text('袖口')
    page.click('[data-bone=cuff] .tree-name')
    for item in ['工具','顶点变形…']:
        page.get_by_role('menuitem',name=item,exact=True).click()
    page.click('#deformReset')
    page.click('#deformSave')
    save(page)
    page.locator('.pu-tab-button').filter(has_text='主场景').click()
    page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    save(page)
    after=verify(True)
    assert all(a>b*1.04 for a,b in zip(after,before)),(before,after)
    helpers['reopen'](page)
    restored=verify(True)
    assert all(abs(r-a)<a*.02 for r,a in zip(restored,after)),(after,restored)
    print('PASS red and blue canvas areas before, after, reopened:',before,after,restored)
    print('PASS reset source deformation, save and reopen, both child poses and overrides retained')


if __name__=='__main__':
    handler=partial(helpers['Static'],directory=str(Path(__file__).resolve().parents[1]/'dist'))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='msedge')
        page=browser.new_page(viewport={'width':1440,'height':900},service_workers='block')
        page.set_default_timeout(6000)
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        try:
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='networkidle')
            check(page)
            assert not errors,errors
        finally:
            if errors:
                print(errors)
            browser.close()
            server.shutdown()

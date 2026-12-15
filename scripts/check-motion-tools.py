"""Offline Edge workflow for action comparison, reduction, reimport and transfer, using an isolated project."""
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from runpy import run_path
from threading import Thread
from playwright.sync_api import sync_playwright

helpers = run_path(str(Path(__file__).with_name('check-local-frames.py')))


def scene(page):
    page.click('#saveBtn')
    page.wait_for_function("saveState.textContent==='已保存到项目'")
    return page.evaluate('''async()=>{
      const w=await (await import('./project-store.js')).loadProjectWorkspace();
      return w.assets[w.documents[w.activeDocumentId].assetId].scene;
    }''')


def tool(page, name):
    for item in ['工具',name]:
        page.get_by_role('menuitem',name=item,exact=True).click()


def check(p):
    p.evaluate("""async()=>{
      const {createProject,addPreset,activateDocument}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const {newPreset,addNode}=await import('./asset-model.js');
      function make(name,n){
        const scene=newPreset('generic',name,256,256);
        addNode(scene,'bone','root','肩','arm',0,0);
        const a=scene.animations[0];a.duration=1;
        a.tracks.arm=Array.from({length:n+1},(_,i)=>({time:i/n,x:i,y:0,rotation:i}));
        a.events=[{time:n===30?.5:.75,name:'pose'}];return scene;
      }
      const w=createProject(make('甲',30));
      await saveProjectWorkspace(activateDocument(addPreset(w,make('乙',24)),w.activeDocumentId));
    }""")
    helpers['reopen'](p)
    p.evaluate("""async()=>{
      const d=new DataTransfer();
      d.items.add(new File([' '.repeat(2**21)+'{}'],'cancel.json',{type:'application/json'}));
      stageCanvas.dispatchEvent(new DragEvent('drop',{dataTransfer:d,bubbles:true,cancelable:true}));
      for(let i=0;i<30;i++){
        const b=document.querySelector('dialog.modal button');
        if(b){b.click();return;}
        await new Promise(done=>setTimeout(done,0));
      }
      throw Error('Missing cancel control');
    }""")
    assert p.locator('[data-pu-open-tab]').count()==2
    tool(p,'动作对照…')
    p.select_option('#syncMode','event')
    p.select_option('#syncFPS','30')
    p.eval_on_selector('#syncTime',"""e=>{e.value=.5;e.dispatchEvent(new Event('input'))}""")
    p.click('#syncNext')
    p.wait_for_function("syncDelta.textContent.includes('0.25000')")
    assert '0.78333' in p.locator('[data-info]').last.inner_text()
    p.click('#closeDialogBtn')
    assert p.is_disabled('#undoBtn')
    print('PASS canceled import and event-aligned 24/30 fps comparison without edits')
    tool(p,'精简变换键…')
    p.click('#reducePreview')
    assert '移除 29 键' in p.inner_text('#reduceStats'),p.inner_text('#reduceStats')
    p.click('#reduceSave')
    assert p.locator('#actionSelect option').count()==2
    p.click('#undoBtn')
    assert p.locator('#actionSelect option').count()==1
    for _ in range(2):
        tool(p,'同步骨骼分支…')
        p.click('[data-branch]')
        p.check('#transferEvents')
        p.click('#transferApply')
    a=scene(p)['animations'][0]
    assert len(a['events'])==2 and len(a['tracks']['arm'])==25
    p.click('#undoBtn')
    if len(scene(p)['animations'][0]['tracks']['arm'])==25:
        p.click('#undoBtn')
    assert len(scene(p)['animations'][0]['tracks']['arm'])==31
    print('PASS reduction, repeat transfer, undo and save')
    reimport(p)


def reimport(p):
    from tempfile import TemporaryDirectory
    import json
    import base64
    with TemporaryDirectory() as tmp:
        root=Path(tmp)
        rig={'skeleton':{'spine':'3.6.39'},'bones':[{'name':'root'}],
             'slots':[{'name':'slot','bone':'root','attachment':'tile'}],
             'skins':{'default':{'slot':{'tile':{'width':8,'height':8}}}},'animations':{'pose':{}}}
        (root/'test.atlas').write_text("""sheet.png
size: 8,8
format: RGBA8888
filter: Linear,Linear
repeat: none
tile
  rotate: false
  xy: 0,0
  size: 8,8
  orig: 8,8
  offset: 0,0
  index: -1""")
        png=p.evaluate("()=>{const c=document.createElement('canvas');c.width=c.height=8;return c.toDataURL().split(',')[1]}")
        (root/'sheet.png').write_bytes(base64.b64decode(png))
        def pick():
            (root/'test.json').write_text(json.dumps(rig))
            with p.expect_file_chooser() as chooser:
                tool(p,'对照 Spine 再导入…')
            chooser.value.set_files(str(root))
            p.wait_for_selector('#separateRig')
        pick()
        p.click('#separateRig')
        p.wait_for_function("document.querySelectorAll('[data-pu-open-tab]').length===3&&!app.inert")
        rig['animations']['walk']={}
        pick()
        assert p.locator('[data-append]:disabled').count()==1
        p.check('[data-append]:enabled')
        p.click('#appendMotion')
        assert [a['name'] for a in scene(p)['animations']]==['pose','walk']
        helpers['reopen'](p)
        assert p.locator('#actionSelect option').count()==2
        print('PASS real Spine folder, independent scene, skip existing, append and reload')


if __name__=='__main__':
    handler=partial(helpers['Static'],directory=str(Path(__file__).resolve().parents[1]/'dist'))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='msedge')
        page=browser.new_page(viewport={'width':1440,'height':900},service_workers='block')
        page.set_default_timeout(5000)
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='networkidle')
        try:
            check(page)
            assert not errors,errors
        finally:
            if errors:
                print(errors)
            browser.close()
            server.shutdown()

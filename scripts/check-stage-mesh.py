"""Offline Edge workflow for the main-canvas mesh tools, using an isolated project."""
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


def first_vertex(page):
    # Read the rendered marker, independent of auto-fit zoom or panel layout.
    return page.locator('#stageCanvas').evaluate('''canvas=>{
      const {width,height}=canvas,box=canvas.getBoundingClientRect();
      const data=canvas.getContext('2d').getImageData(0,0,width,height).data;
      for(let i=0;i<data.length;i+=4)if(data[i]===255&&data[i+1]===228&&data[i+2]===199)
        return [box.x+(i/4%width)*box.width/width,box.y+Math.floor(i/4/width)*box.height/height+2];
      throw Error('No vertex marker was rendered');
    }''')


def check(p):
    slot=p.evaluate('''async()=>{
      const {createProject}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const {newPreset,addNode,addImageNode}=await import('./asset-model.js');
      const {editableSurface,paintInfluence,writeDeform}=await import('./mesh-editor.js');
      const doc=newPreset('generic','袖口',512,512,null,{rootKind:'group'});
      addNode(doc,'bone','root','手臂','arm',0,0);
      const c=document.createElement('canvas');c.width=128;c.height=80;
      const ctx=c.getContext('2d');ctx.fillStyle='#ce8240';ctx.fillRect(0,0,128,80);
      addImageNode(doc,'root',{src:c.toDataURL(),name:'布',width:128,height:80},0,0,1);
      const layer=doc.layers[0],clip=doc.animations[0];
      layer.surface=editableSurface(doc,layer.id);
      for(const row of layer.surface.weights)paintInfluence(row,'arm',.25);
      clip.tracks.arm=[{time:0,rotation:12},{time:.5,rotation:25}];
      writeDeform(clip,layer.id,.5,Array(16).fill(0),true);
      const bad={...structuredClone(clip),id:'bad',name:'局部翻面'};
      const deltas=Array(16).fill(0);deltas[9]=deltas[11]=-120;
      writeDeform(bad,layer.id,.4,deltas,true);
      doc.animations.push(bad);
      await saveProjectWorkspace(createProject(doc));
      return layer.bone;
    }''')
    helpers['reopen'](p)
    p.click(f'[data-bone="{slot}"] .tree-name')
    tool(p,'画布网格编辑')
    p.wait_for_selector('#stageMeshMode')
    p.check('#stageMeshSolo')
    x,y=first_vertex(p)
    p.mouse.move(x,y)
    p.mouse.down()
    p.mouse.move(x+12,y+18,steps=3)
    p.keyboard.press('Escape')
    p.mouse.up()
    p.select_option('#stageMeshMode','weight')
    p.select_option('#stageMeshBone','arm')
    p.mouse.click(x,y)
    weighted=scene(p)
    layer=weighted['layers'][0]
    def keys(doc):
        return doc['animations'][0]['meshMotion']['deform'][layer['id']]
    assert len(keys(weighted))==1 and keys(weighted)[0]['time']==.5
    assert max(row[1]['weight'] for row in layer['surface']['weights'])>.55
    p.select_option('#stageMeshMode','deform')
    x,y=first_vertex(p)
    p.mouse.move(x,y)
    p.mouse.down()
    p.mouse.move(x+10,y+12,steps=3)
    p.mouse.up()
    deformed=scene(p)
    assert len(keys(deformed))==2 and any(keys(deformed)[0]['values'])
    assert deformed['layers'][0]['surface']==layer['surface']
    p.keyboard.press('Escape')
    p.wait_for_selector('#stageMeshMode',state='detached')
    p.keyboard.press('Control+z')
    assert keys(scene(p))==keys(weighted)
    p.keyboard.press('Control+y')
    assert keys(scene(p))==keys(deformed)
    print('PASS isolated posed mesh, Esc, binding and deformation, undo/redo')

    tool(p,'网格检查…')
    p.select_option('#auditClip','bad')
    p.click('#auditFirst')
    p.wait_for_selector('#stageMeshMode')
    assert '#2' in p.inner_text('#stageMeshHint')
    assert p.input_value('#actionSelect')=='bad' and p.inner_text('#timeDisplay').startswith('0.40')
    p.click('#stageMeshDone')
    tool(p,'顶点变形…')
    p.click('#deformReset')
    p.click('#deformSave')
    deformed=scene(p)
    tool(p,'网格检查…')
    p.select_option('#auditClip','bad')
    p.click('#auditRun')
    p.wait_for_function("auditStatus.textContent.includes('0 项异常')")
    assert p.is_disabled('#auditFirst') and p.locator('#auditIssues button').count()==0
    p.click('#closeDialogBtn')
    print('PASS cross-clip audit, first issue, selected vertex, repair and recheck')

    def insert():
        box=p.locator('#meshView').bounding_box()
        p.mouse.click(box['x']+.63*box['width'],box['y']+.43*box['height'])
        p.wait_for_function("meshStats.textContent.includes('5 个点')")
        assert '已对照 2 个动作' in p.inner_text('#meshHint')
        assert p.is_disabled('#meshRemove')
    tool(p,'自由网格…')
    insert()
    p.click('#meshUndo')
    assert '4 个点' in p.inner_text('#meshStats')
    insert()
    p.click('#meshCancel')
    tool(p,'自由网格…')
    assert '4 个点' in p.inner_text('#meshStats')
    insert()
    p.click('#meshApply')
    saved=scene(p)
    assert len(saved['layers'][0]['surface']['triangles'])==4
    for i,a in enumerate(saved['animations']):
        changed=a['meshMotion']['deform'][layer['id']]
        old=deformed['animations'][i]['meshMotion']['deform'][layer['id']]
        assert len(changed)==len(old)
        for before,after in zip(old,changed):
            assert len(after['values'])==20 and after['values'][:16]==before['values']
    p.keyboard.press('Control+z')
    restored=scene(p)
    assert restored['layers'][0]['surface']==layer['surface']
    assert restored['animations']==deformed['animations']
    p.keyboard.press('Control+y')
    assert scene(p)['animations']==saved['animations']
    helpers['reopen'](p)
    p.click(f'[data-bone="{slot}"] .tree-name')
    tool(p,'自由网格…')
    assert '5 个点' in p.inner_text('#meshStats')
    print('PASS animated split, local undo, cancel, all key widths and reload')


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

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import sys

from playwright.sync_api import expect, sync_playwright


class QuietStatic(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def open_workspace(page):
    page.reload(wait_until='networkidle')
    page.locator('[data-pm-open]').first.dblclick()
    page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')


def open_library(page):
    page.click('#dockTab-tools')
    page.click('[data-editor-tool="animation.poses"]')
    page.wait_for_selector('#poseProof')


def saved_clip(page):
    page.click('#saveBtn')
    page.wait_for_function("saveState.textContent==='已保存到项目'")
    return page.evaluate('''async () => {
      const workspace=await (await import('./project-store.js')).loadProjectWorkspace();
      return workspace.assets[workspace.documents[workspace.activeDocumentId].assetId].scene.animations[0];
    }''')


def check_pose_library(page, url):
    page.goto(url, wait_until='networkidle')
    page.evaluate('''async () => {
      const {createProject}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const {newPreset,addNode}=await import('./asset-model.js');
      const scene=newPreset('generic','姿势试片',400,300,null,{rootKind:'group'});
      addNode(scene,'bone','root','LeftUpperArm','arm_a',80,140);
      addNode(scene,'bone','root','RightUpperArm','arm_b',320,140);
      const clip=scene.animations[0];clip.loop=false;
      clip.tracks.arm_a=[{time:0,x:6,y:10,rotation:14},{time:.75,x:50,y:20,rotation:40}];
      clip.tracks.arm_b=[{time:0,x:12,y:7,rotation:-3,opacity:.4,easing:'bezier',curve:[.1,0,.7,1]},
        {time:.75,y:25,opacity:.9,channels:['y','opacity'],fieldEasing:{opacity:{easing:'step'}}}];
      clip.events=[{time:.35,name:'contact'}];
      clip.phases=[{time:.25,name:'目标帧'}];
      await saveProjectWorkspace(createProject(scene));
    }''')
    open_workspace(page)
    original=saved_clip(page)
    page.fill('#trackSearch','arm_a')
    page.click('[data-track="arm_a"]')
    page.fill('#trackSearch','')
    open_library(page)
    page.select_option('#poseReference','0.75')
    expect(page.locator('#poseResultLabel')).to_have_text('右侧当前帧')
    assert page.locator('#poseProof').evaluate('''c=>{
      const ctx=c.getContext('2d'), half=c.width/2;
      const a=ctx.getImageData(0,0,half,c.height).data,b=ctx.getImageData(half,0,half,c.height).data;
      return a.some((v,i)=>v!==b[i])&&a.some(v=>v>0)&&b.some(v=>v>0);
    }''')
    page.focus('#poseCopy')
    page.keyboard.press('Control+c')
    expect(page.locator('#poseList')).to_have_value('clipboard')
    page.keyboard.press('Escape')
    page.click('#togglePhases')
    page.click('[data-phase-time="0.25"]')
    open_library(page)
    expect(page.locator('#poseList')).to_have_value('clipboard')
    page.check('#poseMirror')
    page.click('details:has(#posePairs) summary')
    pair=page.locator('#posePairs input').first
    expect(pair).to_have_attribute('placeholder','自动 · arm_b')
    pair.fill('missing')
    expect(page.locator('#poseApply')).to_be_disabled()
    expect(page.locator('#poseStatus')).to_contain_text('缺少 missing')
    page.click('#poseResetPairs')
    expect(page.locator('#poseApply')).to_be_enabled()
    for field in ['x','y','sx','sy','opacity']:
        page.uncheck(f'#poseFields input[value="{field}"]')
    expect(page.locator('#poseStatus')).to_contain_text('1 个通道')
    page.focus('#poseApply')
    page.keyboard.press('Control+v')
    page.wait_for_selector('#poseProof',state='detached')
    applied=saved_clip(page)
    assert applied['events']==original['events']
    assert applied['tracks']['arm_a']==original['tracks']['arm_a']
    assert applied['tracks']['arm_b'][::2]==original['tracks']['arm_b']
    assert applied['tracks']['arm_b'][1]=={'time':.25,'rotation':-14,'channels':['rotation'],'easing':'smooth'}
    page.keyboard.press('Control+z')
    assert saved_clip(page)==original
    page.keyboard.press('Control+y')
    assert saved_clip(page)==applied
    open_workspace(page)
    assert saved_clip(page)==applied
    page.fill('#trackSearch','arm_a')
    page.click('[data-track="arm_a"]')
    page.fill('#trackSearch','')
    open_library(page)
    expect(page.locator('#poseList')).to_have_value('')
    page.fill('#poseName','复查保存姿势')
    page.click('#poseSave')
    expect(page.locator('#poseList option').first).to_have_text('复查保存姿势')
    page.keyboard.press('Escape')
    open_workspace(page)
    open_library(page)
    expect(page.locator('#poseList option').first).to_have_text('复查保存姿势')
    page.click('#poseRemove')
    expect(page.locator('#poseList option')).to_have_count(0)
    print('PASS comparison pixels, keyboard copy/paste across frames, name pairing/reset, sparse channel, event preservation, undo/redo, reload and durable saved poses')


if __name__=='__main__':
    handler=partial(QuietStatic,directory=str(Path(sys.argv[1]).resolve()/'dist'))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='msedge',headless=True)
        page=browser.new_page(viewport={'width':1440,'height':900},service_workers='block')
        page.set_default_timeout(6000)
        errors=[]
        page.on('pageerror',lambda error: errors.append(str(error)))
        try:
            check_pose_library(page,f'http://127.0.0.1:{server.server_port}/')
            assert not errors,errors
        finally:
            if errors:
                print(errors)
            browser.close()
            server.shutdown()

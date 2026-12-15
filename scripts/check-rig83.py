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


def check_rig(page,url):
    page.goto(url,wait_until='networkidle')
    page.evaluate('''async()=>{
      const {createProject}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const {newPreset,addNode}=await import('./asset-model.js');
      const scene=newPreset('generic','约束试片',400,300,null,{rootKind:'group'});
      for(const [id,parent,x,y] of [['arm','root',80,140],['mid','arm',120,140],['hand','mid',160,140],['other','root',310,120]]){
        const n=addNode(scene,'bone',parent,id,id,x,y);n.tipX=x+40;n.tipY=y;
      }
      const clip=scene.animations[0];clip.loop=false;clip.duration=1;
      clip.tracks.arm=[{time:0,x:1,rotation:0},{time:1,x:2,rotation:12}];
      clip.tracks.hand=[{time:0,rotation:0},{time:1,rotation:-12}];
      clip.events=[{time:.35,name:'contact'}];
      await saveProjectWorkspace(createProject(scene));
    }''')
    open_workspace(page)
    def menu(label,section='工具'):
        page.locator('#appMenuBar').get_by_role('menuitem',name=section,exact=True).click()
        page.get_by_role('menuitem',name=label+'…',exact=True).click()
    def select(node):
        page.fill('#trackSearch',node)
        page.click('[data-track="'+node+'"]')
        page.fill('#trackSearch','')
    def save():
        page.click('#saveBtn')
        page.wait_for_function("saveState.textContent==='已保存到项目'")
        return page.evaluate('''async()=>{
          const w=await (await import('./project-store.js')).loadProjectWorkspace();
          return w.assets[w.documents[w.activeDocumentId].assetId].scene;
        }''')
    select('hand')
    initial=save()
    menu('批量调整绑定骨骼')
    page.fill('#batchLength','125')
    page.click('#applyBones')
    changed=save()
    hand=next(n for n in changed['bones'] if n['id']=='hand')
    assert hand['tipX']-hand['x']==50
    page.keyboard.press('Control+z')
    assert save()['bones']==initial['bones']
    select('hand')
    menu('镜像绑定骨骼')
    page.select_option('#mirrorBone0','other')
    page.click('#applyMirrorBones')
    assert next(n for n in save()['bones'] if n['id']=='other')['x']==240
    page.keyboard.press('Control+z')
    select('hand')
    menu('多关节 IK 与约束')
    page.fill('#chainCount','3')
    page.fill('#chainX','142')
    page.fill('#chainY','211')
    expect(page.locator('#chainStatus')).to_contain_text('3 个受控节点')
    c=page.locator('#chainView').bounding_box()
    page.mouse.move(c['x']+c['width']*.5,c['y']+c['height']*.7)
    page.mouse.down()
    page.mouse.move(c['x']+c['width']*.6,c['y']+c['height']*.65,steps=4)
    page.mouse.up()
    assert float(page.input_value('#chainX'))!=142
    page.click('#chainApply')
    modified=save()
    assert modified['animations'][0]['tracks']['mid'][0]['channels']==['rotation']
    page.keyboard.press('Control+z')
    assert save()['animations']==initial['animations']
    select('hand')
    menu('多关节 IK 与约束')
    page.fill('#chainCount','3')
    page.fill('#chainX','145')
    page.fill('#chainY','185')
    page.click('[data-rule="limit"]')
    page.click('[data-rule="aim"]')
    page.select_option('#ruleGoal2','other')
    page.locator('[data-kind="aim"] [data-move="up"]').click()
    assert page.locator('.chain-rule').first.get_attribute('data-kind')=='aim'
    page.click('details:has(#chainBake) summary')
    page.fill('#chainFrom','0.1')
    page.fill('#chainTo','0.8')
    page.click('#chainBake')
    page.wait_for_selector('#chainView',state='detached')
    baked=save()
    assert len(baked['animations'])==2
    assert baked['animations'][0]==initial['animations'][0]
    assert baked['animations'][1]['events']==initial['animations'][0]['events']
    select('arm')
    page.click('#trajectoryToggle')
    expect(page.locator('#trajectoryToggle')).to_have_attribute('aria-pressed','true')
    page.click('#trajectoryToggle',button='right')
    page.get_by_text('节点轴心',exact=True).last.click()
    expect(page.locator('#trajectoryToggle')).to_have_attribute('title','运动轨迹 · 轴心 · 右键切换取样点')
    menu('局部动作复用','动画')
    page.fill('#reuseAt','0')
    page.fill('#reuseStart','0')
    page.fill('#reuseEnd','0.4')
    page.click('#bakeConfirm')
    expect(page.locator('#bakeHelp')).to_contain_text('已有关键帧')
    page.check('#reuseOverwrite')
    page.click('#bakeConfirm')
    page.wait_for_selector('#reuseFields',state='detached')
    copied=save()
    assert len(copied['animations'])==3
    assert copied['animations'][:2]==baked['animations']
    assert copied['animations'][2]['events']==initial['animations'][0]['events']
    open_workspace(page)
    assert save()['animations']==copied['animations']
    print('PASS binding length, mirror, IK drag, sparse keys, undo, order, bake, path, conflicts, branch reuse, persistence')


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
            check_rig(page,f'http://127.0.0.1:{server.server_port}/')
            assert not errors,errors
        finally:
            if errors:
                print(errors)
            browser.close()
            server.shutdown()

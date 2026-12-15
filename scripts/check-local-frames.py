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
      const {newPreset,addNode}=await import('./asset-model.js');
      function make(name){
        const scene=newPreset('generic',name,512,512,null,{rootKind:'group'});
        addNode(scene,'bone','root','手臂','arm',0,0);
        const a=scene.animations[0],t=23/30;
        a.events=[{name:'contact',time:.2},{name:'contact',time:t}];
        a.tracks.arm=[{time:t,x:2,y:3,rotation:14,scaleX:1,scaleY:1,opacity:.8}];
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

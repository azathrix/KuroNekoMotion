"""Headless Edge acceptance for hand-drawn picture exposures."""
import re
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from runpy import run_path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


here=Path(__file__).resolve().parent
static=run_path(str(here/'check-local-frames.py'))['Static']


def check(page):
    page.evaluate('''async()=>{
        const {newPreset,addImageNode}=await import('./asset-model.js');
        const {createProject}=await import('./project-model.js');
        const {saveProjectWorkspace}=await import('./project-store.js');
        const scene=newPreset('effect','手绘曝光验收',192,192,null,{rootKind:'group'});
        const c=document.createElement('canvas');c.width=64;c.height=32;
        const ctx=c.getContext('2d');
        ctx.fillStyle='#f00';ctx.fillRect(0,0,32,32);
        ctx.fillStyle='#00f';ctx.fillRect(32,0,32,32);
        addImageNode(scene,'root',{name:'图集',src:c.toDataURL(),width:64,height:32},96,96,1);
        await saveProjectWorkspace(createProject(scene,{name:'手绘曝光验收'}));
    }''')

    def reopen():
        page.reload(wait_until='networkidle')
        page.locator('[data-pm-open]').first.dblclick()
        page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')

    reopen()
    page.locator('#treeList').get_by_text('图集',exact=True).click()
    page.locator('.image-import summary').click()
    page.locator('#imageHoldFrames').fill('12')
    page.locator('#imageHoldFrames').dispatch_event('change')
    page.locator('#imageAtlas').click()
    page.locator('#imageAtlasColumns').fill('2')
    page.locator('#imageAtlasCount').fill('2')
    page.locator('#imageAtlasApply').click()
    cell=page.locator('[data-image-key]')
    expect(cell).to_have_count(2)
    assert cell.first.locator('canvas').evaluate('c=>c.getContext("2d").getImageData(28,22,1,1).data[0]')==255
    assert cell.nth(1).locator('canvas').evaluate('c=>c.getContext("2d").getImageData(28,22,1,1).data[2]')==255
    initial_exposure=cell.first.get_attribute('title')
    edge=cell.nth(1).locator('[data-image-edge]')
    edge.scroll_into_view_if_needed()
    box=edge.bounding_box();x=box['x']+box['width']/2;y=box['y']+box['height']/2
    page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+70,y,steps=4);page.mouse.up()
    assert cell.first.get_attribute('title')!=initial_exposure
    cell.first.click(button='right')
    page.get_by_role('menuitem',name='在此插入透明空帧',exact=True).click()
    blank=page.locator('[data-image-empty]')
    expect(blank).to_have_count(1)
    expect(blank).to_have_attribute('title',re.compile('透明空帧'))
    key_times=cell.evaluate_all('els=>els.map(e=>e.title.split(String.fromCharCode(183))[1].trim())')
    assert len(key_times)==4
    page.keyboard.press('Control+z')
    expect(blank).to_have_count(0)
    page.locator('#redoBtn').click()
    expect(blank).to_have_count(1)
    page.locator('#saveBtn').click()
    expect(page.locator('#saveState')).to_contain_text('已保存')
    reopen()
    expect(blank).to_have_count(1)
    assert key_times==cell.evaluate_all('els=>els.map(e=>e.title.split(String.fromCharCode(183))[1].trim())')


if __name__=='__main__':
    with ThreadingHTTPServer(('127.0.0.1',0),partial(static,directory=str(here.parent/'dist'))) as server,sync_playwright() as pw:
        Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='msedge',headless=True)
        page=browser.new_page(viewport={'width':1440,'height':960},service_workers='block')
        page.set_default_timeout(6000)
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        try:
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='networkidle')
            check(page)
            assert not errors,errors
            print('PASS Edge headless hand-drawn exposures')
        finally:
            if errors:print(errors)
            browser.close()
            server.shutdown()

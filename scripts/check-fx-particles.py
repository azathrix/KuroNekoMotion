from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from runpy import run_path
from threading import Thread
from playwright.sync_api import expect, sync_playwright

root=Path(__file__).resolve().parents[1]
static=run_path(str(root/'scripts'/'check-local-frames.py'))['Static']
saved_scene=run_path(str(root/'scripts'/'check-inspector.py'))['saved_scene']
with ThreadingHTTPServer(('127.0.0.1',0),partial(static,directory=str(root/'dist'))) as server,sync_playwright() as pw:
    Thread(target=server.serve_forever,daemon=True).start()
    browser=pw.chromium.launch(channel='msedge',headless=True)
    try:
        page=browser.new_page(viewport={'width':1440,'height':900},service_workers='block')
        page.set_default_timeout(8000)
        page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='networkidle')
        page.click('#pmExamples')
        page.click('#pmOpenSlash')
        page.click('#pmCreateConfirm')
        page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready',timeout=10000)
        page.click('#dockTab-inspector')
        particle=page.locator('[data-track]').filter(has_text='刃尖 · 飞散星屑').get_attribute('data-track')
        burst=page.locator('[data-track]').filter(has_text='亮点 · 短促爆发').get_attribute('data-track')
        page.locator(f'[data-fx-window-lane="{particle}"] [data-fx-edge=move]').click()
        expect(page.locator('#logicalNodeName')).to_have_value('刃尖 · 飞散星屑')
        page.select_option('#fx-param-space','world')
        page.click('[data-fx-section=particle-life] > summary')
        curve=page.locator('[data-particle-life=intensity]')
        curve.fill('1 2 1')
        curve.press('Tab')
        random=page.locator('[data-particle-random=intensity]')
        random.fill('.4 1')
        random.press('Tab')
        page.click('[data-fx-section=sub-emitter] > summary')
        page.select_option('#fx-sub-emitter',burst)
        page.click('[data-fx-section=particle-trail] > summary')
        page.select_option('#fx-particle-trail','on')
        expect(page.locator('#fx-particle-trail-life')).to_have_value('0.2')
        page.click('#undoBtn')
        expect(page.locator('#fx-particle-trail')).to_have_value('off')
        page.click('#redoBtn')
        expect(page.locator('#fx-particle-trail')).to_have_value('on')
        page.keyboard.press('Control+s')
        config=next(node['emitter'] for node in saved_scene(page)['bones'] if node['id']==particle)
        assert config['space']=='world' and config['particleLife']['intensity']=={'curve':[1,2,1],'random':[.4,1]},config
        assert config['subEmitter']=={'target':burst,'count':3} and config['particleTrail']=={'life':.2,'width':4,'samples':8},config
        assert not page.page_errors(),page.page_errors()
        print('PASS headless Edge edits space, lifetime, child and trail controls, undo/redo and saved project data')
    finally:
        browser.close()
        server.shutdown()

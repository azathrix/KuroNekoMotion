"""Headless checks for the authoring workflow on the local web editor."""
import argparse
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright

helpers = runpy.run_path(str(Path(__file__).with_name('check-inspector.py')))

def field_keys(p):
    p.select_option('#actionSelect', 'idle')
    p.fill('#layerSearch', '风 3')
    p.click('[data-bone="silk2"] .tree-name')
    p.focus('#timelineTracks')
    p.keyboard.press('g')
    p.fill('#goFrame', '7')
    p.keyboard.press('Enter')
    p.click('#autoKeyBtn')
    p.fill('#nodeSceneOpacity','52')
    p.press('#nodeSceneOpacity','Tab')
    p.wait_for_selector('#nodeSceneOpacity[data-key-state=current]')
    p.locator('label:has(#nodeSceneOpacity)>span').click(button='right')
    p.get_by_role('menuitem',name='查看属性曲线').click()
    assert p.input_value('#channel') == 'opacity'
    assert p.locator('[data-bid=silk2] [data-ki]').count() > 0
    p.keyboard.press('Control+z')
    p.wait_for_selector('#nodeSceneOpacity:not([data-key-state=current])')
    p.keyboard.press('Control+y')
    p.wait_for_selector('#nodeSceneOpacity[data-key-state=current]')
    for item in ['工具','纹理查重与替换…']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    assert p.locator('.modal-body details').count()>0
    p.keyboard.press('Escape')
    scene=helpers['saved_scene'](p)
    keys=next(a for a in scene['animations'] if a['id']=='idle')['tracks']['silk2']
    assert any(k.get('channels')==['opacity'] and k.get('opacity')==.52 for k in keys)
    print('PASS texture audit, frame jump, independent opacity, curve navigation, history and save')

def draw_chain(p):
    for item in ['工具','连续画骨']:
        p.get_by_role('menuitem',name=item,exact=True).click()
    box=p.locator('#stageCanvas').bounding_box()
    x,y=box['x']+box['width']*.35,box['y']+box['height']*.4
    for dx,dy in [(80,20),(36,70)]:
        p.mouse.move(x,y);p.mouse.down();x+=dx;y+=dy;p.mouse.move(x,y,steps=5);p.mouse.up()
    p.keyboard.press('Escape')
    scene=helpers['saved_scene'](p)
    a,b=scene['bones'][-2:]
    assert b['parent']==a['id'] and abs(b['x']-a['tipX'])<1e-5 and abs(b['y']-a['tipY'])<1e-5,(a,b)
    print('PASS continuous bone drawing and joint continuity')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url',default='http://127.0.0.1:3000/')
    parser.add_argument('--channel',default='msedge')
    args=parser.parse_args()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel or None,headless=True)
        try:
            p=helpers['open_example'](browser,'Demo',args)
            field_keys(p)
            draw_chain(p)
            assert not p.page_errors(),p.page_errors()
        finally:
            browser.close()

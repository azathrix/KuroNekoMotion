"""Headless Edge acceptance for the Atelier Motion stage through its real editor menu."""
import base64
import json
import argparse
import re
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from runpy import run_path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


here = Path(__file__).resolve().parent
static = run_path(str(here / 'check-local-frames.py'))['Static']


def fixture(page):
    return page.evaluate('''async () => {
        const {newPreset,addNode,addImageNode}=await import('./asset-model.js');
        const {addArc}=await import('./fx-arc.js');
        const {createProject,addPreset}=await import('./project-model.js');
        const {saveProjectWorkspace}=await import('./project-store.js');
        const actor=newPreset('character','舞台测试角色',320,256,null,{rootKind:'group'});
        const local=document.createElement('canvas');
        local.width=60;local.height=110;
        const g=local.getContext('2d');
        g.fillStyle='#377d89';g.fillRect(5,7,50,100);
        const body=addImageNode(actor,'root',{name:'角色',src:local.toDataURL(),width:60,height:110},160,128,1).id;
        const socket=addNode(actor,'anchor','root','手部','socket',184,111);
        socket.setupTransform={x:0,y:0,sx:1.5,sy:.7,rotation:25};
        const move=[{time:0,x:0,y:0,rotation:0},{time:.8,x:35,y:-22,rotation:20}];
        actor.animations=[{id:'attack',name:'进攻',duration:1,loop:false,tracks:{socket:move,[body]:move},events:[{time:.28,name:'hit'}]},
            {id:'reverse',name:'反向',duration:1,loop:false,tracks:{socket:move.map(k=>({...k,x:-k.x})),[body]:move.map(k=>({...k,x:-k.x}))},events:[{time:.34,name:'hit'}]}];
        const fx=newPreset('effect','舞台测试特效',256,256,null,{rootKind:'group'});
        const {layer,node}=addArc(fx,{radius:48,thickness:18});
        fx.fxMaterials={gold:{name:'金白',color:'#ffce7c'},blue:{name:'蓝白',color:'#6aaaff'}};
        layer.fxMaterial={id:'gold',overrides:{}};
        addNode(fx,'emitter','root','火花','spark',128,128).emitter.burst=8;
        const effects={spark:[{start:0,end:.6}]};
        fx.animations=[{id:'sweep',name:'横扫',duration:.9,loop:false,tracks:{},effects,events:[{time:.2,name:'contact'}]},
            {id:'block',name:'格挡',duration:.3,loop:false,tracks:{[node.id]:[{time:0,opacity:0}]},effects:{spark:[{start:0,end:.06}]},events:[{time:0,name:'block'}]},
            {id:'clash',name:'拼刀',duration:.5,loop:false,tracks:{[node.id]:[{time:0,opacity:0}]},effects:{spark:[{start:0,end:.1}]},events:[{time:0,name:'clash'}]}];
        const p=addPreset(createProject(actor,{name:'联合预览验收',assetId:'actor'}),fx,{assetId:'effect',path:'演出/粒子/效果.atelier.json',open:false});
        await saveProjectWorkspace(p);
        return JSON.stringify(p.assets.actor.scene);
    }''')


def check(page, level):
    source = fixture(page)
    page.reload(wait_until='networkidle')
    page.locator('[data-pm-open]').first.dblclick()
    page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    page.locator('#appMenuBar').get_by_role('menuitem', name='工具', exact=True).click()
    page.get_by_role('menuitem', name='角色与特效联合预览…', exact=True).click()

    def field(name):
        return page.locator(f'.fx-stage [data-role={name}]')

    canvas = page.locator('.fx-stage canvas')
    expect(field('effectClip')).to_have_value('sweep')
    expect(field('characterClip')).to_have_value('attack')
    expect(field('offset')).to_have_value('-12')

    def seek(value):
        field('seek').evaluate('''(el,value)=>{
            el.value=String(value);el.dispatchEvent(new Event('input',{bubbles:true}));
        }''', value)

    def image():
        return canvas.evaluate('c=>c.toDataURL()')

    def drag(target, dx, dy, cancel=False):
        field('point').select_option(target)
        canvas.scroll_into_view_if_needed()
        box = canvas.bounding_box()
        x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=5)
        if cancel:
            page.keyboard.press('Escape')
        page.mouse.up()

    seek(.3)
    field('material').select_option('gold')
    gold = image()
    for role in ('character','effect','material'):
        field(role).locator('..').locator('.resource-browse').click()
        picker=page.locator('.resource-picker')
        if role!='material':
            expect(picker).to_have_attribute('data-kind','preset')
            picker.get_by_role('button',name='演出',exact=True).click()
            expect(picker.locator('[role=option]')).to_have_count(1)
            picker.get_by_role('button',name='粒子',exact=True).click()
            expect(picker.locator('[role=option]')).to_contain_text('舞台测试特效')
            page.keyboard.press('Escape')
            expect(field('effectClip')).to_have_value('sweep')
            assert image() == gold, 'browsing scenes changed the current preview'
        else:
            expect(picker).to_have_attribute('data-kind','material')
            picker.get_by_text('蓝白',exact=True).dblclick()
            expect(field('material')).to_have_value('blue')
            chosen = image()
    field('material').select_option('gold')
    assert image() == gold
    field('material').select_option('blue')
    cool = image()
    assert cool == chosen, 'picker and dropdown rendered different frames'
    assert gold != cool
    seek(.56)
    seek(.3)
    assert image() == cool, 'same time and seed produced different pixels'
    drag('contact', 46, -20)
    moved = image()
    assert moved != cool
    drag('contact', 34, 20, cancel=True)
    assert image() == moved
    drag('time', 40, 0)
    assert int(field('offset').input_value()) > -12
    field('characterClip').select_option('reverse')
    expect(field('effectClip')).to_have_value('sweep')

    if level >= 15:
        field('mode').select_option('follow')
        seek(.35)
        before = image()
        drag('anchor', 18, 18)
        assert image() != before
    if level >= 16:
        field('mode').select_option('locked')
    if level >= 17:
        field('mode').select_option('detach')
    if level >= 18:
        field('reset').click()
        field('start').click()
        seek(.45)
        field('contact').click()
        expect(field('status')).to_contain_text('接触 1')
        field('stop').click()
        expect(field('status')).not_to_contain_text('粒子 0')
        field('clear').click()
        expect(field('status')).to_contain_text('实例 0')
    if level >= 19:
        field('reset').click()
        field('speed').select_option('0.5')
        field('play').click()
        expect(field('time')).not_to_have_text(re.compile(r'^0.000 s'))
        field('play').click()
        before = field('time').inner_text()
        page.wait_for_timeout(120)
        assert field('time').inner_text() == before
        field('frame').click()
        assert field('time').inner_text() != before
        field('back').click()
        assert field('time').inner_text() == before
    if level >= 23:
        def role_matrix():
            return canvas.evaluate('''c=>{
                const ctx=c.getContext('2d'),draw=ctx.drawImage;
                let matrix;
                ctx.drawImage=function(image,...args){
                    if(image.width===60&&image.height===110)matrix=ctx.getTransform().toFloat64Array();
                    return draw.call(this,image,...args);
                };
                try{
                    const seek=c.parentElement.querySelector('[data-role=seek]');
                    seek.value='.48';seek.dispatchEvent(new Event('input'));
                    return matrix&&Array.from(matrix);
                }finally{ctx.drawImage=draw;}
            }''')

        selected_role = role_matrix()
        assert selected_role
        for scenario, count in [('combo1',1),('combo2',2),('combo3',3),('combo5',5),('combo8',8),
                                ('interrupt',3),('counter',2),('clash',1)]:
            field('scenario').select_option(scenario)
            field('simulate').click()
            if scenario in ('combo8','interrupt'):
                assert role_matrix() == selected_role, 'scenario switched away from the selected role action'
            seek(30)
            expect(field('status')).to_contain_text(f'接触 {count} / {count}')
            expect(field('status')).to_contain_text('实例 0 · 粒子 0 · 拖尾 0')
            expect(field('status')).to_contain_text(f'回收 {count}')
            if scenario=='interrupt':
                expect(field('status')).to_contain_text('峰值 3')
    field('usage').locator('summary').click()
    field('scenario').select_option('interrupt')
    field('simulate').click()
    field('solo').select_option('spark')
    seek(.48)
    spark=field('usageRows').get_by_role('row',name='特效 · 火花')
    expect(spark.locator('td').first).to_have_text(re.compile(r'^[1-9]\d* / [1-9]\d*$'))
    arc=field('usageRows').get_by_role('row',name='特效 · 月牙弧面')
    if arc.count():
        expect(arc.locator('td').nth(1)).to_have_text(re.compile(r'^0 / '))
    field('solo').select_option('')
    expect(arc.locator('td').nth(1)).to_have_text(re.compile(r'^[1-9]\d* / [1-9]\d*$'))
    expect(arc.locator('td').nth(2)).to_have_text(re.compile(r'^[1-9]\d* / [1-9]\d*$'))
    seek(30)
    expect(spark.locator('td').first).to_have_text(re.compile(r'^0 / [1-9]\d*$'))
    expect(arc.locator('td').nth(2)).to_have_text(re.compile(r'^0 / [1-9]\d*$'))
    field('reset').click()
    expect(spark).to_have_count(0)
    field('usage').locator('summary').click()
    field('speed').select_option('2')
    field('scenario').select_option('combo8')
    field('measure').click()
    expect(field('measurement')).to_contain_text('记录完成',timeout=10000)
    expect(field('measurement')).to_contain_text('GPU 未测')
    expect(field('status')).to_contain_text('接触 8 / 8')
    with page.expect_download() as transfer:
        field('report').click()
    report=json.loads(transfer.value.path().read_text(encoding='utf-8'))
    assert report['completed'] and report['scenario']=='combo8' and report['backend']=='Canvas 2D'
    assert report['gpu']=='未测' and report['device']['userAgent']
    assert report['ending']=={'instances':0,'particles':0,'ribbons':0}
    assert len(report['frames'])>2
    assert all(f['rafIntervalMs'] is None and f['sampleMs']>=0 and f['submitMs']>=0 for f in report['frames'])
    for sample in ('sweep','heavy'):
        field('reset').click()
        field('comparisonSample').select_option(sample)
        expect(field('comparison')).to_be_enabled()
        field('offset').fill('-12')
        field('offset').dispatch_event('change')
        seek(.40)
        before=field('time').inner_text(),field('seed').input_value()
        renders={}
        for variant in ('none','body','gold','azure'):
            field('comparison').select_option(variant)
            renders[variant]=image()
            assert (field('time').inner_text(),field('seed').input_value())==before
            if variant in ('none','body'):
                expect(field('status')).to_contain_text('粒子 0')
            else:
                expect(field('status')).not_to_contain_text('粒子 0')
        assert len(set(renders.values()))==4, f'{sample} comparison modes drew identical frames'
        field('comparison').select_option('gold')
        assert image()==renders['gold']
    field('comparisonSample').select_option('')
    expect(field('material')).to_be_enabled()
    assert canvas.evaluate('c=>[c.width,c.height]')==[1920,1080]
    seek(.4)
    field('background').select_option('dark')
    dark=image()
    field('background').select_option('light')
    assert image()!=dark
    png=page.evaluate('''()=>{
        const c=document.createElement('canvas'),ctx=c.getContext('2d');
        ctx.fillStyle='#603020';ctx.fillRect(0,0,c.width,c.height);
        return c.toDataURL().split(',')[1];
    }''')
    field('backgroundFile').set_input_files({'name':'test-scene.png','mimeType':'image/png','buffer':base64.b64decode(png)})
    expect(field('background')).to_have_value('image')
    drag('camera',42,21)
    drag('contact',-36,12)
    field('seed').fill('203')
    field('seed').dispatch_event('change')
    expected=image()
    camera_x,camera_y=field('cameraX').input_value(),field('cameraY').input_value()
    assert camera_x!='0' and camera_y!='0'
    field('saveConfig').click()
    expect(field('configStatus')).to_have_text('预览配置已保存')
    page.reload(wait_until='networkidle')
    page.locator('[data-pm-open]').first.dblclick()
    page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    page.locator('#appMenuBar').get_by_role('menuitem', name='工具', exact=True).click()
    page.get_by_role('menuitem', name='角色与特效联合预览…', exact=True).click()
    expect(field('time')).to_contain_text('F24')
    expect(field('cameraX')).to_have_value(camera_x)
    expect(field('cameraY')).to_have_value(camera_y)
    expect(field('seed')).to_have_value('203')
    expect(field('background')).to_have_value('image')
    assert image()==expected, 'saved framing, imported background or contact changed after reload'
    page.click('#closeDialogBtn')
    expect(page.locator('.fx-stage')).to_have_count(0)
    assert page.evaluate('''async()=>{
        const {loadProjectWorkspace}=await import('./project-store.js');
        return JSON.stringify((await loadProjectWorkspace()).assets.actor.scene)
    }''') == source, 'stage changed the original role'


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--level', type=int, default=23)
    options = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(static, directory=str(here.parent/'dist'))) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(channel='msedge', headless=True)
        page = browser.new_page(viewport={'width': 1440, 'height': 960}, service_workers='block')
        page.set_default_timeout(6000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        try:
            page.goto(f'http://127.0.0.1:{server.server_port}/', wait_until='networkidle')
            check(page, options.level)
            assert not errors, errors
            print(f'PASS Edge headless stage level {options.level}, live editing, deterministic seek and source integrity')
        finally:
            if errors:
                print(errors)
            browser.close()
            server.shutdown()

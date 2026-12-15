from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from runpy import run_path
from threading import Thread
from playwright.sync_api import expect, sync_playwright

here=Path(__file__).resolve().parents[1]
static=run_path(str(here/"scripts/check-local-frames.py"))["Static"]

with ThreadingHTTPServer(("127.0.0.1",0),partial(static,directory=str(here/"dist"))) as server,sync_playwright() as pw:
    Thread(target=server.serve_forever,daemon=True).start()
    browser=pw.chromium.launch(channel="msedge",headless=True)
    page=browser.new_page(viewport={"width":1440,"height":900},service_workers="block")
    page.set_default_timeout(7000)
    errors=[]; page.on("pageerror",lambda exc:errors.append(str(exc)))
    page.goto(f"http://127.0.0.1:{server.server_port}/",wait_until="networkidle")
    page.evaluate("""async()=>{
      const {newAsset}=await import('./asset-model.js');
      const {addArc}=await import('./fx-arc.js');
      const {createProject,addPreset,instantiateProjectAsset,saveDocument}=await import('./project-model.js');
      const {saveProjectWorkspace}=await import('./project-store.js');
      const source=newAsset('effect','Shared source',640,480,null,{rootKind:'group'});
      const arc=addArc(source);source.fxMaterials={shared:{name:'Shared palette',color:'#ffffaa',intensity:1.2}};
      arc.layer.fxMaterial={id:'shared',overrides:{}};
      const scene=newAsset('effect','Preview target',640,480,null,{rootKind:'group'});
      scene.fxMaterials={local:{name:'Own palette',color:'#ffffff'}};
      for(const label of ['Alpha target','Beta target','Gamma target']){
        const arc=addArc(scene);arc.node.name=label;
        arc.layer.fxMaterial={id:'local',overrides:{}};
      }
      let p=addPreset(createProject(source,{assetId:'source'}),scene,{assetId:'stage'});
      p=instantiateProjectAsset(p,'stage','source',{x:420,y:230}).project;
      await saveProjectWorkspace(saveDocument(p,'stage'));
    }""")
    page.reload(wait_until="networkidle")
    page.locator("[data-pm-open]").first.dblclick()
    page.wait_for_selector("#app:not([inert]) #canvasWrap.is-ready")
    page.click("#dockTab-inspector")
    def row(name):
        return page.locator(".tree-name").filter(has_text=name).first
    def select(name):
        row(name).click()
    def change(selector,value):
        item=page.locator(selector)
        item.fill(str(value))
        if item.get_attribute("type")!="color":
            item.press("Tab")
    def batch_select():
        select("Alpha target")
        row("Beta target").click(modifiers=["Control"])
    def material(scope):
        return page.locator("[data-fxm-ref] option:checked").filter(has_text=scope)
    def saved_scene():
        return page.evaluate("""async ()=>{const {loadProjectWorkspace}=await import('./project-store.js');const p=await loadProjectWorkspace();return p.assets.stage.scene;}""")
    batch_select()
    change('[data-fxm-batch=intensity]',2.25)
    expect(page.locator('[data-fxm-batch=intensity]')).to_have_value("2.25")
    change('[data-fxm-batch=color]','#c5acee')
    expect(page.locator('[data-fxm-batch=color]')).to_have_value("#c5acee")
    page.click('[data-fxm-batch-reset]')
    expect(page.locator('[data-fxm-batch=intensity]')).to_have_value("1")
    page.click("#undoBtn")
    expect(page.locator('[data-fxm-batch=intensity]')).to_have_value("2.25")
    select("Gamma target")
    expect(page.locator('#fxm-intensity')).to_have_value("1")
    select("Alpha target")
    page.get_by_text("渐变映射",exact=True).click()
    page.check('[data-fxm-gradient]')
    page.get_by_role('button',name='添加色标',exact=True).click()
    expect(page.get_by_label('色标位置')).to_have_count(3)
    page.get_by_label('色标透明度').nth(1).fill('.38')
    page.get_by_label('色标透明度').nth(1).press('Tab')
    page.uncheck('[data-fxm-gradient]')
    expect(page.get_by_label('色标位置')).to_have_count(0)
    page.check('[data-fxm-gradient]')
    expect(page.get_by_label('色标透明度').nth(1)).to_have_value('0.38')
    page.get_by_text("附加纹理",exact=True).click()
    page.check('[id="fxm-detailEnabled"]')
    change('#fxm-detailRotation',30)
    expect(page.locator('#fxm-detailRotation')).to_have_value("30")
    # Choose a project resource with the same picker exposed in the Inspector.
    page.locator('[data-resource-kind=material] .resource-browse').click()
    page.locator('.resource-picker').get_by_text('Shared palette',exact=True).dblclick()
    expect(page.locator('#fxm-link-mode')).to_have_value("link")
    page.keyboard.press('Escape')
    expect(material('Own palette')).to_have_count(1)
    page.locator('[data-resource-kind=material] .resource-browse').click()
    page.locator('.resource-picker').get_by_text('Shared palette',exact=True).dblclick()
    page.locator('#fxm-link-form').evaluate('(form)=>form.requestSubmit()')
    expect(material('链接 · Shared palette')).to_have_count(1)
    select("Beta target")
    page.locator('[data-resource-kind=material] .resource-browse').click()
    page.locator('.resource-picker').get_by_text('Shared palette',exact=True).dblclick()
    page.select_option('#fxm-link-mode','copy')
    page.locator('#fxm-link-form').evaluate('(form)=>form.requestSubmit()')
    expect(page.locator('[data-fxm-ref] option:checked')).to_have_text('Shared palette 2')
    select("Shared source · 实例")
    change('#sc-fx-intensity',1.75)
    expect(page.locator('#sc-fx-intensity')).to_have_value('1.75')
    page.get_by_role('button',name='还原特效覆盖',exact=True).click()
    expect(page.locator('#sc-fx-intensity')).to_have_value('1')
    page.click("#undoBtn")
    expect(page.locator('#sc-fx-intensity')).to_have_value('1.75')
    page.click('#saveBtn')
    page.wait_for_function("saveState.textContent==='已保存到项目'")
    out=saved_scene()
    assert len(out["fxMaterialLinks"])==1
    assert len([x for x in out["fxMaterials"].values() if x["name"].startswith("Shared palette")])>=2
    assert next(b for b in out["bones"] if "sceneInstance" in b)["sceneInstance"]["fxOverride"]["intensity"]==1.75
    assert not errors,errors
    print("PASS batch edits/reset/undo, gradient stops, texture detail options, link/copy/cancel, child override/reset/undo and save")
    browser.close()
    server.shutdown()

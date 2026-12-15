// Headless browser smoke test. No desktop profile, user project or server needed.
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const {createCanvas}=require('@napi-rs/canvas');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../dist');
function picture(name,color,width=80,height=70){
  const canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
  ctx.fillStyle=color;ctx.fillRect(0,0,width,height);
  return {name:name+'.png',mimeType:'image/png',buffer:canvas.toBuffer('image/png')};
}

async function run(){
  const browser=await chromium.launch({headless:true,channel:process.env.KURO_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:900}}),errors=[];
  p.setDefaultTimeout(8000);
  p.on('pageerror',error=>errors.push(error.message));
  await p.route('http://localhost/**',route=>{
    const file=path.resolve(root,'.'+new URL(route.request().url()).pathname);
    return file.startsWith(root+path.sep)&&fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404});
  });
  const upload=async(selector,files)=>{
    const [chooser]=await Promise.all([p.waitForEvent('filechooser'),p.click(selector)]);
    await chooser.setFiles(files);
  };
  const number=async(id,value)=>{
    await p.fill('#'+id,String(value));await p.press('#'+id,'Tab');
  };
  const menu=async name=>p.getByRole('menuitem',{name,exact:true}).click();
  const appearance=async name=>{
    await menu('编辑');await menu('管理外观与换皮…');await p.click('#addAppearanceBtn');
    await p.fill('#skinName',name);await p.click('#skinCreate');await p.click('.inspector-back');
  };
  const key=index=>p.locator('[data-image-key="'+index+'"]');
  const ready=()=>p.waitForSelector('#app:not([inert]) #canvasWrap.is-ready');
  const count=()=>p.locator('[data-image-key]').count();
  const expand=async selector=>{if(!await p.locator(selector).evaluate(el=>el.open))await p.click(selector+' summary');};
  const recording=async enabled=>{if(await p.getAttribute('#autoKeyBtn','aria-pressed')!==String(enabled))await p.click('#autoKeyBtn');};
  const pixels=async selector=>p.locator(selector).first().evaluate(c=>[...c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data]);
  const scrub=async(selector,delta,cancel=false)=>{
    const field=p.locator(selector);await field.scrollIntoViewIfNeeded();const r=await field.boundingBox(),x=r.x+r.width/2,y=r.y+r.height/2;
    await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+delta,y,{steps:5});
    if(cancel)await p.keyboard.press('Escape');await p.mouse.up();
  };
  const bounds=async()=>assert(await p.locator('.image-desk').evaluate(root=>root.scrollWidth<=root.clientWidth));
  try{
    await p.goto('http://localhost/index.html');
    await p.click('#pmNewToggle');await p.click('#pmCreateConfirm');await ready();
    await p.waitForSelector('#imageBrowse:enabled');
    assert.match(await p.innerText('#rightContent'),/Node2D/);
    await upload('#imageLocal',picture('local','orange'));
    await p.waitForSelector('#imageKeyTexture');
    assert.match(await p.innerText('#imageKeyTexture option:checked'),/内嵌/);
    const localId=await p.inputValue('#imageKeyTexture');
    assert.equal(await p.locator('[data-pu-item^="texture:"]').filter({hasText:'local'}).count(),0);
    await p.click('#imageKeyTexture',{button:'right'});await menu('保存到资源库…');
    await p.fill('#fxm-name','橙色示例');await p.press('#fxm-name','Enter');
    await p.locator('[data-pu-item^="texture:"]').filter({hasText:'橙色示例'}).waitFor();
    assert.equal(await p.inputValue('#imageKeyTexture'),localId);
    await p.click('#undoBtn');await p.waitForSelector('#imageKeyTexture option[data-embedded]',{state:'attached'});
    await p.click('#undoBtn');await p.waitForSelector('#imageAttachTexture');
    await upload('#imageBrowse',picture('idle','magenta'));await p.waitForSelector('#imageKeyTexture');
    assert.equal(await p.locator('#treeList [data-bone]').count(),1);
    assert.equal(await count(),0);
    assert.deepEqual(await pixels('.t-image-base canvas'),[255,0,255,255]);
    assert.deepEqual(await pixels('.image-preview canvas'),[255,0,255,255]);
    await scrub('#imageKeyWidth',24,true);assert.equal(await p.inputValue('#imageKeyWidth'),'80');
    await scrub('#imageKeyWidth',24);assert.equal(await p.inputValue('#imageKeyWidth'),'92');assert.equal(await count(),0);
    await p.click('#undoBtn');assert.equal(await p.inputValue('#imageKeyWidth'),'80');
    await recording(true);await number('imageKeyWidth',85);await key(0).waitFor();
    await expand('.image-import');await p.click('#imageDetach');
    assert.match(await p.innerText('#toastRegion'),/仍有图片关键帧/);assert.equal(await count(),1);
    await key(0).click();await p.keyboard.press('Delete');assert.equal(await count(),0);await recording(false);
    await expand('.image-import');await p.click('#imageDetach');
    assert.equal(await p.locator('#treeList [data-bone]').count(),1);
    assert.equal(await p.locator('[data-open-attachment]').count(),0);
    assert.equal(await p.locator('#imageAttachTexture option').count(),2);
    await p.selectOption('#imageAttachTexture',{label:'idle'});
    await p.click('[data-open-attachment]');await expand('.image-import');await p.click('#imageDetach');
    await p.waitForSelector('#imageAttachTexture');
    assert.equal(await p.locator('[data-open-attachment]').count(),0);
    await p.click('#undoBtn');await p.waitForSelector('#imageKeyTexture');await expand('.image-import');
    await number('imageHoldFrames',3);
    await upload('#imageSequence',[picture('run10','blue'),picture('run2','green'),picture('run1','red')]);await key(2).waitFor();
    assert.deepEqual(await p.locator('[data-image-key]').evaluateAll(es=>es.map(e=>e.title.split(' · 停留')[0])),
      ['run1 · 0 s','run2 · 0.125 s','run10 · 0.25 s']);
    await p.click('#undoBtn');await key(0).waitFor({state:'detached'});assert.equal(await count(),0);
    await p.click('#redoBtn');await key(2).waitFor();
    await key(1).click();await recording(true);await expand('.image-key-geometry');
    assert.deepEqual(await pixels('[data-image-key="1"] canvas'),[0,128,0,255]);
    assert.deepEqual(await pixels('.image-preview canvas'),[0,128,0,255]);
    const red=p.locator('[data-pu-item^="texture:"]').filter({hasText:'run1'}).first();
    await red.dragTo(p.locator('.image-object'));
    await p.waitForFunction(()=>imageFrameName.textContent==='run1');
    assert.equal(await count(),3);assert.deepEqual(await pixels('.image-preview canvas'),[255,0,0,255]);
    await p.click('#undoBtn');await p.waitForFunction(()=>imageFrameName.textContent==='run2');
    await expand('.image-key-geometry');
    await number('imageCropX',15);assert.equal(await p.inputValue('#imageCropWidth'),'65');
    await number('imageKeyWidth',100);await p.selectOption('#imageKeyAnchor','8');
    assert.equal(await p.inputValue('#imageKeyX'),'-100');assert.equal(await p.inputValue('#imageKeyY'),'-70');
    await number('imageKeyX',-48);assert.equal(await p.inputValue('#imageKeyAnchor'),'');
    await p.click('#imageKeyFull');assert.equal(await p.inputValue('#imageCropWidth'),'80');
    await bounds();
    const lane=p.locator('.t-image-row .t-lane').first(),box=await lane.boundingBox();
    await red.dragTo(lane,{targetPosition:{x:box.width*.55,y:box.height/2}});
    await key(3).waitFor();assert.match(await key(3).getAttribute('title'),/^run1 /);
    await appearance('雪');await key(1).click();await recording(true);
    await p.selectOption('#imageKeyOverride',{label:'run10'});assert.equal(await p.innerText('#imageFrameName'),'run10');
    await appearance('雨');await key(1).click();assert.equal(await p.innerText('#imageFrameName'),'run10');
    await menu('编辑');await menu('管理外观与换皮…');await p.click('[data-state="normal"]');
    await p.click('.inspector-back');await key(1).click();
    assert.equal(await p.innerText('#imageFrameName'),'run2');
    assert.equal(await p.inputValue('#imageKeyX'),'-48');
    const edge=await key(1).locator('[data-image-edge]').boundingBox();
    await p.mouse.move(edge.x+edge.width/2,edge.y+edge.height/2);await p.mouse.down();
    await p.mouse.move(edge.x+edge.width/2+12,edge.y+edge.height/2,{steps:4});await p.mouse.up();
    assert.doesNotMatch(await key(1).getAttribute('title'),/0\.125 s/);
    await key(1).click();await p.keyboard.press('Delete');assert.equal(await count(),3);
    await p.click('#undoBtn');await key(3).waitFor();
    await p.setViewportSize({width:1024,height:680});await bounds();
    await p.setViewportSize({width:1440,height:900});
    await p.locator('[data-open-attachment]').first().click();
    await p.waitForSelector('#replaceLayerBtn');await p.waitForSelector('#imageKeyTexture');
    await p.click('.inspector-back');await p.click('#addPartBtn');await p.click('[data-node-kind="sprite"]');await p.click('#an-ok');
    await p.waitForFunction(()=>document.querySelector('#rightContent .node-type-caption')?.textContent==='Sprite2D');
    await p.click('[data-open-attachment]');assert.match(await p.innerText('#replaceLayerBtn'),/指定贴图/);
    await upload('#replaceLayerBtn',picture('hero','cyan'));
    await p.waitForFunction(()=>document.querySelector('#imageFrameName')?.textContent.startsWith('hero'));
    await p.click('.inspector-back');await recording(true);
    const properties=p.locator('.scene-node-properties');
    assert.deepEqual(await properties.evaluate(el=>[...el.children].map(n=>n.classList.contains('inspector-node-header')?'title':n.classList.contains('inspector-properties-scroll')?'fields':n.classList.contains('image-preview')?'preview':'unexpected')),['title','fields','preview']);
    assert.equal(await properties.locator('.selected-heading #nodeHidden').count(),1);
    assert.equal(await properties.locator('.node-base').count(),0);
    assert.deepEqual(await properties.locator('.inspector-properties-scroll>.dcc-group>.section-title').evaluateAll(headings=>headings.map(h=>h.childNodes[1].textContent)),['Sprite2D','Node2D']);
    assert.equal(await properties.locator('#imagePreviewToggle').getAttribute('aria-label'),'当前图片');
    await scrub('.image-metrics .field:first-child>span',12);await p.waitForSelector('[data-image-key][title^="hero"]');
    await p.check('#nodeHidden');assert.equal(await p.getAttribute('.tree-row.selected [data-visible]','aria-pressed'),'true');
    await p.click('#undoBtn');assert.equal(await p.isChecked('#nodeHidden'),false);await p.click('#redoBtn');assert.equal(await p.isChecked('#nodeHidden'),true);
    await p.click('#saveBtn');
    await p.waitForFunction(()=>document.getElementById('saveState').textContent==='已保存到项目');
    await p.reload();await p.locator('[data-pm-open]').first().click();await ready();
    await p.waitForSelector('[data-image-key][title^="hero"]');
    assert.equal(await count(),5);
    await p.locator('[data-image-key][title^="hero"]').click();assert.equal(await p.isChecked('#nodeHidden'),true);
    await p.click('.tree-row.selected [data-visible]');assert.equal(await p.isChecked('#nodeHidden'),false);
    await p.locator('[data-image-key][title^="run2"]').click();
    assert.equal(await p.inputValue('#imageKeyX'),'-48');
    assert.deepEqual(errors,[]);console.log('图片附件、序列、撤销重做、裁区、偏移、锚点、资源拖放、外观、分界线、快捷键与保存重开验证通过');
  }catch(error){
    console.error(errors,await p.locator('#toastRegion').innerText());
    if(process.env.KURO_TEST_DIR)await p.screenshot({path:path.join(process.env.KURO_TEST_DIR,'image-desk-error.png')});
    throw error;
  }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});

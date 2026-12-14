// Run against Electron or the packaged, unpacked executable with KURO_EXE.
const {_electron}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(process.env.KURO_TEST_DIR||os.tmpdir(),'kuro-projects-'));
const {version}=require('../package.json');
const profile=path.join(root,'profile'),name='脉冲练习',output=path.join(root,name);
const ready=p=>p.waitForSelector('#app:not([inert]) #canvasWrap.is-ready');
const read=file=>JSON.parse(fs.readFileSync(file));
const index=()=>read(path.join(output,'project.kuro'));
const menu=async(p,group,label)=>{
  await p.getByRole('menuitem',{name:group,exact:true}).click();
  await p.getByRole('menuitem',{name:label,exact:true}).click();
};
async function drop(p,selector,file){
  const target=await p.locator(selector).boundingBox(),cdp=await p.context().newCDPSession(p);
  try{
    for(const type of ['dragEnter','dragOver','drop'])await cdp.send('Input.dispatchDragEvent',{
      type,x:target.x+target.width/2,y:target.y+target.height/2,data:{files:[file],items:[],dragOperationsMask:1}
    });
  }finally{await cdp.detach();}
}
async function session(run){
  const exe=process.env.KURO_EXE;
  const app=await _electron.launch({executablePath:exe||require('electron'),args:[...(exe?[]:['.']),'--kuro-headless','--user-data-dir='+profile]});
  const p=await app.firstWindow(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(15000);
  try{
    await p.waitForSelector('#pmNewToggle');
    assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible()&&!w.isFocused()&&w.webContents.isOffscreen())));
    assert((await p.title()).includes(version));
    assert.equal(await p.locator('#pmStorage,#pmFilter,#pmNewRoot').count(),0);
    await app.evaluate(({dialog},root)=>{
      dialog.showOpenDialog=async()=>({canceled:!!globalThis.cancelPicker,filePaths:[root]});
      dialog.showSaveDialog=async(_,opts)=>({filePath:root+'/'+opts.defaultPath});
    },root);
    await run(p,app);assert.deepEqual(errors,[]);
  }catch(e){
    console.error((await p.innerText('body')).slice(-520),errors);
    await p.screenshot({path:path.join(root,'error.png')});throw e;
  }finally{await app.close();}
}
async function create(p,app){
  const {versionLabel,releases}=await import('../dist/releases.js');
  assert((await p.title()).includes(versionLabel));assert((await p.innerText('#pmHistory')).includes(versionLabel));
  await p.click('#pmHistory');assert.equal(await p.locator('.release-history details').count(),releases.length);
  await p.keyboard.press('Escape');await p.click('#pmExamples');await p.click('#pmOpenProperties');
  assert.equal(await p.inputValue('#pmNewName'),'能量脉冲 · 属性动画');
  assert.equal(await p.inputValue('#pmDestination'),'');assert(await p.isDisabled('#pmCreateConfirm'));
  await app.evaluate(()=>{globalThis.cancelPicker=true;});await p.click('#pmChooseParent');
  await p.waitForSelector('#projectStartupScreen:not([aria-busy])');assert(await p.isDisabled('#pmCreateConfirm'));
  await app.evaluate(()=>{globalThis.cancelPicker=false;});await p.click('#pmChooseParent');
  await p.waitForSelector('#pmCreateConfirm:enabled');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1024,680));
  const longName='能量脉冲动画工程'.repeat(8);
  await p.fill('#pmNewName',longName);
  assert.equal(await p.inputValue('#pmDestination'),path.join(root,longName));
  assert(await p.locator('#pmDestination').evaluate(el=>el.scrollHeight<=el.clientHeight && el.scrollWidth<=el.clientWidth));
  await p.fill('#pmNewName',name);
  assert.equal(await p.inputValue('#pmDestination'),output);
  await p.keyboard.press('Escape');await p.waitForSelector('#pmOpenProperties');
  assert(!fs.existsSync(output));assert.deepEqual(await p.evaluate(()=>atelierHost.folders.list()),[]);
  await p.click('#pmOpenProperties');await p.fill('#pmNewName',name);
  await p.click('#pmCreateConfirm');await ready(p);
  assert((await p.title()).startsWith(name));
  assert.equal(index().name,name);assert.equal(Object.keys(index().assets).length,1);
  assert((await p.innerText('#fileName')).includes('能量脉冲'));
  await menu(p,'帮助','版本与更新记录…');assert((await p.innerText('#dialogTitle')).includes(versionLabel));
  await p.locator('.release-history summary').nth(1).click();assert(await p.locator('.release-history details').nth(1).getAttribute('open')!==null);
  await p.keyboard.press('Escape');await menu(p,'帮助','使用指南与快捷键…');
  assert((await p.innerText('.help-intro')).includes(versionLabel));await p.keyboard.press('Escape');
  await p.click('#exportBtn');await p.click('#exportConfirm');await p.waitForSelector('#exportConfirm',{state:'hidden'});
  const file=path.join(root,fs.readdirSync(root).find(f=>f.endsWith('.atelier.json')));
  const bytes=fs.readFileSync(file);
  for(const [i,target] of ['#stageCanvas','#treeList','.pu-file-list'].entries()){
    await drop(p,target,file);await p.waitForFunction(n=>document.querySelectorAll('[data-pu-open-tab]').length===n,i+2);await ready(p);
    assert.equal(Object.keys(index().assets).length,i+2);
  }
  assert(bytes.equals(fs.readFileSync(file)));assert.equal(index().name,name);
  await menu(p,'项目','导出完整项目备份…');await ready(p);
  const backup=path.join(root,name+'.atelier-project.json');
  for(const n of [8,12]){
    await drop(p,'.pu-file-list',backup);await p.waitForFunction(n=>document.querySelectorAll('[data-pu-open-tab]').length===n,n);await ready(p);
    assert.equal(Object.keys(index().assets).length,n);assert.equal(index().name,name);
  }
  assert(fs.existsSync(path.join(output,'Assets',name+' 2')));
  console.log('PASS template, picker cancel, path, history, three JSON drop targets and repeated backup import');
}
async function reopen(p){
  assert.equal(await p.locator('.pm-row').count(),1);assert((await p.innerText('.pm-row')).includes(output));
  await p.click('.pm-open');await ready(p);assert.equal(await p.locator('[data-pu-open-tab]').count(),12);
  await menu(p,'项目','工程管理…');await p.click('#pmNewToggle');await p.fill('#pmNewName',name);
  await p.click('#pmChooseParent');await p.click('#pmCreateConfirm');await p.waitForSelector('#pmFeedback[data-error=true]');
  assert.equal(Object.keys(index().assets).length,12);await p.click('#pmClose');await ready(p);
  console.log('PASS restart, retained tabs, collision protection and return to current project');
}
async function stagedImport(p){
  const {newAsset}=await import('../dist/asset-model.js');
  const {createProject,addPreset,instantiateProjectAsset,saveDocument,createDocument}=await import('../dist/project-model.js');
  const scene=label=>newAsset('generic',label,300,300,undefined,{rootKind:'group'});
  const recovery=path.join(root,'旧工程.recovery.json'),target=path.join(root,'旧工程','project.kuro');
  fs.writeFileSync(recovery,JSON.stringify({format:'atelier-motion-recovery',version:1,project:scene('恢复场景')}));
  await drop(p,'#pmRecentPage',recovery);await p.waitForSelector('#pmCreateForm');
  assert.equal(await p.inputValue('#pmNewName'),'旧工程');assert(await p.isDisabled('#pmCreateConfirm'));
  assert.equal(await p.innerText('#pmSource'),'旧工程.recovery.json');assert(!fs.existsSync(target));
  await p.click('#pmChooseParent');await p.click('#pmCreateConfirm');
  await p.waitForFunction(()=>document.querySelector('#fileName').textContent==='恢复场景');await ready(p);
  assert.equal(Object.keys(read(target).assets).length,2);
  let project=createProject(scene('子场景'),{name:'关联测试',assetId:'source'});
  project=addPreset(project,scene('父场景'),{assetId:'parent'});
  project=instantiateProjectAsset(project,'parent','source',{x:24,y:90}).project;
  project=createDocument(saveDocument(project,'parent'),scene('草稿'));
  const backup=path.join(root,'关联测试.atelier-project.json');fs.writeFileSync(backup,JSON.stringify(project));
  for(const count of [5,8]){
    await drop(p,'.pu-file-list',backup);
    await p.waitForFunction(n=>document.querySelectorAll('[data-pu-open-tab]').length===n,count);await ready(p);
  }
  assert.equal(Object.keys(read(target).assets).length,6);
  console.log('PASS staging a recovery file until creation and importing linked backups with drafts twice');
}
async function verifyLinkedCopies(p){
  const {validateProjectWorkspace}=await import('../dist/project-model.js');
  await p.locator('.pm-open').filter({hasText:'旧工程'}).click();await ready(p);
  await menu(p,'项目','导出完整项目备份…');await ready(p);
  const value=read(path.join(root,'旧工程.atelier-project.json'));
  assert.equal(value.openTabIds.length,8);assert.deepEqual(validateProjectWorkspace(value),[]);
  assert.equal(Object.values(value.documents).filter(doc=>!doc.assetId&&doc.dirty&&doc.scene.name==='草稿').length,2);
  const all=Object.values(value.assets);
  for(const prefix of ['关联测试/','关联测试 2/']){
    const find=name=>all.find(a=>a.path===prefix+name+'.atelier.json');
    const ref=Object.values(find('父场景').scene.sceneLibrary)[0];
    assert.equal(ref.projectAssetId,find('子场景').id);assert.notEqual(ref.projectAssetId,'source');
  }
  console.log('PASS independent links and unpublished drafts after restart');
}
(async()=>{
  console.log(root);
  for(const run of [create,reopen,stagedImport,verifyLinkedCopies])await session(run);
})().catch(e=>{console.error(e);process.exitCode=1;});

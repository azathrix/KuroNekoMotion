// Drive the real offscreen renderer and IPC. Stub only the native choosers
// and confirmation, keeping all Bank and project data in a temporary folder.
const {_electron}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const assert=require('node:assert/strict');
const {mkdtemp,readdir}=require('node:fs/promises');
const {join}=require('node:path');
const {tmpdir}=require('node:os');

async function run(){
  const {newAsset}=await import('../dist/asset-model.js');
  const {exportRuntime}=await import('../dist/engine.js');
  const {writeMotionBank,previewBank}=await import('../desktop/electron/folder-bank.mjs');
  const root=await mkdtemp(join(process.env.KURO_TEST_DIR||tmpdir(),'kuro-maintenance-'));
  const bank=join(root,'motion_bank','bank.json'),backup=join(root,'motion_bank','.kuro-bank-recovery');
  const runtime=exportRuntime(newAsset('generic','初稿',16,16,'',{rootKind:'group'}));
  await writeMotionBank(bank,runtime,{create:true});
  await writeMotionBank(bank,{...runtime,name:'上次'});
  await writeMotionBank(bank,{...runtime,name:'当前'});
  const original=await previewBank(bank);
  assert.equal(original.unusedCount,2);
  const exe=process.env.KURO_EXE;
  const app=await _electron.launch({executablePath:exe||require('electron'),
    args:[...(exe?[]:[join(__dirname,'..')]),'--kuro-headless','--user-data-dir='+join(root,'profile')]});
  const p=await app.firstWindow(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(12000);
  const choose=file=>app.evaluate(({dialog},path)=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
  },file);
  const enter=async(mode,file)=>{
    await choose(file);
    for(const name of ['文件','导出场景…'])await p.getByRole('menuitem',{name,exact:true}).click();
    await p.click('[data-export=bank]');await p.selectOption('#bankMode',mode);
    await p.click('#exportConfirm');
  };
  try{
    await p.waitForSelector('#pmNewToggle');
    await app.evaluate(({dialog,BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0];
      if(!win.webContents.isOffscreen())throw Error('Expected offscreen window');
      win.setIgnoreMouseEvents(true);
      let attempt=0;
      dialog.showMessageBox=async(_win,options)=>{
        if(options.defaultId!==0||options.cancelId!==0||options.buttons[0]!=='取消')throw Error('Expected cancel by default');
        return {response:attempt++};
      };
    });
    await choose(root);
    await p.click('#pmNewToggle');await p.fill('#pmNewName','Bank 整理');await p.click('#pmChooseParent');
    await p.click('#pmCreateConfirm');await p.waitForSelector('#app:not([inert]) #canvasWrap.is-ready');
    await writeMotionBank(bank,async()=>{
      await enter('preview',bank);
      await p.waitForSelector('#exportError:not([hidden])');
      assert.match(await p.textContent('#exportError'),/正在更新/);
      assert.equal(await p.locator('#bankInventory details').count(),0);
      return {...runtime,name:'当前'};
    });
    await p.click('#exportConfirm');
    await p.waitForSelector('#bankInventory details');
    assert.equal(await p.locator('#bankInventory details').count(),original.objects.length);
    assert.match(await p.textContent('#bankInventory'),/上一版/);
    assert.match(await p.textContent('#exportSummary'),/2 项/);
    await p.click('#exportConfirm');
    await p.waitForSelector('#exportConfirm:enabled');
    assert.deepEqual(await previewBank(bank),original);
    await p.click('#exportConfirm');
    await p.waitForSelector('#exportConfirm',{state:'detached'});
    assert.equal((await previewBank(bank)).unusedCount,0);
    const batches=await readdir(backup);
    assert.equal(batches.length,1);
    await enter('restore',join(backup,batches[0],'archive.json'));
    await p.waitForSelector('#exportConfirm',{state:'detached'});
    assert.deepEqual(await previewBank(bank),original);
    assert.deepEqual(errors,[]);
    console.log('PASS desktop Bank writer conflict, preview, cancel, confirm and restore',root);
  }catch(e){
    console.error(root,errors,(await p.innerText('body')).slice(-350));
    throw e;
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});

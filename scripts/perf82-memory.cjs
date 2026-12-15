// Measure retained resources in one offscreen Electron process.
const {_electron}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {electronEnvironment,measure}=require('./perf82-measure.cjs');

const source=path.resolve(process.env.KURO_SOURCE||path.join(__dirname,'..'));
const dir=fs.mkdtempSync(path.join(process.env.KURO_TEST_DIR||os.tmpdir(),'kuro-memory-'));
const width=1440,height=900,runs=Number(process.env.KURO_MEMORY_RUNS||30);
assert(Number.isInteger(runs)&&runs>0,'KURO_MEMORY_RUNS must be a positive integer');

const ready=p=>p.waitForSelector('#app:not([inert]) #canvasWrap.is-ready');
const settle=p=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const tabs=p=>p.locator('[data-pu-open-tab]');
const waitForTabs=(p,n)=>p.waitForFunction(n=>document.querySelectorAll('[data-pu-open-tab]').length===n,n);
const save=async p=>{
  await p.keyboard.press('Control+s');
  await p.waitForFunction(()=>!document.querySelector('#app').inert&&document.getElementById('saveState').textContent==='已保存到项目');
};

async function importScene(p,cdp,file){
  const rect=await p.locator('#stageCanvas').boundingBox();
  for(const type of ['dragEnter','dragOver','drop'])await cdp.send('Input.dispatchDragEvent',{
    type,x:rect.x+rect.width/2,y:rect.y+rect.height/2,data:{files:[file],items:[],dragOperationsMask:1}
  });
  await waitForTabs(p,2);await ready(p);
  await p.waitForFunction(()=>document.getElementById('saveState').textContent==='已保存到项目');
}

async function closeScene(p){
  await p.locator('[data-pu-close-tab]').nth(1).click();
  await waitForTabs(p,1);await ready(p);await settle(p);
}

async function openScene(p,name){
  const asset=p.locator('.pu-file-row').filter({hasText:name});
  assert.equal(await tabs(p).count(),1);
  await asset.dblclick();await waitForTabs(p,2);await ready(p);
}

async function editTimeline(p){
  const lane=p.locator('[data-bid=T001]').first(),key=lane.locator('[data-ki="20"]');
  await key.click();
  assert.equal(await key.getAttribute('aria-pressed'),'true');
  const r=await lane.boundingBox(),k=await key.boundingBox(),x=k.x+k.width/2,y=k.y+k.height/2;
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+r.width/90,y);await p.mouse.up();
  assert.match(await key.getAttribute('title'),/2\.06667 s/);
  await p.keyboard.press('Control+z');
  assert.match(await key.getAttribute('title'),/2 s/);
  await save(p);
}

async function playEffect(p){
  const button=p.locator('#playBtn');
  await p.waitForFunction(()=>document.getElementById('actionSelect').value==='sweep');
  assert.equal(await button.getAttribute('aria-label'),'播放');
  await button.click();
  assert.equal(await button.getAttribute('aria-label'),'暂停');
  await p.waitForFunction(()=>document.getElementById('playBtn').getAttribute('aria-label')==='播放');
}

async function capture(p,app,cdp){
  await settle(p);
  await cdp.send('HeapProfiler.collectGarbage');
  const {usedSize}=await cdp.send('Runtime.getHeapUsage');
  const {documents,nodes,jsEventListeners}=await cdp.send('Memory.getDOMCounters');
  const page=await p.evaluate(()=>{
    const internal=globalThis.kuroMemorySnapshot?.();
    return {images:document.images.length,canvases:document.querySelectorAll('canvas').length,
      ...(internal?Object.fromEntries(Object.entries(internal).filter(([,value])=>Number.isFinite(value))):{})};
  });
  // Working sets may count shared pages more than once. Keep private
  // allocations separate and retain process IDs to spot restarts.
  const processes=await app.evaluate(({app})=>app.getAppMetrics().map(({pid,type,memory})=>({
    pid,type,workingKB:memory.workingSetSize,privateKB:memory.privateBytes??null
  })));
  return {heap:usedSize,processKB:processes.map(p=>p.workingKB),processes,resources:{documents,nodes,jsEventListeners,...page}};
}

function median(list){
  const ordered=list.toSorted((a,b)=>a-b),i=Math.floor(ordered.length/2);
  return ordered.length%2?ordered[i]:(ordered[i-1]+ordered[i])/2;
}

function summarize(cycles){
  const count=Math.min(10,Math.floor(cycles.length/2));
  if(!count)return null;
  const middle=cycles.slice(-2*count,-count),last=cycles.slice(-count);
  const metrics={heap:r=>r.heap,processKB:r=>r.processKB.reduce((a,b)=>a+b,0)};
  const rows=[...middle,...last];
  const types=new Set(rows.flatMap(row=>row.processes.map(p=>p.type)));
  for(const type of types){
    const only=row=>row.processes.filter(p=>p.type===type);
    metrics[type+'.workingKB']=row=>only(row).reduce((sum,p)=>sum+p.workingKB,0);
    if(rows.every(row=>only(row).every(p=>Number.isFinite(p.privateKB)))){
      metrics[type+'.privateKB']=row=>only(row).reduce((sum,p)=>sum+p.privateKB,0);
    }
  }
  for(const key of Object.keys(last[0].resources))metrics[key]=row=>row.resources[key];
  return Object.fromEntries(Object.entries(metrics).map(([key,value])=>{
    const previous=median(middle.map(value)),final=median(last.map(value));
    return [key,{previous,final,delta:final-previous,lastMax:Math.max(...last.map(value))}];
  }));
}

async function run(){
  const sample=path.join(dir,'Timeline-100.atelier.json'),effect=path.join(source,'dist/assets/fx81/sweep-gold.json');
  const {timelineFixture}=await import('../tests/helpers/timeline-fixture.mjs');
  const timeline=timelineFixture(),fx=JSON.parse(fs.readFileSync(effect,'utf8'));
  fs.writeFileSync(sample,JSON.stringify(timeline));
  const app=await _electron.launch({executablePath:require('electron'),cwd:source,
    args:[source,'--kuro-headless','--user-data-dir='+path.join(dir,'profile')]});
  try{
    const p=await app.firstWindow(),errors=[];
    p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message));
    await p.evaluate(()=>{window.kuroMemoryBenchmark=true;});
    // Optional control group. Only the offscreen host stops producing native
    // frame copies. Keep the renderer, gestures and assertions unchanged.
    const noCapture=process.env.KURO_MEMORY_NO_CAPTURE==='1';
    if(noCapture)await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.stopPainting());
    await p.waitForSelector('#pmNewToggle');
    assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible()&&!w.isFocused()&&w.webContents.isOffscreen())));
    await app.evaluate(({dialog,BrowserWindow},[dir,w,h])=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[dir]});
      const win=BrowserWindow.getAllWindows()[0];
      win.setIgnoreMouseEvents(true);win.unmaximize();win.setContentSize(w,h);
    },[dir,width,height]);
    await p.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,[width,height]);
    await p.click('#pmNewToggle');await p.fill('#pmNewName','关闭文档内存验证');
    await p.click('#pmChooseParent');await p.click('#pmCreateConfirm');await ready(p);
    const cdp=await p.context().newCDPSession(p);
    await importScene(p,cdp,sample);
    await p.selectOption('#gridFps','30');
    if(await p.getAttribute('#gridSnap','aria-pressed')!=='true')await p.click('#gridSnap');
    await editTimeline(p);
    await closeScene(p);
    await importScene(p,cdp,effect);await closeScene(p);
    const report={width,height,environment:await electronEnvironment(app),gc:'cdp',noCapture,cycles:[],
      memoryCycle:[],initial:await capture(p,app,cdp)};
    for(let i=0;i<runs;i++){
      const operation=await measure(p,async()=>{
        await openScene(p,timeline.name);await editTimeline(p);await closeScene(p);
        await openScene(p,fx.name);await playEffect(p);await closeScene(p);
      });
      const retained=await capture(p,app,cdp);
      report.cycles.push(retained);
      report.memoryCycle.push({...operation,heap:retained.heap,processKB:retained.processKB});
      assert.deepEqual(errors,[]);
      report.summary=summarize(report.cycles);
      fs.writeFileSync(path.join(dir,'metrics.json'),JSON.stringify(report,null,2));
    }
    await cdp.detach();
    console.log(JSON.stringify({rounds:runs,summary:report.summary}));
  }catch(error){
    await app.evaluate(({BrowserWindow})=>{
      for(const win of BrowserWindow.getAllWindows())win.destroy();
    }).catch(()=>{});
    throw error;
  }finally{await app.close();}
}

console.log(dir);
run().catch(error=>{console.error(error);process.exitCode=1;});

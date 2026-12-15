// KURO_WARDROBE_SOURCE points to a local project with two open scene tabs.
// KURO_WARDROBE_CLIP and KURO_WARDROBE_NODE identify a keyed rotation at t=0.
// No source names, paths, key data or screenshots enter the benchmark report.
const { _electron }=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {electronEnvironment,measure,repetitions,workingSet}=require('./perf82-measure.cjs');
const source=process.env.KURO_WARDROBE_SOURCE,clip=process.env.KURO_WARDROBE_CLIP,node=process.env.KURO_WARDROBE_NODE;
const cwd=path.resolve(process.env.KURO_SOURCE||path.join(__dirname,'..'));
const base=fs.mkdtempSync(path.join(process.env.KURO_TEST_DIR||os.tmpdir(),'kuro-apparel-'));
let step='fixture';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const ready=p=>p.waitForSelector('#app:not([inert]) #canvasWrap.is-ready');

async function run(width,height,index){
  const dir=path.join(base,width+'-'+index),folder=path.join(dir,'sample'),profile=path.join(dir,'profile');
  fs.mkdirSync(dir);
  fs.cpSync(source,folder,{recursive:true,errorOnExist:true,force:false,filter:f=>{
    assert(!fs.lstatSync(f).isSymbolicLink());return true;
  }});
  const assets=path.join(folder,'Assets');
  const files=fs.readdirSync(assets,{recursive:true}).filter(f=>f.endsWith('.anim')).map(f=>path.join(assets,f));
  const keys=files.reduce((n,f)=>n+Object.values(read(f).tracks).reduce((s,t)=>s+t.length,0),0);
  assert.equal(files.length,33);assert.equal(keys,89674);
  const report={width,height,index,actions:files.length,keys};
  for(const operation of ['open','restore']){
    step='launch';
    const app=await _electron.launch({executablePath:require('electron'),cwd,
      args:[cwd,'--kuro-headless','--user-data-dir='+profile]});
    try{
      const p=await app.firstWindow(),errors=[];
      p.on('pageerror',e=>errors.push(e));p.setDefaultTimeout(18000);
      await p.waitForSelector('#pmOpenFolder');
      assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible()&&!w.isFocused()&&w.webContents.isOffscreen())));
      report.environment??=await electronEnvironment(app);
      await app.evaluate(({dialog,BrowserWindow},[folder,w,h])=>{
        dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});
        const win=BrowserWindow.getAllWindows()[0];
        win.setIgnoreMouseEvents(true);win.unmaximize();win.setContentSize(w,h);
      },[path.join(folder,'project.kuro'),width,height]);
      await p.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,[width,height]);
      await p.evaluate(()=>window.kuroBenchmark=true);
      const tabs=p.locator('[data-pu-open-tab]'),count=()=>p.locator('#actionSelect option').count();
      const timed=async(key,work)=>{
        step=key;
        const result=await measure(p,work);
        result.processKB=await workingSet(app);
        report[key]=result;
      };
      await timed(operation,async()=>{
        await p.click(operation==='open'?'#pmOpenFolder':'.pm-open');await ready(p);
        assert.equal(await tabs.count(),2);assert([16,17].includes(await count()));
      });
      const field=p.locator('#nodeSceneRotation');
      if(operation==='open'){
        const tree=p.locator('[data-bone]').filter({visible:true});
        const before=files.map(read);
        const verify=n=>p.waitForFunction(n=>Number(document.getElementById('nodeSceneRotation')?.value)===n,n);
        const edit=async n=>{
          await field.fill(String(n));await field.press('Enter');await tree.first().focus();await verify(n);
        };
        await timed('firstSelect',async()=>{
          await p.selectOption('#actionSelect',clip);
          await p.evaluate(id=>document.querySelector('[data-bone="'+CSS.escape(id)+'"] .tree-name').click(),node);
          await field.waitFor();
        });
        const original=Number(await field.inputValue());
        assert(Number.isFinite(original)&&original!==11);
        if(await p.getAttribute('#autoKeyBtn','aria-pressed')!=='true')await p.click('#autoKeyBtn');
        await timed('edit11',()=>edit(11));
        await timed('firstUndo',async()=>{await p.keyboard.press('Control+z');await verify(original);});
        const start=await count(),other=start===16?1:0;
        async function change(i){
          await tabs.nth(i).click();await ready(p);assert.equal(await count(),16+i);
        }
        await timed('switch',()=>change(other));await timed('back',()=>change(1-other));
        await verify(original);
        for(const n of [15,21])await timed('edit'+n,()=>edit(n));
        await timed('undo',async()=>{await p.keyboard.press('Control+z');await verify(15);});
        await timed('redo',async()=>{await p.keyboard.press('Control+y');await verify(21);});
        await timed('save',async()=>{
          await p.keyboard.press('Control+s');await ready(p);
          await p.waitForFunction("saveState.textContent==='已保存到项目'");
        });
        step='disk';
        let changed=0;
        for(const [i,file] of files.entries()){
          const actual=read(file),old=before[i];
          if(JSON.stringify(actual)===JSON.stringify(old))continue;
          assert.equal(old.id,clip);
          assert.equal(old.tracks[node][0].time,0);
          old.tracks[node][0].rotation=21;
          assert.deepEqual(actual,old);changed++;
        }
        assert.equal(changed,1);
      }else{
        assert.equal(Number(await field.inputValue()),21);
        // No intervening edit or user think time before the first tab click.
        const start=await count(),other=start===16?1:0;
        await timed('immediateSwitch',async()=>{
          await tabs.nth(other).click();await ready(p);assert.equal(await count(),16+other);
        });
      }
      assert.equal(errors.length,0);
    }catch(error){
      await app.evaluate(({BrowserWindow})=>{
        for(const win of BrowserWindow.getAllWindows())win.destroy();
      }).catch(()=>{});
      throw error;
    }finally{await app.close();}
  }
  fs.writeFileSync(path.join(dir,'metrics.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
}

(async()=>{
  assert(source&&clip&&node&&fs.existsSync(path.join(source,'project.kuro')));
  for(let i=0;i<repetitions();i++)for(const [w,h] of [[1024,680],[1440,900]])await run(w,h,i);
})().catch(error=>{console.error('FAIL',step,error.name,error.stack?.match(/check-wardrobe-desktop\.cjs:(\d+)/)?.[1]);process.exitCode=1;});

// Launch the local editor (or KURO_EXE) in a temporary profile. Set KURO_SOURCE
// to an extracted earlier source tree to measure the same gestures there.
const {_electron}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {electronEnvironment,measure:measureGesture,repetitions,workingSet}=require('./perf82-measure.cjs');
const root=fs.mkdtempSync(path.join(process.env.KURO_TEST_DIR||os.tmpdir(),'kuro-timeline-'));
const source=path.resolve(process.env.KURO_SOURCE||path.join(__dirname,'..'));
const sample=path.join(root,'Timeline-100.atelier.json');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const ready=p=>p.waitForSelector('#app:not([inert]) #canvasWrap.is-ready');
const waitForSave=p=>p.waitForFunction(()=>!document.querySelector('#app').inert&&document.getElementById('saveState').textContent==='已保存到项目');
const settle=p=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
const type=(p,keys)=>p.keyboard.press(keys);
const drop=async p=>{
  const rect=await p.locator('#stageCanvas').boundingBox(),cdp=await p.context().newCDPSession(p);
  try{
    for(const type of ['dragEnter','dragOver','drop'])await cdp.send('Input.dispatchDragEvent',{
      type,x:rect.x+rect.width/2,y:rect.y+rect.height/2,data:{files:[sample],items:[],dragOperationsMask:1}
    });
  }finally{await cdp.detach();}
  await p.waitForSelector('[data-track=T001]');await waitForSave(p);
};

async function session(dir,width,height,work){
  const exe=process.env.KURO_EXE;
  const app=await _electron.launch({executablePath:exe||require('electron'),cwd:source,
    args:[...(exe?[]:[source]),'--kuro-headless','--user-data-dir='+path.join(dir,'profile')]});
  const p=await app.firstWindow(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(12000);
  try{
    await p.waitForSelector('#pmNewToggle');
    assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible()&&!w.isFocused()&&w.webContents.isOffscreen())));
    await app.evaluate(({dialog,BrowserWindow},[dir,w,h])=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[dir]});
      const win=BrowserWindow.getAllWindows()[0];
      // Isolate the scripted CDP gestures from the physical desktop cursor.
      win.setIgnoreMouseEvents(true);win.unmaximize();win.setContentSize(w,h);
    },[dir,width,height]);
    await p.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,[width,height]);
    await work(p,app);assert.deepEqual(errors,[]);
  }catch(error){
    console.error(dir,errors,error.message);
    await p.screenshot({path:path.join(dir,'error.png'),timeout:3000}).catch(()=>{});
    await app.evaluate(({BrowserWindow})=>{
      for(const win of BrowserWindow.getAllWindows())win.destroy();
    }).catch(()=>{});
    throw error;
  }finally{await app.close();}
}

// Include input delivery, layout and two animation frames in the wall time.
async function measure(p,report,name,work){
  const result=await measureGesture(p,work);
  Object.assign(result,await p.evaluate(()=>{
    const host=document.getElementById('timelineTracks'),r=host.getBoundingClientRect(),y=document.querySelector('.t-events').getBoundingClientRect().bottom;
    const visible=[...host.querySelectorAll('[data-track]')].filter(e=>{const b=e.getBoundingClientRect();return b.top<r.bottom&&b.bottom>y;});
    return {visible:visible.length,buttons:host.querySelectorAll('.t-key').length,
      selection:document.getElementById('keyStats').textContent};
  }));
  (report[name]??=[]).push(result);
  return result;
}

async function selectBeat(p){
  const r=await p.locator('[data-ruler]').boundingBox();
  await p.keyboard.down('Shift');await p.mouse.move(r.x+r.width*59/180,r.y+20);await p.mouse.down();
  await p.mouse.move(r.x+r.width*61/180,r.y+20);await p.mouse.up();await p.keyboard.up('Shift');
  await type(p,'Control+a');assert.match(await p.textContent('#keyStats'),/^100 /);
}

async function sweep(p,modern){
  const host=p.locator('#timelineTracks'),r=await host.boundingBox();
  const first=await p.locator('[data-bid=T001]').first().boundingBox(),x=first.x+first.width/3;
  await p.mouse.move(x-4,first.y+2);await p.mouse.down();
  // Identical scroll increments for comparison, including builds without auto-scroll.
  for(let i=1;i<=12;i++){
    await host.evaluate((el,n)=>{el.scrollTop=(el.scrollHeight-el.clientHeight)*n/12;},i);
    await p.mouse.move(x+4,r.y+r.height-(i===12?3:16));
  }
  await p.mouse.up();
  if(modern)assert.equal(await p.textContent('#keyStats'),'100 轨 · 100 键');
}

async function viewLifecycle(p,dir,project,report){
  const files=()=>Object.fromEntries(fs.readdirSync(project,{recursive:true}).filter(f=>/\.(scene|anim)$/.test(f))
    .map(f=>[f,require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(project,f))).digest('hex')]));
  const before=files();
  await p.fill('#trackSearch','T007');await p.click('[data-pin-track=T007]');await p.fill('#trackSearch','');
  await p.click('[data-fold-track=G01]');await p.click('#trackKeyed');
  const pinned=async()=>{
    await p.waitForSelector('.t-pins [data-track=T007]');
    assert.equal(await p.textContent('#trackCount'),'91 / 100');assert.equal(await p.getAttribute('#trackKeyed','aria-pressed'),'true');
    assert.equal(await p.locator('.pu-tab-button .pu-dirty-dot').count(),0);
  };
  await pinned();await measure(p,report,'tabOut',async()=>{await p.locator('[data-pu-open-tab]').first().click();await ready(p);});
  await drop(p);assert.equal(await p.locator('.t-pins').count(),0);assert.equal(await p.textContent('#trackCount'),'100 / 100');
  await measure(p,report,'tabBack',async()=>{await p.locator('[data-pu-open-tab]').nth(1).click();await ready(p);await pinned();});
  for(const [f,digest] of Object.entries(before))assert.equal(files()[f],digest,'view edits changed '+f);
  const resource=name=>p.locator(`.pu-file-row[aria-label$="/${name}.scene"]`);
  await resource('百轨节拍').click();await type(p,'F2');await p.fill('#projectAssetName','百轨改名');await p.click('#projectAssetAccept');
  await ready(p);await pinned();await p.locator('[data-pu-close-tab]').nth(1).click();await ready(p);
  await resource('百轨改名').dblclick();await ready(p);await pinned();
  await p.screenshot({path:path.join(dir,'pinned.png')});
  console.log('PASS separate resources, unchanged scene/animation files, rename, close and reopen');
}

async function workshop(p){
  for(const name of ['工具','整身动画工坊…'])await p.getByRole('menuitem',{name,exact:true}).click();
  const {textures}=read(sample);
  await p.setInputFiles('#cel-sequence',['amber','mint','amber','mint'].map((id,i)=>({name:`frame${i}.png`,mimeType:'image/png',buffer:Buffer.from(textures[id].src.split(',')[1],'base64')})));
  await p.waitForSelector('#cel-create:enabled');await p.fill('#cel-in','1');await p.fill('#cel-out','3');
  await p.fill('#cel-skip','2');await p.fill('#cel-title','换图检查');
  if(await p.locator('#cel-holds').count()){
    await p.getByText('修帧与节奏',{exact:true}).click();await p.fill('#cel-holds','1=3');await p.fill('#cel-hit','3');
    await p.click('#cel-next');await p.setInputFiles('#cel-replacement',{name:'fix.png',mimeType:'image/png',buffer:Buffer.from(textures.amber.src.split(',')[1],'base64')});
    await p.waitForFunction(()=>document.getElementById('cel-frame').textContent.includes('替换'));
    assert.match(await p.innerText('#cel-duration'),/4 帧/);await p.check('#cel-nextGhost');await p.click('#cel-resetFoot');
  }
  await p.click('#cel-create');
  await p.waitForSelector('[data-image-key="1"]');assert.equal(await p.locator('[data-image-key]').count(),2);
  console.log('PASS workshop PNG sequence, trim, exclusion and two image keys');
}

async function bankUpdate(p,app,dir){
  const archive=path.join(dir,'bank.zip'),entry=path.join(dir,'motion_bank','bank.json');
  await app.evaluate(({dialog},[archive,entry])=>{
    dialog.showSaveDialog=async()=>({canceled:false,filePath:archive});
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[entry]});
  },[archive,entry]);
  async function output(update){
    for(const name of ['文件','导出场景…'])await p.getByRole('menuitem',{name,exact:true}).click();
    await p.click('[data-export=bank]');
    if(update)await p.selectOption('#bankMode','update');
    await p.click('#exportConfirm');
    await p.waitForSelector('#exportConfirm',{state:'detached'});
  }
  await output(false);
  require('node:child_process').execFileSync('python',['-m','zipfile','-e',archive,dir]);
  const first=read(entry),load=hash=>read(path.join(dir,'motion_bank','objects',hash+'.kmo'));
  const before=load(first.revision);
  await output(true);assert.deepEqual(read(entry),first);assert.ok(!fs.existsSync(path.join(dir,'motion_bank','previous.json')));
  await type(p,'Control+z');await settle(p);await output(true);
  const after=load(read(entry).revision);
  assert.deepEqual(read(path.join(dir,'motion_bank','previous.json')),first);
  assert.equal(after.layout,before.layout);assert.deepEqual(after.textures,before.textures);
  assert.notEqual(after.animations[0].hash,before.animations[0].hash);assert.deepEqual(after.animations[1],before.animations[1]);
  await type(p,'Control+y');await settle(p);await type(p,'Control+s');await waitForSave(p);
  console.log('PASS desktop Bank ZIP, reuse, one modified action and rollback entry');
}

async function firstKey(p,timed,phase){
  await p.selectOption('#gridFps','30');
  if(await p.getAttribute('#gridSnap','aria-pressed')!=='true')await p.click('#gridSnap');
  const lane=p.locator('[data-bid=T001]').first(),key=lane.locator('[data-ki="20"]');
  await timed(phase+'Select',async()=>{
    await key.click();
    assert.equal(await key.getAttribute('aria-pressed'),'true');
  });
  const r=await lane.boundingBox(),k=await key.boundingBox(),x=k.x+k.width/2,y=k.y+k.height/2;
  const neighbor=process.env.KURO_CHECK_REUSE?await lane.locator('[data-ki="19"]').elementHandle():null;
  await timed(phase+'Edit',async()=>{
    await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+r.width/90,y);await p.mouse.up();
    assert.match(await key.getAttribute('title'),/2\.06667 s/);
  });
  if(neighbor){
    assert(await neighbor.evaluate(el=>el.isConnected),'untouched neighbor must remain mounted');
    assert.equal(await key.evaluate(el=>el.style.translate),'');
  }
  await timed(phase+'Undo',async()=>{
    await type(p,'Control+z');
    assert.match(await key.getAttribute('title'),/2 s/);
  });
}

async function benchmark(width,height){
  const report={width,height};
  for(let i=0;i<repetitions();i++){
    const dir=path.join(root,width+'-'+i);
    fs.mkdirSync(dir);
    await session(dir,width,height,async(p,app)=>{
      report.environment??=await electronEnvironment(app);
      await p.evaluate(()=>window.kuroBenchmark=true);
      await p.click('#pmNewToggle');await p.fill('#pmNewName','百轨验证');await p.click('#pmChooseParent');await p.click('#pmCreateConfirm');await ready(p);
      const timed=async(name,work)=>{
        const result=await measure(p,report,name,work);
        result.processKB=await workingSet(app);
      };
      await timed('import',()=>drop(p));
      await firstKey(p,timed,'import');
      await timed('save',async()=>{await type(p,'Control+s');await waitForSave(p);});
      await p.locator('[data-pu-open-tab]').first().click();await ready(p);
      await timed('back',async()=>{await p.locator('[data-pu-open-tab]').nth(1).click();await ready(p);});
    });
    await session(dir,width,height,async(p,app)=>{
      await p.evaluate(()=>window.kuroBenchmark=true);
      const timed=async(name,work)=>{
        const result=await measure(p,report,name,work);
        result.processKB=await workingSet(app);
      };
      await timed('restore',async()=>{await p.click('.pm-open');await ready(p);});
      assert(report.restore[i].buttons>=120);
      await firstKey(p,timed,'restore');
      await type(p,'Control+s');await waitForSave(p);
    });
    fs.writeFileSync(path.join(root,width+'.json'),JSON.stringify(report,null,2));
  }
}

async function run(width,height){
  if(process.argv.includes('--benchmark'))return benchmark(width,height);
  const dir=path.join(root,String(width)),project=path.join(dir,'百轨验证'),report={width,height};
  fs.mkdirSync(dir);const timed=(p,name,work)=>measure(p,report,name,work);
  let modern;
  await session(dir,width,height,async(p,app)=>{
    report.title=await p.title();modern=!!await p.locator('#trackKeyed').count();
    await p.click('#pmNewToggle');await p.fill('#pmNewName','百轨验证');await p.click('#pmChooseParent');await p.click('#pmCreateConfirm');await ready(p);
    await timed(p,'import',()=>drop(p));assert(report.import[0].buttons<2000);
    await p.selectOption('#gridFps','30');await p.click('#gridSnap');
    const reset=async()=>{await p.focus('#timelineTracks');await type(p,'Escape');await p.evaluate(()=>{document.getElementById('timelineTracks').scrollTop=0;});await settle(p);};
    for(let i=0;i<2;i++){
      await reset();await timed(p,'sweep',()=>sweep(p,modern));await reset();
      await timed(p,'select',()=>selectBeat(p));
      for(const mode of ['curves','keys'])await timed(p,mode,()=>p.evaluate(m=>document.querySelector(`[data-timeline=${m}]`).click(),mode));
      const lane=p.locator('[data-bid=T001]').first(),r=await lane.boundingBox(),k=await lane.locator('[data-ki="20"]').boundingBox();
      const x=k.x+k.width/2,y=k.y+k.height/2;
      await p.mouse.move(x,y);
      await timed(p,'move',async()=>{await p.mouse.down();await p.mouse.move(x+r.width/90,y);await p.mouse.up();});
      assert.match(await lane.locator('[data-ki="20"]').getAttribute('title'),/2\.06667 s/);
      await timed(p,'undo',()=>type(p,'Control+z'));
      assert.match(await lane.locator('[data-ki="20"]').getAttribute('title'),/2 s/);
      await type(p,'Control+y');await timed(p,'save',async()=>{await type(p,'Control+s');await waitForSave(p);});
      const expected=read(sample).animations[0];for(const track of Object.values(expected.tracks))track[20].time=2.066666666667;
      assert.deepEqual(read(path.join(project,'Assets/百轨节拍/Animations/百轨同步.anim')),expected);
      if(!i){await type(p,'Control+z');await type(p,'Control+s');await waitForSave(p);}
    }
    if(width===1440&&await p.locator('#exportBtn').count()&&await p.evaluate(()=>!!window.atelierHost?.updateBank))await bankUpdate(p,app,dir);
  });
  for(let i=0;i<2;i++)await session(dir,width,height,async p=>{
    await timed(p,'restore',async()=>{
      await p.evaluate(()=>document.querySelector('.pm-open').click());await ready(p);
    });
    if(modern)assert(report.restore[i].visible>0&&report.restore[i].buttons>=120,'restored tracks must be usable');
    assert.match(await p.locator('.t-key[data-ki="20"]').first().getAttribute('title'),/2\.06667 s/);
    if(i===1&&modern)await viewLifecycle(p,dir,project,report);
  });
  if(modern)await session(dir,width,height,async p=>{
    await p.click('.pm-open');await ready(p);
    assert.equal(await p.locator('.t-pins [data-track=T007]').count(),1);
    assert.equal(await p.textContent('#trackCount'),'91 / 100');
    if(width===1440)await workshop(p);
  });
  fs.writeFileSync(path.join(dir,'metrics.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}

(async()=>{
  console.log(root);
  const {timelineFixture}=await import('../tests/helpers/timeline-fixture.mjs');
  fs.writeFileSync(sample,JSON.stringify(timelineFixture()));
  for(const [w,h] of [[1024,680],[1440,900]])await run(w,h);
})().catch(error=>{console.error(error);process.exitCode=1;});

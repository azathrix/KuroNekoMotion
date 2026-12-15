// Same render path as the editor, fixed canvas size, seed and contact times.
// Hashing is outside timed sections. Store only measurements and checksums.
const {_electron}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {electronEnvironment,repetitions,measure,workingSet}=require('./perf82-measure.cjs');
const source=path.resolve(process.env.KURO_SOURCE||path.join(__dirname,'..'));
const dir=fs.mkdtempSync(path.join(process.env.KURO_TEST_DIR||os.tmpdir(),'kuro-effects-'));

async function setup(){
  const {samplePose,sampleEffects,renderCharacter,validateProject}=await import('./engine.js');
  const {slashDemo}=await import('./fx-presets.js');
  const {addFxGeometry}=await import('./fx-geometry-desk.js');
  const {updateUV2}=await import('./fx-geometry.js');
  const combo=slashDemo(),{layer}=addFxGeometry(combo);
  updateUV2(layer.fxMesh,'flipU');
  const emitters=combo.bones.filter(b=>b.kind==='emitter');
  emitters[0].emitter.particleTrail={life:.16,width:4,samples:6};
  emitters[0].emitter.subEmitter={target:emitters[1].id,count:2};
  combo.fxMaterials={test:{name:'Preview',maskTexture:layer.texture,maskUV:'uv2'}};
  layer.fxMaterial={id:'test'};
  combo.animations[0].fxKeys={['layer:'+layer.id]:{intensity:[{time:0,value:.2},{time:.49,value:.75}]}};
  const read=id=>fetch('./assets/fx81/'+id+'-gold.json').then(r=>r.json());
  const scenes=[await read('sweep'),await read('heavy'),slashDemo(),combo];
  const fixtures=[];
  for(const scene of scenes){
    const errors=validateProject(scene);if(errors.length)throw Error(errors.join(' / '));
    const clip=scene.animations[0],images={};
    for(const [id,t] of Object.entries(scene.textures)){
      const image=new Image();image.src=t.src;await image.decode();images[id]=image;
    }
    const canvas=document.createElement('canvas');
    canvas.width=scene.canvas.width;canvas.height=scene.canvas.height;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    fixtures.push({scene,clip,images,ctx,canvas});
  }
  window.drawFixture=(offset,record)=>{
    const results=[];
    for(const {scene,clip,images,ctx,canvas} of fixtures){
      const time=clip.events[0].time+offset,opts={animationId:clip.id,time,textureImages:images,effectSeed:812};
      ctx.clearRect(0,0,canvas.width,canvas.height);
      const begin=performance.now(),pose=samplePose(scene,clip,time),sampled=performance.now();
      opts.fxFrame=sampleEffects(scene,clip,time,opts);
      const history=performance.now();
      renderCharacter(ctx,scene,pose,null,opts);
      const end=performance.now();
      if(record){
        for(const [name,start,stop] of [['pose',begin,sampled],['history',sampled,history],['draw',history,end]])
          performance.measure('kuro.fx.'+name,{start,end:stop});
      }else{
        const bytes=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let hash=2166136261;
        for(const v of bytes)hash=Math.imul(hash^v,16777619);
        results.push([hash>>>0,opts.fxFrame.particles.length,opts.fxFrame.ribbons.length,time]);
      }
    }
    return results;
  };
}
async function run(){
  const app=await _electron.launch({executablePath:require('electron'),cwd:source,
    args:[source,'--kuro-headless','--user-data-dir='+path.join(dir,'profile')]});
  try{
    const p=await app.firstWindow();await p.waitForSelector('#pmNewToggle');
    assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible()&&!w.isFocused()&&w.webContents.isOffscreen())));
    await p.evaluate(setup);
    for(const [width,height] of [[1024,680],[1440,900]]){
      await app.evaluate(({BrowserWindow},[w,h])=>{const win=BrowserWindow.getAllWindows()[0];win.unmaximize();win.setContentSize(w,h);},[width,height]);
      await p.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,[width,height]);
      const report={width,height,environment:await electronEnvironment(app),frames:{}};
      for(const offset of [-.06,0,.12,.48,0,0]){
        const result=await p.evaluate(t=>window.drawFixture(t,false),offset);
        if(report.frames[offset])assert.deepEqual(result,report.frames[offset]);
        report.frames[offset]=result;
      }
      for(let i=0;i<repetitions();i++)for(const [name,times] of [['seek',[-.06,0,.12,.48]],['rewind',[.48,.12,0,-.06]],['pause',[0,0]]]){
        const result=await measure(p,()=>p.evaluate(offsets=>{for(const t of offsets)window.drawFixture(t,true);},times));
        result.processKB=await workingSet(app);
        (report[name]??=[]).push(result);
      }
      fs.writeFileSync(path.join(dir,width+'.json'),JSON.stringify(report));
    }
  }finally{await app.close();}
}
console.log(dir);
run().catch(error=>{console.error(error);process.exitCode=1;});

import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {mkdtemp,readFile,writeFile,stat,rm} from 'node:fs/promises';
import {bankProjectEntries,buildMotionBank,objectName} from '../dist/motion-bank.js';
import {writeMotionBank} from '../desktop/electron/folder-bank.mjs';
import {timelineFixture} from './helpers/timeline-fixture.mjs';
import {newAsset,addImageNode,addNode} from '../dist/asset-model.js';
import {exportRuntime,sampleEffects} from '../dist/engine.js';
import {addSceneResource,instantiateScene} from '../dist/scene-model.js';
import {createClipPlaybackRuntime} from '../dist/clip-track.js';
import {editTiming} from '../dist/timing.js';
import {nativeCheck,compare} from './helpers/godot-run.mjs';
import {createProject,addPreset,updateDocument} from '../dist/project-model.js';
import {bankCollection} from '../dist/io.js';

async function projectFiles(runtime){
  const files={};
  const read=path=>readFile(new URL('../dist/runtime/godot/'+path,import.meta.url),'utf8');
  for(const entry of await bankProjectEntries(runtime,read))files[entry.name]=entry.data;
  return files;
}

test('project Bank collects saved definitions by project asset ID even with duplicate source IDs and open drafts',async()=>{
  const p=newAsset('generic','First',120,100,'',{rootKind:'group'});
  let project=createProject(p,{assetId:'one'});
  project=addPreset(project,p,{assetId:'two',name:'Second'});
  project=updateDocument(project,'two',{scene:{...p,name:'draft'}});
  const collection=await bankCollection(project),{manifest}=await buildMotionBank(collection);
  assert.equal(manifest.entry,'two');assert.equal(manifest.version,2);
  assert.deepEqual(manifest.scenes.map(s=>[s.id,s.name,s.source]),[['one','First',p.id],['two','Second',p.id]]);
  collection.scenes[0].dependencies=['two'];collection.scenes[1].dependencies=['one'];
  await assert.rejects(buildMotionBank(collection),/循环/);
});

test('Bank v2 deduplicates across scenes and preserves unaffected native players on update, failure and fallback',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'kuro-collection-')),file=join(dir,'bank.json');
  try{
    const p=newAsset('generic','Actor',120,100,'',{rootKind:'group'});
    addImageNode(p,'root',timelineFixture().textures.amber,50,50,1);
    p.animations[0].tracks.root=[{time:0,x:5}];
    const runtime=exportRuntime(p),second=structuredClone(runtime);
    second.animations[0].tracks.root[0].x=30;
    const group={format:'kuro-motion-collection',entry:'a',id:'two-actors',scenes:[{id:'b',runtime:second},{id:'a',runtime}]};
    const first=await buildMotionBank(group),files=await projectFiles(group);
    assert.equal(first.objects.size,7);
    assert.equal((await writeMotionBank(file,group,{create:true})).written,7);
    group.scenes.reverse();assert.equal((await writeMotionBank(file,group)).written,0);
    files['motion_bank/previous.json']=files['motion_bank/bank.json'];
    second.animations[0].tracks.root[0].x=45;
    const changed=await writeMotionBank(file,group),next=await buildMotionBank(group);
    assert.equal(changed.written,3);assert.deepEqual(JSON.parse(await readFile(join(dir,'previous.json'))),first.pointer);
    await assert.rejects(writeMotionBank(file,{...group,id:'another'}),/另一个项目/);
    await assert.rejects(writeMotionBank(file,runtime),/版本不兼容/);
    for(const [hash,data] of next.objects)files['motion_bank/'+objectName(hash)]=data;
    files['new.json']=next.pointer;
    await nativeCheck(t,files,`
const Bank = preload('res://addons/kuro_motion/bank_player.gd')
func replace(path, text):
 var f = FileAccess.open(path,FileAccess.WRITE)
 f.store_string(text)
 f.close()
func _initialize():
 var a = Bank.new()
 var b = Bank.new()
 assert(a.reload_bank()==OK and b.select_asset('b')==OK)
 assert(a.current_asset=='a' and b.current_asset=='b' and b.list_assets().size()==2)
 a.seek_time(.3)
 b.seek_time(.6)
 b.pause()
 var first = a._layer_nodes.values()[0]
 assert(b.select_asset('absent')!=OK and b.asset_id=='b' and b.get_anchor('root').x==90)
 replace(a.bank_path,FileAccess.get_file_as_string('res://new.json'))
 assert(a.reload_bank()==OK and b.reload_bank()==OK)
 assert(first==a._layer_nodes.values()[0] and not b.is_playing())
 var report = [a.get_anchor('root').x,b.get_anchor('root').x,a.get_current_time(),b.get_current_time()]
 assert(a.select_asset('b')==OK and a.get_current_time()==0 and a.get_anchor('root').x==105)
 replace('res://motion_bank/${objectName(next.manifest.scenes.find(s=>s.id==='b').revision)}','broken')
 assert(b.reload_bank()!=OK and b.get_anchor('root').x==105)
 var cold=Bank.new()
 assert(cold.select_asset('b')==OK and cold.using_fallback)
 report.append(cold.get_anchor('root').x)
 print('RESULT ',JSON.stringify(report))
 a.free()
 b.free()
 cold.free()
 quit()`,report=>compare(report,[65,105,.3,.6,90]));
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('bank changes one action or texture plus manifest, preserves prior entry and repairs a corrupt object',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'kuro-bank-')),file=join(dir,'bank.json');
  try{
    const runtime=exportRuntime(timelineFixture()),initial=await buildMotionBank(runtime);
    assert.deepEqual(initial.manifest.animations[1].textures,['amber','mint']);
    assert.deepEqual(initial.pointer,(await buildMotionBank(structuredClone(runtime))).pointer);
    const first=await writeMotionBank(file,runtime,{create:true});assert.equal(first.written,6);
    const layout=join(dir,objectName(initial.manifest.layout)),original=await stat(layout);
    assert.equal((await writeMotionBank(file,runtime)).written,0);
    runtime.animations[0].tracks.T001[0].x+=6;
    const second=await writeMotionBank(file,runtime);assert.equal(second.written,2);assert.equal(second.reused,4);
    const old=JSON.parse(await readFile(join(dir,'previous.json')));assert.deepEqual(old,initial.pointer);
    const copy=structuredClone(runtime);copy.id='elsewhere';await assert.rejects(writeMotionBank(file,copy),/另一个场景/);
    runtime.textures.amber.src=createCanvas(40,40).toDataURL('image/png');
    const third=await writeMotionBank(file,runtime);assert.equal(third.written,2);assert.equal(third.reused,4);
    runtime.textures.amber.src=runtime.textures.mint.src;
    const dedup=await writeMotionBank(file,runtime);assert.equal(dedup.written,1);assert.equal(dedup.reused,4);
    assert.equal((await stat(layout)).mtimeMs,original.mtimeMs);
    const pointer=await readFile(file,'utf8');
    await writeFile(layout,'bad');assert.equal((await writeMotionBank(file,runtime)).written,1);
    assert.deepEqual(new Uint8Array(await readFile(layout)),initial.objects.get(initial.manifest.layout));
    const invalid=structuredClone(runtime);invalid.animations[0].duration=-1;
    await assert.rejects(writeMotionBank(file,invalid),/动作无效/);
    invalid.animations[0].duration=6;invalid.animations[0].tracks.T001[0].x=NaN;
    await assert.rejects(writeMotionBank(file,invalid),/数值无效/);
    runtime.textures.amber.src='bad';await assert.rejects(writeMotionBank(file,runtime),/内嵌图片/);
    assert.equal(await readFile(file,'utf8'),pointer);
    const future=JSON.stringify({...JSON.parse(pointer),version:2});await writeFile(file,future);
    runtime.textures.amber.src=runtime.textures.mint.src;
    await assert.rejects(writeMotionBank(file,runtime),/版本不兼容/);
    assert.equal(await readFile(file,'utf8'),future);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('Godot Bank v1 hot reload keeps paused time, avoids duplicate events and falls back after a damaged update',async t=>{
  const p=newAsset('generic','Bank',120,100,'',{rootKind:'group'});
  addImageNode(p,'root',timelineFixture().textures.amber,50,50,1);
  p.animations[0].events=[{time:0,name:'begin'}];p.animations[0].tracks.root=[{time:0,x:5}];
  const runtime=exportRuntime(p),files=await projectFiles(runtime);
  assert.ok(files['addons/kuro_motion/plugin.cfg']);
  files['motion_bank/previous.json']=files['motion_bank/bank.json'];
  runtime.animations[0].tracks.root[0].x=30;
  const next=await buildMotionBank(runtime);
  for(const [hash,data] of next.objects)files['motion_bank/'+objectName(hash)]=data;
  files['new.json']=next.pointer;
  await nativeCheck(t,files,`
const Bank = preload("res://addons/kuro_motion/bank_player.gd")
func replace(path, text):
 var f = FileAccess.open(path,FileAccess.WRITE)
 f.store_string(text)
 f.close()
func _initialize():
 var bank = Bank.new()
 var events = []
 bank.animation_event.connect(func(n,_a,_t): events.append(n))
 assert(bank.reload_bank() == OK)
 assert(bank.get_anchor("root").x == 65)
 var original = bank.bank_revision
 bank.seek_time(0.35)
 bank.pause()
 replace(bank.bank_path,FileAccess.get_file_as_string("res://new.json"))
 bank._process(0.6)
 assert(bank.bank_revision != original and bank.get_anchor("root").x == 90)
 assert(not bank.is_playing() and abs(bank.get_current_time()-0.35) < 0.00001)
 replace("res://motion_bank/${objectName(next.manifest.animations[0].hash)}","damaged")
 assert(bank.reload_bank() != OK and bank.get_anchor("root").x == 90)
 var cold = Bank.new()
 assert(cold.reload_bank() == OK and cold.using_fallback and cold.bank_revision == original)
 print("RESULT ",JSON.stringify([events,cold.get_anchor("root").x]))
 cold.free()
 bank.free()
 quit()
`,result=>assert.deepEqual(result,[['begin'],65]));
});

test('Bank speed cuts preserve live births, independent nested time and boundary events for two players',async t=>{
  const scene=name=>newAsset('generic',name,128,128,'',{rootKind:'group'});
  const leaf=scene('Marker'),source=scene('Source'),stage=scene('Stage');
  leaf.animations[0].events=[.25,.5,.75,1].map(time=>({name:'mark',time}));
  instantiateScene(source,addSceneResource(source,leaf),{clipTrack:{mode:'independent',start:.1,duration:1.8}});
  const dust=addNode(source,'emitter','root','Dust','dust',20,10);
  Object.assign(dust.emitter,{life:.6,burst:1,rate:5,space:'asset'});
  source.animations[0].effects={dust:[{start:0,end:1.5}]};
  source.animations[0].events=[{name:'cut',time:.35},{name:'cut',time:.85}];
  stage.animations[0].tracks.root=[{time:0,x:0},{time:2,x:50}];
  instantiateScene(stage,addSceneResource(stage,source),{useClipTrack:true});
  const p=editTiming(stage,'idle',{type:'stretch',start:.35,end:.85,duration:.73});
  const runtime=exportRuntime(p),files=await projectFiles(runtime),clock=createClipPlaybackRuntime();
  const {manifest}=await buildMotionBank(runtime);
  assert.equal(manifest.animations[0].children.length,1);
  assert.equal(manifest.subClips.length,2);
  const steps=[.2,.35,.48,.7,1,1.08,1.2],events=[];let time=0;
  const frames=steps.map(end=>{
    for(const e of clock.step(p,p.animations[0],time,end,end-time))events.push([e.name,e.time,e.path.length]);
    time=end;
    return sampleEffects(p,'idle',time,{clipRuntime:clock}).particles.map(x=>[x.x,x.y,x.age]);
  });
  assert.equal(events.filter(e=>e[0]==='mark').length,4);
  await nativeCheck(t,files,`
const Bank = preload("res://addons/kuro_motion/bank_player.gd")
func _initialize():
 var a = Bank.new()
 var b = Bank.new()
 var events = []
 a.child_event.connect(func(n,_a,at,path): events.append([n,at,path.size()]))
 assert(a.reload_bank() == OK and b.reload_bank() == OK)
 b.seek_time(0.15)
 b.pause()
 var frames = []
 for end in ${JSON.stringify(steps)}:
  a._advance(end-a.get_current_time())
  frames.append(a.get_effect_frame().particles.map(func(x): return [x.x,x.y,x.age]))
 assert(not b.is_playing() and abs(b.get_current_time()-0.15)<0.00001)
 print("RESULT ",JSON.stringify({"events":events,"frames":frames},"",false,true))
 a.free()
 b.free()
 quit()
`,result=>compare(result,{events,frames}));
});

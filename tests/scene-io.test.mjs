import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {downloadProject,importProjectFile,exportGodot,exportLayers,saveProject,loadSavedProject,saveSceneNavigation,loadSceneNavigation} from '../dist/io.js';
import {newAsset,addImageNode,addNode,nodeOf,insertEffect} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene,setSceneAppearance,makeSceneLocal,openSceneResource,flattenScene,validateSceneCache,getSceneBindPose} from '../dist/scene-model.js';
import {validateProject,sampleEffects,getLayerTextureId,getLayerVertices} from '../dist/engine.js';

const require=createRequire(import.meta.url);
let graphics;try{graphics=require('@napi-rs/canvas');}catch(error){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}
const previous=Object.fromEntries(['document','Image','FileReader','fetch','indexedDB','setTimeout'].map(key=>[key,globalThis[key]]));
const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL;
const downloads=[],urls=new Map(),records=new Map(),images=new Map(),fetched=new Map(),transactions=[];
let failWrite=false,failSecondPut=false;

// A transaction-level storage harness lets tests force an atomic abort and
// observe the two public storage records. Browser persistence is checked in UI QA.
const database={objectStoreNames:{contains:name=>name==='projects'},close(){},createObjectStore(){},
  transaction(name,mode){
    assert.equal(name,'projects');const pending=[],tx={error:null};let abort=mode==='readwrite'&&failWrite;const secondFailure=mode==='readwrite'&&failSecondPut;
    if(mode==='readwrite'){failWrite=false;failSecondPut=false;transactions.push(pending);queueMicrotask(()=>{
      if(abort){tx.error=new Error('forced transaction abort');tx.onabort?.();return;}
      for(const record of pending)records.set(record.id,structuredClone(record));tx.oncomplete?.();
    });}
    tx.abort=()=>{abort=true;};
    tx.objectStore=()=>({put(value){if(secondFailure&&pending.length===1)throw new Error('second put failed');pending.push(structuredClone(value));},get(id){const request={};queueMicrotask(()=>{request.result=records.has(id)?structuredClone(records.get(id)):undefined;request.onsuccess?.();});return request;}});
    return tx;
  }
};
before(()=>{
  globalThis.document={baseURI:'https://scene.test/editor/',body:{appendChild(){}},createElement(tag){
    if(tag==='canvas')return graphics.createCanvas(1,1);assert.equal(tag,'a');
    return {style:{},click(){downloads.push({name:this.download,blob:urls.get(this.href)});},remove(){}};
  }};
  globalThis.Image=graphics.Image;
  globalThis.FileReader=class{
    readAsDataURL(blob){blob.arrayBuffer().then(buffer=>{this.result=`data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;this.onload?.();},error=>{this.error=error;this.onerror?.();});}
  };
  globalThis.fetch=async input=>{
    const url=new URL(input);fetched.set(url.href,(fetched.get(url.href)||0)+1);
    if(url.protocol==='file:'){
      assert.ok(url.href.startsWith(new URL('../dist/runtime/godot/',import.meta.url).href));
      return new Response(await readFile(url),{headers:{'Content-Type':url.pathname.endsWith('.json')?'application/json':'text/plain'}});
    }
    const bytes=images.get(url.href);return new Response(bytes||'missing',{status:bytes?200:404,headers:{'Content-Type':bytes?'image/png':'text/plain'}});
  };
  globalThis.indexedDB={open(){const request={result:database};queueMicrotask(()=>request.onsuccess?.());return request;}};
  URL.createObjectURL=blob=>{const id='blob:scene-io-'+urls.size;urls.set(id,blob);return id;};URL.revokeObjectURL=url=>urls.delete(url);
  globalThis.setTimeout=(fn,delay,...args)=>{const timer=previous.setTimeout(fn,delay,...args);if(delay===60000)timer.unref();return timer;};
});
after(()=>{
  for(const [key,value] of Object.entries(previous))if(value===undefined)delete globalThis[key];else globalThis[key]=value;
  URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;
});
function png(color=null){const c=graphics.createCanvas(4,4);if(color){const g=c.getContext('2d');g.fillStyle=color;g.fillRect(0,0,4,4);}return c.toDataURL('image/png');}
function remote(name,color){const src='https://scene.test/editor/images/'+name+'.png';images.set(src,Buffer.from(png(color).split(',')[1],'base64'));return src;}
function fixture(suffix='normal',useClipTrack=false){
  const empty=png(),parent=newAsset('scene','Main scene',160,100,empty);
  addImageNode(parent,'root',{src:remote('root_'+suffix,'#223344'),width:4,height:4,name:'Backdrop'},80,50,8);
  const leaf=newAsset('effect','Leaf effect',40,40,empty);
  addImageNode(leaf,'root',{src:remote('leaf_'+suffix,'#cc5511'),width:4,height:4,name:'Glow art'},20,20,3);
  // A valid v2 source may omit these default-valued layer fields. The derived
  // cache must stay sealed while sourceProject normalizes editable root data.
  leaf.appearances.normal.texture=leaf.layers[0].texture;
  delete leaf.layers[0].visible;delete leaf.layers[0].appearanceLinked;delete leaf.layers[0].locked;
  const emitter=addNode(leaf,'emitter','root','Dust','dust',20,20);
  Object.assign(emitter.emitter,{rate:0,burst:3,life:.8,size:4,endSize:1});
  leaf.animations[0].effects={dust:[{start:.2,end:.2}]};leaf.editorSceneResource='old_nested_marker';
  const branch=newAsset('scene','Branch scene',80,60,empty);
  addSceneResource(branch,leaf,{id:'leaf'});instantiateScene(branch,'leaf',{x:30,y:30,useClipTrack});
  addSceneResource(parent,branch,{id:'branch'});
  instantiateScene(parent,'branch',{x:35,y:50,useClipTrack});instantiateScene(parent,'branch',{x:120,y:50,useClipTrack});
  const unused=newAsset('scene','Unused but portable',20,20,empty);
  addImageNode(unused,'root',{src:remote('unused_'+suffix,'#44bb77'),width:4,height:4,name:'Unused art'},10,10);
  addSceneResource(parent,unused,{id:'unused'});
  parent.editorSceneResource='temporary_context';
  assert.deepEqual(validateProject(parent),[]);assert.deepEqual(validateSceneCache(parent),[]);
  return parent;
}
function imageSources(scene){return [scene.asset?.src,...Object.values(scene.textures||{}).map(t=>t.src),...Object.values(scene.appearances||{}).map(a=>a.src)].filter(Boolean);}
function assertPortable(project){
  for(const src of imageSources(project))assert.match(src,/^data:image\/png;base64,/);
  for(const item of Object.values(project.sceneLibrary||{}))assertPortable(item.scene);
}
async function unzip(blob){const bytes=new Uint8Array(await blob.arrayBuffer()),v=new DataView(bytes.buffer),files=new Map();let i=0;
  while(v.getUint32(i,true)===0x04034b50){const size=v.getUint32(i+18,true),length=v.getUint16(i+26,true),extra=v.getUint16(i+28,true),start=i+30+length+extra;
    files.set(new TextDecoder().decode(bytes.subarray(i+30,i+30+length)),bytes.slice(start,start+size));i=start+size;}
  assert.equal(v.getUint32(i,true),0x02014b50);return files;}
const json=(files,name)=>JSON.parse(new TextDecoder().decode(files.get(name)));
function navigation(parent){const current=openSceneResource(parent,'branch');current.editorSceneResource='branch';return {current,stack:[{
  parent,resourceId:'branch',sourceId:current.id,libraryId:current.sceneLibraryId,selected:parent.bones[1].id,animation:'idle',time:.5
}]};}

test('editable download embeds root, nested dependency and unused library images while retaining valid source references',async()=>{
  const project=fixture('portable'),original=structuredClone(project),out=await downloadProject(project),portable=JSON.parse(await out.blob.text());
  assert.equal(downloads.at(-1).blob,out.blob);assert.deepEqual(project,original,'download mutated the live source');
  assertPortable(portable);assert.ok(portable.sceneLibrary.leaf);assert.ok(portable.sceneLibrary.branch);assert.ok(portable.sceneLibrary.unused);
  assert.equal(portable.bones.filter(n=>n.sceneInstance&&!n.instanceOwner).length,2);
  assert.deepEqual(validateProject(portable),[]);assert.deepEqual(validateSceneCache(portable),[]);
  assert.doesNotMatch(JSON.stringify(portable),/editorSceneResource/,'navigation markers escaped into an editable file');
  for(const name of ['root_portable','leaf_portable','unused_portable'])assert.equal(fetched.get('https://scene.test/editor/images/'+name+'.png'),1,'image bytes were not shared across instances');
  const direct=await importProjectFile({text:async()=>JSON.stringify(project)});assert.doesNotMatch(JSON.stringify(direct),/editorSceneResource/);
  const imported=await importProjectFile({text:()=>out.blob.text()});
  assert.deepEqual(validateSceneCache(imported),[]);
  assert.deepEqual(sampleEffects(imported,'idle',.5),sampleEffects(project,'idle',.5));
  assert.ok(openSceneResource(imported,'branch').bones.some(n=>n.sceneInstance),'source scenes remain independently openable');
});

test('editable JSON round-trips two linked Clip levels, image data and instance effects without flattening',async()=>{
  const project=fixture('clip',true),before=structuredClone(project);
  const out=await downloadProject(project),restored=await importProjectFile(out.blob);
  assert.deepEqual(project,before);assertPortable(restored);
  assert.deepEqual(validateProject(restored),[]);assert.deepEqual(validateSceneCache(restored),[]);
  assert.deepEqual(restored.animations[0].clipTracks,project.animations[0].clipTracks);
  assert.deepEqual(restored.sceneLibrary.branch.scene.animations[0].clipTracks,project.sceneLibrary.branch.scene.animations[0].clipTracks);
  const effects=sampleEffects(restored,'idle',.5);
  assert.equal(effects.particles.length,6);
  assert.deepEqual(effects,sampleEffects(project,'idle',.5));
  const data=json(await unzip((await exportGodot(restored)).blob),'asset.motion.json');
  const first=data.animations[0].childTracks[0],inner=data.subClips[first.segments[0].clip].childTracks[0];
  assert.ok(data.subClips[inner.segments[0].clip].effects);assert.equal(data.sceneLibrary,undefined);
  await assert.rejects(importProjectFile({text:async()=>JSON.stringify(data)}),/可编辑的子场景引用/);
});

test('Godot ZIP contains authoritative flat playback data and no editor reference or navigation metadata',async()=>{
  const project=fixture('runtime'),before=structuredClone(project),out=await exportGodot(project),files=await unzip(out.blob),runtime=json(files,'asset.motion.json');
  assert.deepEqual(project,before);assert.equal(runtime.format,'atelier-motion-runtime');assert.equal(runtime.sceneLibrary,undefined);
  assert.equal(runtime.sceneLibraryId,undefined);assert.equal(runtime.editorSceneResource,undefined);
  for(const node of runtime.bones)for(const field of ['sceneInstance','instanceOwner','sceneSourceLocked'])assert.equal(node[field],undefined);
  assertPortable(runtime);assert.deepEqual(sampleEffects(runtime,'idle',.5),sampleEffects(flattenScene(project),'idle',.5));
  const restored=await importProjectFile({text:async()=>JSON.stringify(runtime)});assert.deepEqual(validateProject(restored),[]);
  assert.deepEqual(sampleEffects(restored,'idle',.5),sampleEffects(project,'idle',.5));
  assert.ok(files.has('motion_player.gd'));assert.ok(files.has('project.godot'));
});

test('layer asset ZIP retains an editable, self-contained scene library without temporary source markers',async()=>{
  const project=fixture('layers'),out=await exportLayers(project),files=await unzip(out.blob),rig=json(files,'rig.atelier.json');
  assertPortable(rig);assert.ok(rig.sceneLibrary.branch);assert.deepEqual(validateSceneCache(rig),[]);
  assert.doesNotMatch(JSON.stringify(rig),/editorSceneResource/);
  assert.ok([...files.keys()].some(path=>path.endsWith('.png')),'no actual layers were exported');
});

test('scene navigation and current source persist atomically, capture snapshots and preserve browser-only markers',async()=>{
  const parent=fixture('navigation'),{stack,current}=navigation(parent),oldName=parent.name;
  const saving=saveSceneNavigation(stack,current);parent.name='Changed after save began';current.name='Changed source after save began';await saving;
  const transaction=transactions.at(-1);assert.deepEqual(transaction.filter(r=>!r.id.startsWith('asset:sha256:')).map(r=>r.id).sort(),['current','scene_navigation']);
  assert.ok(transaction.some(r=>r.id.startsWith('asset:sha256:')),'shared image records were not committed with their workspace');
  const loaded=await loadSceneNavigation(),saved=await loadSavedProject();
  assert.equal(loaded.length,1);assert.equal(loaded[0].parent.name,oldName);assert.equal(saved.name,'Branch scene');
  assert.equal(loaded[0].parent.editorSceneResource,'temporary_context');assert.equal(saved.editorSceneResource,'branch');
  assertPortable(loaded[0].parent);assertPortable(saved);assert.deepEqual(validateSceneCache(loaded[0].parent),[]);
  loaded[0].parent.name='Mutated read result';assert.equal((await loadSceneNavigation())[0].parent.name,oldName);
  await saveProject(saved);assert.equal((await loadSavedProject()).editorSceneResource,'branch','autosave stripped the active source marker');
});

test('an aborted navigation transaction changes neither current document nor return stack, and the save queue recovers',async()=>{
  const priorCurrent=records.get('current'),priorNavigation=records.get('scene_navigation'),parent=fixture('abort'),next=navigation(parent);
  failWrite=true;await assert.rejects(saveSceneNavigation(next.stack,next.current),/forced transaction abort/);
  assert.deepEqual(records.get('current'),priorCurrent);assert.deepEqual(records.get('scene_navigation'),priorNavigation);
  await saveSceneNavigation([],parent);assert.deepEqual(await loadSceneNavigation(),[]);assert.equal((await loadSavedProject()).id,parent.id);
  const before=structuredClone(records.get('current'));await saveSceneNavigation([]);assert.deepEqual(records.get('current'),before,'navigation-only save changed the current project');
});

test('bounded and corrupted navigation cannot block the valid saved project or silently write partial context',async()=>{
  const parent=fixture('corrupt'),{stack,current}=navigation(parent);await saveSceneNavigation(stack,current);
  const valid=structuredClone(records.get('scene_navigation')),document=structuredClone(records.get('current'));
  await assert.rejects(saveSceneNavigation(Array(9).fill(stack[0]),current),/8/);assert.deepEqual(records.get('scene_navigation'),valid);
  const cases=['bad',Array(9).fill(stack[0]),[{...stack[0],resourceId:'missing'}],[{...stack[0],libraryId:'mismatched'}],
    [{...stack[0],sourceId:'different'}],[{...stack[0],time:NaN}],[{...stack[0],parent:{}}]];
  for(const broken of cases){records.set('scene_navigation',{id:'scene_navigation',stack:structuredClone(broken)});assert.deepEqual(await loadSceneNavigation(),[]);assert.equal((await loadSavedProject()).id,current.id);}
  assert.deepEqual(records.get('current'),document);records.set('scene_navigation',valid);
});

test('sealed read-only instance edits are rejected before both portable export and browser autosave',async()=>{
  const project=fixture('tamper'),derived=project.layers.find(l=>l.instanceOwner);derived.x+=7;
  await assert.rejects(downloadProject(project),/只读缓存|校验失败/);
  await assert.rejects(exportGodot(project),/只读缓存|校验失败/);
  await assert.rejects(saveProject(project),/只读缓存|校验失败/);
});


test('nested source navigation survives reload at each return level with both parent documents intact',async()=>{
  const parent=fixture('nested_navigation'),{stack,current:branch}=navigation(parent),leaf=openSceneResource(branch,'leaf');
  leaf.editorSceneResource='leaf';
  const second={parent:branch,resourceId:'leaf',sourceId:leaf.id,libraryId:branch.sceneLibraryId,selected:branch.bones[0].id,animation:'idle',time:.7};
  await saveSceneNavigation([...stack,second],leaf);
  const restored=await loadSceneNavigation();assert.equal(restored.length,2);
  assert.equal((await loadSavedProject()).id,leaf.id);assert.equal((await loadSavedProject()).editorSceneResource,'leaf');
  assert.equal(restored[0].parent.id,parent.id);assert.equal(restored[1].parent.id,branch.id);
  assert.equal(restored[1].parent.editorSceneResource,'branch');
  await saveSceneNavigation(restored.slice(0,-1),restored.at(-1).parent);
  assert.equal((await loadSceneNavigation()).length,1);assert.equal((await loadSavedProject()).id,branch.id);
  assert.equal((await loadSavedProject()).editorSceneResource,'branch');
  const final=await loadSceneNavigation();await saveSceneNavigation([],final[0].parent);
  assert.deepEqual(await loadSceneNavigation(),[]);assert.equal((await loadSavedProject()).id,parent.id);
});

test('a synchronous second write failure explicitly aborts the already staged navigation write',async()=>{
  const parent=fixture('put_failure'),{stack,current}=navigation(parent),priorCurrent=structuredClone(records.get('current')),priorNavigation=structuredClone(records.get('scene_navigation'));
  failSecondPut=true;await assert.rejects(saveSceneNavigation(stack,current),/second put failed/);
  await new Promise(resolve=>queueMicrotask(resolve));
  assert.deepEqual(records.get('current'),priorCurrent);assert.deepEqual(records.get('scene_navigation'),priorNavigation);
  await saveSceneNavigation(stack,current);assert.equal((await loadSceneNavigation()).length,1);
});

test('independent instance skins and inactive textures survive autosave, editable import and the real Godot ZIP',async()=>{
  const parent=newAsset('scene','Skin test',200,120,png()),source=newAsset('character','Shared actor',40,40,png());
  addImageNode(source,'root',{src:remote('instance_normal','#dd3344'),width:4,height:4,name:'Actor'},20,20,4);
  source.layers[0].appearanceLinked=true;source.appearances.normal.texture=source.layers[0].texture;
  source.textures.damage={src:remote('instance_damage','#3366dd'),width:4,height:4,name:'Damage'};
  source.textures.unused={src:remote('instance_unused','#ffaa11'),width:4,height:4,name:'Unused'};
  source.appearances.damage={name:'战损',texture:'damage'};
  const rid=addSceneResource(parent,source),left=instantiateScene(parent,rid,{x:50,y:60}),right=instantiateScene(parent,rid,{x:150,y:60,appearance:'damage'});
  await saveProject(parent,{navigation:[]});const restored=await loadSavedProject();
  assert.equal(nodeOf(restored,left).preset.appearance,'normal');assert.equal(nodeOf(restored,right).preset.appearance,'damage');
  assert.equal(nodeOf(restored,left).sceneInstance.appearance,undefined);assert.equal(nodeOf(restored,right).sceneInstance.appearance,'damage');
  assert.deepEqual(validateSceneCache(restored),[]);
  const editable=await downloadProject(restored),imported=await importProjectFile({text:()=>editable.blob.text()});
  assert.deepEqual(validateSceneCache(imported),[]);assertPortable(imported);
  const zip=await exportGodot(imported),runtime=json(await unzip(zip.blob),'asset.motion.json');
  for(const id of [left,right]){
    assert.equal(nodeOf(runtime,id).sceneInstance,undefined);assert.deepEqual(Object.keys(nodeOf(runtime,id).preset.appearances),['normal','damage']);
    assert.equal(runtime.layers.filter(l=>l.appearanceRoot===id).length,1);
  }
  const first=runtime.layers.find(l=>l.appearanceRoot===left),second=runtime.layers.find(l=>l.appearanceRoot===right);
  assert.equal(runtime.textures[getLayerTextureId(runtime,first)].src,png('#dd3344'));
  assert.equal(runtime.textures[getLayerTextureId(runtime,second)].src,png('#3366dd'));
  assert.ok(Object.values(runtime.textures).some(t=>t.src===png('#ffaa11')),'unused source resources were removed while compiling appearance domains');
  setSceneAppearance(imported,left,'damage');assert.equal(nodeOf(imported,right).preset.appearance,'damage');
  setSceneAppearance(imported,right,'normal');assert.equal(nodeOf(imported,left).preset.appearance,'damage');
  assert.deepEqual(validateSceneCache(imported),[]);
});

test('local and converted editor placements survive browser storage and editable downloads but are absent from the Godot ZIP',async()=>{
  const parent=newAsset('scene','Placed local copies',200,120,png()),source=newAsset('character','Art',40,60,png(),{rootKind:'group'});
  addImageNode(source,'root',{src:png('#9966bb'),width:4,height:4,name:'Art'},20,30,5);
  source.animations[0].tracks.root=[{time:0,x:12,rotation:30}];
  insertEffect(parent,source,{parent:'root',clipId:'idle',sourceClip:'idle',x:40,y:60,scale:.6});
  const rid=addSceneResource(parent,source),instance=instantiateScene(parent,rid,{x:150,y:60,scale:.6});makeSceneLocal(parent,instance);
  const expectedPose=getSceneBindPose(parent),expected=parent.layers.map(l=>getLayerVertices(parent,expectedPose,l));
  assert.equal(Object.keys(expectedPose).length,2);await saveProject(parent,{navigation:[]});
  const loaded=await loadSavedProject(),download=await downloadProject(loaded),reopened=await importProjectFile({text:()=>download.blob.text()});
  assert.deepEqual(getSceneBindPose(reopened),expectedPose);assert.deepEqual(reopened.layers.map(l=>getLayerVertices(reopened,getSceneBindPose(reopened),l)),expected);
  assert.ok(reopened.bones.some(n=>n.editorPlacement));
  const runtime=json(await unzip((await exportGodot(reopened)).blob),'asset.motion.json');
  assert.ok(runtime.bones.every(n=>n.editorPlacement===undefined));assert.equal(runtime.layers.length,reopened.layers.length);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addNode,addImageNode,nodeOf,typeOf,insertEffect,duplicateBranches} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene,updateSceneResource,setSceneBinding,setSceneAppearance,makeSceneLocal,deleteSceneInstance,duplicateSceneInstance,refreshSceneInstances,openSceneResource,flattenScene,validateSceneCache,getSceneBindPose} from '../dist/scene-model.js';
import {validateProject,applyEdit,samplePose,sampleEffects,getLayerVertices,getLayerTextureId,getBoneWorld,collectBounds,nodeOpacity,exportRuntime} from '../dist/engine.js';
import {selectionGeometry} from '../dist/selection-overlay.js';
import {translateSceneNodes} from '../dist/scene-authoring.js';
import {sealSceneCache} from '../dist/scene-cache.js';
const empty='data:image/png;base64,fixture';
const valid=p=>assert.deepEqual(validateProject(p),[]);
const copy=p=>structuredClone(p);
const owned=(p,id)=>p.bones.filter(n=>n.instanceOwner===id);
const art=(p,id)=>p.layers.filter(l=>l.instanceOwner===id);
function parent(){const p=newAsset('scene','Main',400,300,empty,{rootKind:'group'});p.animations=[{id:'idle',name:'Idle',duration:4,loop:false,tracks:{},events:[]},{id:'attack',name:'Attack',duration:3,loop:false,tracks:{},events:[]}];return p;}
function source(type='character'){
  const p=newAsset(type,'Shared blade',100,160,empty,{rootKind:'group'}),rig=addNode(p,'group','root','Rig','rig',50,80);
  rig.locked=true;const sprite=addImageNode(p,'rig',{src:'data:image/png;base64,art',width:12,height:24,name:'Blade'},50,60);
  const sparks=addNode(p,'emitter','rig','Sparks','sparks',50,40);sparks.emitter={...sparks.emitter,rate:12,life:.6,radius:0};
  p.animations=[{id:'idle',name:'Sway',duration:1,loop:true,tracks:{rig:[{time:0,rotation:-25},{time:.5,rotation:25},{time:1,rotation:-25}]},events:[{time:.5,name:'source_marker'}],effects:{sparks:[{start:.1,end:.7}]}},
    {id:'strike',name:'Strike',duration:.8,loop:false,tracks:{rig:[{time:0,rotation:-45},{time:.4,rotation:90},{time:.8,rotation:20}]},events:[{time:.4,name:'hit'}],effects:{sparks:[{start:.2,end:.2}]}}];
  p.selectedBone=sprite.id;valid(p);return p;
}
function setup(){const p=parent(),q=source(),rid=addSceneResource(p,q),id=instantiateScene(p,rid,{parent:'root',clipId:'idle',sourceClip:'idle',at:.1,repeat:true,x:120,y:150,scale:.7});valid(p);return {p,q,rid,id};}
function unchanged(p,fn,re){const before=copy(p);assert.throws(fn,re);assert.deepEqual(p,before);}

test('zero-origin scenes place the artwork at the instance pivot in bind pose, playback and local copies',()=>{
  for(const rootKind of ['group','node'])for(const useClipTrack of [false,true]){
    const p=parent(),q=newAsset('generic','Lamp',1024,1024,empty,{rootKind,rootOrigin:{x:0,y:0}});
    const sprite=addImageNode(q,'root',{src:empty,width:80,height:80,name:'Light'},0,0);
    const rid=addSceneResource(p,q),id=instantiateScene(p,rid,{x:120,y:80,scale:.5,useClipTrack});
    const checkRect=(doc,pose,x)=>{
      const points=getLayerVertices(doc,pose,doc.layers[0]);
      assert.deepEqual([Math.min(...points.map(v=>v.x)),Math.max(...points.map(v=>v.x)),Math.min(...points.map(v=>v.y)),Math.max(...points.map(v=>v.y))],[x-20,x+20,60,100]);
    };
    checkRect(p,getSceneBindPose(p),120);
    checkRect(p,samplePose(p,'idle',.25),120);
    q.animations[0].tracks[sprite.id]=[{time:0,x:12}];
    updateSceneResource(p,rid,q);
    const restored=JSON.parse(JSON.stringify(p));
    checkRect(restored,getSceneBindPose(restored),120);
    checkRect(restored,samplePose(restored,'idle',.25),126);
    makeSceneLocal(restored,id);valid(restored);
    checkRect(restored,getSceneBindPose(restored),120);
    checkRect(restored,samplePose(restored,'idle',.25),126);
    assert.equal(nodeOf(exportRuntime(q),'root').preset.placementOrigin,undefined);
  }
});

test('scaled nested zero-origin Clips compose each local displacement once after reopening',()=>{
  for(const rootKind of ['group','node']){
    const make=name=>newAsset('generic',name,1024,1024,empty,{rootKind,rootOrigin:{x:0,y:0}});
    const lamp=make('Light'),room=make('Room'),stage=parent();
    const image=addImageNode(lamp,'root',{src:empty,width:80,height:80,name:'Glow'},0,0);
    lamp.animations[0].tracks[image.id]=[{time:0,x:7,y:-10}];
    instantiateScene(room,addSceneResource(room,lamp),{x:30,y:-20,scale:.5,useClipTrack:true});
    instantiateScene(stage,addSceneResource(stage,room),{x:120,y:80,scale:2,useClipTrack:true});
    const restored=JSON.parse(JSON.stringify(stage));
    refreshSceneInstances(restored);valid(restored);
    const bounds=pose=>{
      const vertices=getLayerVertices(restored,pose,restored.layers[0]);
      return [Math.min(...vertices.map(v=>v.x)),Math.min(...vertices.map(v=>v.y)),Math.max(...vertices.map(v=>v.x)),Math.max(...vertices.map(v=>v.y))];
    };
    assert.deepEqual(bounds(getSceneBindPose(restored)),[140,0,220,80]);
    assert.deepEqual(bounds(samplePose(restored,'idle',.35)),[147,-10,227,70]);
  }
});

test('legacy artwork centered on its canvas keeps its placement even with an identity root at zero',()=>{
  const p=parent(),q=newAsset('character','Older scene',640,360,empty,{rootKind:'group'});
  Object.assign(nodeOf(q,'root'),{x:0,y:0,tipX:0,tipY:24});
  addImageNode(q,'root',{src:empty,width:20,height:40,name:'Image'},320,180);
  const rid=addSceneResource(p,q);
  instantiateScene(p,rid,{x:70,y:105,useClipTrack:true});
  for(const pose of [getSceneBindPose(p),samplePose(p,'idle',.5)]){
    const points=getLayerVertices(p,pose,p.layers[0]);
    assert.equal(Math.min(...points.map(v=>v.x)),60);
    assert.equal(Math.min(...points.map(v=>v.y)),85);
  }
  nodeOf(q,'root').preset.placementOrigin='unknown';
  assert.match(validateProject(q).join(' '),/场景放置原点/);
});

test('any asset category registers as a scene definition and instantiates a real shared reference with a readonly render cache',()=>{
  for(const type of ['character','scene','effect','generic']){
    const p=parent(),q=source(type),original=copy(q),rid=addSceneResource(p,q),id=instantiateScene(p,rid,{x:100,y:100});
    assert.equal(p.sceneLibrary[rid].revision,1);assert.equal(typeOf(p.sceneLibrary[rid].scene),type);assert.deepEqual(q,original);
    assert.equal(nodeOf(p,id).sceneInstance.resourceId,rid);assert.equal(nodeOf(p,id).kind,'group');assert.equal(nodeOf(p,id).locked,false);
    assert.ok(owned(p,id).length>q.bones.length);assert.ok(owned(p,id).every(n=>n.locked));assert.ok(art(p,id).every(l=>l.locked));
    assert.deepEqual(validateSceneCache(p),[]);valid(p);
  }
});
test('one instance supports a separate source clip per parent action without duplicating its geometry or copying gameplay events',()=>{
  const {p,rid,id}=setup(),count=owned(p,id).length,root=nodeOf(p,id);
  const inner=owned(p,id).find(n=>n.parent===id);
  assert.equal(nodeOpacity(p,samplePose(p,'attack',.5),inner.id),0);
  setSceneBinding(p,id,'attack',{sourceClip:'strike',at:.25,repeat:false});
  assert.equal(owned(p,id).length,count);assert.equal(nodeOf(p,id).sceneInstance.resourceId,rid);
  assert.equal(nodeOpacity(p,samplePose(p,'attack',.1),inner.id),0);assert.equal(nodeOpacity(p,samplePose(p,'attack',.5),inner.id),1);
  assert.deepEqual(p.animations.find(a=>a.id==='attack').events,[]);
  assert.deepEqual(nodeOf(p,id).sceneInstance.bindings.attack,{sourceClip:'strike',at:.25,repeat:false});
  setSceneBinding(p,id,'attack',null);assert.equal(nodeOpacity(p,samplePose(p,'attack',.5),inner.id),0);
  assert.equal(nodeOf(p,id).x,root.x);valid(p);
});
test('updating a source propagates to every instance while preserving independent root keys and drawing order',()=>{
  let {p,q,rid,id}=setup();const second=duplicateSceneInstance(p,id);
  p=applyEdit(p,{type:'set_key',animationId:'idle',boneId:id,time:.4,x:21,rotation:12,sx:1.2,opacity:.6});
  p=applyEdit(p,{type:'set_key',animationId:'idle',boneId:second,time:.4,x:-30,rotation:-20,sy:.8});
  const firstKeys=copy(p.animations[0].tracks[id]),secondKeys=copy(p.animations[0].tracks[second]),roots=[copy(nodeOf(p,id)),copy(nodeOf(p,second))];
  const fg=addImageNode(p,'root',{src:empty,width:10,height:10,name:'Foreground'},50,50),foreground=p.layers.find(l=>l.bone===fg.id);valid(p);
  q.layers[0].width=31;q.textures[q.layers[0].texture].src='data:image/png;base64,updated';
  addImageNode(q,'rig',{src:empty,width:5,height:7,name:'Added ornament'},60,60);
  const revision=updateSceneResource(p,rid,q);assert.equal(revision,2);
  for(const rootId of [id,second]){
    assert.ok(art(p,rootId).some(l=>l.width===31));assert.equal(art(p,rootId).length,2);
    assert.ok(art(p,rootId).every(l=>l.z<foreground.z),'source update covered a later foreground');
  }
  assert.deepEqual(p.animations[0].tracks[id],firstKeys);assert.deepEqual(p.animations[0].tracks[second],secondKeys);
  assert.equal(nodeOf(p,id).x,roots[0].x);assert.equal(nodeOf(p,second).y,roots[1].y);valid(p);
});
test('making an instance local restores source locks and disconnects later source changes; deleting another cleans cache textures',()=>{
  const {p,q,rid,id}=setup(),second=duplicateSceneInstance(p,id),oldArt=art(p,id)[0],oldWidth=oldArt.width;
  const rig=owned(p,id).find(n=>n.name==='Rig');assert.equal(rig.sceneSourceLocked,true);
  makeSceneLocal(p,id);assert.equal(nodeOf(p,id).sceneInstance,undefined);assert.equal(nodeOf(p,rig.id).locked,true);
  assert.equal(p.layers.find(l=>l.id===oldArt.id).locked,false);assert.ok(!owned(p,id).length);
  q.layers[0].width=oldWidth+19;updateSceneResource(p,rid,q);
  assert.equal(p.layers.find(l=>l.id===oldArt.id).width,oldWidth);assert.equal(art(p,second)[0].width,oldWidth+19);
  deleteSceneInstance(p,second);assert.ok(!nodeOf(p,second));assert.ok(!owned(p,second).length);assert.ok(!Object.values(p.textures).some(t=>t.instanceOwner===second));
  assert.ok(p.sceneLibrary[rid],'deleting an instance must not delete its reusable source');valid(p);
});
test('nested resources share one library, are recursively materialized, and propagate leaf changes to outer and direct instances',()=>{
  const leaf=source('effect'),room=parent(),leafId=addSceneResource(room,leaf,{id:'leaf'});
  instantiateScene(room,leafId,{parent:'root',clipId:'idle',sourceClip:'idle',repeat:true,x:100,y:100});
  const p=parent(),roomId=addSceneResource(p,room,{id:'room'}),outer=instantiateScene(p,roomId,{clipId:'idle',sourceClip:'idle',x:200,y:150}),direct=instantiateScene(p,'leaf',{clipId:'idle',sourceClip:'idle',x:40,y:70});
  assert.equal(Object.keys(p.sceneLibrary).length,2);assert.ok(p.sceneLibrary.room.scene.bones.some(n=>n.sceneInstance));
  assert.ok(!p.sceneLibrary.room.scene.bones.some(n=>n.instanceOwner));assert.equal(p.sceneLibrary.room.scene.sceneLibrary,undefined);
  assert.ok(owned(p,outer).every(n=>!n.sceneInstance));
  leaf.layers[0].width=45;updateSceneResource(p,'leaf',leaf);
  assert.ok(art(p,outer).some(l=>l.width===45));assert.ok(art(p,direct).some(l=>l.width===45));
  const opened=openSceneResource(p,roomId);assert.equal(opened.sceneLibraryId,p.sceneLibraryId);valid(opened);
  leaf.layers[0].width=49;updateSceneResource(opened,'leaf',leaf);
  opened.editorSceneResource='room';updateSceneResource(p,'room',opened);
  assert.ok(art(p,outer).some(l=>l.width===49));assert.ok(art(p,direct).some(l=>l.width===49));
  assert.equal(p.sceneLibrary.room.scene.editorSceneResource,undefined);valid(p);
});
test('importing nested libraries handles resource ID collisions without overwriting existing sources',()=>{
  const p=parent(),first=source();addSceneResource(p,first,{id:'scene'});
  const incoming=parent(),different=source('effect');different.name='Different';different.layers[0].width=37;
  addSceneResource(incoming,different,{id:'scene'});instantiateScene(incoming,'scene',{x:50,y:50});
  const old=copy(p.sceneLibrary.scene),id=addSceneResource(p,incoming);
  assert.deepEqual(p.sceneLibrary.scene,old);assert.notEqual(id,'scene');
  const ref=p.sceneLibrary[id].scene.bones.find(n=>n.sceneInstance).sceneInstance.resourceId;
  assert.notEqual(ref,'scene');assert.equal(p.sceneLibrary[ref].scene.layers[0].width,37);instantiateScene(p,id,{x:200,y:120});valid(p);
});
test('invalid references, bad bindings and cycles leave the entire project untouched',()=>{
  const {p,q,rid,id}=setup();
  unchanged(p,()=>instantiateScene(p,'missing',{x:1,y:1}),/找不到/);
  unchanged(p,()=>setSceneBinding(p,id,'idle',{sourceClip:'missing',at:0}),/找不到这个动作/);
  unchanged(p,()=>setSceneBinding(p,id,'idle',{sourceClip:'idle',at:5}),/结束之前/);
  unchanged(p,()=>setSceneBinding(p,id,'idle',{sourceClip:'idle',at:0,bad:true}),/未知字段/);
  unchanged(p,()=>instantiateScene(p,rid,{parent:owned(p,id)[0].id}),/只读|源预设/);
  const opened=openSceneResource(p,rid);instantiateScene(opened,rid,{x:10,y:10});
  unchanged(p,()=>updateSceneResource(p,rid,opened),/引用自己|循环/);
  const bad=copy(q);bad.layers[0].width=-1;unchanged(p,()=>updateSceneResource(p,rid,bad),/无效/);
  nodeOf(p,id).locked=true;unchanged(p,()=>makeSceneLocal(p,id),/解锁/);unchanged(p,()=>setSceneBinding(p,id,'idle',null),/解锁/);
});
test('nesting and library resource limits reject oversized imported graphs atomically',()=>{
  const p=parent(),incoming=parent();incoming.sceneLibrary={};
  function bare(name,ref){
    const doc=newAsset('generic',name,100,100,empty);
    if(ref){const n=addNode(doc,'group','root','Child','child',50,50);n.sceneInstance={resourceId:ref,scale:1,bindings:{idle:{sourceClip:'idle',at:0,repeat:false}}};}
    return doc;
  }
  for(let i=0;i<10;i++)incoming.sceneLibrary['chain_'+i]={name:'Chain '+i,revision:1,scene:bare('Chain '+i,i<9?'chain_'+(i+1):null)};
  const root=addNode(incoming,'group','root','Top','top',50,50);root.sceneInstance={resourceId:'chain_0',scale:1,bindings:{idle:{sourceClip:'idle',at:0,repeat:false}}};
  unchanged(p,()=>addSceneResource(p,incoming),/8 层/);
  const wide=parent();wide.sceneLibrary={};
  for(let i=0;i<33;i++){
    const key='leaf_'+i;wide.sceneLibrary[key]={name:key,revision:1,scene:bare(key)};
    addNode(wide,'group','root',key,key,50,50).sceneInstance={resourceId:key,scale:1,bindings:{idle:{sourceClip:'idle',at:0,repeat:false}}};
  }
  unchanged(p,()=>addSceneResource(p,wide),/32 份/);
});
test('cache validation rejects tampering but leaves root transforms editable; explicit refresh repairs derived data',()=>{
  const {p,id,rid}=setup(),child=owned(p,id)[1],snapshot=copy(p);
  child.x+=8;assert.ok(validateSceneCache(p).some(e=>e.includes('只读缓存')));assert.throws(()=>flattenScene(p),/只读缓存/);
  refreshSceneInstances(p);assert.equal(nodeOf(p,child.id).x,nodeOf(snapshot,child.id).x);valid(p);
  p.sceneLibrary[rid].scene.layers[0].width+=3;assert.ok(validateSceneCache(p).some(e=>e.includes('引用已改变')));
  refreshSceneInstances(p);assert.equal(art(p,id)[0].width,15);valid(p);
  const changed=applyEdit(p,{type:'set_key',animationId:'idle',boneId:id,time:.6,x:11,rotation:18});valid(changed);
});
test('flattened output has no scene reference metadata and preserves sampled geometry, opacity and real effects',()=>{
  let {p,id}=setup();p=applyEdit(p,{type:'set_key',animationId:'idle',boneId:id,time:0,x:20,y:10,rotation:12,sx:.8,sy:1.1,opacity:.7});
  p.editorSceneResource='temporary';const before=copy(p),flat=flattenScene(p);
  for(const k of ['sceneLibrary','sceneLibraryId','editorSceneResource'])assert.equal(flat[k],undefined);
  assert.ok(flat.bones.every(n=>!n.sceneInstance&&!n.instanceOwner&&n.sceneSourceLocked===undefined));assert.ok(flat.layers.every(l=>!l.instanceOwner&&l.sceneSourceLocked===undefined));
  assert.ok(Object.values(flat.textures).every(t=>!t.instanceOwner));valid(flat);
  for(const t of [0,.2,.6,1.1,2.5,3.99]){
    assert.deepEqual(sampleEffects(flat,'idle',t),sampleEffects(p,'idle',t));
    const a=samplePose(p,'idle',t),b=samplePose(flat,'idle',t);
    for(const layer of p.layers)assert.deepEqual(getLayerVertices(p,a,layer),getLayerVertices(flat,b,layer.id));
  }
  assert.deepEqual(p,before);
});

function appearanceSource(){
  const q=source(),base=q.layers[0].texture;
  addImageNode(q,'root',{src:'data:image/png;base64,backplate',width:12,height:24,name:'Backplate'},35,90);
  for(const [id,name] of [['damage','战损'],['ghost','幽灵'],['detail','破损细节'],['unused','未使用纹理']])q.textures[id]={src:'data:image/png;base64,'+id,width:12,height:24,name};
  q.appearances={normal:{name:'常态',texture:base},damage:{name:'战损',texture:'damage'},ghost:{name:'幽灵',texture:'ghost'}};
  q.layers.forEach(l=>l.appearanceLinked=true);q.layers[0].textureOverrides={damage:'detail'};
  valid(q);return q;
}
const renderedSource=(p,layer)=>p.textures[getLayerTextureId(p,layer)].src;

test('shared instances keep independent appearance domains, inactive catalogs and root animation through rebuilds',()=>{
  let p=parent();const q=appearanceSource(),rid=addSceneResource(p,q),first=instantiateScene(p,rid,{x:110,y:150}),second=instantiateScene(p,rid,{x:290,y:150,appearance:'damage'});
  p=applyEdit(p,{type:'set_key',animationId:'idle',boneId:first,time:0,x:14,rotation:17,sx:1.2,sy:.8});
  const keys=copy(p.animations[0].tracks[first]),vertices=art(p,first).map(l=>getLayerVertices(p,samplePose(p,'idle',.35),l));
  assert.equal(nodeOf(p,first).preset.type,'character');assert.equal(nodeOf(p,first).preset.appearance,'normal');assert.equal(nodeOf(p,second).preset.appearance,'damage');
  assert.ok(art(p,first).every(l=>l.appearanceRoot===first));assert.ok(art(p,second).every(l=>l.appearanceRoot===second));
  assert.equal(owned(p,first).filter(n=>n.preset).length,0,'the compiled placement must not publish a duplicate preset root');
  for(const id of [first,second]){
    assert.deepEqual(Object.keys(nodeOf(p,id).preset.appearances),['normal','damage','ghost']);
    assert.equal(Object.values(p.textures).filter(t=>t.instanceOwner===id).length,Object.keys(q.textures).length,'unselected and unused source textures must survive compilation');
  }
  assert.equal(renderedSource(p,art(p,first)[0]),q.textures[q.layers[0].texture].src);
  assert.equal(renderedSource(p,art(p,second)[0]),q.textures.detail.src);
  assert.equal(renderedSource(p,art(p,second)[1]),q.textures.damage.src);
  p.appearances.damage={name:'父级外观'};p.appearance='damage';
  assert.equal(renderedSource(p,art(p,first)[0]),q.textures[q.layers[0].texture].src,'parent appearance must not leak into an instance domain');
  setSceneAppearance(p,first,'ghost');assert.equal(nodeOf(p,second).preset.appearance,'damage');
  assert.equal(renderedSource(p,art(p,first)[0]),q.textures.ghost.src);
  assert.deepEqual(p.animations[0].tracks[first],keys);
  assert.deepEqual(art(p,first).map(l=>getLayerVertices(p,samplePose(p,'idle',.35),l)),vertices);
  const textureIds=Object.keys(p.textures).sort();refreshSceneInstances(p);refreshSceneInstances(p);
  assert.deepEqual(Object.keys(p.textures).sort(),textureIds,'refresh must not accumulate old appearance textures');
  assert.deepEqual(validateSceneCache(p),[]);valid(p);
});

test('source appearance changes update followers, preserve explicit choices and reject removed choices atomically',()=>{
  const p=parent(),q=appearanceSource(),rid=addSceneResource(p,q),follower=instantiateScene(p,rid),fixed=instantiateScene(p,rid,{appearance:'damage'});
  q.appearance='ghost';q.textures.ghost.src='data:image/png;base64,ghost_updated';updateSceneResource(p,rid,q);
  assert.equal(nodeOf(p,follower).sceneInstance.appearance,undefined);assert.equal(nodeOf(p,follower).preset.appearance,'ghost');
  assert.equal(nodeOf(p,fixed).sceneInstance.appearance,'damage');assert.equal(nodeOf(p,fixed).preset.appearance,'damage');
  assert.equal(renderedSource(p,art(p,follower)[0]),q.textures.ghost.src);
  for(const value of ['missing','',null,37])unchanged(p,()=>instantiateScene(p,rid,{appearance:value}),/外观/);
  unchanged(p,()=>setSceneAppearance(p,fixed,'missing'),/不存在外观/);
  const removed=copy(q);delete removed.appearances.damage;
  unchanged(p,()=>updateSceneResource(p,rid,removed),/不存在外观.*damage/);
  setSceneAppearance(p,fixed,null);assert.equal(nodeOf(p,fixed).sceneInstance.appearance,undefined);assert.equal(nodeOf(p,fixed).preset.appearance,'ghost');
  updateSceneResource(p,rid,removed);assert.equal(nodeOf(p,fixed).preset.appearances.damage,undefined);
  const saved=copy(p);nodeOf(p,fixed).sceneInstance.appearance='missing';
  assert.match(validateProject(p).join('\n'),/不存在实例外观/);
  const invalid=copy(p);assert.throws(()=>refreshSceneInstances(p),/不存在外观/);assert.deepEqual(p,invalid);
  Object.assign(p,saved);valid(p);
});

test('nested appearance roots remain distinct after flatten and export, with child skins independent of outer skins',()=>{
  const leaf=appearanceSource(),room=parent();room.name='Room';room.appearances.damage={name:'房间破损'};
  const leafId=addSceneResource(room,leaf,{id:'leaf'}),inner=instantiateScene(room,leafId,{x:120,y:150,appearance:'damage'});
  const p=parent(),roomId=addSceneResource(p,room,{id:'room'}),outer=instantiateScene(p,roomId,{x:130,y:150,appearance:'damage'}),other=instantiateScene(p,roomId,{x:280,y:150});
  const childRoot=owned(p,outer).find(n=>n.preset?.type==='character'),otherRoot=owned(p,other).find(n=>n.preset?.type==='character');
  assert.ok(childRoot&&otherRoot);assert.notEqual(childRoot.id,otherRoot.id);assert.equal(childRoot.preset.appearance,'damage');
  assert.ok(art(p,outer).every(l=>l.appearanceRoot===childRoot.id));assert.ok(art(p,other).every(l=>l.appearanceRoot===otherRoot.id));
  const flat=flattenScene(p),runtime=exportRuntime(flat),before=copy(runtime),firstLayer=runtime.layers.find(l=>l.appearanceRoot===childRoot.id),secondLayer=runtime.layers.find(l=>l.appearanceRoot===otherRoot.id);
  for(const id of [outer,other,childRoot.id,otherRoot.id])assert.deepEqual(nodeOf(runtime,id).preset,nodeOf(p,id).preset);
  assert.equal(nodeOf(runtime,outer).sceneInstance,undefined);assert.equal(runtime.sceneLibrary,undefined);
  for(const t of [.2,.7,1.4]){
    const pose=samplePose(p,'idle',t),exported=samplePose(runtime,'idle',t);
    for(const layer of p.layers)assert.deepEqual(getLayerVertices(p,pose,layer),getLayerVertices(runtime,exported,layer.id));
  }
  nodeOf(runtime,childRoot.id).preset.appearance='ghost';
  assert.equal(renderedSource(runtime,firstLayer),leaf.textures.ghost.src);assert.equal(renderedSource(runtime,secondLayer),leaf.textures.detail.src);
  assert.equal(nodeOf(runtime,outer).preset.appearance,'damage');assert.equal(nodeOf(p,childRoot.id).preset.appearance,'damage');
  assert.equal(nodeOf(room,inner).preset.appearance,'damage');
  assert.deepEqual(runtime.animations,before.animations,'switching one nested skin must not change the compiled parent timeline');
  valid({...runtime,format:'atelier-motion'});
});

test('appearance overrides and inactive cached resources are protected by source and content fingerprints',()=>{
  const p=parent(),q=appearanceSource(),rid=addSceneResource(p,q),id=instantiateScene(p,rid,{appearance:'damage'});
  for(const mutate of [
    x=>nodeOf(x,id).preset.appearance='ghost',
    x=>nodeOf(x,id).preset.appearances.ghost.name='Changed',
    x=>x.textures[nodeOf(x,id).preset.appearances.ghost.texture].src='data:image/png;base64,tampered',
    x=>Object.values(x.textures).find(t=>t.instanceOwner===id&&t.name==='未使用纹理').src='data:image/png;base64,tampered_unused'
  ]){
    const changed=copy(p);mutate(changed);assert.match(validateSceneCache(changed).join('\n'),/只读缓存/);assert.throws(()=>flattenScene(changed),/只读缓存/);
  }
  const changed=copy(p);nodeOf(changed,id).sceneInstance.appearance='ghost';assert.match(validateSceneCache(changed).join('\n'),/引用已改变/);
  refreshSceneInstances(changed);assert.equal(nodeOf(changed,id).preset.appearance,'ghost');assert.deepEqual(validateSceneCache(changed),[]);
});

test('duplicating and localizing an instance preserve independent skins without dangling texture domains',()=>{
  const p=parent(),q=appearanceSource(),rid=addSceneResource(p,q),original=instantiateScene(p,rid,{appearance:'damage'}),duplicate=duplicateSceneInstance(p,original);
  assert.equal(nodeOf(p,duplicate).preset.appearance,'damage');setSceneAppearance(p,duplicate,'ghost');
  assert.equal(nodeOf(p,original).preset.appearance,'damage');
  const localLayer=art(p,duplicate)[0],localTexture=getLayerTextureId(p,localLayer);makeSceneLocal(p,duplicate);
  assert.equal(nodeOf(p,duplicate).sceneInstance,undefined);assert.equal(nodeOf(p,duplicate).preset.appearance,'ghost');assert.equal(localLayer.appearanceRoot,duplicate);
  assert.equal(p.textures[localTexture].instanceOwner,undefined);
  q.textures.ghost.src='data:image/png;base64,new_source_ghost';updateSceneResource(p,rid,q);
  assert.equal(renderedSource(p,p.layers.find(l=>l.id===localLayer.id)),'data:image/png;base64,ghost');
  deleteSceneInstance(p,original);assert.ok(!Object.values(p.textures).some(t=>t.instanceOwner));
  assert.equal(nodeOf(p,duplicate).preset.appearances.ghost.texture,localTexture);valid(p);
});

test('static editor placement separates two instances for artwork, selection and bounds without sampling source animation',()=>{
  const p=newAsset('scene','Wide scene',2048,1536,empty,{rootKind:'group'}),q=source(),rid=addSceneResource(p,q);
  const first=instantiateScene(p,rid,{x:0,y:100,scale:.9,at:.5}),second=instantiateScene(p,rid,{x:950,y:100,scale:.9,at:1});
  p.animations[0].tracks.root=[{time:0,x:400,rotation:35}];
  const before=copy(p),runtime=exportRuntime(flattenScene(p)),loaded=copy(p),rest=getSceneBindPose(loaded);
  const a=art(loaded,first)[0],b=art(loaded,second)[0],av=getLayerVertices(loaded,rest,a),bv=getLayerVertices(loaded,rest,b),sourceVertices=getLayerVertices(q,{},q.layers[0]);
  for(let i=0;i<av.length;i++){
    assert.ok(Math.abs(av[i].x-(sourceVertices[i].x-q.canvas.width/2)*.9)<1e-8);
    assert.ok(Math.abs(av[i].y-((sourceVertices[i].y-q.canvas.height/2)*.9+100))<1e-8);
    assert.ok(Math.abs(bv[i].x-av[i].x-950)<1e-8);assert.ok(Math.abs(bv[i].y-av[i].y)<1e-8);
  }
  assert.ok(collectBounds(loaded,rest).width>950);assert.ok(collectBounds(loaded,{}).width<100);
  const left=selectionGeometry(loaded,rest,first).bounds,right=selectionGeometry(loaded,rest,second).bounds;
  assert.ok(Math.abs(right.minX-left.minX-950)<1e-8,'selection geometry must follow the same placement as the rendered image');
  assert.equal(rest.root,undefined);assert.ok(Object.values(rest).every(value=>value.rotation===0&&value.opacity===1));
  assert.deepEqual(loaded,before,'reconstructing a loaded editor view must not mutate its serialized cache');
  assert.deepEqual(exportRuntime(flattenScene(loaded)),runtime,'the display fix must not alter exported playback data');
});

test('static placement composes through nested sources and leaves local bone bind editing untouched',()=>{
  const leaf=source(),room=parent(),rid=addSceneResource(room,leaf),inner=instantiateScene(room,rid,{x:130,y:90,scale:.6});
  room.animations[0].tracks.root=[{time:0,x:300,rotation:60}];
  const p=parent(),roomId=addSceneResource(p,room),outer=instantiateScene(p,roomId,{x:210,y:110,scale:1.4});
  const local=addNode(p,'bone','root','Local bind joint','local_joint',20,30);local.tipX=40;local.tipY=60;
  p.animations[0].tracks[local.id]=[{time:0,x:90,rotation:45}];
  const loaded=copy(p),rest=getSceneBindPose(loaded),roomRest=getSceneBindPose(room),from=getLayerVertices(room,roomRest,art(room,inner)[0]),to=getLayerVertices(loaded,rest,art(loaded,outer)[0]);
  for(let i=0;i<to.length;i++){
    assert.ok(Math.abs(to[i].x-((from[i].x-room.canvas.width/2)*1.4+210))<1e-8);
    assert.ok(Math.abs(to[i].y-((from[i].y-room.canvas.height/2)*1.4+110))<1e-8);
  }
  assert.equal(Object.keys(rest).length,2,'only the two placement transforms belong in the editor rest pose');
  assert.equal(rest[local.id],undefined);assert.deepEqual(getBoneWorld(loaded,rest,local.id),getBoneWorld(loaded,{},local.id));
  const joint=nodeOf(loaded,local.id);joint.x=25;joint.y=35;joint.tipX=48;
  assert.deepEqual(getBoneWorld(loaded,getSceneBindPose(loaded),local.id),getBoneWorld(loaded,{},local.id));
  const firstId=Object.keys(rest)[0];rest[firstId].x=9999;
  assert.notEqual(getSceneBindPose(loaded)[firstId].x,9999,'callers cannot corrupt the cached placement');
  assert.deepEqual(getSceneBindPose(leaf),{});assert.deepEqual(validateSceneCache(loaded),[]);
});

test('local embedded placements survive duplication, nested insertion and editable JSON reopening without sampling bone keys',()=>{
  const p=parent(),q=source(),id=insertEffect(p,q,{parent:'root',clipId:'idle',sourceClip:'idle',x:120,y:95,scale:.65,at:.5});
  const layer=p.layers[0],original=getLayerVertices(p,getSceneBindPose(p),layer),sourceVertices=getLayerVertices(q,{},q.layers[0]);
  for(let i=0;i<original.length;i++){
    assert.ok(Math.abs(original[i].x-((sourceVertices[i].x-q.canvas.width/2)*.65+120))<1e-8);
    assert.ok(Math.abs(original[i].y-((sourceVertices[i].y-q.canvas.height/2)*.65+95))<1e-8);
  }
  const [duplicate]=duplicateBranches(p,[id]);translateSceneNodes(p,[duplicate],160,20);
  assert.deepEqual(nodeOf(p,duplicate).editorPlacement,nodeOf(p,id).editorPlacement);
  const copyLayer=p.layers.find(l=>l.appearanceRoot===duplicate),copied=getLayerVertices(p,getSceneBindPose(p),copyLayer);
  for(let i=0;i<copied.length;i++){assert.ok(Math.abs(copied[i].x-original[i].x-160)<1e-8);assert.ok(Math.abs(copied[i].y-original[i].y-20)<1e-8);}
  const reopened=JSON.parse(JSON.stringify(p));assert.deepEqual(getSceneBindPose(reopened),getSceneBindPose(p));
  const outer=parent();insertEffect(outer,reopened,{parent:'root',clipId:'idle',sourceClip:'idle',x:200,y:130,scale:.5});
  const nested=getLayerVertices(outer,getSceneBindPose(outer),outer.layers[0]);
  for(let i=0;i<nested.length;i++){
    assert.ok(Math.abs(nested[i].x-((original[i].x-p.canvas.width/2)*.5+200))<1e-8);
    assert.ok(Math.abs(nested[i].y-((original[i].y-p.canvas.height/2)*.5+130))<1e-8);
  }
  const unmarked=copy(outer);unmarked.bones.forEach(n=>delete n.editorPlacement);
  assert.equal(JSON.stringify(exportRuntime(outer)),JSON.stringify(exportRuntime(unmarked)),'editor placement hints must not change a single byte of playback data');
  assert.ok(!exportRuntime(outer).bones.some(n=>'editorPlacement' in n));valid(outer);
});

test('converting the final nested reference materializes explicit editor placement and preserves static and runtime geometry after reopening',()=>{
  const room=parent(),q=source(),rid=addSceneResource(room,q);instantiateScene(room,rid,{x:135,y:80,scale:.6});
  const p=parent(),roomId=addSceneResource(p,room),id=instantiateScene(p,roomId,{x:230,y:130,scale:1.2});
  // A saved reference created before editor hints still has authoritative
  // instance placement data; conversion must materialize it before unlinking.
  p.bones.forEach(n=>delete n.editorPlacement);p.bones.filter(n=>n.sceneInstance&&!n.instanceOwner).forEach(n=>sealSceneCache(p,n));
  const frame=getSceneBindPose(p),before=p.layers.map(l=>getLayerVertices(p,frame,l)),runtime=JSON.stringify(exportRuntime(flattenScene(p)));
  makeSceneLocal(p,id);assert.ok(!p.bones.some(n=>n.sceneInstance));assert.equal(p.bones.filter(n=>n.editorPlacement).length,2);
  const reopened=JSON.parse(JSON.stringify(p)),rest=getSceneBindPose(reopened);
  assert.equal(Object.keys(rest).length,2);assert.deepEqual(reopened.layers.map(l=>getLayerVertices(reopened,rest,l)),before);
  assert.equal(JSON.stringify(exportRuntime(flattenScene(reopened))),runtime);
  assert.ok(Object.keys(rest).every(nodeId=>nodeOf(reopened,nodeId).kind==='group'));
  valid(reopened);
});

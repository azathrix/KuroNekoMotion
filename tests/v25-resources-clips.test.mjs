import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addNode} from '../dist/asset-model.js';
import {
  createProject,addPreset,createDocument,closeDocument,updateDocument,saveDocument,renameAsset,instantiateProjectAsset,
  projectDependencies,projectAssetLocations,projectTextureLocations,duplicateProjectAsset,removeProjectAsset,
  relinkProjectAsset,validateProjectWorkspace,extractBranchPreset,refreshProjectReferences,resolveProjectScene
} from '../dist/project-model.js';
import {refreshSceneInstances,deleteSceneInstance,addSceneResource,instantiateScene,relinkSceneInstance,makeSceneLocal,localClipLosses} from '../dist/scene-model.js';
import {clipDragPatch,createClipPlaybackRuntime,resolveInstanceClipState,addClipTrackSegment,updateClipTrackSegment} from '../dist/clip-track.js';
import {validateProject,applyEdit,sampleEffects,samplePose} from '../dist/engine.js';
import {createPreviewPlayback} from '../dist/playback.js';
import {editTiming,mapTime} from '../dist/timing.js';

const clone=structuredClone;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const scene=(name,duration=2,loop=true)=>{
  const p=newAsset('generic',name,256,256,'',{rootKind:'group'});
  Object.assign(p.animations[0],{name:'Pulse',duration,loop});return p;
};
const track=(s,id)=>s.animations[0].clipTracks[id];
const root=(s,id)=>s.bones.find(n=>n.id===id);
function workspace(){
  let p=createProject(scene('Spark'),{assetId:'spark'});
  for(const name of ['room','city','other'])p=addPreset(p,scene(name),{assetId:name});
  const first=instantiateProjectAsset(p,'room','spark',{at:.2,x:12,y:31,scale:.5,appearance:'normal'});
  const second=instantiateProjectAsset(first.project,'room','spark',{at:.6,clipTrack:{mode:'independent'}});
  p=saveDocument(second.project,'room');
  p=saveDocument(instantiateProjectAsset(p,'city','room',{at:.3}).project,'city');
  return {p,first:first.instanceId,second:second.instanceId,alias:first.resourceId};
}

test('saved and draft references locate the instance, parent action, segment and trigger, including indirect users',()=>{
  let {p,first,second}=workspace();
  p=createDocument(p,scene('Scratch'),{documentId:'draft'});
  p=instantiateProjectAsset(p,'draft','room',{at:.4}).project;
  const graph=projectDependencies(p);
  assert.deepEqual(graph.forward.get('room'),['spark']);assert.deepEqual([...graph.reverse.get('spark')],['room']);
  assert.deepEqual(graph.documentLinks.get('draft'),['room']);
  const users=projectAssetLocations(p,'spark');
  assert.deepEqual(users.slice(0,2).map(r=>[r.nodeId,r.clipId,r.segmentId,r.time,r.mode]),[
    [first,'idle','clip_1',.2,'sync'],[second,'idle','clip_1',.6,'independent']]);
  assert.deepEqual(users.find(r=>r.assetId==='city').via,['room']);
  assert.equal(users.find(r=>r.documentId==='draft').draft,true);
  const deps=projectAssetLocations(p,'city','dependencies').filter(r=>r.sourceId);
  assert.deepEqual(deps.map(r=>r.sourceId),['room','spark','spark']);
  assert.equal(deps[1].sourceClipName,'Pulse');
  p=instantiateProjectAsset(p,'other','city').project;
  assert.equal(projectAssetLocations(p,'other','dependencies').filter(r=>r.sourceId==='spark').length,2);
  assert.throws(()=>instantiateProjectAsset(p,'spark','other'),/循环/);
});

test('incremental save and rename invalidate nested aliases, preserve dirty overrides and reuse unrelated records',()=>{
  let {p,first,second,alias}=workspace();
  const changed=clone(p.documents.room.scene),history={past:[{label:'local'}],future:[]};
  changed.sceneLibrary.otherAlias=clone(changed.sceneLibrary[alias]);
  root(changed,second).sceneInstance.resourceId='otherAlias';root(changed,first).name='draft name';
  refreshSceneInstances(changed);p=updateDocument(p,'room',{scene:changed,history});
  const source=clone(p.documents.spark.scene);source.animations[0].name='Shine';source.animations[0].events=[{time:.2,name:'fire'}];
  const next=saveDocument(p,'spark',{scene:source});
  assert.equal(next.documents.other,p.documents.other);assert.equal(next.assets.other,p.assets.other);
  assert.notEqual(next.assets.city.scene,p.assets.city.scene);assert.notEqual(next.assets.room.scene,p.assets.room.scene);
  assert.equal(next.documents.room.dirty,true);assert.equal(next.documents.city.dirty,false);
  assert.equal(next.documents.room.history,history);
  const room=next.documents.room.scene;
  assert.equal(room.sceneLibrary.otherAlias.revision,2);assert.equal(room.sceneLibrary[alias].revision,2);
  assert.equal(root(room,first).name,'draft name');assert.equal(root(room,first).sceneInstance.scale,.5);
  assert.equal(track(room,first)[0].sourceClipName,'Shine');assert.equal(track(room,second)[0].mode,'independent');
  assert.deepEqual(refreshProjectReferences(next),next);
  const renamed=renameAsset(next,'spark',{name:'Glow',path:'FX/Glow.atelier.json'});
  assert.equal(renamed.documents.room.scene.sceneLibrary.otherAlias.name,'Glow');
  assert.equal(renamed.assets.other,next.assets.other);
  assert.deepEqual(refreshProjectReferences(renamed),renamed);assert.deepEqual(validateProjectWorkspace(renamed),[]);
});

test('source saves reach each level in dependency order and cannot silently discard a child offset',()=>{
  let {p,first}=workspace();
  const room=clone(p.documents.room.scene);
  updateClipTrackSegment(room,'idle',first,'clip_1',{offset:.9});
  p=saveDocument(p,'room',{scene:room});
  p=closeDocument(p,'city');p=closeDocument(p,'room');
  p.assets=Object.fromEntries(Object.entries(p.assets).reverse());
  const child=clone(p.documents.spark.scene);child.animations[0].name='Renamed';
  p=saveDocument(p,'spark',{scene:child});
  const nested=Object.values(p.assets.city.scene.sceneLibrary).find(item=>item.projectAssetId==='room');
  assert.equal(track(nested.scene,first)[0].sourceClipName,'Renamed');
  assert.deepEqual(p,refreshProjectReferences(p));
  child.animations[0].duration=.7;p=updateDocument(p,'spark',{scene:child});
  const before=clone(p);
  assert.throws(()=>saveDocument(p,'spark'),/偏移/);
  assert.deepEqual(p,before);assert.equal(track(p.assets.room.scene,first)[0].offset,.9);
});

test('saving an unrelated document leaves every closed linked scene and its derived cache intact',()=>{
  let {p}=workspace();
  for(const id of ['room','city','spark'])p=closeDocument(p,id);
  for(let i=0;i<25;i++)p=duplicateProjectAsset(p,'room',{assetId:`copy${i}`,name:`copy ${i}`});
  const edit=clone(p.documents.other.scene);edit.bones[0].name='Origin';
  const next=saveDocument(p,'other',{scene:edit});
  for(const [id,asset] of Object.entries(p.assets))if(id!=='other')assert.equal(next.assets[id],asset,id);
  assert.deepEqual(validateProjectWorkspace(next),[]);
});

test('texture lookups match image content across local IDs and resolve overrides to their layer',()=>{
  const make=(name,id,src)=>{
    const s=scene(name);addNode(s,'sprite','root','Body','body',32,32);
    s.textures[id]={name:'Skin',src,width:16,height:16};
    s.layers=[{id:'skin',bone:'body',texture:id,name:'Skin',x:0,y:0,width:16,height:16,rect:{x:0,y:0,width:16,height:16},opacity:1,z:1}];
    return s;
  };
  const a=make('A','blue','t.png'),b=make('B','other','b.png');
  b.textures.alt={src:'t.png',width:16,height:16};b.appearances.alt={name:'Alt',texture:'alt'};b.layers[0].textureOverrides={alt:'alt'};
  let p=createProject(a,{assetId:'a'});p=addPreset(p,b,{assetId:'b'});
  p=addPreset(p,make('C','blue','different.png'),{assetId:'c'});
  const rows=projectTextureLocations(p,'t.png');
  assert.deepEqual(rows.map(r=>[r.assetId,r.textureId,r.nodeId,r.layerId]),[['a','blue','body','skin'],['b','alt','body','skin']]);
});

test('a linked skin and a per-action texture swap navigate to their respective layers without counting overrides twice',()=>{
  const s=scene('Actor');addNode(s,'sprite','root','Body','body',32,32);
  for(const id of ['base','winter','glow'])s.textures[id]={src:id+'.png',width:16,height:16};
  s.appearances.cold={name:'Cold',texture:'winter'};
  const layer={id:'coat',bone:'body',texture:'base',x:0,y:0,width:16,height:16,rect:{x:0,y:0,width:16,height:16},z:1};
  s.layers=[layer,{...layer,id:'hat',textureOverrides:{cold:'base'}},{...layer,id:'shoes',appearanceLinked:false}];
  s.animations[0].layerSwaps={hat:{texture:'glow'}};
  const p=createProject(s,{assetId:'actor'});
  assert.deepEqual(projectTextureLocations(p,'winter.png').map(r=>r.layerId),['coat']);
  assert.deepEqual(projectTextureLocations(p,'base.png').map(r=>r.layerId),['coat','hat','shoes']);
  const location=r=>[r.assetId,r.nodeId,r.layerId,r.clipId,r.clipName];
  const target=[['actor','body','hat','idle','Pulse']];
  assert.deepEqual(projectTextureLocations(p,'glow.png').map(location),target);
  assert.deepEqual(projectAssetLocations(p,'actor','dependencies').filter(r=>r.textureId==='glow').map(location),target);
});

test('relinking a scene instance rejects a shorter source without resetting the offset or changing its old reference',()=>{
  const parent=scene('Parent'),original=addSceneResource(parent,scene('Original')),short=addSceneResource(parent,scene('Short',.5));
  const id=instantiateScene(parent,original,{clipTrack:{offset:.75}}),before=clone(parent);
  assert.throws(()=>relinkSceneInstance(parent,id,short),/偏移/);
  assert.deepEqual(parent,before);
});

test('copy, compatible relink and deletion preserve siblings, drafts and overrides and reject ambiguous clips and cycles',()=>{
  let {p,first,second,alias}=workspace();
  const replacement=scene('Replacement');replacement.animations[0].id='alternate';
  p=addPreset(p,replacement,{assetId:'replacement',open:false});
  const old=clone(p),out=relinkProjectAsset(p,'room',first,'replacement');
  const changed=out.project.documents.room.scene;
  assert.deepEqual(p,old);assert.equal(root(changed,first).sceneInstance.resourceId,out.resourceId);
  assert.equal(root(changed,second).sceneInstance.resourceId,alias);
  assert.equal(root(changed,first).sceneInstance.appearance,'normal');assert.equal(root(changed,first).x,12);
  assert.equal(track(changed,first)[0].sourceClip,'alternate');assert.equal(track(changed,first)[0].start,.2);
  assert.throws(()=>removeProjectAsset(out.project,'replacement'),/仍在使用/);
  assert.throws(()=>relinkProjectAsset(p,'room',first,'city'),/循环/);
  assert.throws(()=>removeProjectAsset(p,'spark'),/关闭/);
  replacement.animations.push({...replacement.animations[0],id:'ambiguous'});
  p=addPreset(p,replacement,{assetId:'ambiguous',name:'Ambiguous',open:false});
  assert.throws(()=>relinkProjectAsset(p,'room',first,'ambiguous'),/唯一匹配/);
  const copy=duplicateProjectAsset(p,'room',{assetId:'copy'});
  assert.notEqual(copy.assets.copy.scene.id,copy.assets.room.scene.id);
  assert.equal(copy.assets.copy.scene.sceneLibrary[alias].projectAssetId,'spark');
  assert.throws(()=>duplicateProjectAsset(copy,'room',{path:copy.assets.room.path}),/已存在/);
  assert.ok(!removeProjectAsset(copy,'copy').assets.copy);
});

test('removing the last use keeps an unsaved deletion safe and prunes unused aliases after save',()=>{
  let {p,first,second}=workspace();p=closeDocument(p,'spark');
  const withInstances=p.documents.room.scene;
  const edited=clone(p.documents.room.scene);
  deleteSceneInstance(edited,first);deleteSceneInstance(edited,second);
  p=updateDocument(p,'room',{scene:edited});
  assert.throws(()=>removeProjectAsset(p,'spark'),/仍在使用/);
  p=saveDocument(p,'room');p=removeProjectAsset(p,'spark');
  assert.deepEqual(validateProjectWorkspace(p),[]);
  for(const item of [...Object.values(p.assets),...Object.values(p.documents)]){
    assert.ok(!Object.values(item.scene.sceneLibrary||{}).some(e=>e.projectAssetId==='spark'));
  }
  const restore=s=>resolveProjectScene(p,s,{allowEmbedded:true,fromHistory:true});
  const unrelated=saveDocument(p,'room',{scene:restore(edited)});
  assert.deepEqual(Object.keys(unrelated.assets),Object.keys(p.assets));
  const restored=restore(withInstances);
  assert.deepEqual(validateProject(restored),[]);
  const saved=saveDocument(p,'room',{scene:restored});
  assert.equal(saved.assets.spark,undefined);
  assert.equal(Object.keys(saved.assets).length,Object.keys(p.assets).length+1);
  assert.deepEqual(validateProjectWorkspace(saved),[]);
});

test('new links match the parent action, respect loop duration and isolate the selected branch on extraction',()=>{
  const s=scene('Short',.4,true);
  s.animations.unshift({...s.animations[0],id:'other',name:'Other',duration:.9,loop:false});
  const target=scene('Target');addNode(target,'group','root','Local','local',0,0);
  let p=addPreset(createProject(target,{assetId:'target'}),s,{assetId:'s'});
  const a=instantiateProjectAsset(p,'target','s',{at:.25});p=a.project;
  const b=instantiateProjectAsset(p,'target','s',{sourceClip:'other',at:.3});
  const host=b.project.documents.target.scene,one=track(host,a.instanceId)[0],two=track(host,b.instanceId)[0];
  assert.deepEqual([one.sourceClip,one.duration,one.loop,two.duration,two.loop],['idle',1.75,true,.9,false]);
  assert.deepEqual(root(host,a.instanceId).sceneInstance.bindings,{});
  assert.equal(extractBranchPreset(host,['local'],{detachRoot:true}).animations[0].clipTracks,undefined);
  const branch=extractBranchPreset(host,[a.instanceId]);
  assert.deepEqual(Object.keys(branch.animations[0].clipTracks),[a.instanceId]);
  assert.deepEqual(validateProject(branch),[]);
});

function linked({legacy=false,loop=true,duration=2,at=.1}={}){
  const parent=scene('Parent',2,false),child=scene('Child',duration,loop);
  child.animations[0].events=[.25,.5,.75,1].filter(time=>time<=duration).map(time=>({name:'pulse',time}));
  addSceneResource(parent,child,{id:'child'});
  const id=instantiateScene(parent,'child',{useClipTrack:!legacy,at});
  return {parent,id,child};
}
function play(scene,steps){
  const runtime=createClipPlaybackRuntime(),events=[];let time=0;
  for(const end of steps){events.push(...runtime.step(scene,scene.animations[0],time,end,end-time));time=end;}
  return events.map(e=>e.time);
}

test('interval retime splits linked sync references without repeating boundary events, even at fractional rates',()=>{
  for(const legacy of [false,true]){
    const {parent,id}=linked({legacy}),original=clone(parent);
    const cmd={type:'stretch',start:.6,end:1.1,duration:.73};
    const out=editTiming(parent,'idle',cmd),segments=track(out,id);
    assert.equal(segments.length,3);assert.equal(new Set(segments.map(s=>s.id)).size,3);
    assert.deepEqual(root(out,id).sceneInstance.bindings,{});assert.deepEqual(out.animations[0].tracks,{});
    assert.deepEqual(out.sceneLibrary,original.sceneLibrary);assert.deepEqual(parent,original);
    for(let i=0;i<190;i++){
      const before=.1+i/100,after=mapTime(before,cmd.start,cmd.end,cmd.duration);
      near(resolveInstanceClipState(segments,out.sceneLibrary.child.scene,after).childTime,before-.1);
    }
    for(const steps of [[2],[.6,1.33,2],Array.from({length:120},(_,i)=>(i+1)/60)])assert.deepEqual(play(out,steps),[.25,.5,.75,1]);
    assert.deepEqual(validateProject(out),[]);
  }
});

test('finite loops keep the same end pose and marker count when a speed cut lands on a wrap',()=>{
  const {parent,id}=linked({duration:.5,at:.1});
  parent.sceneLibrary.child.scene.animations[0].events.unshift({name:'start',time:0});
  updateClipTrackSegment(parent,'idle',id,'clip_1',{offset:.25,repetitions:2,stopMode:'hold'});
  refreshSceneInstances(parent);
  const expected=play(parent,[1.95]);
  assert.deepEqual(expected,[.25,.5,0,.25,.5,0,.25]);
  const out=editTiming(parent,'idle',{type:'stretch',start:.35,end:.85,duration:.7});
  assert.deepEqual(play(out,[2.15]),expected);
  assert.deepEqual(play(out,[.35,.7,1.05,1.3,2.15]),expected);
  const held=resolveInstanceClipState(track(out,id),out.sceneLibrary.child.scene,2);
  assert.ok(held.visible&&held.finished);near(held.childTime,.25);
});

test('a nested independent clock continues across a sync speed cut and a later setting change preserves precision',()=>{
  const {parent,id}=linked({at:0});
  updateClipTrackSegment(parent,'idle',id,'clip_1',{mode:'independent',start:.1,duration:1.8});
  const outer=scene('Outer',2,false);
  addSceneResource(outer,parent,{id:'inner'});
  const instance=instantiateScene(outer,'inner',{useClipTrack:true});
  const out=editTiming(outer,'idle',{type:'stretch',start:.35,end:.85,duration:.73});
  const middle=track(out,instance)[1];
  updateClipTrackSegment(out,'idle',instance,middle.id,{stopMode:'hold'});
  near(track(out,instance)[1].speed,.5/.73);
  for(const steps of [[1.2],[.35,.6,.85,1.08,1.2]])assert.deepEqual(play(out,steps),[.25,.5,.75,1]);
});

test('appending to a fixed binding retains its original span and rejects collisions without changing either block',()=>{
  const {parent,id}=linked({legacy:true,duration:.5,loop:false});
  const options={rebuildFn:refreshSceneInstances,preserveBinding:true},before=clone(parent);
  const next={sourceClip:'idle',start:.1};
  assert.throws(()=>addClipTrackSegment(parent,'idle',id,next,options),/起点/);
  assert.deepEqual(parent,before);
  const newId=addClipTrackSegment(parent,'idle',id,{...next,start:.9},options);
  assert.deepEqual(track(parent,id).map(s=>[s.start,s.duration]),[[.1,.5],[.9,.5]]);
  assert.deepEqual(validateProject(parent),[]);
  const saved=clone(parent);
  assert.throws(()=>updateClipTrackSegment(parent,'idle',id,newId,{start:.1}),/起点/);
  assert.deepEqual(parent,saved);
});

test('making a default Clip local retains motion and emission, and custom or event tracks are identified before detaching',()=>{
  const parent=scene('Parent'),child=scene('Child');
  addNode(child,'emitter','root','Glow','glow',128,128);
  child.animations[0].tracks.glow=[{time:0,x:0},{time:2,x:100}];
  child.animations[0].effects={glow:[{start:0,end:1}]};
  addSceneResource(parent,child,{id:'child'});
  const id=instantiateScene(parent,'child',{useClipTrack:true,at:.2});
  const local=root(parent,id).sceneInstance.cache.nodeMap.glow;
  assert.deepEqual(localClipLosses(parent,id),[]);
  const linkedFrame=sampleEffects(parent,'idle',.7);
  const linkedPose=samplePose(parent,'idle',.7)[local];
  makeSceneLocal(parent,id);
  assert.equal(root(parent,id).sceneInstance,undefined);assert.equal(root(parent,local).instanceOwner,undefined);
  assert.ok(linkedFrame.particles.length>0);
  assert.equal(sampleEffects(parent,'idle',.7).particles.length,linkedFrame.particles.length);
  near(samplePose(parent,'idle',.7)[local].x,linkedPose.x);
  assert.deepEqual(validateProject(parent),[]);
  const event=linked();assert.deepEqual(localClipLosses(event.parent,event.id),['Pulse']);
  const custom=instantiateScene(parent,'child',{clipTrack:{speed:1.4}});
  assert.deepEqual(localClipLosses(parent,custom),['Pulse']);
});

test('duration and loop edits scale sync content and independent triggers only, leaving source definitions intact',()=>{
  const {parent,id}=linked();
  const other=instantiateScene(parent,'child',{clipTrack:{mode:'independent',start:.5,duration:1.1,speed:1.2,offset:.3}});
  const before=clone(parent);
  const out=applyEdit(parent,{type:'batch',edits:[{type:'set_duration',animationId:'idle',duration:4},{type:'set_loop',animationId:'idle',loop:true}]});
  assert.deepEqual(validateProject(out),[]);assert.equal(out.animations[0].loop,true);
  assert.deepEqual(track(out,other)[0],{...track(parent,other)[0],start:1});
  assert.deepEqual(track(out,id)[0],{...track(parent,id)[0],start:.2,duration:3.8,speed:.5});
  assert.deepEqual(out.sceneLibrary,before.sceneLibrary);assert.deepEqual(parent,before);
  const partial=editTiming(parent,'idle',{type:'stretch',start:.25,end:.75,duration:1});
  assert.deepEqual(track(partial,other)[0],{...track(parent,other)[0],start:.75});
});

test('retiming a moving emitter preserves a single birth and the original trail across both cuts',()=>{
  const parent=scene('Parent',2,false),child=scene('Child');
  const emitter=addNode(child,'emitter','root','Glow','glow',128,128);
  Object.assign(emitter.emitter,{life:.8,burst:1,rate:0,radius:0,speed:0,gravityX:0,gravityY:0});
  const trail=addNode(child,'trail','root','Path','path',128,128);
  Object.assign(trail.trail,{life:.8,samples:7});
  child.animations[0].effects={glow:[{start:.2,end:.9}],path:[{start:.2,end:.9}]};
  parent.animations[0].tracks.root=[{time:0,x:0},{time:2,x:200}];
  addSceneResource(parent,child,{id:'child'});instantiateScene(parent,'child',{useClipTrack:true});
  const out=editTiming(parent,'idle',{type:'stretch',start:.5,end:.8,duration:.6});
  const player=createPreviewPlayback();player.sync(out,out.animations[0],0);
  for(const [dt,t] of [[.4,.4],[.3,.6],[.45,.85]]){
    player.advance(dt);
    const frame=sampleEffects(out,'idle',player.time,player.renderOptions),expected=sampleEffects(parent,'idle',t);
    assert.equal(frame.particles.length,1);near(frame.particles[0].x,148);
    assert.equal(frame.ribbons.length,1);assert.equal(frame.ribbons[0].points.length,expected.ribbons[0].points.length);
    frame.ribbons[0].points.forEach((point,i)=>near(point.x,expected.ribbons[0].points[i].x));
  }
});

test('retime rejects affected locks, excessive speeds and fade cuts atomically, and skips occluded portions',()=>{
  const {parent,id}=linked();root(parent,id).locked=true;
  const before=clone(parent),stretch={type:'stretch',start:.3,end:1.3,duration:.5};
  assert.throws(()=>editTiming(parent,'idle',stretch),/解锁/);
  assert.throws(()=>applyEdit(parent,{type:'retime',animationId:'idle',duration:3}),/锁定/);
  assert.deepEqual(parent,before);root(parent,id).locked=false;
  assert.throws(()=>editTiming(parent,'idle',{...stretch,duration:.02}),/倍速/);
  updateClipTrackSegment(parent,'idle',id,'clip_1',{fadeIn:.35});
  assert.throws(()=>editTiming(parent,'idle',stretch),/淡入淡出/);
  updateClipTrackSegment(parent,'idle',id,'clip_1',{fadeIn:0});
  addClipTrackSegment(parent,'idle',id,{start:.25,sourceClip:'idle',duration:.7,mode:'independent'});
  const next=editTiming(parent,'idle',stretch);
  assert.deepEqual(track(next,id).map(s=>s.id),['clip_1','clip_2']);
});

test('two-sided trimming preserves source time, Ctrl preserves source span, and Alt copies own unique blocks',()=>{
  const {parent,id,child}=linked({duration:.5});
  const segment=track(parent,id)[0],clip=child.animations[0];
  const left=clipDragPatch(segment,clip,2,{edge:'start',delta:.625});
  near(left.start,.725);near(left.offset,.125);near(left.duration,1.275);
  const right=clipDragPatch(segment,clip,2,{edge:'end',delta:-.52,fps:10});near(right.duration,1.4);
  const speed=clipDragPatch(segment,clip,2,{edge:'end',delta:-.6,stretch:true});
  near(speed.duration*speed.speed,segment.duration);near(speed.start,.1);
  const moved=clipDragPatch(segment,clip,2,{delta:.423,fps:10});near(moved.start,.5);
  const copyId=addClipTrackSegment(parent,'idle',id,{...segment,id:undefined,...moved});
  assert.notEqual(copyId,segment.id);assert.equal(track(parent,id).length,2);assert.equal(track(parent,id)[0].start,.1);
});

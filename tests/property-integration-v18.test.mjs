import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addNode,nodeOf,subtree,duplicateBranch,duplicateBranches,deleteBranch,deleteBranches,insertEffect} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene,updateSceneResource,setSceneBinding,makeSceneLocal,deleteSceneInstance,duplicateSceneInstance,refreshSceneInstances,flattenScene,validateSceneCache} from '../dist/scene-model.js';
import {createProject,addPreset,instantiateProjectAsset,extractBranchPreset,documentSignature,validateProjectWorkspace} from '../dist/project-model.js';
import {validateProject} from '../dist/engine.js';
import {sampleProperty,createPropertySampler} from '../dist/property-animation.js';
import {editTiming,mapTime} from '../dist/timing.js';

const copy=value=>structuredClone(value);
const near=(actual,expected,eps=2e-6)=>assert.ok(Math.abs(actual-expected)<=eps,`${actual} != ${expected}`);
const valid=project=>assert.deepEqual(validateProject(project),[]);
const scalar=(project,node,time,clip='idle',property='emitter.rate')=>sampleProperty(project,clip,node,property,time);
const ownEmitter=(project,owner)=>project.bones.find(node=>node.instanceOwner===owner&&node.kind==='emitter');
function source(){
  const project=newAsset('effect','Shared particles',200,200,undefined,{rootKind:'group'});
  addNode(project,'group','root','Rig','rig',100,100);
  addNode(project,'emitter','rig','Sparks','sparks',100,100);
  addNode(project,'trail','sparks','Ribbon','ribbon',100,100);
  project.animations=[{id:'idle',name:'Idle',duration:2,loop:true,tracks:{},events:[],effects:{sparks:[{start:0,end:2}]},propertyTracks:{
    sparks:{'emitter.rate':[{time:0,value:4,easing:'bezier',curve:[.17,.04,.76,.91]},{time:1,value:84,easing:'smooth'},{time:2,value:4,easing:'linear'}]},
    ribbon:{'trail.width':[{time:0,value:8,easing:'step'},{time:1,value:40,easing:'step'},{time:2,value:8}]}
  }}];valid(project);return project;
}
function target(duration=5.2){
  const project=newAsset('scene','Scene',400,300,undefined,{rootKind:'group'});
  project.animations=[{id:'idle',name:'Idle',duration,loop:false,tracks:{},events:[]}];return project;
}
function unchanged(project,run,pattern){const before=copy(project);assert.throws(run,pattern);assert.deepEqual(project,before);}

for(const plural of [false,true])test((plural?'multi':'single')+' branch duplication deeply remaps scalar tracks and deletion removes them',()=>{
  const project=source(),duplicate=plural?duplicateBranches(project,['rig'])[0]:duplicateBranch(project,'rig');
  const ids=subtree(project,duplicate),emitter=project.bones.find(node=>ids.has(node.id)&&node.kind==='emitter'),trail=project.bones.find(node=>ids.has(node.id)&&node.kind==='trail');
  assert.deepEqual(project.animations[0].propertyTracks[emitter.id],project.animations[0].propertyTracks.sparks);
  assert.deepEqual(project.animations[0].propertyTracks[trail.id],project.animations[0].propertyTracks.ribbon);
  project.animations[0].propertyTracks[emitter.id]['emitter.rate'][0].curve[0]=.31;
  assert.equal(project.animations[0].propertyTracks.sparks['emitter.rate'][0].curve[0],.17);
  if(plural)deleteBranches(project,[duplicate]);else deleteBranch(project,duplicate);
  assert.equal(project.animations[0].propertyTracks[emitter.id],undefined);assert.equal(project.animations[0].propertyTracks[trail.id],undefined);
  assert.ok(project.animations[0].propertyTracks.sparks);valid(project);
});

test('saving a selected branch preserves its curves and removes stripped ancestor effect properties',()=>{
  const project=source(),saved=extractBranchPreset(project,['ribbon'],{name:'Ribbon asset'});
  assert.equal(nodeOf(saved,'sparks').kind,'group');assert.equal(nodeOf(saved,'sparks').emitter,undefined);
  assert.equal(saved.animations[0].propertyTracks.sparks,undefined);
  assert.deepEqual(saved.animations[0].propertyTracks.ribbon,project.animations[0].propertyTracks.ribbon);valid(saved);
  const whole=extractBranchPreset(project,['rig']);assert.deepEqual(whole.animations[0].propertyTracks,project.animations[0].propertyTracks);valid(whole);
  for(let t=0;t<2;t+=.037)near(scalar(whole,'sparks',t),scalar(project,'sparks',t));
});

test('a saved preset with scalar tracks can be stored and instantiated through project documents',()=>{
  const saved=extractBranchPreset(source(),['rig']);let project=createProject(target(),{assetId:'scene'});
  project=addPreset(project,saved,{assetId:'effect',open:false});
  const result=instantiateProjectAsset(project,'scene','effect',{at:.15,repeat:true});project=result.project;
  assert.deepEqual(validateProjectWorkspace(project),[]);
  const scene=project.documents.scene.scene,emitter=ownEmitter(scene,result.instanceId);
  assert.ok(emitter);near(scalar(scene,emitter.id,.65),scalar(saved,'sparks',.5));
});

test('inserted repeating scalar curves retain Bezier values and rate integral through the final partial cycle',()=>{
  const project=target(),input=source(),at=.17,original=copy(input);
  const {nodeIds}=insertEffect(project,input,{parent:'root',clipId:'idle',sourceClip:'idle',at,x:100,y:100,scale:1,repeat:true,returnMapping:true});
  valid(project);assert.deepEqual(input,original);
  for(let index=0;index<257;index++){
    const t=at+(project.animations[0].duration-at)*index/257;
    near(scalar(project,nodeIds.sparks,t),scalar(input,'sparks',t-at));
    near(scalar(project,nodeIds.ribbon,t,'idle','trail.width'),scalar(input,'ribbon',t-at,'idle','trail.width'));
  }
  const a=createPropertySampler(input.animations[0],nodeOf(input,'sparks')),b=createPropertySampler(project.animations[0],nodeOf(project,nodeIds.sparks));
  const length=project.animations[0].duration-at,count=Math.floor(length/2),rest=length-count*2;
  near(b.integral('emitter.rate',at,project.animations[0].duration),count*a.integral('emitter.rate',0,2)+a.integral('emitter.rate',0,rest));
});

test('a truncated looping source without endpoint keys retains the two parts of its wrap curve',()=>{
  const input=source();input.animations[0].propertyTracks.sparks['emitter.rate']=[
    {time:.2,value:10,easing:'smooth'},{time:.9,value:70,easing:'linear'},{time:1.6,value:25,easing:'bezier',curve:[.12,.8,.8,1]}
  ];
  const project=target(2.71),at=.13,{nodeIds}=insertEffect(project,input,{parent:'root',clipId:'idle',at,x:100,y:100,scale:1,repeat:true,returnMapping:true});
  valid(project);
  for(let index=0;index<=199;index++){
    const t=at+(2.71-at)*index/199;near(scalar(project,nodeIds.sparks,t),scalar(input,'sparks',t-at));
  }
});

test('clipping an inserted non-looping Bezier retains the curve instead of shortening its easing domain',()=>{
  const input=source();input.animations[0].loop=false;const project=target(.83),at=.14;
  const {nodeIds}=insertEffect(project,input,{parent:'root',clipId:'idle',at,x:100,y:100,scale:1,repeat:false,returnMapping:true});
  for(let index=0;index<=150;index++){
    const t=at+(.83-at)*index/150;near(scalar(project,nodeIds.sparks,t),scalar(input,'sparks',t-at));
  }
  valid(project);
});

test('an unrepresentable repeated continuous jump is rejected before target mutation',()=>{
  const input=source(),project=target();input.animations[0].propertyTracks.sparks['emitter.rate']=[
    {time:0,value:4,easing:'bezier',curve:[.2,.1,.8,.9]},{time:2,value:100}
  ];valid(input);
  unchanged(project,()=>insertEffect(project,input,{parent:'root',clipId:'idle',at:0,x:100,y:100,scale:1,repeat:true}),/接缝不连续/);
});

test('repeated held resets use the exact seam, with no epsilon ramp or shifted rate interval',()=>{
  const input=source(),project=target(5);input.animations[0].propertyTracks.sparks['emitter.rate']=[
    {time:0,value:4,easing:'step'},{time:1,value:80,easing:'step'},{time:2,value:120}
  ];
  const {nodeIds}=insertEffect(project,input,{parent:'root',clipId:'idle',at:0,x:100,y:100,scale:1,repeat:true,returnMapping:true});
  for(const t of [0,.5,1,1.999999999,2,2.000000001,3,3.999999999,4])near(scalar(project,nodeIds.sparks,t),scalar(input,'sparks',t),1e-9);
  assert.ok(project.animations[0].propertyTracks[nodeIds.sparks]['emitter.rate'].every(key=>Number.isInteger(key.time)));
});

test('source refresh and extra clip bindings retain scalar tracks, and their generated cache is guarded',()=>{
  const project=target(),input=source();project.animations.push({id:'attack',name:'Attack',duration:1.5,loop:false,tracks:{},events:[]});
  input.animations.push({...copy(input.animations[0]),id:'short',name:'Short',loop:false});
  input.animations[1].propertyTracks.sparks['emitter.rate'][1].value=40;
  const resource=addSceneResource(project,input),instance=instantiateScene(project,resource,{repeat:true,at:.1});
  setSceneBinding(project,instance,'attack',{sourceClip:'short',at:.2,repeat:false});
  const emitter=ownEmitter(project,instance),signature=documentSignature(project);
  near(scalar(project,emitter.id,.7,'attack'),scalar(input,'sparks',.5,'short'));
  const key=project.animations[0].propertyTracks[emitter.id]['emitter.rate'][1];key.value+=1;
  assert.ok(validateSceneCache(project).some(error=>error.includes('只读缓存')));
  refreshSceneInstances(project);assert.deepEqual(validateSceneCache(project),[]);
  input.animations[0].propertyTracks.sparks['emitter.rate'][1].value=120;updateSceneResource(project,resource,input);
  const next=ownEmitter(project,instance);near(scalar(project,next.id,.6),scalar(input,'sparks',.5));
  assert.equal(documentSignature(project),signature,'compiled track changes must not become containing-document edits');valid(project);
  setSceneBinding(project,instance,'attack',null);
  assert.equal(project.animations.find(clip=>clip.id==='attack').propertyTracks?.[ownEmitter(project,instance).id],undefined);valid(project);
});

test('instance duplication, local detachment, source deletion and flattening preserve independent property curves',()=>{
  const project=target(),input=source(),resource=addSceneResource(project,input),first=instantiateScene(project,resource,{repeat:true}),second=duplicateSceneInstance(project,first);
  const local=ownEmitter(project,first),shared=ownEmitter(project,second),before=scalar(project,local.id,.5);
  makeSceneLocal(project,first);input.animations[0].propertyTracks.sparks['emitter.rate'][1].value=140;updateSceneResource(project,resource,input);
  near(scalar(project,local.id,.5),before);near(scalar(project,shared.id,.5),scalar(input,'sparks',.5));
  const flat=flattenScene(project);valid(flat);
  for(let t=0;t<5;t+=.087){near(scalar(flat,local.id,t),scalar(project,local.id,t));near(scalar(flat,shared.id,t),scalar(project,shared.id,t));}
  deleteSceneInstance(project,second);assert.equal(project.animations[0].propertyTracks[shared.id],undefined);assert.ok(project.animations[0].propertyTracks[local.id]);valid(project);
});

test('adding the first animated property to a source does not dirty its containing document',()=>{
  const project=target(),input=source(),properties=copy(input.animations[0].propertyTracks);delete input.animations[0].propertyTracks;
  const resource=addSceneResource(project,input),instance=instantiateScene(project,resource,{repeat:true}),signature=documentSignature(project);
  input.animations[0].propertyTracks=properties;updateSceneResource(project,resource,input);
  assert.ok(project.animations[0].propertyTracks[ownEmitter(project,instance).id]);assert.equal(documentSignature(project),signature);valid(project);
});

test('nested presets compile scalar motion twice without losing clipped Bezier timing',()=>{
  const leaf=source(),room=target(3.4),leafResource=addSceneResource(room,leaf);
  instantiateScene(room,leafResource,{repeat:true,at:.2});
  const project=target(2.8),roomResource=addSceneResource(project,room),instance=instantiateScene(project,roomResource,{repeat:false,at:.13});
  const emitter=ownEmitter(project,instance);assert.ok(emitter);valid(project);
  for(let index=0;index<=163;index++){
    const t=.33+(2.8-.33)*index/163;near(scalar(project,emitter.id,t),scalar(leaf,'sparks',t-.33));
  }
});

for(const easing of ['linear','smooth','step','bezier'])for(const loop of [false,true])test(`interval retime preserves ${easing} scalar curves, loop=${loop}, including rate area`,()=>{
  const project=source(),clip=project.animations[0];clip.loop=loop;
  clip.propertyTracks.sparks['emitter.rate']=[
    {time:.18,value:4,easing,...(easing==='bezier'?{curve:[1,.99,0,.01]}:{})},
    {time:1.72,value:100,easing,...(easing==='bezier'?{curve:[.08,.7,.91,.97]}:{})}
  ];
  const command={type:'stretch',start:loop?0:.37,end:1.32,duration:.71},before=copy(project),next=editTiming(project,'idle',command);
  valid(next);assert.deepEqual(project,before);
  for(let index=0;index<=203;index++){
    const t=2*index/203,mapped=mapTime(t,command.start,command.end,command.duration);
    near(scalar(next,'sparks',mapped),scalar(project,'sparks',t),3e-6);
  }
  const oldSampler=createPropertySampler(clip,nodeOf(project,'sparks')),newClip=next.animations[0],sampler=createPropertySampler(newClip,nodeOf(next,'sparks'));
  const expected=oldSampler.integral('emitter.rate',0,command.start)+oldSampler.integral('emitter.rate',command.start,command.end)*command.duration/(command.end-command.start)+oldSampler.integral('emitter.rate',command.end,2);
  near(sampler.integral('emitter.rate',0,newClip.duration),expected,3e-6);
});

test('retime rejects locked scalar tracks and leaves all input curves untouched',()=>{
  const project=source();nodeOf(project,'sparks').locked=true;
  unchanged(project,()=>editTiming(project,'idle',{type:'stretch',start:.3,end:1.3,duration:.4}),/锁定的属性/);
});

test('a compile exceeding the scalar-key budget is rejected before adding nodes or textures',()=>{
  const project=target(10),input=source(),clip=input.animations[0];clip.duration=1;clip.effects.sparks=[{start:0,end:1}];
  clip.propertyTracks={sparks:{'emitter.rate':Array.from({length:502},(_,i)=>({time:i/501,value:i===501?4:4+i%100,easing:'linear'}))}};
  valid(input);unchanged(project,()=>insertEffect(project,input,{parent:'root',clipId:'idle',at:0,x:100,y:100,scale:1,repeat:true}),/属性轨道关键帧过多/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {addNode,newAsset} from '../dist/asset-model.js';
import {samplePose,validateProject} from '../dist/engine.js';
import {addBakedClip} from '../dist/motion-bake.js';
import {reuseBranchMotion} from '../dist/branch-reuse.js';

function fixture(){
  const project=newAsset('generic','分支复用',200,200,'',{rootKind:'group'}),target=project.animations[0];
  addNode(project,'bone','root','手臂','arm',10,10);
  addNode(project,'bone','arm','手掌','hand',40,10);
  addNode(project,'bone','root','尾巴','tail',30,30);
  Object.assign(target,{duration:2,loop:false,events:[{time:.78,name:'target_event'}],tracks:{
    arm:[{time:0,x:2,rotation:25,easing:'smooth'},{time:.97,x:18,rotation:-14,easing:'bezier',curve:[.2,.12,.21,.73]},
      {time:2,x:6,rotation:-73}],
    hand:[{time:0,x:7},{time:2,x:19}],
    tail:[{time:0,rotation:7},{time:2,rotation:9}]
  }});
  const source={...structuredClone(target),id:'source',name:'来源',duration:1,loop:true,events:[{time:.33,name:'source_event'}],tracks:{
    arm:[{time:.19,x:7,rotation:-20,easing:'bezier',curve:[.35,.25,.8,.65]},{time:.51,rotation:71,easing:'step'},
      {time:.76,x:16,rotation:12,easing:'smooth'}],
    hand:[{time:0,rotation:40,x:90,channels:['rotation']},{time:1,rotation:68,x:6,channels:['rotation']}],
    tail:[{time:0,rotation:90},{time:1,rotation:120}]
  }};
  project.animations.push(source);
  return {project,target,source};
}

const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<=e,`${a} != ${b} (≤ ${e})`);

test('reuses a sliced Bézier and held segment on the chosen branch without copying other pose lanes or events',()=>{
  const {project,target,source}=fixture(),before=structuredClone(project),start=.31,end=.88,at=.5;
  const result=reuseBranchMotion(project,target,source,{rootId:'arm',channels:['rotation'],start,end,at,overwrite:true});
  assert.deepEqual(project,before);
  assert.deepEqual(result.channels,{arm:['rotation'],hand:['rotation']});
  assert.deepEqual(result.nodes,['arm','hand']);
  assert.ok(result.keys>=6);
  assert.deepEqual(result.clip.events,target.events);
  assert.deepEqual(result.clip.tracks.tail,target.tracks.tail);
  const finish=at+(end-start);
  for(const t of [...Array.from({length:401},(_,i)=>i/200),at,finish,at+(.76-start)-1e-7,at+(.76-start),at+(.76-start)+1e-7]){
    const inside=t>=at&&t<=finish;
    const expected=inside?samplePose(project,source,start+(t-at)):samplePose(project,target,t);
    const untouched=samplePose(project,target,t),baked=samplePose(project,result.clip,t);
    for(const id of ['arm','hand']){
      near(baked[id].rotation,expected[id].rotation);
      near(baked[id].x,untouched[id].x);
    }
  }
  const id=addBakedClip(project,target,result.clip,'复用副本');
  assert.notEqual(id,target.id);
  assert.deepEqual(validateProject(project),[]);
});

test('supports source and target being the same action and keeps the unbaked outer loop',()=>{
  const {project,source}=fixture(),before=structuredClone(source),start=.16,end=.39,at=.66;
  const {clip}=reuseBranchMotion(project,source,source,{rootId:'arm',channels:['rotation','y'],start,end,at,overwrite:true});
  const finish=at+(end-start);
  for(let i=0;i<233;i++){
    const t=i/233,shifted=t>=at&&t<=finish?start+(t-at):t;
    near(samplePose(project,clip,t).arm.rotation,samplePose(project,source,shifted).arm.rotation);
  }
  assert.deepEqual(source,before);
});

test('rejects collisions, out-of-bounds ranges, disabled ownership and empty source channels atomically',()=>{
  const {project,source,target}=fixture(),options={rootId:'arm',channels:['rotation'],start:.3,end:.81,at:.5},before=structuredClone(project);
  assert.throws(()=>reuseBranchMotion(project,target,source,options),/目标区间已有关键帧/);
  assert.throws(()=>reuseBranchMotion(project,target,source,{...options,at:1.8}),/预留足够时长/);
  assert.throws(()=>reuseBranchMotion(project,target,source,{...options,channels:['opacity']}),/没有可复用/);
  assert.throws(()=>reuseBranchMotion(project,{...target,derivedTracks:['arm']},source,{...options,overwrite:true}),/接地控制/);
  assert.throws(()=>reuseBranchMotion(project,target,{...source,ikTargets:{hand:{upper:'arm'}}},{...options,overwrite:true}),/源通道已由/);
  const hand=project.bones.find(node=>node.id==='hand');
  for(const flag of ['locked','instanceOwner','hidden']){
    hand[flag]=flag==='instanceOwner'?'arm':true;
    assert.throws(()=>reuseBranchMotion(project,target,source,{...options,overwrite:true}),/未锁定/);
    hand[flag]=before.bones.find(node=>node.id==='hand')[flag];
    if(hand[flag]===undefined)delete hand[flag];
  }
  assert.deepEqual(project,before);
});

test('rounding at the exact end of a paste does not bypass channel conflicts',()=>{
  const {project,source,target}=fixture();
  target.tracks.arm=[{time:.8,rotation:12}];
  const opts={rootId:'arm',channels:['rotation'],start:.1,end:.2,at:.7};
  assert.throws(()=>reuseBranchMotion(project,target,source,opts),/已有/);
  const result=reuseBranchMotion(project,target,source,{...opts,overwrite:true});
  assert.deepEqual(validateProject({...project,animations:[result.clip]}),[]);
  assert(result.clip.tracks.arm.some(k=>k.time===.8));
});

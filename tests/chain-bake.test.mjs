import test from 'node:test';
import assert from 'node:assert/strict';
import {getBoneWorld,samplePose,validateProject} from '../dist/engine.js';
import {newAsset,addNode} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene} from '../dist/scene-model.js';
import {addBakedClip} from '../dist/motion-bake.js';
import {bakePoseConstraints} from '../dist/chain-bake.js';

function fixture(loop=false){
  const p=newAsset('generic','约束烘焙',200,200,'',{rootKind:'group'}),a=p.animations[0];
  addNode(p,'bone','root','起段','upper',10,20);
  addNode(p,'bone','upper','末段','lower',40,20);
  addNode(p,'anchor','root','目标','target',42,57);
  Object.assign(p.bones.find(n=>n.id==='upper'),{tipX:40,tipY:20});
  Object.assign(p.bones.find(n=>n.id==='lower'),{tipX:70,tipY:20});
  Object.assign(a,{duration:1,loop,events:[{time:.43,name:'hit'}],tracks:{
    upper:[{time:.12,rotation:-15,x:1,opacity:.6,easing:'smooth'},{time:.53,rotation:30,x:6,opacity:1,easing:'bezier',curve:[.24,.11,.4,.8]},
      {time:.86,rotation:55,x:7,y:3,easing:'step'}],
    lower:[{time:.22,rotation:5,x:3,easing:'smooth'},{time:.76,rotation:65,x:13,easing:'bezier',curve:[.3,.16,.8,.99]}],
    target:[{time:0,x:2},{time:1,x:-3}]
  }});
  return {p,a};
}

const near=(a,b,e=1e-7)=>assert.ok(Math.abs(a-b)<=e,`${a} != ${b} (≤ ${e})`);

test('range bake leaves untouched channels, exact outer curves, events and the source unchanged',()=>{
  const {p,a}=fixture(),original=structuredClone(p),start=.371,end=.692;
  const rules=[{type:'limit',nodeId:'upper',min:10,max:10}];
  const {clip,channels,samples}=bakePoseConstraints(p,a,{start,end,fps:24,constraints:rules});
  assert.ok(samples>=8);
  assert.deepEqual(p,original);
  assert.deepEqual(channels,{upper:['rotation']});
  assert.deepEqual(clip.events,a.events);
  assert.deepEqual(clip.tracks.lower,a.tracks.lower);
  for(let i=0;i<=300;i++){
    const t=i/300,base=samplePose(p,a,t).upper,baked=samplePose(p,clip,t).upper;
    near(baked.x,base.x);near(baked.y,base.y);near(baked.opacity??1,base.opacity??1);
    near(baked.rotation,t>=start&&t<=end?10:base.rotation);
  }
  near(samplePose(p,clip,start).upper.rotation,10);near(samplePose(p,clip,end).upper.rotation,10);
  const id=addBakedClip(p,a,clip,'约束副本');
  assert.notEqual(id,a.id);
  assert.deepEqual(validateProject(p),[]);
});

test('keeps authored per-field easing in mixed sparse tracks and preserves off-grid step jumps',()=>{
  const {p,a}=fixture();
  a.tracks.target=[{time:0,x:0,y:0,easing:'step'},{time:.435,x:19,y:0}];
  a.tracks.upper[1]={time:.53,rotation:30,y:7,channels:['rotation','y'],fieldEasing:{rotation:{easing:'linear'},y:{easing:'bezier',curve:[.1,.6,.35,.6]}}};
  a.tracks.upper[0].fieldEasing=undefined;
  const follow={type:'follow',nodeId:'lower',target:'target'};
  const {clip}=bakePoseConstraints(p,a,{start:.2,end:.8,fps:12,constraints:[follow]});
  for(const time of [.4349,.43499995,.435,.435001]){
    const baked=samplePose(p,clip,time),target=getBoneWorld(p,baked,'target'),node=getBoneWorld(p,baked,'lower');
    near(node.x,target.x,.001);near(node.y,target.y,.001);
    near(baked.lower.rotation,samplePose(p,a,time).lower.rotation);
  }
  assert.deepEqual(clip.tracks.upper,a.tracks.upper);
  assert.ok(clip.tracks.lower.some(key=>key.time<.435&&key.time>.43499&&key.fieldEasing?.x?.easing==='step'));
});

test('partial loop bakes preserve the unbaked wrap interpolation at either seam',()=>{
  for(const [start,end] of [[0,.242],[.712,1],[.2,.62]]){
    const {p,a}=fixture(true),constraints=[{type:'limit',nodeId:'lower',min:-45,max:-45}];
    const {clip}=bakePoseConstraints(p,a,{start,end,constraints});
    for(let i=0;i<221;i++){
      const t=i/221,baked=samplePose(p,clip,t).lower.rotation,source=samplePose(p,a,t).lower.rotation;
      near(baked,t>=start&&t<=end?-45:source);
    }
  }
});

test('baked linked target follows actual motion, copies fixed bindings on add, and rejects writes to instance children',()=>{
  const {p}=fixture(),{p:child,a:childClip}=fixture();
  const resource=addSceneResource(p,child,{id:'child'});
  const instance=instantiateScene(p,resource,{sourceClip:childClip.id,clipId:p.animations[0].id,x:17,y:50});
  const a=p.animations[0];
  const root=p.bones.find(n=>n.id===instance),marker=root.sceneInstance.cache.nodeMap.target;
  const original=structuredClone(p),start=.2,end=.7;
  assert.throws(()=>bakePoseConstraints(p,a,{start,end,constraints:[{type:'limit',nodeId:marker}]}),/未锁定/);
  assert.deepEqual(p,original);
  const {clip,channels,maxReachError}=bakePoseConstraints(p,a,{start,end,fps:30,
    ik:{endId:'lower',count:2,target:'target'},constraints:[{type:'follow',nodeId:'target',target:marker}]});
  assert.deepEqual(channels,{upper:['rotation'],lower:['rotation'],target:['x','y']});
  assert.ok(maxReachError<1e-4);
  const id=addBakedClip(p,a,clip,'约束副本'),time=.4,baked=samplePose(p,id,time);
  const linked=getBoneWorld(p,baked,marker),local=getBoneWorld(p,baked,'target');
  near(linked.x,local.x);near(linked.y,local.y);
  const instanceNode=p.bones.find(n=>n.id===instance);
  assert.deepEqual(instanceNode.sceneInstance.bindings[id],instanceNode.sceneInstance.bindings[a.id]);
  assert.deepEqual(validateProject(p),[]);
});

test('coincident sparse lanes retain independent time and easing through a rotation bake',()=>{
  const {p,a}=fixture();
  a.tracks.upper=[{time:0,x:7,channels:['x']},{time:0,y:18,channels:['y'],easing:'step'},
    {time:1,x:33,y:35,channels:['x','y']}];
  const b=bakePoseConstraints(p,a,{start:.2,end:.8,constraints:[{type:'limit',nodeId:'upper',min:20,max:20}]}).clip;
  for(const t of [0,.1,.5,.99,1]){
    const before=samplePose(p,a,t),after=samplePose(p,b,t);
    for(const field of ['x','y'])near(before.upper[field],after.upper[field]);
  }
});

test('maximum error is measured after later joint limits',()=>{
  const {p,a}=fixture();a.tracks={};
  const result=bakePoseConstraints(p,a,{fps:2,ik:{endId:'lower',count:2,target:{x:40,y:50}},
    constraints:['upper','lower'].map(nodeId=>({type:'limit',nodeId,min:0,max:0}))});
  near(result.maxReachError,Math.hypot(30,30));
});

test('following both axes inserts a single editable key at each sample',()=>{
  const {p,a}=fixture();
  const result=bakePoseConstraints(p,a,{fps:2,constraints:[{type:'follow',nodeId:'lower',target:'target'}]});
  const keys=JSON.parse(JSON.stringify(result.clip.tracks.lower));
  assert.equal(new Set(keys.map(k=>k.time)).size,keys.length);
  assert(keys.every(k=>k.channels.includes('x')&&k.channels.includes('y')));
});

test('a held loop endpoint writes the authored final rotation without changing the prior sample',()=>{
  const {p,a}=fixture(true);
  a.tracks={upper:[{time:0,rotation:10,easing:'step'},{time:1,rotation:80}]};
  const {clip}=bakePoseConstraints(p,a,{constraints:[{type:'limit',nodeId:'upper',min:-60,max:60}]});
  near(clip.tracks.upper.at(-1).rotation,60);
  near(samplePose(p,clip,.99999).upper.rotation,10);
  near(samplePose(p,clip,1).upper.rotation,10);
});

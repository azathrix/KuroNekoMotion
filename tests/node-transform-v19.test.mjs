import test from 'node:test';
import assert from 'node:assert/strict';
import {newPreset,addNode,nodeOf} from '../dist/asset-model.js';
import {getNodeLocalTransform,setNodeLocalTransform,sampleEditorPose,canvasDropPlacement} from '../dist/node-transform.js';
import {getBoneWorld,samplePose,validateProject} from '../dist/engine.js';
import {addSceneResource,instantiateScene,getSceneBindPose} from '../dist/scene-model.js';
import {setupFixture} from './fixtures/setup-transform-v14.mjs';

const close=(actual,expected,label='value')=>assert.ok(Math.abs(actual-expected)<1e-8,`${label}: ${actual} != ${expected}`);
const near=(actual,expected)=>{for(const [key,value]of Object.entries(expected))close(actual[key],value,key);};
const copy=structuredClone;
function fixture(){
  const project=newPreset('generic','Local transforms',400,300,undefined,{rootKind:'group'});
  addNode(project,'group','root','Parent','branch',240,180);addNode(project,'bone','branch','Child','child',250,200);
  const animation=project.animations[0];animation.loop=false;animation.duration=2;
  return {project,animation,root:nodeOf(project,'root'),branch:nodeOf(project,'branch'),child:nodeOf(project,'child')};
}
const recording=(animation,time)=>({recording:true,animationId:animation.id,time});
const pivot=(p,id,pose=getSceneBindPose(p))=>getBoneWorld(p,pose,id);
function rejectUnchanged(project,fn,pattern){const before=copy(project);assert.throws(fn,pattern);assert.deepEqual(project,before);}

test('root and child use the same local-position API, relative to the direct parent pivot',()=>{
  const {project:p,root,branch}=fixture(),bind=copy(p.bones);
  near(getNodeLocalTransform(p,'root'),{x:200,y:150,rotation:0,sx:1,sy:1});
  near(getNodeLocalTransform(p,'branch'),{x:40,y:30,rotation:0,sx:1,sy:1});
  setNodeLocalTransform(p,'root',{x:100,y:80,rotation:90,sx:2,sy:.5});
  near(getNodeLocalTransform(p,'root'),{x:100,y:80,rotation:90,sx:2,sy:.5});
  near(getNodeLocalTransform(p,'branch'),{x:40,y:30,rotation:0,sx:1,sy:1});
  // Root + R(90°) × S(2,.5) × child-local(40,30).
  near(pivot(p,'branch'),{x:85,y:160});
  setNodeLocalTransform(p,'branch',{x:60,y:-20,rotation:10,sx:1.4,sy:.8});
  near(getNodeLocalTransform(p,'branch'),{x:60,y:-20,rotation:10,sx:1.4,sy:.8});
  near(pivot(p,'branch'),{x:110,y:200});
  for(const node of [root,branch])for(const key of ['x','y','tipX','tipY'])assert.equal(node[key],bind.find(n=>n.id===node.id)[key]);
  assert.deepEqual(p.animations[0].tracks,{});assert.deepEqual(validateProject(p),[]);
});

test('a canvas drop hits the pointer through nested transforms and respects a nonspatial parent',()=>{
  const {project:p,animation:a}=fixture();
  setNodeLocalTransform(p,'root',{x:100,y:80,rotation:90,sx:2,sy:.5});
  setNodeLocalTransform(p,'branch',{rotation:-35,sy:1.8});
  a.tracks.branch=[{time:0,x:5,y:-9,rotation:20}];
  addNode(p,'node','branch','Logic','logic');
  const target={x:120,y:80};
  for(const parent of ['branch','logic']){
    const point=canvasDropPlacement(p,sampleEditorPose(p,a,.5),parent,target);
    const child=addNode(p,'sprite',point.parent,'Glow','',point.x,point.y);
    near(pivot(p,child.id,sampleEditorPose(p,a,.5)),target);
    if(parent==='logic')near(getNodeLocalTransform(p,child.id),target);
  }
});

test('parent animation and nonuniform setup transform affect rendered position without leaking into child-local fields',()=>{
  const {project:p,animation:a}=fixture();
  setNodeLocalTransform(p,'root',{x:100,y:80,rotation:90,sx:2,sy:.5});
  a.tracks.root=[{time:0,x:4,y:-6,rotation:90,sx:3,sy:2}];
  setNodeLocalTransform(p,'branch',{x:50,y:20,rotation:-20,sx:.8,sy:1.4});
  near(getNodeLocalTransform(p,'branch',recording(a,.5)),{x:50,y:20,rotation:-20,sx:.8,sy:1.4});
  // Child (50,20), parent animation: (4-20*2,-6+50*3)=(-36,144).
  // Parent setup: root(100,80) + (-144*.5,-36*2) = (28,8).
  near(pivot(p,'branch',samplePose(p,a,.5)),{x:28,y:8});
  setNodeLocalTransform(p,'branch',{x:60,y:55},recording(a,.5));
  // Animated parent: (4-55*2,-6+60*3)=(-106,174), then setup.
  near(pivot(p,'branch',samplePose(p,a,.5)),{x:13,y:-132});
  near(getNodeLocalTransform(p,'branch',recording(a,.5)),{x:60,y:55});
  near(getNodeLocalTransform(p,'branch'),{x:50,y:20});assert.deepEqual(validateProject(p),[]);
});

test('recording position correctly inverts rotated nonuniform setup for both a root and a child',()=>{
  for(const id of ['root','branch']){
    const {project:p,animation:a}=fixture();setNodeLocalTransform(p,id,{x:50,y:20,rotation:90,sx:2,sy:.5});
    const before=copy(p.bones),values=setNodeLocalTransform(p,id,{x:70,y:60,rotation:110,sx:3,sy:1},recording(a,.75));
    // The requested parent-space delta (20,40) becomes (40,-20)
    // through R(-90°), then (20,-40) through S(1/2,1/.5).
    near(values,{x:20,y:-40,rotation:20,sx:1.5,sy:2});
    near(getNodeLocalTransform(p,id,recording(a,.75)),{x:70,y:60,rotation:110,sx:3,sy:1});
    near(getNodeLocalTransform(p,id),{x:50,y:20,rotation:90,sx:2,sy:.5});
    assert.deepEqual(p.bones,before);assert.deepEqual(validateProject(p),[]);
  }
});

test('ordinary base edits retain every animation, bind coordinate, layer and skin weight',()=>{
  const p=setupFixture(),before=copy(p),animations=p.animations,current=getNodeLocalTransform(p,'branch');
  setNodeLocalTransform(p,'branch',{x:current.x+25,y:current.y-9,rotation:43,sx:1.1});
  assert.strictEqual(p.animations,animations);assert.deepEqual(p.animations,before.animations);assert.deepEqual(p.layers,before.layers);
  for(const node of p.bones)for(const key of ['x','y','tipX','tipY'])assert.equal(node[key],nodeOf(before,node.id)[key]);
  assert.deepEqual(validateProject(p),[]);
});

test('recording inserts one key only in the selected clip and current time, retaining all other keys and setup',()=>{
  const {project:p,animation:a}=fixture();setNodeLocalTransform(p,'branch',{rotation:20,sx:1.4,sy:.7});
  a.tracks.branch=[{time:0,x:0,y:0,rotation:0,opacity:.2,easing:'linear'},{time:2,x:8,y:4,rotation:30,opacity:.8}];
  a.tracks.child=[{time:0,rotation:9},{time:2,rotation:17}];a.events=[{time:.3,name:'step'}];
  p.animations.push({...copy(a),id:'other',name:'Other clip'});const before=copy(p);
  setNodeLocalTransform(p,'branch',{x:65},recording(a,.75));
  assert.deepEqual(a.tracks.branch.map(k=>k.time),[0,.75,2]);
  assert.deepEqual(a.tracks.branch[0],before.animations[0].tracks.branch[0]);assert.deepEqual(a.tracks.branch[2],before.animations[0].tracks.branch[1]);
  assert.deepEqual(a.tracks.child,before.animations[0].tracks.child);assert.deepEqual(a.events,before.animations[0].events);assert.deepEqual(p.animations[1],before.animations[1]);
  assert.deepEqual(p.bones,before.bones);near(getNodeLocalTransform(p,'branch',recording(a,.75)),{x:65});
  close(a.tracks.branch[1].opacity,.425);assert.deepEqual(validateProject(p),[]);
});

test('editing an existing key preserves opacity, outgoing easing and its Bezier curve',()=>{
  const {project:p,animation:a}=fixture();setNodeLocalTransform(p,'branch',{x:45,y:35,rotation:8,sx:1.5,sy:.8});
  const key={time:1,rotation:12,x:3,y:4,sx:.7,sy:1.3,opacity:.42,easing:'bezier',curve:[.2,.4,.6,.8]};
  a.tracks.branch=[{time:0,x:0,y:0,rotation:0},key,{time:2,x:9,y:3,rotation:40}];const before=copy(p.bones),curve=key.curve;
  const displayed=getNodeLocalTransform(p,'branch',recording(a,1));setNodeLocalTransform(p,'branch',{rotation:26},recording(a,1));
  assert.equal(a.tracks.branch.length,3);assert.strictEqual(a.tracks.branch[1],key);assert.strictEqual(key.curve,curve);
  assert.equal(key.easing,'bezier');assert.equal(key.opacity,.42);close(key.rotation,18);close(key.sx,.7);close(key.sy,1.3);
  near(getNodeLocalTransform(p,'branch',recording(a,1)),{...displayed,rotation:26});assert.deepEqual(p.bones,before);assert.deepEqual(validateProject(p),[]);
});

test('changing rotation keeps the exact imported offsets and leaves absent scale channels unauthored',()=>{
  const {project:p,animation:a}=fixture();
  setNodeLocalTransform(p,'branch',{rotation:37,sx:1.35,sy:.91});
  for(const scale of [{},{sx:1.0000038,sy:.9999923}]){
    const key={time:0,x:0,y:.00004,rotation:.59329,opacity:0,...scale};
    a.tracks.branch=[key,{time:1,x:10,rotation:21,sx:1.2}];
    const before=copy(key);
    for(const rotation of [11,15,21]){
      const pose=setNodeLocalTransform(p,'branch',{rotation},recording(a,0));
      assert.deepEqual(pose,{rotation:rotation-37,x:0,y:.00004,opacity:0,sx:1,sy:1,...scale});
      assert.deepEqual(a.tracks.branch[0],{...before,rotation:rotation-37});
    }
  }
});

test('loop endpoints edit the authored last frame instead of copying the runtime first frame into it',()=>{
  const {project:p,animation:a}=fixture();a.loop=true;
  const first={time:0,x:0,y:0,rotation:0,opacity:1,easing:'linear'},last={time:2,x:40,y:20,rotation:90,opacity:.25,easing:'bezier',curve:[.2,.4,.6,.8]};
  a.tracks.root=[first,last];const before=copy(first);
  near(sampleEditorPose(p,a.id,2).root,{x:40,y:20,rotation:90,opacity:.25});
  assert.deepEqual(sampleEditorPose(p,a,2),sampleEditorPose(p,a.id,2));
  near(pivot(p,'root',sampleEditorPose(p,a.id,2)),{x:240,y:170});
  for(const time of [0,.5,1.5,2.5,4])assert.deepEqual(sampleEditorPose(p,a.id,time),samplePose(p,a.id,time));
  assert.equal(a.loop,true,'editor sampling must not mutate the runtime clip');
  near(getNodeLocalTransform(p,'root',recording(a,2)),{x:240,y:170,rotation:90});
  setNodeLocalTransform(p,'root',{x:260},recording(a,2));
  assert.equal(a.tracks.root.length,2);assert.deepEqual(first,before);assert.equal(last.opacity,.25);assert.equal(last.easing,'bezier');assert.deepEqual(last.curve,[.2,.4,.6,.8]);
  near(last,{x:60,y:20,rotation:90});near(getNodeLocalTransform(p,'root',recording(a,2)),{x:260,y:170,rotation:90});
  near(pivot(p,'root',sampleEditorPose(p,a.id,2)),{x:260,y:170});
  // Runtime playback still loops normally; editor semantics do not alter it.
  near(samplePose(p,a,2).root,{x:0,y:0,rotation:0,opacity:1});assert.deepEqual(validateProject(p),[]);
});

test('unrepresentable inverse animation scales are rejected before any key or setup is modified',()=>{
  for(const [setupScale,displayScale]of [[.001,1],[100,.001]]){
    const {project:p,animation:a}=fixture();setNodeLocalTransform(p,'branch',{sx:setupScale});
    rejectUnchanged(p,()=>setNodeLocalTransform(p,'branch',{sx:displayScale},recording(a,.5)),/缩放/);
  }
});

test('plain Node rejects transform reads and writes, while a logical parent starts an independent position chain',()=>{
  const p=newPreset('generic','Logical root',400,300);addNode(p,'group','root','Outer','outer',100,100);
  addNode(p,'node','outer','Boundary','boundary');addNode(p,'group','boundary','Inner','inner',25,30);
  assert.throws(()=>getNodeLocalTransform(p,'root'),/Node/);
  for(const options of [{},recording(p.animations[0],.4)])rejectUnchanged(p,()=>setNodeLocalTransform(p,'root',{x:3},options),/Node/);
  setNodeLocalTransform(p,'outer',{x:300,y:250,rotation:90,sx:2});
  near(getNodeLocalTransform(p,'inner'),{x:25,y:30});near(pivot(p,'inner'),{x:25,y:30});
  setNodeLocalTransform(p,'inner',{x:40,y:50});near(pivot(p,'inner'),{x:40,y:50});assert.deepEqual(validateProject(p),[]);
});

test('locked nodes and ancestors reject both base and recorded edits atomically',()=>{
  for(const target of ['branch','root'])for(const recordingMode of [false,true]){
    const {project:p,animation:a}=fixture();nodeOf(p,target).locked=true;
    rejectUnchanged(p,()=>setNodeLocalTransform(p,'branch',{x:80},recordingMode?recording(a,.5):{}),/锁/);
  }
});

test('referenced preset children remain read-only for base and key edits',()=>{
  const {project:p}=fixture(),source=fixture().project,resource=addSceneResource(p,source),instance=instantiateScene(p,resource,{parent:'root',x:140,y:120});
  const child=p.bones.find(n=>n.instanceOwner===instance),a=p.animations[0];assert.ok(child);
  for(const options of [{},recording(a,.5)])rejectUnchanged(p,()=>setNodeLocalTransform(p,child.id,{x:75},options),/引用/);
  assert.doesNotThrow(()=>setNodeLocalTransform(p,instance,{x:70}));assert.deepEqual(validateProject(p),[]);
});

test('an independent X key does not split a nonlinear Y curve and survives editing other fields',async()=>{
  const {removeFieldKey,setOpacityKey}=await import('../dist/node-transform.js');
  const {project:p,animation:a}=fixture();a.loop=false;
  a.tracks.branch=[{time:0,y:0,easing:'bezier',curve:[.8,0,.9,.3]},{time:2,y:100}];
  const samples=()=>Array.from({length:31},(_,i)=>samplePose(p,a,i/15).branch.y),before=samples();
  setNodeLocalTransform(p,'branch',{x:55},recording(a,.7));
  assert.deepEqual(samples(),before);assert.deepEqual(a.tracks.branch[1].channels,['x']);
  setOpacityKey(p,'branch',a.id,.7,.25);removeFieldKey(p,'branch',a.id,.7,'x');
  assert.deepEqual(samples(),before);close(samplePose(p,a,.7).branch.opacity,.25);
  assert.deepEqual(validateProject(p),[]);removeFieldKey(p,'branch',a.id,.7,'opacity');assert.equal(a.tracks.branch.length,2);
});

test('invalid fields, nonfinite values, clips and out-of-range recording times never mutate the project',()=>{
  const {project:p,animation:a}=fixture();
  for(const patch of [{x:NaN},{rotation:Infinity},{sy:0},{sx:101},{opacity:.5}])
    rejectUnchanged(p,()=>setNodeLocalTransform(p,'branch',patch,recording(a,.5)));
  for(const time of [-1,NaN,Infinity,2.1])rejectUnchanged(p,()=>setNodeLocalTransform(p,'branch',{x:5},recording(a,time)),/动画|时间/);
  rejectUnchanged(p,()=>setNodeLocalTransform(p,'branch',{x:5},{recording:true,animationId:'missing',time:0}),/动画|时间/);
});

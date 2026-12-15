import test from 'node:test';
import assert from 'node:assert/strict';
import {capturePose,poseEdits,poseComparisonFrames} from '../dist/pose-library.js';
import {samplePose,applyEdit} from '../dist/engine.js';
import {newPreset,addNode} from '../dist/asset-model.js';
function setup(){
  const p=newPreset('generic','Pose',400,300);
  for(const [side,x] of [['l',25],['r',375]])addNode(p,'bone','root','Hand '+side,'hand_'+side,x,150);
  const a=p.animations[0];a.tracks.hand_l=[{time:0,x:6,y:10,rotation:14}];
  a.tracks.hand_r=[{time:0,x:12,y:7,rotation:-3,opacity:.4,easing:'bezier',curve:[.1,0,.7,1]}];
  const entry=capturePose(p,['hand_l'],samplePose(p,a,0),'Hand');
  return {p,a,entry};
}
test('mirrored hand updates only selected fields and preserves target opacity, curve and other hand',()=>{
  const {p,a,entry}=setup();const edits=poseEdits(p,a,0,entry,{mirror:true,fields:['rotation','x']});
  const after=applyEdit(p,{type:'batch',edits}).animations[0];
  assert.deepEqual(after.tracks.hand_l,a.tracks.hand_l);
  assert.deepEqual(after.tracks.hand_r,[{...a.tracks.hand_r[0],x:-6,rotation:-14}]);
});
test('incompatible bind pose, contact constraints and missing targets prevent all writes',()=>{
  const {p,a,entry}=setup(),opts={mirror:true};
  a.contactConstraints=[{bone:'hand_r'}];assert.throws(()=>poseEdits(p,a,0,entry,opts),/接地/);
  delete a.contactConstraints;p.bones[1].x++;assert.throws(()=>poseEdits(p,a,0,entry,opts),/绑定/);
  p.bones[1].x--;p.bones.at(-1).x++;assert.throws(()=>poseEdits(p,a,0,entry,opts),/绑定/);
  p.bones.pop();assert.throws(()=>poseEdits(p,a,0,entry,opts),/缺少/);
});

test('inserting one pose channel leaves legacy and sparse curves and event times intact',()=>{
  const {p,a,entry}=setup();
  a.loop=false;
  a.tracks.hand_r.push({time:.4,y:25,opacity:.8,channels:['y','opacity'],fieldEasing:{y:{easing:'step'},opacity:{easing:'bezier',curve:[.2,.1,.8,.9]}}});
  a.tracks.hand_r.push({time:.85,x:50,y:-4,rotation:20});
  a.events=[{time:.25,name:'hit'},{time:.65,name:'recover'}];
  const timeline=[0,.1,.2,.25,.33,.4,.71,.85,1];
  const samples=(scene,clip)=>timeline.map(t=>{
    const {x,y,sx,sy,opacity}=samplePose(scene,clip,t).hand_r;
    return {x,y,sx,sy,opacity};
  });
  const before=samples(p,a);

  const next=applyEdit(p,{type:'batch',edits:poseEdits(p,a,.25,entry,{mirror:true,fields:['rotation']})});
  const changed=next.animations[0];
  assert.deepEqual(changed.tracks.hand_r.filter(key=>key.time!==.25),a.tracks.hand_r);
  assert.deepEqual(changed.tracks.hand_r.find(key=>key.time===.25),{time:.25,rotation:-14,channels:['rotation'],easing:'smooth'});
  assert.deepEqual(changed.events,a.events);
  assert.deepEqual(samples(next,changed),before);
  assert.equal(samplePose(next,changed,.25).hand_r.rotation,-14);
});

test('writing a sparse pose at an existing point preserves each field easing and exact key time',()=>{
  const {p,a,entry}=setup();
  a.tracks.hand_r=[{time:.4,x:4,y:22,opacity:.6,channels:['x','opacity'],easing:'step',
    fieldEasing:{x:{easing:'bezier',curve:[.2,.1,.8,.9]},opacity:{easing:'linear'}}}];
  const [point]=a.tracks.hand_r;

  const next=applyEdit(p,{type:'batch',edits:poseEdits(p,a,.400001,entry,{mirror:true,fields:['rotation','x']})});
  assert.deepEqual(next.animations[0].tracks.hand_r,[{...point,x:-6,rotation:-14,channels:['x','opacity','rotation']}]);
  assert.deepEqual(point.channels,['x','opacity']);
  assert.equal(samplePose(next,a.id,.4).hand_r.y,0);
});

test('mirror pairs recognize displayed side names and accept reciprocal overrides',()=>{
  const {p,a,entry}=setup();
  addNode(p,'bone','root','LeftUpperArm','arm_a',25,100);
  addNode(p,'bone','root','RightUpperArm','arm_b',375,100);
  addNode(p,'bone','root','右肘','elbow',375,125);
  addNode(p,'bone','root','Spine','spine',200,100);
  const arms=capturePose(p,['arm_a','arm_b','spine'],samplePose(p,a,0),'Arms',false);
  assert.deepEqual(poseEdits(p,a,.3,arms,{mirror:true}).map(edit=>edit.boneId),['arm_b','arm_a','spine']);

  const both=capturePose(p,['hand_l','hand_r'],samplePose(p,a,0),'Hands',false);
  assert.deepEqual(poseEdits(p,a,.3,both,{mirror:true,pairs:{hand_l:'hand_r'}}).map(edit=>edit.boneId),['hand_r','hand_l']);
  assert.throws(()=>poseEdits(p,a,.3,both,{mirror:true,pairs:{hand_l:'hand_r',hand_r:'elbow'}}),/配对冲突/);
  assert.deepEqual(poseEdits(p,a,.3,entry,{mirror:false,pairs:{hand_l:'hand_r',hand_r:'elbow'}}).map(edit=>edit.boneId),['hand_l']);

  addNode(p,'bone','root','RightUpperArm','arm_b_copy',350,100);
  assert.throws(()=>poseEdits(p,a,.3,arms,{mirror:true}),/镜像目标重名/);
  assert.deepEqual(poseEdits(p,a,.3,arms,{mirror:true,pairs:{arm_a:'arm_b'}}).map(edit=>edit.boneId),['arm_b','arm_a','spine']);
});

test('comparison frames include the selected branch keys and preserve phase labels and exact times',()=>{
  const {p,a}=setup();
  addNode(p,'bone','hand_l','Finger','finger',30,150);
  a.tracks.finger=[{time:.4,channels:['x'],x:25},{time:.400004,channels:['x'],x:27}];
  a.tracks.hand_r.push({time:.6,x:14});
  a.phases=[{time:.4,name:'Contact'},{time:.7,label:'Release'}];
  assert.deepEqual(poseComparisonFrames(p,a,['hand_l']),[
    {time:0,name:'起始'},{time:.4,name:'Contact'},{time:.400004,name:'关键帧'},{time:.7,name:'Release'},{time:a.duration,name:'结束'}
  ]);
  assert.deepEqual(poseComparisonFrames(p,a,['hand_l'],false).map(frame=>frame.time),[0,.4,.7,a.duration]);
});

test('pasting into coincident sparse keys updates the existing lane',async()=>{
  const {applyEdit}=await import('../dist/engine.js');
  const {newAsset}=await import('../dist/asset-model.js');
  const p=newAsset('generic','分轨',200,200,'',{rootKind:'group'}),a=p.animations[0];
  a.tracks.root=[{time:0,channels:['x'],x:4},{time:0,channels:['y'],y:5}];
  const q=applyEdit(p,{type:'set_key',boneId:'root',animationId:a.id,time:0,key:{channels:['y'],y:12}});
  assert.deepEqual(q.animations[0].tracks.root,[a.tracks.root[0],{time:0,channels:['y'],y:12}]);
});

test('hidden branches do not insert neutral poses and an IK-driven rotation cannot be pasted',()=>{
  const {p,a,entry}=setup();p.bones.find(n=>n.id==='hand_r').hidden=true;
  assert(!capturePose(p,['root'],samplePose(p,a,0),'可见').entries.some(n=>n.id==='hand_r'));
  assert.throws(()=>poseEdits(p,a,0,entry,{mirror:true}),/显示/);
  a.ikTargets={lower:{upper:'hand_l'}};
  assert.throws(()=>poseEdits(p,a,0,entry,{fields:['rotation']}),/IK/);
});

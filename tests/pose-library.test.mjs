import test from 'node:test';
import assert from 'node:assert/strict';
import {capturePose,poseEdits} from '../dist/pose-library.js';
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

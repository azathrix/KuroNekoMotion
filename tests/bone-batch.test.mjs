import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset} from '../dist/asset-model.js';
import {drawBone,boneCoords} from '../dist/rig-authoring.js';
import {adjustBones} from '../dist/bone-batch.js';
function rig(){
  const p=newAsset('generic','骨架',300,300,'',{rootKind:'group'});
  const a=drawBone(p,'root',{x:10,y:20},{x:40,y:60}),b=drawBone(p,a.id,{x:40,y:60},{x:70,y:60});
  return {p,a,b};
}
test('local moves and absolute lengths are order independent and atomic',()=>{
  const {p,a,b}=rig(),before=structuredClone(p.animations);
  adjustBones(p,[b.id,a.id],{dx:3,dy:4,length:100});
  assert.deepEqual([a.x,a.y,a.tipX,a.tipY,b.x,b.tipX],[13,24,73,104,43,143]);
  adjustBones(p,[a.id,b.id],{scale:.5});
  assert.equal(a.tipY,64);assert.equal(b.tipX,93);
  assert.deepEqual(p.animations,before);
  b.locked=true;const s=structuredClone(p);
  assert.throws(()=>adjustBones(p,[a.id,b.id],{dx:9}));
  assert.deepEqual(p,s);
});

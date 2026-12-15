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

import {mirrorBones} from '../dist/bone-batch.js';
test('world mirroring takes original endpoints even for simultaneous swaps under scaled parents',()=>{
  const {p,a,b}=rig();p.bones[0].setupTransform={rotation:18,sx:1.4,sy:.65};
  a.setupTransform={rotation:33,sx:1.1,sy:1.3};
  const world=n=>boneCoords(p,n.id,'world'),before=[world(a),world(b)];
  mirrorBones(p,[[a.id,b.id],[b.id,a.id]],150);
  [b,a].forEach((n,i)=>{
    const after=world(n);
    for(const k of ['x','tipX','y','tipY'])assert.ok(Math.abs(after[k]-(k.toLowerCase().endsWith('x')?300-before[i][k]:before[i][k]))<1e-5);
  });
  assert.throws(()=>mirrorBones(p,[[a.id,b.id],[a.id,b.id]],0),/一次/);
});

import {poseConstraintContext} from '../dist/chain-ik.js';
test('editing the ancestor of a planted foot is refused until contact is disabled',()=>{
  const {p,a,b}=rig(),clip=p.animations[0];
  clip.contactConstraints=[{bone:b.id}];clip.derivedTracks=[a.id,b.id];
  const s=structuredClone(p);
  assert.throws(()=>adjustBones(p,[a.id],{dx:1}),/接地/);
  assert.throws(()=>mirrorBones(p,[[a.id,b.id]],150),/接地/);
  assert.deepEqual(p,s);
  clip.contactConstraintsEnabled=false;
  assert(!poseConstraintContext(p,clip).protectedIds.has(a.id));
  adjustBones(p,[a.id],{dx:1});assert.equal(a.x,11);
  clip.ikTargets={[b.id]:{upper:a.id}};
  assert(poseConstraintContext(p,clip).protectedIds.has(a.id));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {springClip,addBakedClip,composeClip} from '../dist/motion-bake.js';
import {samplePose,validateProject} from '../dist/engine.js';
import {newAsset,addNode} from '../dist/asset-model.js';
function setup(){
  const p=newAsset('generic','摆动',200,200,'',{rootKind:'group'}),a=p.animations[0];
  addNode(p,'bone','root','发梢','tip',20,25);
  Object.assign(a,{duration:1,loop:false,events:[{time:.2,name:'beat'}],tracks:{root:[{time:0},{time:.2,rotation:50},{time:1,rotation:50}],tip:[{time:0,x:0,easing:'smooth'},{time:.4,x:9}]}});
  return {p,a};
}
test('composition limits relative rotation to a masked branch without doubling events or affecting position',()=>{
  const {p,a}=setup(),overlay=structuredClone(a);overlay.id='overlay';overlay.tracks.tip=[{time:0,rotation:20},{time:1,rotation:80}];
  p.animations.push(overlay);
  const combined=composeClip(p,a,overlay,{root:'tip',channels:['rotation'],additive:true,weight:.5,offset:.2,fade:.1});
  const t=.7,actual=samplePose(p,combined,t),base=samplePose(p,a,t);
  assert.ok(Math.abs(actual.tip.rotation-15)<1e-6);assert.equal(actual.tip.x,base.tip.x);assert.deepEqual(actual.root,base.root);
  assert.equal(samplePose(p,combined,.1).tip.rotation,0);assert.deepEqual(combined.events,a.events);
  addBakedClip(p,a,combined,'混合');assert.deepEqual(validateProject(p),[]);
});
test('spring responds to parent acceleration and settles without changing the original clip or X interpolation',()=>{
  const {p,a}=setup(),backup=structuredClone(p),next=springClip(p,a,'tip',{limit:20});
  assert.deepEqual(p,backup);assert.deepEqual(next,springClip(p,a,'tip',{limit:20}));
  assert.ok(next.tracks.tip.some(k=>Math.abs(k.rotation)>5));assert.ok(next.tracks.tip.every(k=>Math.abs(k.rotation)<=20.00001));
  assert.ok(Math.abs(next.tracks.tip.at(-1).rotation)<.5);
  for(const t of [.1,.125,.35,.55,.99])assert.equal(samplePose(p,next,t).tip.x,samplePose(p,a,t).tip.x);
  addBakedClip(p,a,next,'发梢');assert.deepEqual(validateProject(p),[]);assert.deepEqual(next.events,a.events);
  a.loop=true;const loop=springClip(p,a,'tip');assert.equal(loop.tracks.tip.at(-1).rotation,loop.tracks.tip[0].rotation);
});

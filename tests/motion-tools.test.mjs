import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addNode} from '../dist/asset-model.js';
import {alignedTime,sampleTimes,comparisonFrame} from '../dist/motion-compare.js';

function fixture(){
  const doc=newAsset('generic','动作',256,256,null,{rootKind:'group'});
  addNode(doc,'bone','root','肩','arm',10,10);
  const clip=doc.animations[0];
  clip.loop=false;clip.duration=1;
  clip.tracks.arm=Array.from({length:31},(_,i)=>({time:i/30,x:i,y:0,rotation:i,easing:'linear'}));
  clip.events=[{name:'pose',time:.5}];return doc;
}
test('second, normalized and event alignment sample without altering either clip',()=>{
  const doc=fixture(),a=doc.animations[0],b={duration:2},before=structuredClone(doc);
  assert.equal(alignedTime(a,b,.5,'progress'),1);
  assert.equal(alignedTime(a,b,.5,'seconds'),.5);
  assert.equal(alignedTime(a,b,.5,'event',.5,18/24),.75);
  assert.equal(comparisonFrame(doc,a,.5,'arm').joint.x,25);
  assert.ok(sampleTimes(a).includes(.5-1e-6));
  assert.deepEqual(doc,before);
});

import {reduceMotion} from '../dist/motion-reduce.js';
test('selection reduction keeps seam, both sides of steps, events and image/deform channels',()=>{
  const a=fixture().animations[0];a.loop=true;
  a.tracks.arm[10].easing='step';a.tracks.arm[19].x+=.009;
  a.meshMotion={deform:[{time:.4,values:[1,2]}]};a.imageTracks={a:[{time:.08,image:'a'}]};
  const orig=structuredClone(a),{result,removed,peak}=reduceMotion(a,{start:.2,end:.8},.01);
  assert.equal(removed,15);assert.ok(peak.error>.008&&peak.error<=.01);
  assert.equal(peak.field,'x');assert.equal(peak.id,'arm');
  for(const i of [0,5,6,10,11,24,25,30])assert.ok(result.tracks.arm.some(k=>k.time===i/30));
  for(const field of ['events','meshMotion','imageTracks'])assert.deepEqual(result[field],a[field]);
  assert.deepEqual(a,orig);
  assert.ok(reduceMotion(a,{},.001).result.tracks.arm.some(k=>k.time===19/30));
  assert.equal(reduceMotion(a,{boneIds:['hand']},1).removed,0);
});

import {appendSpine,compareSpine} from '../dist/motion-transfer.js';
test('reimport appends explicit new clips only and rejects missing or changed bones and remapped slots',()=>{
  const doc=fixture(),source=structuredClone(doc),a=source.animations[0],old=structuredClone(doc.animations[0]);
  a.tracks.arm[0].x=200;
  source.animations.push({...a,id:'new',name:'挥手'},{...a,id:'renumbered'});
  assert.deepEqual(compareSpine(doc,source).clips.map(c=>c.exists),[true,false,true]);
  assert.throws(()=>appendSpine(doc,source,['new','renumbered']));
  appendSpine(doc,source,['new']);
  assert.deepEqual(doc.animations[0],old);
  assert.equal(doc.animations.length,2);
  source.bones[1].tipY++;
  assert.throws(()=>appendSpine(doc,source,['new']),/绑定/);
  doc.bones.pop();
  source.bones.push({kind:'sprite',id:'slot_0',name:'手'});
  assert.deepEqual(compareSpine(doc,source).issues,['目标缺少骨骼 肩','目标缺少插槽 手']);
});

import {syncBranch,pairTracks} from '../dist/motion-transfer.js';
test('sync one branch twice, retain target-only clips, hand, deform and original event payload',()=>{
  const s=fixture(),t=fixture(),a=s.animations[0],b=t.animations[0];
  b.events[0].data='edited';a.events.push({time:.7,name:'contact'});
  addNode(t,'bone','arm','手','hand',12,12);b.tracks.hand=[{time:.1,x:90}];
  t.animations.push({...structuredClone(b),id:'unique'});
  b.tracks.arm=[];b.meshMotion={deform:{sleeve:[1,2]}};
  const old=structuredClone(t);
  for(let i=0;i<2;i++)syncBranch(s,a,t,b,['arm'],true);
  assert.deepEqual(b.tracks.arm,a.tracks.arm);assert.notEqual(b.tracks.arm,a.tracks.arm);
  assert.deepEqual(b.tracks.hand,old.animations[0].tracks.hand);
  assert.deepEqual(b.meshMotion,old.animations[0].meshMotion);
  assert.deepEqual(t.animations[1],old.animations[1]);
  assert.deepEqual(b.events,[old.animations[0].events[0],a.events[1]]);
  t.bones[0].x++;
  assert.equal(pairTracks(s,a,t,b).tracks[0].message,'父级不兼容');
  assert.throws(()=>syncBranch(s,a,t,b,['arm'],true));
});

test('default non-spatial root pairs as an ancestor without gaining a transform track',()=>{
  const s=newAsset('generic','sample',100,100),a=s.animations[0];
  addNode(s,'bone','root','手','arm',0,0);a.tracks.arm=[{time:0,x:15}];
  const t=structuredClone(s),b=t.animations[0];b.tracks={};
  syncBranch(s,a,t,b,['arm'],false);
  assert.deepEqual(b.tracks,a.tracks);
});

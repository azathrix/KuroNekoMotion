import test from 'node:test';
import assert from 'node:assert/strict';
import {actionMatches} from '../dist/action-search.js';

test('search uses live draft and tab order, keeping subframe event times',()=>{
  const scene={name:'动作',animations:[{id:'Walk01',name:'走路',events:[{name:'step',time:.501},{name:'step',time:.5}]}]};
  const workspace={assets:{},openTabIds:['a','b'],activeDocumentId:'a',documents:{a:{scene:null},b:{scene}}};
  for(const term of ['walk01','走路'])assert.equal(actionMatches(workspace,scene,term).length,1);
  const hits=actionMatches(workspace,scene,'STEP',true);
  assert.deepEqual(hits.map(h=>[h.documentId,h.time]),[['a',.5],['a',.501],['b',.5],['b',.501]]);
  assert.equal(scene.animations[0].events[0].time,.501);
});

import {detailTracks} from '../dist/timeline-tracks.js';
test('index includes deform-only layers, action rows and Clip starts',()=>{
  const scene={bones:[{id:'arm'},{id:'cloth'}],layers:[{id:'fabric',bone:'cloth'}]};
  const keys=[{time:.45}],clip={ikTargets:{arm:{keys}},propertyTracks:{arm:{strength:keys}},
    materials:{fabric:keys},meshMotion:{deform:{fabric:keys},order:keys},wardrobe:keys,clipTracks:{arm:[{start:.53}]}};
  const {groups,starts}=detailTracks(scene,clip);
  assert.deepEqual([...groups.values()].flat().map(r=>r.kind),['ik','property','material','deform','wardrobe','order']);
  assert.equal(groups.get('cloth')[1].keys,keys);
  assert.deepEqual(starts.get('arm'),[.53]);
});

import {newAsset,addNode} from '../dist/asset-model.js';
import {samplePose} from '../dist/engine.js';
import {editTiming} from '../dist/timing.js';
import {createPreviewPlayback} from '../dist/playback.js';

function fixture(){
  const p=newAsset('generic','局部移帧',512,512,null,{rootKind:'group'});
  addNode(p,'bone','root','手臂','arm',0,0);
  const a=p.animations[0];
  a.events=[{name:'step',time:23/30}];
  a.tracks.arm=[{time:0,rotation:1,x:0,y:1,opacity:.3},
    {time:23/30,rotation:30,x:2,y:4,opacity:.9,easing:'bezier',curve:[.2,.3,.4,.5]},
    {time:25/30,x:6,channels:['x']},{time:1.5,y:6,opacity:.2,channels:['y','opacity']}];
  return p;
}
const arm=(time,field='rotation')=>({boneId:'arm',field,time});
const move=(p,keys,delta=2/30)=>editTiming(p,'idle',{type:'move',keys,delta});
test('F23 rotation merges with X at F25, preserving Y, opacity, easing and events',()=>{
  const p=fixture(),out=move(p,[arm(23/30)]),track=out.animations[0].tracks.arm;
  assert.deepEqual(track[2].channels,['x','rotation']);
  assert.deepEqual(track[2].fieldEasing.rotation.curve,[.2,.3,.4,.5]);
  assert.equal(track[1].rotation,undefined);
  for(let i=0;i<120;i++){
    const a=samplePose(p,'idle',i/60).arm,b=samplePose(out,'idle',i/60).arm;
    for(const f of ['y','opacity','x'])assert.equal(b[f],a[f]);
  }
  const events=[],play=createPreviewPlayback({onEvent:e=>events.push(e)});
  play.seek(out,out.animations[0],23/30);play.seek(out,out.animations[0],.75);
  assert.equal(events.length,0);play.advance(.05);play.advance(.05);assert.equal(events.length,1);
  assert.throws(()=>move(p,[arm(0)],23/30),/已有/);
});
test('exact subframe deletion, channel copy and collision rejection',()=>{
  const p=fixture(),keys=p.animations[0].tracks.arm,t=23/30+1e-6;
  keys.splice(2,0,{time:t,channels:['rotation'],rotation:17});
  const out=editTiming(p,'idle',{type:'delete',keys:[arm(t)]});
  assert.deepEqual(out.animations[0].tracks.arm,fixture().animations[0].tracks.arm);
  const paste=(time)=>editTiming(p,'idle',{type:'paste',keys:[{...keys[1],...arm(time)}]});
  assert.throws(()=>paste(t),/已有/);
  const copy=paste(1.7).animations[0].tracks.arm.at(-1);
  assert.deepEqual(copy.channels,['rotation']);assert.equal(copy.rotation,30);
});

import {addImageNode} from '../dist/asset-model.js';
test('mixed timing is atomic across transform, image, property, IK, material, wardrobe and explicit events',()=>{
  const p=fixture(),a=p.animations[0],time=23/30;
  addNode(p,'emitter','root','粒子','fx',0,0);
  addNode(p,'bone','arm','腕','wrist',0,5);
  addImageNode(p,'root',{src:'fixture.png',name:'手',width:16,height:16},0,0);
  const {id,texture,bone}=p.layers[0];
  a.propertyTracks={fx:{'emitter.rate':[{time,value:50}]}};
  a.ikTargets={wrist:{upper:'arm',bend:1,limits:[-90,90,-90,90],keys:[{time,x:7,y:8,weight:1}]}};
  a.imageTracks={[id]:[{time,texture}]};
  a.materials={[id]:[{time,values:[1,1,1,0,0,0]}]};
  a.wardrobe=[{time,layers:{}},{time:25/30,layers:{}}];
  const refs=[arm(time),{time,boneId:bone,layerId:id},{time,boneId:'fx',kind:'property',target:'emitter.rate'},
    {time,boneId:'wrist',kind:'ik'},{time,boneId:bone,kind:'material',target:id},{time,kind:'wardrobe'}];
  const original=structuredClone(p);
  assert.throws(()=>move(p,refs),/已有/);assert.deepEqual(p,original);
  a.wardrobe.pop();
  const out=move(p,refs).animations[0];
  for(const k of [out.wardrobe[0],out.imageTracks[id][0],out.propertyTracks.fx['emitter.rate'][0],
    out.materials[id][0],out.ikTargets.wrist.keys[0]])assert.ok(Math.abs(k.time-25/30)<1e-12);
  assert.equal(out.events[0].time,time);
  const explicit=move(p,[...refs,{time,kind:'event',target:'step'}]).animations[0];
  assert.equal(explicit.events[0].time,explicit.wardrobe[0].time);
  p.layers[0].locked=true;assert.throws(()=>move(p,[refs[4]]),/锁定/);
});

import {comparisonScale,curveOptions} from '../dist/curve-comparison.js';
test('comparison uses shared angle scales and independent position units without changing authored data',()=>{
  const p=fixture(),a=p.animations[0],snapshot=structuredClone(p);
  const options=curveOptions(p,a,{rotation:'旋转',x:'X'});
  assert.deepEqual(options.map(c=>c.unit),['°','px']);
  const series=(unit,...values)=>({unit,points:values.map(value=>({value}))});
  const scales=comparisonScale([series('°',10,20),series('°',-20,5),series('px',0,1000)]);
  assert.equal(scales.get('°').y(0),50);
  assert.equal(scales.get('px').y(500),50);
  assert.ok(scales.get('°').y(20)<15);
  assert.deepEqual(p,snapshot);
});

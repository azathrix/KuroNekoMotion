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

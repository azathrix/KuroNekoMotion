import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {editTiming,mapTime} from '../dist/timing.js';
import {samplePose,validateProject} from '../dist/engine.js';
import {contactError} from '../dist/kinematics.js';
import {createSourceLayerProject} from '../dist/source-layers.js';

const demo=JSON.parse(fs.readFileSync(new URL('../dist/assets/layered/project.json',import.meta.url)));
const clip=(p,id='attack_combo')=>p.animations.find(a=>a.id===id);
const near=(a,b,eps=1e-8)=>assert.ok(Math.abs(a-b)<eps,`${a} not near ${b}`);
const key=(boneId,time)=>({boneId,time});
const stretch={type:'stretch',start:.26,end:.61,duration:.5};
const small=()=>{
  const p=createSourceLayerProject({src:'local.png',width:100,height:100});
  p.bones.push({id:'head',kind:'bone',name:'头',x:20,y:40,tipX:20,tipY:20,parent:'root'});
  p.animations[0].loop=false;
  p.animations[0].tracks={
    root:[0,.25,.5,.75,1].map((time,i)=>({time,x:i*10,rotation:0,y:0,easing:'linear'})),
    head:[{time:0,x:0,y:5,rotation:30,easing:'smooth'},{time:.5,x:5,y:0,rotation:-30,easing:'linear'}]
  };
  return p;
};

test('even spacing preserves cross-track beats and aborts the batch on a collision',()=>{
  const p=small(),a=p.animations[0];a.tracks.root[1].time=.15;
  const keys=[key('root',0),key('root',.15),key('root',.5),key('head',.5),key('root',1)];
  const edit=()=>editTiming(p,a.id,{type:'space',keys}).animations[0];
  const result=edit();near(result.tracks.root[1].time,1/3);near(result.tracks.head[1].time,2/3);
  assert.equal(result.tracks.root[2].time,result.tracks.head[1].time);
  a.tracks.root[3].time=2/3;assert.throws(edit,/未选中/);assert.equal(a.tracks.root[1].time,.15);
});

test('stretch only the second combo interval, preserving events, motion, support and later spacing',()=>{
  const before=structuredClone(demo);
  const next=editTiming(demo,'attack_combo',stretch), a=clip(next);
  assert.deepEqual(validateProject(next),[]);
  assert.equal(a.duration,1.91);
  assert.deepEqual(a.events.map(e=>e.time),[.26,.46,.76,.92,1.25,1.45]);
  assert.deepEqual(a.phases.filter(p=>/斩|第三击/.test(p.name)).map(p=>p.time),[.26,.76,1.25]);
  assert.deepEqual(a.contactConstraints.map(c=>[c.start,c.end]),[[0,1.91],[0,.1],[.26,.99],[1.23,1.47],[1.81,1.91]]);
  const authored=Object.keys(a.tracks).filter(id=>!a.derivedTracks.includes(id));
  for(const id of authored) assert.equal(a.tracks[id].length,clip(demo).tracks[id].length);
  for(let i=0;i<=233;i++) {
    const t=1.76*i/233, t2=mapTime(t,.26,.61,.5);
    const from=samplePose(demo,'attack_combo',t), to=samplePose(next,'attack_combo',t2);
    for(const id of authored) for(const k of ['rotation','x','y']) near(from[id][k],to[id][k]);
    for(const err of contactError(next,'attack_combo',t2)) assert.ok(err.position<.5 && err.rotation<.1);
  }
  assert.deepEqual(clip(next,'attack_02'),clip(demo,'attack_02'));
  assert.deepEqual(demo,before);
});

test('arbitrary cuts inside linear and smooth spans keep the original trajectory, including a loop seam',()=>{
  const p=small();
  const cmd={type:'stretch',start:.11,end:.41,duration:.6};
  for(const loop of [false,true]) {
    const a=clip(p,'idle');
    a.loop=loop;
    if(loop) {
      a.tracks.head[0].time=.2;
      a.tracks.head[1].easing='smooth';
      cmd.start=0;
    }
    const next=editTiming(p,'idle',cmd);
    for(let i=0;i<199;i++) {
      const t=i/199, mapped=mapTime(t,cmd.start,cmd.end,cmd.duration);
      const from=samplePose(p,'idle',t),to=samplePose(next,'idle',mapped);
      near(to.root.x,from.root.x);
      near(to.head.rotation,from.head.rotation,.051);
      near(to.head.y,from.head.y,.15);
    }
  }
});

test('multi-track move vacates selected keys atomically and retains values and easing',()=>{
  const p=small(), keys=[key('root',0),key('root',.25),key('head',0)];
  const next=editTiming(p,'idle',{type:'move',keys,delta:.125});
  const t=clip(next,'idle').tracks;
  assert.deepEqual(t.root.map(k=>k.time),[.125,.375,.5,.75,1]);
  assert.equal(t.head[0].time,.125);
  assert.equal(t.head[0].easing,'smooth');
  const cut=editTiming(p,'idle',{type:'delete',keys:[key('root',.5)]});
  const shifted=editTiming(cut,'idle',{type:'move',keys:[key('root',.75),key('root',1)],delta:-.25});
  assert.deepEqual(clip(shifted,'idle').tracks.root.map(k=>[k.time,k.x]),[[0,0],[.25,10],[.5,30],[.75,40]]);
});

test('a collision, out-of-bounds edit or stale selection aborts the entire operation',()=>{
  const p=small(), before=structuredClone(p), keys=[key('head',0),key('root',0)];
  assert.throws(()=>editTiming(p,'idle',{type:'move',keys,delta:.25}),/未选中/);
  assert.throws(()=>editTiming(p,'idle',{type:'move',keys,delta:-.1}),/超出/);
  assert.throws(()=>editTiming(p,'idle',{type:'delete',keys:[...keys,key('head',.99)]}),/重新选择/);
  assert.deepEqual(p,before);
});

test('paste replaces exact keys without merging close keys and does not alias the clipboard',()=>{
  const p=small(), precise=.822222222222;
  const keys=[{boneId:'root',time:.25,rotation:4,x:10,y:5,easing:'smooth'},
    {boneId:'head',time:precise,rotation:11},{boneId:'head',time:.82,rotation:19}];
  const next=editTiming(p,'idle',{type:'paste',keys}), tracks=clip(next,'idle').tracks;
  keys[0].rotation=42;
  assert.equal(tracks.root.length,5);
  assert.equal(tracks.root[1].rotation,4);
  assert.deepEqual(tracks.head.map(k=>k.time),[0,.5,.82,precise]);
  const refs=[key('head',precise),key('root',.25)];
  const eased=editTiming(next,'idle',{type:'ease',keys:refs,easing:'linear'});
  assert.equal(clip(eased,'idle').tracks.head.at(-1).easing,'linear');
  assert.equal(clip(eased,'idle').tracks.head.at(-2).easing,'smooth');
  const cut=editTiming(eased,'idle',{type:'delete',keys:refs});
  assert.equal(clip(cut,'idle').tracks.head.at(-1).rotation,19);
  assert.equal(clip(cut,'idle').tracks.root.length,4);
});

test('protected tracks reject direct edits and disabled contact tracks can be hand-edited',()=>{
  const p=structuredClone(demo);
  for(const type of ['move','paste','delete','ease']) {
    const cmd={type,delta:.02,easing:'linear'};
    assert.throws(()=>editTiming(p,'attack_combo',{...cmd,keys:[key('sword',0)]}),/锁定/);
    assert.throws(()=>editTiming(p,'attack_combo',{...cmd,keys:[key('thigh_r',0)]}),/接地/);
  }
  clip(p).contactConstraintsEnabled=false;
  const free=editTiming(p,'attack_combo',{type:'delete',keys:[key('thigh_r',0)]});
  assert.equal(clip(free).tracks.thigh_r.length,clip(p).tracks.thigh_r.length-1);
  p.bones.find(b=>b.id==='hand_l').locked=true;
  assert.throws(()=>editTiming(p,'attack_combo',stretch),/锁定/);
});

test('a pasted root pose rebakes active contacts and unreachable changes fail without mutating the document',()=>{
  const id='heavy_attack', before=structuredClone(demo), hit=clip(demo,id).tracks.root.find(k=>k.time===.74);
  const paste=x=>editTiming(demo,id,{type:'paste',keys:[{boneId:'root',...hit,x}]});
  const next=paste(hit.x+10);
  assert.equal(samplePose(next,id,.74).root.x,hit.x+10);
  for(const err of contactError(next,id,.74)) assert.ok(err.position<1e-5);
  assert.deepEqual(clip(next,id).tracks.hand_l,clip(demo,id).tracks.hand_l);
  assert.throws(()=>paste(hit.x+1200),/可达范围/);
  assert.deepEqual(demo,before);
});

test('invalid duration, reversed stretch, unsupported easing and non-finite pasted values are refused',()=>{
  const p=small();
  for(const duration of [0,-1,31,NaN,Infinity,.01]) {
    assert.throws(()=>editTiming(p,'idle',{type:'stretch',start:0,end:1,duration}),/时长/);
  }
  assert.throws(()=>editTiming(p,'idle',{...stretch,start:.9}),/区间/);
  assert.throws(()=>editTiming(p,'idle',{type:'ease',keys:[key('head',0)],easing:'broken'}),/插值/);
  assert.throws(()=>editTiming(p,'idle',{type:'paste',keys:[{...key('head',0),x:NaN}]}),/无效/);
});

test('single clip move uses the recording validator and preserves the live input on rejection',async()=>{
  const {moveRecordedKeys}=await import('../dist/timing.js');
  const p=small(),before=structuredClone(p),id=p.animations[0].id;
  const cmd={type:'move',keys:[key('head',.5)],delta:.1};
  const controller={historySnapshot:()=>before,prepareRecording(next,clipId){
    assert.equal(clipId,id);assert.deepEqual(validateProject(next),[]);return true;
  }};
  assert.deepEqual(moveRecordedKeys(p,id,cmd,controller),editTiming(p,id,cmd));
  assert.equal(moveRecordedKeys(p,id,cmd,null),null);
  assert.throws(()=>moveRecordedKeys(p,id,{...cmd,delta:-.5},controller));
  assert.deepEqual(p,before);
});

test('unrelated sparse pose edits preserve contact keys, moving a hip still triggers the bake',async()=>{
  const {requiresContactBake}=await import('../dist/timing.js');
  const p=small(),a=p.animations[0];a.contactConstraints=[{bone:'head'}];
  const needs=(boneId,field)=>requiresContactBake(p,a,[{type:'set_key',boneId,animationId:a.id,key:{channels:[field]}}]);
  assert(!needs('arm','rotation'));assert(!needs('root','opacity'));assert(needs('root','x'));
});

test('coincident sparse tracks resolve moves by channel and reject occupied destinations',()=>{
  const p=small(),a=p.animations[0];
  a.tracks.root=[{time:0,x:7,channels:['x']},{time:0,y:18,channels:['y']},{time:1,x:33,y:35,channels:['x','y']}];
  const move=(time,delta)=>editTiming(p,a.id,{type:'move',keys:[{boneId:'root',field:'x',time}],delta});
  const track=move(0,.1).animations[0].tracks.root;
  assert.equal(track[0].y,18);assert.equal(track[1].x,7);
  assert.throws(()=>move(1,-1),/已有/);
});

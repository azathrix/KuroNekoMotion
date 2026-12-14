import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {newAsset,addNode} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene} from '../dist/scene-model.js';
import {getBoneWorld,sampleEffects,samplePose,validateProject} from '../dist/engine.js';
import {createEffectPlayback} from '../dist/fx.js';
import {addClipTrackSegment,createClipPlaybackRuntime} from '../dist/clip-track.js';
import {createPreviewPlayback} from '../dist/playback.js';
import {inspectClips} from '../dist/playback-monitor.js';
import {paintScene} from '../dist/scene-check.js';
import {createToolSessionStore} from '../dist/tool-session-store.js';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} differs from ${b}`);
const marker=(time,name='hit')=>({time,name});
const clip=(id,events=[],duration=1)=>({id,name:id,duration,loop:false,tracks:{},events});
const keys=(a,b)=>[a,b].map((x,time)=>({time,x,y:0,rotation:0,easing:'linear'}));
function scene(name='action'){
  const p=newAsset('effect',name,512,512,'',{rootKind:'group'});
  p.animations=[clip(name)];
  return p;
}
function effect(){
  const p=scene('pulse'),a=p.animations[0];
  addNode(p,'anchor','root','Socket','socket',256,256);
  const emitter=addNode(p,'emitter','socket','Glow','glow',256,256);
  Object.assign(emitter.emitter,{life:.5,burst:1,rate:10,radius:0,speed:20,speedRandom:0,direction:0,spread:0,gravityX:0,gravityY:0});
  const trail=addNode(p,'trail','socket','Path','path',256,256);
  Object.assign(trail.trail,{life:.3,samples:7});
  a.tracks.socket=keys(0,100);
  a.effects={glow:[{start:0,end:.9}],path:[{start:0,end:.9}]};
  a.events=[marker(0,'start'),marker(.15),marker(.3),marker(.5,'done')];
  return p;
}
function link(parent,source,mode,options={}){
  if(!parent.sceneLibrary?.[source.name])addSceneResource(parent,source,{id:source.name});
  const id=instantiateScene(parent,source.name,{parent:'root',clipId:parent.animations[0].id,useClipTrack:true,
    clipTrack:{sourceClip:source.animations[0].id,mode,start:0,duration:1,...options}});
  return {id,...parent.bones.find(n=>n.id===id).sceneInstance.cache};
}

test('monitor reads two independent paths and clocks without advancing or emitting',()=>{
  const p=scene(),child=effect(),a=link(p,child,'sync',{offset:.1}),b=link(p,child,'independent');
  const emitted=[],player=createPreviewPlayback({onEvent:e=>emitted.push(e)});
  player.sync(p,p.animations[0],0);player.advance(.2,{speed:2});
  const before=structuredClone(emitted),read=()=>inspectClips(p,p.animations[0],.4,player.renderOptions.clipRuntime);
  const rows=read();near(rows.find(r=>r.id===a.id).time,.5);near(rows.find(r=>r.id===b.id).time,.2);
  assert.deepEqual(rows,read());assert.deepEqual(emitted,before);
  assert.equal(new Set(emitted.filter(e=>e.name==='hit').map(e=>e.path[0].instanceId)).size,2);
  player.seek(p,p.animations[0],.6);assert.deepEqual(emitted,before);
});
test('interrupt from inside the first hit cancels queued markers, replay starts a new run, and seeking is silent',()=>{
  const p=effect(),a=p.animations[0],b=clip('recover',[marker(.1,'ready')]);p.animations.push(b);
  const original=structuredClone(p),events=[];
  const player=createPreviewPlayback({ownerId:'hero',onEvent:event=>{
    events.push(event);
    if(events.length===2)player.switchTo(b,{mode:'crossfade',duration:.25});
  }});
  player.sync(p,a,0);player.advance(.6);
  near(player.time,0);player.advance(.25);
  assert.deepEqual(events.map(e=>e.name),['start','hit','ready']);
  player.switchTo(a);player.advance(.15);player.advance(0);player.advance(.35);
  assert.deepEqual(events.slice(3).map(e=>e.name),['start','hit','hit','done']);
  assert.notEqual(events[1].run,events[4].run);
  assert.ok(events.every(e=>e.ownerId==='hero'));
  const frames=[];
  for(const t of [.15,.75,.15]){
    player.seek(p,a,t);frames.push(sampleEffects(p,a,t,player.renderOptions));
  }
  assert.deepEqual(frames[0],frames[2]);assert.equal(events.length,7);
  player.advance(.15);assert.deepEqual(events.slice(7).map(e=>e.time),[.3]);
  assert.deepEqual(p,original);
});

test('an exact end and next zero are distinct occurrences, including multiple wraps in a single frame',()=>{
  const p=scene(),a=p.animations[0];a.events=[marker(0,'zero'),marker(.25),marker(.25,'skill'),marker(1,'end')];
  const r=createClipPlaybackRuntime();
  const events=r.step(p,a,0,.25,2.25,{distance:2.25});
  assert.deepEqual(events.map(e=>e.name),['zero','hit','skill','end','zero','hit','skill','end','zero','hit','skill']);
  assert.equal(new Set(events.map(e=>`${e.cycle}/${e.index}`)).size,11);
  assert.deepEqual(r.step(p,a,0,.25,.25),[]);
  assert.deepEqual(r.step(p,a,.25,.25,0),[]);
  r.seek();assert.deepEqual(r.step(p,a,.25,.5,.25),[]);
});

test('decimal frame steps finish on the exact boundary, and stationary frames do not dispatch the start marker',()=>{
  const p=scene(),a=p.animations[0],events=[];
  a.events=[marker(0,'start'),marker(1,'end')];
  const player=createPreviewPlayback({onEvent:e=>events.push([e.name,e.cycle])});
  player.sync(p,a,0);player.advance(0);player.advance(1,{speed:0});
  assert.deepEqual(events,[]);
  for(let i=0;i<10;i++)player.advance(.1,{loop:true});
  assert.equal(player.time,0);
  assert.deepEqual(events,[['start',0],['end',0],['start',1]]);
  for(let i=0;i<10;i++)player.advance(.1);
  assert.equal(player.time,1);
  assert.deepEqual(events.slice(3),[['end',1]]);
  events.length=0;
  a.events=[marker(.25,'in'),marker(.55,'out')];
  for(let i=0;i<3;i++)player.advance(.1,{range:{start:.25,end:.55}});
  assert.equal(player.time,.25);
  assert.deepEqual(events,[['in',0],['out',0],['in',1]]);
});

test('an interrupt at a wrapping endpoint invalidates the previous tick even when both cursors are zero',()=>{
  const p=scene(),a=p.animations[0],b=clip('restart',[marker(0,'ready')]),events=[];
  a.events=[marker(0,'start'),marker(1,'end')];p.animations.push(b);
  const player=createPreviewPlayback({onEvent:event=>{
    events.push(event.name);
    if(event.name==='end')player.switchTo(b);
  }});
  player.sync(p,a,0);
  assert.ok(player.advance(1,{loop:true}).interrupted);
  assert.equal(player.time,0);player.advance(.05);
  assert.deepEqual(events,['start','end','ready']);
});

test('an interrupted emitter retains only existing births and the old path fades in place',()=>{
  const p=effect(),fx=createEffectPlayback(),options={effectPlayback:fx};
  const before=sampleEffects(p,'pulse',.21,options),last=before.ribbons[0].points.at(-1);
  assert.equal(before.particles.length,4);
  fx.stop();fx.advance(.1);
  const after=sampleEffects(p,'pulse',.85,options),head=after.ribbons[0].points.at(-1);
  assert.equal(after.particles.length,4);assert.ok(after.particles.every(x=>x.age>=.1));
  near(after.particles.find(x=>x.id.endsWith('burst:0')).x,256+20*.31);
  near(head.x,last.x);assert.ok(head.color[3]<last.color[3]);
  assert.ok(after.bounds.maxX>=head.x);
  fx.advance(.21);assert.equal(sampleEffects(p,'pulse',.5,options).ribbons.length,0);
  fx.advance(.2);assert.equal(fx.draining,false);assert.equal(sampleEffects(p,'pulse',.7,options).particles.length,0);
  fx.clear();assert.equal(sampleEffects(p,'pulse',0,options).particles.length,2);
  fx.stop();fx.clear();assert.equal(fx.draining,false);
});

test('blended history drives the rendered socket, old trails stay detached, and another interruption captures the visible pose',()=>{
  const p=effect(),a=p.animations[0],b=structuredClone(a);
  b.id=b.name='return';b.tracks.socket=keys(120,150);p.animations.push(b);
  const player=createPreviewPlayback(),ctx=createCanvas(1920,1080).getContext('2d');
  const draw=anim=>paintScene(ctx,p,{}, {animationId:anim.id,playback:player,time:player.time,x:960,y:540,zoom:100,anchor:{originX:256,originY:256,baseScale:1}});
  player.sync(p,a,0);player.advance(.2);const old=draw(a).effects.ribbons[0];
  player.switchTo(b,{duration:.4,mode:'crossfade'});player.advance(.2);
  const result=draw(b),live=result.effects.ribbons.find(r=>r.id===old.id);
  assert.equal(result.ribbonsDrawn,2);
  const frozen=result.effects.ribbons.find(r=>r!==live);
  near(frozen.points.at(-1).x,old.points.at(-1).x);
  const expectedX=256+(20+126)/2;
  near(live.points.at(-1).x,expectedX);
  near(live.points[3].x,256+20+(123-20)*.15625);
  near(result.effects.particles.find(x=>x.id==='glow:0:rate:1').x,live.points[3].x+2);
  player.switchTo(a,{duration:.2,mode:'inertial'});
  near(getBoneWorld(p,player.plan().blendedPose,'socket').x,expectedX);
  player.advance(.26);
  const final=draw(a).effects.ribbons.find(r=>r.id===old.id);
  near(final.points[0].x,expectedX);near(final.points.at(-1).x,282);
  player.seek(p,a,.26);assert.deepEqual(draw(a).effects,sampleEffects(p,a,.26));
});

test('two nested instances sharing a source use separate clocks for poses, births, paths and event ownership',()=>{
  const leaf=effect(),mid=scene('middle'),top=scene('parent');
  const nested=link(mid,leaf,'independent',{start:.05});
  const early=link(top,mid,'sync'),late=link(top,mid,'sync',{start:.05});
  assert.deepEqual(validateProject(top),[]);
  const before=structuredClone(top),events=[];
  const player=createPreviewPlayback({onEvent:e=>events.push(e)});
  player.sync(top,top.animations[0],0);player.advance(.3,{speed:.5});
  const pose=samplePose(top,'parent',player.time,player.renderOptions);
  const node=(instance,id)=>instance.nodeMap[nested.nodeMap[id]];
  near(pose[node(early,'socket')].x,20);near(pose[node(late,'socket')].x,10);
  const frame=sampleEffects(top,'parent',player.time,player.renderOptions);
  for(const [instance,count] of [[early,4],[late,3]]){
    const particles=frame.particles.filter(p=>p.node===node(instance,'glow'));
    assert.equal(particles.length,count);
    const path=frame.ribbons.find(r=>r.node===node(instance,'path'));
    near(path.points.at(-1).x,getBoneWorld(top,pose,node(instance,'path')).x);
    near(path.points[0].x,256);
  }
  assert.deepEqual(events.map(e=>[...e.path.map(p=>p.instanceId),e.name]),[
    [early.id,nested.id,'start'],[late.id,nested.id,'start'],[early.id,nested.id,'hit']]);
  player.advance(.06,{speed:1.5});
  const now=sampleEffects(top,'parent',player.time,player.renderOptions);
  near(now.particles.find(p=>p.id===`${node(early,'glow')}:0:rate:1`).x,256+10+20*.16);
  assert.equal(events.at(-1).path[0].instanceId,late.id);
  player.seek(top,top.animations[0],.15);
  assert.deepEqual(sampleEffects(top,'parent',.15,player.renderOptions),sampleEffects(top,'parent',.15));
  assert.deepEqual(top,before);
});

test('independent completion cannot restart via the slower parent and hold freezes pose only',()=>{
  for(const stopMode of ['hide','hold']){
    const p=scene(),inst=link(p,effect(),'independent',{start:.05,duration:.2,stopMode});
    const player=createPreviewPlayback();player.sync(p,p.animations[0],0);
    player.advance(.25,{speed:.4});
    const draw=()=>sampleEffects(p,'action',player.time,player.renderOptions);
    const live=draw();assert.ok(live.particles.length);
    player.advance(.1,{speed:.4});
    const pose=samplePose(p,'action',player.time,player.renderOptions);
    near(pose[inst.placementId].opacity,stopMode==='hold'?1:0);
    const stopped=draw();assert.ok(stopped.particles.length);
    assert.ok(stopped.particles.every(p=>p.id.startsWith('tail')));
    player.advance(.6,{speed:.1});assert.equal(draw().particles.length,0);
    player.switchTo(p.animations[0]);player.advance(.11);
    assert.equal(draw().particles.length,2);
  }
});

test('a fixed outer binding traverses inner Clip tracks without doubling cached effects or changing authored bindings',()=>{
  const top=scene('room'),mid=effect(),leaf=effect();
  leaf.name='nested';
  link(mid,leaf,'independent',{start:.05});
  const resource=addSceneResource(top,mid,{id:'pulse'});
  const instance=instantiateScene(top,resource,{parent:'root',clipId:'room',at:.1});
  assert.deepEqual(validateProject(top),[]);
  const before=structuredClone(top),events=[];
  const player=createPreviewPlayback({onEvent:e=>events.push(e)});
  player.sync(top,top.animations[0],0);player.advance(.5,{speed:.5});
  const fx=sampleEffects(top,'room',player.time,player.renderOptions);
  assert.equal(fx.particles.length,3+4);
  assert.equal(fx.ribbons.length,2);
  assert.deepEqual(events.map(e=>[e.name,e.path.length]),[['start',1],['start',2],['hit',2],['hit',1]]);
  assert.ok(events.every(e=>e.path[0].instanceId===instance));
  assert.equal(top.animations[0].clipTracks,undefined);
  assert.deepEqual(top,before);
});

test('finite repetitions honor offset and speed without firing a new cycle on a held endpoint',()=>{
  const p=scene(),child=effect();
  child.animations[0].events=[marker(0,'zero'),marker(.5,'middle'),marker(1,'end')];
  const inst=link(p,child,'sync',{start:.1,duration:.8,offset:.5,loop:true,repetitions:1,speed:2,stopMode:'hold'});
  const player=createClipPlaybackRuntime();
  const events=player.step(p,p.animations[0],0,.7,.7);
  assert.deepEqual(events.map(e=>e.name),['middle','end','zero','middle']);
  assert.deepEqual(player.step(p,p.animations[0],.7,.99,.29),[]);
  near(samplePose(p,'action',.99)[inst.nodeMap.socket].x,50);
});

test('a second block at a loop boundary owns that start, regardless of frame size',()=>{
  const top=scene(),child=scene('flash');
  child.animations=[clip('flash',[marker(0,'begin'),marker(.12)],.25)];
  const instance=link(top,child,'independent',{loop:true,duration:.9});
  addClipTrackSegment(top,'action',instance.id,{sourceClip:'flash',mode:'sync',start:.5,duration:.25});
  function play(frames){
    const player=createClipPlaybackRuntime(),all=[];
    let time=0;
    for(const end of frames){
      all.push(...player.step(top,top.animations[0],time,end,end-time));time=end;
    }
    return all.map(e=>[e.name,e.path[0].segmentId,e.path[0].cycle]);
  }
  const expected=[['begin','clip_1',0],['hit','clip_1',0],['begin','clip_1',1],['hit','clip_1',1],['begin','clip_2',0],['hit','clip_2',0]];
  assert.deepEqual(play([.98]),expected);
  assert.deepEqual(play([0,.12,.23,.25,.5,.62,.75,.98]),expected);
});

test('each document owns transition preview settings and discarding a session clears them',()=>{
  const store=createToolSessionStore(),one=store.getSession('one','transition');
  one.toClipId='pulse';one.previewActive=true;
  assert.equal(store.getSession('two','transition').previewActive,false);
  assert.equal(store.getSession('one','transition').toClipId,'pulse');
  store.deleteDocument('one');assert.equal(store.getSession('one','transition').previewActive,false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {sampleEffects,samplePose,renderCharacter,validateProject,applyEdit,exportRuntime} from '../dist/engine.js';
import {emitterDefaults,trailDefaults,createEffectPlayback} from '../dist/fx.js';
import {setNodeHidden} from '../dist/scene-guards.js';
import {presetFixture} from './helpers/preset-fixture.mjs';

const require=createRequire(import.meta.url);
let graphics;
try{graphics=require('@napi-rs/canvas');}
catch(e){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw e;graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}
const near=(a,b,t=1e-7)=>assert.ok(Math.abs(a-b)<t,`${a} ~= ${b}`);
const n=(id,kind,parent,x=0,y=0)=>({id,kind,parent,x,y,tipX:x+10,tipY:y});
function fixture(){
  return presetFixture({format:'atelier-motion',version:2,renderMode:'layers',canvas:{width:64,height:64},
    textures:{normal:{src:'unused.png',width:1,height:1}},appearances:{normal:{texture:'normal'}},appearance:'normal',
    bones:[n('root','group',null),{...n('fx','emitter','root'),emitter:{...emitterDefaults,rate:2,burst:0,life:2,speed:10,speedRandom:0,direction:0,spread:0,gravityX:0,gravityY:0,radius:0,size:8,endSize:8,opacity:1,color:'#ffffff',endColor:'#ffffff'}}],
    layers:[{id:'carrier',bone:'root',visible:false,z:-10,texture:'normal',x:0,y:0,width:64,height:64,rect:{x:0,y:0,width:1,height:1}}],
    animations:[{id:'idle',duration:4,loop:false,tracks:{root:[{time:0,x:0},{time:4,x:80}]},effects:{fx:[{start:0,end:4}]}}]},'effect');
}
function trailFixture(){
  const p=fixture();p.bones[1]={...n('fx','trail','root',0,32),trail:{...trailDefaults,life:1,width:12,samples:24}};
  p.animations[0].tracks.root=[{time:0,x:0},{time:4,x:800}];
  p.animations[0].effects.fx=[{start:0,end:.5},{start:1,end:1.5}];
  return p;
}

test('ribbon UV follows path distance and keeps scrolling after interruption',()=>{
  const p=trailFixture(),cfg=p.bones[1].trail,clock=createEffectPlayback();
  Object.assign(cfg,{texture:'normal',scroll:-.5,tileLength:25});
  const result=sampleEffects(p,'idle',.5,{effectPlayback:clock}),r=result.ribbons[0];
  near(r.points[0].u,-.25);near(r.points.at(-1).u,3.75);assert.deepEqual(validateProject(p),[]);
  const tile=graphics.createCanvas(2,2),g=tile.getContext('2d');g.fillStyle='lime';g.fillRect(0,0,2,2);
  const ctx=graphics.createCanvas(128,64).getContext('2d');
  renderCharacter(ctx,p,{},null,{fxFrame:result,textureImages:{normal:tile}});
  assert.ok(ctx.getImageData(80,32,1,1).data[1]>200);
  clock.interrupt();clock.advance(.1);near(sampleEffects(p,'idle',0,{effectPlayback:clock}).ribbons[0].points[0].u,-.3);
});

test('particle atlases sample distinct cells, age curves and spin through sustained playback',()=>{
  const p=fixture(),c=p.bones[1].emitter;
  Object.assign(c,{texture:'normal',columns:2,spin:90,alphaCurve:[0,1,0],sizeCurve:[0,.2,1],endSize:18,rate:0,burst:1});
  const q=sampleEffects(p,'idle',1).particles[0];near(q.size,10);near(q.b,1);assert.equal(q.frame,1);near(q.color[3],1);
  const atlas=graphics.createCanvas(2,1),g=atlas.getContext('2d');g.fillStyle='red';g.fillRect(0,0,1,1);g.fillStyle='blue';g.fillRect(1,0,1,1);
  const ctx=graphics.createCanvas(64,64).getContext('2d');ctx.translate(15,24);
  renderCharacter(ctx,p,samplePose(p,'idle',1),null,{animationId:'idle',time:1,textureImages:{normal:atlas}});
  assert.ok(ctx.getImageData(25,24,1,1).data[2]>200);assert.deepEqual(validateProject(p),[]);
  c.columns=1.5;assert.ok(validateProject(p).length);c.columns=2;c.texture='missing';assert.ok(validateProject(p).length);
});

test('hiding a parent skips effect evaluation, discards tails and mutes runtime schedules',()=>{
  for(const p of [fixture(),trailFixture()]){
    const effectPlayback=createEffectPlayback(),sample=()=>sampleEffects(p,'idle',.25,{effectPlayback});
    assert.ok(sample().bounds);effectPlayback.interrupt();
    const before=structuredClone(p);
    setNodeHidden(p,'root',true);
    const frame=sampleEffects(p,'idle',.25,{effectPlayback,effectPoseAt:()=>assert.fail('hidden emitter sampled')});
    assert.equal(frame.bounds,null);assert.equal(effectPlayback.draining,false);
    const runtime=exportRuntime(p);
    assert.equal(runtime.bones[1].hidden,true);assert.equal(runtime.animations[0].effects.fx,undefined);
    setNodeHidden(p,'root',false);assert.deepEqual(p,before);assert.ok(sample().bounds);
  }
});

test('stateless particles reproduce after arbitrary seek order and loop replay',()=>{
  const p=fixture();p.bones[1].emitter={...emitterDefaults,rate:60,burst:17,life:1.7};
  p.animations[0].loop=true;
  const before=structuredClone(p),expected=sampleEffects(p,'idle',1.25);
  for(const time of [3.9,.1,2,0,1.25,30,1.1])sampleEffects(p,'idle',time);
  assert.deepEqual(sampleEffects(p,'idle',1.25),expected);
  assert.deepEqual(sampleEffects(p,'idle',9.25),expected);
  assert.deepEqual(p,before,'sampling must not mutate source or store hidden simulation history');
  assert.equal(expected.truncated,false);assert.ok(expected.particles.length>70);
});

test('exact loop boundaries retain bursts and the first continuous birth',()=>{
  const p=fixture(),a=p.animations[0];a.duration=1.8;a.loop=true;a.tracks={};
  p.bones[1].emitter={...emitterDefaults,rate:30,burst:7};a.effects.fx=[{start:.3,end:.6}];
  assert.equal(sampleEffects(p,'idle',.3).particles.length,8,'normalizing a positive time must not round .3 below its gate');
  assert.equal(sampleEffects(p,'idle',.3-1e-7).particles.length,0);
});

test('decimal schedule translation preserves exact births, deaths and cutoffs without a microsecond-early trigger',()=>{
  for(const offset of [.1,.17,.5,1.2])for(const rate of [12,30,60,240]){
    const p=fixture(),a=p.animations[0];a.tracks={};
    Object.assign(p.bones[1].emitter,{rate,burst:3,life:.35});
    a.effects.fx=[{start:.2,end:.7,cutoff:1.1}];
    const shifted=structuredClone(p);shifted.animations[0].effects.fx=[{start:.2+offset,end:.7+offset,cutoff:1.1+offset}];
    const times=[.2,.2+1/rate,.2+2/rate,.2+.35,.2+1/rate+.35,.7,1.1];
    for(const t of times)for(const delta of [-1e-6,0,1e-6]){
      const direct=sampleEffects(p,'idle',t+delta).particles,copy=sampleEffects(shifted,'idle',t+delta+offset).particles;
      assert.deepEqual(copy.map(q=>q.id),direct.map(q=>q.id),`rate=${rate} offset=${offset} time=${t} delta=${delta}`);
      for(let i=0;i<direct.length;i++){near(copy[i].x,direct[i].x,1e-6);near(copy[i].color[3],direct[i].color[3],1e-6);}
    }
    assert.equal(sampleEffects(p,'idle',.2-1e-6).particles.length,0);
    assert.equal(sampleEffects(p,'idle',.2).particles.length,4);
  }
});

test('asset-space emission retains the birth transform while local emission follows the current pose',()=>{
  const p=fixture();assert.deepEqual(validateProject(p),[]);
  let f=sampleEffects(p,'idle',1);assert.equal(f.particles.length,3);
  assert.deepEqual(f.particles.map(q=>q.x),[10,15,20]);
  p.bones[1].emitter.space='local';f=sampleEffects(p,'idle',1);
  assert.deepEqual(f.particles.map(q=>q.x),[30,25,20]);
  p.animations[0].tracks.root=[{time:0,rotation:90,sx:2,sy:.5}];
  p.bones[1].emitter.gravityX=4;
  f=sampleEffects(p,'idle',1);
  near(f.particles[0].x,0);near(f.particles[0].y,24);
  near(f.particles[0].a,0);near(f.particles[0].b,2);near(f.particles[0].c,-.5);
  assert.ok(f.bounds.maxY>=32-1e-7,'particle extent includes transformed nonuniform size');
});

test('emission end, finite lifetime, cutoff and repeated windows have distinct behavior',()=>{
  const p=fixture(),a=p.animations[0];a.tracks={};
  p.bones[1].emitter={...p.bones[1].emitter,burst:2,rate:2,life:1};
  a.effects.fx=[{start:0,end:.5,cutoff:1},{start:2,end:2.5,cutoff:3}];
  assert.equal(sampleEffects(p,'idle',-.1).particles.length,3);
  assert.equal(sampleEffects(p,'idle',.5).particles.length,3,'end is exclusive, old particles remain');
  assert.equal(sampleEffects(p,'idle',1).particles.length,0,'cutoff hides old window');
  assert.equal(sampleEffects(p,'idle',1.9).particles.length,0);
  const first=sampleEffects(p,'idle',.25).particles,second=sampleEffects(p,'idle',2.25).particles;
  assert.deepEqual(first.map(({id,...q})=>q),second.map(({id,...q})=>q),'window copies restart the seeded stream');
  a.effects.fx=[{start:.4,end:.4}];
  assert.equal(sampleEffects(p,'idle',.4).particles.length,2,'zero-length windows still allow bursts');
  assert.equal(sampleEffects(p,'idle',4).particles.length,0,'exact clip end is transparent');
});

test('parent opacity multiplies each live effect once and color/size/alpha evolve by age',()=>{
  const p=fixture();p.animations[0].tracks={root:[{time:0,opacity:.5}],fx:[{time:0,opacity:.8}]};
  Object.assign(p.bones[1].emitter,{rate:0,burst:1,life:2,size:20,endSize:0,color:'#ff0000',endColor:'#0000ff',opacity:.5});
  const f=sampleEffects(p,'idle',1),q=f.particles[0];
  near(q.size,10);assert.deepEqual(q.color.slice(0,3),[.5,0,.5]);near(q.color[3],.05);
  p.animations[0].tracks.root[0].opacity=0;
  const hidden=sampleEffects(p,'idle',1);assert.equal(hidden.particles.length,0);assert.equal(hidden.bounds,null);
});

test('separate trail windows create separate fading ribbons without bridges across a pause',()=>{
  const p=trailFixture(),f=sampleEffects(p,'idle',1.2);
  assert.equal(f.ribbons.length,2);assert.equal(f.particles.length,0);
  const [a,b]=f.ribbons;
  near(a.points[0].x,40);near(a.points.at(-1).x,100);
  near(b.points[0].x,200);near(b.points.at(-1).x,240);
  assert.ok(a.points.at(-1).color[3]<b.points.at(-1).color[3]);
  assert.ok(a.quads.every(q=>q.points.every(p=>p.x<=100)));
  assert.ok(b.quads.every(q=>q.points.every(p=>p.x>=200)));
  const canvas=graphics.createCanvas(300,64),g=canvas.getContext('2d');
  renderCharacter(g,p,samplePose(p,'idle',1.2),null,{fxFrame:f});
  assert.ok(g.getImageData(220,32,1,1).data[3]>0,'a moving tip paints an actual ribbon');
  assert.equal(g.getImageData(150,32,1,1).data[3],0,'the gap remains transparent');
});

test('stationary trails are empty, reversal stays finite, and tip offset follows the hierarchy',()=>{
  const p=trailFixture(),a=p.animations[0];a.effects.fx=[{start:0,end:4}];a.tracks={};
  assert.equal(sampleEffects(p,'idle',1).ribbons.length,0);
  a.tracks.root=[{time:0,x:0},{time:.5,x:100},{time:1,x:0},{time:4,x:0}];
  Object.assign(p.bones[1].trail,{samples:3,point:'tip',offsetX:5,offsetY:4,life:1});
  const f=sampleEffects(p,'idle',1);
  assert.equal(f.ribbons.length,1);near(f.ribbons[0].points[0].x,15);near(f.ribbons[0].points[0].y,36);
  for(const q of f.ribbons[0].quads)for(const point of q.points)assert.ok(Number.isFinite(point.x)&&Number.isFinite(point.y));
  Object.assign(a.tracks.root[0],{sx:4,sy:1});Object.assign(a.tracks.root[1],{sx:4,sy:1});
  const scaled=sampleEffects(p,'idle',.5).ribbons[0];near(scaled.points.at(-1).width,24);
});

test('live budgets remain deterministic under overlapping burst windows and many emitters',()=>{
  const p=fixture(),a=p.animations[0];a.tracks={};
  p.bones[1].emitter={...emitterDefaults,rate:240,burst:512,life:10};
  a.effects.fx=[{start:0,end:4},{start:.1,end:4}];
  const solo=sampleEffects(p,'idle',1);assert.equal(solo.particles.length,512);assert.equal(solo.truncated,true);
  for(let i=1;i<10;i++){
    p.bones.push({...structuredClone(p.bones[1]),id:'fx'+i});a.effects['fx'+i]=[{start:0,end:4}];
  }
  const many=sampleEffects(p,'idle',1);assert.equal(many.particles.length,4096);assert.equal(many.truncated,true);
  assert.deepEqual(sampleEffects(p,'idle',1),many);
});

test('invisible births and stationary ribbons still consume sampling budgets',()=>{
  const p=fixture(),a=p.animations[0];a.tracks={};
  Object.assign(p.bones[1].emitter,{rate:0,burst:512,size:0,endSize:20});
  a.effects.fx=[{start:0,end:0},{start:0,end:0}];
  let f=sampleEffects(p,'idle',0);assert.equal(f.particles.length,0);assert.equal(f.truncated,true);
  p.bones[1]={...n('fx','trail','root'),trail:{...trailDefaults,samples:64}};
  a.effects.fx=Array.from({length:5},()=>({start:0,end:4}));
  f=sampleEffects(p,'idle',1);assert.equal(f.ribbons.length,0);assert.equal(f.truncated,true);
});

test('Canvas effects honor layer z, explicit sampled frames, bind-mode suppression and combined bounds',()=>{
  const p=fixture(),a=p.animations[0],g=graphics.createCanvas(64,64).getContext('2d'),texture=graphics.createCanvas(1,1);
  texture.getContext('2d').fillStyle='#ff0000';texture.getContext('2d').fillRect(0,0,1,1);
  a.tracks={};p.layers[0].visible=true;p.layers[0].z=1;
  p.bones[1].x=p.bones[1].y=32;
  Object.assign(p.bones[1].emitter,{rate:0,burst:1,speed:0,size:20,endSize:20,color:'#0000ff',shape:'circle',blend:'normal',z:2});
  const options={textureImages:{normal:texture}};
  const paint=opts=>{g.clearRect(0,0,64,64);return renderCharacter(g,p,{},null,{...options,...opts});};
  paint({});assert.deepEqual([...g.getImageData(32,32,1,1).data],[255,0,0,255]);
  let f=sampleEffects(p,'idle',0),result=paint({fxFrame:f});
  assert.equal(result.particlesDrawn,1);assert.deepEqual([...g.getImageData(32,32,1,1).data],[0,0,255,255]);
  paint({fxFrame:f,effects:false});assert.deepEqual([...g.getImageData(32,32,1,1).data],[255,0,0,255]);
  p.bones[1].emitter.z=0;paint({animationId:'idle',time:0});assert.deepEqual([...g.getImageData(32,32,1,1).data],[255,0,0,255]);
  p.layers[0].visible=false;p.bones[1].x=90;
  result=paint({animationId:'idle',time:0});near(result.bounds.maxX,100);assert.equal(result.ready,true);
});

test('effect edits validate atomically, respect locks, retime windows and survive runtime export',()=>{
  const p=fixture(),before=structuredClone(p),base={boneId:'fx',animationId:'idle'};
  const changed=applyEdit(p,{type:'batch',edits:[{...base,type:'set_emitter',values:{seed:927,rate:0,burst:30}},{...base,type:'set_effect_window',windows:[{start:.5,end:.5,cutoff:2}]}]});
  assert.equal(changed.bones[1].emitter.burst,30);assert.deepEqual(p,before);
  const stretched=applyEdit(changed,{type:'set_duration',animationId:'idle',duration:8});
  assert.deepEqual(stretched.animations[0].effects.fx,[{start:1,end:1,cutoff:4}]);
  const runtime=exportRuntime(stretched);assert.deepEqual(runtime.bones[1].emitter,stretched.bones[1].emitter);
  assert.deepEqual(runtime.animations[0].effects,stretched.animations[0].effects);
  assert.throws(()=>applyEdit(p,{...base,type:'set_emitter',values:{space:'invalid'}}),/Invalid emitter space/);
  assert.throws(()=>applyEdit(p,{...base,type:'set_emitter',values:{remoteCode:'bad'}}),/Invalid emitter patch/);
  assert.throws(()=>applyEdit(p,{...base,type:'set_trail',values:{width:10}}),/Expected trail/);
  assert.throws(()=>applyEdit(p,{...base,type:'set_effect_window',windows:[{start:2,end:1}]}),/Invalid effect window/);
  p.bones[1].locked=true;
  assert.throws(()=>applyEdit(p,{...base,type:'set_emitter',values:{rate:4}}),/locked/);
  assert.throws(()=>applyEdit(p,{...base,type:'set_effect_window',windows:[]}),/locked/);
});

test('malformed effect configuration and schedules fail without throwing during validation',()=>{
  for(const change of [
    p=>p.bones[1].emitter=null,
    p=>p.bones[1].emitter.life=NaN,
    p=>p.bones[1].emitter.seed=1.5,
    p=>p.bones[1].emitter.color='red',
    p=>p.animations[0].effects.fx={},
    p=>p.animations[0].effects.fx=[null],
    p=>p.animations[0].effects.fx=[{start:0,end:1,cutoff:.5}],
    p=>p.animations[0].effects.fx=[{start:0,end:1,cutoff:null}],
    p=>p.animations[0].effects.fx=[{start:2,end:3},{start:0,end:1}],
    p=>p.animations[0].effects.root=[{start:0,end:1}],
    p=>p.animations[0].effects.fx=Array.from({length:513},()=>({start:0,end:1}))
  ]){
    const p=fixture();change(p);assert.ok(validateProject(p).length>0);
  }
});

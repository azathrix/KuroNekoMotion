import test from 'node:test';
import assert from 'node:assert/strict';
import {propertyRegistry,listNodeProperties,getPropertyDescriptor,readPropertyValue} from '../dist/property-registry.js';
import {getPropertyTrack,upsertPropertyKey,removePropertyKey,movePropertyKey,listPropertyTracks,sampleProperty,
  createPropertySampler,validatePropertyAnimations,propertyAnimationLimits} from '../dist/property-animation.js';
import {evaluateEasing} from '../dist/easing.js';
import {emitterDefaults,trailDefaults,effectLimits} from '../dist/fx.js';
import {sampleEffects,validateProject,applyEdit} from '../dist/engine.js';

const near=(actual,expected,tolerance=1e-8)=>assert.ok(Math.abs(actual-expected)<tolerance,`${actual} ~= ${expected}`);
function fixture(){
  return{format:'atelier-motion',version:2,renderMode:'layers',id:'property-fixture',canvas:{width:64,height:64},textures:{},layers:[],
    appearances:{normal:{name:'默认'}},appearance:'normal',bones:[
      {id:'root',kind:'group',parent:null,preset:{type:'effect'},x:0,y:0,tipX:0,tipY:1},
      {id:'fx',kind:'emitter',parent:'root',x:0,y:0,tipX:0,tipY:1,emitter:{...emitterDefaults,rate:2,burst:0,life:4,speed:10,speedRandom:0,direction:0,spread:0,gravityX:0,gravityY:0,radius:0,size:8,endSize:8,opacity:1,color:'#ffffff',endColor:'#ffffff'}}
    ],animations:[{id:'idle',name:'Idle',duration:4,loop:false,tracks:{},events:[],effects:{fx:[{start:0,end:4}]}}]};
}
const animation=project=>project.animations[0];
function track(project,id,keys){animation(project).propertyTracks??={};animation(project).propertyTracks.fx??={};animation(project).propertyTracks.fx[id]=keys;return project;}

test('property descriptors form a capability-filtered numeric contract with matching runtime defaults',()=>{
  assert.equal(new Set(propertyRegistry.map(property=>property.id)).size,propertyRegistry.length);
  assert.deepEqual(listNodeProperties({kind:'node'}),[]);
  assert.deepEqual(listNodeProperties({kind:'bone'}),[]);
  assert.ok(listNodeProperties({kind:'emitter'}).some(property=>property.id==='emitter.rate'));
  assert.equal(getPropertyDescriptor('emitter.rate',{kind:'trail'}),undefined);
  for(const descriptor of propertyRegistry){
    const node={kind:descriptor.kinds[0]},defaults=node.kind==='emitter'?emitterDefaults:trailDefaults;
    assert.equal(readPropertyValue(node,descriptor.id),defaults[descriptor.path[1]]);
    assert.ok(descriptor.min<=descriptor.default&&descriptor.default<=descriptor.max);
    assert.ok(descriptor.step>0);assert.ok(descriptor.label);assert.ok(descriptor.group);
  }
  assert.throws(()=>readPropertyValue({kind:'node'},'emitter.rate'),/不支持/);
});

test('property insertion, update, movement, collision and deletion are transactional and preserve curves',()=>{
  const p=fixture(),a=animation(p),curve=[.2,.1,.8,.9];
  assert.deepEqual(getPropertyTrack(a,'fx','emitter.rate'),[]);
  upsertPropertyKey(a,'fx','emitter.rate',{time:1,value:30,easing:'bezier',curve});
  curve[0]=.7;assert.equal(getPropertyTrack(a,'fx','emitter.rate')[0].curve[0],.2);
  upsertPropertyKey(a,'fx','emitter.rate',{time:0,value:10,easing:'linear'});
  upsertPropertyKey(a,'fx','emitter.rate',{time:1,value:40});
  const moved=movePropertyKey(a,'fx','emitter.rate',1,2);assert.equal(moved.value,40);assert.equal(moved.easing,'bezier');
  assert.deepEqual(moved.curve,[.2,.1,.8,.9]);
  const before=structuredClone(p);
  assert.throws(()=>movePropertyKey(a,'fx','emitter.rate',2,8),/time/);assert.deepEqual(p,before);
  assert.throws(()=>removePropertyKey(a,'fx','emitter.rate',NaN),/时间/);assert.deepEqual(p,before);
  assert.throws(()=>upsertPropertyKey(a,'fx','emitter.rate',{time:2,value:-1}),/value/);assert.deepEqual(p,before);
  movePropertyKey(a,'fx','emitter.rate',2,0);
  assert.equal(getPropertyTrack(a,'fx','emitter.rate').length,1,'moving onto an existing key replaces it');
  assert.equal(listPropertyTracks(p,a)[0].descriptor.id,'emitter.rate');
  assert.equal(listPropertyTracks(p,'idle',{nodeId:'root'}).length,0);
  assert.equal(removePropertyKey(a,'fx','emitter.rate',0),true);
  assert.equal(removePropertyKey(a,'fx','emitter.rate',0),false);assert.equal('propertyTracks'in a,false);
});

test('scalar samples use the same linear, smooth, step and Bezier easing as pose tracks',()=>{
  const p=fixture(),node=p.bones[1];
  for(const key of [{easing:'linear'},{easing:'smooth'},{easing:'step'},
    {easing:'bezier',curve:[.25,.1,.25,1]},{easing:'bezier',curve:[1,0,0,1]}]){
    track(p,'emitter.rate',[{time:1,value:10,...key},{time:3,value:50,easing:'linear'}]);
    near(sampleProperty(p,'idle',node,'emitter.rate',0),10);
    near(sampleProperty(p,animation(p),'fx','emitter.rate',4),50);
    for(const u of [0,.1,.4,.75,.99,1])near(sampleProperty(p,'idle','fx','emitter.rate',1+u*2),10+40*evaluateEasing(key,u));
  }
  near(sampleProperty(p,'idle','fx','emitter.size',2),8);
  assert.throws(()=>sampleProperty(p,'idle','root','emitter.rate',1),/不支持/);
});

test('loop interpolation crosses the first and last keys and samples in arbitrary order',()=>{
  const p=fixture();animation(p).loop=true;
  track(p,'emitter.opacity',[{time:1,value:.2,easing:'linear'},{time:3,value:.8,easing:'linear'}]);
  near(sampleProperty(p,'idle','fx','emitter.opacity',0),.5);
  near(sampleProperty(p,'idle','fx','emitter.opacity',3.5),.65);
  near(sampleProperty(p,'idle','fx','emitter.opacity',-.5),.65);
  near(sampleProperty(p,'idle','fx','emitter.opacity',4),.5);
  const before=structuredClone(p);for(const t of [30,.1,7.5,-4,0])sampleEffects(p,'idle',t);assert.deepEqual(p,before);
});

test('validation rejects unsupported properties, wrong node capabilities, malformed tracks and values without throwing',()=>{
  const good=track(fixture(),'emitter.rate',[{time:0,value:2,easing:'linear'},{time:4,value:4}]);
  assert.deepEqual(validateProject(good),[]);
  const changes=[
    p=>animation(p).propertyTracks=null,
    p=>animation(p).propertyTracks.fx=[],
    p=>animation(p).propertyTracks.missing={'emitter.rate':[{time:0,value:2}]},
    p=>animation(p).propertyTracks.root={'emitter.rate':[{time:0,value:2}]},
    p=>animation(p).propertyTracks.fx['trail.width']=[{time:0,value:2}],
    p=>animation(p).propertyTracks.fx['emitter.unknown']=[{time:0,value:2}],
    p=>animation(p).propertyTracks.fx['emitter.rate']={},
    p=>animation(p).propertyTracks.fx['emitter.rate']=[null],
    p=>animation(p).propertyTracks.fx['emitter.rate'][0].value=241,
    p=>animation(p).propertyTracks.fx['emitter.rate'][0].value=NaN,
    p=>animation(p).propertyTracks.fx['emitter.rate'][0].time=-1,
    p=>animation(p).propertyTracks.fx['emitter.rate'][1].time=8,
    p=>animation(p).propertyTracks.fx['emitter.rate'][1].time=0,
    p=>animation(p).propertyTracks.fx['emitter.rate'][0].easing='spring',
    p=>animation(p).propertyTracks.fx['emitter.rate'][0].easing='bezier',
    p=>animation(p).propertyTracks.fx['emitter.rate'][0].curve=[.1,.2,.3,.4],
    p=>animation(p).propertyTracks.fx['emitter.rate'][0].unexpected=true,
    p=>animation(p).propertyTracks.fx['emitter.rate']=Array(propertyAnimationLimits.keysPerTrack+1).fill({time:0,value:1})
  ];
  for(const change of changes){const p=structuredClone(good);change(p);assert.ok(validatePropertyAnimations(p).length);assert.ok(validateProject(p).length);}
  assert.deepEqual(JSON.parse(JSON.stringify(good)).animations[0].propertyTracks,animation(good).propertyTracks);
});

test('whole animation duration edits scale property times and retain exact easing data',()=>{
  const p=track(fixture(),'emitter.rate',[{time:1,value:2,easing:'bezier',curve:[.2,.4,.7,.8]},{time:3,value:10,easing:'step'}]);
  const result=applyEdit(p,{type:'set_duration',animationId:'idle',duration:8});
  assert.deepEqual(getPropertyTrack(animation(result),'fx','emitter.rate'),[
    {time:2,value:2,easing:'bezier',curve:[.2,.4,.7,.8]},{time:6,value:10,easing:'step'}]);
  assert.equal(getPropertyTrack(animation(p),'fx','emitter.rate')[0].time,1);
});

test('legacy effects are unchanged without property tracks and constant animated rates match legacy births',()=>{
  for(const rate of [0,2,7,60,240])for(const time of [0,.15,.5,1,1.3,3.9]){
    const legacy=fixture();legacy.bones[1].emitter.rate=rate;
    const expected=sampleEffects(legacy,'idle',time),empty=structuredClone(legacy);animation(empty).propertyTracks={};
    assert.deepEqual(sampleEffects(empty,'idle',time),expected);
    const animated=track(structuredClone(legacy),'emitter.rate',[{time:0,value:rate}]),actual=sampleEffects(animated,'idle',time);
    assert.deepEqual(actual.particles.map(p=>p.id),expected.particles.map(p=>p.id));
    assert.equal(actual.truncated,expected.truncated);
    for(let i=0;i<actual.particles.length;i++){near(actual.particles[i].age,expected.particles[i].age);near(actual.particles[i].x,expected.particles[i].x);}
  }
});

test('linear varying rates derive births from integrated rate, including an initially silent emitter',()=>{
  const p=track(fixture(),'emitter.rate',[{time:0,value:0,easing:'linear'},{time:2,value:4,easing:'linear'}]);
  assert.equal(sampleEffects(p,'idle',0).particles.length,0);
  assert.equal(sampleEffects(p,'idle',.999).particles.length,0);
  const frame=sampleEffects(p,'idle',2);assert.equal(frame.particles.length,4);
  for(let i=0;i<4;i++){assert.equal(frame.particles[i].id,`fx:0:rate:${i+1}`);near(frame.particles[i].age,2-Math.sqrt(i+1));}
  const expected=structuredClone(frame);for(const t of [3.8,.1,1.1,0,3.5])sampleEffects(p,'idle',t);
  assert.deepEqual(sampleEffects(p,'idle',2),expected);
});

test('animated rate emission preserves subsecond start, death, end and cutoff boundaries',()=>{
  for(const start of [.17,.3,.55])for(const rate of [2,30,240]){
    const p=fixture();p.bones[1].emitter.rate=rate;p.bones[1].emitter.life=.35;
    animation(p).effects.fx=[{start,end:start+.6,cutoff:start+1}];
    const animated=track(structuredClone(p),'emitter.rate',[{time:0,value:rate}]);
    for(const time of [start-1e-6,start,start+1/rate,start+.35,start+.6,start+1]){
      const old=sampleEffects(p,'idle',time),next=sampleEffects(animated,'idle',time);
      assert.deepEqual(next.particles.map(item=>item.id),old.particles.map(item=>item.id),`${start}/${rate}/${time}`);
    }
  }
});

test('smooth and Bezier rate integrals match independently integrated curves and invert each birth',()=>{
  const modes=[{easing:'smooth'},{easing:'bezier',curve:[.25,.1,.25,1]},
    {easing:'bezier',curve:[0,1,0,1]},{easing:'bezier',curve:[1,0,0,1]}];
  for(const mode of modes){
    const p=track(fixture(),'emitter.rate',[{time:0,value:1,...mode},{time:2,value:5,easing:'linear'}]);
    const sampler=createPropertySampler(animation(p),p.bones[1]);
    for(const end of [.2,.75,1.5,2]){
      const count=16384,step=end/count;
      let sum=0;for(let i=0;i<count;i++)sum+=1+4*evaluateEasing(mode,(i+.5)*step/2);
      near(sampler.integral('emitter.rate',0,end),sum*step,1e-5);
    }
    const births=sampler.rateBirths({start:0,end:4},1.8,4,512).births;
    for(const birth of births)near(sampler.integral('emitter.rate',0,birth.time),birth.index,1e-8);
  }
});

test('zero-rate pauses keep their emission phase and windows restart deterministically',()=>{
  const p=track(fixture(),'emitter.rate',[{time:0,value:2,easing:'step'},{time:1,value:0,easing:'step'},
    {time:2,value:2,easing:'step'},{time:4,value:2}]);
  const beforePause=sampleEffects(p,'idle',1),duringPause=sampleEffects(p,'idle',1.8);
  assert.deepEqual(duringPause.particles.map(q=>q.id),beforePause.particles.map(q=>q.id));
  assert.ok(sampleEffects(p,'idle',2.5).particles.length>duringPause.particles.length);
  animation(p).effects.fx=[{start:0,end:.5,cutoff:1},{start:2,end:2.5,cutoff:3}];
  const first=sampleEffects(p,'idle',.25).particles,next=sampleEffects(p,'idle',2.25).particles;
  assert.equal(first.length,1);assert.equal(next.length,1);
  near(first[0].age,next[0].age);near(first[0].x,next[0].x);
  assert.equal(sampleEffects(p,'idle',3).particles.length,0);
});

test('animated size and speed are captured at birth while opacity fades all live particles',()=>{
  const p=fixture();p.bones[1].emitter.life=2;
  track(p,'emitter.speed',[{time:0,value:0},{time:1,value:20}]);
  track(p,'emitter.size',[{time:0,value:10},{time:1,value:30}]);
  track(p,'emitter.endSize',[{time:0,value:10},{time:1,value:30}]);
  track(p,'emitter.opacity',[{time:0,value:1},{time:1,value:.2}]);
  const particles=sampleEffects(p,'idle',1).particles;
  assert.deepEqual(particles.map(q=>q.x),[0,5,0]);assert.deepEqual(particles.map(q=>q.size),[10,20,30]);
  near(particles[0].color[3],.05);near(particles[1].color[3],.1125);near(particles[2].color[3],.2);
  upsertPropertyKey(animation(p),'fx','emitter.opacity',{time:1,value:0});
  assert.equal(sampleEffects(p,'idle',1).particles.length,0);
});

test('trail width and offsets sample the historical point while opacity is evaluated at the cursor',()=>{
  const p=fixture();p.bones[1]={...p.bones[1],kind:'trail',trail:{...trailDefaults,life:1,samples:3,width:10,endWidth:10,opacity:1}};delete p.bones[1].emitter;
  animation(p).tracks.root=[{time:0,x:0},{time:4,x:400}];
  track(p,'trail.width',[{time:0,value:10},{time:1,value:30}]);
  track(p,'trail.endWidth',[{time:0,value:10},{time:1,value:30}]);
  track(p,'trail.offsetY',[{time:0,value:0},{time:1,value:20}]);
  track(p,'trail.opacity',[{time:0,value:1},{time:1,value:.4}]);
  const points=sampleEffects(p,'idle',1).ribbons[0].points;
  assert.deepEqual(points.map(point=>point.width),[10,20,30]);
  assert.deepEqual(points.map(point=>point.y),[0,10,20]);near(points.at(-1).color[3],.4);
  assert.deepEqual(validateProject(p),[]);
});

test('rate cache notices in-place edits and long seeks remain limited to live particles',()=>{
  const p=track(fixture(),'emitter.rate',[{time:0,value:1,easing:'linear'},{time:4,value:1}]);
  assert.equal(sampleEffects(p,'idle',1).particles.length,2);
  getPropertyTrack(animation(p),'fx','emitter.rate')[0].value=3;
  assert.equal(sampleEffects(p,'idle',1).particles.length,3);
  animation(p).duration=100000;animation(p).effects.fx=[{start:0,end:100000}];p.bones[1].emitter.life=10;
  track(p,'emitter.rate',[{time:0,value:240},{time:100000,value:240}]);
  const frame=sampleEffects(p,'idle',90000);
  assert.equal(frame.particles.length,effectLimits.particlesPerNode);assert.equal(frame.truncated,true);
  assert.ok(frame.particles.every(particle=>particle.age>=0&&particle.age<10));
  assert.deepEqual(sampleEffects(p,'idle',90000),frame);
  const sampler=createPropertySampler(animation(p),p.bones[1]);
  assert.equal(sampler.rateBirths({start:0,end:100000},90000,10,Infinity).births.length,512);
  animation(p).duration=1e30;animation(p).effects.fx=[{start:0,end:1e30}];
  track(p,'emitter.rate',[{time:0,value:240}]);
  const overflow=sampleEffects(p,'idle',1e25);assert.equal(overflow.truncated,true);assert.equal(overflow.particles.length,0);
});

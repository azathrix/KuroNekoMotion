import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addNode,addImageNode,nodeOf,subtree,duplicateBranch,deleteBranch,insertEffect} from '../dist/asset-model.js';
import {emitterDefaults,trailDefaults} from '../dist/fx.js';
import {validateProject,applyEdit,sampleEffects} from '../dist/engine.js';
import {editTiming} from '../dist/timing.js';
const empty='data:image/png;base64,fixture';
const valid=p=>assert.deepEqual(validateProject(p),[]);
const windows=[{start:.2,end:.5,cutoff:1},{start:1.2,end:1.2}];
function scene(){const p=newAsset('scene','Stage',800,600,empty);p.animations[0].duration=4;p.animations[0].loop=false;return p;}
function effect(){
  const p=newAsset('effect','Sparks',200,200,empty);
  const group=addNode(p,'group','root','Weapon','weapon',100,100);
  const art=addImageNode(p,group.id,{src:empty,width:20,height:80,name:'Blade'},100,60);
  const emitter=addNode(p,'emitter',group.id,'Sparks','sparks',100,30);
  const trail=addNode(p,'trail',group.id,'Trail','slash',100,30);
  emitter.emitter={...emitter.emitter,rate:12,burst:5,z:3};trail.trail={...trail.trail,z:0};
  p.animations[0]={id:'idle',name:'Swing',duration:2,loop:false,tracks:{weapon:[{time:0,rotation:-45},{time:2,rotation:45}]},events:[],effects:{sparks:structuredClone(windows),slash:[{start:.1,end:.8,cutoff:1.8}]}};
  p.animations.push({id:'other',name:'Other',duration:2,loop:true,tracks:{},events:[],effects:{sparks:[],slash:[{start:.3,end:.7}]}});
  valid(p);return {p,group,art,emitter,trail};
}
test('new particle and trail nodes receive independent valid configurations and are disabled until scheduled',()=>{
  const p=scene(),a=addNode(p,'emitter','root','','',12,34),b=addNode(p,'emitter','root','','',56,78),t=addNode(p,'trail','root','','',34,56);
  assert.deepEqual(a.emitter,emitterDefaults);assert.deepEqual(t.trail,trailDefaults);
  a.emitter.rate=7;assert.equal(b.emitter.rate,emitterDefaults.rate);assert.equal(emitterDefaults.rate,30);
  assert.equal(p.animations[0].effects,undefined);valid(p);
});
test('copying a branch deep-copies effect settings, every clip window and depth order; deleting removes all owned windows',()=>{
  const {p,group,art}=effect();
  const id=duplicateBranch(p,group.id),ids=subtree(p,id),copy=nodeOf(p,'sparks_copy');
  assert.equal(ids.size,4);assert.equal(nodeOf(p,'slash_copy').parent,id);
  assert.deepEqual(copy.emitter,{...nodeOf(p,'sparks').emitter,z:6});
  assert.equal(nodeOf(p,'slash_copy').trail.z,4);assert.equal(p.layers.find(l=>l.bone===art.id+'_copy').z,5);
  assert.deepEqual(p.animations[0].effects.sparks_copy,windows);assert.deepEqual(p.animations[1].effects.sparks_copy,[]);
  copy.emitter.rate=99;p.animations[0].effects.sparks_copy[0].start=.3;
  assert.equal(nodeOf(p,'sparks').emitter.rate,12);assert.equal(p.animations[0].effects.sparks[0].start,.2);
  valid(p);deleteBranch(p,id);assert.equal(p.bones.length,5);
  for(const a of p.animations)for(const key of Object.keys(a.effects))assert.ok(!ids.has(key));
  assert.deepEqual(p.animations[0].effects.sparks,windows);valid(p);
});
test('inserting effect clips repeats emission windows with cutoffs, remaps IDs and preserves image/FX ordering',()=>{
  const p=scene(),{p:fx}=effect();
  const top=addNode(p,'emitter','root','Foreground','foreground',0,0);top.emitter.z=80;
  const wrapper=insertEffect(p,fx,{parent:'root',clipId:'idle',sourceClip:'idle',at:.5,x:300,y:250,scale:.5,repeat:true});
  const owned=subtree(p,wrapper),em=p.bones.find(b=>owned.has(b.id)&&b.kind==='emitter'),tr=p.bones.find(b=>owned.has(b.id)&&b.kind==='trail');
  assert.equal(em.emitter.rate,12);assert.equal(em.emitter.seed,nodeOf(fx,'sparks').emitter.seed);
  assert.deepEqual(p.animations[0].effects[em.id],[{start:.7,end:1,cutoff:1.5},{start:1.7,end:1.7,cutoff:2.5},{start:2.7,end:3,cutoff:3.5},{start:3.7,end:3.7,cutoff:4}]);
  assert.deepEqual(p.animations[0].effects[tr.id],[{start:.6,end:1.3,cutoff:2.3},{start:2.6,end:3.3,cutoff:4}]);
  const image=p.layers.find(l=>l.id.startsWith('fx_'));
  assert.ok(tr.trail.z>80);assert.ok(image.z>tr.trail.z);assert.ok(em.emitter.z>image.z);
  em.emitter.color='#ffffff';assert.notEqual(nodeOf(fx,'sparks').emitter.color,'#ffffff');valid(p);valid(fx);
});
test('disabled windows stay disabled on insertion; late windows outside clipped tail are omitted',()=>{
  const p=scene(),{p:fx}=effect();p.animations[0].duration=1;
  const wrapper=insertEffect(p,fx,{parent:'root',clipId:'idle',sourceClip:'idle',at:.9,x:100,y:100,repeat:false});
  const owned=subtree(p,wrapper),em=p.bones.find(b=>owned.has(b.id)&&b.kind==='emitter');
  assert.deepEqual(p.animations[0].effects[em.id],[]);valid(p);
  const other=scene();insertEffect(other,fx,{parent:'root',clipId:'idle',sourceClip:'other',at:0,x:0,y:0});
  const copied=other.bones.find(b=>b.kind==='emitter');assert.equal(other.animations[0].effects?.[copied.id],undefined);valid(other);
});
test('inserted particles and ribbons preserve source motion and seeded appearance through scaled, rotated parents and repeats',()=>{
  const p=scene(),{p:fx}=effect();p.animations[0].duration=5.2;
  const mount=addNode(p,'anchor','root','Mount','mount',400,300);
  p.animations[0].tracks[mount.id]=[{time:0,rotation:20,sx:1.3,sy:1.3,opacity:.6}];
  insertEffect(p,fx,{parent:mount.id,clipId:'idle',sourceClip:'idle',at:.5,x:300,y:250,scale:.7,repeat:true});
  const angle=20*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle),near=(a,b)=>assert.ok(Math.abs(a-b)<.001,`${a} != ${b}`);
  const place=point=>{
    const x=(point.x-100)*.7+300-400,y=(point.y-100)*.7+250-300;
    return {x:400+1.3*(c*x-s*y),y:300+1.3*(s*x+c*y)};
  };
  for(const cycle of [0,1])for(const t of [.4,.9,1.5]){
    const source=sampleEffects(fx,'idle',t),target=sampleEffects(p,'idle',.5+cycle*2+t);
    assert.equal(target.particles.length,source.particles.length);assert.equal(target.ribbons.length,source.ribbons.length);
    source.particles.forEach((particle,i)=>{
      const out=target.particles[i],position=place(particle);near(out.x,position.x);near(out.y,position.y);near(out.age,particle.age);near(out.size,particle.size);
      near(out.a,.91*(c*particle.a-s*particle.b));near(out.b,.91*(s*particle.a+c*particle.b));
      near(out.c,.91*(c*particle.c-s*particle.d));near(out.d,.91*(s*particle.c+c*particle.d));
      for(let k=0;k<3;k++)near(out.color[k],particle.color[k]);near(out.color[3],particle.color[3]*.6);
    });
    source.ribbons.forEach((ribbon,i)=>{
      const out=target.ribbons[i];assert.equal(out.points.length,ribbon.points.length);
      ribbon.points.forEach((point,j)=>{const position=place(point);near(out.points[j].x,position.x);near(out.points[j].y,position.y);near(out.points[j].width,point.width*.91);near(out.points[j].color[3],point.color[3]*.6);});
    });
  }
  const boundary=sampleEffects(p,'idle',2.5);assert.equal(boundary.particles.length,0);assert.equal(boundary.ribbons.length,0,'previous cycle tail crossed reset');valid(p);
});
test('oversized repeated windows reject before mutating the target',()=>{
  const p=scene(),{p:fx}=effect();fx.animations[0].effects.sparks=Array.from({length:300},(_,i)=>({start:i/150,end:i/150}));valid(fx);
  const before=structuredClone(p);
  assert.throws(()=>insertEffect(p,fx,{parent:'root',clipId:'idle',at:0,x:100,y:100,repeat:true}),/时段过多/);
  assert.deepEqual(p,before);
});
test('inserting a time offset preserves exact particle birth and expiry boundary counts',()=>{
  for(const at of [.1,.17,.5,1.2])for(const rate of [12,30,60,240]){
    const fx=newAsset('effect','Boundary',100,100,empty),emitter=addNode(fx,'emitter','root','Emitter','em',50,50);
    emitter.emitter.rate=rate;emitter.emitter.life=.35;
    fx.animations[0].loop=false;fx.animations[0].effects={em:[{start:.2,end:.7}]};
    const target=scene();target.animations[0].duration=6;
    insertEffect(target,fx,{parent:'root',clipId:'idle',at,x:50,y:50});
    for(let n=0;n<Math.floor(.5*rate);n++)for(const age of [0,.35]){
      const t=.2+n/rate+age;
      assert.equal(sampleEffects(target,'idle',at+t).particles.length,sampleEffects(fx,'idle',t).particles.length,`offset ${at}, rate ${rate}, birth ${n}, age ${age}`);
    }
  }
});
test('partial timeline stretch maps all effect boundaries while keeping rate and lifetime physical',()=>{
  const {p}=effect(),before=structuredClone(p);
  const changed=editTiming(p,'idle',{type:'stretch',start:.5,end:1.5,duration:2});
  assert.equal(changed.animations[0].duration,3);
  assert.deepEqual(changed.animations[0].effects.sparks,[{start:.2,end:.5,cutoff:1.5},{start:1.9,end:1.9}]);
  assert.deepEqual(changed.animations[0].effects.slash,[{start:.1,end:1.1,cutoff:2.8}]);
  assert.deepEqual(changed.bones,p.bones);assert.deepEqual(changed.animations[1],p.animations[1]);assert.deepEqual(p,before);valid(changed);
});
test('whole-clip retiming remaps windows and cutoffs; locked FX timing prevents AI or manual stretch',()=>{
  const {p}=effect();
  const changed=applyEdit(p,{type:'set_duration',animationId:'idle',duration:4});
  assert.deepEqual(changed.animations[0].effects.sparks,[{start:.4,end:1,cutoff:2},{start:2.4,end:2.4}]);
  assert.deepEqual(changed.bones,p.bones);valid(changed);
  nodeOf(p,'sparks').locked=true;const before=structuredClone(p);
  assert.throws(()=>editTiming(p,'idle',{type:'stretch',start:.5,end:1.5,duration:2}),/锁定的特效时段/);
  assert.deepEqual(p,before);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createFxDesk} from '../dist/fx-desk.js';
import {newAsset} from '../dist/asset-model.js';
import {attachFx} from '../dist/fx-presets.js';
import {validateProject,sampleEffects} from '../dist/engine.js';

function fixture(t,{kind='emitter',hook=true}={}){
  const project=newAsset('effect','参数拖动',640,360),animation=project.animations[0];
  const node=attachFx(project,animation.id,kind,'root',320,180),controls=new Map(),bindings=new Map(),commits=[];
  (animation.effects??={})[node.id]=[{start:0,end:animation.duration}];
  const input=(id,type,value)=>{const control={id,type,value:String(value),get valueAsNumber(){return Number(this.value);}};controls.set(id,control);return control;};
  const keys=kind==='emitter'?['rate','life','seed']:['width','life','samples'];
  const numbers=keys.map(key=>input('fx-param-'+key,'number',node[kind][key]));
  const color=input('fx-param-color','color',node[kind].color),blend=input('fx-param-blend','select-one',node[kind].blend);
  controls.set('rightContent',{scrollTop:8});controls.set('fxAddWindow',{});controls.set('fxAskAi',{});
  const original=globalThis.document;globalThis.document={getElementById:id=>controls.get(id)};t.after(()=>{globalThis.document=original;});
  const host={querySelectorAll:selector=>selector==='[id^="fx-param-"]'?[...numbers,color,blend]:[]};
  const desk=createFxDesk({project:()=>project,state:{time:0},animation:()=>animation,refresh(){},
    commit(label,apply){apply(project);commits.push(label);return true;},
    ...(hook?{bindNumeric:(element,descriptor)=>bindings.set(element.id,{element,...descriptor})}:{})});
  desk.bindPanel(host,node,animation);
  return {project,node,animation,bindings,commits,controls,numbers,color,blend};
}

test('FX number controls register shared atomic bindings and modify the real particle sampler',t=>{
  const h=fixture(t);assert.equal(h.bindings.size,3);assert.equal(h.commits.length,0);
  const rate=h.bindings.get('fx-param-rate');assert.deepEqual([rate.min,rate.max,rate.step],[0,240,1]);assert.equal(rate.element.onchange,undefined);
  rate.apply(h.project,60);assert.equal(h.node.emitter.rate,60);assert.deepEqual(validateProject(h.project),[]);
  assert.ok(sampleEffects(h.project,h.animation.id,.2).particles.length>=12);
  assert.equal(h.commits.length,0,'host controls history; bind/apply never create their own transaction');
});

test('shared FX bindings guard deleted, changed-kind and locked targets, while keeping node identity',t=>{
  const h=fixture(t),rate=h.bindings.get('fx-param-rate');h.node.locked=true;
  assert.throws(()=>rate.apply(h.project,40),/解锁/);h.node.locked=false;
  const other=attachFx(h.project,h.animation.id,'emitter','root',100,100),before=other.emitter.rate;
  rate.apply(h.project,39);assert.equal(h.node.emitter.rate,39);assert.equal(other.emitter.rate,before);
  const clone=structuredClone(h.project);clone.bones.find(n=>n.id===h.node.id).kind='trail';assert.throws(()=>rate.apply(clone,50),/已改变/);
  clone.bones=clone.bones.filter(n=>n.id!==h.node.id);assert.throws(()=>rate.apply(clone,50),/已改变/);
});

test('trail-specific bounds and nonnumeric color/select actions preserve their separate contracts',t=>{
  const h=fixture(t,{kind:'trail'}),life=h.bindings.get('fx-param-life');assert.deepEqual([life.min,life.max,life.step],[.01,5,.01]);
  const samples=h.bindings.get('fx-param-samples');assert.equal(samples.step,1);life.apply(h.project,.7);assert.equal(h.node.trail.life,.7);
  h.color.value='#ff9900';h.color.onchange();h.blend.value='normal';h.blend.onchange();assert.equal(h.node.trail.color,'#ff9900');assert.equal(h.node.trail.blend,'normal');assert.equal(h.commits.length,2);
});

test('FX desks without a numeric hook retain functional direct number input',t=>{
  const h=fixture(t,{hook:false}),rate=h.controls.get('fx-param-rate');assert.equal(h.bindings.size,0);
  rate.value='48';rate.onchange();assert.equal(h.node.emitter.rate,48);assert.equal(h.commits.length,1);assert.deepEqual(validateProject(h.project),[]);
});

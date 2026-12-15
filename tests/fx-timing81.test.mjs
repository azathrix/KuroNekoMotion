import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {editTiming,mapTime} from '../dist/timing.js';
import {sampleFxMaterial} from '../dist/fx-render.js';

const sample=()=>JSON.parse(readFileSync(new URL('../dist/assets/fx81/sweep-gold.json',import.meta.url)));
const target='layer:sprite';
test('material retiming follows contact and preserves easing across cuts, without mutating the source',()=>{
  const p=sample(),a=p.animations[0],ref=p.layers.find(l=>l.id==='sprite').fxMaterial;
  a.fxKeys[target].color=[{time:0,value:'#000000',easing:'smooth'},{time:.5,value:'#ffffff'}];
  for(const duration of [.45,.16]){
    const b=editTiming(p,a.id,{type:'stretch',start:0,end:.3,duration}).animations[0];
    assert.equal(b.events[0].time,b.fxKeys[target].intensity.find(k=>k.value===1.29).time);
    for(const t of [.1,.24,.30,.32,.36,.5]){
      const orig=sampleFxMaterial(p,ref,a,target,t),next=sampleFxMaterial(p,ref,b,target,mapTime(t,0,.3,duration));
      assert.ok(Math.abs(orig.progress-next.progress)<1e-6);
      assert.ok(Math.abs(parseInt(orig.color.slice(1,3),16)-parseInt(next.color.slice(1,3),16))<=1);
    }
  }
  assert.equal(a.fxKeys[target].intensity[2].time,.2);
  p.layers.find(l=>l.id==='sprite').locked=true;
  assert.throws(()=>editTiming(p,a.id,{type:'stretch',start:0,end:.3,duration:.45}),/锁定/);
});

import {detailTracks,laneRef,rangeKeys} from '../dist/timeline-tracks.js';
import {detailKeys} from '../dist/timing.js';
test('material lanes use owning node and exact layer key arrays',()=>{
  const p=sample(),a=p.animations[0],layer=p.layers.find(l=>l.id==='sprite');
  const lanes=detailTracks(p,a).groups.get(layer.bone).filter(l=>l.kind==='fx');
  const lane=lanes.find(l=>l.keys===a.fxKeys[target].intensity);
  assert.match(lane.label,/强度/);
  assert.deepEqual(detailKeys(a,lane),a.fxKeys[target].intensity);
  assert.deepEqual(rangeKeys([lane],{start:.2,end:.21}),[laneRef(lane,.2)]);
});

test('material multiselect moves, pastes and deletes atomically and preserves easing',()=>{
  const p=sample(),a=p.animations[0],layer=p.layers.find(l=>l.id==='sprite');
  const lanes=detailTracks(p,a).groups.get(layer.bone).filter(l=>l.kind==='fx'&&JSON.parse(l.target)[0]===target);
  const keys=lanes.map(l=>laneRef(l,l.keys[0].time));
  assert.ok(keys.length>=2);
  const edit=(doc,type,items,options={})=>editTiming(doc,a.id,{type,keys:items,...options});
  const moved=edit(p,'move',keys,{delta:.015});
  for(const ref of keys)assert.equal(detailKeys(moved.animations[0],ref)[0].time,.015);
  const paste=keys.map(ref=>({...ref,...detailKeys(a,ref)[0],time:.5}));
  const copy=edit(p,'paste',paste);
  for(const ref of paste)assert.equal(detailKeys(copy.animations[0],ref).at(-1).easing,ref.easing);
  assert.throws(()=>edit(copy,'paste',paste),/已有/);
  const eased=edit(copy,'ease',paste,{easing:'step'});
  for(const ref of paste)assert.equal(detailKeys(eased.animations[0],ref).at(-1).easing,'step');
  assert.deepEqual(edit(copy,'delete',paste).animations[0].fxKeys,a.fxKeys);
  assert.throws(()=>edit(p,'move',keys,{delta:.2}),/已有/);
  assert.throws(()=>edit(p,'move',[{...keys[0],boneId:'nonexistent'}],{delta:.1}),/所属/);
});

import {curveOptions,compareMarkup} from '../dist/curve-comparison.js';
test('comparison plots numeric material keys, keeps color tracks discrete in timeline UI',()=>{
  const p=sample(),a=p.animations[0];
  a.fxKeys[target].color=[{time:0,value:'#ff0000'}];
  const options=curveOptions(p,a,{}),active=options.find(c=>c.keys===a.fxKeys[target].intensity);
  assert.ok(active.fx);
  assert.ok(!options.some(c=>c.keys===a.fxKeys[target].color));
  const html=compareMarkup({options,active,refs:new Set(),clip:a,time:.2,esc:String});
  assert.match(html,/1.29/);assert.doesNotMatch(html,/NaN/);
});

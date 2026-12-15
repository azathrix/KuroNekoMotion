import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleFxMaterial} from '../dist/fx-render.js';
import {writeFxKey} from '../dist/fx-keys.js';

test('FX keys retain independent channels, Bézier controls and untouched source',()=>{
  const p={fxMaterials:{a:{alpha:.8}}},ref={id:'a'},a={duration:1},target='layer:one';
  const sample=time=>sampleFxMaterial(p,ref,a,target,time);
  writeFxKey(a,target,'alpha',0,0,{easing:'bezier',curve:[0,0,1,1]});
  writeFxKey(a,target,'alpha',1,1);
  writeFxKey(a,target,'color',0,'#ffbb00');
  writeFxKey(a,target,'mainX',0,1.2);
  assert.equal(sample(.5).color,'#ffbb00');
  assert.ok(Math.abs(sample(.5).alpha-.5)<1e-5);
  assert.equal(sampleFxMaterial(p,ref,a,'layer:other',.5).alpha,.8);
  writeFxKey(a,target,'alpha',0,.3);
  assert.deepEqual(a.fxKeys[target].alpha[0].curve,[0,0,1,1]);
  writeFxKey(a,target,'alpha',0,null);
  assert.equal(sample(0).alpha,1);
  assert.equal(sample(0).mainX,1.2);
  assert.throws(()=>writeFxKey(a,target,'mainTexture',0,4));
  assert.throws(()=>writeFxKey(a,target,'progress',2,.2));
});

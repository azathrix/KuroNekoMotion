import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset} from '../dist/asset-model.js';
import {exportRuntime} from '../dist/engine.js';
import {addArc} from '../dist/fx-arc.js';
import {createMaterial,bindMaterial} from '../dist/fx-material-desk.js';
import {sampleFxMaterial} from '../dist/fx-render.js';

test('shared material follows source, copies and instance overrides remain independent',()=>{
  const p=newAsset('effect','双实例',600,400,null,{rootKind:'group'});
  const a=addArc(p).layer,b=addArc(p).layer,id=createMaterial(p,'金白');
  for(const item of [a,b])bindMaterial(p,'layer',item.id,id);
  a.fxMaterial.overrides.color='#0088ff';
  p.fxMaterials[id].color='#ffbb66';
  const copy=createMaterial(p,'备份',id);
  p.fxMaterials[id].color='#fff5cd';
  const out=exportRuntime(p);
  assert.equal(sampleFxMaterial(out,out.layers[0].fxMaterial).color,'#0088ff');
  assert.equal(sampleFxMaterial(out,out.layers[1].fxMaterial).color,'#fff5cd');
  assert.equal(out.fxMaterials[copy].color,'#ffbb66');
  assert.throws(()=>createMaterial(p,'备份'));
  a.locked=true;
  assert.throws(()=>bindMaterial(p,'layer',a.id,copy));
});

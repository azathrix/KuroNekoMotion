import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset} from '../dist/asset-model.js';
import {addArc,setArc} from '../dist/fx-arc.js';
import {exportRuntime,validateProject} from '../dist/engine.js';

test('stationary crescent stays centered and editable across project round-trip and runtime export',()=>{
  const p=newAsset('effect','弧面',640,480,null,{rootKind:'group'});
  const {layer,node}=addArc(p,{radius:170,angle:150});
  setArc(layer,node,{radius:80,direction:33});
  assert.deepEqual([layer.x+80,layer.y+80],[320,240]);
  assert.deepEqual(validateProject(p),[]);
  assert.deepEqual(exportRuntime(JSON.parse(JSON.stringify(p))).layers[0].fxArc,layer.fxArc);
  assert.throws(()=>setArc(layer,node,{radius:0}));
  assert.equal(layer.fxArc.radius,80);
});

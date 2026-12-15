import test from 'node:test';
import assert from 'node:assert/strict';
import {imagePool,firstFrameTextures} from '../dist/project-performance.js';

const scene={appearance:'blue',textures:{other:{src:'B'},hero:{src:'A'},mask:{src:'M'}},
  layers:[{texture:'other',textureOverrides:{blue:'hero'},fxMaterial:{id:'glow'}}],
  fxMaterials:{glow:{maskTexture:'mask'}}};
test('first frame prioritises the active appearance and mask and verifies all later atlas pages',async()=>{
  const order=[],load=imagePool((src,priority)=>{order.push([src,priority]);return {naturalWidth:1,naturalHeight:2,src};});
  assert.deepEqual([...firstFrameTextures(scene)],['hero','mask']);
  const result=await load.prepare(scene);
  assert.deepEqual(order,[['A','high'],['M','high'],['B','low']]);
  assert.equal(result.textures.other.src,'B');
  const missing=imagePool(src=>{if(src==='B')throw Error('bad page');return result.textures.hero;});
  await assert.rejects(missing.prepare(scene),/bad page/);
});

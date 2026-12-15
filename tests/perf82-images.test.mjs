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

test('a live oversized atlas can be reused across tabs without flushing other pages',async()=>{
  const reads=[];
  const load=imagePool(src=>{
    reads.push(src);return {src,naturalWidth:src==='atlas'?100:1,naturalHeight:2};
  },16);
  const first=await load('hero'),atlas=await load('atlas');
  assert.equal(await load('hero'),first);
  assert.equal(await load('atlas'),atlas);
  assert.notEqual(await load('edited'),atlas);
  assert.deepEqual(reads,['hero','atlas','edited']);
});

test('preview uses clip-specific attire and decode budget remains bounded',async()=>{
  const project={...scene,appearance:'normal',appearances:{normal:{},blue:{}},animations:[{id:'a',appearance:'blue'}]};
  assert.ok(firstFrameTextures(project,{stage:'preview'}).has('hero'));
  assert.ok(firstFrameTextures(project,{stage:'assets'}).has('other'));
  const pool=imagePool(()=>({naturalWidth:32,naturalHeight:32}),64);
  for(let i=0;i<150;i++)await pool('page'+i);
  assert.equal(pool.stats().cachedBytes,0);
  assert.ok(pool.stats().weakEntries<=96);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createSourceLayerProject, rasterLayer, splitLayerByMask } from '../dist/source-layers.js';
import { getLayerCorners, renderCharacter, validateProject, exportRuntime } from '../dist/engine.js';

const require = createRequire(import.meta.url);
let graphics;
try { graphics = require('@napi-rs/canvas'); }
catch (error) {
  if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) throw error;
  graphics = require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, '@napi-rs/canvas'));
}
globalThis.document = { createElement: () => graphics.createCanvas(1, 1) };

const width = 11, height = 15;
const skins = ['normal','light','heavy'];
function fixture() {
  const textures = {};
  for (const [index, skin] of skins.entries()) {
    const ctx = graphics.createCanvas(width,height).getContext('2d');
    ctx.fillStyle = ['#bb6688','#b4eefa','#76a553'][index];
    ctx.fillRect(0,0,width,height);
    ctx.clearRect(4,0,3,height);
    ctx.fillStyle = 'rgba(50,80,100,0.4)';
    ctx.fillRect(4,1,3,height-2);
    ctx.clearRect(index*3,6,3,3);
    textures[skin] = { src: ctx.canvas.toDataURL('image/png'), width, height };
  }
  const p = createSourceLayerProject({...textures.normal,presetType:'character'});
  p.textures = textures;
  p.appearance = 'heavy';
  p.layers[0].appearanceLinked = true;
  for (const skin of skins) p.appearances[skin].texture = skin;
  Object.assign(p.layers[0], { x: -3, y: 2 });
  return p;
}

async function images(p) {
  return Object.fromEntries(await Promise.all(Object.entries(p.textures).map(
    async ([id, texture]) => [id, await graphics.loadImage(texture.src)]
  )));
}

const mask = (value = 1) => ({x: -3, y: 2, width, height, data: new Uint8Array(width*height).fill(value)});
function render(p, loaded, skin, only = null) {
  const ctx = graphics.createCanvas(64, 64).getContext('2d');
  ctx.translate(16, 16);
  const scene = only ? { ...p, layers: p.layers.filter(l => l.id === only) } : p;
  renderCharacter(ctx, scene, {}, null, { textureImages: loaded, appearance: skin });
  return ctx.getImageData(0,0,64,64).data;
}

test('raster has no padding and selects the isolated normal override even in a damaged project', async () => {
  const p = fixture(), loaded = await images(p);
  p.layers[0].textureOverrides = { normal: 'light' };
  p.layers.push({...p.layers[0], id:'top', textureOverrides:{normal:'heavy'}, z: 1});
  const {canvas,...bounds} = rasterLayer(p, 'source', new Map(Object.entries(loaded)));
  assert.deepEqual(bounds, {x:-3,y:2,width,height});
  const ctx = graphics.createCanvas(width,height).getContext('2d');
  ctx.drawImage(loaded.light,0,0);
  assert.deepEqual(canvas.getContext('2d').getImageData(0,0,width,height).data,ctx.getImageData(0,0,width,height).data);
});

test('disconnected, partially transparent pixels survive a three-appearance split and a JSON runtime round trip', async () => {
  const p = fixture(), loaded = await images(p), area = mask(0);
  p.bones.push({id:'torso',name:'躯干',kind:'bone',parent:'root',x:p.bones[0].x,y:p.bones[0].y,tipX:p.bones[0].tipX,tipY:p.bones[0].tipY});
  const before = structuredClone(p);
  for (let i=0; i<area.data.length; i++) area.data[i] = [1,0,0,255,0,50][i%6];
  const selectedBytes = area.data.slice();
  const pending = splitLayerByMask(p, 'source', area, loaded,
    {name:'部件', pivot:{x:-1.25,y:3.5}, tip:{x:7,y:12.75}, parentId:'torso'});
  area.data.fill(0);
  const result = await pending, q = JSON.parse(JSON.stringify(result.project));
  assert.deepEqual(validateProject(q), []);
  assert.deepEqual(p, before);
  assert.equal(q.layers[0].visible, false);
  assert.equal(q.layers.find(l=>l.id===result.remainderLayerId).bone,'source_image');
  const joint = q.bones.find(b=>b.id===result.selectedBoneId);
  assert.deepEqual(joint, { id:result.selectedBoneId, name:'部件', kind:'bone', parent:'torso', x:-1.25, y:3.5, tipX:7, tipY:12.75, visible:true, locked:false });
  const runtime = exportRuntime(q), after = await images(runtime);
  for (const skin of skins) {
    const original = render(p,loaded,skin);
    assert.deepEqual(render(runtime,after,skin),original);
    const part = render(runtime,after,skin,result.selectedLayerId);
    const rest = render(runtime,after,skin,result.remainderLayerId);
    for (let i=0; i<selectedBytes.length; i++) {
      const k = ((18+Math.floor(i/width))*64 + 13+i%width)*4+3;
      assert.equal(part[k], selectedBytes[i] ? original[k] : 0);
      assert.equal(rest[k], selectedBytes[i] ? 0 : original[k]);
    }
  }
});

test('a mask extending past the raster clips on all edges in world coordinates and the remainder can be split again', async () => {
  const p = fixture(), loaded = await images(p);
  const half = {x:-17,y:-10,width:20,height:30,data:new Uint8ClampedArray(600).fill(255)};
  const result = await splitLayerByMask(p,'source',half,loaded,{newBone:false});
  const q = result.project, next = await images(q);
  assert.equal(result.selectedBoneId,'source_image');
  assert.equal(q.bones.length,p.bones.length);
  const pixels = render(q,next,'normal',result.selectedLayerId);
  assert.equal(pixels[(18*64+13)*4+3],255);
  assert.equal(pixels[(18*64+22)*4+3],0);
  const first = q.layers.find(l=>l.id===result.selectedLayerId);
  const second = await splitLayerByMask(q,result.remainderLayerId,mask(),next);
  assert.equal(second.remainderLayerId,null);
  assert.deepEqual(second.project.layers.find(l=>l.id===first.id),first);
  const assembled = await images(second.project);
  for (const skin of skins) assert.deepEqual(render(second.project,assembled,skin),render(p,loaded,skin));
});

test('rotated, scaled and translucent layers have the same world pixel grid in preview and output', async () => {
  const p = fixture(), loaded = await images(p);
  Object.assign(p.layers[0],{x:-2.75,y:4.1,width:17,height:21,rotation:31,opacity:.8});
  const r = rasterLayer(p,'source',loaded);
  const corners = getLayerCorners(p,{},'source');
  assert.equal(r.x,Math.floor(Math.min(...corners.map(c=>c.x))));
  assert.equal(r.y,Math.floor(Math.min(...corners.map(c=>c.y))));
  const full = new Uint8Array(r.width*r.height).fill(1);
  const {project:q} = await splitLayerByMask(p,'source',{...r,data:full},loaded);
  const after = await images(q);
  const preview = r.canvas.getContext('2d').getImageData(0,0,r.width,r.height).data;
  const result = render(q,after,'normal');
  for (let i=0;i<full.length;i++) {
    const k = ((16+r.y+Math.floor(i/r.width))*64+16+r.x+i%r.width)*4;
    assert.equal(result[k+3],preview[i*4+3]);
  }
});

test('invalid selections and joints report an error before replacing source data', async () => {
  const p = fixture(), before = structuredClone(p), loaded = await images(p);
  const split = (area,opts) => splitLayerByMask(p,'source',area,loaded,opts);
  await assert.rejects(split(null),/蒙版/);
  await assert.rejects(split({...mask(),x:.5}),/蒙版/);
  await assert.rejects(split({...mask(),data:new Uint8Array(5)}),/蒙版/);
  await assert.rejects(split({...mask(),x:400}),/没有覆盖/);
  await assert.rejects(split(mask(0)),/没有覆盖/);
  await assert.rejects(split(mask(), {parentId:'none'}),/父骨骼/);
  await assert.rejects(split(mask(), {pivot:{x:NaN,y:1}}),/起点/);
  await assert.rejects(split(mask(), {tip:{x:7,y:Infinity}}),/末端/);
  await assert.rejects(split(mask(), {pivot:{x:1,y:3},tip:{x:1,y:3}}),/重合/);
  assert.deepEqual(p,before);
  p.layers[0].visible = false;
  assert.throws(()=>rasterLayer(p,'source',loaded),/隐藏/);
  await assert.rejects(split(mask()),/隐藏/);
  p.layers[0].locked = true;
  await assert.rejects(split(mask()),/锁定/);
});

import {gradientSkin} from '../dist/skin-weights.js';
test('skinned mask split transfers both grids, follows a new joint and preserves bind colors',async()=>{
  const p=fixture(),area=mask(0),loaded=await images(p);
  p.bones.push({id:'tip',name:'衣摆',kind:'bone',parent:'root',x:p.bones[0].x,y:p.bones[0].y,tipX:p.bones[0].tipX,tipY:p.bones[0].tipY});
  const source=p.layers[0];source.bone='tip';source.skin=gradientSkin(source,4,8,'root');
  area.data.fill(1,0,width*7);
  const result=await splitLayerByMask(p,'source',area,loaded,{name:'飘带',pivot:{x:0,y:3},tip:{x:2,y:8},parentId:'root'});
  const q=result.project,before=source.skin,cut=q.layers.find(l=>l.id===result.selectedLayerId),rest=q.layers.find(l=>l.id===result.remainderLayerId);
  assert.notDeepEqual(cut.skin,before);assert.notDeepEqual(rest.skin,before);
  assert.ok(cut.skin.weights.flat().some(w=>w.bone===result.selectedBoneId));
  assert.ok(rest.skin.weights.flat().some(w=>w.bone==='tip'));
  assert.deepEqual(validateProject(q),[]);
  const resources=await images(q);
  for(const state of skins)assert.deepEqual(render(q,resources,state),render(p,loaded,state));
});

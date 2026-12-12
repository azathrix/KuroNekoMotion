// Run: node --test tests/source-layers.test.mjs
// Uses @napi-rs/canvas for local pixel checks; no browser is launched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createSourceLayerProject, splitLayerByPolygon, splitLayerByMask, rasterLayer } from '../dist/source-layers.js';
import {newPreset,insertEffect} from '../dist/asset-model.js';
import { computeBoneMatrices, renderCharacter, samplePose, validateProject } from '../dist/engine.js';

const require = createRequire(import.meta.url);
let graphics;
try { graphics = require('@napi-rs/canvas'); }
catch (error) {
  if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) throw error;
  graphics = require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, '@napi-rs/canvas'));
}
globalThis.document = { createElement(tag) {
  if (tag !== 'canvas') throw new Error(`Unexpected test element: ${tag}`);
  return graphics.createCanvas(1, 1);
} };

function artwork(width = 32, height = 40, state = 0) {
  const canvas = graphics.createCanvas(width, height), context = canvas.getContext('2d');
  const pixels = context.createImageData(width, height);
  for (let y = 3; y < height - 3; y++) {
    for (let x = 3; x < width - 3; x++) {
      const offset = (y * width + x) * 4;
      pixels.data[offset] = (x * 7 + state * 53) % 256;
      pixels.data[offset + 1] = (y * 5 + state * 37) % 256;
      pixels.data[offset + 2] = (x * 3 + y * 2 + state * 71) % 256;
      pixels.data[offset + 3] = (x + y) % 11 === 0 ? 0 : (x + y) % 5 === 0 ? 128 : 255;
      if (state === 2 && x < 7 && y > 20) pixels.data[offset + 3] = 0;
    }
  }
  context.putImageData(pixels, 0, 0);
  return canvas.toDataURL('image/png');
}

async function imagesFor(project) {
  const entries = await Promise.all(Object.entries(project.textures).map(async ([id, texture]) => [id, await graphics.loadImage(texture.src)]));
  return Object.fromEntries(entries);
}

function render(project, images, appearance = 'normal', width = 128, height = 128, scale = 1) {
  const canvas = graphics.createCanvas(width, height), context = canvas.getContext('2d');
  context.scale(scale, scale);
  renderCharacter(context, project, {}, null, { textureImages: images, appearance, drawBones: false });
  return context.getImageData(0, 0, width, height).data;
}

function difference(a, b) {
  let alpha = 0, premultiplied = 0, rgba = 0, differingPixels = 0;
  assert.equal(a.length, b.length);
  for (let offset = 0; offset < a.length; offset += 4) {
    let differs = false;
    alpha = Math.max(alpha, Math.abs(a[offset + 3] - b[offset + 3]));
    for (let channel = 0; channel < 4; channel++) {
      if (a[offset + channel] !== b[offset + channel]) differs = true;
      if (a[offset + 3] || b[offset + 3]) rgba = Math.max(rgba, Math.abs(a[offset + channel] - b[offset + channel]));
      if (channel < 3) premultiplied = Math.max(premultiplied,
        Math.abs(a[offset + channel] * a[offset + 3] / 255 - b[offset + channel] * b[offset + 3] / 255));
    }
    if (differs) differingPixels++;
  }
  return { alpha, premultiplied, rgba, differingPixels };
}

function assertExactPixels(before, after, message) {
  const result = difference(before, after);
  assert.equal(result.alpha, 0, `${message}: alpha changed ${JSON.stringify(result)}`);
  assert.equal(result.premultiplied, 0, `${message}: visible pixels changed ${JSON.stringify(result)}`);
}

function fixture() {
  const project = createSourceLayerProject({ src: artwork(), width: 32, height: 40, name: '原图测试', presetType: 'character' });
  project.textures.light = { src: artwork(32, 40, 1), width: 32, height: 40 };
  project.textures.heavy = { src: artwork(32, 40, 2), width: 32, height: 40 };
  project.appearances.light.texture = 'light'; project.appearances.heavy.texture = 'heavy';
  project.layers[0].appearanceLinked = true;
  return project;
}

const diagonal = [{ x: 2.3, y: 2.1 }, { x: 25.7, y: 5.6 }, { x: 11.6, y: 37.2 }, { x: 1.5, y: 32.8 }];

test('new project keeps original dimensions, image, and position with only a still clip', () => {
  const src = artwork(31, 47), project = createSourceLayerProject({ src, width: 31, height: 47, name: '输入图' });
  assert.deepEqual(validateProject(project), []);
  assert.deepEqual(project.canvas, { width: 31, height: 47 });
  assert.equal(project.asset.src, src); assert.equal(project.textures.normal.src, src);
  assert.deepEqual(project.bones.map(n=>[n.id,n.kind,n.parent]),[['root','group',null],['source_image','sprite','root']]);
  assert.equal(project.bones[0].name,'预设根');assert.deepEqual(project.bones[0].preset,{type:'generic'});
  assert.equal(project.layers.length, 1);assert.equal(project.layers[0].bone,'source_image');
  assert.equal(project.selectedBone,'source_image');assert.equal(project.selectedLayer,'source');
  assert.equal(project.layers[0].x, 0); assert.equal(project.layers[0].y, 0);
  assert.equal(project.layers[0].width, 31); assert.equal(project.layers[0].height, 47);
  assert.equal(project.animations.length, 1); assert.equal(project.animations[0].id, 'idle');
  assert.deepEqual(project.animations[0].tracks, {}); assert.deepEqual(project.animations[0].events, []);
  assert.deepEqual(project.appearances,{normal:{name:'默认外观',texture:'normal',src:null}});
});

test('initial source layer renders the exact original pixels', async () => {
  const project = createSourceLayerProject({ src: artwork(), width: 32, height: 40 });
  const images = await imagesFor(project);
  const canvas = graphics.createCanvas(128, 128), context = canvas.getContext('2d');
  context.drawImage(images.normal, 0, 0);
  assertExactPixels(context.getImageData(0, 0, 128, 128).data, render(project, images), 'original image');
});

test('generic source splitting preserves declared skins without inventing damage variants', async () => {
  const project=createSourceLayerProject({src:artwork(),width:32,height:40});
  project.appearances.night={name:'夜间',texture:'night'};
  project.textures.night={src:artwork(32,40,1),width:32,height:40};
  project.layers[0].appearanceLinked=true;
  const images=await imagesFor(project),before={normal:render(project,images),night:render(project,images,'night')};
  const result=await splitLayerByPolygon(project,'source',diagonal,images),outputImages=await imagesFor(result.project);
  assert.deepEqual(Object.keys(result.project.appearances),['normal','night']);
  for(const id of result.addedLayerIds){
    const layer=result.project.layers.find(layer=>layer.id===id);
    assert.deepEqual(Object.keys(layer.textureOverrides),['normal','night']);
  }
  for(const id of ['normal','night'])assertExactPixels(before[id],render(result.project,outputImages,id),id);
  assert.deepEqual(validateProject(result.project),[]);
});

test('an embedded preset splits every owner skin, retains its scope and keeps new joints inside that owner',async()=>{
  const source=createSourceLayerProject({src:artwork(),width:32,height:40});
  source.textures.dawn={src:artwork(32,40,1),width:32,height:40};
  source.textures.dusk={src:artwork(32,40,2),width:32,height:40};
  source.textures.override={src:artwork(32,40,3),width:32,height:40};
  source.appearances={dawn:{name:'晨光',texture:'dawn'},dusk:{name:'暮色',texture:'dusk'}};source.appearance='dusk';
  source.layers[0].appearanceLinked=true;source.layers[0].textureOverrides={dusk:'override'};
  const project=newPreset('scene','Main',32,40),owner=insertEffect(project,source,{parent:'root',clipId:'idle',at:0,x:16,y:20});
  const layer=project.layers[0],images=await imagesFor(project),beforeDocument=structuredClone(project);
  const scopedRender=(p,loaded,id)=>{
    const view=structuredClone(p);view.bones.find(node=>node.id===owner).preset.appearance=id;
    return render(view,loaded,'normal');
  };
  const before=Object.fromEntries(['dawn','dusk'].map(id=>[id,scopedRender(project,images,id)]));
  await assert.rejects(splitLayerByPolygon(project,layer.id,diagonal,images,{parentId:'root'}),/外观根内/);
  assert.deepEqual(project,beforeDocument);
  const result=await splitLayerByPolygon(project,layer.id,diagonal,images),outputImages=await imagesFor(result.project);
  assert.equal(result.project.bones.find(node=>node.id===result.selectedBoneId).parent,layer.bone);
  for(const id of result.addedLayerIds){
    const part=result.project.layers.find(layer=>layer.id===id);
    assert.equal(part.appearanceRoot,owner);assert.deepEqual(Object.keys(part.textureOverrides),['dawn','dusk']);
    assert.equal(result.project.textures[part.texture].name, `${part.name} · 默认外观`);
    for(const [appearance,texture] of Object.entries(part.textureOverrides))assert.equal(result.project.textures[texture].name, `${part.name} · ${source.appearances[appearance].name}`);
  }
  for(const id of ['dawn','dusk'])assertExactPixels(before[id],scopedRender(result.project,outputImages,id),id);
  const raster=rasterLayer(result.project,result.remainderLayerId,outputImages);
  const next=await splitLayerByMask(result.project,result.remainderLayerId,{...raster,data:new Uint8Array(raster.width*raster.height).fill(1)},outputImages,{newBone:false});
  assert.equal(next.project.layers.find(layer=>layer.id===next.selectedLayerId).appearanceRoot,owner);
  const nextImages=await imagesFor(next.project);
  for(const id of ['dawn','dusk'])assertExactPixels(before[id],scopedRender(next.project,nextImages,id),id+' after another split');
  assert.deepEqual(validateProject(next.project),[]);assert.deepEqual(project,beforeDocument);
});

test('diagonal split preserves every visible source pixel in all three appearances', async () => {
  const project = fixture(), beforeDocument = JSON.stringify(project), images = await imagesFor(project);
  const before = Object.fromEntries(['normal', 'light', 'heavy'].map(id => [id, render(project, images, id)]));
  const result = await splitLayerByPolygon(project, 'source', diagonal, images, { name: '左侧部件' });
  const afterImages = await imagesFor(result.project);
  assert.deepEqual(validateProject(result.project), []);
  assert.equal(JSON.stringify(project), beforeDocument, 'input document was mutated');
  assert.equal(result.project.layers.find(l => l.id === 'source').visible, false);
  assert.equal(result.project.textures.normal.src, project.textures.normal.src, 'original texture was changed');
  assert.ok(result.remainderLayerId); assert.equal(result.addedLayerIds.length, 2);
  assert.equal(result.project.layers.find(l => l.id === result.selectedLayerId).name, '左侧部件');
  for (const id of ['normal', 'light', 'heavy']) assertExactPixels(before[id], render(result.project, afterImages, id), id);
  // No source pixel belongs to both pieces: feathered complementary masks would fail here.
  const pieces = result.addedLayerIds.map(id => ({ ...result.project, layers: result.project.layers.filter(l => l.id === id) }));
  const a = render(pieces[0], afterImages), b = render(pieces[1], afterImages);
  for (let offset = 3; offset < a.length; offset += 4) assert.ok(!(a[offset] && b[offset]), 'selected and remainder overlap at an alpha edge');
});

test('a second split retains the first part and the new remainder without losing pixels', async () => {
  const original = fixture(), originalImages = await imagesFor(original);
  const first = await splitLayerByPolygon(original, 'source', [{ x: 0, y: 0 }, { x: 14, y: 0 }, { x: 14, y: 40 }, { x: 0, y: 40 }], originalImages, {name:'衣摆'});
  const firstImages = await imagesFor(first.project);
  const second = await splitLayerByPolygon(first.project, first.remainderLayerId,
    [{ x: 14, y: 0 }, { x: 32, y: 0 }, { x: 32, y: 19 }, { x: 14, y: 19 }], firstImages, {name:'持剑手与剑'});
  const secondImages = await imagesFor(second.project);
  assert.ok(second.remainderLayerId);
  assert.equal(second.project.layers.filter(l => l.visible !== false).length, 3);
  assert.equal(second.project.layers.find(l => l.id === first.selectedLayerId).visible, true);
  assert.equal(first.project.layers.find(l => l.id === first.remainderLayerId).name, '原始图片 · 余片');
  assert.equal(second.project.layers.find(l => l.id === second.remainderLayerId).name, '原始图片 · 余片 2');
  for (const result of [first, second]) for (const id of result.addedLayerIds) {
    const layer = result.project.layers.find(l => l.id === id);
    for (const [appearance, texture] of Object.entries(layer.textureOverrides)) {
      const name = result.project.textures[texture].name;
      assert.equal(name, `${layer.name} · ${original.appearances[appearance].name}`);
      assert.doesNotMatch(name, /texture_|余片余片/);
    }
  }
  for (const appearance of ['normal', 'light', 'heavy']) {
    assertExactPixels(render(original, originalImages, appearance), render(second.project, secondImages, appearance), `continuous ${appearance}`);
  }
});

test('new bone inherits the actual old bone, including existing animation', async () => {
  const project = fixture();
  project.bones.push({ id: 'arm', name: '已绑定手臂', kind:'bone', parent: 'root', x: 8, y: 7, tipX: 15, tipY: 24, locked: false, visible: true });
  project.layers[0].bone = 'arm';
  project.animations[0].tracks = {
    root: [{ time: 0, rotation: 12, x: 3, y: -2 }, { time: 1, rotation: -20, x: 5, y: 7 }],
    arm: [{ time: 0, rotation: -25, x: 1, y: 2 }, { time: 1, rotation: 40, x: 0, y: 0 }]
  };
  const result = await splitLayerByPolygon(project, 'source', diagonal, await imagesFor(project));
  const layer = result.project.layers.find(l => l.id === result.selectedLayerId);
  const bone = result.project.bones.find(b => b.id === layer.bone);
  assert.equal(bone.parent, 'arm');assert.equal(bone.kind,'bone');
  assert.equal(result.project.layers.find(l => l.id === result.remainderLayerId).bone, 'arm');
  assert.deepEqual(result.project.animations, project.animations, 'split invented or modified animation');
  for (const time of [0, .25, .7]) {
    const pose = samplePose(result.project, 'idle', time), matrices = computeBoneMatrices(result.project, pose);
    for (let index = 0; index < 6; index++) assert.ok(Math.abs(matrices[bone.id][index] - matrices.arm[index]) < 1e-10);
  }
});

test('newBone:false keeps the old bone and full-image selection has no fake empty remainder', async () => {
  const project = fixture();
  const result = await splitLayerByPolygon(project, 'source', [{ x: -5, y: -5 }, { x: 40, y: -5 }, { x: 40, y: 50 }, { x: -5, y: 50 }], await imagesFor(project), { newBone: false });
  assert.equal(result.project.bones.length, project.bones.length);
  assert.equal(result.project.layers.find(l => l.id === result.selectedLayerId).bone, 'source_image');
  assert.equal(result.remainderLayerId, null); assert.equal(result.addedLayerIds.length, 1);
  assertExactPixels(render(project, await imagesFor(project)), render(result.project, await imagesFor(result.project)), 'full selection');
});

test('same-z neighbors keep their ordering when a layer is split', async () => {
  const project = fixture();
  project.textures.overlay = { src: artwork(32, 40, 3), width: 32, height: 40 };
  project.layers.push({ ...structuredClone(project.layers[0]), id: 'overlay', name: '上方遮挡', texture: 'overlay', appearanceLinked: false, x: 10, y: 10, opacity: .6 });
  const images = await imagesFor(project), before = render(project, images);
  const result = await splitLayerByPolygon(project, 'source', diagonal, images);
  assert.equal(result.project.layers.at(-1).id, 'overlay');
  assert.equal(result.project.layers.find(l => l.id === result.selectedLayerId).z, project.layers[0].z);
  assertExactPixels(before, render(result.project, await imagesFor(result.project)), 'layer ordering');
});

test('rotated, scaled, translated, translucent layer remains in its bind coordinates', async () => {
  const project = fixture();
  project.canvas = { width: 96, height: 96 };
  Object.assign(project.layers[0], { x: 24.25, y: 18.6, width: 48, height: 32, rotation: 37, opacity: .63 });
  const images = await imagesFor(project);
  const before = Object.fromEntries(['normal', 'light', 'heavy'].map(id => [id, render(project, images, id)]));
  const result = await splitLayerByPolygon(project, 'source', [{ x: 8, y: 0 }, { x: 49, y: 0 }, { x: 49, y: 96 }, { x: 8, y: 96 }], images);
  const afterImages = await imagesFor(result.project);
  const selected = result.project.layers.find(l => l.id === result.selectedLayerId);
  assert.equal(selected.rotation, 0); assert.equal(selected.opacity, 1);
  assert.equal(selected.sourceSplit.originalRotation, 37); assert.equal(selected.sourceSplit.originalOpacity, .63);
  for (const appearance of ['normal', 'light', 'heavy']) {
    const delta = difference(before[appearance], render(result.project, afterImages, appearance));
    // One premultiplied 8-bit unit tolerates the PNG round trip of a transformed raster.
    assert.ok(delta.alpha <= 1 && delta.premultiplied <= 1.01, `${appearance}: ${JSON.stringify(delta)}`);
  }
});

test('invalid, empty, or locked selections fail without changing the original project', async () => {
  const project = fixture(), snapshot = JSON.stringify(project), images = await imagesFor(project);
  await assert.rejects(splitLayerByPolygon(project, 'source', [{ x: 200, y: 200 }, { x: 210, y: 200 }, { x: 210, y: 220 }], images), /没有覆盖/);
  await assert.rejects(splitLayerByPolygon(project, 'source', [{ x: 0, y: 0 }, { x: 1, y: 1 }], images), /三个点/);
  await assert.rejects(splitLayerByPolygon(project, 'missing', diagonal, images), /找不到/);
  assert.equal(JSON.stringify(project), snapshot);
  const locked = structuredClone(project); locked.layers[0].locked = true;
  await assert.rejects(splitLayerByPolygon(locked, 'source', diagonal, images), /锁定/);
});

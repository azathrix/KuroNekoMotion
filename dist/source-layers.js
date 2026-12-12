/* Pixel-preserving source-image layers. No generation, repainting, or pose template. */
import {reprojectSkin,remapSkin} from './skin-weights.js';
import { validateProject, getLayerCorners, getLayerTextureId, getLayerAppearance, renderCharacter } from './engine.js';
import {assetNames,presetRootNames} from './asset-model.js';

const copy = value => structuredClone(value);
let sequence = 0;
function uid(prefix) {
  const suffix = globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 12)
    || `${Date.now().toString(36)}${(++sequence).toString(36)}`;
  return `${prefix}_${suffix}`;
}

function validDimension(value, name) {
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name}必须是图片的实际正整数像素尺寸。`);
  return value;
}

function check(project) {
  const errors = validateProject(project);
  if (errors.length) throw new Error(`图层工程无效：${errors.join('；')}`);
}

/** Begin with the exact input image, its original dimensions, and no invented motion. */
export function createSourceLayerProject({ src, width, height, name = '新预设', presetType='generic' } = {}) {
  if (typeof src !== 'string' || !src) throw new Error('请提供原始图片。');
  if(!Object.hasOwn(assetNames,presetType))throw Error('请选择有效的预设用途。');
  validDimension(width, '宽度'); validDimension(height, '高度');
  const project = {
    format: 'atelier-motion', version: 2, renderMode: 'layers', id: uid('source_preset'), name,
    canvas: { width, height }, asset: { src, width, height },
    textures: { normal: { src, width, height, name: '原始图片' } },
    bones: [{ id: 'root', name: presetRootNames[presetType], kind: 'group', preset:{type:presetType}, parent: null,
      x: width / 2, y: height / 2, tipX: width / 2,
      tipY: height / 2 + Math.max(1, Math.min(width, height) * .12), locked: false, visible: true },
      { id: 'source_image', name: '原始图片', kind: 'sprite', parent: 'root',
        x: width / 2, y: height / 2, tipX: width / 2,
        tipY: height / 2 + Math.max(1, Math.min(width, height) * .12), locked: false, visible: true }],
    layers: [{ id: 'source', name: '原始图片', bone: 'source_image', z: 0, visible: true, locked: false,
      texture: 'normal', appearanceLinked: false, rect: { x: 0, y: 0, width, height },
      x: 0, y: 0, width, height, rotation: 0, opacity: 1 }],
    animations: [{ id: 'idle', name: '静止 · 尚未制作动作', duration: 1, loop: true, tracks: {}, events: [] }],
    appearance: 'normal',
    appearances: {
      normal: { name: presetType==='character'?'常态':'默认外观', texture: 'normal', src: null },
      ...(presetType==='character'?{
        light: { name: '轻度战损', texture: null, src: null },
        heavy: { name: '重度战损', texture: null, src: null }
      }:{})
    },
    mesh: { vertices: [], triangles: [] }, parts: [], references: [],
    selectedBone: 'source_image', selectedLayer: 'source',
    creation: { method: 'source_pixels', motionStatus: 'unanimated', preservesSourcePixels: true }
  };
  check(project);
  return project;
}

function canvas(width, height) {
  const value = typeof document !== 'undefined'
    ? document.createElement('canvas') : new OffscreenCanvas(width, height);
  value.width = width; value.height = height;
  if (!value.getContext('2d')) throw new Error('无法创建拆层画布。');
  return value;
}

function textureImage(images, id) {
  const image = images instanceof Map ? images.get(id) : images?.[id];
  if (!image || !(image.naturalWidth || image.width) || image.complete === false) {
    throw new Error(`贴图 ${id} 尚未加载，请等待图片加载完成后再拆层。`);
  }
  return image;
}

function pointsOf(value) {
  if (!Array.isArray(value) || value.length < 3) throw new Error('请用至少三个点圈选部件。');
  const points = value.map(point => {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) throw new Error('选区包含无效坐标。');
    return { x: point.x, y: point.y };
  });
  const unique = new Set(points.map(point => `${point.x}/${point.y}`));
  if (unique.size < 3) throw new Error('选区需要至少三个不同的点。');
  let area = 0;
  for (let index = 0; index < points.length; index++) {
    const a = points[index], b = points[(index + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  if (Math.abs(area) < .000001) throw new Error('选区面积为零，请重新圈选。');
  return points;
}

function rasterBounds(project, layer, pad = 0) {
  const corners = getLayerCorners(project, {}, layer);
  const x = Math.floor(Math.min(...corners.map(p => p.x))) - pad;
  const y = Math.floor(Math.min(...corners.map(p => p.y))) - pad;
  const right = Math.ceil(Math.max(...corners.map(p => p.x))) + pad;
  const bottom = Math.ceil(Math.max(...corners.map(p => p.y))) + pad;
  if (![x, y, right, bottom].every(Number.isSafeInteger)) throw new Error('图层位置超出有效像素范围。');
  const width = Math.max(1, right - x), height = Math.max(1, bottom - y);
  if (width > 16384 || height > 16384 || width * height > 32000000) {
    throw new Error('当前图层的像素范围过大，请先缩小图层或原始图片。');
  }
  return { x, y, width, height };
}

function binaryMask(points, bounds) {
  const maskCanvas = canvas(bounds.width, bounds.height);
  const context = maskCanvas.getContext('2d', { willReadFrequently: true });
  context.translate(-bounds.x, -bounds.y);
  context.beginPath();
  for (const [index, point] of points.entries()) {
    if (index === 0) context.moveTo(point.x, point.y); else context.lineTo(point.x, point.y);
  }
  context.closePath(); context.fillStyle = '#fff'; context.fill('evenodd');
  const rgba = context.getImageData(0, 0, bounds.width, bounds.height).data;
  const mask = new Uint8Array(bounds.width * bounds.height);
  // A pixel belongs to exactly one piece. Two feathered source-over masks would lose alpha.
  for (let index = 0; index < mask.length; index++) mask[index] = rgba[index * 4 + 3] >= 128 ? 1 : 0;
  return mask;
}

function emptyBounds() { return { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity }; }
function include(bounds, x, y) {
  bounds.x = Math.min(bounds.x, x); bounds.y = Math.min(bounds.y, y);
  bounds.right = Math.max(bounds.right, x); bounds.bottom = Math.max(bounds.bottom, y);
}
function paddedBounds(bounds, raster) {
  if (!Number.isFinite(bounds.x)) return null;
  const x = Math.max(0, bounds.x - 1), y = Math.max(0, bounds.y - 1);
  const right = Math.min(raster.width - 1, bounds.right + 1), bottom = Math.min(raster.height - 1, bounds.bottom + 1);
  return { x, y, width: right - x + 1, height: bottom - y + 1 };
}

async function pngDataURL(value) {
  if (typeof value.toDataURL === 'function') return value.toDataURL('image/png');
  const blob = await value.convertToBlob({ type: 'image/png' });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('无法编码部件 PNG。'));
    reader.readAsDataURL(blob);
  });
}

async function cropPixels(rgba, mask, raster, crop, selected) {
  const output = canvas(crop.width, crop.height), context = output.getContext('2d');
  const pixels = context.createImageData(crop.width, crop.height);
  for (let y = 0; y < crop.height; y++) {
    for (let x = 0; x < crop.width; x++) {
      const inputPixel = (crop.y + y) * raster.width + crop.x + x;
      if (Boolean(mask[inputPixel]) !== selected) continue;
      const source = inputPixel * 4, target = (y * crop.width + x) * 4;
      pixels.data[target] = rgba[source]; pixels.data[target + 1] = rgba[source + 1];
      pixels.data[target + 2] = rgba[source + 2]; pixels.data[target + 3] = rgba[source + 3];
    }
  }
  context.putImageData(pixels, 0, 0);
  return pngDataURL(output);
}

/**
 * Split the current layer at BIND pose, in character/world pixel coordinates.
 * Every rendered pixel goes to the selected part OR the remainder. No AI is involved.
 * Existing static transforms and opacity are rasterized once; source data stays hidden.
 * Returns a new document and IDs for editor selection, without mutating the input.
 */
export async function splitLayerByPolygon(project, layerId, worldPoints, textureImages, options = {}) {
  const source = editableSource(project, layerId);
  const points = pointsOf(worldPoints), raster = rasterBounds(project, source, 2);
  return partition(project, source, textureImages, raster, binaryMask(points, raster), options, points);
}

function editableSource(project, layerId) {
  if (project?.version !== 2 || project.renderMode !== 'layers') throw new Error('请先把原图打开为图层工程。');
  check(project);
  const source = project.layers.find(layer => layer.id === layerId);
  if (!source) throw new Error('找不到要拆分的图层。');
  if (source.locked) throw new Error('图层已锁定，请先解锁。');
  if ((source.opacity ?? 1) <= 0) throw new Error('当前图层完全透明，请先恢复不透明度再拆分。');
  return source;
}

function visibleSource(project, layerId) {
  const source = editableSource(project, layerId);
  if (source.visible === false) throw new Error('图层已隐藏，请先显示要拆分的图层。');
  return source;
}

function rasterTexture(project, source, textureImages, id, raster) {
  const image = textureImage(textureImages, id);
  const bitmap = canvas(raster.width, raster.height), context = bitmap.getContext('2d');
  context.save();
  context.translate(-raster.x, -raster.y);
  const single = { ...project, layers: [{ ...source, texture: id, textureOverrides: {}, appearanceLinked: false, visible: true }] };
  const result = renderCharacter(context, single, {}, null, { textureImages: { [id]: image }, drawBones: false, fallback: false });
  context.restore();
  if (!result.ready) throw new Error(`无法读取图层贴图 ${id}。`);
  return bitmap;
}

/** Isolated bind-pose selection raster: main normal skin, or the child preset's selected skin. Canvas pixel (0,0) starts at world (x,y). */
export function rasterLayer(project, layerId, textureImages) {
  const source = visibleSource(project, layerId), raster = rasterBounds(project, source);
  const id = getLayerTextureId(project, source, 'normal');
  return { ...raster, canvas: rasterTexture(project, source, textureImages, id, raster) };
}

/** One byte per pixel, nonzero selects. Only the overlap with the layer can be cut. */
export async function splitLayerByMask(project, layerId, selection, textureImages, options = {}) {
  const source = visibleSource(project, layerId), raster = rasterBounds(project, source);
  const { x, y, width, height, data } = selection || {};
  if (![x,y,width,height,x+width,y+height].every(Number.isSafeInteger) || width < 1 || height < 1 ||
      !(data instanceof Uint8Array || data instanceof Uint8ClampedArray) || data.length !== width * height) {
    throw new Error('选区需要整数位置、有效宽高和每个像素一个字节的蒙版。');
  }
  const left = Math.max(x, raster.x), right = Math.min(x + width, raster.x + raster.width);
  const top = Math.max(y, raster.y), bottom = Math.min(y + height, raster.y + raster.height);
  if (left >= right || top >= bottom) throw new Error('选区没有覆盖当前图层。');
  // Snapshot the edited bytes before PNG preparation yields to the UI.
  const mask = new Uint8Array(raster.width * raster.height);
  for (let row = top; row < bottom; row++) {
    const start = (row - y) * width + left - x;
    mask.set(data.subarray(start, start + right - left), (row - raster.y) * raster.width + left - raster.x);
  }
  if (!mask.some(Boolean)) throw new Error('选区没有覆盖当前图层，请先选择要拆出的部件。');
  return partition(project, source, textureImages, raster, mask, options);
}

function jointOptions(project, source, options) {
  if (options.newBone === false) return null;
  const parent = options.parentId ?? source.bone;
  if (!project.bones.some(bone => bone.id === parent)) throw new Error('找不到父骨骼，请重新选择。');
  if(source.appearanceRoot){
    const seen=new Set();let node=project.bones.find(bone=>bone.id===parent);
    while(node&&!seen.has(node.id)){seen.add(node.id);node=project.bones.find(bone=>bone.id===node.parent);}
    if(!seen.has(source.appearanceRoot))throw Error('新关节的父节点必须位于当前部件的预设外观根内。');
  }
  const point = (value, label) => {
    if (value == null) return null;
    if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) throw new Error(`${label}坐标无效。`);
    return { x: value.x, y: value.y };
  };
  const pivot = point(options.pivot, '关节起点'), tip = point(options.tip, '关节末端');
  if (pivot && tip && Math.hypot(pivot.x - tip.x, pivot.y - tip.y) < 1e-6) throw new Error('关节起点和末端不能重合。');
  return { pivot, tip, parent };
}

async function partition(project, source, textureImages, raster, mask, options, points = null) {
  const layerId = source.id, sourceIndex = project.layers.indexOf(source);
  const joint = jointOptions(project, source, options);
  const selectedName = typeof options.name === 'string' && options.name.trim() ? options.name.trim() : `${source.name || '图层'} · 部件`;
  const context=getLayerAppearance(project,source),catalog=context.catalog;
  const appearances = [...new Set([...Object.keys(catalog), ...Object.keys(source.textureOverrides || {})])];
  if(!appearances.length)appearances.push(context.id);
  // A render override changes only the main preset. Enumerating a child
  // preset's skins must resolve each entry in its own catalog explicitly.
  const appearanceTextures = Object.fromEntries(appearances.map(id => [id, source.textureOverrides?.[id] ||
    (source.appearanceLinked!==false?catalog[id]?.texture:null) || source.texture || 'normal']));
  const baseTexture = source.texture || 'normal';
  const variantIds = [...new Set([baseTexture, ...Object.values(appearanceTextures)])];
  const variants = new Map(), selectedBounds = emptyBounds(), remainderBounds = emptyBounds();
  for (const id of variantIds) {
    const context = rasterTexture(project, source, textureImages, id, raster).getContext('2d');
    let rgba;
    try { rgba = context.getImageData(0, 0, raster.width, raster.height).data; }
    catch (_) { throw new Error('无法读取图片像素。请把图片作为本地文件重新导入后再拆层。'); }
    variants.set(id, rgba);
    for (let index = 0; index < mask.length; index++) {
      if (!rgba[index * 4 + 3]) continue;
      include(mask[index] ? selectedBounds : remainderBounds, index % raster.width, Math.floor(index / raster.width));
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  const selectedCrop = paddedBounds(selectedBounds, raster), remainderCrop = paddedBounds(remainderBounds, raster);
  if (!selectedCrop) throw new Error('选区没有覆盖可见像素，请圈选部件后重试。');
  const output = copy(project), selectedId = uid('part'), remainderId = remainderCrop ? uid('remainder') : null;
  const makeLayer = (id, name, crop) => ({ ...copy(source), id, name, locked: false, visible: source.visible !== false,
    x: raster.x + crop.x, y: raster.y + crop.y, width: crop.width, height: crop.height,
    rect: { x: 0, y: 0, width: crop.width, height: crop.height }, rotation: 0, opacity: 1,
    appearanceLinked: false, textureOverrides: {},
    sourceSplit: { sourceLayerId: layerId, method: 'binary_pixel_partition', ...(points ? { polygon: copy(points) } : { selection: 'mask' }),
      originalRotation: source.rotation || 0, originalOpacity: source.opacity ?? 1,
      bindRasterOrigin: { x: raster.x, y: raster.y } }
  });
  const selectedLayer = makeLayer(selectedId, selectedName, selectedCrop);
  const restName=(source.name || '图层').replace(/(?: · 余片(?: [0-9]+)?)+$/,'');
  const restNumber=source.sourceSplit?.restNumber ? source.sourceSplit.restNumber+1 : 1;
  const remainderLayer = remainderCrop ? makeLayer(remainderId, restName+' · 余片'+(restNumber>1?' '+restNumber:''), remainderCrop) : null;
  if(remainderLayer)remainderLayer.sourceSplit.restNumber=restNumber;
  const selectedVariants = {}, remainderVariants = {};
  for (const [id, rgba] of variants) {
    const appearanceName = Object.entries(appearanceTextures)
      .map(([appearance, texture]) => texture === id ? catalog[appearance]?.name : null)
      .find(name => typeof name === 'string' && name.trim())?.trim() || '默认外观';
    const selectedTexture = uid('texture_part');
    output.textures[selectedTexture] = { src: await cropPixels(rgba, mask, raster, selectedCrop, true),
      width: selectedCrop.width, height: selectedCrop.height, name: `${selectedName} · ${appearanceName}` };
    selectedVariants[id] = selectedTexture;
    if (remainderLayer) {
      const remainderTexture = uid('texture_remainder');
      output.textures[remainderTexture] = { src: await cropPixels(rgba, mask, raster, remainderCrop, false),
        width: remainderCrop.width, height: remainderCrop.height, name: `${remainderLayer.name} · ${appearanceName}` };
      remainderVariants[id] = remainderTexture;
    }
  }
  selectedLayer.texture = selectedVariants[baseTexture];
  if (remainderLayer) remainderLayer.texture = remainderVariants[baseTexture];
  for (const [appearance, id] of Object.entries(appearanceTextures)) {
    selectedLayer.textureOverrides[appearance] = selectedVariants[id];
    if (remainderLayer) remainderLayer.textureOverrides[appearance] = remainderVariants[id];
  }
  if (joint) {
    const boneId = uid('joint'), x = joint.pivot?.x ?? selectedLayer.x + selectedLayer.width / 2;
    const y = joint.pivot?.y ?? selectedLayer.y + Math.min(1, selectedLayer.height / 2);
    const tipX = joint.tip?.x ?? x, tipY = joint.tip?.y ?? y + Math.max(1, selectedLayer.height - 2);
    if (Math.hypot(x - tipX, y - tipY) < 1e-6) throw new Error('关节起点和末端不能重合。');
    output.bones.push({ id: boneId, name: joint.pivot && joint.tip ? selectedName : `${selectedName} · 关节待校准`, kind: 'bone', parent: joint.parent,
      x, y, tipX, tipY, visible: true, locked: false });
    selectedLayer.bone = boneId;
  }
  if(source.skin){
    selectedLayer.skin=remapSkin(reprojectSkin(source.skin,source,selectedLayer),source.bone,selectedLayer.bone);
    if(remainderLayer)remainderLayer.skin=reprojectSkin(source.skin,source,remainderLayer);
  }
  output.layers[sourceIndex].visible = false;
  const added = [...(remainderLayer ? [remainderLayer] : []), selectedLayer];
  // Same z and insertion position preserve the source layer's order against all other layers.
  output.layers.splice(sourceIndex + 1, 0, ...added);
  output.selectedLayer = selectedId; output.selectedBone = selectedLayer.bone;
  check(output);
  return { project: output, addedLayerIds: added.map(layer => layer.id), selectedLayerId: selectedId, selectedBoneId: selectedLayer.bone,
    remainderLayerId: remainderId, sourceLayerId: layerId };
}

import {addNode, fresh, nodeOf, assetNames, typeOf, sceneOrigin} from './asset-model.js';
import {refreshSceneInstances} from './scene-model.js';
import {forEachImageTexture} from './image-tracks.js';
import {forEachFxTexture} from './fx-diagnostics.js';

export const RESOURCE_MIME = 'application/x-atelier-resource';
export const MAX_RESOURCE_PLACEMENT = 40;
export const resourceKinds = {texture:'纹理', material:'特效材质', scene:'预设', reference:'参考图'};
const own = (value, key) => Object.hasOwn(value || {}, key);
const cleanName = value => {
  const name = String(value ?? '').trim();
  if (!name || name.length > 120 || /[\r\n\u0000]/.test(name)) throw Error('资源名称需要是 1 到 120 个字的单行文字。');
  return name;
};
export const resourceKey = resource => resource ? `${resource.kind}:${resource.id}` : '';
export const resourceDocumentKey = project => JSON.stringify([project.id || '', project.sceneLibraryId || '', project.editorSceneResource || '']);

function isCarrierTexture(project, id) {
  const texture = project.textures?.[id];
  const layers = (project.layers || []).filter(layer => layer.texture === id || Object.values(layer.textureOverrides || {}).includes(id));
  return texture?.width === 1 && texture?.height === 1 && layers.length > 0 && layers.every(layer => layer.carrier);
}

// Build this once for a browser listing, rather than scanning every picture
// key again for each texture in a sequence. Single-item queries stay local.
function imageUsages(project,only){
  const byTexture=new Map();
  let layers;
  forEachImageTexture(project,(texture,layerId,clip,time)=>{
    if(only!==undefined&&texture!==only)return;
    layers??=new Map(project.layers.map(layer=>[layer.id,layer]));
    const layer=layers.get(layerId);if(!layer)return;
    if(!byTexture.has(texture))byTexture.set(texture,[]);
    byTexture.get(texture).push({kind:'layer',id:layerId,nodeId:layer.bone,name:layer.name||layerId,clipId:clip.id,time,detail:`图片关键帧 · ${clip.name||clip.id} · ${time} s`});
  });
  forEachFxTexture(project,(texture,field,location)=>{
    if(only!==undefined&&texture!==only)return;
    if(!byTexture.has(texture))byTexture.set(texture,[]);
    const name={mainTexture:'主纹理',maskTexture:'遮罩纹理',noiseTexture:'噪声纹理',detailTexture:'附加层纹理'}[field];
    byTexture.get(texture).push({...location,detail:`特效材质 · ${name}`});
  });
  return byTexture;
}

/** Report every dependency before allowing deletion, including nested sources. */
export function resourceUsage(project, resource, images=null) {
  const {kind, id} = resource || {}, usages = [];
  if (kind === 'texture') {
    for(const n of project.bones||[])if(n.emitter?.texture===id||n.trail?.texture===id)usages.push({kind:'node',id:n.id,nodeId:n.id,name:n.name||n.id,detail:'特效贴图'});
    for(const usage of (images??imageUsages(project,id)).get(id)||[])usages.push(usage);
    for(const node of project.bones||[])for(const [stateId,state]of Object.entries(node.preset?.appearances||{})){
      if(state?.texture===id)usages.push({kind:'node',id:node.id,nodeId:node.id,name:node.name||node.id,detail:`子预设外观 · ${state.name||stateId}`});
    }
    for (const layer of project.layers || []) {
      if (layer.texture === id) usages.push({kind:'layer', id:layer.id, nodeId:layer.bone, name:layer.name || layer.id, detail:layer.carrier ? '画布底图' : '图片节点'});
      for (const [stateId, textureId] of Object.entries(layer.textureOverrides || {})) {
        if (textureId === id) usages.push({kind:'layer', id:layer.id, nodeId:layer.bone, name:layer.name || layer.id, detail:`外观 · ${project.appearances?.[stateId]?.name || stateId}`});
      }
    }
    for (const [stateId, state] of Object.entries(project.appearances || {})) {
      if (state.texture === id) usages.push({kind:'appearance', id:stateId, name:state.name || stateId, detail:'整体外观'});
    }
  } else if (kind === 'material') {
    for(const [kind,items] of [['layer',project.layers||[]],['node',project.bones||[]]])for(const item of items)if(item.fxMaterial?.id===id){
      usages.push({kind,id:item.id,nodeId:item.bone??item.id,name:item.name||item.id,detail:'特效材质引用'});
    }
  } else if (kind === 'scene') {
    for (const node of project.bones || []) {
      if (!node.instanceOwner && node.sceneInstance?.resourceId === id) usages.push({kind:'instance', id:node.id, nodeId:node.id, name:node.name || node.id, detail:'当前预设实例'});
    }
    for (const [sourceId, source] of Object.entries(project.sceneLibrary || {})) {
      for (const node of source.scene?.bones || []) {
        if (!node.instanceOwner && node.sceneInstance?.resourceId === id) usages.push({kind:'source', id:node.id, sourceId, name:source.name || sourceId, detail:`源预设内的「${node.name || node.id}」`});
      }
    }
    if (project.editorSceneResource === id) usages.push({kind:'document', id, name:project.name || id, detail:'正在编辑的源预设'});
  }
  return usages;
}

/** Read-only view over the actual document maps; no second resource store. */
export function findResource(project, resource, images=null) {
  const {kind, id:rawId} = resource || {}, id = String(rawId ?? '');
  let entry;
  if (kind === 'texture' && own(project.textures, id)) {
    const texture = project.textures[id];
    if (!texture || texture.instanceOwner || texture.fxLinkTexture || isCarrierTexture(project, id)) return null;
    const sprites = Array.isArray(texture.sprites) ? texture.sprites : [];
    const uses = (images ?? imageUsages(project, id)).get(id) || [];
    const isFrame = texture.folder === 'Frames' || uses.some(u => u.detail?.startsWith('图片关键帧'));
    const subkind = sprites.length ? 'sheet' : isFrame ? 'frame' : 'texture';
    entry = {kind, id, name:texture.name || id, src:texture.src, width:texture.width, height:texture.height, sprites, subkind, folder:texture.folder || (subkind==='sheet'?'Sheets':subkind==='frame'?'Frames':'Textures')};
  } else if (kind === 'scene' && own(project.sceneLibrary, id)) {
    const source = project.sceneLibrary[id];
    if (!source?.scene) return null;
    entry = {kind, id, name:source.name || source.scene.name || id, width:source.scene.canvas?.width, height:source.scene.canvas?.height,
      category:assetNames[typeOf(source.scene)], revision:source.revision, nodeCount:(source.scene.bones || []).filter(n=>!n.instanceOwner).length,
      clips:(source.scene.animations || []).map(clip=>({id:clip.id, name:clip.name || clip.id, duration:clip.duration}))};
  } else if (kind === 'reference' && /^(0|[1-9]\d*)$/.test(id)) {
    const reference = project.references?.[Number(id)];
    if (!reference || typeof reference.src !== 'string') return null;
    entry = {kind, id, name:reference.name || `参考图 ${Number(id)+1}`, src:reference.src, width:reference.width, height:reference.height};
  } else if(kind==='material'&&own(project.fxMaterials,id)){
    entry={kind,id,name:project.fxMaterials[id].name||id};
  }
  if (!entry) return null;
  entry.key = resourceKey(entry);
  entry.usages = resourceUsage(project, entry, images);
  entry.canRemove = entry.usages.length === 0;
  return entry;
}

export function listResources(project, {kind='all', query=''}={}) {
  const descriptors = [
    ...Object.keys(project.textures || {}).map(id=>({kind:'texture', id})),
    ...Object.keys(project.sceneLibrary || {}).map(id=>({kind:'scene', id})),
    ...(project.references || []).map((_,index)=>({kind:'reference', id:String(index)}))
  ];
  if(kind==='material')descriptors.push(...Object.keys(project.fxMaterials||{}).map(id=>({kind,id})));
  const text = String(query).trim().toLocaleLowerCase();
  const images=kind==='all'||kind==='texture'?imageUsages(project):null;
  return descriptors.filter(item=>!project.fxEmbedded?.[item.id]&&(kind === 'all' || item.kind === kind)).map(item=>findResource(project, item, images)).filter(Boolean)
    .filter(item=>!text || `${item.name} ${item.id} ${resourceKinds[item.kind]} ${item.category || ''}`.toLocaleLowerCase().includes(text));
}

function requireResource(project, resource) {
  const item = findResource(project, resource);
  if (!item) throw Error('资源已不存在，或来自引用预设的只读缓存。请重新选择资源。');
  return item;
}
function install(target, next) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, next);
}

export function renameResource(project, resource, value) {
  const item = requireResource(project, resource), name = cleanName(value);
  if (item.readOnly) throw Error('原始设计图随当前工程保存，不能单独重命名。');
  if (name === item.name) return false;
  if (item.kind === 'texture') project.textures[item.id].name = name;
  else if(item.kind==='material'){
    if(name.length>80||Object.entries(project.fxMaterials).some(([id,value])=>id!==item.id&&value.name===name))throw Error('材质名称需为 1 到 80 个字，并且不能同名。');
    project.fxMaterials[item.id].name=name;
  }
  else if (item.kind === 'reference') project.references[Number(item.id)].name = name;
  else {
    // Library metadata contributes to instance fingerprints. Rebuild atomically,
    // including unrelated instances, instead of leaving a stale render cache.
    const next = structuredClone(project), source = next.sceneLibrary[item.id];
    source.name = name; source.scene.name = name; source.revision += 1;
    if (next.editorSceneResource === item.id) next.name = name;
    refreshSceneInstances(next); install(project, next);
  }
  return true;
}

export function removeUnusedResource(project, resource) {
  removeUnusedResources(project, [resource]);
  return true;
}

/** Validate the entire selection first. A used or stale item blocks the batch. */
export function removeUnusedResources(project, resources) {
  if (!Array.isArray(resources) || !resources.length) throw Error('请先选择需要移除的资源。');
  const items = [...new Map(resources.map(resource=>{
    const item=requireResource(project,resource);return [item.key,item];
  })).values()];
  const blocked=items.filter(item=>item.readOnly || !item.canRemove);
  if (blocked.length) throw Error(`「${blocked[0].name}」仍被 ${blocked[0].usages.length} 处使用${blocked.length>1?`，另有 ${blocked.length-1} 项无法移除`:''}。本次 ${items.length} 项资源均未移除，请先取消选择或移除对应引用。`);
  const next=structuredClone(project);
  for (const item of items) {
    if (item.kind==='texture') delete next.textures[item.id];
    else if (item.kind==='scene') delete next.sceneLibrary[item.id];
    else if(item.kind==='material')delete next.fxMaterials[item.id];
  }
  // Reference IDs are array offsets, so remove from the end to preserve identity.
  for (const index of items.filter(item=>item.kind==='reference').map(item=>Number(item.id)).sort((a,b)=>b-a)) next.references.splice(index,1);
  if (items.some(item=>item.kind==='scene')) refreshSceneInstances(next);
  install(project,next);return items.length;
}

export function textureAudit(project){
  const items=listResources(project,{kind:'texture'}),sources=new Map();
  for(const item of items){
    if(!sources.has(item.src))sources.set(item.src,[]);
    sources.get(item.src).push(item);
  }
  return items.map(item=>({...item,duplicates:sources.get(item.src).filter(other=>other!==item).map(other=>other.name)}));
}

// Match the display name or stable ID. Ambiguity or a bad crop invalidates
// the entire import, even if earlier files already decoded successfully.
export function textureReplacementPlan(project,images){
  const items=textureAudit(project),used=new Set();
  const stem=name=>name.normalize('NFC').replace(/\.(png|jpe?g|webp)$/i,'').toLowerCase();
  return images.map(image=>{
    const matches=items.filter(i=>[stem(i.name),stem(i.id)].includes(stem(image.name)));
    if(matches.length!==1)throw Error(`${image.name} · ${matches.length?'匹配多个纹理，请先重命名':'未找到同名纹理'}`);
    const [item]=matches;
    if(used.has(item.id))throw Error('重复选择 · '+item.name);
    used.add(item.id);
    if(item.width!==image.width||item.height!==image.height)throw Error(`${item.name} 需要 ${item.width} × ${item.height} 像素`);
    return {item,image};
  });
}

/** Reimport pixels without changing a shared texture's ID or any binding. */
export function replaceTextureResource(project, textureId, image) {
  const item=requireResource(project,{kind:'texture',id:textureId}), {src,width,height}=image || {};
  if (item.readOnly || project.renderMode!=='layers') throw Error('请打开当前格式的预设。');
  if (typeof src!=='string' || !src.trim() || ![width,height].every(n=>Number.isInteger(n) && n>0)) throw Error('替换图片需要有效内容与像素尺寸。');
  if (width!==item.width || height!==item.height) throw Error(`重新导入需要 ${item.width} × ${item.height} 像素；当前图片为 ${width} × ${height}。保持尺寸才能保留裁片、蒙皮和换皮映射。`);
  if (src===item.src) return false;
  project.textures[item.id]={...project.textures[item.id],src};
  return true;
}

/** Add a decoded image to Project without placing a node or duplicating bytes. */
export function addTextureResource(project, image) {
  if (project.renderMode !== 'layers' || project.version !== 2) throw Error('请先打开当前格式的预设，再导入纹理资源。');
  const {src, width, height} = image || {};
  if (typeof src !== 'string' || !src || ![width,height].every(n=>Number.isFinite(n) && n>0)) throw Error('图片需要有效内容与尺寸。');
  const match = Object.entries(project.textures || {}).find(([id,texture])=>!project.fxEmbedded?.[id] && !texture.instanceOwner && !texture.fxLinkTexture && !isCarrierTexture(project,id) && texture.src===src && texture.width===width && texture.height===height);
  if (match) return match[0];
  const name = cleanName(image.name || '图片'), id = fresh(Object.keys(project.textures || {}), 'texture');
  (project.textures ??= {})[id] = {src, width, height, name};
  return id;
}

/** Place a new sprite using an existing texture ID, never copy its image data. */
export function placeTextureResource(project, textureId, {parent, x, y, scale}={}) {
  if (project.renderMode !== 'layers' || project.version !== 2) throw Error('请先打开当前格式的预设，再放入纹理资源。');
  const texture = requireResource(project, {kind:'texture', id:textureId});
  const owner = nodeOf(project, parent || project.bones.find(node=>!node.parent)?.id);
  if (!owner) throw Error('找不到图片的父节点。');
  const size = scale ?? Math.min(1, project.canvas.width/texture.width, project.canvas.height/texture.height);
  const origin=sceneOrigin(project),px=x??owner.x??origin.x, py=y??owner.y??origin.y;
  if (![px,py,size].every(Number.isFinite) || size<=0 || ![texture.width*size,texture.height*size].every(n=>Number.isFinite(n)&&n>0)) throw Error('图片的位置和缩放需要有效数值。');
  const node = addNode(project, 'sprite', owner.id, texture.name, '', px, py);
  const layerId = fresh(project.layers, node.id);
  const z = Math.max(0, ...project.layers.map(layer=>layer.z), ...project.bones.map(bone=>bone.emitter?.z??bone.trail?.z??0))+1;
  project.layers.push({id:layerId, name:texture.name, bone:node.id, texture:texture.id, visible:true, locked:false, z,
    appearanceLinked:false, rotation:0, opacity:1, x:px-texture.width*size/2, y:py-texture.height*size/2,
    width:texture.width*size, height:texture.height*size, rect:{x:0,y:0,width:texture.width,height:texture.height}});
  return node.id;
}

export function encodeResourceDrag(project, resource) {
  const item = requireResource(project, resource);
  return JSON.stringify({version:1, document:resourceDocumentKey(project), resource:{kind:item.kind, id:item.id}});
}
export function decodeResourceDrag(project, value) {
  let data;
  try { data = JSON.parse(value); } catch { throw Error('无法读取拖动的资源，请从资源库重新拖入。'); }
  if (data?.version!==1 || data.document!==resourceDocumentKey(project)) throw Error('请先将资源导入当前工程，再拖入场景。');
  const item = requireResource(project, data.resource);
  return {kind:item.kind, id:item.id};
}

export function encodeResourceDragMany(project, resources) {
  if (!Array.isArray(resources) || !resources.length) throw Error('请先选择需要放入场景的资源。');
  const items=[...new Map(resources.map(resource=>{
    const item=requireResource(project,resource);return [item.key,{kind:item.kind,id:item.id}];
  })).values()];
  if (items.length>MAX_RESOURCE_PLACEMENT) throw Error(`每次最多放入 ${MAX_RESOURCE_PLACEMENT} 项资源。`);
  if (items.length===1) return encodeResourceDrag(project,items[0]);
  return JSON.stringify({version:2,document:resourceDocumentKey(project),resources:items});
}

export function decodeResourceDragMany(project, value) {
  let data;
  try { data=JSON.parse(value); } catch { throw Error('无法读取拖动的资源，请从资源库重新拖入。'); }
  if (data?.version===1) return [decodeResourceDrag(project,value)];
  if (data?.version!==2 || data.document!==resourceDocumentKey(project)) throw Error('请先将资源导入当前工程，再拖入场景。');
  if (!Array.isArray(data.resources) || !data.resources.length || data.resources.length>MAX_RESOURCE_PLACEMENT) throw Error(`每次需要放入 1 到 ${MAX_RESOURCE_PLACEMENT} 项资源。`);
  return [...new Map(data.resources.map(resource=>{
    const item=requireResource(project,resource);return [item.key,{kind:item.kind,id:item.id}];
  })).values()];
}

import {getLayerAppearance,validateProject} from './engine.js';
import {fresh, typeOf, subtree, selectedBranchRoots, isSpatialNode, deleteBranches, branchEditError, sceneOrigin, presetRoot} from './asset-model.js';
import {instantiateScene, refreshSceneInstances, relinkSceneInstance} from './scene-model.js';
import {sceneEditSignature} from './scene-session.js';
import {copyScene} from './scene-copy.js';
import {forEachImageTexture,retainImageTracks} from './image-tracks.js';
import {materialLinkTargets,pruneFxMaterialLinks,resolveFxMaterialLinks} from './fx-material-links.js';
import {forEachFxTexture,retainFxKeys} from './fx-diagnostics.js';

export const PROJECT_FORMAT = 'atelier-motion-project';
export const PROJECT_VERSION = 2;
const own = (value, key) => Object.hasOwn(value || {}, key);
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const clone = value => structuredClone(value);
const check = (condition, message) => { if (!condition) throw Error(message); };
const uid = prefix => prefix + '_' + crypto.randomUUID();
const localRefs = scene => (scene.bones || []).filter(node => node.sceneInstance && !node.instanceOwner);
const forbiddenIds = new Set(['__proto__', 'prototype', 'constructor']);
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 160 && !forbiddenIds.has(value) && !/[\u0000-\u001f]/.test(value);
const named = (value, fallback) => {
  const name = String(value ?? fallback ?? '').trim();
  check(name.length > 0 && name.length <= 120 && !/[\u0000-\u001f]/.test(name), '名称需要是 1 至 120 个字，不能包含换行。');
  return name;
};

export function normalizeAssetPath(value, {folder = false} = {}) {
  check(typeof value === 'string', '资源路径需要是项目内的相对路径。');
  const path = value.trim();
  if (folder && !path) return '';
  check(path && path.length <= 640 && !/^[\/\\]/.test(path) && !/[\\\u0000-\u001f]/.test(path), '资源路径需要是项目内的相对路径，不能包含反斜线或控制字符。');
  const pieces = path.split('/');
  check(pieces.every(piece => piece && piece === piece.trim() && !['.', '..'].includes(piece) && !/[<>:"|?*]/.test(piece)), '资源路径不能包含空目录、.、.. 或系统保留字符。');
  return pieces.join('/');
}
const parentPath = path => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
const leafPath = path => path.slice(path.lastIndexOf('/') + 1);
const defaultPath = name => name.replace(/[\/\\<>:"|?*]/g, '_') + '.atelier.json';

function shallowProject(project) {
  return {...project, folders:{...project.folders}, assets:{...project.assets}, documents:{...project.documents}, openTabIds:[...project.openTabIds], session:{...project.session}};
}
function requireProject(project) {
  check(object(project) && project.format === PROJECT_FORMAT && project.version === PROJECT_VERSION && object(project.assets) && object(project.documents) && object(project.folders) && Array.isArray(project.openTabIds), '请打开有效的项目工作区。');
}
function requireAsset(project, assetId) {
  requireProject(project);
  check(own(project.assets, assetId), '项目中已不存在这个预设，请从资源库重新选择。');
  return project.assets[assetId];
}
export function getDocument(project, documentId = project?.activeDocumentId) {
  requireProject(project);
  return project.documents[documentId] || null;
}
export function getDocumentForAsset(project, assetId) {
  requireProject(project);
  return Object.values(project.documents).find(document => document.assetId === assetId) || null;
}
function requireDocument(project, documentId) {
  const document = getDocument(project, documentId);
  check(document, '请先打开这个预设文档。');
  return document;
}
function sceneChecked(scene, label = '预设') {
  const errors = validateProject(scene);
  check(!errors.length, label + '无法使用：' + errors.slice(0, 3).join('；'));
  return scene;
}
function cleanScene(scene) {
  const result = copyScene(scene);
  delete result.editorSceneResource;
  return result;
}

/** The authored definition omits disposable instance output, not source nodes. */
function definition(scene, readOnly = false) {
  // Fingerprinting only rewrites the containers below. A new source, in
  // contrast, must also own its keyframes, artwork and mesh data.
  const result = readOnly ? {...scene} : cleanScene(scene);
  const ids = new Set(result.bones.filter(node => !node.instanceOwner).map(node => node.id));
  result.bones = result.bones.filter(node => ids.has(node.id));
  if (readOnly) {
    result.bones = result.bones.map(node => node.sceneInstance ? {...node, sceneInstance:{...node.sceneInstance}} : node);
    result.animations = result.animations.map(animation => ({...animation}));
  }
  for (const node of result.bones) if (node.sceneInstance) {
    delete node.sceneInstance.cache;
    delete node.preset;
  }
  result.layers = result.layers.filter(layer => !layer.instanceOwner);
  if(result.fxMaterialOwners){
    result.fxMaterials=Object.fromEntries(Object.entries(result.fxMaterials||{}).filter(([id])=>!Object.hasOwn(result.fxMaterialOwners,id)));
    delete result.fxMaterialOwners;
    if(!Object.keys(result.fxMaterials).length)delete result.fxMaterials;
  }
  retainImageTracks(result.animations,result.layers);
  retainFxKeys(result.animations,result.bones,result.layers);
  result.textures = Object.fromEntries(Object.entries(result.textures).filter(([, texture]) => !texture.instanceOwner));
  for (const animation of result.animations) {
    animation.tracks = Object.fromEntries(Object.entries(animation.tracks || {}).filter(([id]) => ids.has(id)));
    if (animation.effects) animation.effects = Object.fromEntries(Object.entries(animation.effects).filter(([id]) => ids.has(id)));
    if (animation.propertyTracks) {
      const authored = Object.fromEntries(Object.entries(animation.propertyTracks).filter(([id]) => ids.has(id)));
      if (Object.keys(authored).length) animation.propertyTracks = authored; else delete animation.propertyTracks;
    }
  }
  delete result.sceneLibrary;
  delete result.sceneLibraryId;
  if (result.selectedBone && !ids.has(result.selectedBone)) delete result.selectedBone;
  if (result.selectedLayer && !result.layers.some(layer => layer.id === result.selectedLayer)) delete result.selectedLayer;
  return result;
}

// Folder resources keep the authored placement and source IDs. Derived nodes,
// sampled child tracks and copied source scenes are rebuilt when opening them.
export function authoredProjectScene(scene) {
  if (!Object.keys(scene.sceneLibrary || {}).length) return scene;
  const result = definition(scene,true);
  if (scene.sceneLibraryId) result.sceneLibraryId = scene.sceneLibraryId;
  result.sceneLibrary = Object.fromEntries(Object.entries(scene.sceneLibrary).map(([id,entry]) =>
    [id,entry.projectAssetId ? {projectAssetId:entry.projectAssetId} : entry]));
  return result;
}

/** A dependency refresh is not an edit to the containing document. */
export function documentSignature(scene, animationCache) {
  return fingerprint(scene, animationCache);
}
export function installHydratedAsset(project, id, scene, signature) {
  const asset=project.assets[id],next=shallowProject(project);
  next.assets[id]={...asset,scene};
  for(const [key,doc] of Object.entries(project.documents)){
    if(doc.assetId!==id||doc.dirty)continue;
    signature??=documentSignature(scene);
    next.documents[key]={...doc,scene,signature,savedSignature:signature};
  }
  return next;
}
function fingerprint(scene, animationCache) {
  const result = definition(scene, true);
  for (const node of localRefs(result)) {
    const entry = scene.sceneLibrary?.[node.sceneInstance.resourceId];
    node.sceneInstance.resourceId = entry?.projectAssetId || node.sceneInstance.resourceId;
  }
  return sceneEditSignature(result, scene.animations, animationCache);
}
// Cache only owned, immutable clips. A different node list can change which
// tracks enter the signature. Validation and arbitrary callers stay uncached.
const serializedClips = new WeakMap();
function documentRecord(asset, scene, previous = {}, {published=false, baseline, snapshot=false}={}) {
  let animationCache;
  if ((snapshot || published) && !Object.keys(scene.sceneLibrary || {}).length && scene.animations.some(a => a.meshMotion)) {
    if (!serializedClips.has(scene.bones)) serializedClips.set(scene.bones, new WeakMap());
    animationCache = serializedClips.get(scene.bones);
  }
  const signature = fingerprint(scene, animationCache);
  const savedSignature = !asset ? null : published ? signature : baseline ?? documentSignature(asset.scene);
  return {id:previous.id || uid('document'), assetId:asset?.id || null, scene, dirty:!asset || signature !== savedSignature, signature, savedSignature,
    ...(previous.suggestedFolder ? {suggestedFolder:previous.suggestedFolder} : {}),
    view:previous.view || {}, history:previous.history || {past:[], future:[]}};
}

/** Read v17/v18 workspaces once without discarding a resource, draft or image.
 * Legacy IDs may coincide with asset IDs; from v2 they identify documents only.
 */
export function normalizeProjectWorkspace(value) {
  if (value?.version === PROJECT_VERSION) return value;
  check(value?.format === PROJECT_FORMAT && value.version === 1 && object(value.assets) && object(value.documents) && Array.isArray(value.openTabIds), '不支持的项目工作区格式。');
  const project = clone(value), referenced = new Set(), visited = new WeakSet();
  function references(scene) {
    if (!object(scene) || visited.has(scene)) return;
    visited.add(scene);
    for (const entry of Object.values(scene?.sceneLibrary || {})) {
      if (entry.projectAssetId) referenced.add(entry.projectAssetId);
      references(entry.scene);
    }
  }
  for (const asset of Object.values(project.assets)) references(asset.scene);
  for (const document of Object.values(project.documents)) references(document.scene);
  for (const [id, document] of Object.entries(project.documents)) {
    const asset = project.assets[id];
    check(asset && document.assetId === id && project.openTabIds.includes(id), '旧项目文档缺少来源资源。');
    const signature = documentSignature(document.scene), savedSignature = documentSignature(asset.scene);
    check(document.signature === signature && document.savedSignature === savedSignature && document.dirty === (signature !== savedSignature || !!asset.untitled), '旧项目文档修改状态不一致，请保留原文件并检查。');
    const detached = asset.untitled && !referenced.has(id);
    project.documents[id] = documentRecord(detached ? null : asset, document.scene, {...document, id,
      ...(detached ? {suggestedFolder:parentPath(asset.path)} : {})});
    if (detached) delete project.assets[id];
  }
  // Closed legacy resources stay available: an old untitled flag is not enough
  // evidence that their contents can safely be thrown away.
  for (const asset of Object.values(project.assets)) delete asset.untitled;
  project.version = PROJECT_VERSION;
  project.activeDocumentId = project.activeAssetId;
  delete project.activeAssetId;
  return project;
}

function folderByPath(project, path) { return Object.values(project.folders).find(folder => folder.path === path); }
function ensureFolder(project, path) {
  const normalized = normalizeAssetPath(path, {folder:true});
  let current = project.folders.root;
  if (!normalized) return current;
  let prefix = '';
  for (const name of normalized.split('/')) {
    prefix = prefix ? prefix + '/' + name : name;
    let folder = folderByPath(project, prefix);
    if (!folder) {
      check(!Object.values(project.assets).some(asset => asset.path === prefix), '该路径已被资源占用：' + prefix);
      folder = {id:uid('folder'), name, path:prefix, parentId:current.id};
      project.folders[folder.id] = folder;
    }
    current = folder;
  }
  return current;
}
function availablePath(project, path, exceptId = null) {
  const normalized = normalizeAssetPath(path);
  check(!Object.values(project.assets).some(asset => asset.id !== exceptId && asset.path === normalized) && !folderByPath(project, normalized), '该项目路径已存在，请使用其他名称：' + normalized);
  ensureFolder(project, parentPath(normalized));
  return normalized;
}
function uniquePath(project, path) {
  let candidate = normalizeAssetPath(path), index = 2;
  const suffix = candidate.endsWith('.atelier.json') ? '.atelier.json' : '', base = suffix ? candidate.slice(0, -suffix.length) : candidate;
  while (Object.values(project.assets).some(asset => asset.path === candidate) || folderByPath(project, candidate)) candidate = base + ' (' + index++ + ')' + suffix;
  return availablePath(project, candidate);
}

function usedLibrary(scene, shared = scene.sceneLibrary || {}) {
  const ids = new Set(), visiting = new Set();
  function visit(id) {
    check(!visiting.has(id), '预设存在循环引用：' + [...visiting, id].join(' → '));
    if (ids.has(id)) return;
    const entry = shared[id];
    check(object(entry?.scene), '预设缺少来源资源：' + id);
    check(visiting.size < 8, '预设嵌套最多支持 8 层，请减少引用层级。');
    visiting.add(id);
    for (const node of localRefs(entry.scene)) visit(node.sceneInstance.resourceId);
    visiting.delete(id); ids.add(id);
  }
  for (const node of localRefs(scene)) visit(node.sceneInstance.resourceId);
  return Object.fromEntries([...ids].map(id => [id, clone(shared[id])]));
}
function sourceOrigin(scene, resourceId, entry) {
  return [scene.sceneLibraryId || scene.id || '', resourceId, entry.scene.id || ''].join('\u0000');
}

/** Adopt all imported source definitions once, retaining the document's IDs. */
function adoptSources(project, scene, ownerAssetId) {
  const library = scene.sceneLibrary;
  if (!object(library) || !Object.keys(library).length) return scene;
  const result = cleanScene(scene), pending = [];
  for (const [resourceId, entry] of Object.entries(result.sceneLibrary)) {
    check(object(entry?.scene), '引用资源内容无效：' + resourceId);
    const origin = sourceOrigin(result, resourceId, entry);
    let assetId = own(project.assets, entry.projectAssetId) ? entry.projectAssetId : Object.values(project.assets).find(asset => asset.sourceOrigin === origin)?.id;
    if (!assetId) {
      assetId = uid('asset');
      const name = named(entry.name || entry.scene.name, '未命名预设');
      project.assets[assetId] = {id:assetId, kind:'preset', name, path:uniquePath(project, defaultPath(name)), revision:Math.max(1, entry.revision || 1), scene:null, sourceOrigin:origin};
      pending.push({assetId, resourceId});
    }
    entry.projectAssetId = assetId;
  }
  for (const {assetId, resourceId} of pending) {
    const entry = result.sceneLibrary[resourceId], adopted = definition(entry.scene), dependencies = usedLibrary(adopted, result.sceneLibrary);
    adopted.name = project.assets[assetId].name;
    if (Object.keys(dependencies).length) { adopted.sceneLibrary = dependencies; adopted.sceneLibraryId = result.sceneLibraryId || uid('library'); refreshSceneInstances(adopted); }
    sceneChecked(adopted, '引用预设「' + adopted.name + '」');
    project.assets[assetId] = {...project.assets[assetId], scene:adopted};
  }
  // The former source-navigation record can include its own unused resource.
  // It is not an additional asset and must never become a self reference.
  for (const [resourceId, entry] of Object.entries(result.sceneLibrary)) if (entry.projectAssetId === ownerAssetId && !localRefs(result).some(node => node.sceneInstance.resourceId === resourceId)) delete result.sceneLibrary[resourceId];
  return result;
}

function directAssetDependencies(scene) {
  return [...new Set(localRefs(scene).map(node => {
    const entry = scene.sceneLibrary?.[node.sceneInstance.resourceId];
    check(entry?.projectAssetId, '来源尚未登记到项目，请先保存或重新导入该预设：' + node.sceneInstance.resourceId);
    return entry.projectAssetId;
  }))];
}
// Reuse the same direct edges for cycle checks, navigation and invalidation.
// Derived library entries can include unused aliases. Refresh these caches as
// well, but never present them as authored instance links.
export function projectDependencies(project) {
  const forward=new Map(), reverse=new Map(), caches=new Map();
  const documentLinks=new Map(),documentUsers=new Map(),open=new Map(),materialUsers=new Map(),materialSources=new Map();
  function add(index,key,value){
    if(!index.has(key))index.set(key,new Set());
    index.get(key).add(value);
  }
  for(const {id,scene} of Object.values(project.assets)){
    const ids=directAssetDependencies(scene);
    forward.set(id,ids);
    for(const {link} of materialLinkTargets(scene))if(own(project.assets,link.sourceAssetId)){
      add(materialUsers,link.sourceAssetId,id);
      add(materialSources,id,link.sourceAssetId);
    }
    for(const source of ids)add(reverse,source,id);
    for(const entry of Object.values(scene.sceneLibrary||{}))if(entry.projectAssetId)add(caches,entry.projectAssetId,id);
  }
  for(const doc of Object.values(project.documents)){
    if(doc.assetId)open.set(doc.assetId,doc);
    const ids=new Set();
    for(const node of localRefs(doc.scene)){
      const id=doc.scene.sceneLibrary?.[node.sceneInstance.resourceId]?.projectAssetId;
      if(id&&own(project.assets,id)){ids.add(id);add(documentUsers,id,doc.id);}
    }
    for(const {link} of materialLinkTargets(doc.scene))if(own(project.assets,link.sourceAssetId))add(documentUsers,link.sourceAssetId,doc.id);
    documentLinks.set(doc.id,[...ids]);
  }
  function affected(changed){
    const ids=new Set(changed);
    for(const id of changed)for(const owner of materialUsers.get(id)||[])ids.add(owner);
    for(const id of ids)for(const owner of reverse.get(id)||[])ids.add(owner);
    const rebuild=new Set(ids);
    for(const id of ids)for(const owner of caches.get(id)||[])rebuild.add(owner);
    return rebuild;
  }
  return {forward,reverse,documentLinks,documentUsers,open,affected,materialUsers,materialSources};
}
function checkAssetGraph(project, {includeDocuments = false, index=projectDependencies(project)} = {}) {
  const visited = new Map(), visiting = [];
  function visit(id) {
    check(own(project.assets, id), '引用的项目资源已不存在：' + id);
    check(!visiting.includes(id), '预设不能循环引用：' + [...visiting, id].map(key => project.assets[key]?.name || key).join(' → '));
    if (visited.has(id)) return visited.get(id);
    check(visiting.length < 9, '预设嵌套超过 8 层，请减少引用层级。');
    visiting.push(id);
    const deps = new Set(index.forward.get(id));
    if (includeDocuments) {
      const openDoc=index.open.get(id);
      if(openDoc)for(const depId of index.documentLinks.get(openDoc.id))deps.add(depId);
    }
    let depth=0;
    for (const dependency of deps) depth=Math.max(depth,1+visit(dependency));
    check(depth<=8,'预设嵌套超过 8 层，请减少引用层级。');
    visiting.pop(); visited.set(id,depth);return depth;
  }
  for (const id of Object.keys(project.assets)) visit(id);
  return visited.keys();
}
function checkSourceMappings(project, scene, {allowEmbedded = false} = {}) {
  for (const [id, entry] of Object.entries(scene.sceneLibrary || {})) check(
    (validId(entry?.projectAssetId) && own(project.assets, entry.projectAssetId)) || (allowEmbedded && object(entry?.scene)),
    '引用资源「' + (entry?.name || id) + '」没有有效的项目来源，请重新导入该预设。');
}

/** Resolve the disposable library from authoritative saved project assets.
 * Existing cache entry IDs are never renamed, including duplicate old aliases.
 */
export function resolveProjectScene(project, scene, {allowEmbedded = false, fromHistory = false} = {}) {
  requireProject(project);
  const result = cleanScene(scene);
  resolveFxMaterialLinks(result,project.assets);
  if (!object(scene.sceneLibrary) || !Object.keys(scene.sceneLibrary).length) return result;
  const library = result.sceneLibrary, primary = new Map(), completed = new Set(), visiting = [];
  for (const [id, entry] of Object.entries(library)) {
    if (!entry?.projectAssetId || !own(project.assets, entry.projectAssetId)) {
      check(allowEmbedded && object(entry?.scene), '资源「' + (entry?.name || id) + '」尚未登记到当前项目，请重新导入。');
      continue;
    }
    if (!primary.has(entry.projectAssetId)) primary.set(entry.projectAssetId, id);
  }
  function ensure(assetId, exactId = null) {
    const asset = requireAsset(project, assetId);
    let id = exactId || primary.get(assetId);
    if (!id) { id = fresh(Object.keys(library), 'resource'); primary.set(assetId, id); library[id] = {projectAssetId:assetId}; }
    if (completed.has(id)) return id;
    check(!visiting.includes(assetId), '预设存在循环引用：' + [...visiting, assetId].map(key => project.assets[key]?.name || key).join(' → '));
    check(visiting.length < 8, '预设嵌套最多支持 8 层。');
    visiting.push(assetId);
    const source = definition(asset.scene);
    for (const node of localRefs(source)) {
      const dependency = asset.scene.sceneLibrary?.[node.sceneInstance.resourceId]?.projectAssetId;
      check(dependency, '源预设「' + asset.name + '」缺少项目依赖，请重新导入该资源。');
      node.sceneInstance.resourceId = ensure(dependency);
    }
    library[id] = {...library[id], name:asset.name, revision:asset.revision, projectAssetId:assetId, scene:source};
    visiting.pop(); completed.add(id);
    return id;
  }
  for (const [id, entry] of Object.entries({...library})) if (own(project.assets, entry.projectAssetId)) ensure(entry.projectAssetId, id);
  // An old undo entry can predate a resource deletion. Preserve a restored
  // instance as an embedded draft, without reviving its unused cache aliases.
  if(fromHistory){
    const missing=Object.keys(library).filter(id=>library[id].projectAssetId&&!own(project.assets,library[id].projectAssetId));
    if(missing.length){
      const keep=new Set(Object.keys(library).filter(id=>!missing.includes(id)));
      const include=doc=>{for(const node of localRefs(doc))keep.add(node.sceneInstance.resourceId);};
      include(result);
      for(const id of keep)if(library[id])include(library[id].scene);
      for(const id of missing){
        if(keep.has(id))delete library[id].projectAssetId;
        else delete library[id];
      }
    }
  }
  refreshSceneInstances(result);
  return sceneChecked(result);
}

export function refreshProjectReferences(project,changed=null,publishingId=null) {
  requireProject(project);
  const index=projectDependencies(project),order=checkAssetGraph(project,{index});
  const affected=changed&&index.affected(changed);
  const next = shallowProject(project);
  // A material link reads only the source scene's own published material.
  // Refresh these snapshots before rebuilding the scene-instance graph.
  for(const [id,asset] of Object.entries(project.assets)){
    if((!affected||affected.has(id))&&asset.scene.fxMaterialLinks){
      const scene=cleanScene(asset.scene);
      resolveFxMaterialLinks(scene,project.assets);
      next.assets[id]={...asset,scene};
    }
  }
  // Resolve children before their parents so a renamed action is also current
  // inside the parent's definition cached by a third, possibly closed, scene.
  for (const id of order) {
    if(affected&&!affected.has(id))continue;
    const asset=next.assets[id];
    if(Object.keys(asset.scene.sceneLibrary||{}).length)next.assets[id]={...asset,scene:resolveProjectScene(next,asset.scene)};
  }
  for (const [id, document] of Object.entries(project.documents)) {
    // The publisher installs its final document from the resolved asset below.
    if(id===publishingId)continue;
    if(affected&&!affected.has(document.assetId)&&!Object.values(document.scene.sceneLibrary||{}).some(entry=>affected.has(entry.projectAssetId))&&
      !materialLinkTargets(document.scene).some(({link})=>affected.has(link.sourceAssetId)))continue;
    const scene = document.scene.fxMaterialLinks||Object.keys(document.scene.sceneLibrary || {}).length ? resolveProjectScene(next, document.scene, {allowEmbedded:true}) : document.scene;
    next.documents[id] = documentRecord(next.assets[document.assetId], scene, document);
  }
  return next;
}

function refreshChangedAssets(previous,next,id,publishingId=null){
  const changed=new Set([id]);
  for(const key of Object.keys(next.assets))if(!own(previous.assets,key))changed.add(key);
  return refreshProjectReferences(next,changed,publishingId);
}

export function createProject(scene, {name = '未命名项目', id = uid('project'), assetId, path} = {}) {
  check(validId(id), '项目 ID 无效。');
  const project = {format:PROJECT_FORMAT, version:PROJECT_VERSION, id, name:named(name),
    folders:{root:{id:'root', name:'资源', path:'', parentId:null}}, assets:{}, documents:{}, openTabIds:[], activeDocumentId:null, session:{}};
  return scene ? addPreset(project, scene, {assetId, path, open:true}) : project;
}

/** Import a backup into a new subfolder. Its IDs may all belong to an earlier
 * copy of this very project, including the source of an unsaved instance. */
export function importProjectBundle(project, value, directory) {
  requireProject(project);
  const source = normalizeProjectWorkspace(clone(value)), errors = validateProjectWorkspace(source);
  check(!errors.length, errors[0]);
  const next = shallowProject(project);
  check(directory && !folderByPath(next, directory), '请选择新的导入目录。');
  const prefix = path => normalizeAssetPath([directory, path].filter(Boolean).join('/'), {folder:true});
  for (const folder of Object.values(source.folders)) ensureFolder(next, prefix(folder.path));
  const assets = new Map(Object.keys(source.assets).map(id => [id, uid('asset')]));
  const remapped = new WeakSet();
  function remap(scene) {
    if (remapped.has(scene)) return;
    remapped.add(scene);
    for(const link of Object.values(scene.fxMaterialLinks||{}))if(assets.has(link.sourceAssetId))link.sourceAssetId=assets.get(link.sourceAssetId);
    for (const entry of Object.values(scene.sceneLibrary || {})) {
      if (assets.has(entry.projectAssetId)) entry.projectAssetId = assets.get(entry.projectAssetId);
      else delete entry.projectAssetId;
    }
  }
  const closedViews = object(source.session?.closedTrackViews) ? source.session.closedTrackViews : null;
  if (closedViews) next.session.closedTrackViews = {...next.session.closedTrackViews};
  if(source.session?.covers)next.session.covers={...next.session.covers};
  if(Array.isArray(source.session?.poses))next.session.poses=[...(next.session.poses||[]),...clone(source.session.poses)];
  for (const asset of Object.values(source.assets)) {
    remap(asset.scene);
    const id = assets.get(asset.id);
    next.assets[id] = {id, name:asset.name, kind:'preset', path:prefix(asset.path), revision:asset.revision, scene:asset.scene};
    const grid = closedViews?.[asset.id];
    if (object(grid)) next.session.closedTrackViews[id] = grid;
    if(object(source.session?.covers?.[asset.id]))next.session.covers[id]=clone(source.session.covers[asset.id]);
  }
  for (const original of source.openTabIds) {
    const doc = source.documents[original], id = uid('document');
    remap(doc.scene);
    next.documents[id] = documentRecord(next.assets[assets.get(doc.assetId)], doc.scene,
      {id, view:doc.view, suggestedFolder:prefix(doc.suggestedFolder)});
    next.openTabIds.push(id);
    if (original === source.activeDocumentId) next.activeDocumentId = id;
  }
  // Cached instance signatures also include the source asset ID.
  return refreshProjectReferences(next, new Set(assets.values()));
}

/** A scratch document is editable and recoverable without publishing an asset. */
export function createDocument(project, scene, {documentId = uid('document'), suggestedFolder = ''} = {}) {
  requireProject(project); sceneChecked(scene);
  check(validId(documentId) && !own(project.documents, documentId), '文档 ID 无效或已存在。');
  const next = shallowProject(project), source = resolveProjectScene(next, scene, {allowEmbedded:true});
  next.documents[documentId] = documentRecord(null, source, {id:documentId, suggestedFolder:normalizeAssetPath(suggestedFolder, {folder:true})}, {snapshot:true});
  next.openTabIds.push(documentId); next.activeDocumentId = documentId;
  return next;
}

export function activateDocument(project, documentId) {
  requireDocument(project, documentId);
  return {...project, activeDocumentId:documentId};
}

export function addPreset(project, scene, {name, path, assetId = uid('asset'), open = true} = {}) {
  requireProject(project); sceneChecked(scene);
  check(validId(assetId) && !own(project.assets, assetId), '预设资源 ID 无效或已经存在。');
  const next = shallowProject(project), assetName = named(name, scene.name || '未命名预设');
  let source = cleanScene(scene); source.name = assetName;
  const formerSource = scene.editorSceneResource && source.sceneLibrary?.[scene.editorSceneResource];
  if (formerSource?.scene?.id === scene.id) formerSource.projectAssetId = assetId;
  const assetPath = path === undefined ? uniquePath(next, defaultPath(assetName)) : availablePath(next, path);
  next.assets[assetId] = {id:assetId, kind:'preset', path:assetPath, name:assetName, revision:1, scene:source};
  source = adoptSources(next, source, assetId);
  next.assets[assetId] = {...next.assets[assetId], scene:source};
  const synced = refreshChangedAssets(project,next,assetId);
  return open ? openDocument(synced, assetId) : synced;
}

export function openDocument(project, assetId) {
  const asset = requireAsset(project, assetId), next = shallowProject(project);
  const existing = getDocumentForAsset(next, assetId), documentId = existing?.id || (!own(next.documents, assetId) ? assetId : uid('document'));
  if (!existing) {
    const grid = next.session.closedTrackViews?.[assetId];
    next.documents[documentId] = publishedDocument(asset, {id:documentId, view:object(grid) ? {grid:clone(grid)} : {}});
    if (object(grid)) {
      next.session.closedTrackViews = {...next.session.closedTrackViews};
      delete next.session.closedTrackViews[assetId];
    }
  }
  if (!next.openTabIds.includes(documentId)) next.openTabIds.push(documentId);
  next.activeDocumentId = documentId;
  return next;
}

export function updateDocument(project, documentId, patch = {}) {
  const document = requireDocument(project, documentId), next = shallowProject(project);
  check(object(patch), '文档更新参数无效。');
  const context = {...document, ...(patch.view === undefined ? {} : {view:clone(patch.view)}), ...(patch.history === undefined ? {} : {history:patch.history})};
  // Only the draft changes here. Publishing or refreshing a dependency updates
  // the saved signature, and storage independently checks both signatures.
  if (patch.scene === undefined && !patch.recordedAnimation) next.documents[documentId] = context;
  else {
    let scene;
    if (patch.recordedAnimation) {
      const base = document.scene, clip = patch.recordedAnimation;
      check(!Object.keys(base.sceneLibrary || {}).length && base.animations.some(a => a.id === clip.id), '录制动作已改变，请重新选择动作。');
      scene = sceneChecked({...base, animations:base.animations.map(a => a.id === clip.id ? copyScene(clip) : a)});
    } else scene = resolveProjectScene(next, sceneChecked(patch.scene), {allowEmbedded:true});
    next.documents[documentId] = documentRecord(next.assets[document.assetId], scene, context,
      {baseline:document.savedSignature, snapshot:true});
  }
  return next;
}

function publishedDocument(asset, previous) {
  return documentRecord(asset, cleanScene(asset.scene), previous, {published:true});
}

export function saveDocument(project, documentId = project?.activeDocumentId, options = {}) {
  let next = ['scene','view','history'].some(key => options[key] !== undefined) ? updateDocument(project, documentId, options) : shallowProject(project);
  const document = requireDocument(next, documentId), asset = next.assets[document.assetId];
  if (!asset) {
    check(typeof options.path === 'string' && options.path.trim(), '首次保存请选择预设名称与资源目录。');
    const assetId = options.assetId || uid('asset');
    next = addPreset(next, document.scene, {assetId, name:options.name || document.scene.name, path:options.path, open:false});
    next.documents[documentId] = publishedDocument(next.assets[assetId], document);
    return next;
  }
  // Assigning IDs to embedded sources changes the library fingerprint. Check
  // the draft before adoption, then rebuild and verify the new cache below.
  const scene = adoptSources(next, cleanScene(sceneChecked(document.scene)), asset.id); scene.name = asset.name;
  next.assets[asset.id] = {...asset, revision:asset.revision + 1, scene};
  next = refreshChangedAssets(project,next,asset.id,documentId);
  const unchanged = document.scene.name === asset.name && !Object.keys(document.scene.sceneLibrary || {}).length;
  next.documents[documentId] = unchanged ? {...document, dirty:false, savedSignature:document.signature}
    : publishedDocument(next.assets[asset.id], document);
  return next;
}

export function saveDocumentAs(project, documentId, {name, path, assetId:newId = uid('asset')} = {}) {
  const document = requireDocument(project, documentId), source = cleanScene(document.scene);
  if (!document.assetId) return saveDocument(project, documentId, {name, path, assetId:newId});
  source.id = uid('preset');
  return addPreset(project, source, {assetId:newId, name:name || project.assets[document.assetId].name + ' 副本', path, open:true});
}

export function closeDocument(project, documentId, {discard = false} = {}) {
  const document = requireDocument(project, documentId);
  check(!document.dirty || discard, '「' + document.scene.name + '」有未保存修改，请先保存，或明确选择放弃修改。');
  const next = shallowProject(project), index = next.openTabIds.indexOf(documentId);
  // Open tabs own their view, including an untitled tab's first save. Keep
  // just the timeline preferences when the tab itself goes away.
  if (document.assetId && object(document.view?.grid)) {
    next.session.closedTrackViews = {...next.session.closedTrackViews, [document.assetId]:clone(document.view.grid)};
  }
  next.openTabIds = next.openTabIds.filter(id => id !== documentId); delete next.documents[documentId];
  if (next.activeDocumentId === documentId) next.activeDocumentId = next.openTabIds[Math.min(index, next.openTabIds.length - 1)] || null;
  return next;
}

export function reorderDocuments(project, orderedIds) {
  requireProject(project);
  check(Array.isArray(orderedIds) && orderedIds.length === project.openTabIds.length && new Set(orderedIds).size === orderedIds.length && orderedIds.every(id => project.openTabIds.includes(id)), '标签顺序无效，请重新拖动。');
  return {...project, openTabIds:[...orderedIds]};
}

export function createFolder(project, path) {
  requireProject(project); const next = shallowProject(project); ensureFolder(next, path); return next;
}

// Moving a file does not publish a new revision or change any open scene.
// Keep the actual filename (which can differ from the display name on import).
export function projectMovePath(project, {kind, id, projectId}, folderId) {
  requireProject(project);
  check(project.id === projectId, '请在同一项目内移动资源。');
  check(own(project.folders, folderId), '目标目录已不存在。');
  const parent = project.folders[folderId];
  check(kind === 'folder' || kind === 'preset', '贴图跟随所属场景，请移动场景文件。');
  const entries = kind === 'folder' ? project.folders : project.assets;
  check(own(entries, id) && !(kind === 'folder' && id === 'root'), '找不到可移动的资源。');
  const source = entries[id].path;
  if (kind === 'folder') check(parent.path !== source && !parent.path.startsWith(source + '/'), '不能移入自身或子目录。');
  const path = normalizeAssetPath([parent.path, leafPath(source)].filter(Boolean).join('/'));
  check(path !== source, '已在此目录中。');
  check(!folderByPath(project, path) && !Object.values(project.assets).some(asset => asset.path === path), '目标目录已有同名项，请先重命名。');
  return path;
}

export function moveProjectItem(project, source, folderId) {
  const path = projectMovePath(project, source, folderId);
  if (source.kind === 'folder') return renameFolder(project, source.id, path);
  return {...project, assets:{...project.assets, [source.id]:{...project.assets[source.id], path}}};
}

export function renameAsset(project, assetId, {name, path} = {}) {
  const asset = requireAsset(project, assetId), next = shallowProject(project), assetName = named(name, asset.name);
  const syncRootLabel = (scene, prevName, nextName) => {
    const bones = (scene.bones || []).map(b => (!b.parent && b.name === prevName) ? {...b, name: nextName} : b);
    return {...scene, name: nextName, bones};
  };
  let assetPath = path;
  if (assetPath === undefined) assetPath = name === undefined ? asset.path : (parentPath(asset.path) ? parentPath(asset.path) + '/' : '') + defaultPath(assetName);
  assetPath = availablePath(next, assetPath, assetId);
  next.assets[assetId] = {...asset, name:assetName, path:assetPath, revision:asset.revision + 1, scene:syncRootLabel(asset.scene, asset.name, assetName)};
  const document = getDocumentForAsset(next, assetId);
  if (document) next.documents[document.id] = {...document, scene:syncRootLabel(document.scene, asset.name, assetName)};
  return refreshProjectReferences(next,[assetId]);
}

export function renameFolder(project, folderId, path) {
  requireProject(project);
  const folder = project.folders[folderId]; check(folder && folderId !== 'root', '请选择一个可重命名的项目文件夹。');
  const destination = normalizeAssetPath(path, {folder:true});
  check(destination && !destination.startsWith(folder.path + '/'), '不能把文件夹移动到自身内部。');
  if (destination === folder.path) return project;
  check(!folderByPath(project, destination) && !Object.values(project.assets).some(asset => asset.path === destination), '目标路径已存在。');
  const next = shallowProject(project), destinationParent = ensureFolder(next, parentPath(destination));
  const remap = value => destination + value.slice(folder.path.length);
  for (const item of Object.values(project.folders)) if (item.path === folder.path || item.path.startsWith(folder.path + '/')) {
    const moved = normalizeAssetPath(remap(item.path), {folder:true});
    check(!Object.values(project.folders).some(other => other.id !== item.id && !other.path.startsWith(folder.path + '/') && other.path === moved), '目标文件夹路径冲突：' + moved);
    next.folders[item.id] = {...item, path:moved, ...(item.id === folder.id ? {name:leafPath(destination), parentId:destinationParent.id} : {})};
  }
  for (const asset of Object.values(project.assets)) if (asset.path.startsWith(folder.path + '/')) next.assets[asset.id] = {...asset, path:normalizeAssetPath(remap(asset.path))};
  return next;
}

export function getAssetList(project, {folder, query = ''} = {}) {
  requireProject(project);
  const path = folder === undefined ? null : project.folders[folder]?.path ?? normalizeAssetPath(folder, {folder:true});
  const text = String(query).trim().toLocaleLowerCase();
  return Object.values(project.assets).filter(asset => (path === null || parentPath(asset.path) === path) && (!text || (asset.name + ' ' + asset.path).toLocaleLowerCase().includes(text)))
    .map(asset => ({...asset, category:typeOf(asset.scene), folderId:folderByPath(project, parentPath(asset.path))?.id || 'root', dirty:!!getDocumentForAsset(project, asset.id)?.dirty}))
    .sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
}

/** Return editor locations, keeping a dirty tab distinct from its saved copy. */
export function projectAssetLocations(project,assetId,direction='users'){
  requireAsset(project,assetId);
  const rows=[],{forward,reverse,documentLinks,documentUsers,open,materialUsers,materialSources}=projectDependencies(project);
  const users=direction==='users',paths=new Map([[assetId,[assetId]]]);
  const draft=open.get(assetId)?.dirty?open.get(assetId):null;
  // One shortest route per scene avoids a combinatorial number of paths when
  // many parent scenes share a nested scene. Instances stay separate below.
  for(const [key,path] of paths){
    const edges=users?reverse.get(key):key===assetId&&draft?documentLinks.get(draft.id):forward.get(key);
    const materials=users?materialUsers.get(key):key===assetId&&draft?
      materialLinkTargets(draft.scene).map(({link})=>link.sourceAssetId).filter(id=>own(project.assets,id)):materialSources.get(key);
    for(const next of [...(edges||[]),...(materials||[])])if(!paths.has(next))paths.set(next,[...path,next]);
  }
  function locations(scene,owner,doc){
    if(!users&&!paths.has(owner?.id))return;
    const base={assetId:owner?.id,documentId:doc?.id,draft:!!doc?.dirty,saved:!doc&&!!open.get(owner?.id)?.dirty,owner:owner?.path||scene.name};
    for(const root of localRefs(scene)){
      const ref=root.sceneInstance,source=scene.sceneLibrary?.[ref.resourceId]?.projectAssetId;
      if(!source||!project.assets[source]||(users&&!paths.has(source)))continue;
      const route=paths.get(users?source:owner.id);
      const via=route.slice(1).map(id=>project.assets[id].name);
      const row={...base,nodeId:root.id,nodeName:root.name,sourceId:source,source:project.assets[source].path,via:users?via.reverse():via};
      const before=rows.length;
      for(const clip of scene.animations){
        const binding=ref.bindings?.[clip.id];
        const blocks=clip.clipTracks?.[root.id]??(binding?[{start:binding.at,sourceClip:binding.sourceClip}]:[]);
        for(const block of blocks)rows.push({...row,clipId:clip.id,clipName:clip.name||clip.id,time:block.start,segmentId:block.id,
          sourceClipName:scene.sceneLibrary[ref.resourceId].scene.animations.find(a=>a.id===block.sourceClip)?.name||block.sourceClip,
          sourceClip:block.sourceClip,offset:block.offset||0,mode:block.mode||'sync'});
      }
      if(rows.length===before)rows.push(row);
    }
    for(const {item,link,id} of materialLinkTargets(scene)){
      const source=project.assets[link.sourceAssetId],route=paths.get(users?link.sourceAssetId:owner.id);
      if(!route||users&&!source)continue;
      const via=route.slice(1).map(key=>project.assets[key].name);
      const name=scene.fxMaterials?.[id]?.name||link.materialId;
      rows.push({...base,nodeId:item.bone??item.id,nodeName:item.name||item.id,...(item.bone?{layerId:item.id}:{}),
        materialId:link.materialId,sourceId:source?.id,source:source?.path||link.sourceAssetId,materialName:name,via:users?via.reverse():via});
    }
    if(!users)textureLocations(rows,scene,{...base,via:paths.get(owner.id).slice(1).map(key=>project.assets[key].name)});
  }
  const drafts=new Set();
  for(const id of paths.keys()){
    const owner=project.assets[id];
    if(!users&&id===assetId&&draft)locations(draft.scene,owner,draft);
    else locations(owner.scene,owner,null);
    if(users)for(const docId of documentUsers.get(id)||[])drafts.add(project.documents[docId]);
  }
  for(const doc of drafts)if(doc.dirty)locations(doc.scene,project.assets[doc.assetId],doc);
  return rows.sort((a,b)=>a.via.length-b.via.length||a.owner.localeCompare(b.owner,'zh-CN')||(a.time||0)-(b.time||0));
}

function textureLocations(rows,scene,base,src){
  const matches=new Map();
  for(const [id,texture] of Object.entries(scene.textures||{})){
    if(texture.placeholder||texture.instanceOwner||texture.fxLinkTexture||!texture.src||(src&&texture.src!==src))continue;
    matches.set(id,{row:{...base,textureId:id,source:texture.name||id},uses:[]});
  }
  if(!matches.size)return;
  const layers=new Map();
  function add(id,layer,clip,time){
    const match=matches.get(id);if(!match||!layer)return;
    match.uses.push({...match.row,nodeId:layer.bone,layerId:layer.id,nodeName:layer.name||layer.id,
      ...(clip?{clipId:clip.id,clipName:clip.name||clip.id}:{}),...(time!==undefined?{time}:{})});
  }
  for(const layer of scene.layers){
    if(layer.instanceOwner)continue;
    layers.set(layer.id,layer);
    const ids=new Set([layer.texture,...Object.values(layer.textureOverrides||{})]);
    if(layer.appearanceLinked!==false){
      const {catalog}=getLayerAppearance(scene,layer);
      for(const [key,state] of Object.entries(catalog))if(!layer.textureOverrides?.[key]&&state?.texture)ids.add(state.texture);
    }
    for(const id of ids)add(id,layer);
  }
  for(const clip of scene.animations)for(const [id,swap] of Object.entries(clip.layerSwaps||{})){
    if(swap.texture)add(swap.texture,layers.get(id),clip);
  }
  forEachImageTexture(scene,(texture,id,clip,time)=>add(texture,layers.get(id),clip,time));
  for(const n of scene.bones)if(!n.instanceOwner){
    const match=matches.get(n.emitter?.texture||n.trail?.texture);
    if(match)match.uses.push({...match.row,nodeId:n.id,nodeName:n.name||n.id});
  }
  const materialTargets=new Map();
  for(const item of [...scene.bones,...scene.layers])if(item.fxMaterial&&!item.instanceOwner){
    const id=item.fxMaterial.id;
    if(!materialTargets.has(id))materialTargets.set(id,[]);
    materialTargets.get(id).push({nodeId:item.bone??item.id,nodeName:item.name||item.id,...(item.bone?{layerId:item.id}:{})});
  }
  forEachFxTexture(scene,(id,field,location)=>{
    const match=matches.get(id);if(!match)return;
    const detail=location.kind==='material'?materialTargets.get(location.id)||[]:[{nodeId:location.nodeId,nodeName:location.name,...(location.kind==='layer'?{layerId:location.id}:{})}];
    for(const use of detail){
      if(match.uses.some(row=>row.nodeId===use.nodeId&&row.layerId===use.layerId&&!row.clipId))continue;
      match.uses.push({...match.row,...use});
    }
  });
  for(const {row,uses} of matches.values())if(uses.length)rows.push(...uses);else rows.push(row);
}

// Project browser textures are deduplicated by image content. A local ID is
// only meaningful within its owner, so identical IDs alone never match.
export function projectTextureLocations(project,src){
  requireProject(project);check(typeof src==='string'&&src,'请选择项目贴图。');
  const rows=[],dirty=new Set(Object.values(project.documents).filter(d=>d.dirty).map(d=>d.assetId));
  for(const owner of Object.values(project.assets))textureLocations(rows,owner.scene,{
    assetId:owner.id,owner:owner.path,saved:dirty.has(owner.id),via:[]},src);
  for(const doc of Object.values(project.documents))if(doc.dirty)textureLocations(rows,doc.scene,{
    assetId:doc.assetId,documentId:doc.id,owner:project.assets[doc.assetId]?.path||doc.scene.name,draft:true,via:[]},src);
  return rows;
}

export function duplicateProjectAsset(project,id,{name,path,assetId}={}){
  const asset=requireAsset(project,id),scene=cleanScene(asset.scene);
  scene.id=uid('preset');
  const root=scene.bones.find(n=>!n.parent);
  if(root?.name===asset.name)root.name=name||asset.name+' 副本';
  return addPreset(project,scene,{assetId,name:name||asset.name+' 副本',path,open:false});
}

export function removeProjectAsset(project,id){
  requireAsset(project,id);
  check(!getDocumentForAsset(project,id),'请先关闭要删除的场景标签。');
  const users=projectAssetLocations(project,id);
  check(!users.length,`「${users[0]?.owner}」仍在使用该场景，请先移除引用或重新关联。`);
  const next=shallowProject(project);
  delete next.assets[id];
  if(own(next.session.covers||{},id)){next.session.covers={...next.session.covers};delete next.session.covers[id];}
  if (own(next.session.closedTrackViews || {}, id)) {
    next.session.closedTrackViews = {...next.session.closedTrackViews};
    delete next.session.closedTrackViews[id];
  }
  // Removing an instance can leave unreferenced library aliases behind. Only
  // prune those copies when the user explicitly deletes the project asset.
  function prune(scene){
    const unused=Object.entries(scene.sceneLibrary||{}).filter(([,entry])=>entry.projectAssetId===id);
    if(!unused.length)return scene;
    const copy=cleanScene(scene);
    for(const [key] of unused)delete copy.sceneLibrary[key];
    refreshSceneInstances(copy);return copy;
  }
  for(const item of Object.values(next.assets)){
    const scene=prune(item.scene);
    if(scene!==item.scene)next.assets[item.id]={...item,scene};
  }
  for(const doc of Object.values(next.documents)){
    const scene=prune(doc.scene);
    if(scene!==doc.scene)next.documents[doc.id]=documentRecord(next.assets[doc.assetId],scene,doc);
  }
  return next;
}

function projectSource(project,targetDocumentId,sourceAssetId){
  const document = requireDocument(project, targetDocumentId), source = requireAsset(project, sourceAssetId);
  check(document.assetId !== sourceAssetId, '预设不能实例化自身，请选择其他预设。');
  const scene = cleanScene(document.scene); scene.sceneLibrary ??= {}; scene.sceneLibraryId ??= uid('library');
  let resourceId = Object.keys(scene.sceneLibrary).find(id => scene.sceneLibrary[id].projectAssetId === sourceAssetId);
  if (!resourceId) { resourceId = fresh(Object.keys(scene.sceneLibrary), 'resource'); scene.sceneLibrary[resourceId] = {projectAssetId:sourceAssetId, name:source.name, revision:source.revision, scene:definition(source.scene)}; }
  return {document,resourceId,resolved:resolveProjectScene(project,scene,{allowEmbedded:true})};
}
function installReference(project,document,resolved,instanceId,resourceId){
  const targetDocumentId=document.id;
  // A source may already depend on the target through another saved or open preset.
  if (document.assetId) {
    const probe = shallowProject(project);
    probe.assets[document.assetId] = {...probe.assets[document.assetId], scene:resolved};
    probe.documents[targetDocumentId] = {...document, scene:resolved};
    checkAssetGraph(probe, {includeDocuments:true});
  }
  return {project:updateDocument(project, targetDocumentId, {scene:resolved}), instanceId, resourceId};
}

export function instantiateProjectAsset(project, targetDocumentId, sourceAssetId, options = {}) {
  const {document,resourceId,resolved}=projectSource(project,targetDocumentId,sourceAssetId);
  const instanceId=instantiateScene(resolved,resourceId,{useClipTrack:true,...options});
  return installReference(project,document,resolved,instanceId,resourceId);
}

export function relinkProjectAsset(project,targetDocumentId,instanceId,sourceAssetId){
  const {document,resourceId,resolved}=projectSource(project,targetDocumentId,sourceAssetId);
  relinkSceneInstance(resolved,instanceId,resourceId);
  return installReference(project,document,resolved,instanceId,resourceId);
}

/** Save only: the caller decides whether to replace the original branch.
 * Nonvisual ancestor nodes retain animated world transforms by default. When
 * detachRoot is enabled for a single non-instance branch, that branch becomes
 * the new preset root directly (optionally centered on canvas). External
 * weighted bones and partial constraints are rejected instead of being lost.
 */
export function extractBranchPreset(scene, nodeIds, {name, id = uid('preset'), detachRoot = false, centerPivot = false, resetRootSetup = false} = {}) {
  sceneChecked(scene); check(Array.isArray(nodeIds) && nodeIds.length, '请先选择要保存为预设的节点。');
  const byId = new Map(scene.bones.map(node => [node.id, node]));
  for (const nodeId of nodeIds) check(byId.has(nodeId) && !byId.get(nodeId).instanceOwner, '请选本地节点或完整的预设实例根；引用内部节点请打开源预设后保存。');
  const roots = selectedBranchRoots(scene, nodeIds), selected = new Set(roots.flatMap(root => [...subtree(scene, root)])), retained = new Set(selected);
  const singleBranch = roots.length === 1 ? byId.get(roots[0]) : null;
  const promote = Boolean(detachRoot && singleBranch && singleBranch.parent && !singleBranch.sceneInstance);
  if (!promote) {
    for (const rootId of roots) { let node = byId.get(rootId); while (node?.parent) { retained.add(node.parent); node = byId.get(node.parent); } }
  }
  const result = cleanScene(scene); result.id = id; result.name = named(name, roots.length === 1 ? byId.get(roots[0]).name : '选中分支');
  result.bones = result.bones.filter(node => retained.has(node.id)).map(node => {
    if (!selected.has(node.id)) {
      // These ancestors carry transforms only; visual content belongs to the selected branches.
      delete node.emitter; delete node.trail; delete node.fxMaterial;
      if (['emitter', 'trail'].includes(node.kind)) node.kind = 'group';
    }
    return node;
  });
  let root;
  if (promote) {
    root = result.bones.find(node => node.id === singleBranch.id);
    root.parent = null;
    root.name = result.name;
    root.preset = {...(root.preset || {}), type: root.preset?.type || 'generic'};
    // A logical branch keeps the source coordinates. Spatial branches promoted
    // with centerPivot are explicitly recentered below.
    if ((!centerPivot || !isSpatialNode(root)) && presetRoot(scene).preset.placementOrigin === 'zero') root.preset.placementOrigin = 'zero';
    if (resetRootSetup) { delete root.setupTransform; delete root.editorPlacement; }
  } else {
    root = result.bones.find(node => !node.parent); root.name = result.name;
    if (!selected.has(root.id)) root.preset = {...root.preset, type:'generic'};
  }
  for(const node of result.bones){
    const target=node.emitter?.subEmitter?.target;
    check(!target||selected.has(target),'请一并选择节点「'+(byId.get(target)?.name||target)+'」的完整分支，保留子发射器。');
  }
  result.layers = result.layers.filter(layer => selected.has(layer.bone));
  retainImageTracks(result.animations,result.layers);
  retainFxKeys(result.animations,result.bones.filter(node=>selected.has(node.id)),result.layers);
  if(result.fxMaterials){
    const ids=new Set([...result.bones,...result.layers].map(item=>item.fxMaterial?.id));
    const materials=Object.entries(result.fxMaterials).filter(([id])=>ids.has(id));
    if(materials.length)result.fxMaterials=Object.fromEntries(materials);
    else delete result.fxMaterials;
  }
  pruneFxMaterialLinks(result);
  for (const layer of result.layers) {
    if (layer.appearanceRoot && !retained.has(layer.appearanceRoot)) delete layer.appearanceRoot;
    for (const row of layer.skin?.weights || []) for (const influence of row) check(retained.has(influence.bone), '「' + layer.name + '」的蒙皮引用了分支外骨骼「' + (byId.get(influence.bone)?.name || influence.bone) + '」。请一并选择该骨骼的完整分支后保存。');
  }
  const chains = Object.entries(result.rig?.chains || {}), keptChains = {};
  for (const [key, chain] of chains) {
    const ids = [chain.upper, chain.lower, chain.end].filter(Boolean), count = ids.filter(nodeId => retained.has(nodeId)).length;
    check(!count || count === ids.length, '分支只包含接地链「' + key + '」的一部分，请选择完整骨骼链后保存。');
    if (count) keptChains[key] = chain;
  }
  if (result.rig) { result.rig.chains = keptChains; if (result.rig.mapping) result.rig.mapping = Object.fromEntries(Object.entries(result.rig.mapping).filter(([, nodeId]) => retained.has(nodeId))); }
  for (const animation of result.animations) {
    animation.tracks = Object.fromEntries(Object.entries(animation.tracks || {}).filter(([nodeId]) => retained.has(nodeId)));
    if (animation.effects) animation.effects = Object.fromEntries(Object.entries(animation.effects).filter(([nodeId]) => selected.has(nodeId)));
    if (animation.propertyTracks) animation.propertyTracks = Object.fromEntries(Object.entries(animation.propertyTracks).filter(([nodeId]) => selected.has(nodeId)));
    if (animation.clipTracks) {
      animation.clipTracks=Object.fromEntries(Object.entries(animation.clipTracks).filter(([nodeId])=>retained.has(nodeId)));
      if(!Object.keys(animation.clipTracks).length)delete animation.clipTracks;
    }
    if (animation.contactConstraints) animation.contactConstraints = animation.contactConstraints.filter(contact => retained.has(contact.bone));
    if (animation.derivedTracks) animation.derivedTracks = animation.derivedTracks.filter(nodeId => retained.has(nodeId));
  }
  if (promote && centerPivot && isSpatialNode(root)) {
    const dx = result.canvas.width / 2 - root.x, dy = result.canvas.height / 2 - root.y;
    if (Math.abs(dx) > 1e-12 || Math.abs(dy) > 1e-12) {
      for (const node of result.bones) if (isSpatialNode(node)) { node.x += dx; node.y += dy; node.tipX += dx; node.tipY += dy; }
      for (const layer of result.layers) { layer.x += dx; layer.y += dy; }
      for (const animation of result.animations) for (const contact of animation.contactConstraints || []) {
        if (contact.target && Number.isFinite(contact.target.x) && Number.isFinite(contact.target.y)) {
          contact.target = {...contact.target, x: contact.target.x + dx, y: contact.target.y + dy};
        }
      }
    }
  }
  const textures = new Set();
  forEachImageTexture(result,id=>textures.add(id));
  forEachFxTexture(result,id=>textures.add(id));
  for(const n of result.bones)if(n.emitter?.texture||n.trail?.texture)textures.add(n.emitter?.texture||n.trail.texture);
  for (const layer of result.layers) { textures.add(layer.texture); for (const texture of Object.values(layer.textureOverrides || {})) textures.add(texture); }
  for (const appearance of Object.values(result.appearances || {})) if (appearance.texture) textures.add(appearance.texture);
  for (const node of result.bones) for (const appearance of Object.values(node.preset?.appearances || {})) if (appearance.texture) textures.add(appearance.texture);
  result.textures = Object.fromEntries(Object.entries(result.textures).filter(([textureId]) => textures.has(textureId)));
  result.parts = (result.parts || []).filter(part => selected.has(part.bone) || result.layers.some(layer => layer.id === part.id));
  result.sceneLibrary = usedLibrary(result);
  if (!Object.keys(result.sceneLibrary).length) { delete result.sceneLibrary; delete result.sceneLibraryId; }
  result.selectedBone = roots[0]; if (!result.layers.some(layer => layer.id === result.selectedLayer)) delete result.selectedLayer;
  if (localRefs(result).length) refreshSceneInstances(result);
  return sceneChecked(result, '选中分支');
}

/** Create a reusable preset from selected node(s) (including root) without ever
 * silently overwriting existing assets. Optionally replaces a single non-root
 * local branch with a linked instance at its exact parent, placement and depth.
 */
export function extractAndReplaceBranch(project, targetDocumentId, nodeIds, {name, path, replace = false, assetId = uid('asset'), clipId} = {}) {
  const document = requireDocument(project, targetDocumentId);
  const scene = document.scene;
  check(Array.isArray(nodeIds) && nodeIds.length, '请先选择要保存为预设的节点。');
  const byId = new Map(scene.bones.map(node => [node.id, node]));
  for (const nodeId of nodeIds) check(byId.has(nodeId) && !byId.get(nodeId).instanceOwner, '请选择本地节点或完整的预设实例根；引用内部节点请打开源预设后保存。');
  const roots = selectedBranchRoots(scene, nodeIds);
  const single = roots.length === 1 ? byId.get(roots[0]) : null;
  const isRoot = Boolean(single && !single.parent);
  const canDetach = Boolean(single && !isRoot && !single.sceneInstance);
  if (replace) {
    check(canDetach, isRoot ? '预设根节点不能在当前文档中替换为自身的引用实例。' : '仅单个本地非根节点分支支持替换为引用实例。');
    const deleteReason = branchEditError(scene, [single.id], 'delete');
    check(!deleteReason, deleteReason);
  }
  const presetName = named(name, single ? single.name : '新预设');
  const extracted = extractBranchPreset(scene, nodeIds, {name:presetName, detachRoot:canDetach, centerPivot:canDetach, resetRootSetup:Boolean(replace && canDetach)});
  let next = addPreset(project, extracted, {name:presetName, path, assetId, open:false});
  if (!replace) return {project:next, assetId, replaced:false, instanceId:null};
  const branchIds = subtree(scene, single.id);
  const depths = [
    ...(scene.layers || []).filter(layer => !layer.carrier && branchIds.has(layer.bone)).map(layer => layer.z),
    ...(scene.bones || []).filter(node => branchIds.has(node.id) && (node.emitter || node.trail)).map(node => (node.emitter ?? node.trail).z ?? 0)
  ].filter(Number.isFinite);
  const minZ = depths.length ? Math.min(...depths) - 0.5 : undefined;
  const origParent = single.parent;
  const {x:origX, y:origY} = isSpatialNode(single) ? single : sceneOrigin(scene);
  const origSetup = single.setupTransform ? clone(single.setupTransform) : null;
  const origName = single.name;
  const working = cleanScene(next.documents[targetDocumentId].scene);
  deleteBranches(working, [single.id]);
  const updatedWithDelete = updateDocument(next, targetDocumentId, {scene:working});
  const sourceClip = extracted.animations.find(a=>a.id===clipId)||extracted.animations[0];
  const instantiated = instantiateProjectAsset(updatedWithDelete, targetDocumentId, assetId, {
    parent:origParent, x:origX, y:origY, clipId:clipId || working.animations[0]?.id,
    sourceClip:sourceClip?.id, at:0, repeat:Boolean(sourceClip?.loop), scale:1,useClipTrack:true
  });
  const finalScene = cleanScene(instantiated.project.documents[targetDocumentId].scene);
  const instanceRoot = finalScene.bones.find(node => node.id === instantiated.instanceId);
  instanceRoot.name = origName;
  if (origSetup) instanceRoot.setupTransform = origSetup;
  if (minZ !== undefined) {
    instanceRoot.sceneInstance.z = minZ;
    refreshSceneInstances(finalScene);
  }
  const finalProject = updateDocument(instantiated.project, targetDocumentId, {scene:finalScene});
  return {project:finalProject, assetId, replaced:true, instanceId:instantiated.instanceId, resourceId:instantiated.resourceId};
}

/** Data-only validation shared with IndexedDB. Browser state belongs in view,
 * never DOM nodes, decoded images, class instances, or callbacks. */
// Only the storage worker owns immutable scene snapshots across calls. Normal
// callers, imports and disk reads always validate against the actual data.
export function validateProjectWorkspace(project, verified = null, ownedSignature = documentSignature) {
  const errors = [];
  const inspect = (scene, label) => {
    if (verified?.has(scene)) return;
    sceneChecked(scene, label);
    verified?.set(scene, {});
  };
  const signature = scene => {
    const entry = verified?.get(scene);
    if (!entry) return documentSignature(scene);
    return entry.signature ??= ownedSignature(scene);
  };
  try {
    requireProject(project); check(validId(project.id), '项目 ID 无效。'); named(project.name);
    check(project.folders.root?.id === 'root' && project.folders.root.path === '' && project.folders.root.parentId === null, '项目缺少有效的资源根目录。');
    const paths = new Set();
    for (const [id, folder] of Object.entries(project.folders)) {
      check(validId(id) && folder.id === id, '文件夹 ID 无效。'); const path = normalizeAssetPath(folder.path, {folder:true});
      check(!paths.has(path), '项目中存在重复目录：' + path); paths.add(path);
      if (id !== 'root') check(project.folders[folder.parentId]?.path === parentPath(path), '文件夹父级无效：' + path);
    }
    for (const [id, asset] of Object.entries(project.assets)) {
      check(validId(id) && asset.id === id && asset.kind === 'preset' && Number.isInteger(asset.revision) && asset.revision > 0, '预设资源记录无效：' + id);
      named(asset.name); const path = normalizeAssetPath(asset.path);
      check(!paths.has(path) && folderByPath(project, parentPath(path)), '资源路径重复或父文件夹不存在：' + path); paths.add(path); inspect(asset.scene, asset.name); checkSourceMappings(project, asset.scene);
    }
    checkAssetGraph(project);
    check(new Set(project.openTabIds).size === project.openTabIds.length, '文档标签重复。');
    for (const id of project.openTabIds) check(project.documents[id], '文档标签指向不存在的文档。');
    check(project.activeDocumentId === null ? !project.openTabIds.length : project.openTabIds.includes(project.activeDocumentId), '当前文档不在打开的标签中。');
    const boundAssets = new Set();
    for (const [id, document] of Object.entries(project.documents)) {
      check(validId(id) && document.id === id && project.openTabIds.includes(id), '文档 ID 与标签不匹配。');
      const asset = document.assetId === null ? null : project.assets[document.assetId];
      check(document.assetId === null || (validId(document.assetId) && asset), '文档绑定了不存在的资源。');
      if (asset) { check(!boundAssets.has(asset.id), '同一资源不能重复打开为不同文档。'); boundAssets.add(asset.id); }
      if (document.suggestedFolder !== undefined) normalizeAssetPath(document.suggestedFolder, {folder:true});
      inspect(document.scene, document.scene.name); checkSourceMappings(project, document.scene, {allowEmbedded:true});
      check(object(document.view) && object(document.history), '文档视图或撤销记录格式无效。');
      check(document.signature === signature(document.scene) && document.savedSignature === (asset ? signature(asset.scene) : null) && document.dirty === (!asset || document.signature !== document.savedSignature), '文档修改状态不一致，请重新保存项目。');
    }
  } catch (error) { errors.push(error.message); }
  return errors;
}

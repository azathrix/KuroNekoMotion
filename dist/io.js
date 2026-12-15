/* Portable project storage and dependency-free exports for Atelier Motion. */
import { exportRuntime, validateProject, samplePose, renderCharacter, collectBounds, getLayerTextureId, sampleEffects } from './engine.js';
import {VALID_NODE_KINDS} from './scene-guards.js';
import {refreshSceneInstances} from './scene-model.js';
import {assertGodotExportSupported} from './build-diagnostics.js';
import {bankProjectEntries} from './motion-bank.js';
import {projectDependencies} from './project-model.js';
import {applyLayerSwapsToProject} from './animation-blend.js';

const DATABASE = 'atelier-motion';
const STORE = 'projects';
const CURRENT_PROJECT = 'current';
const SCENE_NAVIGATION = 'scene_navigation';
const MAX_SCENE_DEPTH = 8;
const RECOVERY_LIMIT = 20;
const CATALOG_PREFIX = 'catalog:';
const IMAGE_ASSET_PREFIX = 'asset:sha256:';
const IMAGE_REFERENCE_PREFIX = 'atelier-image:sha256:';
const IMAGE_STORAGE = 'sha256-v1';
let recoverySequence = 0;
const UTF8 = new TextEncoder();
const sourceCache = new Map();
const imageCache = new Map();
const storedImageHashes = new Map();
let databasePromise = null;
let saveQueue = Promise.resolve();

const clone = value => typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value));

function checkedProject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('工程 JSON 必须是一个对象。');
  if (!['atelier-motion', 'atelier-motion-runtime'].includes(value.format) || value.version !== 2 || value.renderMode !== 'layers') {
    throw new Error('只支持统一预设格式（version 2 / layers）。旧单图工程不再导入，请使用新的预设文件。');
  }
  const roots=Array.isArray(value.bones)?value.bones.filter(node=>!node?.parent):[];
  if(roots.length!==1||!VALID_NODE_KINDS.includes(roots[0].kind)||!['character','effect','scene','generic'].includes(roots[0].preset?.type))
    throw new Error('预设需要唯一的有效根节点，并保留有效的预设用途声明。');
  let errors;
  try { errors = validateProject(value.format === 'atelier-motion-runtime' ? { ...value, format: 'atelier-motion' } : value); }
  catch (error) { throw new Error(`工程结构不完整：${error.message}`); }
  if (errors.length) throw new Error(`工程校验失败：${errors.join('；')}`);
  if (value.appearances !== undefined && (!value.appearances || typeof value.appearances !== 'object' || Array.isArray(value.appearances))) {
    throw new Error('外观数据必须是一个对象。');
  }
  for (const appearance of Object.values(value.appearances || {})) {
    if (!appearance || typeof appearance !== 'object' || (appearance.src != null && typeof appearance.src !== 'string')) {
      throw new Error('外观图片必须是图片地址或空值。');
    }
  }
  if (value.renderMode === 'layers') {
    if (value.version !== 2 || !value.textures || typeof value.textures !== 'object' || Array.isArray(value.textures)) {
      throw new Error('图层工程需要版本 2 的纹理资源。');
    }
    for (const [id, texture] of Object.entries(value.textures)) {
      if (!texture || typeof texture.src !== 'string' || !texture.src || !Number.isFinite(texture.width) || texture.width <= 0 || !Number.isFinite(texture.height) || texture.height <= 0) {
        throw new Error(`图层纹理 ${id} 缺少图片或有效尺寸。`);
      }
    }
  }
  return value;
}

function sourceProject(value, owned = false) {
  // A freshly parsed file has no other owner. Public imports and saves must
  // still detach their input before normalising defaults and resolving URLs.
  const checked = checkedProject(value);
  const project = owned ? checked : clone(checked);
  if(project.format==='atelier-motion-runtime'&&[...project.animations,...Object.values(project.subClips||{})].some(a=>a.childTracks?.some(track=>track.segments?.some(seg=>!seg.fixed)))){
    throw Error('此 Godot 运行文件只保留播放片段。请导入源场景 .atelier.json 或完整项目备份，以保留可编辑的子场景引用。');
  }
  project.format = 'atelier-motion';
  project.version = value.version;
  delete project.assetType;
  for (const bone of project.bones) {
    if (bone.instanceOwner) continue;
    if (bone.locked === undefined) bone.locked = false;
    if (bone.visible === undefined) bone.visible = true;
  }
  const normalAppearance = { name: '常态', ...(project.textures?.normal ? { texture: 'normal' } : {}) };
  project.appearances ||= { normal: normalAppearance };
  if (!project.appearances.normal) project.appearances.normal = normalAppearance;
  for (const layer of project.layers || []) {
    if (layer.instanceOwner) continue;
    if (layer.locked === undefined) layer.locked = false;
    if (layer.visible === undefined) layer.visible = true;
    if (layer.appearanceLinked === undefined) layer.appearanceLinked = true;
  }
  if (!project.appearance || !project.appearances[project.appearance]) project.appearance = 'normal';
  return project;
}

function blobDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('无法读取角色图片。'));
    reader.readAsDataURL(blob);
  });
}

function loadImage(source) {
  if (imageCache.has(source)) return imageCache.get(source);
  const promise = new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => image.naturalWidth > 0 ? resolve(image) : reject(new Error('角色图片尺寸无效。'));
    image.onerror = () => reject(new Error('角色图片无法解码，请使用 PNG、WebP 或 JPEG 图片。'));
    image.src = source;
  });
  if (imageCache.size >= 12) imageCache.delete(imageCache.keys().next().value);
  imageCache.set(source, promise);
  promise.catch(() => imageCache.delete(source));
  return promise;
}

async function portableImage(source) {
  if (typeof source !== 'string' || !source) throw new Error('图片地址为空。');
  if (/^data:image\/(?:png|jpe?g|webp);base64,/i.test(source)) return source;
  if (sourceCache.has(source)) return sourceCache.get(source);
  const promise = (async () => {
    let url;
    try { url = new URL(source, document.baseURI); }
    catch (_) { throw new Error('图片地址格式无效。'); }
    const sameAppOrigin = typeof globalThis.location === 'object' && globalThis.location?.protocol === 'app:' && url.origin === globalThis.location.origin;
    if (!['https:', 'http:', 'data:', 'blob:'].includes(url.protocol) && !sameAppOrigin) {
      throw new Error('请先把本地图片导入编辑器，再保存或导出工程。');
    }
    let response;
    try { response = await fetch(url.href); }
    catch (_) { throw new Error('无法取得角色图片，请检查图片地址或重新导入本地图片。'); }
    if (!response.ok) throw new Error(`无法取得角色图片（HTTP ${response.status}）。`);
    const blob = await response.blob();
    const dataURL = await blobDataURL(blob);
    if (/^image\/(?:png|jpe?g|webp)$/i.test(blob.type)) return dataURL;
    // Normalize other browser-readable formats so the Godot package remains portable.
    const image = await loadImage(dataURL);
    const canvas = makeCanvas(image.naturalWidth, image.naturalHeight);
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toDataURL('image/png');
  })();
  if (sourceCache.size >= 24) sourceCache.delete(sourceCache.keys().next().value);
  sourceCache.set(source, promise);
  promise.catch(() => sourceCache.delete(source));
  return promise;
}

async function portableProject(value, verifyImages = false, {keepEditorState = false, reader = null} = {}) {
  const project = sourceProject(value, !!reader), jobs = [], scenes = [], visited = new Set();
  function collect(scene, depth = 0, sharedLibrary = undefined) {
    if (!scene || typeof scene !== 'object' || Array.isArray(scene)) throw new Error('源场景数据无效。');
    // Definitions keep their nested references in the containing library. Give
    // validation that context without writing it back into each definition.
    const library = scene.sceneLibrary ?? sharedLibrary;
    // sourceProject already validated the root. Nested definitions still
    // require validation against the library inherited from their parent.
    if (depth) checkedProject(library && !scene.sceneLibrary ? { ...scene, sceneLibrary: library } : scene);
    if (visited.has(scene)) throw new Error('源场景文件包含循环对象。');
    if (depth > MAX_SCENE_DEPTH) throw new Error('场景嵌套最多支持 8 层。');
    visited.add(scene);
    if (!keepEditorState) delete scene.editorSceneResource;
    scenes.push(scene);
    // Definitions share a library; only walk libraries physically present in
    // the source document so the inherited view does not create recursion.
    for (const entry of Object.values(scene.sceneLibrary || {})) collect(entry?.scene, depth + 1, library);
    visited.delete(scene);
  }
  collect(project);
  if (reader) await reader.checkpoint('检查贴图');
  for (const scene of scenes) {
    if (scene.asset?.src) jobs.push(portableImage(scene.asset.src).then(src => { scene.asset.src = src; }));
    for (const texture of Object.values(scene.textures || {})) {
      if (texture?.src) jobs.push(portableImage(texture.src).then(src => { texture.src = src; }));
    }
    for (const appearance of Object.values(scene.appearances || {})) {
      if (appearance?.src) jobs.push(portableImage(appearance.src).then(src => { appearance.src = src; }));
    }
  }
  await Promise.all(jobs);
  if (reader) await reader.checkpoint('准备场景');
  const referenced = project.sceneLibrary !== undefined || project.bones.some(node => node.sceneInstance && !node.instanceOwner);
  if (referenced) refreshSceneInstances(project);
  if (verifyImages) {
    // A refreshed editor scene already includes the images of its instances.
    // Flattening would strip the owners required by editable Clip tracks.
    const sources = new Set([project.asset?.src, ...Object.values(project.appearances || {}).map(a => a.src), ...Object.values(project.textures || {}).map(t => t.src)].filter(Boolean));
    await Promise.all([...sources].map(loadImage));
  }
  return project;
}

function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new Error('此浏览器未提供 IndexedDB，无法保存本地工程；仍可下载工程文件。'));
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => { database.close(); databasePromise = null; };
      resolve(database);
    };
    request.onerror = () => reject(new Error(`无法打开本地工程存储：${request.error?.message || 'IndexedDB 不可用'}`));
    request.onblocked = () => reject(new Error('工程存储被另一个页面占用，请关闭旧页面后重试。'));
  });
  databasePromise.catch(() => { databasePromise = null; });
  return databasePromise;
}

function enqueueSave(task) {
  const operation=saveQueue.catch(()=>{}).then(task);saveQueue=operation;return operation;
}
function readRawStoredMany(ids) {
  if(!ids.length)return Promise.resolve([]);
  return openDatabase().then(database=>new Promise((resolve,reject)=>{
    const tx=database.transaction(STORE,'readonly'),store=tx.objectStore(STORE),results=[];let pending=ids.length;
    tx.onabort=()=>reject(new Error(`无法读取本地记录：${tx.error?.message||'读取已取消'}`));
    for(const [index,id] of ids.entries()){
      const request=store.get(id);
      request.onsuccess=()=>{results[index]=request.result===undefined?null:clone(request.result);if(!--pending)resolve(results);};
      request.onerror=()=>reject(new Error(`无法读取本地记录：${request.error?.message||'存储错误'}`));
    }
  }));
}
const isInlineImage=value=>typeof value==='string'&&/^data:image\/(?:png|jpe?g|webp);base64,/i.test(value);
const referenceHash=value=>/^atelier-image:sha256:([a-f0-9]{64})$/.exec(value)?.[1];
function visitStrings(value,visit,seen=new WeakSet()){
  if(!value||typeof value!=='object'||seen.has(value))return;seen.add(value);
  for(const [key,item] of Object.entries(value))if(typeof item==='string')visit(value,key,item);else visitStrings(item,visit,seen);
}
function imageHash(source){
  if(storedImageHashes.has(source))return storedImageHashes.get(source);
  if(!globalThis.crypto?.subtle)throw new Error('此浏览器不能安全保存共享图片，请使用支持 HTTPS 的现代浏览器。');
  const hash=crypto.subtle.digest('SHA-256',UTF8.encode(source)).then(buffer=>[...new Uint8Array(buffer)].map(n=>n.toString(16).padStart(2,'0')).join(''));
  if(storedImageHashes.size>=24)storedImageHashes.delete(storedImageHashes.keys().next().value);
  storedImageHashes.set(source,hash);hash.catch(()=>{if(storedImageHashes.get(source)===hash)storedImageHashes.delete(source);});return hash;
}
// Images are content addressed before opening a write transaction. Shared
// strings across current, parent paths and snapshots occupy one asset record.
async function packStoredRecords(records){
  const packed=clone(records),assets=new Map(),jobs=[],seen=new WeakSet();
  for(const record of packed){
    if(record.id.startsWith(CATALOG_PREFIX))continue;
    record.imageStorage=IMAGE_STORAGE;
    visitStrings(record,(owner,key,value)=>{
      if(isInlineImage(value))jobs.push(imageHash(value).then(hash=>{
        owner[key]=IMAGE_REFERENCE_PREFIX+hash;const id=IMAGE_ASSET_PREFIX+hash;assets.set(id,{id,src:value});
      }));
    },seen);
  }
  await Promise.all(jobs);
  const values=[...assets.values()],existing=await readRawStoredMany(values.map(asset=>asset.id));
  return [...values.filter((asset,index)=>existing[index]?.src!==asset.src),...packed];
}
async function readStoredMany(ids,{allowMissingAssets=false}={}){
  const records=await readRawStoredMany(ids),encoded=records.filter(record=>record?.imageStorage===IMAGE_STORAGE),references=new Set();
  for(const record of encoded)visitStrings(record,(_owner,_key,value)=>{const hash=referenceHash(value);if(hash)references.add(hash);});
  const hashes=[...references],values=await readRawStoredMany(hashes.map(hash=>IMAGE_ASSET_PREFIX+hash));
  const assets=new Map();
  await Promise.all(hashes.map(async(hash,index)=>{
    const asset=values[index];if(!isInlineImage(asset?.src))return;
    try{if(await imageHash(asset.src)===hash)assets.set(hash,asset);}catch(error){if(!allowMissingAssets)throw error;}
  }));
  for(const record of encoded){
    const raw=allowMissingAssets?clone(record):null,missing=new Set();
    visitStrings(record,(owner,key,value)=>{
      const hash=referenceHash(value);if(!hash)return;const asset=assets.get(hash);
      if(isInlineImage(asset?.src))owner[key]=asset.src;else missing.add(hash);
    });
    if(missing.size){
      if(!allowMissingAssets)throw new Error(`本地共享图片缺失或损坏（${missing.size} 张），请下载恢复数据后从备份找回。`);
      record.recoveryMissingAssets=[...missing];record.rawEncodedRecord=raw;
      record.recoveryAssets=values.filter(value=>value&&isInlineImage(value.src));
    }else delete record.imageStorage;
  }
  return records;
}
const readStored=id=>readStoredMany([id]).then(records=>records[0]);
async function legacyWorkspaceRecords(){
  return (await readRawStoredMany([CURRENT_PROJECT,SCENE_NAVIGATION])).filter(record=>{
    if(!record||record.imageStorage===IMAGE_STORAGE)return false;
    let inline=false;visitStrings(record,(_owner,_key,value)=>{inline||=isInlineImage(value);});return inline;
  });
}
async function catalog(kind) {
  const database=await openDatabase();
  return new Promise((resolve,reject)=>{
    const tx=database.transaction(STORE,'readonly'),store=tx.objectStore(STORE);
    tx.onabort=()=>reject(new Error(`无法读取工程列表：${tx.error?.message||'读取已取消'}`));
    const range=globalThis.IDBKeyRange?.bound(CATALOG_PREFIX,CATALOG_PREFIX+'\uffff');
    const request=range?store.getAll(range):store.getAll();
    request.onsuccess=()=>resolve((request.result||[]).filter(item=>item.id?.startsWith(CATALOG_PREFIX)&&item.kind===kind)
      .map(({id,...entry})=>({...clone(entry),id:entry.recordId})).sort((a,b)=>
        (kind==='recovery'?(b.order||0)-(a.order||0):0)||String(b.savedAt||'').localeCompare(String(a.savedAt||''))||String(b.recordId).localeCompare(String(a.recordId))));
    request.onerror=()=>reject(new Error(`无法读取工程列表：${request.error?.message||'存储错误'}`));
  });
}

// Only the workspace database stores shared-image references. Manual snapshots
// own their inline images in a separate database, so deleting a snapshot also
// deletes its image data without depending on these assets.
function storedImageReferences(record,references) {
  if(!record||typeof record!=='object'||Array.isArray(record)||typeof record.id!=='string')return false;
  const id=record.id;
  if(id===SCENE_NAVIGATION){if(!Array.isArray(record.stack))return false;}
  else if(id===CURRENT_PROJECT||['recent:','recovery:','source_draft:'].some(prefix=>id.startsWith(prefix))){
    if(!record.project||typeof record.project!=='object'||Array.isArray(record.project))return false;
  }else if(id.startsWith(CATALOG_PREFIX)){
    if(!['recent','recovery'].includes(record.kind)||typeof record.recordId!=='string')return false;
  }else return false;
  const pending=[record],seen=new WeakSet();
  while(pending.length){
    const value=pending.pop();
    if(!value||typeof value!=='object'||seen.has(value))continue;
    seen.add(value);
    const prototype=Object.getPrototypeOf(value);
    if(!Array.isArray(value)&&prototype!==Object.prototype&&prototype!==null)return false;
    if(value.imageStorage!==undefined&&value.imageStorage!==IMAGE_STORAGE)return false;
    for(const child of Object.values(value)){
      if(typeof child==='string'){
        // Scan raw recovery text as well as normal src properties. An unknown
        // or truncated encoding makes this pass conservative: retain all assets.
        for(const suffix of child.split('atelier-image:').slice(1)){
          const match=/^sha256:([a-f0-9]{64})(?![a-z0-9])/i.exec(suffix);
          if(!match)return false;
          references.add(IMAGE_ASSET_PREFIX+match[1].toLowerCase());
        }
      }else if(child&&typeof child==='object')pending.push(child);
    }
  }
  return true;
}

function pruneUnusedImages(store,records,remove,write) {
  const replaced=new Set([...records.map(record=>record.id),...remove]),references=new Set(),candidates=[];
  for(const record of records){
    if(record.id.startsWith(IMAGE_ASSET_PREFIX))continue;
    if(!storedImageReferences(record,references)){write();return;}
  }
  // A cursor avoids loading every full-size stored image into memory. This is
  // the same read/write transaction as the pending save, so another transaction
  // cannot insert a new reference between the scan and the deletions.
  if(typeof store.openCursor!=='function'){write();return;}
  let request,finished=false;
  const skipError=event=>{event?.preventDefault?.();event?.stopPropagation?.();};
  function finish(clean){
    if(finished)return;finished=true;
    if(clean)for(const id of candidates){
      if(references.has(id))continue;
      try{const deletion=store.delete(id);if(deletion)deletion.onerror=skipError;}catch{/* Retaining an orphan is safer than failing the save. */}
    }
    write();
  }
  try{request=store.openCursor();}catch{finish(false);return;}
  request.onerror=event=>{skipError(event);finish(false);};
  request.onsuccess=()=>{
    try{
      const cursor=request.result;if(!cursor){finish(true);return;}
      const id=cursor.key;
      if(typeof id!=='string'){finish(false);return;}
      if(/^asset:sha256:[a-f0-9]{64}$/.test(id))candidates.push(id);
      else if(!replaced.has(id)){
        const record=cursor.value;
        if(record?.id!==id||!storedImageReferences(record,references)){finish(false);return;}
      }
      cursor.continue();
    }catch{finish(false);}
  };
}

async function writeStored(records,remove=[],message='本地保存失败') {
  const packed=await packStoredRecords(records);
  const database=await openDatabase();
  return new Promise((resolve,reject)=>{
    const tx=database.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);let requestFailure=null;
    const describe=error=>[error?.name,error?.message].filter(Boolean).join('：')||'事务已取消，浏览器未提供错误详情';
    const recordName=id=>id===CURRENT_PROJECT?'当前工程':id===SCENE_NAVIGATION?'源场景返回路径':id.startsWith(IMAGE_ASSET_PREFIX)?'共享图片资源':id.startsWith('source_draft:')?'源场景草稿':id.startsWith(CATALOG_PREFIX)?'恢复目录':id.startsWith('recent:')?'最近工程副本':'自动恢复版本';
    const observe=(request,id,action)=>{if(request)request.onerror=()=>{requestFailure||={error:request.error,where:action+recordName(id)};};};
    tx.oncomplete=resolve;
    tx.onerror=event=>{requestFailure||={error:event.target?.error||tx.error,where:'写入事务'};};
    tx.onabort=()=>reject(new Error(`${message}：${requestFailure?requestFailure.where+' · ':''}${describe(requestFailure?.error||tx.error)}`));
    const write=()=>{
      try {for(const record of packed)observe(store.put(record),record.id,'保存');for(const id of remove)observe(store.delete(id),id,'清理');}
      catch(error){try{tx.abort();}catch(_){}reject(new Error(`${message}：${describe(error)}`));}
    };
    // Evaluate the post-save document view before writing the new images. This
    // can free replaced-image space near quota; a failed save rolls everything
    // back, including the cleanup, rather than damaging the previous workspace.
    pruneUnusedImages(store,packed,remove,write);
  });
}
function documentKey(project) {
  const identity=project.id||['legacy',project.name||'',project.canvas?.width,project.canvas?.height];
  return JSON.stringify(project.editorSceneResource?
    [identity,project.sceneLibraryId||'',project.editorSceneResource]:[identity]);
}
function entryOf(record,kind) {
  return {id:CATALOG_PREFIX+record.id,recordId:record.id,kind,name:record.project?.name||'未命名场景',
    savedAt:record.savedAt,label:record.label||'',projectId:record.project?.id||null,
    nodes:Array.isArray(record.project?.bones)?record.project.bones.length:0,clips:Array.isArray(record.project?.animations)?record.project.animations.length:0,
    source:!!record.project?.editorSceneResource,navigationDepth:Array.isArray(record.navigation)?record.navigation.length:0,raw:!!record.rawCurrent,
    ...(Number.isSafeInteger(record.order)?{order:record.order}:{})};
}
function recentRecords(project,navigation,savedAt,label='自动保存') {
  const record={id:'recent:'+documentKey(project),project,navigation,savedAt,label};
  return [record,entryOf(record,'recent')];
}
function sourceDraftRecords(project,navigation,savedAt){
  if(!navigationMatches(project,navigation))return [];
  const context=navigation.at(-1);if(context.sourceDirty===false)return [];
  const baseRevision=context.baseRevision??context.parent.sceneLibrary?.[context.resourceId]?.revision;
  if(!Number.isInteger(baseRevision)||baseRevision<1)return [];
  return [{id:sourceDraftKey(context),project,libraryId:context.libraryId,resourceId:context.resourceId,baseRevision,baseSignature:context.baseSignature||'legacy',savedAt}];
}
function navigationMatches(project,navigation) {
  const context=navigation.at(-1);
  return !!context&&project.editorSceneResource===context.resourceId&&project.sceneLibraryId===context.libraryId&&project.id===context.sourceId;
}
async function portableNavigation(snapshot) {
  return Promise.all(snapshot.map(async entry=>({...entry,parent:await portableProject(entry.parent,false,{keepEditorState:true})})));
}

/** Save the active workspace and this document's latest copy atomically.
 * A missing navigation option preserves the currently stored matching source
 * path for legacy callers. New editor callers should always pass it explicitly. */
export async function saveProject(value,{navigation}={}) {
  const snapshot=sourceProject(value),captured=navigation===undefined?undefined:checkedSceneNavigation(navigation);
  return enqueueSave(async()=>{
    const project=await portableProject(snapshot,false,{keepEditorState:true});
    let path=captured;
    if(path===undefined){
      const saved=project.editorSceneResource?await readStored(SCENE_NAVIGATION):null;
      try{const candidate=checkedSceneNavigation(saved?.stack||[]);path=navigationMatches(project,candidate)?candidate:[];}catch(_){path=[];}
    }
    const stack=await portableNavigation(path),savedAt=new Date().toISOString();
    await writeStored([{id:CURRENT_PROJECT,project,savedAt},{id:SCENE_NAVIGATION,stack,savedAt},...recentRecords(project,stack,savedAt),...sourceDraftRecords(project,stack,savedAt)]);
    return {savedAt,projectId:project.id||null};
  });
}

/** A switch checkpoint never changes the active workspace. Latest copies of
 * distinct documents are not pruned; only older switch-history versions are. */
export async function checkpointProject(value,{label='切换前自动恢复',navigation=[]}={}) {
  const snapshot=sourceProject(value),captured=checkedSceneNavigation(navigation);
  return enqueueSave(async()=>{
    const project=await portableProject(snapshot,false,{keepEditorState:true}),stack=await portableNavigation(captured);
    const savedAt=new Date().toISOString(),suffix=globalThis.crypto?.randomUUID?.()||`${Date.now()}_${++recoverySequence}_${Math.random().toString(36).slice(2)}`;
    const previous=await catalog('recovery'),order=1+previous.reduce((max,item)=>Math.max(max,item.order||0),0);
    const record={id:'recovery:'+suffix,project,navigation:stack,savedAt,label:String(label).slice(0,120),order};
    const remove=previous.slice(RECOVERY_LIMIT-1).flatMap(item=>[item.recordId,CATALOG_PREFIX+item.recordId]);
    await writeStored([...await legacyWorkspaceRecords(),record,entryOf(record,'recovery'),...recentRecords(project,stack,savedAt,'切换前保存'),...sourceDraftRecords(project,stack,savedAt)],remove,'自动恢复版本保存失败');
    return {id:record.id,savedAt};
  });
}
export async function checkpointStoredCurrent({label='恢复失败前的原始记录'}={}){
  return enqueueSave(async()=>{
    const [current,nav]=await readStoredMany([CURRENT_PROJECT,SCENE_NAVIGATION],{allowMissingAssets:true});if(!current)return null;
    const savedAt=new Date().toISOString();
    const suffix=globalThis.crypto?.randomUUID?.()||`${Date.now()}_${++recoverySequence}`;
    const previous=await catalog('recovery'),order=1+previous.reduce((max,item)=>Math.max(max,item.order||0),0);
    const record={id:'recovery:'+suffix,project:current.project,navigation:nav?.stack||[],rawCurrent:current,rawNavigation:nav,savedAt,label:String(label).slice(0,120),order};
    const remove=previous.slice(RECOVERY_LIMIT-1).flatMap(item=>[item.recordId,CATALOG_PREFIX+item.recordId]);
    await writeStored([...await legacyWorkspaceRecords(),record,entryOf(record,'recovery')],remove,'原始恢复记录保存失败');return{id:record.id,savedAt};
  });
}
export async function prepareWorkspace(value,navigation=[]){
  const snapshot=sourceProject(value),captured=checkedSceneNavigation(navigation);
  return {project:await portableProject(snapshot,false,{keepEditorState:true}),navigation:await portableNavigation(captured)};
}
export async function listRecentProjects(){await saveQueue.catch(()=>{});return catalog('recent');}
export async function listRecoveryProjects(){await saveQueue.catch(()=>{});return catalog('recovery');}
function checkedRecordKind(kind,id){
  if(!['recent','recovery'].includes(kind)||typeof id!=='string'||!id.startsWith(kind+':'))throw new Error('恢复记录标识无效。');
}
async function loadStoredProject(kind,id){
  checkedRecordKind(kind,id);await saveQueue.catch(()=>{});
  const record=await readStored(id);if(!record)throw new Error('这个恢复版本已不存在，请刷新工程库。');
  return {project:sourceProject(record.project),navigation:checkedSceneNavigation(record.navigation||[]),savedAt:record.savedAt,label:record.label||''};
}
export const loadRecentProject=id=>loadStoredProject('recent',id);
export const loadRecoveryProject=id=>loadStoredProject('recovery',id);
/** A rescue file deliberately skips validation, including for manual snapshots. */
export function downloadRecoveryData(record,{name}={}){
  return download(new Blob([JSON.stringify({...record,format:'atelier-motion-recovery',version:1},null,2)],{type:'application/json;charset=utf-8'}),`${safeName(name||record?.project?.name||'恢复记录')}.recovery.json`);
}
export async function downloadStoredProject(kind,id){
  if(kind==='current'){id=CURRENT_PROJECT;}else checkedRecordKind(kind,id);await saveQueue.catch(()=>{});
  const [stored,nav]=await readStoredMany(kind==='current'?[id,SCENE_NAVIGATION]:[id],{allowMissingAssets:true});let record=stored;
  if(!record)throw new Error('这个恢复版本已不存在。');
  if(kind==='current')record={...record,navigation:nav?.stack||[],rawCurrent:clone(record),rawNavigation:nav};
  // Raw rescue is deliberately independent of project validation. Damaged
  // records remain available for repair instead of being silently replaced.
  return downloadRecoveryData(record);
}

function sourceDraftKey({libraryId,resourceId}={}) {
  if(typeof libraryId!=='string'||!libraryId||typeof resourceId!=='string'||!resourceId)throw new Error('源场景草稿标识无效。');
  return 'source_draft:'+JSON.stringify([libraryId,resourceId]);
}
export async function saveSourceDraft(value,{libraryId,resourceId,baseRevision,baseSignature}={}) {
  const id=sourceDraftKey({libraryId,resourceId}),snapshot=sourceProject(value);
  if(snapshot.sceneLibraryId!==libraryId||snapshot.editorSceneResource!==resourceId)throw new Error('源场景草稿与来源不匹配。');
  if(!Number.isInteger(baseRevision)||baseRevision<1||typeof baseSignature!=='string'||!baseSignature)throw new Error('源场景草稿基准无效。');
  return enqueueSave(async()=>{
    const project=await portableProject(snapshot,false,{keepEditorState:true}),savedAt=new Date().toISOString();
    const record={id,project,libraryId,resourceId,baseRevision,baseSignature,savedAt};
    await writeStored([record],[],'源场景草稿保存失败');return clone(record);
  });
}
export async function loadSourceDraft(options){
  const id=sourceDraftKey(options);await saveQueue.catch(()=>{});const record=await readStored(id);
  if(!record)return null;
  const project=sourceProject(record.project);
  if(record.libraryId!==options.libraryId||record.resourceId!==options.resourceId||project.sceneLibraryId!==options.libraryId||project.editorSceneResource!==options.resourceId)throw new Error('保存的源场景草稿与来源不匹配。');
  return {...record,project};
}
export async function deleteSourceDraft(options){const id=sourceDraftKey(options);return enqueueSave(()=>writeStored([],[id],'源场景草稿清理失败'));}

/** Return the most recently saved editable project, or null on a new browser. */
export async function loadSavedProject() {
  await saveQueue.catch(() => {});
  const record = await readStored(CURRENT_PROJECT);
  return record ? sourceProject(record.project) : null;
}

function checkedSourceDirty(value){if(typeof value!=='boolean')throw new Error('源场景修改状态无效。');return value;}
function checkedBaseRevision(value){if(!Number.isInteger(value)||value<1)throw new Error('源场景基准版本无效。');return value;}
function checkedBaseSignature(value){if(typeof value!=='string'||!value)throw new Error('源场景基准指纹无效。');return value;}
function checkedSceneNavigation(value) {
  if (!Array.isArray(value) || value.length > MAX_SCENE_DEPTH) throw new Error('源场景返回路径最多支持 8 层。');
  return value.map(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('源场景返回路径无效。');
    const parent = sourceProject(entry.parent);
    if (typeof entry.resourceId !== 'string' || !Object.hasOwn(parent.sceneLibrary || {}, entry.resourceId)) throw new Error('返回路径中的源场景已经不存在。');
    if (typeof entry.libraryId !== 'string' || !entry.libraryId || entry.libraryId !== parent.sceneLibraryId) throw new Error('返回路径的场景库不匹配。');
    // Project IDs are optional in older valid imports. Preserve an absent ID,
    // while checking every ID supplied by a current editor document.
    if (entry.sourceId !== undefined && (typeof entry.sourceId !== 'string' || !entry.sourceId || entry.sourceId !== parent.sceneLibrary[entry.resourceId].scene.id)) throw new Error('返回路径的源场景 ID 不匹配。');
    if (entry.selected != null && typeof entry.selected !== 'string') throw new Error('返回路径中的选择状态无效。');
    if (entry.animation != null && typeof entry.animation !== 'string') throw new Error('返回路径中的动作状态无效。');
    if (!Number.isFinite(entry.time) || entry.time < 0) throw new Error('返回路径中的播放时间无效。');
    return {parent,resourceId:entry.resourceId,sourceId:entry.sourceId,libraryId:entry.libraryId,
      selected:entry.selected ?? null,animation:entry.animation ?? null,time:entry.time,
      ...(entry.baseRevision===undefined?{}:{baseRevision:checkedBaseRevision(entry.baseRevision)}),
      ...(entry.baseSignature===undefined?{}:{baseSignature:checkedBaseSignature(entry.baseSignature)}),
      ...(entry.sourceDirty===undefined?{}:{sourceDirty:checkedSourceDirty(entry.sourceDirty)})};
  });
}

/** Keep source-scene navigation in browser storage, separate from exported art.
 * An optional current document is committed in the same transaction so a reload
 * cannot observe a new breadcrumb paired with the previous document. */
export async function saveSceneNavigation(value, currentProject) {
  const snapshot = checkedSceneNavigation(value);
  const current = currentProject === undefined ? undefined : sourceProject(currentProject);
  const operation = saveQueue.catch(() => {}).then(async () => {
    const stack = await Promise.all(snapshot.map(async entry => ({...entry,
      parent:await portableProject(entry.parent, false, {keepEditorState:true})})));
    const project = current === undefined ? undefined : await portableProject(current, false, {keepEditorState:true});
    const savedAt = new Date().toISOString();
    await writeStored([{id:SCENE_NAVIGATION,stack,savedAt},...(project===undefined?[]:[{id:CURRENT_PROJECT,project,savedAt}])],[],'源场景返回路径保存失败');
    return {savedAt,depth:stack.length,...(project === undefined ? {} : {projectId:project.id || null})};
  });
  saveQueue = operation;
  return operation;
}

/** Invalid or stale navigation must never prevent opening the saved document. */
export async function loadSceneNavigation() {
  await saveQueue.catch(() => {});
  const record = await readStored(SCENE_NAVIGATION);
  if (!record) return [];
  try { return checkedSceneNavigation(record.stack); }
  catch (_) { return []; }
}

/** Open either a normal editable file or an exported recovery workspace. */
export async function importWorkspaceFile(file){
  if(!file||typeof file.text!=='function')throw new Error('请选择工程或恢复 JSON 文件。');
  let parsed;try{parsed=JSON.parse(await file.text());}catch(_){throw new Error('无法解析这个 JSON 文件。');}
  return importWorkspaceData(parsed);
}
export async function importWorkspaceData(parsed,reader=null){
  if(parsed?.format==='atelier-motion-recovery'&&parsed.version===1){
    const project=await portableProject(parsed.project,true,{keepEditorState:true});
    const navigation=await portableNavigation(checkedSceneNavigation(parsed.navigation||[]));
    if(project.editorSceneResource&&!navigationMatches(project,navigation))throw new Error('恢复文件缺少匹配的源场景返回路径，请先修复该记录。');
    return {project,navigation};
  }
  return {project:await portableProject(parsed,true,{reader}),navigation:[]};
}

export async function importProjectFile(file) {
  if (!file || typeof file.text !== 'function') throw new Error('请选择一个工程 JSON 文件。');
  let parsed;
  try { parsed = JSON.parse(await file.text()); }
  catch (_) { throw new Error('无法解析这个 JSON 文件，请选择从 KuroNeko Motion 或 Atelier Motion 下载的工程。'); }
  return portableProject(parsed, true);
}

export async function downloadProject(value) {
  const project = await portableProject(value, true);
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json;charset=utf-8' });
  return download(blob, `${safeName(project.name)}.atelier.json`);
}

export async function bankCollection(workspace){
  const assets=Object.values(workspace.assets),scenes=[];
  if(!assets.length)throw Error('请先保存至少一个项目场景。');
  const {forward}=projectDependencies(workspace);
  for(const {id,path,scene} of assets){
    try{
      assertGodotExportSupported(scene);
      const runtime=exportRuntime(await portableProject(scene,true));
      scenes.push({id,path,runtime,dependencies:forward.get(id)});
    }catch(error){throw Error(`${path} · ${error.message}`);}
  }
  const entry=workspace.documents[workspace.activeDocumentId]?.assetId||scenes[0].id;
  return {format:'kuro-motion-collection',id:workspace.id,entry,scenes};
}

export async function exportGodot(value, {packageRuntime,bank,workspace} = {}) {
  if(!workspace)assertGodotExportSupported(value);
  const project = workspace||await portableProject(value, true);
  const runtime = workspace?await bankCollection(workspace):exportRuntime(project);
  if(bank==='update'){
    const result=await globalThis.atelierHost.updateBank(runtime);
    return result?{...result,bank:true}:{canceled:true};
  }
  if(bank==='project'){
    const entries=await bankProjectEntries(runtime,async path=>{
      const response=await fetch(new URL('./runtime/godot/'+path,import.meta.url));
      if(!response.ok)throw Error('缺少 Godot 插件文件 · '+path);
      return response.text();
    });
    return download(await makeZip(entries),`${safeName(project.name)}-godot-bank.zip`);
  }
  if (packageRuntime) {
    const entries = await packageRuntime(runtime);
    return download(await makeZip(entries), `${safeName(project.name)}-godot-demo.zip`);
  }
  const manifestURL = new URL('./runtime/godot/files.json', import.meta.url);
  const response = await fetch(manifestURL);
  if (!response.ok) throw new Error('Godot 运行时资源尚未就绪，请稍后重试。');
  const manifest = await response.json();
  const files = Array.isArray(manifest) ? manifest : manifest.files;
  if (!Array.isArray(files) || !files.length) throw new Error('Godot 运行时文件清单无效。');
  const entries = await Promise.all(files.map(async path => {
    if (typeof path !== 'string' || path.startsWith('/') || path.includes('..') || /[\\?#:]/.test(path)) {
      throw new Error('Godot 运行时文件清单包含无效路径。');
    }
    const file = await fetch(new URL(path, manifestURL));
    if (!file.ok) throw new Error(`缺少 Godot 运行时文件：${path}`);
    return { name: path, data: new Uint8Array(await file.arrayBuffer()) };
  }));
  entries.push({ name: 'asset.motion.json', data: JSON.stringify(runtime) });
  const blob = await makeZip(entries);
  return download(blob, `${safeName(project.name)}-godot.zip`);
}

async function renderingResources(value) {
  const project = await portableProject(value, true);
  const textureImages = {};
  await Promise.all(Object.entries(project.textures || {}).map(async ([id, texture]) => {
    textureImages[id] = await loadImage(texture.src);
  }));
  return { project, textureImages };
}

function findAnimation(project, animationId) {
  const animation = project.animations.find(a => a.id === animationId || a.name === animationId);
  if (!animation) throw new Error('找不到要导出的动作，请先选择一个动作。');
  return animation;
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  if (!canvas.getContext('2d')) throw new Error('浏览器无法创建图片画布。');
  return canvas;
}

function canvasPNG(canvas) {
  return new Promise((resolve, reject) => {
    try { canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG 图片编码失败。')), 'image/png'); }
    catch (_) { reject(new Error('无法导出图片，请把素材重新导入编辑器后重试。')); }
  });
}

/** Export real, independent transparent parts without changing the source atlas. */
export async function exportLayers(value) {
  if (value?.renderMode !== 'layers' || value.version !== 2) {
    throw new Error('只支持当前的统一预设格式，请打开 version 2 / layers 预设再导出图片。');
  }
  const { project, textureImages } = await renderingResources(value);
  const states = Object.keys(project.appearances);
  const names = new Map(states.map(id => [id, safeName(id)])), counts = new Map();
  for (const name of names.values()) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) || 0) + 1);
  const folders = new Map(), used = new Set();
  // Keep existing paths unless normalization or case-insensitive extraction
  // would collide. Conflict suffixes depend on the original ID, not its label
  // or position in the appearance list.
  for (const id of states) if (counts.get(names.get(id).toLowerCase()) === 1) {
    folders.set(id, names.get(id)); used.add(names.get(id).toLowerCase());
  }
  for (const id of [...states].sort()) if (!folders.has(id)) {
    const stem = Array.from(names.get(id)).slice(0, 70).join('');
    const hash = crc32(UTF8.encode(id)).toString(16).padStart(8, '0');
    let name = `${stem}-${hash}`, suffix = 2;
    while (used.has(name.toLowerCase())) name = `${stem}-${hash}-${suffix++}`;
    folders.set(id, name); used.add(name.toLowerCase());
  }
  const entries = [], descriptions = [], slices = new Map();
  for (let index = 0; index < project.layers.length; index++) {
    const layer = project.layers[index];
    if (layer.carrier) continue;
    const basename = `${String(index).padStart(3, '0')}-${safeName(layer.id)}`;
    const assets = Object.create(null);
    for (const state of states) {
      const textureId = getLayerTextureId(project, layer, state);
      const texture = project.textures[textureId], image = textureImages[textureId];
      if (!texture || !image) throw new Error(`图层 ${layer.name || layer.id} 在 ${state} 状态缺少实际图片。`);
      const rect = layer.rect;
      const width = Math.max(1, Math.round(rect.width)), height = Math.max(1, Math.round(rect.height));
      const sliceKey = JSON.stringify([textureId, rect.x, rect.y, rect.width, rect.height]);
      let png = slices.get(sliceKey);
      if (!png) {
        const canvas = makeCanvas(width, height);
        const context = canvas.getContext('2d');
        const sx = image.naturalWidth / texture.width, sy = image.naturalHeight / texture.height;
        context.drawImage(image, rect.x * sx, rect.y * sy, rect.width * sx, rect.height * sy, 0, 0, width, height);
        png = await canvasPNG(canvas);
        slices.set(sliceKey, png);
      }
      const filename = `layers/${folders.get(state)}/${basename}.png`;
      entries.push({ name: filename, data: png });
      assets[state] = { file: filename, texture: textureId, width, height };
    }
    descriptions.push({
      id: layer.id, name: layer.name, bone: layer.bone, z: layer.z ?? 0,
      visible: layer.visible !== false, locked: Boolean(layer.locked),
      appearanceLinked: layer.appearanceLinked !== false,
      sourceRect: clone(layer.rect),
      placement: { x: layer.x, y: layer.y, width: layer.width, height: layer.height, rotation: layer.rotation || 0, opacity: layer.opacity ?? 1 },
      assets
    });
    if (index % 6 === 5) await new Promise(resolve => setTimeout(resolve, 0));
  }
  const manifest = {
    format: 'atelier-motion-layer-assets', version: 2, project: 'rig.atelier.json',
    character: project.name, canvas: clone(project.canvas), states,
    layerCount: descriptions.length, layers: descriptions,
    notes: [
      'PNGs are independent transparent atlas crops. Source atlases are not modified.',
      'Placement, static rotation, opacity, visibility, bones, and animation remain in rig.atelier.json.',
      'An appearance-unlinked layer can intentionally use the same image in multiple states.'
    ]
  };
  entries.push({ name: 'rig.atelier.json', data: JSON.stringify(project, null, 2) });
  entries.push({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) });
  const blob = await makeZip(entries);
  return { ...await download(blob, `${safeName(project.name)}-layers.zip`), manifest };
}

function fittedTransform(width, height, bounds, padding = 4) {
  const scale = Math.min(Math.max(1, width - padding * 2) / Math.max(1, bounds.width), Math.max(1, height - padding * 2) / Math.max(1, bounds.height));
  return { scale, x: (width - bounds.width * scale) / 2 - bounds.x * scale, y: (height - bounds.height * scale) / 2 - bounds.y * scale };
}

function frameBounds(project,pose,effects){
  const base=collectBounds(project,pose),fx=effects?.bounds;
  if(!fx)return base;
  return collectBounds([{x:base.minX,y:base.minY},{x:base.maxX,y:base.maxY},{x:fx.minX,y:fx.minY},{x:fx.maxX,y:fx.maxY}]);
}

function drawFrame(context, resources, pose, transform, effects) {
  context.save();
  context.translate(transform.x, transform.y);
  context.scale(transform.scale, transform.scale);
  const result = renderCharacter(context, resources.project, pose, null, {
    textureImages: resources.textureImages,
    drawBones: false, wireframe: false, fallback: false, fxFrame: effects
  });
  context.restore();
  if (!result.ready) throw new Error('角色图片尚未加载完成。');
}

export async function exportFrame(value, animationId, time = 0) {
  const resources = await renderingResources(value);
  const animation = findAnimation(resources.project, animationId);
  const project = resources.project = applyLayerSwapsToProject(resources.project, animation.appearance, animation.layerSwaps);
  const seconds = Number.isFinite(Number(time)) ? Number(time) : 0;
  const clip = animation.loop && seconds === animation.duration ? {...animation,loop:false} : animation;
  const pose = samplePose(project, clip, seconds);
  const effects=sampleEffects(project,clip,seconds);
  const bounds = frameBounds(project, pose, effects);
  const canvas = makeCanvas(project.canvas.width, project.canvas.height);
  drawFrame(canvas.getContext('2d'), resources, pose, fittedTransform(canvas.width, canvas.height, bounds), effects);
  const blob = await canvasPNG(canvas);
  return download(blob, `${safeName(project.name)}-${safeName(animation.id)}-${Math.max(0, seconds).toFixed(2).replace('.', '_')}.png`);
}

export function sequenceLayout(clip,fps,range=null){
  const start=range?.start??0,end=range?.end??clip.duration;
  if(!Number.isInteger(fps)||fps<1||fps>60)throw Error('帧率需为 1 到 60 的整数。');
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||start>=end||end>clip.duration+1e-8)throw Error('导出区间超出动作范围。');
  const count=Math.max(1,Math.ceil((end-start)*fps-1e-9)),pages=Math.ceil(count/48);
  if(count+pages+1>65535)throw Error('序列超出 ZIP 文件数量上限，请缩短时间选区。');
  return {start,end,fps,count,pages};
}

/** One canvas and one proof page are reused. Never reframe a moving subject. */
export async function exportSequence(value,animationId,fps=24,{range=null,signal,progress}={}){
  const resources=await renderingResources(value),clip=findAnimation(resources.project,animationId);
  const project=resources.project=applyLayerSwapsToProject(resources.project,clip.appearance,clip.layerSwaps);
  const layout=sequenceLayout(clip,fps,range),{start,end,count}=layout;
  const canvas=makeCanvas(project.canvas.width,project.canvas.height),ctx=canvas.getContext('2d');
  const ratio=Math.min(160/canvas.width,140/canvas.height),w=Math.max(1,Math.round(canvas.width*ratio)),h=Math.max(1,Math.round(canvas.height*ratio));
  const cell=Math.max(96,w+8),columns=Math.min(8,count),sheet=makeCanvas(cell*columns,(h+26)*Math.min(6,Math.ceil(count/columns))),proof=sheet.getContext('2d');
  const entries=[],frames=[],sheets=[],number=i=>String(i).padStart(5,'0');
  const check=()=>{if(signal?.aborted)throw new DOMException('已取消序列导出。','AbortError');};
  for(let i=0;i<count;i++){
    check();
    const time=start+i/fps,name=`frames/${number(i)}.png`,pos=i%48;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    drawFrame(ctx,resources,samplePose(project,clip,time),{x:0,y:0,scale:1},sampleEffects(project,clip,time));
    entries.push({name,data:await canvasPNG(canvas)});
    frames.push({file:name,time,duration:Math.min(1/fps,end-time)});
    if(!pos){proof.fillStyle='#202124';proof.fillRect(0,0,sheet.width,sheet.height);proof.font='12px monospace';proof.fillStyle='#f1bd94';}
    const x=pos%columns*cell,y=Math.floor(pos/columns)*(h+26);
    proof.drawImage(canvas,x+(cell-w)/2,y+4,w,h);proof.fillText(`${number(i)}  ${time.toFixed(3)}`,x+4,y+h+19);
    if(pos===47||i===count-1){
      const file=`contact/${number(sheets.length)}.png`;
      sheets.push({file,first:i-pos,last:i,columns});entries.push({name:file,data:await canvasPNG(sheet)});
    }
    progress?.(i+1,count);
  }
  // Interior cuts assign a boundary marker to the next export. The action's
  // final marker belongs to its last frame, including on a looping action.
  const events=(clip.events||[]).filter(e=>e.time>=start&&(e.time<end||end===clip.duration&&e.time===end))
    .map(e=>({...e,frame:Math.min(count-1,Math.floor((e.time-start)*fps+1e-9))}));
  const metadata={format:'kuro-png-sequence',version:1,animation:clip.id,canvas:{width:canvas.width,height:canvas.height},...layout,frames,sheets,events};
  entries.push({name:'sequence.json',data:JSON.stringify(metadata,null,2)});
  check();const zip=await makeZip(entries,signal);check();
  return {...await download(zip,`${safeName(project.name)}-${safeName(clip.id)}-frames.zip`),metadata};
}

export function spriteSheetLayout(project, animation, requestedFps = 24) {
  if (!Number.isInteger(requestedFps) || requestedFps < 1 || requestedFps > 60) throw Error('帧率需为 1 到 60 的整数。');
  const desiredCount = Math.max(1, Math.ceil(animation.duration * requestedFps)) + (animation.loop ? 0 : 1);
  const frameCount = Math.min(96, desiredCount);
  const capped = desiredCount > 96;
  const step = capped ? animation.duration / Math.max(1, frameCount - (animation.loop ? 0 : 1)) : 1 / requestedFps;
  const ratio = project.canvas.width / project.canvas.height;
  const frameWidth = Math.max(1, Math.min(256, Math.round(384 * ratio)));
  const frameHeight = Math.max(1, Math.min(384, Math.round(frameWidth / ratio)));
  const columns = Math.min(frameCount, Math.max(1, Math.ceil(Math.sqrt(frameCount * frameHeight / frameWidth))));
  const rows = Math.ceil(frameCount / columns);
  return {frameCount,capped,step,frameWidth,frameHeight,columns,rows};
}

export async function exportSpriteSheet(value, animationId, requestedFps = 24) {
  const resources = await renderingResources(value);
  const animation = findAnimation(resources.project, animationId);
  const project = resources.project = applyLayerSwapsToProject(resources.project, animation.appearance, animation.layerSwaps);
  const {frameCount,capped,step,frameWidth,frameHeight,columns,rows} = spriteSheetLayout(project, animation, requestedFps);
  const samples = Array.from({ length: frameCount }, (_, index) => {
    const time = Math.min(animation.duration, index * step);
    return { time, pose: samplePose(project, animation.id, time),effects:sampleEffects(project,animation.id,time) };
  });
  const bounds = { x: Infinity, y: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const sample of samples) {
    const currentBounds = frameBounds(project, sample.pose, sample.effects);
    bounds.x = Math.min(bounds.x, currentBounds.x); bounds.y = Math.min(bounds.y, currentBounds.y);
    bounds.maxX = Math.max(bounds.maxX, currentBounds.maxX); bounds.maxY = Math.max(bounds.maxY, currentBounds.maxY);
  }
  bounds.width = bounds.maxX - bounds.x; bounds.height = bounds.maxY - bounds.y;
  const canvas = makeCanvas(columns * frameWidth, rows * frameHeight);
  const context = canvas.getContext('2d');
  const transform = fittedTransform(frameWidth, frameHeight, bounds);
  const frames = [];
  for (let index = 0; index < samples.length; index++) {
    const x = (index % columns) * frameWidth, y = Math.floor(index / columns) * frameHeight;
    context.save();
    context.beginPath(); context.rect(x, y, frameWidth, frameHeight); context.clip();
    drawFrame(context, resources, samples[index].pose, { ...transform, x: transform.x + x, y: transform.y + y }, samples[index].effects);
    context.restore();
    const nextTime = samples[index + 1]?.time ?? animation.duration;
    frames.push({ index, time: samples[index].time, duration: Math.max(0, nextTime - samples[index].time), frame: { x, y, w: frameWidth, h: frameHeight } });
    if (index % 6 === 5) await new Promise(resolve => setTimeout(resolve, 0));
  }
  const metadata = {
    format: 'atelier-motion-spritesheet', version: 1, image: 'spritesheet.png',
    character: project.name, animation: { id: animation.id, name: animation.name, loop: Boolean(animation.loop), duration: animation.duration },
    appearance: project.appearance || 'normal', requestedFps, fps: 1 / step, capped,
    frameCount, columns, rows, frameSize: { width: frameWidth, height: frameHeight },
    size: { width: canvas.width, height: canvas.height }, sourceCanvas: clone(project.canvas), sourceBounds: bounds,
    sourceToFrame: transform, frames,
    events: (animation.events || []).map(event => ({ ...event, frame: Math.min(frameCount - 1, Math.max(0, Math.round(event.time / step))) }))
  };
  const blob = await makeZip([
    { name: 'spritesheet.png', data: await canvasPNG(canvas) },
    { name: 'spritesheet.json', data: JSON.stringify(metadata, null, 2) }
  ]);
  return { ...await download(blob, `${safeName(project.name)}-${safeName(animation.id)}-spritesheet.zip`), metadata };
}

function safeName(value) {
  return String(value || 'character').normalize('NFKC').replace(/[^\p{L}\p{N}._ -]+/gu, '-').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 80) || 'character';
}

export async function download(blob, filename) {
  if (globalThis.atelierHost?.saveOutput) {
    const path = await globalThis.atelierHost.saveOutput(filename, await blob.arrayBuffer());
    return {filename, blob, path, canceled:!path};
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return { filename, blob };
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

async function bytesOf(value) {
  if (typeof value === 'string') return UTF8.encode(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  throw new Error('无法打包未知类型的文件。');
}

/** Standard ZIP store records, UTF-8 filenames, CRC32, no CDN or compression library. */
export async function makeZip(entries,signal) {
  if (entries.length > 65535) throw new Error('导出文件数量过多。');
  const chunks = [], central = [];
  let offset = 0, centralSize = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const entry of entries) {
    signal?.throwIfAborted();
    const name = UTF8.encode(entry.name), data = await bytesOf(entry.data), crc = crc32(data);
    if (name.length > 65535 || data.length > 0xffffffff || offset > 0xffffffff) throw new Error('导出内容超出 ZIP 文件大小限制。');
    const local = new Uint8Array(30 + name.length), localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true); localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true); localView.setUint16(10, dosTime, true); localView.setUint16(12, dosDate, true);
    localView.setUint32(14, crc, true); localView.setUint32(18, data.length, true); localView.setUint32(22, data.length, true);
    localView.setUint16(26, name.length, true); local.set(name, 30);
    const directory = new Uint8Array(46 + name.length), centralView = new DataView(directory.buffer);
    centralView.setUint32(0, 0x02014b50, true); centralView.setUint16(4, 20, true); centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true); centralView.setUint16(12, dosTime, true); centralView.setUint16(14, dosDate, true);
    centralView.setUint32(16, crc, true); centralView.setUint32(20, data.length, true); centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, name.length, true); centralView.setUint32(42, offset, true); directory.set(name, 46);
    // Keep immutable frame blobs in the archive. The temporary CRC buffer can
    // then be collected before the next image is read.
    chunks.push(local, entry.data instanceof Blob ? entry.data : data);
    central.push(directory); offset += local.length + data.length; centralSize += directory.length;
  }
  if (offset + centralSize > 0xffffffff) throw new Error('导出内容超出 ZIP 文件大小限制。');
  const end = new Uint8Array(22), endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true); endView.setUint16(8, entries.length, true); endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true); endView.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, end], { type: 'application/zip' });
}

import {validateProjectWorkspace,normalizeProjectWorkspace} from './project-model.js';
import {copyScene} from './scene-copy.js';

export const PROJECT_DATABASE = 'atelier-motion-project-workspaces';
const STORE = 'workspaces', CURRENT = 'current';
const VIEW_PREFIX = 'view:', SUMMARY_PREFIX = 'summary:';
const IMAGE_STORAGE = 'sha256-images-v1', IMAGE_PREFIX = 'image:sha256:', IMAGE_REFERENCE = 'project-image:sha256:';
const IMAGE_HASH_BUDGET = 64 * 1024 * 1024, imageHashes = new Map();
let imageHashBytes = 0;
let queue = Promise.resolve();
const copy = value => structuredClone(value);
const enqueue = task => { const result = queue.catch(() => {}).then(task); queue = result; return result; };

function plainData(value, path = '项目', ancestors = new Set()) {
  if (typeof value === 'string' && value.startsWith('project-image:')) throw Error('项目仍包含内部图片引用，请先从本地项目存储完整恢复后再保存。');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw Error(path + '包含无效数值。'); return; }
  if (value === undefined) return;
  if (typeof value !== 'object' || !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw Error(path + '包含不能保存的运行对象，请只保存场景数据和视图参数。');
  if (ancestors.has(value)) throw Error(path + '包含循环对象引用，无法保存。');
  ancestors.add(value);
  for (const [key, item] of Object.entries(value)) {
    if (key === 'src' && typeof item === 'string' && /^(blob:|file:)/i.test(item)) throw Error('图片仍使用临时地址，请先将图片嵌入项目后再保存。');
    plainData(item, path + '.' + key, ancestors);
  }
  ancestors.delete(value);
}
function checkedSnapshot(project, stripHistory = true, detached = false) {
  const input = stripHistory ? {...project, documents:Object.fromEntries(Object.entries(project.documents || {}).map(([id, document]) => [id, {...document, history:{past:[], future:[]}}]))} : project;
  plainData(input);
  const snapshot = normalizeProjectWorkspace(detached ? input : copy(input)), errors = validateProjectWorkspace(snapshot);
  if (errors.length) throw Error('项目保存失败：' + errors[0]);
  return snapshot;
}
function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(Error('浏览器未提供 IndexedDB，无法保存项目工作区。')); return; }
    let request;
    try { request = indexedDB.open(PROJECT_DATABASE, 1); } catch (error) { reject(error); return; }
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, {keyPath:'id'}); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(Error('项目存储无法打开：' + (request.error?.message || '未知错误')));
    request.onblocked = () => reject(Error('项目存储正在升级，请关闭这个编辑器的其他页面后重试。'));
  });
}
function failure(error) {
  const quota = error?.name === 'QuotaExceededError' || error?.code === 'PROJECT_QUOTA_EXCEEDED';
  const result = Error(quota ? '浏览器项目存储空间不足。请下载项目备份后清理其他项目，再重试保存。' : '项目保存失败：' + (error?.message || '事务未完成；上次保存仍保留。'), {cause:error});
  if (quota) {
    result.code = 'PROJECT_QUOTA_EXCEEDED';
    result.originalMessage = error?.originalMessage || error?.message || '';
    if (result.originalMessage) result.message += ' 浏览器返回：' + result.originalMessage;
  }
  return result;
}
async function storageFailure(error) {
  if (error?.code !== 'PROJECT_QUOTA_EXCEEDED') return error;
  try {
    const estimate = await globalThis.navigator?.storage?.estimate?.();
    if (Number.isFinite(estimate?.usage) && Number.isFinite(estimate?.quota)) {
      const mib = bytes => (bytes / (1024 * 1024)).toFixed(1);
      error.storage = {usage:estimate.usage, quota:estimate.quota, ...(estimate.usageDetails ? {usageDetails:estimate.usageDetails} : {})};
      error.message += ' 当前站点已用 ' + mib(estimate.usage) + ' MiB / 配额 ' + mib(estimate.quota) + ' MiB（包含浏览器缓存和本地工程）。';
      const parts = [['indexedDB','IndexedDB'],['caches','缓存'],['cacheStorage','缓存']].filter(([key]) => Number.isFinite(estimate.usageDetails?.[key])).map(([key, label]) => label + ' ' + mib(estimate.usageDetails[key]) + ' MiB');
      if (parts.length) error.message += ' 其中 ' + parts.join('，') + '。';
    }
  } catch { /* Some browser privacy modes do not expose an estimate. */ }
  return error;
}
async function readRecords(id, prefix = 'project:', keysOnly = false) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readonly'), store = transaction.objectStore(STORE);
      // Listing project metadata must not materialize the entire image pool.
      const range = globalThis.IDBKeyRange?.bound(prefix, prefix + '\uffff');
      const keys = keysOnly && typeof store.getAllKeys === 'function';
      const request = id !== undefined ? store.get(id) : keys ? store.getAllKeys(range) : store.getAll(range);
      request.onsuccess = () => resolve(keysOnly && !keys ? request.result.map(record=>record.id) : request.result);
      request.onerror = () => reject(Error('项目读取失败：' + (request.error?.message || '未知错误')));
      transaction.onabort = () => reject(Error('项目读取已中止，请重试。'));
    });
  } finally { database.close(); }
}

const inlineImage = value => typeof value === 'string' && /^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i.test(value);
const imageReferenceHash = value => /^project-image:sha256:([a-f0-9]{64})$/.exec(value)?.[1];
function visitStrings(value, visit, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  for (const [key, item] of Object.entries(value)) if (typeof item === 'string') visit(value, key, item); else visitStrings(item, visit, seen);
}
function hashImage(source) {
  if (imageHashes.has(source)) { const cached = imageHashes.get(source); imageHashes.delete(source); imageHashes.set(source, cached); return cached; }
  if (!globalThis.crypto?.subtle) throw Error('浏览器无法计算共享图片校验值，请通过 HTTPS 打开编辑器后保存。');
  const promise = crypto.subtle.digest('SHA-256', new TextEncoder().encode(source)).then(buffer => [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, '0')).join(''));
  // Bound the cache while allowing one large source image to remain reusable.
  while (imageHashes.size && (imageHashes.size >= 128 || imageHashBytes + source.length * 2 > IMAGE_HASH_BUDGET)) {
    const oldest = imageHashes.keys().next().value; imageHashBytes -= oldest.length * 2; imageHashes.delete(oldest);
  }
  imageHashes.set(source, promise); imageHashBytes += source.length * 2;
  promise.catch(() => { if (imageHashes.get(source) === promise) { imageHashes.delete(source); imageHashBytes -= source.length * 2; } });
  return promise;
}
async function encodeImages(project) {
  const locations = new Map();
  visitStrings(project, (owner, key, value) => {
    if (!inlineImage(value)) return;
    if (!locations.has(value)) locations.set(value, []);
    locations.get(value).push([owner, key]);
  });
  const images = await Promise.all([...locations].map(async ([src, destinations]) => {
    const hash = await hashImage(src);
    for (const [owner, key] of destinations) owner[key] = IMAGE_REFERENCE + hash;
    return {id:IMAGE_PREFIX + hash, src};
  }));
  return {project, images};
}
async function readImages(hashes) {
  if (!hashes.length) return [];
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readonly'), store = transaction.objectStore(STORE), results = new Array(hashes.length);
      let pending = hashes.length;
      transaction.onabort = () => reject(Error('共享图片读取已中止，请重新打开项目。'));
      for (const [index, hash] of hashes.entries()) {
        const request = store.get(IMAGE_PREFIX + hash);
        request.onsuccess = () => { results[index] = request.result; if (!--pending) resolve(results); };
        request.onerror = () => reject(Error('共享图片读取失败：' + (request.error?.message || '未知错误')));
      }
    });
  } finally { database.close(); }
}
async function hydrateImages(record) {
  if (!record.imageStorage) return record.project; // Earlier v17 raw records remain readable.
  if (record.imageStorage !== IMAGE_STORAGE) throw Error('项目使用了未知的图片存储格式，请从完整项目备份恢复。');
  // IDB already returned a private structured clone of the stored record.
  const project = record.project, references = new Set();
  visitStrings(project, (_owner, _key, value) => { const hash = imageReferenceHash(value); if (hash) references.add(hash); });
  const hashes = [...references], records = await readImages(hashes), images = new Map();
  await Promise.all(hashes.map(async (hash, index) => {
    const src = records[index]?.src;
    if (inlineImage(src) && await hashImage(src) === hash) images.set(hash, src);
  }));
  if (images.size !== hashes.length) throw Error('项目的共享图片缺失或损坏（' + (hashes.length - images.size) + ' 张）。本地记录已保留，请从完整项目备份恢复，或重新导入缺失图片。');
  visitStrings(project, (owner, key, value) => { const hash = imageReferenceHash(value); if (hash) owner[key] = images.get(hash); });
  return project;
}

/** Snapshot before joining the queue: later UI edits cannot alter this write. */
export function saveProjectWorkspace(project, {stripHistory = true} = {}) {
  let snapshot;
  try { snapshot = checkedSnapshot(project, stripHistory); } catch (error) { return Promise.reject(error); }
  const savedAt = new Date().toISOString();
  return enqueue(async () => commitWorkspace(await encodeImages(snapshot), savedAt));
}

// Only used with the worker's detached, immutable scenes. A tab switch changes
// the document views but needn't hash or encode every animation again. Always
// recheck the graph, source mappings, paths, and document/asset signatures.
export function createSnapshotSaver() {
  const verified = new WeakMap(), packed = new WeakMap();
  let base = null;
  return async project => {
    const entries = [];
    const detached = table => Object.fromEntries(Object.entries(table).map(([id, item]) => {
      const record = {...item, scene:null};
      entries.push([record, item.scene]);
      return [id, record];
    }));
    const shell = {...project, assets:detached(project.assets), documents:detached(project.documents)};
    plainData(shell);
    for (const [,scene] of entries) if (!packed.has(scene)) plainData(scene);
    const errors = validateProjectWorkspace(project, verified);
    if (errors.length) throw Error('项目保存失败：' + errors[0]);
    const encoded = await encodeImages(shell), images = new Map(encoded.images.map(image => [image.id, image]));
    // Scene fields in the shell are null. Compare only the small project
    // metadata and the identity of each detached scene, never its JSON.
    const {activeDocumentId, openTabIds, documents, ...metadata} = shell;
    const layoutKey = JSON.stringify({...metadata, documents:Object.values(documents).map(({view,...doc}) => doc)});
    const savedAt = new Date().toISOString();
    if (!images.size && base?.layoutKey === layoutKey && entries.length === base.scenes.length &&
        entries.every(([,scene], i) => scene === base.scenes[i])) {
      const views = Object.fromEntries(Object.entries(documents).map(([id,doc]) => [id,doc.view]));
      return writeRecords(project.id, savedAt, store => {
        store.put({id:VIEW_PREFIX + project.id, version:1, snapshotId:base.id, savedAt, activeDocumentId, openTabIds, views});
      });
    }
    const stored = new Set();
    for (const [record, scene] of entries) {
      if (!packed.has(scene)) packed.set(scene, await encodeImages(copyScene(scene)));
      const data = packed.get(scene);
      // Transfer identical copies once, but keep the persisted draft and
      // published resource independently editable even in earlier clients.
      record.scene = stored.has(scene) ? copyScene(data.project) : data.project;
      stored.add(scene);
      for (const image of data.images) images.set(image.id, image);
    }
    encoded.images = [...images.values()];
    const id = crypto.randomUUID();
    const result = await commitWorkspace(encoded, savedAt, id);
    base = {id, layoutKey, scenes:entries.map(([,scene]) => scene)};
    return result;
  };
}

function workspaceSummary(project,savedAt){
  return {id:project.id,name:project.name,savedAt,assetCount:Object.keys(project.assets||{}).length,openTabCount:project.openTabIds?.length||0};
}
function commitWorkspace({project, images}, savedAt, snapshotId) {
  return writeRecords(project.id, savedAt, (store, abort) => {
    // Get/conditional-put and the current project must commit together.
    for (const image of images) {
      const request = store.get(image.id);
      request.onsuccess = () => {
        if (request.result?.src !== image.src) {
          try { store.put(image); } catch (error) { abort(error); }
        }
      };
      request.onerror = () => abort(request.error);
    }
    store.put({id:'project:' + project.id, project, imageStorage:IMAGE_STORAGE, savedAt, snapshotId});
    store.put({id:SUMMARY_PREFIX+project.id,summary:workspaceSummary(project,savedAt),snapshotId});
    store.delete(VIEW_PREFIX + project.id);
  });
}

async function writeRecords(projectId, savedAt, write) {
  const database = await openDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite'), store = transaction.objectStore(STORE);
      const abort = error => { try { transaction.abort(); } catch {} reject(failure(error)); };
      transaction.oncomplete = resolve;
      transaction.onerror = event => reject(failure(transaction.error || event.target?.error));
      transaction.onabort = () => reject(failure(transaction.error));
      try {
        write(store, abort);
        store.put({id:CURRENT, projectId, savedAt});
      } catch (error) { abort(error); }
    });
    return {projectId, savedAt};
  } catch (error) { throw await storageFailure(error); }
  finally { database.close(); }
}

// An older editor or a fallback write may replace the full snapshot without
// knowing about view records. Never attach old tab state to a different save.
const matchesView = (record, view) => record.snapshotId && view?.version === 1 && view.snapshotId === record.snapshotId;

export async function hasProjectWorkspace(projectId) {
  await queue.catch(() => {});
  return !!(await readRecords('project:' + projectId));
}

export async function loadProjectWorkspace(projectId) {
  await queue.catch(() => {});
  const id = projectId || (await readRecords(CURRENT))?.projectId;
  if (!id) return null;
  const [record,view] = await Promise.all([readRecords('project:' + id),readRecords(VIEW_PREFIX + id)]);
  if (!record) { if (projectId) throw Error('这个项目已不存在，请从项目列表重新选择。'); return null; }
  const project = await hydrateImages(record);
  if (matchesView(record,view)) {
    project.activeDocumentId = view.activeDocumentId;
    project.openTabIds = view.openTabIds;
    for (const [key,doc] of Object.entries(project.documents)) doc.view = view.views[key];
  }
  return checkedSnapshot(project, false, true);
}

export async function listProjectWorkspaces() {
  await queue.catch(() => {});
  // The launcher needs names and counts. Avoid deserializing everyone's
  // animation keys on each visit. Older workspaces gain a summary on save.
  const [keys,summaries,views,current] = await Promise.all([readRecords(undefined,'project:',true),
    readRecords(undefined,SUMMARY_PREFIX),readRecords(undefined,VIEW_PREFIX),readRecords(CURRENT)]);
  const byId = new Map(views.map(view => [view.id,view]));
  const index = new Map(summaries.map(row=>[row.id,row]));
  const rows=await Promise.all(keys.filter(key=>key.startsWith('project:')).map(async key=>{
    const id=key.slice(8),entry=index.get(SUMMARY_PREFIX+id),view=byId.get(VIEW_PREFIX+id);
    if(entry?.summary?.id===id){
      const savedAt=matchesView(entry,view)?view.savedAt:entry.summary.savedAt;
      if(current?.projectId!==id||current.savedAt===savedAt)return {...entry.summary,savedAt};
    }
    const record=await readRecords(key);
    return record&&workspaceSummary(record.project,matchesView(record,view)?view.savedAt:record.savedAt);
  }));
  return rows.filter(Boolean).sort((a,b)=>String(b.savedAt).localeCompare(String(a.savedAt)));
}

export function deleteProjectWorkspace(projectId) {
  return enqueue(async () => {
    const database = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, 'readwrite'), store = transaction.objectStore(STORE);
        transaction.oncomplete = resolve;
        transaction.onerror = event => reject(failure(transaction.error || event.target?.error));
        transaction.onabort = () => reject(failure(transaction.error));
        try {
          store.delete('project:' + projectId);
          store.delete(VIEW_PREFIX + projectId);
          store.delete(SUMMARY_PREFIX + projectId);
          const request = store.get(CURRENT);
          request.onsuccess = () => { if (request.result?.projectId === projectId) store.delete(CURRENT); };
          request.onerror = () => { try { transaction.abort(); } catch {} };
        } catch (error) { try { transaction.abort(); } catch {} reject(failure(error)); }
      });
    } finally { database.close(); }
    return true;
  });
}

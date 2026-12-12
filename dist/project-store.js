import {validateProjectWorkspace,normalizeProjectWorkspace} from './project-model.js';

export const PROJECT_DATABASE = 'atelier-motion-project-workspaces';
const STORE = 'workspaces', CURRENT = 'current';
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
function checkedSnapshot(project, stripHistory = true) {
  const input = stripHistory ? {...project, documents:Object.fromEntries(Object.entries(project.documents || {}).map(([id, document]) => [id, {...document, history:{past:[], future:[]}}]))} : project;
  plainData(input);
  const snapshot = normalizeProjectWorkspace(copy(input)), errors = validateProjectWorkspace(snapshot);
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
async function readRecords(id) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readonly'), store = transaction.objectStore(STORE);
      // Listing project metadata must not materialize the entire image pool.
      const range = globalThis.IDBKeyRange?.bound('project:', 'project:\uffff');
      const request = id === undefined ? (range ? store.getAll(range) : store.getAll()) : store.get(id);
      request.onsuccess = () => resolve(request.result);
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
  const project = copy(record.project), references = new Set();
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
  return enqueue(async () => {
    const encoded = await encodeImages(snapshot);
    const database = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, 'readwrite'), store = transaction.objectStore(STORE);
        transaction.oncomplete = resolve;
        transaction.onerror = event => reject(failure(transaction.error || event.target?.error));
        transaction.onabort = () => reject(failure(transaction.error));
        try {
          // Get/conditional-put is inside the same transaction as the project.
          // Existing images are not rewritten, even after a page reload. A
          // failed quota check rolls back new images, document and current ID.
          for (const image of encoded.images) {
            const request = store.get(image.id);
            request.onsuccess = () => {
              if (request.result?.src !== image.src) {
                try { store.put(image); } catch (error) { try { transaction.abort(); } catch {} reject(failure(error)); }
              }
            };
            request.onerror = () => { try { transaction.abort(); } catch {} reject(failure(request.error)); };
          }
          store.put({id:'project:' + snapshot.id, project:encoded.project, imageStorage:IMAGE_STORAGE, savedAt});
          store.put({id:CURRENT, projectId:snapshot.id, savedAt});
        } catch (error) { try { transaction.abort(); } catch {} reject(failure(error)); }
      });
      return {projectId:snapshot.id, savedAt};
    } catch (error) { throw await storageFailure(error); }
    finally { database.close(); }
  });
}

export async function hasProjectWorkspace(projectId) {
  await queue.catch(() => {});
  return !!(await readRecords('project:' + projectId));
}

export async function loadProjectWorkspace(projectId) {
  await queue.catch(() => {});
  const id = projectId || (await readRecords(CURRENT))?.projectId;
  if (!id) return null;
  const record = await readRecords('project:' + id);
  if (!record) { if (projectId) throw Error('这个项目已不存在，请从项目列表重新选择。'); return null; }
  const project = checkedSnapshot(await hydrateImages(record), false);
  return project;
}

export async function listProjectWorkspaces() {
  await queue.catch(() => {});
  return (await readRecords()).filter(record => record.id.startsWith('project:')).map(record => ({id:record.project.id, name:record.project.name, savedAt:record.savedAt, assetCount:Object.keys(record.project.assets || {}).length, openTabCount:record.project.openTabIds?.length || 0}))
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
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
          const request = store.get(CURRENT);
          request.onsuccess = () => { if (request.result?.projectId === projectId) store.delete(CURRENT); };
          request.onerror = () => { try { transaction.abort(); } catch {} };
        } catch (error) { try { transaction.abort(); } catch {} reject(failure(error)); }
      });
    } finally { database.close(); }
    return true;
  });
}

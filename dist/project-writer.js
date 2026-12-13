// The controller replaces a scene snapshot on edit. Its mutable canvas is
// always separate. Number snapshots only for the lifetime of a single worker
// and retain at most the last successful workspace on either side.
function mapScenes(workspace, map) {
  const table = records => Object.fromEntries(Object.entries(records).map(([id, record]) =>
    [id, {...record, scene:map(record.scene)}]));
  return {...workspace, assets:table(workspace.assets), documents:table(workspace.documents)};
}

export function createWorkspaceReceiver(save) {
  let committed = new Map();
  return async ({workspace, changes}) => {
    const next = new Map(changes);
    const project = mapScenes(workspace, id => {
      if (!next.has(id)) {
        if (!committed.has(id)) throw Error('项目保存缓存缺少场景，请重新保存。');
        next.set(id, committed.get(id));
      }
      return next.get(id);
    });
    const result = await save(project);
    committed = next;
    return result;
  };
}

// Called by the controller's serial save queue. A worker shares the same
// origin and IndexedDB transaction format as the foreground fallback.
export function createWorkspaceWriter(saveLocally, publishedCopies) {
  let worker, disabled = false, serial = 0, committed = new Map();
  return async project => {
    if (disabled || typeof Worker === 'undefined') return saveLocally(project);
    if (!worker) {
      try { worker = new Worker(new URL('./project-worker.js', import.meta.url), {type:'module'}); }
      catch { disabled = true; return saveLocally(project); }
    }
    const changes = [], next = new Map();
    const workspace = mapScenes(project, scene => {
      scene = publishedCopies?.get(scene) || scene;
      if (next.has(scene)) return next.get(scene);
      let id = committed.get(scene);
      if (!id) { id = ++serial; changes.push([id, scene]); }
      next.set(scene, id);
      return id;
    });
    const response = await new Promise(resolve => {
      worker.onmessage = event => resolve(event.data);
      worker.onerror = worker.onmessageerror = event => { event.preventDefault(); resolve(null); };
      try { worker.postMessage({workspace, changes}); } catch { resolve(null); }
    });
    if (!response) {
      worker.terminate(); worker = null; disabled = true; committed.clear();
      return saveLocally(project);
    }
    if (response.error) throw Object.assign(Error(response.error.message), response.error);
    committed = next;
    return response.result;
  };
}

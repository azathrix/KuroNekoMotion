import test, {before, after, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {newAsset, addImageNode} from '../dist/asset-model.js';
import {createProject, createDocument, addPreset, updateDocument, instantiateProjectAsset,normalizeProjectWorkspace} from '../dist/project-model.js';
import {createSnapshotSaver,saveProjectWorkspace, loadProjectWorkspace, listProjectWorkspaces, deleteProjectWorkspace} from '../dist/project-store.js';

const previous = globalThis.indexedDB, records = new Map();
let failNextWrite = false, nextWriteError = null, writes = [];
const database = {objectStoreNames:{contains:() => true}, close(){},
  transaction(name, mode) {
    assert.equal(name, 'workspaces'); const staged = [], tx = {error:null}; let aborted = false, pending = 0, scheduled = false;
    const fail = mode === 'readwrite' && failNextWrite, fault = mode === 'readwrite' ? nextWriteError : null; if (mode === 'readwrite') { failNextWrite = false; nextWriteError = null; }
    function complete() {
      if (scheduled || pending || mode !== 'readwrite') return; scheduled = true;
      queueMicrotask(() => {
        if (pending) { scheduled = false; return; }
        if (aborted || fail) { tx.error = fault || Error('Injected transaction abort'); tx.onabort?.(); return; }
        for (const [operation, value] of staged) { if (operation === 'put') records.set(value.id, structuredClone(value)); else records.delete(value); }
        writes.push(staged); tx.oncomplete?.();
      });
    }
    tx.abort = () => { aborted = true; };
    tx.objectStore = () => ({
      put(value) { staged.push(['put',structuredClone(value)]); complete(); return {}; },
      delete(id) { staged.push(['delete',id]); complete(); return {}; },
      get(id) { const request = {}; pending++; queueMicrotask(() => { request.result = records.has(id) ? structuredClone(records.get(id)) : undefined; request.onsuccess?.(); pending--; complete(); }); return request; },
      getAll() { const request = {}; queueMicrotask(() => { request.result = [...records.values()].map(value => structuredClone(value)); request.onsuccess?.(); }); return request; }
    });
    return tx;
  }
};
before(() => { globalThis.indexedDB = {open() { const request = {result:database}; queueMicrotask(() => request.onsuccess?.()); return request; }}; });
beforeEach(() => { records.clear(); writes = []; failNextWrite = false; nextWriteError = null; });
after(() => { if (previous === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = previous; });
const fixture = () => createProject(newAsset('generic', 'Scene', 100,100), {id:'production',assetId:'scene'});

test('launcher lists pre-index projects and ignores stale summaries after a legacy save or removal',async()=>{
  const p=fixture();await saveProjectWorkspace(p);
  const old=records.get('project:production');old.project.name='在旧版中重命名';old.savedAt='2030-01-01T00:00:00.000Z';
  records.get('current').savedAt=old.savedAt;
  assert.equal((await listProjectWorkspaces())[0].name,old.project.name);
  records.delete('summary:production');
  assert.deepEqual(await listProjectWorkspaces(),[{id:p.id,name:old.project.name,assetCount:1,openTabCount:1,savedAt:old.savedAt}]);
  await saveProjectWorkspace(p);records.delete('project:production');
  assert.deepEqual(await listProjectWorkspaces(),[]);
});

test('navigation writes just the view, survives restart and cannot mask a newer full save', async () => {
  const save=createSnapshotSaver();
  const base=addPreset(fixture(),newAsset('generic','Two',100,100),{assetId:'two'});
  await save(base);
  const next={...base,activeDocumentId:'scene',openTabIds:['two','scene'],documents:{...base.documents,
    scene:{...base.documents.scene,view:{time:.5,selected:'root',zoom:2}}}};
  failNextWrite=true;await assert.rejects(save(next),/保存失败/);
  assert.deepEqual(await loadProjectWorkspace(),base);
  await save(next);
  assert.ok(writes.at(-1).every(([,record])=>!record.project&&!record.src),'switching tabs must not rewrite the project or its textures');
  assert.deepEqual(await loadProjectWorkspace('production'),next);
  assert.deepEqual(await loadProjectWorkspace(),next);
  assert.equal((await listProjectWorkspaces())[0].savedAt,records.get('current').savedAt);
  const draft=structuredClone(next.documents.scene.scene);draft.bones[0].name='Edited root';
  const changed=updateDocument(next,'scene',{scene:draft});
  await save(changed);assert.deepEqual(await loadProjectWorkspace(),changed);
  await save({...changed,activeDocumentId:'two'});
  await saveProjectWorkspace({...base,name:'Newer'});
  assert.deepEqual(await loadProjectWorkspace(),{...base,name:'Newer'});
  await deleteProjectWorkspace(base.id);assert.equal(records.size,0);
});

test('project persistence round trips saved assets, unsaved document view and session independently', async () => {
  let project = fixture(); const scene = structuredClone(project.documents.scene.scene); scene.name = 'Unsaved title';
  project = updateDocument(project, 'scene', {scene,view:{zoom:2,time:.2},history:{past:[{label:'Edit'}],future:[]}});
  project.session = {selectedFolderId:'root'};
  await saveProjectWorkspace(project); const restored = await loadProjectWorkspace();
  assert.equal(restored.assets.scene.scene.name, 'Scene'); assert.equal(restored.documents.scene.scene.name, 'Unsaved title');
  assert.equal(restored.documents.scene.dirty, true); assert.deepEqual(restored.documents.scene.view, {zoom:2,time:.2});
  assert.deepEqual(restored.documents.scene.history, {past:[],future:[]}); assert.deepEqual(restored.session, {selectedFolderId:'root'});
  assert.equal((await listProjectWorkspaces())[0].id, 'production');
});

test('queued writes capture their own snapshots and aborted writes retain the complete previous workspace', async () => {
  const project = fixture(), first = saveProjectWorkspace(project); project.name = 'Second'; const second = saveProjectWorkspace(project); project.name = 'Changed after request';
  await Promise.all([first,second]);
  assert.equal(writes[0][0][1].project.name, '未命名项目'); assert.equal((await loadProjectWorkspace()).name, 'Second');
  const before = structuredClone([...records]); failNextWrite = true;
  await assert.rejects(saveProjectWorkspace({...project,name:'Failed'}), /保存失败/); assert.deepEqual([...records], before);
  await saveProjectWorkspace({...project,name:'After failure'}); assert.equal((await loadProjectWorkspace()).name, 'After failure');
  await deleteProjectWorkspace(project.id); assert.equal(await loadProjectWorkspace(), null);
});

test('runtime objects and temporary image addresses are refused before a transaction is queued', async () => {
  const project = fixture(); project.session.image = new Date();
  await assert.rejects(saveProjectWorkspace(project), /运行对象/); assert.equal(writes.length, 0);
  delete project.session.image; project.documents.scene.scene.textures.temporary = {src:'blob:expired',width:1,height:1};
  await assert.rejects(saveProjectWorkspace(project), /临时地址/); assert.equal(writes.length, 0);
});

test('one content-addressed image serves saved assets, open drafts and nested render caches without repeated image writes', async () => {
  const image = 'data:image/png;base64,' + 'abcdefghijklmnop'.repeat(10000);
  const hero = newAsset('generic','Hero',100,100); addImageNode(hero,'root',{src:image,width:10,height:10,name:'Artwork'},50,50);
  let project = createProject(hero,{id:'images',assetId:'hero'});
  project = addPreset(project,newAsset('generic','Room',200,200),{assetId:'room'});
  project = instantiateProjectAsset(project,'room','hero',{x:30,y:40}).project;
  const original = structuredClone(project); await saveProjectWorkspace(project);
  const imageRecords = [...records.values()].filter(record => record.id.startsWith('image:sha256:'));
  assert.equal(imageRecords.length,1); assert.equal(imageRecords[0].src,image);
  const encoded = records.get('project:images');
  assert.equal(encoded.imageStorage,'sha256-images-v1'); assert.ok(!JSON.stringify(encoded.project).includes('data:image/'));
  assert.ok(JSON.stringify(encoded.project).length < JSON.stringify(original).length / 2);
  assert.deepEqual(project,original,'IDB encoding must not replace in-memory texture URLs');
  assert.deepEqual(await loadProjectWorkspace(),original);
  await saveProjectWorkspace(project);
  assert.equal(writes.at(-1).filter(([operation,record]) => operation === 'put' && record.id.startsWith('image:sha256:')).length,0,'unchanged images are only read, never rewritten');
  assert.equal((await listProjectWorkspaces()).length,1);
});

test('new image records and workspace commit atomically, and a missing or corrupted pool entry fails without resetting stored work', async () => {
  const scene = newAsset('generic','Artwork',100,100); addImageNode(scene,'root',{src:'data:image/png;base64,first',width:10,height:10,name:'Art'},50,50);
  let project = createProject(scene,{id:'atomic-images',assetId:'art'}); await saveProjectWorkspace(project);
  const previous = structuredClone([...records]), draft = structuredClone(project.documents.art.scene), textureId = draft.layers[0].texture;
  draft.textures[textureId].src = 'data:image/png;base64,second'; project = updateDocument(project,'art',{scene:draft});
  failNextWrite = true; await assert.rejects(saveProjectWorkspace(project),/保存失败/);
  assert.deepEqual([...records],previous); assert.equal((await loadProjectWorkspace()).documents.art.scene.textures[textureId].src,'data:image/png;base64,first');
  await saveProjectWorkspace(project); const imageRecord = [...records.values()].find(record => record.src === 'data:image/png;base64,second');
  assert.ok(imageRecord); const preserved = structuredClone(records.get('project:atomic-images'));
  records.delete(imageRecord.id); await assert.rejects(loadProjectWorkspace(),/图片缺失或损坏/);
  assert.deepEqual(records.get('project:atomic-images'),preserved);
  records.set(imageRecord.id,{...imageRecord,src:'data:image/png;base64,corrupted'}); await assert.rejects(loadProjectWorkspace(),/图片缺失或损坏/);
  assert.deepEqual(records.get('project:atomic-images'),preserved);
});

test('previous raw v17 project records load and the next save adopts image pooling without deleting unrelated records', async () => {
  const scene = newAsset('generic','Raw',100,100); addImageNode(scene,'root',{src:'data:image/png;base64,raw',width:1,height:1,name:'Art'},50,50);
  const project = createProject(scene,{id:'raw',assetId:'raw'});
  records.set('project:raw',{id:'project:raw',project:structuredClone(project),savedAt:'2026-01-01T00:00:00.000Z'});
  records.set('current',{id:'current',projectId:'raw'}); records.set('external-backup',{id:'external-backup',preserved:true});
  assert.deepEqual(await loadProjectWorkspace(),project); await saveProjectWorkspace(project);
  assert.equal(records.get('project:raw').imageStorage,'sha256-images-v1'); assert.equal(records.get('external-backup').preserved,true);
  assert.deepEqual(await loadProjectWorkspace(),project);
});

test('quota failures retain the browser error and attach one origin usage estimate without deleting saved data', async () => {
  const project = fixture(); await saveProjectWorkspace(project); const before = structuredClone([...records]);
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis,'navigator'); let calls = 0;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{storage:{estimate:async () => { calls++; return {usage:53.8*1024*1024,quota:10293.8*1024*1024,usageDetails:{indexedDB:40*1024*1024,caches:13.8*1024*1024}}; }}}});
  try {
    failNextWrite = true; nextWriteError = Object.assign(Error('Disk space is unavailable'),{name:'QuotaExceededError'});
    await assert.rejects(saveProjectWorkspace(project),error => {
      assert.equal(error.code,'PROJECT_QUOTA_EXCEEDED'); assert.equal(error.originalMessage,'Disk space is unavailable');
      assert.match(error.message,/Disk space is unavailable/); assert.match(error.message,/53\.8 MiB \/ 配额 10293\.8 MiB/); assert.match(error.message,/IndexedDB 40\.0 MiB/);
      assert.equal(error.storage.usageDetails.caches,13.8*1024*1024); return true;
    });
    assert.equal(calls,1); assert.deepEqual([...records],before);
  } finally { if (oldNavigator) Object.defineProperty(globalThis,'navigator',oldNavigator); else delete globalThis.navigator; }
});

test('a workspace containing only unsaved documents restores all image data, tab IDs and saved-resource absence',async()=>{
  const scene=newAsset('generic','Draft artwork',200,200);addImageNode(scene,'root',{src:'data:image/png;base64,draft-only',width:8,height:8,name:'Draft art'},50,60);
  let project=createDocument(createProject(undefined,{id:'draft-workspace'}),scene,{documentId:'draft-one'});
  project=createDocument(project,structuredClone(scene),{documentId:'draft-two'});
  await saveProjectWorkspace(project);const restored=await loadProjectWorkspace();
  assert.deepEqual(restored,project);assert.deepEqual(restored.assets,{});assert.deepEqual(restored.openTabIds,['draft-one','draft-two']);
  assert.equal([...records.values()].filter(record=>record.id.startsWith('image:sha256:')).length,1);
  assert.equal((await listProjectWorkspaces())[0].assetCount,0);
});

test('raw v1 untitled workspaces migrate on load without rewriting the original record until the next save',async()=>{
  const source=newAsset('generic','Old draft',200,200);addImageNode(source,'root',{src:'data:image/png;base64,legacy-draft',width:8,height:8,name:'Art'},50,60);
  const legacy=createProject(source,{id:'legacy-v1',assetId:'legacy-draft'});legacy.version=1;legacy.activeAssetId=legacy.activeDocumentId;delete legacy.activeDocumentId;
  legacy.assets['legacy-draft'].untitled=true;delete legacy.documents['legacy-draft'].id;legacy.documents['legacy-draft'].dirty=true;
  const record={id:'project:legacy-v1',project:structuredClone(legacy),savedAt:'2026-01-01T00:00:00.000Z'};
  records.set(record.id,record);records.set('current',{id:'current',projectId:'legacy-v1'});
  const expected=normalizeProjectWorkspace(legacy),restored=await loadProjectWorkspace();assert.deepEqual(restored,expected);assert.deepEqual(records.get(record.id),record);
  assert.equal(restored.documents['legacy-draft'].assetId,null);assert.deepEqual(restored.assets,{});
  await saveProjectWorkspace(restored);assert.equal(records.get(record.id).project.version,2);assert.deepEqual(await loadProjectWorkspace(),expected);
});

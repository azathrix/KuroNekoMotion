import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {
  saveProject,loadSavedProject,loadSceneNavigation,checkpointProject,checkpointStoredCurrent,
  listRecentProjects,listRecoveryProjects,loadRecentProject,loadRecoveryProject,downloadStoredProject,
  saveSourceDraft,loadSourceDraft,deleteSourceDraft,prepareWorkspace,importWorkspaceFile
} from '../dist/io.js';
import {newAsset,addImageNode} from '../dist/asset-model.js';
import {addSceneResource,openSceneResource,updateSceneResource} from '../dist/scene-model.js';

const require=createRequire(import.meta.url);
let graphics;try{graphics=require('@napi-rs/canvas');}catch(error){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}
const previous=Object.fromEntries(['document','Image','indexedDB','IDBKeyRange','setTimeout'].map(key=>[key,globalThis[key]]));
const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL;
const records=new Map(),urls=new Map();
let failure=null;

// Writes are staged until transaction completion. Failures can occur before a
// later put, after all requests, or during pruning, so tests observe rollback
// across the current workspace, navigation, metadata and document records.
const database={objectStoreNames:{contains:name=>name==='projects'},close(){},createObjectStore(){},
  transaction(name,mode){
    assert.equal(name,'projects');
    const staged=[],requests=[],fault=mode==='readwrite'?failure:null,tx={error:null};let aborted=false,puts=0;
    if(mode==='readwrite')failure=null;
    tx.abort=()=>{aborted=true;};
    tx.objectStore=()=>({
      put(value){if(fault?.put===++puts)throw Error('forced put failure');staged.push(['put',structuredClone(value)]);const request={};requests.push(request);return request;},
      delete(id){if(fault?.remove)throw Error('forced prune failure');staged.push(['delete',id]);},
      get(id){const request={};queueMicrotask(()=>{request.result=records.has(id)?structuredClone(records.get(id)):undefined;request.onsuccess?.();});return request;},
      getAll(range){const request={};queueMicrotask(()=>{request.result=[...records.values()].filter(value=>!range||(value.id>=range.lower&&value.id<=range.upper)).map(value=>structuredClone(value));request.onsuccess?.();});return request;}
    });
    if(mode==='readwrite')queueMicrotask(()=>{
      if(fault?.requestAt){const request=requests[fault.requestAt-1];request.error={name:'QuotaExceededError',message:'test quota exhausted'};request.onerror?.();tx.onerror?.({target:request});tx.error=request.error;tx.onabort?.();return;}
      if(aborted||fault?.abort){tx.error=new Error('forced transaction abort');tx.onabort?.();return;}
      for(const [action,value] of staged)if(action==='put')records.set(value.id,value);else records.delete(value);
      tx.oncomplete?.();
    });
    return tx;
  }
};

before(()=>{
  globalThis.indexedDB={open(){const request={result:database};queueMicrotask(()=>request.onsuccess?.());return request;}};
  globalThis.IDBKeyRange={bound:(lower,upper)=>({lower,upper})};
  globalThis.document={baseURI:'https://recovery.test/',body:{appendChild(){}},createElement(tag){
    if(tag==='canvas')return graphics.createCanvas(1,1);assert.equal(tag,'a');return {style:{},click(){},remove(){}};
  }};
  globalThis.Image=graphics.Image;
  URL.createObjectURL=blob=>{const id='blob:recovery-'+urls.size;urls.set(id,blob);return id;};URL.revokeObjectURL=url=>urls.delete(url);
  globalThis.setTimeout=(fn,delay,...args)=>{const timer=previous.setTimeout(fn,delay,...args);if(delay===60000)timer.unref();return timer;};
});
beforeEach(()=>{records.clear();failure=null;});
after(()=>{
  for(const [key,value] of Object.entries(previous))if(value===undefined)delete globalThis[key];else globalThis[key]=value;
  URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;
});

function asset(name='Scene',image=graphics.createCanvas(1,1).toDataURL('image/png')){
  const p=newAsset('scene',name,64,64);
  addImageNode(p,'root',{src:image,width:1,height:1,name:'Artwork'},32,32);
  const layer=p.layers[0],texture=layer.texture;
  p.textures.normal=p.textures[texture];delete p.textures[texture];layer.texture='normal';
  p.appearances.normal.texture='normal';return p;
}
function fixture(image){
  const parent=asset('Parent',image),source=asset('Source',image);addSceneResource(parent,source,{id:'actor'});
  const current=openSceneResource(parent,'actor');current.editorSceneResource='actor';
  const context={parent,resourceId:'actor',sourceId:current.id,libraryId:parent.sceneLibraryId,selected:'root',animation:'idle',time:.25,baseRevision:1,baseSignature:'base-v1',sourceDirty:true};
  return {parent,current,navigation:[context],options:{libraryId:parent.sceneLibraryId,resourceId:'actor',baseRevision:1,baseSignature:'base-v1'}};
}
const stored=()=>structuredClone([...records.entries()]);
function noisyImage(seed=17){
  const canvas=graphics.createCanvas(256,256),context=canvas.getContext('2d'),pixels=context.createImageData(256,256);
  for(let i=0;i<pixels.data.length;i+=4){seed=(Math.imul(seed,1664525)+1013904223)>>>0;pixels.data[i]=seed&255;pixels.data[i+1]=(seed>>>8)&255;pixels.data[i+2]=(seed>>>16)&255;pixels.data[i+3]=255;}
  context.putImageData(pixels,0,0);return canvas.toDataURL('image/png');
}

test('switch checkpoints keep each document latest and rename does not create a new recent identity',async()=>{
  const first=asset('First'),second=asset('Second');
  // A storage record with embedded images already contains a canonical preset.
  records.set('current',{id:'current',project:first,savedAt:'2025-01-01T00:00:00.000Z'});
  assert.equal((await loadSavedProject()).id,first.id);
  await saveProject(first,{navigation:[]});
  const checkpoint=await checkpointProject(first,{label:'打开另一个工程之前'});
  await saveProject(second,{navigation:[]});
  let recent=await listRecentProjects();assert.equal(recent.length,2);
  const firstId=recent.find(row=>row.projectId===first.id).id;
  assert.equal((await loadRecentProject(firstId)).project.name,'First');
  first.name='Renamed';await saveProject(first,{navigation:[]});
  recent=await listRecentProjects();assert.equal(recent.length,2);assert.equal((await loadRecentProject(firstId)).project.name,'Renamed');
  const old=await loadRecoveryProject(checkpoint.id);assert.equal(old.project.name,'First');assert.deepEqual(old.navigation,[]);
  assert.equal((await loadSavedProject()).name,'Renamed','reading history changed the active document');
});

test('source recovery captures navigation, baseline and source identity without overwriting root recent copies',async()=>{
  const {parent,current,navigation}=fixture(),parentName=parent.name,sourceName=current.name;
  const saving=saveProject(current,{navigation});current.name='Edit after save call';parent.name='Parent edited after save call';navigation[0].time=1.8;await saving;
  const saved=await loadSavedProject(),path=await loadSceneNavigation();
  assert.equal(saved.name,sourceName);assert.equal(path[0].parent.name,parentName);assert.equal(path[0].time,.25);
  assert.equal(path[0].baseRevision,1);assert.equal(path[0].baseSignature,'base-v1');assert.equal(path[0].sourceDirty,true);
  const checkpoint=await checkpointProject(saved,{navigation:path,label:'离开源场景'});
  const recovered=await loadRecoveryProject(checkpoint.id);assert.equal(recovered.project.editorSceneResource,'actor');assert.equal(recovered.navigation[0].parent.id,parent.id);
  // saveProject(source) callers without explicit navigation retain only a matching stored path.
  await saveProject(saved);assert.equal((await loadSceneNavigation()).length,1);
  const independent=asset('Independent');independent.id=saved.id;
  await saveProject(independent);assert.deepEqual(await loadSceneNavigation(),[]);
  const recent=await listRecentProjects();assert.equal(recent.length,2);assert.equal(recent.filter(row=>row.source).length,1);
  assert.equal((await loadRecentProject(recent.find(row=>row.source).id)).navigation[0].resourceId,'actor');
  await saveProject(saved);assert.deepEqual(await loadSceneNavigation(),[],'unmatched old navigation was adopted');
});

test('save rollback is atomic across current, navigation, recent and draft and the queue continues after failure',async()=>{
  const {current,navigation,options}=fixture();await saveProject(current,{navigation});const before=stored();
  current.name='Rejected update';navigation[0].parent.name='Rejected parent update';
  failure={put:2};await assert.rejects(saveProject(current,{navigation}),/forced put failure/);assert.deepEqual(stored(),before);
  failure={abort:true};await assert.rejects(saveProject(current,{navigation}),/forced transaction abort/);assert.deepEqual(stored(),before);
  failure={requestAt:5};await assert.rejects(saveProject(current,{navigation}),/保存源场景草稿.*QuotaExceededError.*test quota exhausted/);assert.deepEqual(stored(),before);
  assert.equal((await loadSourceDraft(options)).project.name,'Source');
  const first=asset('Queued one'),last=asset('Queued final');
  const a=saveProject(first,{navigation:[]}),b=saveProject(last,{navigation:[]});last.name='Changed after queue';await Promise.all([a,b]);
  assert.equal((await loadSavedProject()).name,'Queued final');assert.equal((await listRecentProjects()).length,3);
});

test('history keeps exactly the latest 20 checkpoints while preserving every document latest and current',async()=>{
  const active=asset('Active');await saveProject(active,{navigation:[]});const beforeCurrent=structuredClone(records.get('current'));
  const ids=[];
  for(let i=0;i<23;i++)ids.push((await checkpointProject(asset('Version '+i),{label:'Checkpoint '+i})).id);
  const history=await listRecoveryProjects();assert.equal(history.length,20);assert.deepEqual(history.map(row=>row.id),ids.slice(3).reverse());
  assert.equal((await listRecentProjects()).length,24);assert.deepEqual(records.get('current'),beforeCurrent);
  await assert.rejects(loadRecoveryProject(ids[0]),/已不存在/);
  const beforePrune=stored();failure={remove:true};await assert.rejects(checkpointProject(asset('Failed checkpoint')),/forced prune failure/);assert.deepEqual(stored(),beforePrune);
  failure={abort:true};await assert.rejects(checkpointProject(asset('Aborted checkpoint')),/forced transaction abort/);assert.deepEqual(stored(),beforePrune);
  const next=await checkpointProject(active);assert.equal((await listRecoveryProjects())[0].id,next.id);assert.equal((await listRecoveryProjects()).length,20);
});

test('source drafts remain isolated, preserve conflicts and survive opening the clean applied version',async()=>{
  const {parent,current,navigation,options}=fixture();current.name='Retained draft';
  await saveSourceDraft(current,options);
  const revised=asset('Applied revision two');updateSceneResource(parent,'actor',revised);
  const clean=openSceneResource(parent,'actor');clean.editorSceneResource='actor';
  const cleanPath=[{...navigation[0],parent,sourceId:clean.id,baseRevision:2,sourceDirty:false}];
  await saveProject(clean,{navigation:cleanPath});await checkpointProject(clean,{navigation:cleanPath});
  const old=await loadSourceDraft(options);assert.equal(old.project.name,'Retained draft');assert.equal(old.baseRevision,1,'a conflicting retained draft was silently overwritten');
  const other=fixture();assert.equal(await loadSourceDraft(other.options),null,'same resource name leaked into another library');
  clean.name='New dirty draft';cleanPath[0].sourceDirty=true;await saveProject(clean,{navigation:cleanPath});
  assert.equal((await loadSourceDraft(options)).baseRevision,2);assert.equal((await loadSourceDraft(options)).project.name,'New dirty draft');
  const before=stored();failure={abort:true};await assert.rejects(deleteSourceDraft(options),/forced transaction abort/);assert.deepEqual(stored(),before);
  await deleteSourceDraft(options);assert.equal(await loadSourceDraft(options),null);
});

test('corrupt current is retained and downloadable before a different project replaces it',async()=>{
  const corrupt={id:'current',project:{name:'Damaged source',unknown:['recover this'],format:'unknown'},savedAt:'2025-01-01T00:00:00.000Z',unknownRecordField:{retained:true}};
  records.set('current',structuredClone(corrupt));records.set('scene_navigation',{id:'scene_navigation',stack:'malformed path'});
  await assert.rejects(loadSavedProject(),/只支持|不支持/);
  const raw=JSON.parse(await(await downloadStoredProject('current')).blob.text());assert.deepEqual(raw.rawCurrent,corrupt);assert.equal(raw.navigation,'malformed path');
  const before=stored();failure={abort:true};await assert.rejects(checkpointStoredCurrent(),/forced transaction abort/);assert.deepEqual(stored(),before);
  const checkpoint=await checkpointStoredCurrent();assert.deepEqual(records.get('current'),corrupt);
  const history=await listRecoveryProjects();assert.equal(history[0].raw,true);assert.equal(history[0].id,checkpoint.id);
  await assert.rejects(loadRecoveryProject(checkpoint.id),/只支持|不支持/);
  await saveProject(asset('Replacement'),{navigation:[]});
  const rescue=JSON.parse(await(await downloadStoredProject('recovery',checkpoint.id)).blob.text());assert.deepEqual(rescue.rawCurrent,corrupt);assert.equal(rescue.navigation,'malformed path');
  assert.equal((await listRecentProjects()).length,1,'a damaged project entered the latest-document list');
});

test('retired project formats can be rescued byte-for-value but cannot reopen or silently migrate',async()=>{
  for(const legacyVersion of [1,2]){
    records.clear();
    const old=asset('Old document');delete old.bones[0].preset;
    if(legacyVersion===1){old.version=1;delete old.renderMode;old.bones[0].kind='bone';}
    const original={id:'current',project:structuredClone(old),savedAt:'2025-01-01T00:00:00.000Z',unknownField:{preserve:true}};
    records.set('current',structuredClone(original));
    await assert.rejects(loadSavedProject(),/只支持|根节点|preset/);
    assert.deepEqual(records.get('current'),original,'rejected load rewrote the old document');
    const checkpoint=await checkpointStoredCurrent();
    await assert.rejects(loadRecoveryProject(checkpoint.id),/只支持|根节点|preset/);
    const backup=JSON.parse(await(await downloadStoredProject('recovery',checkpoint.id)).blob.text());
    assert.deepEqual(backup.rawCurrent,original);
    await assert.rejects(importWorkspaceFile({text:async()=>JSON.stringify(backup)}),/只支持|根节点|preset/);
    await saveProject(asset('Canonical replacement'),{navigation:[]});
    const rescued=JSON.parse(await(await downloadStoredProject('recovery',checkpoint.id)).blob.text());
    assert.deepEqual(rescued.rawCurrent,original,'replacement destroyed the raw old-document backup');
    assert.equal((await listRecentProjects()).length,1);
  }
});

test('recovery download can reopen the full source workspace and ordinary imports remain clean',async()=>{
  const {current,navigation}=fixture();await saveProject(current,{navigation});
  const recent=(await listRecentProjects())[0],file=await downloadStoredProject('recent',recent.id);
  const reopened=await importWorkspaceFile({text:()=>file.blob.text()});assert.equal(reopened.project.editorSceneResource,'actor');assert.equal(reopened.navigation[0].parent.id,navigation[0].parent.id);
  const ordinary=await importWorkspaceFile({text:async()=>JSON.stringify(current)});assert.equal(ordinary.project.editorSceneResource,undefined);assert.deepEqual(ordinary.navigation,[]);
  const invalid=JSON.parse(await file.blob.text());invalid.navigation=[];
  await assert.rejects(importWorkspaceFile({text:async()=>JSON.stringify(invalid)}),/缺少匹配/);
  const snapshot=prepareWorkspace(current,navigation);current.name='Changed after snapshot';navigation[0].parent.name='Changed parent';
  const portable=await snapshot;assert.equal(portable.project.name,'Source');assert.equal(portable.navigation[0].parent.name,'Parent');
});

test('invalid baseline or mismatched draft identity is rejected before any stored record changes',async()=>{
  const {current,navigation,options}=fixture();await saveProject(current,{navigation});const before=stored();
  await assert.rejects(saveSourceDraft(current,{...options,resourceId:'different'}),/来源不匹配/);
  await assert.rejects(saveSourceDraft(current,{...options,baseRevision:0}),/基准无效/);
  await assert.rejects(saveProject(current,{navigation:[{...navigation[0],baseRevision:NaN}]}),/基准版本无效/);
  await assert.rejects(saveProject(current,{navigation:[{...navigation[0],sourceDirty:'yes'}]}),/修改状态无效/);
  assert.deepEqual(stored(),before);
});

test('current, navigation, drafts and multiple checkpoints share one image while all public reads remain portable',async()=>{
  const image=noisyImage(),{current,navigation,options}=fixture(image);
  current.notes='atelier-image:sha256:ordinary note';await saveProject(current,{navigation});
  for(let i=0;i<6;i++){current.name='Revision '+i;await checkpointProject(current,{navigation});}
  await saveProject(current,{navigation});
  const assets=[...records.values()].filter(record=>record.id.startsWith('asset:sha256:'));
  assert.equal(assets.length,1);assert.equal(assets[0].src,image);
  for(const record of records.values())if(!record.id.startsWith('asset:sha256:'))assert.doesNotMatch(JSON.stringify(record),/data:image\/png;base64,/);
  assert.ok(JSON.stringify([...records.values()]).length<image.length*1.3,'history still duplicates the large image payload');
  assert.equal((await loadSavedProject()).textures.normal.src,image);assert.equal((await loadSavedProject()).notes,current.notes);
  assert.equal((await loadSceneNavigation())[0].parent.textures.normal.src,image);
  assert.equal((await loadSourceDraft(options)).project.textures.normal.src,image);
  const recent=(await listRecentProjects())[0],recovery=(await listRecoveryProjects())[0];
  assert.equal((await loadRecentProject(recent.id)).project.textures.normal.src,image);
  assert.equal((await loadRecoveryProject(recovery.id)).navigation[0].parent.textures.normal.src,image);
  const backup=JSON.parse(await(await downloadStoredProject('recovery',recovery.id)).blob.text());
  assert.equal(backup.project.textures.normal.src,image);assert.equal(backup.navigation[0].parent.textures.normal.src,image);assert.equal(backup.imageStorage,undefined);
});

test('a checkpoint deduplicates embedded images in canonical current and navigation atomically without discarding either document',async()=>{
  const {current,navigation}=fixture(noisyImage(29)),legacyCurrent={id:'current',project:structuredClone(current),savedAt:'2026-01-01T00:00:00.000Z'},legacyPath={id:'scene_navigation',stack:structuredClone(navigation)};
  records.set('current',legacyCurrent);records.set('scene_navigation',legacyPath);
  assert.equal((await loadSavedProject()).textures.normal.src,current.textures.normal.src);
  const before=stored();failure={abort:true};await assert.rejects(checkpointProject(current,{navigation}),/forced transaction abort/);assert.deepEqual(stored(),before);
  const checkpoint=await checkpointProject(current,{navigation});
  assert.equal(records.get('current').imageStorage,'sha256-v1');assert.equal(records.get('scene_navigation').imageStorage,'sha256-v1');
  assert.match(records.get('current').project.textures.normal.src,/^atelier-image:sha256:[a-f0-9]{64}$/);
  assert.equal(legacyCurrent.project.textures.normal.src,current.textures.normal.src,'migration mutated an in-memory legacy record');
  assert.deepEqual(await loadSavedProject(),current);assert.deepEqual(await loadSceneNavigation(),navigation);
  assert.equal((await loadRecoveryProject(checkpoint.id)).project.textures.normal.src,current.textures.normal.src);
});

test('a failed first write of a new shared image leaves no orphan asset and does not change the active workspace',async()=>{
  const first=asset('Original');await saveProject(first,{navigation:[]});const before=stored(),next=asset('New image',noisyImage(33));
  failure={requestAt:1};await assert.rejects(saveProject(next,{navigation:[]}),/共享图片资源.*QuotaExceededError/);assert.deepEqual(stored(),before);
  await saveProject(next,{navigation:[]});assert.equal((await loadSavedProject()).textures.normal.src,next.textures.normal.src);
  assert.equal([...records.keys()].filter(id=>id.startsWith('asset:sha256:')).length,2);
});

test('missing or hash-mismatched shared images block normal loads but raw backup and checkpoint stay available',async()=>{
  const {current,navigation,options}=fixture();await saveProject(current,{navigation});
  const key=[...records.keys()].find(id=>id.startsWith('asset:sha256:')),recent=(await listRecentProjects())[0];
  records.get(key).src=noisyImage(41);
  await assert.rejects(loadSavedProject(),/共享图片缺失或损坏/);
  await assert.rejects(loadSceneNavigation(),/共享图片缺失或损坏/);
  await assert.rejects(loadSourceDraft(options),/共享图片缺失或损坏/);
  await assert.rejects(loadRecentProject(recent.id),/共享图片缺失或损坏/);
  const raw=JSON.parse(await(await downloadStoredProject('current')).blob.text());
  assert.equal(raw.recoveryMissingAssets.length,1);assert.ok(raw.rawEncodedRecord);assert.equal(raw.recoveryAssets[0].id,key);
  assert.match(raw.project.textures.normal.src,/^atelier-image:sha256:/,'a mismatched image was silently substituted');
  const checkpoint=await checkpointStoredCurrent();await assert.rejects(loadRecoveryProject(checkpoint.id),/共享图片缺失或损坏/);
  const backup=JSON.parse(await(await downloadStoredProject('recovery',checkpoint.id)).blob.text());assert.equal(backup.recoveryMissingAssets.length,1);
  records.delete(key);
  const missing=JSON.parse(await(await downloadStoredProject('current')).blob.text());assert.equal(missing.recoveryMissingAssets.length,1);assert.ok(missing.rawEncodedRecord);
});

test('raw rescue retains a damaged parent path even when the current source images are intact',async()=>{
  const {current,navigation}=fixture(),background=noisyImage(52);
  navigation[0].parent.textures.normal.src=background;
  await saveProject(current,{navigation});
  const key=[...records.values()].find(record=>record.id.startsWith('asset:sha256:')&&record.src===background).id;records.delete(key);
  assert.equal((await loadSavedProject()).id,current.id);await assert.rejects(loadSceneNavigation(),/共享图片缺失或损坏/);
  const backup=JSON.parse(await(await downloadStoredProject('current')).blob.text());
  assert.equal(backup.rawNavigation.recoveryMissingAssets.length,1);assert.ok(backup.rawNavigation.rawEncodedRecord);
  const checkpoint=await checkpointStoredCurrent(),rescued=JSON.parse(await(await downloadStoredProject('recovery',checkpoint.id)).blob.text());
  assert.ok(rescued.rawNavigation.rawEncodedRecord);assert.match(rescued.navigation[0].parent.textures.normal.src,/^atelier-image:sha256:/);
});

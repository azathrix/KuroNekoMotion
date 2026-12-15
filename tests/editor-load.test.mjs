import {newPreset,isSpatialNode} from '../dist/asset-model.js';
// Delayed native PNG decoding exercises the actual private loader functions.
// No browser or copied implementation of the document/image commit logic is used.
import test,{before,beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { validateProject, applyEdit } from '../dist/engine.js';
import { createSourceLayerProject } from '../dist/source-layers.js';
import { rebakeContacts } from '../dist/kinematics.js';
import { isActiveSource } from '../dist/scene-session.js';
import { createPosePreview, clearLayerSelection } from '../dist/editor-interaction.js';
import {createProjectController} from '../dist/project-controller.js';
import {createProject,updateDocument} from '../dist/project-model.js';
import {saveProjectWorkspace,loadProjectWorkspace} from '../dist/project-store.js';
import {prepareWorkspace} from '../dist/io.js';
import {createMotionPath} from '../dist/motion-path.js';
import {requiresContactBake} from '../dist/timing.js';
import {imagePool} from '../dist/project-performance.js';

const require = createRequire(import.meta.url);
let graphics;
try { graphics = require('@napi-rs/canvas'); }
catch (error) {
  if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) throw error;
  graphics = require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, '@napi-rs/canvas'));
}
const app = await fs.readFile(new URL('../dist/app.js', import.meta.url), 'utf8');
const sceneDesk = await fs.readFile(new URL('../dist/scene-desk.js', import.meta.url), 'utf8');
function excerpt(start, end, source=app) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, `Application loader boundary changed: ${start}`);
  return source.slice(first, last);
}
const actualLoaders = [
  excerpt('const documentKey=', '\nconst canvas ='),
  excerpt('function record(', '\nfunction renderSaveStatus('),
  excerpt('function setWorkspaceBusy(', '\nasync function undo('),
  excerpt('function editCommands(', '\nconst ai='),
  excerpt('async function replaceProject(', '\nfunction tabs('),
  excerpt('async function openSourceImage(', '\nfunction creationDialog('),
  excerpt('const viewKeys=', '\nprojectController=createProjectController('),
  excerpt('async function trimOfflineDownloads(){', '\ninit().catch(')
].join('\n');
const actualSceneRestore=excerpt('  async function restoreContext(){','\n  return {chooser',sceneDesk);

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

// Real project-store encoding, validation, queueing and hydration run against
// atomic in-memory IndexedDB transactions. Only the external storage transport
// and its fault/delay controls are supplied by this harness.
const previousIndexedDB=globalThis.indexedDB,stored=new Map(),storeEvents=[];
let storeFault={};
const database={objectStoreNames:{contains:()=>true},close(){},transaction(name,mode){
  assert.equal(name,'workspaces');const tx={},pendingWrites=[];let pending=0,scheduled=false,aborted=false;
  const fault=mode==='readwrite'?storeFault.writeError:null,gate=mode==='readwrite'?storeFault.gate:null,entered=mode==='readwrite'?storeFault.entered:null;
  if(mode==='readwrite'){storeFault.writeError=null;storeFault.gate=null;storeFault.entered=null;storeEvents.push('write-start');entered?.resolve();}
  function complete(){
    if(mode!=='readwrite'||pending||scheduled)return;scheduled=true;
    queueMicrotask(async()=>{
      if(pending){scheduled=false;return;}
      if(gate)await gate.promise;
      if(aborted||fault){tx.error=fault||Error('Transaction aborted');storeEvents.push('write-abort');tx.onabort?.();return;}
      for(const [operation,value]of pendingWrites)if(operation==='put')stored.set(value.id,structuredClone(value));else stored.delete(value);
      storeEvents.push('write-complete');tx.oncomplete?.();
    });
  }
  tx.abort=()=>{aborted=true;};
  tx.objectStore=()=>({
    put(value){pendingWrites.push(['put',structuredClone(value)]);complete();return{};},
    delete(id){pendingWrites.push(['delete',id]);complete();return{};},
    get(id){const request={};pending++;storeEvents.push('read:'+id);queueMicrotask(()=>{
      if(storeFault.readId===id){request.error=storeFault.readError||Error('Project storage read failed');request.onerror?.();}
      else{request.result=stored.has(id)?structuredClone(stored.get(id)):undefined;request.onsuccess?.();}
      pending--;complete();
    });return request;},
    getAll(){const request={};queueMicrotask(()=>{request.result=[...stored.values()].map(value=>structuredClone(value));request.onsuccess?.();});return request;}
  });return tx;
}};
before(()=>{globalThis.indexedDB={open(){const request={result:database};queueMicrotask(()=>request.onsuccess?.());return request;}};});
beforeEach(()=>{stored.clear();storeEvents.length=0;storeFault={};});
after(()=>{if(previousIndexedDB===undefined)delete globalThis.indexedDB;else globalThis.indexedDB=previousIndexedDB;});
function png(seed) {
  const canvas = graphics.createCanvas(4, 4), context = canvas.getContext('2d');
  context.fillStyle = `rgb(${seed % 255},${seed * 7 % 255},${seed * 13 % 255})`;
  context.fillRect(0, 0, 4, 4);
  return canvas.toDataURL('image/png');
}
function fixture(seed) {
  const value = createSourceLayerProject({ src: png(seed), width: 4, height: 4, name: `Character ${seed}`,presetType:'character' });
  value.textures.normal.src = png(seed + 1);
  value.appearances.heavy.src = png(seed + 2);
  return value;
}

// Each image performs a real PNG decode, released in a test-selected order.
function decoder() {
  const gates = new Map();
  const gate = src => {
    if (!gates.has(src)) gates.set(src, { start: deferred(), ready: deferred() });
    return gates.get(src);
  };
  class DelayedImage {
    set src(value) {
      this.source = value;
      const job = gate(value); job.start.resolve();
      job.ready.promise.then(() => graphics.loadImage(value)).then(decoded => {
        this.width = this.naturalWidth = decoded.width;
        this.height = this.naturalHeight = decoded.height;
        this.complete = true; this.onload?.();
      }, () => { this.complete = true; this.onerror?.(); });
    }
    get src() { return this.source; }
  }
  return {
    Image: DelayedImage,
    requested: src => gate(src).start.promise,
    release: src => gate(src).ready.resolve(),
    releaseProject(value) {
      const sources = [value.asset?.src, ...Object.values(value.textures || {}).map(item => item.src),
        ...Object.values(value.appearances || {}).map(item => item.src)];
      for (const src of sources.filter(Boolean)) gate(src).ready.resolve();
    }
  };
}

// Legacy persistence is an injectable recovery boundary. Project persistence,
// controller initialization, activation, edits and PNG decoding are production
// implementations; layout/transport widgets are outside this test's scope.
function harness(initial, options = {}) {
  const decode = decoder();
  const build = new Function('initial', 'Image', 'validateProject', 'createSourceLayerProject', 'applyEdit', 'rebakeContacts', 'isActiveSource', 'createPosePreview', 'clearLayerSelection', 'createProjectController', 'prepareWorkspace', 'newPreset', 'isSpatialNode', 'imagePool', 'motionPath', 'requiresContactBake', 'options', `
    let project=initial, image=null, appearances={}, textureImages={}, drag=null, trackDrag=null, numericTransaction=null, numericScrubber=null;
    let projectLoadToken=0,imageLoadToken=0,workspaceBusy=null,recoveryIssue=null,workspaceReady=false,pendingSaves=0,saveTimer=null;
    let projectController=null,selectionViewKey=null,motion=null;
    const state={revision:0,dirty:false,savePending:false,stage:'assets',animation:initial.animations[0].id,time:0,selected:initial.bones[0].id}, records=[], messages=[], elements=new Map(),history=[],future=[];
    const posePreview=createPosePreview();
    const saves=[],checkpoints=[],rawCheckpoints=[],events=[],access=[],timers=new Map(),listeners=new Map();
    let animationFrames=0,hubCalls=0,nextTimer=0,navigation=structuredClone(options.navigation||[]);
    const clone=structuredClone, isLayered=()=>project.renderMode==='layers';
    const animation=()=>project.animations.find(value=>value.id===state.animation)||project.animations[0];
    const poseContext=()=>({project,revision:state.revision,animationId:animation().id,time:state.time,stage:state.stage});
    const cancelCanvasDrag=()=>{drag=null;},timeline={reset:()=>{events.push('timeline-reset');},restoreGrid:()=>{}};
    const writer={writable:options.writable!==false,acquire:async()=>{events.push('acquire');return options.acquire?options.acquire():true;}};
    const saveProject=async(value,settings)=>{saves.push({project:clone(value),...clone(settings)});events.push('save');return options.saveProject?.(value,settings);};
    const checkpointProject=async(value,settings)=>{checkpoints.push({project:clone(value),...clone(settings)});events.push('checkpoint');return options.checkpointProject?.(value,settings);};
    const checkpointStoredCurrent=async()=>{rawCheckpoints.push(true);events.push('raw-checkpoint');return options.checkpointStoredCurrent?.();};
    const restoreNavigation=value=>{navigation=clone(value);events.push('restore-navigation');options.restoreNavigation?.(value);};
    const loadSceneNavigation=async()=>{events.push('load-navigation');return options.loadSceneNavigation?options.loadSceneNavigation():clone(options.savedNavigation||[]);};
    const restoreSourceContext=((project)=>{${actualSceneRestore};return restoreContext;})(()=>project);
    const scenes={captureNavigation:()=>clone(navigation),restoreNavigation,
      restoreContext:async()=>{events.push('restore-context');return options.restoreSceneContext?options.restoreSceneContext():restoreSourceContext();}};
    const toast=(text,error=false)=>messages.push({text,error}), refresh=()=>{}, fit=()=>{}, tick=()=>{},startStudio=()=>{};
    const renderSaveStatus=()=>{},syncWorkspaceAccess=()=>access.push({busy:!!workspaceBusy,issue:recoveryIssue,ready:workspaceReady,writable:writer.writable});
    const setTimeout=fn=>{const id=++nextTimer;timers.set(id,fn);return id;},clearTimeout=id=>timers.delete(id);
    const $=id=>{if(!elements.has(id))elements.set(id,{textContent:'',value:'',dataset:{},classList:{add(){}}});return elements.get(id);};
    const window={addEventListener:(name,fn)=>listeners.set('window:'+name,fn)},document={hidden:false,addEventListener:(name,fn)=>listeners.set('document:'+name,fn)};
    const selectionGlow={clear(){}},onionSkin={clear(){}},releaseFxSurfaces=()=>{};
    const desk={hub:()=>{hubCalls++;}};
    const navigator={},requestAnimationFrame=()=>{animationFrames++;};
    const loadSavedProject=async()=>{events.push('load-saved');return options.loadSavedProject?options.loadSavedProject():null;};
    const loadMoonbellDemo=async()=>{events.push('load-demo');if(options.loadMoonbellDemo)return options.loadMoonbellDemo();throw new Error('Unexpected demo load');};
    ${actualLoaders}
    projectController=createProjectController({getScene:()=>project,getRevision:()=>state.revision,captureView:captureEditorView,captureHistory:()=>({past:[...history],future:[...future]}),
      activateScene:activateProjectDocument,installSceneChange:installProjectSceneChange,prepareScene:async scene=>(await prepareWorkspace(scene,[])).project,
      canEdit:()=>writer.writable&&!workspaceBusy&&!recoveryIssue,canRecover:()=>workspaceReady&&writer.writable&&!workspaceBusy&&!!recoveryIssue,onBusy:()=>syncWorkspaceAccess(),onFailure:persistenceFailure,renderStatus:renderSaveStatus,
      toast,modal:()=>{throw Error('Unexpected modal in editor loader test');},closeDialog:()=>{},stop:()=>{},
      newPreset:(name,rootKind)=>newPreset('generic',name,320,240,undefined,{rootKind}),getAnimation:animation,getSelectedIds:()=>[state.selected],getSelectedNode:()=>state.selected,download:()=>{throw Error('Unexpected download');}});
    const originalRecord=record;record=(...args)=>{records.push({label:args[0],before:args[1]});return originalRecord(...args);};
    return {replaceProject,restoreWorkspace,loadImages,openSourceImage,init,autoSave,commit,editCommands,canEdit,contextIsCurrent,captureContext,
      records,messages,beginProjectLoad,history,future,saves,checkpoints,rawCheckpoints,events,access,controller:projectController,
      get:()=>({project,image,appearances,textureImages,revision:state.revision,animationFrames,hubCalls,navigation:clone(navigation),
        workspaceBusy,recoveryIssue,workspaceReady,pendingSaves,dirty:state.dirty,saveError:state.saveError,savePending:state.savePending}),
      editInPlace:()=>{project.name+=' · edited';state.revision++;},
      changeDrag:(kind,changed=true)=>{if(kind==='timeline')trackDrag={kind:'key',changed};else drag={kind:'layer',changed};}
    };
  `);
  return { ...build(initial, decode.Image, validateProject, createSourceLayerProject, applyEdit, rebakeContacts, isActiveSource, createPosePreview, clearLayerSelection,createProjectController,prepareWorkspace,newPreset,isSpatialNode,imagePool,createMotionPath(),requiresContactBake,options), decode };
}
function assertResources(editor, expected, {sameObject=true}={}) {
  const current = editor.get();
  if(sameObject)assert.equal(current.project, expected);else assert.equal(current.project.id,expected.id);
  assert.equal(current.image.src, expected.asset.src);
  assert.equal(current.textureImages.normal.src, expected.textures.normal.src);
  assert.equal(current.appearances.heavy.src, expected.appearances.heavy.src);
}

test('late older character decode cannot replace the newer project or mix its images', async () => {
  const initial = fixture(10), old = fixture(30), latest = fixture(50), editor = harness(initial);
  const oldRejected = assert.rejects(editor.replaceProject(old), /较早|工程已改变/);
  const newer = editor.replaceProject(latest);
  assert.equal(editor.get().project, initial, 'document changed before its images finished');
  editor.decode.releaseProject(latest); await newer; assertResources(editor, latest);
  editor.decode.releaseProject(old); await oldRejected; assertResources(editor, latest);
  assert.equal(editor.records.length, 1);
});

test('source scene navigation isolates histories and applies as one parent edit', async () => {
  const parent=fixture(210),source=fixture(220),editor=harness(parent);
  const parentHistory=[{project:fixture(205),label:'parent edit'}],parentFuture=[{project:fixture(206),label:'parent redo'}];
  editor.history.push(...parentHistory);editor.future.push(...parentFuture);
  let op={...editor.beginProjectLoad(),sceneHistory:{past:[],future:[]}};
  let loading=editor.replaceProject(source,'enter source',op);editor.decode.releaseProject(source);await loading;
  assert.equal(editor.history.length,0);assert.equal(editor.future.length,0);assert.equal(editor.records.length,0);
  editor.history.push({project:source,label:'source edit'});
  const updated=structuredClone(parent);updated.name='Parent with updated source';
  op={...editor.beginProjectLoad(),sceneHistory:{past:parentHistory,future:parentFuture},applySceneBefore:parent};
  loading=editor.replaceProject(updated,'apply source',op);editor.decode.releaseProject(updated);await loading;
  assert.equal(editor.history.length,2);assert.equal(editor.history[0],parentHistory[0]);
  assert.equal(editor.history[1].project,parent,'undo must restore the parent, never the source document');
  assert.equal(editor.future.length,0);assert.equal(editor.records.length,1);
});

test('returning without applying restores parent history and a stale source load cannot clear it', async () => {
  const parent=fixture(211),source=fixture(221),editor=harness(source);
  const past=[{project:fixture(212),label:'parent edit'}],future=[{project:fixture(213),label:'parent redo'}];
  let op={...editor.beginProjectLoad(),sceneHistory:{past,future}};
  let loading=editor.replaceProject(parent,'return',op);editor.decode.releaseProject(parent);await loading;
  assert.deepEqual(editor.history,past);assert.deepEqual(editor.future,future);assert.equal(editor.records.length,0);
  op={...editor.beginProjectLoad(),sceneHistory:{past:[],future:[]}};
  const rejected=assert.rejects(editor.replaceProject(source,'enter',op),/工程已改变/);
  editor.editInPlace();editor.decode.releaseProject(source);await rejected;
  assert.deepEqual(editor.history,past);assert.deepEqual(editor.future,future);
});

test('a stale image decode failure cannot roll a newer project back', async () => {
  const stale = fixture(70), latest = fixture(90), editor = harness(fixture(5));
  stale.asset.src = 'data:image/png;base64,bm90LWEtcG5n';
  const failed = assert.rejects(editor.replaceProject(stale), /图片加载失败/);
  const newer = editor.replaceProject(latest); editor.decode.releaseProject(latest); await newer;
  editor.decode.releaseProject(stale); await failed;
  assertResources(editor, latest); assert.equal(editor.records.length, 1);
});

test('an in-place edit revision invalidates a pending project load', async () => {
  const initial = fixture(20), next = fixture(40), editor = harness(initial);
  const rejected = assert.rejects(editor.replaceProject(next), /工程已改变/);
  editor.editInPlace(); editor.decode.releaseProject(next); await rejected;
  assert.equal(editor.get().project, initial); assert.match(initial.name, /edited/);
  assert.equal(editor.get().image, null); assert.equal(editor.records.length, 0);
});

test('active canvas and timeline edit drags invalidate a load even before the first pointer movement', async () => {
  for (const kind of ['canvas', 'timeline']) {
    for (const changed of [false, true]) {
      const initial = fixture(23), next = fixture(43), editor = harness(initial);
      const rejected = assert.rejects(editor.replaceProject(next), /工程已改变/);
      editor.changeDrag(kind, changed); editor.decode.releaseProject(next); await rejected;
      assert.equal(editor.get().project, initial); assert.equal(editor.get().revision, 0);
    }
  }
});

test('late resource-only refresh cannot overwrite images installed by a newer project', async () => {
  const initial = fixture(60), latest = fixture(80), editor = harness(initial);
  const refresh = editor.loadImages(), newer = editor.replaceProject(latest);
  editor.decode.releaseProject(latest); await newer;
  editor.decode.releaseProject(initial); assert.equal(await refresh, false);
  assertResources(editor, latest);
});

test('source import captures its load operation before its first image decode', async () => {
  const source = png(101), latest = fixture(121), editor = harness(fixture(11));
  const rejected = assert.rejects(editor.openSourceImage(source, 'Old source'), /较早|工程已改变/);
  await editor.decode.requested(source);
  const newer = editor.replaceProject(latest); editor.decode.releaseProject(latest); await newer;
  editor.decode.release(source); await rejected; assertResources(editor, latest);
});

test('initialization owns the workspace through image decoding and rejects edits or Ctrl N until activation completes', async () => {
  const saved=fixture(141),initial=fixture(1),editor=harness(initial,{loadSavedProject:async()=>saved});
  const initializing=editor.init();await editor.decode.requested(saved.asset.src);
  assert.equal(editor.controller.busy,true);assert.equal(editor.controller.ready,false);assert.equal(editor.canEdit(),false);
  assert.equal(await editor.controller.newPreset(),false);
  assert.equal(editor.commit('Early edit',value=>{value.name='Do not install';}),false);
  assert.equal(editor.editCommands([{type:'set_bone',boneId:'root',values:{name:'Do not install'}}]),false);
  assert.equal(editor.get().project,initial);assert.equal(stored.size,0);
  editor.decode.releaseProject(saved);await initializing;
  assertResources(editor,saved,{sameObject:false});assert.equal(editor.controller.ready,true);assert.equal(editor.controller.busy,false);
  assert.equal(editor.get().animationFrames,1);assert.equal(editor.get().recoveryIssue,null);
});

test('failed initial image decoding leaves source records intact, releases the startup lock and keeps playback infrastructure alive', async () => {
  const broken=fixture(181),initial=fixture(2);broken.asset.src='data:image/png;base64,b2xkLWJyb2tlbi1pbWFnZQ==';
  const workspace=createProject(broken,{id:'broken-image-workspace',assetId:'actor'});await saveProjectWorkspace(workspace);const records=structuredClone([...stored]);
  const editor=harness(initial,{loadSavedProject:async()=>{throw Error('Saved project must take precedence');}});
  assert.equal(editor.get().animationFrames,1);
  const initializing=editor.init();await editor.decode.requested(broken.asset.src);editor.decode.releaseProject(broken);await initializing;
  assert.equal(editor.get().project,initial);assert.match(editor.get().recoveryIssue,/图片加载失败/);
  assert.equal(editor.controller.ready,false);assert.equal(editor.controller.busy,false);assert.equal(editor.canEdit(),false);
  assert.equal(await editor.autoSave(),false);assert.deepEqual([...stored],records);
  assert.equal(editor.events.includes('load-saved'),false);assert.equal(editor.get().animationFrames,1);
});

test('initial storage reads wait for ownership and recover a legacy preset as a draft without publishing a resource or loading the demo', async()=>{
  const acquired=deferred(),saved=fixture(7),editor=harness(fixture(9),{
    acquire:()=>acquired.promise,loadSavedProject:async()=>saved
  });
  const loading=editor.init();await Promise.resolve();
  assert.deepEqual(editor.events,['acquire']);assert.equal(editor.get().workspaceReady,false);assert.equal(storeEvents.length,0);
  acquired.resolve();await editor.decode.requested(saved.asset.src);editor.decode.releaseProject(saved);await loading;
  assertResources(editor,saved,{sameObject:false});assert.equal(editor.get().workspaceReady,true);assert.equal(editor.get().recoveryIssue,null);
  assert.ok(editor.events.indexOf('load-saved')>editor.events.indexOf('acquire'));
  assert.equal(editor.events.includes('restore-context'),false);assert.equal(editor.events.includes('load-demo'),false);
  assert.equal(editor.saves.length,0);assert.equal(editor.checkpoints.length,0);assert.equal(editor.get().animationFrames,1);
  assert.equal(storeEvents.filter(event=>event==='write-complete').length,1);
  const storedProject=await loadProjectWorkspace(),document=storedProject.documents[storedProject.activeDocumentId];
  assert.equal(document.scene.id,saved.id);assert.equal(document.assetId,null);assert.equal(document.dirty,true);assert.deepEqual(storedProject.assets,{});
});

test('a project-store read failure blocks editing and autosave without replacing saved records or falling back to a demo', async()=>{
  const initial=fixture(12),editor=harness(initial);stored.set('current',{id:'current',projectId:'preserved'});const previous=structuredClone([...stored]);
  storeFault.readId='current';storeFault.readError=Error('saved record is corrupt');
  await editor.init();
  assert.equal(editor.get().project,initial);assert.match(editor.get().recoveryIssue,/saved record is corrupt/);
  assert.equal(editor.get().workspaceReady,true);assert.equal(editor.canEdit(),false);
  assert.equal(editor.commit('late manual edit',next=>{next.name='Must not write';}),false);
  assert.equal(await editor.autoSave(),false);assert.equal(editor.events.includes('load-demo'),false);
  assert.equal(editor.events.includes('restore-context'),false);assert.equal(editor.saves.length,0);assert.equal(editor.checkpoints.length,0);
  assert.equal(editor.events.includes('load-saved'),false);assert.deepEqual([...stored],previous);
  assert.equal(editor.get().hubCalls,0);assert.equal(editor.get().animationFrames,1);
  assert.ok(editor.messages.some(message=>message.error&&/原始记录已保留/.test(message.text)));
});

test('a project draft takes precedence over legacy navigation and restores its own edit view and saved asset separately', async()=>{
  const saved=fixture(14),draft=structuredClone(saved);draft.layers[0].width=7;
  let workspace=createProject(saved,{id:'draft-workspace',assetId:'actor'});
  workspace=updateDocument(workspace,'actor',{scene:draft,view:{stage:'animate',time:.4,selected:'source_image'}});await saveProjectWorkspace(workspace);
  const editor=harness(fixture(13),{loadSavedProject:async()=>{throw Error('Legacy project should not be read');},loadSceneNavigation:async()=>{throw Error('Legacy navigation should not be read');}});
  const loading=editor.init();editor.decode.releaseProject(saved);await loading;
  assertResources(editor,draft,{sameObject:false});assert.equal(editor.get().project.layers[0].width,7);assert.equal(editor.get().recoveryIssue,null);
  assert.equal(editor.controller.getDocument().dirty,true);assert.equal(editor.controller.getProject().assets.actor.scene.layers[0].width,4);
  assert.equal(editor.controller.getDocument().view.stage,'preview','legacy animation browsing without recording restores as preview');
  assert.equal(editor.controller.getDocument().view.autoKey,false);assert.equal(editor.controller.getDocument().view.time,.4);
  assert.deepEqual(editor.get().project.animations,draft.animations,'restoring a preview must not create animation keys');
  assert.equal(editor.events.includes('load-saved'),false);assert.equal(editor.events.includes('load-navigation'),false);assert.equal(editor.events.includes('load-demo'),false);
  assert.equal(editor.saves.length,0);assert.equal(editor.checkpoints.length,0);
});

test('the actual project transaction blocks later tab loads and asynchronous edits while persistence is pending', async()=>{
  const initial=fixture(16),next=fixture(17),late=fixture(18),editor=harness(initial,{loadSavedProject:async()=>initial});
  const starting=editor.init();editor.decode.releaseProject(initial);await starting;
  const initialDocumentId=editor.controller.getActiveDocumentId();
  const previous=structuredClone([...stored]),saving=deferred(),finish=deferred(),oldContext=editor.captureContext();
  storeFault.entered=saving;storeFault.gate=finish;
  const loading=editor.replaceProject(next,'Committed scene');editor.decode.releaseProject(next);await saving.promise;
  assertResources(editor,next,{sameObject:false});assert.equal(editor.controller.busy,true);assert.equal(editor.canEdit(),false);
  assert.equal(editor.contextIsCurrent(oldContext),false);assert.deepEqual([...stored],previous,'a pending transaction must not write a partial project');
  assert.equal(await editor.controller.add(late),false);
  const applied=await Promise.resolve().then(()=>editor.editCommands([{type:'set_bone',boneId:'root',values:{name:'Late AI edit'}}]));
  assert.equal(applied,false);assert.equal(editor.commit('Late manual edit',value=>{value.name='Late change';}),false);
  finish.resolve();assert.ok(await loading);assertResources(editor,next,{sameObject:false});assert.equal(editor.canEdit(),true);assert.equal(editor.controller.busy,false);
  const persisted=await loadProjectWorkspace();assert.equal(persisted.assets[persisted.documents[persisted.activeDocumentId].assetId].scene.id,next.id);assert.equal(Object.keys(persisted.assets).length,1);
  assert.equal(persisted.documents[initialDocumentId].assetId,null);assert.equal(persisted.documents[initialDocumentId].scene.id,initial.id);assert.equal(persisted.openTabIds.length,2,'importing the saved resource preserves the recovered draft tab');
  assert.equal(editor.checkpoints.length,0);assert.equal(editor.saves.length,0);
});

test('a failed project transaction restores the active scene and images and preserves the complete stored workspace', async()=>{
  const initial=fixture(19),next=fixture(21),editor=harness(initial,{loadSavedProject:async()=>initial});
  const starting=editor.init();editor.decode.releaseProject(initial);await starting;
  const previous=structuredClone([...stored]),documentId=editor.controller.getActiveDocumentId();storeFault.writeError=Error('project quota exceeded');
  const loading=editor.replaceProject(next);editor.decode.releaseProject(next);assert.equal(await loading,false);
  assertResources(editor,initial,{sameObject:false});assert.equal(editor.controller.getActiveDocumentId(),documentId);assert.deepEqual([...stored],previous);
  assert.deepEqual(editor.controller.getProject().assets,{});assert.equal(editor.controller.getActiveAssetId(),null);assert.deepEqual(editor.controller.getProject().openTabIds,[documentId]);assert.match(editor.get().saveError,/quota exceeded/);
  assert.equal(editor.controller.busy,false);assert.equal(editor.saves.length,0);assert.equal(editor.checkpoints.length,0);
});

test('explicit recovery preserves a bad project record and creates a functioning new controller workspace that can save', async()=>{
  const broken={id:'project:broken',project:{format:'atelier-motion-project',version:1,id:'broken',name:'Broken',assets:{}},savedAt:'2026-01-01T00:00:00.000Z'};
  stored.set('project:broken',structuredClone(broken));stored.set('current',{id:'current',projectId:'broken'});
  const next=fixture(24),editor=harness(fixture(22));await editor.init();assert.equal(editor.saves.length,0);assert.ok(editor.get().recoveryIssue);assert.equal(editor.controller.ready,false);
  const loading=editor.replaceProject(next,'Recover with another project');editor.decode.releaseProject(next);await loading;
  assertResources(editor,next,{sameObject:false});assert.deepEqual(stored.get('project:broken'),broken);
  assert.equal(editor.controller.ready,true);assert.equal(editor.get().recoveryIssue,null);assert.equal(editor.canEdit(),true);
  assert.notEqual(editor.controller.getProject().id,'broken');assert.equal(editor.commit('Recovered edit',value=>{value.layers[0].width=8;}),true);
  assert.equal(await editor.controller.save(),true);const persisted=await loadProjectWorkspace();assert.equal(persisted.assets[persisted.documents[persisted.activeDocumentId].assetId].scene.layers[0].width,8);
  assert.equal(editor.saves.length,0);assert.equal(editor.checkpoints.length,0);
});


test('a pure node preset opens without a design reference or texture decode',async()=>{
  const initial=fixture(11),next=newPreset('effect','No reference',320,240);
  assert.equal(next.asset,undefined);assert.deepEqual(next.layers,[]);
  const editor=harness(initial);await editor.replaceProject(next);
  assert.equal(editor.get().project.name,next.name);
  assert.equal(editor.get().image,null);assert.deepEqual(editor.get().textureImages,{});
  assert.equal(editor.saves.length,1);
});
test('an animationless document is rejected before checkpoint or current-project writes',async()=>{
  const initial=fixture(12),next=newPreset('generic','Invalid no clip',320,240);next.animations=[];
  const editor=harness(initial);
  await assert.rejects(editor.replaceProject(next),/至少需要一个动作/);
  assert.equal(editor.get().project,initial);assert.equal(editor.saves.length,0);assert.equal(editor.checkpoints.length,0);
});

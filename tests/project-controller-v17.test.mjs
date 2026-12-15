import test, {before, after, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {newAsset, addImageNode,assetNames,typeOf,presetRoot,isSpatialNode} from '../dist/asset-model.js';
import {createProjectController} from '../dist/project-controller.js';
import {loadProjectWorkspace} from '../dist/project-store.js';
import {validateProjectWorkspace} from '../dist/project-model.js';
import {validateProject} from '../dist/engine.js';
import {createPosePreview} from '../dist/editor-interaction.js';
import {prepareWorkspace} from '../dist/io.js';
import {addSceneResource,instantiateScene} from '../dist/scene-model.js';
import {addTextureResource} from '../dist/resource-model.js';
import {createSceneDesk} from '../dist/scene-desk.js';

const require=createRequire(import.meta.url);
let graphics;
try{graphics=require('@napi-rs/canvas');}catch(error){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;graphics=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'@napi-rs/canvas'));}
const tinyCanvas=graphics.createCanvas(4,4);tinyCanvas.getContext('2d').fillRect(0,0,4,4);
const inlineImages=Object.fromEntries(['png','jpeg','webp'].map(type=>[type,tinyCanvas.toDataURL('image/'+type)]));

const [appSource,deskSource]=await Promise.all([
  readFile(new URL('../dist/app.js',import.meta.url),'utf8'),
  readFile(new URL('../dist/asset-desk.js',import.meta.url),'utf8')
]);
function excerpt(source,from,to){
  const start=source.indexOf(from),end=source.indexOf(to,start);
  assert.ok(start>=0&&end>start,'App observation boundary changed: '+from);
  return source.slice(start,end);
}

const copy = value => structuredClone(value), records = new Map(), idleListeners = new WeakMap();
const oldIndexedDB = globalThis.indexedDB, oldDocument = globalThis.document;
let failNextWrite = false, elements = new Map(), modalTitles = [];
const decode = text => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const database = {objectStoreNames:{contains:() => true}, close(){},
  transaction(name, mode) {
    assert.equal(name, 'workspaces'); const staged = [], tx = {error:null}; let pending = 0, scheduled = false, aborted = false;
    const fail = mode === 'readwrite' && failNextWrite; if (mode === 'readwrite') failNextWrite = false;
    function complete() {
      if (mode !== 'readwrite' || scheduled || pending) return; scheduled = true;
      queueMicrotask(() => {
        if (pending) { scheduled = false; return; }
        if (fail || aborted) { tx.error = Error('Injected disk failure'); tx.onabort?.(); return; }
        for (const [operation, value] of staged) if (operation === 'put') records.set(value.id, copy(value)); else records.delete(value);
        tx.oncomplete?.();
      });
    }
    tx.abort = () => { aborted = true; };
    tx.objectStore = () => ({
      put(value) { staged.push(['put',copy(value)]); complete(); return {}; },
      delete(id) { staged.push(['delete',id]); complete(); return {}; },
      get(id) { const request = {}; pending++; queueMicrotask(() => { request.result = records.has(id) ? copy(records.get(id)) : undefined; request.onsuccess?.(); pending--; complete(); }); return request; },
      getAll() { const request = {}; queueMicrotask(() => { request.result = [...records.values()].map(copy); request.onsuccess?.(); }); return request; }
    }); return tx;
  }
};
before(() => {
  globalThis.indexedDB = {open() { const request = {result:database}; queueMicrotask(() => request.onsuccess?.()); return request; }};
  globalThis.document = {getElementById:id => elements.get(id) || null};
});
beforeEach(() => { records.clear(); elements.clear(); modalTitles = []; failNextWrite = false; });
after(() => {
  if (oldIndexedDB === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = oldIndexedDB;
  if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument;
});

function scene(name) {
  const value = newAsset('generic', name, 400,300,undefined,{rootKind:'group'});
  addImageNode(value, 'root', {src:'data:image/png;base64,art',width:20,height:30,name:'Art'},200,150);
  return value;
}
function harness(prepareScene = async value => copy(value), {savedFixture=true} = {}) {
  let current = null, revision = 0, view = {}, history = {past:[],future:[]}, selected = ['root'];
  const toasts = [], downloads = [], activated = [], changes = [], idleWaiters = new Set();
  const modal = (title, body, footer) => {
    modalTitles.push(title); elements = new Map();
    for (const tag of (body + footer + '<button id="closeDialogBtn"></button>').matchAll(/<(?:input|button)\b[^>]*>/g)) {
      const id = /\bid="([^"]*)"/.exec(tag[0])?.[1]; if (!id) continue;
      elements.set(id, {id,value:decode(/\bvalue="([^"]*)"/.exec(tag[0])?.[1] || ''), onclick:null, onkeydown:null, select(){}, focus(){}});
    }
  };
  const api = {
    getScene:() => current, getRevision:() => revision, captureView:() => copy(view), captureHistory:() => copy(history),
    getAnimation:() => current.animations.find(clip => clip.id === view.animation) || current.animations[0],
    getSelectedNode:() => selected[0] || current.bones[0].id, getSelectedIds:() => [...selected],
    canEdit:() => true, stop(){}, onBusy(value){if(!value)for(const resolve of [...idleWaiters])resolve();}, renderStatus(){}, modal, closeDialog:() => { elements.clear(); },
    toast:(message, error = false) => toasts.push({message,error}), prepareScene,
    newPreset:(name, rootKind) => newAsset('generic',name,400,300,undefined,{rootKind}),
    download:(blob, name) => downloads.push({blob,name}),
    async activateScene(value, document, options = {}) {
      current = copy(value); revision++; activated.push({assetId:document.assetId,sceneId:value.id});
      if (!options.preserveView) view = {stage:'assets',time:0,animation:value.animations[0].id,...copy(document.view)};
      history = copy(document.history); selected = [view.selected || current.bones[0].id];
    },
    async installSceneChange(value, label, id) {
      history.past.push({label,project:copy(current)}); history.future = [];
      current = copy(value); revision++; selected = [id]; view.selected = id; changes.push({label,id});
    }
  };
  const controller = createProjectController(api);
  idleListeners.set(controller,idleWaiters);
  // Existing v17 cases start from an explicitly imported, saved resource.
  // v19 draft tests pass {draft:true} to exercise the new default separately.
  const initialize = controller.initialize;
  if (savedFixture) controller.initialize = (fallback, options = {draft:false}) => initialize(fallback, options);
  function edit(fn, label = 'Local edit') { history.past.push({label,project:copy(current)}); history.future = []; current = copy(current); fn(current); revision++; }
  return {controller,toasts,downloads,activated,changes,
    scene:() => current,view:() => copy(view),history:() => copy(history),
    bindCanvas:adapter=>Object.assign(api,adapter),getRevision:()=>api.getRevision(),
    getActivation:()=>api.activateScene,setActivation:value=>{api.activateScene=value;},
    setView:patch => { view = {...view,...patch}; }, select:ids => { selected = [...ids]; }, edit};
}
async function idle(controller) {
  if(!controller.busy)return;
  const listeners=idleListeners.get(controller);assert.ok(listeners,'controller must expose the host idle observation hook');
  // The real controller signals idle only after activation and durable storage
  // complete. Image hashing may take many event-loop turns under suite load;
  // counting setImmediate turns mistakes normal pending work for a leaked task.
  await new Promise((resolve,reject)=>{
    const done=()=>{clearTimeout(deadline);listeners.delete(done);resolve();};
    const deadline=setTimeout(()=>{listeners.delete(done);reject(Error('controller did not finish its transaction within 5 seconds'));},5000);
    listeners.add(done);
    if(!controller.busy)done();
  });
  assert.equal(controller.busy,false,'the completed transaction must release its busy state');
}
async function click(controller, id) { const element = elements.get(id); assert.ok(element, 'missing modal control ' + id); element.onclick?.({target:element}); await idle(controller); }
async function confirm(controller, name, folder) {
  if (name !== undefined) elements.get('projectAssetName').value = name;
  if (folder !== undefined) elements.get('projectAssetFolder').value = folder;
  await click(controller, 'projectAssetAccept');
}

// Keep app replacement, decoding/activation order, controller, model and store
// real. Drawing is an observation boundary; the image decoder can be delayed.
function appImport(app){
  const effects={closed:0,focused:[],fit:0,installed:0,refreshes:[],dialog:null};
  const build=new Function('projectController','initial','effects','helpers',`
    const {assetNames,typeOf,presetRoot,isSpatialNode,validateProject,createPosePreview}=helpers;
    let project=initial,projectLoadToken=0,drag=null,trackDrag=null,numericTransaction=null,numericScrubber=null,workspaceBusy=null,decodeGate=null;
    let imageLoadToken=0,saveTimer=null,recoveryIssue=null,selectionViewKey=null;
    const state={revision:0},history=[],future=[],clone=structuredClone,posePreview=createPosePreview();
    const field={value:''},$=()=>field,poseContext=()=>({project,revision:state.revision,animationId:project.animations[0].id,time:state.time,stage:state.stage});
    const workspaceReady=true;
    const closeDialog=()=>{effects.closed++;effects.dialog=null;},focus=id=>effects.focused.push(id),fit=()=>effects.fit++;
    const prepareImages=async()=>{if(decodeGate){decodeGate.started.resolve();await decodeGate.ready.promise;}return{};};
    const installImages=()=>effects.installed++,cancelCanvasDrag=()=>{drag=null;},timeline={reset(){},restoreGrid(grid){effects.grid=grid;}},scenes={restoreNavigation(){}},refresh=()=>effects.refreshes.push({sceneId:project.id,nodeIds:project.bones.map(node=>node.id),selected:state.selected,animation:state.animation});
    ${excerpt(appSource,'const documentKey=','\nconst canvas =')}
    ${excerpt(appSource,'const viewKeys=','\nasync function installProjectSceneChange(')}
    ${excerpt(appSource,'async function replaceProject(','\nconst loadImage=')}
    ${excerpt(deskSource,'async function swap(','\n  function hub(')}
    return {swap,activateProjectDocument,scene:()=>project,pauseDecode(){
      const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{resolve,promise};};
      const gate={started:deferred(),ready:deferred()};decodeGate=gate;return{started:gate.started.promise,release:()=>gate.ready.resolve()};
    }};
  `);
  const controls=build(app.controller,app.scene(),effects,{assetNames,typeOf,presetRoot,isSpatialNode,validateProject,createPosePreview}),observe=app.getActivation();
  app.setActivation(async(value,document,options)=>{await controls.activateProjectDocument(value,document,options);await observe(value,document,options);});
  return {...controls,effects};
}

// Scene desk handlers use the real app recordNew adapter, insertLayers, record
// and capture. Only rendering/decoding/timers are observation boundaries.
function appSceneEditing(app,selected){
  const field=id=>{
    if(!elements.has(id))elements.set(id,{id,value:'',scrollTop:0,onclick:null,querySelector(){return null;},addEventListener(type,handler){this['on'+type]=handler;}});
    return elements.get(id);
  };
  const initialState={revision:app.getRevision(),stage:'animate',animation:app.scene().animations[0].id,time:.65,selected,selectedIds:[selected],inspectLayer:false,playing:false,cut:[]};
  const build=new Function('projectController','initial','initialState','historyState','$','helpers',`
    const {createSceneDesk,createPosePreview,validateProject}=helpers;
    let project=initial,drag=null,trackDrag=null,numericTransaction=null,projectLoadToken=0,imageLoadToken=0,workspaceBusy=null,recoveryIssue=null,saveTimer=null;
    const state=initialState,clone=structuredClone,history=historyState.past,future=historyState.future,posePreview=createPosePreview(),writer={writable:true};
    const setTimeout=()=>1,clearTimeout=()=>{},autoSave=()=>{},renderSaveStatus=()=>{},refresh=()=>{},fit=()=>{},stopForDialog=()=>{},closeDialog=()=>{};
    const modal=()=>{throw Error('Unexpected scene edit dialog.');},toast=(message,error)=>{if(error)throw Error(message);};
    const prepareImages=async()=>({}),installImages=()=>{},animation=()=>project.animations.find(clip=>clip.id===state.animation),desk={focus:id=>{state.selected=id;state.selectedIds=[id];}};
    ${excerpt(appSource,'const documentKey=','\nconst canvas =')}
    ${excerpt(appSource,'function record(','async function downloadCurrentWorkspace(')}
    ${excerpt(appSource,'function commit(','async function autoSave(')}
    ${excerpt(appSource,'const viewKeys=','async function activateProjectDocument(')}
    ${excerpt(appSource,'async function installResourceChange(','\nfunction importProjectAssets(')}
    const replaceProject=()=>{throw Error('Duplicating an instance must not enter the new-document replacement route.');};
    ${excerpt(appSource,'const legacyScenes=createSceneDesk(','\nconst resourceBrowser=')}
    ${excerpt(appSource,'async function insertLayers(','function startStudio(')}
    return {state,history,scene:()=>project,desk:scenes,adapter:{getScene:()=>project,getRevision:()=>state.revision,captureView:captureEditorView,captureHistory:()=>({past:[...history],future:[...future]})}};
  `);
  const controls=build(app.controller,app.scene(),initialState,app.history(),field,{createSceneDesk,createPosePreview,validateProject});
  app.bindCanvas(controls.adapter);app.controller.capture();return {...controls,field};
}

test('the real app import control adds a ready-project document and preserves the previous tab and stored resources',async()=>{
  const app=harness();await app.controller.initialize(scene('Hero'));
  const hero=app.controller.getActiveId();app.edit(value=>{value.layers[0].width=47;});app.setView({stage:'animate',time:.6});
  const controls=appImport(app),imported=scene('Imported Room');
  await controls.swap(imported,{isConnected:true});
  const project=app.controller.getProject(),active=app.controller.getActiveId();
  assert.notEqual(active,hero);assert.equal(project.openTabIds.length,2);assert.ok(project.openTabIds.includes(hero));
  assert.equal(app.scene().id,imported.id);assert.equal(project.documents[hero].scene.layers[0].width,47);
  assert.equal(project.documents[hero].view.time,.6);assert.equal(project.documents[hero].dirty,true);
  const stored=await loadProjectWorkspace();assert.equal(stored.activeDocumentId,active);assert.equal(stored.documents[hero].scene.layers[0].width,47);
  assert.equal(controls.effects.closed,1);assert.deepEqual(controls.effects.focused,['root']);assert.equal(controls.effects.installed,1);
  assert.equal(project.documents[active].view.zoom,undefined,'this must exercise a new document without saved camera state');
  assert.equal(controls.effects.fit,2,'activation fits the new document and the import control fits its result');
  assert.deepEqual(controls.effects.refreshes,[{sceneId:imported.id,nodeIds:imported.bones.map(node=>node.id),selected:'root',animation:imported.animations[0].id}],
    'a newly fitted document must also refresh hierarchy, inspector and timeline against the new scene');
  assert.deepEqual(validateProjectWorkspace(project),[]);
});

test('Moonbell starts on its authored grid only on a fresh view and respects the saved grid when reopened',async()=>{
  const app=harness(),initial=scene('Moonbell');
  initial.id='moonbell';initial.animations[0].id='showcase';
  await app.controller.initialize(()=>null,{example:async()=>initial});
  assert.equal(app.controller.getAssetList().length,1);
  const {activateProjectDocument,effects}=appImport(app);
  await activateProjectDocument(initial);
  assert.deepEqual(effects.grid,{fps:30,showPhases:true});
  const view={stage:'assets',grid:{fps:60,showPhases:false}};
  await activateProjectDocument(initial,{view});
  assert.deepEqual(effects.grid,view.grid);
});

test('a dismissed real import control cannot add a resource after its data arrives in a ready project',async()=>{
  const app=harness();await app.controller.initialize(scene('Hero'));
  const before=copy(app.controller.getProject()),controls=appImport(app),host={isConnected:true};
  let resolve;const data=new Promise(done=>resolve=done),pending=controls.swap(data,host);
  host.isConnected=false;resolve(scene('Cancelled'));await pending;
  assert.deepEqual(app.controller.getProject(),before);assert.equal(controls.effects.closed,0);assert.deepEqual(controls.effects.focused,[]);
});

test('closing a ready import during real app decoding rolls back its resource and preserves the canvas and newer dialog',async()=>{
  const app=harness();await app.controller.initialize(scene('Hero'));await app.controller.persistDraft();
  const before=copy(app.controller.getProject()),stored=await loadProjectWorkspace(),canvas=app.scene(),controls=appImport(app);
  const host={isConnected:true,name:'Import'},newDialog={isConnected:true,name:'Newer dialog'};controls.effects.dialog=host;
  const gate=controls.pauseDecode(),pending=controls.swap(scene('Cancelled during decode'),host);
  await Promise.race([gate.started,pending.then(()=>{throw Error('Import finished before image decoding.');})]);
  host.isConnected=false;controls.effects.dialog=newDialog;gate.release();await pending;
  assert.deepEqual(app.controller.getProject(),before,'failed activation must not leave the provisional imported asset or tab');
  assert.strictEqual(app.scene(),canvas);assert.strictEqual(controls.scene(),canvas,'the real activation must check cancellation before assigning project');
  assert.deepEqual(await loadProjectWorkspace(),stored);assert.equal(app.controller.busy,false);
  assert.equal(controls.effects.installed,0);assert.equal(controls.effects.closed,0);assert.deepEqual(controls.effects.focused,[]);assert.deepEqual(controls.effects.refreshes,[]);
  assert.strictEqual(controls.effects.dialog,newDialog);assert.ok(app.toasts.some(value=>value.error&&/取消/.test(value.message)));
});

test('controller initializes fallback, persists portable drafts and restores the same project and open document', async () => {
  const original = scene('Imported'); original.textures[original.layers[0].texture].src = 'https://assets.test/art.png';
  const prepare = async value => { const result = copy(value); for (const texture of Object.values(result.textures)) if (texture.src.startsWith('https:')) texture.src = 'data:image/png;base64,embedded'; return result; };
  const first = harness(prepare); assert.equal(await first.controller.initialize(original), false);
  first.edit(value => { value.layers[0].width = 37; }); first.setView({stage:'animate',time:.65,selected:original.layers[0].bone});
  await first.controller.persistDraft(); const stored = await loadProjectWorkspace(), assetId = first.controller.getActiveId();
  assert.equal(stored.documents[assetId].dirty, true); assert.equal(stored.documents[assetId].scene.layers[0].width, 37);
  assert.ok(Object.values(stored.documents[assetId].scene.textures).every(texture => texture.src.startsWith('data:')));
  const second = harness(); assert.equal(await second.controller.initialize(scene('Ignored fallback')), true);
  assert.equal(second.controller.getProject().id, stored.id); assert.equal(second.controller.getActiveId(), assetId);
  assert.equal(second.scene().layers[0].width, 37); assert.equal(second.view().stage, 'animate'); assert.equal(second.view().time, .65);
  assert.deepEqual(validateProjectWorkspace(second.controller.getProject()), []);
});

test('inline PNG, JPEG and WebP presets round-trip with refreshed nested references without image preparation',async()=>{
  let preparations=0;const app=harness(async()=>{preparations++;assert.fail('Inline assets must not enter image preparation.');});
  const source=newAsset('character','Inline hero',400,300,undefined,{rootKind:'group'});
  for(const [index,[type,src]]of Object.entries(inlineImages).entries())addImageNode(source,'root',{src,width:4,height:4,name:type},100+index*20,100);
  await app.controller.initialize(source);const hero=app.controller.getActiveId();
  const room=await app.controller.add(newAsset('scene','Inline room',600,400));assert.ok(room);
  const instance=await app.controller.instantiate(hero,{x:200,y:200});assert.ok(instance);assert.equal(await app.controller.save(),true);
  await app.controller.open(hero);app.edit(value=>{value.layers[0].width=47;});assert.equal(await app.controller.save(),true);
  await app.controller.open(room);assert.ok(app.scene().layers.some(layer=>layer.instanceOwner===instance&&layer.width===47));
  await app.controller.persistDraft();const stored=await loadProjectWorkspace(),expected=copy(app.controller.getProject());
  for(const doc of Object.values(expected.documents))doc.history={past:[],future:[]};
  assert.deepEqual(stored,expected);assert.equal(preparations,0);assert.deepEqual(validateProjectWorkspace(stored),[]);
  for(const src of Object.values(inlineImages))assert.ok(JSON.stringify(stored).includes(src));
  const restored=harness(async()=>assert.fail('Restored inline assets must remain portable.'));
  assert.equal(await restored.controller.initialize(()=>assert.fail('A stored project should be restored.')),true);
  assert.equal(restored.controller.getActiveId(),room);assert.deepEqual(restored.scene(),stored.documents[room].scene);
  await restored.controller.persistDraft();assert.deepEqual(validateProjectWorkspace(await loadProjectWorkspace()),[]);
});

test('inline queued saves capture their own scene and backup strips copied history without clearing live undo',async()=>{
  const original=scene('Inline snapshots');original.textures[original.layers[0].texture].src=inlineImages.png;
  const app=harness(async()=>assert.fail('Inline save or backup unexpectedly prepared an image.'));await app.controller.initialize(original);
  const id=app.controller.getActiveId();app.edit(value=>{value.layers[0].width=35;},'Before queued save');
  const saving=app.controller.persistDraft();app.edit(value=>{value.layers[0].width=79;},'After queued save');await saving;
  const saved=await loadProjectWorkspace();assert.equal(saved.documents[id].scene.layers[0].width,35);assert.equal(app.scene().layers[0].width,79);
  assert.deepEqual(saved.documents[id].history,{past:[],future:[]});
  const history=app.history();assert.equal(history.past.length,2);assert.equal(await app.controller.backup(),true);
  const backup=JSON.parse(await app.downloads.at(-1).blob.text());assert.equal(backup.documents[id].scene.layers[0].width,79);
  assert.deepEqual(backup.documents[id].history,{past:[],future:[]});assert.deepEqual(app.history(),history);
  assert.deepEqual(app.controller.getDocument().history,history);assert.deepEqual(await loadProjectWorkspace(),saved,'backup is not a save of the newer draft');
  assert.deepEqual(validateProjectWorkspace(backup),[]);
});

test('recording replaces the edited tracks and keeps the previous frame and other clips isolated from the canvas',async()=>{
  const initial=scene('Record'),app=harness(),c=app.controller;
  initial.animations[0].tracks.root=[{time:0,rotation:5}];
  initial.animations.push({...copy(initial.animations[0]),id:'other',name:'Other'});
  await c.initialize(initial);
  const id=c.getActiveId(),before=c.getDocument().scene,clip=before.animations[0].id;
  app.edit(p=>p.animations[0].tracks.root[0].rotation=7);
  c.capture({recordedAnimation:clip});
  const after=c.getDocument().scene;
  assert.equal(after.animations[0].tracks.root[0].rotation,7);
  assert.equal(before.animations[0].tracks.root[0].rotation,5);
  assert.equal(c.status().dirty,true);
  assert.equal(after.animations[1]===before.animations[1],true,'the second animation should not be copied for each undo step');
  assert.notStrictEqual(after.animations[1],app.scene().animations[1]);
  const pending=c.persistDraft();
  app.scene().animations[0].tracks.root[0].rotation=9;
  await pending;
  assert.equal((await loadProjectWorkspace()).documents[id].scene.animations[0].tracks.root[0].rotation,7);
  app.edit(p=>p.animations[0].tracks.root[0].rotation=5);
  c.capture({recordedAnimation:clip});assert.equal(c.status().dirty,false);
  app.edit(p=>p.bones[0].name='Renamed');app.edit(p=>p.animations[0].tracks.root[0].rotation=11);
  c.capture({recordedAnimation:clip});
  assert.equal(c.getDocument().scene.bones[0].name,'Renamed','an uncaptured revision must use a complete snapshot');
  assert.deepEqual(validateProjectWorkspace(c.getProject()),[]);
});

test('undo and redo restore detached snapshots against the latest published baseline',async()=>{
  const app=harness(),c=app.controller;await c.initialize(scene('History'));
  const old=c.historySnapshot();
  app.edit(p=>p.layers[0].width=51);c.capture();const next=c.historySnapshot();
  await c.save();
  for(const snapshot of [old,next]){
    app.edit(p=>Object.assign(p,c.normalizeScene(snapshot)));
    c.capture({restoredScene:snapshot});
    assert.strictEqual(c.getDocument().scene,snapshot);
    assert.notStrictEqual(app.scene().layers[0],snapshot.layers[0]);
    assert.equal(c.status().dirty,snapshot===old);
    assert.deepEqual(validateProjectWorkspace(c.getProject()),[]);
  }
  const unknown=copy(old);unknown.layers[0].width=73;
  app.edit(p=>Object.assign(p,c.normalizeScene(unknown)));c.capture({restoredScene:unknown});
  unknown.layers[0].width=29;
  assert.equal(c.getDocument().scene.layers[0].width,73);
  assert.equal(c.status().dirty,true);
});

test('switching tabs only transfers newly captured scenes and failed writes cannot advance the worker cache',async()=>{
  const previous=globalThis.Worker,counts=[];
  const {createWorkspaceReceiver}=await import('../dist/project-writer.js');
  const {createSnapshotSaver}=await import('../dist/project-store.js');
  globalThis.Worker=class {
    receive=createWorkspaceReceiver(createSnapshotSaver());
    postMessage(packet){
      counts.push(packet.changes.length);
      const data=structuredClone(packet);
      this.receive(data).then(result=>this.onmessage({data:{result}}),error=>this.onmessage({data:{error:{message:error.message}}}));
    }
    terminate(){}
  };
  try{
    const app=harness(),c=app.controller;await c.initialize(scene('One'));const first=c.getActiveId();
    const other=await c.add(scene('Two'));assert.ok(other);
    app.edit(p=>{p.layers[0].width=36;});
    failNextWrite=true;await assert.rejects(c.persistDraft(),/失败/);
    assert.equal((await loadProjectWorkspace()).documents[other].scene.layers[0].width,20);
    await c.persistDraft();app.setView({time:.37,stage:'preview'});
    await c.open(first);await c.open(other);
    const p=await loadProjectWorkspace();
    assert.equal(p.documents[other].scene.layers[0].width,36);
    assert.equal(p.assets[other].scene.layers[0].width,20);
    assert.equal(p.documents[other].view.time,.37);
    assert.deepEqual(counts.slice(-4),[1,1,0,0]);
    assert.deepEqual(validateProjectWorkspace(p),[]);
    await c.save();
    assert.equal(counts.at(-1),0,'publishing the committed draft can reuse the existing worker snapshot');
    const published=await loadProjectWorkspace();
    assert.equal(published.assets[other].scene.layers[0].width,36);
    published.documents[other].scene.layers[0].width=80;
    assert.equal(published.assets[other].scene.layers[0].width,36,'the stored document and source must still be isolated');
    app.edit(p=>{p.layers[0].width=63;});await c.persistDraft();
    const revised=await loadProjectWorkspace();
    assert.equal(revised.documents[other].scene.layers[0].width,63);
    assert.equal(revised.assets[other].scene.layers[0].width,36);
  }finally{if(previous===undefined)delete globalThis.Worker;else globalThis.Worker=previous;}
});

test('a module worker startup fault falls back to local storage, keeping the next draft save usable',async()=>{
  const previous=globalThis.Worker;let failures=0,terminated=0;
  globalThis.Worker=class {
    postMessage(){failures++;queueMicrotask(()=>this.onerror({preventDefault(){}}));}
    terminate(){terminated++;}
  };
  try{
    const app=harness(),c=app.controller;await c.initialize(scene('Fallback'));const id=c.getActiveId();
    await c.persistDraft();app.edit(p=>p.layers[0].width=41);await c.persistDraft();
    const restored=await loadProjectWorkspace();
    assert.equal(restored.documents[id].scene.layers[0].width,41);
    assert.equal(restored.assets[id].scene.layers[0].width,20);
    assert.deepEqual([failures,terminated],[1,1]);
  }finally{if(previous===undefined)delete globalThis.Worker;else globalThis.Worker=previous;}
});

test('external images still use real portable preparation and stored source/reference caches agree after conversion',async()=>{
  const previousFetch=globalThis.fetch,previousReader=globalThis.FileReader,url='https://assets.test/portable-v17-source.png';
  let fetches=0,preparations=0;
  globalThis.fetch=async input=>{assert.equal(String(input),url);fetches++;return new Response(Buffer.from(inlineImages.png.split(',')[1],'base64'),{headers:{'Content-Type':'image/png'}});};
  globalThis.FileReader=class{readAsDataURL(blob){blob.arrayBuffer().then(buffer=>{this.result='data:'+blob.type+';base64,'+Buffer.from(buffer).toString('base64');this.onload?.();},error=>{this.error=error;this.onerror?.();});}};
  try{
    const source=newAsset('character','External hero',200,200);addImageNode(source,'root',{src:url,width:4,height:4,name:'External'},100,100);
    const parent=newAsset('scene','External room',400,300),rid=addSceneResource(parent,source,{id:'external'});instantiateScene(parent,rid,{x:180,y:150});
    const app=harness(async value=>{preparations++;return(await prepareWorkspace(value,[])).project;});await app.controller.initialize(parent);
    const live=copy(app.scene());await app.controller.persistDraft();const stored=await loadProjectWorkspace();
    assert.ok(preparations>0);assert.ok(fetches>0);assert.equal(JSON.stringify(stored).includes(url),false);assert.ok(JSON.stringify(stored).includes(inlineImages.png));
    assert.deepEqual(app.scene(),live,'portable conversion must not mutate the active document');assert.deepEqual(validateProjectWorkspace(stored),[]);
    const restored=harness(async()=>assert.fail('Converted inline resources should use the fast path.'));
    assert.equal(await restored.controller.initialize(()=>assert.fail('Expected stored converted project.')),true);
    await restored.controller.persistDraft();assert.deepEqual(validateProjectWorkspace(await loadProjectWorkspace()),[]);
  }finally{globalThis.fetch=previousFetch;if(previousReader===undefined)delete globalThis.FileReader;else globalThis.FileReader=previousReader;}
});

test('duplicating a project instance runs one real app edit transaction in its current document and preserves animation context',async()=>{
  const app=harness();await app.controller.initialize(scene('Room'));const room=app.controller.getActiveId(),hero=await app.controller.add(scene('Hero'));
  await app.controller.open(room);const instance=await app.controller.instantiate(hero,{x:110,y:160});assert.equal(await app.controller.save(),true);
  const controls=appSceneEditing(app,instance),root=controls.scene().bones.find(node=>node.id===instance),html=controls.desk.panelHTML(root);
  assert.doesNotMatch(html,/id="sc-replace-source"/,'project instances must be updated by saving their source document');
  for(const match of html.matchAll(/<button\b[^>]*id="([^"]+)"[^>]*>/g))controls.field(match[1]);
  const host={isConnected:true,querySelector:selector=>elements.get(selector.slice(1))||null,
    querySelectorAll(selector){
      const key=selector.slice(1,-1);
      return [...html.matchAll(new RegExp(`<button\\b[^>]*${key}="([^"]+)"`,'g'))].map(([,value])=>({dataset:{[key.slice(5).replace(/-(.)/g,(_,c)=>c.toUpperCase())]:value}}));
    }};
  controls.desk.bindPanel(host,root);
  const before=copy(app.controller.getProject()),historyCount=controls.history.length,oldInstances=controls.scene().bones.filter(node=>node.sceneInstance&&!node.instanceOwner).map(node=>node.id);
  await controls.field('sc-duplicate').onclick();
  const project=app.controller.getProject(),instances=controls.scene().bones.filter(node=>node.sceneInstance&&!node.instanceOwner);
  assert.deepEqual(project.openTabIds,before.openTabIds);assert.deepEqual(Object.keys(project.assets),Object.keys(before.assets));assert.equal(project.activeDocumentId,room);
  assert.equal(instances.length,oldInstances.length+1);const added=instances.find(node=>!oldInstances.includes(node.id));assert.ok(added);
  assert.equal(added.sceneInstance.resourceId,root.sceneInstance.resourceId);assert.equal(controls.state.selected,added.id);
  assert.equal(controls.history.length,historyCount+1);assert.equal(controls.history.at(-1).label,'复制预设实例');
  assert.deepEqual(controls.history.at(-1).project,before.documents[room].scene);
  assert.equal(controls.state.stage,'animate');assert.equal(controls.state.inspectLayer,false);assert.equal(controls.state.animation,'idle');assert.equal(controls.state.time,.65);
  assert.deepEqual(project.assets[room],before.assets[room]);assert.equal(project.documents[room].dirty,true);
  await app.controller.persistDraft();const stored=await loadProjectWorkspace();assert.equal(stored.activeDocumentId,room);
  assert.equal(stored.documents[room].scene.bones.filter(node=>node.sceneInstance&&!node.instanceOwner).length,instances.length);assert.deepEqual(validateProjectWorkspace(stored),[]);
});

test('a new untitled Node document has no resource and its first Save As binds the same tab',async()=>{
  const app=harness();await app.controller.initialize(scene('Original'));
  const assetIds=Object.keys(app.controller.getProject().assets);
  const draft=await app.controller.newPreset();assert.ok(draft);assert.equal(app.scene().bones[0].kind,'node');
  await app.controller.persistDraft();let stored=await loadProjectWorkspace();assert.deepEqual(Object.keys(stored.assets),assetIds);assert.equal(stored.documents[draft].assetId,null);assert.equal(stored.documents[draft].dirty,true);
  assert.deepEqual(validateProjectWorkspace(stored),[]);app.controller.saveAs(draft);await confirm(app.controller,'Named Node','Objects');
  assert.equal(app.controller.getActiveDocumentId(),draft);stored=await loadProjectWorkspace();const saved=stored.documents[draft].assetId;assert.ok(saved);assert.notEqual(saved,draft);
  assert.equal(stored.assets[saved].path,'Objects/Named Node.atelier.json');assert.equal(stored.documents[draft].dirty,false);
  assert.equal(Object.keys(stored.assets).length,assetIds.length+1);assert.deepEqual(validateProjectWorkspace(stored),[]);
});

test('closing the last clean tab creates and persists a valid dirty untitled Node document',async()=>{
  const app=harness();await app.controller.initialize(scene('Last'));const last=app.controller.getActiveId();
  assert.equal(await app.controller.close(last),true);const next=app.controller.getActiveId(),stored=await loadProjectWorkspace();
  assert.notEqual(next,last);assert.deepEqual(stored.openTabIds,[next]);assert.equal(stored.documents[next].assetId,null);assert.equal(stored.documents[next].dirty,true);assert.deepEqual(Object.keys(stored.assets),[last]);
  assert.equal(stored.documents[next].scene.bones[0].kind,'node');assert.equal(app.scene().id,stored.documents[next].scene.id);assert.deepEqual(validateProjectWorkspace(stored),[]);
});

test('first-saving a nonactive untitled document clears only its dirty status and preserves the active draft and history',async()=>{
  const app=harness();await app.controller.initialize(scene('Hero'));const hero=app.controller.getActiveId(),draft=await app.controller.newPreset();
  assert.ok(draft);await app.controller.open(hero);app.edit(value=>{value.layers[0].width=63;},'Active hero edit');app.setView({stage:'animate',time:.7});
  const current=copy(app.scene()),view=app.view(),history=app.history();assert.equal(await app.controller.save(draft),false);
  await confirm(app.controller,'Saved Background Node','Objects');
  assert.equal(app.controller.getActiveId(),hero);assert.deepEqual(app.scene(),current);assert.deepEqual(app.view(),view);assert.deepEqual(app.history(),history);
  const stored=await loadProjectWorkspace();const saved=stored.documents[draft].assetId;assert.ok(saved);assert.notEqual(saved,draft);assert.equal(stored.documents[draft].dirty,false);assert.equal(stored.assets[saved].path,'Objects/Saved Background Node.atelier.json');
  assert.equal(stored.documents[hero].dirty,true);assert.equal(stored.documents[hero].scene.layers[0].width,63);assert.deepEqual(validateProjectWorkspace(stored),[]);
});

test('switching two tabs preserves each draft, history, stage and playhead, and save commits the active resource without a download', async () => {
  const app = harness(); await app.controller.initialize(scene('Hero')); const hero = app.controller.getActiveId();
  app.edit(value => { value.layers[0].width = 31; }, 'Hero width'); app.setView({stage:'animate',time:.7});
  const room = await app.controller.add(scene('Room')); assert.ok(room);
  app.edit(value => { value.layers[0].height = 51; }, 'Room height'); app.setView({stage:'rig',time:0});
  await app.controller.open(hero); assert.equal(app.scene().layers[0].width, 31); assert.equal(app.view().stage, 'animate'); assert.equal(app.view().time, .7);
  assert.equal(app.history().past.at(-1).label, 'Hero width');
  assert.equal(await app.controller.save(), true); assert.equal(app.controller.getProject().assets[hero].scene.layers[0].width, 31); assert.equal(app.controller.status().dirty, false); assert.equal(app.downloads.length, 0);
  await app.controller.open(room); assert.equal(app.scene().layers[0].height, 51); assert.equal(app.view().stage, 'rig'); assert.equal(app.history().past.at(-1).label, 'Room height');
  assert.equal(app.controller.status().dirty, true); assert.equal(app.controller.getProject().assets[room].scene.layers[0].height, 30);
});

test('project asset instantiation chooses the source clip defaults and source save updates parent instances directly', async () => {
  const app = harness(); await app.controller.initialize(scene('Room')); const room = app.controller.getActiveId();
  const source = scene('Hero'); source.animations[0] = {...source.animations[0],id:'strike',loop:false}; source.appearances.damaged = {name:'Damaged',texture:null};
  const hero = await app.controller.add(source); await app.controller.open(room);
  const instance = await app.controller.instantiate(hero,{parent:'root',x:81,y:125,appearance:'damaged',scale:.7}); assert.ok(instance);
  const root = app.scene().bones.find(node => node.id === instance), resourceId = root.sceneInstance.resourceId;
  assert.deepEqual(root.sceneInstance.bindings,{});
  const [segment]=app.scene().animations[0].clipTracks[instance];
  assert.deepEqual([segment.sourceClip,segment.loop,segment.start,segment.mode],['strike',false,0,'sync']);assert.equal(app.changes.length, 1);
  await app.controller.save(); await app.controller.openSource(resourceId); assert.equal(app.controller.getActiveId(), hero);
  app.edit(value => { value.layers[0].width = 64; }); assert.equal(await app.controller.save(), true);
  await app.controller.open(room);
  assert.ok(app.scene().layers.some(layer => layer.instanceOwner === instance && layer.width === 64));
  const refreshed = app.scene().bones.find(node => node.id === instance); assert.equal(refreshed.x,81); assert.equal(refreshed.y,125); assert.equal(refreshed.sceneInstance.appearance,'damaged');
  assert.equal(app.controller.status().dirty,false); assert.equal(app.downloads.length,0);
  assert.ok(!modalTitles.some(title => /应用并返回|未应用/.test(title)));
});

test('save as targets the requested resource, including a closed resource, and produces a distinct active asset', async () => {
  const app = harness(); await app.controller.initialize(scene('Hero')); const hero = app.controller.getActiveId();
  app.edit(value => { value.layers[0].width = 41; }); await app.controller.save();
  const room = await app.controller.add(scene('Room')); await app.controller.close(hero);
  assert.equal(app.controller.getActiveId(),room); assert.equal(app.controller.getProject().documents[hero],undefined);
  app.controller.saveAs(hero); await confirm(app.controller,'Hero Copy','Copies');
  const duplicate = app.controller.getActiveId(); assert.notEqual(duplicate,hero); assert.notEqual(duplicate,room);
  assert.equal(app.controller.getProject().assets[duplicate].path,'Copies/Hero Copy.atelier.json');
  assert.equal(app.scene().layers[0].width,41); assert.notEqual(app.scene().id,app.controller.getProject().assets[hero].scene.id);
  assert.equal(app.controller.getProject().assets[hero].name,'Hero'); assert.equal(app.downloads.length,0);
});

test('renaming a closed asset changes the project path without taking over the active canvas or losing its draft', async () => {
  const app = harness(); await app.controller.initialize(scene('Hero')); const hero = app.controller.getActiveId();
  const room = await app.controller.add(scene('Room')); await app.controller.close(hero);
  app.edit(value => { value.layers[0].height = 57; }); app.setView({stage:'animate',time:.5});
  app.controller.rename({kind:'asset',id:hero}); await confirm(app.controller,'Hero Red','Actors');
  assert.equal(app.controller.getActiveId(),room); assert.equal(app.scene().layers[0].height,57); assert.equal(app.view().stage,'animate');
  assert.equal(app.controller.getProject().assets[hero].path,'Actors/Hero Red.atelier.json'); assert.equal(app.controller.getProject().documents[hero],undefined);
  assert.equal((await loadProjectWorkspace()).assets[hero].name,'Hero Red');
});

test('a drag move persists paths only, preserves unsaved work and rolls back after an aborted write',async()=>{
  const app=harness(),ctl=app.controller;await ctl.initialize(scene('Hero'));
  const source={projectId:ctl.getProject().id,id:ctl.getActiveAssetId(),kind:'preset',name:'Hero'};
  const oldPath=ctl.status().path;
  app.edit(value=>{value.layers[0].width=56;});app.setView({time:.63});
  const history=app.history(),active=app.scene();await ctl.persistDraft();failNextWrite=true;
  assert.equal(await ctl.moveItem(source,'root'),false);
  assert.equal(ctl.status().path,oldPath);
  assert.equal((await loadProjectWorkspace()).assets[source.id].path,oldPath);
  assert.equal(await ctl.moveItem(source,'root'),true);
  assert.equal(app.scene(),active);assert.deepEqual(app.history(),history);assert.equal(app.view().time,.63);
  const restored=harness();await restored.controller.initialize();
  assert.equal(restored.controller.status().path,'Hero.atelier.json');
  assert.equal(restored.scene().layers[0].width,56);
  assert.equal(restored.controller.getProject().assets[source.id].scene.layers[0].width,20);
  assert.equal(restored.controller.status().dirty,true);
});

test('importing an older project from the editor or launcher keeps the original project and its newer draft',async()=>{
  const app=harness(),ctl=app.controller;await ctl.initialize(scene('Room'));
  const backup=copy(ctl.getProject()),id=ctl.getActiveId();
  app.edit(value=>{value.layers[0].width=74;});
  assert.equal(await ctl.importBundle(backup),true);
  const copyId=ctl.getProject().id;
  assert.notEqual(copyId,backup.id);assert.match(ctl.status().projectName,/导入副本/);
  assert.equal(app.scene().layers[0].width,20);
  assert.equal((await loadProjectWorkspace(backup.id)).documents[id].scene.layers[0].width,74);
  const launcher=harness();assert.equal(await launcher.controller.importBundle(backup),true);
  assert.notEqual(launcher.controller.getProject().id,backup.id);
  assert.notEqual(launcher.controller.getProject().id,copyId);
  assert.equal((await launcher.controller.listProjects()).length,3);
  assert.equal(await launcher.controller.switchProject(backup.id),true);
  assert.equal(launcher.scene().layers[0].width,74);
});

test('failed startup backup import can be retried without replacing an existing project',async()=>{
  const app=harness();await app.controller.initialize(scene('Room'));await app.controller.persistDraft();
  const backup=copy(app.controller.getProject()),launcher=harness();failNextWrite=true;
  assert.equal(await launcher.controller.importBundle(backup),false);
  assert.equal(launcher.controller.ready,false);assert.equal(launcher.controller.getProject(),null);
  assert.equal((await loadProjectWorkspace()).id,backup.id);
  assert.equal(await launcher.controller.importBundle(backup),true);
  assert.notEqual(launcher.controller.getProject().id,backup.id);
});

test('closing an unsaved document supports cancel, discard and save without losing the remaining tab context', async () => {
  const app = harness(); await app.controller.initialize(scene('Hero')); const hero = app.controller.getActiveId(); const room = await app.controller.add(scene('Room'));
  app.edit(value => { value.layers[0].width = 49; });
  let closing = app.controller.close(room); await click(app.controller,'closePresetCancel'); assert.equal(await closing,false); assert.equal(app.scene().layers[0].width,49);
  closing = app.controller.close(room); await click(app.controller,'closePresetDiscard'); assert.equal(await closing,true); assert.equal(app.controller.getActiveId(),hero);
  await app.controller.open(room); assert.equal(app.scene().layers[0].width,20); app.edit(value => { value.layers[0].width = 61; });
  closing = app.controller.close(room); await click(app.controller,'closePresetSave'); assert.equal(await closing,true); assert.equal(app.controller.getProject().assets[room].scene.layers[0].width,61);
  assert.equal(app.controller.getActiveId(),hero); assert.equal(app.controller.getProject().documents[room],undefined);
});

test('closing an active imported duplicate switches by asset UID even when the two source scene IDs are equal', async () => {
  const imported = scene('Shared file'), app = harness(); await app.controller.initialize(imported); const first = app.controller.getActiveId();
  app.setView({stage:'animate',time:.35}); const second = await app.controller.add(copy(imported));
  app.edit(value => { value.layers[0].width = 73; }); await app.controller.save();
  assert.equal(app.controller.getProject().assets[first].scene.id,app.controller.getProject().assets[second].scene.id);
  await app.controller.close(second);
  assert.equal(app.controller.getActiveId(),first); assert.equal(app.scene().layers[0].width,20); assert.equal(app.view().time,.35);
  assert.equal(app.controller.getProject().documents[first].scene.layers[0].width,20);
  assert.equal(app.controller.getProject().documents[first].dirty,false);
});

test('a failed save preserves the last stored asset and reports unsaved state until retry succeeds', async () => {
  const app = harness(); await app.controller.initialize(scene('Hero')); const hero = app.controller.getActiveId(); await app.controller.persistDraft();
  app.edit(value => { value.layers[0].width = 88; }); const toastStart = app.toasts.length; failNextWrite = true;
  assert.equal(await app.controller.save(),false);
  assert.equal((await loadProjectWorkspace()).assets[hero].scene.layers[0].width,20);
  assert.equal(app.scene().layers[0].width,88,'the failed save must not discard authored work');
  assert.ok(app.controller.status().dirty || app.controller.status().saveError || app.controller.status().persistenceError,'failure must not present a clean saved state');
  assert.ok(app.toasts.slice(toastStart).some(toast => toast.error)); assert.ok(!app.toasts.slice(toastStart).some(toast => !toast.error && toast.message.includes('已保存')));
  assert.equal(await app.controller.save(),true); assert.equal((await loadProjectWorkspace()).assets[hero].scene.layers[0].width,88);
  assert.equal(app.controller.status().dirty,false); assert.equal(app.downloads.length,0);
});

test('default initialization restores a pure draft with images without publishing a resource',async()=>{
  const app=harness(undefined,{savedFixture:false});await app.controller.initialize(scene('Draft'));
  const documentId=app.controller.getActiveDocumentId();assert.equal(app.controller.getActiveAssetId(),null);assert.deepEqual(app.controller.getProject().assets,{});
  app.edit(value=>{value.layers[0].width=46;},'Draft edit');app.setView({time:.7,stage:'animate'});await app.controller.persistDraft();
  const restored=harness(undefined,{savedFixture:false});assert.equal(await restored.controller.initialize(()=>assert.fail('Expected recovery')),true);
  assert.equal(restored.controller.getActiveDocumentId(),documentId);assert.equal(restored.controller.getActiveAssetId(),null);assert.equal(restored.scene().layers[0].width,46);
  assert.equal(restored.scene().textures[restored.scene().layers[0].texture].src,'data:image/png;base64,art');assert.equal(restored.view().time,.7);
  assert.equal(restored.controller.getAssetItems().length,0);assert.equal(restored.controller.status().unsaved,true);assert.deepEqual(validateProjectWorkspace(restored.controller.getProject()),[]);
});

test('canceling first save publishes no path or resource, then saving binds the original tab and keeps undo',async()=>{
  const app=harness(undefined,{savedFixture:false});await app.controller.initialize(scene('Draft'));
  const id=app.controller.getActiveDocumentId();app.edit(value=>{value.layers[0].width=58;},'Draft resize');app.setView({time:.3});await app.controller.persistDraft();
  const history=app.history(),view=app.view();assert.equal(await app.controller.save(),false);assert.ok(elements.has('projectAssetName'));
  elements.get('projectAssetFolder').value='Not Created/Nested';await click(app.controller,'projectAssetCancel');
  assert.deepEqual(app.controller.getProject().assets,{});assert.deepEqual(Object.keys(app.controller.getProject().folders),['root']);assert.equal(app.controller.getActiveDocumentId(),id);
  await app.controller.save();await confirm(app.controller,'Hero','Characters');const assetId=app.controller.getActiveAssetId();
  assert.ok(assetId);assert.notEqual(assetId,id);assert.equal(app.controller.getActiveDocumentId(),id);assert.deepEqual(app.controller.getProject().openTabIds,[id]);assert.deepEqual(app.history(),history);assert.deepEqual(app.view(),view);
  assert.equal(app.controller.getProject().assets[assetId].scene.layers[0].width,58);assert.equal(app.controller.status().dirty,false);
  const other=await app.controller.newPreset();await app.controller.openAsset(assetId);assert.equal(app.controller.getActiveDocumentId(),id);assert.deepEqual(app.controller.getProject().openTabIds,[id,other]);
});

test('save and close of a pure draft requests a name; cancel keeps it and a confirmed save leaves one named resource',async()=>{
  const app=harness(undefined,{savedFixture:false});await app.controller.initialize(scene('Draft'));const id=app.controller.getActiveDocumentId();
  let closing=app.controller.close(id);await click(app.controller,'closePresetSave');assert.ok(elements.has('projectAssetName'));assert.equal(app.controller.getProject().documents[id].assetId,null);
  await click(app.controller,'projectAssetCancel');assert.equal(await closing,false);assert.equal(app.controller.getActiveDocumentId(),id);assert.deepEqual(app.controller.getProject().assets,{});
  closing=app.controller.close(id);await click(app.controller,'closePresetSave');await confirm(app.controller,'Saved on Close','Scenes');assert.equal(await closing,true);
  const project=app.controller.getProject();assert.equal(project.documents[id],undefined);const assets=Object.values(project.assets);assert.equal(assets.length,1);assert.equal(assets[0].path,'Scenes/Saved on Close.atelier.json');
  assert.equal(project.documents[project.activeDocumentId].assetId,null,'the replacement canvas is an unbound document');assert.equal(project.openTabIds.length,1);assert.deepEqual(validateProjectWorkspace(await loadProjectWorkspace()),[]);
});

test('discarding a never-saved draft removes the tab and does not create assets or directories',async()=>{
  const app=harness(undefined,{savedFixture:false});await app.controller.initialize(scene('First'));const first=app.controller.getActiveDocumentId(),second=await app.controller.newPreset({folderId:'Missing/Folder'});
  let closing=app.controller.close(second);await click(app.controller,'closePresetDiscard');assert.equal(await closing,true);
  assert.equal(app.controller.getActiveDocumentId(),first);assert.equal(app.controller.getProject().documents[second],undefined);assert.deepEqual(app.controller.getProject().assets,{});assert.deepEqual(Object.keys(app.controller.getProject().folders),['root']);
  closing=app.controller.close(first);await click(app.controller,'closePresetDiscard');assert.equal(await closing,true);assert.notEqual(app.controller.getActiveDocumentId(),first);
  const stored=await loadProjectWorkspace();assert.deepEqual(stored.assets,{});assert.equal(stored.documents[first],undefined);assert.equal(stored.documents[second],undefined);assert.equal(stored.openTabIds.length,1);
});

test('a failed first save rolls back provisional resources and directories while preserving draft content for retry',async()=>{
  const app=harness(undefined,{savedFixture:false});await app.controller.initialize(scene('Draft'));const id=app.controller.getActiveDocumentId();
  app.edit(value=>{value.layers[0].width=89;});await app.controller.persistDraft();failNextWrite=true;
  await app.controller.save();await confirm(app.controller,'First Save','Characters/New');
  assert.deepEqual(app.controller.getProject().assets,{});assert.deepEqual(Object.keys(app.controller.getProject().folders),['root']);assert.equal(app.controller.getActiveDocumentId(),id);assert.equal(app.controller.getActiveAssetId(),null);assert.equal(app.scene().layers[0].width,89);
  assert.equal(app.controller.status().dirty,true);assert.deepEqual((await loadProjectWorkspace()).assets,{});
  await app.controller.save();await confirm(app.controller,'First Save','Characters/New');assert.equal(app.controller.getActiveDocumentId(),id);assert.equal(Object.keys(app.controller.getProject().assets).length,1);assert.equal(app.controller.status().dirty,false);
});

test('an existing resource can be instantiated into a pure draft and draft-only textures stay out of resources',async()=>{
  const app=harness(undefined,{savedFixture:false});await app.controller.initialize(newAsset('generic','Room',400,300));const target=app.controller.getActiveDocumentId();
  const source=await app.controller.add(scene('Hero'));await app.controller.openDocument(target);const instance=await app.controller.instantiate(source,{x:80,y:110});assert.ok(instance);
  assert.equal(app.controller.getActiveAssetId(),null);assert.equal(Object.keys(app.controller.getProject().assets).length,1);assert.equal(app.controller.getDocument().scene.bones.find(node=>node.id===instance).x,80);
  const before=app.controller.getAssetItems().map(item=>item.src);app.edit(value=>{addImageNode(value,'root',{src:'data:image/png;base64,only-draft',width:8,height:8,name:'Unsaved'},10,10);});app.controller.capture();
  assert.deepEqual(app.controller.getAssetItems().map(item=>item.src),before);await app.controller.save();await confirm(app.controller,'Room','Scenes');
  assert.ok(app.controller.getAssetItems().some(item=>item.src==='data:image/png;base64,only-draft'));assert.equal(app.controller.getActiveDocumentId(),target);
});

test('import previews survive draft recovery but remain local to the importing tab until a successful save',async()=>{
  const app=harness(undefined,{savedFixture:false});
  await app.controller.initialize(newAsset('generic','Night',400,300));
  const docId=app.controller.getActiveDocumentId();
  const image={src:inlineImages.webp,width:4,height:4,name:'Sky'};
  let id;
  app.edit(scene=>{id=addTextureResource(scene,image);});
  app.setView({importedTextureIds:[id,id,'deleted']});await app.controller.persistDraft();
  const recovered=harness(),controller=recovered.controller;await controller.initialize();
  const previews=controller.getBrowserTextures();
  assert.equal(previews.length,1);assert.equal(previews[0].sourceDocumentId,docId);
  assert.equal(previews[0].src,image.src);assert.equal(previews[0].draft,true);
  assert.deepEqual(controller.getAssetItems(),[]);
  const other=await controller.newPreset({name:'Other'});
  assert.deepEqual(controller.getBrowserTextures(),[]);
  await controller.openDocument(docId);
  failNextWrite=true;await controller.save();await confirm(controller,'Night','Shots');
  assert.deepEqual(controller.getBrowserTextures(),previews);assert.deepEqual(controller.getAssetItems(),[]);
  await controller.save();await confirm(controller,'Night','Shots');
  const published=controller.getAssetItems();assert.equal(published.length,1);
  assert.equal(published[0].path,'Shots/Sky');assert.equal(published[0].sourceAssetId,controller.getActiveAssetId());
  assert.deepEqual(controller.getBrowserTextures(),published);
  await controller.openDocument(other);assert.deepEqual(controller.getBrowserTextures(),published);
});

test('numeric recording validates before publish and consumes exactly one detached document',async()=>{
  const app=harness(),c=app.controller,initial=scene('Record');
  initial.animations[0].tracks.root=[{time:0,rotation:5}];await c.initialize(initial);
  const clip=app.scene().animations[0].id;
  const invalid=copy(app.scene());invalid.animations[0].duration=-1;
  assert.throws(()=>c.prepareRecording(invalid,clip));
  assert.equal(c.status().dirty,false);
  for(const value of [11,15,21]){
    app.edit(p=>{
      p.animations[0].tracks.root[0].rotation=value;
      assert.equal(c.prepareRecording(p,clip),true);
    });
    c.capture({recordedAnimation:clip});
    const snapshot=c.getDocument().scene;
    assert.equal(snapshot.animations[0].tracks.root[0].rotation,value);
    assert.notEqual(snapshot.animations[0],app.scene().animations[0]);
    assert.deepEqual(validateProjectWorkspace(c.getProject()),[]);
  }
});

test('fast undo donates only unchanged live clips and refuses stale or unknown snapshots',async()=>{
  const app=harness(),c=app.controller,initial=scene('History');
  initial.animations[0].tracks.root=[{time:0,rotation:5}];
  initial.animations.push({...copy(initial.animations[0]),id:'other'});
  await c.initialize(initial);
  const before=c.historySnapshot(),clip=before.animations[0].id;
  app.edit(p=>p.animations[0].tracks.root[0].rotation=15);
  c.capture({recordedAnimation:clip});
  const after=c.historySnapshot(),live=app.scene();
  const restored=c.restoreRecording(before,after,clip);
  assert.equal(restored.animations[1],live.animations[1]);
  assert.notEqual(restored.animations[1],after.animations[1]);
  assert.equal(restored.animations[0].tracks.root[0].rotation,5);
  restored.animations[0].tracks.root[0].rotation=21;
  assert.equal(before.animations[0].tracks.root[0].rotation,5);
  assert.equal(after.animations[0].tracks.root[0].rotation,15);
  assert.equal(c.restoreRecording(copy(before),after,clip),null);
  assert.equal(c.restoreRecording(before,before,clip),null);
  assert.equal(c.restoreRecording(before,after,'other'),null);
  app.edit(p=>p.bones[0].name='branch');c.capture();
  assert.equal(c.restoreRecording(before,c.historySnapshot(),clip),null);
});

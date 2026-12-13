// Navigation-boundary regressions run the actual application history functions
// and the actual scene desk. Only rendering and the persistence boundary are
// replaced; neither undo/redo nor source-return decisions are reimplemented.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {newAsset,addImageNode} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene,openSceneResource,updateSceneResource} from '../dist/scene-model.js';
import {validateProject} from '../dist/engine.js';
import {createSceneDesk} from '../dist/scene-desk.js';
import {sceneEditSignature} from '../dist/scene-session.js';
import {createPosePreview,clearLayerSelection} from '../dist/editor-interaction.js';

const app=await readFile(new URL('../dist/app.js',import.meta.url),'utf8'),copy=structuredClone;
const previousDocument=globalThis.document;
after(()=>{if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;});
function excerpt(start,end){const from=app.indexOf(start),to=app.indexOf(end,from);assert.ok(from>=0&&to>from,`Application history boundary changed: ${start}`);return app.slice(from,to);}
const historyCode=[
  excerpt('const documentKey=','\nconst canvas ='),
  excerpt('function record(','\nfunction renderSaveStatus('),
  excerpt('function setWorkspaceBusy(','\nfunction commit('),
  excerpt('async function undo(','\nfunction editCommands('),
  excerpt('async function replaceProject(','\nfunction loadImage(')
].join('\n');
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
function sourceWorkspace(parent,rid){
  const project=openSceneResource(parent,rid);project.editorSceneResource=rid;
  return {project,navigation:[{parent:copy(parent),resourceId:rid,libraryId:parent.sceneLibraryId,sourceId:project.id,selected:'root',animation:'idle',time:.4,
    baseRevision:parent.sceneLibrary[rid].revision,baseSignature:sceneEditSignature(project),sourceDirty:false}]};
}
function fixtures(){
  const empty='data:image/png;base64,fixture',oldParent=newAsset('scene','Original cathedral',400,300,empty,{rootKind:'group'}),source=newAsset('effect','Shared blade',100,160,empty,{rootKind:'group'});
  addImageNode(source,'root',{src:empty,width:80,height:120,name:'Blade'},50,80);
  const rid=addSceneResource(oldParent,source,{id:'blade'});instantiateScene(oldParent,rid,{x:80,y:150});
  const newParent=copy(oldParent);newParent.name='Recovered cathedral';newParent.bones[0].x=245;
  const updated=openSceneResource(newParent,rid);updated.layers[0].width=91;updateSceneResource(newParent,rid,updated);
  return {rid,oldParent,newParent,oldWorkspace:sourceWorkspace(oldParent,rid),newWorkspace:sourceWorkspace(newParent,rid)};
}
function harness(initial){
  const elements=new Map();
  class Element{
    constructor(id){this.id=id;this.value='';this.children=[];this.isConnected=true;this.classList={add(){},toggle(){}};elements.set(id,this);}
    set innerHTML(html){this.children.forEach(child=>elements.delete(child.id));this.children=[];this.html=html;
      for(const match of html.matchAll(/<button\b[^>]*id="([^"]+)"[^>]*>/g)){const child=new Element(match[1]);child.disabled=/\sdisabled\b/.test(match[0]);this.children.push(child);}}
    get innerHTML(){return this.html||'';}
    querySelector(){return null;}
  }
  new Element('sceneContext');new Element('dialogRoot');new Element('layerSearch');globalThis.document={getElementById:id=>elements.get(id)||null};
  const build=new Function('initial','validateProject','createSceneDesk','createPosePreview','clearLayerSelection',`
    const clone=structuredClone,history=[],future=[],messages=[],writes=[],checkpoints=[],events=[],writer={writable:true},projectController=null,motion=null;
    const $=id=>document.getElementById(id);
    let project=initial.project,navigation=initial.navigation,workspaceBusy=null,recoveryIssue=null,projectLoadToken=0,imageLoadToken=0,drag=null,trackDrag=null,numericTransaction=null,numericScrubber=null,saveTimer=null,scenes;
    let failure=null,writeGate=null,database=clone(initial);
    const state={revision:0,dirty:false,animation:project.animations[0].id,selected:'root',time:.4,playing:false,stage:'animate'};
    const animation=()=>project.animations.find(a=>a.id===state.animation)||project.animations[0],isLayered=()=>project.renderMode==='layers';
    const posePreview=createPosePreview(),poseContext=()=>({project,revision:state.revision,animationId:animation().id,time:state.time,stage:state.stage});
    const setTimeout=()=>1,clearTimeout=()=>{},autoSave=()=>{},timeline={reset(){}},fit=()=>{},renderSaveStatus=()=>{},syncWorkspaceAccess=()=>{};
    const refresh=()=>scenes?.renderContext(),toast=(text,error=false)=>messages.push({text,error});
    const prepareImages=async()=>({}),installImages=()=>{},loadImages=()=>Promise.resolve(true);
    const checkpointStoredCurrent=async()=>{throw Error('Unexpected raw recovery branch');};
    const checkpointProject=async(value,options)=>{events.push('checkpoint');checkpoints.push({project:clone(value),navigation:clone(options.navigation)});if(failure==='checkpoint'){failure=null;throw Error('Checkpoint storage failed');}};
    const saveProject=async(value,options)=>{
      events.push('save');writes.push({project:clone(value),navigation:clone(options.navigation)});
      if(failure==='save'){failure=null;throw Error('Workspace storage failed');}
      if(writeGate){const gate=writeGate;writeGate=null;gate.started.resolve();await gate.ready.promise;}
      database={project:clone(value),navigation:clone(options.navigation)};
    };
    ${historyCode}
    scenes=createSceneDesk({project:()=>project,state,animation,refresh,toast,fit,stop(){},focus:id=>{state.selected=id;},
      modal(){throw Error('An unchanged source unexpectedly required a decision');},closeDialog(){},captureContext,beginProjectLoad,replaceProject,
      captureHistory:()=>({past:history.slice(),future:future.slice()}),commit(){throw Error('Unrelated edit');},recordNew(){throw Error('Unrelated import');}});
    scenes.restoreNavigation(navigation);
    return {restoreWorkspace,undo,history,future,messages,writes,checkpoints,events,
      get:()=>({project,navigation:scenes.captureNavigation(),database:clone(database),busy:!!workspaceBusy,saveError:state.saveError}),
      view:()=>({search:$('layerSearch').value,previewLoop:state.previewLoop,activePart:state.activePart,cutRemainderId:state.cutRemainderId}),
      setView:value=>{if('search' in value)$('layerSearch').value=value.search;for(const key of ['previewLoop','activePart','cutRemainderId'])if(key in value)state[key]=value[key];},
      failNext:kind=>{failure=kind;},pauseNextSave:gate=>{writeGate=gate;}};
  `);
  const editor=build(initial,validateProject,createSceneDesk,createPosePreview,clearLayerSelection);
  return {...editor,returnToParent:async()=>{const button=elements.get('sc-return');assert.ok(button,'source return button exists');assert.equal(button.disabled,false);await button.onclick();}};
}

function assertWorkspace(editor,workspace){
  const value=editor.get();assert.deepEqual(value.project,workspace.project);assert.deepEqual(value.navigation,workspace.navigation);
  assert.deepEqual(value.database,workspace,'the persisted document and return path must match the installed workspace');assert.equal(value.busy,false);
}

test('same-ID external recovery undoes to the original parent snapshot and redoes to the recovered parent snapshot',async()=>{
  const {oldWorkspace,newWorkspace,newParent}=fixtures(),editor=harness(copy(oldWorkspace));
  assert.equal(oldWorkspace.project.id,newWorkspace.project.id);assert.equal(oldWorkspace.project.sceneLibraryId,newWorkspace.project.sceneLibraryId);assert.equal(oldWorkspace.project.editorSceneResource,newWorkspace.project.editorSceneResource);
  await editor.restoreWorkspace(copy(newWorkspace),'恢复同一个源预设');assertWorkspace(editor,newWorkspace);
  assert.equal(editor.history.length,1);assert.equal(editor.history[0].workspaceBoundary,true);
  assert.deepEqual(editor.history[0].navigation,oldWorkspace.navigation);
  await editor.undo();assertWorkspace(editor,oldWorkspace);assert.equal(editor.history.length,0);assert.equal(editor.future.length,1);assert.equal(editor.future[0].workspaceBoundary,true);
  await editor.undo(true);assertWorkspace(editor,newWorkspace);assert.equal(editor.history.length,1);assert.equal(editor.future.length,0);assert.equal(editor.history[0].workspaceBoundary,true);
  assert.deepEqual(editor.events,['checkpoint','save','checkpoint','save','checkpoint','save']);
  await editor.returnToParent();assert.deepEqual(editor.get().project,newParent,'the actual return handler must use the redone parent');assert.deepEqual(editor.get().navigation,[]);
});

test('returning immediately after undo uses the old parent, not the recovered parent with the same source identity',async()=>{
  const {oldWorkspace,newWorkspace,oldParent}=fixtures(),editor=harness(copy(oldWorkspace));
  await editor.restoreWorkspace(copy(newWorkspace));await editor.undo();await editor.returnToParent();
  assert.deepEqual(editor.get().project,oldParent);assert.deepEqual(editor.get().navigation,[]);assert.deepEqual(editor.get().database.project,oldParent);
});

test('checkpoint and save failures during same-ID undo preserve both history stacks and allow a correct retry',async()=>{
  for(const stage of ['checkpoint','save']){
    const {oldWorkspace,newWorkspace}=fixtures(),editor=harness(copy(oldWorkspace));await editor.restoreWorkspace(copy(newWorkspace));
    const before=editor.get(),entry=editor.history[0],history=copy(editor.history),future=copy(editor.future);
    editor.failNext(stage);await editor.undo();
    assert.equal(editor.get().project,before.project,'failed undo must not replace the current document');assertWorkspace(editor,newWorkspace);
    assert.equal(editor.history[0],entry,'the queued undo item must remain available');assert.deepEqual(editor.history,history);assert.deepEqual(editor.future,future);
    assert.match(editor.get().saveError,/storage failed/);assert.ok(editor.messages.at(-1).error);
    await editor.undo();assertWorkspace(editor,oldWorkspace);assert.equal(editor.history.length,0);assert.equal(editor.future.length,1);
  }
});

test('a failed redo keeps the old parent return path and does not consume the future entry',async()=>{
  const {oldWorkspace,newWorkspace}=fixtures(),editor=harness(copy(oldWorkspace));await editor.restoreWorkspace(copy(newWorkspace));await editor.undo();
  const entry=editor.future[0],before=editor.get();editor.failNext('save');await editor.undo(true);
  assert.equal(editor.get().project,before.project);assertWorkspace(editor,oldWorkspace);assert.equal(editor.future[0],entry);assert.equal(editor.history.length,0);
  await editor.undo(true);assertWorkspace(editor,newWorkspace);assert.equal(editor.future.length,0);assert.equal(editor.history.length,1);
});

test('same-ID undo installs no document, navigation or history changes until the atomic save succeeds',async()=>{
  const {oldWorkspace,newWorkspace}=fixtures(),editor=harness(copy(oldWorkspace));await editor.restoreWorkspace(copy(newWorkspace));
  const gate={started:deferred(),ready:deferred()},before=editor.get(),entry=editor.history[0];editor.pauseNextSave(gate);
  const undoing=editor.undo();await gate.started.promise;
  assert.equal(editor.get().project,before.project);assert.deepEqual(editor.get().navigation,newWorkspace.navigation);assert.deepEqual(editor.get().database,newWorkspace);
  assert.equal(editor.history[0],entry);assert.equal(editor.future.length,0);assert.equal(editor.get().busy,true);
  const attempts=editor.writes.length;await editor.undo();assert.equal(editor.writes.length,attempts,'a second undo cannot race the pending navigation commit');
  gate.ready.resolve();await undoing;assertWorkspace(editor,oldWorkspace);assert.equal(editor.history.length,0);assert.equal(editor.future.length,1);
});

test('workspace switches, undo and redo clear stale tree filters only after a successful durable install',async()=>{
  const {oldWorkspace,newWorkspace}=fixtures(),editor=harness(copy(oldWorkspace));
  const oldView={search:'旧角色头发',previewLoop:false,activePart:'old_part',cutRemainderId:'old_remainder'};
  const cleanView={search:'',previewLoop:null,activePart:null,cutRemainderId:null};
  editor.setView(oldView);
  await editor.restoreWorkspace(copy(newWorkspace));assertWorkspace(editor,newWorkspace);assert.deepEqual(editor.view(),cleanView);

  const newView={search:'新场景刀光',previewLoop:true,activePart:'new_part',cutRemainderId:'new_remainder'};
  editor.setView(newView);
  const gate={started:deferred(),ready:deferred()};editor.pauseNextSave(gate);
  const undoing=editor.undo();await gate.started.promise;
  assert.deepEqual(editor.view(),newView,'pending navigation must retain the currently visible workspace filter');
  gate.ready.resolve();await undoing;assertWorkspace(editor,oldWorkspace);assert.deepEqual(editor.view(),cleanView);

  editor.setView(oldView);editor.failNext('save');await editor.undo(true);
  assertWorkspace(editor,oldWorkspace);assert.deepEqual(editor.view(),oldView,'failed redo must retain the current view and permit retry');
  await editor.undo(true);assertWorkspace(editor,newWorkspace);assert.deepEqual(editor.view(),cleanView);
});

// Run the real canvas handlers, history writer and autosave together. Only hit
// testing, timers, drawing and durable I/O are boundaries; the cancellation and
// save decisions come from app.js, not a parallel implementation in this test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {newAsset,addImageNode,selectedBranchRoots,subtree,isSpatialNode} from '../dist/asset-model.js';
import {samplePose,getBoneWorld,validateProject} from '../dist/engine.js';
import {rebakeContacts} from '../dist/kinematics.js';
import {assertCanTransformNodes,transformSceneNodes,getNodeSetupTransform} from '../dist/scene-authoring.js';
import {getSceneBindPose} from '../dist/scene-model.js';
import {getGizmo,hitGizmo,gizmoGesture} from '../dist/transform-gizmo.js';
import {sampleEditorPose} from '../dist/node-transform.js';
import {setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose} from '../dist/editor-interaction.js';

const app=await readFile(new URL('../dist/app.js',import.meta.url),'utf8');
function excerpt(from,to){const first=app.indexOf(from),last=app.indexOf(to,first);assert.ok(first>=0&&last>first,'Drag/save boundary changed: '+from);return app.slice(first,last);}
const source=[
  excerpt('const poseContext=','function hasAutomaticContact('),
  excerpt('function record(','async function downloadCurrentWorkspace('),
  excerpt('function commit(','async function undo('),
  excerpt('function isAnimationPreview()','function renderEditingContext('),
  excerpt('function requirePoseEdit(','function discardPosePreview('),
  excerpt('function selectNodes(','function boxSelection('),
  excerpt('function selectedLayerIds(','function orderSelectedLayers('),
  excerpt('function ensureAnimationContext(){','function seek('),
  excerpt('function writePoseKey(','function finishCut(')
].join('\n');
const EMPTY='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
function harness(options){
  const initial=newAsset('character','Save boundary fixture',120,120,EMPTY);
  const selected=addImageNode(initial,'root',{src:EMPTY,width:24,height:40,name:'Arm'},30,60).id;
  // Binding gestures target an actual bone with a rigid image attachment;
  // scene and attachment gestures target the ordinary Sprite2D image node.
  if(options.stage==='rig')initial.bones.find(n=>n.id===selected).kind='bone';
  const build=new Function('initial','options','selected','helpers',`
    const {samplePose,sampleEditorPose,getBoneWorld,validateProject,rebakeContacts,assertCanTransformNodes,transformSceneNodes,getNodeSetupTransform,getGizmo,hitGizmo,gizmoGesture,selectedBranchRoots,subtree,setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose,getSceneBindPose,isSpatialNode}=helpers;
    let project=initial,drag=null,trackDrag=null,workspaceBusy=null,recoveryIssue=null,saveTimer=null,pendingSaves=0,nextTimer=0,numericScrubber=null,numericTransaction=null;
    const state={stage:options.stage,inspectLayer:!!options.inspectLayer,autoKey:!!options.autoKey,animation:'idle',selected,time:.5,revision:0,dirty:false,savePending:false,playing:false,tool:options.tool||'move',zoom:1,panX:0,panY:0,cut:[]};
    const clone=structuredClone,num=n=>Math.round(n*100)/100,clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
    const posePreview=createPosePreview(),history=[],future=[],writes=[],messages=[],timers=new Map(),handlers={},writer={writable:true},projectController=null,motion=null;
    setNodeSelection(project,state,[selected],{primary:selected});
    const animation=()=>project.animations.find(a=>a.id===state.animation),bone=()=>project.bones.find(b=>b.id===state.selected),isLayered=()=>project.renderMode==='layers';
    const sceneHit=()=>({b:bone(),w:getBoneWorld(project,pose(),selected),tip:false,layer:project.layers.find(l=>l.bone===selected)}),screenPoint=(x,y)=>({x,y});
    const canvas={style:{},focus(){},setPointerCapture(){},addEventListener:(kind,fn)=>handlers[kind]=fn},window={addEventListener(){}};
    const setTimeout=(fn,delay)=>{const id=++nextTimer;timers.set(id,{fn,delay});return id;},clearTimeout=id=>timers.delete(id);
    const saveProject=async(value,metadata)=>{writes.push({project:clone(value),navigation:clone(metadata.navigation)});};
    const scenes={captureNavigation:()=>[]},timeline={clearKeys(){}},desk={reveal(){}};
    const refresh=()=>{},draw=()=>{},renderRight=()=>{},renderEditingContext=()=>{},updateTransport=()=>{},renderPoseControls=()=>{},renderSaveStatus=()=>{},syncWorkspaceAccess=()=>{},closeContextMenu=()=>{},sceneContextMenu=()=>{},finishCut=()=>{},boxSelection=()=>[];
    const hasAutomaticContact=()=>false,toast=(message,error)=>messages.push({message,error}),persistenceFailure=error=>{state.saveError=error.message;};
    ${source}
    const event=(kind,x=30,y=60)=>handlers[kind]({button:0,pointerId:1,clientX:x,clientY:y,preventDefault(){}});
    return {state,history,writes,messages,event,commit,autoSave,canEdit,get:()=>project,drag:()=>drag,preview:()=>posePreview.entries(poseContext()),
      pending:()=>({timers:timers.size,writes:pendingSaves}),
      flushNext:async()=>{const item=timers.entries().next().value;if(!item)throw Error('Expected a scheduled autosave');timers.delete(item[0]);return item[1].fn();}};
  `);
  return build(initial,options,selected,{samplePose,sampleEditorPose,getBoneWorld,validateProject,rebakeContacts,assertCanTransformNodes,transformSceneNodes,getNodeSetupTransform,getGizmo,hitGizmo,gizmoGesture,selectedBranchRoots,subtree,setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose,getSceneBindPose,isSpatialNode});
}

for(const [name,options,kind] of [
  ['asset-layer movement',{stage:'assets',inspectLayer:true},'layer'],
  ['scene-node placement',{stage:'assets'},'scene'],
  ['scene-node rotation',{stage:'assets',tool:'rotate'},'scene'],
  ['scene-node scale',{stage:'assets',tool:'scale'},'scene'],
  ['record-off animation movement',{stage:'animate',autoKey:false},'scene'],
  ['joint binding movement',{stage:'rig'},'bind'],
  ['automatic animation keying',{stage:'animate',autoKey:true},'pose']
]){
  test(`${name}: a due autosave cannot persist an in-progress drag and cancellation preserves earlier dirty work`,async()=>{
    const ui=harness(options);
    assert.equal(ui.commit('Earlier edit',doc=>{doc.name='Earlier unsaved edit';}),true);
    const before=structuredClone(ui.get()),revision=ui.state.revision;
    ui.event('pointerdown');ui.event('pointermove',48,74);
    assert.equal(ui.drag().kind,kind);assert.equal(ui.drag().changed,true);
    assert.notDeepEqual(ui.get(),before,'the real drag must have temporary in-memory changes');
    assert.equal(ui.canEdit(),true,'save deferral must not disable the gesture editing guard');
    assert.equal(await ui.flushNext(),false);
    assert.equal(ui.writes.length,0,'temporary drag data reached durable storage');
    assert.equal(ui.state.dirty,true);assert.equal(ui.state.savePending,false);assert.equal(ui.pending().writes,0);
    assert.ok(ui.pending().timers>0,'the existing dirty document needs a deferred save');
    ui.event('pointercancel');
    assert.deepEqual(ui.get(),before,'cancellation did not restore the pre-drag document');
    assert.equal(ui.state.dirty,true,'cancellation lost the earlier unsaved edit');
    assert.equal(ui.state.revision,revision);assert.equal(ui.history.length,1);assert.equal(ui.drag(),null);
    assert.equal(await ui.flushNext(),true);
    assert.equal(ui.writes.length,1);assert.deepEqual(ui.writes[0].project,before);
    assert.equal(ui.state.dirty,false);assert.equal(ui.pending().writes,0);
  });

  test(`${name}: releasing a drag records one edit and saves its committed result`,async()=>{
    const ui=harness(options);
    ui.commit('Earlier edit',doc=>{doc.name='Earlier unsaved edit';});
    const before=structuredClone(ui.get());
    ui.event('pointerdown');ui.event('pointermove',48,74);
    assert.equal(await ui.flushNext(),false);assert.equal(ui.writes.length,0);
    ui.event('pointerup',48,74);
    const committed=structuredClone(ui.get());
    assert.notDeepEqual(committed,before);assert.equal(ui.drag(),null);assert.equal(ui.history.length,2);
    assert.deepEqual(ui.history[1].project,before,'gesture undo must restore all earlier work');
    assert.equal(ui.state.revision,2);assert.equal(ui.state.dirty,true);
    assert.equal(ui.pending().timers,1,'release should replace the deferred timer with the recorded edit save');
    assert.equal(await ui.flushNext(),true);
    assert.equal(ui.writes.length,1);assert.deepEqual(ui.writes[0].project,committed);assert.equal(ui.state.dirty,false);
  });
}

test('record-off preview movement edits the base once, preserves existing keys and defers saving until release',async()=>{
  const ui=harness({stage:'animate',autoKey:false});
  ui.commit('Earlier edit',doc=>{
    doc.name='Committed before base movement';
    doc.animations[0].tracks[ui.state.selected]=[{time:0,x:10,rotation:12},{time:2,x:20,rotation:30}];
  });
  const before=structuredClone(ui.get());
  ui.event('pointerdown');assert.equal(ui.drag().kind,'preview-gesture');assert.equal(ui.state.stage,'animate');
  ui.event('pointermove',48,74);
  assert.equal(ui.drag().kind,'scene');assert.equal(ui.state.stage,'assets');assert.deepEqual(ui.preview(),{});
  assert.notDeepEqual(ui.get(),before);assert.deepEqual(ui.get().animations,before.animations);assert.equal(ui.history.length,1);
  assert.equal(await ui.flushNext(),false);assert.equal(ui.writes.length,0);
  ui.event('pointerup',48,74);assert.equal(ui.drag(),null);assert.equal(ui.history.length,2);assert.deepEqual(ui.history[1].project,before);
  assert.deepEqual(ui.get().animations,before.animations);assert.equal(ui.state.dirty,true);
  assert.equal(await ui.flushNext(),true);assert.equal(ui.writes.length,1);assert.deepEqual(ui.writes[0].project,ui.get());assert.equal(ui.state.dirty,false);
});

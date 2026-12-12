import test from 'node:test';
import {assertCanTransformNodes,transformSceneNodes} from '../dist/scene-authoring.js';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose} from '../dist/editor-interaction.js';
import {newAsset,addNode,selectedBranchRoots,subtree,isSpatialNode} from '../dist/asset-model.js';
import {applyEdit,samplePose,getBoneWorld,validateProject} from '../dist/engine.js';
import {rebakeContacts} from '../dist/kinematics.js';
import {getSceneBindPose} from '../dist/scene-model.js';

const EMPTY='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
function fixture(){
  const p=newAsset('character','Selection fixture',120,120,EMPTY);
  p.id='selection_fixture';
  addNode(p,'bone','root','胸腔','body',40,50);
  addNode(p,'bone','body','头部','head',40,20);
  addNode(p,'bone','body','左手','left',20,55);
  addNode(p,'bone','body','右手','right',65,55);
  p.animations[0].duration=2;
  return p;
}
const near=(a,b,tolerance=1e-8)=>assert.ok(Math.abs(a-b)<tolerance,`${a} differs from ${b}`);
const context=(project,patch={})=>({project,revision:1,animationId:'idle',time:.5,stage:'animate',...patch});

test('node selection supports toggle, visible-range extension and valid primary focus without changing the document',()=>{
  const p=fixture(),before=structuredClone(p),state={};
  const visible=['root','body','head','left','right'];
  setNodeSelection(p,state,['body','body','missing'],{primary:'missing'});
  assert.deepEqual(state.selectedIds,['body']);assert.equal(state.selected,'body');
  let selected=clickedSelection(state.selectedIds,'left',{toggle:true});
  assert.deepEqual(selected,['body','left']);
  selected=clickedSelection(selected,'body',{toggle:true});assert.deepEqual(selected,['left']);
  selected=clickedSelection(selected,'right',{range:true,anchor:'head',visible});assert.deepEqual(selected,['head','left','right']);
  selected=clickedSelection(['root'],'left',{toggle:true,range:true,anchor:'head',visible});assert.deepEqual(selected,['root','head','left']);
  assert.deepEqual(clickedSelection(['body'],'right',{range:true,anchor:'not-visible',visible}),['right']);
  setNodeSelection(p,state,selected,{primary:'head'});assert.equal(state.selected,'head');
  setNodeSelection(p,state,[],{});assert.equal(state.selected,null);assert.deepEqual(state.selectedIds,[]);
  assert.deepEqual(p,before,'selection leaked into editable data');
});

test('external single selections and source-document changes clear old multi-selection while same-document refreshes preserve it',()=>{
  const p=fixture(),state={};
  setNodeSelection(p,state,['left','right'],{primary:'left'});
  assert.deepEqual(syncNodeSelection(structuredClone(p),state),['left','right']);
  state.selected='head';assert.deepEqual(syncNodeSelection(p,state),['head']);
  setNodeSelection(p,state,['left','right'],{primary:'left'});
  assert.deepEqual(syncNodeSelection({...p,editorSceneResource:'another_source'},state),['left']);
  setNodeSelection(p,state,['left','right'],{primary:'left'});
  const removed=structuredClone(p);removed.bones=removed.bones.filter(n=>n.id!=='right');
  assert.deepEqual(syncNodeSelection(removed,state),['left']);
  state.selected='missing';assert.deepEqual(syncNodeSelection(removed,state),[]);assert.equal(state.selected,null);
});

test('world drag deltas become correct local offsets under rotated and non-uniformly scaled ancestors',()=>{
  const p=fixture(),pose={root:{rotation:-17,x:13,y:-4,sx:1.2,sy:.8},body:{rotation:61,sx:2.3,sy:.55,x:-7,y:9},left:{x:3,y:4}};
  const original=getBoneWorld(p,pose,'left'),desired={x:23.5,y:-14.25};
  const delta=localPoseDelta(p,pose,'left',desired.x,desired.y);
  const changed={...pose,left:{...pose.left,x:pose.left.x+delta.x,y:pose.left.y+delta.y}};
  const moved=getBoneWorld(p,changed,'left');near(moved.x-original.x,desired.x);near(moved.y-original.y,desired.y);
  assert.deepEqual(localPoseDelta(p,pose,'root',2,7),{x:2,y:7});
  assert.throws(()=>localPoseDelta(p,{body:{sx:0,sy:1}},'left',4,5),/缩放/);
});

test('unrecorded posing isolates input data and snapshots, and can be discarded or restored without writing the project',()=>{
  const p=fixture(),before=structuredClone(p),draft=createPosePreview(),at=context(p);
  const values={x:3,y:4,rotation:12,sx:1,sy:1,opacity:1},base=samplePose(p,'idle',.5);
  draft.update(at,'left',values);values.x=999;
  const frame=draft.apply(at,base);assert.equal(frame.left.x,3);assert.equal(base.left.x,0);
  frame.left.x=400;assert.equal(draft.entries(at).left.x,3,'view mutated the pending buffer');
  const snapshot=draft.capture();draft.update(at,'left',{rotation:30});assert.equal(draft.entries(at).left.rotation,30);
  draft.restore(snapshot);assert.equal(draft.entries(at).left.rotation,12);
  assert.deepEqual(p,before);assert.equal(draft.clear(),true);assert.equal(draft.clear(),false);assert.deepEqual(draft.entries(at),{});
});

test('pose previews do not leak across time, revisions, clip changes, source identity, or non-animation modes',()=>{
  const p=fixture(),draft=createPosePreview(),at=context(p);draft.update(at,'left',{x:10});
  for(const patch of [{time:.7},{revision:2},{animationId:'hit'},{stage:'states'},{stage:'rig'},{project:structuredClone(p)}]){
    const next={...at,...patch},base={left:{x:0}};
    assert.deepEqual(draft.entries(next),{});assert.equal(!!draft.has(next),false);assert.equal(draft.apply(next,base),base);
  }
  const later={...at,time:.7};draft.update(later,'right',{y:8});
  assert.deepEqual(draft.entries(at),{});assert.deepEqual(draft.entries(later),{right:{y:8}});
});

test('pose previews reject locked nodes, inherited nodes, missing nodes and all non-animation modes before changing a pending pose',()=>{
  const p=fixture(),draft=createPosePreview(),at=context(p);p.bones.find(n=>n.id==='head').locked=true;p.bones.find(n=>n.id==='right').instanceOwner='source';
  draft.update(at,'left',{x:4});const original=draft.entries(at);
  for(const id of ['head','right','missing'])assert.throws(()=>draft.update(at,id,{x:8}),/锁定|引用/);
  for(const stage of ['assets','rig','states']){assert.equal(canEditPose(stage),false);assert.throws(()=>draft.update({...at,stage},'left',{x:8}),/动画/);}
  assert.equal(canEditPose('animate'),true);assert.deepEqual(draft.entries(at),original);
});

const app=await readFile(new URL('../dist/app.js',import.meta.url),'utf8');
function excerpt(from,to){const start=app.indexOf(from),end=app.indexOf(to,start);assert.ok(start>=0&&end>start,'App observation boundary changed: '+from);return app.slice(start,end);}

// Install only the real canvas/key handlers and their actual pose-write helpers.
// Rendering, hit testing and persistence are observation boundaries; no copied
// preview, selection or edit implementation is substituted for production code.
function canvasHarness({stage='animate',autoKey=false,selected=['left'],hit='left'}={}){
  const source=[
    excerpt('const poseContext=','function hasAutomaticContact('),
    excerpt('function editCommands(','const ai='),
    excerpt('function requirePoseEdit(','function renderPoseControls('),
    excerpt('function setKey(','function applyBatchTransform('),
    excerpt('function selectNodes(','function boxSelection('),
    excerpt('function selectedLayerIds(','function orderSelectedLayers('),
    excerpt('function setTool(',"canvas.addEventListener('pointerdown'"),
    excerpt("canvas.addEventListener('pointerdown'",'function finishCut('),
    excerpt("document.addEventListener('keydown',e=>{", "$('canvasWrap').addEventListener('dragover'")
  ].join('\n');
  const build=new Function('initial','options','helpers',`
    const {setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose,applyEdit,samplePose,getBoneWorld,validateProject,assertCanTransformNodes,transformSceneNodes,rebakeContacts,selectedBranchRoots,subtree,getSceneBindPose,isSpatialNode}=helpers;
    let project=initial,drag=null,writable=true,hitId=options.hit,trackDrag=null;
    const state={stage:options.stage,autoKey:options.autoKey,time:.5,revision:0,animation:'idle',tool:'select',tree:'bones',right:'properties',zoom:1,panX:0,panY:0,cut:[],selected:null,selectedIds:[],playing:false};
    setNodeSelection(project,state,options.selected,{primary:options.selected.at(-1)});
    const posePreview=createPosePreview(),clone=structuredClone,num=n=>Math.round(n*100)/100,clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
    const handlers={},history=[],messages=[],propertyTicks=[],elements=new Map();let keyHandler;
    const element=id=>{if(!elements.has(id))elements.set(id,{firstElementChild:null,classList:{remove(){}},querySelector(){return null;},querySelectorAll(){return[];}});return elements.get(id);};
    const $=element,canvas={tagName:'CANVAS',focus(){},setPointerCapture(){},closest(){return null;},addEventListener:(type,handler)=>handlers[type]=handler};
    const document={addEventListener:(type,handler)=>{if(type==='keydown')keyHandler=handler;}};
    const window={addEventListener(){}},writer={writable:true},workspaceBusy=null,recoveryIssue=null,projectController=null;
    const animation=()=>project.animations.find(a=>a.id===state.animation),bone=()=>project.bones.find(b=>b.id===state.selected),isLayered=()=>project.renderMode==='layers';
    const screenPoint=(x,y)=>({x,y}),sceneHit=()=>hitId?{b:project.bones.find(b=>b.id===hitId),w:getBoneWorld(project,pose(),hitId),tip:false}:null;
    const canEdit=()=>writable,hasAutomaticContact=()=>false,closeContextMenu=()=>{},isContextMenuOpen=()=>false;
    const refresh=()=>{},draw=()=>{},renderRight=()=>{},renderPoseControls=()=>{},renderSaveStatus=()=>{},updateTransport=()=>{};
    const timeline={clearKeys(){},position(){},shortcut(){return false;},step(){return 1/24;}};
    const propertyDesk={tick(){propertyTicks.push({time:state.time,animation:state.animation});}};
    const desk={reveal(){},duplicateSelected(){},removeSelected(){},details(){}};
    const toast=(message,error)=>messages.push({message,error});
    const record=(label,before)=>{history.push({label,before});state.revision++;state.dirty=true;};
    const sceneContextMenu=()=>{},finishCut=()=>{},boxSelection=()=>[],togglePlay=()=>{},frameSelection=()=>{},fit=()=>{},undo=()=>{},closeDialog=()=>{};
    ${source}
    const event=(type,x=20,y=55,extra={})=>handlers[type]({button:0,pointerId:1,clientX:x,clientY:y,preventDefault(){},...extra});
    return {state,history,messages,propertyTicks,event,get:()=>project,preview:()=>posePreview.entries(poseContext()),frame:pose,
      drag:()=>drag,select:ids=>selectNodes(ids,{primary:ids.at(-1)}),setStage,setTool,seek,editPose,setKey,
      writable:value=>writable=value,hit:id=>hitId=id,
      press:(key,extra={})=>keyHandler({key,code:key,target:canvas,preventDefault(){},...extra})};
  `);
  return build(fixture(),{stage,autoKey,selected,hit},{setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose,applyEdit,samplePose,getBoneWorld,validateProject,assertCanTransformNodes,transformSceneNodes,rebakeContacts,selectedBranchRoots,subtree,getSceneBindPose,isSpatialNode});
}

test('appearance inspection preserves default editing context and its canvas drag changes setup without animation keys',()=>{
  const ui=canvasHarness({stage:'assets',selected:['body']}),before=structuredClone(ui.get());
  ui.setStage('states');assert.equal(ui.state.stage,'assets');assert.equal(ui.state.right,'appearance');
  const initial=getBoneWorld(ui.get(),ui.frame(),'left');
  ui.event('pointerdown');assert.equal(ui.state.selected,'left');assert.equal(ui.drag()?.kind,'scene');
  ui.event('pointermove',50,75);ui.event('pointerup',50,75);
  const moved=getBoneWorld(ui.get(),ui.frame(),'left');near(moved.x-initial.x,30);near(moved.y-initial.y,20);
  assert.equal(ui.state.stage,'assets');assert.notDeepEqual(ui.get(),before);
  assert.deepEqual(ui.get().animations,before.animations);assert.deepEqual(ui.preview(),{});assert.equal(ui.history.length,1);
});

test('the real preview command enters animation posing and records only after the explicit K command',()=>{
  const ui=canvasHarness({stage:'assets'}),before=structuredClone(ui.get());
  ui.setStage('preview');assert.equal(ui.state.stage,'animate');
  ui.event('pointerdown');ui.event('pointermove',40,70);ui.event('pointerup',40,70);
  assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);assert.equal(ui.preview().left.x,20);
  ui.press('k');assert.equal(ui.history.length,1);assert.deepEqual(ui.preview(),{});
  const key=ui.get().animations[0].tracks.left.find(value=>value.time===ui.state.time);
  assert.equal(key.x,20);assert.equal(key.y,15);
});

test('actual unrecorded drag changes only preview until the real K command writes a key at the captured time',()=>{
  const ui=canvasHarness(),before=structuredClone(ui.get());
  ui.event('pointerdown');ui.event('pointermove',40,70);ui.event('pointerup',40,70);
  assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);assert.equal(ui.state.revision,0);
  assert.equal(ui.preview().left.x,20);assert.equal(ui.preview().left.y,15);
  ui.press('k');
  assert.equal(ui.history.length,1);assert.deepEqual(ui.preview(),{});
  const key=ui.get().animations[0].tracks.left.find(k=>k.time===.5);
  assert.equal(key.x,20);assert.equal(key.y,15);assert.deepEqual(ui.history[0].before,before);
});

test('move, rotate, scale and pan tools preserve an unrecorded pose until K records all channels',()=>{
  const ui=canvasHarness(),before=structuredClone(ui.get());
  ui.editPose({x:17,y:-6});
  for(const tool of ['rotate','pan','scale','select','select']){
    ui.setTool(tool);assert.equal(ui.preview().left.x,17);assert.equal(ui.preview().left.y,-6);
    assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
  }
  ui.editPose({rotation:27,sx:1.2,sy:.8});ui.press('k');
  const key=ui.get().animations[0].tracks.left.find(k=>k.time===.5);
  assert.equal(key.x,17);assert.equal(key.y,-6);assert.equal(key.rotation,27);assert.equal(key.sx,1.2);assert.equal(key.sy,.8);
  assert.equal(ui.history.length,1);assert.deepEqual(ui.preview(),{});
});

test('animation dragging compensates the node initial rotation and nonuniform scale',()=>{
  const ui=canvasHarness();
  ui.get().bones.find(n=>n.id==='left').setupTransform={x:5,y:8,rotation:90,sx:2,sy:.5};
  const initial=getBoneWorld(ui.get(),ui.frame(),'left');
  ui.event('pointerdown');ui.event('pointermove',40,70);ui.event('pointerup');
  const moved=getBoneWorld(ui.get(),ui.frame(),'left');
  assert.ok(Math.abs(moved.x-initial.x-20)<1e-7);assert.ok(Math.abs(moved.y-initial.y-15)<1e-7);
  assert.equal(ui.history.length,0);ui.press('k');assert.equal(ui.history.length,1);
});

test('actual auto-key drag records once on release and cancellation restores the pre-drag document',()=>{
  const ui=canvasHarness({autoKey:true}),before=structuredClone(ui.get());
  ui.event('pointerdown');ui.event('pointermove',40,70);assert.notDeepEqual(ui.get(),before);assert.equal(ui.history.length,0);
  ui.event('pointercancel');assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
  ui.event('pointerdown');ui.event('pointermove',45,65);ui.event('pointerup',45,65);
  assert.equal(ui.history.length,1);assert.equal(ui.get().animations[0].tracks.left[0].time,.5);assert.equal(ui.get().animations[0].tracks.left[0].x,25);
});

test('actual property edits and seeks discard unrecorded poses without creating history or resurrecting an old-time draft',()=>{
  const ui=canvasHarness(),before=structuredClone(ui.get());
  ui.editPose({rotation:18});assert.equal(ui.preview().left.rotation,18);assert.deepEqual(ui.get(),before);
  ui.seek(.8);assert.deepEqual(ui.preview(),{});ui.seek(.5);assert.deepEqual(ui.preview(),{});
  assert.deepEqual(ui.propertyTicks,[{time:.8,animation:'idle'},{time:.5,animation:'idle'}],'property preview observes each committed seek time');
  ui.editPose({x:12});ui.setStage('assets');assert.deepEqual(ui.preview(),{});ui.setStage('animate');assert.deepEqual(ui.preview(),{});
  assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
});

test('opening appearance properties preserves the editing context and pending pose without creating history',()=>{
  const ui=canvasHarness(),before=structuredClone(ui.get());ui.editPose({x:12});
  const pending=structuredClone(ui.preview()),time=ui.state.time;
  ui.setStage('states');
  assert.equal(ui.state.stage,'animate');assert.equal(ui.state.right,'appearance');assert.equal(ui.state.time,time);
  assert.deepEqual(ui.preview(),pending);assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
});

test('actual drag cancellation preserves earlier pending changes, and locked or read-only objects remain unwritable',()=>{
  const ui=canvasHarness(),before=structuredClone(ui.get());
  ui.editPose({rotation:13});const pending=structuredClone(ui.preview());
  ui.event('pointerdown');ui.event('pointermove',50,75);ui.event('pointercancel');assert.deepEqual(ui.preview(),pending);assert.deepEqual(ui.get(),before);
  ui.get().bones.find(n=>n.id==='left').locked=true;
  ui.event('pointerdown');assert.equal(ui.drag(),null);assert.equal(ui.setKey(),false);assert.equal(ui.history.length,0);
  ui.get().bones.find(n=>n.id==='left').locked=false;ui.writable(false);
  ui.event('pointerdown');assert.equal(ui.drag(),null);assert.equal(ui.setKey(),false);assert.equal(ui.history.length,0);
});

test('actual multi-node movement does not double-transform a child selected together with its ancestor',()=>{
  const ui=canvasHarness({selected:['body','left'],hit:'body'});
  const initial=ui.frame(),before=getBoneWorld(ui.get(),initial,'left');
  ui.event('pointerdown',40,50);ui.event('pointermove',55,59);ui.event('pointerup',55,59);
  assert.deepEqual(Object.keys(ui.preview()),['body']);
  const after=getBoneWorld(ui.get(),ui.frame(),'left');near(after.x-before.x,15);near(after.y-before.y,9);
  ui.press('k');assert.equal(ui.history.length,1);
  const final=getBoneWorld(ui.get(),ui.frame(),'left');near(final.x-before.x,15);near(final.y-before.y,9);
});

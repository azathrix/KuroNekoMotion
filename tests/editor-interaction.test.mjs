import test from 'node:test';
import {assertCanTransformNodes,transformSceneNodes,getNodeSetupTransform} from '../dist/scene-authoring.js';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose} from '../dist/editor-interaction.js';
import {newAsset,addNode,selectedBranchRoots,subtree,isSpatialNode} from '../dist/asset-model.js';
import {applyEdit,samplePose,getBoneWorld,validateProject} from '../dist/engine.js';
import {rebakeContacts} from '../dist/kinematics.js';
import {getSceneBindPose} from '../dist/scene-model.js';
import {getGizmo,hitGizmo,gizmoGesture} from '../dist/transform-gizmo.js';
import {getNodeLocalTransform,sampleEditorPose} from '../dist/node-transform.js';
import {playbackStart} from '../dist/playback.js';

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
function canvasHarness({stage='assets',autoKey=false,selected=['left'],hit='left',tool='move'}={}){
  const source=[
    excerpt('const poseContext=','function hasAutomaticContact('),
    excerpt('function editCommands(','const ai='),
    excerpt('function isAnimationPreview(','function renderEditingContext('),
    excerpt('function requirePoseEdit(','function renderPoseControls('),
    excerpt('function setKey(','function applyBatchTransform('),
    excerpt('function selectNodes(','function boxSelection('),
    excerpt('function selectedLayerIds(','function orderSelectedLayers('),
    excerpt('function setTool(',"canvas.addEventListener('pointerdown'"),
    excerpt("canvas.addEventListener('pointerdown'",'function finishCut('),
    excerpt('function togglePlay(',"$('playBtn').onclick="),
    excerpt("document.addEventListener('keydown',e=>{", "$('canvasWrap').addEventListener('dragover'")
  ].join('\n');
  const build=new Function('initial','options','helpers',`
    const {setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose,applyEdit,samplePose,getBoneWorld,validateProject,assertCanTransformNodes,transformSceneNodes,getNodeSetupTransform,rebakeContacts,selectedBranchRoots,subtree,getSceneBindPose,isSpatialNode,getGizmo,hitGizmo,gizmoGesture,getNodeLocalTransform,sampleEditorPose,playbackStart}=helpers;
    let project=initial,drag=null,writable=true,hitId=options.hit,trackDrag=null;
    const state={stage:options.stage,autoKey:options.autoKey,time:.5,revision:0,animation:'idle',tool:options.tool,tree:'bones',right:'properties',zoom:1,panX:0,panY:0,cut:[],selected:null,selectedIds:[],playing:false};
    setNodeSelection(project,state,options.selected,{primary:options.selected.at(-1)});
    const posePreview=createPosePreview(),clone=structuredClone,num=n=>Math.round(n*100)/100,clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
    const handlers={},history=[],messages=[],propertyTicks=[],elements=new Map();let keyHandler;
    const element=id=>{if(!elements.has(id))elements.set(id,{firstElementChild:null,classList:{remove(){}},querySelector(){return null;},querySelectorAll(){return[];}});return elements.get(id);};
    const $=element,canvas={tagName:'CANVAS',style:{},focus(){},setPointerCapture(){},closest(){return null;},addEventListener:(type,handler)=>handlers[type]=handler};
    const document={activeElement:null,addEventListener:(type,handler)=>{if(type==='keydown')keyHandler=handler;}};
    const window={addEventListener(){}},writer={writable:true},workspaceBusy=null,recoveryIssue=null,projectController=null,numericScrubber=null,motion=null,imageDesk={tick(){}};
    const animation=()=>project.animations.find(a=>a.id===state.animation),bone=()=>project.bones.find(b=>b.id===state.selected),isLayered=()=>project.renderMode==='layers';
    const screenPoint=(x,y)=>({x,y}),sceneHit=(p,{deep=false}={})=>{
      const gizmo=activeGizmo(),handle=!deep&&hitGizmo(gizmo,p);
      if(handle){const effective=transformSelection(project,state.selectedIds,state.selected);return{b:project.bones.find(b=>b.id===effective.primary),w:getBoneWorld(project,pose(),effective.primary),gizmo,handle,tip:false};}
      return hitId?{b:project.bones.find(b=>b.id===hitId),w:getBoneWorld(project,pose(),hitId),tip:false}:null;
    };
    const canEdit=()=>writable,hasAutomaticContact=()=>false,closeContextMenu=()=>{},isContextMenuOpen=()=>false;
    const refresh=()=>{},draw=()=>{},renderRight=()=>{},renderEditingContext=()=>{},renderPoseControls=()=>{},renderSaveStatus=()=>{},updateTransport=()=>{};
    const timeline={clearKeys(){},position(){},shortcut(){return false;},step(){return 1/24;},playRange(){return null;}};
    const propertyDesk={tick(){propertyTicks.push({time:state.time,animation:state.animation});}};
    const desk={reveal(){},duplicateSelected(){},removeSelected(){},details(){}};
    const toast=(message,error)=>messages.push({message,error});
    const record=(label,before)=>{posePreview.clear();history.push({label,before});state.revision++;state.dirty=true;};
    const sceneContextMenu=()=>{},finishCut=()=>{},boxSelection=()=>[],frameSelection=()=>{},fit=()=>{},undo=()=>{},closeDialog=()=>{};
    ${source}
    const event=(type,x=20,y=55,extra={})=>handlers[type]({button:0,pointerId:1,clientX:x,clientY:y,preventDefault(){},...extra});
    return {state,history,messages,propertyTicks,event,get:()=>project,preview:()=>posePreview.entries(poseContext()),frame:pose,
      drag:()=>drag,select:ids=>selectNodes(ids,{primary:ids.at(-1)}),setStage,setTool,seek,editPose,setKey,
      writable:value=>writable=value,hit:id=>hitId=id,
      press:(key,extra={})=>keyHandler({key,code:key===' '?'Space':key,target:canvas,preventDefault(){},...extra})};
  `);
  return build(fixture(),{stage,autoKey,selected,hit,tool},{setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose,applyEdit,samplePose,getBoneWorld,validateProject,assertCanTransformNodes,transformSceneNodes,getNodeSetupTransform,rebakeContacts,selectedBranchRoots,subtree,getSceneBindPose,isSpatialNode,getGizmo,hitGizmo,gizmoGesture,getNodeLocalTransform,sampleEditorPose,playbackStart});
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

test('the real preview command and ruler seeks only sample animation without changing base values or adding keys',()=>{
  const ui=canvasHarness(),before=structuredClone(ui.get());
  ui.setStage('preview');assert.equal(ui.state.stage,'preview');
  ui.seek(.8);assert.equal(ui.state.stage,'preview');near(ui.state.time,.8);
  assert.deepEqual(ui.frame(),samplePose(ui.get(),'idle',.8));
  ui.event('pointerdown');assert.equal(ui.drag()?.kind,'preview-gesture');ui.event('pointerup');
  assert.equal(ui.state.stage,'preview','a selection click must not exit animation preview');
  assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);assert.deepEqual(ui.preview(),{});
});

test('ordinary movement exits preview and edits the base transform once without writing animation keys',()=>{
  const ui=canvasHarness({stage:'preview'});
  ui.get().animations[0].tracks.left=[{time:0,x:45,y:20,rotation:0},{time:2,x:45,y:20,rotation:0}];
  const before=structuredClone(ui.get()),base=getBoneWorld(before,getSceneBindPose(before),'left'),visible=getBoneWorld(before,ui.frame(),'left');
  ui.event('pointerdown',visible.x,visible.y);assert.equal(ui.drag()?.kind,'preview-gesture');
  ui.event('pointermove',visible.x+20,visible.y+15);assert.equal(ui.state.stage,'assets');assert.equal(ui.drag()?.kind,'scene');
  assert.equal(ui.history.length,0,'a gesture is provisional until pointer-up');
  ui.event('pointerup',visible.x+20,visible.y+15);
  const moved=getBoneWorld(ui.get(),ui.frame(),'left');near(moved.x-base.x,20);near(moved.y-base.y,15);
  assert.equal(ui.history.length,1);assert.deepEqual(ui.history[0].before,before);
  assert.deepEqual(ui.get().animations,before.animations);assert.deepEqual(ui.preview(),{});
});

test('Q selects without moving; W E R select real transform tools and never steal an input keystroke',()=>{
  const ui=canvasHarness(),before=structuredClone(ui.get());
  ui.press('q');assert.equal(ui.state.tool,'select');
  ui.event('pointerdown');ui.event('pointermove',50,75);ui.event('pointerup');
  assert.equal(ui.drag(),null);assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
  for(const [key,tool] of [['w','move'],['e','rotate'],['r','scale']]){ui.press(key);assert.equal(ui.state.tool,tool);}
  ui.press('w',{target:{tagName:'INPUT'}});assert.equal(ui.state.tool,'scale');
  ui.press('e',{target:{tagName:'TEXTAREA'}});assert.equal(ui.state.tool,'scale');
  assert.deepEqual(ui.get(),before);
});

test('Space previews and pauses without enabling recording or changing the document',()=>{
  const ui=canvasHarness(),before=structuredClone(ui.get());
  ui.press(' ');assert.equal(ui.state.stage,'preview');assert.equal(ui.state.playing,true);assert.equal(ui.state.autoKey,false);
  ui.press(' ',{repeat:true});assert.equal(ui.state.playing,true,'holding Space must not repeatedly toggle playback');
  ui.press(' ');assert.equal(ui.state.playing,false);assert.equal(ui.state.autoKey,false);
  assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
  const recording=canvasHarness({stage:'animate',autoKey:true});
  recording.press(' ');assert.equal(recording.state.stage,'animate');assert.equal(recording.state.autoKey,true);
  recording.press(' ');assert.equal(recording.state.playing,false);assert.equal(recording.state.autoKey,true);
});

test('animation movement compensates setup rotation and nonuniform scale while recording only the animation',()=>{
  const ui=canvasHarness({stage:'animate',autoKey:true});
  ui.get().bones.find(n=>n.id==='left').setupTransform={x:5,y:8,rotation:90,sx:2,sy:.5};
  const before=structuredClone(ui.get()),initial=getBoneWorld(ui.get(),ui.frame(),'left');
  ui.event('pointerdown',initial.x,initial.y);ui.event('pointermove',initial.x+20,initial.y+15);ui.event('pointerup');
  const moved=getBoneWorld(ui.get(),ui.frame(),'left');near(moved.x-initial.x,20);near(moved.y-initial.y,15);
  assert.equal(ui.history.length,1);assert.deepEqual(ui.get().bones,before.bones);assert.notDeepEqual(ui.get().animations,before.animations);
});

test('recording drag creates one undo entry on release and Escape restores the complete pre-drag document',()=>{
  const ui=canvasHarness({stage:'animate',autoKey:true}),before=structuredClone(ui.get());
  ui.event('pointerdown');ui.event('pointermove',40,70);assert.notDeepEqual(ui.get(),before);assert.equal(ui.history.length,0);
  ui.press('Escape');assert.equal(ui.drag(),null);assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
  ui.event('pointerdown');ui.event('pointermove',35,62);ui.event('pointermove',45,65);ui.event('pointerup',45,65);
  assert.equal(ui.history.length,1);assert.deepEqual(ui.history[0].before,before);
  const key=ui.get().animations[0].tracks.left.find(k=>k.time===.5);assert.equal(key.x,25);assert.equal(key.y,10);
  assert.deepEqual(ui.preview(),{});
});

test('the same X handle moves a Node2D root and a Node2D child under rotated, nonuniform parents',()=>{
  for(const id of ['root','same_type']){
    const ui=canvasHarness({selected:['root'],hit:'root'});
    Object.assign(ui.get().bones.find(n=>n.id==='root'),{kind:'group',x:0,y:0,tipX:0,tipY:10});
    addNode(ui.get(),'group','root','Child Node2D','same_type',20,30);
    if(id==='same_type')ui.get().bones.find(n=>n.id==='root').setupTransform={x:0,y:0,rotation:90,sx:2,sy:.5};
    ui.select([id]);ui.hit(id);
    const before=getBoneWorld(ui.get(),ui.frame(),id),animations=structuredClone(ui.get().animations);
    ui.event('pointerdown',before.x+32,before.y);assert.equal(ui.drag()?.handle,'x');
    ui.event('pointermove',before.x+57,before.y+31);ui.event('pointerup');
    const after=getBoneWorld(ui.get(),ui.frame(),id);near(after.x-before.x,25);near(after.y-before.y,0);
    assert.equal(ui.history.length,1);assert.deepEqual(ui.get().animations,animations);
  }
});

test('rotation works from the ring and from selected artwork beyond it, preserving the pivot',()=>{
  for(const radius of [48,85]){
    const ui=canvasHarness({tool:'rotate'}),before=getBoneWorld(ui.get(),ui.frame(),'left');
    ui.event('pointerdown',before.x+radius,before.y);assert.equal(ui.drag()?.handle,'rotate');
    ui.event('pointermove',before.x,before.y+radius);ui.event('pointerup');
    const after=getBoneWorld(ui.get(),ui.frame(),'left');near(after.x,before.x);near(after.y,before.y);
    near(ui.get().bones.find(n=>n.id==='left').setupTransform.rotation,90);assert.equal(ui.history.length,1);
  }
});

test('the uniform scale handle stays proportional at both final-scale bounds without cancelling the drag',()=>{
  for(const [distance,factor] of [[1000,50],[-1000,.002]]){
    const ui=canvasHarness({tool:'scale'}),node=ui.get().bones.find(n=>n.id==='left');
    node.setupTransform={x:0,y:0,rotation:0,sx:2,sy:.5};
    const before=getBoneWorld(ui.get(),ui.frame(),'left');
    ui.event('pointerdown',before.x,before.y);assert.equal(ui.drag()?.handle,'xy');
    ui.event('pointermove',before.x+distance,before.y-distance);assert.ok(ui.drag(),'reaching a limit must keep the live gesture');
    ui.event('pointerup');
    const setup=ui.get().bones.find(n=>n.id==='left').setupTransform;
    near(setup.sx,2*factor);near(setup.sy,.5*factor);near(setup.sx/setup.sy,4);
    assert.equal(ui.history.length,1);assert.deepEqual(ui.messages,[]);
  }
});

test('ruler seeking and tool changes do not author a transform or dirty the scene',()=>{
  const ui=canvasHarness(),before=structuredClone(ui.get());
  ui.seek(.8);ui.seek(.5);ui.setTool('rotate');ui.setTool('scale');ui.setTool('move');
  assert.equal(ui.state.stage,'preview');assert.equal(ui.state.autoKey,false);
  assert.deepEqual(ui.propertyTicks.at(-1),{time:.5,animation:'idle'});
  ui.setStage('assets');assert.deepEqual(ui.preview(),{});assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
});

test('appearance inspection preserves the normal edit context and frame without turning on recording',()=>{
  const ui=canvasHarness({stage:'preview'}),before=structuredClone(ui.get()),time=ui.state.time;
  ui.setStage('states');assert.equal(ui.state.stage,'preview');assert.equal(ui.state.right,'appearance');assert.equal(ui.state.time,time);
  assert.equal(ui.state.autoKey,false);assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
});

test('cancelled base drags, locked objects and a read-only document keep data and undo unchanged',()=>{
  const ui=canvasHarness(),before=structuredClone(ui.get());
  ui.event('pointerdown');ui.event('pointermove',50,75);ui.event('pointercancel');
  assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
  ui.get().bones.find(n=>n.id==='left').locked=true;
  ui.event('pointerdown');assert.equal(ui.drag(),null);assert.equal(ui.history.length,0);
  ui.get().bones.find(n=>n.id==='left').locked=false;ui.writable(false);
  ui.event('pointerdown');assert.equal(ui.drag(),null);assert.equal(ui.history.length,0);
});

test('actual multi-node movement transforms a selected parent and its selected child exactly once',()=>{
  for(const recording of [false,true]){
    const ui=canvasHarness({stage:recording?'animate':'assets',autoKey:recording,selected:['body','left'],hit:'body'});
    const initial=ui.frame(),before=getBoneWorld(ui.get(),initial,'left'),animations=structuredClone(ui.get().animations);
    ui.event('pointerdown',40,50);assert.deepEqual(ui.drag()?.ids,['body']);
    ui.event('pointermove',55,59);ui.event('pointerup',55,59);
    const after=getBoneWorld(ui.get(),ui.frame(),'left');near(after.x-before.x,15);near(after.y-before.y,9);
    assert.equal(ui.history.length,1);assert.deepEqual(ui.preview(),{});
    if(recording)assert.deepEqual(Object.keys(ui.get().animations[0].tracks),['body']);
    else assert.deepEqual(ui.get().animations,animations);
  }
});

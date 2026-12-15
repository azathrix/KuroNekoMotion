import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {newAsset,addNode,selectedBranchRoots,subtree,isSpatialNode} from '../dist/asset-model.js';
import {assertCanTransformNodes,transformSceneNodes,getNodeSetupTransform} from '../dist/scene-authoring.js';
import {getSceneBindPose} from '../dist/scene-model.js';
import {hasLockedTiming} from '../dist/scene-guards.js';
import {setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose} from '../dist/editor-interaction.js';
import {samplePose,applyEdit,getBoneWorld,getLayerVertices,validateProject} from '../dist/engine.js';
import {makeSkin} from '../dist/skin-weights.js';
import {rebakeContacts} from '../dist/kinematics.js';
import {playbackStart} from '../dist/playback.js';
import {getGizmo,hitGizmo,gizmoGesture} from '../dist/transform-gizmo.js';
import {getNodeLocalTransform,sampleEditorPose} from '../dist/node-transform.js';

const app=await readFile(new URL('../dist/app.js',import.meta.url),'utf8');
const EMPTY='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
function excerpt(from,to){
  const start=app.indexOf(from),end=app.indexOf(to,start);
  assert.ok(start>=0&&end>start,'App observation boundary changed: '+from);
  return app.slice(start,end);
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} differs from ${b}`);

function fixture(){
  const p=newAsset('scene','Workspace scene',120,120,EMPTY,{rootKind:'group'});p.id='scene-workspace';p.textures.normal={src:EMPTY,width:1,height:1};p.appearances.normal.texture='normal';
  addNode(p,'group','root','Branch','branch',30,40);
  addNode(p,'bone','branch','Joint','joint',40,45);
  addNode(p,'anchor','joint','Tip','tip',45,60);
  addNode(p,'sprite','root','Other image','other',90,80);
  for(const [id,bone,x,y,width,height] of [['cloth','branch',10,20,35,60],['ornament','branch',35,20,20,20],['other','other',70,65,20,25]])
    p.layers.push({id,name:id,bone,z:p.layers.length,texture:'normal',x,y,width,height,rotation:0,opacity:1,visible:true,rect:{x:0,y:0,width:1,height:1}});
  const cloth=p.layers.find(l=>l.id==='cloth');cloth.skin=makeSkin(cloth,2,3);
  cloth.skin.weights=cloth.skin.weights.map(()=>[{bone:'joint',weight:.6},{bone:'root',weight:.4}]);
  p.animations[0].duration=2;p.animations[0].loop=false;
  p.animations[0].tracks={branch:[{time:0,x:0,y:0,rotation:0},{time:1,x:15,y:-8,rotation:12},{time:2,x:0,y:0,rotation:0}],joint:[{time:0,rotation:0},{time:1,rotation:18}]};
  p.animations[0].events=[{time:1,name:'hit'}];
  p.animations.push({id:'attack',name:'Attack',duration:1,loop:false,tracks:{joint:[{time:0,rotation:0},{time:1,rotation:40}]},events:[]});
  p.appearances.damage={name:'Damaged',texture:'normal'};
  assert.deepEqual(validateProject(p),[]);return p;
}

// Run the installed app handlers and helpers themselves. Canvas hit-testing,
// drawing and persistence are observation boundaries; transforms, selection,
// mode transitions, validation, commits and pose permissions use production code.
function harness({stage='assets',selected=['branch'],autoKey=false}={}){
  const source=[
    excerpt('const poseContext=','function hasAutomaticContact('),
    excerpt('function commit(','async function autoSave('),
    excerpt('function editCommands(','const ai='),
    excerpt('function renderTree(','function renderEditingContext('),
    excerpt('function exitImageAttachment(','function renderSceneNodeProperties('),
    excerpt('function field(','function bindNumeric('),
    excerpt('function requirePoseEdit(','function renderPoseControls('),
    excerpt('function setKey(','function applyBatchTransform('),
    excerpt('function selectNodes(','function boxSelection('),
    excerpt('function selectedLayerIds(','function orderSelectedLayers('),
    excerpt('function setStage(',"canvas.addEventListener('pointerdown'"),
    excerpt("canvas.addEventListener('pointerdown'",'function finishCut('),
    excerpt('function togglePlay(',"$('playBtn').onclick="),
    excerpt("$('appearancePreview').onchange=","$('insertEffectBtn').onclick="),
    excerpt("$('enterAnimateBtn').onclick=","$('recordPreviewBtn').onclick="),
    excerpt("$('actionSelect').onchange=","$('speedSelect').onchange="),
    excerpt("$('loopBtn').onclick=","$('bonesToggle').onclick="),
    excerpt("$('manageClip').onclick=","$('createPipelineBtn').onclick=")
  ].join('\n');
  const build=new Function('initial','options','helpers',`
    const {hasLockedTiming,setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose,
      assertCanTransformNodes,transformSceneNodes,getNodeSetupTransform,selectedBranchRoots,subtree,samplePose,applyEdit,getBoneWorld,validateProject,rebakeContacts,playbackStart,getSceneBindPose,isSpatialNode,getGizmo,hitGizmo,gizmoGesture,getNodeLocalTransform,sampleEditorPose}=helpers;
    const projectController=null,motion=null,imageDesk={tick(){}};
    let project=initial,drag=null,hitId='branch',hitLayer='cloth',range=null,writable=true;
    const state={stage:options.stage,autoKey:options.autoKey,selected:null,selectedIds:[],selectedLayer:null,tree:'bones',inspectLayer:false,right:'properties',
      animation:'idle',time:.5,revision:0,playing:false,loop:false,tool:'move',zoom:1,panX:0,panY:0,cut:[],isolate:false};
    setNodeSelection(project,state,options.selected,{primary:options.selected.at(-1)});
    const posePreview=createPosePreview(),clone=structuredClone,num=n=>Math.round(n*100)/100,clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
    const handlers={},history=[],messages=[],trees=[],propertyTicks=[],elements=new Map();let redraws=0,refreshes=0;
    const $=id=>{if(!elements.has(id))elements.set(id,{value:'',focus(){document.activeElement=this;},get valueAsNumber(){return this.value===''?NaN:Number(this.value);},classList:{remove(){}},querySelector(){return null;},querySelectorAll(){return[];}});return elements.get(id);};
    const stopForDialog=()=>{state.playing=false;},closeDialog=()=>{},esc=String;
    const modal=(title,body)=>{for(const tag of body.matchAll(/<input\\b[^>]*>/g)){
      const id=/\\bid="([^"]*)"/.exec(tag[0])?.[1];if(!id)continue;
      $(id).value=/\\bvalue="([^"]*)"/.exec(tag[0])?.[1]||'';$(id).checked=/\\bchecked\\b/.test(tag[0]);
    }};
    const canvas={style:{},focus(){},setPointerCapture(){},addEventListener:(name,handler)=>handlers[name]=handler},window={addEventListener(){}},document={activeElement:null},numericScrubber=null;
    const animation=()=>project.animations.find(a=>a.id===state.animation)||project.animations[0],bone=()=>project.bones.find(b=>b.id===state.selected)||project.bones[0];
    const layer=()=>project.layers.find(l=>l.id===state.selectedLayer),isLayered=()=>project.renderMode==='layers';
    const timeline={clearKeys(){},position(){},playRange:()=>range};
    const propertyDesk={tick(){propertyTicks.push({time:state.time,animation:state.animation});}};
    const desk={tree:query=>trees.push({query,stage:state.stage,tree:state.tree}),reveal(){}};
    const screenPoint=(x,y)=>({x,y}),sceneHit=()=>hitId?{b:project.bones.find(b=>b.id===hitId),w:getBoneWorld(project,pose(),hitId),layer:project.layers.find(l=>l.id===hitLayer),tip:false}:null;
    const canEdit=()=>writable,hasAutomaticContact=()=>false,closeContextMenu=()=>{},sceneContextMenu=()=>{},finishCut=()=>{},boxSelection=()=>[];
    const draw=()=>{redraws++;},renderRight=()=>{},renderEditingContext=()=>{},renderPoseControls=()=>{},renderSaveStatus=()=>{},updateTransport=()=>{},fit=()=>{};
    const refresh=()=>{refreshes++;renderTree();};
    const toast=(message,error)=>messages.push({message,error});
    const record=(label,before)=>{posePreview.clear();history.push({label,before});state.revision++;state.dirty=true;refresh();};
    ${source}
    const event=(type,x=30,y=40,extra={})=>handlers[type]({button:0,pointerId:1,clientX:x,clientY:y,preventDefault(){},...extra});
    return {state,history,messages,trees,propertyTicks,event,get:()=>project,frame:pose,preview:()=>posePreview.entries(poseContext()),drag:()=>drag,
      setStage,seek,togglePlay,selectNodes,selectLayers,selectNode,openImageAttachment,exitImageAttachment,changeAppearance,editPose,setKey,renderTree,
      control:$,focused:()=>document.activeElement,range:value=>range=value,hit:(id,layerId)=>{hitId=id;hitLayer=layerId;},writable:value=>writable=value,
      refreshes:()=>refreshes,redraws:()=>redraws};
  `);
  return build(fixture(),{stage,selected,autoKey},{hasLockedTiming,setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection,createPosePreview,canEditPose,
    assertCanTransformNodes,transformSceneNodes,getNodeSetupTransform,selectedBranchRoots,subtree,samplePose,applyEdit,getBoneWorld,validateProject,rebakeContacts,playbackStart,getSceneBindPose,isSpatialNode,getGizmo,hitGizmo,gizmoGesture,getNodeLocalTransform,sampleEditorPose});
}

test('scrubbing and playback enter preview without recording or dirtying the document',()=>{
  const ui=harness(),before=structuredClone(ui.get());
  for(const stage of ['assets','rig','preview']){
    ui.setStage(stage);ui.seek(.75);
    assert.equal(ui.state.stage,'preview');near(ui.state.time,.75);assert.equal(ui.state.playing,false);assert.equal(ui.state.autoKey,false);
    assert.deepEqual(ui.frame(),samplePose(ui.get(),'idle',.75));
    if(stage==='preview')assert.deepEqual(ui.propertyTicks.at(-1),{time:.75,animation:'idle'});
    ui.setStage(stage);ui.state.time=1;ui.togglePlay();
    assert.equal(ui.state.stage,'preview');assert.equal(ui.state.playing,true);near(ui.state.time,1);
    ui.togglePlay();assert.equal(ui.state.stage,'preview');assert.equal(ui.state.playing,false);
  }
  ui.state.time=2;ui.range({start:.4,end:1.2});ui.togglePlay();near(ui.state.time,.4);
  assert.equal(ui.state.stage,'preview');assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
});

test('scene tree remains the same workspace across binding, animation, preview and appearance inspection',()=>{
  const ui=harness();ui.control('layerSearch').value='Joint';
  for(const stage of ['rig','animate','preview','assets']){
    const actualStage=stage==='animate'?'preview':stage;
    ui.setStage(stage);assert.equal(ui.state.stage,actualStage);assert.equal(ui.state.tree,'bones');assert.equal(ui.state.inspectLayer,false);
    assert.deepEqual(ui.trees.at(-1),{query:'joint',stage:actualStage,tree:'bones'});
  }
  ui.setStage('animate');ui.state.time=.8;ui.setStage('states');
  assert.equal(ui.state.right,'appearance');assert.equal(ui.state.stage,'preview');near(ui.state.time,.8);
  assert.equal(ui.state.tree,'bones');assert.equal(ui.trees.at(-1).tree,'bones');assert.equal(ui.history.length,0);
});

test('static canvas dragging moves the selected node branch and rendered images once without rewriting animation',()=>{
  const ui=harness({selected:['branch','joint']}),before=structuredClone(ui.get());
  ui.event('pointerdown',30,40);assert.equal(ui.drag()?.kind,'scene');
  ui.event('pointermove',38,46);ui.event('pointermove',50,70);ui.event('pointerup',50,70);
  assert.equal(ui.drag(),null);assert.equal(ui.state.stage,'assets');assert.equal(ui.history.length,1);
  assert.equal(ui.history[0].label,'调整初始变换');assert.deepEqual(ui.history[0].before,before);
  for(const id of ['branch','joint','tip']){
    const a=getBoneWorld(before,{},id),b=getBoneWorld(ui.get(),{},id);near(b.x,a.x+20);near(b.y,a.y+30);near(b.tipX,a.tipX+20);near(b.tipY,a.tipY+30);
    const original=before.bones.find(n=>n.id===id),saved=ui.get().bones.find(n=>n.id===id);near(saved.x,original.x);near(saved.y,original.y);
  }
  for(const id of ['cloth','ornament']){
    const a=getLayerVertices(before,{},id),b=getLayerVertices(ui.get(),{},id);
    a.forEach((v,i)=>{near(b[i].x,v.x+20);near(b[i].y,v.y+30);});
  }
  assert.deepEqual(ui.get().layers.find(l=>l.id==='other'),before.layers.find(l=>l.id==='other'));
  assert.deepEqual(ui.get().animations,before.animations);assert.deepEqual(ui.get().textures,before.textures);
  assert.deepEqual(ui.get().layers.find(l=>l.id==='cloth').skin,before.layers.find(l=>l.id==='cloth').skin);
});

test('cancelled or newly locked scene drags keep the whole project and undo history unchanged',()=>{
  const ui=harness(),before=structuredClone(ui.get());
  ui.event('pointerdown');ui.event('pointermove',70,80);ui.event('pointercancel');
  assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
  ui.get().bones.find(n=>n.id==='branch').locked=true;const locked=structuredClone(ui.get());
  ui.event('pointerdown');assert.equal(ui.drag(),null);ui.event('pointermove',70,80);ui.event('pointerup');
  assert.deepEqual(ui.get(),locked);assert.equal(ui.history.length,0);assert.match(ui.messages.at(-1).message,/锁定/);
});

test('parent and child selection rotates around the effective parent handle even when the child is primary',()=>{
  const ui=harness({selected:['branch','joint']});ui.state.tool='rotate';ui.hit('joint','cloth');
  const before=structuredClone(ui.get()),origin=getBoneWorld(before,{},'branch');
  ui.event('pointerdown',50,40);
  assert.equal(ui.drag().primary,'branch');near(ui.drag().pivot.x,origin.x);near(ui.drag().pivot.y,origin.y);
  ui.event('pointermove',30,60);ui.event('pointerup',30,60);
  near(ui.get().bones.find(n=>n.id==='branch').setupTransform.rotation,90);
  assert.equal(ui.get().bones.find(n=>n.id==='joint').setupTransform,undefined);
  const after=getBoneWorld(ui.get(),{},'branch');near(after.x,origin.x);near(after.y,origin.y);
  assert.deepEqual(ui.get().animations,before.animations);assert.equal(ui.history.length,1);
});

test('entering image attachment editing clears an inapplicable transform tool',()=>{
  for(const tool of ['rotate','scale']){
    const ui=harness();ui.state.tool=tool;ui.selectLayers(['cloth'],{primary:'cloth'});
    assert.equal(ui.state.inspectLayer,true);assert.equal(ui.state.tool,'select');assert.equal(ui.history.length,0);
  }
});

test('preview entry supports explicit auto-key animation posing without changing bind geometry',()=>{
  const ui=harness({selected:['other'],autoKey:true}),before=structuredClone(ui.get());ui.setStage('preview');
  ui.event('pointerdown');assert.equal(ui.state.selected,'branch');assert.equal(ui.drag()?.kind,'pose');
  ui.event('pointermove',70,80);ui.event('pointerup');
  assert.equal(ui.state.stage,'animate');assert.deepEqual(ui.preview(),{});assert.equal(ui.history.length,1);
  assert.deepEqual(ui.get().bones,before.bones);assert.deepEqual(ui.get().layers,before.layers);
  assert.notDeepEqual(ui.get().animations,before.animations);assert.ok(ui.get().animations[0].tracks.branch.some(key=>key.time===ui.state.time));
});

test('image attachment editing is explicit, isolated to that image, and node selection returns to node editing',()=>{
  const ui=harness(),before=structuredClone(ui.get());
  ui.openImageAttachment('cloth');assert.equal(ui.state.inspectLayer,true);assert.equal(ui.state.stage,'assets');assert.equal(ui.state.selectedLayer,'cloth');
  ui.event('pointerdown');assert.equal(ui.drag()?.kind,'layer');ui.event('pointermove',45,50);ui.event('pointerup');
  near(ui.get().layers.find(l=>l.id==='cloth').x,before.layers.find(l=>l.id==='cloth').x+15);
  assert.deepEqual(ui.get().layers.find(l=>l.id==='ornament'),before.layers.find(l=>l.id==='ornament'));
  assert.deepEqual(ui.get().bones,before.bones);assert.deepEqual(ui.get().animations,before.animations);
  ui.selectNode('joint');assert.equal(ui.state.inspectLayer,false);assert.equal(ui.state.selected,'joint');assert.equal(ui.state.layerSelectionSource,'nodes');
  ui.openImageAttachment('ornament');ui.exitImageAttachment();assert.equal(ui.state.inspectLayer,false);assert.equal(ui.state.selected,'branch');
  assert.equal(ui.state.tree,'bones');
});

test('changing or managing appearance keeps the current mode and playback time without changing authored actions',()=>{
  const ui=harness(),initialAnimations=structuredClone(ui.get().animations);
  for(const [stage,appearance] of [['assets','damage'],['preview','normal'],['animate','damage'],['rig','normal']]){
    const actualStage=stage==='animate'?'preview':stage;
    ui.setStage(stage);ui.state.time=.7;
    ui.control('manageAppearanceBtn').onclick();assert.equal(ui.state.right,'appearance');assert.equal(ui.state.stage,actualStage);near(ui.state.time,.7);
    ui.control('appearancePreview').onchange({target:{value:appearance}});
    assert.equal(ui.get().appearance,appearance);assert.equal(ui.state.stage,actualStage);near(ui.state.time,.7);
    assert.equal(ui.state.tree,'bones');assert.deepEqual(ui.get().animations,initialAnimations);
  }
  const count=ui.history.length;ui.changeAppearance('missing');ui.changeAppearance(ui.get().appearance);assert.equal(ui.history.length,count);
});

test('switching appearance preserves authored base transforms across document replacement without rewriting animation',()=>{
  const ui=harness(),before=structuredClone(ui.get());
  ui.event('pointerdown',30,40);ui.event('pointermove',42,48);ui.event('pointerup');
  const authored=structuredClone(ui.get()),frame=ui.frame(),original=ui.get();
  assert.equal(ui.history.length,1);assert.deepEqual(authored.animations,before.animations);
  ui.changeAppearance('damage');
  assert.notStrictEqual(ui.get(),original,'exercise real document replacement from commit()');
  assert.equal(ui.state.stage,'assets');assert.equal(ui.history.length,2);assert.equal(ui.get().appearance,'damage');
  assert.deepEqual(ui.get().bones,authored.bones);assert.deepEqual(ui.get().animations,before.animations);assert.deepEqual(ui.frame(),frame);
  ui.writable(false);ui.changeAppearance('normal');
  assert.equal(ui.get().appearance,'damage');assert.equal(ui.history.length,2);
  assert.deepEqual(ui.preview(),{});
});

test('a node owning multiple images opens its node inspector; only explicit image multi-selection opens batch editing',()=>{
  const build=new Function('project','helpers',`
    const {setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,isSpatialNode}=helpers;
    const state={stage:'assets',right:'properties',tool:'select',inspectLayer:false},calls=[];
    const $=()=>({innerHTML:''}),isLayered=()=>true,bone=()=>project.bones.find(n=>n.id===state.selected),layer=()=>project.layers.find(l=>l.id===state.selectedLayer);
    const selectedNodeIds=()=>syncNodeSelection(project,state),selectedLayerIds=()=>syncLayerSelection(project,state);
    const renderSceneNodeProperties=()=>calls.push('node'),renderLayerProperties=()=>calls.push('image'),renderMultiSelection=()=>calls.push('batch'),addInspectorBack=()=>{};
    // Focus restoration is a DOM observation boundary in this selection test;
    // its real event sequencing is covered by inspector-focus-v16.test.mjs.
    const inspectorFocus={preserve:render=>render()},numericScrubber=null,projectController={busy:false};
    let inspectorRenderedWhileProjectBusy=false;
    const layoutInspectorProperties=()=>{},inspectorPresentation={refresh(){}};
    const exitImageAttachment=()=>{};
    ${excerpt('function renderRight(','function renderStates(')}
    return {state,calls,renderRight,
      nodes:ids=>{setNodeSelection(project,state,ids,{primary:ids.at(-1)});state.inspectLayer=false;},
      images:ids=>{setLayerSelection(project,state,ids,{primary:ids.at(-1)});state.inspectLayer=true;}};
  `);
  const ui=build(fixture(),{setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,isSpatialNode});
  ui.nodes(['branch']);ui.renderRight();assert.equal(ui.calls.at(-1),'node');
  ui.images(['cloth']);ui.renderRight();assert.equal(ui.calls.at(-1),'image');
  ui.images(['cloth','ornament']);ui.renderRight();assert.equal(ui.calls.at(-1),'batch');
  ui.nodes(['branch']);ui.renderRight();assert.equal(ui.calls.at(-1),'node');
});

test('the preview button toggles preview and base editing without recording or moving the playhead',()=>{
  const ui=harness(),before=structuredClone(ui.get());
  ui.control('enterAnimateBtn').onclick();assert.equal(ui.state.stage,'preview');ui.seek(.8);
  assert.deepEqual(ui.propertyTicks.at(-1),{time:.8,animation:'idle'});
  assert.equal(ui.state.autoKey,false);assert.deepEqual(ui.frame(),samplePose(ui.get(),'idle',.8));
  ui.control('enterAnimateBtn').onclick();assert.equal(ui.state.stage,'assets');near(ui.state.time,.8);
  assert.deepEqual(ui.frame(),getSceneBindPose(ui.get()));assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
});

test('choosing a clip focuses the timeline and preserves the explicit recording state without adding keys',()=>{
  for(const recording of [false,true]){
    const ui=harness({autoKey:recording}),before=structuredClone(ui.get());
    ui.control('actionSelect').focus();
    ui.control('actionSelect').onchange({target:{value:'attack'}});
    assert.equal(ui.focused(),ui.control('timelineTracks'));
    assert.equal(ui.state.stage,recording?'animate':'preview');assert.equal(ui.state.animation,'attack');assert.equal(ui.state.time,0);
    assert.equal(ui.state.autoKey,recording);assert.deepEqual(ui.frame(),samplePose(ui.get(),'attack',0));
    ui.seek(.7);ui.control('actionSelect').onchange({target:{value:'idle'}});
    assert.equal(ui.state.stage,recording?'animate':'preview');assert.equal(ui.state.animation,'idle');assert.equal(ui.state.time,0);
    assert.deepEqual(ui.preview(),{});assert.deepEqual(ui.get(),before);assert.equal(ui.history.length,0);
  }
});

test('transport looping stays local in every context and only the real clip settings control changes exported loop data',()=>{
  for(const stage of ['assets','animate']){
    const preview=harness({stage}),before=structuredClone(preview.get());
    preview.control('loopBtn').onclick();assert.equal(preview.state.loop,true);assert.equal(preview.state.previewLoop,true);
    preview.control('loopBtn').onclick();assert.equal(preview.state.loop,false);assert.equal(preview.state.previewLoop,false);
    assert.deepEqual(preview.get(),before);assert.equal(preview.history.length,0);
  }
  const editing=harness({stage:'animate'}),before=structuredClone(editing.get());editing.control('manageClip').onclick();
  assert.equal(editing.control('clipName').value,before.animations[0].name);assert.equal(editing.control('clipLoop').checked,false);
  editing.control('clipLoop').checked=true;editing.control('renameClip').onclick();
  assert.equal(editing.get().animations[0].loop,true);assert.equal(editing.history.length,1);assert.equal(editing.history[0].label,'修改动作设置');
  const expected=structuredClone(before);expected.animations[0].loop=true;assert.deepEqual(editing.get(),expected);
});

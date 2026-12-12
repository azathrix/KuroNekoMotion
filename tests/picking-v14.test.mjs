import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {newAsset,addNode,addImageNode,selectedBranchRoots,subtree,isSpatialNode} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene,getSceneBindPose} from '../dist/scene-model.js';
import {getBoneWorld,samplePose,validateProject} from '../dist/engine.js';
import {assertCanTransformNodes,transformSceneNodes} from '../dist/scene-authoring.js';
import {rebakeContacts} from '../dist/kinematics.js';
import {selectionGeometry,drawSelectionOverlay} from '../dist/selection-overlay.js';
import {
  transformSelection,setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,
  clickedSelection,createPosePreview,canEditPose,localPoseDelta,localSetupVector,
  localAttachmentDelta,transformGesture
} from '../dist/editor-interaction.js';

const app=await fs.readFile(new URL('../dist/app.js',import.meta.url),'utf8');
function excerpt(start,end){
  const first=app.indexOf(start),last=app.indexOf(end,first);
  assert.ok(first>=0&&last>first,'Application function boundary changed: '+start);
  return app.slice(first,last);
}
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
function fixture(){
  const project=newAsset('scene','Picking',500,300);
  addNode(project,'group','root','A','a',100,100);
  addNode(project,'group','root','B','b',350,100);
  addNode(project,'sprite','a','A image','a_image',160,100);
  addNode(project,'sprite','b','B image','b_image',410,100);
  project.textures.art={src:pixel,width:1,height:1};
  project.layers=['a','b'].map((id,index)=>({id:'pic_'+id,name:'Picture '+id,bone:id+'_image',texture:'art',
    x:index?330:80,y:60,width:140,height:100,rotation:0,opacity:1,z:index,visible:true,locked:false,
    rect:{x:0,y:0,width:1,height:1},appearanceLinked:false}));
  assert.deepEqual(validateProject(project),[]);return project;
}

// Raster hit detection is supplied as controlled input. Selection mapping,
// effective roots, world matrices, pointer handlers and transforms are the
// production functions; DOM rendering and persistence effects are stubbed.
function harness({project=fixture(),stage='assets',tool='select',selected=['a','b'],primary=selected.at(-1),layer='pic_a',near=null,bones=false}={}){
  const actual=[
    excerpt('const poseContext=','function hasAutomaticContact('),
    excerpt('function sceneHit(','function selectFromTree('),
    excerpt('function selectedLayerIds(','function orderSelectedLayers('),
    excerpt('function requirePoseEdit(','function discardPosePreview('),
    excerpt('function ensureAnimationContext(){','function seek('),
    excerpt('function writePoseKey(',"canvas.addEventListener('pointerdown'"),
    excerpt("canvas.addEventListener('pointerdown'",'function finishCut(')
  ].join('\n');
  const build=new Function('initial','options','helpers',`
    const {transformSelection,setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,
      clickedSelection,createPosePreview,canEditPose,localPoseDelta,localSetupVector,localAttachmentDelta,
      transformGesture,getSceneBindPose,samplePose,getBoneWorld,validateProject,selectedBranchRoots,
      subtree,assertCanTransformNodes,transformSceneNodes,rebakeContacts,isSpatialNode}=helpers;
    let project=initial,drag=null,hitLayerId=options.layer,nearId=options.near;
    const state={stage:options.stage,tool:options.tool,selected:null,selectedIds:[],autoKey:false,
      time:0,revision:0,animation:project.animations[0].id,zoom:1,panX:0,panY:0,bones:options.bones,
      cut:[],inspectLayer:false,playing:false,tree:'bones',right:'properties'};
    setNodeSelection(project,state,options.selected,{primary:options.primary});
    const posePreview=createPosePreview(),clone=structuredClone,num=n=>Math.round(n*100)/100,
      clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
    const animation=()=>project.animations.find(a=>a.id===state.animation),
      bone=()=>project.bones.find(n=>n.id===state.selected)||project.bones[0],
      isLayered=()=>project.renderMode==='layers',canEdit=()=>true,hasAutomaticContact=()=>false;
    const handlers={},history=[],messages=[],canvas={focus(){},setPointerCapture(){},
      addEventListener:(type,callback)=>handlers[type]=callback};
    const window={addEventListener(){}},timeline={clearKeys(){}},desk={reveal(){}},
      closeContextMenu=()=>{},refresh=()=>{},draw=()=>{},renderPoseControls=()=>{},sceneContextMenu=()=>{},finishCut=()=>{},boxSelection=()=>[];
    const toast=(message,error)=>messages.push({message,error});
    const record=(label,before)=>{history.push({label,before});state.revision++;};
    const screenPoint=(x,y)=>({x,y}),hitLayer=()=>project.layers.find(l=>l.id===hitLayerId)||null;
    const nearestBone=()=>{const b=project.bones.find(n=>n.id===nearId);return b?{b,w:getBoneWorld(project,pose(),b.id),tip:false,d:0}:null;};
    ${actual}
    return{state,history,messages,hit:sceneHit,selectLayers,
      project:()=>project,drag:()=>drag,pose:pose,
      select:(ids,primary=ids.at(-1))=>selectNodes(ids,{primary}),
      raster:(id,near=null)=>{hitLayerId=id;nearId=near;},
      event:(type,x,y,extra={})=>handlers[type]({button:0,pointerId:1,clientX:x,clientY:y,preventDefault(){},...extra})};
  `);
  return build(project,{stage,tool,selected,primary,layer,near,bones},{
    transformSelection,setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,
    clickedSelection,createPosePreview,canEditPose,localPoseDelta,localSetupVector,localAttachmentDelta,
    transformGesture,getSceneBindPose,samplePose,getBoneWorld,validateProject,selectedBranchRoots,
    subtree,assertCanTransformNodes,transformSceneNodes,rebakeContacts,isSpatialNode
  });
}
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8,`${actual} != ${expected}`);

test('effective transform selection follows the selected ancestor without changing the authored hierarchy',()=>{
  const project=fixture(),before=structuredClone(project);
  assert.deepEqual(transformSelection(project,['a','a_image','b','a'],'a_image'),{roots:['a','b'],primary:'a'});
  assert.deepEqual(transformSelection(project,['a','a_image','b'],'b'),{roots:['a','b'],primary:'b'});
  assert.deepEqual(transformSelection(project,['missing','a_image'],'missing'),{roots:['a_image'],primary:'a_image'});
  assert.deepEqual(transformSelection(project,[],null),{roots:[],primary:null});
  assert.deepEqual(project,before);
});

test('dragging artwork in the nonprimary selected group preserves and translates both groups',()=>{
  const ui=harness(),before=structuredClone(ui.project());
  assert.equal(ui.hit({x:160,y:100}).b.id,'a');
  ui.event('pointerdown',160,100);assert.deepEqual(ui.state.selectedIds,['a','b']);
  assert.equal(ui.drag().primary,'a');assert.deepEqual(ui.drag().ids,['a','b']);
  ui.event('pointermove',185,113);ui.event('pointerup',185,113);
  assert.equal(ui.history.length,1);
  for(const id of ['a','a_image','b','b_image']){
    const old=getBoneWorld(before,getSceneBindPose(before),id),now=getBoneWorld(ui.project(),ui.pose(),id);
    close(now.x,old.x+25);close(now.y,old.y+13);
  }
});

test('Alt deep selection bypasses rotation and scale handles over the hit artwork',()=>{
  for(const [tool,point]of [['rotate',{x:132,y:100}],['scale',{x:132,y:68}]]){
    const ui=harness({tool,selected:['a']});
    assert.equal(ui.hit(point).b.id,'a');
    assert.equal(ui.hit(point,{deep:true}).b.id,'a_image');
    ui.event('pointerdown',point.x,point.y,{altKey:true});
    assert.deepEqual(ui.state.selectedIds,['a_image']);assert.equal(ui.drag().primary,'a_image');
    ui.event('pointercancel',point.x,point.y);
  }
});

test('Alt selects artwork beneath a visible control while empty-space control picking still works',()=>{
  const ui=harness({selected:['a'],near:'a',bones:true});
  assert.equal(ui.hit({x:100,y:100}).b.id,'a');
  assert.equal(ui.hit({x:100,y:100},{deep:true}).b.id,'a_image');
  ui.raster(null,'a');assert.equal(ui.hit({x:100,y:100},{deep:true}).b.id,'a');
});

test('parent-child multiselection rotates from the effective parent handle and pivot',()=>{
  for(const stage of ['assets','animate']){
    const ui=harness({stage,tool:'rotate',selected:['a','a_image'],primary:'a_image'});
    assert.equal(ui.hit({x:132,y:100}).b.id,'a');
    ui.event('pointerdown',132,100);
    assert.equal(ui.drag().primary,'a');assert.deepEqual(ui.drag().pivot,{x:100,y:100});
    ui.event('pointermove',100,132);ui.event('pointerup',100,132);
    const child=getBoneWorld(ui.project(),ui.pose(),'a_image');close(child.x,100);close(child.y,160);
  }
});

test('a direct child-control hit still uses the effective selected ancestor for its transform gesture',()=>{
  for(const stage of ['assets','animate']){
    const ui=harness({stage,tool:'rotate',selected:['a','a_image'],primary:'a_image',near:'a_image',bones:true});
    // Visible controls deliberately remain pickable. The gesture must reconcile
    // that direct child hit with the parent-child selection's effective root.
    ui.event('pointerdown',160,100);
    assert.deepEqual(ui.state.selectedIds,['a','a_image']);
    assert.equal(ui.drag().primary,'a');assert.deepEqual(ui.drag().pivot,{x:100,y:100});
  }
});

test('the rendered rotation handle uses the same effective root as hit testing',()=>{
  const ui=harness({tool:'rotate',selected:['a','a_image'],primary:'a_image'}),arcs=[];
  const ctx={save(){},restore(){},beginPath(){},arc(x,y,r){arcs.push({x,y,r});},fill(){},stroke(){},moveTo(){},lineTo(){}};
  const actual=excerpt('  const effective=transformSelection(project,selectedNodeIds(),state.selected);','\n  if(drag?.kind');
  new Function('project','state','current','ctx','transformSelection','selectionGeometry','drawSelectionOverlay',`
    const selectedLayers=null,selectedNodeIds=()=>state.selectedIds;${actual}
  `)(ui.project(),ui.state,ui.pose(),ctx,transformSelection,selectionGeometry,drawSelectionOverlay);
  assert.deepEqual(arcs.filter(arc=>arc.r===32),[{x:100,y:100,r:32}]);
  const hit=ui.hit({x:132,y:100});assert.equal(hit.b.id,'a');close(hit.w.x,100);close(hit.w.y,100);
});

test('selecting image attachments normalizes transform tools but preserves selection and panning tools',()=>{
  for(const tool of ['rotate','scale','select','pan']){
    const ui=harness({tool,selected:['a']});ui.selectLayers(['pic_a'],{primary:'pic_a'});
    assert.equal(ui.state.inspectLayer,true);assert.equal(ui.state.tool,['select','pan'].includes(tool)?tool:'select');
    assert.deepEqual(ui.state.selectedLayerIds,['pic_a']);assert.deepEqual(ui.state.selectedIds,['a_image']);
  }
});

test('animation picking starts an unrecorded pose while binding mode retains direct internal picking',()=>{
  const ui=harness({stage:'animate',tool:'rotate',selected:['a']}),before=structuredClone(ui.project()),pose=structuredClone(ui.pose());
  ui.event('pointerdown',160,100);assert.equal(ui.drag()?.kind,'pose');
  ui.event('pointermove',190,130);ui.event('pointerup',190,130);
  assert.deepEqual(ui.project(),before);assert.equal(ui.history.length,0);assert.notDeepEqual(ui.pose(),pose);
  const rig=harness({stage:'rig',selected:['a']});assert.equal(rig.hit({x:160,y:100}).b.id,'a_image');
});

test('ordinary instance picking selects its editable root, while Alt can inspect a read-only child',()=>{
  const source=newAsset('character','Source',64,64);
  addImageNode(source,'root',{src:pixel,width:1,height:1,name:'Artwork'},32,32);
  const project=newAsset('scene','Instances',500,300),resource=addSceneResource(project,source);
  const instance=instantiateScene(project,resource,{parent:'root',x:200,y:150});
  const layer=project.layers.find(layer=>layer.instanceOwner===instance);
  assert.ok(layer);const child=layer.bone;
  const ui=harness({project,selected:['root'],layer:layer.id});
  assert.equal(ui.hit({x:200,y:150}).b.id,instance);
  assert.equal(ui.hit({x:200,y:150},{deep:true}).b.id,child);
  const before=structuredClone(project);ui.event('pointerdown',200,150,{altKey:true});
  assert.deepEqual(ui.state.selectedIds,[child]);assert.equal(ui.drag(),null);
  assert.ok(ui.messages.some(message=>message.message.includes('引用')));assert.deepEqual(ui.project(),before);
});

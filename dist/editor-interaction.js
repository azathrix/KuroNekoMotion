import {getBoneWorld,getSetupMatrix,multiplyMatrices} from './engine.js';
import {EASING_TYPES,validCurve} from './easing.js';
import {isSpatialNode,hiddenNodeIds} from './scene-guards.js';

const unique = ids => [...new Set((ids || []).filter(Boolean))];
const docKey = project => [project.id,project.sceneLibraryId,project.editorSceneResource].join('\u0000');
const sameIds = (a=[],b=[]) => a.length===b.length && a.every((id,index)=>id===b[index]);
const selectableLayers = project => {
  const nodes=new Set(project.bones.map(node=>node.id));
  return (project.layers || []).filter(layer=>!layer.carrier && nodes.has(layer.bone));
};
export const canEditPose = stage => stage === 'animate';

// A selected child inherits the selected parent's transform. The handle and
// gesture must use that same effective root rather than the child's pivot.
export function transformSelection(project,ids,primary) {
  const nodes=new Map(project.bones.map(node=>[node.id,node])),hidden=hiddenNodeIds(project);
  const selected=new Set(ids.filter(id=>!hidden.has(id)&&isSpatialNode(nodes.get(id))));
  const roots=[...selected].filter(id=>{let parent=nodes.get(nodes.get(id).parent);const visited=new Set([id]);
    while(isSpatialNode(parent)&&!visited.has(parent.id)){if(selected.has(parent.id))return false;visited.add(parent.id);parent=nodes.get(parent.parent);}return true;});
  const set=new Set(roots);
  let node=nodes.get(primary);const seen=new Set();
  while(isSpatialNode(node)&&!set.has(node.id)&&!seen.has(node.id)){seen.add(node.id);node=nodes.get(node.parent);}
  return {roots,primary:node&&set.has(node.id)?node.id:roots.at(-1)||null};
}

// Selection is editor state. It is never written into exported animation data.
function assignNodeSelection(project,state,ids,primary) {
  const available = new Set(project.bones.map(node=>node.id));
  state.selectedIds = unique(ids).filter(id=>available.has(id));
  state.selected = state.selectedIds.includes(primary) ? primary : state.selectedIds.at(-1) || null;
  state.selectionPrimary = state.selected;
  state.selectionDocument = docKey(project);
}
function assignLayerSelection(project,state,ids,primary,source) {
  state.selectedLayerIds=ids;
  state.selectedLayer=ids.includes(primary) ? primary : null;
  state.layerSelectionPrimary=state.selectedLayer;
  state.layerSelectionSource=source;
  state.layerSelectionDocument=docKey(project);
  state.layerSelectionNodes=[...state.selectedIds];
  state.layerSelectionNodePrimary=state.selected;
}
function layersFromNodes(project,state) {
  const owned=selectableLayers(project).filter(layer=>state.selectedIds.includes(layer.bone));
  const primary=owned.find(layer=>layer.id===state.selectedLayer && layer.bone===state.selected) || owned.find(layer=>layer.bone===state.selected);
  assignLayerSelection(project,state,owned.map(layer=>layer.id),primary?.id,'nodes');
}
export function clearLayerSelection(state) {
  state.selectedLayerIds=[];
  state.selectedLayer=null;
  state.layerSelectionPrimary=null;
  state.layerSelectionSource=null;
  state.layerSelectionDocument=null;
  state.layerSelectionNodes=[];
  state.layerSelectionNodePrimary=null;
  state.layerSelectionAnchor=null;
}
export function setNodeSelection(project,state,ids,{primary}={}) {
  if(state.selectionDocument!==docKey(project))clearLayerSelection(state);
  assignNodeSelection(project,state,ids,primary);
  state.layerSelectionAnchor=null;
  layersFromNodes(project,state);
  return state.selectedIds;
}
// A node can own several images. Layer selection must keep their exact IDs,
// while its node projection deduplicates owners for skeleton transforms.
export function setLayerSelection(project,state,ids,{primary}={}) {
  if(state.selectionDocument!==docKey(project))clearLayerSelection(state);
  const layers=new Map(selectableLayers(project).map(layer=>[layer.id,layer]));
  const selected=unique(ids).filter(id=>layers.has(id));
  const main=selected.includes(primary) ? primary : selected.at(-1) || null;
  assignNodeSelection(project,state,selected.map(id=>layers.get(id).bone),layers.get(main)?.bone);
  assignLayerSelection(project,state,selected,main,'layers');
  return state.selectedLayerIds;
}
function syncSelection(project,state) {
  if(state.selectionDocument!==docKey(project) || state.selectionPrimary!==state.selected)
    return setNodeSelection(project,state,state.selected ? [state.selected] : [],{primary:state.selected});
  if(state.layerSelectionSource==='layers' && state.layerSelectionDocument===docKey(project) &&
    sameIds(state.layerSelectionNodes,state.selectedIds) && state.layerSelectionNodePrimary===state.selected) {
    let ids=state.selectedLayerIds || [];
    // Also accept existing single-layer entry points that assign selectedLayer.
    // Changing primary within the group never drops the other selected layers.
    if(state.selectedLayer!==state.layerSelectionPrimary && selectableLayers(project).some(layer=>layer.id===state.selectedLayer) && !ids.includes(state.selectedLayer))ids=[state.selectedLayer];
    setLayerSelection(project,state,ids,{primary:state.selectedLayer});
  } else {
    setNodeSelection(project,state,state.selectedIds || [],{primary:state.selected});
  }
  if(state.layerSelectionAnchor && !selectableLayers(project).some(layer=>layer.id===state.layerSelectionAnchor))state.layerSelectionAnchor=null;
}
export function syncNodeSelection(project,state) {
  syncSelection(project,state);
  return state.selectedIds;
}
export function syncLayerSelection(project,state) {
  syncSelection(project,state);
  return state.selectedLayerIds;
}
export function clickedSelection(ids,id,{toggle=false,range=false,anchor,visible=[]}={}) {
  const start=visible.indexOf(anchor),end=visible.indexOf(id);
  if(range && start>=0 && end>=0) {
    const span=visible.slice(Math.min(start,end),Math.max(start,end)+1);
    return toggle ? unique([...ids,...span]) : span;
  }
  return toggle ? ids.includes(id) ? ids.filter(value=>value!==id) : [...ids,id] : [id];
}
function inverseVector(matrix,dx,dy) {
  if(!matrix)return {x:dx,y:dy};
  const determinant=matrix[0]*matrix[3]-matrix[1]*matrix[2];
  if(!Number.isFinite(determinant)||Math.abs(determinant)<1e-10)throw Error('节点缩放过小，无法调整。');
  return {x:(matrix[3]*dx-matrix[2]*dy)/determinant,y:(-matrix[1]*dx+matrix[0]*dy)/determinant};
}
export function localSetupVector(project,pose,id,dx,dy) {
  const node=project.bones.find(item=>item.id===id);
  const matrix=node?.parent ? getBoneWorld(project,pose,node.parent)?.matrix : null;
  return inverseVector(matrix,dx,dy);
}
export function localPoseDelta(project,pose,id,dx,dy) {
  const node=project.bones.find(item=>item.id===id);
  const parent=node?.parent ? getBoneWorld(project,pose,node.parent)?.matrix : null;
  const setup=getSetupMatrix(node);
  return inverseVector(parent?multiplyMatrices(parent,setup):setup,dx,dy);
}
export function localAttachmentDelta(project,pose,id,dx,dy) {
  return inverseVector(getBoneWorld(project,pose,id)?.matrix,dx,dy);
}
export function transformGesture(tool,dx,dy,{zoom=1,shift=false,angle=0}={}) {
  if(tool==='rotate'){
    let rotation=((angle+180)%360+360)%360-180;
    if(shift)rotation=Math.round(rotation/15)*15;
    return {dx:0,dy:0,rotation,sx:1,sy:1};
  }
  if(tool==='scale'){
    const scale=Math.max(.01,Math.min(100,Math.exp((dx-dy)*zoom/160)));
    return {dx:0,dy:0,rotation:0,sx:scale,sy:scale};
  }
  if(shift){if(Math.abs(dx)>=Math.abs(dy))dy=0;else dx=0;}
  return {dx,dy,rotation:0,sx:1,sy:1};
}

// Unrecorded posing has its own buffer. Neither drag nor a property edit changes
// the document, undo stack or autosave until the user records the pose.
export function createPosePreview() {
  let context=null,changes={};
  const matches=next=>context && next.stage==='animate' && context.project===next.project &&
    context.revision===next.revision && context.animationId===next.animationId && Math.abs(context.time-next.time)<1e-8;
  const clear=()=>{const had=Object.keys(changes).length>0;context=null;changes={};return had;};
  return {
    clear,
    entries(next){return matches(next) ? structuredClone(changes) : {};},
    has(next){return matches(next) && Object.keys(changes).length>0;},
    apply(next,base){return matches(next) ? {...base,...structuredClone(changes)} : base;},
    capture(){return {context,changes:structuredClone(changes)};},
    restore(snapshot){context=snapshot?.context||null;changes=structuredClone(snapshot?.changes||{});},
    update(next,id,values){
      if(!canEditPose(next.stage))throw Error('只有动画模式可以调整姿势。');
      const node=next.project.bones.find(item=>item.id===id);
      if(!node || node.locked || node.instanceOwner)throw Error('节点已锁定或来自引用场景。');
      if(!isSpatialNode(node))throw Error('Node 不接受姿势，请选择 Node2D 或其派生节点。');
      if(!values || typeof values!=='object' || Array.isArray(values))throw Error('姿势参数必须是有效数值。');
      const patch=structuredClone(values);
      for(const [key,value] of Object.entries(patch)) {
        if(key==='easing') {
          if(!EASING_TYPES.includes(value))throw Error('请选择有效的姿势插值。');
        } else if(key==='curve') {
          if(!validCurve(value))throw Error('缓动曲线需要四个 0 到 1 的控制值。');
        } else if(!['x','y','rotation','sx','sy','opacity'].includes(key) || !Number.isFinite(value))throw Error('姿势参数必须是有限数值：'+key);
      }
      const merged={...(matches(next)?changes[id]:{}),...patch};
      if(Object.hasOwn(patch,'easing')&&patch.easing!=='bezier')delete merged.curve;
      if(merged.easing==='bezier'&&!validCurve(merged.curve))throw Error('自定义缓动需要有效的曲线。');
      if(merged.curve&&merged.easing!=='bezier')throw Error('曲线只用于自定义缓动。');
      if(!matches(next)){context={...next};changes={};}
      changes[id]=merged;
    }
  };
}

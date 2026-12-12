import {getBoneWorld,getSetupMatrix,inverseMatrix,transformPoint,samplePose} from './engine.js';
import {assertCanTransformNodes,getNodeSetupTransform,setNodeSetupTransform} from './scene-authoring.js';
import {isSpatialNode} from './scene-guards.js';

// Inspector positions are always relative to the parent's pivot. Storage uses
// canvas bind coordinates; that detail must not leak into an ordinary Node2D UI.
function context(project,id){
  const node=project.bones.find(item=>item.id===id);
  if(!isSpatialNode(node))throw Error('Node 不包含二维变换。');
  const parent=project.bones.find(item=>item.id===node.parent);
  return {node,origin:isSpatialNode(parent)?parent:{x:0,y:0}};
}
// New children store bind coordinates. Undo the parent's full displayed
// transform once at the canvas boundary, including nested animated parents.
export function canvasDropPlacement(project,pose,parent,point){
  const world=getBoneWorld(project,pose,parent);
  const {x,y}=world?transformPoint(inverseMatrix(world.matrix),point):point;
  return {parent,x,y};
}
/** Shared editor sampling for the viewport and transform inspector. */
export function sampleEditorPose(project,animationId,time=0,options=null){
  const animation=typeof animationId==='object'?animationId:project.animations?.find(item=>item.id===animationId);
  // The end handle edits the authored final frame, while runtime playback is
  // still free to wrap duration back to zero for a looping clip.
  const sampled=animation?.loop&&time===animation.duration?{...animation,loop:false}:animation;
  return samplePose(project,sampled,time,options);
}
export function getNodeLocalTransform(project,id,{recording=false,animationId,time=0}={}){
  const {node,origin}=context(project,id),setup=getNodeSetupTransform(project,id);
  if(!recording)return {x:setup.x-origin.x,y:setup.y-origin.y,rotation:setup.rotation,sx:setup.sx,sy:setup.sy};
  const value=sampleEditorPose(project,animationId,time)[id]||{},position=transformPoint(getSetupMatrix(node),{x:node.x+(value.x||0),y:node.y+(value.y||0)});
  return {x:position.x-origin.x,y:position.y-origin.y,rotation:setup.rotation+(value.rotation||0),sx:setup.sx*(value.sx??1),sy:setup.sy*(value.sy??1)};
}
export function setNodeLocalTransform(project,id,patch,{recording=false,animationId,time=0}={}){
  assertCanTransformNodes(project,[id]);
  const {node,origin}=context(project,id);
  for(const [key,value]of Object.entries(patch)){
    if(!['x','y','rotation','sx','sy'].includes(key)||!Number.isFinite(value))throw Error('变换需要有效数值。');
    if(['sx','sy'].includes(key)&&(value<.001||value>100))throw Error('缩放需在 0.1% 到 10000% 之间。');
  }
  if(!recording){
    const values={...patch};
    if(values.x!==undefined)values.x+=origin.x;
    if(values.y!==undefined)values.y+=origin.y;
    return setNodeSetupTransform(project,id,values);
  }
  const animation=project.animations.find(item=>item.id===animationId);
  if(!animation||!Number.isFinite(time)||time<0||time>animation.duration)throw Error('动画或当前时间已改变。');
  const setup=getNodeSetupTransform(project,id),current=sampleEditorPose(project,animation,time)[id],display=getNodeLocalTransform(project,id,{recording:true,animationId,time}),next={...display,...patch};
  const point=transformPoint(inverseMatrix(getSetupMatrix(node)),{x:next.x+origin.x,y:next.y+origin.y});
  const values={...current,x:point.x-node.x,y:point.y-node.y,rotation:next.rotation-setup.rotation,sx:next.sx/setup.sx,sy:next.sy/setup.sy};
  if(!Object.values(values).every(Number.isFinite))throw Error('当前变换不可逆。');
  if(['sx','sy'].some(key=>values[key]<.001||values[key]>100))throw Error('当前基础缩放下，这个值超出动画缩放范围。请先调整基础缩放。');
  const keys=animation.tracks[id]??=([]),old=keys.find(key=>Math.abs(key.time-time)<1e-5);
  if(old)Object.assign(old,values);else keys.push({time,...values,easing:'smooth'});
  keys.sort((a,b)=>a.time-b.time);
  return values;
}

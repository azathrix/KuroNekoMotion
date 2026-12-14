import {getBoneWorld,getSetupMatrix,inverseMatrix,transformPoint,samplePose,keyedFields} from './engine.js';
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
export function getNodeLocalTransform(project,id,{recording=false,animationId,time=0,displayPose}={}){
  const {node,origin}=context(project,id);
  if(!recording&&!displayPose){
    const setup=getNodeSetupTransform(project,id);
    return {x:setup.x-origin.x,y:setup.y-origin.y,rotation:setup.rotation,sx:setup.sx,sy:setup.sy};
  }
  // Use the final canvas sample, including transitions and linked clip clocks.
  // The parent-space readout does not require another world matrix pass.
  const value=(displayPose??sampleEditorPose(project,animationId,time))[id]||{},setup=node.setupTransform||{};
  const position=transformPoint(getSetupMatrix(node),{x:node.x+(value.x||0),y:node.y+(value.y||0)});
  return {x:position.x-origin.x,y:position.y-origin.y,rotation:(setup.rotation??0)+(value.rotation||0),sx:(setup.sx??1)*(value.sx??1),sy:(setup.sy??1)*(value.sy??1)};
}
export function removeFieldKey(project,id,animationId,time,field){
  assertCanTransformNodes(project,[id]);
  const tracks=project.animations.find(a=>a.id===animationId)?.tracks,keys=tracks?.[id];
  const key=keys?.find(k=>Math.abs(k.time-time)<1e-5);
  if(!key||!keyedFields(key).includes(field))throw Error('当前帧没有此属性的键。');
  const remaining=keyedFields(key).filter(f=>f!==field);
  if(remaining.length){key.channels=remaining;delete key[field];if(key.fieldEasing)delete key.fieldEasing[field];}
  else keys.splice(keys.indexOf(key),1);
  if(!keys.length)delete tracks[id];
}
export function setOpacityKey(project,id,animationId,time,value){
  assertCanTransformNodes(project,[id]);
  const clip=project.animations.find(a=>a.id===animationId);
  if(!clip||!Number.isFinite(time)||time<0||time>clip.duration||!Number.isFinite(value)||value<0||value>1)throw Error('动画透明度或当前时间无效。');
  const keys=clip.tracks[id]??=[],key=keys.find(k=>Math.abs(k.time-time)<1e-5);
  if(key){key.opacity=value;if(key.channels&&!key.channels.includes('opacity'))key.channels.push('opacity');}
  else{keys.push({time,opacity:value,channels:['opacity'],easing:'smooth'});keys.sort((a,b)=>a.time-b.time);}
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
  const setup=getNodeSetupTransform(project,id),old=animation.tracks[id]?.find(key=>Math.abs(key.time-time)<1e-5);
  // Only a new key needs a sampled pose. Preserve exact, possibly sparse,
  // channels on existing keys instead of converting them through display space.
  const values=old?{}:{...sampleEditorPose(project,animation,time)[id]};
  const fields=new Set(Object.keys(patch));
  if(patch.x!==undefined||patch.y!==undefined){
    // A rotated setup can couple both local axes, even for a one-axis edit.
    const display=getNodeLocalTransform(project,id,{displayPose:old?.channels?sampleEditorPose(project,animation,time):{[id]:old||values}});
    const point=transformPoint(inverseMatrix(getSetupMatrix(node)),{x:(patch.x??display.x)+origin.x,y:(patch.y??display.y)+origin.y});
    if(Math.abs(Math.sin(setup.rotation*Math.PI/180))>1e-9){fields.add('x');fields.add('y');}
    if(fields.has('x'))values.x=point.x-node.x;
    if(fields.has('y'))values.y=point.y-node.y;
  }
  if(patch.rotation!==undefined)values.rotation=patch.rotation-setup.rotation;
  for(const key of ['sx','sy'])if(patch[key]!==undefined)values[key]=patch[key]/setup[key];
  if(!Object.values(values).every(Number.isFinite))throw Error('当前变换不可逆。');
  if(['sx','sy'].some(key=>values[key]<.001||values[key]>100))throw Error('当前基础缩放下，这个值超出动画缩放范围。请先调整基础缩放。');
  if(old){
    Object.assign(old,values);
    if(old.channels)old.channels=[...new Set([...old.channels,...fields])];
  }
  else{
    const keys=animation.tracks[id]??=[];
    keys.push({time,...values,channels:[...fields],easing:'smooth'});keys.sort((a,b)=>a.time-b.time);
  }
  const result=old||values;
  return {x:result.x??0,y:result.y??0,rotation:result.rotation??0,sx:result.sx??1,sy:result.sy??1,
    ...(result.opacity===undefined?{}:{opacity:result.opacity})};
}

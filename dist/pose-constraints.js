import {computeBoneMatrices,inverseMatrix,transformPoint} from './engine.js';
import {
  assertConstraintNode,constraintFrame,localRotationInRange,poseConstraintContext,rotationToPoint,
  sceneConstraintTarget,shortRotation,validateConstraintWeight,validateRotationRange
} from './chain-ik.js';

const fields={follow:['x','y'],aim:['rotation'],limit:['rotation']};

export function applyPoseConstraints(project,pose,constraints,{clip=null}={}){
  if(!Array.isArray(constraints))throw Error('请提供按执行顺序排列的约束。');
  const context=poseConstraintContext(project,clip),output={...pose},channels=new Map();
  for(const rule of constraints){
    const {type,nodeId,target,min=-180,max=180,weight=1}=rule??{};
    if(!Object.hasOwn(fields,type))throw Error('请选择位置跟随、朝向或旋转限制。');
    validateConstraintWeight(weight);
    const node=assertConstraintNode(context,nodeId);
    const goal=type==='limit'?null:sceneConstraintTarget(context,target,node);
    if(type==='limit')validateRotationRange(min,max);
    if(!weight)continue;
    const value={...output[nodeId]},rotation=value.rotation??0;
    if(type==='limit'){
      const restricted=localRotationInRange(rotation,[min,max]);
      value.rotation=rotation+shortRotation(restricted-rotation)*weight;
    }else{
      const matrices=computeBoneMatrices(project,output),point=goal.point??transformPoint(matrices[goal.node.id],goal.node);
      if(type==='follow'){
        // Translation is applied before setup and the real parent affine.
        const local=transformPoint(inverseMatrix(constraintFrame(node,matrices)),point);
        const x=value.x??0,y=value.y??0;
        value.x=x+(local.x-node.x-x)*weight;value.y=y+(local.y-node.y-y)*weight;
      }else{
        const tip=Number.isFinite(node.tipX)&&Number.isFinite(node.tipY)&&(node.tipX!==node.x||node.tipY!==node.y)?
          {x:node.tipX,y:node.tipY}:{x:node.x+1,y:node.y};
        const solved=rotationToPoint(node,rotation,transformPoint(matrices[nodeId],tip),point,matrices);
        value.rotation=rotation+(solved-rotation)*weight;
      }
    }
    output[nodeId]=value;
    if(!channels.has(nodeId))channels.set(nodeId,new Set());
    for(const field of fields[type])channels.get(nodeId).add(field);
  }
  return {pose:output,channels:Object.fromEntries([...channels].map(([id,owned])=>[id,[...owned]]))};
}

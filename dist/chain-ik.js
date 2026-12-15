import {computeBoneMatrices,getSetupMatrix,inverseMatrix,multiplyMatrices,transformPoint} from './engine.js';
import {rigidParent} from './mesh-motion.js';
import {hiddenNodeIds,isSpatialNode} from './scene-guards.js';
import {automaticBones} from './timing.js';

const identity=[1,0,0,1,0,0],deg=Math.PI/180;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
export const shortRotation=value=>((value+180)%360+360)%360-180;

export function poseConstraintContext(project,clip){
  const nodes=new Map(project.bones.map(node=>[node.id,node]));
  const hidden=hiddenNodeIds(project);
  const protectedIds=new Set(),drivenIds=new Set(clip?.contactConstraintsEnabled===false?[]:clip?.derivedTracks);
  if(clip){
    for(const id of automaticBones(project,clip)){
      drivenIds.add(id);
      for(let node=nodes.get(id);isSpatialNode(node)&&!protectedIds.has(node.id);node=nodes.get(node.parent))protectedIds.add(node.id);
    }
    for(const [id,track] of Object.entries(clip.ikTargets||{})){drivenIds.add(id);drivenIds.add(track.upper);}
    for(const id of drivenIds)protectedIds.add(id);
  }
  return {nodes,hidden,protectedIds,drivenIds};
}

export function assertConstraintNode({nodes,hidden,protectedIds},id){
  const node=nodes.get(id);
  if(!isSpatialNode(node)||node.locked||node.instanceOwner||hidden.has(id))
    throw Error('请选择可见、未锁定、可编辑的空间节点。');
  if(protectedIds.has(id))throw Error('节点已由双骨骼 IK 或接地控制，或会改变已接地的骨骼。');
  return node;
}

export function validateConstraintWeight(weight){
  if(!Number.isFinite(weight)||weight<0||weight>1)throw Error('权重必须在 0 到 1 之间。');
}

export function validateRotationRange(min,max){
  if(!Number.isFinite(min)||!Number.isFinite(max)||min>max||min< -180||max>180)
    throw Error('旋转范围必须在 -180° 到 180° 之间，且下限不能大于上限。');
}

export function localRotationInRange(rotation,[min,max]){
  const angle=shortRotation(rotation);
  const value=angle===-180&&min> -180&&max===180?180:angle;
  return clamp(value,min,max);
}

function chainNodes(context,endId,count){
  if(!Number.isInteger(count)||count<2||count>8)throw Error('IK 骨链长度必须为 2 至 8 节。');
  const seen=new Set(),chain=[];
  for(let id=endId;chain.length<count;){
    const node=context.nodes.get(id);
    if(!node||(node.kind??'bone')!=='bone'||seen.has(id))throw Error('请选择有足够连续父级骨骼的末骨。');
    assertConstraintNode(context,id);
    seen.add(id);chain.unshift(node);id=node.parent;
  }
  return chain;
}

export function getIKChain(project,endId,count){
  return chainNodes(poseConstraintContext(project),endId,count).map(node=>node.id);
}

export function sceneConstraintTarget({nodes,hidden},target,driven){
  if(Number.isFinite(target?.x)&&Number.isFinite(target?.y))return {point:target};
  const node=nodes.get(target);
  if(!isSpatialNode(node)||hidden.has(node.id))throw Error('请选择可见的场景目标，或输入有效的场景坐标。');
  const seen=new Set();
  for(let cursor=node;isSpatialNode(cursor);cursor=nodes.get(cursor.parent)){
    if(cursor===driven||seen.has(cursor))throw Error('目标不能依赖自身或受控节点的变换。');
    seen.add(cursor);
  }
  return {node};
}

export function constraintFrame(node,matrices){
  const parent=matrices[node.parent]||identity;
  return multiplyMatrices(node.rigidParent?rigidParent(parent,node):parent,getSetupMatrix(node));
}

export function rotationToPoint(node,rotation,from,to,matrices){
  const inverse=inverseMatrix(constraintFrame(node,matrices)),pivot=transformPoint(inverse,transformPoint(matrices[node.id],node));
  const a=transformPoint(inverse,from),b=transformPoint(inverse,to);
  if(distance(a,pivot)<1e-8||distance(b,pivot)<1e-8)return rotation;
  return rotation+shortRotation((Math.atan2(b.y-pivot.y,b.x-pivot.x)-Math.atan2(a.y-pivot.y,a.x-pivot.x))/deg);
}

function ancestorProject(nodes,startNodes){
  const included=new Set();
  for(const start of startNodes)for(let node=start;node&&!included.has(node);node=nodes.get(node.parent))included.add(node);
  return {bones:[...included]};
}

// Minimize scene-space error with the Jacobian of the real affine FK. A
// descendant can inherit setup, non-uniform scale and rigid-parent behavior.
function refine(endpoint,angles,bounds,target){
  let reached=endpoint(angles),error=distance(reached,target);
  for(let i=0;i<55&&error>1e-5;i++){
    const dx=target.x-reached.x,dy=target.y-reached.y;
    const slopes=angles.map((value,j)=>{
      if(bounds[j][0]===bounds[j][1])return {x:0,y:0};
      const next=endpoint(angles.map((angle,k)=>k===j?angle+.01:angle));
      return {x:(next.x-reached.x)/.01,y:(next.y-reached.y)/.01};
    });
    const delta=columns=>{
      let xx=0,xy=0,yy=0;
      for(const {x,y} of columns){xx+=x*x;xy+=x*y;yy+=y*y;}
      const damping=Math.max((xx+yy)*1e-5,1e-10);
      xx+=damping;yy+=damping;
      const determinant=xx*yy-xy*xy;
      const u=(yy*dx-xy*dy)/determinant,v=(xx*dy-xy*dx)/determinant;
      return columns.map(({x,y})=>x*u+y*v);
    };
    let steps=delta(slopes);
    if(steps.some((step,j)=>(step<0&&angles[j]===bounds[j][0])||(step>0&&angles[j]===bounds[j][1]))){
      steps=delta(slopes.map((s,j)=>(steps[j]<0&&angles[j]===bounds[j][0])||(steps[j]>0&&angles[j]===bounds[j][1])?{x:0,y:0}:s));
    }
    let improved=false;
    for(let factor=Math.min(1,40/Math.max(...steps.map(Math.abs)));factor>=1/256;factor/=2){
      const next=angles.map((angle,j)=>clamp(angle+steps[j]*factor,...bounds[j]));
      const point=endpoint(next),residual=distance(point,target);
      if(residual>=error-1e-10)continue;
      angles=next;reached=point;error=residual;improved=true;break;
    }
    if(!improved)break;
  }
  return {angles,error};
}

export function solveChainIK(project,pose,{endId,count,target,bend=1,weight=1,limits={},clip=null}={}){
  validateConstraintWeight(weight);
  if(bend!==1&&bend!==-1)throw Error('请选择有效的弯曲方向。');
  if(!limits||typeof limits!=='object'||Array.isArray(limits))throw Error('请设置有效的关节旋转范围。');
  const context=poseConstraintContext(project,clip),nodes=chainNodes(context,endId,count);
  const source=pose??{},output={...source},working={...source};
  const root=nodes[0],last=nodes.at(-1),chain=nodes.map(node=>node.id);
  const goal=sceneConstraintTarget(context,target,root);
  const bounds=chain.map(id=>{
    const value=source[id]?.rotation??0;
    if(!Object.hasOwn(limits,id))return [value-360,value+360];
    const range=limits[id];
    if(!Array.isArray(range)||range.length!==2)throw Error('请设置有效的关节旋转范围。');
    validateRotationRange(...range);return range;
  });
  const skeleton=ancestorProject(context.nodes,[root,goal.node]);
  skeleton.bones.push(...nodes.slice(1));
  const original=computeBoneMatrices(skeleton,source);
  const wanted=goal.point??transformPoint(original[goal.node.id],goal.node);
  const pivot=(matrix,node)=>transformPoint(matrix[node.id],node);
  const tip=matrix=>transformPoint(matrix[endId],{x:last.tipX,y:last.tipY});
  const origin=pivot(original,root);
  const result=matrices=>{
    const reached=tip(matrices),error=distance(reached,wanted);
    return {pose:output,chain,origin,reached,error,clamped:error>1e-4};
  };
  if(!weight)return result(original);
  const base=chain.map(id=>source[id]?.rotation??0);
  for(const id of chain)working[id]={...source[id]};
  const forward=angles=>{
    chain.forEach((id,i)=>{working[id].rotation=angles[i];});
    return computeBoneMatrices(skeleton,working);
  };
  const endpoint=angles=>tip(forward(angles));
  const segment=(m,i)=>i+1<count?pivot(m,nodes[i+1]):tip(m);
  if(nodes.some((node,i)=>!(distance(pivot(original,node),segment(original,i))>1e-8)))
    throw Error('骨链有重合的关节或长度为零，请检查骨骼起点和末端。');
  const targetAngle=Math.atan2(wanted.y-origin.y,wanted.x-origin.x);
  const authored=()=>base.map((angle,i)=>Object.hasOwn(limits,chain[i])?localRotationInRange(angle,bounds[i]):angle);
  const seed=(side,spread)=>{
    const angles=authored();
    for(const [i,node] of nodes.entries()){
      const m=forward(angles),from=pivot(m,node),radians=targetAngle+side*spread*(1-2*i/(count-1));
      const to={x:from.x+Math.cos(radians),y:from.y+Math.sin(radians)};
      angles[i]=clamp(rotationToPoint(node,angles[i],segment(m,i),to,m),...bounds[i]);
    }
    return angles;
  };
  const bendSide=angles=>{
    const m=forward(angles),u=Math.cos(targetAngle),v=Math.sin(targetAngle);
    return nodes.slice(1).reduce((sum,node)=>{
      const p=pivot(m,node);return sum+(p.y-origin.y)*u-(p.x-origin.x)*v;
    },0);
  };
  let best=refine(endpoint,seed(bend,Math.PI/3),bounds,wanted);
  if(best.error>1e-5||bendSide(best.angles)*bend< -1e-6){
    for(const angles of [seed(bend,2*Math.PI/3),authored(),seed(-bend,Math.PI/3)]){
      const candidate=refine(endpoint,angles,bounds,wanted);
      if(candidate.error<best.error-1e-5||Math.abs(candidate.error-best.error)<=1e-5&&bendSide(candidate.angles)*bend>bendSide(best.angles)*bend)best=candidate;
    }
  }
  chain.forEach((id,i)=>{
    const targetRotation=best.angles[i];
    const rotation=Object.hasOwn(limits,id)?localRotationInRange(base[i]+weight*shortRotation(targetRotation-base[i]),bounds[i]):
      base[i]+weight*shortRotation(targetRotation-base[i]);
    output[id]={...source[id],rotation};
  });
  return result(computeBoneMatrices(skeleton,output));
}

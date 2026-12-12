import {isInstanceChild,isSceneInstance,isSpatialNode,spatialSubtree} from './scene-guards.js';
import {computeBoneMatrices,getSetupMatrix,inverseMatrix,transformPoint,multiplyMatrices,samplePose} from './engine.js';
import {getSceneBindPose} from './scene-model.js';

const finite=Number.isFinite,identity=[1,0,0,1,0,0];
const defaults={x:0,y:0,rotation:0,sx:1,sy:1};
const validFields=new Set(['x','y','rotation','sx','sy']);
const check=(condition,message)=>{if(!condition)throw Error(message);};
const vector=(m,x,y)=>({x:m[0]*x+m[2]*y,y:m[1]*x+m[3]*y});

/** An instance is editable as a whole; its derived children remain read-only.
 * Locks protect the selected node and its ancestors, not a parent's ability to
 * carry locked children. No bind coordinate, skin weight or animation is edited.
 */
export function assertCanTransformNodes(project,ids){
  check(project?.version===2&&project.renderMode==='layers'&&Array.isArray(project.layers),
    '只支持当前格式的预设，旧单图工程不能编辑。');
  check(Array.isArray(ids)&&ids.length,'请先选择要调整的节点。');
  check(Array.isArray(project.bones),'节点数据无效。');
  const byId=new Map(project.bones.map(node=>[node.id,node]));
  check(byId.size===project.bones.length,'节点 ID 重复，无法调整分支。');
  const selected=[...new Set(ids)];
  // Validate every selected path before reducing it: malformed children must
  // not disappear from validation merely because their parent was selected.
  for(const id of selected){
    check(byId.has(id),'所选节点已不存在，请重新选择。');
    check(isSpatialNode(byId.get(id)),'Node 不包含变换，请选择 Node2D 或其派生节点。');
    const seen=new Set(),path=[];let node=byId.get(id);
    while(node){
      check(!seen.has(node.id),'节点存在循环层级，无法调整分支。');seen.add(node.id);
      path.push(node);
      check(!node.parent||byId.has(node.parent),'节点的父级已不存在。');
      node=byId.get(node.parent);
    }
    for(const [index,member] of path.entries())if(member.instanceOwner!==undefined)
      check(isInstanceChild(member)&&isSceneInstance(byId.get(member.instanceOwner))&&path.findIndex(ancestor=>ancestor.id===member.instanceOwner)>index,
        '引用预设的子节点归属无效，请重新同步实例。');
  }
  // A selected ancestor only carries children along an unbroken Node2D chain.
  const roots=selected.filter(id=>{let parent=byId.get(byId.get(id).parent);while(isSpatialNode(parent)){if(selected.includes(parent.id))return false;parent=byId.get(parent.parent);}return true;});
  const affected=new Set(roots.flatMap(id=>[...spatialSubtree(project,id)]));
  // Permission applies only to the roots actually changed and their parents.
  // Redundant selected children keep their local values and can remain locked.
  for(const id of roots){
    let node=byId.get(id);
    while(node){
      check(!isInstanceChild(node),'引用预设的子节点不能直接调整。请选择实例根，或打开源预设。');
      check(!node.locked,'节点或上级已锁定，请先解锁。');
      node=byId.get(node.parent);
    }
  }
  for(const node of project.bones)if(affected.has(node.id))
    check(['x','y','tipX','tipY'].every(key=>finite(node[key])),'分支中有无效的节点坐标。');
  for(const layer of project.layers)if(affected.has(layer.bone))
    check(['x','y','width','height'].every(key=>finite(layer[key])),'分支中有无效的图片坐标。');
  return roots;
}

function context(project){
  const pose=getSceneBindPose(project);
  return {pose,matrices:computeBoneMatrices(project,pose),byId:new Map(project.bones.map(node=>[node.id,node]))};
}

function readTransform(project,id,ctx){
  const node=ctx.byId.get(id);check(node,'找不到这个节点。');
  check(isSpatialNode(node),'Node 不包含变换，请选择 Node2D 或其派生节点。');
  check(['x','y','tipX','tipY'].every(key=>finite(node[key])),'节点坐标无效。');
  const setup={...defaults,...node.setupTransform};validateValues(setup);
  // Imported/local preset wrappers can have an existing editorPlacement. The
  // visible pivot must stay fixed while rotating/scaling that wrapper, too.
  const placement=ctx.pose[id]||{},rest={x:node.x+(placement.x||0),y:node.y+(placement.y||0)};
  const local=transformPoint(getSetupMatrix(node),rest);
  const parent=node.parent?ctx.matrices[node.parent]:identity;
  const pivot=transformPoint(parent,local);
  check([local.x,local.y,pivot.x,pivot.y].every(finite),'节点位置超出有效范围。');
  return {x:local.x,y:local.y,rotation:setup.rotation,sx:setup.sx,sy:setup.sy,
    offsetX:setup.x,offsetY:setup.y,pivot};
}

/** x/y are the visible pivot in parent space (bind+setup for ordinary nodes).
 * pivot is the visible world point; offsetX/Y are the serialized setup offsets.
 */
export function getNodeSetupTransform(project,id){return readTransform(project,id,context(project));}

function validateValues(values){
  check(values&&typeof values==='object'&&!Array.isArray(values),'初始变换需要有效参数。');
  for(const [key,value] of Object.entries(values))check(validFields.has(key)&&finite(value),'初始变换参数必须是有限数值：'+key);
  for(const key of ['sx','sy'])if(values[key]!==undefined)check(values[key]>=.001&&values[key]<=100,'初始缩放需在 0.001 到 100 之间。');
}

function planTransform(ctx,id,values){
  validateValues(values);
  const node=ctx.byId.get(id),pose=ctx.pose[id]||{};
  const setup={x:0,y:0,rotation:values.rotation,sx:values.sx,sy:values.sy};
  const rest={x:node.x+(pose.x||0),y:node.y+(pose.y||0)};
  const rotated=transformPoint(getSetupMatrix({...node,setupTransform:setup}),rest);
  setup.x=values.x-rotated.x;setup.y=values.y-rotated.y;
  validateValues(setup);
  check(['x','y'].every(key=>Math.abs(setup[key])<=1e12),'初始位移超出有效范围（±1,000,000,000,000）。');
  check(getSetupMatrix({...node,setupTransform:setup}).every(finite),'变换后的坐标超出有效范围。');
  return {node,setup};
}

function planContacts(project,roots,plans){
  const chains=Object.values(project.rig?.chains||{}),writes=[];
  if(!chains.length)return writes;
  const branches=roots.map(id=>({id,members:spatialSubtree(project,id),plan:plans.find(item=>item.node.id===id)}));
  const byId=new Map(project.bones.map(node=>[node.id,node]));
  for(const animation of project.animations||[])for(const contact of animation.contactConstraints||[]){
    const chain=chains.find(item=>item.end===contact.bone);
    if(!chain)continue;
    const branch=branches.find(({members})=>[chain.upper,chain.lower,chain.end].every(id=>members.has(id)));
    // A local joint change edits the initial shape, so its existing ground pin
    // remains fixed. Moving the whole chain carries the ground pin with it.
    if(!branch)continue;
    check(contact.target&&finite(contact.target.x)&&finite(contact.target.y),'接地约束目标无效。');
    const {node,setup}=branch.plan;
    const local=multiplyMatrices(getSetupMatrix({...node,setupTransform:setup}),inverseMatrix(getSetupMatrix(node)));
    const ancestors=[];let cursor=byId.get(node.parent);
    while(isSpatialNode(cursor)){ancestors.push(cursor);cursor=byId.get(cursor.parent);}
    const frame={...project,bones:ancestors};
    const valuesAt=time=>{
      const parent=(node.parent?computeBoneMatrices(frame,samplePose(frame,animation,time))[node.parent]:null)||identity;
      const correction=multiplyMatrices(multiplyMatrices(parent,local),inverseMatrix(parent));
      const target=transformPoint(correction,contact.target),r=(contact.rotation||0)*Math.PI/180;
      const direction=vector(correction,Math.cos(r),Math.sin(r));
      return {target,rotation:Math.atan2(direction.y,direction.x)*180/Math.PI};
    };
    const start=finite(contact.start)?contact.start:0,end=finite(contact.end)?contact.end:start;
    const next=valuesAt(start);
    check([next.target.x,next.target.y,next.rotation].every(finite),'变换后的接地目标超出有效范围。');
    if(animation.contactConstraintsEnabled!==false&&ancestors.some(n=>(animation.tracks?.[n.id]?.length||0)>1)){
      const times=[start,end,...ancestors.flatMap(n=>(animation.tracks?.[n.id]||[]).map(k=>k.time).filter(t=>t>start&&t<end))].sort((a,b)=>a-b);
      const probes=times.flatMap((time,index)=>index?[time,(time+times[index-1])/2,(3*time+times[index-1])/4,(time+3*times[index-1])/4]:[time]);
      for(const time of probes){
        const value=valuesAt(time),angle=((value.rotation-next.rotation+180)%360+360)%360-180;
        check(Math.hypot(value.target.x-next.target.x,value.target.y-next.target.y)<1e-6&&Math.abs(angle)<1e-6,
          '该分支的动画上级会改变接地目标。请选择完整角色根节点调整，或先关闭此动作的「保持脚底接触」。');
      }
    }
    writes.push({contact,...next});
  }
  return writes;
}

function writePlan(project,roots,plans){
  // Validate every affected contact before committing any setup or target.
  const contacts=planContacts(project,roots,plans);
  for(const {node,setup}of plans){
    if(Object.keys(defaults).every(key=>Math.abs(setup[key]-defaults[key])<1e-12))delete node.setupTransform;
    else node.setupTransform=setup;
  }
  for(const {contact,target,rotation}of contacts){contact.target=target;contact.rotation=rotation;}
  const affected=new Set(roots.flatMap(id=>[...spatialSubtree(project,id)]));
  return {roots,nodeIds:project.bones.filter(node=>affected.has(node.id)).map(node=>node.id),
    layerIds:project.layers.filter(layer=>!layer.carrier&&affected.has(layer.bone)).map(layer=>layer.id),updatedContactCount:contacts.length};
}

/** Set visible parent-space position and local setup rotation/scale.
 * Rotating/scaling alone preserves the visible pivot. All writes are atomic.
 */
export function setNodeSetupTransform(project,id,patch){
  const roots=assertCanTransformNodes(project,[id]);validateValues(patch);
  const ctx=context(project),current=readTransform(project,id,ctx);
  const values={x:current.x,y:current.y,rotation:current.rotation,sx:current.sx,sy:current.sy,...patch};
  return writePlan(project,roots,[planTransform(ctx,id,values)]);
}

/** World-space translation; local rotation increment and scale multipliers.
 * Each selected branch rotates/scales about its own visible pivot. Selecting
 * both a parent and a child transforms that branch only once.
 */
export function transformSceneNodes(project,ids,delta={}){
  const roots=assertCanTransformNodes(project,ids);
  check(delta&&typeof delta==='object'&&!Array.isArray(delta),'初始变换需要有效参数。');
  for(const [key,value]of Object.entries(delta))check(['dx','dy','rotation','sx','sy'].includes(key)&&finite(value),'初始变换参数必须是有限数值：'+key);
  const {dx=0,dy=0,rotation=0,sx=1,sy=1}=delta;
  check(sx>0&&sy>0,'缩放倍率必须大于零。');
  const ctx=context(project),plans=[];
  for(const id of roots){
    const node=ctx.byId.get(id),current=readTransform(project,id,ctx);
    const parent=node.parent?ctx.matrices[node.parent]:identity;
    const local=vector(inverseMatrix(parent),dx,dy);
    plans.push(planTransform(ctx,id,{x:current.x+local.x,y:current.y+local.y,
      rotation:current.rotation+rotation,sx:current.sx*sx,sy:current.sy*sy}));
  }
  return writePlan(project,roots,plans);
}

export function translateSceneNodes(project,ids,dx,dy){return transformSceneNodes(project,ids,{dx,dy});}

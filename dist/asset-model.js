import {samplePose,validateProject,getLayerAppearance} from './engine.js';
import {fxCopyIssue,remapFxTextures,retainFxKeys} from './fx-diagnostics.js';
import {sliceEasing} from './easing.js';
import {compileInsertedPropertyTracks,assertPropertyTrackLimits} from './property-timing.js';
import {retainImageTracks,compileInsertedImages} from './image-tracks.js';
import {emitterDefaults,trailDefaults} from './fx.js';
import {assertEditableNode,assertEditableLayer,isInstanceChild,isSceneInstance,isSpatialNode,nodeClassName,VALID_NODE_KINDS,instancePlacementParents} from './scene-guards.js';
export {isSpatialNode,isNode2D,nodeClassName,VALID_NODE_KINDS} from './scene-guards.js';
export const assetNames={character:'角色',scene:'场景',effect:'特效',generic:'通用'};
export const presetRootNames={character:'角色根',scene:'场景根',effect:'特效根',generic:'预设根'};
export const presetRoot=p=>Array.isArray(p?.bones)?p.bones.find(node=>!node.parent):undefined;
// Legacy scenes, including artwork with an identity root at (0, 0), were
// authored around the canvas center. The transform alone cannot tell us which.
export function sceneOrigin(p){
  return presetRoot(p)?.preset?.placementOrigin==='zero'?{x:0,y:0}:{x:p.canvas.width/2,y:p.canvas.height/2};
}
export const typeOf=p=>{
  const type=presetRoot(p)?.preset?.type;
  return Object.hasOwn(assetNames,type)?type:'generic';
};
export function isPresetProject(p){
  const roots=Array.isArray(p?.bones)?p.bones.filter(node=>!node.parent):[];
  return p?.version===2&&p.renderMode==='layers'&&Array.isArray(p.layers)&&roots.length===1&&VALID_NODE_KINDS.includes(roots[0].kind)&&Object.hasOwn(assetNames,roots[0].preset?.type);
}
export function setPresetType(p,type){
  if(!Object.hasOwn(assetNames,type))throw Error('请选择有效的预设用途。');
  if(!isPresetProject(p))throw Error('请打开有效的当前格式预设。');
  const root=presetRoot(p);assertEditableNode(p,root);
  if(root.locked)throw Error('请先解锁预设根节点。');
  const defaultName=Object.values(presetRootNames).includes(root.name);
  root.preset={...root.preset,type};if(defaultName)root.name=presetRootNames[type];
  return root;
}
// Development-time fixture authoring only. This is never called by import,
// recovery, or UI load paths and does not accept v1 single-image documents.
export function normalizeBundledPreset(project,type='generic'){
  if(project?.version!==2||project.renderMode!=='layers'||!Array.isArray(project.layers))throw Error('仅可整理开发期的 v2 分层示例。');
  if(!Object.hasOwn(assetNames,type))throw Error('请选择示例的预设用途。');
  const next=structuredClone(project),roots=next.bones?.filter(node=>!node.parent);
  if(roots?.length!==1)throw Error('示例必须有且仅有一个根节点。');
  let root=roots[0];
  // A skeletal root may carry real pelvis motion and skin weights. Add an
  // identity parent instead of changing that bone's type or animation IDs.
  if(!['node','group'].includes(root.kind)){
    const id=fresh(next.bones,'preset_root');root.parent=id;
    root={id,name:presetRootNames[type],kind:'group',parent:null,x:0,y:0,tipX:0,tipY:24,locked:false,visible:true};
    next.bones.unshift(root);
  }
  root.preset={...(root.preset||{}),type};root.name=presetRootNames[type];
  for(const node of next.bones)node.kind??='bone';
  delete next.assetType;
  const errors=validateProject(next);if(errors.length)throw Error(errors[0]);
  return next;
}
export const nodeNames={node:'节点',group:'二维节点',bone:'骨骼',sprite:'图片',anchor:'挂点',emitter:'粒子',trail:'拖尾'};
export const nodeIcons={node:'node',group:'axes',bone:'bone',sprite:'image',anchor:'fit',emitter:'sparkles',trail:'brush'};
// Editor node types are independent of the asset category and active tool.
export const nodeTypeCatalog=Object.freeze([
  {kind:'node',name:'基础节点',className:'Node',parentKind:null,extends:null,summary:'组织节点，不包含位置、旋转或缩放',description:'最基础的节点，只有名称和父子层级。它不显示图片、不接受变换或姿势关键帧。其下的 Node2D 开始独立的二维变换与透明度继承链。',keywords:'逻辑 基础 空节点 容器'},
  {kind:'group',name:'二维节点',className:'Node2D',parentKind:'node',extends:'Node',summary:'提供二维位置、旋转、缩放与透明度',description:'继承 Node，增加二维变换。连续的 Node2D 子节点会继承变换；中间的基础 Node 会断开变换与透明度继承。可在时间轴为这个节点添加关键帧。',keywords:'分组 场景 transform'},
  {kind:'sprite',name:'图片节点',className:'Sprite2D',summary:'显示图片，可继续拆分、绑定与蒙皮',description:'承载一张图片。可以现在导入，也可以先创建空节点，再在检查器指定贴图；需要柔性变形时再添加蒙皮。',keywords:'图层 素材 贴图 texture image'},
  {kind:'bone',name:'骨骼节点',className:'Bone2D',summary:'控制关节，驱动绑定图片或蒙皮',description:'定义一个关节及其朝向。将图片作为子节点可做刚性动作；绑定蒙皮后可控制衣摆、头发等柔性部位。',keywords:'关节 绑定 骨架 rig skeleton'},
  {kind:'anchor',name:'挂点节点',className:'Marker2D',summary:'标记武器、特效与游戏逻辑的连接位置',description:'提供一个可动画化的位置标记，本身不显示图片。游戏端可用节点 ID 获取它的位置，用于武器、粒子或发射点。',keywords:'标记 定位 socket attachment position'},
  {kind:'emitter',name:'粒子节点',className:'Particles2D',summary:'制作火花、烟雾、尘埃等粒子效果',description:'创建粒子发射器，并在当前动作中添加发射时段。可在检查器调整数量、速度、颜色与随机种子。',keywords:'发射器 烟雾 火花 特效 vfx emitter'},
  {kind:'trail',name:'刀光 / 光带',className:'Trail2D',summary:'沿节点的运动留下连续光带',description:'跟随节点运动生成光带。通常添加在武器或挂点下，将位置放在刀尖，再通过动作驱动它移动。',keywords:'拖尾 轨迹 丝带 特效 vfx ribbon slash'}
].map(type=>type.parentKind!==undefined?type:{...type,parentKind:'group',extends:'Node2D'}));
export function findNodeTypes(query='',folded=null){
  const terms=String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matched=nodeTypeCatalog.filter(type=>terms.every(term=>[type.kind,type.name,type.className,type.summary,type.keywords].join(' ').toLowerCase().includes(term)));
  if(terms.length||!folded?.size)return matched;
  return matched.filter(type=>{
    let parent=type.parentKind;
    while(parent){
      if(folded.has(parent))return false;
      parent=nodeTypeCatalog.find(item=>item.kind===parent)?.parentKind??null;
    }
    return true;
  });
}
export function nodeInheritanceChain(kind){
  const chain=[];let current=nodeTypeCatalog.find(item=>item.kind===kind);
  while(current){chain.push(current.className);current=current.parentKind?nodeTypeCatalog.find(item=>item.kind===current.parentKind):null;}
  return chain;
}
export function nodeCreationSupport(p,kind,parentId){
  const fail=reason=>({allowed:false,reason});
  if(!isPresetProject(p))return fail('当前文档不是有效的预设。请打开当前格式的预设工程。');
  if(!Object.hasOwn(nodeNames,kind))return fail('请选择有效的节点类型。');
  if(parentId!==undefined){
    const parent=nodeOf(p,parentId);
    if(!parent)return fail('请选择父节点。');
    if(isInstanceChild(parent))return fail('当前父节点属于引用预设的只读内容。请选择实例根节点，或打开源预设添加。');
    const seen=new Set();let item=parent;
    while(item&&!seen.has(item.id)){
      if(item.locked)return fail('父节点或上级已锁定，请先解锁或选择其他父节点。');
      seen.add(item.id);item=nodeOf(p,item.parent);
    }
  }
  return {allowed:true,reason:''};
}
export const nodeOf=(p,id)=>p.bones.find(n=>n.id===id);
const copy=x=>structuredClone(x);
export function fresh(list,raw){
  const taken=new Set(list.map(v=>v.id??v));
  let stem=String(raw).trim().replace(/[^A-Za-z0-9_]/g,'_').slice(0,60)||'item';
  if(!/^[a-zA-Z]/.test(stem)||stem in Object.prototype)stem='n_'+stem;
  let id=stem;for(let i=2;taken.has(id);i++)id=stem+'_'+i;
  return id;
}
export function subtree(p,id){
  const nodes=new Set([id]);
  for(const parent of nodes)for(const n of p.bones)if(n.parent===parent)nodes.add(n.id);
  return nodes;
}
export function orderedNodes(p,query='',folded=new Set(),accept=null){
  const q=query.trim().toLowerCase(),items=[],filtering=!!(q||accept),show=new Set(),matches=new Set();
  const byId=new Map(),byParent=new Map(),placements=instancePlacementParents(p);
  const parentOf=node=>placements.get(node.parent)??node.parent;
  for(const node of p.bones){
    if(placements.has(node.id))continue;
    byId.set(node.id,node);
    const parent=parentOf(node);
    if(!byParent.has(parent))byParent.set(parent,[]);
    byParent.get(parent).push(node);
  }
  // Apply both filters to the same node. Ancestors provide context only.
  if(filtering)for(const n of byId.values()){
    if(accept&&!accept(n)||q&&!(n.id+' '+n.name).toLowerCase().includes(q))continue;
    matches.add(n.id);
    let item=n;while(item&&!show.has(item.id)){show.add(item.id);item=byId.get(parentOf(item));}
  }
  const visit=(node,depth)=>{
    if(filtering&&!show.has(node.id))return;
    const children=byParent.get(node.id)||[],closed=!filtering&&folded.has(node.id);
    const folder=filtering?children.some(child=>show.has(child.id)):!!children.length;
    items.push({node,parentId:parentOf(node),depth,folder,closed,contextOnly:filtering&&!matches.has(node.id)});
    if(!closed)children.forEach(n=>visit(n,depth+1));
  };
  p.bones.filter(n=>!n.parent).forEach(n=>visit(n,0));
  return items;
}
export function newAsset(type,name,width,height,empty,{rootKind='node',rootName,rootOrigin}={}){
  if(!Object.hasOwn(assetNames,type)||![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=8192))throw Error('画布宽高需要在 1 至 8192 像素之间。');
  if(!VALID_NODE_KINDS.includes(rootKind))throw Error('请选择有效的预设根节点类型。');
  const p={format:'atelier-motion',version:2,renderMode:'layers',id:'preset_'+crypto.randomUUID(),name:String(name??'').trim()||'未命名'+assetNames[type]+'预设',
      canvas:{width,height},textures:{},
      bones:[],layers:[],parts:[],references:[],mesh:{vertices:[],triangles:[]},appearance:'normal',appearances:{normal:{name:'默认外观',texture:null}},
      animations:[{id:'idle',name:'空动画',duration:type==='scene'?6:2,loop:true,tracks:{},events:[]}]};
  const label=typeof rootName==='string'&&rootName.trim()?rootName.trim():nodeClassName(rootKind);
  const rx=Number.isFinite(rootOrigin?.x)?rootOrigin.x:width/2,ry=Number.isFinite(rootOrigin?.y)?rootOrigin.y:height/2;
  const root=addNode(p,rootKind,null,label,'root',rx,ry);
  root.preset={type};
  if(rx===0&&ry===0)root.preset.placementOrigin='zero';
  return p;
}
export const newPreset=newAsset;
export function addNode(p,kind,parent,name,id,x,y){
  const hasParent=parent!==null&&parent!==undefined;
  if(!Object.hasOwn(nodeNames,kind)||hasParent&&!nodeOf(p,parent))throw Error('无效节点或父级。');
  if(!hasParent&&p.bones.length)throw Error('预设只能有一个根节点。请为新节点选择父节点。');
  if(!p.bones.length&&!VALID_NODE_KINDS.includes(kind))throw Error('预设根节点必须是有效的节点类型。');
  if(hasParent)assertEditableNode(p,parent);
  if(id&&(fresh(p.bones,id)!==id||!id.trim()))throw Error('节点 ID 需以字母开头，仅含英文、数字或下划线且不能重复。');
  if(kind!=='node'&&(!Number.isFinite(x)||!Number.isFinite(y)))throw Error('请填写有效坐标。');
  const n={id:id||fresh(p.bones,kind),name:String(name??'').trim()||nodeClassName(kind),kind,parent:parent??null,visible:true,locked:false};
  if(kind!=='node')Object.assign(n,{x,y,tipX:x,tipY:y+Math.max(12,p.canvas.height*.07)});
  if(kind==='emitter')n.emitter={...emitterDefaults};
  if(kind==='trail')n.trail={...trailDefaults};
  p.bones.push(n);return n;
}
export function addImageNode(p,parent,img,x,y,size){
  const {src,width,height,name}=img||{};
  if(typeof src!=='string'||!src||![width,height].every(n=>Number.isFinite(n)&&n>0))throw Error('请导入具有有效尺寸的图片。');
  const scale=size??Math.min(1,p.canvas.width/width,p.canvas.height/height);
  if(!Number.isFinite(scale)||scale<=0||![width*scale,height*scale].every(n=>Number.isFinite(n)&&n>0))throw Error('图片缩放需要是有效正数。');
  const n=addNode(p,'sprite',parent,name,'',x,y);
  const tid=fresh(Object.keys(p.textures),'tex_'+n.id),id=fresh(p.layers,n.id);
  p.textures[tid]={src,width,height,name};
  p.layers.push({id,bone:n.id,z:Math.max(0,...p.layers.map(l=>l.z))+1,name,texture:tid,visible:true,locked:false,appearanceLinked:false,rotation:0,opacity:1,
    x:x-width*scale/2,y:y-height*scale/2,width:width*scale,height:height*scale,rect:{x:0,y:0,width,height}});
  return n;
}
export function addEmptyImageNode(p,parent,name,id,x,y,empty){
  const support=nodeCreationSupport(p,'sprite',parent);
  if(!support.allowed)throw Error(support.reason);
  if(typeof empty!=='string'||!empty)throw Error('缺少透明贴图资源。');
  const n=addNode(p,'sprite',parent,name,id,x,y),tid=fresh(Object.keys(p.textures),'tex_'+n.id),layerId=fresh(p.layers,n.id);
  p.textures[tid]={src:empty,width:1,height:1,name:'空白贴图',placeholder:true};
  p.layers.push({id:layerId,bone:n.id,z:Math.max(0,...p.layers.map(l=>l.z))+1,name:n.name,texture:tid,visible:true,locked:false,
    appearanceLinked:false,rotation:0,opacity:1,x:x-32,y:y-32,width:64,height:64,rect:{x:0,y:0,width:1,height:1}});
  return n;
}
export function changeParent(p,id,parent){
  const n=nodeOf(p,id);
  assertEditableNode(p,n);assertEditableNode(p,parent);
  if(!n||n.locked||!n.parent)throw Error('无法移动根节点或锁定节点。');
  if(!nodeOf(p,parent)||subtree(p,id).has(parent))throw Error('不能把节点移动到自己或子节点下。');
  n.parent=parent;
}
// Selections may contain a parent together with its descendants. Structural
// edits act once on the highest selected roots, preserving their tree order.
export function selectedBranchRoots(p,ids=[]){
  const selected=new Set(ids.filter(id=>nodeOf(p,id)));
  return p.bones.filter(node=>{
    if(!selected.has(node.id))return false;
    const seen=new Set();let parent=nodeOf(p,node.parent);
    while(parent&&!seen.has(parent.id)){
      if(selected.has(parent.id))return false;
      seen.add(parent.id);parent=nodeOf(p,parent.parent);
    }
    return true;
  }).map(node=>node.id);
}
function selectionNodes(p,ids){
  if(!Array.isArray(ids)||!ids.length)throw Error('请先选择节点。');
  const unique=[...new Set(ids)],nodes=unique.map(id=>nodeOf(p,id));
  if(nodes.some(node=>!node))throw Error('所选节点已不存在，请重新选择。');
  return nodes;
}
function hasLockedAncestor(p,node){
  const seen=new Set();let parent=nodeOf(p,node.parent);
  while(parent&&!seen.has(parent.id)){
    if(parent.locked)return true;
    seen.add(parent.id);parent=nodeOf(p,parent.parent);
  }
  return false;
}
function editableBranches(p,ids,operation){
  const nodes=selectionNodes(p,ids),roots=selectedBranchRoots(p,ids),all=new Set();
  if(!isPresetProject(p))throw Error('请打开有效的当前格式预设。');
  if(nodes.some(node=>!node.parent))throw Error('场景根节点不能移动、复制或删除。');
  for(const id of roots)for(const child of subtree(p,id))all.add(child);
  const members=p.bones.filter(node=>all.has(node.id));
  if(members.some(node=>isInstanceChild(node)||isSceneInstance(node)))throw Error('分支包含引用预设，请从实例设置管理。');
  if(members.some(node=>node.locked)||nodes.some(node=>hasLockedAncestor(p,node))||p.layers?.some(layer=>all.has(layer.bone)&&layer.locked))throw Error('分支或上级包含锁定节点、图层，请先解锁。');
  if(operation==='delete'){
    requireSubEmitterUsersOutside(p.bones,all);
    if(p.animations.some(a=>a.contactConstraints?.some(c=>all.has(c.bone)))||Object.values(p.rig?.chains||{}).some(c=>[c.upper,c.lower,c.end].some(id=>all.has(id))))throw Error('节点已被接地约束引用。');
    const remaining=p.layers.filter(layer=>!all.has(layer.bone));
    if(remaining.some(layer=>layer.skin?.weights.some(row=>row.some(weight=>all.has(weight.bone)))))throw Error('其他图层仍在引用所选节点的蒙皮权重。');
    if(remaining.some(layer=>all.has(layer.appearanceRoot)))throw Error('其他图层仍在引用所选预设的外观，请先调整图层的外观来源。');
  }
  return {roots,all};
}
export function branchEditError(p,ids,operation){
  try{editableBranches(p,ids,operation);return '';}catch(error){return error.message;}
}
function atomicAssetChange(p,action){
  const next=copy(p),result=action(next),errors=validateProject(next);
  if(errors.length)throw Error(errors[0]);
  Object.assign(p,next);return result;
}
function reparentPlan(p,ids,parentId){
  const plan=editableBranches(p,ids,'reparent'),parent=nodeOf(p,parentId);
  if(!parent)throw Error('目标父节点不存在。');
  assertEditableNode(p,parent);
  if(parent.locked||hasLockedAncestor(p,parent))throw Error('目标父级已锁定，请先解锁。');
  if(plan.all.has(parentId))throw Error('不能把节点移动到自己或子节点下。');
  return plan;
}
export function reparentNodeError(p,ids,parentId){
  try{reparentPlan(p,ids,parentId);return '';}catch(error){return error.message;}
}
export function reparentNodes(p,ids,parentId){
  reparentPlan(p,ids,parentId);
  return atomicAssetChange(p,next=>{
    const {roots}=reparentPlan(next,ids,parentId);
    for(const id of roots)nodeOf(next,id).parent=parentId;
    return roots;
  });
}
export function setNodesLocked(p,ids,locked){
  selectionNodes(p,ids).forEach(node=>assertEditableNode(p,node));
  return atomicAssetChange(p,next=>{
    const nodes=selectionNodes(next,ids);nodes.forEach(node=>{assertEditableNode(next,node);node.locked=!!locked;});
    return nodes.map(node=>node.id);
  });
}
export function previewNodeTypeChange(p,id,toKind){
  const fail=reason=>({allowed:false,changed:false,destructive:false,fromKind:null,toKind,fromClass:'',toClass:VALID_NODE_KINDS.includes(toKind)?nodeClassName(toKind):'',kept:[],removed:[],warnings:[],blockers:[reason]});
  if(!isPresetProject(p))return fail('请打开有效的当前格式预设。');
  const node=nodeOf(p,id);
  if(!node)return fail('节点已不存在，请重新选择。');
  if(!VALID_NODE_KINDS.includes(toKind))return fail('请选择有效的目标节点类型。');
  const fromKind=node.kind||'bone',fromClass=nodeClassName(fromKind),toClass=nodeClassName(toKind);
  if(fromKind===toKind)return {allowed:true,changed:false,destructive:false,fromKind,toKind,fromClass,toClass,kept:['节点当前已是 '+toClass],removed:[],warnings:[],blockers:[]};
  const blockers=[],removed=[],warnings=[],kept=['节点标识、名称与父子层级'];
  if(!node.parent)kept.push('预设用途声明（'+assetNames[typeOf(p)]+'）');
  if(isInstanceChild(node))blockers.push('这是引用预设的只读子节点，请打开源预设或先解除引用后再更改类型。');
  if(isSceneInstance(node))blockers.push('引用实例根节点必须保持为 Node2D；请先解除引用后再更改类型。');
  if(node.locked||hasLockedAncestor(p,node))blockers.push('节点或上级已锁定，请先解锁后再更改类型。');
  if(fromKind==='emitter'&&toKind!=='emitter'&&p.bones.some(b=>b.id!==id&&b.emitter?.subEmitter?.target===id))blockers.push('有其他节点将此节点用作子发射器，请先解除绑定。');
  const ownLayers=(p.layers||[]).filter(layer=>layer.bone===id&&!layer.carrier);
  const externalWeights=(p.layers||[]).filter(layer=>layer.bone!==id&&layer.skin?.weights?.some(row=>row.some(weight=>weight.bone===id)));
  const contactClips=(p.animations||[]).filter(a=>a.contactConstraints?.some(c=>c.bone===id));
  const rigChains=Object.entries(p.rig?.chains||{}).filter(([,c])=>[c.upper,c.lower,c.end].includes(id)).map(([k])=>k);
  const poseTrackClips=(p.animations||[]).filter(a=>a.tracks?.[id]?.length);
  const poseKeyCount=poseTrackClips.reduce((sum,a)=>sum+a.tracks[id].length,0);
  const effectClips=(p.animations||[]).filter(a=>a.effects?.[id]?.length);
  const effectWindowCount=effectClips.reduce((sum,a)=>sum+a.effects[id].length,0);
  const propTrackEntries=(p.animations||[]).flatMap(a=>Object.keys(a.propertyTracks?.[id]||{}));
  const spatialChildren=(p.bones||[]).filter(child=>child.parent===id&&isSpatialNode(child));
  const fromSpatial=isSpatialNode(node),toSpatial=toKind!=='node';
  if((contactClips.length||rigChains.length)&&toKind!=='bone'){
    blockers.push('此节点正被接地约束或骨架链引用，无法更改为非骨骼节点。');
  }
  if(fromSpatial&&!toSpatial){
    if(ownLayers.length)blockers.push('此节点拥有 '+ownLayers.length+' 个图片附件，无法直接转为非空间 Node；请先移动或删除图片附件。');
    if(externalWeights.length)blockers.push('其他图层（'+externalWeights.map(l=>l.name).slice(0,3).join('、')+'）的蒙皮权重正在引用此节点，无法转为非空间 Node。');
    if(node.setupTransform)removed.push('初始二维变换（位移、旋转、缩放）');
    if(node.editorPlacement)removed.push('编辑器摆放偏移');
    if(poseKeyCount)removed.push(poseTrackClips.length+' 个动作中的 '+poseKeyCount+' 个姿势关键帧');
    if(spatialChildren.length)warnings.push('Node 会断开父子间的二维变换与透明度继承；下方的 '+spatialChildren.length+' 个空间节点将独立计算变换。');
    else warnings.push('Node 不包含二维坐标与变换，也不接受姿势关键帧。');
  }else if(!fromSpatial&&toSpatial){
    warnings.push('节点将获得二维变换与透明度能力，默认轴心位于父节点或画布中心。');
    if(spatialChildren.length)warnings.push('转换后，下方的 '+spatialChildren.length+' 个空间子节点将开始继承该节点的变换与透明度。');
  }else if(fromSpatial&&toSpatial){
    kept.push('轴心坐标与二维变换');
    if(node.setupTransform)kept.push('初始二维变换');
    if(ownLayers.length)kept.push(ownLayers.length+' 个图片附件');
    if(poseKeyCount)kept.push(poseTrackClips.length+' 个动作的 '+poseKeyCount+' 个姿势关键帧');
    if(externalWeights.length)kept.push(externalWeights.length+' 个图层的蒙皮权重引用');
    if(node.editorPlacement&&toKind!=='group')removed.push('Node2D 专用的编辑器摆放偏移');
  }
  if(fromKind==='emitter'&&toKind!=='emitter'){
    removed.push('粒子发射器参数配置');
    if(effectWindowCount)removed.push(effectClips.length+' 个动作中的 '+effectWindowCount+' 个发射时段');
    if(propTrackEntries.length)removed.push(propTrackEntries.length+' 条粒子属性动画轨道');
  }
  if(fromKind==='trail'&&toKind!=='trail'){
    removed.push('刀光 / 光带参数配置');
    if(effectWindowCount)removed.push(effectClips.length+' 个动作中的 '+effectWindowCount+' 个光带时段');
    if(propTrackEntries.length)removed.push(propTrackEntries.length+' 条光带属性动画轨道');
  }
  if(!['emitter','trail'].includes(toKind)&&(node.fxMaterial||(p.animations||[]).some(a=>a.fxKeys?.['node:'+id])))removed.push('特效材质和参数关键帧');
  if((toKind==='emitter'||toKind==='trail')&&fromKind!==toKind){
    warnings.push('将初始化默认的'+(toKind==='emitter'?'粒子发射器':'刀光 / 光带')+'参数。');
  }
  return {allowed:!blockers.length,changed:true,destructive:removed.length>0,fromKind,toKind,fromClass,toClass,kept,removed,warnings,blockers};
}
export function changeNodeType(p,id,toKind,{allowDestructive=false}={}){
  const preview=previewNodeTypeChange(p,id,toKind);
  if(!preview.allowed)throw Error(preview.blockers[0]);
  if(!preview.changed)return preview;
  if(preview.destructive&&!allowDestructive)throw Error('更改节点类型将移除不兼容的属性（'+preview.removed.join('、')+'），请确认后再执行。');
  return atomicAssetChange(p,next=>{
    const node=nodeOf(next,id),fromKind=node.kind||'bone',fromSpatial=isSpatialNode(node),toSpatial=toKind!=='node';
    const wasDefaultName=node.name===nodeClassName(fromKind);
    node.kind=toKind;
    if(wasDefaultName)node.name=nodeClassName(toKind);
    if(fromSpatial&&!toSpatial){
      for(const key of ['x','y','tipX','tipY','rotation','sx','sy','opacity','setupTransform','editorPlacement','emitter','trail','skin','mesh'])delete node[key];
      for(const a of next.animations||[]){
        if(a.tracks)delete a.tracks[id];
        if(a.effects)delete a.effects[id];
        if(a.propertyTracks)delete a.propertyTracks[id];
      }
    }else if(!fromSpatial&&toSpatial){
      const parent=nodeOf(next,node.parent),origin=sceneOrigin(next);
      const x=isSpatialNode(parent)&&Number.isFinite(parent.x)?parent.x:origin.x;
      const y=isSpatialNode(parent)&&Number.isFinite(parent.y)?parent.y:origin.y;
      Object.assign(node,{x,y,tipX:x,tipY:y+Math.max(12,next.canvas.height*.07)});
    }
    if(fromKind==='emitter'&&toKind!=='emitter'){
      delete node.emitter;
      for(const a of next.animations||[]){
        if(a.effects)delete a.effects[id];
        if(a.propertyTracks)delete a.propertyTracks[id];
      }
    }
    if(fromKind==='trail'&&toKind!=='trail'){
      delete node.trail;
      for(const a of next.animations||[]){
        if(a.effects)delete a.effects[id];
        if(a.propertyTracks)delete a.propertyTracks[id];
      }
    }
    if(toKind!=='group'&&node.editorPlacement)delete node.editorPlacement;
    if(!['emitter','trail'].includes(toKind)){
      delete node.fxMaterial;
      for(const a of next.animations)if(a.fxKeys){
        delete a.fxKeys['node:'+id];
        if(!Object.keys(a.fxKeys).length)delete a.fxKeys;
      }
    }
    if(toKind==='emitter'&&!node.emitter)node.emitter={...emitterDefaults};
    if(toKind==='trail'&&!node.trail)node.trail={...trailDefaults};
    return preview;
  });
}
// An embedded material belongs to its field. A published material stays shared.
function duplicateEmbeddedMaterial(scene,item){
  const link=item.fxMaterial;
  if(!link||!Object.hasOwn(scene.fxEmbedded||{},link.id)||!scene.fxEmbedded[link.id])return;
  const id='mat_'+crypto.randomUUID().replaceAll('-','');
  scene.fxMaterials[id]=copy(scene.fxMaterials[link.id]);
  scene.fxEmbedded[id]=true;
  link.id=id;
}
function remapSubEmitter(node,mapping,replaceMissing=false){
  const binding=node.emitter?.subEmitter;
  if(!binding)return;
  if(mapping.has(binding.target))binding.target=mapping.get(binding.target);
  else if(replaceMissing)delete node.emitter.subEmitter;
}
function requireSubEmitterUsersOutside(bones,removed){
  if(bones.some(n=>!removed.has(n.id)&&removed.has(n.emitter?.subEmitter?.target)))throw Error('有其他节点将此节点用作子发射器，请先解除绑定。');
}
export function duplicateBranches(p,ids){
  editableBranches(p,ids,'copy');
  return atomicAssetChange(p,next=>{
    const {roots,all}=editableBranches(next,ids,'copy'),mapping=new Map();
    const originals=next.bones.filter(node=>all.has(node.id));
    for(const node of originals){
      const id=fresh(next.bones,node.id+'_copy');mapping.set(node.id,id);
      next.bones.push({...copy(node),id,name:node.name+(roots.includes(node.id)?' 副本':'')});
    }
    const drawOrder=[...next.layers.filter(layer=>all.has(layer.bone)).map((layer,index)=>({kind:'layer',id:layer.id,z:layer.z,index})),
      ...originals.filter(node=>node.emitter||node.trail).map((node,index)=>({kind:'fx',id:node.id,z:(node.emitter??node.trail).z??0,index}))]
      .sort((a,b)=>a.z-b.z||(a.kind===b.kind?a.index-b.index:a.kind==='layer'?-1:1));
    const top=Math.max(0,...next.layers.map(layer=>layer.z),...next.bones.map(node=>node.emitter?.z??node.trail?.z??0))+1;
    const depths=new Map(drawOrder.map((item,index)=>[item.kind+':'+item.id,top+index]));
    for(const [from,to] of mapping){
      const node=nodeOf(next,to);node.parent=mapping.get(node.parent)??node.parent;
      remapSubEmitter(node,mapping);
      duplicateEmbeddedMaterial(next,node);
      if(node.emitter||node.trail)(node.emitter??node.trail).z=depths.get('fx:'+from);
      for(const animation of next.animations){
        if(animation.tracks?.[from])animation.tracks[to]=copy(animation.tracks[from]);
        if(animation.effects?.[from])animation.effects[to]=copy(animation.effects[from]);
        if(animation.propertyTracks?.[from])animation.propertyTracks[to]=copy(animation.propertyTracks[from]);
        copyFxKeys(animation,'node',from,to);
      }
    }
    for(const layer of next.layers.slice().filter(layer=>all.has(layer.bone))){
      const duplicate=copy(layer);duplicate.id=fresh(next.layers,layer.id+'_copy');duplicate.name+=' 副本';duplicate.bone=mapping.get(layer.bone);duplicate.z=depths.get('layer:'+layer.id);
      if(duplicate.skin)for(const row of duplicate.skin.weights)for(const weight of row)weight.bone=mapping.get(weight.bone)??weight.bone;
      if(duplicate.appearanceRoot)duplicate.appearanceRoot=mapping.get(duplicate.appearanceRoot)??duplicate.appearanceRoot;
      duplicateEmbeddedMaterial(next,duplicate);
      next.layers.push(duplicate);
      for(const animation of next.animations){
        if(animation.imageTracks?.[layer.id])animation.imageTracks[duplicate.id]=copy(animation.imageTracks[layer.id]);
        copyFxKeys(animation,'layer',layer.id,duplicate.id);
      }
    }
    return roots.map(id=>mapping.get(id));
  });
}
export function deleteBranches(p,ids){
  editableBranches(p,ids,'delete');
  return atomicAssetChange(p,next=>{
    const {roots,all}=editableBranches(next,ids,'delete'),parent=nodeOf(next,roots[0]).parent;
    next.layers=next.layers.filter(layer=>!all.has(layer.bone));next.bones=next.bones.filter(node=>!all.has(node.id));
    retainImageTracks(next.animations,next.layers);
    retainFxKeys(next.animations,next.bones,next.layers);
    for(const animation of next.animations)for(const id of all){if(animation.tracks)delete animation.tracks[id];if(animation.effects)delete animation.effects[id];if(animation.propertyTracks)delete animation.propertyTracks[id];}
    if(all.has(next.selectedBone))next.selectedBone=parent;
    if(!next.layers.some(layer=>layer.id===next.selectedLayer))next.selectedLayer=(next.layers.find(layer=>!layer.carrier)||next.layers[0])?.id||null;
    return parent;
  });
}
// Only selected local layers receive new depth values. Existing FX and inherited
// layers keep their exact z, so changing a local layer cannot rewrite caches.
export function reorderLayers(p,layerIds,options={}){
  if(p.renderMode!=='layers'||!Array.isArray(layerIds)||!layerIds.length)throw Error('请先选择图层。');
  const ids=new Set(layerIds),byId=new Map(p.layers.map(layer=>[layer.id,layer]));
  for(const id of ids){
    const layer=assertEditableLayer(p,id);
    if(!layer||layer.carrier)throw Error('请选择可编辑图层。');
    const node=nodeOf(p,layer.bone);
    if(layer.locked||node?.locked||node&&hasLockedAncestor(p,node))throw Error('图层或所属节点已锁定，请先解锁。');
  }
  if(options.targetId&&(!byId.has(options.targetId)||byId.get(options.targetId).carrier))throw Error('目标图层不存在。');
  if(options.targetId&&ids.has(options.targetId))return [...ids];
  if(options.targetId&&!['before','after'].includes(options.side))throw Error('请选择目标图层之前或之后。');
  if(!options.targetId&&!['forward','backward','front','back'].includes(options.direction))throw Error('无效的图层排序操作。');
  return atomicAssetChange(p,next=>{
    const stack=[...next.layers.filter(layer=>!layer.carrier).map((layer,index)=>({kind:'layer',id:layer.id,z:layer.z,index})),
      ...next.bones.filter(node=>node.emitter||node.trail).map((node,index)=>({kind:'fx',id:node.id,z:(node.emitter??node.trail).z??0,index}))]
      .sort((a,b)=>a.z-b.z||(a.kind===b.kind?a.index-b.index:a.kind==='layer'?-1:1));
    const isSelected=item=>item.kind==='layer'&&ids.has(item.id),selected=stack.filter(isSelected),order=stack.slice();
    if(options.targetId||['front','back'].includes(options.direction)){
      const rest=order.filter(item=>!isSelected(item));
      const index=options.targetId?rest.findIndex(item=>item.kind==='layer'&&item.id===options.targetId)+(options.side==='after'?1:0):options.direction==='front'?rest.length:0;
      rest.splice(index,0,...selected);order.splice(0,order.length,...rest);
    }else{
      for(const item of options.direction==='forward'?selected.slice().reverse():selected){
        const index=order.indexOf(item),step=options.direction==='forward'?1:-1;
        let target=index+step;while(target>=0&&target<order.length&&(order[target].kind!=='layer'||isSelected(order[target])))target+=step;
        if(target<0||target>=order.length)continue;
        order.splice(index,1);order.splice(target,0,item);
      }
    }
    if(order.every((item,index)=>item===stack[index]))return selected.map(item=>item.id);
    for(let start=0;start<order.length;start++){
      if(!isSelected(order[start]))continue;
      let end=start+1;while(end<order.length&&isSelected(order[end]))end++;
      const before=order[start-1],after=order[end],count=end-start;
      const lo=before?.z,hi=after?.z;
      for(let index=0;index<count;index++){
        let z;
        if(before&&after){
          if(lo>hi||lo===hi&&before.kind==='fx')throw Error('相邻只读层的深度相同，无法在此处插入；请换一个相邻位置。');
          z=lo===hi?lo:lo+(hi-lo)*(index+1)/(count+1);
          if(lo!==hi&&!(z>lo&&z<hi))throw Error('图层深度过于接近，请调整相邻位置后重试。');
        }else if(before)z=lo+index+1;
        else if(after)z=hi-count+index;
        else z=index;
        if(!Number.isFinite(z))throw Error('图层深度超出有效范围。');
        next.layers.find(layer=>layer.id===order[start+index].id).z=z;
      }
      start=end-1;
    }
    // Array order only breaks ties between equally deep layers. Reinsert the
    // selected layers alone; every inherited layer keeps its relative cache
    // order even when the source's storage order differs from its z order.
    const layersById=new Map(next.layers.map(layer=>[layer.id,layer]));
    const remaining=next.layers.filter(layer=>!ids.has(layer.id));
    for(const item of order.filter(isSelected).reverse()){
      const layer=layersById.get(item.id),position=order.indexOf(item);
      const after=order.slice(position+1).find(other=>other.kind==='layer'&&layersById.get(other.id).z===layer.z);
      const index=after?remaining.indexOf(layersById.get(after.id)):remaining.length;
      remaining.splice(index<0?remaining.length:index,0,layer);
    }
    next.layers=remaining;
    return selected.map(item=>item.id);
  });
}
export function deleteBranch(p,id){
  const n=nodeOf(p,id),ids=subtree(p,id);
  assertEditableNode(p,n);
  if(!n?.parent)throw Error('根节点不可删除。');
  const own=p.bones.filter(b=>ids.has(b.id));
  if(own.some(b=>b.locked)||p.layers.some(l=>ids.has(l.bone)&&l.locked))throw Error('请先解锁要删除的节点和图层。');
  if(p.animations.some(a=>a.contactConstraints?.some(c=>ids.has(c.bone)))||Object.values(p.rig?.chains||{}).some(c=>[c.upper,c.lower,c.end].some(b=>ids.has(b))))throw Error('节点已被接地约束引用。');
  const keep=p.layers.filter(l=>!ids.has(l.bone));
  if(keep.some(l=>l.skin?.weights.some(row=>row.some(w=>ids.has(w.bone)))))throw Error('其他图层仍在引用这个节点的蒙皮权重。');
  if(keep.some(l=>ids.has(l.appearanceRoot)))throw Error('其他图层仍在引用这个预设的外观，请先调整图层的外观来源。');
  requireSubEmitterUsersOutside(p.bones,ids);
  p.layers=keep;p.bones=p.bones.filter(b=>!ids.has(b.id));
  retainImageTracks(p.animations,keep);
  retainFxKeys(p.animations,p.bones,keep);
  for(const a of p.animations)for(const i of ids){if(a.tracks)delete a.tracks[i];if(a.effects)delete a.effects[i];if(a.propertyTracks)delete a.propertyTracks[i];}
  if(ids.has(p.selectedBone))p.selectedBone=n.parent;
  if(!keep.some(l=>l.id===p.selectedLayer))p.selectedLayer=keep[0]?.id||null;
  return n.parent;
}
function copyFxKeys(clip,kind,from,to){
  const keys=clip.fxKeys?.[kind+':'+from];
  if(keys)clip.fxKeys[kind+':'+to]=copy(keys);
}
export function duplicateBranch(p,id){
  const branch=subtree(p,id),root=nodeOf(p,id);
  assertEditableNode(p,root);
  if(!root?.parent||p.bones.some(n=>branch.has(n.id)&&n.locked))throw Error('请选择未锁定的非根节点或分组。');
  const ids=new Map();
  for(const n of p.bones.slice())if(branch.has(n.id)){
    const nid=fresh(p.bones,n.id+'_copy');ids.set(n.id,nid);
    p.bones.push({...copy(n),id:nid,name:n.name+(n===root?' 副本':'')});
  }
  for(const [from,to] of ids){
    const b=nodeOf(p,to);b.parent=ids.get(b.parent)??b.parent;
    remapSubEmitter(b,ids);
    duplicateEmbeddedMaterial(p,b);
    for(const a of p.animations){
      if(a.tracks?.[from])a.tracks[to]=copy(a.tracks[from]);
      if(a.effects?.[from])a.effects[to]=copy(a.effects[from]);
      if(a.propertyTracks?.[from])a.propertyTracks[to]=copy(a.propertyTracks[from]);
      copyFxKeys(a,'node',from,to);
    }
  }
  const z=Math.max(0,...p.layers.map(l=>l.z),...p.bones.map(b=>b.emitter?.z??b.trail?.z??0))+1;
  const drawOrder=[...p.layers.filter(l=>ids.has(l.bone)).map(l=>({id:l.id,layer:true,z:l.z})),
    ...p.bones.filter(b=>ids.has(b.id)&&(b.kind==='emitter'||b.kind==='trail')).map(b=>({id:b.id,layer:false,z:(b.emitter??b.trail).z??0}))]
    .sort((a,b)=>a.z-b.z);
  const layerZ=new Map();
  drawOrder.forEach((item,i)=>{
    if(item.layer)layerZ.set(item.id,z+i);
    else{const n=nodeOf(p,ids.get(item.id));(n.emitter??n.trail).z=z+i;}
  });
  p.layers.filter(l=>ids.has(l.bone)).sort((a,b)=>a.z-b.z).forEach((l,i)=>{
    const item=copy(l);item.id=fresh(p.layers,l.id+'_copy');item.z=layerZ.get(l.id);item.bone=ids.get(l.bone);item.name+=' 副本';
    if(item.skin)for(const row of item.skin.weights)for(const w of row)w.bone=ids.get(w.bone)??w.bone;
    if(item.appearanceRoot)item.appearanceRoot=ids.get(item.appearanceRoot)??item.appearanceRoot;
    duplicateEmbeddedMaterial(p,item);
    p.layers.push(item);
    for(const animation of p.animations){
      if(animation.imageTracks?.[l.id])animation.imageTracks[item.id]=copy(animation.imageTracks[l.id]);
      copyFxKeys(animation,'layer',l.id,item.id);
    }
  });
  return ids.get(id);
}
function compileInsertedTrack(b,a,targetDuration,at,repeat){
  const src=a.tracks?.[b.id];if(!src?.length)return null;
  const keys=[];
  const put=(time,v)=>{if(time>targetDuration+1e-8)return;
    const k={...v,time:Math.min(time,targetDuration)};
    if(keys.length&&Math.abs(keys.at(-1).time-k.time)<1e-7)keys.pop();
    keys.push(k);
  };
  // The runtime wraps a looping clip at exactly its duration. An explicitly
  // authored end key still defines the motion approaching that boundary.
  const endpoint=t=>samplePose({bones:[b]},a.loop&&t===a.duration&&src.at(-1).time===a.duration?{...a,loop:false}:a,t)[b.id];
  const section=len=>{
    const initial=src[0].time===0?copy(src[0]):{easing:'linear'};
    const points=new Map([[0,{...initial,...endpoint(0),time:0}]]);
    for(const k of src)if(k.time>0&&k.time<len)points.set(k.time,copy(k));
    points.set(len,{...endpoint(len),time:len,easing:'linear'});
    // Retain exact timing when the host cuts a source interval or a loop
    // seam. Normalized cubic sub-curves preserve both x and y handles.
    const spans=src.slice(0,-1).map((left,i)=>[left,src[i+1]]);
    if(a.loop&&src.length>1){
      spans.push([{...src.at(-1),time:src.at(-1).time-a.duration},src[0]],
        [src.at(-1),{...src[0],time:src[0].time+a.duration}]);
    }
    for(const [left,right] of spans){
      const lo=Math.max(0,left.time),hi=Math.min(len,right.time),span=right.time-left.time;
      if(hi<=lo||span<=1e-8||(lo===left.time&&hi===right.time))continue;
      for(const piece of sliceEasing(left,(lo-left.time)/span,(hi-left.time)/span)){
        const time=left.time+span*piece.start;
        const key={...endpoint(time),time,easing:piece.easing};
        if(piece.curve)key.curve=[...piece.curve];
        points.set(time,key);
      }
      if(!points.has(hi))points.set(hi,{...endpoint(hi),time:hi,easing:'linear'});
    }
    return [...points.values()].sort((l,r)=>l.time-r.time);
  };
  if(at>0)put(0,endpoint(0));
  for(let offset=at;offset<targetDuration-1e-7;offset+=a.duration){
    const len=Math.min(a.duration,targetDuration-offset);
    const next=repeat&&offset+len<targetDuration-1e-7;
    const sectionKeys=section(len),previous=sectionKeys.at(-2)?.time??0;
    const held=sectionKeys.at(-2)?.easing==='step';
    const guard=next&&!held?Math.min(.00001,a.duration/1000,(len-previous)/2):0;
    for(const k of sectionKeys){
      // A held interval needs no early guard: the next cycle's first key
      // performs its discontinuity at the exact authored cycle boundary.
      if(next&&held&&k.time===len)continue;
      put(offset+(k.time===len?len-guard:k.time),next&&k.time===len?{...k,easing:'step'}:k);
    }
    if(!repeat)break;
  }
  return keys;
}
// Embed an editable copy of a clip. Use a wrapper at the source center for placement.
// Child keys stay local. No hit detection, gameplay triggers or external references.
export function insertEffect(p,fx,{parent,clipId,sourceClip,at=0,x,y,scale=1,repeat=false,returnMapping=false}){
  if(!isPresetProject(fx))throw Error('请选择有效的预设工程。');
  const errors=validateProject(fx);
  if(errors.length)throw Error('预设无法插入 · '+errors[0]);
  const linked=returnMapping&&nodeOf(p,parent)?.sceneInstance;
  if(!linked&&fx.layers.some(l=>l.surface))throw Error('插槽与三角网格动画需要以链接实例插入，请从资源库拖入场景。');
  // Snapshot the source before writing, including when a preset embeds itself.
  fx=copy(fx);
  const target=p.animations.find(a=>a.id===clipId),a=fx.animations.find(a=>a.id===sourceClip)||fx.animations[0];
  if(!target||!a||!nodeOf(p,parent)||![at,x,y,scale].every(Number.isFinite)||at<0||at>=target.duration||scale<.001||scale>100)throw Error('请在片段结束之前插入，检查挂点、坐标、缩放和时间。');
  const unsupported=fxCopyIssue(fx,a,{linked:Boolean(linked)});
  if(unsupported)throw Error(`无法${linked?'嵌套引用':'嵌入'}「${fx.name}」到动作「${target.name||target.id}」 · ${unsupported.message}。请使用独立特效预览与播放。`);
  if(fx.bones.length>(linked?2500:250)||(repeat&&target.duration/a.duration>500))throw Error('特效过大或周期过短，请简化后插入。');
  const repeats=repeat?Math.ceil((target.duration-at)/a.duration):1;
  if(Object.values(a.effects||{}).some(w=>w.length*repeats>512))throw Error('插入后的特效时段过多，请缩短目标动作或减少重复。');
  // Compile all curve restrictions before changing the target. Extremely small
  // slices may be unrepresentable; rejection must leave the preset untouched.
  const compiledTracks=new Map(fx.bones.filter(isSpatialNode).map(b=>[b.id,compileInsertedTrack(b,a,target.duration,at,repeat)]));
  const compiledProperties=compileInsertedPropertyTracks(fx,a,target.duration,at,repeat);
  assertPropertyTrackLimits(target.propertyTracks,compiledProperties);
  // Preserve relative depth across image layers and procedural effect nodes.
  const top=Math.max(0,...p.layers.map(l=>l.z),...p.bones.map(b=>b.emitter?.z??b.trail?.z??0));
  const drawOrder=[...fx.layers.filter(l=>!l.carrier).map(l=>({id:l.id,layer:true,z:l.z})),
    ...fx.bones.filter(b=>b.kind==='emitter'||b.kind==='trail').map(b=>({id:b.id,layer:false,z:(b.emitter??b.trail).z??0}))]
    .sort((l,r)=>l.z-r.z);
  const layerZ=new Map(),nodeZ=new Map();
  drawOrder.forEach((item,i)=>(item.layer?layerZ:nodeZ).set(item.id,top+i+1));
  const origin=sceneOrigin(fx);
  const place=addNode(p,'group',parent,fx.name+' · 实例','',origin.x,origin.y);
  const key={x:x-place.x,y:y-place.y,sx:scale,sy:scale,rotation:0,opacity:1,easing:'linear'};
  // Explicit editor placement survives local copies and save/reopen. Playback
  // continues to use the existing tracks; runtime export removes this hint.
  place.editorPlacement={x:key.x,y:key.y,rotation:0,sx:scale,sy:scale,opacity:1};
  for(const c of p.animations)(c.tracks??={})[place.id]=[{...key,time:0,opacity:0}];
  const end=Math.min(target.duration,at+a.duration),fade=Math.min(.0001,(end-at)/4,at/4||1);
  const track=[...(at>0?[{...key,time:0,opacity:0},...(at>fade?[{...key,time:at-fade,opacity:0}]:[])]:[]),{...key,time:at}];
  if(!repeat&&end<target.duration)track.push({...key,time:end-fade},{...key,time:end,opacity:0});
  if(target.loop)track.push({...key,time:target.duration,opacity:repeat||end>=target.duration?1:0});
  target.tracks[place.id]=track;
  const ids=new Map(),textures=new Map(),sourceRoot=presetRoot(fx);
  for(const [id,texture] of Object.entries(fx.textures)){
    const key=fresh(Object.keys(p.textures),'fx_'+id);
    const local=copy(texture);delete local.fxLinkTexture;
    p.textures[key]=local;textures.set(id,key);
  }
  const materialIds=new Map();
  function remapMaterial(ref){
    if(!materialIds.has(ref.id)){
      const library=p.fxMaterials??={};
      const id=fresh(Object.keys(library),'fx_'+ref.id);
      library[id]=remapFxTextures(fx.fxMaterials[ref.id],textures);materialIds.set(ref.id,id);
    }
    return {...ref,id:materialIds.get(ref.id),overrides:remapFxTextures(ref.overrides,textures)};
  }
  const remapCatalog=catalog=>Object.fromEntries(Object.entries(catalog).map(([id,appearance])=>{
    const result=copy(appearance);if(result?.texture)result.texture=textures.get(result.texture);
    return [id,result];
  }));
  place.preset={...copy(sourceRoot.preset),type:typeOf(fx),appearance:fx.appearance||'normal',
    appearances:remapCatalog(fx.appearances&&Object.keys(fx.appearances).length?fx.appearances:{normal:{name:'默认外观',texture:null}})};
  delete place.preset.placementOrigin;
  // A logical source root cannot carry placement. For an instance only, this
  // explicit Node2D wrapper takes its place and adopts its direct children.
  // The source document stays a true Node. Nested logical Nodes still break
  // CanvasItem inheritance exactly as they do in the original source.
  const logicalRoot=sourceRoot.kind==='node';
  if(logicalRoot&&sourceRoot.hidden)place.hidden=true;
  for(const n of fx.bones)ids.set(n.id,n===sourceRoot&&logicalRoot?place.id:addNode(p,n.kind,place.id,n.name,'',n.x,n.y).id);
  for(const b of fx.bones){
    if(b===sourceRoot&&logicalRoot)continue;
    const n=nodeOf(p,ids.get(b.id));n.parent=ids.get(b.parent)||place.id;
    if(b.hidden)n.hidden=true;
    if(isSpatialNode(b)){n.tipX=b.tipX;n.tipY=b.tipY;}
    if(b.rigidParent)n.rigidParent=true;
    if(b.editorPlacement)n.editorPlacement=copy(b.editorPlacement);
    if(b.setupTransform)n.setupTransform=copy(b.setupTransform);
    if(b!==sourceRoot&&b.preset){
      n.preset=copy(b.preset);
      if(n.preset.appearances)n.preset.appearances=remapCatalog(n.preset.appearances);
    }
    if(b.emitter){n.emitter={...copy(b.emitter),z:nodeZ.get(b.id)};remapSubEmitter(n,ids,true);}
    if(b.trail)n.trail={...copy(b.trail),z:nodeZ.get(b.id)};
    if(b.fxMaterial)n.fxMaterial=remapMaterial(b.fxMaterial);
    for(const cfg of [n.emitter,n.trail])if(cfg?.texture)cfg.texture=textures.get(cfg.texture);
    const windows=a.effects?.[b.id];
    if(windows?.length){
      const copied=[];
      for(let offset=at;offset<target.duration-1e-7;offset+=a.duration){
        const length=Math.min(a.duration,target.duration-offset);
        for(const window of windows){
          const cutoff=Math.min(window.cutoff??a.duration,length);
          if(window.start>=cutoff)continue;
          copied.push({start:offset+window.start,end:offset+Math.min(window.end,length),cutoff:offset+cutoff});
        }
        if(!repeat)break;
      }
      (target.effects??={})[n.id]=copied;
    }
    const keys=compiledTracks.get(b.id);if(keys)target.tracks[n.id]=keys;
    if(compiledProperties[b.id])(target.propertyTracks??={})[n.id]=compiledProperties[b.id];
  }
  const layerMap=new Map(),textureMap=Object.fromEntries(textures);
  for(const src of fx.layers.filter(l=>!l.carrier).sort((a,b)=>a.z-b.z)){
    const l=copy(src);l.id=fresh(p.layers,'fx_'+l.id);l.bone=ids.get(l.bone);l.z=layerZ.get(src.id);
    if(l.surface){
      for(const row of l.surface.weights)for(const w of row)w.bone=ids.get(w.bone);
      if(l.surface.mask)l.surface.mask.bone=ids.get(l.surface.mask.bone);
    }
    if(l.skin)for(const row of l.skin.weights)for(const w of row)w.bone=ids.get(w.bone);
    l.texture=textures.get(l.texture);
    if(l.fxMaterial)l.fxMaterial=remapMaterial(l.fxMaterial);
    if(l.textureOverrides)l.textureOverrides=Object.fromEntries(Object.entries(l.textureOverrides).map(([appearance,texture])=>[appearance,textures.get(texture)]));
    l.appearanceRoot=src.appearanceRoot&&src.appearanceRoot!==sourceRoot.id?ids.get(src.appearanceRoot):place.id;
    p.layers.push(l);
    layerMap.set(src.id,l.id);
    if(a.imageTracks?.[src.id]?.length){
      const {catalog}=getLayerAppearance(fx,src);
      const base={texture:l.texture,rect:l.rect,textureOverrides:Object.fromEntries(Object.entries(catalog).map(([state,entry])=>
        [state,l.textureOverrides?.[state]||(src.appearanceLinked!==false&&textures.get(entry.texture))||l.texture]))};
      const keys=compileInsertedImages(a,src,textureMap,base,target.duration,at,repeat);
      if(keys.length)(target.imageTracks??={})[l.id]=keys;
    }
  }
  return returnMapping?{rootId:place.id,nodeIds:Object.fromEntries(ids),layerMap:Object.fromEntries(layerMap),textureMap}:place.id;
}

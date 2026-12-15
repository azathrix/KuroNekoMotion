/* Scene metadata guards. No renderer / scene compiler imports here. */
const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);

export const isInstanceChild=value=>typeof value?.instanceOwner==='string'&&value.instanceOwner.length>0;
export const isSceneInstance=value=>record(value?.sceneInstance)&&!isInstanceChild(value);

// `visible` historically controls editing handles, including imported Spine
// slots and compiled instance children. Missing `hidden` means active.
export function setNodeHidden(project,id,hidden){
  const node=assertEditableNode(project,id);
  if(!node)throw Error('节点已不存在。');
  if(hidden)node.hidden=true;else delete node.hidden;
}
export function hiddenNodeIds(project){
  const nodes=project?.bones||[],hidden=new Set();
  for(const node of nodes)if(node.hidden)hidden.add(node.id);
  if(!hidden.size)return hidden;
  const children=new Map();
  for(const node of nodes)if(node.parent){
    if(!children.has(node.parent))children.set(node.parent,[]);
    children.get(node.parent).push(node.id);
  }
  // Set iteration visits newly added descendants, even for unordered trees.
  for(const id of hidden)for(const child of children.get(id)||[])hidden.add(child);
  return hidden;
}

// Compiled placement transforms drive playback. Present their children under
// the actual instance, without hiding local copies or similarly named nodes.
export function instancePlacementParents(project){
  const owners=new Map(),parents=new Map();
  for(const root of project.bones||[]){
    const cache=root.sceneInstance?.cache;
    if(!cache?.placementId||!isSceneInstance(root))continue;
    owners.set(cache.placementId,root.id);
    if(Array.isArray(cache.nestedPlacementIds))for(const id of cache.nestedPlacementIds)owners.set(id,root.id);
  }
  if(owners.size)for(const node of project.bones){
    if(node.instanceOwner&&owners.get(node.id)===node.instanceOwner&&node.parent&&node.editorPlacement)parents.set(node.id,node.parent);
  }
  return parents;
}

// Node owns hierarchy only. Every drawable/transformable editor type derives
// from Node2D; a Node in between starts an independent CanvasItem transform and
// modulation chain, matching Godot's direct CanvasItem-parent semantics.
export const SPATIAL_NODE_KINDS=Object.freeze(['group','sprite','bone','anchor','emitter','trail']);
export const VALID_NODE_KINDS=Object.freeze(['node',...SPATIAL_NODE_KINDS]);
export const isSpatialNode=node=>!!node&&SPATIAL_NODE_KINDS.includes(node.kind??'bone');
export const isNode2D=isSpatialNode;
export const nodeClassName=value=>({node:'Node',group:'Node2D',sprite:'Sprite2D',bone:'Bone2D',anchor:'Marker2D',emitter:'Particles2D',trail:'Trail2D'})[typeof value==='string'?value:value?.kind??'bone']||'Node';
export function spatialSubtree(project,id){
  const members=new Set();
  if(!isSpatialNode(project.bones?.find(node=>node.id===id)))return members;
  members.add(id);
  for(const parent of members)for(const node of project.bones||[])if(node.parent===parent&&isSpatialNode(node))members.add(node.id);
  return members;
}

const readOnlyMessage='这是引用预设的子节点。请打开源预设修改，或先解除引用再独立编辑。';
export function assertEditableNode(project,nodeOrId){
  const node=typeof nodeOrId==='string'?project.bones?.find(n=>n.id===nodeOrId):nodeOrId;
  if(isInstanceChild(node))throw Error(readOnlyMessage);
  return node;
}
export function assertEditableLayer(project,layerOrId){
  const layer=typeof layerOrId==='string'?project.layers?.find(l=>l.id===layerOrId):layerOrId;
  const node=project.bones?.find(n=>n.id===layer?.bone);
  if(isInstanceChild(layer)||isInstanceChild(node))throw Error(readOnlyMessage);
  return layer;
}

export function hasLockedTiming(project,clip){
  for(const target of Object.keys(clip.fxKeys||{})){
    const layer=target.startsWith('layer:')?project.layers.find(l=>l.id===target.slice(6)):null;
    if(layer?.locked||project.bones.find(n=>n.id===(layer?.bone??target.slice(5)))?.locked)return true;
  }
  if(clip.imageTracks&&project.layers.some(l=>!l.instanceOwner&&clip.imageTracks[l.id]?.length&&(l.locked||project.bones.find(n=>n.id===l.bone)?.locked)))return true;
  return project.bones.some(n=>n.locked&&!n.instanceOwner&&(clip.tracks[n.id]?.length||clip.effects?.[n.id]?.length||
    Object.values(clip.propertyTracks?.[n.id]||{}).some(keys=>keys.length)||clip.clipTracks?.[n.id]?.length||n.sceneInstance?.bindings?.[clip.id]));
}
export function assertCanRetime(project){
  if(project.bones?.some(n=>isSceneInstance(n)&&!n.sceneInstance.cache?.nodeMap))throw Error('实例缺少源节点映射，暂不支持整体或区间变速。请重新同步实例。');
}
export function assertCanChangeLoop(project){
  if(project.bones?.some(n=>isSceneInstance(n)&&!n.sceneInstance.cache?.nodeMap))throw Error('实例缺少源节点映射，切换循环需要重新编译引用动作。请重新同步实例。');
}

// This validates ownership and resource links only. Scene-model owns compiling
// and verifying the derived cache against a source scene's content.
export function validateSceneStructure(project){
  const errors=[],nodes=Array.isArray(project.bones)?project.bones:[],byId=new Map(nodes.filter(record).map(n=>[n.id,n]));
  const library=project.sceneLibrary;
  if(library!==undefined&&!record(library))errors.push('Scene library must be an object.');
  const resources=record(library)?library:{};
  for(const [id,item] of Object.entries(resources)){
    if(!id||!record(item)||!record(item.scene))errors.push(`Invalid scene resource: ${id}.`);
  }
  for(const node of nodes){
    if(!record(node))continue;
    const parent=byId.get(node.parent);
    if(isInstanceChild(parent)&&node.instanceOwner!==parent.instanceOwner){
      errors.push(`普通节点不能挂在引用预设的只读子节点下：${node.name||node.id}。请选择实例根节点，或打开源预设修改。`);
    }
    if(node.instanceOwner!==undefined){
      const owner=byId.get(node.instanceOwner);
      if(!isInstanceChild(node)||!isSceneInstance(owner)||owner===node){errors.push(`Invalid scene instance owner: ${node.id}.`);continue;}
      let current=byId.get(node.parent),seen=new Set([node.id]);
      while(current&&current!==owner&&!seen.has(current.id)){seen.add(current.id);current=byId.get(current.parent);}
      if(current!==owner)errors.push(`Scene child is outside its instance: ${node.id}.`);
    }
    if(node.sceneInstance===undefined||isInstanceChild(node))continue;
    const instance=node.sceneInstance;
    if(!record(instance)||node.kind!=='group'){errors.push(`Invalid scene instance root: ${node.id}.`);continue;}
    if(typeof instance.resourceId!=='string'||!own(resources,instance.resourceId))errors.push(`Missing source scene: ${node.id}.`);
    if(!record(instance.bindings))errors.push(`Invalid scene action bindings: ${node.id}.`);
    const fx=instance.fxOverride;
    if(fx!==undefined&&(!record(fx)||Object.keys(fx).some(key=>!['color','intensity'].includes(key))||
      fx.color!==undefined&&(typeof fx.color!=='string'||!/^#[0-9a-f]{6}$/i.test(fx.color))||
      fx.intensity!==undefined&&(!Number.isFinite(fx.intensity)||fx.intensity<0||fx.intensity>16))){
      errors.push(`实例特效覆盖无效：${node.name||node.id}。`);
    }
    if(instance.appearance!==undefined){
      const source=resources[instance.resourceId]?.scene,catalog=source?.appearances||{normal:{name:'常态'}};
      if(typeof instance.appearance!=='string'||!instance.appearance||!own(catalog,instance.appearance))
        errors.push(`源预设中不存在实例外观：${node.name||node.id} / ${String(instance.appearance)}。`);
    }
  }
  for(const layer of Array.isArray(project.layers)?project.layers:[]){
    if(!record(layer))continue;
    const node=byId.get(layer.bone);
    if(layer.instanceOwner!==undefined&&!isInstanceChild(layer))errors.push(`Invalid scene layer owner: ${layer.id}.`);
    if(isInstanceChild(layer)&&(!isSceneInstance(byId.get(layer.instanceOwner))||layer.instanceOwner!==node?.instanceOwner))errors.push(`Scene layer ownership differs from its node: ${layer.id}.`);
    if(isInstanceChild(node)&&layer.instanceOwner!==node.instanceOwner)errors.push(`本地图层不能绑定引用预设的只读子节点：${layer.name||layer.id}。请选择实例根节点，或打开源预设修改。`);
  }
  return errors;
}

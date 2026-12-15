import {addNode,fresh,insertEffect,nodeOf,subtree,sceneOrigin} from './asset-model.js';
import {validateProject} from './engine.js';
import {sealSceneCache,validateSceneCache} from './scene-cache.js';
import {assertEditableNode} from './scene-guards.js';
import {forEachImageTexture,retainImageTracks} from './image-tracks.js';
import {forEachFxTexture,retainFxKeys} from './fx-diagnostics.js';
import {hasLinkedFx} from './fx-render.js';
import {needsLayerScope} from './mesh-motion.js';
import {reconcileClipTracksWithLibrary,registerSubSceneCompiler,addClipTrackSegment,defaultSourceClip,resolveSourceClip} from './clip-track.js';

const clone=value=>structuredClone(value),own=(o,k)=>Object.hasOwn(o||{},k);
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const refs=p=>(p.bones||[]).filter(n=>n.sceneInstance&&!n.instanceOwner);
const LIMITS={resources:32,depth:8,nodes:2500};
const check=(ok,message)=>{if(!ok)throw Error(message);};
const text=scene=>JSON.stringify(scene);
const nextDepth=p=>Math.ceil(Math.max(0,...(p.layers||[]).map(l=>l.z),...(p.bones||[]).map(n=>n.emitter?.z??n.trail?.z??0)))+1;
// Placement is compiled into animation tracks for playback. Keep a separate,
// non-serialized rest view so editing does not sample any authored motion.
const editorBindPoses=new WeakMap();
const bindPoseKey=project=>JSON.stringify(refs(project).map(root=>[root.id,root.x,root.y,root.sceneInstance.scale??1,root.sceneInstance.cache?.sourceHash,root.sceneInstance.cache?.contentHash]));
function rememberBindPose(project,pose){editorBindPoses.set(project,{key:bindPoseKey(project),pose});}

function replace(target,next){for(const k of Object.keys(target))delete target[k];Object.assign(target,next);}
function atomic(project,fn){
  const next=clone(project),result=fn(next);
  rebuild(next);replace(project,next);rememberBindPose(project,editorBindPoses.get(next).pose);return result;
}
function cleanupTextures(project,{clearingDerived=false}={}){
  const used=new Set((project.layers||[]).flatMap(l=>[l.texture,...Object.values(l.textureOverrides||{})]));
  forEachImageTexture(project,id=>used.add(id));
  forEachFxTexture(project,id=>used.add(id));
  for(const n of project.bones)if(n.emitter?.texture||n.trail?.texture)used.add(n.emitter?.texture||n.trail.texture);
  for(const a of Object.values(project.appearances||{}))if(a.texture)used.add(a.texture);
  for(const node of project.bones||[])for(const a of Object.values(node.preset?.appearances||{}))if(a.texture)used.add(a.texture);
  for(const [id,texture] of Object.entries(project.textures||{}))if(texture.instanceOwner){
    // Every source texture, including inactive skins and unused resources,
    // belongs to the compiled instance. On rebuild, a remaining local user of
    // an old texture keeps a detached copy rather than a stale cache owner.
    if(clearingDerived||!project.bones.some(n=>n.id===texture.instanceOwner&&n.sceneInstance)){
      if(used.has(id))delete texture.instanceOwner;
      else delete project.textures[id];
    }
  }
}
function clearDerivedMaterials(project){
  if(!project.fxMaterialOwners)return;
  const local=new Set([...project.bones,...project.layers].filter(item=>!item.instanceOwner).map(item=>item.fxMaterial?.id));
  for(const id of Object.keys(project.fxMaterialOwners))if(!local.has(id))delete project.fxMaterials[id];
  delete project.fxMaterialOwners;
  if(!Object.keys(project.fxMaterials||{}).length)delete project.fxMaterials;
}
function clearDerived(project){
  clearDerivedMaterials(project);
  const removed=new Set((project.bones||[]).filter(n=>n.instanceOwner).map(n=>n.id));
  check(!(project.bones||[]).some(n=>!n.instanceOwner&&removed.has(n.parent)),'普通节点不能挂在引用预设的只读子节点下，请先解除引用。');
  project.bones=(project.bones||[]).filter(n=>!n.instanceOwner);
  const removedLayers=(project.layers||[]).filter(l=>l.instanceOwner);
  project.layers=(project.layers||[]).filter(l=>!l.instanceOwner);
  retainFxKeys(project.animations||[],project.bones,project.layers);
  for(const a of project.animations||[]){
    if(removedLayers.length&&object(a.imageTracks)){
      for(const layer of removedLayers)delete a.imageTracks[layer.id];
      if(!Object.keys(a.imageTracks).length)delete a.imageTracks;
    }
    for(const id of removed){if(a.tracks)delete a.tracks[id];if(a.effects)delete a.effects[id];if(a.propertyTracks)delete a.propertyTracks[id];}
  }
  for(const node of refs(project)){
    delete node.sceneInstance.cache;
    // The stable instance root exposes the compiled appearance domain. Its
    // catalog is derived from the source, while the chosen override belongs to
    // sceneInstance.appearance and must survive every rebuild.
    delete node.preset;
  }
  cleanupTextures(project,{clearingDerived:true});
  return project;
}
function definition(source){
  check(object(source)&&source.version===2&&source.renderMode==='layers','引用预设需要 v2 分层工程。');
  const scene=clearDerived(clone(source));scene.format='atelier-motion';
  delete scene.sceneLibrary;delete scene.sceneLibraryId;delete scene.editorSceneResource;
  if(!scene.bones.some(n=>n.id===scene.selectedBone))delete scene.selectedBone;
  if(!scene.layers.some(l=>l.id===scene.selectedLayer))delete scene.selectedLayer;
  return scene;
}
function plain(project){
  const out=clone(project);delete out.fxMaterialOwners;delete out.sceneLibrary;delete out.sceneLibraryId;delete out.editorSceneResource;
  for(const node of out.bones||[]){
    if(node.instanceOwner&&typeof node.sceneSourceLocked==='boolean')node.locked=node.sceneSourceLocked;
    delete node.sceneInstance;delete node.instanceOwner;delete node.sceneSourceLocked;
  }
  for(const layer of out.layers||[]){
    if(layer.instanceOwner&&typeof layer.sceneSourceLocked==='boolean')layer.locked=layer.sceneSourceLocked;
    delete layer.instanceOwner;delete layer.sceneSourceLocked;
  }
  for(const texture of Object.values(out.textures||{}))delete texture.instanceOwner;
  return out;
}
function library(project){
  check(project.version===2&&project.renderMode==='layers','场景引用需要 v2 分层工程。');
  project.sceneLibrary??={};
  check(object(project.sceneLibrary),'场景库结构无效。');
  project.sceneLibraryId??='library_'+crypto.randomUUID();
  return project.sceneLibrary;
}
function resource(project,id){
  const item=project.sceneLibrary?.[id];check(own(project.sceneLibrary,id)&&object(item)&&object(item.scene),'找不到引用的源预设。');return item;
}
function editableInstance(project,id){
  const node=nodeOf(project,id);check(node,'找不到这个场景实例。');assertEditableNode(project,node);
  check(node.sceneInstance,'请选择一个引用预设根节点。');check(!node.locked,'请先解锁这个场景实例。');return node;
}
function binding(source,clipId,options){
  check(object(options),'请选择源动作和播放设置。');
  check(Object.keys(options).every(k=>['sourceClip','at','repeat'].includes(k)),'实例播放设置含有未知字段。');
  const clip=source.animations.find(a=>a.id===options.sourceClip)||(!options.sourceClip?source.animations[0]:null);
  check(clip,'源预设中找不到这个动作。');
  const at=options.at===undefined?0:options.at;
  check(Number.isFinite(at)&&at>=0,'实例开始时间需要是有效非负数字。');
  check(options.repeat===undefined||typeof options.repeat==='boolean','循环设置需要是布尔值。');
  return {sourceClip:clip.id,at,repeat:options.repeat??!!clip.loop};
}
function checkBindings(project,root,source){
  const inst=root.sceneInstance;
  check(root.kind==='group'&&object(inst)&&typeof inst.resourceId==='string'&&object(inst.bindings),'场景实例结构无效。');
  check(Number.isFinite(inst.scale??1)&&(inst.scale??1)>=.001&&(inst.scale??1)<=100,'实例缩放需在 0.001 到 100 之间。');
  if(inst.z!==undefined)check(Number.isFinite(inst.z)&&inst.z>=-99999&&inst.z<=99999,'实例绘制顺序超出范围。');
  check(inst.appearance===undefined||typeof inst.appearance==='string'&&inst.appearance.length>0,'实例外观需要有效的外观 ID。');
  const appearance=inst.appearance??source.appearance??'normal',catalog=source.appearances||{normal:{name:'常态'}};
  check(typeof appearance==='string'&&own(catalog,appearance),'源预设中不存在外观「'+String(appearance)+'」，请保留该外观或先修改实例的外观设置。');
  for(const [id,options] of Object.entries(inst.bindings)){
    const target=project.animations.find(a=>a.id===id);check(target,'实例引用了已经不存在的主预设动作，请先移除对应绑定。');
    const next=binding(source,id,options);
    check(next.at<target.duration,'实例开始时间必须在主动作结束之前。');
    check(Object.keys(options).every(k=>['sourceClip','at','repeat'].includes(k)),'实例播放设置含有未知字段。');
    inst.bindings[id]=next;
  }
  return appearance;
}
function buildInstance(project,root,source,bindPose,sourceBindPose={}){
  const appearance=checkBindings(project,root,source);
  root.sceneInstance.z??=nextDepth(project);
  const clipTrackAnimIds=new Set((project.animations||[]).filter(a=>Boolean(a.clipTracks?.[root.id])).map(a=>a.id));
  const bindings=Object.entries(root.sceneInstance.bindings).filter(([clipId])=>!clipTrackAnimIds.has(clipId));
  const fallback=project.animations[0];
  check(fallback&&source.animations.length,'引用预设和主预设都需要至少一个动作。');
  const work=bindings.length?bindings:[[fallback.id,{sourceClip:source.animations[0].id,at:0,repeat:false}]];
  const base=clone(project),baseNodes=new Set(base.bones.map(n=>n.id)),baseLayers=new Set(base.layers.map(l=>l.id)),baseTextures=new Set(Object.keys(base.textures));
  const renderSource=plain(source);renderSource.appearance=appearance;
  const childFx=hasLinkedFx(source);
  const fxOverride=root.sceneInstance.fxOverride;
  // insertEffect only needs the expanded geometry and ordinary tracks. This
  // temporary copy no longer has instance roots. Linked tracks stay on the
  // library definition and are evaluated recursively at playback time.
  for(const clip of renderSource.animations){
    delete clip.clipTracks;
    // The geometry cache for a linked Clip needs no dense transform bake.
    if(!bindings.length&&clip.meshMotion)clip.tracks={};
  }
  let result,generated,placementId,sourceNodeIds,images;
  for(const [clipId,options] of work){
    const stage=clone(base);
    const inserted=insertEffect(stage,renderSource,{parent:root.id,clipId,...options,x:root.x,y:root.y,scale:root.sceneInstance.scale??1,returnMapping:true});
    if(!result){
      result=stage;placementId=inserted.rootId;sourceNodeIds=inserted.nodeIds;generated=new Set(stage.bones.filter(n=>!baseNodes.has(n.id)).map(n=>n.id));
      if(Object.values(project.sceneLibrary).some(entry=>entry.scene?.animations?.some(a=>a?.imageTracks)||needsLayerScope(entry.scene))){
        images={layerMap:inserted.layerMap,textureMap:inserted.textureMap};
      }
      if(!bindings.length){
        retainImageTracks(result.animations,base.layers);
        for(const a of result.animations){for(const id of generated){if(a.tracks?.[id])a.tracks[id]=a.tracks[id].map(k=>({...k,opacity:0}));if(a.effects)delete a.effects[id];if(a.propertyTracks)delete a.propertyTracks[id];}}
      }
    }else{
      const from=stage.animations.find(a=>a.id===clipId),to=result.animations.find(a=>a.id===clipId);
      for(const id of Object.values(inserted.layerMap))if(from.imageTracks?.[id]){
        (to.imageTracks??={})[id]=clone(from.imageTracks[id]);
      }
      for(const id of generated){
        if(from.tracks?.[id])(to.tracks??={})[id]=clone(from.tracks[id]);else if(to.tracks)delete to.tracks[id];
        if(from.effects?.[id])(to.effects??={})[id]=clone(from.effects[id]);else if(to.effects)delete to.effects[id];
        if(from.propertyTracks?.[id])(to.propertyTracks??={})[id]=clone(from.propertyTracks[id]);else if(to.propertyTracks)delete to.propertyTracks[id];
      }
    }
  }
  // Never bake or copy child keyframes/windows into parent animations that use Clip tracks!
  if(clipTrackAnimIds.size){
    for(const a of result.animations)if(clipTrackAnimIds.has(a.id)){
      for(const id of generated){
        if(a.tracks)delete a.tracks[id];
        if(a.effects)delete a.effects[id];
        if(a.propertyTracks)delete a.propertyTracks[id];
      }
      if(a.effects&&!Object.keys(a.effects).length)delete a.effects;
      if(a.propertyTracks&&!Object.keys(a.propertyTracks).length)delete a.propertyTracks;
    }
  }
  // Keep an instance in its original depth band when its source gains layers.
  // New hand-authored foreground layers must stay in front after a source edit.
  const derived=[...result.layers.filter(l=>!baseLayers.has(l.id)),...result.bones.filter(n=>generated.has(n.id))];
  for(const item of derived){
    if(item.fxMaterial)(result.fxMaterialOwners??={})[item.fxMaterial.id]=root.id;
    if(fxOverride&&(item.fxArc||item.fxMesh||item.fxMaterial))item.fxInstance=clone(fxOverride);
  }
  // Material keys, texture flow and effect windows use the actual child clock.
  if(childFx)for(const animation of result.animations)for(const id of generated)delete animation.effects?.[id];
  const drawItems=[...result.layers.filter(l=>!baseLayers.has(l.id)).map(item=>({item,key:'z',z:item.z})),
    ...result.bones.filter(n=>generated.has(n.id)&&(n.emitter||n.trail)).map(n=>({item:n.emitter??n.trail,key:'z',z:(n.emitter??n.trail).z}))].sort((a,b)=>a.z-b.z);
  drawItems.forEach(({item,key},i)=>item[key]=root.sceneInstance.z+(i+1)/(drawItems.length+1));
  const generatedNodes=result.bones.filter(node=>generated.has(node.id));
  // A placement node carries compiled clip timing, but the public reusable
  // preset is the existing instance root. Moving the appearance domain here
  // keeps its ID stable across source refreshes and Godot exports.
  const placement=nodeOf(result,placementId),instance=nodeOf(result,root.id);
  check(object(placement?.preset),'引用预设缺少可编译的外观目录。');
  instance.preset=clone(placement.preset);delete placement.preset;
  const scale=root.sceneInstance.scale??1;
  bindPose[placementId]={x:root.x-placement.x,y:root.y-placement.y,rotation:0,sx:scale,sy:scale,opacity:1};
  const sourceNodes=new Map(renderSource.bones.map(node=>[sourceNodeIds[node.id],node]));
  const nestedPlacementIds=[];
  for(const [id,value] of Object.entries(sourceBindPose))if(sourceNodeIds[id]){
    bindPose[sourceNodeIds[id]]={...value};
    nestedPlacementIds.push(sourceNodeIds[id]);
  }
  generatedNodes.forEach(node=>{
    node.instanceOwner=root.id;node.sceneSourceLocked=!!sourceNodes.get(node.id)?.locked;node.locked=true;node.visible=false;
  });
  for(const layer of result.layers)if(!baseLayers.has(layer.id)){
    if(layer.appearanceRoot===placementId)layer.appearanceRoot=root.id;
    layer.instanceOwner=root.id;layer.sceneSourceLocked=!!layer.locked;layer.locked=true;
  }
  for(const [id,texture] of Object.entries(result.textures))if(!baseTextures.has(id))texture.instanceOwner=root.id;
  check(result.bones.length<=LIMITS.nodes,'引用展开后超过 2500 个节点，请减少实例或简化源预设。');
  replace(project,result);
  return {placementId,nodeMap:sourceNodeIds,...(images?{images}:{}),...(nestedPlacementIds.length?{nestedPlacementIds}:{})};
}
function rebuild(project){
  const lib=library(project);check(Object.keys(lib).length<=LIMITS.resources,'一个工程最多保存 32 份源预设。');
  clearDerived(project);
  reconcileClipTracksWithLibrary(project);
  const memo=new Map(),sourceBindPoses=new Map(),bindPose={},cacheMeta=new Map();
  function expand(id,stack=[]){
    check(!stack.includes(id),'场景存在循环引用：'+[...stack,id].join(' / '));
    check(stack.length<LIMITS.depth,'场景嵌套最多支持 8 层。');
    if(memo.has(id))return memo.get(id);
    const item=resource(project,id),doc=definition(item.scene);doc.sceneLibrary=lib;doc.sceneLibraryId=project.sceneLibraryId;
    check(typeof item.name==='string'&&Number.isInteger(item.revision)&&item.revision>=1,'场景资源的名称或版本号无效。');
    const ids=refs(doc).map(n=>n.id),rest={},innerMeta=new Map();
    for(const root of refs(doc)){
      const next=resource(project,root.sceneInstance.resourceId).scene;
      check(!hasLinkedFx(next),'带弧面或特效材质的引用预设仅支持一层链接，请把特效直接放入主场景。');
      check(!next.layers?.some(l=>l.surface)&&!next.animations?.some(a=>a.meshMotion),'带网格的链接场景仅支持一层引用，请将网格源场景直接放入主场景。');
    }
    for(const rootId of ids){const root=nodeOf(doc,rootId),resourceId=root.sceneInstance.resourceId,source=expand(resourceId,[...stack,id]);innerMeta.set(rootId,buildInstance(doc,root,source,rest,sourceBindPoses.get(resourceId)));}
    for(const root of refs(doc))sealSceneCache(doc,root,innerMeta.get(root.id));
    const errors=validateProject(doc);check(!errors.length,'源预设无效：'+errors.slice(0,3).join('；'));
    const flat=plain(doc);memo.set(id,flat);sourceBindPoses.set(id,rest);return flat;
  }
  // Validate every definition, including currently unused library entries.
  for(const id of Object.keys(lib))expand(id);
  for(const id of refs(project).map(n=>n.id)){
    const root=nodeOf(project,id),resourceId=root.sceneInstance.resourceId,source=expand(resourceId);
    cacheMeta.set(id,buildInstance(project,root,source,bindPose,sourceBindPoses.get(resourceId)));
  }
  for(const root of refs(project))sealSceneCache(project,root,cacheMeta.get(root.id));
  cleanupTextures(project);
  const errors=validateProject(project);check(!errors.length,'场景实例未通过校验：'+errors.slice(0,3).join('；'));
  rememberBindPose(project,bindPose);
  return project;
}

registerSubSceneCompiler((sourceScene,sharedLibrary)=>{
  if(!refs(sourceScene).length)return sourceScene;
  const doc=definition(sourceScene);
  doc.sceneLibrary=clone(sharedLibrary||{});
  doc.sceneLibraryId='subscene_eval';
  return rebuild(doc);
},rebuild);

/** Static editor view: instance placement only, with every authored bone at rest. */
export function getSceneBindPose(project){
  const local=Object.fromEntries((project.bones||[]).filter(node=>node.editorPlacement).map(node=>[node.id,{...node.editorPlacement}]));
  if(!refs(project).length)return local;
  let cached=editorBindPoses.get(project);
  if(!cached||cached.key!==bindPoseKey(project)){
    // Loaded documents have no process-local cache. Reconstruct on a clone;
    // the original project, serialized cache and runtime output stay intact.
    const compiled=rebuild(clone(project));cached=editorBindPoses.get(compiled);
    rememberBindPose(project,cached.pose);
  }
  return {...local,...Object.fromEntries(Object.entries(cached.pose).map(([id,value])=>[id,{...value}]))};
}
function importDependencies(project,source,{updating=false,exclude=null}={}){
  const incoming=source.sceneLibrary||{},lib=library(project),mapping=new Map(),visiting=new Set();
  const sameLibrary=updating&&source.sceneLibraryId&&source.sceneLibraryId===project.sceneLibraryId;
  function visit(id){
    if(mapping.has(id))return mapping.get(id);
    check(!visiting.has(id),'导入的场景存在循环引用。');
    check(id!==exclude,'源预设不能引用自己。');
    check(visiting.size<LIMITS.depth,'场景嵌套最多支持 8 层。');visiting.add(id);
    const entry=own(incoming,id)?incoming[id]:undefined;
    if(!entry){check(own(lib,id),'源预设缺少依赖文件：'+id);visiting.delete(id);mapping.set(id,id);return id;}
    check(object(entry)&&object(entry.scene),'场景依赖数据无效：'+id);
    const doc=definition(entry.scene);
    for(const n of refs(doc))n.sceneInstance.resourceId=visit(n.sceneInstance.resourceId);
    let key=own(lib,id)?id:fresh(Object.keys(lib),id);
    if(own(lib,id)&&text(lib[id].scene)!==text(doc)&&!sameLibrary)key=fresh(Object.keys(lib),id+'_import');
    if(!own(lib,key))lib[key]={name:String(entry.name||doc.name||'源预设'),revision:Math.max(1,Number.isInteger(entry.revision)?entry.revision:1),scene:doc};
    else if(sameLibrary&&text(lib[key].scene)!==text(doc))lib[key]={name:String(entry.name||doc.name||lib[key].name),revision:lib[key].revision+1,scene:doc};
    check(Object.keys(lib).length<=LIMITS.resources,'一个工程最多保存 32 份源预设。');
    mapping.set(id,key);visiting.delete(id);return key;
  }
  const doc=definition(source);
  for(const n of refs(doc))n.sceneInstance.resourceId=visit(n.sceneInstance.resourceId);
  return doc;
}

/** Model mutations are atomic and in-place, matching the editor commit API. */
export function addSceneResource(project,source,{id,name}={}){
  return atomic(project,p=>{
    const lib=library(p);
    const doc=importDependencies(p,source);
    const key=id||fresh(Object.keys(lib),'scene');
    check(typeof key==='string'&&key&&fresh(Object.keys(lib),key)===key,'场景资源 ID 无效或已存在。');
    lib[key]={name:String(name||doc.name||'未命名预设'),revision:1,scene:doc};return key;
  });
}
export function instantiateScene(project,resourceId,{parent,clipId,sourceClip,at=0,repeat,x,y,scale=1,appearance,useClipTrack=false,clipTrack=null}={}){
  return atomic(project,p=>{
    const item=resource(p,resourceId),rootParent=nodeOf(p,parent||p.bones.find(n=>!n.parent)?.id);check(rootParent,'找不到实例的父节点。');assertEditableNode(p,rootParent);
    const origin=sceneOrigin(p),px=x??rootParent.x??origin.x,py=y??rootParent.y??origin.y;
    check(Number.isFinite(px)&&Number.isFinite(py),'实例位置需要是有限坐标。');
    const root=addNode(p,'group',rootParent.id,item.name+' · 实例','',px,py);
    const targetId=clipId||p.animations[0]?.id;
    if(useClipTrack||clipTrack||hasLinkedFx(item.scene)){
      const target=p.animations.find(a=>a.id===targetId);
      const selected=clipTrack?.sourceClip??sourceClip??defaultSourceClip(item.scene,target)?.id;
      const from=clipTrack?.start??at,loop=clipTrack?.loop??repeat??!!item.scene.animations.find(c=>c.id===selected)?.loop;
      root.sceneInstance={resourceId,scale,z:nextDepth(p),bindings:{}};
      if(appearance!==undefined)root.sceneInstance.appearance=appearance;
      addClipTrackSegment(p,targetId,root.id,{
        sourceClip:selected,start:from,
        offset:clipTrack?.offset??0,
        duration:clipTrack?.duration??(loop&&target?target.duration-from:undefined),
        speed:clipTrack?.speed??1,
        loop,
        repetitions:clipTrack?.repetitions??0,
        fadeIn:clipTrack?.fadeIn??0,
        fadeOut:clipTrack?.fadeOut??0,
        stopMode:clipTrack?.stopMode??'hide',
        mode:clipTrack?.mode??'sync'
      });
    }else{
      root.sceneInstance={resourceId,scale,z:nextDepth(p),bindings:{[targetId]:binding(item.scene,targetId,{sourceClip,at,repeat})}};
      if(appearance!==undefined)root.sceneInstance.appearance=appearance;
    }
    return root.id;
  });
}
export function relinkSceneInstance(project,instanceId,newResourceId){
  return atomic(project,p=>{
    const root=editableInstance(p,instanceId);
    const ref=root.sceneInstance,old=resource(p,ref.resourceId).scene,source=resource(p,newResourceId).scene;
    check(ref.resourceId!==newResourceId,'该实例已引用这个源场景。');
    check(!ref.appearance||own(source.appearances,ref.appearance),'新场景缺少当前实例的外观，请先修改外观设置。');
    function match(block){
      const name=old.animations.find(a=>a.id===block.sourceClip)?.name||block.sourceClipName;
      const target=resolveSourceClip(source,{sourceClip:block.sourceClip,sourceClipName:name});
      check(target,`新场景中找不到唯一匹配的动作「${name||block.sourceClip}」。`);
      check((block.offset||0)<target.duration,'新动作比当前 Clip 偏移更短，请先调整偏移。');
      block.sourceClip=target.id;
    }
    for(const binding of Object.values(ref.bindings))match(binding);
    for(const a of p.animations)for(const seg of a.clipTracks?.[instanceId]||[])match(seg);
    if(!hasLinkedFx(source))delete ref.fxOverride;
    ref.resourceId=newResourceId;
    return root.id;
  });
}
export function updateSceneResource(project,resourceId,source){
  return atomic(project,p=>{
    const item=resource(p,resourceId),doc=importDependencies(p,source,{updating:true,exclude:resourceId});
    p.sceneLibrary[resourceId]={...item,name:String(doc.name||item.name),revision:item.revision+1,scene:doc};return item.revision+1;
  });
}
export function setSceneBinding(project,instanceId,clipId,options){
  return atomic(project,p=>{
    const root=editableInstance(p,instanceId);
    const source=resource(p,root.sceneInstance.resourceId).scene;
    if(options===null)delete root.sceneInstance.bindings[clipId];else root.sceneInstance.bindings[clipId]=binding(source,clipId,options);
  });
}
/** Select one instance's appearance, or follow its source with null. */
export function setSceneAppearance(project,instanceId,appearance){
  return atomic(project,p=>{
    const root=editableInstance(p,instanceId);
    if(appearance===null)delete root.sceneInstance.appearance;
    else root.sceneInstance.appearance=appearance;
  });
}
export function setSceneFxOverride(project,instanceId,key,value){
  return atomic(project,p=>{
    const root=editableInstance(p,instanceId),ref=root.sceneInstance;
    check(hasLinkedFx(resource(p,ref.resourceId).scene),'源场景没有可覆盖的特效材质或弧面。');
    check(value===null||(key==='color'?typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value):
      key==='intensity'&&Number.isFinite(value)&&value>=0&&value<=16),'输入有效的颜色或 0 至 16 的强度倍数。');
    if(value===null)delete ref.fxOverride;
    else (ref.fxOverride??={})[key]=value;
  });
}
// The default single sync Clip has the same timing as a legacy placement.
// Compile it only when explicitly making the instance local. While linked it
// always remains a reference, including after saving or updating its source.
function localBinding(scene,animation,segments){
  if(segments.length!==1)return null;
  const [seg]=segments,source=scene.animations.find(a=>a.id===seg.sourceClip);
  if(!source||seg.mode!=='sync'||seg.speed!==1||seg.offset||seg.fadeIn||seg.fadeOut||seg.repetitions||seg.stopMode!=='hide')return null;
  const span=Math.min(animation.duration-seg.start,seg.loop?Infinity:source.duration);
  if(seg.duration<span-1e-6)return null;
  return {sourceClip:seg.sourceClip,at:seg.start,repeat:seg.loop};
}
export function localClipLosses(project,instanceId){
  const root=nodeOf(project,instanceId),source=project.sceneLibrary?.[root?.sceneInstance?.resourceId]?.scene;
  if(!source)return [];
  return project.animations.filter(a=>{
    const segs=a.clipTracks?.[instanceId];if(!segs?.length)return false;
    const binding=localBinding(source,a,segs);
    const clip=source.animations.find(c=>c.id===binding?.sourceClip);
    return !clip||needsLayerScope(source,clip)||clip.events?.length||Object.keys(clip.clipTracks||{}).length;
  }).map(a=>a.name||a.id);
}
export function makeSceneLocal(project,instanceId){
  return atomic(project,p=>{
    const ref=editableInstance(p,instanceId).sceneInstance;
    const source=resource(p,ref.resourceId).scene;
    check(!hasLinkedFx(source),'带特效材质或弧面的链接实例需要保留子场景时钟，请打开源场景编辑。');
    check(!p.layers.some(l=>l.instanceOwner===instanceId&&l.surface),'网格实例依赖源场景的变形和层序，无法无损解除引用。');
    let compile=false;
    for(const a of p.animations){
      const segments=a.clipTracks?.[instanceId];if(!segments?.length)continue;
      const binding=localBinding(p.sceneLibrary[ref.resourceId].scene,a,segments);
      if(!binding)continue;
      ref.bindings[a.id]=binding;delete a.clipTracks[instanceId];compile=true;
    }
    if(compile)rebuild(p);
    const root=nodeOf(p,instanceId),rest=getSceneBindPose(p);
    for(const node of p.bones)if(node.instanceOwner===instanceId&&rest[node.id])node.editorPlacement={...rest[node.id]};
    for(const item of [...p.bones,...p.layers])if(item.instanceOwner===instanceId){
      item.locked=!!item.sceneSourceLocked;if('tipX' in item)item.visible=true;delete item.instanceOwner;delete item.sceneSourceLocked;
    }
    for(const texture of Object.values(p.textures))if(texture.instanceOwner===instanceId)delete texture.instanceOwner;
    for(const a of p.animations||[])if(a.clipTracks){delete a.clipTracks[instanceId];if(!Object.keys(a.clipTracks).length)delete a.clipTracks;}
    delete root.sceneInstance;return root.id;
  });
}
export function deleteSceneInstance(project,instanceId){
  return atomic(project,p=>{
    const root=editableInstance(p,instanceId);
    const ids=subtree(p,instanceId);
    check(!p.bones.some(n=>ids.has(n.id)&&!n.instanceOwner&&n.locked),'实例内有锁定节点，请先解锁。');
    check(!p.animations.some(a=>a.contactConstraints?.some(c=>ids.has(c.bone)))&&!Object.values(p.rig?.chains||{}).some(c=>[c.upper,c.lower,c.end].some(id=>ids.has(id))),'实例节点已被接地约束引用，请先移除对应约束。');
    check(!p.layers.some(l=>!ids.has(l.bone)&&l.skin?.weights.some(row=>row.some(w=>ids.has(w.bone)))),'其他图层仍在引用这个实例的蒙皮权重。');
    p.bones=p.bones.filter(n=>!ids.has(n.id));p.layers=p.layers.filter(l=>!ids.has(l.bone));
    retainImageTracks(p.animations,p.layers);
    retainFxKeys(p.animations,p.bones,p.layers);
    for(const a of p.animations){
      for(const id of ids){
        if(a.tracks)delete a.tracks[id];
        if(a.effects)delete a.effects[id];
        if(a.propertyTracks)delete a.propertyTracks[id];
        if(a.clipTracks)delete a.clipTracks[id];
      }
      if(a.clipTracks&&!Object.keys(a.clipTracks).length)delete a.clipTracks;
    }
    if(ids.has(p.selectedBone))p.selectedBone=root.parent;
    if(!p.layers.some(l=>l.id===p.selectedLayer))delete p.selectedLayer;
    cleanupTextures(p);return root.parent;
  });
}
export function duplicateSceneInstance(project,instanceId){
  return atomic(project,p=>{
    const source=editableInstance(p,instanceId);
    const node=clone(source);node.id=fresh(p.bones,source.id+'_copy');node.name+=' 副本';node.sceneInstance.z=nextDepth(p);delete node.sceneInstance.cache;p.bones.push(node);
    for(const a of p.animations){
      if(a.tracks?.[source.id])a.tracks[node.id]=clone(a.tracks[source.id]);
      if(a.propertyTracks?.[source.id])a.propertyTracks[node.id]=clone(a.propertyTracks[source.id]);
      if(a.clipTracks?.[source.id])(a.clipTracks??={})[node.id]=clone(a.clipTracks[source.id]);
    }return node.id;
  });
}
export function refreshSceneInstances(project){return atomic(project,()=>{});}
export function openSceneResource(project,resourceId){
  const item=resource(project,resourceId),doc=definition(item.scene);doc.sceneLibrary=clone(project.sceneLibrary);doc.sceneLibraryId=project.sceneLibraryId;
  rebuild(doc);return doc;
}
export function flattenScene(project){
  const stale=validateSceneCache(project);check(!stale.length,stale[0]);
  const out=clone(project);if(out.sceneLibrary||refs(out).length)rebuild(out);
  const flat=plain(out),errors=validateProject(flat);check(!errors.length,'展平场景无效：'+errors.slice(0,3).join('；'));return flat;
}
export {validateSceneCache};

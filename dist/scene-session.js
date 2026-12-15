// Editing state is compared with the applied source, not with the last browser
// autosave. Saving a draft must never make unapplied source changes look clean.
import {retainImageTracks} from './image-tracks.js';
const imageDigests=new Map(),IMAGE_DIGEST_BUDGET=32*1024*1024;let retainedBytes=0;
function extendDigest(text,state){
  let a=state?.a??2166136261,b=state?.b??3335557771;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,2246822519);}
  return {a,b};
}
function digest(text,state){
  const {a,b}=extendDigest(text,state);
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
}
function stable(value){
  if(typeof value==='string'&&value.length>1024){
    let key=imageDigests.get(value);
    if(!key){
      key=digest(value);
      if(value.length<=IMAGE_DIGEST_BUDGET){
        while(imageDigests.size&&retainedBytes+value.length>IMAGE_DIGEST_BUDGET){const first=imageDigests.keys().next().value;retainedBytes-=first.length;imageDigests.delete(first);}
        imageDigests.set(value,key);retainedBytes+=value.length;
      }
    }
    return {digest:key,length:value.length};
  }
  if(Array.isArray(value))return value.map(stable);
  if(value&&typeof value==='object'){
    // Keep the exact sorted JSON signature used by existing projects. Avoid
    // allocating a key/value pair and two intermediate arrays for every key.
    const result={};
    for(const key of Object.keys(value).sort()){
      const item=value[key];if(item===undefined)continue;
      if(key==='__proto__')Object.defineProperty(result,key,{value:stable(item),enumerable:true});
      else result[key]=stable(item);
    }
    return result;
  }
  return value;
}
function editableScene(project){
  const result={...project,parts:project.parts||[],references:project.references||[]};
  delete result.format;delete result.editorSceneResource;delete result.selectedBone;delete result.selectedLayer;
  result.appearances={...(project.appearances||{})};
  if(!result.appearances.normal)result.appearances.normal=project.renderMode==='layers'
    ?{name:'常态',...(project.textures?.normal?{texture:'normal'}:{})}:{name:'常态',src:null};
  result.appearance=project.appearance&&result.appearances[project.appearance]?project.appearance:'normal';
  const nodes=(project.bones||[]).filter(n=>!n.instanceOwner),ids=new Set(nodes.map(n=>n.id));
  result.bones=nodes.map(node=>{
    const next={...node,locked:node.locked??false,visible:node.visible??true};
    if(next.sceneInstance){next.sceneInstance={...next.sceneInstance};delete next.sceneInstance.cache;delete next.preset;}
    return next;
  });
  result.layers=(project.layers||[]).filter(l=>!l.instanceOwner).map(layer=>({...layer,locked:layer.locked??false,visible:layer.visible??true,appearanceLinked:layer.appearanceLinked??true}));
  result.textures=Object.fromEntries(Object.entries(project.textures||{}).filter(([,texture])=>!texture.instanceOwner));
  if(project.fxMaterialOwners){
    result.fxMaterials=Object.fromEntries(Object.entries(project.fxMaterials||{}).filter(([id])=>!Object.hasOwn(project.fxMaterialOwners,id)));
    delete result.fxMaterialOwners;
    if(!Object.keys(result.fxMaterials).length)delete result.fxMaterials;
  }
  if(project.fxMaterialLinks){
    result.fxMaterialLinks=Object.fromEntries(Object.entries(project.fxMaterialLinks).map(([id,{sourceAssetId,materialId}])=>[id,{sourceAssetId,materialId}]));
    result.fxMaterials=Object.fromEntries(Object.entries(result.fxMaterials||{}).filter(([id])=>!Object.hasOwn(project.fxMaterialLinks,id)));
    result.textures=Object.fromEntries(Object.entries(result.textures).filter(([,texture])=>!texture.fxLinkTexture));
  }
  result.animations=(project.animations||[]).map(clip=>({...clip,
    tracks:Object.fromEntries(Object.entries(clip.tracks||{}).filter(([id])=>ids.has(id))),
    effects:Object.fromEntries(Object.entries(clip.effects||{}).filter(([id])=>ids.has(id)))}));
  retainImageTracks(result.animations,result.layers);
  if(project.sceneLibrary)result.sceneLibrary=Object.fromEntries(Object.entries(project.sceneLibrary).map(([id,entry])=>[id,{...entry,scene:editableScene(entry.scene)}]));
  return result;
}

export function sceneEditSignature(project, snapshots, cache){
  const value=editableScene(project);
  if(!cache)return digest(JSON.stringify(stable(value)));
  // Stream the same canonical JSON as disk validation. Each immutable clip
  // can reuse its outgoing hash only when all preceding bytes hash identically.
  const root=stable({...value,animations:null});
  let state=extendDigest('{');
  for(const [index,key] of Object.keys(root).entries()){
    state=extendDigest((index?',':'')+JSON.stringify(key)+':',state);
    if(key!=='animations'){state=extendDigest(JSON.stringify(root[key]),state);continue;}
    state=extendDigest('[',state);
    for(const [i,clip] of value.animations.entries()){
      if(i)state=extendDigest(',',state);
      const source=snapshots[i];
      let entry=cache.get(source);
      if(!entry){entry={text:JSON.stringify(stable(clip))};cache.set(source,entry);}
      if(!entry.start||entry.start.a!==state.a||entry.start.b!==state.b){
        entry.start=state;entry.end=extendDigest(entry.text,state);
      }
      state=entry.end;
    }
    state=extendDigest(']',state);
  }
  return digest('}',state);
}
export function isActiveSource(project,context){
  return !!context&&project?.id===context.sourceId&&project?.sceneLibraryId===context.libraryId&&project?.editorSceneResource===context.resourceId;
}
export function sourceEditStatus(project,context,appliedSource,currentSignature=null){
  if(!isActiveSource(project,context))return {active:false,dirty:false,sourceName:''};
  currentSignature??=sceneEditSignature(appliedSource);
  const currentRevision=context.parent.sceneLibrary?.[context.resourceId]?.revision||1;
  const baseRevision=Number.isInteger(context.baseRevision)?context.baseRevision:currentRevision;
  const revisionConflict=baseRevision!==currentRevision,contentConflict=/^[a-f0-9]{16}$/.test(context.baseSignature||'')&&context.baseSignature!==currentSignature;
  return {active:true,dirty:sceneEditSignature(project)!==sceneEditSignature(appliedSource),sourceName:project.name||'源场景',
    baseRevision,currentRevision,revisionConflict,contentConflict,conflict:revisionConflict||contentConflict};
}
export function validateSourceDraft(draft,parent,resourceId,currentSignature=null){
  const source=parent.sceneLibrary?.[resourceId];
  if(!source||!draft?.project||draft.libraryId!==parent.sceneLibraryId||draft.resourceId!==resourceId||
    draft.project.sceneLibraryId!==parent.sceneLibraryId||draft.project.editorSceneResource!==resourceId)
    throw new Error('草稿与当前源场景不匹配，请从工程库恢复原来的工作区。');
  if(!Number.isInteger(draft.baseRevision)||draft.baseRevision<1)throw new Error('源场景草稿版本无效。');
  const identityChanged=draft.project.id!==source.scene.id,revisionConflict=draft.baseRevision!==source.revision;
  const contentConflict=!!currentSignature&&/^[a-f0-9]{16}$/.test(draft.baseSignature||'')&&draft.baseSignature!==currentSignature;
  if(identityChanged&&!revisionConflict)throw new Error('草稿与当前源场景不匹配，请从工程库恢复原来的工作区。');
  return {conflict:revisionConflict||contentConflict,identityChanged,revisionConflict,contentConflict,baseRevision:draft.baseRevision,currentRevision:source.revision};
}

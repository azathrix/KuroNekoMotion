// Pure cache fingerprints. The scene library is authoritative; rendered child
// nodes are a derived editing cache, never a second independently editable copy.
const strings=new Map();let stringBytes=0;
const hashText=text=>{
  let a=2166136261,b=3335557771;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,2246822519);}
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
};
function longString(value){
  let digest=strings.get(value);
  if(digest){strings.delete(value);strings.set(value,digest);return digest;}
  digest=hashText(value);
  if(value.length<=32*1024*1024){
    while(strings.size&&stringBytes+value.length>32*1024*1024){const first=strings.keys().next().value;stringBytes-=first.length;strings.delete(first);}
    strings.set(value,digest);stringBytes+=value.length;
  }
  return digest;
}
const canonical=value=>{
  // Embedded PNG strings dominate otherwise small edits. Hash their actual
  // bytes once and retain a bounded digest cache, never a second image copy.
  if(typeof value==='string'&&value.length>1024)return {longStringDigest:longString(value),length:value.length};
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
};
const hash=value=>hashText(JSON.stringify(canonical(value)));
export function sceneSourceHash(project,root){
  const {resourceId,bindings,scale=1,z,appearance,fxOverride}=root.sceneInstance;
  const clipTrackFlags=(project.animations||[]).some(a=>Boolean(a.clipTracks?.[root.id]))
    ?Object.fromEntries((project.animations||[]).filter(a=>a.clipTracks?.[root.id]).map(a=>[a.id,true]))
    :undefined;
  return hash({resourceId,bindings,scale,z,appearance,fxOverride,x:root.x,y:root.y,library:project.sceneLibrary||{},
    ...(clipTrackFlags?{clipTrackFlags}:{}),
    clips:(project.animations||[]).map(({id,duration,loop})=>({id,duration,loop:!!loop}))});
}
export function sceneContentHash(project,root){
  const nodes=(project.bones||[]).filter(n=>n.instanceOwner===root.id),ids=new Set(nodes.map(n=>n.id));
  const layers=(project.layers||[]).filter(l=>l.instanceOwner===root.id),textureIds=new Set();
  const layerIds=new Set(layers.map(layer=>layer.id));
  for(const layer of layers){textureIds.add(layer.texture);for(const t of Object.values(layer.textureOverrides||{}))textureIds.add(t);}
  for(const node of [root,...nodes])for(const appearance of Object.values(node.preset?.appearances||{}))if(appearance.texture)textureIds.add(appearance.texture);
  for(const [id,texture] of Object.entries(project.textures||{}))if(texture.instanceOwner===root.id)textureIds.add(id);
  const animations=(project.animations||[]).map(a=>{
    const propertyTracks=Object.fromEntries(Object.entries(a.propertyTracks||{}).filter(([id])=>ids.has(id)));
    const imageTracks=Object.fromEntries(Object.entries(a.imageTracks||{}).filter(([id])=>layerIds.has(id)));
    return {id:a.id,tracks:Object.fromEntries(Object.entries(a.tracks||{}).filter(([id])=>ids.has(id))),
      effects:Object.fromEntries(Object.entries(a.effects||{}).filter(([id])=>ids.has(id))),
      ...(Object.keys(imageTracks).length?{imageTracks}:{}),
      ...(Object.keys(propertyTracks).length?{propertyTracks}:{})};
  });
  const materials=Object.fromEntries(Object.entries(project.fxMaterialOwners||{}).filter(([,owner])=>owner===root.id).map(([id])=>[id,project.fxMaterials?.[id]]));
  return hash({preset:root.preset,nodes,layers,...(Object.keys(materials).length?{materials}:{}),textures:Object.fromEntries([...textureIds].sort().map(id=>[id,project.textures?.[id]])),animations});
}
export function sealSceneCache(project,root,extra=null){
  root.sceneInstance.cache={sourceHash:sceneSourceHash(project,root),contentHash:sceneContentHash(project,root),...(extra||{})};
}
export function validateSceneCache(project){
  const errors=[];
  for(const root of project.bones||[]){
    if(!root?.sceneInstance||root.instanceOwner||!root.sceneInstance.cache)continue;
    try{
      const cache=root.sceneInstance.cache;
      if(cache.sourceHash!==sceneSourceHash(project,root))errors.push(`场景引用已改变，请重新同步实例：${root.name||root.id}。`);
      else if(cache.contentHash!==sceneContentHash(project,root))errors.push(`引用预设的只读缓存已被修改，请打开源预设修改或先解除引用：${root.name||root.id}。`);
    }catch{errors.push(`场景引用数据无法校验：${root.name||root.id}。`);}
  }
  return errors;
}

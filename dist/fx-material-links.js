import {fxTextureFields,remapFxTextures} from './fx-diagnostics.js';

export function materialLinkTargets(scene){
  return [...scene.bones,...scene.layers].flatMap(item=>{
    const link=!item.instanceOwner&&scene.fxMaterialLinks?.[item.fxMaterial?.id];
    return link?[{item,link,id:item.fxMaterial.id}]:[];
  });
}

function snapshot(scene,id,source,materialId){
  const material=Object.hasOwn(source?.fxMaterials||{},materialId)&&source.fxMaterials[materialId];
  if(!material||source.fxEmbedded?.[materialId]||source.fxMaterialLinks?.[materialId])return false;
  const textures=new Map(),images={};
  for(const field of fxTextureFields){
    const key=material[field];
    if(!key||textures.has(key))continue;
    if(!Object.hasOwn(source.textures,key)||!source.textures[key]?.src)return false;
    const cacheId=id+'_'+field;
    textures.set(key,cacheId);
    images[cacheId]={...source.textures[key],fxLinkTexture:id};
  }
  Object.assign(scene.textures,images);
  // Maps which reuse a texture share one stable ID, preserving atlas data.
  (scene.fxMaterials??={})[id]=remapFxTextures(structuredClone(material),textures);
  return true;
}

export function linkFxMaterial(scene,sourceAssetId,source,materialId){
  const existing=Object.entries(scene.fxMaterialLinks||{}).find(([,link])=>link.sourceAssetId===sourceAssetId&&link.materialId===materialId);
  const id=existing?.[0]??'mat_'+crypto.randomUUID().replaceAll('-','');
  if(!snapshot(scene,id,source,materialId))throw Error('共享源材质或贴图已不存在。');
  (scene.fxMaterialLinks??={})[id]={sourceAssetId,materialId};
  return id;
}

export function pruneFxMaterialLinks(scene){
  if(!scene.fxMaterialLinks)return;
  const used=new Set(materialLinkTargets(scene).map(target=>target.id));
  for(const id of Object.keys(scene.fxMaterialLinks))if(!used.has(id)){
    delete scene.fxMaterialLinks[id];
    if(scene.fxMaterials)delete scene.fxMaterials[id];
  }
  const cachedTextures=new Set(Object.keys(scene.fxMaterialLinks).flatMap(id=>fxTextureFields.map(field=>scene.fxMaterials[id]?.[field]).filter(Boolean)));
  for(const [id,texture] of Object.entries(scene.textures))if(texture.fxLinkTexture&&!cachedTextures.has(id))delete scene.textures[id];
  if(!used.size){
    delete scene.fxMaterialLinks;
    if(!Object.keys(scene.fxMaterials||{}).length)delete scene.fxMaterials;
  }
}

export function resolveFxMaterialLinks(scene,assets){
  if(!scene.fxMaterialLinks)return;
  pruneFxMaterialLinks(scene);
  for(const [id,link] of Object.entries(scene.fxMaterialLinks||{})){
    if(snapshot(scene,id,Object.hasOwn(assets,link.sourceAssetId)?assets[link.sourceAssetId]?.scene:null,link.materialId))delete link.missing;
    else link.missing=true;
  }
  pruneFxMaterialLinks(scene);
}

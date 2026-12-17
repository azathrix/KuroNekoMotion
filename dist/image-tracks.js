import {surfaceFrame} from './mesh-motion.js';
import {findSprite,spriteKeyGeometry} from './sprite-slicer.js';

// Discrete picture changes live on the sampled pose, never on the shared layer.
// A symbol keeps them out of bone iteration and serialized animation data.
export const imageFrame=Symbol('imageFrame');
const linkedAppearance=Symbol("linked appearance");
const resolved=Symbol('resolvedImageLayer');
const EPS=1e-9,KEY_EPS=1e-7;
const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const id=value=>typeof value==='string'&&value.trim().length>0;
const allowed=new Set(['time','texture','textureOverrides','rect','spriteId','width','height','x','y','empty']);

export function getImageTrack(animation,layerId){
  const track=animation?.imageTracks?.[layerId];
  return Array.isArray(track)?track:[];
}

// A decoded preview may be downscaled relative to the original atlas.
export function paintImageCrop(canvas,image,meta,rect){
  const ctx=canvas.getContext('2d');
  ctx.clearRect(0,0,canvas.width,canvas.height);
  if(!meta||!image||image.complete===false||meta.placeholder)return;
  const r=rect||{x:0,y:0,width:meta.width,height:meta.height};
  const sx=(image.naturalWidth||image.width)/meta.width,sy=(image.naturalHeight||image.height)/meta.height;
  const scale=Math.min(canvas.width/r.width,canvas.height/r.height),w=r.width*scale,h=r.height*scale;
  ctx.drawImage(image,r.x*sx,r.y*sy,r.width*sx,r.height*sy,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
}

function keyError(key,duration){
  if(!record(key)||Object.keys(key).some(name=>!allowed.has(name)))return '图片关键帧格式无效';
  if(!Number.isFinite(key.time)||key.time<0||key.time>duration+EPS)return '图片关键帧超出动作范围';
  if(!id(key.texture))return '图片关键帧需要纹理';
  if(key.empty!==undefined&&typeof key.empty!=='boolean')return '透明空帧标记无效';
  if(['x','y'].some(k=>key[k]!==undefined&&!Number.isFinite(key[k])))return '图片偏移无效';
  if(['width','height'].some(k=>key[k]!==undefined&&(!Number.isFinite(key[k])||key[k]<=0)))return '图片显示宽高应大于零';
  const r=key.rect;
  if(r!==undefined&&(!record(r)||![r.x,r.y,r.width,r.height].every(Number.isFinite)||r.x<0||r.y<0||r.width<=0||r.height<=0))return '图片裁区无效';
  const overrides=key.textureOverrides;
  if(overrides!==undefined&&(!record(overrides)||Object.entries(overrides).some(([name,texture])=>!id(name)||!id(texture))))return '图片外观映射无效';
}

// Replace the entire record. Omitting a previously authored crop means full image.
export function upsertImageKey(animation,layerId,key){
  if(!id(layerId)||!Number.isFinite(animation?.duration)||animation.duration<=0)throw Error('请选择有效的动作和图片图层。');
  const error=keyError(key,animation.duration);
  if(error)throw Error(error+'：'+layerId);
  const next=structuredClone(key),keys=getImageTrack(animation,layerId).filter(k=>Math.abs(k.time-key.time)>KEY_EPS);
  keys.push(next);keys.sort((a,b)=>a.time-b.time);
  animation.imageTracks={...animation.imageTracks,[layerId]:keys};
  return next;
}

export function removeImageKey(animation,layerId,time){
  if(!Number.isFinite(time))throw Error('图片关键帧时间无效。');
  const old=getImageTrack(animation,layerId),keys=old.filter(k=>Math.abs(k.time-time)>KEY_EPS);
  if(keys.length===old.length)return false;
  const tracks={...animation.imageTracks};
  if(keys.length)tracks[layerId]=keys;else delete tracks[layerId];
  if(Object.keys(tracks).length)animation.imageTracks=tracks;else delete animation.imageTracks;
  return true;
}

// Local clip time, already wrapped by the playback clock. Scrubbing the exact
// endpoint still exposes the last key of a loop in the editor.
export function sampleImageKey(animation,layerId,time=0){
  const keys=getImageTrack(animation,layerId);
  let lo=0,hi=keys.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(keys[mid].time<=time+EPS)lo=mid+1;else hi=mid;
  }
  return keys[lo-1]??null;
}

export function sampleImageTracks(animation,time,pose,hiddenLayers){
  for(const layerId of Object.keys(animation.imageTracks)){
    if(hiddenLayers?.has(layerId))continue;
    const key=sampleImageKey(animation,layerId,time);
    if(key)(pose[imageFrame]??=new Map()).set(layerId,key);
  }
}

// Textures and layers are scoped to the source document. An instance may use
// a different appearance, so remap every variant before resolving its frame.
export function remapImageKey(key,textureMap){
  const result={...key,texture:textureMap[key.texture]};
  if(key.textureOverrides)result.textureOverrides=Object.fromEntries(
    Object.entries(key.textureOverrides).map(([state,id])=>[state,textureMap[id]]));
  return result;
}

// Embedded copies and fixed bindings have local editable keys. A cycle whose
// first key is delayed must restore the layer's base artwork at its start.
export function compileInsertedImages(animation,layer,textureMap,base,targetDuration,at,repeat){
  const keys=getImageTrack(animation,layer.id);
  if(!keys.length)return [];
  const mapped=keys.map(key=>remapImageKey(key,textureMap)),result=[];
  for(let offset=at;offset<targetDuration-KEY_EPS;offset+=animation.duration){
    const next=repeat&&offset+animation.duration<targetDuration-KEY_EPS;
    if(offset>at&&keys[0].time>KEY_EPS)result.push({...structuredClone(base),time:offset});
    for(const key of mapped){
      const time=offset+key.time;
      if(time>targetDuration+EPS||(next&&key.time>=animation.duration-KEY_EPS))break;
      result.push({...structuredClone(key),time:Math.min(targetDuration,time)});
    }
    if(!repeat)break;
  }
  return result;
}

export function getLayerAppearance(project, layer, appearance = project.appearance || 'normal') {
  const owner=layer.appearanceRoot?project.bones?.find(node=>node.id===layer.appearanceRoot):null;
  const scoped=owner?.parent ? owner.preset : null;
  if(scoped)appearance=layer[linkedAppearance]||scoped.appearance||'normal';
  const catalog=scoped?.appearances||project.appearances;
  return {id:appearance,catalog:catalog||{},rootId:owner?.id||project.bones?.find(node=>!node.parent)?.id};
}

export function resolveImageLayer(project,layer,pose,appearance){
  const key=pose?.[imageFrame]?.get(layer.id);
  if(layer[resolved])return layer;
  const linked=pose?.[surfaceFrame]?.linked?.get(layer.id);
  if(linked){
    layer={...layer,[linkedAppearance]:linked.appearance,visible:linked.visible};
    if(linked.texture){layer.texture=linked.texture;layer.appearanceLinked=false;}
  }
  if(!key)return layer;
  const state=key.textureOverrides&&getLayerAppearance(project,layer,appearance).id;
  const texture=state&&Object.hasOwn(key.textureOverrides,state)?key.textureOverrides[state]:key.texture;
  const meta=project.textures?.[texture];
  const spr=key.spriteId?findSprite(meta,key.spriteId):null;
  if(spr){
    const geom=spriteKeyGeometry(spr,layer,key.width===undefined||key.width===spr.rect.width);
    return {...layer,[resolved]:true,texture,appearanceLinked:false,textureOverrides:undefined,
      x:layer.x+(key.x??geom.x),y:layer.y+(key.y??geom.y),width:key.width??geom.width,height:key.height??geom.height,
      rect:geom.rect};
  }
  return {...layer,[resolved]:true,texture,appearanceLinked:false,textureOverrides:undefined,
    x:layer.x+(key.x??0),y:layer.y+(key.y??0),width:key.width??layer.width,height:key.height??layer.height,
    rect:key.rect??{x:0,y:0,width:meta?.width,height:meta?.height}};
}

export function validateImageTracks(project){
  const errors=[];
  let layers;
  for(const animation of Array.isArray(project.animations)?project.animations:[]){
    if(animation?.imageTracks===undefined)continue;
    if(!record(animation.imageTracks)){errors.push('图片轨道格式无效：'+animation.id);continue;}
    layers??=new Map((Array.isArray(project.layers)?project.layers:[]).filter(record).map(l=>[l.id,l]));
    for(const [layerId,keys] of Object.entries(animation.imageTracks)){
      const layer=layers.get(layerId),path=animation.id+'/'+layerId;
      if(!layer||layer.skin||layer.surface||layer.carrier){errors.push('图片轨道需要普通图片图层：'+path);continue;}
      if(!Array.isArray(keys)){errors.push('图片关键帧列表无效：'+path);continue;}
      const {catalog}=getLayerAppearance(project,layer);
      let previous=-Infinity;
      for(const key of keys){
        const error=keyError(key,animation.duration);
        if(error){errors.push(error+'：'+path);continue;}
        if(key.time<=previous+KEY_EPS)errors.push('图片关键帧时间必须依次递增：'+path);
        previous=key.time;
        for(const state of Object.keys(key.textureOverrides||{})){
          if(!Object.hasOwn(catalog,state))errors.push('图片关键帧引用了不存在的外观：'+path+'/'+state);
        }
        for(const texture of [key.texture,...Object.values(key.textureOverrides||{})]){
          const meta=project.textures?.[texture],r=key.rect;
          if(!Object.hasOwn(project.textures||{},texture)||!meta)errors.push('图片关键帧缺少纹理：'+path+'/'+texture);
          else if(meta.instanceOwner&&meta.instanceOwner!==layer.instanceOwner)errors.push('图片关键帧不能使用其他实例的只读纹理：'+path+'/'+texture);
          else if(r&&(r.x+r.width>meta.width+EPS||r.y+r.height>meta.height+EPS))errors.push('图片裁区超出纹理范围：'+path+'/'+texture);
        }
      }
    }
  }
  return errors;
}

export function retainImageTracks(animations,layers){
  if(!animations.some(a=>a?.imageTracks))return;
  const ids=new Set(layers.map(l=>l.id));
  for(const animation of animations)if(record(animation?.imageTracks)){
    const tracks=Object.fromEntries(Object.entries(animation.imageTracks).filter(([id])=>ids.has(id)));
    if(Object.keys(tracks).length)animation.imageTracks=tracks;else delete animation.imageTracks;
  }
}

export function forEachImageTexture(scene,visit){
  for(const animation of scene.animations||[])for(const [layerId,keys] of Object.entries(animation?.imageTracks||{})){
    if(!Array.isArray(keys))continue;
    for(const key of keys){
      if(!record(key))continue;
      visit(key.texture,layerId,animation,key.time);
      if(key.textureOverrides)for(const texture of new Set(Object.values(key.textureOverrides))){
        if(texture!==key.texture)visit(texture,layerId,animation,key.time);
      }
    }
  }
}

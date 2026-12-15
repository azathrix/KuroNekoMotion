import {getLayerTextureId,samplePose} from './engine.js';
import {wardrobeFrame} from './mesh-motion.js';
import {applyLayerSwapsToProject} from './animation-blend.js';
import {resolveImageLayer} from './image-tracks.js';

// Priority is a scheduling hint. Decode every referenced page before the
// atomic swap so an immediate seek, export or missing page remains reliable.
export function firstFrameTextures(scene,view={}){
  const clip=scene.animations?.find(a=>a.id===view?.animation)||scene.animations?.[0];
  const pose=clip&&(clip.wardrobe||clip.imageTracks||clip.meshMotion||clip.clipTracks)?samplePose(scene,clip,view?.time||0):null;
  if(clip&&!view?.isolate&&['animate','preview','states'].includes(view?.stage)&&(clip.appearance||clip.layerSwaps))
    scene=applyLayerSwapsToProject(scene,clip.appearance,clip.layerSwaps);
  const appearance=pose?.[wardrobeFrame]?.appearance||scene.appearance;
  const ids=new Set(),materials=scene.fxMaterials||{};
  const include=ref=>{
    if(!ref)return;
    for(const value of [materials[ref.id],ref,ref.overrides]){
      if(!value)continue;
      for(const key of ['mainTexture','noiseTexture','detailTexture','maskTexture'])if(value[key])ids.add(value[key]);
    }
  };
  for(const base of scene.layers||[]){
    const layer=resolveImageLayer(scene,base,pose,appearance);
    if(layer.visible===false&&!layer.mask)continue;
    ids.add(getLayerTextureId(scene,layer,appearance));include(layer.fxMaterial);
  }
  for(const node of scene.bones||[]){
    include(node.fxMaterial);
    for(const spec of [node.trail,node.emitter])if(spec?.texture)ids.add(spec.texture);
  }
  return ids;
}

// Live documents retain their own decoded images. This budget only bounds
// reusable entries between documents, including previews of closed scenes.
export function imagePool(decode,budget=96*1024*1024){
  const cache=new Map(),recent=new Map();let bytes=0;
  // Retain no strong reference to evicted pixels. When two large documents
  // share an atlas, the installed canvas may still own it during a switch.
  let recentBytes=0;
  function forget(src){
    if(recent.delete(src))recentBytes-=src.length;
  }
  function evict(src,entry){
    cache.delete(src);bytes-=entry.size;
    if(!entry.weak||src.length>16*1024*1024)return;
    forget(src);recent.set(src,entry.weak);recentBytes+=src.length;
    while(recent.size>96||recentBytes>16*1024*1024)forget(recent.keys().next().value);
  }
  function load(src,priority){
    const hit=cache.get(src);
    if(hit){cache.delete(src);cache.set(src,hit);return hit.task;}
    const live=recent.get(src)?.deref();forget(src);
    const entry={size:0};cache.set(src,entry);
    entry.task=Promise.resolve().then(()=>{
      if(live)return live;
      if(globalThis.kuroBenchmark)performance.measure('kuro.imageDecode',{start:performance.now(),duration:0});
      return decode(src,priority);
    }).then(image=>{
      if(cache.get(src)===entry){
        entry.size=4*image.naturalWidth*image.naturalHeight+src.length;bytes+=entry.size;
        if((entry.size>budget||entry.size>=1024*1024)&&typeof WeakRef==='function')entry.weak=new WeakRef(image);
        // A single oversize page must not flush the rest of the working set.
        if(entry.size>budget)evict(src,entry);
        else if(bytes>budget)for(const [key,item] of cache){
          if(item.size)evict(key,item);
          if(bytes<=budget)break;
        }
      }
      return image;
    },error=>{if(cache.get(src)===entry)cache.delete(src);throw error;});
    return entry.task;
  }
  load.stats=()=>({cachedImages:cache.size,cachedBytes:bytes,weakEntries:recent.size});
  load.prepare=async(scene,view)=>{
    const priority=firstFrameTextures(scene,view);
    const textures=Object.entries(scene.textures||{}).filter(([,t])=>t.src);
    const byId=new Map();
    for(const [id,t] of textures)if(priority.has(id))byId.set(id,load(t.src,'high'));
    const asset=scene.asset?.src?load(scene.asset.src,'high'):null;
    const states=Object.entries(scene.appearances||{}).filter(([,a])=>a.src);
    const appearances=states.map(async([id,a])=>[id,await load(a.src,id===scene.appearance?'high':'low')]);
    const pages=textures.map(async([id,t])=>[id,await (byId.get(id)||load(t.src,'low'))]);
    const [image,entries,images]=await Promise.all([asset,Promise.all(appearances),Promise.all(pages)]);
    return {image,appearances:Object.fromEntries(entries),textures:Object.fromEntries(images)};
  };
  return load;
}

export function idleCovers(generate){
  const cache=new WeakMap();let tail=Promise.resolve();
  const idle=()=>new Promise(resolve=>globalThis.requestIdleCallback?requestIdleCallback(resolve,{timeout:500}):setTimeout(resolve,16));
  return (item,slot)=>{
    const key=JSON.stringify([item.cover,item.revision]);
    const old=cache.get(item.scene);if(old?.key===key)return Promise.resolve(old.src);
    const task=tail.then(idle).then(async()=>{
      if(!slot.isConnected)return;
      const src=await generate(item);cache.set(item.scene,{key,src});return src;
    });
    tail=task.catch(()=>{});return task;
  };
}

export function recoveryDiff(base,draft){
  const rows=[];
  const compare=(name,a,b)=>{
    const left=new Map(a.map(x=>[x.id,x])),right=new Map(b.map(x=>[x.id,x]));
    for(const id of new Set([...left.keys(),...right.keys()])){
      const l=left.get(id),r=right.get(id);
      if(l===r||JSON.stringify(l)===JSON.stringify(r))continue;
      rows.push({name,label:r?.name||l?.name||id,id,state:!l?'新增':!r?'移除':'修改'});
    }
  };
  for(const [key,label] of Object.entries({bones:'节点',layers:'图层',animations:'动作'}))compare(label,base?.[key]||[],draft[key]||[]);
  for(const [key,label] of Object.entries({textures:'贴图',appearances:'外观',sceneLibrary:'引用'})){
    const entries=s=>Object.entries(s?.[key]||{}).map(([id,item])=>({...item,id}));compare(label,entries(base),entries(draft));
  }
  const other=s=>Object.entries(s||{}).filter(([id])=>!['bones','layers','animations','textures','appearances','sceneLibrary'].includes(id)).map(([id,value])=>({id,value}));
  compare('场景',other(base),other(draft));return rows;
}

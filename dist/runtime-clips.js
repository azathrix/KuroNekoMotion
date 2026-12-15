import {resolveBoneMask} from './animation-blend.js';
import {needsLayerScope,linkedVisualMappingIssue} from './mesh-motion.js';
import {instanceSource,playbackTracks,resolveSourceClip,normalizeClipSegment,continuousCut} from './clip-track.js';
import {remapImageKey} from './image-tracks.js';
import {bakeTargets} from './kinematics.js';
import {hasLinkedFx} from './fx-render.js';

// Keep references at segment granularity. The player looks up the mapped clip
// for each instance, including repeats, without baking sampled parent keys.
export function compileRuntimeClips(scene,runtime){
  const clips=Object.create(null),identity=id=>id;
  function link(source,animation,output,node=identity,layer=identity,texture=identity){
    delete output.clipTracks;
    const tracks=playbackTracks(source,animation,true)||{};
    for(const [id,segments] of Object.entries(tracks)){
      if(!segments?.length)continue;
      const root=source.bones.find(n=>n.id===id),ref=root?.sceneInstance,cache=ref?.cache;
      const child=instanceSource(source,id),placement=source.bones.find(n=>n.id===cache?.placementId);
      if(!child||!placement||!node(placement.id))throw Error(`无法定位子场景的放置节点 · ${id}`);
      const mapNode=k=>node(cache.nodeMap[k]),mapLayer=k=>layer(cache.images?.layerMap[k]),mapTexture=k=>texture(cache.images?.textureMap[k]);
      const instance={id:node(id),localId:id,placement:node(placement.id),source:ref.resourceId,x:root.x-placement.x,y:root.y-placement.y,scale:ref.scale??1,segments:[]};
      if(needsLayerScope(child)){
        const issue=linkedVisualMappingIssue(source,root,child);
        if(issue)throw Error('子场景映射失效，请重新同步实例 · '+id+' / '+issue);
        // A slot index and drawing depth are local to one linked scene.
        instance.scope={z:ref.z,appearance:ref.appearance,nodes:Object.values(cache.nodeMap).map(node),
          depths:Object.fromEntries(child.layers.filter(l=>!l.carrier).map(l=>[mapLayer(l.id),l.z??0]))};
      }
      (output.childTracks??=[]).push(instance);
      for(const seg of [...segments].sort((a,b)=>a.start-b.start)){
        const original=resolveSourceClip(child,seg),clip=original&&bakeTargets(child,original);
        if(!clip)throw Error(`子场景动作不存在 · ${id} / ${seg.sourceClip}`);
        const key=JSON.stringify([instance.id,clip.id,!!seg.fixed]);
        const timing=seg.fixed?{offset:0,fadeIn:0,fadeOut:0,repetitions:0,...seg}:normalizeClipSegment(seg,{sourceScene:child,parentDuration:animation.duration});
        const previous=instance.segments.at(-1);
        if(continuousCut(previous,timing,clip))timing.continues=true;
        instance.segments.push({...timing,clip:key});
        if(clips[key])continue;
        const target=clips[key]={id:clip.id,name:clip.name||clip.id,duration:clip.duration,loop:!!clip.loop,events:structuredClone(clip.events||[]),tracks:{}};
        if(instance.scope){
          target.appearanceRoot=instance.id;
          const mapLayers=values=>Object.fromEntries(Object.entries(values).map(([k,v])=>[mapLayer(k),structuredClone(v)]));
          if(clip.appearance)target.appearance=clip.appearance;
          if(clip.wardrobe)target.wardrobe=clip.wardrobe.map(k=>({...k,layers:mapLayers(k.layers)}));
          if(clip.materials)target.materials=mapLayers(clip.materials);
          if(clip.layerSwaps){
            target.layerSwaps=mapLayers(clip.layerSwaps);
            for(const swap of Object.values(target.layerSwaps))if(swap.texture)swap.texture=mapTexture(swap.texture);
          }
          if(clip.mask){
            const mask=resolveBoneMask(child,clip.mask);
            target.blendMask={bones:[...mask.bones].map(mapNode),channels:[...(mask.channels||['x','y','rotation','sx','sy','opacity'])]};
          }
        }
        if(clip.meshMotion){
          const motion=target.meshMotion=structuredClone(clip.meshMotion);
          for(const field of ['basis','tint','deform'])if(motion[field]){
            const remap=field==='deform'?mapLayer:mapNode;
            motion[field]=Object.fromEntries(Object.entries(motion[field]).map(([k,v])=>[remap(k),v]));
          }
          for(const key of motion.order)key.ids=key.ids.map(mapLayer);
          for(const mask of motion.masks||[])mask.bone=mapNode(mask.bone);
        }
        if(clip.fxKeys)target.fxKeys=Object.fromEntries(Object.entries(clip.fxKeys).map(([key,lanes])=>{
          const separator=key.indexOf(':'),kind=key.slice(0,separator),id=key.slice(separator+1);
          const mapped=kind==='layer'?mapLayer(id):mapNode(id);
          if(!mapped)throw Error(`子场景材质轨缺少映射 · ${instance.id} / ${key}`);
          return [kind+':'+mapped,structuredClone(lanes)];
        }));
        if(!seg.fixed||clip.meshMotion||hasLinkedFx(child)){
          for(const field of ['tracks','effects','propertyTracks'])if(clip[field]){
            target[field]=Object.fromEntries(Object.entries(clip[field]).filter(([k])=>mapNode(k)&&mapNode(k)!==instance.placement)
              .map(([k,v])=>[mapNode(k),structuredClone(v)]));
          }
          if(clip.imageTracks){
            const textures=Object.fromEntries(Object.keys(child.textures).map(k=>[k,mapTexture(k)]));
            target.imageTracks=Object.fromEntries(Object.entries(clip.imageTracks).map(([k,keys])=>{
              if(!mapLayer(k))throw Error(`子场景图片层缺失 · ${id} / ${k}`);
              return [mapLayer(k),keys.map(key=>remapImageKey(structuredClone(key),textures))];
            }));
          }
        }
        link(child,clip,target,mapNode,mapLayer,mapTexture);
      }
    }
  }
  for(const [i,animation] of scene.animations.entries())link(scene,animation,runtime.animations[i]);
  if(Object.keys(clips).length)runtime.subClips=clips;
}

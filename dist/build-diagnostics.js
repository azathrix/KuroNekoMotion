import {linkedVisualMappingIssue} from './mesh-motion.js';
import {getPropertyDescriptor} from './property-registry.js';
import {isSpatialNode} from './scene-guards.js';
import {fxDataDiagnostics,fxMaterialLinkDiagnostics,nestedFxDiagnostics} from './fx-diagnostics.js';

// Check target capabilities independently of document validation.
export function godotExportDiagnostics(project){
  const diagnostics=project?nestedFxDiagnostics(project):[],seen=new Set();
  function visit(value,path,mapped=false){
    if(!value||seen.has(value))return;seen.add(value);
    diagnostics.push(...fxDataDiagnostics(value,path),...fxMaterialLinkDiagnostics(value,path));
    const root=value.bones?.find(n=>n&&!n.parent);
    if(root?.kind&&isSpatialNode(root)&&root.kind!=='group')diagnostics.push({code:'unsupported-root',path,nodeId:root.id,message:`${path} / ${root.name||root.id} (${root.kind}) 请使用 Node 或 Node2D 作为根`});
    if(value!==project&&!mapped&&(value.layers?.some(l=>l.surface)||value.animations?.some(a=>a.meshMotion))){
      diagnostics.push({code:'unsupported-mesh-motion',path,message:`${path} (嵌套场景中的三角网格、插槽与变形轨道)`});
    }
    if(value.layers?.some(l=>l.surface?.mask?.points?.length>256)||value.animations?.some(a=>a.meshMotion?.masks?.some(m=>m.keys?.some(k=>k.values?.length>256)))){
      diagnostics.push({code:'unsupported-mask-size',path,message:`${path} (单个裁剪多边形最多 128 个点)`});
    }
    for(const animation of value.animations||[]){
      if(value!==project&&!mapped&&(animation.mask||animation.appearance||animation.wardrobe||animation.materials)){
        diagnostics.push({code:'unsupported-clip-override',path,animationId:animation.id,message:`${path} / ${animation.name||animation.id} (${animation.mask?'动作混合遮罩':'动作指定外观'})`});
      }
      for(const [layerId,keys] of Object.entries(animation.imageTracks||{}))if(Array.isArray(keys)&&keys.length){
        const layer=value.layers?.find(item=>item.id===layerId);
        if(layer&&!layer.surface&&!layer.skin&&!layer.carrier)continue;
        diagnostics.push({code:'unsupported-image-track',path,animationId:animation.id,nodeId:layer?.bone,layerId,message:`${path} / ${animation.name||animation.id} / ${layer?.name||layerId} (图片关键帧)`});
      }
      for(const [nodeId,properties] of Object.entries(animation.propertyTracks||{})){
        for(const [propertyId,keys] of Object.entries(properties||{}))if(Array.isArray(keys)&&keys.length){
          const node=value.bones?.find(item=>item.id===nodeId);
          if(node&&getPropertyDescriptor(propertyId,node))continue;
          diagnostics.push({code:'unsupported-property-animation',path,animationId:animation.id,nodeId,propertyId,message:`${path} / ${animation.name||animation.id} / ${node?.name||nodeId} / ${propertyId}`});
        }
      }
      for(const [nodeId,segments] of Object.entries(animation.clipTracks||{}))if(Array.isArray(segments)&&segments.length){
        const node=value.bones?.find(item=>item.id===nodeId);
        if(!node?.sceneInstance)diagnostics.push({code:'unsupported-clip-track',path,animationId:animation.id,nodeId,message:`${path} / ${animation.name||animation.id} / ${node?.name||nodeId} (子场景 Clip 缺少引用根)`});
      }
      if(value!==project&&!mapped&&animation.layerSwaps&&Object.keys(animation.layerSwaps).length){
        diagnostics.push({code:'unsupported-layer-swap',path,animationId:animation.id,message:`${path} / ${animation.name||animation.id} (动作部件切换)`});
      }
    }
    for(const [id,entry] of Object.entries(value.sceneLibrary||{})){
      const instances=value.bones?.filter(n=>n.sceneInstance?.resourceId===id);
      const mapped=value===project&&instances?.length;
      if(mapped)for(const node of instances){
        const issue=linkedVisualMappingIssue(project,node,entry.scene);
        if(issue)diagnostics.push({code:'invalid-instance-map',path,nodeId:node.id,message:path+' / '+node.name+' / '+issue+' (请重新同步实例)'});
      }
      visit(entry.scene,path+' / '+(entry.name||entry.scene?.name||'引用预设'),mapped);
    }
  }
  visit(project,project?.name||'预设');return diagnostics;
}

export function godotFeatureLabel({code}){
  if(code==='unsupported-nested-fx')return '嵌套战斗特效';
  if(code.includes('-fx-'))return '战斗特效数据';
  if(code==='invalid-instance-map')return '缺少映射的子场景';
  if(code==='unsupported-root')return '功能节点作为根';
  if(code==='unsupported-clip-override')return '动作遮罩或指定外观';
  if(code==='unsupported-image-track')return '图片关键帧';
  if(code==='unsupported-mesh-motion')return '三角网格与插槽动画';
  if(code==='unsupported-mask-size')return '超过 128 点的裁剪';
  return code==='unsupported-clip-track'?'子场景 Clip 轨道':code==='unsupported-layer-swap'?'动作部件切换':'属性动画';
}

export function assertGodotExportSupported(project){
  const diagnostics=godotExportDiagnostics(project);
  if(!diagnostics.length)return;
  const first=diagnostics[0];
  if(first.code.startsWith('invalid-fx-'))throw Error(`无法导出战斗特效：${first.message}。`);
  const label=godotFeatureLabel(first);
  throw Error(`当前 Godot 播放器尚未接入${label}：${first.message}。请先保存工程，或使用图片 / 序列帧导出；轨道数据会完整保存在工程中。`);
}

import {applyEdit,collectBounds,computeBoneMatrices,getBoneWorld,getLayerTextureId,getLayerVertices,
  renderCharacter,sampleEffects,validateProject} from './engine.js';
import {sampleEditorPose} from './node-transform.js';
import {getImageTrack,resolveImageLayer} from './image-tracks.js';
import {applyLayerSwapsToProject} from './animation-blend.js';
import {editTiming,guardCuts,TIMING_EPS} from './timing.js';
import {layerDepth,sampleMeshMotion,surfaceFrame} from './mesh-motion.js';
import {assertEditableLayer,isInstanceChild,isSpatialNode} from './scene-guards.js';
import {listSkinInfluenceNodes} from './skin-tools.js';
import {copyScene} from './scene-copy.js';

const channels=['x','y','rotation','sx','sy','opacity'];
const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const index=value=>Number.isSafeInteger(value)&&value>=0;

function activeClip(project,id,fps){
  const clip=project.animations?.find(item=>item.id===id);
  if(!clip)throw Error('请选择当前动作。');
  if(!Number.isFinite(fps)||fps<=0)throw Error('时间轴帧率无效。');
  return clip;
}

function frameTime(clip,fps,frame,current){
  if(frame!==undefined&&!index(frame))throw Error('帧号应为非负整数。');
  const time=frame===undefined?current:frame/fps;
  if(!Number.isFinite(time)||time<0||time>clip.duration+1e-8)throw Error('缺少帧号或超出当前动作范围。');
  return Math.abs(clip.duration-time)<1e-8?clip.duration:time;
}

function writePose(project,clip,time,items){
  const tracks={...clip.tracks};
  const atTime=k=>Math.abs(k.time-time)<TIMING_EPS;
  let pose;
  const keys=items.map(item=>{
    const {nodeId,values}=item||{};
    if(typeof nodeId!=='string'||!nodeId||!record(values)||!Object.keys(values).length||
      Object.entries(values).some(([key,value])=>!channels.includes(key)||!Number.isFinite(value)))
      throw Error('姿势需要有效的 nodeId 和数值通道 x、y、rotation、sx、sy 或 opacity。');
    const track=Object.hasOwn(tracks,nodeId)?tracks[nodeId]:[];
    let key=track.find(atTime);
    // All channels share an easing. Split the original span before inserting
    // a partial pose so untouched channels keep their timing on both sides.
    if(!key&&track.length>1){
      const split=copyScene(track);
      guardCuts(split,clip,time,time);
      if(split.length>track.length){
        // A cut on the loop seam is stored at duration by the retiming tool.
        if(time===0&&Math.abs(split.at(-1).time-clip.duration)<TIMING_EPS&&track.at(-1).time<clip.duration-TIMING_EPS)
          split.unshift({...split.pop(),time:0});
        tracks[nodeId]=split;
        key=split.find(atTime);
        if(key)key.time=time;
      }
    }
    const base=key??(pose??=sampleEditorPose(project,clip,time))[nodeId];
    const ref={boneId:nodeId,time:key?.time??time,easing:key?(key.easing??'linear'):'smooth'};
    if(key?.curve)ref.curve=key.curve;
    for(const channel of channels)if(base?.[channel]!==undefined)ref[channel]=base[channel];
    return {...ref,...values};
  });
  const animations=project.animations.map(a=>a===clip?{...clip,tracks}:a);
  // Use timeline guards for linked/locked nodes and automatic foot contacts.
  return editTiming({...project,animations},clip.id,{type:'paste',keys});
}

function editMesh(project,clip,method,params,fps){
  const {layerId,vertex,weights,frame,x,y,influence}=params;
  const layer=typeof layerId==='string'&&assertEditableLayer(project,layerId);
  if(!layer||layer.locked||project.bones.find(node=>node.id===layer.bone)?.locked)throw Error('请选择未锁定的网格图层。');
  if(!index(vertex))throw Error('网格顶点编号无效。');
  if(method==='set_weight'){
    if(!layer.skin?.weights[vertex])throw Error('请选择普通蒙皮网格上的有效顶点。');
    const valid=new Set(listSkinInfluenceNodes(project,layer).map(node=>node.id));
    if(!Array.isArray(weights)||!weights.length||weights.length>4||weights.some(w=>!valid.has(w?.bone)||!Number.isFinite(w.weight)))
      throw Error('每个顶点需要 1 到 4 个可用的骨骼权重。');
    const skin={...layer.skin,weights:[...layer.skin.weights]};
    skin.weights[vertex]=weights.map(({bone,weight})=>({bone,weight}));
    return applyEdit(project,{type:'update_layer',layerId,values:{skin}});
  }
  const rows=layer.surface?.weights;
  if(!rows?.[vertex])throw Error('逐帧变形仅支持已有的三角网格 surface，请检查图层和顶点编号。');
  if(![x,y].every(Number.isFinite)||influence!==undefined&&(!index(influence)||!rows[vertex][influence]))
    throw Error('请输入有效的变形偏移和影响编号。');
  const time=frameTime(clip,fps,frame);
  const next=copyScene(project),animation=next.animations.find(a=>a.id===clip.id);
  const motion=animation.meshMotion??={version:1,order:[],basis:{},deform:{}};
  const keys=Object.hasOwn(motion.deform,layerId)?motion.deform[layerId]:[];
  let key=keys.find(k=>Math.abs(k.time-time)<1e-9);
  if(!key){
    // A hidden slot may still have authored offsets. Sample this track without
    // the draw-order filter and preserve all untouched influences at the cut.
    const sample=sampleMeshMotion({order:[],basis:{},deform:{[layerId]:keys}},time).deform.get(layerId);
    const previous=keys.findLast(k=>k.time<time);
    const values=sample?[...sample]:Array(rows.reduce((n,row)=>n+2*row.length,0)).fill(0);
    key={time,values,...(previous?.step?{step:true}:{})};
    keys.push(key);
    keys.sort((a,b)=>a.time-b.time);
    motion.deform={...motion.deform,[layerId]:keys};
  }
  const offset=rows.slice(0,vertex).reduce((n,row)=>n+2*row.length,0);
  for(let i=0;i<rows[vertex].length;i++){
    if(influence!==undefined&&i!==influence)continue;
    key.values[offset+2*i]=x;
    key.values[offset+2*i+1]=y;
  }
  const errors=validateProject(next);
  if(errors.length)throw Error(errors.slice(0,4).join('\n'));
  return next;
}

// All public edits produce a validated snapshot; transaction ownership, undo,
// publishing the snapshot and redrawing are responsibilities of the UI bridge.
export function editMotion(project,animationId,method,params,{fps,time}){
  const clip=activeClip(project,animationId,fps);
  const {nodeId,frame,property,value,values,poses,curve,points,layerId}=params;
  if(method==='set_weight'||method==='set_deform')return editMesh(project,clip,method,params,fps);
  const at=frameTime(clip,fps,frame,method==='set_pose'?time:undefined);
  switch(method){
    case 'set_pose': {
      const items=poses===undefined?[{nodeId,values}]:poses;
      if(!Array.isArray(items)||!items.length||items.length>project.bones.length||
        poses!==undefined&&(nodeId!==undefined||values!==undefined)||new Set(items.map(p=>p?.nodeId)).size!==items.length)
        throw Error('请选择单个节点或不重复的 poses 列表。');
      return writePose(project,clip,at,items);
    }
    case 'set_key':
      if(!channels.includes(property))throw Error('无效的姿势通道。');
      return writePose(project,clip,at,[{nodeId,values:{[property]:value}}]);
    case 'set_curve':
      return editTiming(project,animationId,{type:'ease',keys:[{boneId:nodeId,time:at}],easing:curve,curve:points});
    case 'set_attachment': {
      const key={time:at,texture:params.texture};
      for(const name of ['x','y','width','height','rect','textureOverrides'])if(Object.hasOwn(params,name))key[name]=params[name];
      return applyEdit(project,{type:'set_image_key',animationId,layerId,key});
    }
    default: throw Error('未知编辑命令。');
  }
}

function hierarchy(project,clip){
  const nodes=project.bones.map(node=>({
    id:node.id,name:node.name,kind:node.kind,parent:node.parent,locked:!!node.locked,instanceOwner:node.instanceOwner,
    spatial:isSpatialNode(node),keyCount:clip.tracks?.[node.id]?.length||0
  }));
  const layers=project.layers.map(layer=>({
    id:layer.id,name:layer.name,bone:layer.bone,texture:layer.texture,locked:!!layer.locked,instanceOwner:layer.instanceOwner,
    mesh:layer.skin?'skin':layer.surface?'surface':null,vertices:(layer.skin||layer.surface)?.weights.length,
    cols:layer.skin?.cols,rows:layer.skin?.rows,imageKeyCount:getImageTrack(clip,layer.id).length
  }));
  return {nodes,layers};
}

function poseInfo(project,clip,{nodeId,layerId},time,fps){
  const sample=sampleEditorPose(project,clip,time);
  if(nodeId!==undefined&&!Object.hasOwn(sample,nodeId))throw Error('找不到可采样的空间节点。');
  const opacity=Object.create(null),matrices=computeBoneMatrices(project,sample,opacity);
  const ids=nodeId===undefined?Object.keys(sample):[nodeId];
  const pose=Object.fromEntries(ids.map(id=>[id,{sx:1,sy:1,opacity:1,...sample[id]}]));
  const world=Object.fromEntries(ids.map(id=>[id,getBoneWorld(project,sample,id,matrices)]));
  const layers=project.layers.filter(layer=>(layerId===undefined||layer.id===layerId)&&(nodeId===undefined||layer.bone===nodeId))
    .map(source=>{
      const layer=resolveImageLayer(project,source,sample);
      const depth=layerDepth(layer,sample,project.appearance);
      const alpha=(layer.opacity??1)*(opacity[layer.bone]??1);
      return {id:layer.id,bone:layer.bone,texture:getLayerTextureId(project,layer),rect:layer.rect,z:depth,
        visible:depth!==null&&layer.visible!==false&&alpha>0,opacity:alpha,x:layer.x,y:layer.y,width:layer.width,height:layer.height,
        ...(layerId!==undefined?{
          vertices:getLayerVertices(project,sample,layer,matrices),weights:(layer.skin||layer.surface)?.weights,
          deform:sample[surfaceFrame]?.deform.get(layer.id),imageKeys:getImageTrack(clip,layer.id)
        }:{})};
    });
  if(layerId!==undefined&&!layers.length)throw Error('未找到匹配的图层。');
  return {animationId:clip.id,time,frame:Math.round(time*fps),pose,world,layers,
    ...(nodeId===undefined?{}:{keys:clip.tracks?.[nodeId]||[]})};
}

function capture(project,clip,method,params,{fps,time,textureImages}){
  const single=method==='capture_frame';
  const {start,end,step=1,size=single?1024:256}=params;
  let times;
  if(single)times=[frameTime(clip,fps,params.frame,time)];
  else{
    frameTime(clip,fps,start);
    frameTime(clip,fps,end);
    if(!index(step)||!step||end<start)throw Error('请使用递增的帧范围和正整数步长。');
    const count=Math.floor((end-start)/step)+1;
    if(count>36)throw Error('拼图最多 36 帧，请增大 step 或缩短范围。');
    times=Array.from({length:count},(_,i)=>frameTime(clip,fps,start+i*step));
  }
  const columns=single?1:params.columns??Math.ceil(Math.sqrt(times.length));
  const rows=Math.ceil(times.length/columns);
  if(!index(columns)||!columns||columns>times.length||!index(size)||size<32||size>1536||
    size*Math.max(rows,columns)>4096||size*size*rows*columns>4194304)throw Error('请检查列数或缩小截图尺寸。');
  const canvas=document.createElement('canvas');
  canvas.width=size*columns;
  canvas.height=size*rows;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('无法创建截图画布。');

  // One shared camera keeps movement measurable across the whole contact sheet.
  const corners=[];
  const frames=times.map(seconds=>{
    const pose=sampleEditorPose(project,clip,seconds);
    const effects=sampleEffects(project,clip.loop&&seconds===clip.duration?{...clip,loop:false}:clip,seconds);
    for(const b of [collectBounds(project,pose),effects.bounds]){
      if(b)corners.push({x:b.minX,y:b.minY},{x:b.maxX,y:b.maxY});
    }
    return {pose,effects};
  });
  const bounds=collectBounds(corners),scale=(size-8)/Math.max(1,bounds.width,bounds.height);
  const x=(size-bounds.width*scale)/2-bounds.x*scale,y=(size-bounds.height*scale)/2-bounds.y*scale;
  frames.forEach(({pose,effects},i)=>{
    ctx.save();
    ctx.translate(i%columns*size,Math.floor(i/columns)*size);
    ctx.beginPath();ctx.rect(0,0,size,size);ctx.clip();
    ctx.translate(x,y);ctx.scale(scale,scale);
    const result=renderCharacter(ctx,project,pose,null,{textureImages,fxFrame:effects});
    ctx.restore();
    if(!result.ready)throw Error('截图缺少纹理：'+result.missingTextures.join('、'));
  });
  return {image:canvas.toDataURL('image/png'),animationId:clip.id,width:canvas.width,height:canvas.height,
    size,columns,rows,times,frames:times.map(t=>Math.round(t*fps)),transform:{x,y,scale}};
}

export function readMotion(project,animationId,method,params,{fps,time,textureImages,selected}){
  const clip=activeClip(project,animationId,fps);
  if(method==='get_project'){
    const animations=project.animations.map(({id,name,duration,loop})=>({id,name,duration,loop:!!loop,lastFrame:Math.floor(duration*fps+1e-8)}));
    const textures=Object.entries(project.textures).map(([id,t])=>({id,width:t.width,height:t.height,readOnly:isInstanceChild(t)}));
    return {id:project.id,name:project.name,animationId,animations,textures,appearance:clip.appearance||project.appearance,
      canvas:{width:project.canvas.width,height:project.canvas.height},fps,time,frame:Math.round(time*fps),selected};
  }
  if(method==='get_hierarchy')return hierarchy(project,clip);
  const active=applyLayerSwapsToProject(project,clip.appearance,clip.layerSwaps);
  if(method==='get_pose')return structuredClone(poseInfo(active,clip,params,frameTime(clip,fps,params.frame,time),fps));
  if(method==='capture_frame'||method==='capture_sheet')return capture(active,clip,method,params,{fps,time,textureImages});
  throw Error('未知读取命令。');
}

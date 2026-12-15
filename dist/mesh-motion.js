// Indexed attachments are independent of the rectangular weight-paint grid.
// Pose metadata travels through shallow preview copies, never into a bone key.
import {hasLinkedFx} from './fx-render.js';
export const surfaceFrame=Symbol('indexed attachment frame');
export const wardrobeFrame=Symbol('wardrobe frame');
export const materialFrame=Symbol('layer material');
export const neutralMaterial=[1,1,1,0,0,0];
export function needsLayerScope(source,clip){
  const scoped=a=>a.meshMotion||a.appearance||a.wardrobe||a.layerSwaps||a.mask||a.materials;
  return source?.layers?.some(l=>l.surface||l.appearanceIds)||(clip?scoped(clip):source?.animations?.some(scoped))||hasLinkedFx(source,clip);
}

// Check owner IDs as well as existence. Two instances can otherwise consume
// each other's perfectly valid cache IDs after a stale or damaged import.
export function linkedVisualMappingIssue(project,root,source){
  if(!needsLayerScope(source))return null;
  const cache=root.sceneInstance.cache;
  const nodes=new Set(project.bones.filter(b=>b.instanceOwner===root.id).map(b=>b.id));
  const layers=new Map(project.layers.filter(l=>l.instanceOwner===root.id).map(l=>[l.id,l]));
  const seen=new Set();
  for(const b of source.bones){
    const id=cache?.nodeMap?.[b.id];
    if(!nodes.has(id)||seen.has(id))return b.id;
    seen.add(id);
  }
  seen.clear();
  for(const l of source.layers){
    if(l.carrier)continue;
    const id=cache?.images?.layerMap?.[l.id];
    if(layers.get(id)?.bone!==cache.nodeMap[l.bone]||seen.has(id))return l.id;
    seen.add(id);
  }
  for(const id of Object.keys(source.textures||{})){
    const key=cache?.images?.textureMap?.[id];
    if(project.textures?.[key]?.instanceOwner!==root.id)return id;
  }
  return null;
}

export function materialAt(layer,clip,t){
  const keys=clip?.materials?.[layer.id];
  return keys&&sample(keys,t)||layer.material||neutralMaterial;
}
export function sampleMaterials(project,clip,t,pose){
  if(!clip?.materials)return;
  const map=pose[materialFrame]=new Map();
  for(const [id,keys] of Object.entries(clip.materials)){
    const values=sample(keys,t);if(values)map.set(id,values);
  }
}

export function costumeAt(clip,time){
  const keys=clip?.wardrobe;
  return keys?.[previous(keys||[],time)]||null;
}

export function recordCostume(clip,time,entry){
  const keys=(clip.wardrobe||[]).filter(k=>Math.abs(k.time-time)>1e-8);
  if(entry)keys.push({...structuredClone(entry),time});
  if(keys.length)clip.wardrobe=keys.sort((a,b)=>a.time-b.time);else delete clip.wardrobe;
}

// Preserve the motion of the pivot but remove stretch from the inherited axes.
// The bake and the editor must agree even during a zero-width parent turn.
export function rigidParent([a,b,c,d,tx,ty],{x,y}){
  const r=Math.hypot(a,b)>1e-7?Math.atan2(b,a):Math.atan2(-c,d);
  const u=Math.cos(r),v=Math.sin(r);
  return [u,v,-v,u,tx+(a-u)*x+(c+v)*y,ty+(b-v)*x+(d-u)*y];
}

function previous(keys,time){
  let lo=0,hi=keys.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(keys[mid].time<=time+1e-9)lo=mid+1;else hi=mid;
  }
  return lo-1;
}

function sample(keys,time,basis=false){
  const i=previous(keys,time);
  if(i<0)return null;
  const a=keys[i],b=keys[i+1];
  if(!b||time<=a.time+1e-9||a.step)return a.values;
  const u=(time-a.time)/(b.time-a.time);
  // Reflection is discrete. Blending it through zero would collapse the limb.
  return a.values.map((v,j)=>basis&&j===1?v:v+(b.values[j]-v)*u);
}

export function sampleMeshMotion(motion,time,hidden,hiddenLayers,costume){
  const key=motion.order[previous(motion.order,time)];
  const order=key&&new Map(key.ids.map((id,index)=>[id,index]));
  const basis=new Map(),deform=new Map();
  for(const [id,keys] of Object.entries(motion.basis))if(!hidden?.has(id))basis.set(id,sample(keys,time,true));
  for(const [id,keys] of Object.entries(motion.deform)){
    if(!hiddenLayers?.has(id)&&(!order||order.has(id)||costume?.layers[id]?.show))deform.set(id,sample(keys,time));
  }
  const tint=new Map();
  for(const [id,keys] of Object.entries(motion.tint||{}))if(!hidden?.has(id))tint.set(id,sample(keys,time));
  const masks=new Map();
  for(const {from,to,mask} of key?.ranges||[]){
    const {bone,keys}=motion.masks[mask];if(hidden?.has(bone))continue;
    let polygon;
    for(let i=from;i<to;i++)if(!hiddenLayers?.has(key.ids[i])){
      polygon??={bone,points:sample(keys,time)};
      masks.set(key.ids[i],polygon);
    }
  }
  return {order,basis,deform,tint,masks};
}

export function layerMask(layer,pose,matrices){
  const frame=pose?.[surfaceFrame];
  const ordered=layer.instanceOwner?frame?.linked?.get(layer.id)?.ordered:frame?.order;
  const shape=ordered?frame.masks?.get(layer.id):layer.surface?.mask;
  if(!shape?.points)return null;
  const [a,b,c,d,x,y]=matrices[shape.bone],points=[];
  for(let i=0;i<shape.points.length;i+=2){
    const u=shape.points[i],v=shape.points[i+1];points.push({x:a*u+c*v+x,y:b*u+d*v+y});
  }
  return points;
}

// A costume may have its own topology, attachment sequence and helper bones.
// An omitted list denotes a shared control or attachment.
export function inAppearance(item,appearance='normal'){
  return !item.appearanceIds||item.appearanceIds.includes(appearance);
}

export function layerDepth(layer,pose,appearance,instanceAppearance=false){
  const linked=pose?.[surfaceFrame]?.linked?.get(layer.id);
  if(linked)return linked.depth;
  const costume=pose?.[wardrobeFrame],item=costume?.layers[layer.id];
  if(!instanceAppearance)appearance=costume?.appearance||appearance;
  if(!inAppearance(layer,appearance))return null;
  if(item?.show===false)return null;
  if(item?.show)return item.z??layer.z;
  if(item?.z!==undefined&&(!layer.surface||(pose?.[surfaceFrame]?.order?.has(layer.id)??layer.surface.active)))return item.z;
  if(!layer.surface)return layer.z??0;
  const order=pose?.[surfaceFrame]?.order;
  if(order)return order.get(layer.id)??null;
  return layer.surface.active?layer.z:null;
}

// Bones transform canvas bind points. A weighted vertex can have a distinct
// bind point and deform offset for every influence. Slot edits follow skinning.
export function surfaceVertices(layer,matrices,frame,slotDelta){
  const {surface:s}=layer,[left,top,width,height]=s.bind;
  // Quantized source weights can add up to 0.99998. Apply the canvas origin
  // once, outside the sum, just as the source renderer applies its camera.
  const [ox,oy]=s.origin??[0,0];
  const dx=layer.width/width,dy=layer.height/height;
  const angle=(layer.rotation||0)*Math.PI/180,c=Math.cos(angle),sn=Math.sin(angle);
  const offsets=frame?.deform.get(layer.id);
  let k=0;
  return s.weights.map(row=>{
    let x=0,y=0;
    for(const w of row){
      const u=(w.x+(offsets?.[k]??0)-left)*dx-layer.width/2;
      const v=(w.y+(offsets?.[k+1]??0)-top)*dy-layer.height/2;
      k+=2;
      const bx=layer.x+layer.width/2+c*u-sn*v,by=layer.y+layer.height/2+sn*u+c*v;
      const m=matrices[w.bone];
      x+=(m[0]*bx+m[2]*by+m[4]-ox)*w.weight;
      y+=(m[1]*bx+m[3]*by+m[5]-oy)*w.weight;
    }
    x+=ox;y+=oy;
    return slotDelta?{x:slotDelta[0]*x+slotDelta[2]*y+slotDelta[4],y:slotDelta[1]*x+slotDelta[3]*y+slotDelta[5]}:{x,y};
  });
}

export function retimeMeshMotion(clip,map,cuts=[]){
  for(const k of clip.wardrobe||[])k.time=map(k.time);
  const motion=clip.meshMotion||{order:[],basis:{},deform:{}};
  for(const key of motion.order)key.time=map(key.time);
  for(const group of [clip.materials||{},motion.basis,motion.deform,motion.tint||{},motion.masks?.map(m=>m.keys)||[]])for(const keys of Object.values(group)){
    // Preserve interpolation across both edges of a partial speed change.
    for(const time of cuts){
      const i=previous(keys,time);
      if(i<0||!keys[i+1]||keys[i].step||Math.abs(keys[i].time-time)<1e-9)continue;
      const values=sample(keys,time,group===motion.basis);
      keys.splice(i+1,0,{time,values});
    }
    for(const key of keys)key.time=map(key.time);
  }
}

const array=Array.isArray,finite=Number.isFinite;
const table=value=>value&&typeof value==='object'&&!array(value);
const vector=(value,n)=>array(value)&&value.length===n&&value.every(finite);
const polygon=value=>array(value)&&value.length>=6&&value.length%2===0&&value.every(finite);
function validSurface(s,bones){
  if(s?.version!==1||!vector(s.bind,4)||s.bind[2]<=0||s.bind[3]<=0||typeof s.active!=='boolean')return false;
  if(s.origin!==undefined&&!vector(s.origin,2))return false;
  if(s.region!==undefined&&typeof s.region!=='boolean')return false;
  if(s.additive!==undefined&&typeof s.additive!=='boolean')return false;
  if(s.blend!==undefined&&!['multiply','screen'].includes(s.blend))return false;
  if(s.tint!==undefined&&(!vector(s.tint,3)||!s.tint.every(v=>v>=0&&v<=1)))return false;
  if(s.mask!==undefined&&(!bones.has(s.mask?.bone)||!polygon(s.mask.points)))return false;
  if(!array(s.uv)||s.uv.length<3||!s.uv.every(p=>finite(p?.x)&&finite(p?.y)))return false;
  const n=s.uv.length;
  if(!Number.isInteger(s.hull)||s.hull<3||s.hull>n)return false;
  if(!array(s.triangles)||!s.triangles.length||!s.triangles.every(t=>array(t)&&t.length===3&&new Set(t).size===3&&
    t.every(i=>Number.isInteger(i)&&i>=0&&i<n)))return false;
  return array(s.weights)&&s.weights.length===n&&s.weights.every(row=>array(row)&&row.length&&
    row.every(w=>bones.has(w?.bone)&&finite(w.x)&&finite(w.y)&&finite(w.weight)&&w.weight>=0)&&
    Math.abs(row.reduce((a,w)=>a+w.weight,0)-1)<.001);
}

export function validateMeshMotion(project){
  const errors=[],sizes=new Map(),owners=new Map();
  const material=v=>vector(v,6)&&v.every(x=>x>=0&&x<=1);
  const layerIds=new Set((array(project.layers)?project.layers:[]).map(l=>l?.id));
  const bones=new Map(project.bones.filter(n=>n?.kind&&n.kind!=='node').map(n=>[n.id,n]));
  for(const item of [...bones.values(),...(array(project.layers)?project.layers:[])]){
    if(item?.rigidParent!==undefined&&typeof item.rigidParent!=='boolean')errors.push(`缩放继承设置无效：${item.id}`);
    const ids=item?.appearanceIds;
    const catalog=bones.get(item?.appearanceRoot)?.preset?.appearances||project.appearances;
    if(ids!==undefined&&(!array(ids)||!ids.length||!ids.every(id=>typeof id==='string'&&Object.hasOwn(catalog||{},id))))
      errors.push(`外观引用无效：${item.id}`);
  }
  for(const l of array(project.layers)?project.layers:[]){
    if(l?.material!==undefined&&!material(l.material))errors.push(`图片材质无效 · ${l.id}`);
    if(!l||l.surface===undefined)continue;
    const slot=bones.get(l.bone);
    if(l.skin||!slot?.parent||!bones.has(slot.parent)||!validSurface(l.surface,bones)){
      errors.push(`三角网格、权重或插槽无效，需使用支持版本 1 的编辑器：${l.id}`);continue;
    }
    sizes.set(l.id,l.surface.weights.reduce((total,row)=>total+2*row.length,0));
    owners.set(l.id,l.bone);
  }
  for(const clip of array(project.animations)?project.animations:[]){
    if(clip?.materials!==undefined&&(!table(clip.materials)||!Object.entries(clip.materials).every(([id,keys])=>layerIds.has(id)&&array(keys)&&keys.every((k,i)=>material(k?.values)&&finite(k.time)&&k.time>=0&&k.time<=clip.duration&&(!i||k.time>keys[i-1].time)&&(k.step===undefined||typeof k.step==='boolean')))))errors.push(`材质动画无效 · ${clip.id}`);
    if(clip?.wardrobe!==undefined){
      const layers=new Map((project.layers||[]).map(l=>[l.id,l]));
      if(!array(clip.wardrobe)||!clip.wardrobe.every((k,i)=>{
        if(!finite(k?.time)||k.time<0||k.time>clip.duration||i&&k.time<=clip.wardrobe[i-1].time||!table(k.layers)||k.appearance&&!Object.hasOwn(project.appearances||{},k.appearance))return false;
        const slots=new Set(),frame=clip.meshMotion?.order,active=array(frame)?frame[previous(frame,k.time)]?.ids:null;
        for(const [id,v] of Object.entries(k.layers))if(!layers.has(id)||!table(v)||v.show!==undefined&&typeof v.show!=='boolean'||v.z!==undefined&&!finite(v.z))return false;
        for(const l of layers.values())if(l.surface&&(k.layers[l.id]?.show??(array(active)?active.includes(l.id):l.surface.active))){
          if(slots.has(l.bone))return false;slots.add(l.bone);
        }
        return true;
      }))errors.push(`外观、遮挡键或插槽互斥无效 · ${clip.id}`);
    }
    if(clip?.meshMotion===undefined)continue;
    const m=clip.meshMotion;
    const valid=(keys,test)=>array(keys)&&keys.every((key,i)=>finite(key?.time)&&key.time>=0&&(key.step===undefined||typeof key.step==='boolean')&&
      key.time<=clip.duration+1e-8&&(!i||key.time>keys[i-1].time)&&test(key));
    if(m?.version!==1||!table(m.deform)||!table(m.basis)||
      m.tint!==undefined&&(!table(m.tint)||!Object.entries(m.tint).every(([id,keys])=>bones.has(id)&&valid(keys,k=>vector(k.values,6)&&k.values.every(v=>v>=0&&v<=1))))||
      m.masks!==undefined&&(!array(m.masks)||!m.masks.every(shape=>bones.has(shape?.bone)&&shape.keys?.length&&
        valid(shape.keys,k=>polygon(k.values)&&k.values.length===shape.keys[0].values.length)))||
      !valid(m.order,k=>array(k.ids)&&k.ids.every(id=>owners.has(id))&&new Set(k.ids.map(id=>owners.get(id))).size===k.ids.length&&
        (k.ranges===undefined||array(k.ranges)&&k.ranges.every(r=>Number.isInteger(r?.mask)&&m.masks?.[r.mask]&&
          Number.isInteger(r.from)&&Number.isInteger(r.to)&&r.from>=0&&r.from<r.to&&r.to<=k.ids.length)))||
      !Object.entries(m.basis).every(([id,keys])=>bones.has(id)&&valid(keys,k=>
        (vector(k.values,2)||vector(k.values,4)&&k.values[2]>0&&k.values[3]>0)&&k.values.length===keys[0].values.length&&Math.abs(k.values[1])===1))||
      !Object.entries(m.deform).every(([id,keys])=>sizes.has(id)&&valid(keys,k=>vector(k.values,sizes.get(id)))))
      errors.push(`插槽顺序、骨骼基底或网格变形轨道无效，需使用支持版本 1 的编辑器：${clip.id}`);
  }
  return errors;
}

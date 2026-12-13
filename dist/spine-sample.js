import {packPart} from './spine-atlas.js';
import {prepareSolver} from './spine-pose.js';
import {bakeSpine} from './spine-bake.js';

const fps=60;
const snap=t=>Math.abs(t*fps-Math.round(t*fps))<.0001?Math.round(t*fps)/fps:t;
const angle=d=>d-360*Math.floor((d+180)/360);
const boneChannels={rotate:0,translate:1,scale:3,shear:5};

// 3.6 evaluates a cubic through a ten-segment approximation in time/value space.
function ease(curve,x){
  if(!curve)return x;
  if(curve===1)return 0;
  const [x1,y1,x2,y2]=curve;
  let a=0,b=0;
  for(let i=1;i<=10;i++){
    const t=i/10,u=1-t;
    const point=(p,q)=>3*u*t*(u*p+t*q)+t*t*t;
    const c=point(x1,x2),d=point(y1,y2);
    if(c>=x)return b+(d-b)*(x-a)/(c-a||1);
    a=c;b=d;
  }
  return 1;
}

function segment(keys,t){
  let lo=0,hi=keys.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(keys[mid].time<=t)lo=mid+1;else hi=mid;}
  const a=keys[lo-1],b=keys[lo];
  if(!a)return null;
  if(!b||a.time===t||a.curve===1)return [a.value,a.value,0];
  return [a.value,b.value,ease(a.curve,(t-a.time)/(b.time-a.time))];
}

function deform(part,[a,b,u]){
  const size=part.bones?part.vertices.length/3*2:part.vertices.length;
  const out=part.bones?new Array(size).fill(0):part.vertices.slice();
  for(const [key,weight] of [[a,1-u],[b,u]]){
    if(key.start+key.data.length>size)throw Error(`附件「${part.name}」的变形数据超出网格。`);
    for(let j=0;j<key.data.length;j++)out[key.start+j]+=weight*key.data[j];
  }
  return out;
}

function setupParts(rig,skinName,atlas){
  const slots=rig.slots.map(()=>new Map()),parts=[],masks=[],missing=new Set();
  // JSON object order does not determine which skin owns a replacement.
  const base=rig.skins.find(s=>s.name==='default'),chosen=rig.skins.find(s=>s.name===skinName);
  for(const skin of new Set([base,chosen])){
    if(!skin)continue;
    for(const part of skin.parts){
      let active=part;
      if(part.kind===3){
        const parent=rig.skins.find(s=>s.name===part.skin)?.parts.find(p=>p.slot===part.slot&&p.name===part.parent);
        if(parent?.kind!==2)throw Error(`关联网格「${part.name}」缺少来源「${part.parent}」。`);
        active={...parent,...part,kind:2};
      }
      slots[part.slot].set(part.name,{...active,owner:skin.name});
    }
  }
  for(const slot of slots)for(const item of slot.values()){
    if(item.kind===6){
      if(item.bones)throw Error(`暂不支持带权重的剪裁附件「${item.name}」。`);
      item.mask=masks.length;masks.push(item);
    }
    if(item.kind!==0&&item.kind!==2)continue;
    if(!atlas.regions.has(item.path)){missing.add(item.path);continue;}
    item.id=parts.length;
    parts.push(packPart(item,atlas));
  }
  if(missing.size){
    const list=[...missing].slice(0,5).map(name=>`「${name}」`).join('、');
    throw Error(`图集里找不到${list}${missing.size>5?'等 '+missing.size+' 个区域':''}，请检查骨架与 .atlas 是否配套。`);
  }
  if(!parts.length)throw Error('这个骨架没有可绘制的区域或网格。');
  return {slots,parts,masks};
}

export function createSampler(rig,atlas,skinName='default'){
  const {slots,parts,masks}=setupParts(rig,skinName,atlas),solve=prepareSolver(rig);
  const initialOrder=slots.map((_,i)=>i);
  const defaults=rig.slots.map(s=>s.attachment),light=rig.slots.map(s=>s.dark?[...s.light,...s.dark]:s.light);
  const settings=Object.fromEntries(Object.entries(rig.constraints).map(([key,group])=>[key,group.map(c=>c.base)]));
  function sample(clip,t){
    const local=rig.bones.map(b=>b.base.slice()),attachments=defaults.slice(),tints=light.slice();
    const constraints={ik:settings.ik.slice(),transform:settings.transform.slice(),path:settings.path.map(p=>p.slice())};
    let draw=initialOrder;
    const offsets=new Map();
    if(clip)for(const {type,target,keys,attachment,skin} of clip.tracks){
      const span=segment(keys,t);if(!span)continue;
      const [a,b,u]=span;
      if(type==='attachment')attachments[target]=a;
      else if(type==='order')draw=a;
      else if(type==='deform'){
        const part=slots[target].get(attachments[target]);
        if(part&&(part.name===attachment&&part.owner===skin||part.inherit&&part.parent===attachment&&part.skin===skin))offsets.set(part,deform(part,span));
      }else{
        const value=a.map((v,i)=>v+u*(type==='rotate'?angle(b[i]-v):b[i]-v));
        if(type==='color')tints[target]=value;
        else if(type==='ik')constraints.ik[target]=[value[0],a[1]];
        else if(type==='transform')constraints.transform[target]=value;
        else if(Object.hasOwn(boneChannels,type)){
          const bone=local[target],start=boneChannels[type];
          for(let i=0;i<value.length;i++)bone[start+i]=Math.fround(type==='scale'?bone[start+i]*value[i]:bone[start+i]+value[i]);
        }else{
          const at={position:0,spacing:1,mix:2}[type];
          value.forEach((v,j)=>constraints.path[target][at+j]=v);
        }
      }
    }
    const order=[],colors={},deforms={},ranges=[],polygons={};
    let clipping=null;
    for(const i of draw){
      const part=slots[i].get(attachments[i]);
      if(part?.kind===6&&!clipping){
        clipping={mask:part.mask,from:order.length,to:order.length};
        ranges.push(clipping);polygons[part.mask]=offsets.get(part)||part.vertices;
        continue;
      }
      if(part?.id!=null){
        const id=part.id;
        order.push(id);
        if(tints[i].some((v,j)=>v!==(j<4?1:0)))colors[id]=tints[i];
        if(offsets.has(part))deforms[id]=offsets.get(part);
      }
      if(clipping){
        clipping.to=order.length;
        if(masks[clipping.mask].end===i)clipping=null;
      }
    }
    const selected=rig.constraints.path.length?slots.map((slot,i)=>slot.get(attachments[i])):null;
    return {matrices:solve(local,constraints,selected,offsets),order,colors,deforms,ranges,polygons};
  }
  return {parts,sample,masks};
}

function prepareClips(rig){
  if(!rig.clips.length)rig.clips.push({name:'Setup',tracks:[],duration:1,events:[]});
  let work=0;
  for(const clip of rig.clips){
    clip.duration=snap(clip.duration)||1/fps;
    for(const event of clip.events)event.time=snap(event.time);
    const marks=new Set([0,clip.duration]),steps=new Set();
    for(const {keys,type} of clip.tracks)for(let i=0;i<keys.length;i++){
      const key=keys[i];key.time=snap(key.time);
      marks.add(key.time);
      if(key.time>0&&(!i||keys[i-1].curve===1||type==='ik'))steps.add(key.time);
    }
    for(let i=1;i<clip.duration*fps;i++)marks.add(i/fps);
    clip.schedule=[...marks].sort((a,b)=>a-b);clip.steps=steps;
    const size=(marks.size+steps.size)*rig.bones.length;
    work+=size;
    if(size>950000||work>7500000)throw Error(`「${clip.name}」的采样量过大，请在 Spine 中分批导出动作。`);
  }
}

export function convertSpine(rig,atlas,textures,{name,skinName='default',progress=()=>{}}){
  prepareClips(rig);
  const {parts,sample,masks}=createSampler(rig,atlas,skinName);
  const src={...rig,parts,masks,fps,bind:sample(null,0)};
  function framesFor(i){
    const clip=rig.clips[i],{schedule,steps}=clip,edges=new Map();
    progress(i,rig.clips.length,clip.name);
    const source=schedule.map((t,k)=>{
      if(steps.has(t)&&t-schedule[k-1]>.000021)edges.set(k,sample(clip,t-1e-9));
      return sample(clip,t);
    });
    return {source,edges,schedule};
  }
  const first=rig.clips.find(c=>/^idle$/i.test(c.name))?.name;
  const scene=bakeSpine(src,{name,first,study:true,textureFor:page=>textures.get(page),framesFor});
  scene.sourceRig.skin=skinName;
  return scene;
}

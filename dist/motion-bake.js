import {keyedFields,samplePose,getBoneWorld} from './engine.js';
import {fresh} from './asset-model.js';
import {hiddenNodeIds} from './scene-guards.js';
import {refreshSceneInstances} from './scene-model.js';
import {sampleSparsePose,getAuthoredChannelsMap,applyAdditivePose,blendSparsePoses} from './animation-blend.js';
import {makeSampleTimes} from './kinematics.js';

const wrap=x=>((x+180)%360+360)%360-180;
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
export function composeClip(p,base,overlay,{root=null,channels=null,weight=1,offset=0,speed=1,fade=0,additive=false}={}){
  if(!overlay||!(weight>=0&&weight<=1&&speed>=.05&&speed<=8&&offset>=0&&offset<base.duration&&fade>=0&&Number.isFinite(fade)))throw Error('检查叠加动作、速度、权重与起始时间。');
  const mask={rootBoneId:root,channels},owned=getAuthoredChannelsMap(p,overlay,mask),source={...base,loop:false};
  const targets=Object.entries(owned).map(([id,set])=>({id,fields:[...set],samples:[]}));
  if(!targets.length)throw Error('叠加动作没有符合范围的姿势键。');
  for(const {id} of targets)assertWritable(p,base,id);
  const end=Math.min(base.duration,overlay.loop?base.duration:offset+overlay.duration/speed),referenceSample=sampleSparsePose(p,overlay,0);
  const times=makeSampleTimes(base.duration,60,[offset,end,offset+fade,end-fade,
    ...Object.values(base.tracks).flatMap(keys=>keys.map(k=>k.time)),...Object.values(overlay.tracks).flatMap(keys=>keys.map(k=>offset+k.time/speed))]);
  for(const time of times){
    const a=sampleSparsePose(p,source,time);
    let pose=a.pose;
    if(time>=offset&&time<=end){
      const b=sampleSparsePose(p,overlay,(time-offset)*speed),w=weight*(fade?clamp(Math.min(time-offset,end-time)/fade,0,1):1);
      b.authored=owned;
      pose=additive?applyAdditivePose(p,a,b,{weight:w,mask,referenceSample}).pose:blendSparsePoses(p,a,b,w,{mask,easing:'linear'}).pose;
    }
    for(const target of targets)target.samples.push({time,pose:pose[target.id]});
  }
  const result=structuredClone(base);
  for(const {id,fields,samples} of targets)replaceChannels(result,id,fields,samples);
  return result;
}
export function addBakedClip(p,source,result,name){
  const a={...result,name:name.trim()||source.name+' · 烘焙',id:fresh(p.animations,'baked')};
  p.animations.push(a);
  for(const node of p.bones)if(node.sceneInstance?.bindings?.[source.id])node.sceneInstance.bindings[a.id]=structuredClone(node.sceneInstance.bindings[source.id]);
  if(p.bones.some(b=>b.sceneInstance))refreshSceneInstances(p);
  return a.id;
}

// Preserve the untouched channels and their original cubic handles exactly.
function replaceChannels(clip,id,fields,samples){
  const old=clip.tracks[id]||[],all=new Set(old.flatMap(keyedFields)),track=new Map();
  for(const point of old){
    const channels=(point.channels||[...all]).filter(f=>!fields.includes(f));
    if(!channels.length)continue;
    const key={...point,channels,fieldEasing:{...point.fieldEasing}};
    for(const f of fields){delete key[f];delete key.fieldEasing[f];}
    for(const f of channels)key[f]??=['sx','sy','opacity'].includes(f)?1:0;
    track.set(key.time,key);
  }
  for(const {time,pose} of samples){
    const key=track.get(time)||{time,easing:'linear',channels:[]};
    for(const f of fields){
      key.channels.push(f);key[f]=pose[f]??(['sx','sy','opacity'].includes(f)?1:0);
      if(key.easing!=='linear')(key.fieldEasing??={})[f]={easing:'linear'};
    }
    track.set(time,key);
  }
  clip.tracks[id]=[...track.values()].sort((a,b)=>a.time-b.time);
}
function assertWritable(p,a,id){
  const n=p.bones.find(b=>b.id===id);
  if(!n||n.locked||n.instanceOwner||hiddenNodeIds(p).has(id))throw Error('请选择可见且可编辑的节点。');
  if(a.derivedTracks?.includes(id)||Object.entries(a.ikTargets||{}).some(([lower,t])=>id===lower||id===t.upper))throw Error('请选择未受 IK 或接地控制的骨骼。');
  return n;
}

export function springClip(p,a,id,{frequency=3,damping=.55,limit=35,mix=1}={}){
  const n=assertWritable(p,a,id);
  if(n.kind!=='bone'||!(frequency>=.2&&frequency<=12&&damping>=.05&&damping<=2&&limit>0&&limit<=180&&mix>=0&&mix<=1))throw Error('请选择骨骼，并检查频率、阻尼、角度和权重。');
  const steps=Math.max(1,Math.ceil(a.duration*60)),dt=a.duration/steps,omega=2*Math.PI*frequency;
  const frames=Array.from({length:steps+1},(_,i)=>{
    const time=i===steps?a.duration:i*dt,pose=samplePose(p,a,time),b=getBoneWorld(p,pose,id);
    if(Math.hypot(b.tipX-b.x,b.tipY-b.y)<1e-5)throw Error('骨骼长度为零，无法计算摆动。');
    return {time,b,base:pose[id].rotation||0};
  });
  const samples=[];let velocity=0,angle=frames[0].b.rotation,last=frames[0].b,dx=0,dy=0;
  // Use the preceding period to settle a looping spring. Substeps bound the
  // integration error even at high natural frequencies and damping ratios.
  for(let lap=a.loop?-2:0;lap<=0;lap++)for(let i=0;i<=steps;i++){
    if(i===0&&lap<0)continue;
    const {time,b,base}=frames[i],vx=(b.x-last.x)/dt,vy=(b.y-last.y)/dt;
    const u=b.tipX-b.x,v=b.tipY-b.y,torque=i>1?((vx-dx)*v-(vy-dy)*u)/dt/(u*u+v*v)*180/Math.PI:0;
    if(i)for(let j=0;j<8;j++){
      const target=last.rotation+wrap(b.rotation-last.rotation)*(j+1)/8;
      velocity+=(omega*omega*wrap(target-angle)-2*damping*omega*velocity+torque)*dt/8;
      angle+=velocity*dt/8;
      const delta=wrap(angle-target);
      if(Math.abs(delta)>limit){angle=target+Math.sign(delta)*limit;velocity=0;}
    }
    const error=wrap(angle-b.rotation)*mix,det=b.matrix[0]*b.matrix[3]-b.matrix[1]*b.matrix[2];
    if(!lap)samples.push({time,pose:{rotation:base+(det<0?-error:error)}});
    dx=vx;dy=vy;last=b;
  }
  if(a.loop)samples.at(-1).pose.rotation=samples[0].pose.rotation;
  const next=structuredClone(a);replaceChannels(next,id,['rotation'],samples);return next;
}

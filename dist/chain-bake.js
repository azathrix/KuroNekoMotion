import {getBoneWorld,keyedFields,poseFields,samplePose} from './engine.js';
import {sliceEasing} from './easing.js';
import {solveChainIK,shortRotation} from './chain-ik.js';
import {applyPoseConstraints} from './pose-constraints.js';

const neutral=field=>['sx','sy','opacity'].includes(field)?1:0;
const byTime=(a,b)=>a.time-b.time;
const easing=key=>({easing:key.easing??'linear',...(key.curve?{curve:key.curve}:{})});
const edgeGap=1e-7;

export function poseTrackLane(track,field){
  if(!track.some(key=>keyedFields(key).includes(field)))return [];
  return track.filter(key=>!key.channels||key.channels.includes(field)).map(key=>({
    time:key.time,value:key[field]??neutral(field),...easing(key.fieldEasing?.[field]??key)
  })).sort(byTime);
}

export function slicePoseLane(points,field,clip,from,to){
  const first=points[0],last=points.at(-1),duration=clip.duration,output=new Map();
  if(points.length<=1){
    const value=first?.value??neutral(field);
    return [...new Set([from,first?.time,to])].filter(time=>time>=from&&time<=to).map(time=>({time,value}));
  }
  const preceding=clip.loop?{...last,time:last.time-duration}:{time:0,value:first.value};
  const following=clip.loop?{...first,time:first.time+duration}:{time:duration,value:last.value};
  const sequence=[preceding,...points,following];
  for(const point of points)if(point.time>=from&&point.time<=to)output.set(point.time,point);
  for(let i=1;i<sequence.length;i++){
    const a=sequence[i-1],b=sequence[i],lo=Math.max(from,a.time),hi=Math.min(to,b.time);
    if(hi<=lo)continue;
    const span=b.time-a.time,delta=field==='rotation'?shortRotation(b.value-a.value):b.value-a.value;
    const pieces=sliceEasing(a,(lo-a.time)/span,(hi-a.time)/span);
    for(const [index,piece] of pieces.entries()){
      const time=index===0?lo:a.time+span*piece.start;
      output.set(time,{time,value:a.value+delta*piece.from,...easing(piece)});
    }
    if(!output.has(hi))output.set(hi,{time:hi,value:a.value+delta*pieces.at(-1).to});
  }
  return [...output.values()].sort(byTime);
}

function sampleTimes(clip,start,end,fps){
  const times=new Set([start,end]),steps=new Set();
  const include=time=>{if(time>=start&&time<=end)times.add(time);};
  for(let frame=Math.ceil(start*fps);frame/fps<end;frame++)include(frame/fps);
  const jump=time=>{include(time);if(time>start&&time<=end)steps.add(time);};
  for(const track of Object.values(clip.tracks||{}))for(const field of poseFields){
    const lane=poseTrackLane(track,field);
    for(const [i,point] of lane.entries()){
      const previous=i?lane[i-1]:clip.loop&&lane[i].time>0?lane.at(-1):null;
      include(point.time);
      if(previous?.easing==='step'&&previous.value!==point.value)jump(point.time);
    }
  }
  for(const track of Object.values(clip.ikTargets||{}))for(const key of track.keys)include(key.time);
  for(const track of Object.values(clip.meshMotion?.basis||{}))for(const [i,key] of track.entries()){
    include(key.time);
    const previous=track[i-1];
    if(!previous||previous.step||previous.values[1]!==key.values[1])jump(key.time);
  }
  const held=new Set(),ordered=[...times].sort((a,b)=>a-b);
  for(const [index,time] of ordered.entries())if(index&&steps.has(time)){
    const before=time-Math.min(edgeGap,(time-ordered[index-1])/4);
    if(before>ordered[index-1]&&before<time){times.add(before);held.add(before);}
  }
  return {times:[...times].sort((a,b)=>a-b),held};
}

export function replacePoseTrackInterval(clip,id,lanes,start,end){
  const original=clip.tracks[id]??[],combined=new Map(),preserved=[];
  const previouslyKeyed=poseFields.filter(field=>original.some(key=>keyedFields(key).includes(field)));
  for(const point of original){
    const channels=(point.channels??previouslyKeyed).filter(field=>!lanes.has(field));
    if(!channels.length)continue;
    const key={...point,channels};
    if(point.fieldEasing)key.fieldEasing={...point.fieldEasing};
    for(const field of lanes.keys()){delete key[field];if(key.fieldEasing)delete key.fieldEasing[field];}
    for(const field of channels)key[field]??=neutral(field);
    // Separate lanes can author the same instant with different easing.
    if(combined.has(key.time))preserved.push(key);else combined.set(key.time,key);
  }
  const put=(field,point)=>{
    const key=combined.get(point.time)??{time:point.time,channels:[]};
    key.channels.push(field);key[field]=point.value;
    (key.fieldEasing??={})[field]=easing(point);
    // Separate lanes can author the same instant with different easing.
    if(combined.has(key.time))preserved.push(key);else combined.set(key.time,key);
  };
  const held=point=>({...point,easing:'step',curve:undefined});
  for(const [field,inside] of lanes){
    const points=poseTrackLane(original,field);
    if(start>0){
      const before=start-Math.min(edgeGap,(start-(points.findLast(point=>point.time<start)?.time??0))/4);
      const left=slicePoseLane(points,field,clip,0,before);
      for(const point of left)put(field,point.time===before?held(point):point);
    }
    for(const point of inside)put(field,point.time===end&&end<clip.duration?held(point):point);
    if(end<clip.duration){
      const after=end+Math.min(edgeGap,((points.find(point=>point.time>end)?.time??clip.duration)-end)/4);
      for(const point of slicePoseLane(points,field,clip,after,clip.duration))put(field,point);
    }
  }
  return [...combined.values(),...preserved].sort(byTime);
}

export function bakePoseConstraints(project,clip,{start=0,end=clip?.duration,fps=60,ik=null,constraints=[]}={}){
  if(!clip?.tracks||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>clip.duration||start>=end)
    throw Error('请设置动作内有效的烘焙区间。');
  if(!Number.isInteger(fps)||fps<1||fps>120)throw Error('烘焙采样率必须为 1 至 120 帧每秒。');
  const {times,held}=sampleTimes(clip,start,end,fps),owned=new Map(),samples=[];
  const take=(id,fields)=>{
    if(!owned.has(id))owned.set(id,new Set());
    for(const field of fields)owned.get(id).add(field);
  };
  let maxReachError=0;
  for(const time of times){
    // Duration is the incoming loop seam key. Ordinary playback still wraps
    // to zero at the next cycle; sample just before the seam to keep both sides.
    let pose=samplePose(project,clip,clip.loop&&time===clip.duration?time-Math.min(edgeGap,(time-start)/4):time);
    const goal=ik&&typeof ik.target==='string'?getBoneWorld(project,pose,ik.target):ik?.target;
    if(ik){
      const solved=solveChainIK(project,pose,{...ik,clip});
      pose=solved.pose;
      if(ik.weight!==0){
        for(const id of solved.chain)take(id,['rotation']);
      }
    }
    const applied=applyPoseConstraints(project,pose,constraints,{clip});
    for(const [id,fields] of Object.entries(applied.channels))take(id,fields);
    if(ik&&ik.weight!==0){
      const tip=getBoneWorld(project,applied.pose,ik.endId);
      maxReachError=Math.max(maxReachError,Math.hypot(tip.tipX-goal.x,tip.tipY-goal.y));
    }
    const frame=Object.fromEntries([...owned].map(([id,fields])=>[id,
      Object.fromEntries([...fields].map(field=>[field,applied.pose[id]?.[field]??neutral(field)]))
    ]));
    samples.push({time,pose:frame});
  }
  if(!owned.size)throw Error('请添加至少一个有效权重的约束。');
  const output=structuredClone(clip),channels=Object.fromEntries([...owned].map(([id,fields])=>[id,[...fields]]));
  for(const [id,fields] of Object.entries(channels)){
    const lanes=new Map(fields.map(field=>[field,samples.map(({time,pose})=>({time,value:pose[id][field],easing:held.has(time)?'step':'linear'}))]));
    output.tracks[id]=replacePoseTrackInterval(clip,id,lanes,start,end);
  }
  return {clip:output,channels,samples:times.length,maxReachError};
}

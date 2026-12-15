import {subtree} from './asset-model.js';
import {poseFields} from './engine.js';
import {assertConstraintNode,poseConstraintContext} from './chain-ik.js';
import {poseTrackLane,replacePoseTrackInterval,slicePoseLane} from './chain-bake.js';

export function reuseBranchMotion(project,targetClip,sourceClip,{rootId,channels,start,end,at,overwrite=false}={}){
  if(!sourceClip?.tracks||!targetClip?.tracks||!Number.isFinite(start)||!Number.isFinite(end)||
    !Number.isFinite(at)||start<0||start>=end||end>sourceClip.duration||at<0||at+end-start>targetClip.duration+1e-9)
    throw Error('请选择有效的源动作区间，并为目标区间预留足够时长。');
  if(!Array.isArray(channels)||!channels.length||channels.some(field=>!poseFields.includes(field)))
    throw Error('请选择至少一个有效的姿势通道。');
  const context=poseConstraintContext(project,targetClip);
  if(!context.nodes.has(rootId))throw Error('请选择有效的节点分支。');
  // Match arithmetic roundoff, but keep sub-frame holds on distinct times.
  const duration=end-start;
  const nearby=(t,value)=>Math.abs(t-value)<1e-12;
  const snap=t=>{
    if(nearby(t,0))return 0;
    if(nearby(t,targetClip.duration))return targetClip.duration;
    for(const id of subtree(project,rootId)){
      const key=targetClip.tracks[id]?.find(k=>nearby(k.time,t));
      if(key)return key.time;
    }
    return t;
  };
  at=snap(at);
  const targetEnd=snap(Math.min(targetClip.duration,at+duration));
  if(!(targetEnd>at))throw Error('请选择可写入目标动作的有效时间段。');
  const sourceContext=poseConstraintContext(project,sourceClip),prepared=new Map(),selected=new Set(channels);
  for(const id of subtree(project,rootId)){
    const source=sourceClip.tracks[id];
    if(!source?.length)continue;
    const lanes=new Map();
    for(const field of selected){
      const lane=poseTrackLane(source,field);
      if(!lane.length)continue;
      assertConstraintNode(context,id);
      if(sourceContext.drivenIds.has(id))throw Error('源通道已由双骨骼 IK 或接地控制，请选择普通姿势通道。');
      if(!overwrite&&poseTrackLane(targetClip.tracks[id]??[],field).some(key=>key.time>=at&&key.time<=targetEnd))
        throw Error(`目标区间已有关键帧 · ${context.nodes.get(id).name??id}。请选择其他区间或允许替换所选通道。`);
      const points=slicePoseLane(lane,field,sourceClip,start,end).map(point=>({
        ...point,time:point.time===start?at:point.time===end?targetEnd:at+(point.time-start)
      }));
      lanes.set(field,points);
    }
    if(lanes.size)prepared.set(id,lanes);
  }
  if(!prepared.size)throw Error('所选分支在源动作中没有可复用的姿势通道。');
  const output=structuredClone(targetClip),written=[];
  let keys=0;
  for(const [id,lanes] of prepared){
    output.tracks[id]=replacePoseTrackInterval(targetClip,id,lanes,at,targetEnd);
    written.push([id,[...lanes.keys()]]);
    for(const lane of lanes.values())keys+=lane.length;
  }
  return {clip:output,channels:Object.fromEntries(written),nodes:[...prepared.keys()],keys};
}

import {sliceEasing} from './easing.js';
import {createPropertySampler,propertyAnimationLimits} from './property-animation.js';

const copy=value=>structuredClone(value);
const byTime=(a,b)=>a.time-b.time;
const EPS=1e-9;

/** Reject a build before publishing any node or clip mutation. Inserted tracks
 * have new node IDs, so their counts add to the target's existing tracks. */
export function assertPropertyTrackLimits(...groups){
  let tracks=0,keys=0;
  for(const group of groups)for(const properties of Object.values(group||{}))for(const track of Object.values(properties||{})){
    tracks++;keys+=track.length;
    if(track.length>propertyAnimationLimits.keysPerTrack)throw Error('编译后的属性轨道关键帧过多，请减少重复或拆分动作。');
  }
  if(tracks>propertyAnimationLimits.tracksPerAnimation||keys>propertyAnimationLimits.keysPerAnimation)throw Error('编译后的属性动画超过容量，请减少实例或拆分动作。');
}

// Split only the affected spans. The outgoing easing belongs to the left key;
// preserving each exact restriction also preserves an animated rate's area.
export function guardCuts(track,clip,start,end,mix=(a,b,t)=>a+(b-a)*t){
  if(track.length<2||(start===0&&end===clip.duration))return;
  const extra=[],duration=clip.duration;
  for(let i=0;i<track.length;i++){
    const left=track[i],wraps=i===track.length-1;
    if(wraps&&!clip.loop)break;
    const right=wraps?track[0]:track[i+1],stop=right.time+(wraps?duration:0),span=stop-left.time;
    if(span<=EPS||left.value===right.value)continue;
    const cuts=[...new Set((wraps?[start,end,start+duration,end+duration]:[start,end])
      .filter(time=>time>left.time+EPS&&time<stop-EPS))].sort((a,b)=>a-b);
    if(!cuts.length)continue;
    const original=copy(left),bounds=[left.time,...cuts,stop];
    for(let j=0;j<bounds.length-1;j++){
      const pieces=sliceEasing(original,(bounds[j]-left.time)/span,(bounds[j+1]-left.time)/span);
      for(let index=0;index<pieces.length;index++){
        const piece=pieces[index],time=index===0?bounds[j]:left.time+span*piece.start;
        const key=j===0&&index===0?left:{time:time>duration?time-duration:time,value:mix(original.value,right.value,piece.from)};
        key.easing=piece.easing;
        if(piece.curve)key.curve=[...piece.curve];else delete key.curve;
        if(key!==left)extra.push(key);
      }
    }
  }
  track.push(...extra);track.sort(byTime);
}

/** Return a prepared replacement; the input clip is never mutated. */
export function retimePropertyTracks(clip,{start,end,mapTime},nodes){
  if(clip.propertyTracks===undefined)return undefined;
  const result=copy(clip.propertyTracks);
  for(const [nodeId,properties]of Object.entries(result))for(const track of Object.values(properties)){
    if(nodes.get(nodeId)?.locked){
      if(track.some(key=>key.time>start)||(clip.loop&&track.length>1))throw Error('区间涉及锁定的属性关键帧，请先解锁对应节点。');
      continue;
    }
    guardCuts(track,clip,start,end);
    for(const key of track)key.time=mapTime(key.time);
    for(let i=1;i<track.length;i++)if(!(track[i].time>track[i-1].time))throw Error('区间压缩造成属性关键帧重叠，请增加时长。');
  }
  assertPropertyTrackLimits(result);return result;
}

function compileTrack(source,animation,propertyId,sampler,endSampler,targetDuration,at,repeat){
  const keys=[],duration=animation.duration;
  // At the exact clip end, a supplied end key controls the incoming value;
  // ordinary loop sampling still wraps to zero for the next cycle.
  const endpoint=time=>(animation.loop&&time===duration&&source.at(-1).time===duration?endSampler:sampler).sample(propertyId,time);
  const section=length=>{
    const initial=source[0].time===0?copy(source[0]):{easing:'linear'};
    const points=new Map([[0,{...initial,time:0,value:endpoint(0)}]]);
    for(const key of source)if(key.time>0&&key.time<length)points.set(key.time,copy(key));
    points.set(length,{time:length,value:endpoint(length),easing:'linear'});
    const spans=source.slice(0,-1).map((left,index)=>[left,source[index+1]]);
    if(animation.loop&&source.length>1){
      spans.push([{...source.at(-1),time:source.at(-1).time-duration},source[0]],
        [source.at(-1),{...source[0],time:source[0].time+duration}]);
    }
    for(const [left,right]of spans){
      const lo=Math.max(0,left.time),hi=Math.min(length,right.time),span=right.time-left.time;
      if(hi<=lo||span<=0||(lo===left.time&&hi===right.time))continue;
      const pieces=sliceEasing(left,(lo-left.time)/span,(hi-left.time)/span);
      for(let index=0;index<pieces.length;index++){
        const piece=pieces[index],time=index===0?lo:left.time+span*piece.start;
        const key={time,value:endpoint(time),easing:piece.easing};
        if(piece.curve)key.curve=[...piece.curve];points.set(time,key);
      }
      if(!points.has(hi))points.set(hi,{time:hi,value:endpoint(hi),easing:'linear'});
    }
    return [...points.values()].sort(byTime);
  };
  const put=(time,key)=>{
    if(keys.length&&keys.at(-1).time===time)keys.pop();
    if(keys.length&&keys.at(-1).time>time)throw Error('属性轨道重复时间无法精确表示，请调整插入位置。');
    keys.push({...key,time});
    if(keys.length>propertyAnimationLimits.keysPerTrack)throw Error('编译后的属性轨道关键帧过多，请减少重复或拆分动作。');
  };
  if(at>0)put(0,{value:endpoint(0),easing:'step'});
  for(let offset=at;offset<targetDuration;offset+=duration){
    const length=Math.min(duration,targetDuration-offset),sectionKeys=section(length),next=repeat&&offset+length<targetDuration;
    if(next){
      const last=sectionKeys.at(-1),previous=sectionKeys.at(-2),first=endpoint(0);
      if(last.value!==first&&previous?.easing!=='step'){
        if(previous?.value===last.value){previous.easing='step';delete previous.curve;}
        else throw Error('属性「'+propertyId+'」的重复接缝不连续。请对齐首尾值，或把末段设为阶梯插值后再重复实例。');
      }
    }
    for(const key of sectionKeys)put(offset+key.time,key);
    if(!repeat)break;
  }
  return keys;
}

/** Compile all scalar curves before insertEffect mutates its target. The same
 * sampler as preview supplies boundary values; no frame-rate baking occurs. */
export function compileInsertedPropertyTracks(project,animation,targetDuration,at,repeat){
  const result={};
  for(const node of project.bones){
    const properties=animation.propertyTracks?.[node.id];if(!properties)continue;
    const sampler=createPropertySampler(animation,node),endSampler=createPropertySampler({...animation,loop:false},node),compiled={};
    for(const [id,keys]of Object.entries(properties))if(keys.length)compiled[id]=compileTrack(keys,animation,id,sampler,endSampler,targetDuration,at,repeat);
    if(Object.keys(compiled).length)result[node.id]=compiled;
  }
  assertPropertyTrackLimits(result);return result;
}

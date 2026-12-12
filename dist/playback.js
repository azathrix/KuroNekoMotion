import {createClipPlaybackRuntime} from './clip-track.js';
import {createEffectPlayback} from './fx.js';
import {sampleSparsePose,buildTransitionRenderPlan} from './animation-blend.js';

const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
// The interval walker includes events within a nanosecond of the boundary.
// Snap the transport to the same endpoint when decimal frame times add up.
const EPS=1e-9;
function wrapTime(elapsed,length) {
  const offset=elapsed%length;
  return length-offset<=EPS||offset<=EPS?0:offset;
}
export function playbackRange(range,duration) {
  if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end)) return null;
  const start=clamp(range.start,0,duration),end=clamp(range.end,0,duration);
  return end-start>1e-6 ? {start,end} : null;
}
export function playbackStart(time,duration,range) {
  const span=playbackRange(range,duration);
  if (span) return time>=span.start && time<span.end ? time : span.start;
  return time>=duration || time<0 ? 0 : time;
}
export function advancePlayback(time,delta,{duration,loop=false,range=null}) {
  const span=playbackRange(range,duration);
  if (span) {
    // Selection looping is a preview preference, independent of clip looping.
    const length=span.end-span.start,base=time>=span.start&&time<span.end?time:span.start;
    const offset=wrapTime(base-span.start+Math.max(0,delta),length);
    return {time:span.start+offset,playing:true};
  }
  const next=Math.max(0,time+Math.max(0,delta));
  if (next>=duration-EPS) return loop && duration>0 ? {time:wrapTime(next,duration),playing:true} : {time:duration,playing:false};
  return {time:next,playing:true};
}

/** One transport per preview surface. Only advance() can dispatch markers.
 * Pausing leaves this transport intact. Seeking discards all live history. */
export function createPreviewPlayback({ownerId,onEvent}={}) {
  const clipRuntime=createClipPlaybackRuntime({ownerId,onEvent});
  const effectPlayback=createEffectPlayback();
  const renderOptions={clipRuntime,effectPlayback};
  let project,clip,time,transition=null,played=false;

  function clear(){
    clipRuntime.reset();effectPlayback.clear();
    delete renderOptions.effectPoseAt;
    project=clip=time=undefined;transition=null;played=false;
  }
  function seek(scene,animation,at){
    clear();project=scene;clip=animation;time=at;
    if(at>0)clipRuntime.seek();
  }
  function sync(scene,animation,at){
    if(project!==scene||clip!==animation||time!==at)seek(scene,animation,at);
  }
  function plan(appearance){
    if(!transition||time>=transition.options.duration)return null;
    const {source,options}=transition;
    const target=sampleSparsePose(project,clip,time,{clipRuntime,appearance:appearance||options.toAppearance});
    return buildTransitionRenderPlan(project,source,project,target,time/options.duration,options);
  }
  function switchTo(target,settings={}){
    const blend=settings.mode!=='direct'&&settings.duration>0;
    let incoming=null;
    if(blend){
      const from=settings.fromClipId||clip.id;
      const source=sampleSparsePose(project,from,time,{appearance:settings.fromAppearance,clipRuntime:from===clip.id?clipRuntime:null});
      if(transition&&time<transition.options.duration){
        source.pose=plan(settings.fromAppearance).blendedPose;
        for(const [id,pose] of Object.entries(source.pose))source.authored[id]=new Set(Object.keys(pose));
      }
      incoming={source,options:{...settings,clipRuntime,mask:settings.maskRootBoneId?{rootBoneId:settings.maskRootBoneId}:null,
        inertialSnapshot:settings.mode==='inertial'?source.pose:null}};
    }
    if(played)effectPlayback.interrupt();else effectPlayback.clear();
    delete renderOptions.effectPoseAt;
    clipRuntime.reset();transition=incoming;time=0;clip=target;
  }
  function advance(realDt,{speed=1,loop=clip.loop,range=null}={}){
    const duration=clip.duration,span=playbackRange(range,duration);
    if(span&&(time<span.start||time>=span.end))seek(project,clip,span.start);
    if(!(realDt>0&&speed>0))return {time,playing:true};
    const prev=time;
    const next=advancePlayback(prev,realDt*speed,{duration,loop,range:span});
    const distance=next.playing?realDt*speed:Math.max(0,next.time-prev);
    if(next.playing&&prev+distance-next.time>1e-9){
      transition=null;
      delete renderOptions.effectPoseAt;
      effectPlayback.clear();
    }else if(transition&&prev<transition.options.duration&&next.time>=transition.options.duration){
      // Keep the historical evaluator for still-living effects only. Return
      // the visible pose and attachment selection to the normal renderer.
      if(clip.effects||clip.clipTracks||project.sceneLibrary){
        const {effectPoseAt}=plan(),end=transition.options.duration;
        renderOptions.effectPoseAt=at=>at<end?effectPoseAt(at):undefined;
      }
      transition=null;
    }
    time=next.time;played=true;
    const elapsed=next.playing?realDt:distance/speed;
    effectPlayback.advance(distance,elapsed);
    clipRuntime.step(project,clip,prev,time,elapsed,{distance,range:span});
    // A marker listener may start a different run at the very same timestamp.
    if(!clipRuntime.matches(project,clip,time))return {time,playing:false,interrupted:true};
    return next;
  }
  return {clear,seek,sync,switchTo,advance,plan,renderOptions,get time(){return time;}};
}

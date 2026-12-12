const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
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
    const offset=((base-span.start+Math.max(0,delta))%length+length)%length;
    return {time:Math.min(span.end-Number.EPSILON,span.start+offset),playing:true};
  }
  const next=Math.max(0,time+Math.max(0,delta));
  if (next>=duration) return loop && duration>0 ? {time:next%duration,playing:true} : {time:duration,playing:false};
  return {time:next,playing:true};
}

import {EASING_TYPES,validCurve,evaluateEasing} from './easing.js';
import {getPropertyDescriptor,listNodeProperties,readPropertyValue} from './property-registry.js';
import {linkedPropertyTarget} from './clip-track.js';

const EPS=1e-9,KEY_EPS=1e-7;
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const mod=(value,duration)=>{const result=value%duration;return result<0?result+duration:result;};
const copyKey=key=>({...key,...(key.curve?{curve:[...key.curve]}:{})});
const resolveAnimation=(project,animation)=>typeof animation==='object'?animation:project.animations?.find(item=>item.id===animation);
export const propertyAnimationLimits=Object.freeze({keysPerTrack:4096,tracksPerAnimation:2048,keysPerAnimation:65536,birthsPerSample:512});

function keyError(key,property,duration){
  if(!object(key)||Object.keys(key).some(name=>!['time','value','easing','curve'].includes(name)))return 'Invalid property key';
  if(!Number.isFinite(key.time)||key.time<0||key.time>duration+EPS)return 'Invalid property key time';
  if(!Number.isFinite(key.value)||key.value<property.min||key.value>property.max)return 'Invalid property value';
  if(key.easing!==undefined&&!EASING_TYPES.includes(key.easing))return 'Invalid property easing';
  if(key.easing==='bezier'?!validCurve(key.curve):key.curve!==undefined)return 'Invalid property bezier curve';
  return null;
}

export function getPropertyTrack(animation,nodeId,propertyId){
  const track=animation?.propertyTracks?.[nodeId]?.[propertyId];
  return Array.isArray(track)?track:[];
}

/** Mutates the supplied animation, so callers can use their existing undo
 * transaction. A whole replacement is prepared before publishing any change. */
export function upsertPropertyKey(animation,nodeId,propertyId,key){
  const property=getPropertyDescriptor(propertyId);
  if(!property)throw Error(`未知动画属性：${propertyId}`);
  if(!animation||!Number.isFinite(animation.duration)||animation.duration<=0||typeof nodeId!=='string'||!nodeId)throw Error('属性关键帧需要有效的动作和节点。');
  const old=getPropertyTrack(animation,nodeId,propertyId),index=old.findIndex(item=>Math.abs(item.time-key?.time)<=KEY_EPS);
  const next={...(index>=0?copyKey(old[index]):{}),...key};
  if(key?.easing!==undefined&&key.easing!=='bezier')delete next.curve;
  if(next.curve)next.curve=[...next.curve];
  const error=keyError(next,property,animation.duration);
  if(error)throw Error(`${error}: ${nodeId}/${propertyId}`);
  if(index<0&&old.length>=propertyAnimationLimits.keysPerTrack)throw Error('属性轨道关键帧已达到上限。');
  const keys=old.map(copyKey);
  if(index>=0)keys[index]=next;else keys.push(next);
  keys.sort((a,b)=>a.time-b.time);
  animation.propertyTracks={...animation.propertyTracks,[nodeId]:{...animation.propertyTracks?.[nodeId],[propertyId]:keys}};
  return next;
}

export function removePropertyKey(animation,nodeId,propertyId,time){
  if(!Number.isFinite(time))throw Error('属性关键帧时间必须是有限数值。');
  const old=getPropertyTrack(animation,nodeId,propertyId),keys=old.filter(key=>Math.abs(key.time-time)>KEY_EPS);
  if(keys.length===old.length)return false;
  const properties={...animation.propertyTracks[nodeId]};
  if(keys.length)properties[propertyId]=keys;else delete properties[propertyId];
  const tracks={...animation.propertyTracks};
  if(Object.keys(properties).length)tracks[nodeId]=properties;else delete tracks[nodeId];
  if(Object.keys(tracks).length)animation.propertyTracks=tracks;else delete animation.propertyTracks;
  return true;
}

export function movePropertyKey(animation,nodeId,propertyId,fromTime,toTime){
  const key=getPropertyTrack(animation,nodeId,propertyId).find(item=>Math.abs(item.time-fromTime)<=KEY_EPS);
  if(!key)throw Error('找不到要移动的属性关键帧。');
  // Validate on a separate shallow animation first, including collisions.
  const temporary={...animation};
  removePropertyKey(temporary,nodeId,propertyId,fromTime);
  const result=upsertPropertyKey(temporary,nodeId,propertyId,{...copyKey(key),time:toTime});
  animation.propertyTracks=temporary.propertyTracks;
  return result;
}

export function listPropertyTracks(project,animationOrId,{nodeId}={}){
  const animation=resolveAnimation(project,animationOrId),nodes=new Map((project.bones||[]).map(node=>[node.id,node])),result=[];
  for(const [id,properties]of Object.entries(animation?.propertyTracks||{})){
    if(nodeId!==undefined&&id!==nodeId)continue;
    const node=nodes.get(id);
    for(const [propertyId,keys]of Object.entries(properties||{})){
      if(!Array.isArray(keys)||!keys.length)continue;
      const descriptor=getPropertyDescriptor(propertyId,node);
      result.push({nodeId:id,node,propertyId,descriptor,keys,label:descriptor?.label??propertyId});
    }
  }
  return result;
}

/** Validation is separate from sampling; malformed imported data is rejected,
 * never normalized away or replaced with a static property. */
export function validatePropertyAnimations(project){
  const errors=[],nodes=new Map((Array.isArray(project?.bones)?project.bones:[]).filter(object).map(node=>[node.id,node]));
  for(const animation of Array.isArray(project?.animations)?project.animations:[]){
    if(!object(animation)||animation.propertyTracks===undefined)continue;
    if(!object(animation.propertyTracks)){errors.push(`Invalid property tracks: ${animation.id}`);continue;}
    let trackCount=0,keyCount=0;
    for(const [nodeId,properties]of Object.entries(animation.propertyTracks)){
      const node=nodes.get(nodeId),where=`${animation.id}/${nodeId}`;
      if(!node)errors.push(`Property animation references missing node: ${where}`);
      if(!object(properties)){errors.push(`Invalid node property tracks: ${where}`);continue;}
      for(const [id,keys]of Object.entries(properties)){
        const property=getPropertyDescriptor(id,node),path=`${where}/${id}`;trackCount++;
        if(!property||!node)errors.push(`Unsupported animated property: ${path}`);
        if(!Array.isArray(keys)||keys.length>propertyAnimationLimits.keysPerTrack){errors.push(`Invalid property track: ${path}`);continue;}
        keyCount+=keys.length;let previous=-Infinity;
        for(const key of keys){
          const error=property?keyError(key,property,animation.duration):null;
          if(error)errors.push(`${error}: ${path}`);
          if(object(key)){
            if(key.time<=previous)errors.push(`Property key times must be strictly increasing: ${path}`);
            previous=key.time;
          }else if(!error)errors.push(`Invalid property key: ${path}`);
        }
      }
    }
    if(trackCount>propertyAnimationLimits.tracksPerAnimation||keyCount>propertyAnimationLimits.keysPerAnimation)errors.push(`Property animation exceeds sampling limits: ${animation.id}`);
  }
  return errors;
}

// The easing integral is exact, including cubic Bezier timing: integrate
// Y(s) * X'(s), not Y(s) against the Bezier parameter. This lets rate curves
// drive stateless births without a frame-size-dependent simulation or a scan
// from time zero on every seek.
const cubic=(a,b,t)=>3*(1-t)*(1-t)*t*a+3*(1-t)*t*t*b+t*t*t;
function curveParameter(curve,u){
  if(u<=0)return 0;if(u>=1)return 1;
  let lo=0,hi=1;
  for(let i=0;i<40;i++){const mid=(lo+hi)/2;if(cubic(curve[0],curve[2],mid)<u)lo=mid;else hi=mid;}
  return(lo+hi)/2;
}
function curveIntegralCoefficients(curve){
  const [x1,y1,x2,y2]=curve,x=[3*x1,6*x2-12*x1,3+9*x1-9*x2],y=[0,3*y1,3*y2-6*y1,1+3*y1-3*y2],result=Array(7).fill(0);
  for(let i=0;i<x.length;i++)for(let j=1;j<y.length;j++)result[i+j+1]+=x[i]*y[j]/(i+j+1);
  return result;
}
const polynomial=(coefficients,t)=>{let result=0;for(let i=coefficients.length-1;i>=0;i--)result=result*t+coefficients[i];return result;};
function segmentPrimitive(segment,time){
  if(segment.constant!==undefined)return segment.constant*(time-segment.start);
  const u=clamp((time-segment.origin)/segment.span,0,1),type=segment.key.easing??'linear';
  let integral=0;
  if(type==='linear')integral=u*u/2;
  else if(type==='smooth')integral=u*u*u-u*u*u*u/2;
  else if(type==='bezier')integral=polynomial(segment.coefficients,curveParameter(segment.key.curve,u));
  return segment.span*(segment.from*u+(segment.to-segment.from)*integral);
}
const segmentArea=(segment,time)=>segmentPrimitive(segment,time)-segment.primitiveStart;
function segmentValue(segment,time){
  if(segment.constant!==undefined)return segment.constant;
  const u=clamp((time-segment.origin)/segment.span,0,1);
  return segment.from+(segment.to-segment.from)*evaluateEasing(segment.key,u);
}
function segmentIndex(segments,time){
  let lo=0,hi=segments.length-1;
  while(lo<hi){const mid=(lo+hi)>>1;if(time>=segments[mid].end)lo=mid+1;else hi=mid;}
  return lo;
}

function buildScalarTrack(keys,duration,loop){
  const sorted=keys.map(copyKey).sort((a,b)=>a.time-b.time),segments=[];
  const constant=(start,end,value)=>{if(end>start)segments.push({start,end,constant:value});};
  const between=(left,right,start=left.time,end=right.time)=>{
    if(end<=start)return;
    const segment={start,end,origin:left.time,span:right.time-left.time,from:left.value,to:right.value,key:left};
    if(left.easing==='bezier')segment.coefficients=curveIntegralCoefficients(left.curve);
    segments.push(segment);
  };
  const first=sorted[0],last=sorted.at(-1);
  if(sorted.length===1)constant(0,duration,first.value);
  else{
    if(first.time>0){if(loop)between({...last,time:last.time-duration},first,0,first.time);else constant(0,first.time,first.value);}
    for(let i=1;i<sorted.length;i++)between(sorted[i-1],sorted[i]);
    if(last.time<duration){if(loop)between(last,{...first,time:first.time+duration},last.time,duration);else constant(last.time,duration,last.value);}
  }
  let sum=0;
  for(const segment of segments){segment.primitiveStart=segmentPrimitive(segment,segment.start);segment.prefix=sum;segment.area=segmentArea(segment,segment.end);sum+=segment.area;segment.total=sum;}
  const integralAt=time=>{
    const t=clamp(time,0,duration);if(t<=0)return 0;if(t>=duration)return sum;
    const segment=segments[segmentIndex(segments,t)];return segment.prefix+segmentArea(segment,t);
  };
  return{
    sample(time){const t=loop?mod(time,duration):clamp(time,0,duration);return segmentValue(segments[segmentIndex(segments,t)],t);},
    integralAt,
    // Rates are nonnegative by registry validation, so this inverse is
    // monotone even when a segment contains a zero-rate hold.
    inverseIntegral(target){
      if(target<=0)return 0;if(target>sum)return Infinity;
      let lo=0,hi=segments.length-1;
      while(lo<hi){const mid=(lo+hi)>>1;if(segments[mid].total<target)lo=mid+1;else hi=mid;}
      const segment=segments[lo],amount=target-segment.prefix;
      if(amount<=0)return segment.start;
      if(segment.constant!==undefined)return segment.start+amount/segment.constant;
      if(segment.from===segment.to)return segment.start+amount/segment.from;
      if(segment.key.easing==='step')return segment.start+amount/segment.from;
      if(segment.key.easing==='bezier'){
        const curve=segment.key.curve,wanted=segment.primitiveStart+amount;
        let low=curveParameter(curve,clamp((segment.start-segment.origin)/segment.span,0,1)),high=curveParameter(curve,clamp((segment.end-segment.origin)/segment.span,0,1));
        for(let i=0;i<40;i++){
          const middle=(low+high)/2,u=cubic(curve[0],curve[2],middle);
          const area=segment.span*(segment.from*u+(segment.to-segment.from)*polynomial(segment.coefficients,middle));
          if(area<wanted)low=middle;else high=middle;
        }
        return segment.origin+segment.span*cubic(curve[0],curve[2],(low+high)/2);
      }
      let low=segment.start,high=segment.end;
      for(let i=0;i<40;i++){const middle=(low+high)/2;if(segmentArea(segment,middle)<amount)low=middle;else high=middle;}
      return(low+high)/2;
    }
  };
}

const compiledTracks=new WeakMap();
// Export the inverse integral at integer particle ordinals. The target can
// binary-search one window even when the editor used a nonlinear rate curve.
export function compileRateSchedule(clip){
  for(const [id,properties] of Object.entries(clip.propertyTracks||{})){
    const keys=properties['emitter.rate'],windows=clip.effects?.[id];
    if(!keys?.length||!windows?.length)continue;
    const track=compiled(keys,clip.duration,clip.loop);
    (clip.rateSchedule??={})[id]=windows.map(({start,end})=>{
      const base=track.integralAt(start),last=Math.floor(track.integralAt(end)-base+1e-10),first=track.sample(start)>0?0:1,times=[];
      if(!Number.isSafeInteger(last)||last>2000000)throw Error('单个发射时段的出生数超过 200 万，请缩短时段。');
      for(let i=first;i<=last;i++){
        const t=i?track.inverseIntegral(base+i):start;
        if(t<end-EPS)times.push(t);
      }
      return {first,times};
    });
  }
}
function compiled(keys,duration,loop){
  // Authoring tools can mutate a key in place. Fingerprint only this active
  // scalar track, once per sampler, rather than walking the entire project.
  const signature=`${duration}/${Boolean(loop)}/`+keys.map(key=>`${key.time},${key.value},${key.easing??'linear'},${key.curve?.join(',')??''}`).join(';');
  const cached=compiledTracks.get(keys);if(cached?.signature===signature)return cached.track;
  const track=buildScalarTrack(keys,duration,loop);compiledTracks.set(keys,{signature,track});return track;
}

/** Compile the properties of one node for a preview frame. Reuse this sampler
 * for all birth/history queries in that frame; it never searches the project. */
export function createPropertySampler(animation,node){
  const duration=Math.max(EPS,animation?.duration??1),tracks=new Map(),descriptors=listNodeProperties(node);
  for(const descriptor of descriptors){const keys=getPropertyTrack(animation,node.id,descriptor.id);if(keys.length)tracks.set(descriptor.id,compiled(keys,duration,animation.loop));}
  const sample=(id,time)=>tracks.has(id)?tracks.get(id).sample(Number.isFinite(time)?time:0):readPropertyValue(node,id);
  return{
    has:id=>tracks.has(id),sample,
    apply(config,time,scope){
      let result=config;
      for(const descriptor of descriptors){
        if(!tracks.has(descriptor.id)||scope&&descriptor.scope!==scope)continue;
        if(result===config)result={...config};result[descriptor.path[1]]=sample(descriptor.id,time);
      }
      return result;
    },
    integral(id,from,to){const track=tracks.get(id);return track?track.integralAt(to)-track.integralAt(from):readPropertyValue(node,id)*(to-from);},
    rateBirths(window,time,life,limit){
      const track=tracks.get('emitter.rate');
      if(!track)throw Error('Rate birth sampling requires an animated emitter.rate track.');
      const start=window.start,end=window.end,base=track.integralAt(start),initial=sample('emitter.rate',start)>0?0:1;
      if(end<=start||time<start-EPS)return{births:[],total:0,truncated:false};
      const birth=index=>index===0?start:track.inverseIntegral(base+index);
      const earliest=time-life+EPS;
      let first=earliest<start?initial:Math.max(initial,Math.floor(track.integralAt(earliest)-base));
      let last=Math.floor(track.integralAt(Math.min(time+EPS,end))-base+1e-10);
      // Defend against enormous external clip clocks overflowing ordinal math.
      // An invalid ordinal must never turn a bounded preview into an endless
      // loop (Infinity - 1 is still Infinity).
      if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last))return{births:[],total:0,truncated:true};
      while(last>=first&&(birth(last)>time+EPS||birth(last)>=end-EPS))last--;
      while(first<=last&&birth(first)<=earliest)first++;
      const total=Math.max(0,last-first+1),budget=Number.isNaN(limit)?0:limit??0;
      const take=Math.max(0,Math.min(total,propertyAnimationLimits.birthsPerSample,Math.floor(budget))),births=[];
      for(let index=last-take+1;index<=last;index++)births.push({index,time:birth(index)});
      return{births,total,truncated:take<total};
    }
  };
}

export function sampleProperty(project,animationOrId,nodeIdOrNode,propertyId,time=0){
  const node=typeof nodeIdOrNode==='object'?nodeIdOrNode:project.bones?.find(item=>item.id===nodeIdOrNode);
  if(!node||!getPropertyDescriptor(propertyId,node))throw Error(`节点不支持属性：${propertyId}`);
  const animation=resolveAnimation(project,animationOrId);
  if(node.instanceOwner){
    const target=linkedPropertyTarget(project,animation,node,time);
    return createPropertySampler(target.animation,target.node).sample(propertyId,target.time);
  }
  return createPropertySampler(animation,node).sample(propertyId,time);
}

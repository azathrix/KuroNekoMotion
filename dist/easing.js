// Normalized segment timing shared by the editor sampler and curve controls.
// Curves are monotone within [0,1]; overshoot is deliberately not supported.
export const EASING_TYPES=Object.freeze(['linear','smooth','step','bezier']);
export const DEFAULT_CURVE=Object.freeze([.25,.1,.25,1]);
export const validCurve=curve=>Array.isArray(curve)&&curve.length===4&&[0,1,2,3].every(i=>Number.isFinite(curve[i])&&curve[i]>=0&&curve[i]<=1);
const clamp=value=>Math.max(0,Math.min(1,value));
const cubic=(a,b,t)=>3*(1-t)*(1-t)*t*a+3*(1-t)*t*t*b+t*t*t;

function parameter(curve,u){
  if(u===0||u===1)return u;
  let lo=0,hi=1;
  // Match the fixed iteration count in the Godot consumer exactly. Inverting
  // x is essential: a control handle's x coordinate changes animation time.
  for(let i=0;i<40;i++){
    const mid=(lo+hi)/2;
    if(cubic(curve[0],curve[2],mid)<u)lo=mid;else hi=mid;
  }
  return (lo+hi)/2;
}

export function evaluateEasing(key,u){
  if(!Number.isFinite(u))throw Error('Invalid easing time.');
  const type=key?.easing??'linear';
  if(!EASING_TYPES.includes(type))throw Error('Invalid easing type.');
  if(type==='bezier'&&!validCurve(key?.curve))throw Error('Invalid bezier curve.');
  u=clamp(u);
  if(u===0||u===1)return u;
  if(type==='step')return 0;
  if(type==='smooth')return u*u*(3-2*u);
  if(type==='bezier')return cubic(key.curve[1],key.curve[3],parameter(key.curve,u));
  return u;
}

const mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
function split(points,t){
  const a=mix(points[0],points[1],t),b=mix(points[1],points[2],t),c=mix(points[2],points[3],t);
  const d=mix(a,b,t),e=mix(b,c,t),f=mix(d,e,t);
  return [[points[0],a,d,f],[f,e,c,points[3]]];
}

/** Exact segment restriction for interval retiming and preset compilation.
 * start/end are original normalized times; from/to are original progress.
 * A rare restricted control hull can extend beyond its own endpoints despite
 * a monotone curve. Split that hull again rather than clamping away motion.
 */
export function sliceEasing(key,start,end){
  if(![start,end].every(Number.isFinite)||start<0||end>1||start>=end)throw Error('Invalid easing slice.');
  const type=key?.easing??'linear',from=evaluateEasing(key,start),to=evaluateEasing(key,end);
  if(type==='linear'||type==='step')return[{start,end,from,to,easing:type}];
  if(start===0&&end===1)return[{start,end,from,to,easing:type,...(type==='bezier'?{curve:[...key.curve]}:{})}];
  const curve=type==='smooth'?[1/3,0,2/3,1]:key.curve;
  const t0=parameter(curve,start),t1=parameter(curve,end);
  let points=[[0,0],[curve[0],curve[1]],[curve[2],curve[3]],[1,1]];
  if(t1<1)points=split(points,t1)[0];
  if(t0>0)points=split(points,t0/t1)[1];
  const result=[];
  function emit(hull,parameterStart=t0,parameterEnd=t1,depth=0){
    const [a,b,c,d]=hull,dx=d[0]-a[0],dy=d[1]-a[1];
    if(!(dx>0)||dy<0)throw Error('曲线区间过小，无法保持原有节奏，请扩大选区。');
    if(dy===0){result.push({start:a[0],end:d[0],from:a[1],to:d[1],easing:'linear'});return;}
    const next=[(b[0]-a[0])/dx,(b[1]-a[1])/dy,(c[0]-a[0])/dx,(c[1]-a[1])/dy];
    // Only remove floating-point noise, never clamp a real outside handle.
    if(next.every(v=>Number.isFinite(v)&&v>=-1e-10&&v<=1+1e-10)){
      result.push({start:a[0],end:d[0],from:a[1],to:d[1],easing:'bezier',curve:next.map(clamp)});return;
    }
    if(depth>=16)throw Error('曲线区间无法精确拆分，请把选区边界对齐关键帧。');
    // The allowed reversed extreme handles (1,0) have a stationary point at
    // parameter .5. Split exactly there, rather than converging toward it and
    // eventually dividing two indistinguishable floating-point progress values.
    const middle=parameterStart<.5&&parameterEnd>.5?.5:(parameterStart+parameterEnd)/2;
    const [left,right]=split(hull,(middle-parameterStart)/(parameterEnd-parameterStart));
    emit(left,parameterStart,middle,depth+1);emit(right,middle,parameterEnd,depth+1);
  }
  emit(points);
  // Preserve the caller's exact authored cut times, not inversion round-off.
  result[0].start=start;result[0].from=from;
  result.at(-1).end=end;result.at(-1).to=to;
  return result;
}

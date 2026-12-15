import {validCurve} from './easing.js';

// Compare only the authored inputs used by one channel. Other channels can
// change in the same undo snapshot without invalidating this curve.
export function curveSignature(animation,keys,field,kind){
  const split=kind==='transform'&&keys.some(key=>key.channels);
  const parts=[kind,animation.duration,Boolean(animation.loop),Boolean(animation.meshMotion),split];
  for(const key of keys){
    if(split&&key.channels&&!key.channels.includes(field))continue;
    parts.push(key.time,kind==='transform'?key[field]:key.value,key.easing??'linear',key.curve?.join(',')??'');
    if(kind==='transform')parts.push(key.fieldEasing?.[field]?.easing??'',key.fieldEasing?.[field]?.curve?.join(',')??'');
  }
  return parts.join('/');
}

export function createCurveCache(maxPoints=90000){
  const tracks=new Map();
  let context=null,generation=0,total=0;
  return {
    begin(doc,clip,revision){
      if(!context||context.doc!==doc||context.clip!==clip||context.revision!==revision){
        context={doc,clip,revision};generation++;
      }
      return context;
    },
    clear(){tracks.clear();total=0;context=null;},
    get(id,dependent,signature,calculate){
      const entry=tracks.get(id);
      if(entry?.generation===generation){
        tracks.delete(id);tracks.set(id,entry);
        return entry.value;
      }
      const fingerprint=dependent?null:signature();
      tracks.delete(id);
      if(entry)total-=entry.value.points.length;
      // Linked and IK poses can depend on other tracks or scene resources.
      const value=entry&&!dependent&&entry.fingerprint===fingerprint?entry.value:{points:calculate()};
      while(tracks.size&&(tracks.size>=96||total+value.points.length>maxPoints)){
        const oldest=tracks.keys().next().value;
        total-=tracks.get(oldest).value.points.length;tracks.delete(oldest);
      }
      total+=value.points.length;
      tracks.set(id,{generation,fingerprint,value});
      return value;
    }
  };
}


const linearCurve=[1/3,1/3,2/3,2/3];
const smoothCurve=[1/3,0,2/3,1];
const clamp01=value=>Math.max(0,Math.min(1,value));

// Each normalized Bezier belongs to the left key. Its two ends can be
// manipulated independently, including when two different segments meet.
export function tangentSegments(keys,index,value,field){
  const segments=[];
  for(const [side,start] of [['in',index-1],['out',index]]){
    const from=keys[start],to=keys[start+1];
    if(index<0||!from||!to||!(to.time>from.time))continue;
    const easing=from.fieldEasing?.[field]??from;
    if(easing.easing==='step')continue;
    const a=value(from),b=value(to);
    // Runtime angles take the shortest path. A wrapped segment ends at a
    // different ordinate than the authored endpoint shown as a key.
    if(field==='rotation'&&(b-a< -180||b-a>=180))continue;
    const curve=validCurve(easing.curve)&&easing.easing==='bezier'?easing.curve:easing.easing==='smooth'?smoothCurve:linearCurve;
    segments.push({side,from,to,a,b,curve,easing:easing.easing});
  }
  return segments;
}

function tangentRun({side,curve,from,to}){
  const x=side==='out'?curve[0]:1-curve[2];
  return x*(to.time-from.time);
}

function tangentSlope(segment){
  const {side,curve,a,b}=segment;
  const rise=(side==='out'?curve[1]:1-curve[3])*(b-a);
  const run=tangentRun(segment);
  return run===0?rise===0?0:Math.sign(rise)*Infinity:rise/run;
}

export function tangentMode(segments){
  if(!segments.length||segments.some(s=>s.easing!=='bezier'))return 'broken';
  const slopes=segments.map(tangentSlope);
  if(slopes.every(s=>s===0))return 'flat';
  if(slopes.length===2&&Number.isFinite(slopes[0])&&Number.isFinite(slopes[1])&&Math.abs(slopes[0]-slopes[1])<=1e-9*Math.max(1,Math.abs(slopes[0]),Math.abs(slopes[1])))return 'aligned';
  return 'broken';
}

function assignSlopes(segments,slope){
  for(const segment of segments){
    const {a,b}=segment,run=tangentRun(segment);
    if(run===0)continue;
    const limit=(b-a)/run;
    slope=Math.max(Math.min(0,limit),Math.min(Math.max(0,limit),slope));
  }
  return segments.map(segment=>{
    const {side,curve,a,b}=segment;
    const copy=[...curve];
    const rise=a===b?0:clamp01(slope*tangentRun(segment)/(b-a));
    copy[side==='out'?1:3]=side==='out'?rise:1-rise;
    return {...segment,curve:copy,easing:'bezier'};
  });
}

export function setTangentMode(segments,mode){
  // Zero-length handles have an ambiguous derivative. Give them a usable
  // length when explicitly aligning/flattening the two sides.
  const usable=segments.map(segment=>{
    if(tangentRun(segment)>0)return segment;
    const curve=[...segment.curve],out=segment.side==='out';
    curve[out?0:2]=out?1/3:2/3;
    return {...segment,curve};
  });
  const slopes=usable.map(segment=>(segment.b-segment.a)/(segment.to.time-segment.from.time));
  return assignSlopes(usable,mode==='flat'?0:slopes.reduce((sum,slope)=>sum+slope,0)/slopes.length);
}

export function dragTangent(segments,side,timeDelta,valueDelta,mode){
  const changed=segments.map(segment=>{
    if(segment.side!==side)return segment;
    const {a,b,from,to}=segment,curve=[...segment.curve],out=side==='out',i=out?0:2;
    curve[i]=Math.max(.01,Math.min(.99,curve[i]+timeDelta/(to.time-from.time)));
    if(a!==b)curve[i+1]=clamp01(curve[i+1]+valueDelta/(b-a));
    return {...segment,curve,easing:'bezier'};
  });
  if(mode==='broken')return changed;
  return assignSlopes(changed,mode==='flat'?0:tangentSlope(changed.find(segment=>segment.side===side)));
}

function tangentCoords({side,from,to,a,b,curve},x,y){
  const dt=to.time-from.time,dv=b-a,out=side==='out',i=out?0:2;
  return {
    start:[x(from.time),y(a)],end:[x(to.time),y(b)],
    key:[x(out?from.time:to.time),y(out?a:b)],
    handle:[x(from.time+dt*curve[i]),y(a+dv*curve[i+1])],
    controls:[x(from.time+dt*curve[0]),y(a+dv*curve[1]),x(from.time+dt*curve[2]),y(a+dv*curve[3])]
  };
}
export function tangentMarkup(data,duration){
  if(!data?.segments.length)return '';
  const labels={in:'入切线',out:'出切线'};
  const coords=data.segments.map(segment=>[segment.side,tangentCoords(segment,time=>100*time/duration,data.y)]);
  const lines=coords.map(([side,{key,handle}])=>`<line data-tangent-line="${side}" x1="${key[0]}" y1="${key[1]}" x2="${handle[0]}" y2="${handle[1]}" vector-effect="non-scaling-stroke"/><path data-tangent-preview="${side}" vector-effect="non-scaling-stroke"/>`).join('');
  const handles=coords.map(([side,{handle}])=>`<button class="t-tangent" type="button" data-tangent="${side}" aria-label="${labels[side]}" title="${labels[side]} · 拖动或方向键调整 · Alt 只调此侧" style="left:${handle[0]}%;top:${handle[1]}%"></button>`).join('');
  return `<svg class="t-tangent-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>${handles}`;
}

export function paintTangents(lane,data,segments,duration){
  lane.classList.add('t-tangent-dragging');
  for(const segment of segments){
    const {side}=segment,{handle,start,end,controls}=tangentCoords(segment,time=>100*time/duration,data.y);
    const button=lane.querySelector(`[data-tangent="${side}"]`),line=lane.querySelector(`[data-tangent-line="${side}"]`);
    button.style.left=handle[0]+'%';button.style.top=handle[1]+'%';
    line.setAttribute('x2',handle[0]);line.setAttribute('y2',handle[1]);
    lane.querySelector(`[data-tangent-preview="${side}"]`).setAttribute('d',`M ${start.join(' ')} C ${controls.join(' ')} ${end.join(' ')}`);
  }
}

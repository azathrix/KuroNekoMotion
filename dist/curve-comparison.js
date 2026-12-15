import {keyedFields} from './engine.js';
import {getPropertyDescriptor} from './property-registry.js';
import {createPropertySampler} from './property-animation.js';

import {detailTracks} from './timeline-tracks.js';
import {fxKeyValue} from './fx-render.js';

const colors=['#ffad69','#64cfca','#be9afe','#e2cf72','#ef91b7','#87b6fa'];
const units={rotation:'°',x:'px',y:'px',opacity:'%',sx:'×',sy:'×'};
export const curveId=(id,field)=>JSON.stringify([id,field]);

export function curveOptions(doc,clip,labels,details=detailTracks(doc,clip)){
  const options=[];
  for(const node of doc.bones){
    const id=node.id,keys=clip.tracks[id]||[],fields=new Map();
    for(const key of keys)for(const name of keyedFields(key)){
      if(!fields.has(name))fields.set(name,[]);
      fields.get(name).push(key);
    }
    function add(field,label,unit,points,property=false){
      options.push({id:curveId(id,field),node,field,unit,keys:points,property,label:(node.name||id)+' · '+label});
    }
    for(const field of Object.keys(labels))if(fields.has(field)){
      add(field,labels[field],units[field],fields.get(field));
    }
    for(const [field,points] of Object.entries(clip.propertyTracks?.[id]||{})){
      const spec=getPropertyDescriptor(field,node);
      if(points.length&&spec)add(field,spec.label,spec.unit,points,true);
    }
    for(const row of details.groups.get(id)||[]){
      if(row.kind!=='fx'||!Number.isFinite(row.keys[0]?.value))continue;
      add(row.target,row.label,'',row.keys,true);
      options.at(-1).fx=row;
    }
  }
  return options;
}

// Comparable quantities share a vertical axis. Always label independent axes
// with their own units so a large translation cannot flatten a rotation.
export function comparisonScale(series){
  const bounds=new Map();
  for(const {points,unit} of series){
    const range=bounds.get(unit)||{lo:Infinity,hi:-Infinity};
    for(const {value} of points){
      range.lo=Math.min(range.lo,value);range.hi=Math.max(range.hi,value);
    }
    bounds.set(unit,range);
  }
  for(const [unit,range] of bounds){
    const {lo,hi}=range,mid=(lo+hi)/2;
    const half=(hi-lo)*.65||Math.max(.01,Math.abs(mid)*.15,unit==='px'||unit==='°'?1:0);
    range.low=mid-half;range.high=mid+half;
    range.y=value=>50-(value-mid)*50/half;
  }
  return bounds;
}

export function propertyPoints(clip,{node,field,keys,fx}){
  const sampler=fx?null:createPropertySampler(clip,node);
  const authored=new Set(keys.map(key=>key.time)),points=[];
  for(let i=0;i<=120;i++){
    const time=i*clip.duration/120;
    if(!authored.has(time))points.push({time,value:fx?fxKeyValue(keys,time):sampler.sample(field,time)});
  }
  for(const [i,key] of keys.entries()){
    const prev=keys[i-1]||(!fx&&clip.loop?keys.at(-1):null);
    if(prev?.easing==='step'&&key.time>0)points.push({time:key.time,value:prev.value,edge:-1});
    points.push({time:key.time,value:key.value});
  }
  return points.sort((a,b)=>a.time-b.time||(a.edge||0)-(b.edge||0));
}

const paths=new WeakMap();
function comparisonPath(points,duration,scale){
  const previous=paths.get(points);
  if(previous?.duration===duration&&previous.high===scale.high&&previous.low===scale.low)return previous.path;
  const path=points.map(p=>100*p.time/duration+','+scale.y(p.value)).join(' ');
  paths.set(points,{duration,high:scale.high,low:scale.low,path});
  return path;
}

export function compareMarkup({options,active,refs,clip,pointsFor,propertyPointsFor=c=>propertyPoints(clip,c),time,esc,readonly,tangents}){
  if(!active)return '<div class="t-empty">当前动作没有可对照的数值曲线</div>';
  const series=[active,...options.filter(c=>refs.has(c.id)&&c!==active)].map((c,i)=>({
    ...c,color:colors[i%colors.length],points:c.property?propertyPointsFor(c):pointsFor(c)
  }));
  const scales=comparisonScale(series);
  const factor=active.unit==='%'?100:1;
  const value=k=>k[active.property?'value':active.field],current=active.keys.find(k=>k.time===time);
  const locked=refs.has(active.id),disabled=readonly||locked||!current?'disabled':'';
  const x=t=>100*t/clip.duration,fmt=(v,u)=>+(v*(u==='%'?100:1)).toFixed(3)+u;
  const grid=series.map(({label,id,color,unit,points},i)=>{
    return `<polyline data-series="${esc(id)}" stroke="${color}" stroke-width="${i?1.5:2}" ${i||locked?'stroke-dasharray="5 3"':''} vector-effect="non-scaling-stroke" points="${comparisonPath(points,clip.duration,scales.get(unit))}"/>`;
  }).reverse().join('');
  const legend=series.map(({color,label,unit,id})=>{
    const {high,low}=scales.get(unit);
    return `<button type="button" data-compare-id="${esc(id)}" style="color:${color}" title="${esc(label)}"><span>${refs.has(id)?'◆ ':''}${esc(label)}</span>${fmt(low,unit)} … ${fmt(high,unit)}</button>`;
  }).join('');
  const dots=active.keys.map((k,i)=>`<button class="t-detail-key ${k===current?'picked':''}" data-compare-key="${i}" style="left:${x(k.time)}%;top:${scales.get(active.unit).y(value(k))}%" title="${k.time} s · ${fmt(value(k),active.unit)}" aria-label="${esc(active.label)} · ${k.time} s"></button>`).join('');
  return `<div class="t-row t-compare">
    <div class="t-comparison-controls">
      <div><select id="compareActive" aria-label="编辑曲线">${options.map(c=>`<option value="${esc(c.id)}" ${c===active?'selected':''}>${refs.has(c.id)?'◆ ':''}${esc(c.label)}</option>`).join('')}</select>
      <button id="compareLock" aria-pressed="${locked}" title="锁定后切换曲线即可叠看">${locked?'解锁':'锁定'}</button></div>
      <div><input id="compareValue" type="number" step="any" aria-label="所选键数值" placeholder="选择曲线键" value="${current?value(current)*factor:''}" ${disabled}>${esc(active.unit)}
      <button id="compareEase" ${disabled}>缓动…</button></div>
      <div class="t-scales">${legend}</div>
    </div>
    <div class="t-lane" data-scrub data-comparison-lane><svg viewBox="0 0 100 100" preserveAspectRatio="none" fill="none">${grid}</svg>${dots}${tangents?.(active,scales.get(active.unit).y)||''}<div class="t-line" style="left:${x(time)}%"></div></div>
  </div>`;
}

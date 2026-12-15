import {keyedFields} from './engine.js';
import {getPropertyDescriptor} from './property-registry.js';
import {createPropertySampler} from './property-animation.js';

import {detailTracks} from './timeline-tracks.js';
import {fxKeyValue} from './fx-render.js';

const colors=['#ffad69','#64cfca','#be9afe','#e2cf72','#ef91b7','#87b6fa'];
const units={rotation:'°',x:'px',y:'px',opacity:'%',sx:'×',sy:'×'};
export const curveId=(id,field)=>JSON.stringify([id,field]);
export const comparisonValue=(c,key)=>key[c.property?'value':c.field];
const transformBounds={sx:[.001,100],sy:[.001,100],opacity:[0,1]};
const comparisonBounds=c=>c.bounds??(c.property?undefined:transformBounds[c.field])??[-Infinity,Infinity];

export function shiftedComparisonValue(c,key,offset){
  const [min,max]=comparisonBounds(c);
  return Math.min(max,Math.max(min,comparisonValue(c,key)+offset));
}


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
      if(points.length&&spec){
        add(field,spec.label,spec.unit,points,true);
        options.at(-1).bounds=[spec.min,spec.max];
      }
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

export function comparisonSeries({options,active,refs,overlays,pointsFor,propertyPointsFor}){
  if(!active)return [];
  const visible=new Set([active.id,...refs,...overlays]);
  const colorsById=new Map(options.filter(c=>visible.has(c.id)).map((c,i)=>[c.id,colors[i%colors.length]]));
  return [active,...options.filter(c=>c!==active&&visible.has(c.id))].map(c=>({
    ...c,color:colorsById.get(c.id),points:c.property?propertyPointsFor(c):pointsFor(c)
  }));
}

export function comparisonOffsets(records,offset){
  // Every curve with the same axis moves by the same value. Constrain the
  // group once so a bounded opacity or property cannot compress its spacing.
  const byUnit=new Map();
  for(const {c,key} of records){
    const limit=byUnit.get(c.unit)??{min:-Infinity,max:Infinity};
    const authored=comparisonValue(c,key),[low,high]=comparisonBounds(c);
    if(Number.isFinite(low))limit.min=Math.max(limit.min,low-authored);
    if(Number.isFinite(high))limit.max=Math.min(limit.max,high-authored);
    byUnit.set(c.unit,limit);
  }
  return new Map([...byUnit].map(([unit,{min,max}])=>[unit,Math.min(max,Math.max(min,offset(unit)))]));
}

export function compareMarkup({options,active,refs,overlays=new Set(),clip,pointsFor,propertyPointsFor=c=>propertyPoints(clip,c),
  series=comparisonSeries({options,active,refs,overlays,pointsFor,propertyPointsFor}),scales=comparisonScale(series),
  time,esc,readonly,canWrite=()=>!readonly,isSelected=()=>false,selected=[],tangents}){
  if(!active)return '<div class="t-empty">当前动作没有可对照的数值曲线</div>';
  const factor=active.unit==='%'?100:1,current=active.keys.find(k=>k.time===time);
  const locked=refs.has(active.id),disabled=!canWrite(active)||!current?'disabled':'';
  const multiple=selected.length>1,shared=multiple&&selected.every(({c})=>c.unit===selected[0].c.unit);
  const unit=multiple?shared?selected[0].c.unit:'':active.unit;
  const x=t=>100*t/clip.duration,fmt=(v,u)=>+(v*(u==='%'?100:1)).toFixed(3)+u;
  const grid=series.map(({id,color,unit,points},i)=>{
    return `<polyline data-series="${esc(id)}" stroke="${color}" stroke-width="${i?1.5:2}" ${refs.has(id)?'stroke-dasharray="5 3"':''} vector-effect="non-scaling-stroke" points="${comparisonPath(points,clip.duration,scales.get(unit))}"/>`;
  }).reverse().join('');
  const legend=series.map(({color,label,unit,id})=>{
    const {high,low}=scales.get(unit);
    return `<button type="button" data-compare-id="${esc(id)}" style="color:${color}" title="${esc(label)}"><span>${refs.has(id)?'◆ ':''}${esc(label)}</span>${fmt(low,unit)} … ${fmt(high,unit)}</button>`;
  }).join('');
  const dots=series.slice().reverse().map(c=>{
    if(c.id!==active.id&&!canWrite(c))return '';
    return c.keys.map((key,i)=>{
      const value=comparisonValue(c,key),picked=isSelected(c,key);
      return `<button type="button" class="t-detail-key t-compare-key${picked?' picked':''}${key.time===time?' at-time':''}" data-compare-key="${i}" data-compare-curve="${esc(c.id)}" style="--curve-color:${c.color};left:${x(key.time)}%;top:${scales.get(c.unit).y(value)}%" aria-pressed="${picked}" title="${esc(c.label)} · ${key.time} s · ${fmt(value,c.unit)}" aria-label="${esc(c.label)} · ${key.time} s"></button>`;
    }).join('');
  }).join('');
  const inputLabel=multiple?'所选键数值偏移':'所选键数值';
  return `<div class="t-row t-compare">
    <div class="t-comparison-controls">
      <div><select id="compareActive" aria-label="编辑曲线">${options.map(c=>`<option value="${esc(c.id)}" ${c===active?'selected':''}>${refs.has(c.id)?'◆ ':overlays.has(c.id)?'＋ ':''}${esc(c.label)}</option>`).join('')}</select>
      <button id="compareOverlay" type="button" aria-pressed="${overlays.has(active.id)}" title="切换曲线时保持显示，可一起框选">叠看</button>
      <button id="compareLock" type="button" aria-pressed="${locked}" title="作为只读参考">${locked?'解锁':'锁定'}</button></div>
      <div><input id="compareValue" type="number" step="any" aria-label="${inputLabel}" placeholder="${multiple?shared?'数值偏移':'拖动调整':'选择曲线键'}" value="${!multiple&&current?comparisonValue(active,current)*factor:''}" ${multiple?shared?'':'disabled':disabled}>${esc(unit)}
      <button id="compareEase" type="button" ${multiple?'':disabled}>缓动…</button></div>
      <div class="t-scales">${legend}</div>
    </div>
    <div class="t-lane" data-scrub data-comparison-lane title="拖空白框选 · 拖选中键改时间或数值 · Ctrl / Shift 增减选择"><svg viewBox="0 0 100 100" preserveAspectRatio="none" fill="none">${grid}</svg>${dots}${tangents?.(active,scales.get(active.unit).y)||''}<div class="t-line" style="left:${x(time)}%"></div></div>
  </div>`;
}

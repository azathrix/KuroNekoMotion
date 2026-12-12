import {listNodeProperties,getPropertyDescriptor,readPropertyValue} from './property-registry.js';
import {getPropertyTrack,sampleProperty,createPropertySampler,upsertPropertyKey,removePropertyKey,movePropertyKey} from './property-animation.js';
import {assertEditableNode,isInstanceChild} from './scene-guards.js';
import {DEFAULT_CURVE,validCurve} from './easing.js';
import {icon} from './icons.js';

const EPS=1e-5;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const exact=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<EPS;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=value=>Number.isFinite(value)?String(+value.toFixed(4)):'';
const roundTime=value=>+value.toFixed(5);
const sameTarget=(a,b)=>a&&b&&a.project===b.project&&a.documentId===b.documentId&&a.revision===b.revision&&a.animationId===b.animationId&&a.selectedNodeId===b.selectedNodeId;
const staleMessage='文档、选中节点或动画已改变，请重新进行这次操作。';
const easingNames={linear:'线性',smooth:'平滑',step:'保持',bezier:'贝塞尔'};

/** The ruler is exclusively a playhead control; no data or range is authored. */
export function propertyTimeAt(clientX,rect,duration){
  if(!Number.isFinite(clientX)||!Number.isFinite(duration)||duration<=0)return 0;
  return roundTime(clamp((clientX-rect.left)/Math.max(1,rect.width),0,1)*duration);
}

export function propertyCurvePoints(project,animation,nodeId,propertyId,samples=96){
  const duration=animation.duration;
  const keys=[...getPropertyTrack(animation,nodeId,propertyId)].sort((a,b)=>a.time-b.time);
  const node=project.bones.find(item=>item.id===nodeId),sampler=createPropertySampler(animation,node);
  const points=Array.from({length:samples+1},(_,i)=>{const time=i*duration/samples;return {time,value:sampler.sample(propertyId,time),order:0};});
  for(let i=0;i<keys.length;i++){
    const key=keys[i];
    for(let j=points.length-1;j>=0;j--)if(exact(points[j].time,key.time))points.splice(j,1);
    if(i>0&&keys[i-1].easing==='step')points.push({time:key.time,value:keys[i-1].value,order:-1});
    points.push({time:key.time,value:key.value,order:0});
  }
  return points.sort((a,b)=>a.time-b.time||a.order-b.order).map(({time,value})=>({time,value}));
}

// At the authored end of a looping clip show its key, even though runtime
// sampling at exactly duration has already entered the next playback cycle.
export function propertyEditorValue(project,animation,nodeId,propertyId,time){
  const key=getPropertyTrack(animation,nodeId,propertyId).find(item=>exact(item.time,time));
  return key?key.value:sampleProperty(project,animation,nodeId,propertyId,time);
}

/** Shared, testable editing actions. The host owns all undo and persistence. */
export function createPropertyActions({getContext,commit,seek,refresh=()=>{},toast=()=>{},canEdit=()=>true}){
  let disposed=false;
  const capture=()=>({...getContext()});
  function inspect(context=capture()){
    const node=context.project?.bones?.find(n=>n.id===context.selectedNodeId);
    const animation=context.project?.animations?.find(a=>a.id===context.animationId);
    return {...context,node,animation,properties:node?listNodeProperties(node):[]};
  }
  function requireCurrent(context,write=true){
    if(disposed||!sameTarget(context,capture()))throw Error(staleMessage);
    const result=inspect(context);
    if(!result.node||!result.animation)throw Error('请先选择节点和动画。');
    if(write){
      if(!canEdit())throw Error('当前文档暂时不能编辑。');
      assertEditableNode(result.project,result.node);
      if(result.node.locked)throw Error('请先解锁这个节点。');
    }
    return result;
  }
  function checkedProperty(info,id,value){
    const descriptor=getPropertyDescriptor(id,info.node);
    if(!descriptor||!listNodeProperties(info.node).some(item=>item.id===id))throw Error('这个节点不支持所选属性。');
    if(!Number.isFinite(value)||value<descriptor.min||value>descriptor.max)throw Error(`${descriptor.label}应在 ${descriptor.min}–${descriptor.max} ${descriptor.unit||''}之间。`);
    return descriptor;
  }
  function checkedTime(info,time){
    if(!Number.isFinite(time)||time<0||time>info.animation.duration)throw Error(`时间应在 0–${fmt(info.animation.duration)} 秒之间。`);
    return roundTime(time);
  }
  function perform(context,label,fn){
    try{
      const info=requireCurrent(context);
      const ok=commit(label,project=>{
        // commit must be synchronous: all existing editor commands follow this contract.
        const node=assertEditableNode(project,info.node.id);
        if(!node||node.locked)throw Error('当前节点不能编辑。');
        const animation=project.animations.find(a=>a.id===info.animation.id);
        if(!animation)throw Error(staleMessage);
        return fn({...info,project,node,animation});
      });
      if(ok!==false)refresh();
      return ok!==false;
    }catch(error){toast(error.message,true);return false;}
  }
  function upsert(propertyId,value,context=capture()){
    return perform(context,'记录属性关键帧',info=>{
      checkedProperty(info,propertyId,value);const time=checkedTime(info,context.time);
      const old=getPropertyTrack(info.animation,info.node.id,propertyId).find(key=>exact(key.time,time));
      upsertPropertyKey(info.animation,info.node.id,propertyId,{...(old||{easing:'linear'}),time,value});
    });
  }
  function insert(propertyId,context=capture()){
    try{const info=requireCurrent(context);return upsert(propertyId,propertyEditorValue(info.project,info.animation,info.node.id,propertyId,context.time),context);}
    catch(error){toast(error.message,true);return false;}
  }
  function remove(propertyId,time,context=capture()){
    try{
      const info=requireCurrent(context);checkedTime(info,time);
      if(!getPropertyTrack(info.animation,info.node.id,propertyId).some(key=>exact(key.time,time)))return false;
    }catch(error){toast(error.message,true);return false;}
    return perform(context,'删除属性关键帧',info=>removePropertyKey(info.animation,info.node.id,propertyId,time));
  }
  function editKey(propertyId,fromTime,patch,context=capture()){
    return perform(context,'调整属性关键帧',info=>{
      const keys=getPropertyTrack(info.animation,info.node.id,propertyId),old=keys.find(key=>exact(key.time,fromTime));
      if(!old)throw Error('这个关键帧已不存在，请重新选择。');
      const time=checkedTime(info,patch.time??old.time),value=patch.value??old.value;
      checkedProperty(info,propertyId,value);
      if(!exact(time,old.time)&&keys.some(key=>exact(key.time,time)))throw Error('这个时间已有关键帧，请选择其他时间。');
      const easing=patch.easing??old.easing??'linear';
      if(!Object.hasOwn(easingNames,easing))throw Error('请选择有效的插值方式。');
      const curve=patch.curve??old.curve??[...DEFAULT_CURVE];
      if(easing==='bezier'&&!validCurve(curve))throw Error('贝塞尔控制点应在 0–1 之间。');
      if(!exact(time,old.time))movePropertyKey(info.animation,info.node.id,propertyId,old.time,time);
      const next={...old,time,value,easing};
      if(easing==='bezier')next.curve=[...curve];else delete next.curve;
      upsertPropertyKey(info.animation,info.node.id,propertyId,next);
    });
  }
  function seekTo(time,context=capture()){
    try{
      const info=requireCurrent(context,false),next=checkedTime(info,clamp(time,0,info.animation.duration));
      seek(next);return true;
    }catch(error){toast(error.message,true);return false;}
  }
  function neighbor(propertyId,direction,context=capture()){
    const info=inspect(context);if(!info.node||!info.animation)return null;
    const keys=[...getPropertyTrack(info.animation,info.node.id,propertyId)].sort((a,b)=>a.time-b.time);
    return direction<0?keys.filter(k=>k.time<context.time-EPS).at(-1)||null:keys.find(k=>k.time>context.time+EPS)||null;
  }
  return {capture,inspect,upsert,insert,remove,editKey,seekTo,neighbor,isCurrent:context=>!disposed&&sameTarget(context,capture()),dispose(){disposed=true;}};
}

/** Dockable property animation editor. Local state is selection only. */
export function createPropertyDesk({host,getContext,commit,seek,toast=()=>{},refresh=()=>{},canEdit=()=>true}){
  if(!host)throw Error('属性动画面板缺少宿主容器。');
  const doc=host.ownerDocument||document;
  let disposed=false,propertyId=null,selectedTime=null,structure='',graphSignature='',scrub=null;
  const focusedContexts=new WeakMap();
  const actions=createPropertyActions({getContext,commit,seek,toast,refresh:()=>{refresh();render();},canEdit});
  host.classList.add('property-desk');host.setAttribute('aria-label','属性动画');
  const q=selector=>host.querySelector(selector),all=selector=>host.querySelectorAll(selector);
  function current(){return actions.inspect();}
  function selectedKey(info=current()){return info.node&&info.animation?getPropertyTrack(info.animation,info.node.id,propertyId).find(key=>exact(key.time,selectedTime))||null:null;}
  function readonly(info){return !canEdit()||info.node?.locked||isInstanceChild(info.node);}
  function selectProperty(id,time=null){
    if(disposed)return false;
    const info=current();if(!info.properties.some(p=>p.id===id))return false;
    propertyId=id;selectedTime=time;graphSignature='';render();return true;
  }
  const keyButton=(action,title,ic)=>`<button type="button" class="pa-icon" data-pa-action="${action}" title="${title}" aria-label="${title}">${icon(ic,14)}</button>`;
  function build(info){
    if(!info.node||!info.animation||!info.properties.length){
      host.innerHTML='<div class="pa-empty">'+icon('curve',26)+'<strong>选择可动画的属性</strong><p>选择一个粒子发射器或拖尾节点，在这里为参数制作关键帧。</p><span>骨骼和节点变换仍可在动画面板编辑。</span></div>';return;
    }
    const groups=[...new Set(info.properties.map(p=>p.group||'属性'))];
    host.innerHTML=`<div class="pa-context"><div><strong data-pa-node></strong><span data-pa-animation></span></div><label class="pa-clock"><input type="number" data-pa-time aria-label="属性动画当前时间" min="0" step="0.01"><span>s</span></label></div>
      <p class="pa-readonly" data-pa-readonly hidden></p><div class="pa-fields" role="list" aria-label="可动画属性">${groups.map(group=>`<div class="pa-group-label">${esc(group)}</div>${info.properties.filter(p=>(p.group||'属性')===group).map(p=>`<div class="pa-property" data-pa-property="${esc(p.id)}" role="listitem"><button type="button" class="pa-property-name" data-pa-select="${esc(p.id)}" title="查看${esc(p.label)}曲线">${esc(p.label)}<small data-pa-base="${esc(p.id)}"></small></button><label class="pa-value"><input type="number" data-pa-value="${esc(p.id)}" aria-label="${esc(p.label)}当前帧数值" title="修改后在当前时间写入关键帧" min="${p.min}" max="${p.max}" step="${p.step??.01}"><span>${esc(p.unit||'')}</span></label><button type="button" class="pa-key-button" data-pa-key="${esc(p.id)}" aria-label="${esc(p.label)}添加关键帧" title="在播放头添加关键帧">◇</button></div>`).join('')}`).join('')}</div>
      <div class="pa-curve-heading"><strong data-pa-property-title></strong><span data-pa-key-count></span><div>${keyButton('previous','上一个属性关键帧','skip-back')}${keyButton('next','下一个属性关键帧','skip-forward')}${keyButton('insert','在播放头添加属性关键帧','plus')}</div></div>
      <div class="pa-plot-wrap"><div class="pa-ruler" role="slider" tabindex="0" aria-label="属性动画播放头" aria-valuemin="0" data-pa-ruler><div class="pa-ruler-ticks" data-pa-ticks></div><i class="pa-playhead" data-pa-ruler-head></i></div><div class="pa-plot" data-pa-plot><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="pa-grid" d="M25 0V100 M50 0V100 M75 0V100 M0 25H100 M0 50H100 M0 75H100"/><polyline class="pa-curve" data-pa-curve/></svg><span class="pa-axis-max" data-pa-max></span><span class="pa-axis-min" data-pa-min></span><div class="pa-key-points" data-pa-points></div><i class="pa-playhead" data-pa-plot-head></i></div></div>
      <div class="pa-key-editor" data-pa-editor><p class="pa-no-key" data-pa-no-key>点击曲线上的菱形选择关键帧。拖动上方标尺预览动画。</p><fieldset data-pa-key-fields hidden><legend>选中关键帧</legend><div class="pa-key-inputs"><label>时间 <span class="pa-input-unit"><input type="number" data-pa-edit="time" aria-label="属性关键帧时间" min="0" step="0.01"><span>s</span></span></label><label>数值<input type="number" data-pa-edit="value" aria-label="属性关键帧数值"></label><label>插值<select data-pa-edit="easing" aria-label="属性关键帧插值">${Object.entries(easingNames).map(([id,label])=>`<option value="${id}">${label}</option>`).join('')}</select></label><button type="button" class="pa-remove-key" data-pa-action="delete">${icon('trash',14)}删除</button></div><div class="pa-bezier" data-pa-bezier hidden>${['X1','Y1','X2','Y2'].map((label,i)=>`<label>${label}<input type="number" data-pa-control="${i}" aria-label="属性曲线${label}" min="0" max="1" step="0.01"></label>`).join('')}</div></fieldset></div>
      <p class="pa-footnote" data-pa-note></p>`;
    q('[data-pa-time]').onchange=event=>{const ctx=focusedContexts.get(event.target)||actions.capture();actions.seekTo(event.target.valueAsNumber,ctx);selectedTime=null;render();};
    all('[data-pa-select]').forEach(button=>button.onclick=()=>selectProperty(button.dataset.paSelect));
    all('[data-pa-value]').forEach(input=>{
      input.onchange=()=>{const ctx=focusedContexts.get(input)||actions.capture(),id=input.dataset.paValue;if(actions.upsert(id,input.valueAsNumber,ctx)){propertyId=id;selectedTime=ctx.time;}focusedContexts.delete(input);graphSignature='';render();};
    });
    all('[data-pa-key]').forEach(button=>button.onclick=()=>{
      const ctx=actions.capture(),info=actions.inspect(ctx),id=button.dataset.paKey,key=getPropertyTrack(info.animation,info.node.id,id).find(k=>exact(k.time,ctx.time));
      const ok=key?actions.remove(id,key.time,ctx):actions.insert(id,ctx);
      if(ok){propertyId=id;selectedTime=key?null:ctx.time;graphSignature='';render();}
    });
    all('[data-pa-action]').forEach(button=>button.onclick=()=>{
      const action=button.dataset.paAction,ctx=actions.capture();
      if(action==='previous'||action==='next'){const key=actions.neighbor(propertyId,action==='previous'?-1:1,ctx);if(key&&actions.seekTo(key.time,ctx)){selectedTime=key.time;render();}}
      else if(action==='insert'){if(actions.insert(propertyId,ctx)){selectedTime=ctx.time;graphSignature='';render();}}
      else if(action==='delete'&&selectedKey()){if(actions.remove(propertyId,selectedTime,ctx)){selectedTime=null;graphSignature='';render();}}
    });
    all('[data-pa-edit]').forEach(input=>input.onchange=()=>{
      const ctx=focusedContexts.get(input)||actions.capture(),key=selectedKey(actions.inspect(ctx));
      if(!key){render();return;}
      const name=input.dataset.paEdit,value=name==='easing'?input.value:input.valueAsNumber;
      if(actions.editKey(propertyId,key.time,{[name]:value},ctx)&&name==='time')selectedTime=value;
      focusedContexts.delete(input);graphSignature='';render();
    });
    all('[data-pa-control]').forEach(input=>input.onchange=()=>{
      const ctx=focusedContexts.get(input)||actions.capture(),key=selectedKey(actions.inspect(ctx));
      if(!key)return;
      const curve=[...(key.curve||DEFAULT_CURVE)];curve[Number(input.dataset.paControl)]=input.valueAsNumber;
      actions.editKey(propertyId,key.time,{easing:'bezier',curve},ctx);focusedContexts.delete(input);graphSignature='';render();
    });
    const ruler=q('[data-pa-ruler]');
    ruler.onpointerdown=event=>{
      if(event.button!==0)return;event.preventDefault();event.stopPropagation();
      const ctx=actions.capture(),info=actions.inspect(ctx);scrub={ctx,pointerId:event.pointerId,rect:ruler.getBoundingClientRect(),duration:info.animation.duration};
      ruler.focus();ruler.setPointerCapture?.(event.pointerId);selectedTime=null;
      actions.seekTo(propertyTimeAt(event.clientX,scrub.rect,scrub.duration),ctx);tick();
    };
    ruler.onpointermove=event=>{if(!scrub||scrub.pointerId!==event.pointerId)return;event.preventDefault();if(!actions.seekTo(propertyTimeAt(event.clientX,scrub.rect,scrub.duration),scrub.ctx))scrub=null;tick();};
    ruler.onpointerup=event=>{if(scrub?.pointerId===event.pointerId){ruler.releasePointerCapture?.(event.pointerId);scrub=null;}};
    ruler.onpointercancel=()=>{scrub=null;};
    ruler.onlostpointercapture=()=>{scrub=null;};
    ruler.onkeydown=event=>{
      const ctx=actions.capture(),duration=actions.inspect(ctx).animation.duration,delta=(event.shiftKey?10:1)/24;
      const time={ArrowLeft:ctx.time-delta,ArrowRight:ctx.time+delta,Home:0,End:duration}[event.key];
      if(time===undefined)return;event.preventDefault();event.stopPropagation();selectedTime=null;actions.seekTo(clamp(time,0,duration),ctx);render();
    };
    q('[data-pa-points]').onclick=event=>{
      const button=event.target.closest('[data-pa-key-time]');if(!button)return;
      const time=Number(button.dataset.paKeyTime);if(actions.seekTo(time)){selectedTime=time;render();}
    };
    q('[data-pa-points]').onkeydown=event=>{
      if(!['Delete','Backspace'].includes(event.key)||!event.target.closest('[data-pa-key-time]'))return;
      event.preventDefault();event.stopPropagation();const time=Number(event.target.closest('[data-pa-key-time]').dataset.paKeyTime);
      if(actions.remove(propertyId,time)){selectedTime=null;graphSignature='';render();}
    };
  }
  function updateInput(input,value){if(input&&doc.activeElement!==input)input.value=fmt(value);}
  function tick(){
    if(disposed)return;
    const info=current();if(!info.node||!info.animation||!info.properties.length||!q('[data-pa-time]'))return;
    const time=clamp(info.time,0,info.animation.duration),percent=info.animation.duration?100*time/info.animation.duration:0;
    updateInput(q('[data-pa-time]'),time);
    const ruler=q('[data-pa-ruler]');ruler.setAttribute('aria-valuenow',fmt(time));ruler.setAttribute('aria-valuemax',fmt(info.animation.duration));ruler.setAttribute('aria-valuetext',`${fmt(time)} 秒`);
    for(const el of all('[data-pa-ruler-head],[data-pa-plot-head]'))el.style.left=percent+'%';
    const sampler=createPropertySampler(info.animation,info.node);
    for(const property of info.properties){
      const input=q(`[data-pa-value="${property.id}"]`),button=q(`[data-pa-key="${property.id}"]`);
      const keys=getPropertyTrack(info.animation,info.node.id,property.id),key=keys.find(key=>exact(key.time,time)),exists=!!key;
      updateInput(input,key?key.value:sampler.sample(property.id,time));
      button.textContent=exists?'◆':'◇';button.classList.toggle('has-key',exists);button.classList.toggle('is-animated',!!keys.length);
      button.title=exists?'删除当前关键帧':'在播放头添加关键帧';button.setAttribute('aria-label',property.label+(exists?'删除当前关键帧':'添加关键帧'));button.setAttribute('aria-pressed',String(exists));
    }
    for(const [id,direction] of [['previous',-1],['next',1]])q(`[data-pa-action="${id}"]`).disabled=!actions.neighbor(propertyId,direction,info);
  }
  function render(){
    if(disposed)return;
    const info=current(),key=[info.documentId,info.selectedNodeId,info.animationId,info.properties.map(p=>p.id).join(',')].join('|');
    if(key!==structure){structure=key;propertyId=info.properties.some(p=>p.id===propertyId)?propertyId:info.properties[0]?.id||null;selectedTime=null;graphSignature='';scrub=null;build(info);}
    if(!info.node||!info.animation||!info.properties.length)return;
    const descriptor=info.properties.find(p=>p.id===propertyId)||info.properties[0];propertyId=descriptor.id;
    q('[data-pa-node]').textContent=info.node.name||info.node.id;
    q('[data-pa-animation]').textContent=(info.animation.name||info.animation.id)+' · '+fmt(info.animation.duration)+' s';
    q('[data-pa-time]').max=String(info.animation.duration);
    const locked=readonly(info),notice=q('[data-pa-readonly]');notice.hidden=!locked;
    notice.textContent=isInstanceChild(info.node)?'引用实例只读，请打开源预设编辑。':info.node.locked?'节点已锁定，仍可拖动标尺预览。':'当前文档暂时只读，可继续预览。';
    for(const p of info.properties){
      const row=q(`[data-pa-property="${p.id}"]`);row.classList.toggle('selected',p.id===propertyId);q(`[data-pa-select="${p.id}"]`).setAttribute('aria-pressed',String(p.id===propertyId));
      q(`[data-pa-base="${p.id}"]`).textContent='基础 '+fmt(readPropertyValue(info.node,p.id));
      q(`[data-pa-value="${p.id}"]`).disabled=locked;q(`[data-pa-key="${p.id}"]`).disabled=locked;
    }
    const keys=getPropertyTrack(info.animation,info.node.id,propertyId);
    q('[data-pa-property-title]').textContent=descriptor.label+(descriptor.unit?' · '+descriptor.unit:'');q('[data-pa-key-count]').textContent=keys.length+' 帧';q('[data-pa-action="insert"]').disabled=locked;
    const scopeNote=descriptor.scope==='current'?'不透明度在当前时间影响整个特效。':descriptor.scope==='rate'?'发射量随曲线累计，已有粒子继续按寿命运动。':info.node.kind==='trail'?'参数在历史轨迹点取值，可拖动标尺检查变化。':'参数在粒子出生时取值，已有粒子保留出生参数。';
    q('[data-pa-note]').textContent=scopeNote+' 数值修改写入当前动画，◆ 表示当前时间已有关键帧。';
    const graphKey=[info.documentId,info.revision,info.selectedNodeId,info.animationId,propertyId,info.animation.duration].join('|');
    if(graphSignature!==graphKey){
      graphSignature=graphKey;
      q('[data-pa-ticks]').innerHTML=Array.from({length:5},(_,i)=>`<span style="left:${i*25}%">${fmt(info.animation.duration*i/4)}</span>`).join('');
      const points=propertyCurvePoints(info.project,info.animation,info.node.id,propertyId),values=points.map(p=>p.value),min=Math.min(...values),max=Math.max(...values),span=Math.max((max-min)*1.2,(descriptor.step??.01)*4,Math.abs(max)*.1,.01),mid=(min+max)/2,low=mid-span/2,high=mid+span/2;
      const y=value=>100-(value-low)/span*100;
      q('[data-pa-curve]').setAttribute('points',points.map(p=>`${100*p.time/info.animation.duration},${y(p.value)}`).join(' '));q('[data-pa-max]').textContent=fmt(high);q('[data-pa-min]').textContent=fmt(low);
      q('[data-pa-points]').innerHTML=keys.map(k=>`<button type="button" class="pa-curve-key" data-pa-key-time="${k.time}" style="left:${100*k.time/info.animation.duration}%;top:${y(k.value)}%" aria-label="${esc(descriptor.label)} ${fmt(k.time)} 秒，${fmt(k.value)}" title="${fmt(k.time)} s · ${fmt(k.value)}">◆</button>`).join('');
    }
    for(const button of all('[data-pa-key-time]')){const selected=exact(Number(button.dataset.paKeyTime),selectedTime);button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected));}
    const selected=selectedKey(info),fields=q('[data-pa-key-fields]');fields.hidden=!selected;fields.disabled=locked;q('[data-pa-no-key]').hidden=!!selected;
    if(selected){
      updateInput(q('[data-pa-edit="time"]'),selected.time);q('[data-pa-edit="time"]').max=String(info.animation.duration);
      const input=q('[data-pa-edit="value"]');updateInput(input,selected.value);input.min=String(descriptor.min);input.max=String(descriptor.max);input.step=String(descriptor.step??.01);
      const select=q('[data-pa-edit="easing"]');if(doc.activeElement!==select)select.value=selected.easing||'linear';
      q('[data-pa-bezier]').hidden=selected.easing!=='bezier';for(let i=0;i<4;i++)updateInput(q(`[data-pa-control="${i}"]`),(selected.curve||DEFAULT_CURVE)[i]);
    }
    tick();
  }
  function focusin(event){
    if(!event.target.matches('input,select'))return;
    // Numeric editing holds one visible playhead position; playback must not
    // silently move the write target while the user is entering a value.
    const context=actions.capture();actions.seekTo(context.time,context);
    focusedContexts.set(event.target,actions.capture());
  }
  function focusout(event){focusedContexts.delete(event.target);}
  host.addEventListener('focusin',focusin);host.addEventListener('focusout',focusout);
  render();
  return {render,tick,focusProperty(id){if(selectProperty(id)){q(`[data-pa-value="${id}"]`)?.focus();return true;}return false;},dispose(){if(disposed)return;disposed=true;scrub=null;actions.dispose();host.removeEventListener('focusin',focusin);host.removeEventListener('focusout',focusout);host.replaceChildren();host.classList.remove('property-desk');}};
}

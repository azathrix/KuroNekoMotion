/**
 * Label dragging for number fields. No input/change events are synthesized.
 * The host owns preview, undo and persistence; callbacks are synchronous.
 *
 * begin(event) captures and returns an opaque context (false rejects). An
 * optional context.overrideStartValue rebases a previewed display onto its
 * authored value, without changing the input or host state on pointerdown.
 * preview(event) applies a temporary value; false cancels the gesture.
 * commit(event) writes one undoable command on release; false rolls back.
 * cancel(event) restores the captured host state, if event.current is true.
 * isCurrent(event) guards document, selection, animation and revision identity.
 *
 * Each event has {input,label,id,descriptor,context,startValue,value,
 * previousValue,displayValue,delta,pointerEvent,reason,current,dragging,
 * firstPreview}. A click ends with
 * cancel(reason: 'click'), an unchanged drag with cancel(reason: 'unchanged').
 * resolve(target,pointerEvent) may return {input,label,step,min,max,
 * pixelsPerStep,fineScale}; return undefined to use the standard resolver,
 * or false to opt a particular label out. Step is the minimum increment;
 * Shift slows movement without introducing invalid fractional integer values.
 */

const numeric=value=>value!==''&&value!=null&&Number.isFinite(Number(value))?Number(value):null;
const positive=(value,fallback)=>numeric(value)>0?Number(value):fallback;
const bounded=(value,min,max)=>Math.max(min,Math.min(max,value));
const isElement=node=>node?.nodeType===1;
const attribute=(element,name)=>element?.getAttribute?.(name);
const within=(root,element)=>!!element&&(root===element||root.contains?.(element));
const round=value=>Number.isFinite(value)?Number(value.toPrecision(13)):value;
const same=(a,b)=>a===b||Math.abs(a-b)<=Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b))*8;

/** Standard inspector/FX labels, or an explicit data-number-label/for hook. */
export function resolveNumericLabel(target,root){
  const element=isElement(target)?target:target?.parentElement;
  if(!element||element.closest?.('input,select,textarea,button,a,[contenteditable="true"]'))return null;
  const explicit=element.closest?.('[data-number-label],[data-number-for]');
  let label=explicit,input;
  if(label){
    const id=attribute(label,'data-number-for');
    input=id?label.ownerDocument?.getElementById?.(id):label.closest?.('label')?.querySelector?.('input[type="number"]');
    if(!input)input=label.parentElement?.querySelector?.('input[type="number"]');
  }else{
    const field=element.closest?.('label.field');
    if(!field)return null;
    label=element;
    while(label?.parentElement&&label.parentElement!==field)label=label.parentElement;
    if(label?.tagName!=='SPAN'||label.parentElement!==field)return null;
    input=field.querySelector?.('input[type="number"]');
  }
  return within(root,label)&&within(root,input)?{input,label}:null;
}

// Keep the focused editor native for caret placement, selection and typing.
// In compact tools a number may have no separate label at all.
export function resolveNumericField(target,root){
  if(target?.matches?.('input[type="number"]')&&within(root,target)){
    if(target.ownerDocument.activeElement===target)return null;
    return {input:target,label:target};
  }
  const named=resolveNumericLabel(target,root);
  if(named)return named;
  if(target?.closest?.('input,select,textarea,button,a,[contenteditable="true"]'))return null;
  const label=target?.closest?.('label');
  if(!label||!within(root,label))return null;
  const inputs=label.querySelectorAll('input[type="number"]');
  return inputs.length===1?{label,input:inputs[0]}:null;
}

export function createNumericScrubber({root,resolve,begin=()=>undefined,preview=()=>{},commit=()=>{},cancel:cancelHost=()=>{},isCurrent=()=>true,threshold=3,pixelsPerStep=4,fineScale=.1,onError=()=>{}}={}){
  if(!root?.addEventListener)throw new TypeError('Numeric scrubber requires a DOM root.');
  const document=root.ownerDocument||root,window=document.defaultView;
  const markerBefore=attribute(root,'data-numeric-scrub-root');
  root.setAttribute?.('data-numeric-scrub-root','');
  let session=null,disposed=false,suppressClick=null;
  const dragThreshold=positive(threshold,3);

  function eventFor(s,pointerEvent,reason,extra={}){
    return {input:s.input,label:s.label,id:s.input.id||'',descriptor:s.descriptor,
      context:s.context,startValue:s.startValue,value:s.value,previousValue:s.previousValue,displayValue:s.displayValue,
      delta:round(s.value-s.startValue),pointerEvent,reason,current:true,dragging:s.dragging,firstPreview:false,...extra};
  }
  function report(error,event){try{onError(error,event);}catch{/* Error reporting must not strand pointer capture. */}}
  function current(s,event){
    try{return isCurrent(eventFor(s,event,'validate'))!==false;}catch(error){report(error,eventFor(s,event,'error'));return false;}
  }
  function enabled(input){
    return input?.type==='number'&&!input.disabled&&!input.readOnly&&!input.matches?.(':disabled')&&!input.closest?.('[inert]');
  }
  function stop(s){
    if(session===s)session=null;
    document.removeEventListener('pointermove',onMove,true);
    document.removeEventListener('pointerup',onUp,true);
    document.removeEventListener('pointercancel',onPointerCancel,true);
    document.removeEventListener('lostpointercapture',onLostCapture,true);
    document.removeEventListener('keydown',onKey,true);
    window?.removeEventListener('blur',onBlur);
    s.label.classList?.remove('numeric-scrubbing');
    s.input.classList?.remove('numeric-scrubbing');
    document.documentElement?.classList?.remove('numeric-scrub-active');
    try{if(s.label.hasPointerCapture?.(s.pointerId))s.label.releasePointerCapture(s.pointerId);}catch{/* The label may have been replaced. */}
  }
  function rollback(s,reason,event,currentValue=current(s,event)){
    stop(s);
    if(currentValue)s.input.value=s.originalText;
    const detail=eventFor(s,event,reason,{current:currentValue});
    try{cancelHost(detail);}catch(error){report(error,detail);}
    return true;
  }
  function cancel(reason='cancel'){
    return session?rollback(session,reason,null):false;
  }
  function keep(s,event){
    if(session!==s)return false;
    if(!current(s,event)){rollback(s,'stale',event,false);return false;}
    if(!enabled(s.input)){rollback(s,'disabled',event);return false;}
    if(!within(root,s.input)||!within(root,s.label)){rollback(s,'detached',event);return false;}
    return true;
  }
  function descriptorFor(resolved){
    const {input,label}=resolved;
    const read=(key,attr)=>resolved[key]??attribute(label,'data-number-'+attr)??attribute(input,attr);
    const min=numeric(read('min','min'))??-Infinity,max=numeric(read('max','max'))??Infinity;
    if(min>max)return null;
    return {...resolved,step:positive(read('step','step'),1),min,max,
      pixelsPerStep:positive(resolved.pixelsPerStep??attribute(label,'data-number-pixels'),positive(pixelsPerStep,4)),
      fineScale:positive(resolved.fineScale??attribute(label,'data-number-fine'),positive(fineScale,.1))};
  }
  function onDown(event){
    suppressClick=null;
    if(disposed||event.defaultPrevented||event.button!==0||event.isPrimary===false||event.ctrlKey||event.metaKey||event.altKey)return;
    let resolved;
    try{resolved=resolve?.(event.target,event);if(resolved===undefined)resolved=resolveNumericLabel(event.target,root);}catch(error){report(error,null);return;}
    if(!resolved||!within(root,resolved.label)||!within(root,resolved.input)||!enabled(resolved.input))return;
    const descriptor=descriptorFor(resolved),startValue=numeric(resolved.input.value);
    if(!descriptor||startValue===null)return;
    cancel('superseded');
    const s={...resolved,descriptor,startValue,value:startValue,previousValue:startValue,displayValue:startValue,originalText:resolved.input.value,
      pointerId:event.pointerId,startX:event.clientX,lastX:event.clientX,rawValue:startValue,dragging:false,previewCount:0,context:undefined};
    try{s.context=begin(eventFor(s,event,'begin'));}catch(error){report(error,eventFor(s,event,'error'));return;}
    if(s.context===false)return;
    if(Number.isFinite(s.context?.overrideStartValue))s.startValue=s.value=s.previousValue=s.rawValue=s.context.overrideStartValue;
    session=s;
    if(!keep(s,event))return;
    event.preventDefault();
    document.addEventListener('pointermove',onMove,true);
    document.addEventListener('pointerup',onUp,true);
    document.addEventListener('pointercancel',onPointerCancel,true);
    document.addEventListener('lostpointercapture',onLostCapture,true);
    document.addEventListener('keydown',onKey,true);
    window?.addEventListener('blur',onBlur);
    try{s.label.setPointerCapture?.(s.pointerId);}catch{/* Document listeners still cover a non-capturing label. */}
  }
  function update(s,event){
    if(!keep(s,event))return false;
    const dx=event.clientX-s.lastX;
    if(!s.dragging){
      if(Math.abs(event.clientX-s.startX)<dragThreshold)return true;
      s.dragging=true;
      s.label.classList?.add('numeric-scrubbing');s.input.classList?.add('numeric-scrubbing');
      document.documentElement?.classList?.add('numeric-scrub-active');
    }
    event.preventDefault();
    const d=s.descriptor,scale=event.shiftKey?d.fineScale:1;
    // Accumulate deltas, so changing Shift mid-drag never jumps the current value.
    // Clamp the accumulator as well: moving back from a limit responds immediately.
    s.rawValue=bounded(s.rawValue+dx*d.step/d.pixelsPerStep*scale,d.min,d.max);s.lastX=event.clientX;
    const candidate=round(bounded(s.startValue+Math.round((s.rawValue-s.startValue)/d.step)*d.step,d.min,d.max));
    if(same(candidate,s.value))return true;
    s.previousValue=s.value;s.value=candidate;s.input.value=String(candidate);
    const detail=eventFor(s,event,'preview',{firstPreview:s.previewCount++===0});
    try{if(preview(detail)===false&&session===s){rollback(s,'rejected',event);return false;}}
    catch(error){report(error,detail);if(session===s)rollback(s,'error',event);return false;}
    return session===s;
  }
  function onMove(event){
    const s=session;if(!s||event.pointerId!==s.pointerId)return;
    if(event.buttons===0){rollback(s,'lost-buttons',event);return;}
    update(s,event);
  }
  function onUp(event){
    const s=session;if(!s||event.pointerId!==s.pointerId||!keep(s,event))return;
    if(!update(s,event))return;
    event.preventDefault();
    suppressClick={label:s.label,input:s.input};
    if(!s.dragging){
      rollback(s,'click',event);
      // A host render may have replaced this input; never steal another panel's focus.
      if(within(root,s.input)&&enabled(s.input))s.input.focus?.({preventScroll:true});
      return;
    }
    if(same(s.value,s.startValue)){rollback(s,'unchanged',event);return;}
    stop(s);
    const detail=eventFor(s,event,'commit');
    try{if(commit(detail)===false)rollback(s,'rejected',event);}
    catch(error){report(error,detail);rollback(s,'error',event);}
  }
  function onClick(event){
    const blocked=suppressClick;suppressClick=null;
    if(blocked&&(within(blocked.label,event.target)||event.target===blocked.input)){
      event.preventDefault();event.stopImmediatePropagation?.();
    }
  }
  function onPointerCancel(event){if(session&&event.pointerId===session.pointerId)rollback(session,'pointercancel',event);}
  function onLostCapture(event){if(session&&event.pointerId===session.pointerId)rollback(session,'capture-lost',event);}
  function onBlur(event){if(session)rollback(session,'blur',event);}
  function onKey(event){
    if(event.key==='Escape'&&session){event.preventDefault();event.stopPropagation();rollback(session,'escape',event);}
  }
  function dispose(){
    if(disposed)return;disposed=true;cancel('dispose');suppressClick=null;
    root.removeEventListener('pointerdown',onDown);
    root.removeEventListener('click',onClick,true);
    if(markerBefore===null||markerBefore===undefined)root.removeAttribute?.('data-numeric-scrub-root');
    else root.setAttribute?.('data-numeric-scrub-root',markerBefore);
  }
  root.addEventListener('pointerdown',onDown);
  root.addEventListener('click',onClick,true);
  return {cancel,dispose,get active(){return !!session;},get dragging(){return !!session?.dragging;}};
}

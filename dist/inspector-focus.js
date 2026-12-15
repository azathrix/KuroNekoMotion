// Keep focus through the inspector's synchronous DOM replacement. This helper
// never commits a value, dispatches change events, seeks time or edits a preset.
const fields='input,select,textarea';
const controls='input,select,textarea,button,a[href],summary,[tabindex]';
function describe(element,root){
  return element?.id&&root.contains(element)?{id:element.id}:null;
}
function resolve(description,root){
  return description?[...root.querySelectorAll('[id]')].find(node=>node.id===description.id)||null:null;
}
function available(element,root,view){
  if(!element||!root.contains(element)||element.disabled||element.tabIndex<0||
    element.matches('input[type="hidden"]')||element.closest('[hidden],[inert],fieldset[disabled]'))return false;
  if(typeof element.getClientRects==='function'&&!element.getClientRects().length)return false;
  const style=view.getComputedStyle?.(element);
  return style?.visibility!=='hidden'&&style?.visibility!=='collapse';
}
function tabSequence(root,view){
  return [...root.querySelectorAll(controls)].filter(node=>available(node,root,view))
    .map((node,index)=>({node,index,order:node.tabIndex>0?node.tabIndex:Infinity}))
    .sort((a,b)=>a.order-b.order||a.index-b.index).map(item=>item.node);
}
function selection(element){
  try{
    return typeof element.selectionStart==='number'?{start:element.selectionStart,end:element.selectionEnd,direction:element.selectionDirection}:null;
  }catch(_){return null;}
}

/**
 * getContext() returns a stable primitive for project + selection + inspector
 * mode + action. Do not include revision or input values: a commit changes them.
 * isBlocked() should report an open modal or another state that owns keyboard
 * focus. Wrap the existing synchronous renderRight body in preserve(render).
 */
export function createInspectorFocus({root,getContext,isBlocked=()=>false}={}){
  if(!root?.ownerDocument||typeof getContext!=='function')throw new TypeError('Inspector focus requires a DOM root and a stable getContext callback.');
  const document=root.ownerDocument,view=document.defaultView||globalThis;
  let destroyed=false,restoring=false,suppressed=false,epoch=0,renderId=0,tabIntent=null,pending=null;
  let renderedContext=getContext();
  const scrollPositions=new Map();
  const scrollSelector='.inspector-properties-scroll';
  const scrollArea=()=>[...root.querySelectorAll(scrollSelector)][0]||root;
  const focusState=(element,context)=>({element,context,committedValue:element.value,dirty:false});
  let focused=root.contains(document.activeElement)&&document.activeElement.matches(fields)?focusState(document.activeElement,renderedContext):null;
  const neutral=element=>!element||element===document.body||element===document.documentElement;
  const editable=element=>element?.nodeType===1&&root.contains(element)&&element.matches(fields);
  const blocked=()=>{try{return !!isBlocked();}catch(_){return true;}};

  function cancel(){epoch++;pending=null;tabIntent=null;suppressed=true;}
  function onPointer(event){
    cancel();
    // Clicking a spinner/caret inside the already focused field still belongs
    // to that field. A pointer aimed anywhere else cancels restoration.
    if(event.target===document.activeElement&&editable(event.target))suppressed=false;
  }
  function onClick(event){if(!root.contains(event.target))cancel();}
  function onFocus(event){
    if(restoring||neutral(event.target))return;
    epoch++;pending=null;tabIntent=null;
    suppressed=!editable(event.target);
    focused=suppressed?null:focusState(event.target,getContext());
  }
  function onInput(event){
    if(focused?.element===event.target)focused.dirty=true;
  }
  function onChange(event){
    if(focused?.element===event.target)focused=focusState(event.target,focused.context);
  }
  function discardEdit(){
    if(!focused?.dirty||document.activeElement!==focused.element||getContext()!==focused.context)return false;
    focused.element.value=focused.committedValue;
    focused.dirty=false;
    return true;
  }
  function onKey(event){
    if(!editable(event.target)){cancel();return;}
    epoch++;pending=null;tabIntent=null;suppressed=false;
    if(event.key==='Escape'&&!event.isComposing&&!blocked()&&discardEdit()){
      event.preventDefault();event.stopPropagation();return;
    }
    if(event.key!=='Tab')return;
    if(event.altKey||event.ctrlKey||event.metaKey||event.isComposing){suppressed=true;return;}
    const context=getContext();
    if(blocked()||focused?.element===event.target&&focused.context!==context){suppressed=true;return;}
    const sequence=tabSequence(root,view),at=sequence.indexOf(event.target),next=at<0?null:sequence[at+(event.shiftKey?-1:1)];
    const target=describe(next,root);
    // Cross-panel Tab navigation remains entirely native; never trap the user.
    if(!target){suppressed=true;return;}
    tabIntent={source:event.target,target,context,event};
  }
  function onKeyUp(event){if(event.key==='Tab')tabIntent=null;}

  function capture(){
    if(destroyed||suppressed||blocked())return null;
    const context=getContext(),active=document.activeElement;
    if(tabIntent){
      if(tabIntent.event.defaultPrevented||tabIntent.context!==context)return null;
      if(active===tabIntent.source||neutral(active))return {epoch,context,target:tabIntent.target,source:tabIntent.source,kind:'tab',event:tabIntent.event,selection:null};
    }
    // Several synchronous renders may happen during one commit. The first
    // replacement already removed the focused field, but its intent is valid.
    if(neutral(active)&&pending?.epoch===epoch&&pending.context===context)return {...pending};
    if(!editable(active)||!available(active,root,view))return null;
    if(focused?.element===active&&focused.context!==context)return null;
    const target=describe(active,root);if(!target)return null;
    return {epoch,context,target,source:active,kind:'field',selection:selection(active)};
  }

  function apply(snapshot,id){
    if(destroyed||id!==renderId||snapshot.epoch!==epoch)return;
    pending=null;
    if(suppressed||blocked()||getContext()!==snapshot.context||snapshot.event?.defaultPrevented)return;
    const target=resolve(snapshot.target,root);if(!available(target,root,view))return;
    const active=document.activeElement;
    // Native focus, a click, or another UI owner wins over the saved snapshot.
    if(!neutral(active)&&active!==target&&active!==snapshot.source)return;
    if(active===snapshot.source&&snapshot.kind==='tab'&&root.contains(active))return;
    restoring=true;
    try{
      if(active!==target)target.focus({preventScroll:true});
      if(document.activeElement!==target)return;
      if(snapshot.kind==='field'&&snapshot.selection&&typeof target.setSelectionRange==='function'){
        const length=String(target.value??'').length,{start,end,direction}=snapshot.selection;
        try{target.setSelectionRange(Math.min(start,length),Math.min(end,length),direction||'none');}catch(_){}
      }else if(snapshot.kind==='tab'&&target.matches('input')&&typeof target.select==='function'){
        // Match ordinary Tab entry into a value field without writing its value.
        try{target.select();}catch(_){}
      }
      if(snapshot.kind==='tab'){
        const scroll=target.closest(scrollSelector),bounds=scroll?.getBoundingClientRect(),box=target.getBoundingClientRect?.();
        if(bounds&&box){
          if(box.top<bounds.top)scroll.scrollTop+=box.top-bounds.top;
          else if(box.bottom>bounds.bottom)scroll.scrollTop+=box.bottom-bounds.bottom;
        }
      }
      focused=editable(target)?focusState(target,snapshot.context):null;
      suppressed=!focused;tabIntent=null;
    }finally{restoring=false;}
  }

  function restore(snapshot){
    if(!snapshot||destroyed)return;
    pending=snapshot;const id=++renderId;
    // Let the native Tab action and one MutationObserver decoration pass finish.
    // Both hops are microtasks, before a new frame; no timer/seek is introduced.
    queueMicrotask(()=>queueMicrotask(()=>apply(snapshot,id)));
  }
  function preserve(render){
    const snapshot=capture(),previousScroll=scrollArea();
    if(previousScroll.clientHeight>0){
      scrollPositions.delete(renderedContext);scrollPositions.set(renderedContext,previousScroll.scrollTop);
      if(scrollPositions.size>96)scrollPositions.delete(scrollPositions.keys().next().value);
    }
    try{return render();}finally{
      renderedContext=getContext();
      scrollArea().scrollTop=scrollPositions.get(renderedContext)??0;
      restore(snapshot);
    }
  }
  function destroy(){
    if(destroyed)return;destroyed=true;cancel();
    document.removeEventListener('pointerdown',onPointer,true);document.removeEventListener('click',onClick,true);
    document.removeEventListener('focusin',onFocus,true);document.removeEventListener('keydown',onKey,true);document.removeEventListener('keyup',onKeyUp,true);
    document.removeEventListener('input',onInput,true);document.removeEventListener('change',onChange,true);
  }
  document.addEventListener('pointerdown',onPointer,true);document.addEventListener('click',onClick,true);
  document.addEventListener('focusin',onFocus,true);document.addEventListener('keydown',onKey,true);document.addEventListener('keyup',onKeyUp,true);
  document.addEventListener('input',onInput,true);document.addEventListener('change',onChange,true);
  return {capture,restore,preserve,cancel,discardEdit,destroy};
}

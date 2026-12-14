// Keep the live controls (focus, decoded images and running transitions) when
// a list is refreshed. Only structural content goes in the revision. Callers
// update selection, expansion and other transient states on the retained rows.
const identities=new WeakMap();

export function syncRows(host,rows,html,empty=''){
  function replaceAll(){
    host.innerHTML=rows.length?rows.map(html).join(''):empty;
    let index=0;
    for(let el=host.firstElementChild;el;el=el.nextElementSibling){
      const row=rows[index++];
      if(row)identities.set(el,{key:row.key,revision:row.revision});
    }
  }
  if(!rows.length||!identities.has(host.firstElementChild))return replaceAll();
  const keep=new Map(),wanted=new Map(rows.map(row=>[row.key,row.revision]));
  for(const el of [...host.children]){
    const old=identities.get(el);
    if(old&&wanted.has(old.key)&&wanted.get(old.key)===old.revision)keep.set(old.key,el);
    else el.remove();
  }
  // Switching documents often replaces the entire hierarchy. Parse one
  // fragment instead of inserting hundreds of independent subtrees.
  if(!keep.size)return replaceAll();
  let cursor=host.firstElementChild;
  for(const row of rows){
    const el=keep.get(row.key);
    if(!el){
      if(cursor)cursor.insertAdjacentHTML('beforebegin',html(row));
      else host.insertAdjacentHTML('beforeend',html(row));
      identities.set(cursor?cursor.previousElementSibling:host.lastElementChild,{key:row.key,revision:row.revision});
    }else if(el===cursor)cursor=cursor.nextElementSibling;
    else if(host.moveBefore)host.moveBefore(el,cursor);
    else host.insertBefore(el,cursor);
  }
}

// Use an explicit activation, not the persistent selected state. Restoring a
// dock or turning motion back on must not replay every selected tab.
export function markActivation(tab){
  if(!tab||tab.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  tab.classList.add('just-activated');
  tab.onanimationend=tab.onanimationcancel=event=>{
    if(event.target!==tab||event.animationName!=='ui-tab')return;
    tab.classList.remove('just-activated');
    tab.onanimationend=tab.onanimationcancel=null;
  };
}

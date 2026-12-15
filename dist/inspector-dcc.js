// Presentation only: decorate the existing inspector without replacing fields,
// changing their listeners, or writing any scene/animation data.
const instances=new WeakMap();
const preferenceKey='atelier-motion-inspector-v16';
const text=node=>(node?.textContent||'').replace(/\s+/g,' ').trim();
const directTitle=heading=>[...(heading?.childNodes||[])].filter(node=>node.nodeType===3).map(node=>node.textContent).join(' ').replace(/\s+/g,' ').trim()||text(heading);
const children=node=>[...(node?.children||[])];
const headingOf=section=>children(section).find(node=>node.matches('.section-title,h3'));
const firstField=section=>section?.querySelector('input[id],select[id],textarea[id]')?.id||'';
const groupKey=section=>section?.dataset.dccKey||`section:${directTitle(headingOf(section))}:${firstField(section)}`;
const activeWithin=(nodes,document)=>nodes.some(node=>node===document.activeElement||node.contains(document.activeElement));

// Split the rendered inspector into fixed controls and independently scrolling properties.
export function layoutInspectorProperties(root){
  if(root.querySelector('.inspector-properties-scroll'))return;
  const scene=root.querySelector('.scene-node-properties'),body=scene||root;
  const heading=body.querySelector('.selected-heading'),header=heading?.parentElement;
  if(!header||header.parentElement!==body)return;
  const scroll=root.ownerDocument.createElement('div'),preview=body.querySelector('.image-preview');
  scroll.className='inspector-properties-scroll';
  header.classList.add('inspector-node-header');
  if(scene){
    // Instance source controls can be rendered immediately after the node body.
    for(const child of children(root))if(child!==scene&&!child.matches('.inspector-back'))scene.append(child);
  }
  const headerControls=children(header).filter(child=>child!==heading);
  if(headerControls.length){
    const controls=root.ownerDocument.createElement('section');controls.className='panel-section';
    controls.append(...headerControls);scroll.append(controls);
  }
  for(const child of children(body)){
    if(child!==header&&child!==preview&&!child.matches('.inspector-back'))scroll.append(child);
  }
  body.append(scroll);
  if(preview)body.append(preview);
}

function preferences(storage,key){
  const values=new Map();
  try{
    const saved=JSON.parse(storage?.getItem(key)||'null');
    if(saved?.version===1&&saved.groups&&typeof saved.groups==='object'&&!Array.isArray(saved.groups)){
      for(const [name,open]of Object.entries(saved.groups).slice(-128))if(name.length<=320&&typeof open==='boolean')values.set(name,open);
    }
  }catch(_){/* Layout storage is optional, including private browsing. */}
  return {
    get:name=>values.get(name),
    set(name,open){
      values.delete(name);values.set(name,!!open);
      while(values.size>128)values.delete(values.keys().next().value);
      try{storage?.setItem(key,JSON.stringify({version:1,groups:Object.fromEntries(values)}));}catch(_){}
    }
  };
}

/**
 * createInspectorPresentation({root, storage?, storageKey?}) -> {refresh,destroy}
 * Call once for #rightContent. Element replacements are observed automatically;
 * refresh() can also run immediately after the existing render/bind functions.
 * Expanded groups are browser UI preferences, never part of a preset document.
 */
export function createInspectorPresentation({root,storage,storageKey=preferenceKey}={}){
  if(!root?.ownerDocument||typeof root.querySelectorAll!=='function')throw new TypeError('Inspector presentation requires a DOM root.');
  if(instances.has(root))return instances.get(root);
  const document=root.ownerDocument,view=document.defaultView||globalThis;
  if(storage===undefined){try{storage=view.localStorage;}catch(_){storage=null;}}
  const state=preferences(storage,storageKey),groups=new WeakMap(),details=new WeakMap();
  let destroyed=false,refreshing=false,scheduled=false;
  const Observer=view.MutationObserver||globalThis.MutationObserver;
  const observer=typeof Observer==='function'?new Observer(records=>{
    // Input values and the frequently updated time/particle-count text do not
    // need decoration. Own insertions occur with the observer disconnected.
    if(!records.some(record=>record.type==='childList'&&[...record.addedNodes,...record.removedNodes].some(node=>node.nodeType===1)))return;
    if(scheduled||destroyed)return;scheduled=true;
    queueMicrotask(()=>{scheduled=false;if(!destroyed)refresh();});
  }):null;

  function setGroup(section,record,open,remember=false){
    section.dataset.dccCollapsed=String(!open);
    record.button.setAttribute('aria-expanded',String(open));
    record.button.setAttribute('aria-label',`${open?'收起':'展开'} ${record.title}`);
    record.button.title=`${open?'收起':'展开'}${record.title}`;
    if(remember)state.set(record.key,open);
  }

  function decorateNotes(){
    for(const note of root.querySelectorAll('p.help-text,p.fx-note,p.fx-module-note')){
      if(note.closest('.dcc-help')||note.closest('#motionAiHost')||note.id||note.hidden||
        note.matches('.recovery-inline,.source-help,[role],[aria-live]')||
        note.querySelector('input,select,textarea,button,a,[tabindex]'))continue;
      const description=text(note);
      // Status, permissions and unsaved-pose guidance stay immediately visible.
      if(description.length<36||/未记录|试摆|无法|错误|失败|请先|只读|已锁定|当前为预览/.test(description))continue;
      const section=note.closest('.panel-section'),wrapper=document.createElement('details'),summary=document.createElement('summary');
      wrapper.className='dcc-help';wrapper.dataset.dccKey=`help:${groupKey(section)}:${description.slice(0,160)}`;
      summary.textContent='说明';summary.title=description;
      note.before(wrapper);wrapper.append(summary,note);
    }
  }

  function decorateGroups(){
    for(const section of root.querySelectorAll('.panel-section')){
      if(section.tagName==='DETAILS'||section.matches('[data-dcc-static]')||section.closest('#motionAiHost'))continue;
      const heading=headingOf(section);if(!heading)continue;
      let record=groups.get(section);
      if(!record){
        const title=directTitle(heading),button=document.createElement('button');
        button.type='button';button.className='dcc-section-toggle';button.dataset.dccToggle='';
        record={heading,button,title,key:groupKey(section)};groups.set(section,record);
        section.classList.add('dcc-group');heading.classList.add('dcc-section-heading');heading.prepend(button);
        const content=children(section).slice(children(section).indexOf(heading)+1);
        // Never restore a collapsed preference over an already focused field.
        // A later newly rendered group may use the saved preference normally.
        const open=state.get(record.key)!==false||activeWithin(content,document);
        setGroup(section,record,open);
      }
      let after=false;
      for(const child of children(section)){
        child.classList.toggle('dcc-group-content',after);
        if(child===record.heading)after=true;
      }
    }
  }

  function decorateDetails(){
    for(const node of root.querySelectorAll('details')){
      if(details.has(node)||node.closest('#motionAiHost'))continue;
      const summary=children(node).find(child=>child.tagName==='SUMMARY');if(!summary)continue;
      const section=node.closest('.panel-section'),name=node.dataset.fxSection||directTitle(summary);
      const key=node.dataset.dccKey||`details:${groupKey(section)}:${name}`;
      details.set(node,{key});node.classList.add('dcc-details');
      const saved=state.get(key);
      if(saved!==undefined&&!(saved===false&&activeWithin(children(node).filter(child=>child!==summary),document)))node.open=saved;
    }
  }

  function refresh(){
    if(destroyed||refreshing)return;refreshing=true;observer?.disconnect();
    try{
      root.classList.add('dcc-inspector');
      decorateNotes();decorateGroups();decorateDetails();
    }finally{
      refreshing=false;if(!destroyed)observer?.observe(root,{childList:true,subtree:true});
    }
  }

  function onClick(event){
    const target=event.target?.nodeType===1?event.target:event.target?.parentElement;
    const heading=target?.closest('.dcc-section-heading');if(!heading||!root.contains(heading))return;
    const interactive=target.closest('button,input,select,textarea,a,summary');
    if(interactive&&!interactive.matches('[data-dcc-toggle]'))return;
    const section=heading.parentElement,record=groups.get(section);if(!record)return;
    const open=section.dataset.dccCollapsed==='true';
    if(!open&&activeWithin(children(section).filter(child=>child.classList.contains('dcc-group-content')),document))record.button.focus({preventScroll:true});
    setGroup(section,record,open,true);
  }

  function onToggle(event){
    const record=details.get(event.target);
    if(record&&root.contains(event.target))state.set(record.key,event.target.open);
  }

  function destroy(){
    if(destroyed)return;destroyed=true;observer?.disconnect();
    root.removeEventListener('click',onClick);root.removeEventListener('toggle',onToggle,true);
    for(const node of root.querySelectorAll('[data-dcc-toggle]'))node.remove();
    for(const node of root.querySelectorAll('.dcc-group')){node.classList.remove('dcc-group');delete node.dataset.dccCollapsed;}
    for(const node of root.querySelectorAll('.dcc-section-heading,.dcc-group-content,.dcc-details')){
      if(!node.closest('[data-dcc-static]'))node.classList.remove('dcc-section-heading','dcc-group-content','dcc-details');
    }
    for(const note of root.querySelectorAll('details.dcc-help')){
      for(const child of children(note))if(child.tagName!=='SUMMARY')note.before(child);
      note.remove();
    }
    root.classList.remove('dcc-inspector');instances.delete(root);
  }

  const api={refresh,destroy};instances.set(root,api);
  root.addEventListener('click',onClick);root.addEventListener('toggle',onToggle,true);refresh();
  return api;
}

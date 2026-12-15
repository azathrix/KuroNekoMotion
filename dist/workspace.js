import {icon} from './icons.js';
import {markActivation} from './ui-rows.js';
import {openContextMenu,closeContextMenu} from './context-menu.js';
import {workspacePanels,workspaceZones,defaultWorkspace,normalizeWorkspace,panelZone,moveWorkspacePanel,closeWorkspacePanel,showWorkspacePanel,resizeWorkspace,floatWorkspacePanel,moveFloatingPanel,raiseFloatingPanel,recoverFloatingPanels,constrainFloatingRect,resizeFloatingRect,namedWorkspaceKey,normalizeWorkspaceLayoutName,normalizeNamedWorkspaceLayouts} from './workspace-layout.js';

const storageKey='atelier-motion.workspace.2';
const $=id=>document.getElementById(id);
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,Math.round(n)));
const zoneNames={left:'左侧',right:'右侧',project:'底部左侧',bottom:'底部右侧'};
function loadLayout(){try{return normalizeWorkspace(JSON.parse(localStorage.getItem(storageKey)));}catch{return defaultWorkspace();}}
function loadNamedLayouts(){try{return normalizeNamedWorkspaceLayouts(JSON.parse(localStorage.getItem(namedWorkspaceKey)));}catch{return [];}}
function el(tag,className,parent){const node=document.createElement(tag);node.className=className;if(parent)parent.append(node);return node;}

export function setupWorkspace({fit=()=>{},onPanelActivated=()=>{},onPanelShown=()=>{},beforeClosePanel=null,previewPreferences}={}) {
  const app=$('app'),grid=app.querySelector('.editor-grid'),note=app.querySelector('.workspace-note');
  if(app.workspaceController)return app.workspaceController;
  app.classList.add('ws-docked');
  let layout=loadLayout(),focus=false,maximized=null,resizing=null,floatResizing=null,docking=null,suppressClick=false,fitFrame=0;
  let sizes={},limits={},lastViewSize='',restoringFocus=false;
  const panels=Object.fromEntries(Object.entries(workspacePanels).map(([id,def])=>[id,$(def.element)]));
  const zones={},grips={},guides={},floats={};
  const viewport=grid.querySelector('.viewport-section');
  viewport.classList.add('ws-viewport','is-view-focused');
  let focusedView=viewport;
  const lower=el('div','ws-lower',grid);lower.id='dockLower';
  const parking=el('div','ws-parking',grid);parking.hidden=true;
  const floatLayer=el('div','ws-float-layer',grid);floatLayer.setAttribute('aria-label','浮动面板');
  const area=()=>({width:Math.max(1,grid.clientWidth||app.clientWidth||window.innerWidth),height:Math.max(1,grid.clientHeight||(app.clientHeight||window.innerHeight)-88)});
  const visible=node=>node?.isConnected&&!node.closest('[hidden]')&&(!node.getClientRects||node.getClientRects().length);

  function focusView(view){
    if(!view||focusedView===view)return;
    focusedView.classList.remove('is-view-focused');
    focusedView=view;focusedView.classList.add('is-view-focused');
  }
  function trackViewFocus(e){
    // Toolbars and menus can take DOM focus without changing the current view.
    focusView(e.target.closest?.('.ws-viewport,.ws-zone,.ws-floating-window'));
  }
  function refreshViewFocus(){
    if(!visible(focusedView))focusView(zones[panelZone(layout,maximized)]?.root||floats[maximized]?.root||viewport);
  }
  grid.addEventListener('pointerdown',trackViewFocus,true);
  grid.addEventListener('focusin',trackViewFocus,true);

  function save(){try{localStorage.setItem(storageKey,JSON.stringify(layout));}catch{/* Layout still works when storage is unavailable. */}}
  function refit(){
    cancelAnimationFrame(fitFrame);fitFrame=requestAnimationFrame(()=>{
      const wrap=$('canvasWrap'),size=wrap.clientWidth+'×'+wrap.clientHeight;
      if(wrap.classList.contains('is-ready')&&size!==lastViewSize)fit();
      lastViewSize=size;
    });
  }
  function button(parent,label,html,action,className='ws-panel-button'){
    const node=el('button',className,parent);node.type='button';node.setAttribute('aria-label',label);node.title=label;node.innerHTML=html;node.onclick=action;return node;
  }
  function setFocusMode(value){
    finishResize(true);finishFloatResize(true);cancelDock();maximized=null;focus=value;app.classList.toggle('ws-focused',focus);app.classList.remove('ws-maximized');
    for(const panel of Object.values(panels))panel.classList.remove('open');
    render();focusView(viewport);(focus?$('stageCanvas'):$('wsFocusBtn')).focus({preventScroll:true});refit();
  }
  function setMaximized(id){
    finishResize(true);finishFloatResize(true);cancelDock();
    const zone=panelZone(layout,id);
    if(zone&&layout.active[zone]!==id){layout.active[zone]=id;save();}
    maximized=maximized===id?null:id;focus=false;app.classList.remove('ws-focused');render();
    (zone?$('dockTab-'+id):floats[id]?.title)?.focus({preventScroll:true});
  }
  function install(next,{focusId}={}){
    layout=recoverFloatingPanels(next,area());save();render();
    if(focusId)(layout.floating[focusId]?floats[focusId]?.title:grid.querySelector('[data-dock-tab="'+focusId+'"]'))?.focus({preventScroll:true});
  }
  function showPanel(id,focusPanel=false){
    if(!panels[id])return;
    if(maximized&&maximized!==id)maximized=null;
    const active=layout.active[panelZone(layout,id)]===id&&!focus&&!app.classList.contains('ws-maximized');
    focus=false;app.classList.remove('ws-focused');
    if(!active)install(showWorkspacePanel(layout,id));
    const zone=panelZone(layout,id);
    if(window.innerWidth<=760){for(const group of Object.values(zones))group.root.classList.remove('ws-mobile-open');zones[zone]?.root.classList.add('ws-mobile-open');}
    if(focusPanel){
      const title=layout.floating[id]?floats[id].title:$('dockTab-'+id);
      const target=[...panels[id].querySelectorAll('input[type="search"],select,button,[tabindex="0"]')]
        .find(node=>visible(node)&&!node.disabled)||title;
      target?.focus({preventScroll:true});
    }
    onPanelActivated(id);
  }
  function forceHidePanel(id){finishResize(true);finishFloatResize(true);cancelDock();if(maximized===id)maximized=null;install(closeWorkspacePanel(layout,id));}
  function hidePanel(id,{force=false}={}){
    if(!force&&typeof beforeClosePanel==='function'&&beforeClosePanel(id,()=>forceHidePanel(id))===false)return false;
    forceHidePanel(id);return true;
  }
  function cancelLayoutGestures(){
    finishResize(true);finishFloatResize(true);cancelDock();previewPreferences?.cancel?.();
  }
  function replaceLayout(next,preview){
    closeContextMenu();
    const active=document.activeElement,inGrid=grid.contains(active);
    const panelId=inGrid&&(active.closest('[data-dock-tab]')?.dataset.dockTab||active.closest('[data-floating-panel]')?.dataset.floatingPanel||
      Object.keys(panels).find(id=>panels[id].contains(active)));
    cancelLayoutGestures();maximized=null;focus=false;app.classList.remove('ws-focused');
    install(next);
    if(preview)previewPreferences?.set?.(preview);
    if(!inGrid)return;
    const zone=panelId&&panelZone(layout,panelId);
    const fallback=layout.floating[panelId]?floats[panelId].title:zone?$('dockTab-'+layout.active[zone]):null;
    const target=visible(active)?active:visible(fallback)?fallback:$('stageCanvas');
    if(target!==document.activeElement){
      restoringFocus=true;
      try{target.focus({preventScroll:true});}finally{restoringFocus=false;}
    }
  }
  function setPreset(preset){replaceLayout(defaultWorkspace(preset));}
  function saveNamedLayout(value){
    const name=normalizeWorkspaceLayoutName(value),layouts=loadNamedLayouts();
    if(!name)throw new Error('请输入有效的布局名称。');
    if(layouts.some(entry=>entry.name===name))throw new Error('这个布局名称已存在。');
    cancelLayoutGestures();
    layouts.push({name,layout:normalizeWorkspace(layout),preview:previewPreferences?.get?.()});
    try{localStorage.setItem(namedWorkspaceKey,JSON.stringify({version:1,layouts}));}
    catch{throw new Error('无法将布局保存到本机。');}
  }
  function applyNamedLayout(name){
    const entry=loadNamedLayouts().find(layout=>layout.name===name);
    if(!entry)throw new Error('找不到这个工作区布局。');
    replaceLayout(entry.layout,entry.preview);
  }
  function dockPanel(id,zone=layout.lastZone[id]||workspacePanels[id]?.home,index=Infinity){
    finishFloatResize(true);cancelDock();maximized=null;focus=false;app.classList.remove('ws-focused');install(moveWorkspacePanel(layout,id,zone,index),{focusId:id});
  }
  function floatingRect(id,x,y){
    const bounds=area(),remembered=layout.floating[id]||layout.lastFloat[id],base=constrainFloatingRect(id,remembered||{},bounds);
    return constrainFloatingRect(id,{...base,x:Number.isFinite(x)?x-Math.min(80,base.width/3):remembered?.x??(bounds.width-base.width)/2,y:Number.isFinite(y)?y-14:remembered?.y??Math.max(16,(bounds.height-base.height)/3)},bounds);
  }
  function floatPanel(id,rect){
    if(!panels[id])return;finishResize(true);finishFloatResize(true);cancelDock();maximized=null;focus=false;app.classList.remove('ws-focused');
    install(floatWorkspacePanel(layout,id,rect||floatingRect(id),area()),{focusId:id});announcement.textContent=workspacePanels[id].title+'已设为浮动窗口';
  }
  function frontFloat(id,persist=true){
    if(!layout.floating[id]||layout.floatOrder.at(-1)===id)return;
    layout=raiseFloatingPanel(layout,id);paintFloating();if(persist)save();
  }
  function panelMenu(id,x,y){
    if(!id||$('dialogRoot')?.firstElementChild)return;
    openContextMenu({x,y,label:workspacePanels[id].title+'窗口',items:[
      {label:maximized===id?'恢复窗口大小':'最大化窗口',shortcut:'双击标签',action:()=>setMaximized(id)},
      layout.floating[id]?{label:'返回上次停靠区',action:()=>dockPanel(id)}:{label:'设为浮动窗口',action:()=>floatPanel(id)},
      {separator:true},
      ...workspaceZones.map(zone=>({label:'停靠到'+zoneNames[zone],disabled:panelZone(layout,id)===zone,action:()=>dockPanel(id,zone)})),
      {separator:true},{label:'关闭窗口',action:()=>hidePanel(id)},
    ]});
  }
  note.innerHTML='';
  const focusBtn=button(note,'专注画布 · Shift + F',icon('fit',15)+'<span>专注</span>',()=>setFocusMode(true),'ws-toolbar-button');focusBtn.id='wsFocusBtn';focusBtn.setAttribute('aria-keyshortcuts','Shift+F');
  const exit=button($('canvasWrap'),'退出专注画布',icon('fit',15)+'<span>退出专注</span><kbd>Esc</kbd>',()=>setFocusMode(false),'ws-exit');exit.id='wsExitBtn';

  // Tool entry points remain the same DOM elements, so existing listeners and
  // mode-specific visibility still work after moving them into one toolbar menu.
  const launch=$('mcLaunch');
  if(launch&&!launch.querySelector('details')){
    const nodes=[...launch.children],details=el('details','ws-authoring-tools',launch),summary=el('summary','',details);
    summary.innerHTML=icon('settings',14)+'<span>制作工具</span><span class="ws-chevron">⌄</span>';
    const content=el('div','ws-authoring-menu',details);content.append(...nodes);
    content.addEventListener('click',e=>{if(e.target.closest('button'))details.open=false;});
    document.addEventListener('pointerdown',e=>{if(!details.contains(e.target))details.open=false;});
  }

  for(const zone of workspaceZones){
    const root=el('section','ws-zone ws-zone-'+zone,zone==='project'||zone==='bottom'?lower:grid);
    root.dataset.dockZone=zone;root.id='dockZone-'+zone;root.setAttribute('aria-label',zoneNames[zone]+'停靠组');
    const bar=el('div','ws-tabstrip',root),tabs=el('div','ws-tabs',bar),host=el('div','ws-panelhost',root);
    tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label',zoneNames[zone]+'窗口');
    tabs.addEventListener?.('wheel',e=>{if(Math.abs(e.deltaY)>Math.abs(e.deltaX))tabs.scrollLeft+=e.deltaY;},{passive:true});
    zones[zone]={root,tabs,host};
  }

  for(const [id,def] of Object.entries(workspacePanels)){
    const root=el('section','ws-floating-window',floatLayer);root.id='floatingPanel-'+id;root.dataset.floatingPanel=id;root.setAttribute('role','region');root.setAttribute('aria-labelledby','floatingTitle-'+id);root.hidden=true;
    const bar=el('div','ws-floating-titlebar',root),title=button(bar,def.title+' · 拖动移动，拖回停靠区',icon(def.icon,13)+'<span>'+def.title+'</span>',()=>{},'ws-floating-title');title.id='floatingTitle-'+id;
    title.title=def.title+' · 拖动移动或停靠 · 双击最大化 · 方向键移动';
    const actions=el('div','ws-floating-actions',bar),dock=button(actions,'将'+def.title+'放回上次停靠区',icon('layers',13),()=>dockPanel(id));dock.dataset.floatAction='dock';
    button(actions,def.title+'窗口选项',icon('more',13),e=>{const r=e.currentTarget.getBoundingClientRect();panelMenu(id,r.right-220,r.bottom);});
    const maximize=button(actions,'最大化'+def.title+'窗口',icon('fit',13),()=>setMaximized(id)),close=button(actions,'关闭'+def.title+'窗口','×',()=>hidePanel(id));close.dataset.floatAction='close';
    const host=el('div','ws-panelhost',root),handles=[];
    for(const edge of ['n','ne','e','se','s','sw','w','nw']){
      const handle=el('div','ws-float-grip ws-float-grip-'+edge,root);handle.dataset.floatEdge=edge;handle.tabIndex=edge==='se'?0:-1;handle.setAttribute('role','separator');handle.setAttribute('aria-label','调整'+def.title+'窗口大小');handle.setAttribute('aria-controls',root.id);
      handle.addEventListener('pointerdown',e=>beginFloatResize(e,id,edge,handle));
      for(const type of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(type,e=>{if(floatResizing?.pointerId===e.pointerId)finishFloatResize(type!=='pointerup');});
      handle.addEventListener('keydown',e=>{
        if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)||!layout.floating[id]||maximized)return;
        const step=e.shiftKey?32:8,dx=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0,dy=e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0;
        e.preventDefault();e.stopPropagation();layout=moveFloatingPanel(layout,id,resizeFloatingRect(id,layout.floating[id],'se',dx,dy,area()),area());paintFloating();save();
      });handles.push(handle);
    }
    floats[id]={root,bar,title,host,maximize,handles};
    title.addEventListener('pointerdown',e=>beginDock(e,id,title));
    title.addEventListener('lostpointercapture',e=>{if(docking?.pointerId===e.pointerId)cancelDock();});
    title.addEventListener('dblclick',()=>setMaximized(id));
    bar.addEventListener('contextmenu',e=>{e.preventDefault();panelMenu(id,e.clientX,e.clientY);});
    root.addEventListener('pointerdown',()=>{if(!docking&&!floatResizing)frontFloat(id);});
    root.addEventListener('focusin',()=>{if(!docking&&!floatResizing&&!restoringFocus)frontFloat(id);});
    title.addEventListener('keydown',e=>{
      if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){const r=title.getBoundingClientRect();e.preventDefault();e.stopPropagation();panelMenu(id,r.left,r.bottom);return;}
      if(e.key==='Enter'){e.preventDefault();e.stopPropagation();setMaximized(id);return;}
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)||!layout.floating[id]||maximized)return;
      const step=e.shiftKey?32:8,rect=layout.floating[id];e.preventDefault();e.stopPropagation();
      layout=moveFloatingPanel(layout,id,{...rect,x:rect.x+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0),y:rect.y+(e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0)},area());paintFloating();save();
    });
  }

  const overlay=el('div','ws-dock-overlay',grid);overlay.hidden=true;overlay.setAttribute('aria-hidden','true');
  const hint=el('div','ws-dock-hint',overlay);hint.textContent='拖到高亮区域停靠 · Esc 取消';
  for(const zone of workspaceZones){const guide=el('div','ws-dock-guide ws-dock-guide-'+zone,overlay);guide.dataset.dockGuide=zone;guide.innerHTML=icon('layers',18)+'<span>'+zoneNames[zone]+'</span>';guides[zone]=guide;}
  const preview=el('div','ws-dock-preview',overlay);
  const announcement=el('div','sr-only',app);announcement.setAttribute('role','status');announcement.setAttribute('aria-live','polite');

  function paintFloating(){
    const bounds=area();
    for(const [id,group] of Object.entries(floats)){
      const rect=layout.floating[id];group.root.hidden=!rect||focus||!!maximized&&maximized!==id;
      if(!rect)continue;
      const box=maximized===id?{x:0,y:0,width:bounds.width,height:bounds.height}:constrainFloatingRect(id,rect,bounds);
      Object.assign(group.root.style,{left:box.x+'px',top:box.y+'px',width:box.width+'px',height:box.height+'px',zIndex:String(1+layout.floatOrder.indexOf(id))});
      group.root.classList.toggle('is-front',layout.floatOrder.at(-1)===id);group.root.classList.toggle('is-maximized',maximized===id);
      group.maximize.title=maximized===id?'恢复窗口大小':'最大化窗口';group.maximize.setAttribute('aria-label',group.maximize.title);
      for(const handle of group.handles)handle.setAttribute('aria-valuetext',box.width+' × '+box.height+' 像素');
    }
  }

  function render(){
    const hidden=Object.keys(panels).filter(id=>panels[id].hidden);
    for(const zone of workspaceZones){
      const group=zones[zone],ids=layout.zones[zone],previous=group.root.dataset.activePanel;
      const maximizedHere=ids.includes(maximized)?maximized:null;
      const rebuild=group.maximized!==maximizedHere||group.ids?.length!==ids.length||ids.some((id,i)=>group.ids[i]!==id);
      if(!rebuild&&previous===(layout.active[zone]||''))continue;
      if(rebuild){group.tabs.replaceChildren();group.ids=ids.slice();group.maximized=maximizedHere;}
      group.root.hidden=!ids.length;
      group.root.classList.toggle('is-maximized',maximizedHere!==null&&layout.active[zone]===maximizedHere);
      group.root.dataset.activePanel=layout.active[zone]||'';
      for(const [index,id] of ids.entries()){
        const active=layout.active[zone]===id,panel=panels[id],def=workspacePanels[id];
        const tab=rebuild?createDockTab(group,zone,id,def):group.tabs.children[index];
        tab.classList.toggle('active',active);tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;
        if(!active)tab.classList.remove('just-activated');
        else if(previous&&previous!==id)markActivation(tab);
        panel.classList.add('ws-panel');panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',tab.id);panel.hidden=!active;
        if(panel.parentElement!==group.host)group.host.append(panel);
        if(active)queueMicrotask?.(()=>{if(tab.classList.contains('active'))tab.scrollIntoView?.({block:'nearest',inline:'nearest'});});
      }
    }
    for(const id of Object.keys(layout.floating)){
      const panel=panels[id],group=floats[id];panel.classList.add('ws-panel');panel.setAttribute('role','group');panel.setAttribute('aria-labelledby',group.title.id);panel.hidden=false;
      if(panel.parentElement!==group.host)group.host.append(panel);
    }
    for(const id of layout.hidden){panels[id].hidden=true;if(panels[id].parentElement!==parking)parking.append(panels[id]);}
    app.classList.toggle('ws-maximized',!!maximized);
    lower.hidden=!layout.zones.project.length&&!layout.zones.bottom.length;
    lower.dataset.only=!layout.zones.project.length?'bottom':!layout.zones.bottom.length?'project':'split';
    layoutSizes();paintFloating();refit();refreshViewFocus();
    for(const id of hidden)if(!panels[id].hidden)onPanelShown(id);
  }

  function createDockTab(group,zone,id,def){
    const tab=el('div','ws-dock-tab',group.tabs);tab.dataset.dockTab=id;tab.id='dockTab-'+id;
    const label=el('span','ws-dock-tab-label',tab);label.innerHTML=icon(def.icon,13)+'<span>'+def.title+'</span>';
    const actions=el('span','ws-tab-actions',tab);
    const addTabAction=(kind,titleText,html,fn)=>{
      const btn=el('button','ws-tab-btn ws-tab-'+kind,actions);btn.type='button';btn.dataset.tabAction=kind;
      btn.tabIndex=-1;btn.title=titleText;btn.setAttribute('aria-label',titleText);btn.innerHTML=html;
      btn.addEventListener('pointerdown',e=>e.stopPropagation());
      btn.addEventListener('dblclick',e=>e.stopPropagation());
      btn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();fn(btn);});
    };
    addTabAction('menu',def.title+'窗口选项',icon('more',12),btn=>{const rect=btn.getBoundingClientRect();panelMenu(id,Math.max(8,rect.right-210),rect.bottom+3);});
    if(maximized===id)addTabAction('maximize','恢复'+def.title+'窗口',icon('fit',11),()=>setMaximized(id));
    addTabAction('close','关闭'+def.title+'窗口',icon('x',11),()=>hidePanel(id));
    tab.title=def.title+' · 拖动标签停靠，双击最大化';
    tab.setAttribute('role','tab');tab.setAttribute('aria-label',def.title);tab.setAttribute('aria-controls',def.element);
    const activate=next=>{
      if(layout.active[zone]!==next){
        if(maximized===layout.active[zone])maximized=next;
        layout.active[zone]=next;save();render();
      }
      $('dockTab-'+next).focus({preventScroll:true});onPanelActivated(next);
    };
    tab.addEventListener('click',e=>{
      if(e.target?.closest?.('[data-tab-action]'))return;
      if(suppressClick){suppressClick=false;return;}
      activate(id);
    });
    tab.addEventListener('dblclick',e=>{if(e.target?.closest?.('[data-tab-action]'))return;setMaximized(id);});
    tab.addEventListener('contextmenu',e=>{e.preventDefault();panelMenu(id,e.clientX,e.clientY);});
    tab.addEventListener('pointerdown',e=>{if(e.target?.closest?.('[data-tab-action]'))return;beginDock(e,id,tab);});
    tab.addEventListener('lostpointercapture',e=>{if(docking?.pointerId===e.pointerId)cancelDock();});
    tab.addEventListener('keydown',e=>{
      if(e.isComposing||e.target!==tab)return;
      if(e.key==='Enter'){e.preventDefault();e.stopPropagation();tab.click();return;}
      if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){const rect=tab.getBoundingClientRect();panelMenu(id,rect.left,rect.bottom);e.preventDefault();e.stopPropagation();return;}
      const order=layout.zones[zone],index=order.indexOf(id);
      const next=e.key==='ArrowRight'?order[(index+1)%order.length]:e.key==='ArrowLeft'?order[(index+order.length-1)%order.length]:e.key==='Home'?order[0]:e.key==='End'?order.at(-1):null;
      if(next){e.preventDefault();e.stopPropagation();activate(next);}
    });
    return tab;
  }

  function layoutSizes(){
    const {width:w,height:h}=area();
    const leftLimit=Math.min(520,Math.max(180,w-320-220));
    const left=clamp(layout.sizes.left??(w>=1600?250:w>=1200?230:208),180,leftLimit);
    const rightLimit=Math.min(580,Math.max(220,w-320-(layout.zones.left.length?left:0)));
    const right=clamp(layout.sizes.right??(w>=1600?324:w>=1200?300:280),220,rightLimit);
    const bottomMax=Math.max(150,h-(h>=560?290:h>=430?235:150));
    const bottomMin=Math.min(205,bottomMax);
    const bottom=clamp(layout.sizes.bottom??Math.max(280,h*.36),bottomMin,bottomMax);
    const projectMax=Math.max(180,Math.min(700,w-340)),project=clamp(layout.sizes.project??Math.min(390,w*.25),180,projectMax);
    sizes={left,right,bottom,project};limits={left:[180,leftLimit],right:[220,rightLimit],bottom:[bottomMin,bottomMax],project:[180,projectMax]};
    app.style.setProperty('--ws-left',layout.zones.left.length?left+'px':'0px');
    app.style.setProperty('--ws-right',layout.zones.right.length?right+'px':'0px');
    app.style.setProperty('--ws-bottom',lower.hidden?'0px':bottom+'px');
    app.style.setProperty('--ws-project',layout.zones.project.length?(layout.zones.bottom.length?project+'px':'100%'):'0px');
    app.classList.toggle('ws-no-left',!layout.zones.left.length);app.classList.toggle('ws-no-right',!layout.zones.right.length);
    for(const key of Object.keys(grips)){
      const grip=grips[key],range=limits[key];grip.setAttribute('aria-valuemin',range[0]);grip.setAttribute('aria-valuemax',range[1]);grip.setAttribute('aria-valuenow',sizes[key]);grip.setAttribute('aria-valuetext',sizes[key]+' 像素');
      grip.hidden=key==='bottom'?lower.hidden:key==='project'?(!layout.zones.project.length||!layout.zones.bottom.length):!layout.zones[key].length;
    }
  }
  function finishResize(cancel=false){
    if(!resizing)return;const drag=resizing;resizing=null;
    if(cancel){layout=drag.previous;layoutSizes();}
    if(drag.grip.hasPointerCapture?.(drag.pointerId))drag.grip.releasePointerCapture(drag.pointerId);
    app.removeAttribute('data-resizing');if(!cancel)save();refit();
  }
  function createGrip(key,label,sign){
    const grip=el('div','ws-grip ws-grip-'+key,key==='project'?lower:grid),vertical=key!=='bottom';grips[key]=grip;
    grip.tabIndex=0;grip.setAttribute('role','separator');grip.setAttribute('aria-label',label);grip.setAttribute('aria-orientation',vertical?'vertical':'horizontal');grip.setAttribute('aria-controls',key==='bottom'?'dockLower':'dockZone-'+key);grip.title=label+' · 拖动调节，双击恢复默认';
    const coord=e=>vertical?e.clientX:e.clientY;
    const reset=()=>{delete layout.sizes[key];save();layoutSizes();refit();};
    grip.addEventListener('dblclick',reset);
    grip.addEventListener('pointerdown',e=>{
      if(e.button!==0||e.isPrimary===false||resizing||floatResizing||docking)return;
      e.preventDefault();e.stopPropagation();closeContextMenu();grip.focus({preventScroll:true});grip.setPointerCapture(e.pointerId);
      resizing={key,grip,pointerId:e.pointerId,origin:coord(e),size:sizes[key],previous:JSON.parse(JSON.stringify(layout))};app.dataset.resizing=vertical?'col':'row';
    });
    grip.addEventListener('pointermove',e=>{if(resizing?.pointerId!==e.pointerId||resizing.key!==key)return;layout=resizeWorkspace(layout,key,clamp(resizing.size+sign*(coord(e)-resizing.origin),...limits[key]));layoutSizes();});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])grip.addEventListener(type,e=>{if(resizing?.pointerId===e.pointerId)finishResize(type!=='pointerup');});
    grip.addEventListener('keydown',e=>{
      const arrows=vertical?{ArrowLeft:-1,ArrowRight:1}:{ArrowUp:-1,ArrowDown:1};
      if(e.key==='Enter')reset();
      else if(e.key==='Home'||e.key==='End')layout=resizeWorkspace(layout,key,limits[key][e.key==='Home'?0:1]);
      else if(arrows[e.key])layout=resizeWorkspace(layout,key,clamp(sizes[key]+sign*(e.shiftKey?32:8)*arrows[e.key],...limits[key]));
      else return;
      e.preventDefault();e.stopPropagation();save();layoutSizes();refit();
    });
  }
  createGrip('left','调整左侧窗口宽度',1);createGrip('right','调整右侧窗口宽度',-1);
  createGrip('bottom','调整底部窗口高度',-1);createGrip('project','调整资源与动画分栏',1);

  function beginFloatResize(e,id,edge,handle){
    if(e.button!==0||e.isPrimary===false||resizing||floatResizing||docking||maximized||!layout.floating[id])return;
    e.preventDefault();e.stopPropagation();closeContextMenu();
    floatResizing={id,edge,handle,pointerId:e.pointerId,x:e.clientX,y:e.clientY,rect:{...layout.floating[id]},previous:JSON.parse(JSON.stringify(layout))};
    frontFloat(id,false);handle.focus({preventScroll:true});handle.setPointerCapture(e.pointerId);app.dataset.floatResizing=edge;
  }
  function updateFloatResize(e){
    if(!floatResizing||floatResizing.pointerId!==e.pointerId)return;
    e.preventDefault();const {id,rect,edge,x,y}=floatResizing;
    layout=moveFloatingPanel(layout,id,resizeFloatingRect(id,rect,edge,e.clientX-x,e.clientY-y,area()),area());paintFloating();
  }
  function finishFloatResize(cancel=false){
    if(!floatResizing)return;const drag=floatResizing;floatResizing=null;
    if(cancel)layout=drag.previous;
    if(drag.handle.hasPointerCapture?.(drag.pointerId))drag.handle.releasePointerCapture(drag.pointerId);
    app.removeAttribute('data-float-resizing');paintFloating();if(!cancel)save();
  }

  function hitDrop(x,y){
    const inside=rect=>x>=rect.left&&x<=rect.right&&y>=rect.top&&y<=rect.bottom;
    for(const zone of workspaceZones)if(inside(guides[zone].getBoundingClientRect()))return {zone,index:Infinity};
    for(const zone of workspaceZones){
      const group=zones[zone];if(group.root.hidden||!inside(group.root.getBoundingClientRect()))continue;
      let index=Infinity;
      if(inside(group.tabs.getBoundingClientRect())){
        const tabs=[...group.tabs.children].filter(tab=>tab.dataset.dockTab!==docking.id);
        index=tabs.findIndex(tab=>x<tab.getBoundingClientRect().left+tab.getBoundingClientRect().width/2);if(index<0)index=tabs.length;
      }
      return {zone,index};
    }
    const box=grid.getBoundingClientRect();
    if(inside(box)||docking?.sourceFloating)return {floating:true,rect:docking?.sourceFloating?layout.floating[docking.id]:floatingRect(docking.id,x-box.left,y-box.top)};
    return null;
  }
  function drawDrop(target){
    for(const [zone,guide] of Object.entries(guides))guide.classList.toggle('active',target?.zone===zone);
    preview.hidden=!target;preview.classList.toggle('is-floating',!!target?.floating);if(!target){hint.textContent='移回工作区放置窗口 · Esc 取消';return;}
    if(target.floating){
      const rect=target.rect;Object.assign(preview.style,{left:rect.x+'px',top:rect.y+'px',width:rect.width+'px',height:rect.height+'px'});
      hint.textContent='释放为浮动窗口 · 拖到停靠区可放回 · Esc 取消';return;
    }
    const box=grid.getBoundingClientRect(),group=zones[target.zone].root;
    const rect=!group.hidden?group.getBoundingClientRect():guides[target.zone].getBoundingClientRect();
    Object.assign(preview.style,{left:rect.left-box.left+'px',top:rect.top-box.top+'px',width:rect.width+'px',height:rect.height+'px'});
    hint.textContent='释放以停靠到'+zoneNames[target.zone]+' · Esc 取消';
  }
  function beginDock(e,id,tab){
    if(e.button!==0||e.isPrimary===false||resizing||floatResizing||docking)return;
    e.preventDefault();e.stopPropagation();closeContextMenu();
    docking={id,tab,pointerId:e.pointerId,x:e.clientX,y:e.clientY,active:false,target:null,sourceFloating:!!layout.floating[id],rect:layout.floating[id]?{...layout.floating[id]}:null,previous:JSON.parse(JSON.stringify(layout)),previousMaximized:maximized};
    if(docking.sourceFloating)frontFloat(id,false);tab.focus({preventScroll:true});tab.setPointerCapture(e.pointerId);
  }
  function cancelDock(restore=true){
    if(!docking)return;const drag=docking;docking=null;
    if(drag.tab.hasPointerCapture?.(drag.pointerId))drag.tab.releasePointerCapture(drag.pointerId);
    overlay.hidden=true;app.classList.remove('ws-docking');
    if(restore){layout=drag.previous;maximized=drag.previousMaximized;render();}
  }
  window.addEventListener('pointermove',e=>{
    if(!docking||docking.pointerId!==e.pointerId)return;
    if(!docking.active&&Math.hypot(e.clientX-docking.x,e.clientY-docking.y)<6)return;
    if(!docking.active){
      docking.active=true;overlay.hidden=false;app.classList.add('ws-docking');
      if(maximized){
        if(docking.sourceFloating){const r=grid.getBoundingClientRect();docking.rect=floatingRect(docking.id,docking.x-r.left,docking.y-r.top);}
        maximized=null;app.classList.remove('ws-maximized');layoutSizes();
      }
      hint.textContent='拖到高亮区域停靠 · Esc 取消';
    }
    e.preventDefault();
    if(docking.sourceFloating){layout=moveFloatingPanel(layout,docking.id,{...docking.rect,x:docking.rect.x+e.clientX-docking.x,y:docking.rect.y+e.clientY-docking.y},area());paintFloating();}
    docking.target=hitDrop(e.clientX,e.clientY);drawDrop(docking.target);
  },{passive:false});
  window.addEventListener('pointerup',e=>{
    if(floatResizing?.pointerId===e.pointerId){finishFloatResize();return;}
    if(!docking||docking.pointerId!==e.pointerId)return;
    const {id,active,target,sourceFloating}=docking;
    if(!active){cancelDock(false);if(sourceFloating)save();return;}
    if(!target){cancelDock();return;}
    cancelDock(false);
    suppressClick=true;setTimeout(()=>{suppressClick=false;},0);
    if(target.floating){install(floatWorkspacePanel(layout,id,target.rect,area()),{focusId:id});announcement.textContent=workspacePanels[id].title+'浮动位置已更新';}
    else {install(moveWorkspacePanel(layout,id,target.zone,target.index),{focusId:id});announcement.textContent=workspacePanels[id].title+'已停靠到'+zoneNames[target.zone];}
  });
  window.addEventListener('pointermove',updateFloatResize,{passive:false});
  window.addEventListener('pointercancel',e=>{if(docking?.pointerId===e.pointerId)cancelDock();if(floatResizing?.pointerId===e.pointerId)finishFloatResize(true);});
  window.addEventListener('blur',()=>{finishResize(true);finishFloatResize(true);cancelDock();});
  window.addEventListener('resize',()=>{finishResize(true);finishFloatResize(true);cancelDock();layout=recoverFloatingPanels(layout,area());save();layoutSizes();paintFloating();refit();refreshViewFocus();});
  document.addEventListener('pointerdown',e=>{
    if(window.innerWidth>760||e.target.closest?.('.ws-zone,.ws-floating-window,.mobile-panel-button,.ws-toolbar-button,[role="menu"]'))return;
    for(const group of Object.values(zones))group.root.classList.remove('ws-mobile-open');
    for(const panel of Object.values(panels))panel.classList.remove('open');
  });
  document.addEventListener('keydown',e=>{
    if(e.isComposing||e.defaultPrevented||$('dialogRoot').firstElementChild||e.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;
    if(e.key==='Escape'&&docking)cancelDock();
    else if(e.key==='Escape'&&floatResizing)finishFloatResize(true);
    else if(e.key==='Escape'&&resizing)finishResize(true);
    else if(e.key==='Escape'&&focus)setFocusMode(false);
    else if(e.key==='Escape'&&maximized)setMaximized(maximized);
    else if(e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&e.key.toLowerCase()==='f'){if(!e.repeat)setFocusMode(!focus);}
    else return;
    e.preventDefault();e.stopImmediatePropagation();
  },true);
  function toggleMobilePanel(id){
    const group=zones[panelZone(layout,id)];
    if(group?.root.classList.contains('ws-mobile-open')&&group.root.dataset.activePanel===id){group.root.classList.remove('ws-mobile-open');focusView(viewport);}
    else showPanel(id,true);
  }
  const controller={showPanel:id=>showPanel(id),focusPanel:id=>showPanel(id,true),toggleMobilePanel,setPreset,layoutSizes,getLayout:()=>JSON.parse(JSON.stringify(layout)),
    dockPanel,floatPanel,closePanel:hidePanel,saveNamedLayout,applyNamedLayout,listNamedLayouts:()=>loadNamedLayouts().map(entry=>entry.name)};
  layout=recoverFloatingPanels(layout,area());app.workspaceController=controller;render();save();return controller;
}

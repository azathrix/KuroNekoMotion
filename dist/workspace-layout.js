// Browser layout preferences are independent of scene content and undo history.
export const workspacePanels = Object.assign(Object.create(null), {
  hierarchy: {element:'leftPanel',title:'场景',icon:'hierarchy',home:'left'},
  inspector: {element:'rightPanel',title:'检查器',icon:'settings',home:'right'},
  resources: {element:'projectPanel',title:'资源库',icon:'folder',home:'project'},
  animation: {element:'timelinePanel',title:'动画',icon:'curve',home:'bottom'},
});
export const workspaceZones = Object.freeze(['left','right','project','bottom']);
const ids=()=>Object.keys(workspacePanels);
// Modules register their panels before setupWorkspace. The layout algorithms
// only know descriptors, so a new editing tool does not need a new dock branch.
export function registerWorkspacePanel(id,descriptor){
  if(typeof id!=='string'||!/^[a-z][a-z0-9-]*$/.test(id)||Object.hasOwn(workspacePanels,id))throw Error('窗口标识无效或已注册：'+id);
  if(!descriptor||typeof descriptor.element!=='string'||!descriptor.element||typeof descriptor.title!=='string'||!descriptor.title||!workspaceZones.includes(descriptor.home))throw Error('窗口需要元素、标题与默认停靠位置。');
  if(Object.values(workspacePanels).some(panel=>panel.element===descriptor.element))throw Error('一个窗口元素只能注册一次。');
  const entry=Object.freeze({icon:'settings',defaultVisible:false,...descriptor});
  workspacePanels[id]=entry;
  return()=>{if(workspacePanels[id]===entry)delete workspacePanels[id];};
}
const copy=value=>JSON.parse(JSON.stringify(value));
const number=(value,fallback,min,max)=>typeof value==='number'&&Number.isFinite(value)?Math.min(max,Math.max(min,Math.round(value))):fallback;
const isRecord=value=>value&&typeof value==='object'&&!Array.isArray(value);
const floatDefaults={hierarchy:{width:280,height:420},inspector:{width:340,height:520},resources:{width:480,height:300},animation:{width:680,height:320}};
function safeFloatRect(id,value={}){
  const base=workspacePanels[id]?.floatingSize||floatDefaults[id]||floatDefaults.hierarchy;
  return {x:number(value.x,80,-32768,32768),y:number(value.y,48,-32768,32768),width:number(value.width,base.width,1,8192),height:number(value.height,base.height,1,8192)};
}

// Coordinates belong to the editor work area, never the desktop or a monitor.
export function constrainFloatingRect(id,rect,bounds={width:1280,height:720}){
  const area={width:Math.max(1,number(bounds.width,1280,1,32768)),height:Math.max(1,number(bounds.height,720,1,32768))};
  const gap=Math.min(8,Math.max(0,Math.min(area.width,area.height)/8)),maxW=Math.max(1,area.width-gap*2),maxH=Math.max(1,area.height-gap*2);
  const minW=Math.min(id==='animation'?360:220,maxW),minH=Math.min(150,maxH),next=safeFloatRect(id,rect);
  next.width=Math.max(minW,Math.min(maxW,next.width));next.height=Math.max(minH,Math.min(maxH,next.height));
  next.x=Math.round(Math.max(gap,Math.min(area.width-gap-next.width,next.x)));
  next.y=Math.round(Math.max(gap,Math.min(area.height-gap-next.height,next.y)));
  return next;
}

export function resizeFloatingRect(id,rect,edge,dx,dy,bounds){
  const start=constrainFloatingRect(id,rect,bounds);
  if(!['n','ne','e','se','s','sw','w','nw'].includes(edge)||![dx,dy].every(Number.isFinite))return start;
  const limit=constrainFloatingRect(id,{x:0,y:0,width:8192,height:8192},bounds),min=constrainFloatingRect(id,{...start,width:1,height:1},bounds);
  let left=start.x,top=start.y,right=left+start.width,bottom=top+start.height;
  if(edge.includes('w'))left=Math.max(limit.x,Math.min(right-min.width,left+dx));
  if(edge.includes('e'))right=Math.min(limit.x+limit.width,Math.max(left+min.width,right+dx));
  if(edge.includes('n'))top=Math.max(limit.y,Math.min(bottom-min.height,top+dy));
  if(edge.includes('s'))bottom=Math.min(limit.y+limit.height,Math.max(top+min.height,bottom+dy));
  return constrainFloatingRect(id,{x:left,y:top,width:right-left,height:bottom-top},bounds);
}

export function defaultWorkspace(preset='standard') {
  const layout={version:2,preset:'standard',zones:{left:['hierarchy'],right:['inspector'],project:['resources'],bottom:['animation']},
    active:{left:'hierarchy',right:'inspector',project:'resources',bottom:'animation'},hidden:[],lastZone:{},sizes:{},floating:{},floatOrder:[],lastFloat:{},closedFloating:[]};
  if(preset==='animation') {
    layout.preset=preset;layout.zones.left=['hierarchy','resources'];layout.zones.project=[];
    layout.active.project=null;
  } else if(preset==='scene') {
    layout.preset=preset;layout.zones.project=[];layout.zones.bottom=['resources','animation'];
    layout.active.project=null;layout.active.bottom='resources';
  }
  for(const id of ids()){
    if(workspaceZones.some(zone=>layout.zones[zone].includes(id)))continue;
    const panel=workspacePanels[id];
    if(panel.defaultVisible)layout.zones[panel.home].push(id);else layout.hidden.push(id);
    layout.lastZone[id]=panel.home;
  }
  for(const zone of workspaceZones)for(const id of layout.zones[zone])layout.lastZone[id]=zone;
  for(const zone of workspaceZones)if(!layout.zones[zone].includes(layout.active[zone]))layout.active[zone]=layout.zones[zone][0]||null;
  return layout;
}

export function normalizeWorkspace(value) {
  const fallback=defaultWorkspace();
  if(!value||typeof value!=='object'||value.version!==2)return fallback;
  const result={version:2,preset:['standard','animation','scene','custom'].includes(value.preset)?value.preset:'custom',zones:{},active:{},hidden:[],lastZone:{},sizes:{},floating:{},floatOrder:[],lastFloat:{},closedFloating:[]};
  const assigned=new Set();
  for(const id of Array.isArray(value.hidden)?value.hidden:[])if(ids().includes(id)&&!assigned.has(id)){result.hidden.push(id);assigned.add(id);}
  for(const id of ids()){
    if(isRecord(value.lastFloat?.[id]))result.lastFloat[id]=safeFloatRect(id,value.lastFloat[id]);
    if(isRecord(value.floating?.[id])&&!assigned.has(id)){
      result.floating[id]=safeFloatRect(id,value.floating[id]);result.lastFloat[id]={...result.floating[id]};assigned.add(id);
    }
  }
  for(const id of Array.isArray(value.floatOrder)?value.floatOrder:[])if(result.floating[id]&&!result.floatOrder.includes(id))result.floatOrder.push(id);
  for(const id of Object.keys(result.floating))if(!result.floatOrder.includes(id))result.floatOrder.push(id);
  result.closedFloating=[...new Set((Array.isArray(value.closedFloating)?value.closedFloating:[]).filter(id=>result.hidden.includes(id)&&result.lastFloat[id]))];
  for(const zone of workspaceZones) {
    result.zones[zone]=[];
    for(const id of Array.isArray(value.zones?.[zone])?value.zones[zone]:[]) {
      if(ids().includes(id)&&!assigned.has(id)){result.zones[zone].push(id);assigned.add(id);}
    }
  }
  // A partial/corrupt preference must never make a panel inaccessible.
  for(const id of ids())if(!assigned.has(id)){
    if(workspacePanels[id].defaultVisible===false)result.hidden.push(id);
    else result.zones[workspacePanels[id].home].push(id);
  }
  for(const zone of workspaceZones)result.active[zone]=result.zones[zone].includes(value.active?.[zone])?value.active[zone]:result.zones[zone][0]||null;
  for(const id of ids())result.lastZone[id]=workspaceZones.find(zone=>result.zones[zone].includes(id))||
    (workspaceZones.includes(value.lastZone?.[id])?value.lastZone[id]:workspacePanels[id].home);
  for(const [key,min,max] of [['left',180,520],['right',220,580],['bottom',150,700],['project',180,700]]) {
    if(Number.isFinite(value.sizes?.[key]))result.sizes[key]=number(value.sizes[key],0,min,max);
  }
  return result;
}

export const namedWorkspaceKey='atelier-motion.workspace.layouts.1';
export const workspaceLayoutNameLimit=48;
export function normalizeWorkspaceLayoutName(value){
  const name=typeof value==='string'?value.trim():'';
  return name.length<=workspaceLayoutNameLimit&&!/[\r\n]/.test(name)?name:'';
}

export function normalizeNamedWorkspaceLayouts(value){
  if(value?.version!==1||!Array.isArray(value.layouts))return [];
  const layouts=[],names=new Set();
  for(const entry of value.layouts){
    const name=normalizeWorkspaceLayoutName(entry?.name);
    if(!name||names.has(name)||entry.layout?.version!==2)continue;
    const snapshot={name,layout:normalizeWorkspace(entry.layout)},preview=entry.preview;
    if(Number.isFinite(preview?.height)&&preview.height>0&&typeof preview.collapsed==='boolean'){
      snapshot.preview={height:preview.height,collapsed:preview.collapsed};
    }
    layouts.push(snapshot);names.add(name);
  }
  return layouts;
}

export function panelZone(layout,id) {return workspaceZones.find(zone=>layout.zones[zone].includes(id))||null;}

export function moveWorkspacePanel(layout,id,zone,index=Infinity) {
  const next=normalizeWorkspace(layout);
  if(!ids().includes(id)||!workspaceZones.includes(zone))return next;
  for(const source of workspaceZones) {
    next.zones[source]=next.zones[source].filter(panel=>panel!==id);
    if(next.active[source]===id)next.active[source]=next.zones[source][0]||null;
  }
  next.hidden=next.hidden.filter(panel=>panel!==id);
  if(next.floating[id])next.lastFloat[id]={...next.floating[id]};
  delete next.floating[id];next.floatOrder=next.floatOrder.filter(panel=>panel!==id);next.closedFloating=next.closedFloating.filter(panel=>panel!==id);
  next.zones[zone].splice(Math.max(0,Math.min(next.zones[zone].length,Number.isFinite(index)?Math.floor(index):next.zones[zone].length)),0,id);
  next.active[zone]=id;next.lastZone[id]=zone;next.preset='custom';
  return next;
}

export function closeWorkspacePanel(layout,id) {
  const next=normalizeWorkspace(layout),zone=panelZone(next,id);
  if(!ids().includes(id)||(!zone&&!next.floating[id]))return next;
  if(zone){
    next.zones[zone]=next.zones[zone].filter(panel=>panel!==id);
    next.active[zone]=next.zones[zone].includes(next.active[zone])?next.active[zone]:next.zones[zone][0]||null;
    next.lastZone[id]=zone;
  }else{
    next.lastFloat[id]={...next.floating[id]};delete next.floating[id];next.floatOrder=next.floatOrder.filter(panel=>panel!==id);next.closedFloating.push(id);
  }
  next.hidden.push(id);next.preset='custom';
  return next;
}

export function showWorkspacePanel(layout,id) {
  const next=normalizeWorkspace(layout);
  if(!ids().includes(id))return next;
  if(next.floating[id])return raiseFloatingPanel(next,id);
  if(next.closedFloating.includes(id))return floatWorkspacePanel(next,id,next.lastFloat[id]);
  const zone=panelZone(next,id);
  if(zone){next.active[zone]=id;return next;}
  return moveWorkspacePanel(next,id,next.lastZone[id]||workspacePanels[id].home);
}

export function resizeWorkspace(layout,key,size) {
  const next=copy(normalizeWorkspace(layout));
  if(['left','right','bottom','project'].includes(key)&&Number.isFinite(size))next.sizes[key]=Math.round(size);
  return normalizeWorkspace(next);
}

export function floatWorkspacePanel(layout,id,rect,bounds){
  const next=normalizeWorkspace(layout);if(!ids().includes(id))return next;
  const zone=panelZone(next,id);if(zone)next.lastZone[id]=zone;
  for(const source of workspaceZones){next.zones[source]=next.zones[source].filter(panel=>panel!==id);if(next.active[source]===id)next.active[source]=next.zones[source][0]||null;}
  next.hidden=next.hidden.filter(panel=>panel!==id);next.closedFloating=next.closedFloating.filter(panel=>panel!==id);
  const value=rect||next.floating[id]||next.lastFloat[id]||safeFloatRect(id);
  next.floating[id]=bounds?constrainFloatingRect(id,value,bounds):safeFloatRect(id,value);next.lastFloat[id]={...next.floating[id]};
  next.floatOrder=next.floatOrder.filter(panel=>panel!==id);next.floatOrder.push(id);next.preset='custom';return next;
}

export function raiseFloatingPanel(layout,id){
  const next=normalizeWorkspace(layout);if(!next.floating[id])return next;
  next.floatOrder=next.floatOrder.filter(panel=>panel!==id);next.floatOrder.push(id);return next;
}

export function moveFloatingPanel(layout,id,rect,bounds){
  const next=normalizeWorkspace(layout);if(!next.floating[id])return next;
  next.floating[id]=bounds?constrainFloatingRect(id,rect,bounds):safeFloatRect(id,rect);next.lastFloat[id]={...next.floating[id]};next.preset='custom';return next;
}

export function recoverFloatingPanels(layout,bounds){
  const next=normalizeWorkspace(layout);
  for(const id of Object.keys(next.lastFloat))next.lastFloat[id]=constrainFloatingRect(id,next.lastFloat[id],bounds);
  for(const id of Object.keys(next.floating)){next.floating[id]=constrainFloatingRect(id,next.floating[id],bounds);next.lastFloat[id]={...next.floating[id]};}
  return next;
}

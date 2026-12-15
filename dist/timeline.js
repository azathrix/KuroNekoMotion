import {rebakeContacts} from './kinematics.js';
import {curveId,curveOptions,compareMarkup,propertyPoints,comparisonSeries,comparisonScale,comparisonValue,comparisonOffsets,shiftedComparisonValue} from './curve-comparison.js';
import {curveSignature,createCurveCache,tangentSegments,tangentMode,setTangentMode,dragTangent,tangentMarkup,paintTangents} from './timeline-curves.js';
import {detailKeys,automaticBones,moveRecordedKeys,requiresContactBake,editTiming,evenTimes,mapTime,TIMING_EPS} from './timing.js';
import {timelineRows,trackPreferences,detailTracks,laneRef,rangeKeys,boxKeys,keySlice} from './timeline-tracks.js';
import {keyedFields,poseFields,samplePose,createTrackSampler,getLayerTextureId} from './engine.js';
import {inAppearance} from './mesh-motion.js';
import {icon} from './icons.js';
import {nodeIcons} from './asset-model.js';
import {isInstanceChild,isSceneInstance,isSpatialNode,instancePlacementParents} from './scene-guards.js';
import {openContextMenu,closeContextMenu} from './context-menu.js';
import {openEasingEditor,easingNames} from './easing-ui.js';
import {getClipTrackSegments,resolveSourceClip,addClipTrackSegment,updateClipTrackSegment,removeClipTrackSegment,upgradeBindingToClipTrack,clipDragPatch,evaluateClipSegmentElapsed,defaultSourceClip} from './clip-track.js';
import {refreshSceneInstances} from './scene-model.js';
import {getImageTrack,getLayerAppearance,paintImageCrop} from './image-tracks.js';
import {RESOURCE_MIME} from './resource-model.js';
import {effectLimits} from './fx.js';

const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
const cap=(v,min,max)=>Math.max(min,Math.min(max,v));
const exact=(v,w)=>Math.abs(v-w)<TIMING_EPS;
const sec=t=>String(+t.toFixed(5));
const ref=(boneId,time,layerId)=>layerId?{boneId,time,layerId}:{boneId,time};
const match=(a,b)=>a.boneId===b.boneId&&a.kind===b.kind&&a.target===b.target&&a.field===b.field&&a.layerId===b.layerId&&a.time===b.time;
const imageSlot=layerId=>'image\0'+layerId;
const keyTrack=item=>item.kind&&!item.field?JSON.stringify([item.kind,item.boneId,item.target]):item.field?item.boneId+'\0'+item.field:item.layerId?imageSlot(item.layerId):item.boneId;
const ordinaryImage=layer=>layer&&!layer.surface&&!layer.skin&&!layer.carrier;
const effectNode=node=>node?.kind==='emitter'||node?.kind==='trail';
const fxLabel=node=>node.kind==='emitter'?'粒子发射':'拖尾采样';

export function dragEffectWindow(window,duration,edge,delta,fps=0){
  const shift=time=>delta===0?time:fps?Math.round((time+delta)*fps)/fps:time+delta;
  const {start,end,cutoff}=window;
  if(edge==='start')return {...window,start:cap(shift(start),0,end)};
  if(edge==='end')return {...window,end:cap(shift(end),start,cutoff??duration)};
  if(edge==='cutoff')return {...window,cutoff:cap(shift(cutoff),end,duration)};
  const last=cutoff??end;
  const next=cap(shift(start),0,Math.max(0,duration-(last-start))),offset=next-start;
  const stop=cap(end+offset,next,duration);
  return {start:next,end:stop,...(cutoff===undefined?{}:{cutoff:cap(cutoff+offset,stop,duration)})};
}

// Pack the draggable parts separately when authored intervals overlap.
// A zero-duration marker and the cutoff grip also need a little hit space.
export function effectWindowSlots(windows,hitTime){
  const ends=[];
  return {slots:windows.map(window=>{
    const left=window.start-(window.start===window.end?hitTime:0);
    const right=Math.max(window.end,window.start+hitTime,window.cutoff===undefined?0:window.cutoff+hitTime*.2);
    const slot=ends.findIndex(end=>end<=left),index=slot<0?ends.length:slot;
    ends[index]=right;
    return index;
  }),count:ends.length};
}

const fxPct=(value,duration)=>100*value/duration+'%';
function fxTimes(window,node){
  const {start,end,cutoff}=window,point=start===end;
  const label=point?(node.kind==='emitter'?'瞬发':'零时长'):fxLabel(node);
  const timing=point?`${sec(start)} s`:`${sec(start)} – ${sec(end)} s`;
  const tail=cutoff===undefined?(point&&node.kind==='trail'?'':' · 停止后自然消散'):` · 硬截断 ${sec(cutoff)} s`;
  return {point,label,timing,summary:`${label} · ${timing}${tail}`};
}
function fxWindowMarkup(window,index,slot,node,duration,reason){
  const {start,end,cutoff}=window,{point,label,summary}=fxTimes(window,node);
  const name=esc(node.name||node.id),readonly=reason?' aria-disabled="true"':'';
  const meaning=point?(node.kind==='emitter'?'&#10;按节点的瞬时发射数生成粒子。':'&#10;零时长拖尾没有采样区间。'):'';
  const hint=reason||'拖动块身移动 · 两端调整时段 · 右键管理';
  const grip=(edge,title)=>`<button type="button" class="t-fx-grip" data-fx-edge="${edge}" title="${esc(title)}" aria-label="${name} · ${esc(title)}"${readonly}></button>`;
  return `<div class="t-fx-window${point?' is-point':''}${reason?' is-readonly':''}" data-fx-window="${index}" style="--fx-slot:${slot};--fx-start:${fxPct(start,duration)};--fx-length:${fxPct(end-start,duration)};--fx-end:${fxPct(end,duration)};--fx-cutoff:${fxPct(cutoff??end,duration)};--fx-tail:${fxPct((cutoff??end)-end,duration)}">
    ${cutoff===undefined?'':`<i class="t-fx-tail"></i>${grip('cutoff',`硬截断 ${sec(cutoff)} s · ${reason||'拖动调整'}`)}`}
    <div class="t-fx-block"><button type="button" class="t-fx-body" data-fx-edge="move" title="${name} · ${esc(summary)}${meaning}&#10;${esc(hint)}" aria-label="${name} · ${esc(summary)}"${readonly}><span data-fx-duration="${+(end-start).toFixed(3)} s">${label}</span></button>
    ${grip('start',`开始 ${sec(start)} s · ${reason||'拖动调整'}`)}${grip('end',`停止 ${sec(end)} s · ${reason||'拖动调整'}`)}</div></div>`;
}
// Selection may include thousands of keys outside the current viewport.
// Resolve to actual authored times before indexing. Some baked pairs are
// closer than the editing tolerance and must still be independently pickable.
function selectedTimes(items){
  const tracks=new Map();
  function add(id,time){
    if(!tracks.has(id))tracks.set(id,new Set());
    tracks.get(id).add(time);
  }
  for(const k of items)add(keyTrack(k),k.time);
  return {add,has:(id,time)=>tracks.get(id)?.has(time)||false};
}
const compact=(values)=>[...new Set(values)];
const nodeChannels=new Set(['sx','sy','opacity']);
const channelNames={rotation:'旋转',x:'位移 X',y:'位移 Y',sx:'缩放 X',sy:'缩放 Y',opacity:'透明度'};

// Track views are presentation only: the clip and time-range operations retain
// their existing scope. Local locked tracks remain visible so they can be found.
function timelineTrackView(project,{mode='editable',selectedId,query=''}={}){
  const nodes=project.bones||[],search=query.trim().toLowerCase();
  const placements=instancePlacementParents(project);
  let branch;
  if(mode==='branch'){
    branch=new Set(nodes.some(n=>n.id===selectedId)?[selectedId]:[]);
    for(const id of branch)for(const n of nodes)if(n.parent===id)branch.add(n.id);
  }
  const tracks=nodes.filter(n=>isSpatialNode(n)&&!placements.has(n.id));
  const visible=tracks.filter(n=>(mode==='all'||(branch?branch.has(n.id):!isInstanceChild(n)&&inAppearance(n,project.appearance)))&&(!search||(n.id+' '+n.name).toLowerCase().includes(search)));
  return {visible,total:tracks.length,inherited:tracks.filter(isInstanceChild).length};
}
export function visibleTimelineNodes(project,options){
  return timelineTrackView(project,options).visible;
}
export function timelineSourceScenes(project){
  const ids=new Set();
  return (project.bones||[]).filter(isSceneInstance).filter(n=>{
    const id=n.sceneInstance.resourceId;if(ids.has(id))return false;ids.add(id);return true;
  }).map(n=>({id:n.sceneInstance.resourceId,name:project.sceneLibrary?.[n.sceneInstance.resourceId]?.name||project.sceneLibrary?.[n.sceneInstance.resourceId]?.scene?.name||n.name}));
}

// Pure channel helpers keep curve drawing, direct manipulation and labels in sync.
export function curveValue(key,channel){
  const value=key?.[channel];
  return Number.isFinite(value)?value:nodeChannels.has(channel)?1:0;
}
export function curveDomain(values,channel){
  let lo=Infinity,hi=-Infinity;
  for(const v of values)if(Number.isFinite(v)){lo=Math.min(lo,v);hi=Math.max(hi,v);}
  if(lo===Infinity)lo=hi=curveValue(null,channel);
  const mid=(lo+hi)/2,span=hi-lo;
  // Fractional channels auto-fit small changes. A flat curve keeps useful drag sensitivity.
  const minimum=nodeChannels.has(channel)?(span>1e-8?.01:channel==='opacity'?1:Math.max(.1,Math.abs(mid)*.4)):channel==='rotation'?10:20;
  return {mid,scale:Math.max(minimum,span*1.35)};
}
export function formatCurveValue(value,channel){
  const v=curveValue({[channel]:value},channel);
  if(channel==='opacity')return +(v*100).toFixed(2)+'%';
  if(channel==='sx'||channel==='sy')return +v.toFixed(4)+'×';
  return +v.toFixed(2)+(channel==='rotation'?'°':' px');
}
export function dragCurveValue(key,channel,dy,scale,height){
  const value=curveValue(key,channel)-dy*scale/Math.max(1,height);
  const rounded=+value.toFixed(nodeChannels.has(channel)?5:3);
  return channel==='opacity'?cap(rounded,0,1):channel==='sx'||channel==='sy'?cap(rounded,.001,100):rounded;
}
// Share regular pose samples across visible tracks, adding exact authored
// boundaries per track so hold segments are vertical rather than slanted.
export function curveTrackPoints(project,animation,id,channel,basePoses){
  const duration=animation.duration,keys=(animation.tracks?.[id]||[]).filter(k=>!k.channels||k.channels.includes(channel)).sort((a,b)=>a.time-b.time);
  const sample=createTrackSampler(project,animation,id);
  const authored=new Set(keys.map(k=>k.time));
  const regular=basePoses||Array.from({length:121},(_,i)=>({time:i*duration/120}));
  const points=regular.filter(p=>!authored.has(p.time)).map(({time,pose})=>({time,value:curveValue(pose?pose[id]:sample(time),channel),order:0}));
  for(let i=0;i<keys.length;i++){
    const key=keys[i],previous=keys[i-1]||(animation.loop?keys.at(-1):null);
    // A duration key is authored at the end of the outgoing cycle. Runtime
    // playback wraps at duration, but its graph must meet that actual key.
    const value=animation.loop&&key.time===duration?curveValue(key,channel):curveValue(sample(key.time),channel);
    if(key.time>0&&(previous?.fieldEasing?.[channel]?.easing??previous?.easing)==='step')points.push({time:key.time,value:curveValue(previous,channel),order:-1});
    points.push({time:key.time,value,order:0});
  }
  return points.sort((a,b)=>a.time-b.time||a.order-b.order).map(({time,value})=>({time,value}));
}
// Reconcile the window around the live button. Moving it into a fragment
// would blur the focused key or detach the button used by a curve gesture.
export function replaceKeysAroundButton(holder,newChildren,button){
  const indexOf=element=>{
    const {ki,point,imageKey}=element.dataset||{};
    return Number(ki??point??imageKey);
  };
  const index=indexOf(button),doc=holder.ownerDocument;
  const before=doc.createDocumentFragment(),after=doc.createDocumentFragment();
  for(const child of [...newChildren]){
    const value=indexOf(child);
    if(value===index)continue;
    (value>index?after:before).appendChild(child);
  }
  for(const child of [...holder.childNodes])if(child!==button)child.remove();
  button.before(before);
  button.after(after);
}

const btn=(id,desc,ic,label='')=>`<button id="${id}" title="${desc}" aria-label="${desc}" type="button">${icon(ic,15)}${label?`<span>${label}</span>`:''}</button>`;
export function createTimeline({controller,state,project,clip,seek,refresh,updateTransport,edit,commit,commands,toast,modal,closeDialog,rig,onDrag,insert,editSource,onViewChange,
  onImageSelect,onImageDrop,onImageBlank,isImageDrag,getTextureImages,editable=()=>true,contextMenu=openContextMenu}){
  let selected=[],pinned=[],range=null,clipboard=[],drag=null,zoom=1,fps=24,snap=false,filter='',loopRange=false,channel='rotation',trackView='editable',showPhases=false;
  let lastId='',lastDoc='',oldDuration=0,anchor=null,branchRoot=null,branchSelection=null;
  let prefs=trackPreferences(),restoring=false,revealId=null,lanes=[],pinPane=null,lastMode=null,selectionIndex=selectedTimes([]);
  const host=$('timelineTracks'), panel=$('timelinePanel');
  // Reuse the decoded preview textures. Embedding an atlas URL in every cell
  // would multiply the source bytes by the number of keys at each redraw.
  function paintThumbnails(scope){
    const images=getTextureImages?.();if(!images)return;
    for(const canvas of scope.querySelectorAll('canvas[data-image-thumb]')){
      const {imageThumb,imageIndex,imageLayerId}=canvas.dataset;
      const image=images[imageThumb],meta=project().textures[imageThumb];
      const frame=imageIndex===undefined?project().layers.find(l=>l.id===imageLayerId):getImageTrack(clip(),imageLayerId)[+imageIndex];
      if(frame)paintImageCrop(canvas,image,meta,frame.rect);
    }
  }
  // Keep the track buttons and lanes in the DOM for keyboard selection,
  // search and drop targets. Dense clips only need key buttons near the view.
  const initialScroll={scrollTop:0,scrollLeft:0,pinScroll:0};
  let keyWindow=null,pendingScroll=null,restoredViewport=null,trackWidth=0;
  let lastGridScroll=initialScroll;
  const gridVisible=()=>host.clientWidth>0&&host.clientHeight!==0;
  const liveGridScroll=()=>({scrollTop:host.scrollTop,scrollLeft:host.scrollLeft,pinScroll:pinPane?.scrollTop??0});
  function readGridScroll(){
    if(gridVisible())lastGridScroll=liveGridScroll();
    return lastGridScroll;
  }
  function restoreGridScroll({scrollTop,scrollLeft,pinScroll}){
    if(!gridVisible())return false;
    host.scrollTop=scrollTop;host.scrollLeft=scrollLeft;
    if(pinPane){pinPane.scrollTop=pinScroll;pinPane.scrollLeft=host.scrollLeft;}
    lastGridScroll=liveGridScroll();
    return true;
  }
  function applyPendingScroll(){
    if(pendingScroll&&restoreGridScroll(pendingScroll)){
      pendingScroll=null;
      updateKeyWindow();
    }
  }
  function updateKeyWindow(repaint=false){
    if(!keyWindow)return;
    const {holders,draw,painted,protectedKeys,fixedCount}=keyWindow;
    const ruler=host.querySelector('[data-ruler]'),lane=ruler?.getBoundingClientRect();
    const frame=host.getBoundingClientRect(),heading=ruler?.previousElementSibling?.offsetWidth||0;
    const unit=96; // Overscan in CSS pixels. Small scroll increments keep the same mounted keys.
    const start=lane?.width?Math.floor((frame.left+heading-lane.left)/unit)*unit-unit:0;
    const end=lane?.width?Math.ceil((frame.left+host.clientWidth-lane.left)/unit)*unit+unit:0;
    const view=lane?.width?{start:start/lane.width*clip().duration,end:end/lane.width*clip().duration}:null;
    const previousView=keyWindow.view;
    const scrolled=view?.start!==previousView?.start||view?.end!==previousView?.end;
    keyWindow.view=view;
    if(view&&drag?.kind==='key'&&drag.changed)view.shift=drag.delta;
    // Image lanes, transform curves and ordinary tracks have different heights.
    const rowAt=(y,left,right)=>{
      while(left<right){
        const mid=(left+right)>>>1;
        if(holders[mid].closest('.t-row').offsetTop<=y)left=mid+1;else right=mid;
      }
      return left-1;
    };
    const needed=new Set();
    function include(view,lo,hi){
      if(!view||hi<=lo)return;
      // Keep short lists keyboard-navigable across distant rows. Dense lanes
      // still use the horizontal time window even when every row is mounted.
      if(hi-lo<=24){for(let i=lo;i<hi;i++)needed.add(i);return;}
      const start=Math.max(lo,rowAt(view.scrollTop,lo,hi)-2),end=Math.min(hi,rowAt(view.scrollTop+view.clientHeight,lo,hi)+3);
      for(let i=start;i<end;i++)needed.add(i);
    }
    include(pinPane,0,fixedCount);include(host,fixedCount,holders.length);
    for(const i of painted.keys()){
      if(needed.has(i))continue;
      if(holders[i].contains(document.activeElement)||holders[i].contains(drag?.key||null)){
        if(repaint===true)needed.add(i);continue;
      }
      holders[i].replaceChildren();painted.delete(i);protectedKeys.delete(i);
    }
    const focused=document.activeElement;
    for(const i of needed){
      const holder=holders[i];
      let held=null;
      if(drag?.value!=null&&drag.key?.parentElement===holder)held=drag.key;
      else if(focused?.parentElement===holder&&focused.matches('[data-ki],[data-point],[data-image-key]'))held=focused;
      const previousHeld=protectedKeys.get(i);
      if(!repaint&&!scrolled&&painted.has(i)&&(!previousHeld||previousHeld===held))continue;
      const next=draw[i](holder.parentElement,view),previous=painted.get(i);
      if(!painted.has(i))holder.nextElementSibling.style.left=100*state.time/clip().duration+'%';
      if(next===previous&&!previousHeld)continue;
      if(!repaint&&held){
        const template=holder.ownerDocument.createElement('template');
        template.innerHTML=Array.isArray(next)?next.join(''):next;
        replaceKeysAroundButton(holder,template.content.childNodes,held);
        painted.set(i,next);protectedKeys.set(i,held);
        if(holder.parentElement.dataset.imageLayer)paintThumbnails(holder);
        continue;
      }
      protectedKeys.delete(i);
      // A beat often changes just one button per visible row. Keep adjacent
      // keys mounted. Rebuild the whole row for structural or broad changes.
      if(!previousHeld&&Array.isArray(next)&&Array.isArray(previous)&&next.length===previous.length){
        const changed=[];
        for(let j=0;j<next.length;j++)if(next[j]!==previous[j])changed.push(j);
        if(changed.length<=next.length/4){
          for(const j of changed)holder.children[j].outerHTML=next[j];
          painted.set(i,next);continue;
        }
      }
      holder.innerHTML=Array.isArray(next)?next.join(''):next;painted.set(i,next);
      if(holder.parentElement.dataset.imageLayer)paintThumbnails(holder);
    }
  }
  function syncScroll(){
    if(pinPane&&pinPane.scrollLeft!==host.scrollLeft)pinPane.scrollLeft=host.scrollLeft;
    updateKeyWindow();
    readGridScroll();
    if(drag?.kind==='key'&&drag.changed){
      drag.scrolled=true;
      collectKeyPreview(drag);
      paintKeyPreview(drag);
    }
  }
  host.addEventListener('scroll',syncScroll,{passive:true});
  host.addEventListener('focusout',e=>{
    const current=keyWindow;
    if(current&&e.target.parentElement?.hasAttribute('data-track-keys'))queueMicrotask(()=>{
      if(keyWindow===current)updateKeyWindow();
    });
  });
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>{
    trackWidth=host.clientWidth;
    if(pendingScroll)applyPendingScroll();
    else updateKeyWindow();
  }).observe(host);
  host.setAttribute('tabindex','-1');host.setAttribute('aria-label','动画时间轴');
  const tools=document.createElement('div');tools.className='time-tools';
  panel.insertBefore(tools,$('phaseRail'));
  tools.innerHTML=`<div class="t-group t-track-view"><select id="trackView" aria-label="轨道显示范围" title="筛选只改变显示；时间选区仍对应整个动作"><option value="editable">可编辑轨道</option><option value="branch">选中分支</option><option value="all">全部轨道</option></select>${btn('trackKeyed','仅显示当前动作含键、Clip 或特效时段的轨道','key','仅有键')}<span id="trackCount"></span><button type="button" id="trackReturn" hidden>返回筛选</button></div><div id="timelineKeyActions" class="t-group t-actions" hidden>${btn('selMove','移动所选关键帧…','move-keys','移帧')}${btn('selCopy','复制关键帧 · Ctrl C','copy')}${btn('selPaste','从播放头粘贴 · Ctrl V','file')}${btn('selDelete','删除选中关键帧 · Delete','trash')}
  <select id="selEase" aria-label="批量修改插值"><option value="">插值</option><option value="step">保持</option><option value="smooth">平滑</option><option value="linear">线性</option><option value="bezier">自定义缓动…</option></select><span id="keyStats"></span></div>
  <div class="t-group t-range-tools">${btn('editRange','设置区间与局部变速','curve','区间变速')}<button id="selectSpan" title="设置预览选区 · 也可按住 Shift 拖动标尺">设置选区</button>${btn('spanLoop','循环预览选区 · 按播放开始','loop','循环选区')}${btn('clearSpan','清除预览选区 · Esc','x','清除选区')}</div>
  <div class="t-group">${btn('togglePhases','展开或收起阶段栏','chevron-down')}${btn('tagsEdit','编辑动作阶段与游戏事件','key','阶段与事件')}${btn('footEdit','编辑脚底约束','ground','接地约束')}</div>
  <div class="t-group t-last"><select id="channel" aria-label="曲线通道"><option value="rotation">旋转 °</option><option value="x">位移 X</option><option value="y">位移 Y</option><option value="sx" data-layer-channel>缩放 X ×</option><option value="sy" data-layer-channel>缩放 Y ×</option><option value="opacity" data-layer-channel>透明度 %</option></select>
  <button type="button" id="compareCurves" title="选择数值曲线，锁定后叠看">对照</button>
  <select id="gridFps" aria-label="时间轴帧率" title="步进和吸附的帧率">${[12,15,24,25,30,48,60].map(x=>`<option ${x===24?'selected':''} value="${x}">${x} fps</option>`).join('')}</select>
  ${btn('gridSnap','吸附到帧','magnet','吸附')}${btn('zoomLess','缩小时间轴','zoom-out')}<button id="zoomReset" title="重置时间轴缩放">1×</button>${btn('zoomMore','放大时间轴','zoom-in')}</div>`;
  const bars=$('phaseRail');
  $('togglePhases').onclick=()=>{showPhases=!showPhases;phases();updateTransport();stats();onViewChange?.();};
  function halt(){state.playing=false;updateTransport();}
  const editHint='请先完成骨骼绑定或当前操作，再选择动作进行编辑。';
  function requireEditing(){if(editable())return true;toast(editHint,true);return false;}
  function commitEditing(label,change){if(!requireEditing())return false;return commit(label,change);}
  let comparing=false,activeCurve=null,comparison=null;
  const references=new Set(),overlays=new Set(),curveCache=createCurveCache(),tangentRows=new Map(),brokenTangents=new Set();
  const curveRef=(c,time)=>c.fx?laneRef(c.fx,time):c.property?{boneId:c.node.id,kind:'property',target:c.field,time}:{boneId:c.node.id,field:c.field,time};
  const comparedId=k=>curveId(k.boneId,k.field||k.target);
  const compareWritable=(c,automated)=>editable()&&!c.node.locked&&!isInstanceChild(c.node)&&!referenceLocked(c.node.id,c.field)&&
    (c.fx?!detailLocked(c.fx):c.property||!automated.has(c.node.id));
  const comparedTrack=(a,c)=>c.fx?detailKeys(a,c.fx):c.property?a.propertyTracks[c.node.id][c.field]:a.tracks[c.node.id];
  const carries=(key,c)=>c.property||c.fx||!key.channels||key.channels.includes(c.field);
  function updateCurveContacts(p,a,curves){
    if(!a.contactConstraints?.length)return;
    const edits=curves.filter(c=>!c.property&&!c.fx).map(c=>({animationId:a.id,type:'set_key',boneId:c.node.id,key:{channels:[c.field]}}));
    if(requiresContactBake(p,a,edits)){
      const result=rebakeContacts(p,a.id);
      a.tracks=result.animations.find(clip=>clip.id===a.id).tracks;
    }
  }
  function writeCurveEasing(track,point,c,values){
    if(c.property){
      delete point.curve;Object.assign(point,values);return;
    }
    if(!point.channels){
      // Keep the neutral samples supplied by a whole-pose key on other
      // authored channels when making its easing channel-specific.
      point.channels=poseFields.filter(f=>f===c.field||track.some(key=>keyedFields(key).includes(f)));
      for(const f of point.channels)point[f]=curveValue(point,f);
    }
    (point.fieldEasing??={})[c.field]=values;
  }
  function tangentData(c,time,y){
    const {field,property,keys,node}=c;
    const id=curveId(node.id,field);
    const writable=()=>compareWritable({...c,id},automaticBones(project(),clip()));
    if(!writable())return;
    const value=property?key=>key.value:key=>curveValue(key,field);
    const segments=tangentSegments(keys,keys.findIndex(key=>key.time===time),value,property?undefined:field);
    if(!segments.length)return;
    const modeKey=JSON.stringify([id,time]),doc=project(),a=clip(),revision=state.revision;
    return {id,segments,y,time,c,modeKey,mode:brokenTangents.has(modeKey)?'broken':tangentMode(segments),
      canWrite:()=>doc===project()&&a===clip()&&revision===state.revision&&state.timeline==='curves'&&writable()};
  }
  function writeTangents(data,segments,label){
    if(!data.canWrite())return false;
    const changed=segments.filter((segment,i)=>{
      const old=data.segments[i];
      return segment.easing==='bezier'&&(old.easing!=='bezier'||segment.curve.some((value,i)=>value!==old.curve[i]));
    });
    if(!changed.length)return false;
    const actionId=clip().id;
    return commitEditing(label,p=>{
      const a=p.animations.find(a=>a.id===actionId),track=comparedTrack(a,data.c);
      for(const {from,curve} of changed){
        const point=track.find(key=>key.time===from.time&&carries(key,data.c));
        if(!point)throw Error('曲线关键帧已改变，请重新选择。');
        writeCurveEasing(track,point,data.c,{easing:'bezier',curve});
      }
      updateCurveContacts(p,a,[data.c]);
    });
  }
  function tangentItems(data){
    return [
      {label:'对齐切线',checked:data.mode==='aligned',disabled:data.segments.length<2,action:()=>setMode('aligned')},
      {label:'断开切线',checked:data.mode==='broken',action:()=>setMode('broken')},
      {label:'水平切线',checked:data.mode==='flat',action:()=>setMode('flat')}
    ];
    function setMode(mode){
      if(!data.canWrite())return;
      if(mode==='broken'){brokenTangents.add(data.modeKey);render();return;}
      brokenTangents.delete(data.modeKey);
      if(!writeTangents(data,setTangentMode(data.segments,mode),mode==='flat'?'设置水平切线':'对齐曲线切线'))render();
    }
  }
  const referenceLocked=(id,field)=>comparing&&state.timeline==='curves'&&references.has(curveId(id,field));
  $('compareCurves').onclick=()=>{
    if(drag)finish(true);
    halt();comparing=!comparing;
    if(comparing){
      const item=selected[0];
      if(item?.field||item?.kind==='property'||item?.kind==='fx')activeCurve=curveId(item.boneId,item.field||item.target);
      host.scrollTop=0;
    }
    render();
  };
  function guarded(id,node=project().bones.find(b=>b.id===id),automated=automaticBones(project(),clip()),field=channel){
    return !node||isInstanceChild(node)||node.locked||automated.has(id)||referenceLocked(id,field);
  }
  function effectReadonly(node){
    return !effectNode(node)||isInstanceChild(node)?'引用子节点只读，请进入源场景编辑':node.locked?'节点已锁定，请先解锁':!editable()?editHint:'';
  }
  const imageLayer=id=>project().layers?.find(l=>l.id===id);
  const imageLocked=layer=>{
    const node=project().bones.find(n=>n.id===layer?.bone);
    return !ordinaryImage(layer)||!node||node.locked||layer.locked||isInstanceChild(node)||isInstanceChild(layer);
  };
  function detailLocked(row){
    if(!row.boneId)return false;
    const node=project().bones.find(n=>n.id===row.boneId);
    if(!node||node.locked||isInstanceChild(node))return true;
    if(row.kind==='fx'){
      if(referenceLocked(row.boneId,row.target))return true;
      const [scope]=JSON.parse(row.target);
      if(scope.startsWith('node:'))return scope!=='node:'+row.boneId;
      const layer=imageLayer(scope.slice(6));
      return !layer||layer.locked||layer.bone!==row.boneId||isInstanceChild(layer);
    }
    if(row.kind==='property'&&referenceLocked(row.boneId,row.target))return true;
    if(row.kind==='ik')return !!project().bones.find(n=>n.id===clip().ikTargets?.[row.boneId]?.upper)?.locked;
    if(row.kind==='material'||row.kind==='deform'){
      const layer=imageLayer(row.target);
      return !layer||layer.locked||layer.bone!==row.boneId||isInstanceChild(layer);
    }
    return false;
  }
  const keyLocked=k=>k.kind?detailLocked(k):k.layerId?imageLocked(imageLayer(k.layerId)):guarded(k.boneId,undefined,undefined,k.field||channel);
  function keyValue(k){
    if(k.kind==='event')return clip().events.find(m=>m.name===k.target&&Math.abs(k.time-m.time)<1e-12);
    const keys=k.kind?detailKeys(clip(),k):k.layerId?getImageTrack(clip(),k.layerId):clip().tracks[k.boneId];
    if(!keys?.length)return;
    let lo=0,hi=keys.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(keys[mid].time<k.time)lo=mid+1;else hi=mid;}
    if(keys[lo]?.time===k.time)return keys[lo];
    const prev=keys[lo-1],next=keys[lo];
    const closest=prev&&(!next||k.time-prev.time<next.time-k.time)?prev:next;
    return closest&&exact(closest.time,k.time)?closest:undefined;
  }
  let details,detailRows=[];
  const hiddenDetails=new Set(),expandedFields=new Set();
  const documentKey=doc=>[doc.id,doc.sceneLibraryId,doc.editorSceneResource].join('\u0000');
  function prepare(){
    const doc=project(),a=clip();
    const docKey=documentKey(doc);
    if(drag&&!currentGesture(drag)){
      drag.box?.remove();if(drag.frame)cancelAnimationFrame(drag.frame);gesture(null);
    }
    if(lastDoc!==docKey||lastId!==a.id||restoring){
      if(lastDoc!==docKey||restoring){
        if(!restoring)prefs=trackPreferences();
        clipboard=[];trackView='editable';branchRoot=null;branchSelection=null;lastTap=null;
      }
      const viewport=restoring&&restoredViewport?.clipId===a.id?restoredViewport:null;
      comparing=false;references.clear();overlays.clear();brokenTangents.clear();curveCache.clear();activeCurve=null;expandedFields.clear();hiddenDetails.clear();restoring=false;revealId=null;lastMode=null;
      lastDoc=docKey;lastId=a.id;reset();filter='';zoom=viewport?.zoom??1;anchor=null;
      pendingScroll=viewport?.scroll??initialScroll;restoredViewport=null;
    }else if(oldDuration!==a.duration){
      if(range&&range.end>a.duration+1e-6)range=null;
      if(!range)loopRange=false;
    }
    oldDuration=a.duration;
    const ids=new Set(doc.bones.map(b=>b.id));
    for(const set of [prefs.folded,prefs.fixed])for(const id of set)if(!ids.has(id))set.delete(id);
    const locks=new Map();
    selected=selected.filter(k=>{
      const id=keyTrack(k);if(!locks.has(id))locks.set(id,keyLocked(k));
      const point=!locks.get(id)&&keyValue(k);if(!point)return false;
      if(k.field&&!keyedFields(point).includes(k.field))return false;
      k.time=point.time;return true;
    });
    pinned=pinned.filter(id=>ids.has(id));
  }
  function reset(){clearKeys();range=null;loopRange=false;}
  function captureGrid(){
    const clipId=clip().id,shown=!restoring&&clipId===lastId&&documentKey(project())===lastDoc;
    return {fps,showPhases,fixed:[...prefs.fixed],folded:[...prefs.folded],keyed:prefs.keyed,
      viewport:{clipId,zoom:shown?zoom:1,...(shown?pendingScroll??readGridScroll():initialScroll)}};
  }
  function restoreGrid(grid){
    restoring=true;prefs=trackPreferences(grid);
    const view=grid?.viewport;
    const offset=value=>Number.isFinite(value)&&value>=0?value:0;
    restoredViewport=typeof view?.clipId==='string'?{
      clipId:view.clipId,zoom:Number.isInteger(view.zoom)&&view.zoom>=1&&view.zoom<=12?view.zoom:1,
      scroll:{scrollTop:offset(view.scrollTop),scrollLeft:offset(view.scrollLeft),pinScroll:offset(view.pinScroll)}
    }:null;
    fps=[...$('gridFps').options].some(option=>Number(option.value)===grid?.fps)?grid.fps:24;
    $('gridFps').value=String(fps);showPhases=grid?.showPhases===true;
  }
  function selection(){
    return {boneIds:compact([...pinned,...selected.map(k=>k.boneId).filter(Boolean)]),active:!!range,start:range?.start??0,end:range?.end??clip().duration};
  }
  function stats(){
    const hasPhases=(clip().phases||[]).length>0;
    $('togglePhases').classList.toggle('is-on',showPhases);$('togglePhases').setAttribute('aria-expanded',String(showPhases));$('togglePhases').disabled=!hasPhases;$('togglePhases').hidden=!hasPhases;
    $('trackView').value=trackView;
    $('trackKeyed').setAttribute('aria-pressed',String(prefs.keyed));
    $('trackReturn').hidden=!revealId;
    $('editRange').title='设置区间与局部变速';
    $('keyStats').textContent=selected.length?`${new Set(selected.map(keyTrack)).size} 轨 · ${selected.length} 键`:pinned.length?pinned.length+' 轨':'未选帧';
    $('timelineKeyActions').hidden=!selected.length&&!clipboard.length;
    $('selCopy').disabled=!selected.length;
    for(const id of ['selDelete','selEase','selMove'])$(id).disabled=!editable()||!selected.length;
    if(selected.some(k=>k.layerId))$('selEase').disabled=true;
    if(selected.some(k=>k.kind&&k.kind!=='fx')){
      for(const id of ['selCopy','selDelete','selEase'])$(id).disabled=true;
      if(editable()&&comparison&&selected.length===comparedSelection(comparison).length)$('selEase').disabled=false;
    }
    $('selPaste').disabled=!editable()||!canPaste();
    for(const [id,title] of Object.entries({selDelete:'删除选中关键帧 · Delete',selEase:'批量修改插值',selPaste:'从播放头粘贴 · Ctrl V'}))$(id).title=editable()?title:editHint;
    if(selected.some(k=>k.layerId))$('selEase').title='图片在下一张关键帧处切换';
    $('selEase').value='';
    $('selectSpan').textContent=range?`${range.start.toFixed(3)} – ${range.end.toFixed(3)} s`:'设置选区';
    $('selectSpan').classList.toggle('is-on',!!range);
    $('selectSpan').hidden=!range;
    $('spanLoop').setAttribute('aria-pressed',String(loopRange));
    $('clearSpan').disabled=!range;$('spanLoop').disabled=!range;
    $('clearSpan').hidden=!range;$('spanLoop').hidden=!range;
    $('spanLoop').title=loopRange?'选区循环已开启 · 按播放开始；点此关闭循环':'循环预览选区 · 按播放开始';
    $('gridSnap').setAttribute('aria-pressed',String(snap));
    $('zoomReset').textContent=zoom+'×';
    $('footEdit').hidden=!project().bones.some(b=>!b.kind||b.kind==='bone');
    $('footEdit').disabled=!editable();$('footEdit').title=editable()?'编辑脚底约束':editHint;
    $('tagsEdit').title=editable()?'编辑动作阶段与游戏事件':'查看动作阶段与游戏事件 · 点击标记定位预览';
    $('channel').hidden=state.timeline!=='curves';
    $('compareCurves').hidden=state.timeline!=='curves';
    $('compareCurves').setAttribute('aria-pressed',String(comparing));
    $('channel').value=channel;
    $('channel').querySelectorAll('[data-layer-channel]').forEach(el=>{el.disabled=project().renderMode!=='layers';});
    $('zoomLess').disabled=zoom<=1;$('zoomMore').disabled=zoom>=12;
  }
  function imageButtons(layer,keys,locked,duration,appearance,view){
    const doc=project(),stateId=getLayerAppearance(doc,layer,appearance).id;
    const until=keys[0]?.time??duration,texture=getLayerTextureId(doc,layer,appearance),meta=doc.textures[texture];
    // Show the held base crop without creating an editable key at time zero.
    const base=until<=0||view&&until<view.start?'':!meta||meta.placeholder?'<span class="t-image-empty">拖入图片或贴图</span>':
      `<span class="t-image-base" style="width:${until/duration*100}%" title="${esc(layer.name)} · 基础图"><canvas width="64" height="48" data-image-thumb="${esc(texture)}" data-image-layer-id="${esc(layer.id)}"></canvas><span>基础图</span></span>`;
    return base+keySlice(keys,view,true).map(([key,index])=>{
      const texture=key.textureOverrides?.[stateId]||key.texture;
      const name=key.empty?'透明空帧':esc(doc.textures[texture]?.name||texture);
      const length=(keys[index+1]?.time??duration)-key.time,picked=selectionIndex.has(imageSlot(layer.id),key.time);
      const info=name+' · '+sec(key.time)+' s · 停留 '+sec(length)+' s';
      const handle=index&&!locked?'<i data-image-edge title="拖动分界线调整上一张图片的停留时间"></i>':'';
      return `<button type="button" class="t-image-cell${picked?' picked':''}${locked?' frozen':''}${!length?' end':''}" data-image-key="${index}"${key.empty?' data-image-empty':''} style="left:${key.time/duration*100}%;width:${length/duration*100}%" aria-pressed="${picked}" aria-label="${info}" title="${info}${locked?' · 只读':'&#10;拖动移帧 · Ctrl 多选 · 右键操作'}" ${locked?'disabled':''}>
        <canvas width="56" height="44" data-image-thumb="${esc(texture)}" data-image-index="${index}" data-image-layer-id="${esc(layer.id)}" aria-hidden="true"></canvas>
        <span>${name}</span><small>${sec(length)} s</small>${handle}</button>`;
    }).join('');
  }
  function stickyHeight(){
    const events=host.querySelector('.t-events');
    return (host.querySelector('.t-ruler')?.offsetHeight||0)+(events&&getComputedStyle(events).position==='sticky'?events.offsetHeight:0)+(pinPane?.offsetHeight||0);
  }
  function viewAnchor(){
    if(!host.scrollTop)return null;
    const top=host.scrollTop+stickyHeight();
    for(const row of host.querySelectorAll('.t-sheet > [data-row-id]')){
      if(row.offsetTop+row.offsetHeight>top)return {id:row.dataset.rowId,offset:(top-row.offsetTop)/row.offsetHeight};
    }
  }
  function render(){
    const a=clip(),doc=project(),curve=state.timeline==='curves',d=a.duration;
    const before=lastMode&&lastMode!==state.timeline?viewAnchor():null;
    lastMode=state.timeline;
    if(doc.renderMode!=='layers'&&nodeChannels.has(channel))channel='rotation';
    // Keep the displayed branch stable while picking its own tracks. A node
    // selection made elsewhere in the editor establishes a new branch scope.
    if(trackView==='branch'){
      if(branchSelection!==state.selected||!doc.bones.some(n=>n.id===branchRoot))branchRoot=state.selected;
      branchSelection=state.selected;
    }
    const {visible:scope,total,inherited}=timelineTrackView(doc,{mode:trackView,selectedId:branchRoot,query:filter});
    $('trackCount').title=trackView==='editable'&&inherited?`已隐藏 ${inherited} 条引用子轨道；切换“全部轨道”可只读查看`:trackView==='branch'?`分支：${doc.bones.find(n=>n.id===branchRoot)?.name||'未选择'} · 当前显示 / 全部轨道`:'当前显示 / 全部轨道';
    // Read scroll positions together, before writing the headings. On a tab
    // change do not force the outgoing document to lay out one final time.
    const scroll=pendingScroll??readGridScroll();
    const desired=d*82/(Math.max(380,(trackWidth||host.clientWidth)-220)*zoom);
    const unit=10**Math.floor(Math.log10(desired));
    const step=unit*[1,1.5,2,2.5,3,4,5,6,8,10].find(m=>m*unit>=desired);
    const n=d/step;
    const ticks=Array.from({length:Math.ceil(n-.52)},(_,i)=>`<i style="left:${100*i/n}%">${(step*i).toFixed(step<.001?4:step<.01||Math.abs(step*100-Math.round(step*100))>1e-6?3:2)}</i>`).join('');
    const pictures=new Map();
    const withImages=new Set();
    for(const layer of doc.layers||[]){
      if(!ordinaryImage(layer))continue;
      const keys=getImageTrack(a,layer.id);
      if(!keys.length&&(prefs.keyed||layer.bone!==state.selected||layer.instanceOwner||!onImageDrop))continue;
      if(!pictures.has(layer.bone))pictures.set(layer.bone,[]);
      pictures.get(layer.bone).push({layer,keys});if(keys.length)withImages.add(layer.bone);
    }
    details=detailTracks(doc,a);detailRows=[];
    const eligible=prefs.keyed?scope.filter(n=>a.tracks[n.id]?.length||a.effects?.[n.id]?.length||withImages.has(n.id)||details.groups.has(n.id)||details.starts.has(n.id)):scope;
    const searching=!!filter.trim(),rows=timelineRows(doc,eligible,{...prefs,searching,revealId});
    const visible=new Set(rows.filter(r=>!r.contextOnly).map(r=>r.node.id));
    pinned=pinned.filter(id=>visible.has(id));
    selected=selected.filter(k=>!k.boneId||visible.has(k.boneId)||curve&&comparing&&(comparedId(k)===activeCurve||overlays.has(comparedId(k))));
    selectionIndex=selectedTimes(selected);
    $('trackCount').textContent=visible.size+' / '+total;
    let pointCount=0;
    for(const id of visible){
      for(const row of pictures.get(id)||[])pointCount+=row.keys.length;
      const keys=a.tracks[id]||[];
      pointCount+=keys.length;
      if(!hiddenDetails.has(id))for(const row of details.groups.get(id)||[])pointCount+=row.keys.length;
      if(!curve&&expandedFields.has(id)&&pointCount<=600){
        for(const key of keys)pointCount+=keyedFields(key).length;
      }
      if(pointCount>600)break;
    }
    for(const row of details.groups.get('')||[])pointCount+=row.keys.length;
    const windowed=pointCount>600;
    // Selection and playhead position do not change the shape of a dense
    // timeline. Update them in place, independently from rebuilding rows.
    const cursor=windowed?0:state.time/d*100;
    const line=`<div class="t-line" style="left:${cursor}%"></div>`;
    const span=windowed?null:range;
    const shade=`<div class="t-band" ${span?'':'hidden'} style="left:${100*(span?.start||0)/d}%;width:${100*((span?.end||0)-(span?.start||0))/d}%"></div>`;
    const pct=time=>time/d*100;
    const handles=['start','end'].map(edge=>`<button type="button" class="t-range-edge" data-range-edge="${edge}" ${span?'':'hidden'} style="left:${pct(span?.[edge]||0)}%" aria-label="拖动调整选区${edge==='start'?'起点':'终点'}" title="拖动调整选区${edge==='start'?'起点':'终点'}"></button>`).join('');
    const playhead=`<button type="button" class="t-playhead" data-playhead style="left:${cursor}%" aria-label="拖动播放头预览" title="拖动播放头 · 连续预览"></button>`;
    let content=`<div class="t-sheet${windowed?' windowed':''}" style="width:${zoom*100}%;--tick:${100/n}%"><div class="t-row t-ruler"><div class="t-name">${icon('search',14)}<input id="trackSearch" type="search" aria-label="搜索轨道" placeholder="搜索轨道" value="${esc(filter)}"></div><div class="t-lane" data-ruler title="拖动标尺或播放头预览 · Shift 拖动选区 · 右键更多操作">${ticks}${shade}${line}${handles}${playhead}</div></div>`;
    content+=`<div class="t-row t-events"><button class="t-name" id="timelineEventBtn">${icon('plus',14)}游戏事件 <small>${a.events.length}</small></button><div class="t-lane" data-scrub>${shade}${a.events.map((m,i)=>`<button data-marker="${i}" title="${esc(m.name)} · ${sec(m.time)} s · 拖动调时 / 点击编辑 / Ctrl 点击加入选区" style="left:${pct(m.time)}%" class="t-marker ${selectionIndex.has(keyTrack({boneId:'',kind:'event',target:m.name}),m.time)?'picked':''} ${pct(m.time)>86?'end':''}"><span>${esc(m.name)}</span></button>`).join('')}${line}</div></div>`;
    const names=new Set(selection().boneIds);
    const draw=[],counts=[];lanes=[];
    const automated=automaticBones(doc,a);
    const context=curve?curveCache.begin(doc,a,state.revision):null;
    const dependsOnPose=curve&&(a.ikTargets||Object.keys(doc.sceneLibrary||{}).length||Object.keys(a.clipTracks||{}).length);
    function trackCurve(id,field,keys){
      return curveCache.get(curveId(id,field),dependsOnPose,()=>curveSignature(a,keys,field,'transform'),()=>{
        const poses=dependsOnPose?(context.poses??=Array.from({length:121},(_,i)=>{
          const time=i*d/120;
          return {time,pose:samplePose(doc,a,time)};
        })):null;
        return curveTrackPoints(doc,a,id,field,poses);
      });
    }
    comparison=null;tangentRows.clear();
    if(curve&&comparing){
      const options=context.options??=curveOptions(doc,a,channelNames,details);
      const active=options.find(c=>c.id===activeCurve)||options.find(c=>c.id===curveId(state.selected,channel))||options[0];
      activeCurve=active?.id;
      if(active){
        const canWrite=c=>compareWritable(c,automated);
        const series=comparisonSeries({options,active,refs:references,overlays,
          pointsFor:c=>trackCurve(c.node.id,c.field,a.tracks[c.node.id]).points,
          propertyPointsFor:c=>curveCache.get(c.id,false,()=>curveSignature(a,c.keys,c.field,c.fx?'fx':c.node.kind),()=>propertyPoints(a,c)).points});
        const scales=comparisonScale(series);
        const records=new Map(series.map(c=>[c.id,new Map(c.keys.map(key=>[key.time,{c,key,item:curveRef(c,key.time)}]))]));
        comparison={options,active,doc,a,revision:state.revision,series,scales,records,canWrite};
        content+=compareMarkup({options,active,refs:references,overlays,series,scales,clip:a,time:state.time,esc,canWrite,
          selected:comparedSelection(comparison),isSelected:(c,key)=>selectionIndex.has(keyTrack(curveRef(c,key.time)),key.time),
          tangents:(c,y)=>{
            if(!canWrite(c)||selected.length!==1)return '';
            const item=curveRef(c,selected[0].time);
            if(!match(item,selected[0]))return '';
            comparison.tangents=tangentData(c,item.time,y);
            return tangentMarkup(comparison.tangents,d);
          }});
      }else content+=compareMarkup({options,active,refs:references,clip:a,time:state.time,esc});
    }
    let fixedCount=0,inFixed=false;
    function addDetails(id,depth,fixed,items=details.groups.get(id)||[]){
      for(const item of items){
        item.readonly??=detailLocked(item);
        const index=detailRows.push(item)-1,label=esc(item.label);
        const drawKeys=(_,view)=>keySlice(item.keys,view).map(([k,i])=>`<button class="t-detail-key ${selectionIndex.has(keyTrack(item),k.time)?'picked':''}" data-point="${i}" title="${label} · ${sec(k.time)} s" aria-label="${label} ${sec(k.time)} 秒" style="left:${pct(k.time)}%"></button>`).join('');
        lanes.push({...item,locked:item.readonly});
        if(fixed)fixedCount++;
        if(windowed){draw.push(drawKeys);counts.push(String(item.keys.length));}
        content+=`<div class="t-row t-image-row" data-detail="${index}" data-row-id="detail:${index}" style="--depth:${Math.min(6,depth)}">
          <button class="t-name" data-detail-name="${item.kind}" data-channel="${item.field||''}" data-image-node="${esc(id)}" title="${label}"><span>${label}</span><small>${windowed?'':item.keys.length}</small></button>
          <div class="t-lane" data-bid="${esc(id)}">${shade}${windowed?'<span data-track-keys></span>':drawKeys()}${line}</div></div>`;
      }
    }
    let globalRows=false,fxLaneWidth;
    for(const row of rows){
      const {node:b,folder,closed,contextOnly,fixed,depth}=row;
      if(fixed&&!inFixed){inFixed=true;content+=`<div class="t-pins" style="width:${100/zoom}%"><div class="t-pin-sheet" style="width:${100*zoom}%">`;}
      if(!fixed&&inFixed){inFixed=false;content+='</div></div>';}
      if(!fixed&&!globalRows){addDetails('',0,false);globalRows=true;}
      const indent=`style="--depth:${Math.min(6,depth)}"`,name=esc(b.name||b.id),nodeId=esc(b.id);
      const disclosure=folder?`<button type="button" class="t-disclose" data-fold-track="${nodeId}" aria-expanded="${!closed}" aria-label="${closed?'展开':'折叠'} ${name}" ${searching?'disabled title="清空搜索后可折叠"':''}>${icon(closed?'chevron-right':'chevron-down',14)}</button>`:'<i class="t-leaf"></i>';
      if(contextOnly){
        content+=`<div class="t-row t-context" data-row-id="group:${nodeId}"><div class="t-heading" ${indent}>${disclosure}<span class="t-context-name" title="${name}">${name}</span></div><div class="t-lane t-guide" data-scrub>${shade}${line}</div></div>`;
        continue;
      }
      const id=b.id,keys=a.tracks[id]||[],locked=guarded(id,b,automated),active=!windowed&&state.selected===id,marked=!windowed&&names.has(id);
      let path='',top=()=>50,domain='';
      const graph=lane=>{
        if(!curve||!keys.length)return;
        const cached=trackCurve(id,channel,keys);
        if(!cached.graph){
          const extrema=cached.points.map(p=>p.value).concat(keys.filter(k=>!k.channels||k.channels.includes(channel)).map(k=>curveValue(k,channel)));
          const {mid,scale}=curveDomain(extrema,channel),y=v=>50-(v-mid)*100/scale;
          cached.graph={top:y,scale,path:`<svg class="t-curve" viewBox="0 0 120 100" preserveAspectRatio="none"><polyline points="${cached.points.map(p=>p.time/d*120+','+y(p.value)).join(' ')}" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`};
        }
        ({top,path}=cached.graph);
        if(lane)lane.dataset.scale=cached.graph.scale;
        else domain=` data-scale="${cached.graph.scale}"`;
      };
      let clipBars='';
      if(isSceneInstance(b)){
        const resEntry=doc.sceneLibrary?.[b.sceneInstance.resourceId],srcName=resEntry?.name||resEntry?.scene?.name||b.name;
        const segs=getClipTrackSegments(a,id);
        if(segs.length){
          clipBars=segs.map(seg=>{
            const cClip=resolveSourceClip(resEntry?.scene,seg);
            const cName=cClip?.name||seg.sourceClipName||seg.sourceClip;
            const visWidth=Math.max(.6,pct(Math.min(d-seg.start,seg.duration)));
            const badges=[];
            if(Math.abs((seg.speed||1)-1)>1e-3)badges.push(`${+seg.speed.toFixed(3)}×`);
            if(seg.loop)badges.push(seg.repetitions>0?`×${seg.repetitions}`:'↻');
            if(seg.mode==='independent')badges.push('独立');
            const timing=`${sec(seg.start)}s 起 · 时长 ${sec(seg.duration)}s · 偏移 ${sec(seg.offset||0)}s · ${sec(seg.speed)}×`;
            const mode=seg.mode==='independent'?'独立时钟':'同步',loop=seg.loop?(seg.repetitions>0?`循环 ${seg.repetitions} 次`:'循环'):'不循环';
            return `<div class="t-clip-block ${seg.mode==='independent'?'is-independent':''}" data-clip-seg="${esc(seg.id)}" style="left:${pct(seg.start)}%;width:${visWidth}%" title="${esc(srcName)} · ${esc(cName)} · ${timing} · ${mode} · ${loop}&#10;拖动移动 · 两端裁剪 · Ctrl 拖动变速 · Alt 拖动复制 · 双击进入源动作 · 右键编辑">
              <i class="t-clip-resize" data-edge="start" data-clip-resize="${esc(seg.id)}" title="裁剪起点并调整偏移 · Ctrl 拖动变速"></i>
              <span class="t-clip-label">${icon('link',11)}<b><span class="t-clip-source">${esc(srcName)}:</span>${esc(cName)}</b>${badges.map(x=>`<small>${esc(x)}</small>`).join('')}</span>
              <i class="t-clip-resize" data-edge="end" data-clip-resize="${esc(seg.id)}" title="裁剪终点 · Ctrl 拖动变速"></i></div>`;
          }).join('');
        }else if(b.sceneInstance.bindings?.[a.id]){
          const bind=b.sceneInstance.bindings[a.id],cClip=resEntry?.scene?.animations?.find(c=>c.id===bind.sourceClip);
          const span=bind.repeat?Math.max(.05,d-bind.at):Math.min(cClip?.duration||1,Math.max(.05,d-bind.at));
          clipBars=`<div class="t-clip-block is-legacy-binding" data-clip-upgrade="${esc(id)}" style="left:${pct(bind.at)}%;width:${Math.max(.6,pct(span))}%" title="当前使用固定绑定 · 双击或右键升级为可调子场景 Clip 轨道"><span class="t-clip-label">${icon('link',11)}<b>${esc(srcName)}:${esc(cClip?.name||bind.sourceClip)}</b><small>绑定</small></span></div>`;
        }
      }
      const keyButtons=(lane,view)=>{
        graph(lane);
        if(curve&&!locked&&selected.length===1){
          const item=selected[0];
          if(item.boneId===id&&!item.kind&&!item.layerId&&(!item.field||item.field===channel)){
            const channelKeys=keys.filter(k=>!k.channels||k.channels.includes(channel));
            const data=tangentData({node:b,field:channel,keys:channelKeys},item.time,top);
            if(data)tangentRows.set(id,data);
          }
        }
        const buttons=keySlice(keys,view).map(([k,i])=>{
          if(curve&&k.channels&&!k.channels.includes(channel))return '';
          const picked=selectionIndex.has(id,k.time)||curve&&selectionIndex.has(keyTrack({boneId:id,field:channel}),k.time);
          if(locked&&!curve&&keys.length>60&&i!==keys.length-1&&i%Math.max(1,Math.round(keys.length/(70*zoom))))return '';
          const value=curveValue(k,channel),label=formatCurveValue(value,channel),easing=(curve?k.fieldEasing?.[channel]?.easing:null)||k.easing||'linear';
          return `<button class="t-key ${picked?'picked':''} ${locked?'frozen':''}" style="left:${pct(k.time)}%;top:${top(value)}%" data-ki="${i}" data-easing="${easing}" title="${esc(b.name)} · ${sec(k.time)} s · ${label} · ${easingNames[easing]}" aria-label="${esc(b.name)} ${sec(k.time)} 秒 ${channelNames[channel]} ${label}" aria-pressed="${picked}" ${locked?'disabled':''}></button>`;
        });
        // Only editable, non-curve lanes map one key to one child element.
        return windowed&&!curve&&!locked?buttons:path+buttons.join('')+tangentMarkup(tangentRows.get(id),d);
      };
      const count=b.instanceOwner?'只读':isSceneInstance(b)&&a.clipTracks?.[id]?.length?'Clip×'+a.clipTracks[id].length:locked&&!b.locked?'IK':String(keys.length||'·');
      lanes.push({boneId:id,keys:curve?keys.filter(k=>!k.channels||k.channels.includes(channel)):keys,locked,keyY:curve?k=>{if(!path)graph();return top(curveValue(k,channel))/100;}:null});
      if(fixed)fixedCount++;
      if(windowed){draw.push(keyButtons);counts.push(count);}
      const fields=keys.length&&!curve?`<button class="t-disclose" data-fields="${nodeId}" aria-label="变换通道 ${name}" aria-expanded="${expandedFields.has(id)}" title="展开或收起变换通道">${icon(expandedFields.has(id)?'chevron-down':'chevron-right',14)}</button>`:'';
      const subtracks=details.groups.has(id)?`<button class="t-disclose" data-details="${nodeId}" aria-label="子轨道 ${name}" aria-expanded="${!hiddenDetails.has(id)}" title="展开或收起子轨道">${icon(hiddenDetails.has(id)?'chevron-right':'chevron-down',14)}</button>`:'';
      const dots=windowed?'<span data-track-keys></span>':keyButtons();
      content+=`<div class="t-row ${active?'current':''} ${marked?'marked':''} ${curve?'graph':''} ${isSceneInstance(b)?'is-instance-track':''}" data-row-id="node:${nodeId}"><div class="t-heading" ${indent}>${disclosure}
      <button class="t-name" data-track="${esc(id)}" data-kind="${esc(b.kind||'bone')}" aria-pressed="${marked}" title="${esc(b.name)} · ${b.instanceOwner?'引用子轨道只读，请进入源场景编辑':isSceneInstance(b)?'子场景实例轨道 · 右键管理子动作 Clip':'Ctrl 多选轨道 · Shift 连选'}">${icon(b.instanceOwner||isSceneInstance(b)?'link':b.locked?'lock':locked?'link':nodeIcons[b.kind||'bone'],15)}<span>${esc(b.name)}</span><small>${windowed?'':count}</small></button>
      ${fields}${subtracks}<button type="button" class="t-pin" data-pin-track="${nodeId}" aria-label="${fixed?'取消固定':'固定轨道'} ${name}" title="${fixed?'取消固定':'固定轨道'}" aria-pressed="${!!fixed}">${icon('pin',13)}</button></div>
      <div class="t-lane" data-bid="${esc(id)}"${domain}>${shade}${clipBars}${dots}${line}</div></div>`;
      const windows=a.effects?.[id]||[];
      if(effectNode(b)&&(windows.length||state.selected===id)){
        fxLaneWidth??=Math.max(1,Math.max(340,(trackWidth||host.clientWidth)*zoom)-(host.querySelector('.t-ruler .t-name')?.offsetWidth||238)-22);
        const {slots,count}=effectWindowSlots(windows,d*23/fxLaneWidth),reason=effectReadonly(b),label=fxLabel(b);
        const help=reason||`在轨道空白处右键添加时段。${b.kind==='emitter'?'粒子停止发射后按寿命消散。':'拖尾停止采样后按保留时间消散。'}`;
        const bars=windows.length?windows.map((w,i)=>fxWindowMarkup(w,i,slots[i],b,d,reason)).join(''):reason?'':'<span class="t-fx-empty">右键添加时段</span>';
        content+=`<div class="t-row t-fx-row ${b.kind==='trail'?'t-fx-trail':''}" data-row-id="fx:${nodeId}" style="--fx-rows:${Math.max(1,count)}">
          <div class="t-heading t-fx-heading" ${indent} title="${esc(help)}">${icon(nodeIcons[b.kind],13)}<span>${label}</span></div>
          <div class="t-lane" data-fx-window-lane="${nodeId}" aria-label="${name} · ${label}">${shade}${bars}${line}</div></div>`;
      }
      if(!curve&&expandedFields.has(id)){
        const items=[];
        for(const [field,label] of Object.entries(channelNames)){
          const points=keys.filter(k=>keyedFields(k).includes(field));
          if(points.length)items.push({kind:'field',field,label,keys:points,boneId:id,readonly:locked});
        }
        addDetails(id,depth,fixed,items);
      }
      if(!hiddenDetails.has(id))addDetails(id,depth,fixed);
      for(const {layer,keys:frames} of pictures.get(id)||[]){
        const frozen=imageLocked(layer),name=esc(layer.name||layer.id),isActive=active&&state.selectedLayer===layer.id;
        const imageKeys=(_,view)=>imageButtons(layer,frames,frozen,d,a.appearance||doc.appearance,view);
        const frameCount=frozen?'只读':String(frames.length||'·');
        lanes.push({boneId:id,layerId:layer.id,keys:frames,locked:frozen});
        if(fixed)fixedCount++;
        if(windowed){draw.push(imageKeys);counts.push(frameCount);}
        content+=`<div class="t-row t-image-row ${frames.length?'':'t-empty-slot'} ${isActive?'current':''} ${marked?'marked':''}" data-row-id="image:${esc(layer.id)}" ${indent}>
          <button class="t-name" data-image-track="${esc(layer.id)}" data-image-node="${esc(id)}" title="${name} · 图片关键帧" aria-pressed="${marked}">${icon(frozen?'lock':'image',14)}<span>图片 · ${name}</span><small>${windowed?'':frameCount}</small></button>
          <div class="t-lane t-image-lane" data-bid="${esc(id)}" data-image-layer="${esc(layer.id)}">${shade}${windowed?'<span data-track-keys></span>':imageKeys()}${line}</div></div>`;
      }
    }
    if(inFixed)content+='</div></div>';
    if(!globalRows)addDetails('',0,false);
    // Editing a key usually leaves all headings and lanes in
    // place. Swap the renderers too so scrolling sees the new document.
    const reuse=windowed&&!drag&&keyWindow?.content===content;
    if(!reuse){
      host.innerHTML=content+(rows.length||detailRows.length?'':`<p class="t-empty">${trackView==='editable'&&state.selected&&isInstanceChild(doc.bones.find(n=>n.id===state.selected))?'所选节点属于引用场景。切换“选中分支”或“全部轨道”可只读查看。':prefs.keyed?'没有匹配的关键帧、Clip 或特效时段。关闭「仅有键」查看其他轨道。':'当前范围没有匹配的轨道。可清空搜索或切换显示范围。'}</p>`)+'</div>';
      pinPane=fixedCount?host.querySelector('.t-pins'):null;
      if(pinPane){
        pinPane.addEventListener('scroll',syncScroll,{passive:true});
      }
      keyWindow=windowed?{content,fixedCount,holders:host.querySelectorAll('[data-track-keys]'),counts:host.querySelectorAll('[data-track] small,[data-image-track] small,[data-detail-name] small'),draw,painted:new Map(),protectedKeys:new Map()}:null;
      if(keyWindow)keyWindow.cursors=host.querySelectorAll('.t-ruler .t-line,.t-events .t-line,.t-compare .t-line,.t-guide .t-line,.t-fx-row .t-line,.t-playhead');
      if(!windowed&&pictures.size)paintThumbnails(host);
    }
    if(keyWindow){
      keyWindow.draw=draw;
      if(pictures.size&&(keyWindow.revision!==state.revision||keyWindow.images!==getTextureImages?.())){
        // A crop or reimport can change the pixels without changing the HTML.
        for(const i of keyWindow.painted.keys())if(keyWindow.holders[i].parentElement.dataset.imageLayer)keyWindow.painted.set(i,null);
        keyWindow.revision=state.revision;keyWindow.images=getTextureImages?.();
      }
      counts.forEach((count,i)=>{
        const label=keyWindow.counts[i],button=label.parentElement,row=button.closest('.t-row'),id=button.dataset.track||button.dataset.imageNode;
        const marked=names.has(id);
        if(label.textContent!==count)label.textContent=count;
        row.classList.toggle('current',state.selected===id&&(!button.dataset.imageTrack||button.dataset.imageTrack===state.selectedLayer));
        row.classList.toggle('marked',marked);
        if(button.getAttribute('aria-pressed')!==String(marked))button.setAttribute('aria-pressed',String(marked));
      });
      position();
      if(keyWindow.range!==range||keyWindow.duration!==d)paintBands();
    }
    if(!reuse||pendingScroll){
      if(restoreGridScroll(scroll))pendingScroll=null;
      else{
        pendingScroll=scroll;
        if(typeof requestAnimationFrame==='function')requestAnimationFrame(applyPendingScroll);
      }
      if(before&&!pendingScroll){
        const row=Array.from(host.querySelectorAll('.t-sheet > [data-row-id]')).find(r=>r.dataset.rowId===before.id);
        if(row)host.scrollTop=row.offsetTop+row.offsetHeight*before.offset-stickyHeight();
      }
    }
    if(comparison?.active)bindComparison(comparison);
    if(keyWindow)updateKeyWindow(reuse);
    if(reuse){stats();return;}
    // Replacing the input mid-composition would close the IME candidate list.
    const search=$('trackSearch');
    search.oninput=e=>{
      if(e.isComposing||filter===e.target.value)return;
      filter=e.target.value;revealId=null;const caret=e.target.selectionStart;render();$('trackSearch').focus({preventScroll:true});$('trackSearch').setSelectionRange(caret,caret);
    };
    search.addEventListener('compositionend',search.oninput);
    $('timelineEventBtn').onclick=()=>editable()?marker('events'):markers();
    stats();
  }
  const comparisonCurrent=session=>session===comparison&&session.doc===project()&&session.a===clip()&&session.revision===state.revision&&state.timeline==='curves';
  function comparedSelection(session,items=selected){
    return items.map(item=>session.records.get(comparedId(item))?.get(item.time))
      .filter(record=>record&&session.canWrite(record.c));
  }
  function comparedDot(session,dot){
    const track=session.records.get(dot.dataset.compareCurve),c=track&&session.series.find(c=>c.id===dot.dataset.compareCurve);
    return c&&track.get(c.keys[+dot.dataset.compareKey]?.time);
  }
  function comparisonEdit(session,records,label,update){
    if(!comparisonCurrent(session)||!records.length||records.some(record=>!session.canWrite(record.c)))return false;
    halt();
    return commitEditing(label,p=>{
      const action=p.animations.find(item=>item.id===session.a.id),tracks=new Map();
      for(const {c,key} of records){
        if(!tracks.has(c.id)){
          const track=comparedTrack(action,c);
          tracks.set(c.id,{track,points:new Map(track.filter(point=>carries(point,c)).map(point=>[point.time,point]))});
        }
        const {track,points}=tracks.get(c.id),point=points.get(key.time);
        if(!point)throw Error('曲线关键帧已改变，请重新选择。');
        update(track,point,c);
      }
      updateCurveContacts(p,action,records.map(r=>r.c));
    });
  }
  function comparisonEasing(session,records,values){
    return comparisonEdit(session,records,'修改曲线插值',(track,point,c)=>writeCurveEasing(track,point,c,{...values}));
  }
  function openComparisonEasing(session,records,custom=false){
    const first=records[0];if(!first)return;
    const {key,c}=first,mode=key.fieldEasing?.[c.field]??key;
    const bezier=custom||!c.property;
    const curve=mode.curve??(mode.easing==='smooth'?[1/3,0,2/3,1]:!mode.easing||mode.easing==='linear'?[1/3,1/3,2/3,2/3]:undefined);
    openEasingEditor({modal,closeModal:closeDialog,toast,easing:bezier?'bezier':mode.easing||'linear',curve,
      description:records.length>1?`调整 ${records.length} 个关键帧到各自下一关键帧的变化。`:c.label,
      canEdit:()=>comparisonCurrent(session)&&records.every(({c})=>session.canWrite(c)),
      onApply:values=>comparisonEasing(session,records,values)});
  }
  function setComparedOffsets(session,records,offsets){
    if(!records.some(({c})=>offsets.get(c.unit)))return false;
    return comparisonEdit(session,records,'调整曲线数值',(_track,point,c)=>{
      point[c.property?'value':c.field]=shiftedComparisonValue(c,point,offsets.get(c.unit));
    });
  }
  function pickCompared(record,add){
    const {c,key,item}=record,already=selected.some(k=>match(k,item));
    if(!comparison.canWrite(c))clearKeys();
    else if(add&&already)selected=selected.filter(k=>!match(k,item));
    else if(!already)selected=add?[...selected,item]:[item];
    pinned=[];anchor=null;
    const only=selected.length===1&&comparedSelection(comparison)[0],scope=only?.c??c;
    // Picking an already displayed curve should not remove a different
    // active curve from a multi-selection or displace its pending edits.
    if(selected.length<=1)activeCurve=scope.id;
    selectBone(scope.node.id);
    if(!scope.property){channel=scope.field;expandedFields.add(scope.node.id);}
    return !(add&&already);
  }
  function paintComparedSelection(session){
    for(const {el,record} of session.dots){
      const picked=selectionIndex.has(keyTrack(record.item),record.item.time);
      if(el.classList.contains('picked')!==picked){
        el.classList.toggle('picked',picked);el.setAttribute('aria-pressed',String(picked));
      }
    }
  }
  function bindComparison(session){
    const {active,records}=session,{id,unit,field,property}=active;
    const valid=()=>comparisonCurrent(session);
    function choose(next){
      if(!valid())return;
      if(drag)finish(true);
      if(next!==id&&!overlays.has(id)&&!references.has(id))selected=selected.filter(k=>comparedId(k)!==id);
      halt();activeCurve=next;render();
    }
    $('compareActive').onchange=e=>choose(e.target.value);
    for(const link of host.querySelectorAll('[data-compare-id]'))link.onclick=()=>choose(link.dataset.compareId);
    $('compareOverlay').onclick=()=>{
      if(!valid())return;
      if(!overlays.delete(id))overlays.add(id);
      halt();render();
    };
    $('compareLock').onclick=()=>{
      if(!valid())return;
      if(!references.delete(id)){
        references.add(id);selected=selected.filter(k=>comparedId(k)!==id);
      }
      halt();render();
    };
    const input=$('compareValue'),ease=$('compareEase'),dotTracks=new Map();
    session.dots=Array.from(host.querySelectorAll('[data-compare-key]'),el=>({el,record:comparedDot(session,el)})).filter(row=>row.record);
    session.dotFor=new Map(session.dots.map(({el,record})=>[record,el]));
    for(const {el,record} of session.dots){
      const {c,key}=record;
      if(!dotTracks.has(c.id))dotTracks.set(c.id,new Map());
      dotTracks.get(c.id).set(key.time,el);
      el.onclick=e=>{
        if(e.detail||!valid())return;
        halt();
        const picked=pickCompared(record,e.ctrlKey||e.metaKey||e.shiftKey);
        seek(!picked&&selected.length===1?selected[0].time:key.time);refresh();host.focus({preventScroll:true});
      };
    }
    let time=state.time;
    const multiple=comparedSelection(session).length>1;
    // A seek changes only time overlays and the editor for the exact active
    // key. Track selection remains independent of preview playback.
    session.sync=()=>{
      if(state.time===time)return;
      const previous=time;time=state.time;
      for(const dots of dotTracks.values()){
        dots.get(previous)?.classList.remove('at-time');dots.get(time)?.classList.add('at-time');
      }
      if(multiple)return;
      const key=records.get(id).get(time)?.key;
      input.disabled=ease.disabled=!session.canWrite(active)||!key;
      input.value=key?comparisonValue(active,key)*(unit==='%'?100:1):'';
    };
    const targets=()=>{
      const selection=comparedSelection(session),current=records.get(id).get(state.time);
      return selection.length>1?selection:current&&session.canWrite(active)?[current]:[];
    };
    input.onfocus=halt;
    input.onchange=()=>{
      const items=targets(),value=input.valueAsNumber/((items[0]?.c.unit??unit)==='%'?100:1);
      if(Number.isFinite(value)&&items.length){
        if(items.length>1){
          if(items.every(({c})=>c.unit===items[0].c.unit)&&setComparedOffsets(session,items,comparisonOffsets(items,()=>value)))return;
        }else if(comparisonEdit(session,items,'调整曲线数值',(_track,point)=>{point[property?'value':field]=value;}))return;
      }
      render();
    };
    input.onkeydown=e=>{
      if(e.key==='Enter'){e.preventDefault();input.blur();}
      if(e.key==='Escape'){e.stopPropagation();render();host.focus({preventScroll:true});}
    };
    ease.onclick=()=>{if(valid()){halt();openComparisonEasing(session,targets());}};
  }
  function position(){
    comparison?.sync?.();
    const x=100*state.time/clip().duration;
    if(keyWindow){
      // Only rows near the viewport have keys. Keep the playhead in sync
      // there and on the ruler instead of touching every offscreen row.
      for(const el of keyWindow.cursors)el.style.left=x+'%';
      for(const i of keyWindow.painted.keys())keyWindow.holders[i].nextElementSibling.style.left=x+'%';
    }else host.querySelectorAll('.t-line,.t-playhead').forEach(n=>n.style.left=x+'%');
    if(state.playing&&zoom>1){const r=host.querySelector('.t-lane')?.getBoundingClientRect(),h=host.getBoundingClientRect();if(r){const px=r.left+x*r.width/100;if(px>h.right-16||px<h.left+host.querySelector('.t-name').offsetWidth)host.scrollLeft=x*r.width/100-60;}}
  }
  function selectBone(id){
    state.selected=id;state.selectedIds=[id];
    if(trackView==='branch')branchSelection=id;
    const item=project().layers?.find(l=>l.bone===id&&l.visible!==false);if(item)state.selectedLayer=item.id;
    state.inspectLayer=false;
  }
  function selectImage(layer,time){
    selectBone(layer.bone);state.selectedLayer=layer.id;
    seek(time);
  }
  function imageCell(element){
    const key=element.closest('[data-image-key]'),lane=element.closest('.t-lane');
    if(!key||!lane?.dataset.imageLayer)return null;
    const layerId=lane.dataset.imageLayer,keys=getImageTrack(clip(),layerId),index=+key.dataset.imageKey;
    const point=keys[index];if(!point)return null;
    return {layerId,index,keys,point,item:ref(lane.dataset.bid,point.time,layerId)};
  }
  function findBlock(id,segId){
    const lane=[...host.querySelectorAll('[data-bid]')].find(n=>n.dataset.bid===id);
    if(!lane||!segId)return lane;
    return [...lane.querySelectorAll('[data-clip-seg]')].find(n=>n.dataset.clipSeg===segId);
  }
  function prepareReveal(id){
    // The scene selection will follow the reference. Keep the original
    // branch so returning from the temporary reveal restores its scope.
    if(trackView==='branch')branchSelection=id;
  }
  function reveal(id,segId,field){
    if(field){channel=field;state.timeline='curves';}
    if(id){
      if(!findBlock(id))revealId=id;
      pinned=[id];selected=[];render();
    }
    const block=findBlock(id,segId);
    block?.scrollIntoView?.({block:'center',inline:'nearest'});
    if(segId)block?.classList.add('is-located');
    const lane=host.querySelector('[data-ruler]')?.getBoundingClientRect(),view=host.getBoundingClientRect();
    if(lane&&zoom>1){
      const x=lane.left+state.time/clip().duration*lane.width;
      if(x<view.left+host.querySelector('.t-name').offsetWidth||x>view.right-12)host.scrollLeft+=x-(view.left+view.width*.6);
    }
    host.focus?.({preventScroll:true});
  }
  function openClipSource(id,segId,time){
    const resource=project().bones.find(n=>n.id===id)?.sceneInstance?.resourceId;
    const seg=getClipTrackSegments(clip(),id).find(s=>s.id===segId);
    const child=resolveSourceClip(project().sceneLibrary?.[resource]?.scene,seg);
    if(!child||!editSource)return openClipDialog(id,segId);
    const frame=evaluateClipSegmentElapsed(seg,child,Math.max(0,time-seg.start));
    return editSource(resource,{clipId:child.id,time:frame.childTime});
  }
  function phases(){
    bars.hidden=!showPhases||!(clip().phases||[]).length;
    bars.innerHTML='<button id="addPhase" title="在当前时间添加阶段">'+icon('plus',13)+' 阶段</button>'+ (clip().phases||[]).map((m,i)=>`<button data-phase-time="${m.time}" data-pi="${i}" title="点击跳转 · 右键编辑"><b>${esc(m.name||m.label)}</b><small>${m.time.toFixed(2)} s</small></button>`).join('')+'<span class="t-tip">拖标尺预览 · Shift 拖选区 · 拖空白框选 · 右键操作</span>';
    $('addPhase').onclick=()=>marker('phases');
    $('addPhase').disabled=!editable();
    bars.querySelectorAll('[data-pi]').forEach(el=>{
      el.onclick=()=>{selected=[];seek(Number(el.dataset.phaseTime));refresh();};
      el.oncontextmenu=e=>{e.preventDefault();marker('phases',+el.dataset.pi);};
    });
  }
  function clearKeys(){selected=[];pinned=[];anchor=null;}
  function apply(cmd,label,after,onError){
    if(!requireEditing())return false;
    if(comparing&&state.timeline==='curves'&&cmd.keys?.some(k=>{
      if(k.kind==='property'||k.kind==='fx')return referenceLocked(k.boneId,k.target);
      if(k.kind||k.layerId)return false;
      return k.field?referenceLocked(k.boneId,k.field):Object.keys(channelNames).some(f=>referenceLocked(k.boneId,f));
    })){
      (onError||toast)('选区包含已锁定的参考曲线。请先解锁，或只选要改的通道。',true);return false;
    }
    halt();
    try{
      const doc=moveRecordedKeys(project(),clip().id,cmd,controller?.())??editTiming(project(),clip().id,cmd);
      const previousTime=state.time;
      if(after)after(doc);edit(doc,label,cmd.type==='stretch'?previousTime:undefined,cmd.type!=='stretch');return true;
    }catch(e){if(onError)onError(e.message);else toast(e.message,true);return false;}
  }
  function moveKeys(keys,delta,label='移动关键帧',onError){
    if(!delta||!keys.length)return false;
    return apply({type:'move',keys,delta},label,()=>{
      selected=keys.map(k=>({...k,time:k.time+delta}));pinned=[];
    },onError);
  }
  function moveDialog(){
    if(!selected.length||!requireEditing())return;
    halt();
    const doc=project(),action=clip(),revision=state.revision,keys=selected.slice(),rate=fps;
    const {min,max}=keyBounds(keys),count=new Set(keys.map(keyTrack)).size;
    modal('移动所选关键帧',`<div class="timing-summary"><b>${count} 轨 · ${keys.length} 键</b><span>${rate} fps</span></div>
      <label class="field">偏移帧数<input class="input" id="moveFrames" type="text" autocomplete="off" value="1" aria-describedby="movePreview" maxlength="12"></label>
      <div id="movePreview" class="t-change" role="status"></div><p class="help-text">正数向后移，负数向前移。仅移动明确选入的事件。阶段与 Clip 保留原时间。</p>`,
      '<button class="btn secondary" id="cancelMove">取消</button><button class="btn primary" id="applyMove">移动</button>');
    const field=$('moveFrames'),ok=$('applyMove'),preview=$('movePreview');
    field.closest('.modal')?.classList.add('t-preview-dialog');
    const showError=text=>{preview.textContent=text;preview.classList.add('t-range-error');ok.disabled=true;};
    const format=t=>`F${+(t*rate).toFixed(3)}`;
    function read(){
      const input=field.value.trim(),n=Number(input),delta=n/rate;
      if(!/^[+-]?\d+$/.test(input)||!Number.isSafeInteger(n)||n===0)return showError('请输入非零整数，例如 +2 或 -2。');
      if(min+delta< -1e-9||max+delta>action.duration+1e-9)return showError('超出动作范围。可移动 '+Math.ceil(-min*rate-1e-8)+' 至 '+Math.floor((action.duration-max)*rate+1e-8)+' 帧。');
      const extent=t=>format(min+t)+(min===max?'':` – ${format(max+t)}`);
      ok.disabled=false;preview.classList.remove('t-range-error');preview.textContent=`${extent(0)} → ${extent(delta)}  ·  ${sec(delta)} s`;
      return delta;
    }
    field.oninput=read;$('cancelMove').onclick=closeDialog;
    ok.onclick=()=>{
      if(!field.isConnected||doc!==project()||action!==clip()||revision!==state.revision||!editable())return showError('场景或编辑状态已改变，请重新选择。');
      const delta=read();
      if(delta&&moveKeys(keys,delta,'移动关键帧',showError)){
        closeDialog();host.focus?.({preventScroll:true});
      }
    };
    field.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='Enter'){e.preventDefault();if(!ok.disabled)ok.onclick();}
      if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();field.value=String((Number(field.value)||0)+(e.key==='ArrowUp'?1:-1));read();}
    };
    read();field.select?.();
  }
  function keyBounds(keys){
    let min=Infinity,max=-Infinity;
    for(const {time} of keys){min=Math.min(time,min);max=Math.max(time,max);}
    return {min,max};
  }
  $('selMove').onclick=moveDialog;
  function copy(refs=selected){
    if(refs.some(k=>k.kind&&k.kind!=='fx'))return toast('混合子轨选区只支持移帧。',true);
    const keys=refs.filter(k=>keyValue(k));if(!keys.length)return;
    clipboard=keys.map(k=>({...k,...structuredClone(keyValue(k))}));stats();toast('已复制 '+clipboard.length+' 个关键帧');
  }
  function pasteKeys(targetId,time=state.time,layerId){
    if(targetId&&clipboard.some(k=>k.kind==='fx'))return [];
    if(!clipboard.length||targetId&&(compact(clipboard.map(keyTrack)).length!==1||!!layerId!==!!clipboard[0].layerId))return [];
    const origin=Math.min(...clipboard.map(k=>k.time));
    return clipboard.map(k=>({...k,...ref(targetId||k.boneId,time+(k.time-origin),layerId||k.layerId)}));
  }
  function canPaste(targetId,time=state.time,layerId){
    const keys=pasteKeys(targetId,time,layerId),d=clip().duration;
    return !!keys.length&&keys.every(k=>project().bones.some(b=>b.id===k.boneId)&&!keyLocked(k)&&k.time>=0&&k.time<=d+1e-9);
  }
  function paste(targetId,time=state.time,layerId){
    if(!canPaste(targetId,time,layerId))return;
    const keys=pasteKeys(targetId,time,layerId);
    apply({type:'paste',keys},'粘贴关键帧',()=>{selected=keys.map(k=>k.kind==='fx'?laneRef(k,k.time):k.field?{boneId:k.boneId,time:k.time,field:k.field}:ref(k.boneId,k.time,k.layerId));pinned=[];});
  }
  function remove(){if(selected.some(k=>k.kind&&k.kind!=='fx'))return toast('混合子轨选区只支持移帧。',true);if(selected.length)apply({type:'delete',keys:selected},'删除选中关键帧',clearKeys);}
  function configureEasing(refs=selected){
    if(!requireEditing())return;
    const targets=refs.map(item=>({...item}));if(!targets.length||targets.some(item=>item.layerId||!keyValue(item)||guarded(item.boneId)))return;
    halt();const document=project(),clipId=clip().id,revision=state.revision,point=keyValue(targets[0]);
    const field=targets[0].field||(state.timeline==='curves'&&targets.every(k=>keyValue(k)[channel]!==undefined)?channel:null);
    const first=point.fieldEasing?.[field]||point;
    const current=()=>editable()&&project()===document&&clip().id===clipId&&state.revision===revision&&targets.every(item=>keyValue(item)&&!guarded(item.boneId));
    const curve=first.easing==='bezier'?first.curve:first.easing==='smooth'?[1/3,0,2/3,1]:first.easing==='linear'||!first.easing?[1/3,1/3,2/3,2/3]:undefined;
    openEasingEditor({easing:'bezier',curve,modal,closeModal:closeDialog,toast,canEdit:current,
      description:`调整 ${targets.length} 个关键帧各自到下一关键帧之间的变化。`+(field?'仅修改 '+channelNames[field]:'每个关键帧的所有变换通道共用插值。'),
      onApply:values=>current()&&apply({type:'ease',keys:targets,field,...values},'修改关键帧插值',()=>{selected=targets;pinned=[];})});
  }
  $('selCopy').onclick=()=>copy();$('selPaste').onclick=()=>paste();$('selDelete').onclick=remove;
  $('selEase').onchange=e=>{
    const easing=e.target.value;if(!easing||!selected.length)return;
    const items=comparison&&comparedSelection(comparison);
    if(items?.length===selected.length){
      if(easing==='bezier')openComparisonEasing(comparison,items,true);
      else comparisonEasing(comparison,items,{easing});
    }else if(easing==='bezier')configureEasing();
    else apply({type:'ease',keys:selected,easing},'修改关键帧插值');
  };
  $('gridFps').onchange=e=>{fps=Number(e.target.value);onViewChange?.();};
  $('gridSnap').onclick=()=>{snap=!snap;stats();};
  $('zoomMore').onclick=()=>changeZoom(Math.min(12,zoom+1));
  $('zoomLess').onclick=()=>changeZoom(Math.max(1,zoom-1));
  $('zoomReset').onclick=()=>changeZoom(1);
  function changeZoom(z){
    zoom=z;render();
    const lane=host.querySelector('[data-ruler]');
    host.scrollLeft=lane.clientWidth*state.time/clip().duration-(host.clientWidth-host.querySelector('.t-name').clientWidth)/2;
    onViewChange?.();
  }
  $('channel').onchange=e=>{const next=e.target.value;if(drag)finish(true);channel=Object.hasOwn(channelNames,next)?next:'rotation';render();};
  $('trackView').onchange=e=>{if(drag)finish(true);revealId=null;trackView=['editable','branch','all'].includes(e.target.value)?e.target.value:'editable';branchRoot=branchSelection=state.selected;clearKeys();host.scrollTop=0;refresh();};
  $('trackReturn').onclick=()=>{revealId=null;render();host.focus({preventScroll:true});};
  $('trackKeyed').onclick=()=>{
    if(drag)finish(true);
    prefs.keyed=!prefs.keyed;revealId=null;host.scrollTop=0;render();onViewChange?.();
  };
  function toggleRow(id,kind){
    if(drag)finish(true);
    if(!project().bones.some(n=>n.id===id))return;
    const set=prefs[kind];
    if(set.has(id))set.delete(id);else set.add(id);
    revealId=null;render();onViewChange?.();
    if(kind==='fixed'&&set.has(id)&&pinPane)pinPane.scrollTop=pinPane.scrollHeight;
    host.focus?.({preventScroll:true});
  }
  function paintBands(){
    const d=clip().duration;
    if(keyWindow){keyWindow.range=range;keyWindow.duration=d;}
    host.querySelectorAll('.t-band').forEach(el=>{el.hidden=!range;el.style.left=(range?.start||0)/d*100+'%';el.style.width=((range?.end||0)-(range?.start||0))/d*100+'%';});
    host.querySelectorAll('[data-range-edge]').forEach(el=>{el.hidden=!range;el.style.left=(range?.[el.dataset.rangeEdge]||0)/d*100+'%';});
  }
  function paintRange(){paintBands();stats();}
  function setRange(start,end){
    const d=clip().duration;
    if(![start,end].every(Number.isFinite))return false;
    start=cap(start,0,d);end=cap(end,0,d);
    if(end-start<1e-5-1e-10)return false;
    range={start,end};loopRange=true;return true;
  }
  function chooseRange(start,end){if(setRange(start,end)){halt();seek(range.start);refresh();}}
  function clearRange(){range=null;loopRange=false;refresh();}
  function toggleRangeLoop(){
    if(!range)return;
    loopRange=!loopRange;
    if(loopRange&&(state.time<range.start||state.time>=range.end))state.time=range.start;
    refresh();
  }
  $('clearSpan').onclick=clearRange;
  $('spanLoop').onclick=toggleRangeLoop;
  $('footEdit').onclick=()=>{if(!requireEditing())return;halt();rig();};
  $('editRange').onclick=rangeDialog;
  $('selectSpan').onclick=previewRangeDialog;
  $('tagsEdit').onclick=markers;

  function previewRangeDialog(){
    halt();
    const a=clip(),d=a.duration,times=selected.map(k=>k.time);
    const init=range||(times.length>1&&Math.max(...times)>Math.min(...times)?{start:Math.min(...times),end:Math.max(...times)}:{start:0,end:d});
    modal('预览选区',`<div class="timing-summary"><b>${esc(a.name)}</b><span>${sec(d)} s</span></div>
      <div class="t-pair"><label class="field">起点（秒）<input class="input" id="rangeStart" type="number" step="any" min="0" max="${d}" value="${sec(init.start)}"></label>
      <label class="field">终点（秒）<input class="input" id="rangeEnd" type="number" step="any" min="0" max="${d}" value="${sec(init.end)}"></label></div>
      <p class="help-text" id="rangePreviewStatus" role="status"></p>
      <p class="help-text">设置后按播放，循环预览选区。也可按住 Shift 拖动标尺选区。</p>`,
      `<button class="btn ghost" id="clearRangeDialog" ${range?'':'disabled'}>清除选区</button><button class="btn secondary" id="cancelSpan">取消</button><button class="btn primary" id="setSpan">设为循环选区</button>`);
    const start=$('rangeStart'),end=$('rangeEnd'),values=[init.start,init.end];
    start.closest('.modal')?.classList.add('t-preview-dialog');
    function update(){
      const [s,e]=values,valid=[s,e].every(Number.isFinite)&&s>=0&&e<=d&&e-s>=1e-5-1e-10;
      $('setSpan').disabled=!valid;
      $('rangePreviewStatus').textContent=valid?`预览时长 ${sec(e-s)} s`:`请设置 0 – ${sec(d)} s 内的起点与终点，终点须晚于起点。`;
      $('rangePreviewStatus').classList.toggle('t-range-error',!valid);
    }
    [start,end].forEach((el,i)=>el.oninput=()=>{values[i]=el.valueAsNumber;update();});
    $('cancelSpan').onclick=closeDialog;
    $('clearRangeDialog').onclick=()=>{if(!range)return;closeDialog();clearRange();};
    $('setSpan').onclick=()=>{if($('setSpan').disabled||!setRange(...values))return;seek(range.start);closeDialog();refresh();};
    update();
  }
  function rangeDialog(){
    halt();
    const a=clip(),d=a.duration,sources=timelineSourceScenes(project()),linked=!!sources.length;
    const stops=[{name:'动作开始',time:0},...(a.phases||[]),...a.events,{name:'动作结束',time:d}].sort((x,y)=>x.time-y.time);
    const times=selected.map(k=>k.time);
    const init=range||(times.length>1&&Math.max(...times)>Math.min(...times)?{start:Math.min(...times),end:Math.max(...times)}:{start:0,end:d});
    function stopInput(id,label,value){
      return `<label class="field">${label}<select id="${id}Pick" class="input"><option value="">自定时间</option>${stops.map((p,i)=>`<option value="${i}" ${p.time===value?'selected':''}>${esc(p.name||p.label)} · ${p.time.toFixed(3)} s</option>`).join('')}</select><input class="input" id="${id}" step="any" type="number" aria-label="${label}秒数" value="${sec(value)}"></label>`;
    }
    modal('区间与变速',`<div class="timing-summary"><b>${esc(a.name)}</b><span>${d.toFixed(3)} s</span></div>
    ${linked?`<div class="t-range-notice" role="note"><strong>${icon('link',15)}子场景 Clip</strong><p>同步片段在变速边界处分段，独立片段只移动起点。当前动作的固定绑定会转为 Clip。</p></div>`:''}
    <div class="t-pair">${stopInput('rangeStart','起点',init.start)}${stopInput('rangeEnd','终点',init.end)}</div>
    <div class="t-pair"><label class="field">区间新时长（秒）<input class="input" type="number" id="rangeLen" step="any" min=".00001"></label><label class="field">播放速度（倍）<input class="input" type="number" step="any" min=".001" id="rangeRate"></label></div>
    <div class="t-change" id="timePreview"></div><div id="evtPreview"></div>
    <p class="help-text">变速包含隐藏轨道、阶段、事件和接地时段，后续内容整体平移。仅设置循环选区可预览原动作。</p>`,
    '<button class="btn secondary" id="setSpan">设为循环选区</button><button class="btn primary" id="applySpan">应用变速</button>');
    const start=$('rangeStart'),end=$('rangeEnd'),len=$('rangeLen'),rate=$('rangeRate');
    len.disabled=rate.disabled=!editable();
    if(!editable()){len.title=rate.title=editHint;}
    let values=[init.start,init.end],span=init.end-init.start;
    function update(by){
      const [s,e]=values,prev=e-s;
      if(by==='range'){span=prev;len.value=sec(prev);rate.value='1';}
      if(by==='len'){span=len.valueAsNumber;rate.value=span>0?sec(prev/span):'';}
      if(by==='rate'){span=rate.valueAsNumber>0?prev/rate.valueAsNumber:NaN;len.value=Number.isFinite(span)?sec(span):'';}
      const valid=s>=0&&e>s&&e<=d+1e-8,newEnd=d-prev+span,ok=valid&&span>0&&Number.isFinite(span)&&newEnd>=.1&&newEnd<=30;
      $('setSpan').disabled=!valid;$('applySpan').disabled=!editable()||!ok||exact(prev,span);
      if(!editable())$('applySpan').title=editHint;
      $('timePreview').textContent=ok?`区间 ${prev.toFixed(3)} → ${span.toFixed(3)} s　　总长 ${d.toFixed(3)} → ${newEnd.toFixed(3)} s`:'请检查起止点及新时长，动作总长须在 0.1 到 30 秒内。';
      $('evtPreview').innerHTML=ok?a.events.map(m=>`<div><span>${esc(m.name)}</span><span>${m.time.toFixed(3)}　→　${mapTime(m.time,s,e,span).toFixed(3)} s</span></div>`).join(''):'';
    }
    [start,end].forEach((el,i)=>{
      const pick=$(el.id+'Pick');pick.onchange=()=>{if(pick.value==='')return;values[i]=stops[+pick.value].time;el.value=sec(values[i]);update('range');};
      el.oninput=()=>{pick.value='';values[i]=el.valueAsNumber;update('range');};
    });
    len.oninput=()=>update('len');rate.oninput=()=>update('rate');update('range');
    $('setSpan').onclick=()=>{if($('setSpan').disabled||!setRange(values[0],values[1]))return;seek(range.start);closeDialog();refresh();};
    $('applySpan').onclick=()=>{
      if($('applySpan').disabled)return;
      const [s,e]=values;
      if(apply({type:'stretch',start:s,end:e,duration:span},'区间变速',()=>{
        state.time=mapTime(state.time,s,e,span);range={start:s,end:s+span};loopRange=true;selected=[];
      })){closeDialog();toast('区间已变速，后续关键帧和事件已同步');}
    };
  }
  function markers(){
    halt();
    const a=clip(),html=(type,label)=>`<div class="marker-list"><h3>${label}<button class="btn secondary small" data-add="${type}" ${editable()?'':`disabled title="${editHint}"`}>${icon('plus',14)}添加</button></h3>${(a[type]||[]).map((m,i)=>`<button data-edit-mark="${type}" data-mi="${i}" title="${editable()?'编辑标记':'定位到此时间预览'}"><span>${esc(m.name||m.label)}</span><span>${sec(m.time)} s　${icon('chevron-right',14)}</span></button>`).join('')||'<p class="help-text">还没有标记，添加后可以在时间轴查看。</p>'}</div>`;
    modal('阶段与事件',html('phases','动作阶段')+html('events','游戏事件'));
    document.querySelectorAll('[data-add]').forEach(el=>el.onclick=()=>marker(el.dataset.add));
    document.querySelectorAll('[data-edit-mark]').forEach(el=>el.onclick=()=>{
      if(editable())marker(el.dataset.editMark,+el.dataset.mi);
      else {const item=clip()[el.dataset.editMark]?.[+el.dataset.mi];if(item){seek(item.time);closeDialog();refresh();}}
    });
  }
  function marker(type,i){
    if(!requireEditing())return;
    halt();
    const a=clip(),m=a[type]?.[i],tag=type==='events'?'游戏事件':'动作阶段',t=m?.time??state.time;
    modal((m?'编辑':'添加')+tag,`<label class="field">${tag}名称<input id="tagName" class="input" maxlength="64" value="${esc(m?.name||m?.label||(type==='events'?'hit':'新阶段'))}"></label>
    <label class="field">时间（秒）<input class="input" type="number" step="any" min="0" max="${a.duration}" value="${sec(t)}" id="tagTime"></label>
    <p class="help-text">${type==='events'?'导出到游戏，由播放器发送事件信号。':'阶段用于定位和对照姿势，时间可与游戏事件分开设置。'}</p>`,
    (m?'<button class="btn ghost" id="delTag">删除标记</button>':'')+'<button class="btn secondary" id="returnTags">全部标记</button><button class="btn primary" id="saveTag">保存标记</button>');
    $('returnTags').onclick=markers;
    if(m)$('delTag').onclick=()=>{if(commitEditing('删除'+tag,p=>p.animations.find(x=>x.id===a.id)[type].splice(i,1)))closeDialog();};
    $('saveTag').onclick=()=>{
      if(!requireEditing())return;
      const name=$('tagName').value.trim(),time=$('tagTime').value===sec(t)?t:$('tagTime').valueAsNumber;
      if(!name||!(time>=0&&time<=a.duration))return toast('请填写名称和有效时间',true);
      if(commitEditing('保存'+tag,p=>{
        const clip=p.animations.find(x=>x.id===a.id);clip[type]??=[];
        const list=clip[type];if(list.some((k,j)=>i!==j&&exact(k.time,time)&&(type==='phases'||k.name===name)))throw Error('标记已存在');
        if(m)Object.assign(list[i],{time,name});else list.push({time,name});
        list.sort((x,y)=>x.time-y.time);
      })){closeDialog();seek(time);refresh();}
    };
  }
  function openClipDialog(instanceId,segmentId=null,defaultStart=null){
    if(!requireEditing())return;
    halt();
    const doc=project(),a=clip(),root=doc.bones.find(n=>n.id===instanceId&&isSceneInstance(n));
    if(!root)return;
    const resEntry=doc.sceneLibrary?.[root.sceneInstance.resourceId],srcScene=resEntry?.scene;
    if(!srcScene?.animations?.length){toast('源场景没有可引用的动作。',true);return;}
    const existing=segmentId?getClipTrackSegments(a,instanceId).find(s=>s.id===segmentId):null;
    const firstClip=resolveSourceClip(srcScene,existing)||defaultSourceClip(srcScene,a);
    const startVal=existing?existing.start:cap(defaultStart??(state.time>=a.duration-.01?0:state.time),0,Math.max(0,a.duration-.02));
    const offsetVal=existing?existing.offset:0;
    const speedVal=existing?existing.speed:1;
    const durVal=existing?existing.duration:Math.min(firstClip.loop?Infinity:firstClip.duration,a.duration-startVal);
    const loopVal=existing?existing.loop:Boolean(firstClip.loop);
    const repsVal=existing?existing.repetitions:0;
    const fadeInVal=existing?existing.fadeIn:0;
    const fadeOutVal=existing?existing.fadeOut:0;
    const stopVal=existing?existing.stopMode:'hide';
    const modeVal=existing?existing.mode:'sync';

    modal(existing?'编辑子场景 Clip 片段':'添加子场景 Clip 片段',`
      <div class="timing-summary"><b>${esc(resEntry.name||srcScene.name)}</b><span>父动作：${esc(a.name)}（${sec(a.duration)} s）</span></div>
      <label class="field"><span>引用子动作</span>
        <select class="input" id="ctSourceClip">${srcScene.animations.map(c=>`<option value="${esc(c.id)}" ${c.id===firstClip.id?'selected':''}>${esc(c.name)}（${sec(c.duration)} s${c.loop?' · 循环':''}）</option>`).join('')}</select>
      </label>
      <div class="t-pair">
        <label class="field"><span>起始时间 (s)</span><input class="input" id="ctStart" type="number" step="0.01" min="0" max="${Math.max(0,a.duration-.001)}" value="${sec(startVal)}"></label>
        <label class="field"><span>持续时长 (s)</span><input class="input" id="ctDuration" type="number" step="0.01" min="0.01" max="300" value="${sec(durVal)}"></label>
      </div>
      <div class="t-pair">
        <label class="field"><span>子动作内部偏移 (s)</span><input class="input" id="ctOffset" type="number" step="0.01" min="0" value="${sec(offsetVal)}"></label>
        <label class="field"><span>播放倍速 (×)</span><input class="input" id="ctSpeed" type="number" step="0.05" min="0.05" max="20" value="${sec(speedVal)}"></label>
      </div>
      <div class="t-pair">
        <label class="field"><span>时钟模式</span>
          <select class="input" id="ctMode">
            <option value="sync" ${modeVal==='sync'?'selected':''}>同步父时间轴 (Sync)</option>
            <option value="independent" ${modeVal==='independent'?'selected':''}>独立实例时钟 (Independent)</option>
          </select>
        </label>
        <label class="field"><span>结束行为</span>
          <select class="input" id="ctStopMode">
            <option value="hide" ${stopVal==='hide'?'selected':''}>结束后隐藏</option>
            <option value="hold" ${stopVal==='hold'?'selected':''}>保持末帧姿势</option>
          </select>
        </label>
      </div>
      <div class="t-pair">
        <label class="field"><span>淡入时长 (s)</span><input class="input" id="ctFadeIn" type="number" step="0.01" min="0" value="${sec(fadeInVal)}"></label>
        <label class="field"><span>淡出时长 (s)</span><input class="input" id="ctFadeOut" type="number" step="0.01" min="0" value="${sec(fadeOutVal)}"></label>
      </div>
      <div class="t-pair" style="align-items:end">
        <label class="sc-tick" style="margin:0"><input id="ctLoop" type="checkbox" ${loopVal?'checked':''}> 循环播放子动作</label>
        <label class="field"><span>循环次数 (0=不限)</span><input class="input" id="ctReps" type="number" step="1" min="0" max="500" value="${repsVal}" ${loopVal?'':'disabled'}></label>
      </div>
      <p class="help-text">片段引用子场景动作，保存源场景后自动更新。${!existing&&root.sceneInstance.bindings?.[a.id]?'原有固定绑定将保留为一个同步片段。':''}</p>
    `,
    (existing?'<button class="btn ghost" id="ctDelete">删除片段</button>':'')+
    (editSource?`<button class="btn secondary" id="ctOpenSource">编辑源场景</button>`:'')+
    '<button class="btn ghost" id="ctCancel">取消</button><button class="btn primary" id="ctSave">'+(existing?'保存设置':'添加片段')+'</button>');

    $('ctLoop').onchange=e=>{$('ctReps').disabled=!e.target.checked;};
    $('ctSourceClip').onchange=e=>{
      const chosen=srcScene.animations.find(c=>c.id===e.target.value);
      if(chosen&&!existing){
        const spd=$('ctSpeed').valueAsNumber||1,off=$('ctOffset').valueAsNumber||0,st=$('ctStart').valueAsNumber||0;
        $('ctDuration').value=sec(Math.min(chosen.loop?Infinity:Math.max(.01,(chosen.duration-off)/spd),Math.max(.01,a.duration-st)));
        $('ctLoop').checked=Boolean(chosen.loop);$('ctReps').disabled=!chosen.loop;
      }
    };
    $('ctCancel').onclick=closeDialog;
    if($('ctOpenSource'))$('ctOpenSource').onclick=()=>{
      const location={clipId:$('ctSourceClip').value,time:$('ctOffset').valueAsNumber||0};
      closeDialog();editSource(root.sceneInstance.resourceId,location);
    };
    if(existing&&$('ctDelete'))$('ctDelete').onclick=()=>{
      if(commitEditing('删除子场景 Clip 片段',p=>{removeClipTrackSegment(p,a.id,instanceId,existing.id,{rebuildFn:refreshSceneInstances});})){
        closeDialog();refresh();
      }
    };
    $('ctSave').onclick=()=>{
      // Keep exact cut times and rates when only an unrelated setting changed.
      const number=(id,key)=>existing&&$(id).value===sec(existing[key])?existing[key]:$(id).valueAsNumber;
      const payload={
        sourceClip:$('ctSourceClip').value,
        start:number('ctStart','start'),
        duration:number('ctDuration','duration'),
        offset:number('ctOffset','offset'),
        speed:number('ctSpeed','speed'),
        mode:$('ctMode').value,
        stopMode:$('ctStopMode').value,
        fadeIn:number('ctFadeIn','fadeIn'),
        fadeOut:number('ctFadeOut','fadeOut'),
        loop:$('ctLoop').checked,
        repetitions:$('ctLoop').checked?Math.max(0,Math.round($('ctReps').valueAsNumber||0)):0
      };
      try{
        const ok=commitEditing(existing?'修改子场景 Clip 片段':'添加子场景 Clip 片段',p=>{
          if(existing)updateClipTrackSegment(p,a.id,instanceId,existing.id,payload);
          else addClipTrackSegment(p,a.id,instanceId,payload,{rebuildFn:refreshSceneInstances,preserveBinding:true});
        });
        if(ok){closeDialog();seek(payload.start);refresh();}
      }catch(err){toast(err.message,true);}
    };
  }
  function toTime(x,r){
    const d=clip().duration,t=cap((x-r.left)/r.width,0,1)*d;
    return snap&&t>0&&t<d?cap(Math.round(t*fps)/fps,0,d):t;
  }
  const at=(e,r)=>toTime(e.clientX,r);
  const bounds=()=>host.getBoundingClientRect();
  function pickTrack(button,e){
    const id=button.dataset.track,ids=lanes.filter(l=>!l.layerId&&!l.kind).map(l=>l.boneId);
    if(e.shiftKey&&ids.includes(anchor)){
      const l=ids.indexOf(id),h=ids.indexOf(anchor);pinned=ids.slice(Math.min(l,h),Math.max(l,h)+1);
    }else if(e.ctrlKey||e.metaKey){const old=selection().boneIds;pinned=old.includes(id)?old.filter(v=>v!==id):[...old,id];anchor=id;}
    else {pinned=[id];anchor=id;}
    selected=[];selectBone(id);halt();refresh();host.focus?.({preventScroll:true});
  }
  host.addEventListener('click',e=>{
    const toggleFields=e.target.closest('[data-fields]');
    if(toggleFields){
      const id=toggleFields.dataset.fields;
      if(!expandedFields.delete(id))expandedFields.add(id);
      else selected=selected.filter(k=>k.boneId!==id||!k.field);
      render();host.focus({preventScroll:true});return;
    }
    const toggleDetails=e.target.closest('[data-details]');
    if(toggleDetails){
      const id=toggleDetails.dataset.details;
      if(!hiddenDetails.delete(id)){
        hiddenDetails.add(id);
        selected=selected.filter(k=>k.boneId!==id||!k.kind);
      }
      render();host.focus({preventScroll:true});return;
    }
    const detail=e.target.closest('[data-detail]');
    if(detail){
      const row=detailRows[+detail.dataset.detail],key=row.keys[+e.target.dataset.point];
      if(!key&&!e.target.closest('[data-detail-name]'))return;
      if(key&&!row.readonly){
        if(e.detail)return;
        selected=[laneRef(row,key.time)];pinned=[];halt();
      }else{clearKeys();halt();}
      if(row.boneId)selectBone(row.boneId);
      if(row.kind==='fx'){
        const [scope]=JSON.parse(row.target);
        if(scope.startsWith('layer:'))state.selectedLayer=scope.slice(6);
      }
      if(row.kind==='material'||row.kind==='deform')state.selectedLayer=row.target;
      if(key)seek(key.time);
      refresh();host.focus({preventScroll:true});return;
    }
    const toggle=e.target.closest('[data-fold-track]'),pin=e.target.closest('[data-pin-track]');
    if(toggle||pin){toggleRow(toggle?.dataset.foldTrack||pin.dataset.pinTrack,toggle?'folded':'fixed');return;}
    const image=e.target.closest('[data-image-track]');
    if(image){
      const layer=imageLayer(image.dataset.imageTrack);if(!layer)return;
      clearKeys();halt();selectImage(layer,state.time);pinned=[layer.bone];refresh();host.focus?.({preventScroll:true});return;
    }
    const button=e.target.closest('[data-track]');if(button)pickTrack(button,e);
    if(e.detail===0){
      const handle=e.target.closest('[data-fx-edge]');
      if(handle){
        const fx=fxTarget(handle,handle.closest('[data-fx-window-lane]'));
        if(!fx.window)return;
        const edge=handle.dataset.fxEdge;
        clearKeys();halt();selectBone(fx.id);seek(fx.window[edge==='move'?'start':edge]);refresh();host.focus?.({preventScroll:true});return;
      }
      const cell=imageCell(e.target);
      if(cell){
        const layer=imageLayer(cell.layerId);if(imageLocked(layer))return;
        clearKeys();halt();selected=[cell.item];selectImage(layer,cell.item.time);
        refresh();host.focus?.({preventScroll:true});onImageSelect?.(cell.layerId,cell.item.time);return;
      }
      const target=e.target.closest('[data-ki]'),mk=e.target.closest('[data-marker]');
      if(mk){if(editable())marker('events',+mk.dataset.marker);else {seek(clip().events[+mk.dataset.marker]?.time||0);refresh();}}
      if(target){
        const id=target.closest('[data-bid]').dataset.bid,index=+target.dataset.ki;if(guarded(id))return;
        const k=clip().tracks[id][index];clearKeys();selected=[ref(id,k.time)];selectBone(id);seek(k.time);refresh();
        // Enter may replace the focused key. Keep subsequent shortcuts in the timeline.
        (findBlock(id)?.querySelector(`[data-ki="${index}"]`)||host).focus?.({preventScroll:true});
      }
    }
  });
  function recordAt(id,time){
    if(!requireEditing()||!project().bones.some(b=>b.id===id)||guarded(id))return;
    halt();selectBone(id);seek(time);if(requireEditing())insert();
  }
  function jump(time){
    halt();seek(time);host.focus?.({preventScroll:true});
    if(zoom>1){
      const lane=host.querySelector('[data-ruler]');
      host.scrollLeft=lane.clientWidth*time/clip().duration-(host.clientWidth-host.querySelector('.t-name').offsetWidth)/2;
    }
  }
  function jumpFrame(){
    halt();const end=Math.floor(clip().duration*fps+1e-8);
    modal('跳到帧',`<label class="field">帧号 · 0 – ${end}（${fps} fps）<input class="input" id="goFrame" type="number" required min="0" max="${end}" step="1" value="${Math.min(end,Math.round(state.time*fps))}"></label>`,
      '<button class="btn primary" id="goFrameApply">定位</button>');
    const field=$('goFrame');field.focus();field.select();
    $('goFrameApply').onclick=()=>{if(!field.reportValidity())return;const t=field.valueAsNumber/fps;closeDialog();jump(t);};
    field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('goFrameApply').click();}};
  }
  function adjacent(direction){
    const scope=new Set(selection().boneIds);let nearest=Infinity;
    let target;
    function consider(time){
      const distance=(time-state.time)*direction;
      if(distance>1e-9&&distance<nearest){nearest=distance;target=time;}
    }
    for(const lane of lanes)if(!lane.kind&&(!scope.size||scope.has(lane.boneId))){
      for(const key of lane.keys)consider(key.time);
      if(!lane.layerId){
        for(const time of details.starts.get(lane.boneId)||[])consider(time);
        for(const row of details.groups.get(lane.boneId)||[])for(const key of row.keys)consider(key.time);
      }
    }
    if(!scope.size)for(const row of details.groups.get('')||[])for(const key of row.keys)consider(key.time);
    if(Number.isFinite(nearest))jump(target);else toast('当前范围已无相邻关键帧');
  }
  function fitKeys(){
    const span=range||keyBounds(selected),start=span.start??span.min,end=span.end??span.max;
    if(!(end>start))return toast('请先设定区间或选择不同时间的键');
    zoom=cap(Math.floor(clip().duration/(end-start)*.88),1,12);render();
    const lane=host.querySelector('[data-ruler]');
    host.scrollLeft=lane.clientWidth*(start+end)/2/clip().duration-(host.clientWidth-host.querySelector('.t-name').offsetWidth)/2;
    onViewChange?.();
  }
  function spaceKeys(){
    apply({type:'space',keys:selected},'等距排列关键帧',()=>{
      const times=evenTimes(selected);selected=selected.map(k=>({...k,time:times.get(k.time)}));
    });
  }
  function rangeMenu(time){
    const start=range?.start??0,end=range?.end??clip().duration,times=selected.map(k=>k.time);
    const first=Math.min(...times),last=Math.max(...times);
    return [
      {label:'跳到帧…',shortcut:'G',action:jumpFrame},
      {label:'上一关键帧',shortcut:'[',action:()=>adjacent(-1)},
      {label:'下一关键帧',shortcut:']',action:()=>adjacent(1)},
      {label:'缩放到选区',shortcut:'F',disabled:!range&&!(last>first),action:fitKeys},
      {label:'等距排列所选键',disabled:!editable()||new Set(times).size<3,action:spaceKeys},
      {separator:true},
      {label:'将此处设为选区起点',disabled:time>=end-1e-5,action:()=>chooseRange(time,end)},
      {label:'将此处设为选区终点',disabled:time<=start+1e-5,action:()=>chooseRange(start,time)},
      {label:'用所选关键帧设置选区',disabled:times.length<2||last-first<1e-5,action:()=>chooseRange(first,last)},
      {label:'选中整个动作',action:()=>chooseRange(0,clip().duration)},
      {separator:true},
      {label:loopRange?'关闭选区循环':'开启选区循环',disabled:!range,action:toggleRangeLoop},
      {label:'清除选区',shortcut:'Esc',disabled:!range,action:clearRange}
    ];
  }
  function writeFxWindow(id,index,replacement,label){
    const a=clip(),node=project().bones.find(b=>b.id===id),windows=(a.effects?.[id]||[]).slice();
    if(effectReadonly(node)||index<0||index>windows.length||index===windows.length&&!replacement)return false;
    if(index===windows.length)windows.push(replacement);
    else windows.splice(index,1,...(replacement?[replacement]:[]));
    windows.sort((left,right)=>left.start-right.start);
    return commitEditing(label,p=>{const action=p.animations.find(item=>item.id===a.id);(action.effects??={})[id]=windows.map(w=>({...w}));});
  }
  function fxTarget(target,lane){
    const id=lane.dataset.fxWindowLane,el=target.closest('[data-fx-window]'),index=el?+el.dataset.fxWindow:-1;
    const node=project().bones.find(b=>b.id===id),window=clip().effects?.[id]?.[index];
    return {id,el,index,node,window};
  }
  function fxContext(e,lane){
    const {id,index,node,window}=fxTarget(e.target,lane);
    if(!effectNode(node))return;
    const time=at(e,lane.getBoundingClientRect()),action=clip(),doc=project(),revision=state.revision;
    const windows=action.effects?.[id]||[],reason=effectReadonly(node),kind=fxLabel(node);
    const locate=t=>{clearKeys();selectBone(id);seek(t);refresh();host.focus?.({preventScroll:true});};
    const write=(i,replacement,label)=>{if(doc===project()&&action===clip()&&revision===state.revision)writeFxWindow(id,i,replacement,label);};
    const addReason=reason||(windows.length>=effectLimits.windows?'此节点的特效时段已达上限':time>=action.duration?'请在动作终点前添加时段':'');
    const items=[{label:'在此添加'+kind+'时段',disabled:!!addReason,reason:addReason,action:()=>write(windows.length,{start:time,end:Math.min(action.duration,time+(node.kind==='trail'?.3:Math.max(.3,action.duration*.5)))},'添加特效时段')}];
    if(window){
      const {cutoff,end}=window,next={...window};
      if(cutoff===undefined)next.cutoff=Math.min(action.duration,end+.2);else delete next.cutoff;
      items.unshift({label:'定位时段起点',action:()=>locate(window.start)},{label:cutoff===undefined?'添加硬截断':'移除硬截断',disabled:!!reason,reason,action:()=>write(index,next,'调整特效截断')},
        {label:'删除此时段',disabled:!!reason,reason,danger:true,action:()=>write(index,null,'删除特效时段')},{separator:true});
    }
    locate(window?.start??time);
    contextMenu({x:e.clientX,y:e.clientY,label:window?fxTimes(window,node).summary:kind+' · '+sec(time)+' s',items});
  }
  host.addEventListener('contextmenu',e=>{
    const handle=e.target.closest('[data-tangent]'),compareLane=e.target.closest('[data-comparison-lane]');
    const compareDot=e.target.closest('[data-compare-key]');
    if(handle||compareLane&&compareDot){
      const record=compareDot&&comparison&&comparedDot(comparison,compareDot);
      const data=handle?tangentsFor(handle.closest('.t-lane')):record?tangentData(record.c,record.key.time):null;
      e.preventDefault();e.stopPropagation?.();
      if(drag)finish(true);
      if(data?.canWrite()){
        const item=curveRef(data.c,data.time);
        if(!selected.some(k=>match(k,item))){selected=[item];pinned=[];}
        if(compareLane&&selected.length===1)activeCurve=curveId(data.c.node.id,data.c.field);
        halt();selectBone(data.c.node.id);seek(data.time);refresh();
        contextMenu({x:e.clientX,y:e.clientY,label:'曲线切线 · '+sec(data.time)+' s',items:tangentItems(data)});
      }
      return;
    }
    const detail=e.target.closest('[data-detail]');
    if(detail){
      e.preventDefault();
      const row=detailRows[+detail.dataset.detail],node=project().bones.find(b=>b.id===row.boneId);
      const resource=project().bones.find(b=>b.id===node?.instanceOwner)?.sceneInstance?.resourceId;
      if(row.kind==='fx'&&!row.readonly&&editable()){
        const point=e.target.closest('[data-point]'),key=point&&row.keys[+point.dataset.point];
        const time=key?.time??state.time;
        if(key&&!selected.some(k=>match(k,laneRef(row,time))))selected=[laneRef(row,time)];
        stats();paintSelection();
        contextMenu({x:e.clientX,y:e.clientY,label:row.label,items:[
          ...(typeof row.keys[0]?.value==='number'?[{label:'在曲线视图编辑',action:()=>{
            activeCurve=curveId(row.boneId,row.target);state.timeline='curves';comparing=true;host.scrollTop=0;refresh();
          }}]:[]),
          {label:'调整缓动…',disabled:!key,action:()=>configureEasing()},
          {label:'移动所选关键帧…',disabled:!key,action:moveDialog},
          {label:'复制',disabled:!key,action:()=>copy()},
          {label:'粘贴到播放头',disabled:!canPaste(),action:()=>paste()},
          {label:'删除',disabled:!key,action:remove}
        ]});
        return;
      }
      if(resource&&editSource)contextMenu({x:e.clientX,y:e.clientY,label:row.label,items:[{label:'进入源场景编辑',action:()=>editSource(resource)}]});
      return;
    }
    const lane=e.target.closest('.t-lane'),button=e.target.closest('[data-track]')||e.target.closest('.t-heading')?.querySelector('[data-track]');
    const layerId=lane?.dataset.imageLayer||e.target.closest('[data-image-track]')?.dataset.imageTrack;
    if(!lane&&!button&&!layerId)return;
    e.preventDefault();e.stopPropagation?.();if(drag)finish(true);halt();
    if(lane?.hasAttribute('data-fx-window-lane')){fxContext(e,lane);return;}
    const id=button?.dataset.track||lane?.dataset.bid,key=e.target.closest('[data-ki]'),mark=e.target.closest('[data-marker]');
    const node=project().bones.find(b=>b.id===id),readonly=!node||guarded(id);
    let time=lane?at(e,lane.getBoundingClientRect()):state.time,label='时间标尺',items=[];
    if(layerId){
      const layer=imageLayer(layerId);if(!layer)return;
      const cell=imageCell(e.target),locked=imageLocked(layer);
      const all=getImageTrack(clip(),layerId).map(k=>ref(layer.bone,k.time,layerId));
      const pointerTime=time;
      if(cell&&!locked){
        time=cell.item.time;
        if(!selected.some(k=>match(k,cell.item))){clearKeys();selected=[cell.item];}
      }else clearKeys();
      selectImage(layer,time);
      const refs=cell?selected.slice():all;
      label=cell?'图片关键帧':'图片 · '+(layer.name||layer.id);
      const reason=locked?'图片或节点已锁定，请先解锁或编辑源场景':!editable()?editHint:undefined;
      items=[
        ...(onImageBlank?[{label:'在此插入透明空帧',disabled:!!reason||pointerTime>=clip().duration,reason,
          action:()=>onImageBlank(layerId,pointerTime)}]:[]),
        {label:'选择本轨道关键帧',disabled:locked||!all.length,reason,action:()=>{selected=all;pinned=[];refresh();}},
        {label:cell?'复制关键帧':'复制本轨道关键帧',shortcut:cell?'Ctrl C':undefined,disabled:locked||!refs.length,reason,action:()=>copy(refs)},
        {label:'粘贴到此轨道',disabled:!!reason||!canPaste(layer.bone,pointerTime,layerId),reason:reason||'请先复制一条图片轨上的关键帧，并留出足够时间',action:()=>paste(layer.bone,pointerTime,layerId)},
        {label:cell?'删除关键帧':'删除本轨道关键帧',shortcut:cell?'Delete':undefined,disabled:!!reason||!refs.length,reason,danger:true,action:()=>apply({type:'delete',keys:refs},'删除图片关键帧',clearKeys)}
      ];
      if(cell&&onImageSelect)items.unshift({label:'查看图片关键帧',action:()=>onImageSelect(layerId,time)},{separator:true});
    }else if(mark){
      const index=+mark.dataset.marker,event=clip().events[index];if(!event)return;
      time=event.time;label='游戏事件 · '+event.name;
      items=[{label:'在此处定位',action:()=>{seek(time);refresh();}},
        {label:'编辑游戏事件',disabled:!editable(),reason:!editable()?editHint:undefined,action:()=>marker('events',index)},
        {label:'删除游戏事件',disabled:!editable(),reason:!editable()?editHint:undefined,action:()=>commitEditing('删除游戏事件',p=>p.animations.find(a=>a.id===clip().id).events.splice(index,1))}];
    }else if(id){
      selectBone(id);
      if(key){
        const point=clip().tracks[id]?.[+key.dataset.ki];if(!point)return;
        time=point.time;const item=ref(id,time);
        if(!readonly&&!selected.some(k=>match(k,item))){selected=[item];pinned=[];}
        label=readonly?'只读关键帧':selected.length>1?`已选 ${selected.length} 个关键帧`:'关键帧';
      }else{clearKeys();pinned=[id];label='轨道 · '+node?.name;}
      seek(time);
      const refs=key?(readonly?[]:selected.slice()):(clip().tracks[id]||[]).map(k=>ref(id,k.time));
      const hasKeys=!readonly&&!!refs.length;
      const reason=isInstanceChild(node)?'引用子节点只读，请进入源场景编辑':node?.locked?'节点已锁定，请先解锁':readonly?'此轨道由接地约束控制，请先关闭约束':!refs.length?'此轨道还没有关键帧':undefined;
      const writeReason=!editable()?editHint:reason;
      const chooseKeys=()=>{selected=refs.slice();pinned=[];};
      const canEase=hasKeys&&!refs.some(k=>k.layerId);
      items=[
        {label:'记录当前姿势',shortcut:'K',disabled:!editable()||readonly,reason:!editable()||readonly?writeReason:undefined,action:()=>recordAt(id,time)},
        {label:'选择本轨道关键帧',disabled:readonly||!(clip().tracks[id]||[]).length,reason,action:()=>{selected=(clip().tracks[id]||[]).map(k=>ref(id,k.time));pinned=[];refresh();}},
        {separator:true},
        {label:key?'复制关键帧':'复制本轨道关键帧',shortcut:key?'Ctrl C':undefined,disabled:!hasKeys,reason,action:()=>copy(refs)},
        {label:'粘贴到此轨道',disabled:!editable()||readonly||!canPaste(id,time),reason:!editable()||readonly?writeReason:!clipboard.length?'请先复制关键帧':!canPaste(id,time)?'需复制单条轨道，且粘贴结果不能超出动作时长':undefined,action:()=>paste(id,time)},
        {label:key?'删除关键帧':'删除本轨道关键帧',shortcut:key?'Delete':undefined,disabled:!editable()||!hasKeys,reason:writeReason,danger:true,action:()=>apply({type:'delete',keys:refs},'删除关键帧',clearKeys)},
        {separator:true},
        {label:'插值 · 平滑',disabled:!editable()||!canEase,reason:writeReason,action:()=>apply({type:'ease',keys:refs,easing:'smooth'},'修改关键帧插值',chooseKeys)},
        {label:'插值 · 线性',disabled:!editable()||!canEase,reason:writeReason,action:()=>apply({type:'ease',keys:refs,easing:'linear'},'修改关键帧插值',chooseKeys)},
        {label:'插值 · 保持',disabled:!editable()||!canEase,reason:writeReason,action:()=>apply({type:'ease',keys:refs,easing:'step'},'修改关键帧插值',chooseKeys)},
        {label:'自定义缓动…',disabled:!editable()||!canEase,reason:writeReason,action:()=>configureEasing(refs)}
      ];
      if(key&&!readonly&&state.timeline==='curves'){
        const keys=(clip().tracks[id]||[]).filter(k=>!k.channels||k.channels.includes(channel));
        const data=tangentData({node,field:channel,keys},time);
        if(data)items.unshift({label:'曲线切线',children:tangentItems(data)},{separator:true});
      }
      if(isSceneInstance(node)){
        const clipSegEl=e.target.closest?.('[data-clip-seg]');
        const segId=clipSegEl?.dataset?.clipSeg||null;
        const resource=node.sceneInstance?.resourceId;
        const clipItems=[
          {label:'在此处添加子场景 Clip…',disabled:!editable()||node.locked,action:()=>openClipDialog(id,null,time)}
        ];
        if(segId){
          clipItems.push(
            {label:'编辑此 Clip 片段…',disabled:!editable()||node.locked,action:()=>openClipDialog(id,segId)},
            {label:'删除此 Clip 片段',disabled:!editable()||node.locked,danger:true,action:()=>commitEditing('删除子场景 Clip 片段',p=>{removeClipTrackSegment(p,clip().id,id,segId,{rebuildFn:refreshSceneInstances});})}
          );
        }else if(node.sceneInstance.bindings?.[clip().id]&&!clip().clipTracks?.[id]?.length){
          clipItems.push({label:'升级为灵活 Clip 轨道',disabled:!editable()||node.locked,action:()=>commitEditing('升级为子场景 Clip 轨道',p=>{upgradeBindingToClipTrack(p,clip().id,id,{rebuildFn:refreshSceneInstances});})});
        }
        if(resource&&editSource)clipItems.push({label:'进入源场景编辑动作',action:()=>segId?openClipSource(id,segId,time):editSource(resource)});
        items=[...clipItems,{separator:true},...items];
      }
      if(isInstanceChild(node)&&editSource){
        const resource=project().bones.find(b=>b.id===node.instanceOwner)?.sceneInstance?.resourceId;
        if(resource)items.push({separator:true},{label:'进入源场景编辑',action:()=>editSource(resource)});
      }
    }else{
      items=[{label:'在此处定位',action:()=>{seek(time);refresh();}},
        {label:'记录所选节点的姿势',shortcut:'K',disabled:!editable()||!project().bones.some(b=>b.id===state.selected)||guarded(state.selected),reason:!editable()?editHint:undefined,action:()=>recordAt(state.selected,time)},
        {label:'粘贴到此时间',disabled:!editable()||!canPaste(null,time),reason:!editable()?editHint:undefined,action:()=>paste(null,time)},
        {label:'添加游戏事件',disabled:!editable(),reason:!editable()?editHint:undefined,action:()=>{if(!requireEditing())return;seek(time);marker('events');}},
        {label:'添加动作阶段',disabled:!editable(),reason:!editable()?editHint:undefined,action:()=>{if(!requireEditing())return;seek(time);marker('phases');}}];
    }
    const owner=layerId?imageLayer(layerId)?.bone:id;
    if(owner){
      const keyMenu=key||e.target.closest('[data-image-key]');
      if(keyMenu&&selected.length&&!(layerId?imageLocked(imageLayer(layerId)):readonly)){
        items.unshift({label:'移动所选关键帧…',disabled:!editable(),reason:editable()?undefined:editHint,action:moveDialog},{separator:true});
      }else if(!keyMenu){
        items.unshift({label:prefs.fixed.has(owner)?'取消固定':'固定轨道',action:()=>toggleRow(owner,'fixed')},{separator:true});
      }
    }
    refresh();host.focus?.({preventScroll:true});
    const revision=state.revision,action=clip(),doc=project();
    const actions=[...items,{separator:true},...rangeMenu(time)].map(item=>!item.action?item:{...item,action:()=>{
      if(doc===project()&&revision===state.revision&&action===clip())return item.action();
    }});
    contextMenu({x:e.clientX,y:e.clientY,label:`${label} · ${sec(time)} s`,items:actions});
  });
  function gesture(g,event){
    const previous=drag;
    // On release, also invalidate rows mounted while scrolling a marquee.
    // The preview may have modified buttons without changing cached markup.
    if(keyWindow&&!g&&drag){
      if(drag.kind==='key'&&drag.previousKeys===selected&&selected.length===1&&
         !selected[0].kind&&!selected[0].field&&!selected[0].layerId&&state.timeline!=='curves'&&
         !drag.cell&&drag.value==null&&drag.startLeft===host.scrollLeft&&!drag.scrolled){
        // Moving an already selected transform key changes only its translation.
        // Remove that preview so the normal markup diff can preserve other rows.
        for(const button of drag.targets)button.style.translate='';
      }else if(drag.kind==='key'||drag.kind==='box'){
        // Preview directly touches DOM styles. The mounted buttons need
        // repainting even when the authored key data did not change.
        for(const i of keyWindow.painted.keys())keyWindow.painted.set(i,null);
      }else if(drag.kind==='event'||drag.kind==='fx-window'||drag.seg)keyWindow.content=null;
    }
    drag=g;onDrag(g);
    if(!g&&previous?.capture&&host.hasPointerCapture?.(previous.pointerId))host.releasePointerCapture(previous.pointerId);
    if(event?.isTrusted&&['key','box','fx-window','tangent','compare-box','compare-keys'].includes(g?.kind)&&host.setPointerCapture){
      host.setPointerCapture(event.pointerId);
      g.capture=true;
    }
  }
  function tangentsFor(lane){
    return lane?.dataset.bid?tangentRows.get(lane.dataset.bid):comparison?.tangents;
  }
  function changeTangent(g,dx,dy,alt){
    const scale=100/(g.data.y(0)-g.data.y(1));
    const mode=alt?'broken':g.data.mode;
    return dragTangent(g.data.segments,g.side,dx/g.r.width*clip().duration,-dy/g.r.height*scale,mode);
  }
  host.addEventListener('keydown',e=>{
    const handle=e.target.closest?.('[data-tangent]');
    const step={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(!handle||!step||drag)return;
    const track=handle.closest('.t-lane'),data=tangentsFor(track),r=track.getBoundingClientRect();
    if(!data?.canWrite())return;
    e.preventDefault();e.stopPropagation();halt();
    const side=handle.dataset.tangent,amount=e.shiftKey?8:2;
    const sel=track.dataset.bid?`.t-lane[data-bid="${CSS.escape(track.dataset.bid)}"]`:'[data-comparison-lane]';
    if(writeTangents(data,changeTangent({data,side,r},step[0]*amount,step[1]*amount,e.altKey),'调整曲线手柄')){
      host.querySelector(`${sel} [data-tangent="${side}"]`)?.focus({preventScroll:true});
    }
  });
  let lastTap=null;
  host.addEventListener('pointerdown',e=>{
    const track=e.target.closest('.t-lane');if(!track||e.button!==0||drag)return;
    e.preventDefault();closeContextMenu();halt();host.focus?.({preventScroll:true});const r=track.getBoundingClientRect(),x=e.clientX,y=e.clientY;
    const ctrl=e.ctrlKey||e.metaKey||e.shiftKey;
    const key=e.target.closest('[data-ki]'),id=track.dataset.bid,mark=e.target.closest('[data-marker]'),edge=e.target.closest('[data-range-edge]'),head=e.target.closest('[data-playhead]');
    const clipResize=e.target.closest?.('[data-clip-resize]'),clipSeg=e.target.closest?.('[data-clip-seg]');
    const g={r,x,y,track,startLeft:host.scrollLeft,pointerId:e.pointerId,revision:state.revision,clip:clip().id,doc:project(),previousTime:state.time,
      previousKeys:selected,previousTracks:pinned,previousAnchor:anchor,
      previousNode:{selected:state.selected,selectedIds:state.selectedIds,selectedLayer:state.selectedLayer,inspectLayer:state.inspectLayer}};
    const handle=e.target.closest('[data-tangent]');
    if(handle){
      const data=tangentsFor(track);
      if(data?.canWrite())gesture({...g,kind:'tangent',data,side:handle.dataset.tangent},e);
      return;
    }
    if(track.hasAttribute('data-fx-window-lane')){
      const fx=fxTarget(e.target,track),edge=e.target.closest('[data-fx-edge]')?.dataset.fxEdge||'move';
      if(!effectNode(fx.node))return;
      clearKeys();selectBone(fx.id);
      if(!fx.window||effectReadonly(fx.node)){seek(fx.window?.start??at(e,r));refresh();return;}
      // Seeking can replace the lane and its buttons. Capture on the stable
      // timeline host so releasing over a different panel still ends the drag.
      gesture({...g,...fx,kind:'fx-window',edge},e);
      return;
    }
    const point=e.target.closest('[data-point]');
    if(point){
      const row=detailRows[+point.closest('[data-detail]').dataset.detail];
      if(row.readonly)return;
      const k=row.keys[+point.dataset.point],item=laneRef(row,k.time);
      const found=selected.some(a=>match(a,item));
      if(ctrl&&found){selected=selected.filter(a=>!match(a,item));refresh();return;}
      if(!found){
        selected=ctrl?[...selected.filter(a=>!row.field||a.boneId!==id||a.time!==k.time||a.field||a.layerId||a.kind),item]:[item];
        pinned=[];
      }
      if(id)selectBone(id);
      if(row.kind==='fx'){
        const [scope]=JSON.parse(row.target);
        if(scope.startsWith('layer:'))state.selectedLayer=scope.slice(6);
      }
      if(row.kind==='material'||row.kind==='deform')state.selectedLayer=row.target;
      seek(k.time);paintSelection();stats();
      if(editable())beginKey({...g,kind:'key',id,k,key:point,channel:row.field,...keyBounds(selected),scale:0},e);
      return;
    }
    if(track.dataset.comparisonLane!==undefined&&comparison){
      const session=comparison,dot=e.target.closest('[data-compare-key]'),previousCurve=activeCurve,previousChannel=channel;
      const record=dot&&comparedDot(session,dot),initial=ctrl?comparedSelection(session).map(({item})=>item):[];
      if(!record){gesture({...g,kind:'compare-box',session,initial,add:ctrl},e);return;}
      const writable=session.canWrite(record.c),picked=pickCompared(record,ctrl);
      if(!writable||!picked){seek(!picked&&selected.length===1?selected[0].time:record.key.time);refresh();return;}
      const records=comparedSelection(session);
      selected=records.map(({item})=>item);
      gesture({...g,kind:'compare-keys',session,record,records,previousCurve,previousChannel,...keyBounds(selected)},e);
      selectionIndex=selectedTimes(selected);paintComparedSelection(session);stats();
      return;
    }
    if(head){gesture({...g,kind:'scrub'});seek(at(e,r));return;}
    if(edge&&range){gesture({...g,kind:'edge',edge:edge.dataset.rangeEdge,previous:{...range},previousLoop:loopRange});return;}
    if(mark&&!editable()){seek(clip().events[+mark.dataset.marker]?.time||0);return;}
    if(mark&&ctrl){
      const event=clip().events[+mark.dataset.marker],item={kind:'event',boneId:'',target:event.name,time:event.time};
      selected=selected.some(k=>match(k,item))?selected.filter(k=>!match(k,item)):[...selected,item];
      refresh();host.focus({preventScroll:true});return;
    }
    if(mark){gesture({...g,kind:'event',mark,index:+mark.dataset.marker});return;}
    if((clipResize||clipSeg)&&id&&!key){
      const segId=clipResize?.dataset.clipResize||clipSeg?.dataset.clipSeg;
      const seg=getClipTrackSegments(clip(),id).find(s=>s.id===segId);
      const blockEl=clipSeg||clipResize?.closest?.('[data-clip-seg]');
      const node=project().bones.find(n=>n.id===id);
      const child=resolveSourceClip(project().sceneLibrary?.[node?.sceneInstance?.resourceId]?.scene,seg);
      if(!child)return;
      clearKeys();selectBone(id);
      const edge=clipResize?.dataset.edge,stretch=e.ctrlKey||e.metaKey;
      gesture({...g,kind:edge||stretch?'clip-resize':'clip-move',id,segId,seg,child,edge,stretch,
        copy:!edge&&!stretch&&e.altKey,readonly:!editable()||guarded(id),previousTime:state.time,el:blockEl});
      return;
    }
    const imageKey=e.target.closest('[data-image-key]');
    if(key||imageKey){
      const cell=imageCell(e.target),divider=cell&&e.target.closest('[data-image-edge]');
      if(imageKey?(!cell||imageLocked(imageLayer(cell.layerId))):guarded(id))return;
      const k=cell?.point||clip().tracks[id][+key.dataset.ki],item=cell?.item||ref(id,k.time);
      const alreadyHere=!cell&&!ctrl&&selected.length===1&&match(selected[0],item)&&
        state.selected===id&&state.selectedIds?.length===1&&!state.inspectLayer&&state.time===k.time&&
        state.stage===(state.autoKey?'animate':'preview')&&state.timeline==='keys';
      if(cell)selectImage(imageLayer(cell.layerId),k.time);
      else if(!alreadyHere){selectBone(id);seek(k.time);}
      const found=selected.some(a=>match(a,item));
      if(divider){selected=[item];pinned=[];}
      else if(ctrl&&found){selected=selected.filter(a=>!match(a,item));refresh();return;}
      else if(!found){
        const previous=cell?selected:selected.filter(a=>!a.field||a.boneId!==id||a.time!==k.time);
        selected=ctrl?[...previous,item]:[item];if(!ctrl)pinned=[];
      }
      if(!editable()){refresh();if(cell)onImageSelect?.(cell.layerId,k.time);return;}
      if(!alreadyHere)paintSelection();
      const limits=divider?{before:cell.keys[cell.index-1].time,after:cell.keys[cell.index+1]?.time}:null;
      beginKey({...g,kind:'key',id,k,key:key||imageKey,channel,cell,limits,...keyBounds(selected),scale:+track.dataset.scale},e);
      stats();return;
    }
    if(track.hasAttribute('data-ruler')||!id&&!track.closest('[data-detail]')){
      gesture({...g,kind:track.hasAttribute('data-ruler')&&e.shiftKey?'span':'scrub',start:at(e,r),previous:range&&{...range},previousLoop:loopRange});seek(at(e,r));return;
    }
    if(!ctrl)clearKeys();
    if(id)selectBone(id);if(track.dataset.imageLayer)state.selectedLayer=track.dataset.imageLayer;
    const inPins=!!pinPane?.contains(track);
    seek(at(e,r));
    const view=inPins?pinPane:host;
    gesture({...g,kind:'box',old:selected.slice(),view,inPins,
      originY:y-view.getBoundingClientRect().top+view.scrollTop},e);
  });
  host.addEventListener('dblclick',e=>{
    if(e.button!==undefined&&e.button!==0)return;
    if(e.target.closest('[data-detail]')||e.target.closest('.t-compare'))return;
    if(e.target.closest('[data-ki]')||e.target.closest('[data-image-layer]')||e.target.closest('[data-fx-window-lane]'))return;
    const clipSeg=e.target.closest?.('[data-clip-seg]');
    if(clipSeg){const lane=clipSeg.closest('[data-bid]');if(lane&&lastTap)openClipSource(lane.dataset.bid,clipSeg.dataset.clipSeg,at(e,lane.getBoundingClientRect()));lastTap=null;return;}
    if(!requireEditing())return;
    const clipUpg=e.target.closest?.('[data-clip-upgrade]');
    if(clipUpg){const id=clipUpg.dataset.clipUpgrade;commitEditing('升级为子场景 Clip 轨道',p=>{upgradeBindingToClipTrack(p,clip().id,id,{rebuildFn:refreshSceneInstances});});return;}
    const lane=e.target.closest('[data-bid]');if(lane)recordAt(lane.dataset.bid,at(e,lane.getBoundingClientRect()));
  });
  function paintSelection(){
    selectionIndex=selectedTimes(selected);
    if(comparison?.dots)paintComparedSelection(comparison);
    for(const el of host.querySelectorAll('[data-point]')){
      const row=detailRows[+el.closest('[data-detail]').dataset.detail];
      el.classList.toggle('picked',selectionIndex.has(keyTrack(row),row.keys[+el.dataset.point].time));
    }
    for(const el of host.querySelectorAll('[data-marker]')){
      const marker=clip().events[+el.dataset.marker];
      if(marker)el.classList.toggle('picked',selectionIndex.has(keyTrack({boneId:'',kind:'event',target:marker.name}),marker.time));
    }
    for(const el of host.querySelectorAll('.t-key,[data-image-key]')){
      const lane=el.closest('[data-bid]'),id=lane.dataset.bid,layer=lane.dataset.imageLayer;
      const time=layer?getImageTrack(clip(),layer)[+el.dataset.imageKey]?.time:clip().tracks[id]?.[+el.dataset.ki]?.time;
      const on=selectionIndex.has(layer?imageSlot(layer):id,time)||!layer&&state.timeline==='curves'&&selectionIndex.has(keyTrack({boneId:id,field:channel}),time);
      if(el.classList.contains('picked')!==on){el.classList.toggle('picked',on);el.setAttribute('aria-pressed',String(on));}
    }
  }
  function collectKeyPreview(g){
    g.targets=[...host.querySelectorAll('.picked')].filter(el=>el.dataset.ki!==undefined||el.dataset.point!==undefined||el.dataset.marker!==undefined);
    g.cells=[];
    for(const el of host.querySelectorAll('[data-image-key]')){
      const c=imageCell(el);if(!c)continue;
      const next=c.keys[c.index+1],slot=imageSlot(c.layerId);
      const left=selectionIndex.has(slot,c.point.time),right=next&&selectionIndex.has(slot,next.time);
      if(left||right)g.cells.push({el,left,right,start:c.point.time,end:next?.time??clip().duration});
    }
  }
  function beginKey(g,e){
    g.delta=0;
    g.lastLeft=host.scrollLeft;
    collectKeyPreview(g);
    gesture(g,e);
  }
  function paintKeyPreview(g){
    const d=clip().duration;
    for(const el of g.targets)el.style.translate=g.delta/d*g.r.width+'px 0';
    for(const {el,start,end,left,right} of g.cells){
      const from=start+(left?g.delta:0),to=end+(right?g.delta:0),length=Math.max(0,to-from);
      el.style.left=from/d*100+'%';el.style.width=length/d*100+'%';
      const duration=el.querySelector('small');if(duration)duration.textContent=sec(length)+' s';
    }
  }
  const scrollSpeed=(p,lo,hi)=>p<lo+12?-cap(lo+12-p,2,36):p>hi-12?cap(p-hi+12,2,36):0;
  const currentGesture=g=>g.doc===project()&&g.clip===clip().id&&g.revision===state.revision;
  function sweep(g,x,y,released=false){
    if(drag!==g)return;
    if(!currentGesture(g)){finish(true);return;}
    const view=g.view,rect=view.getBoundingClientRect(),sheet=bounds();
    const y0=rect.top+(g.inPins?0:stickyHeight()),y1=rect.top+view.clientHeight;
    const x0=sheet.left+host.querySelector('.t-name').offsetWidth,x1=sheet.left+host.clientWidth;
    if(!g.box){
      g.box=document.createElement('div');g.box.className='t-box';document.body.append(g.box);
      // Keep layout in sheet coordinates. Virtualized keys can disappear or
      // reappear while the pointer remains at the edge of the viewport.
      g.rows=[];
      host.querySelectorAll('.t-lane[data-bid]').forEach((el,i)=>{
        if(!!pinPane?.contains(el)!==g.inPins)return;
        const row=el.parentElement;
        g.rows.push({lane:lanes[i],y:row.getBoundingClientRect().top-rect.top+view.scrollTop,height:row.clientHeight});
      });
    }
    const baseX=g.r.left+g.startLeft-host.scrollLeft,baseY=rect.top-view.scrollTop;
    const startX=g.x-g.r.left,endX=cap(x,x0,x1)-baseX,endY=cap(y,y0,y1)-baseY;
    const area={left:Math.min(startX,endX),right:Math.max(startX,endX),top:Math.min(g.originY,endY),bottom:Math.max(g.originY,endY),width:g.r.width,duration:clip().duration};
    const left=cap(baseX+area.left,x0,x1),top=cap(baseY+area.top,y0,y1);
    Object.assign(g.box.style,{left:left+'px',top:top+'px',width:Math.max(0,Math.min(x1,baseX+area.right)-left)+'px',height:Math.max(0,Math.min(y1,baseY+area.bottom)-top)+'px'});
    selected=g.old.slice();const picked=selectedTimes(selected);
    boxKeys(g.rows,area,(lane,time)=>{
      if(!picked.has(keyTrack(lane),time)&&!(lane.field&&picked.has(lane.boneId,time))){
        selected.push(laneRef(lane,time));picked.add(keyTrack(lane),time);
      }
    });
    if(released)return; // finish() paints the committed selection.
    paintSelection();
    if(g.count!==selected.length){stats();g.count=selected.length;}
    const dx=scrollSpeed(x,x0,x1),dy=scrollSpeed(y,y0,y1);
    if(g.frame)cancelAnimationFrame(g.frame);
    if(dx||dy)g.frame=requestAnimationFrame(()=>{
      if(drag!==g)return;
      const sx=host.scrollLeft,sy=view.scrollTop;
      if(dx)host.scrollLeft+=dx;if(dy)view.scrollTop+=dy;
      if(sx!==host.scrollLeft||sy!==view.scrollTop){syncScroll();sweep(g,x,y);}
    });
  }
  function scrollDraggedKeys(g,e,vertical){
    if(g.frame)cancelAnimationFrame(g.frame);
    g.frame=0;
    if(vertical||zoom<=1||e.type!=='pointermove')return;
    const rect=bounds(),heading=host.querySelector('.t-name').offsetWidth;
    const speed=scrollSpeed(e.clientX,rect.left+heading,rect.left+host.clientWidth);
    if(!speed)return;
    const {clientX,clientY,pointerId}=e;
    g.frame=requestAnimationFrame(()=>{
      if(drag!==g)return;
      const before=host.scrollLeft;
      host.scrollLeft+=speed;
      if(before===host.scrollLeft)return;
      moving({clientX,clientY,pointerId,type:'pointermove',buttons:1});
    });
  }
  function sweepCompared(g,x,y){
    const r=g.track.getBoundingClientRect(),viewport=host.getBoundingClientRect();
    const left=Math.max(viewport.left,r.left),right=Math.min(viewport.right,r.right);
    const top=Math.max(viewport.top+stickyHeight(),r.top),bottom=Math.min(viewport.bottom,r.bottom);
    const x1=cap(Math.min(g.x,x),left,right),x2=cap(Math.max(g.x,x),left,right);
    const y1=cap(Math.min(g.y,y),top,bottom),y2=cap(Math.max(g.y,y),top,bottom);
    if(!g.box){g.box=document.createElement('div');g.box.className='t-box';document.body.append(g.box);}
    Object.assign(g.box.style,{left:x1+'px',top:y1+'px',width:(x2-x1)+'px',height:(y2-y1)+'px'});
    const items=new Map(g.initial.map(item=>[JSON.stringify([keyTrack(item),item.time]),item]));
    for(const {el,record:{c,item}} of g.session.dots){
      if(!g.session.canWrite(c))continue;
      const px=r.left+parseFloat(el.style.left)*r.width/100,py=r.top+parseFloat(el.style.top)*r.height/100;
      if(px<x1||px>x2||py<y1||py>y2)continue;
      const id=JSON.stringify([keyTrack(item),item.time]);
      items.set(id,item);
    }
    selected=[...items.values()];pinned=[];anchor=null;
    selectionIndex=selectedTimes(selected);paintComparedSelection(g.session);stats();
  }
  function previewCompared(g,x,y){
    const r=g.track.getBoundingClientRect(),dx=x-g.x,dy=y-g.y,{a,scales}=g.session;
    const vertical=Math.abs(dy)>Math.abs(dx),time=g.record.key.time;
    const offset=time+(dx+host.scrollLeft-g.startLeft)*a.duration/r.width;
    const delta=(snap?Math.round(offset*fps)/fps:offset)-time;
    g.delta=vertical?0:cap(delta,-g.min,a.duration-g.max);
    g.outside=!vertical&&(g.min+delta< -1e-9||g.max+delta>a.duration+1e-9);
    g.offsets=vertical?comparisonOffsets(g.records,unit=>{
      const {high,low}=scales.get(unit);
      return -dy*(high-low)/r.height;
    }):null;
    for(const record of g.records){
      const {c,key}=record,el=g.session.dotFor.get(record);
      const scale=scales.get(c.unit),value=comparisonValue(c,key);
      const dy=vertical?(scale.y(shiftedComparisonValue(c,key,g.offsets.get(c.unit)))-scale.y(value))*r.height/100:0;
      el.style.translate=`${g.delta/a.duration*r.width}px ${dy}px`;
    }
    $('keyStats').textContent=g.outside?'关键帧超出动作范围':vertical?`调整 ${g.records.length} 个键的数值`:`${g.delta>0?'+':''}${+(g.delta*fps).toFixed(2)} 帧 · ${sec(time+g.delta)} s`;
  }
  function moving(e){
    const g=drag;if(!g||e.pointerId!==g.pointerId)return;
    if(!currentGesture(g)){finish(true);return;}
    if(g.capture&&e.type==='pointermove'&&e.buttons===0){finish(true);return;}
    if((g.kind==='key'||g.kind==='event')&&!editable()){finish(true);return;}
    const dx=e.clientX-g.x,dy=e.clientY-g.y,d=clip().duration,t=at(e,g.r);
    // Scrubbing is direct preview, even for sub-threshold pointer movement.
    // Other gestures retain a drag threshold so a click cannot change data.
    if(g.kind==='scrub'){g.changed=true;seek(t);return;}
    if(!g.changed&&(g.kind==='fx-window'?Math.abs(dx):Math.hypot(dx,dy))<3)return;
    g.changed=true;
    if(g.kind==='compare-box'||g.kind==='compare-keys'){
      if(!comparisonCurrent(g.session)||!g.track.isConnected){finish(true);return;}
      if(g.kind==='compare-box')sweepCompared(g,e.clientX,e.clientY);
      else previewCompared(g,e.clientX,e.clientY);
      return;
    }
    if(g.kind==='tangent'){
      if(!g.data.canWrite()||!g.track.isConnected){finish(true);return;}
      g.segments=changeTangent(g,dx,dy,e.altKey);
      paintTangents(g.track,g.data,g.segments,d);return;
    }
    if(g.kind==='event'){g.time=t;g.mark.style.left=t/d*100+'%';seek(t);return;}
    if(g.kind==='fx-window'){
      if(effectReadonly(g.node)){finish(true);return;}
      g.next=dragEffectWindow(g.window,d,g.edge,dx/g.r.width*d,snap?fps:0);
      seek(g.next[g.edge==='move'?'start':g.edge]);
      if(!g.el?.isConnected){
        const lane=[...host.querySelectorAll('[data-fx-window-lane]')].find(lane=>lane.dataset.fxWindowLane===g.id);
        g.el=lane?.querySelector(`[data-fx-window="${g.index}"]`);
      }
      if(!g.el)return;
      const {start,end,cutoff}=g.next;
      for(const [key,value] of [['start',start],['length',end-start],['end',end],['cutoff',cutoff??end],['tail',(cutoff??end)-end]])g.el.style.setProperty('--fx-'+key,fxPct(value,d));
      const {point,timing}=fxTimes(g.next,g.node);
      g.el.classList.toggle('is-point',point);
      g.el.classList.add('is-dragging');
      g.el.querySelector('.t-fx-body span').textContent=g.edge==='cutoff'?sec(cutoff)+' s':timing;
      return;
    }
    if(g.seg){
      if(g.readonly)return;
      g.patch=clipDragPatch(g.seg,g.child,d,{edge:g.edge,stretch:g.stretch,delta:dx/g.r.width*d,fps:snap?fps:0});
      const {start,duration,speed}={...g.seg,...g.patch};
      seek(g.kind==='clip-move'||g.edge==='start'?start:Math.min(d,start+duration));
      if(!g.el?.isConnected)g.el=findBlock(g.id,g.segId);
      if(g.el){
        if(g.copy&&!g.ghost){g.ghost=g.el.cloneNode(true);g.ghost.removeAttribute('data-clip-seg');g.el.after(g.ghost);}
        const el=g.ghost||g.el;
        el.classList.add('is-dragging');
        el.style.left=start/d*100+'%';el.style.width=Math.min(d-start,duration)/d*100+'%';
        el.querySelector('b').textContent=(g.copy?'复制 · ':'')+(g.stretch?sec(speed)+'× · ':'')+sec(start)+' – '+sec(start+duration)+' s';
      }
      return;
    }
    if(g.kind==='span'){
      if(!setRange(Math.min(g.start,t),Math.max(g.start,t)))return;
      paintRange();seek(t);return;
    }
    if(g.kind==='edge'){
      const previous=g.previous;
      const start=g.edge==='start'?cap(t,0,previous.end-1e-5):previous.start;
      const end=g.edge==='end'?cap(t,previous.start+1e-5,d):previous.end;
      if(!setRange(start,end))return;
      paintRange();seek(range[g.edge]);return;
    }
    if(g.kind==='box'){sweep(g,e.clientX,e.clientY);return;}
    const {min,max}=g;
    const scroll=host.scrollLeft;
    const raw=g.k.time+(dx+scroll-g.startLeft)/g.r.width*d;
    const lastDelta=g.delta,lastValue=g.value,lastOutside=g.outside;
    const offset=(snap?Math.round(raw*fps)/fps:raw)-g.k.time;
    g.delta=cap(offset,-min,d-max);
    if(g.limits){
      const gap=snap?1/fps:1.01e-5;
      const start=Math.min(g.k.time,g.limits.before+gap);
      const end=Math.max(g.k.time,(g.limits.after??d)-gap);
      g.delta=cap(g.k.time+g.delta,start,end)-g.k.time;
    }
    const vertical=g.scale&&Math.abs(dy)>Math.abs(dx);
    g.outside=!vertical&&!g.limits&&(min+offset< -1e-9||max+offset>d+1e-9);
    if(vertical){
      g.delta=0;g.value=dragCurveValue(g.k,g.channel,dy,g.scale,g.r.height);
      const baseY=+(g.key.dataset.baseY??(g.key.dataset.baseY=parseFloat(g.key.style.top)));
      g.key.style.top=cap(baseY+(curveValue(g.k,g.channel)-g.value)/g.scale*100,0,100)+'%';
      $('keyStats').textContent=formatCurveValue(g.value,g.channel);
    }else{
      g.value=null;if(g.key.dataset.baseY)g.key.style.top=g.key.dataset.baseY+'%';
      $('keyStats').textContent=g.outside?'超出动作范围':g.limits?'停留 '+sec(g.k.time+g.delta-g.limits.before)+' s':`${g.delta>0?'+':''}${+(g.delta*fps).toFixed(2)} 帧 · ${sec(g.k.time+g.delta)} s`;
    }
    if(g.lastLeft!==scroll){
      g.lastLeft=scroll;
      syncScroll();
    }else if(lastDelta!==g.delta||lastValue!==g.value||lastOutside!==g.outside)paintKeyPreview(g);
    if(lastDelta!==g.delta)seek(g.k.time+g.delta);
    scrollDraggedKeys(g,e,vertical);
  }
  document.addEventListener('pointermove',moving);
  function finish(cancel){
    if(!drag)return;const g=drag;gesture(null);g.box?.remove();
    if(g.frame)cancelAnimationFrame(g.frame);
    if(cancel||!currentGesture(g)){
      if(currentGesture(g)){
        if(g.kind==='span'||g.kind==='edge'){range=g.previous;loopRange=g.previousLoop;}
        if(g.seg||g.kind==='key'||g.kind==='box'||g.kind==='event'||g.kind==='fx-window'||g.kind==='compare-box'||g.kind==='compare-keys'){
          selected=g.previousKeys;pinned=g.previousTracks;anchor=g.previousAnchor;
          Object.assign(state,g.previousNode);
          if(trackView==='branch')branchSelection=state.selected;
        }
        if(g.kind==='compare-keys'){activeCurve=g.previousCurve;channel=g.previousChannel;}
        seek(g.previousTime);
      }
      lastTap=null;refresh();return;
    }
    if(g.kind==='compare-box'||g.kind==='compare-keys'){
      if(g.kind==='compare-box'){
        if(!g.changed){if(!g.add)clearKeys();seek(at({clientX:g.x},g.r));}
      }else if(!g.changed)seek(g.record.key.time);
      else if(g.offsets&&setComparedOffsets(g.session,g.records,g.offsets)){seek(g.record.key.time);return;}
      else if(g.outside)toast('关键帧超出动作范围，请调整时间。',true);
      else if(g.delta&&moveKeys(selected,g.delta)){seek(g.record.key.time+g.delta);return;}
      refresh();return;
    }
    if(g.kind==='tangent'){
      if(!g.segments||!writeTangents(g.data,g.segments,'调整曲线手柄'))refresh();
      return;
    }
    if(g.kind==='fx-window'){
      if(!g.changed)seek(g.window[g.edge==='move'?'start':g.edge]);
      else if(g.next&&Object.keys(g.next).some(k=>Math.abs(g.next[k]-g.window[k])>1e-8)){
        if(writeFxWindow(g.id,g.index,g.next,g.edge==='move'?'移动特效时段':'调整特效时段'))return;
        seek(g.previousTime);
      }
      refresh();return;
    }
    if(g.seg){
      // Refresh replaces the block DOM between clicks in the desktop editor.
      // Match the same segment across those renders, including on locked rows.
      const prev=lastTap;lastTap=null;
      if(!g.changed){
        const time=toTime(g.x,g.r),now=performance.now();
        if(prev&&prev.id===g.id&&prev.segId===g.segId&&prev.clip===g.clip&&now-prev.now<430&&Math.hypot(prev.x-g.x,prev.y-g.y)<5){
          openClipSource(g.id,g.segId,time);return;
        }
        lastTap={id:g.id,segId:g.segId,clip:g.clip,now,x:g.x,y:g.y};seek(time);
      }else if(!g.readonly&&editable()&&g.patch&&Object.entries(g.patch).some(([k,v])=>!exact(v,g.seg[k]))){
        const action=g.copy?'复制':g.stretch?'变速':g.edge?'裁剪':'移动';
        const ok=commitEditing(action+'子场景 Clip',p=>{
          if(g.copy)addClipTrackSegment(p,g.clip,g.id,{...g.seg,id:undefined,...g.patch});
          else updateClipTrackSegment(p,g.clip,g.id,g.segId,g.patch);
        });
        if(!ok)seek(g.previousTime);
      }
      refresh();return;
    }
    // The range and playhead were painted continuously by the gesture. Their
    // release does not require rebuilding the scene tree or inspector.
    if(g.kind==='scrub'||g.kind==='span'||g.kind==='edge')return;
    if((g.kind==='key'||g.kind==='event')&&!editable()){refresh();return;}
    if(g.kind==='event'){
      if(!g.changed){marker('events',g.index);return;}
      commitEditing('移动游戏事件',p=>{const list=p.animations.find(a=>a.id===g.clip).events;list[g.index].time=g.time;list.sort((x,y)=>x.time-y.time);});return;
    }
    if(g.cell&&!g.changed){
      refresh();onImageSelect?.(g.cell.layerId,g.k.time);return;
    }
    if(g.kind==='key'&&g.changed){
      if(g.value!=null){
        const patch={type:'set_key',animationId:g.clip,boneId:g.id,time:g.k.time,[g.channel]:g.value,
          ...(g.k.channels||g.k.fieldEasing?{channels:[g.channel]}:{easing:g.k.easing??'linear'})};
        if(guarded(g.id)||g.value===curveValue(g.k,g.channel)||!commands([patch],'调整曲线'))refresh();
        return;
      }
      if(g.outside)toast('关键帧超出动作范围，请调整时间。',true);
      else if(Math.abs(g.delta)>TIMING_EPS&&moveKeys(selected,g.delta,g.limits?'调整图片停留时间':'移动关键帧'))return;
      seek(g.k.time);
    }
    refresh();
  }
  document.addEventListener('pointerup',e=>{
    const g=drag;if(!g||e?.pointerId!==g.pointerId)return;
    // The last move may be coalesced or precede a scroll. Use the release
    // point and current viewport for the final marquee, even off screen.
    if(g.kind==='box'&&e&&(g.changed||Math.hypot(e.clientX-g.x,e.clientY-g.y)>=3))sweep(g,e.clientX,e.clientY,true);
    if(e&&Number.isFinite(e.clientX)&&(g.kind==='key'||g.kind==='fx-window'||g.kind==='tangent'||g.kind==='compare-box'||g.kind==='compare-keys')&&
      (g.changed||Math.hypot(e.clientX-g.x,e.clientY-g.y)>=3)){
      try{moving(e);}catch(error){finish(true);throw error;}
    }
    finish(false);
  });
  host.addEventListener('lostpointercapture',e=>{
    if(e.target===host&&drag?.capture&&drag.pointerId===e.pointerId)finish(true);
  });
  document.addEventListener('pointercancel',e=>{if(drag&&e?.pointerId===drag.pointerId)finish(true);});
  document.addEventListener('keydown',e=>{
    if(!drag||!['key','box','fx-window','tangent','compare-box','compare-keys'].includes(drag.kind)||e.key!=='Escape')return;
    e.preventDefault();e.stopImmediatePropagation();finish(true);
  },true);
  window.addEventListener('blur',()=>finish(true));
  function shortcut(e){
    const mod=e.metaKey||e.ctrlKey,k=e.key.toLowerCase();
    if(drag){if(k==='escape')finish(true);return true;}
    if(!mod&&!e.altKey&&state.stage!=='rig'){
      if(k==='g'){jumpFrame();return true;}
      if(k==='['||k===']'){adjacent(k==='['?-1:1);return true;}
      if(k==='f'&&(range||selected.length)){fitKeys();return true;}
    }
    if(k==='escape'&&(selected.length||range||pinned.length)){reset();render();host.focus?.({preventScroll:true});return true;}
    if(mod&&k==='c'&&selected.length){copy();return true;}
    if(mod&&k==='v'&&clipboard.length){paste();return true;}
    if(mod&&k==='a'&&state.stage!=='rig'){
      selected=comparison?comparison.dots.filter(({record:{c,key}})=>comparison.canWrite(c)&&(!range||key.time>=range.start&&key.time<=range.end)).map(({record:{item}})=>item):rangeKeys(lanes,range);
      pinned=[];anchor=null;
      render();host.focus?.({preventScroll:true});return true;
    }
    if(k==='delete'||k==='backspace'){
      if(selected.length){remove();return true;}
      if(!lanes.some(row=>!row.kind&&row.boneId===state.selected&&!row.layerId&&!row.locked))return true;
    }
    return false;
  }
  function dropTarget(event){
    const lane=event.target.closest('.t-lane')||host.querySelector('[data-ruler]');
    if(!lane||!editable())return null;
    const r=lane.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right)return null;
    const time=Math.min(at(event,r),clip().duration-.01);
    return {id:lane.dataset.bid,time,x:r.left+r.width*time/clip().duration};
  }
  if(onImageDrop){
    let highlighted=null;
    function clearDrop(){
      if(highlighted){
        highlighted.classList.remove('t-image-drop');highlighted.style.removeProperty('--image-drop-x');highlighted=null;
      }
    }
    function imageDrop(event){
      const transfer=event.dataTransfer,heading=event.target.closest('.t-name');
      const lane=event.target.closest('.t-lane')||heading?.closest('.t-row')?.querySelector('.t-lane');
      if(!transfer||!lane?.dataset.bid)return;
      // Project scenes use the same drag MIME as project textures. Preserve
      // the existing Clip handler for every drag except an actual picture.
      const files=transfer.types.includes('Files')&&![...(transfer.items||[])].some(i=>i.kind==='file'&&i.type&&!i.type.startsWith('image/'));
      if(!files&&!transfer.types.includes(RESOURCE_MIME)&&!isImageDrag?.(event))return;
      event.preventDefault();event.stopImmediatePropagation?.();
      if(highlighted!==lane)clearDrop();
      const id=lane.dataset.bid,layerId=lane.dataset.imageLayer||null;
      const node=project().bones.find(b=>b.id===id);
      const blocked=!editable()||!node||node.locked||isInstanceChild(node)||isSceneInstance(node)||(layerId&&imageLocked(imageLayer(layerId)));
      const time=heading?state.time:at(event,lane.getBoundingClientRect());
      if(event.type==='dragover'){
        transfer.dropEffect=blocked?'none':'copy';
        if(blocked){clearDrop();return;}
        highlighted=lane;lane.classList.add('t-image-drop');lane.style.setProperty('--image-drop-x',time/clip().duration*100+'%');
        return;
      }
      clearDrop();
      if(blocked){toast('请将图片拖到可编辑的图片轨或节点轨上。',true);return;}
      halt();
      // Read DataTransfer synchronously. Browsers close access to the file
      // list and custom drag payload as soon as this event returns.
      try{Promise.resolve(onImageDrop(layerId,time,event,id)).catch(error=>toast(error.message,true));}
      catch(error){toast(error.message,true);}
    }
    host.addEventListener('dragover',imageDrop);
    host.addEventListener('drop',imageDrop);
    host.addEventListener('dragleave',event=>{if(!highlighted?.contains(event.relatedTarget))clearDrop();});
    document.addEventListener('dragend',clearDrop);
  }
  return {prepare,selection,render,position,phases,clearKeys,reset,captureGrid,restoreGrid,shortcut,marker,openClipDialog,prepareReveal,reveal,dropTarget,setRange,step:()=>1/fps,playRange:()=>loopRange?range:null};
}


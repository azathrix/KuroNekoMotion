import {editTiming,mapTime} from './timing.js';
import {samplePose,createTrackSampler} from './engine.js';
import {inAppearance} from './mesh-motion.js';
import {icon} from './icons.js';
import {nodeIcons} from './asset-model.js';
import {isInstanceChild,isSceneInstance,isSpatialNode,instancePlacementParents} from './scene-guards.js';
import {openContextMenu,closeContextMenu} from './context-menu.js';
import {openEasingEditor,easingNames} from './easing-ui.js';
import {getClipTrackSegments,resolveSourceClip,addClipTrackSegment,updateClipTrackSegment,removeClipTrackSegment,upgradeBindingToClipTrack,clipDragPatch,evaluateClipSegmentElapsed,defaultSourceClip} from './clip-track.js';
import {refreshSceneInstances} from './scene-model.js';

const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
const cap=(v,min,max)=>Math.max(min,Math.min(max,v));
const exact=(v,w)=>Math.abs(v-w)<1e-5;
const sec=t=>String(+t.toFixed(5));
const ref=(boneId,time)=>({boneId,time});
const match=(a,b)=>a.boneId===b.boneId&&exact(a.time,b.time);
// Selection may include thousands of keys outside the current viewport.
// Compare times within their track, using the same tolerance as editTiming.
function selectedTimes(items){
  const tracks=new Map();
  function add(id,time){
    if(!tracks.has(id))tracks.set(id,[]);
    tracks.get(id).push(time);
  }
  for(const k of items)add(k.boneId,k.time);
  return {add,has:(id,time)=>tracks.get(id)?.some(t=>exact(t,time))||false};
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
  const valid=values.filter(Number.isFinite),fallback=curveValue(null,channel);
  const lo=valid.length?Math.min(...valid):fallback,hi=valid.length?Math.max(...valid):fallback;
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
  const duration=animation.duration,keys=[...(animation.tracks?.[id]||[])].sort((a,b)=>a.time-b.time);
  const sample=createTrackSampler(project,animation,id);
  const points=basePoses?basePoses.map(({time,pose})=>({time,value:curveValue(pose[id],channel),order:0})):
    Array.from({length:121},(_,i)=>{const time=i*duration/120;return {time,value:curveValue(sample(time),channel),order:0};});
  for(let i=0;i<keys.length;i++){
    const key=keys[i],previous=keys[i-1]||(animation.loop?keys.at(-1):null);
    // A duration key is authored at the end of the outgoing cycle. Runtime
    // playback wraps at duration, but its graph must meet that actual key.
    const value=animation.loop&&key.time===duration?curveValue(key,channel):curveValue(sample(key.time),channel);
    for(let j=points.length-1;j>=0;j--)if(points[j].time===key.time)points.splice(j,1);
    if(key.time>0&&previous?.easing==='step')points.push({time:key.time,value:curveValue(previous,channel),order:-1});
    points.push({time:key.time,value,order:0});
  }
  return points.sort((a,b)=>a.time-b.time||a.order-b.order).map(({time,value})=>({time,value}));
}
const btn=(id,desc,ic,label='')=>`<button id="${id}" title="${desc}" aria-label="${desc}" type="button">${icon(ic,15)}${label?`<span>${label}</span>`:''}</button>`;
export function createTimeline({state,project,clip,seek,refresh,updateTransport,edit,commit,commands,toast,modal,closeDialog,rig,onDrag,insert,editSource,editable=()=>true,contextMenu=openContextMenu}){
  let selected=[],pinned=[],range=null,clipboard=[],drag=null,zoom=1,fps=24,snap=false,filter='',loopRange=false,channel='rotation',trackView='editable',showPhases=false;
  let lastId='',lastDoc='',oldDuration=0,anchor=null,branchRoot=null,branchSelection=null;
  const host=$('timelineTracks'), panel=$('timelinePanel');
  // Keep the track buttons and lanes in the DOM for keyboard selection,
  // search and drop targets. Dense clips only need key buttons near the view.
  let keyWindow=null;
  function updateKeyWindow(repaint=false){
    if(!keyWindow)return;
    const {holders,draw,painted}=keyWindow;
    const first=holders[0].closest('.t-row'),height=first.offsetHeight;
    if(!height)return;
    const top=host.scrollTop-first.offsetTop;
    const start=Math.max(0,Math.floor(top/height)-2),end=Math.min(holders.length,Math.ceil((top+host.clientHeight)/height)+2);
    for(const i of painted.keys()){
      if(i>=start&&i<end||holders[i].contains(document.activeElement)||holders[i].contains(drag?.key||null))continue;
      holders[i].replaceChildren();painted.delete(i);
    }
    for(let i=start;i<end;i++)if(repaint===true||!painted.has(i)){
      const html=draw[i](holders[i].parentElement);
      if(html!==painted.get(i)){holders[i].innerHTML=html;painted.set(i,html);}
    }
  }
  host.addEventListener('scroll',()=>updateKeyWindow(),{passive:true});
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>updateKeyWindow()).observe(host);
  host.setAttribute('tabindex','-1');host.setAttribute('aria-label','动画时间轴');
  const tools=document.createElement('div');tools.className='time-tools';
  panel.insertBefore(tools,$('phaseRail'));
  tools.innerHTML=`<div class="t-group t-track-view"><select id="trackView" aria-label="轨道显示范围" title="筛选只改变显示；时间选区仍对应整个动作"><option value="editable">可编辑轨道</option><option value="branch">选中分支</option><option value="all">全部轨道</option></select><span id="trackCount"></span></div><div id="timelineKeyActions" class="t-group t-actions" hidden>${btn('selCopy','复制关键帧 · Ctrl C','copy')}${btn('selPaste','从播放头粘贴 · Ctrl V','file')}${btn('selDelete','删除选中关键帧 · Delete','trash')}
  <select id="selEase" aria-label="批量修改插值"><option value="">插值</option><option value="step">保持</option><option value="smooth">平滑</option><option value="linear">线性</option><option value="bezier">自定义缓动…</option></select><span id="keyStats"></span></div>
  <div class="t-group t-range-tools">${btn('editRange','设置区间与局部变速','curve','区间变速')}<button id="selectSpan" title="设置预览选区 · 也可按住 Shift 拖动标尺">设置选区</button>${btn('spanLoop','循环预览选区 · 按播放开始','loop','循环选区')}${btn('clearSpan','清除预览选区 · Esc','x','清除选区')}</div>
  <div class="t-group">${btn('togglePhases','展开或收起阶段栏','chevron-down')}${btn('tagsEdit','编辑动作阶段与游戏事件','key','阶段与事件')}${btn('footEdit','编辑脚底约束','ground','接地约束')}</div>
  <div class="t-group t-last"><select id="channel" aria-label="曲线通道"><option value="rotation">旋转 °</option><option value="x">位移 X</option><option value="y">位移 Y</option><option value="sx" data-layer-channel>缩放 X ×</option><option value="sy" data-layer-channel>缩放 Y ×</option><option value="opacity" data-layer-channel>透明度 %</option></select>
  <select id="gridFps" aria-label="时间轴帧率" title="步进和吸附的帧率">${[12,15,24,25,30,48,60].map(x=>`<option ${x===24?'selected':''} value="${x}">${x} fps</option>`).join('')}</select>
  ${btn('gridSnap','吸附到帧','magnet','吸附')}${btn('zoomLess','缩小时间轴','zoom-out')}<button id="zoomReset" title="重置时间轴缩放">1×</button>${btn('zoomMore','放大时间轴','zoom-in')}</div>`;
  const bars=$('phaseRail');
  $('togglePhases').onclick=()=>{showPhases=!showPhases;phases();stats();};
  function halt(){state.playing=false;updateTransport();}
  const editHint='请先完成骨骼绑定或当前操作，再选择动作进行编辑。';
  function requireEditing(){if(editable())return true;toast(editHint,true);return false;}
  function commitEditing(label,change){if(!requireEditing())return false;return commit(label,change);}
  const guarded=id=>{const node=project().bones.find(b=>b.id===id);return isInstanceChild(node)||node?.locked||(
    clip().contactConstraintsEnabled!==false&&Object.values(project().rig?.chains||{}).some(c=>[c.upper,c.lower,c.end].includes(id)&&clip().contactConstraints?.some(k=>k.bone===c.end)));};
  const keyValue=k=>clip().tracks[k.boneId]?.find(x=>exact(x.time,k.time));
  function prepare(){
    const doc=project(),a=clip();
    const docKey=[doc.id,doc.sceneLibraryId,doc.editorSceneResource].join('\u0000');
    if(lastDoc!==docKey||lastId!==a.id){
      if(lastDoc!==docKey){clipboard=[];trackView='editable';branchRoot=null;branchSelection=null;}
      lastDoc=docKey;lastId=a.id;reset();filter='';zoom=1;anchor=null;host.scrollTop=0;host.scrollLeft=0;
    }else if(oldDuration!==a.duration){
      if(range&&range.end>a.duration+1e-6)range=null;
      if(!range)loopRange=false;
    }
    oldDuration=a.duration;
    selected=selected.filter(k=>keyValue(k)&&!guarded(k.boneId));
    pinned=pinned.filter(id=>doc.bones.some(b=>b.id===id));
  }
  function reset(){selected=[];pinned=[];range=null;loopRange=false;}
  function captureGrid(){return {fps,showPhases};}
  function restoreGrid(grid){
    fps=[...$('gridFps').options].some(option=>Number(option.value)===grid?.fps)?grid.fps:24;
    $('gridFps').value=String(fps);showPhases=grid?.showPhases===true;
  }
  function selection(){
    return {boneIds:compact([...pinned,...selected.map(k=>k.boneId)]),active:!!range,start:range?.start??0,end:range?.end??clip().duration};
  }
  function stats(){
    const hasPhases=(clip().phases||[]).length>0;
    $('togglePhases').classList.toggle('is-on',showPhases);$('togglePhases').setAttribute('aria-expanded',String(showPhases));$('togglePhases').disabled=!hasPhases;$('togglePhases').hidden=!hasPhases;
    $('trackView').value=trackView;
    $('editRange').title='设置区间与局部变速';
    $('keyStats').textContent=selected.length?selected.length+' 帧':pinned.length?pinned.length+' 轨':'未选帧';
    $('timelineKeyActions').hidden=!selected.length&&!clipboard.length;
    $('selCopy').disabled=!selected.length;
    for(const id of ['selDelete','selEase'])$(id).disabled=!editable()||!selected.length;
    $('selPaste').disabled=!editable()||!canPaste();
    for(const [id,title] of Object.entries({selDelete:'删除选中关键帧 · Delete',selEase:'批量修改插值',selPaste:'从播放头粘贴 · Ctrl V'}))$(id).title=editable()?title:editHint;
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
    $('channel').value=channel;
    $('channel').querySelectorAll('[data-layer-channel]').forEach(el=>{el.disabled=project().renderMode!=='layers';});
    $('zoomLess').disabled=zoom<=1;$('zoomMore').disabled=zoom>=12;
  }
  function render(){
    const a=clip(),doc=project(),curve=state.timeline==='curves',d=a.duration;
    if(doc.renderMode!=='layers'&&nodeChannels.has(channel))channel='rotation';
    // Keep the displayed branch stable while picking its own tracks. A node
    // selection made elsewhere in the editor establishes a new branch scope.
    if(trackView==='branch'){
      if(branchSelection!==state.selected||!doc.bones.some(n=>n.id===branchRoot))branchRoot=state.selected;
      branchSelection=state.selected;
    }
    const {visible,total,inherited}=timelineTrackView(doc,{mode:trackView,selectedId:branchRoot,query:filter});
    $('trackCount').textContent=visible.length+' / '+total;
    $('trackCount').title=trackView==='editable'&&inherited?`已隐藏 ${inherited} 条引用子轨道；切换“全部轨道”可只读查看`:trackView==='branch'?`分支：${doc.bones.find(n=>n.id===branchRoot)?.name||'未选择'} · 当前显示 / 全部轨道`:'当前显示 / 全部轨道';
    const desired=d*82/(Math.max(380,host.clientWidth-220)*zoom);
    const unit=10**Math.floor(Math.log10(desired));
    const step=unit*[1,1.5,2,2.5,3,4,5,6,8,10].find(m=>m*unit>=desired);
    const n=d/step;
    const ticks=Array.from({length:Math.ceil(n-.52)},(_,i)=>`<i style="left:${100*i/n}%">${(step*i).toFixed(step<.001?4:step<.01||Math.abs(step*100-Math.round(step*100))>1e-6?3:2)}</i>`).join('');
    const windowed=visible.length>20&&visible.reduce((n,b)=>n+(a.tracks[b.id]?.length||0),0)>600;
    // Selection and playhead position do not change the shape of a dense
    // timeline. Update them in place, independently from rebuilding rows.
    const cursor=windowed?0:state.time/d*100;
    const line=`<div class="t-line" style="left:${cursor}%"></div>`;
    const shade=`<div class="t-band" ${range?'':'hidden'} style="left:${100*(range?.start||0)/d}%;width:${100*((range?.end||0)-(range?.start||0))/d}%"></div>`;
    const startScroll=host.scrollTop,leftScroll=host.scrollLeft;
    const pct=time=>time/d*100;
    const handles=['start','end'].map(edge=>`<button type="button" class="t-range-edge" data-range-edge="${edge}" ${range?'':'hidden'} style="left:${pct(range?.[edge]||0)}%" aria-label="拖动调整选区${edge==='start'?'起点':'终点'}" title="拖动调整选区${edge==='start'?'起点':'终点'}"></button>`).join('');
    const playhead=`<button type="button" class="t-playhead" data-playhead style="left:${cursor}%" aria-label="拖动播放头预览" title="拖动播放头 · 连续预览"></button>`;
    let content=`<div class="t-sheet${windowed?' windowed':''}" style="width:${zoom*100}%;--tick:${100/n}%"><div class="t-row t-ruler"><div class="t-name">${icon('search',14)}<input id="trackSearch" type="search" aria-label="搜索轨道" placeholder="搜索轨道" value="${esc(filter)}"></div><div class="t-lane" data-ruler title="拖动标尺或播放头预览 · Shift 拖动选区 · 右键更多操作">${ticks}${shade}${line}${handles}${playhead}</div></div>`;
    content+=`<div class="t-row t-events"><button class="t-name" id="timelineEventBtn">${icon('plus',14)}游戏事件 <small>${a.events.length}</small></button><div class="t-lane" data-scrub>${shade}${a.events.map((m,i)=>`<button data-marker="${i}" title="${esc(m.name)} · ${sec(m.time)} s · 拖动调时 / 点击编辑" style="left:${pct(m.time)}%" class="t-marker ${pct(m.time)>86?'end':''}"><span>${esc(m.name)}</span></button>`).join('')}${line}</div></div>`;
    const names=new Set(selection().boneIds);
    const draw=[],counts=[];
    const poses=curve&&(doc.sceneLibrary||a.clipTracks)?Array.from({length:121},(_,i)=>{const time=i*d/120;return {time,pose:samplePose(doc,a,time)};}):null;
    for(const b of visible){
      const id=b.id,keys=a.tracks[id]||[],locked=guarded(id),active=!windowed&&state.selected===id,marked=!windowed&&names.has(id);
      let path='',top=()=>50,domain='';
      const graph=lane=>{
        if(!curve||!keys.length)return;
        const points=curveTrackPoints(doc,a,id,channel,poses),extrema=points.map(p=>p.value).concat(keys.map(k=>curveValue(k,channel)));
        const {mid,scale}=curveDomain(extrema,channel);
        top=v=>50-(v-mid)*100/scale;
        if(lane)lane.dataset.scale=scale;
        else domain=` data-scale="${scale}"`;
        path=`<svg class="t-curve" viewBox="0 0 120 100" preserveAspectRatio="none"><polyline points="${points.map(p=>p.time/d*120+','+top(p.value)).join(' ')}" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
      };
      const windows=(a.effects?.[id]||[]).map(w=>`<i class="fx-emission ${b.kind==='trail'?'trail':''}" style="left:${pct(w.start)}%;width:${pct(w.end-w.start)}%" title="特效生成 ${sec(w.start)} – ${sec(w.end)} s"></i>`).join('');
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
      const keyButtons=lane=>{
        graph(lane);
        const chosen=selected.filter(r=>r.boneId===id);
        return path+keys.map((k,i)=>{
          const picked=chosen.some(r=>exact(r.time,k.time));
          if(locked&&!curve&&keys.length>60&&i!==keys.length-1&&i%Math.max(1,Math.round(keys.length/(70*zoom))))return '';
          const value=curveValue(k,channel),label=formatCurveValue(value,channel);
          return `<button class="t-key ${picked?'picked':''} ${locked?'frozen':''}" style="left:${pct(k.time)}%;top:${top(value)}%" data-ki="${i}" data-easing="${k.easing||'linear'}" title="${esc(b.name)} · ${sec(k.time)} s · ${label} · ${easingNames[k.easing||'linear']}" aria-label="${esc(b.name)} ${sec(k.time)} 秒 ${channelNames[channel]} ${label}" aria-pressed="${picked}" ${locked?'disabled':''}></button>`;
        }).join('');
      };
      const count=b.instanceOwner?'只读':isSceneInstance(b)&&a.clipTracks?.[id]?.length?'Clip×'+a.clipTracks[id].length:locked&&!b.locked?'IK':String(keys.length||'·');
      if(windowed){draw.push(keyButtons);counts.push(count);}
      const dots=windowed?'<span data-track-keys></span>':keyButtons();
      content+=`<div class="t-row ${active?'current':''} ${marked?'marked':''} ${curve?'graph':''} ${isSceneInstance(b)?'is-instance-track':''}">
      <button class="t-name" data-track="${esc(id)}" data-kind="${esc(b.kind||'bone')}" aria-pressed="${marked}" title="${esc(b.name)} · ${b.instanceOwner?'引用子轨道只读，请进入源场景编辑':isSceneInstance(b)?'子场景实例轨道 · 右键管理子动作 Clip':'Ctrl 多选轨道 · Shift 连选'}">${icon(b.instanceOwner||isSceneInstance(b)?'link':b.locked?'lock':locked?'link':nodeIcons[b.kind||'bone'],15)}<span>${esc(b.name)}</span><small>${windowed?'':count}</small></button>
      <div class="t-lane" data-bid="${esc(id)}"${domain}>${shade}${windows}${clipBars}${dots}${line}</div></div>`;
    }
    // Editing a key usually leaves all headings and lanes in
    // place. Swap the renderers too so scrolling sees the new document.
    const reuse=windowed&&!drag&&keyWindow?.content===content;
    if(!reuse){
      host.innerHTML=content+(visible.length?'':`<p class="t-empty">${trackView==='editable'&&state.selected&&isInstanceChild(doc.bones.find(n=>n.id===state.selected))?'所选节点属于引用场景。切换“选中分支”或“全部轨道”可只读查看。':'当前范围没有匹配的轨道。可清空搜索或切换显示范围。'}</p>`)+'</div>';
      host.scrollTop=startScroll;host.scrollLeft=leftScroll;
      keyWindow=windowed?{content,holders:host.querySelectorAll('[data-track-keys]'),counts:host.querySelectorAll('[data-track] small'),draw,painted:new Map()}:null;
    }
    if(keyWindow){
      keyWindow.draw=draw;
      counts.forEach((count,i)=>{
        const label=keyWindow.counts[i],button=label.parentElement,row=button.parentElement,id=visible[i].id;
        const marked=names.has(id);
        if(label.textContent!==count)label.textContent=count;
        row.classList.toggle('current',state.selected===id);
        row.classList.toggle('marked',marked);
        if(button.getAttribute('aria-pressed')!==String(marked))button.setAttribute('aria-pressed',String(marked));
      });
      updateKeyWindow(reuse);position();
    }
    if(reuse){stats();return;}
    // Replacing the input mid-composition would close the IME candidate list.
    const search=$('trackSearch');
    search.oninput=e=>{
      if(e.isComposing||filter===e.target.value)return;
      filter=e.target.value;const caret=e.target.selectionStart;render();$('trackSearch').focus({preventScroll:true});$('trackSearch').setSelectionRange(caret,caret);
    };
    search.addEventListener('compositionend',search.oninput);
    $('timelineEventBtn').onclick=()=>editable()?marker('events'):markers();
    stats();
  }
  function position(){
    const x=100*state.time/clip().duration;
    host.querySelectorAll('.t-line,.t-playhead').forEach(n=>n.style.left=x+'%');
    if(state.playing&&zoom>1){const r=host.querySelector('.t-lane')?.getBoundingClientRect(),h=host.getBoundingClientRect();if(r){const px=r.left+x*r.width/100;if(px>h.right-16||px<h.left+host.querySelector('.t-name').offsetWidth)host.scrollLeft=x*r.width/100-60;}}
  }
  function selectBone(id){
    state.selected=id;state.selectedIds=[id];
    if(trackView==='branch')branchSelection=id;
    const item=project().layers?.find(l=>l.bone===id&&l.visible!==false);if(item)state.selectedLayer=item.id;
    state.inspectLayer=false;
  }
  function findBlock(id,segId){
    const lane=[...host.querySelectorAll('[data-bid]')].find(n=>n.dataset.bid===id);
    if(!lane||!segId)return lane;
    return [...lane.querySelectorAll('[data-clip-seg]')].find(n=>n.dataset.clipSeg===segId);
  }
  function reveal(id,segId){
    if(id){
      if(!findBlock(id)){filter='';trackView='all';}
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
  function apply(cmd,label,after){
    if(!requireEditing())return false;
    halt();
    try{
      const doc=editTiming(project(),clip().id,cmd);
      const previousTime=state.time;
      if(after)after(doc);edit(doc,label,cmd.type==='stretch'?previousTime:undefined,cmd.type!=='stretch');return true;
    }catch(e){toast(e.message,true);return false;}
  }
  function copy(refs=selected){
    const keys=refs.filter(k=>keyValue(k));if(!keys.length)return;
    clipboard=keys.map(k=>({boneId:k.boneId,...structuredClone(keyValue(k))}));stats();toast('已复制 '+clipboard.length+' 个关键帧');
  }
  function pasteKeys(targetId,time=state.time){
    if(!clipboard.length||targetId&&compact(clipboard.map(k=>k.boneId)).length!==1)return [];
    const origin=Math.min(...clipboard.map(k=>k.time));
    return clipboard.map(k=>({...k,boneId:targetId||k.boneId,time:time+(k.time-origin)}));
  }
  function canPaste(targetId,time=state.time){
    const keys=pasteKeys(targetId,time),d=clip().duration;
    return !!keys.length&&keys.every(k=>project().bones.some(b=>b.id===k.boneId)&&!guarded(k.boneId)&&k.time>=0&&k.time<=d+1e-9);
  }
  function paste(targetId,time=state.time){
    if(!canPaste(targetId,time))return;
    const keys=pasteKeys(targetId,time);
    apply({type:'paste',keys},'粘贴关键帧',()=>{selected=keys.map(k=>ref(k.boneId,k.time));pinned=[];});
  }
  function remove(){if(selected.length)apply({type:'delete',keys:selected},'删除选中关键帧',clearKeys);}
  function configureEasing(refs=selected){
    if(!requireEditing())return;
    const targets=refs.map(item=>({...item}));if(!targets.length||targets.some(item=>!keyValue(item)||guarded(item.boneId)))return;
    halt();const document=project(),clipId=clip().id,revision=state.revision,first=keyValue(targets[0]);
    const current=()=>editable()&&project()===document&&clip().id===clipId&&state.revision===revision&&targets.every(item=>keyValue(item)&&!guarded(item.boneId));
    const curve=first.easing==='bezier'?first.curve:first.easing==='smooth'?[1/3,0,2/3,1]:first.easing==='linear'||!first.easing?[1/3,1/3,2/3,2/3]:undefined;
    openEasingEditor({easing:'bezier',curve,modal,closeModal:closeDialog,toast,canEdit:current,
      description:`调整 ${targets.length} 个关键帧各自到下一关键帧之间的变化。每个关键帧的所有变换通道共用插值。`,
      onApply:values=>current()&&apply({type:'ease',keys:targets,...values},'修改关键帧插值',()=>{selected=targets;pinned=[];})});
  }
  $('selCopy').onclick=()=>copy();$('selPaste').onclick=()=>paste();$('selDelete').onclick=remove;
  $('selEase').onchange=e=>{if(!e.target.value||!selected.length)return;if(e.target.value==='bezier')configureEasing();else apply({type:'ease',keys:selected,easing:e.target.value},'修改关键帧插值');};
  $('gridFps').onchange=e=>{fps=Number(e.target.value);};
  $('gridSnap').onclick=()=>{snap=!snap;stats();};
  $('zoomMore').onclick=()=>changeZoom(Math.min(12,zoom+1));
  $('zoomLess').onclick=()=>changeZoom(Math.max(1,zoom-1));
  $('zoomReset').onclick=()=>changeZoom(1);
  function changeZoom(z){zoom=z;render();const lane=host.querySelector('.t-lane');host.scrollLeft=lane.clientWidth*state.time/clip().duration-(host.clientWidth-host.querySelector('.t-name').clientWidth)/2;}
  $('channel').onchange=e=>{const next=e.target.value;if(drag)finish(true);channel=Object.hasOwn(channelNames,next)?next:'rotation';render();};
  $('trackView').onchange=e=>{if(drag)finish(true);trackView=['editable','branch','all'].includes(e.target.value)?e.target.value:'editable';branchRoot=branchSelection=state.selected;clearKeys();host.scrollTop=0;refresh();};
  function paintRange(){
    const d=clip().duration;
    host.querySelectorAll('.t-band').forEach(el=>{el.hidden=!range;el.style.left=(range?.start||0)/d*100+'%';el.style.width=((range?.end||0)-(range?.start||0))/d*100+'%';});
    host.querySelectorAll('[data-range-edge]').forEach(el=>{el.hidden=!range;el.style.left=(range?.[el.dataset.rangeEdge]||0)/d*100+'%';});
    stats();
  }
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
    const id=button.dataset.track,ids=[...host.querySelectorAll('[data-track]')].map(t=>t.dataset.track);
    if(e.shiftKey&&ids.includes(anchor)){
      const l=ids.indexOf(id),h=ids.indexOf(anchor);pinned=ids.slice(Math.min(l,h),Math.max(l,h)+1);
    }else if(e.ctrlKey||e.metaKey){const old=selection().boneIds;pinned=old.includes(id)?old.filter(v=>v!==id):[...old,id];anchor=id;}
    else {pinned=[id];anchor=id;}
    selected=[];selectBone(id);halt();refresh();host.focus?.({preventScroll:true});
  }
  host.addEventListener('click',e=>{
    const button=e.target.closest('[data-track]');if(button)pickTrack(button,e);
    if(e.detail===0){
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
  function rangeMenu(time){
    const start=range?.start??0,end=range?.end??clip().duration,times=selected.map(k=>k.time);
    const first=Math.min(...times),last=Math.max(...times);
    return [
      {label:'将此处设为选区起点',disabled:time>=end-1e-5,action:()=>chooseRange(time,end)},
      {label:'将此处设为选区终点',disabled:time<=start+1e-5,action:()=>chooseRange(start,time)},
      {label:'用所选关键帧设置选区',disabled:times.length<2||last-first<1e-5,action:()=>chooseRange(first,last)},
      {label:'选中整个动作',action:()=>chooseRange(0,clip().duration)},
      {separator:true},
      {label:loopRange?'关闭选区循环':'开启选区循环',disabled:!range,action:toggleRangeLoop},
      {label:'清除选区',shortcut:'Esc',disabled:!range,action:clearRange}
    ];
  }
  host.addEventListener('contextmenu',e=>{
    const lane=e.target.closest('.t-lane'),button=e.target.closest('[data-track]');
    if(!lane&&!button)return;
    e.preventDefault();e.stopPropagation?.();if(drag)finish(true);halt();
    const id=button?.dataset.track||lane?.dataset.bid,key=e.target.closest('[data-ki]'),mark=e.target.closest('[data-marker]');
    const node=project().bones.find(b=>b.id===id),readonly=!node||guarded(id);
    let time=lane?at(e,lane.getBoundingClientRect()):state.time,label='时间标尺',items=[];
    if(mark){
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
      items=[
        {label:'记录当前姿势',shortcut:'K',disabled:!editable()||readonly,reason:!editable()||readonly?writeReason:undefined,action:()=>recordAt(id,time)},
        {label:'选择本轨道关键帧',disabled:readonly||!(clip().tracks[id]||[]).length,reason,action:()=>{selected=(clip().tracks[id]||[]).map(k=>ref(id,k.time));pinned=[];refresh();}},
        {separator:true},
        {label:key?'复制关键帧':'复制本轨道关键帧',shortcut:key?'Ctrl C':undefined,disabled:!hasKeys,reason,action:()=>copy(refs)},
        {label:'粘贴到此轨道',disabled:!editable()||readonly||!canPaste(id,time),reason:!editable()||readonly?writeReason:!clipboard.length?'请先复制关键帧':!canPaste(id,time)?'需复制单条轨道，且粘贴结果不能超出动作时长':undefined,action:()=>paste(id,time)},
        {label:key?'删除关键帧':'删除本轨道关键帧',shortcut:key?'Delete':undefined,disabled:!editable()||!hasKeys,reason:writeReason,danger:true,action:()=>apply({type:'delete',keys:refs},'删除关键帧',clearKeys)},
        {separator:true},
        {label:'插值 · 平滑',disabled:!editable()||!hasKeys,reason:writeReason,action:()=>apply({type:'ease',keys:refs,easing:'smooth'},'修改关键帧插值',chooseKeys)},
        {label:'插值 · 线性',disabled:!editable()||!hasKeys,reason:writeReason,action:()=>apply({type:'ease',keys:refs,easing:'linear'},'修改关键帧插值',chooseKeys)},
        {label:'插值 · 保持',disabled:!editable()||!hasKeys,reason:writeReason,action:()=>apply({type:'ease',keys:refs,easing:'step'},'修改关键帧插值',chooseKeys)},
        {label:'自定义缓动…',disabled:!editable()||!hasKeys,reason:writeReason,action:()=>configureEasing(refs)}
      ];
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
    refresh();host.focus?.({preventScroll:true});
    contextMenu({x:e.clientX,y:e.clientY,label:`${label} · ${sec(time)} s`,items:[...items,{separator:true},...rangeMenu(time)]});
  });
  function gesture(g){
    // Key and box gestures only change buttons. Repaint those lanes on
    // commit/cancel. Range and clip gestures also change the sheet itself.
    if(keyWindow&&g&&g.kind!=='scrub'){
      if(g.kind==='key'||g.kind==='box'){
        for(const i of keyWindow.painted.keys())keyWindow.painted.set(i,null);
      }else keyWindow.content=null;
    }
    drag=g;onDrag(g);
  }
  let lastTap=null;
  host.addEventListener('pointerdown',e=>{
    const track=e.target.closest('.t-lane');if(!track||e.button!==0)return;
    e.preventDefault();closeContextMenu();halt();host.focus?.({preventScroll:true});const r=track.getBoundingClientRect(),x=e.clientX,y=e.clientY;
    const ctrl=e.ctrlKey||e.metaKey||e.shiftKey;
    const key=e.target.closest('[data-ki]'),id=track.dataset.bid,mark=e.target.closest('[data-marker]'),edge=e.target.closest('[data-range-edge]'),head=e.target.closest('[data-playhead]');
    const clipResize=e.target.closest?.('[data-clip-resize]'),clipSeg=e.target.closest?.('[data-clip-seg]');
    const g={r,x,y,track,revision:state.revision,clip:clip().id};
    if(head){gesture({...g,kind:'scrub'});seek(at(e,r));return;}
    if(edge&&range){gesture({...g,kind:'edge',edge:edge.dataset.rangeEdge,previous:{...range},previousLoop:loopRange});return;}
    if(mark&&!editable()){seek(clip().events[+mark.dataset.marker]?.time||0);return;}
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
    if(key){
      if(guarded(id))return;
      const k=clip().tracks[id][+key.dataset.ki],item=ref(id,k.time);
      selectBone(id);seek(k.time);
      const found=selected.some(a=>match(a,item));
      if(ctrl&&found){selected=selected.filter(a=>!match(a,item));refresh();return;}
      if(!found){selected=ctrl?[...selected,item]:[item];if(!ctrl)pinned=[];}
      if(state.timeline==='curves')selected=[item];
      if(!editable()){refresh();return;}
      const picked=selectedTimes(selected),tracks=clip().tracks;
      host.querySelectorAll('.t-key').forEach(el=>{
        const b=el.closest('[data-bid]').dataset.bid;
        el.classList.toggle('picked',picked.has(b,tracks[b][+el.dataset.ki].time));
      });
      gesture({...g,kind:'key',id,k,key,channel,targets:[...host.querySelectorAll('.picked')],scale:+track.dataset.scale});stats();return;
    }
    if(track.hasAttribute('data-ruler')||!id){
      gesture({...g,kind:track.hasAttribute('data-ruler')&&e.shiftKey?'span':'scrub',start:at(e,r),previous:range&&{...range},previousLoop:loopRange});seek(at(e,r));return;
    }
    if(!ctrl)clearKeys();
    selectBone(id);seek(at(e,r));gesture({...g,kind:'box',old:selected.slice()});
  });
  host.addEventListener('dblclick',e=>{
    if(e.button!==undefined&&e.button!==0)return;
    if(e.target.closest('[data-ki]'))return;
    const clipSeg=e.target.closest?.('[data-clip-seg]');
    if(clipSeg){const lane=clipSeg.closest('[data-bid]');if(lane&&lastTap)openClipSource(lane.dataset.bid,clipSeg.dataset.clipSeg,at(e,lane.getBoundingClientRect()));lastTap=null;return;}
    if(!requireEditing())return;
    const clipUpg=e.target.closest?.('[data-clip-upgrade]');
    if(clipUpg){const id=clipUpg.dataset.clipUpgrade;commitEditing('升级为子场景 Clip 轨道',p=>{upgradeBindingToClipTrack(p,clip().id,id,{rebuildFn:refreshSceneInstances});});return;}
    const lane=e.target.closest('[data-bid]');if(lane)recordAt(lane.dataset.bid,at(e,lane.getBoundingClientRect()));
  });
  function moving(e){
    const g=drag;if(!g)return;
    if((g.kind==='key'||g.kind==='event')&&!editable()){finish(true);return;}
    const dx=e.clientX-g.x,dy=e.clientY-g.y,d=clip().duration,t=at(e,g.r);
    // Scrubbing is direct preview, even for sub-threshold pointer movement.
    // Other gestures retain a drag threshold so a click cannot change data.
    if(g.kind==='scrub'){g.changed=true;seek(t);return;}
    if(!g.changed&&Math.hypot(dx,dy)<3)return;
    g.changed=true;
    if(g.kind==='event'){g.time=t;g.mark.style.left=t/d*100+'%';seek(t);return;}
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
    if(g.kind==='box'){
      if(!g.box){g.box=document.createElement('div');g.box.className='t-box';document.body.append(g.box);}
      const x1=Math.min(g.x,e.clientX),x2=Math.max(g.x,e.clientX),y1=Math.min(g.y,e.clientY),y2=Math.max(g.y,e.clientY);
      Object.assign(g.box.style,{left:x1+'px',width:(x2-x1)+'px',top:y1+'px',height:(y2-y1)+'px'});
      selected=g.old.slice();
      const sheetBounds=bounds(),labelEdge=sheetBounds.left+host.querySelector('.t-name').offsetWidth,headerBottom=host.querySelector('.t-events').getBoundingClientRect().bottom;
      const picked=selectedTimes(selected),tracks=clip().tracks,changes=[];
      // Measure the visible keys before changing styles to avoid forcing
      // layout again on every key that enters or leaves the selection.
      host.querySelectorAll('.t-key:not(.frozen)').forEach(el=>{
        const pos=el.getBoundingClientRect(),cx=(pos.left+pos.right)/2,cy=(pos.top+pos.bottom)/2;
        const id=el.closest('[data-bid]').dataset.bid,time=tracks[id][+el.dataset.ki].time;
        const inside=cx>=Math.max(x1,labelEdge)&&cx<=Math.min(x2,sheetBounds.right)&&cy>=Math.max(y1,headerBottom,sheetBounds.top+27)&&cy<=Math.min(y2,sheetBounds.bottom);
        const active=picked.has(id,time);
        if(inside&&!active){selected.push(ref(id,time));picked.add(id,time);}
        if(el.classList.contains('picked')!==(inside||active))changes.push([el,inside||active]);
      });
      for(const [el,on] of changes)el.classList.toggle('picked',on);
      stats();return;
    }
    const min=Math.min(...selected.map(k=>k.time)),max=Math.max(...selected.map(k=>k.time));
    const raw=g.k.time+dx/g.r.width*d;
    g.delta=cap((snap?Math.round(raw*fps)/fps:raw)-g.k.time,-min,d-max);
    const vertical=g.scale&&Math.abs(dy)>Math.abs(dx);
    if(vertical){
      g.delta=0;g.value=dragCurveValue(g.k,g.channel,dy,g.scale,g.r.height);
      const baseY=+(g.key.dataset.baseY??(g.key.dataset.baseY=parseFloat(g.key.style.top)));
      g.key.style.top=cap(baseY+(curveValue(g.k,g.channel)-g.value)/g.scale*100,0,100)+'%';
      $('keyStats').textContent=formatCurveValue(g.value,g.channel);
    }else{
      g.value=null;if(g.key.dataset.baseY)g.key.style.top=g.key.dataset.baseY+'%';
      $('keyStats').textContent=(g.delta>0?'+':'')+g.delta.toFixed(3)+' s';
    }
    for(const el of g.targets)el.style.translate=g.delta/d*g.r.width+'px 0';
    seek(g.k.time+g.delta);
  }
  document.addEventListener('pointermove',moving);
  function finish(cancel){
    if(!drag)return;const g=drag;gesture(null);g.box?.remove();
    if(cancel||g.clip!==clip().id||g.revision!==state.revision){
      if(g.kind==='span'||g.kind==='edge'){range=g.previous;loopRange=g.previousLoop;}
      if(g.seg&&g.clip===clip().id&&g.revision===state.revision)seek(g.previousTime);
      lastTap=null;refresh();return;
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
    if(g.kind==='scrub')return;
    if((g.kind==='key'||g.kind==='event')&&!editable()){refresh();return;}
    if(g.kind==='event'){
      if(!g.changed){marker('events',g.index);return;}
      commitEditing('移动游戏事件',p=>{const list=p.animations.find(a=>a.id===g.clip).events;list[g.index].time=g.time;list.sort((x,y)=>x.time-y.time);});return;
    }
    if(g.kind==='key'&&g.changed){
      if(g.value!=null){if(!commands([{type:'set_key',animationId:g.clip,boneId:g.id,time:g.k.time,[g.channel]:g.value}],'调整曲线'))refresh();return;}
      if(Math.abs(g.delta)>1e-5&&apply({type:'move',keys:selected,delta:g.delta},'移动关键帧',()=>{selected=selected.map(k=>ref(k.boneId,k.time+g.delta));}))return;
    }
    refresh();
  }
  document.addEventListener('pointerup',()=>finish(false));
  document.addEventListener('pointercancel',()=>finish(true));
  window.addEventListener('blur',()=>finish(true));
  function shortcut(e){
    const mod=e.metaKey||e.ctrlKey,k=e.key.toLowerCase();
    if(drag){if(k==='escape')finish(true);return true;}
    if(k==='escape'&&(selected.length||range||pinned.length)){reset();refresh();return true;}
    if(mod&&k==='c'&&selected.length){copy();return true;}
    if(mod&&k==='v'&&clipboard.length){paste();return true;}
    if(mod&&k==='a'&&state.stage==='animate'){
      selected=[];for(const el of host.querySelectorAll('[data-track]')){
        const id=el.dataset.track;if(guarded(id))continue;
        for(const point of clip().tracks[id]||[])if(!range||point.time>=range.start&&point.time<=range.end)selected.push(ref(id,point.time));
      }refresh();host.focus?.({preventScroll:true});return true;
    }
    if((k==='delete'||k==='backspace')&&selected.length){remove();return true;}
    return false;
  }
  function dropTarget(event){
    const lane=event.target.closest('.t-lane')||host.querySelector('[data-ruler]');
    if(!lane||!editable())return null;
    const r=lane.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right)return null;
    const time=Math.min(at(event,r),clip().duration-.01);
    return {id:lane.dataset.bid,time,x:r.left+r.width*time/clip().duration};
  }
  return {prepare,selection,render,position,phases,clearKeys,reset,captureGrid,restoreGrid,shortcut,marker,openClipDialog,reveal,dropTarget,step:()=>1/fps,playRange:()=>loopRange?range:null};
}


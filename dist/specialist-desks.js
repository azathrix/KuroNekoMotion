import {icon} from './icons.js';
import {boneCoords,setBoneCoord} from './rig-authoring.js';
import {isSpatialNode,nodeClassName,isInstanceChild,assertEditableNode,assertEditableLayer} from './scene-guards.js';
import {getLayerTextureId,getLayerTriangles,getLayerAppearance} from './engine.js';
import {initialSkin,skinPreset,setInfluence,listSkinInfluenceNodes,listRigParentNodes} from './skin-tools.js';
import {makeSkin,resizeSkin,gradientSkin,paintSkin} from './skin-weights.js';
import {rasterLayer,splitLayerByMask} from './source-layers.js';
import {flood,maskBounds,edge,segmentStroke,polygonMask} from './mask-tools.js';
import {EDGE_PADDING,nearestEdge,extendEdge,repairEdges} from './edge-repair.js';
import {checkTransitionCompatibility,resolveLayerVisualState} from './animation-blend.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=value=>Number.isFinite(value)?String(Math.round(value*100)/100):'0';
const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));

function blendRgb(a,b,t){return 'rgb('+a.map((n,i)=>Math.round(n+(b[i]-n)*t)).join(',')+')';}
const weightTint=w=>w<.5?blendRgb([93,152,255],[87,223,200],w*2):blendRgb([87,223,200],[255,164,99],w*2-1);

function subtreeIds(project,rootId){
  const set=new Set([rootId]);
  let added=true;
  while(added){
    added=false;
    for(const n of project.bones||[])if(set.has(n.parent)&&!set.has(n.id)){set.add(n.id);added=true;}
  }
  return set;
}

function sizeCanvas(canvas){
  if(!canvas?.getContext)return null;
  const rect=canvas.getBoundingClientRect?.()||{width:canvas.clientWidth||300,height:canvas.clientHeight||220};
  const dpr=Math.min(globalThis.devicePixelRatio||1,2);
  const w=Math.max(1,Math.round(rect.width||300)),h=Math.max(1,Math.round(rect.height||220));
  const pw=Math.max(1,Math.round(w*dpr)),ph=Math.max(1,Math.round(h*dpr));
  if(canvas.width!==pw||canvas.height!==ph){canvas.width=pw;canvas.height=ph;}
  const ctx=canvas.getContext('2d');
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);
  return {ctx,w,h,dpr};
}

/** Always-openable dockable Skeleton & Joint Binding window. */
export function createSkeletonDesk({
  host,getContext,sessionStore,selectNode,createBone,drawChain,setBindMode,commit,bindNumeric,
  openQuickRig,openMotionSeeds,openContacts,focusViewport,contextMenu,toast=()=>{},canEdit=()=>true
}){
  if(!host)throw Error('骨骼面板缺少宿主容器。');
  host.classList.add('specialist-desk','skeleton-desk');
  let signature='';

  function render(){
    const ctx=getContext(),project=ctx.project;
    if(!project){host.innerHTML='';return;}
    const session=sessionStore?.getSession(ctx.documentId,'skeleton')||{filterQuery:'',lastBoneId:null};
    const bones=(project.bones||[]).filter(n=>(n.kind||'bone')==='bone');
    const editableBones=bones.filter(n=>!isInstanceChild(n)&&!n.locked);
    const selected=(project.bones||[]).find(n=>n.id===ctx.selection?.nodeId)||null;
    const isBoneSelected=!!selected&&(selected.kind||'bone')==='bone';
    if(isBoneSelected)session.lastBoneId=selected.id;
    const isRigMode=ctx.stage==='rig';
    const writable=canEdit();
    const readonlyBone=isBoneSelected&&(!writable||selected.locked||isInstanceChild(selected));
    const query=(session.filterQuery||'').trim().toLowerCase();
    const filteredBones=query?bones.filter(b=>(b.name||'').toLowerCase().includes(query)):bones;

    const nextSig=JSON.stringify([
      ctx.documentId,ctx.revision,ctx.stage,ctx.tool,writable,session.filterQuery,
      selected?.id,selected?.kind,selected?.name,selected?.locked,selected?.x,selected?.y,selected?.tipX,selected?.tipY,selected?.parent,
      bones.map(b=>[b.id,b.name,b.locked,!!isInstanceChild(b),Math.round((b.x||0)*10),Math.round((b.y||0)*10),Math.round((b.tipX||0)*10),Math.round((b.tipY||0)*10)])
    ]);
    if(nextSig===signature&&host.contains?.(host.ownerDocument?.activeElement))return;
    signature=nextSig;

    const space=session.space||'bind',coords=isBoneSelected?boneCoords(project,selected.id,space):null;
    const boneLen=isBoneSelected?Math.hypot(coords.tipX-coords.x,coords.tipY-coords.y):0;
    const boneAngle=isBoneSelected?Math.atan2(coords.tipY-coords.y,coords.tipX-coords.x)*180/Math.PI:0;
    const blockedParents=isBoneSelected?subtreeIds(project,selected.id):new Set();
    const validParents=isBoneSelected?listRigParentNodes(project,{excludeIds:blockedParents,ownerId:selected.parent}):[];

    host.innerHTML=`
      <div class="sd-header">
        <div>
          <strong>骨骼与绑定</strong>
          <span>${bones.length} 个 Bone2D 关节${isRigMode?' · 绑定姿势编辑中':''}</span>
        </div>
        <div class="sd-header-actions">
          <button type="button" class="btn ${isRigMode?'primary':'secondary'} small" data-sk-action="toggle-rig" ${!editableBones.length||!writable?'disabled':''} title="${editableBones.length?'在 2D 视口直接拖动关节起点与末端':'添加可编辑的 Bone2D 节点后启用'}">${isRigMode?'完成绑定':'绑定模式'}</button>
          <button type="button" class="btn secondary small" data-sk-action="add-bone" ${!writable?'disabled':''}>${icon('plus',13)}添加骨骼</button>
          ${drawChain?`<button type="button" class="btn secondary small" data-sk-action="draw" ${!writable?'disabled':''}>${ctx.tool==='draw-bone'?'结束连绘':'连续画骨'}</button>`:''}
        </div>
      </div>

      ${isBoneSelected?`
        <section class="sd-section">
          <div class="sd-node-badge" title="内部节点 ID：${esc(selected.id)}">
            <span class="an-ic an-bone">${icon('bone',16)}</span>
            <div><strong>${esc(selected.name)}</strong><small>Bone2D</small></div>
            ${isInstanceChild(selected)?'<span class="badge">引用只读</span>':selected.locked?'<span class="badge">已锁定</span>':''}
          </div>
          <label class="field"><span>坐标</span><select class="input" data-sk-space>${Object.entries({bind:'绑定画布',local:'相对父轴心',world:'世界 · 绑定姿势'}).map(([v,name])=>`<option value="${v}" ${space===v?'selected':''}>${name}</option>`).join('')}</select></label>
          <div class="sd-grid">
            ${Object.entries({x:'起点 X',y:'起点 Y',tipX:'末端 X',tipY:'末端 Y'}).map(([k,label])=>`<label class="field"><span>${label}</span><input class="input" type="number" step="0.5" data-sk-coord="${k}" value="${fmt(coords[k])}" ${readonlyBone?'disabled':''}></label>`).join('')}
          </div>
          <div class="sd-metrics">
            <span>长度 <strong>${fmt(boneLen)} px</strong></span>
            <span>朝向 <strong>${fmt(boneAngle)}°</strong></span>
          </div>
          ${selected.parent?`
            <label class="field">
              <span>父控制节点</span>
              <select class="input" data-sk-parent ${readonlyBone?'disabled':''}>
                ${validParents.map(item=>`<option value="${esc(item.id)}" ${item.id===selected.parent?'selected':''}>${esc(item.name)} (${nodeClassName(item)})</option>`).join('')}
              </select>
            </label>
          `:'<p class="sd-note">当前 Bone2D 是场景根节点。</p>'}
        </section>
      `:`
        <div class="sd-empty">
          ${icon('bone',24)}
          <strong>${bones.length?'未选中 Bone2D 节点':'当前场景还没有骨骼'}</strong>
          <p>${bones.length?'在节点树或下方列表中选择一个 Bone2D 节点，即可调整关节轴心、末端与父级关系。':'添加 Bone2D 关节节点来驱动角色部件或柔性蒙皮变形。'}</p>
          <button type="button" class="btn primary small" data-sk-action="add-bone" ${!writable?'disabled':''}>${icon('plus',14)}在当前节点下创建 Bone2D</button>
        </div>
      `}

      ${bones.length?`
        <section class="sd-section">
          <div class="sd-section-title-row">
            <span class="sd-section-title">场景中的骨骼（${filteredBones.length}/${bones.length}）</span>
            ${bones.length>3?`<input type="search" class="sd-inline-search" data-sk-search placeholder="过滤骨骼…" value="${esc(session.filterQuery||'')}" aria-label="过滤骨骼节点">`:''}
          </div>
          <div class="sd-list" role="listbox" aria-label="骨骼节点列表">
            ${filteredBones.map(b=>{
              const active=b.id===selected?.id;
              const len=Math.round(Math.hypot((b.tipX||0)-(b.x||0),(b.tipY||0)-(b.y||0)));
              return `<button type="button" class="sd-list-row ${active?'is-selected':''}" data-sk-select="${esc(b.id)}" aria-selected="${active}" title="右键打开操作菜单">
                <span class="an-ic an-bone">${icon('bone',14)}</span>
                <span class="sd-row-name">${esc(b.name)}</span>
                <small>${isInstanceChild(b)?'引用':b.locked?'锁定':len+' px'}</small>
              </button>`;
            }).join('')||'<p class="sd-note">没有匹配的骨骼节点。</p>'}
          </div>
        </section>
      `:''}

      <section class="sd-section sd-tools-section">
        <div class="sd-section-title">骨架辅助工具</div>
        <div class="sd-tool-buttons">
          <button type="button" class="btn secondary small" data-sk-action="quick-rig" ${!writable?'disabled':''}>${icon('link',14)}骨架与关节整理…</button>
          <button type="button" class="btn secondary small" data-sk-action="motion-seeds" ${!writable?'disabled':''}>${icon('play',14)}动作起稿…</button>
          <button type="button" class="btn secondary small" data-sk-action="contacts" ${!bones.length||!writable?'disabled':''} title="${bones.length?'配置脚底接地与 IK 约束':'添加骨骼后可配置接地约束'}">${icon('fit',14)}脚底接地约束…</button>
        </div>
      </section>
    `;

    const searchInput=host.querySelector?.('[data-sk-search]');
    if(searchInput)searchInput.oninput=()=>{session.filterQuery=searchInput.value;signature='';render();};

    host.querySelectorAll?.('[data-sk-select]')?.forEach(btn=>{
      btn.onclick=()=>selectNode(btn.dataset.skSelect);
      btn.oncontextmenu=e=>{
        if(!contextMenu)return;
        e.preventDefault();
        const id=btn.dataset.skSelect,b=bones.find(item=>item.id===id);
        if(!b)return;
        selectNode(id);
        contextMenu({x:e.clientX,y:e.clientY,label:b.name,items:[
          {label:'在视口聚焦',action:()=>focusViewport?.(id)},
          {label:isRigMode?'退出绑定模式':'进入绑定模式',disabled:!writable||isInstanceChild(b)||b.locked,action:()=>setBindMode(!isRigMode)},
          {label:'在此骨骼下添加子骨骼',disabled:!writable||isInstanceChild(b),action:()=>{selectNode(id);createBone();}},
          {separator:true},
          {label:b.locked?'解锁骨骼':'锁定骨骼',disabled:!writable||isInstanceChild(b),action:()=>commit(b.locked?'解锁骨骼':'锁定骨骼',doc=>{const t=assertEditableNode(doc,id);t.locked=!t.locked;})}
        ]});
      };
    });
    host.querySelectorAll?.('[data-sk-action="add-bone"]')?.forEach(btn=>{btn.onclick=()=>createBone();});
    const rigBtn=host.querySelector?.('[data-sk-action="toggle-rig"]');
    host.querySelector?.('[data-sk-action="draw"]')?.addEventListener('click',drawChain);
    host.querySelector?.('[data-sk-space]')?.addEventListener('change',e=>{session.space=e.target.value;signature='';render();});
    if(rigBtn)rigBtn.onclick=()=>setBindMode(!isRigMode);
    host.querySelectorAll?.('[data-sk-coord]')?.forEach(input=>{
      const key=input.dataset.skCoord;
      if(bindNumeric&&!readonlyBone){
        bindNumeric(input,{label:'调整骨骼绑定坐标',step:.5,pixelsPerStep:2,apply:(doc,val)=>{
          setBoneCoord(doc,selected.id,space,key,val);
        }});
      }else{
        input.onchange=()=>{
          const val=input.valueAsNumber;
          if(!Number.isFinite(val)){signature='';render();return;}
          commit('调整骨骼绑定坐标',doc=>{
            setBoneCoord(doc,selected.id,space,key,val);
          });
        };
      }
    });
    const parentSel=host.querySelector?.('[data-sk-parent]');
    if(parentSel)parentSel.onchange=()=>{
      commit('调整骨骼父级',doc=>{
        const target=assertEditableNode(doc,selected.id);
        if(!target||target.locked)throw Error('该骨骼节点已锁定。');
        target.parent=parentSel.value;
      });
    };
    host.querySelector?.('[data-sk-action="quick-rig"]')?.addEventListener('click',()=>openQuickRig());
    host.querySelector?.('[data-sk-action="motion-seeds"]')?.addEventListener('click',()=>openMotionSeeds());
    host.querySelector?.('[data-sk-action="contacts"]')?.addEventListener('click',()=>openContacts());
  }

  render();
  return {render};
}

/**
 * Always-openable dockable Interactive Skin & Mesh Weights Studio.
 * Includes interactive weight map canvas (zoom/pan/paint/Escape-cancel/Alt-vertex-pick),
 * strict bone controller filtering, per-document draft persistence, and main-viewport brush sync.
 */
export function createSkinDesk({
  host,getContext,sessionStore,getTextureImages=()=>({}),selectLayer,selectNode,importSprite,createBone,
  toggleWireframe,toggleWeightBrush,setBrushState,commit,bindNumeric,openSkinStudio,contextMenu,toast=()=>{},canEdit=()=>true
}){
  if(!host)throw Error('蒙皮面板缺少宿主容器。');
  host.classList.add('specialist-desk','skin-desk');
  let signature='',activeStroke=null,activePan=null,hoverUV=null,mapView=null,livePreviewSkin=undefined;

  function currentSession(ctx=getContext()){
    return sessionStore?.getSession(ctx.documentId,'skin')||{
      layerId:null,boneId:null,anchorId:null,mode:'add',radius:22,power:35,axis:'down',start:16,end:88,cols:6,rows:8,
      zoom:1,panX:0,panY:0,wire:true,pickedVertex:-1,drafts:new Map(),undo:[],redo:[]
    };
  }

  function resolveLayer(project,ctx,session){
    const allLayers=(project.layers||[]).filter(l=>!l.carrier);
    // Selection in scene tree / layer selection wins when valid; otherwise restore session.layerId
    const bySelectedLayer=allLayers.find(l=>l.id===ctx.selection?.layerId);
    const bySelectedNode=allLayers.find(l=>l.bone===ctx.selection?.nodeId);
    const bySession=allLayers.find(l=>l.id===session.layerId);
    const chosen=bySelectedLayer||bySelectedNode||bySession||allLayers.find(l=>!project.textures?.[l.texture]?.placeholder)||null;
    if(chosen&&chosen.id!==session.layerId){
      session.layerId=chosen.id;
      session.pickedVertex=-1;
      try{
        const cfg=skinPreset(project,chosen);
        session.axis=cfg.axis;
        session.start=Math.round(cfg.start*100);
        session.end=Math.round(cfg.end*100);
        const eff=effectiveSkin(chosen,session);
        session.cols=eff?.cols||cfg.cols;
        session.rows=eff?.rows||cfg.rows;
        session.anchorId=cfg.anchor||null;
      }catch{}
    }
    return chosen;
  }

  function effectiveSkin(layer,session){
    if(!layer)return null;
    if(livePreviewSkin!==undefined&&activeStroke?.layerId===layer.id)return livePreviewSkin;
    return session.drafts.has(layer.id)?session.drafts.get(layer.id):(layer.skin||null);
  }

  function setLayerDraft(layer,nextSkin,session){
    const baseJson=JSON.stringify(layer.skin||null),nextJson=JSON.stringify(nextSkin||null);
    if(baseJson===nextJson)session.drafts.delete(layer.id);
    else session.drafts.set(layer.id,nextSkin?structuredClone(nextSkin):null);
  }

  function pushDraftChange(project,session,layer,nextSkin,beforeOverride=undefined){
    const from=beforeOverride!==undefined?beforeOverride:(session.drafts.has(layer.id)?session.drafts.get(layer.id):(layer.skin||null));
    const fromCopy=from?structuredClone(from):null;
    const toCopy=nextSkin?structuredClone(nextSkin):null;
    if(JSON.stringify(fromCopy)===JSON.stringify(toCopy))return false;
    session.undo.push({layerId:layer.id,from:fromCopy,to:toCopy});
    if(session.undo.length>60)session.undo.shift();
    session.redo.length=0;
    setLayerDraft(layer,toCopy,session);
    return true;
  }

  function stepDraftHistory(project,session,isUndo){
    if(activeStroke)return false;
    const stack=isUndo?session.undo:session.redo;
    const other=isUndo?session.redo:session.undo;
    const op=stack.pop();
    if(!op)return false;
    other.push(op);
    const layer=(project.layers||[]).find(l=>l.id===op.layerId);
    if(layer){
      setLayerDraft(layer,isUndo?op.from:op.to,session);
      session.layerId=layer.id;
      const eff=effectiveSkin(layer,session);
      if(eff){session.cols=eff.cols;session.rows=eff.rows;}
    }
    signature='';
    render();
    return true;
  }

  function cancelActiveStroke(){
    if(!activeStroke)return false;
    livePreviewSkin=undefined;
    activeStroke=null;
    drawWeightCanvas();
    return true;
  }

  function applyDraft(){
    if(activeStroke)cancelActiveStroke();
    const ctx=getContext(),project=ctx.project,session=currentSession(ctx);
    if(!project||!session.drafts.size)return true;
    const count=session.drafts.size;
    const entries=[...session.drafts.entries()];
    const ok=commit(`应用蒙皮权重 · ${count} 层`,doc=>{
      for(const [id,skinVal] of entries){
        const target=assertEditableLayer(doc,id);
        if(!target||target.locked)throw Error('图层已锁定，无法应用蒙皮草稿。');
        if(skinVal)target.skin=structuredClone(skinVal);
        else delete target.skin;
      }
    });
    if(ok){
      session.drafts.clear();
      session.undo.length=0;
      session.redo.length=0;
      signature='';
      render();
      toast(`已应用 ${count} 个图层的蒙皮权重`);
    }
    return Boolean(ok);
  }

  function discardDraft(){
    if(activeStroke)cancelActiveStroke();
    const ctx=getContext(),session=currentSession(ctx);
    session.drafts.clear();
    session.undo.length=0;
    session.redo.length=0;
    session.pickedVertex=-1;
    signature='';
    render();
  }

  function brushPixelRadius(layer,session){
    return Math.max(2,Math.min(layer.width,layer.height)*clamp(Number(session.radius)||22,3,80)/100);
  }

  function drawWeightCanvas(){
    const canvas=host.querySelector?.('[data-skn-canvas]');
    if(!canvas)return;
    const surf=sizeCanvas(canvas);
    if(!surf)return;
    const {ctx:g,w,h}=surf;
    const ctx=getContext(),project=ctx.project,session=currentSession(ctx);
    const layer=(project?.layers||[]).find(l=>l.id===session.layerId);
    if(!layer)return;

    const scale=Math.max(.001,Math.min((w-32)/Math.max(1,layer.width),(h-36)/Math.max(1,layer.height)))*session.zoom;
    const W=layer.width*scale,H=layer.height*scale;
    const x=(w-W)/2+session.panX,y=(h-H)/2+session.panY;
    mapView={x,y,W,H,scale};

    g.fillStyle='#18191c';
    g.fillRect(0,0,w,h);
    g.strokeStyle='#35373d';
    g.strokeRect(x-.5,y-.5,W+1,H+1);

    const textures=getTextureImages()||{};
    const texId=getLayerTextureId(project,layer,project.appearance||'normal');
    const img=textures[texId],texMeta=project.textures?.[texId],r=layer.rect;
    if(img&&texMeta&&r){
      const sx=(img.naturalWidth||img.width)/texMeta.width,sy=(img.naturalHeight||img.height)/texMeta.height;
      g.drawImage(img,r.x*sx,r.y*sy,r.width*sx,r.height*sy,x,y,W,H);
    }

    const skin=effectiveSkin(layer,session);
    const grid=skin||makeSkin(layer,clamp(Math.round(session.cols)||6,2,16),clamp(Math.round(session.rows)||8,2,16));
    const {cols,rows}=grid;
    const boneId=session.boneId||layer.bone;
    const weights=grid.weights.map(arr=>arr.find(v=>v.bone===boneId)?.weight||0);
    const pts=weights.map((_,i)=>({x:x+(i%(cols+1))*W/cols,y:y+Math.floor(i/(cols+1))*H/rows}));

    for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
      const i=row*(cols+1)+col,pt=pts[i],grad=g.createLinearGradient(pt.x,pt.y,pt.x,pt.y+H/rows);
      grad.addColorStop(0,weightTint((weights[i]+weights[i+1])/2));
      grad.addColorStop(1,weightTint((weights[i+cols+1]+weights[i+cols+2])/2));
      g.globalAlpha=.2;g.fillStyle=grad;g.fillRect(pt.x,pt.y,W/cols,H/rows);g.globalAlpha=1;
    }

    if(session.wire!==false){
      g.lineWidth=.75;g.strokeStyle='#e8f6ff48';g.beginPath();
      for(const [ia,ib,ic] of getLayerTriangles(grid)){
        const a=pts[ia],b=pts[ib],c=pts[ic];
        g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.lineTo(c.x,c.y);g.closePath();
      }
      g.stroke();
    }

    const near=hoverUV&&hoverUV.u>=0&&hoverUV.u<=1&&hoverUV.v>=0&&hoverUV.v<=1
      ?clamp(Math.round(hoverUV.v*rows),0,rows)*(cols+1)+clamp(Math.round(hoverUV.u*cols),0,cols):-1;
    pts.forEach((pt,i)=>{
      g.fillStyle=weightTint(weights[i]);g.strokeStyle='#151a22';g.lineWidth=1;
      const rad=i===session.pickedVertex?6.5:i===near?4.8:Math.max(1.6,Math.min(3,W/cols*.18,H/rows*.18));
      g.beginPath();g.arc(pt.x,pt.y,rad,0,Math.PI*2);g.fill();g.stroke();
      if(i===session.pickedVertex){g.strokeStyle='#fff';g.lineWidth=1.8;g.stroke();}
    });

    if(hoverUV&&!activePan){
      g.lineWidth=1.2;g.strokeStyle=session.mode==='erase'?'#ff9d82':'#ffffffd8';
      g.beginPath();g.arc(x+hoverUV.u*W,y+hoverUV.v*H,brushPixelRadius(layer,session)*scale,0,Math.PI*2);g.stroke();
    }

    const readout=host.querySelector?.('[data-skn-readout]');
    if(readout){
      const boneName=project.bones.find(b=>b.id===boneId)?.name||boneId;
      readout.textContent=boneName+(near>=0?` · ${Math.round(weights[near]*100)}%`:'')+` · ${Math.round(session.zoom*100)}%`;
    }
  }

  function render(){
    const ctx=getContext(),project=ctx.project;
    if(!project){host.innerHTML='';return;}
    const session=currentSession(ctx);
    const writable=canEdit();
    const allLayers=(project.layers||[]).filter(l=>!l.carrier);
    const realLayers=allLayers.filter(l=>!project.textures?.[l.texture]?.placeholder);
    const skinnedCount=realLayers.filter(l=>effectiveSkin(l,session)).length;

    const activeLayer=resolveLayer(project,ctx,session);
    const isPlaceholder=activeLayer?!!project.textures?.[activeLayer.texture]?.placeholder:false;
    const readonlyLayer=!activeLayer||!writable||activeLayer.locked||!!activeLayer.surface||isInstanceChild(activeLayer);
    const currentSkin=effectiveSkin(activeLayer,session);

    // Strictly filter influence bones: ONLY Bone2D and compatible controllers, never arbitrary Sprite2D or Particles2D/Trail2D
    const influenceNodes=listSkinInfluenceNodes(project,activeLayer?{...activeLayer,skin:currentSkin||activeLayer.skin}:null);
    const selectedNode=(project.bones||[]).find(b=>b.id===ctx.selection?.nodeId);
    if(selectedNode&&(selectedNode.kind||'bone')==='bone'&&influenceNodes.some(n=>n.id===selectedNode.id)){
      session.boneId=selectedNode.id;
    }
    if(!session.boneId||!influenceNodes.some(n=>n.id===session.boneId)){
      session.boneId=influenceNodes.find(n=>n.id===activeLayer?.bone)?.id||influenceNodes[0]?.id||null;
    }
    if(!session.anchorId||session.anchorId===activeLayer?.bone||!influenceNodes.some(n=>n.id===session.anchorId)){
      session.anchorId=influenceNodes.find(n=>n.id!==activeLayer?.bone)?.id||session.boneId;
    }
    if(currentSkin){session.cols=currentSkin.cols;session.rows=currentSkin.rows;}

    const viewportPainting=ctx.tool==='weights';
    const draftCount=session.drafts.size;

    const nextSig=JSON.stringify([
      ctx.documentId,ctx.revision,ctx.mesh,ctx.tool,writable,
      activeLayer?.id,activeLayer?.name,activeLayer?.locked,isPlaceholder,
      Boolean(currentSkin),currentSkin?.cols,currentSkin?.rows,
      draftCount,session.undo.length,session.redo.length,
      session.boneId,session.anchorId,session.mode,session.radius,session.power,session.axis,session.start,session.end,session.wire,session.pickedVertex,
      allLayers.map(l=>[l.id,l.name,l.bone,!!effectiveSkin(l,session),session.drafts.has(l.id),!!project.textures?.[l.texture]?.placeholder,!!isInstanceChild(l)]),
      influenceNodes.map(n=>[n.id,n.name,n.kind])
    ]);
    if(nextSig===signature&&host.contains?.(host.ownerDocument?.activeElement)){
      drawWeightCanvas();
      return;
    }
    signature=nextSig;

    const pickedGrid=currentSkin||(activeLayer?makeSkin(activeLayer,clamp(session.cols,2,16),clamp(session.rows,2,16)):null);
    const pickedWeight=session.pickedVertex>=0&&pickedGrid?.weights?.[session.pickedVertex]
      ?Math.round((pickedGrid.weights[session.pickedVertex].find(w=>w.bone===session.boneId)?.weight||0)*1000)/10:0;

    host.innerHTML=`
      <div class="sd-header">
        <div>
          <strong>网格与蒙皮</strong>
          <span>${realLayers.length} 张贴图 · ${skinnedCount} 个柔性网格</span>
        </div>
        <div class="sd-header-actions">
          <button type="button" class="btn ${ctx.mesh?'primary':'secondary'} small" data-skn-action="wireframe" title="在主视口显示变形网格线">视口网格</button>
          <button type="button" class="btn secondary small" data-skn-action="import-sprite" ${!writable?'disabled':''}>${icon('plus',13)}添加图片</button>
        </div>
      </div>

      ${draftCount?`
        <div class="sd-draft-bar" role="status">
          <span><strong>${draftCount}</strong> 层待应用草稿</span>
          <div class="sd-draft-actions">
            <button type="button" class="icon-btn" data-skn-action="undo" title="撤销权重草稿 · Ctrl+Z" ${!session.undo.length?'disabled':''}>${icon('undo',13)}</button>
            <button type="button" class="icon-btn" data-skn-action="redo" title="重做权重草稿 · Ctrl+Y" ${!session.redo.length?'disabled':''}>${icon('redo',13)}</button>
            <button type="button" class="btn ghost small" data-skn-action="discard-draft">放弃</button>
            <button type="button" class="btn primary small" data-skn-action="apply-draft" ${!writable?'disabled':''}>应用权重</button>
          </div>
        </div>
      `:''}

      ${activeLayer&&!isPlaceholder?`
        <section class="sd-section">
          <div class="sd-node-badge" title="内部图层 ID：${esc(activeLayer.id)}">
            <span class="an-ic an-sprite">${icon('image',16)}</span>
            <div>
              <strong>${esc(activeLayer.name)}${session.drafts.has(activeLayer.id)?' · 草稿':''}</strong>
              <small>${Math.round(activeLayer.width)} × ${Math.round(activeLayer.height)} px · ${currentSkin?`柔性网格 ${currentSkin.cols}×${currentSkin.rows}（${(currentSkin.cols+1)*(currentSkin.rows+1)} 顶点）`:'刚性单节点绑定'}</small>
            </div>
            ${isInstanceChild(activeLayer)?'<span class="badge">引用只读</span>':activeLayer.locked?'<span class="badge">已锁定</span>':''}
          </div>

          <div class="sd-canvas-card">
            <div class="sd-canvas-toolbar">
              <span data-skn-readout class="sd-canvas-readout">权重画布</span>
              <div class="sd-header-actions">
                <button type="button" class="btn ${session.wire!==false?'primary':'ghost'} small" data-skn-action="map-wire">网格</button>
                <button type="button" class="btn ghost small" data-skn-action="fit-map">适应</button>
              </div>
            </div>
            <div class="sd-canvas-wrap">
              <canvas data-skn-canvas aria-label="蒙皮权重绘制画布"></canvas>
            </div>
            <div class="sd-canvas-foot">
              <span>左键涂抹 · Esc 取消当前笔刷 · Alt 点选顶点 · 滚轮缩放 · 右键平移</span>
            </div>
          </div>

          ${session.pickedVertex>=0?`
            <div class="sd-vertex-bar">
              <span>顶点 #${session.pickedVertex+1}</span>
              <input type="number" class="input" min="0" max="100" step="0.5" data-skn-vertex-val value="${pickedWeight}" aria-label="顶点权重百分比" ${readonlyLayer?'disabled':''}>
              <span>%</span>
              <button type="button" class="btn secondary small" data-skn-action="set-vertex" ${readonlyLayer?'disabled':''}>设定</button>
              <button type="button" class="icon-btn" data-skn-action="clear-vertex" aria-label="关闭顶点编辑">×</button>
            </div>
          `:''}

          <label class="field">
            <span>影响骨骼 / 控制器（仅骨骼与控制节点）</span>
            <select class="input" data-skn-bone ${!influenceNodes.length?'disabled':''}>
              ${influenceNodes.map(n=>`<option value="${esc(n.id)}" ${n.id===session.boneId?'selected':''}>${esc(n.name)} (${nodeClassName(n)})</option>`).join('')}
            </select>
          </label>

          <div class="sd-mode-strip" role="group" aria-label="权重画笔模式">
            <button type="button" class="btn ${session.mode==='add'?'primary':'secondary'} small" data-skn-mode="add">增强</button>
            <button type="button" class="btn ${session.mode==='erase'?'primary':'secondary'} small" data-skn-mode="erase">减弱</button>
            <button type="button" class="btn ${session.mode==='smooth'?'primary':'secondary'} small" data-skn-mode="smooth">平滑</button>
          </div>

          <div class="sd-grid">
            <label class="field"><span>笔刷半径 (${session.radius}%)</span><input type="range" min="3" max="75" value="${session.radius}" data-skn-radius></label>
            <label class="field"><span>笔刷力度 (${session.power}%)</span><input type="range" min="2" max="100" value="${session.power}" data-skn-power></label>
          </div>

          <div class="sd-grid">
            <label class="field"><span>网格列数 (2–16)</span><input class="input" type="number" min="2" max="16" step="1" data-skn-cols value="${session.cols}" ${readonlyLayer?'disabled':''}></label>
            <label class="field"><span>网格行数 (2–16)</span><input class="input" type="number" min="2" max="16" step="1" data-skn-rows value="${session.rows}" ${readonlyLayer?'disabled':''}></label>
          </div>

          <div class="sd-row-actions">
            ${currentSkin?`
              <button type="button" class="btn ${viewportPainting?'primary':'secondary'} small" data-skn-action="viewport-brush" ${readonlyLayer?'disabled':''}>${icon('brush',13)}${viewportPainting?'完成主视口涂抹':'主视口直接涂抹'}</button>
              <button type="button" class="btn ghost small" data-skn-action="remove-skin" ${readonlyLayer?'disabled':''}>恢复刚性绑定</button>
            `:`
              <button type="button" class="btn primary small full" data-skn-action="enable-skin" ${readonlyLayer?'disabled':''}>${icon('mesh',14)}${activeLayer?.surface?'三角网格 · 保留原始权重':'启用柔性网格'}</button>
            `}
          </div>

          ${influenceNodes.length>=2?`
            <details class="sd-subdetails">
              <summary>渐变权重与双视图检查</summary>
              <div class="sd-subdetails-body">
                <div class="sd-grid">
                  <label class="field">
                    <span>固定端骨骼</span>
                    <select class="input" data-skn-anchor ${readonlyLayer?'disabled':''}>
                      ${influenceNodes.map(n=>`<option value="${esc(n.id)}" ${n.id===session.anchorId?'selected':''} ${n.id===activeLayer.bone?'disabled':''}>${esc(n.name)}</option>`).join('')}
                    </select>
                  </label>
                  <label class="field">
                    <span>渐变方向</span>
                    <select class="input" data-skn-axis ${readonlyLayer?'disabled':''}>
                      <option value="down" ${session.axis==='down'?'selected':''}>从上到下</option>
                      <option value="up" ${session.axis==='up'?'selected':''}>从下到上</option>
                      <option value="right" ${session.axis==='right'?'selected':''}>从左到右</option>
                      <option value="left" ${session.axis==='left'?'selected':''}>从右到左</option>
                    </select>
                  </label>
                </div>
                <button type="button" class="btn secondary small full" data-skn-action="gradient" ${readonlyLayer?'disabled':''}>${icon('mesh',13)}生成平滑渐变权重</button>
                <button type="button" class="btn ghost small full" data-skn-action="open-studio" ${readonlyLayer?'disabled':''}>打开双视图对比与翻折检查…</button>
              </div>
            </details>
          `:`
            <div class="sd-studio-box">
              <p class="sd-note">提示：添加至少一个 Bone2D 骨骼节点后，即可在多个骨骼间分配渐变与混合权重。</p>
              <button type="button" class="btn secondary small full" data-skn-action="add-bone" ${!writable?'disabled':''}>${icon('bone',14)}添加 Bone2D 骨骼</button>
            </div>
          `}
        </section>
      `:`
        <div class="sd-empty">
          ${icon('mesh',24)}
          <strong>${!realLayers.length?'当前场景还没有图片贴图':isPlaceholder?'所选 Sprite2D 尚未指定贴图':'请选择一个带贴图的 Sprite2D 节点'}</strong>
          <p>${!realLayers.length?'先导入角色或道具的贴图部件，选中后即可在此划分变形网格并绘制骨骼权重。':isPlaceholder?'请先在检查器中为该 Sprite2D 指定图片，或选择下方已有贴图部件。':'在节点树或下方部件列表中点击需要蒙皮的图片节点。'}</p>
          <button type="button" class="btn primary small" data-skn-action="import-sprite" ${!writable?'disabled':''}>${icon('upload',14)}导入图片节点…</button>
        </div>
      `}

      ${allLayers.length?`
        <section class="sd-section">
          <div class="sd-section-title">场景中的图片部件（${allLayers.length}）</div>
          <div class="sd-list" role="listbox" aria-label="图片部件列表">
            ${allLayers.map(l=>{
              const active=l.id===activeLayer?.id;
              const emptyTex=!!project.textures?.[l.texture]?.placeholder;
              const eff=effectiveSkin(l,session);
              const dirty=session.drafts.has(l.id);
              return `<button type="button" class="sd-list-row ${active?'is-selected':''}" data-skn-layer="${esc(l.id)}" aria-selected="${active}">
                <span class="an-ic an-sprite">${icon('image',14)}</span>
                <span class="sd-row-name">${dirty?'• ':''}${esc(l.name)}</span>
                <small>${isInstanceChild(l)?'引用':emptyTex?'空贴图':eff?`网格 ${eff.cols}×${eff.rows}`:'刚性'}</small>
              </button>`;
            }).join('')}
          </div>
        </section>
      `:''}
    `;

    host.querySelector?.('[data-skn-action="wireframe"]')?.addEventListener('click',()=>toggleWireframe());
    host.querySelectorAll?.('[data-skn-action="import-sprite"]')?.forEach(btn=>{btn.onclick=()=>importSprite();});
    host.querySelector?.('[data-skn-action="add-bone"]')?.addEventListener('click',()=>createBone());
    host.querySelector?.('[data-skn-action="undo"]')?.addEventListener('click',()=>stepDraftHistory(project,session,true));
    host.querySelector?.('[data-skn-action="redo"]')?.addEventListener('click',()=>stepDraftHistory(project,session,false));
    host.querySelector?.('[data-skn-action="apply-draft"]')?.addEventListener('click',()=>applyDraft());
    host.querySelector?.('[data-skn-action="discard-draft"]')?.addEventListener('click',()=>discardDraft());
    host.querySelector?.('[data-skn-action="map-wire"]')?.addEventListener('click',()=>{session.wire=!session.wire;signature='';render();});
    host.querySelector?.('[data-skn-action="fit-map"]')?.addEventListener('click',()=>{session.zoom=1;session.panX=0;session.panY=0;drawWeightCanvas();});

    host.querySelectorAll?.('[data-skn-layer]')?.forEach(btn=>{
      btn.onclick=()=>{
        session.layerId=btn.dataset.sknLayer;
        session.pickedVertex=-1;
        selectLayer(btn.dataset.sknLayer);
      };
    });

    host.querySelector?.('[data-skn-bone]')?.addEventListener('change',e=>{
      session.boneId=e.target.value;
      setBrushState?.({boneId:session.boneId,mode:session.mode,radius:session.radius,power:session.power});
      signature='';render();
    });
    host.querySelectorAll?.('[data-skn-mode]')?.forEach(btn=>{
      btn.onclick=()=>{
        session.mode=btn.dataset.sknMode;
        setBrushState?.({boneId:session.boneId,mode:session.mode,radius:session.radius,power:session.power});
        signature='';render();
      };
    });
    host.querySelector?.('[data-skn-radius]')?.addEventListener('input',e=>{
      session.radius=Number(e.target.value);
      const label=e.target.closest('label')?.querySelector('span');
      if(label)label.textContent=`笔刷半径 (${session.radius}%)`;
      setBrushState?.({boneId:session.boneId,mode:session.mode,radius:session.radius,power:session.power});
      drawWeightCanvas();
    });
    host.querySelector?.('[data-skn-power]')?.addEventListener('input',e=>{
      session.power=Number(e.target.value);
      const label=e.target.closest('label')?.querySelector('span');
      if(label)label.textContent=`笔刷力度 (${session.power}%)`;
      setBrushState?.({boneId:session.boneId,mode:session.mode,radius:session.radius,power:session.power});
    });

    host.querySelector?.('[data-skn-action="enable-skin"]')?.addEventListener('click',()=>{
      if(!activeLayer||readonlyLayer)return;
      pushDraftChange(project,session,activeLayer,initialSkin(project,activeLayer));
      if(!ctx.mesh)toggleWireframe(true);
      signature='';render();
    });
    host.querySelector?.('[data-skn-action="remove-skin"]')?.addEventListener('click',()=>{
      if(!activeLayer||readonlyLayer)return;
      pushDraftChange(project,session,activeLayer,null);
      signature='';render();
    });

    const updateGrid=()=>{
      if(!activeLayer||readonlyLayer)return;
      const cols=Math.round(Number(host.querySelector?.('[data-skn-cols]')?.value));
      const rows=Math.round(Number(host.querySelector?.('[data-skn-rows]')?.value));
      if(!Number.isInteger(cols)||!Number.isInteger(rows)||cols<2||cols>16||rows<2||rows>16){
        toast('网格行列数需在 2 到 16 之间。',true);signature='';render();return;
      }
      session.cols=cols;session.rows=rows;
      const eff=effectiveSkin(activeLayer,session);
      if(eff)pushDraftChange(project,session,activeLayer,resizeSkin(eff,cols,rows));
      signature='';render();
    };
    host.querySelector?.('[data-skn-cols]')?.addEventListener('change',updateGrid);
    host.querySelector?.('[data-skn-rows]')?.addEventListener('change',updateGrid);

    host.querySelector?.('[data-skn-anchor]')?.addEventListener('change',e=>{session.anchorId=e.target.value;});
    host.querySelector?.('[data-skn-axis]')?.addEventListener('change',e=>{session.axis=e.target.value;});
    host.querySelector?.('[data-skn-action="gradient"]')?.addEventListener('click',()=>{
      if(!activeLayer||readonlyLayer||!session.anchorId)return;
      const grad=gradientSkin(activeLayer,clamp(session.cols,2,16),clamp(session.rows,2,16),session.anchorId,session.axis,session.start/100,session.end/100);
      pushDraftChange(project,session,activeLayer,grad);
      session.boneId=activeLayer.bone;
      signature='';render();
    });

    host.querySelector?.('[data-skn-action="clear-vertex"]')?.addEventListener('click',()=>{session.pickedVertex=-1;signature='';render();});
    host.querySelector?.('[data-skn-action="set-vertex"]')?.addEventListener('click',()=>{
      if(!activeLayer||readonlyLayer||session.pickedVertex<0)return;
      const val=host.querySelector?.('[data-skn-vertex-val]')?.valueAsNumber;
      if(!Number.isFinite(val)||val<0||val>100){toast('请输入 0 到 100 之间的百分比。',true);return;}
      const base=effectiveSkin(activeLayer,session)||makeSkin(activeLayer,clamp(session.cols,2,16),clamp(session.rows,2,16));
      const fallback=session.boneId===activeLayer.bone?(session.anchorId||activeLayer.bone):activeLayer.bone;
      pushDraftChange(project,session,activeLayer,setInfluence(base,session.pickedVertex,session.boneId,val/100,fallback));
      signature='';render();
    });

    host.querySelector?.('[data-skn-action="viewport-brush"]')?.addEventListener('click',()=>{
      // If there are pending drafts on active layer, apply first so viewport brush paints committed skin
      if(session.drafts.has(activeLayer?.id)&&!applyDraft())return;
      setBrushState?.({boneId:session.boneId,mode:session.mode,radius:session.radius,power:session.power});
      toggleWeightBrush(!viewportPainting,activeLayer?.id,session.boneId);
    });
    host.querySelector?.('[data-skn-action="open-studio"]')?.addEventListener('click',()=>{
      if(session.drafts.size&&!applyDraft())return;
      openSkinStudio(activeLayer?.id);
    });

    // Interactive Weight Canvas gestures & Escape-safe painting
    const canvas=host.querySelector?.('[data-skn-canvas]');
    if(canvas&&activeLayer&&!isPlaceholder){
      const uvOf=e=>{
        if(!mapView)return {u:-1,v:-1};
        const r=canvas.getBoundingClientRect();
        return {u:(e.clientX-r.left-mapView.x)/mapView.W,v:(e.clientY-r.top-mapView.y)/mapView.H};
      };
      const dabAt=(uv,shiftKey)=>{
        if(!activeStroke)return;
        const prev=activeStroke.prev||uv;
        const rad=brushPixelRadius(activeLayer,session);
        const dist=Math.hypot((uv.u-prev.u)*activeLayer.width,(uv.v-prev.v)*activeLayer.height);
        const steps=clamp(Math.ceil(dist/(rad*.35)),1,40);
        let working=livePreviewSkin||makeSkin(activeLayer,clamp(session.cols,2,16),clamp(session.rows,2,16));
        const boneId=session.boneId||activeLayer.bone;
        const fallback=boneId===activeLayer.bone?(session.anchorId&&session.anchorId!==boneId?session.anchorId:activeLayer.bone):activeLayer.bone;
        for(let i=1;i<=steps;i++){
          working=paintSkin(working,{
            u:prev.u+(uv.u-prev.u)*i/steps,
            v:prev.v+(uv.v-prev.v)*i/steps,
            width:activeLayer.width,
            height:activeLayer.height,
            strength:clamp(session.power,1,100)/100,
            radius:rad,
            bone:boneId,
            mode:shiftKey?'erase':session.mode,
            fallback
          });
        }
        livePreviewSkin=working;
        activeStroke.prev=uv;
        drawWeightCanvas();
      };
      canvas.oncontextmenu=e=>e.preventDefault();
      canvas.onwheel=e=>{
        e.preventDefault();
        if(activeStroke||activePan||!mapView)return;
        const uv=uvOf(e),old=session.zoom;
        session.zoom=clamp(session.zoom*Math.exp(-e.deltaY*.0015),.45,6);
        session.panX-=(uv.u-.5)*mapView.W*(session.zoom/old-1);
        session.panY-=(uv.v-.5)*mapView.H*(session.zoom/old-1);
        drawWeightCanvas();
      };
      canvas.onpointerdown=e=>{
        if(activeStroke||activePan)return;
        e.preventDefault();
        canvas.setPointerCapture?.(e.pointerId);
        hoverUV=uvOf(e);
        if(e.button!==0){
          activePan={id:e.pointerId,x:e.clientX-session.panX,y:e.clientY-session.panY};
          return;
        }
        if(readonlyLayer||hoverUV.u<0||hoverUV.u>1||hoverUV.v<0||hoverUV.v>1)return;
        if(e.altKey||e.ctrlKey||e.metaKey){
          const grid=effectiveSkin(activeLayer,session)||makeSkin(activeLayer,clamp(session.cols,2,16),clamp(session.rows,2,16));
          session.pickedVertex=clamp(Math.round(hoverUV.v*grid.rows),0,grid.rows)*(grid.cols+1)+clamp(Math.round(hoverUV.u*grid.cols),0,grid.cols);
          signature='';render();
          return;
        }
        const before=effectiveSkin(activeLayer,session);
        activeStroke={id:e.pointerId,layerId:activeLayer.id,beforeSkin:before?structuredClone(before):null,prev:null};
        livePreviewSkin=before?structuredClone(before):null;
        dabAt(hoverUV,e.shiftKey);
      };
      canvas.onpointermove=e=>{
        hoverUV=uvOf(e);
        if(activePan?.id===e.pointerId){
          session.panX=e.clientX-activePan.x;
          session.panY=e.clientY-activePan.y;
          drawWeightCanvas();
          return;
        }
        if(activeStroke?.id===e.pointerId){
          dabAt(hoverUV,e.shiftKey);
          return;
        }
        drawWeightCanvas();
      };
      canvas.onpointerleave=()=>{if(!activeStroke){hoverUV=null;drawWeightCanvas();}};
      const finishPointer=e=>{
        if(activePan?.id===e.pointerId){activePan=null;return;}
        if(activeStroke?.id!==e.pointerId)return;
        if(e.type==='pointercancel'||e.type==='lostpointercapture'){
          cancelActiveStroke();
          return;
        }
        const finished=livePreviewSkin;
        const before=activeStroke.beforeSkin;
        livePreviewSkin=undefined;
        activeStroke=null;
        pushDraftChange(project,session,activeLayer,finished,before);
        signature='';render();
      };
      canvas.onpointerup=finishPointer;
      canvas.onpointercancel=finishPointer;
      canvas.onlostpointercapture=finishPointer;
    }

    drawWeightCanvas();
  }

  // Keyboard shortcuts inside Skin Desk: Escape cancels active stroke; Ctrl+Z / Ctrl+Y undo/redo drafts
  host.tabIndex=-1;
  host.addEventListener?.('keydown',e=>{
    if(e.key==='Escape'&&activeStroke){
      e.preventDefault();e.stopPropagation();
      cancelActiveStroke();
      return;
    }
    if(/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName||''))return;
    if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){
      const ctx=getContext(),session=currentSession(ctx);
      if(session.undo.length||session.redo.length){
        e.preventDefault();e.stopPropagation();
        stepDraftHistory(ctx.project,session,e.key.toLowerCase()==='z'&&!e.shiftKey);
      }
    }
  });
  if(typeof window!=='undefined'){
    window.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&activeStroke){
        e.preventDefault();e.stopPropagation();
        cancelActiveStroke();
      }
    },true);
  }

  render();
  return {
    render,
    cancelActiveStroke,
    applyDraft,
    discardDraft,
    hasPendingDraft:()=>currentSession().drafts.size>0
  };
}

/**
 * Always-openable dockable Image Cut & Edge Repair Studio (#cutPanel).
 * Preserves per-document selection masks & repair strokes across tab switches,
 * strictly filters parent bone pickers, and guarantees Escape-canceled strokes leave zero change.
 */
export function createImageCutDesk({
  host,getContext,sessionStore,getTextureImages=()=>({}),selectLayer,importSprite,
  applyCutSplit,applyEdgeRepairResult,toast=()=>{},canEdit=()=>true
}){
  if(!host)throw Error('拆层面板缺少宿主容器。');
  host.classList.add('specialist-desk','cut-desk');
  let signature='',activeDrag=null,activePolygon=null,cursorPos=null,busy=false;
  let cachedRasterKey='',cachedRaster=null,cachedRepairKey='',cachedRepairCrop=null,cachedNearest=null;

  function currentSession(ctx=getContext()){
    return sessionStore?.getSession(ctx.documentId,'cut')||{
      subMode:'cut',layerId:null,tool:'rect',maskOp:'replace',brushSize:28,wandTol:32,wandConnected:false,showOverlay:true,
      partName:'',createBone:true,parentBoneId:null,zoom:1,ox:0,oy:0,fittedLayerKey:null,maskWidth:0,maskHeight:0,mask:null,points:null,
      history:[],future:[],repairTool:'paint',repairMode:'after',repairSize:32,repairReach:14,repairAllAppearances:true,repairAppearance:null,
      repairStrokes:[],repairFuture:[]
    };
  }

  function resolveLayer(project,ctx,session){
    const editable=(project.layers||[]).filter(l=>!l.carrier&&!isInstanceChild(l)&&!project.textures?.[l.texture]?.placeholder);
    const hasActiveCutDraft=(session.mask instanceof Uint8Array&&session.mask.some(v=>v))||session.repairStrokes.some(s=>!s.clear);
    // Keep the layer owning an active unapplied draft unless the user explicitly switches inside the Cut panel
    if(hasActiveCutDraft&&editable.some(l=>l.id===session.layerId)){
      return editable.find(l=>l.id===session.layerId);
    }
    const chosen=editable.find(l=>l.id===ctx.selection?.layerId)
      ||editable.find(l=>l.bone===ctx.selection?.nodeId)
      ||editable.find(l=>l.id===session.layerId)
      ||editable[0]||null;
    if(chosen&&chosen.id!==session.layerId){
      session.layerId=chosen.id;
      session.parentBoneId=chosen.bone;
      session.fittedLayerKey=null;
    }
    return chosen;
  }

  function ensureRaster(project,layer,session){
    if(!layer||typeof document==='undefined')return null;
    const textures=getTextureImages()||{};
    const texId=layer.texture;
    const img=textures[texId];
    if(!img)return null;
    const key=[project.id,layer.id,texId,layer.rect?.x,layer.rect?.y,layer.rect?.width,layer.rect?.height].join('|');
    if(cachedRasterKey!==key){
      try{
        const r=rasterLayer(project,layer.id,textures);
        const pixels=r.canvas.getContext('2d').getImageData(0,0,r.width,r.height).data;
        cachedRaster={...r,pixels};
        cachedRasterKey=key;
      }catch{return null;}
    }
    if(cachedRaster&&(session.maskWidth!==cachedRaster.width||session.maskHeight!==cachedRaster.height||!(session.mask instanceof Uint8Array))){
      session.maskWidth=cachedRaster.width;
      session.maskHeight=cachedRaster.height;
      session.mask=new Uint8Array(cachedRaster.width*cachedRaster.height);
      session.points=null;
      session.history.length=0;
      session.future.length=0;
    }
    return cachedRaster;
  }

  function ensureRepairBitmap(project,layer,session){
    if(!layer||typeof document==='undefined')return null;
    const textures=getTextureImages()||{};
    const appCtx=getLayerAppearance(project,layer);
    const appId=session.repairAppearance&&appCtx.catalog[session.repairAppearance]?session.repairAppearance:appCtx.id;
    session.repairAppearance=appId;
    const texId=layer.textureOverrides?.[appId]||(layer.appearanceLinked!==false?appCtx.catalog[appId]?.texture:null)||layer.texture||'normal';
    const img=textures[texId],t=project.textures?.[texId],r=layer.rect;
    if(!img||!t||!r)return null;
    const key=[project.id,layer.id,texId,r.x,r.y,r.width,r.height].join('|');
    if(cachedRepairKey!==key){
      const P=EDGE_PADDING;
      const c=document.createElement('canvas');c.width=r.width+2*P;c.height=r.height+2*P;
      const g=c.getContext('2d',{willReadFrequently:true});
      const sx=(img.naturalWidth||img.width)/t.width,sy=(img.naturalHeight||img.height)/t.height;
      g.drawImage(img,r.x*sx,r.y*sy,r.width*sx,r.height*sy,P,P,r.width,r.height);
      cachedRepairCrop=g.getImageData(0,0,c.width,c.height);
      cachedNearest=null;
      cachedRepairKey=key;
    }
    return cachedRepairCrop;
  }

  function cancelActiveGesture(){
    let canceled=false;
    const ctx=getContext(),session=currentSession(ctx);
    if(activeDrag){
      if(activeDrag.beforeMask&&session.mask)session.mask.set(activeDrag.beforeMask);
      if('beforePoints' in activeDrag)session.points=activeDrag.beforePoints;
      activeDrag=null;
      canceled=true;
    }
    if(activePolygon){
      activePolygon=null;
      canceled=true;
    }
    if(canceled)drawCutCanvas();
    return canceled;
  }

  function discardDraft(){
    cancelActiveGesture();
    const session=currentSession();
    if(session.mask)session.mask.fill(0);
    session.points=null;
    session.history.length=0;
    session.future.length=0;
    session.repairStrokes.length=0;
    session.repairFuture.length=0;
    signature='';render();
  }

  function pushCutUndo(session,beforeMask,beforePoints){
    session.history.push({mask:beforeMask.slice(),points:beforePoints?structuredClone(beforePoints):null});
    if(session.history.length>20)session.history.shift();
    session.future.length=0;
  }

  function stepCutHistory(session,isUndo){
    if(activeDrag||activePolygon)return;
    if(session.subMode==='repair'){
      const src=isUndo?session.repairStrokes:session.repairFuture;
      const dst=isUndo?session.repairFuture:session.repairStrokes;
      if(src.length){dst.push(src.pop());signature='';render();}
      return;
    }
    const src=isUndo?session.history:session.future;
    const dst=isUndo?session.future:session.history;
    const snap=src.pop();
    if(!snap||!session.mask)return;
    dst.push({mask:session.mask.slice(),points:session.points?structuredClone(session.points):null});
    session.mask.set(snap.mask);
    session.points=snap.points?structuredClone(snap.points):null;
    signature='';render();
  }

  function combineMask(session,raster,incoming,op){
    const w=raster.width,n=w*raster.height,pix=raster.pixels;
    for(let i=0,j=3;i<n;i++,j+=4){
      if(!incoming[i])continue;
      if(op==='sub')session.mask[i]=0;
      else if(pix[j])session.mask[i]=1;
    }
    if(op==='replace'){
      for(let i=0,j=3;i<n;i++,j+=4)session.mask[i]=incoming[i]&&pix[j]?1:0;
    }
  }

  function buildRepairResult(bitmap,session,inProgressStroke=null){
    const {width:w,height:h}=bitmap;
    const mc=document.createElement('canvas');mc.width=w;mc.height=h;
    const mg=mc.getContext('2d',{willReadFrequently:true});
    const allStrokes=inProgressStroke?[...session.repairStrokes,inProgressStroke]:session.repairStrokes;
    for(const s of allStrokes){
      if(s.clear){mg.clearRect(0,0,w,h);continue;}
      mg.globalCompositeOperation=s.erase?'destination-out':'source-over';
      mg.fillStyle=mg.strokeStyle='#76ecd2';
      mg.lineWidth=s.size;mg.lineCap=mg.lineJoin='round';
      mg.beginPath();
      if(s.pts.length===1){mg.arc(s.pts[0].x,s.pts[0].y,s.size/2,0,Math.PI*2);mg.fill();}
      else{mg.moveTo(s.pts[0].x,s.pts[0].y);for(let i=1;i<s.pts.length;i++)mg.lineTo(s.pts[i].x,s.pts[i].y);mg.stroke();}
    }
    const mask=new Uint8Array(w*h);
    let any=false;
    if(allStrokes.some(s=>!s.clear)){
      const alpha=mg.getImageData(0,0,w,h).data;
      for(let i=0;i<mask.length;i++)if(alpha[i*4+3]>=128){mask[i]=1;any=true;}
    }
    if(!any)return {mask,count:0,pixels:bitmap.data};
    cachedNearest??=nearestEdge(bitmap);
    const patch=extendEdge(bitmap,mask,clamp(Math.round(session.repairReach)||14,1,EDGE_PADDING),cachedNearest);
    return {mask,count:patch.count,pixels:patch.pixels};
  }

  function drawCutCanvas(){
    const canvas=host.querySelector?.('[data-cut-canvas]');
    if(!canvas)return;
    const surf=sizeCanvas(canvas);
    if(!surf)return;
    const {ctx:g,w:cw,h:ch}=surf;
    const ctx=getContext(),project=ctx.project,session=currentSession(ctx);
    const layer=resolveLayer(project,ctx,session);
    if(!layer)return;

    g.fillStyle='#17181b';
    g.fillRect(0,0,cw,ch);

    if(session.subMode==='repair'){
      const bmp=ensureRepairBitmap(project,layer,session);
      if(!bmp)return;
      const {width:bw,height:bh}=bmp;
      const fitKey=`repair|${layer.id}|${bw}x${bh}`;
      if(session.fittedLayerKey!==fitKey){
        session.zoom=Math.max(.05,Math.min((cw-32)/Math.max(1,bw-EDGE_PADDING),(ch-32)/Math.max(1,bh-EDGE_PADDING),4));
        session.ox=(cw-bw*session.zoom)/2;
        session.oy=(ch-bh*session.zoom)/2;
        session.fittedLayerKey=fitKey;
      }
      const res=buildRepairResult(bmp,session,activeDrag?.repairStroke||null);
      const tmp=document.createElement('canvas');tmp.width=bw;tmp.height=bh;
      const tg=tmp.getContext('2d');
      const imgData=tg.createImageData(bw,bh);
      if(session.repairMode==='before')imgData.data.set(bmp.data);
      else{
        imgData.data.set(res.pixels);
        if(session.repairMode==='diff'){
          for(let i=3;i<imgData.data.length;i+=4)if(imgData.data[i]&&!bmp.data[i]){
            imgData.data[i-3]=84;imgData.data[i-2]=231;imgData.data[i-1]=201;imgData.data[i]=255;
          }
        }
      }
      tg.putImageData(imgData,0,0);
      g.save();
      g.translate(session.ox,session.oy);
      g.scale(session.zoom,session.zoom);
      g.imageSmoothingEnabled=session.zoom<2.5;
      g.strokeStyle='#4b4e57';g.lineWidth=1/session.zoom;
      g.strokeRect(EDGE_PADDING,EDGE_PADDING,bw-2*EDGE_PADDING,bh-2*EDGE_PADDING);
      g.drawImage(tmp,0,0);
      if(cursorPos&&session.repairTool!=='pan'&&!activeDrag?.pan){
        g.beginPath();g.arc(cursorPos.x,cursorPos.y,session.repairSize/2,0,Math.PI*2);
        g.lineWidth=1.4/session.zoom;
        g.strokeStyle=session.repairTool==='erase'?'#ff9d82':'#8fefdc';
        g.stroke();
      }
      g.restore();
      const info=host.querySelector?.('[data-cut-readout]');
      if(info)info.textContent=(res.count?`新增 ${res.count.toLocaleString()} px`:'涂抹边缘透明缺口')+` · ${Math.round(session.zoom*100)}%`;
      const applyBtn=host.querySelector?.('[data-cut-action="apply-repair"]');
      if(applyBtn)applyBtn.disabled=!res.count||busy||!canEdit()||layer.locked;
      return;
    }

    const raster=ensureRaster(project,layer,session);
    if(!raster)return;
    const {width:rw,height:rh,canvas:base,pixels}=raster;
    const fitKey=`cut|${layer.id}|${rw}x${rh}`;
    if(session.fittedLayerKey!==fitKey){
      session.zoom=Math.max(.05,Math.min((cw-32)/Math.max(1,rw),(ch-32)/Math.max(1,rh),4));
      session.ox=(cw-rw*session.zoom)/2;
      session.oy=(ch-rh*session.zoom)/2;
      session.fittedLayerKey=fitKey;
    }

    g.save();
    g.translate(session.ox,session.oy);
    g.scale(session.zoom,session.zoom);
    g.imageSmoothingEnabled=session.zoom<2;
    g.lineWidth=1/session.zoom;
    g.strokeStyle='#737a854f';
    g.strokeRect(0,0,rw,rh);
    g.drawImage(base,0,0);

    if(session.showOverlay&&session.mask){
      const ov=document.createElement('canvas');ov.width=rw;ov.height=rh;
      const og=ov.getContext('2d'),imgData=og.createImageData(rw,rh),d=imgData.data;
      const m=session.mask,n=rw*rh;
      for(let i=0,j=0;i<n;i++,j+=4){
        if(!m[i]||!pixels[j+3]){d[j+3]=0;continue;}
        const rim=(!m[i+1]||!m[i-1]||!m[i-rw]||!m[i+rw]);
        d[j]=rim?176:66;d[j+1]=rim?255:213;d[j+2]=rim?238:188;d[j+3]=rim?245:105;
      }
      og.putImageData(imgData,0,0);
      g.drawImage(ov,0,0);
    }

    if(activeDrag&&['rect','lasso'].includes(activeDrag.tool)){
      g.setLineDash([5/session.zoom,3/session.zoom]);
      g.strokeStyle='#ffe2bf';g.fillStyle='#ffa77326';g.beginPath();
      if(activeDrag.tool==='rect')g.rect(activeDrag.a.x,activeDrag.a.y,activeDrag.b.x-activeDrag.a.x,activeDrag.b.y-activeDrag.a.y);
      else{for(const p of activeDrag.path)g.lineTo(p.x,p.y);g.closePath();}
      g.fill();g.stroke();g.setLineDash([]);
    }

    if(activePolygon?.path?.length){
      const path=activePolygon.path,first=path[0],last=path.at(-1),hover=cursorPos||last;
      g.lineWidth=1.5/session.zoom;g.strokeStyle='#ffe2bf';g.fillStyle='#ffa77322';
      g.beginPath();g.moveTo(first.x,first.y);
      for(const p of path.slice(1))g.lineTo(p.x,p.y);
      g.lineTo(hover.x,hover.y);g.closePath();g.fill();g.stroke();
    }

    if(session.points&&session.createBone){
      g.lineWidth=2.2/session.zoom;g.strokeStyle='#ffd5a3';
      g.beginPath();g.moveTo(session.points.pivot.x,session.points.pivot.y);g.lineTo(session.points.tip.x,session.points.tip.y);g.stroke();
      g.fillStyle='#ffac81';g.beginPath();g.arc(session.points.pivot.x,session.points.pivot.y,5/session.zoom,0,Math.PI*2);g.fill();
      g.fillStyle='#ffeacf';g.beginPath();g.arc(session.points.tip.x,session.points.tip.y,4/session.zoom,0,Math.PI*2);g.fill();
    }

    if(cursorPos&&['paint','erase'].includes(session.tool)&&!activeDrag?.pan){
      g.beginPath();g.arc(cursorPos.x,cursorPos.y,session.brushSize/2,0,Math.PI*2);
      g.lineWidth=1.2/session.zoom;g.strokeStyle=session.tool==='paint'?'#9aefde':'#ffac8a';g.stroke();
    }
    g.restore();

    const bounds=session.mask?maskBounds(session.mask,rw,pixels):null;
    const info=host.querySelector?.('[data-cut-readout]');
    if(info)info.textContent=(bounds?`选区 ${bounds.width}×${bounds.height} px`:'框选或勾勒要拆出的部件')+` · ${Math.round(session.zoom*100)}%`;
    const applyBtn=host.querySelector?.('[data-cut-action="apply-cut"]');
    if(applyBtn)applyBtn.disabled=!bounds||busy||!canEdit()||layer.locked;
  }

  async function applyDraft(){
    if(busy)return false;
    cancelActiveGesture();
    const ctx=getContext(),project=ctx.project,session=currentSession(ctx);
    const layer=resolveLayer(project,ctx,session);
    if(!project||!layer)return true;
    const textures=getTextureImages()||{};

    if(session.subMode==='repair'&&session.repairStrokes.some(s=>!s.clear)){
      const bmp=ensureRepairBitmap(project,layer,session);
      if(!bmp)return false;
      const res=buildRepairResult(bmp,session);
      if(!res.count)return true;
      busy=true;
      try{
        const next=repairEdges(project,layer.id,textures,{
          mask:res.mask,
          reach:clamp(Math.round(session.repairReach)||14,1,EDGE_PADDING),
          appearance:session.repairAppearance||project.appearance||'normal',
          all:session.repairAllAppearances!==false
        });
        const ok=await applyEdgeRepairResult(next,'边缘补绘');
        if(ok){
          session.repairStrokes.length=0;
          session.repairFuture.length=0;
          cachedRepairKey='';
          signature='';render();
        }
        return Boolean(ok);
      }catch(e){toast(e.message,true);return false;}
      finally{busy=false;}
    }

    const raster=ensureRaster(project,layer,session);
    if(!raster||!session.mask)return true;
    const bounds=maskBounds(session.mask,raster.width,raster.pixels);
    if(!bounds)return true;
    busy=true;
    try{
      const name=(session.partName||'').trim()||(layer.name+' 部件');
      const world=p=>({x:raster.x+p.x,y:raster.y+p.y});
      const parentId=session.parentBoneId||layer.bone;
      const result=await splitLayerByMask(project,layer.id,{x:raster.x,y:raster.y,width:raster.width,height:raster.height,data:session.mask},textures,{
        name,
        newBone:Boolean(session.createBone),
        parentId,
        ...(session.points?{pivot:world(session.points.pivot),tip:world(session.points.tip)}:{})
      });
      const ok=await applyCutSplit(result);
      if(ok){
        session.mask.fill(0);
        session.points=null;
        session.partName='';
        session.history.length=0;
        session.future.length=0;
        if(result.remainderLayerId)session.layerId=result.remainderLayerId;
        cachedRasterKey='';
        signature='';render();
      }
      return Boolean(ok);
    }catch(e){toast(e.message,true);return false;}
    finally{busy=false;}
  }

  function render(){
    const ctx=getContext(),project=ctx.project;
    if(!project){host.innerHTML='';return;}
    const session=currentSession(ctx);
    const writable=canEdit();
    const editableLayers=(project.layers||[]).filter(l=>!l.carrier&&!isInstanceChild(l)&&!project.textures?.[l.texture]?.placeholder);
    const activeLayer=resolveLayer(project,ctx,session);
    const parentCandidates=activeLayer?listRigParentNodes(project,{ownerId:activeLayer.bone}):[];
    if(activeLayer&&(!session.parentBoneId||!parentCandidates.some(b=>b.id===session.parentBoneId))){
      session.parentBoneId=parentCandidates.find(b=>b.id===activeLayer.bone)?.id||parentCandidates[0]?.id||activeLayer.bone;
    }

    const hasCutDraft=Boolean(session.mask instanceof Uint8Array&&session.mask.some(v=>v));
    const hasRepairDraft=session.repairStrokes.some(s=>!s.clear);

    const nextSig=JSON.stringify([
      ctx.documentId,ctx.revision,writable,session.subMode,
      activeLayer?.id,activeLayer?.name,activeLayer?.locked,
      session.tool,session.maskOp,session.createBone,session.parentBoneId,session.showOverlay,
      session.history.length,session.future.length,hasCutDraft,
      session.repairTool,session.repairMode,session.repairAllAppearances,session.repairStrokes.length,session.repairFuture.length,hasRepairDraft,
      editableLayers.map(l=>[l.id,l.name]),
      parentCandidates.map(n=>[n.id,n.name,n.kind])
    ]);
    if(nextSig===signature&&host.contains?.(host.ownerDocument?.activeElement)){
      drawCutCanvas();
      return;
    }
    signature=nextSig;

    host.innerHTML=`
      <div class="sd-header">
        <div class="sd-mode-strip" role="tablist" aria-label="拆层与补绘模式">
          <button type="button" class="btn ${session.subMode==='cut'?'primary':'secondary'} small" data-cut-submode="cut">${icon('scissors',13)}部件拆层</button>
          <button type="button" class="btn ${session.subMode==='repair'?'primary':'secondary'} small" data-cut-submode="repair">${icon('brush',13)}边缘补绘</button>
        </div>
        <div class="sd-header-actions">
          <button type="button" class="icon-btn" data-cut-action="undo" title="撤销 · Ctrl+Z" ${(session.subMode==='repair'?!session.repairStrokes.length:!session.history.length)?'disabled':''}>${icon('undo',13)}</button>
          <button type="button" class="icon-btn" data-cut-action="redo" title="重做 · Ctrl+Y" ${(session.subMode==='repair'?!session.repairFuture.length:!session.future.length)?'disabled':''}>${icon('redo',13)}</button>
          <button type="button" class="btn ghost small" data-cut-action="fit">适应</button>
        </div>
      </div>

      ${!activeLayer?`
        <div class="sd-empty">
          ${icon('scissors',24)}
          <strong>当前场景还没有可编辑的图片贴图</strong>
          <p>导入一张角色或道具图片后，即可在此框选拆出独立部件，或修补关节旋转露出的透明边缘。</p>
          <button type="button" class="btn primary small" data-cut-action="import-sprite" ${!writable?'disabled':''}>${icon('upload',14)}导入图片节点…</button>
        </div>
      `:`
        ${(hasCutDraft||hasRepairDraft)?`
          <div class="sd-draft-bar" role="status">
            <span>有未应用的${hasCutDraft&&hasRepairDraft?'拆层与补绘':hasCutDraft?'拆层选区':'补绘'}草稿</span>
            <div class="sd-draft-actions">
              <button type="button" class="btn ghost small" data-cut-action="discard">清空草稿</button>
            </div>
          </div>
        `:''}

        <section class="sd-section">
          <label class="field">
            <span>目标图片部件</span>
            <select class="input" data-cut-layer>
              ${editableLayers.map(l=>`<option value="${esc(l.id)}" ${l.id===activeLayer.id?'selected':''}>${esc(l.name)} (${Math.round(l.width)}×${Math.round(l.height)})</option>`).join('')}
            </select>
          </label>

          ${session.subMode==='cut'?`
            <div class="sd-tool-grid" role="toolbar" aria-label="选区工具">
              ${[['rect','框选'],['polygon','多边形'],['lasso','套索'],['wand','魔棒'],['paint','加选笔'],['erase','橡皮'],['joint','定关节'],['pan','平移']].map(([id,label])=>
                `<button type="button" class="btn ${session.tool===id?'primary':'secondary'} small" data-cut-tool="${id}">${label}</button>`
              ).join('')}
            </div>
            ${['rect','polygon','lasso','wand'].includes(session.tool)?`
              <div class="sd-mode-strip">
                ${[['replace','替换'],['add','加选'],['sub','减选']].map(([id,label])=>
                  `<button type="button" class="btn ${session.maskOp===id?'primary':'ghost'} small" data-cut-op="${id}">${label}</button>`
                ).join('')}
                <button type="button" class="btn ghost small" data-cut-action="grow">扩张</button>
                <button type="button" class="btn ghost small" data-cut-action="erode">收缩</button>
              </div>
            `:''}
            ${['paint','erase'].includes(session.tool)?`
              <label class="field"><span>画笔直径 (${session.brushSize} px)</span><input type="range" min="2" max="160" value="${session.brushSize}" data-cut-brush></label>
            `:''}
            ${session.tool==='wand'?`
              <label class="field"><span>颜色容差 (${session.wandTol})</span><input type="range" min="0" max="140" value="${session.wandTol}" data-cut-tol></label>
            `:''}
          `:`
            <div class="sd-mode-strip">
              ${[['paint','延展画笔'],['erase','擦除'],['pan','平移']].map(([id,label])=>
                `<button type="button" class="btn ${session.repairTool===id?'primary':'secondary'} small" data-repair-tool="${id}">${label}</button>`
              ).join('')}
            </div>
            <div class="sd-mode-strip">
              ${[['before','原图'],['after','补绘后'],['diff','高亮新增']].map(([id,label])=>
                `<button type="button" class="btn ${session.repairMode===id?'primary':'ghost'} small" data-repair-mode="${id}">${label}</button>`
              ).join('')}
            </div>
            <div class="sd-grid">
              <label class="field"><span>笔刷直径 (${session.repairSize}px)</span><input type="range" min="4" max="180" value="${session.repairSize}" data-repair-size></label>
              <label class="field"><span>延展距离 (${session.repairReach}px)</span><input type="range" min="1" max="64" value="${session.repairReach}" data-repair-reach></label>
            </div>
          `}

          <div class="sd-canvas-card">
            <div class="sd-canvas-toolbar">
              <span data-cut-readout class="sd-canvas-readout">${esc(activeLayer.name)}</span>
            </div>
            <div class="sd-canvas-wrap sd-cut-canvas-wrap">
              <canvas data-cut-canvas aria-label="拆层与补绘画布"></canvas>
            </div>
            <div class="sd-canvas-foot">
              <span>Esc 取消当前笔画/轮廓 · 滚轮缩放 · 右键平移${session.tool==='polygon'&&session.subMode==='cut'?' · 双击或 Enter 闭合多边形':''}</span>
            </div>
          </div>

          ${session.subMode==='cut'?`
            <div class="sd-grid">
              <label class="field">
                <span>拆出部件名称</span>
                <input class="input" data-cut-name value="${esc(session.partName)}" placeholder="如：左上臂、前发、披风" maxlength="70">
              </label>
              <label class="field">
                <span>父骨骼（仅骨骼与控制节点）</span>
                <select class="input" data-cut-parent ${!session.createBone?'disabled':''}>
                  ${parentCandidates.map(n=>`<option value="${esc(n.id)}" ${n.id===session.parentBoneId?'selected':''}>${esc(n.name)} (${nodeClassName(n)})</option>`).join('')}
                </select>
              </label>
            </div>
            <label class="sc-tick"><input type="checkbox" data-cut-bone ${session.createBone?'checked':''}> 为拆出部件创建独立 Bone2D 骨骼</label>
            <button type="button" class="btn primary small full" data-cut-action="apply-cut" ${!writable||activeLayer.locked?'disabled':''}>${icon('scissors',14)}确认拆出部件</button>
          `:`
            <label class="sc-tick"><input type="checkbox" data-repair-all ${session.repairAllAppearances!==false?'checked':''}> 同步补绘该部件的所有外观贴图</label>
            <button type="button" class="btn primary small full" data-cut-action="apply-repair" ${!writable||activeLayer.locked?'disabled':''}>${icon('brush',14)}应用边缘补绘</button>
          `}
        </section>
      `}
    `;

    host.querySelectorAll?.('[data-cut-submode]')?.forEach(btn=>{
      btn.onclick=()=>{cancelActiveGesture();session.subMode=btn.dataset.cutSubmode;session.fittedLayerKey=null;signature='';render();};
    });
    host.querySelector?.('[data-cut-action="import-sprite"]')?.addEventListener('click',()=>importSprite());
    host.querySelector?.('[data-cut-action="undo"]')?.addEventListener('click',()=>stepCutHistory(session,true));
    host.querySelector?.('[data-cut-action="redo"]')?.addEventListener('click',()=>stepCutHistory(session,false));
    host.querySelector?.('[data-cut-action="fit"]')?.addEventListener('click',()=>{session.fittedLayerKey=null;drawCutCanvas();});
    host.querySelector?.('[data-cut-action="discard"]')?.addEventListener('click',()=>discardDraft());

    host.querySelector?.('[data-cut-layer]')?.addEventListener('change',e=>{
      cancelActiveGesture();
      session.layerId=e.target.value;
      session.fittedLayerKey=null;
      selectLayer(e.target.value);
      signature='';render();
    });

    host.querySelectorAll?.('[data-cut-tool]')?.forEach(btn=>{
      btn.onclick=()=>{cancelActiveGesture();session.tool=btn.dataset.cutTool;signature='';render();};
    });
    host.querySelectorAll?.('[data-cut-op]')?.forEach(btn=>{
      btn.onclick=()=>{session.maskOp=btn.dataset.cutOp;signature='';render();};
    });
    host.querySelector?.('[data-cut-brush]')?.addEventListener('input',e=>{
      session.brushSize=Number(e.target.value);
      const lbl=e.target.closest('label')?.querySelector('span');
      if(lbl)lbl.textContent=`画笔直径 (${session.brushSize} px)`;
      drawCutCanvas();
    });
    host.querySelector?.('[data-cut-tol]')?.addEventListener('input',e=>{
      session.wandTol=Number(e.target.value);
      const lbl=e.target.closest('label')?.querySelector('span');
      if(lbl)lbl.textContent=`颜色容差 (${session.wandTol})`;
    });
    host.querySelector?.('[data-cut-action="grow"]')?.addEventListener('click',()=>{
      if(!session.mask||!cachedRaster)return;
      pushCutUndo(session,session.mask,session.points);
      session.mask=edge(session.mask,cachedRaster.width,cachedRaster.height,true);
      signature='';render();
    });
    host.querySelector?.('[data-cut-action="erode"]')?.addEventListener('click',()=>{
      if(!session.mask||!cachedRaster)return;
      pushCutUndo(session,session.mask,session.points);
      session.mask=edge(session.mask,cachedRaster.width,cachedRaster.height,false);
      signature='';render();
    });
    host.querySelector?.('[data-cut-name]')?.addEventListener('input',e=>{session.partName=e.target.value;});
    host.querySelector?.('[data-cut-parent]')?.addEventListener('change',e=>{session.parentBoneId=e.target.value;});
    host.querySelector?.('[data-cut-bone]')?.addEventListener('change',e=>{session.createBone=e.target.checked;signature='';render();});
    host.querySelector?.('[data-cut-action="apply-cut"]')?.addEventListener('click',()=>void applyDraft());

    host.querySelectorAll?.('[data-repair-tool]')?.forEach(btn=>{
      btn.onclick=()=>{cancelActiveGesture();session.repairTool=btn.dataset.repairTool;signature='';render();};
    });
    host.querySelectorAll?.('[data-repair-mode]')?.forEach(btn=>{
      btn.onclick=()=>{session.repairMode=btn.dataset.repairMode;signature='';render();};
    });
    host.querySelector?.('[data-repair-size]')?.addEventListener('input',e=>{
      session.repairSize=Number(e.target.value);
      const lbl=e.target.closest('label')?.querySelector('span');
      if(lbl)lbl.textContent=`笔刷直径 (${session.repairSize}px)`;
      drawCutCanvas();
    });
    host.querySelector?.('[data-repair-reach]')?.addEventListener('input',e=>{
      session.repairReach=Number(e.target.value);
      const lbl=e.target.closest('label')?.querySelector('span');
      if(lbl)lbl.textContent=`延展距离 (${session.repairReach}px)`;
      drawCutCanvas();
    });
    host.querySelector?.('[data-repair-all]')?.addEventListener('change',e=>{session.repairAllAppearances=e.target.checked;});
    host.querySelector?.('[data-cut-action="apply-repair"]')?.addEventListener('click',()=>void applyDraft());

    // Interactive Canvas binding
    const canvas=host.querySelector?.('[data-cut-canvas]');
    if(canvas&&activeLayer){
      const toLocal=e=>{
        const r=canvas.getBoundingClientRect();
        return {x:(e.clientX-r.left-session.ox)/session.zoom,y:(e.clientY-r.top-session.oy)/session.zoom};
      };
      canvas.oncontextmenu=e=>e.preventDefault();
      canvas.onwheel=e=>{
        e.preventDefault();
        if(activeDrag)return;
        const r=canvas.getBoundingClientRect();
        const mx=e.clientX-r.left,my=e.clientY-r.top,prev=session.zoom;
        session.zoom=clamp(session.zoom*(e.deltaY>0?.84:1/.84),.08,12);
        session.ox=mx-(mx-session.ox)*session.zoom/prev;
        session.oy=my-(my-session.oy)*session.zoom/prev;
        drawCutCanvas();
      };
      canvas.ondblclick=e=>{
        if(session.subMode==='cut'&&session.tool==='polygon'&&activePolygon?.path?.length>=3&&cachedRaster){
          e.preventDefault();e.stopPropagation();
          const before=session.mask.slice();
          combineMask(session,cachedRaster,polygonMask(activePolygon.path,cachedRaster.width,cachedRaster.height),session.maskOp);
          pushCutUndo(session,before,session.points);
          activePolygon=null;
          signature='';render();
        }
      };
      canvas.onpointerdown=e=>{
        if(activeDrag||busy)return;
        e.preventDefault();
        canvas.setPointerCapture?.(e.pointerId);
        const p=toLocal(e);
        cursorPos=p;
        const isPan=(session.subMode==='repair'?session.repairTool==='pan':session.tool==='pan')||e.button!==0;
        if(isPan){
          activeDrag={id:e.pointerId,pan:true,px:e.clientX,py:e.clientY,ox:session.ox,oy:session.oy};
          return;
        }
        if(!writable||activeLayer.locked)return;
        if(session.subMode==='repair'){
          const erase=e.shiftKey||session.repairTool==='erase';
          activeDrag={id:e.pointerId,repairStroke:{pts:[p],size:session.repairSize,erase}};
          drawCutCanvas();
          return;
        }
        const raster=ensureRaster(project,activeLayer,session);
        if(!raster||!session.mask)return;
        const clamped={x:clamp(p.x,0,raster.width),y:clamp(p.y,0,raster.height)};
        if(session.tool==='polygon'){
          if(!activePolygon)activePolygon={path:[clamped]};
          else activePolygon.path.push(clamped);
          drawCutCanvas();
          return;
        }
        const beforeMask=session.mask.slice(),beforePoints=session.points?structuredClone(session.points):null;
        activeDrag={id:e.pointerId,tool:session.tool,a:clamped,b:clamped,path:[clamped],beforeMask,beforePoints};
        if(session.tool==='paint'||session.tool==='erase'){
          const val=(session.tool==='paint'&&!e.altKey)?1:0;
          segmentStroke(session.mask,raster.pixels,raster.width,raster.height,clamped,clamped,session.brushSize/2,val);
        }else if(session.tool==='joint'){
          session.createBone=true;
          session.points={pivot:clamped,tip:clamped};
        }
        drawCutCanvas();
      };
      canvas.onpointermove=e=>{
        const p=toLocal(e);
        cursorPos=p;
        if(!activeDrag||activeDrag.id!==e.pointerId){drawCutCanvas();return;}
        if(activeDrag.pan){
          session.ox=activeDrag.ox+e.clientX-activeDrag.px;
          session.oy=activeDrag.oy+e.clientY-activeDrag.py;
          drawCutCanvas();
          return;
        }
        if(activeDrag.repairStroke){
          activeDrag.repairStroke.pts.push(p);
          drawCutCanvas();
          return;
        }
        if(!cachedRaster||!session.mask)return;
        const clamped={x:clamp(p.x,0,cachedRaster.width),y:clamp(p.y,0,cachedRaster.height)};
        if(activeDrag.tool==='paint'||activeDrag.tool==='erase'){
          const val=(activeDrag.tool==='paint'&&!e.altKey)?1:0;
          segmentStroke(session.mask,cachedRaster.pixels,cachedRaster.width,cachedRaster.height,activeDrag.b,clamped,session.brushSize/2,val);
        }else if(activeDrag.tool==='lasso'){
          activeDrag.path.push(clamped);
        }else if(activeDrag.tool==='joint'&&session.points){
          session.points.tip=clamped;
        }
        activeDrag.b=clamped;
        drawCutCanvas();
      };
      canvas.onpointerleave=()=>{if(!activeDrag){cursorPos=null;drawCutCanvas();}};
      const finishPointer=e=>{
        if(activeDrag?.id!==e.pointerId)return;
        if(e.type==='pointercancel'||e.type==='lostpointercapture'){
          cancelActiveGesture();
          return;
        }
        const drag=activeDrag;activeDrag=null;
        if(drag.pan)return;
        if(drag.repairStroke){
          session.repairStrokes.push(drag.repairStroke);
          session.repairFuture.length=0;
          signature='';render();
          return;
        }
        if(!cachedRaster||!session.mask)return;
        if(drag.tool==='rect'){
          combineMask(session,cachedRaster,polygonMask([drag.a,{x:drag.b.x,y:drag.a.y},drag.b,{x:drag.a.x,y:drag.b.y}],cachedRaster.width,cachedRaster.height),session.maskOp);
        }else if(drag.tool==='lasso'){
          combineMask(session,cachedRaster,polygonMask([...drag.path,drag.b],cachedRaster.width,cachedRaster.height),session.maskOp);
        }else if(drag.tool==='wand'){
          const hit=flood(cachedRaster.pixels,cachedRaster.width,cachedRaster.height,drag.a.x,drag.a.y,session.wandTol,session.wandConnected);
          if(!hit.includes(1)){toast('点击位置为透明像素，请点击部件内部。',true);drawCutCanvas();return;}
          combineMask(session,cachedRaster,hit,session.maskOp);
        }
        pushCutUndo(session,drag.beforeMask,drag.beforePoints);
        signature='';render();
      };
      canvas.onpointerup=finishPointer;
      canvas.onpointercancel=finishPointer;
      canvas.onlostpointercapture=finishPointer;
    }

    drawCutCanvas();
  }

  host.tabIndex=-1;
  host.addEventListener?.('keydown',e=>{
    if(e.key==='Escape'&&(activeDrag||activePolygon)){
      e.preventDefault();e.stopPropagation();
      cancelActiveGesture();
      return;
    }
    if(e.key==='Enter'&&activePolygon?.path?.length>=3&&cachedRaster){
      e.preventDefault();e.stopPropagation();
      const session=currentSession();
      const before=session.mask.slice();
      combineMask(session,cachedRaster,polygonMask(activePolygon.path,cachedRaster.width,cachedRaster.height),session.maskOp);
      pushCutUndo(session,before,session.points);
      activePolygon=null;
      signature='';render();
      return;
    }
    if(/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName||''))return;
    if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){
      e.preventDefault();e.stopPropagation();
      stepCutHistory(currentSession(),e.key.toLowerCase()==='z'&&!e.shiftKey);
    }
  });
  if(typeof window!=='undefined'){
    window.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&(activeDrag||activePolygon)){
        e.preventDefault();e.stopPropagation();
        cancelActiveGesture();
      }
    },true);
  }

  render();
  return {
    render,
    cancelActiveGesture,
    applyDraft,
    discardDraft,
    setSubMode(mode,layerId){
      const s=currentSession();
      if(mode==='cut'||mode==='repair')s.subMode=mode;
      if(layerId)s.layerId=layerId;
      s.fittedLayerKey=null;
      signature='';render();
    }
  };
}

/**
 * Always-openable dockable Particles2D & Trail2D Workbench (#particlesPanel).
 */
export function createParticlesDesk({
  host,getContext,sessionStore,fxDesk,selectNode,addFxDialog,openPropertyAnimation,focusViewport,commit,contextMenu,canEdit=()=>true
}){
  if(!host)throw Error('粒子面板缺少宿主容器。');
  host.classList.add('specialist-desk','particles-desk');
  let signature='';

  function render(){
    const ctx=getContext(),project=ctx.project;
    if(!project){host.innerHTML='';return;}
    const session=sessionStore?.getSession(ctx.documentId,'particles')||{filterKind:'all'};
    const writable=canEdit();
    const fxNodes=(project.bones||[]).filter(n=>n.kind==='emitter'||n.kind==='trail');
    const filtered=session.filterKind==='all'?fxNodes:fxNodes.filter(n=>n.kind===session.filterKind);
    const selectedNode=(project.bones||[]).find(n=>n.id===ctx.selection?.nodeId);
    const activeFx=(selectedNode&&(selectedNode.kind==='emitter'||selectedNode.kind==='trail'))?selectedNode:null;
    const clip=(project.animations||[]).find(a=>a.id===ctx.animationId)||project.animations?.[0];

    const nextSig=JSON.stringify([
      ctx.documentId,ctx.revision,ctx.animationId,writable,session.filterKind,
      activeFx?.id,activeFx?.name,activeFx?.kind,activeFx?.locked,activeFx?.emitter,activeFx?.trail,
      clip?.effects?.[activeFx?.id||''],
      fxNodes.map(n=>[n.id,n.name,n.kind,n.locked,!!isInstanceChild(n)])
    ]);
    if(nextSig===signature&&host.contains?.(host.ownerDocument?.activeElement))return;
    signature=nextSig;

    host.innerHTML=`
      <div class="sd-header">
        <div>
          <strong>粒子与拖尾</strong>
          <span>${fxNodes.filter(n=>n.kind==='emitter').length} 个粒子 · ${fxNodes.filter(n=>n.kind==='trail').length} 条刀光拖尾</span>
        </div>
        <div class="sd-header-actions">
          <button type="button" class="btn secondary small" data-fxp-add="emitter" ${!writable?'disabled':''}>${icon('plus',13)}粒子</button>
          <button type="button" class="btn secondary small" data-fxp-add="trail" ${!writable?'disabled':''}>${icon('plus',13)}拖尾</button>
        </div>
      </div>

      ${fxNodes.length?`
        <section class="sd-section">
          <div class="sd-mode-strip" role="group" aria-label="特效类型过滤">
            ${[['all','全部'],['emitter','Particles2D'],['trail','Trail2D']].map(([id,label])=>
              `<button type="button" class="btn ${session.filterKind===id?'primary':'ghost'} small" data-fxp-filter="${id}">${label}</button>`
            ).join('')}
          </div>
          <div class="sd-list" role="listbox" aria-label="特效节点列表">
            ${filtered.map(n=>{
              const active=n.id===activeFx?.id;
              const enabled=(clip?.effects?.[n.id]?.length||0)>0;
              return `<button type="button" class="sd-list-row ${active?'is-selected':''}" data-fxp-select="${esc(n.id)}" aria-selected="${active}">
                <span class="an-ic an-${n.kind}">${icon(n.kind==='emitter'?'sparkles':'brush',14)}</span>
                <span class="sd-row-name">${esc(n.name)}</span>
                <small>${isInstanceChild(n)?'引用':enabled?'已启用':'未启用'}</small>
              </button>`;
            }).join('')||'<p class="sd-note">该分类下暂无节点。</p>'}
          </div>
        </section>
      `:`
        <div class="sd-empty">
          ${icon('sparkles',24)}
          <strong>当前场景还没有粒子或刀光拖尾</strong>
          <p>添加 Particles2D 粒子发射器或 Trail2D 刀光拖尾节点，即可在此调节发射速率、寿命曲线与动作时段。</p>
          <div class="sd-header-actions">
            <button type="button" class="btn primary small" data-fxp-add="emitter" ${!writable?'disabled':''}>${icon('sparkles',14)}添加粒子发射器</button>
            <button type="button" class="btn secondary small" data-fxp-add="trail" ${!writable?'disabled':''}>${icon('brush',14)}添加刀光拖尾</button>
          </div>
        </div>
      `}

      ${activeFx&&clip&&fxDesk?`
        <div class="sd-fx-inspector-host" data-fxp-inspector>
          ${fxDesk.panelHTML(activeFx,clip)}
        </div>
      `:fxNodes.length?`
        <div class="sd-empty" style="padding:18px 14px">
          <p>在上方列表或场景树中选择一个粒子 / 拖尾节点以编辑其参数与发射时段。</p>
        </div>
      `:''}
    `;

    host.querySelectorAll?.('[data-fxp-add]')?.forEach(btn=>{
      btn.onclick=()=>addFxDialog?.(btn.dataset.fxpAdd);
    });
    host.querySelectorAll?.('[data-fxp-filter]')?.forEach(btn=>{
      btn.onclick=()=>{session.filterKind=btn.dataset.fxpFilter;signature='';render();};
    });
    host.querySelectorAll?.('[data-fxp-select]')?.forEach(btn=>{
      btn.onclick=()=>selectNode(btn.dataset.fxpSelect);
      btn.oncontextmenu=e=>{
        if(!contextMenu)return;
        e.preventDefault();
        const id=btn.dataset.fxpSelect,n=fxNodes.find(item=>item.id===id);
        if(!n)return;
        selectNode(id);
        contextMenu({x:e.clientX,y:e.clientY,label:n.name,items:[
          {label:'在视口聚焦',action:()=>focusViewport?.(id)},
          {label:'编辑属性动画',action:()=>openPropertyAnimation?.(n.kind+'.'+(n.kind==='emitter'?'rate':'width'))},
          {separator:true},
          {label:n.locked?'解锁节点':'锁定节点',disabled:!writable||isInstanceChild(n),action:()=>commit?.(n.locked?'解锁节点':'锁定节点',doc=>{const t=assertEditableNode(doc,id);t.locked=!t.locked;})}
        ]});
      };
    });

    const fxHost=host.querySelector?.('[data-fxp-inspector]');
    if(fxHost&&activeFx&&clip&&fxDesk&&!isInstanceChild(activeFx)){
      fxDesk.bindPanel(fxHost,activeFx,clip);
    }
  }

  render();
  return {render};
}

/**
 * Always-openable dockable Optional Transitions, Masks & Additive Motion Desk (#transitionPanel).
 * No mandatory state graph: clips switch directly by default and opt into sparse transitions,
 * discrete/crossfade attachment swaps, branch masks, or additive overlays on demand.
 */
export function createTransitionDesk({
  host,getContext,sessionStore,onPreviewChange,onTriggerTransition,commit,canEdit=()=>true
}){
  if(!host)throw Error('过渡面板缺少宿主容器。');
  host.classList.add('specialist-desk','transition-desk');
  let signature='';

  function render(){
    const ctx=getContext(),project=ctx.project;
    if(!project){host.innerHTML='';return;}
    const session=sessionStore?.getSession(ctx.documentId,'transition')||{
      fromClipId:null,toClipId:null,fromAppearance:'',toAppearance:'',mode:'crossfade',duration:.24,
      attachmentMode:'crossfade',swapThreshold:.5,unauthoredPolicy:'preserve',scrubProgress:.5,
      previewActive:false,overlayEnabled:false,overlayClipId:null,overlayMode:'additive',overlayWeight:100,maskRootBoneId:''
    };
    const writable=canEdit();
    const clips=project.animations||[];
    if(!clips.some(c=>c.id===session.fromClipId))session.fromClipId=ctx.animationId||clips[0]?.id||null;
    if(!clips.some(c=>c.id===session.toClipId))session.toClipId=clips.find(c=>c.id!==session.fromClipId)?.id||clips[0]?.id||null;
    if(!clips.some(c=>c.id===session.overlayClipId))session.overlayClipId=clips.find(c=>c.id!==ctx.animationId)?.id||clips[0]?.id||null;

    const spatialBones=(project.bones||[]).filter(b=>isSpatialNode(b)&&!isInstanceChild(b));
    if(session.maskRootBoneId&&!spatialBones.some(b=>b.id===session.maskRootBoneId))session.maskRootBoneId='';

    const currentClip=clips.find(c=>c.id===ctx.animationId)||clips[0];
    const appearances=Object.entries(project.appearances||{normal:{name:'常态'}});
    const localLayers=(project.layers||[]).filter(l=>!l.carrier&&!isInstanceChild(l));

    const compat=(session.fromClipId&&session.toClipId)?checkTransitionCompatibility(
      project,session.fromClipId,project,session.toClipId,{
        fromAppearance:session.fromAppearance||null,
        toAppearance:session.toAppearance||null,
        mask:session.maskRootBoneId?{rootBoneId:session.maskRootBoneId}:null
      }
    ):{compatible:true,swappedAttachments:[],incompatibleMeshes:[],warnings:[]};

    const nextSig=JSON.stringify([
      ctx.documentId,ctx.revision,ctx.animationId,writable,
      session.fromClipId,session.toClipId,session.fromAppearance,session.toAppearance,
      session.mode,session.duration,session.attachmentMode,session.swapThreshold,session.unauthoredPolicy,
      session.previewActive,session.overlayEnabled,session.overlayClipId,session.overlayMode,session.overlayWeight,session.maskRootBoneId,
      clips.map(c=>[c.id,c.name,c.appearance,c.layerSwaps]),
      spatialBones.map(b=>[b.id,b.name]),
      localLayers.map(l=>[l.id,l.name,l.visible,l.texture]),
      compat.warnings
    ]);
    if(nextSig===signature&&host.contains?.(host.ownerDocument?.activeElement))return;
    signature=nextSig;

    host.innerHTML=`
      <div class="sd-header">
        <div>
          <strong>过渡与叠加</strong>
          <span>无需状态机 · 按需稀疏混合与部件换图</span>
        </div>
        <div class="sd-header-actions">
          <button type="button" class="btn ${session.previewActive?'primary':'secondary'} small" data-tr-action="play-transition">▶ 试播切换</button>
        </div>
      </div>

      <section class="sd-section">
        <div class="sd-section-title">1. 可选动作切换（无状态图要求）</div>
        <div class="sd-grid">
          <label class="field">
            <span>起始动作 (From)</span>
            <select class="input" data-tr-from>
              ${clips.map(c=>`<option value="${esc(c.id)}" ${c.id===session.fromClipId?'selected':''}>${esc(c.name)}</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>目标动作 (To)</span>
            <select class="input" data-tr-to>
              ${clips.map(c=>`<option value="${esc(c.id)}" ${c.id===session.toClipId?'selected':''}>${esc(c.name)}</option>`).join('')}
            </select>
          </label>
        </div>

        <div class="sd-grid">
          <label class="field">
            <span>起始外观（可选）</span>
            <select class="input" data-tr-app-from>
              <option value="">跟随动作/场景</option>
              ${appearances.map(([id,a])=>`<option value="${esc(id)}" ${id===session.fromAppearance?'selected':''}>${esc(a.name||id)}</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>目标外观（可选）</span>
            <select class="input" data-tr-app-to>
              <option value="">跟随动作/场景</option>
              ${appearances.map(([id,a])=>`<option value="${esc(id)}" ${id===session.toAppearance?'selected':''}>${esc(a.name||id)}</option>`).join('')}
            </select>
          </label>
        </div>

        <div class="sd-grid">
          <label class="field">
            <span>骨骼过渡方式</span>
            <select class="input" data-tr-mode>
              <option value="direct" ${session.mode==='direct'?'selected':''}>直接切换 (0s 硬切)</option>
              <option value="crossfade" ${session.mode==='crossfade'?'selected':''}>稀疏交叉混合</option>
              <option value="inertial" ${session.mode==='inertial'?'selected':''}>惯性连续衔接</option>
            </select>
          </label>
          <label class="field">
            <span>过渡时长 (s)</span>
            <input class="input" type="number" min="0" max="2" step="0.02" data-tr-duration value="${fmt(session.duration)}" ${session.mode==='direct'?'disabled':''}>
          </label>
        </div>

        <div class="sd-grid">
          <label class="field">
            <span>换图 / 异构网格处理</span>
            <select class="input" data-tr-attach-mode>
              <option value="discrete" ${session.attachmentMode==='discrete'?'selected':''}>离散切换（不插值异图）</option>
              <option value="crossfade" ${session.attachmentMode==='crossfade'?'selected':''}>双图交叉淡入淡出</option>
            </select>
          </label>
          <label class="field">
            <span>未制作轨道策略</span>
            <select class="input" data-tr-unauthored>
              <option value="preserve" ${session.unauthoredPolicy==='preserve'?'selected':''}>保留原轨道（不覆盖）</option>
              <option value="settle-rest" ${session.unauthoredPolicy==='settle-rest'?'selected':''}>平滑回归初始姿势</option>
            </select>
          </label>
        </div>

        <div class="sd-compat-box ${compat.warnings.length?'is-warn':'is-ok'}" role="status">
          ${compat.warnings.length
            ?`<strong>${icon('sparkles',13)}兼容性提示（${compat.warnings.length}）</strong><ul>${compat.warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul>`
            :`<span>✓ 骨骼与网格拓扑完全兼容，可直接平滑混合</span>`}
        </div>

        <label class="field">
          <span>手动拖动检查过渡进度（${Math.round(session.scrubProgress*100)}%）</span>
          <input type="range" min="0" max="100" value="${Math.round(session.scrubProgress*100)}" data-tr-scrub>
        </label>
      </section>

      <section class="sd-section">
        <div class="sd-section-title-row">
          <span class="sd-section-title">2. 局部遮罩与叠加动作（呼吸 / 上半身叠加）</span>
          <label class="sc-tick" style="margin:0"><input type="checkbox" data-tr-overlay-on ${session.overlayEnabled?'checked':''}> 实时预览</label>
        </div>
        <div class="sd-grid">
          <label class="field">
            <span>叠加源动作</span>
            <select class="input" data-tr-overlay-clip>
              ${clips.map(c=>`<option value="${esc(c.id)}" ${c.id===session.overlayClipId?'selected':''}>${esc(c.name)}</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>混合模式</span>
            <select class="input" data-tr-overlay-mode>
              <option value="additive" ${session.overlayMode==='additive'?'selected':''}>叠加增量 (Additive)</option>
              <option value="override" ${session.overlayMode==='override'?'selected':''}>局部稀疏覆盖</option>
            </select>
          </label>
        </div>
        <div class="sd-grid">
          <label class="field">
            <span>遮罩起始骨骼分支</span>
            <select class="input" data-tr-mask-root>
              <option value="">全部已制作骨骼</option>
              ${spatialBones.map(b=>`<option value="${esc(b.id)}" ${b.id===session.maskRootBoneId?'selected':''}>${esc(b.name)} 及子级</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>叠加权重 (${session.overlayWeight}%)</span>
            <input type="range" min="0" max="200" value="${session.overlayWeight}" data-tr-overlay-weight>
          </label>
        </div>
        <p class="sd-note">仅修改叠加动作中实际制作了关键帧的骨骼通道；未制作关键帧的部位不会被默认值覆盖。</p>
      </section>

      ${currentClip?`
        <section class="sd-section">
          <div class="sd-section-title">3. 当前动作专属外观与部件显隐（${esc(currentClip.name)}）</div>
          <label class="field">
            <span>动作绑定外观（切到此动作时采用）</span>
            <select class="input" data-tr-clip-app ${!writable?'disabled':''}>
              <option value="">跟随场景当前外观</option>
              ${appearances.map(([id,a])=>`<option value="${esc(id)}" ${currentClip.appearance===id?'selected':''}>${esc(a.name||id)}</option>`).join('')}
            </select>
          </label>
          ${localLayers.length?`
            <details class="sd-subdetails">
              <summary>按动作切换部件显隐（如挥砍换裙摆 / 换手型）</summary>
              <div class="sd-subdetails-body sd-list" style="max-height:150px">
                ${localLayers.map(l=>{
                  const vis=resolveLayerVisualState(project,l,{appearance:currentClip.appearance,layerSwaps:currentClip.layerSwaps}).visible;
                  const hasOverride=currentClip.layerSwaps?.[l.id]?.visible!==undefined;
                  return `<label class="sc-tick" style="margin:0;justify-content:space-between">
                    <span><input type="checkbox" data-tr-layer-vis="${esc(l.id)}" ${vis?'checked':''} ${!writable?'disabled':''}> ${esc(l.name)}</span>
                    ${hasOverride?'<small class="badge">此动作覆盖</small>':''}
                  </label>`;
                }).join('')}
              </div>
            </details>
          `:''}
        </section>
      `:''}
    `;

    const syncChange=(activateScrub=false)=>{
      if(activateScrub)session.previewActive=true;
      onPreviewChange?.(session);
      signature='';render();
    };

    host.querySelector?.('[data-tr-from]')?.addEventListener('change',e=>{session.fromClipId=e.target.value;syncChange();});
    host.querySelector?.('[data-tr-to]')?.addEventListener('change',e=>{session.toClipId=e.target.value;syncChange();});
    host.querySelector?.('[data-tr-app-from]')?.addEventListener('change',e=>{session.fromAppearance=e.target.value;syncChange();});
    host.querySelector?.('[data-tr-app-to]')?.addEventListener('change',e=>{session.toAppearance=e.target.value;syncChange();});
    host.querySelector?.('[data-tr-mode]')?.addEventListener('change',e=>{session.mode=e.target.value;syncChange();});
    host.querySelector?.('[data-tr-duration]')?.addEventListener('change',e=>{
      const v=e.target.valueAsNumber;if(Number.isFinite(v)&&v>=0&&v<=5)session.duration=v;syncChange();
    });
    host.querySelector?.('[data-tr-attach-mode]')?.addEventListener('change',e=>{session.attachmentMode=e.target.value;syncChange();});
    host.querySelector?.('[data-tr-unauthored]')?.addEventListener('change',e=>{session.unauthoredPolicy=e.target.value;syncChange();});
    host.querySelector?.('[data-tr-scrub]')?.addEventListener('input',e=>{
      session.scrubProgress=Number(e.target.value)/100;
      session.previewActive=true;
      const lbl=e.target.closest('label')?.querySelector('span');
      if(lbl)lbl.textContent=`手动拖动检查过渡进度（${Math.round(session.scrubProgress*100)}%）`;
      onPreviewChange?.(session,{scrubbing:true});
    });
    host.querySelector?.('[data-tr-action="play-transition"]')?.addEventListener('click',()=>{
      onTriggerTransition?.(session);
      signature='';render();
    });

    host.querySelector?.('[data-tr-overlay-on]')?.addEventListener('change',e=>{session.overlayEnabled=e.target.checked;syncChange();});
    host.querySelector?.('[data-tr-overlay-clip]')?.addEventListener('change',e=>{session.overlayClipId=e.target.value;syncChange();});
    host.querySelector?.('[data-tr-overlay-mode]')?.addEventListener('change',e=>{session.overlayMode=e.target.value;syncChange();});
    host.querySelector?.('[data-tr-mask-root]')?.addEventListener('change',e=>{session.maskRootBoneId=e.target.value;syncChange();});
    host.querySelector?.('[data-tr-overlay-weight]')?.addEventListener('input',e=>{
      session.overlayWeight=Number(e.target.value);
      const lbl=e.target.closest('label')?.querySelector('span');
      if(lbl)lbl.textContent=`叠加权重 (${session.overlayWeight}%)`;
      onPreviewChange?.(session);
    });

    host.querySelector?.('[data-tr-clip-app]')?.addEventListener('change',e=>{
      if(!currentClip)return;
      const val=e.target.value;
      commit('设置动作专属外观',doc=>{
        const target=doc.animations.find(a=>a.id===currentClip.id);
        if(!target)return;
        if(val)target.appearance=val;else delete target.appearance;
      });
    });
    host.querySelectorAll?.('[data-tr-layer-vis]')?.forEach(chk=>{
      chk.onchange=()=>{
        if(!currentClip)return;
        const lid=chk.dataset.trLayerVis,vis=chk.checked;
        commit('设置动作部件显隐切换',doc=>{
          const target=doc.animations.find(a=>a.id===currentClip.id);
          const baseLayer=doc.layers.find(l=>l.id===lid);
          if(!target||!baseLayer)return;
          const baseVis=baseLayer.visible!==false;
          if(vis===baseVis&&!target.layerSwaps?.[lid]?.texture){
            if(target.layerSwaps){
              delete target.layerSwaps[lid];
              if(!Object.keys(target.layerSwaps).length)delete target.layerSwaps;
            }
          }else{
            ((target.layerSwaps??={})[lid]??={}).visible=vis;
          }
        });
      };
    });
  }

  render();
  return {render};
}

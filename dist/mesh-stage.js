import {deformDraft,editableSurface,influence,paintInfluence,writeDeform} from './mesh-editor.js';
import {getLayerVertices} from './engine.js';
import {sampleEditorPose} from './node-transform.js';
import {layerDepth} from './mesh-motion.js';
import {applyLayerSwapsToProject} from './animation-blend.js';
import {hiddenNodeIds,isSpatialNode} from './scene-guards.js';

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

// Paint against the displayed positions at pen-down. As weights change under
// a bent joint, the moving vertices must not enter the same stroke twice.
export function stageStroke(doc,layer,clip,time,start,{mode,bone,radius,weight,zoom}){
  const paint=mode==='weight';
  const deform=paint?null:deformDraft(doc,layer,clip,time);
  const pose=deform?.pose||sampleEditorPose(doc,clip,time);
  const surface=paint?editableSurface(doc,layer.id):layer.surface;
  const initial=getLayerVertices(doc,pose,layer);
  const fixed=doc.animations.some(a=>a.meshMotion?.deform[layer.id]?.length);
  let changed=false,vertex=-1,translate;
  if(paint){
    if(!Number.isFinite(radius)||radius<=0||!(weight>=0&&weight<=1)||!bone)throw Error('请检查影响骨、画笔半径与权重。');
    const owner=doc.bones.find(n=>n.id===bone);
    if(!isSpatialNode(owner)||owner.locked||owner.instanceOwner||owner.id===layer.bone)throw Error('请选择可编辑的影响骨。');
  }else{
    let min=14/zoom;
    initial.forEach((p,i)=>{const d=distance(p,start);if(d<min){min=d;vertex=i;}});
    if(vertex<0)return null;
    translate=deform.begin(vertex);
  }
  let from=start;
  const strength=new Float64Array(initial.length);
  function move(to){
    if(!paint){
      translate(to.x-start.x,to.y-start.y);
      changed=distance(start,to)*zoom>.1;
      return;
    }
    const dx=to.x-from.x,dy=to.y-from.y,length=dx*dx+dy*dy;
    for(const [i,p] of initial.entries()){
      const u=length?Math.max(0,Math.min(1,((p.x-from.x)*dx+(p.y-from.y)*dy)/length)):0;
      const t=1-Math.hypot(p.x-from.x-u*dx,p.y-from.y-u*dy)*zoom/radius;
      if(t<=strength[i])continue;
      strength[i]=t;
      const original=layer.surface.weights[i],prior=influence(original,bone);
      const row=structuredClone(original);
      if(paintInfluence(row,bone,prior+(weight-prior)*t*t*(3-2*t),fixed)){
        surface.weights[i]=row;changed=true;
      }
    }
    from=to;
  }
  move(start);
  function apply(next){
    if(!changed)return;
    if(paint)next.layers.find(l=>l.id===layer.id).surface=surface;
    else{
      const target=next.animations.find(a=>a.id===clip.id);
      const key=target.meshMotion?.deform[layer.id]?.find(k=>k.time===time);
      if(key)key.values=[...deform.values];
      else writeDeform(target,layer.id,time,deform.values);
    }
  }
  return {pose,surface,paint,vertex,move,apply,get changed(){return changed;}};
}

export function createStageMesh({canvas,state,project,layer,clip,documentId,draw,seek,commit,canEdit,toast,screenPoint}){
  let session=null,stroke=null;
  function discard(){
    const id=stroke?.pointer;
    stroke=null;
    if(id!==undefined&&canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
  }
  function close(){
    discard();session?.controller.abort();session?.bar.remove();session=null;
  }
  function valid(){
    return session&&documentId()===session.document&&project().id===session.scene&&layer()?.id===session.layer&&
      layer()?.surface&&layer()?.bone===state.selected&&['preview','animate'].includes(state.stage);
  }
  function sameStroke(){
    return valid()&&stroke&&stroke.doc===project()&&stroke.revision===state.revision&&stroke.time===state.time&&
      stroke.clip===clip()&&!state.playing&&canEdit();
  }
  function frame(){
    if(!session)return null;
    if(!valid()){close();return null;}
    if(stroke&&!sameStroke())discard();
    const doc=project(),a=clip(),item=layer();
    const pose=stroke?.pose||sampleEditorPose(doc,a,state.time);
    let view=applyLayerSwapsToProject(doc,a.appearance,a.layerSwaps);
    const displayed=view.layers.find(l=>l.id===item.id);
    const shown=displayed.visible!==false&&layerDepth(displayed,pose,view.appearance)!=null;
    const active=stroke?.paint?{...displayed,surface:stroke.surface}:displayed;
    if(session.solo.checked||stroke?.paint)view={...view,layers:session.solo.checked?[active]:view.layers.map(l=>l===displayed?active:l)};
    return {project:view,pose,layer:active,shown};
  }
  function overlay(ctx,preview){
    const {project:doc,pose,layer:item,shown}=preview;
    const points=shown?getLayerVertices(doc,pose,item):[];
    const {mode,bone,hint,vertex}=session,paint=mode.value==='weight';
    const selected=stroke?.vertex>=0?stroke.vertex:vertex;
    hint.textContent=points.length?(paint?'修改绑定 · 松开应用权重':'记录当前帧 · 拖动顶点')+(selected>=0?' · #'+selected:''):'当前帧未显示附件';
    if(!points.length||state.playing)return;
    ctx.save();ctx.lineWidth=1/state.zoom;
    ctx.strokeStyle='#8bd7ef';ctx.beginPath();
    for(const tri of item.surface.triangles){
      for(const [i,index] of tri.entries()){
        const q=points[index];if(!i)ctx.moveTo(q.x,q.y);else ctx.lineTo(q.x,q.y);
      }
      ctx.closePath();
    }
    ctx.stroke();
    for(const [i,q] of points.entries()){
      ctx.fillStyle=paint?'hsl('+(215-205*influence(item.surface.weights[i],bone.value))+' 90% 58%)':i===selected?'#ff9f59':'#ffe4c7';
      ctx.strokeStyle=i===selected?'white':'#192128';
      ctx.beginPath();ctx.arc(q.x,q.y,(i===selected?6:4)/state.zoom,0,Math.PI*2);ctx.fill();ctx.stroke();
    }
    if(stroke?.paint){
      ctx.strokeStyle='#ffbf81';ctx.beginPath();ctx.arc(stroke.cursor.x,stroke.cursor.y,stroke.radius/state.zoom,0,Math.PI*2);ctx.stroke();
    }
    ctx.restore();
  }
  const stop=e=>{e.preventDefault();e.stopImmediatePropagation();};
  function down(e){
    if(!valid()||e.button!==0||state.tool==='pan')return;
    stop(e);
    if(stroke||state.playing||!canEdit())return;
    const {mode,bone,radius,weight}=session,doc=project(),item=layer(),a=clip();
    if(!frame()?.shown)return;
    const cursor=screenPoint(e.clientX,e.clientY);
    try{
      const edit=stageStroke(doc,item,a,state.time,cursor,{mode:mode.value,bone:bone.value,radius:radius.valueAsNumber,weight:weight.valueAsNumber/100,zoom:state.zoom});
      if(!edit)return;
      canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
      stroke=Object.assign(edit,{pointer:e.pointerId,doc,clip:a,time:state.time,revision:state.revision,cursor,radius:radius.valueAsNumber});
      if(edit.vertex>=0)session.vertex=edit.vertex;
      draw();
    }catch(error){discard();toast(error.message,true);}
  }
  function move(e){
    if(stroke?.pointer!==e.pointerId)return;
    stop(e);
    if(!sameStroke()){discard();draw();return;}
    stroke.cursor=screenPoint(e.clientX,e.clientY);stroke.move(stroke.cursor);draw();
  }
  function up(e){
    if(stroke?.pointer!==e.pointerId)return;
    move(e);if(!stroke)return;
    const edit=stroke;discard();
    if(edit.changed)commit(edit.paint?'画布网格权重':'画布顶点变形',edit.apply,!edit.paint);
    else if(edit.paint)toast('权重未更改。已有变形时仅可重新分配现有影响骨。');
    draw();
  }
  function cancel(){if(stroke){discard();draw();}}
  function open(hit={}){
    const doc=project(),item=layer();
    if(!item?.surface||item.bone!==state.selected)return toast('请先选中已有自由网格的图片。',true);
    try{editableSurface(doc,item.id);}catch(error){return toast(error.message,true);}
    close();seek(state.time);
    const bar=document.createElement('div'),controller=new AbortController();
    bar.id='stageMeshBar';bar.className='mesh-bar';
    bar.style.cssText='position:absolute;left:8px;top:6px;max-width:calc(100% - 16px);background:var(--panel,#222427);padding:5px 7px;z-index:4;border:1px solid var(--line);border-radius:4px';
    bar.innerHTML=`<select class="input" id="stageMeshMode" aria-label="画布网格工具"><option value="deform">变形键</option><option value="weight">绑定权重</option></select>
      <select id="stageMeshBone" class="input" aria-label="影响骨"></select>
      <label>半径 px <input class="input" id="stageMeshRadius" type="number" min="1" value="36"></label>
      <label>权重 % <input class="input" id="stageMeshWeight" type="number" min="0" max="100" value="65"></label>
      <label><input type="checkbox" id="stageMeshSolo">隔离</label><span id="stageMeshHint"></span>
      <button class="btn secondary small" id="stageMeshDone">完成</button>`;
    canvas.parentElement.append(bar);
    const get=s=>bar.querySelector('#stageMesh'+s);
    const mode=get('Mode'),bone=get('Bone'),radius=get('Radius'),weight=get('Weight'),solo=get('Solo');
    const hidden=hiddenNodeIds(doc),fixed=doc.animations.some(a=>a.meshMotion?.deform[item.id]?.length);
    const used=new Set(item.surface.weights.flat().map(w=>w.bone));
    for(const n of doc.bones)if(isSpatialNode(n)&&!n.locked&&!n.instanceOwner&&n.id!==item.bone&&!hidden.has(n.id)&&(!fixed||used.has(n.id)))bone.add(new Option(n.name+' · '+n.id,n.id));
    session={bar,controller,mode,bone,radius,weight,solo,hint:get('Hint'),scene:doc.id,document:documentId(),layer:item.id,vertex:hit.vertex??-1};
    function configure(){
      discard();bone.hidden=radius.parentElement.hidden=weight.parentElement.hidden=mode.value!=='weight';draw();
    }
    const exit=()=>{close();canvas.focus({preventScroll:true});draw();};
    bar.onchange=configure;get('Done').onclick=exit;
    const bind=(target,type,listener)=>target.addEventListener(type,listener,{capture:true,signal:controller.signal});
    bind(canvas,'pointerdown',down);bind(canvas,'pointermove',move);bind(canvas,'pointerup',up);
    for(const type of ['pointercancel','lostpointercapture'])bind(canvas,type,e=>{if(e.pointerId===stroke?.pointer)cancel();});
    bind(window,'blur',cancel);
    bind(document,'keydown',e=>{
      if(e.isComposing||document.getElementById('dialogRoot')?.firstElementChild)return;
      if(e.key==='Escape'){stop(e);if(stroke)cancel();else exit();}
      else if(stroke)stop(e);
    });
    configure();canvas.focus({preventScroll:true});
  }
  return {open,frame,overlay};
}

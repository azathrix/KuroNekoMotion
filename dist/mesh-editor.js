import {assertEditableLayer,hiddenNodeIds,isSpatialNode} from './scene-guards.js';
import {getLayerTextureId,getLayerVertices,renderCharacter,inverseMatrix,transformPoint} from './engine.js';
import {surfaceFrame,sampleMeshMotion,layerDepth} from './mesh-motion.js';
import {sampleEditorPose} from './node-transform.js';
import {splitFace,splitAnimated} from './mesh-subdivide.js';
export {splitFace};

const area=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const clamp=v=>Math.max(0,Math.min(1,v));
const point=(u,v)=>({x:u,y:v});

export function meshMotion(clip){return clip.meshMotion??={version:1,order:[],deform:{},basis:{}};}

export function deformDraft(p,layer,clip,t){
  if(!layer?.surface)throw Error('请先为图片创建自由网格。');
  const s=editableSurface(p,layer.id),pose=sampleEditorPose(p,clip,t);
  if(layerDepth(layer,pose,p.appearance)==null)throw Error('当前动作和外观未显示此附件。');
  const frame=pose[surfaceFrame]??=sampleMeshMotion(meshMotion({}),t),ranges=[];
  let count=0;
  for(const row of s.weights){ranges.push([count,count+=row.length*2]);}
  const values=[...(frame.deform.get(layer.id)||Array(count).fill(0))];frame.deform.set(layer.id,values);
  const points=()=>getLayerVertices(p,pose,layer);
  // Derive the local-to-screen basis through the exact renderer, including
  // pivot, inherited shear, slot delta and each bone's own bind coordinates.
  function begin(i){
    const [a,b]=ranges[i],origin=points()[i],before=values.slice(a,b);
    const set=(x,y)=>{for(let k=a;k<b;k+=2){values[k]=before[k-a]+x;values[k+1]=before[k-a+1]+y;}};
    set(1,0);const u=points()[i];set(0,1);const v=points()[i];set(0,0);
    const m=[u.x-origin.x,u.y-origin.y,v.x-origin.x,v.y-origin.y,0,0];
    if(Math.abs(m[0]*m[3]-m[1]*m[2])<1e-8)throw Error('此帧顶点的变换不可逆。');
    const inv=inverseMatrix(m);
    return (dx,dy)=>{const d=transformPoint(inv,{x:dx,y:dy});set(d.x,d.y);};
  }
  return {pose,values,points,begin};
}
export function writeDeform(clip,id,time,values,step=false){
  const map=meshMotion(clip).deform,keys=map[id]??=[],i=keys.findIndex(k=>Math.abs(k.time-time)<1e-8);
  if(i>=0)keys.splice(i,1);
  if(values){keys.push({time,values:[...values],step});keys.sort((a,b)=>a.time-b.time);}
  if(!keys.length)delete map[id];
}
export function openDeform({project,layer,clip,time,textureImages,modal,closeDialog,commit,toast,seek}){
  let draft;
  try{draft=deformDraft(project,layer,clip,time);}catch(e){toast(e.message,true);return;}
  const keys=clip.meshMotion?.deform[layer.id]||[],key=keys.find(k=>Math.abs(k.time-time)<1e-8);
  modal(`顶点变形 · ${layer.name} · ${time.toFixed(3)} s`,
    `<div class="mesh-bar"><button id="deformReset" class="btn secondary small">全部归零</button><label><input type="checkbox" id="deformStep" ${key?.step?'checked':''}>保持到下一键</label><span id="deformInfo">拖动顶点记录局部偏移</span></div>
    <canvas id="meshView" width="960" height="540" aria-label="当前帧网格变形"></canvas><div class="mesh-bar">${keys.map((k,i)=>`<button class="btn secondary small" data-deform-key="${i}">${k.time.toFixed(3)} s</button>`).join('')}</div>`,
    `<button id="deformDrop" class="btn secondary" ${key?'':'disabled'}>删除当前键</button><button id="deformSave" class="btn primary">记录变形</button>`);
  const $=id=>document.getElementById(id),view=$('meshView'),ctx=view.getContext('2d'),doc={...project,layers:[layer]};
  const initial=draft.points(),xs=initial.map(q=>q.x),ys=initial.map(q=>q.y),left=Math.min(...xs),top=Math.min(...ys);
  const w=Math.max(1,Math.max(...xs)-left),h=Math.max(1,Math.max(...ys)-top),scale=Math.min(800/w,400/h),x=480-(left+w/2)*scale,y=270-(top+h/2)*scale;
  let drag=null;
  function draw(){
    ctx.clearRect(0,0,960,540);ctx.save();ctx.translate(x,y);ctx.scale(scale,scale);
    renderCharacter(ctx,doc,draft.pose,null,{textureImages,effects:false});
    const points=draft.points();let folded=0;ctx.lineWidth=1/scale;
    for(const tri of layer.surface.triangles){
      const current=tri.map(i=>points[i]),flip=area(...current)*area(...tri.map(i=>initial[i]))<=0;
      ctx.strokeStyle=flip?'#ff472d':'#a1e4fa';if(flip)folded++;
      ctx.beginPath();for(const q of current)ctx.lineTo(q.x,q.y);ctx.closePath();ctx.stroke();
    }
    for(const [i,q] of points.entries()){ctx.fillStyle=i===drag?.i?'#ff9f59':'#ffe4c7';ctx.beginPath();ctx.arc(q.x,q.y,5/scale,0,Math.PI*2);ctx.fill();}
    ctx.restore();$('deformInfo').textContent=folded?`${folded} 个三角形退化或翻面`:'拖动顶点记录局部偏移';
  }
  const pos=e=>{const b=view.getBoundingClientRect();return point(((e.clientX-b.left)*960/b.width-x)/scale,((e.clientY-b.top)*540/b.height-y)/scale);};
  view.onpointerdown=e=>{
    if(e.button||drag)return;const start=pos(e);let i=-1,d=15/scale;
    draft.points().forEach((p,j)=>{const dist=Math.hypot(p.x-start.x,p.y-start.y);if(dist<d){d=dist;i=j;}});
    if(i<0)return;
    try{drag={i,start,move:draft.begin(i)};view.setPointerCapture(e.pointerId);draw();}catch(e){$('deformInfo').textContent=e.message;}
  };
  view.onpointermove=e=>{if(drag){const q=pos(e);drag.move(q.x-drag.start.x,q.y-drag.start.y);draw();}};
  view.onpointercancel=()=>{drag?.move(0,0);drag=null;draw();};view.onpointerup=()=>{drag=null;draw();};
  $('deformReset').onclick=()=>{draft.values.fill(0);draw();};
  for(const b of view.parentElement.querySelectorAll('[data-deform-key]'))b.onclick=()=>{closeDialog();seek(keys[b.dataset.deformKey].time);};
  const save=values=>{if(commit('修改顶点变形',p=>writeDeform(p.animations.find(a=>a.id===clip.id),layer.id,time,values,$('deformStep').checked),true)){closeDialog();seek(time);}};
  $('deformSave').onclick=()=>save(draft.values);$('deformDrop').onclick=()=>save(null);draw();
}

export function editableSurface(p,id){
  const layer=assertEditableLayer(p,id),slot=p.bones.find(n=>n.id===layer?.bone),parent=p.bones.find(n=>n.id===slot?.parent);
  if(!layer||layer.carrier||layer.locked||slot?.locked||hiddenNodeIds(p).has(layer.bone))throw Error('请先选择可编辑的图片节点。');
  if(layer.surface)return structuredClone(layer.surface);
  if(!isSpatialNode(parent)||!slot.kind)throw Error('图片需要一个二维父节点来承载网格。');
  if(layer.skin)throw Error('矩形蒙皮请使用蒙皮画笔。请在未绑定的图片上创建自由网格。');
  if(p.animations.some(a=>a.imageTracks?.[id]?.length||a.meshMotion?.order?.length))throw Error('请先处理图片换图键或已有插槽顺序，再创建网格。');
  const uv=[point(0,0),point(1,0),point(1,1),point(0,1)];
  return {version:1,active:true,bind:[0,0,layer.width,layer.height],uv,triangles:[[0,1,2],[0,2,3]],hull:4,
    weights:uv.map(q=>[{bone:parent.id,weight:1,x:q.x*layer.width,y:q.y*layer.height}])};
}

export function movePoint(s,i,q){
  const prev=s.uv[i];
  for(const tri of s.triangles)if(tri.includes(i)){
    const was=area(...tri.map(n=>s.uv[n])),now=area(...tri.map(n=>n===i?q:s.uv[n]));
    if(was*now<=0||Math.abs(now)<1e-8)throw Error('此处会使三角形折叠。');
  }
  for(const w of s.weights[i]){w.x+=(q.x-prev.x)*s.bind[2];w.y+=(q.y-prev.y)*s.bind[3];}
  s.uv[i]=q;delete s.region;
}

export function dissolvePoint(s,i){
  const around=s.triangles.filter(t=>t.includes(i)),ring=[...new Set(around.flat())].filter(k=>k!==i);
  if(i<s.hull||around.length!==3||ring.length!==3)throw Error('只能移除连接三个三角形的内部点。');
  const signed=t=>area(...t.map(k=>s.uv[k]));
  if(signed(ring)*signed(around[0])<0)ring.reverse();
  if(Math.abs(signed(ring))<1e-8)throw Error('移除后会产生退化三角形。');
  s.triangles=s.triangles.filter(t=>!t.includes(i)).concat([ring]).map(t=>t.map(n=>n>i?n-1:n));
  s.uv.splice(i,1);s.weights.splice(i,1);
}

export const influence=(row,bone)=>row.reduce((v,w)=>v+(w.bone===bone?w.weight:0),0);

export function paintInfluence(row,bone,value,fixed=false){
  if(!Number.isFinite(value)||value<0||value>1)throw Error('权重应为 0–100%。');
  const own=row.filter(w=>w.bone===bone),rest=row.filter(w=>w.bone!==bone);
  if(!rest.length||!own.length&&fixed)return false;
  const total=rest.reduce((v,w)=>v+w.weight,0),old=influence(row,bone);
  if(Math.abs(old-value)<1e-9)return false;
  if(!own.length){
    const average=f=>rest.reduce((v,w)=>v+w.weight*w[f],0)/total;
    const next={bone,x:average('x'),y:average('y'),weight:0};own.push(next);row.push(next);
  }
  for(const w of own)w.weight=value*(old?w.weight/old:1/own.length);
  for(const w of rest)w.weight=(1-value)*(total?w.weight/total:1/rest.length);
  return true;
}

export function brushSurface(s,bone,q,radius,value,fixed,smooth=false){
  const prev=s.weights.map(row=>influence(row,bone));let changed=0;
  const neighbors=prev.map(()=>new Set());
  if(smooth)for(const tri of s.triangles)for(const i of tri)for(const j of tri)neighbors[i].add(j);
  s.uv.forEach((p,i)=>{
    const t=1-Math.hypot((q.x-p.x)*s.bind[2],(q.y-p.y)*s.bind[3])/radius;
    if(t<=0)return;
    const target=smooth?[...neighbors[i]].reduce((n,k)=>n+prev[k],0)/(neighbors[i].size||1):value;
    if(paintInfluence(s.weights[i],bone,clamp(prev[i]+(target-prev[i])*t*t*(3-2*t)),fixed))changed++;
  });
  return changed;
}

export function openMeshEditor({project,layer,textureImages,modal,closeDialog,commit,toast}){
  let surface;
  try{surface=editableSurface(project,layer?.id);}catch(e){toast(e.message,true);return;}
  const fixed=project.animations.some(a=>a.meshMotion?.deform[layer.id]?.length);
  const image=textureImages[getLayerTextureId(project,layer)],r=layer.rect;
  modal('自由网格 · '+layer.name,`<div class="mesh-bar"><button class="btn secondary small" id="meshUndo">撤销</button><button class="btn secondary small" id="meshRemove">移除内点</button><span id="meshStats"></span></div>
    <div class="mesh-bar"><select class="input" id="meshMode" aria-label="网格工具"><option value="topology">拓扑</option><option value="paint">权重画笔</option><option value="smooth">平滑权重</option></select>
    <select class="input" id="meshBone" aria-label="影响骨"></select><label>权重 % <input class="input" id="meshWeight" type="number" min="0" max="100" value="65"></label>
    <label>半径 px <input class="input" id="meshRadius" type="number" min="1" value="50"></label><button class="btn secondary small" id="meshAssign">设置单点</button></div>
    <canvas id="meshView" width="960" height="540" aria-label="网格 UV 编辑"></canvas>
    <p class="help-text" id="meshHint"></p>`, '<button class="btn secondary" id="meshCancel">取消</button><button class="btn primary" id="meshApply">应用网格</button>');
  const $=id=>document.getElementById(id),view=$('meshView'),ctx=view.getContext('2d'),history=[];
  const scale=Math.min(890/r.width,474/r.height),w=r.width*scale,h=r.height*scale,x=(960-w)/2,y=(540-h)/2;
  let selected=-1,drag=null,tracks=new Map(),checking=false;
  const tool=()=>$('meshMode').value,bone=()=>$('meshBone').value;
  const used=new Set(surface.weights.flat().map(w=>w.bone)),hidden=hiddenNodeIds(project);
  for(const n of project.bones)if(used.has(n.id)||!fixed&&isSpatialNode(n)&&n.id!==layer.bone&&!hidden.has(n.id)&&!n.instanceOwner&&!n.locked)
    $('meshBone').add(new Option(n.name+' · '+n.id,n.id));
  $('meshBone').value=[...used][0];
  $('meshMode').onchange=$('meshBone').onchange=()=>draw();
  function brush(q){
    const radius=$('meshRadius').valueAsNumber,value=$('meshWeight').valueAsNumber/100;
    if(!(radius>0&&value>=0&&value<=1)){draw('请输入正半径和 0–100% 的权重。');return;}
    brushSurface(surface,bone(),q,radius,value,fixed,tool()==='smooth');draw();
  }
  $('meshAssign').onclick=()=>{
    if(checking||drag)return;
    const before=structuredClone(surface);
    try{
      if(!paintInfluence(surface.weights[selected],bone(),$('meshWeight').valueAsNumber/100,fixed))return draw('权重未变化。单骨点请先增加另一根影响骨，有变形时仅可调整原有影响。');
      remember(before);draw();
    }catch(e){draw(e.message);}
  };
  function draw(message=''){
    ctx.clearRect(0,0,960,540);if(image?.naturalWidth)ctx.drawImage(image,r.x,r.y,r.width,r.height,x,y,w,h);
    ctx.strokeStyle='#8bd7ef';ctx.lineWidth=1.4;
    for(const tri of surface.triangles){
      ctx.beginPath();for(const i of tri){const q=surface.uv[i];ctx.lineTo(x+w*q.x,y+h*q.y);}ctx.closePath();ctx.stroke();
    }
    surface.uv.forEach((q,i)=>{
      ctx.fillStyle=i===selected?'#ffab65':i<surface.hull?'#ede8dc':'#94d8ea';ctx.strokeStyle='#192128';
      if(tool()!=='topology'){
        ctx.fillStyle=`hsl(${215-205*influence(surface.weights[i],bone())} 90% 58%)`;
        ctx.strokeStyle=i===selected?'white':'#152434';
      }
      ctx.beginPath();ctx.arc(x+w*q.x,y+h*q.y,i===selected?7:5,0,2*Math.PI);ctx.fill();ctx.stroke();
    });
    $('meshStats').textContent=`${surface.uv.length} 个点 · ${surface.triangles.length} 个三角形`+(selected>=0?` · #${selected}`:'');
    $('meshHint').textContent=message||(fixed?'已有变形，点击三角形内部加点并对照所有动作。移动、删点和更换影响骨已锁定。':'点击三角形内部加点，拖动顶点调整轮廓和 UV。橙色为选中点。');
    if(selected>=0)$('meshStats').textContent+=` · ${(influence(surface.weights[selected],bone())*100).toFixed(1)}%`;
    if(!message&&tool()!=='topology')$('meshHint').textContent='按住涂抹，蓝色为 0%，红色为 100%。Shift 点击只选点。'+(fixed?'已有变形，仅修改原有影响的权重。':'其他骨骼自动归一化。');
    $('meshUndo').disabled=checking||!history.length;$('meshRemove').disabled=fixed||selected<surface.hull||tool()!=='topology';$('meshAssign').disabled=checking||selected<0;
    $('meshApply').disabled=$('meshMode').disabled=checking;
  }
  const pos=e=>{const b=view.getBoundingClientRect();return point(((e.clientX-b.left)*960/b.width-x)/w,((e.clientY-b.top)*540/b.height-y)/h);};
  const remember=before=>{history.push({surface:before,tracks});if(history.length>40)history.shift();};
  view.onpointerdown=async e=>{
    if(e.button||drag||checking)return;
    const q=pos(e);let distance=14;selected=-1;
    surface.uv.forEach((p,i)=>{const d=Math.hypot((q.x-p.x)*w,(q.y-p.y)*h);if(d<distance){distance=d;selected=i;}});
    if(e.shiftKey){draw();return;}
    if(tool()!=='topology'){drag=structuredClone(surface);view.setPointerCapture(e.pointerId);brush(q);return;}
    if(fixed){
      if(selected>=0){draw();return;}
      checking=true;draw('正在对照加点前后的动作…');
      try{
        const result=await splitAnimated(project,layer,q,{surface,tracks,progress:async(clip,t)=>{
          if(!view.isConnected)return false;
          $('meshHint').textContent='正在对照 '+clip.name+' · '+t.toFixed(3)+' s';
          await new Promise(resolve=>requestAnimationFrame(resolve));
          return view.isConnected;
        }});
        if(!result||!view.isConnected)return;
        remember(surface);surface=result.surface;tracks=result.tracks;selected=result.index;
        checking=false;
        draw('已对照 '+project.animations.length+' 个动作 · '+result.samples+' 次采样 · 最大偏差 '+result.maxError.toFixed(6)+' px');
      }catch(error){checking=false;if(view.isConnected)draw(error.message);}
      return;
    }
    const before=structuredClone(surface);
    try{
      if(selected<0){selected=splitFace(surface,q);remember(before);}
      else{drag=before;view.setPointerCapture(e.pointerId);}
      draw();
    }catch(e){draw(e.message);}
  };
  view.onpointermove=e=>{
    if(!drag)return;const q=pos(e);
    if(tool()!=='topology'){brush(q);return;}
    try{movePoint(surface,selected,point(clamp(q.x),clamp(q.y)));draw();}catch(e){draw(e.message);}
  };
  view.onpointerup=()=>{if(drag){remember(drag);drag=null;draw();}};
  view.onpointercancel=()=>{if(drag){surface=drag;drag=null;draw();}};
  $('meshRemove').onclick=()=>{try{const before=structuredClone(surface);dissolvePoint(surface,selected);remember(before);selected=-1;draw();}catch(e){draw(e.message);}};
  $('meshUndo').onclick=()=>{if(drag||checking)return;({surface,tracks}=history.pop());selected=-1;draw();};
  $('meshCancel').onclick=closeDialog;
  $('meshApply').onclick=()=>{
    if(checking||drag)return;
    if(commit('编辑自由网格',p=>{
      editableSurface(p,layer.id);
      p.layers.find(l=>l.id===layer.id).surface=surface;
      for(const clip of p.animations)if(tracks.has(clip.id))clip.meshMotion.deform[layer.id]=tracks.get(clip.id);
    }))closeDialog();
  };
  draw();
}

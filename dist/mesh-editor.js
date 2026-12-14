import {assertEditableLayer,hiddenNodeIds,isSpatialNode} from './scene-guards.js';
import {getLayerTextureId} from './engine.js';

const area=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const clamp=v=>Math.max(0,Math.min(1,v));
const point=(u,v)=>({x:u,y:v});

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

// A new point inherits each influence in barycentric proportion. Combining
// coincident bones requires averaging their positions by contribution, too.
export function splitFace(s,q){
  for(const [face,tri] of s.triangles.entries()){
    const [a,b,c]=tri.map(i=>s.uv[i]),det=area(a,b,c);
    if(Math.abs(det)<1e-10)continue;
    const mix=[area(q,b,c),area(a,q,c),area(a,b,q)].map(x=>x/det);
    if(Math.min(...mix)<1e-5)continue;
    const row=new Map();
    tri.forEach((i,j)=>{
      for(const w of s.weights[i]){
        const r=row.get(w.bone)||{bone:w.bone,x:0,y:0,weight:0},v=mix[j]*w.weight;
        r.x+=w.x*v;r.y+=w.y*v;r.weight+=v;if(v>0)row.set(w.bone,r);
      }
    });
    const index=s.uv.length;
    s.weights.push([...row.values()].map(w=>({...w,x:w.x/w.weight,y:w.y/w.weight})));
    s.uv.push(q);s.triangles.splice(face,1,...tri.map((i,j)=>[i,tri[(j+1)%3],index]));
    delete s.region;return index;
  }
  throw Error('请在三角形内部加点，避开边线。');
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

export function openMeshEditor({project,layer,textureImages,modal,closeDialog,commit,toast}){
  let surface;
  try{surface=editableSurface(project,layer?.id);}catch(e){toast(e.message,true);return;}
  const fixed=project.animations.some(a=>a.meshMotion?.deform[layer.id]?.length);
  const image=textureImages[getLayerTextureId(project,layer)],r=layer.rect;
  modal('自由网格 · '+layer.name,`<div class="mesh-bar"><button class="btn secondary small" id="meshUndo">撤销</button><button class="btn secondary small" id="meshRemove">移除内点</button><span id="meshStats"></span></div>
    <canvas id="meshView" width="960" height="540" aria-label="网格 UV 编辑"></canvas>
    <p class="help-text" id="meshHint"></p>`, '<button class="btn secondary" id="meshCancel">取消</button><button class="btn primary" id="meshApply">应用网格</button>');
  const $=id=>document.getElementById(id),view=$('meshView'),ctx=view.getContext('2d'),history=[];
  const scale=Math.min(890/r.width,474/r.height),w=r.width*scale,h=r.height*scale,x=(960-w)/2,y=(540-h)/2;
  let selected=-1,drag=null;
  function draw(message=''){
    ctx.clearRect(0,0,960,540);if(image?.naturalWidth)ctx.drawImage(image,r.x,r.y,r.width,r.height,x,y,w,h);
    ctx.strokeStyle='#8bd7ef';ctx.lineWidth=1.4;
    for(const tri of surface.triangles){
      ctx.beginPath();for(const i of tri){const q=surface.uv[i];ctx.lineTo(x+w*q.x,y+h*q.y);}ctx.closePath();ctx.stroke();
    }
    surface.uv.forEach((q,i)=>{
      ctx.fillStyle=i===selected?'#ffab65':i<surface.hull?'#ede8dc':'#94d8ea';ctx.strokeStyle='#192128';
      ctx.beginPath();ctx.arc(x+w*q.x,y+h*q.y,i===selected?7:5,0,2*Math.PI);ctx.fill();ctx.stroke();
    });
    $('meshStats').textContent=`${surface.uv.length} 个点 · ${surface.triangles.length} 个三角形`+(selected>=0?` · #${selected}`:'');
    $('meshHint').textContent=message||(fixed?'已有变形键，保留原拓扑和影响顺序。':'点击三角形内部加点，拖动顶点调整轮廓和 UV。橙色为选中点。');
    $('meshUndo').disabled=!history.length;$('meshRemove').disabled=fixed||selected<surface.hull;
  }
  const pos=e=>{const b=view.getBoundingClientRect();return point(((e.clientX-b.left)*960/b.width-x)/w,((e.clientY-b.top)*540/b.height-y)/h);};
  const remember=before=>{history.push(before);if(history.length>40)history.shift();};
  view.onpointerdown=e=>{
    if(e.button||drag)return;
    const q=pos(e);let distance=14;selected=-1;
    surface.uv.forEach((p,i)=>{const d=Math.hypot((q.x-p.x)*w,(q.y-p.y)*h);if(d<distance){distance=d;selected=i;}});
    if(fixed){draw();return;}
    const before=structuredClone(surface);
    try{
      if(selected<0){selected=splitFace(surface,q);remember(before);}
      else{drag=before;view.setPointerCapture(e.pointerId);}
      draw();
    }catch(e){draw(e.message);}
  };
  view.onpointermove=e=>{
    if(!drag)return;const q=pos(e);
    try{movePoint(surface,selected,point(clamp(q.x),clamp(q.y)));draw();}catch(e){draw(e.message);}
  };
  view.onpointerup=()=>{if(drag){remember(drag);drag=null;draw();}};
  view.onpointercancel=()=>{if(drag){surface=drag;drag=null;draw();}};
  $('meshRemove').onclick=()=>{try{const before=structuredClone(surface);dissolvePoint(surface,selected);remember(before);selected=-1;draw();}catch(e){draw(e.message);}};
  $('meshUndo').onclick=()=>{surface=history.pop();selected=-1;draw();};
  $('meshCancel').onclick=closeDialog;
  $('meshApply').onclick=()=>{if(commit('编辑自由网格',p=>{editableSurface(p,layer.id);p.layers.find(l=>l.id===layer.id).surface=surface;}))closeDialog();};
  draw();
}

import {drawFxMesh} from './fx-render.js';
import {addArc} from './fx-arc.js';
import {meshGrid,meshIssue,radialMesh,removeVertex,splitFace,updateUV2} from './fx-geometry.js';

export function addFxGeometry(scene){
  const {layer,node}=addArc(scene,{},undefined,undefined,'特效网格');
  delete layer.fxArc;
  layer.fxMesh=radialMesh(layer.width,layer.height);
  return {layer,node};
}

const selection=new WeakMap();
export function mountFxGeometry(host,layer,node,api){
  const {width,height}=layer;
  const locked=node.locked||node.instanceOwner||layer.locked||layer.instanceOwner||!api.canEdit();
  const section=document.createElement('section');
  section.className='panel-section';section.dataset.dccKey='fxGeometry';
  section.innerHTML='<h3 class="section-title">特效网格</h3><fieldset style="border:0;padding:0;min-width:0" '+(locked?'disabled':'')+'>'+
    '<div class="fx-geo-tools"><button data-shape="ring">环形</button><button data-shape="fan">扇形</button><span></span></div>'+
    '<div class="fx-geo-tools"><button data-view="geo">形状</button><button data-view="uv">UV1</button><button data-view="uv2">UV2</button><button data-view="check">棋盘格</button></div>'+
    '<div class="fx-geo-tools" data-uv-tools><button data-uv="copy">复制 UV1</button><button data-uv="project">投影</button><button data-uv="flipU">翻转 U</button><button data-uv="flipV">翻转 V</button></div>'+
    '<canvas width="512" height="512" tabindex="0" aria-label="网格顶点" title="拖动顶点 · 单击选面 · 双击空白加点 · Shift 选择三个顶点 · Esc 取消"></canvas>'+
    '<div class="fx-geo-tools"><button data-op="split">细分面</button><button data-op="join">三点成面</button><button data-op="remove">删点</button><button data-op="cut">删面</button></div>'+
    '<div class="property-grid">'+['x','y','u','v','u2','v2'].map(key=>'<label class="field"><span>'+key.toUpperCase()+'</span><input class="input" type="number" step="any" data-point-field="'+key+'"></label>').join('')+'</div></fieldset>';
  host.append(section);
  const canvas=section.querySelector('canvas'),ctx=canvas.getContext('2d');
  canvas.style.cssText='display:block;width:100%;max-height:340px;aspect-ratio:1;touch-action:none;background:#1c1c20';
  let mesh=structuredClone(layer.fxMesh),drag=null;
  const remembered=selection.get(api.state);
  const state=remembered?.id===layer.id?remembered:{id:layer.id,face:0,points:[0]};
  selection.set(api.state,state);
  const index=()=>state.points.at(-1)??0;
  state.view??='geo';
  const isUV=()=>state.view==='uv'||state.view==='uv2';
  const screen=p=>state.view==='uv2'?[24+(p.u2??p.u)*464,24+(p.v2??p.v)*464]:state.view==='uv'?[24+p.u*464,24+p.v*464]:[24+p.x/width*464,24+p.y/height*464];
  const locate=e=>{const r=canvas.getBoundingClientRect();return [(e.clientX-r.left)*512/r.width,(e.clientY-r.top)*512/r.height];};
  const controls=section.querySelectorAll('[data-point-field]');
  function paint(){
    const {vertices,triangles}=mesh;
    if(index()>=vertices.length)state.points=[0];
    if(state.face>=triangles.length)state.face=0;
    ctx.clearRect(0,0,512,512);
    for(const el of section.querySelectorAll('[data-view]'))el.setAttribute('aria-pressed',el.dataset.view===state.view);
    section.querySelector('[data-uv-tools]').style.display=state.view==='uv2'?'flex':'none';
    const points=vertices.map(screen);
    if(state.view==='check'){
      const grid=meshGrid(mesh);
      grid.uv=grid.uv.map(({x,y,u2,v2})=>({x:u2??x,y:v2??y}));
      const dark=[98,132,154,255],light=[244,214,177,255];
      drawFxMesh(ctx,grid,points.map(([x,y])=>({x,y})),(out,i,u,v)=>{
        out.set((Math.floor(u*8)+Math.floor(v*8))%2?dark:light,i);
      });
    }
    for(let i=0;i<triangles.length;i+=3){
      ctx.beginPath();
      for(let j=0;j<3;j++)ctx.lineTo(...points[triangles[i+j]]);
      ctx.closePath();ctx.fillStyle=i===state.face?'#ad7649':'#474341';if(state.view!=='check')ctx.fill();
      ctx.strokeStyle='#b79a7a';ctx.lineWidth=1.4;ctx.stroke();
    }
    points.forEach(([x,y],i)=>{
      ctx.beginPath();ctx.arc(x,y,state.points.includes(i)?7:4,0,Math.PI*2);
      ctx.fillStyle=state.points.includes(i)?'#ffb565':'#f2e3d0';ctx.fill();
    });
    section.querySelector('.fx-geo-tools span').textContent='点 '+(index()+1)+' / '+vertices.length+' · 面 '+(1+state.face/3)+' / '+triangles.length/3;
    for(const input of controls){
      const p=vertices[index()],key=input.dataset.pointField;
      input.value=+(p[key]??p[key[0]]).toFixed(5);
      input.closest('label').style.display=key.endsWith('2')&&state.view!=='uv2'||key.length===1&&state.view==='uv2'?'none':'';
    }
  }
  function apply(label){
    const issue=meshIssue(mesh);
    if(issue||!api.commit(label,doc=>{
      const item=doc.layers.find(l=>l.id===layer.id);
      if(!item?.fxMesh||item.locked)throw Error('网格不可编辑');
      item.fxMesh=structuredClone(mesh);
    })){
      if(issue)api.toast(issue,true);
      mesh=structuredClone(layer.fxMesh);paint();
    }
  }
  paint();
  if(locked)return;
  for(const input of controls)input.onchange=()=>{
    if(input.dataset.pointField.endsWith('2'))updateUV2(mesh);
    mesh.vertices[index()][input.dataset.pointField]=input.valueAsNumber;
    apply('修改特效网格顶点');
  };
  for(const button of section.querySelectorAll('button'))button.onclick=()=>{
    const {shape,op,view,uv}=button.dataset;
    if(view){state.view=view;paint();return;}
    if(uv){updateUV2(mesh,uv);apply('调整第二套 UV');return;}
    if(shape){mesh=radialMesh(width,height,shape==='ring');state.points=[0];state.face=0;}
    if(op==='join'){
      if(state.points.length!==3)return api.toast('按 Shift 依次点选三个顶点',true);
      state.face=mesh.triangles.length;mesh.triangles.push(...state.points);
    }
    if(op==='cut')mesh.triangles.splice(state.face,3);
    if(op==='remove'){removeVertex(mesh,index());state.points=[0];}
    if(op==='split'){state.points=[mesh.vertices.length];splitFace(mesh,state.face);}
    apply('编辑特效网格');
  };
  canvas.ondblclick=e=>{
    const [x,y]=locate(e);
    if(mesh.vertices.some(v=>{const [px,py]=screen(v);return Math.hypot(px-x,py-y)<11;}))return;
      if(e.detail===2&&!isUV()){
        const u=Math.max(0,Math.min(1,(x-24)/464)),v=Math.max(0,Math.min(1,(y-24)/464));
        state.points=[mesh.vertices.length];mesh.vertices.push({x:u*width,y:v*height,u,v,...(mesh.vertices[0].u2===undefined?{}:{u2:u,v2:v})});apply('添加网格顶点');
      }
  };
  canvas.onpointerdown=e=>{
    if(e.button||drag)return;
    e.preventDefault();canvas.focus({preventScroll:true});
    const [x,y]=locate(e),points=mesh.vertices.map(screen);
    const i=points.findIndex(p=>Math.hypot(p[0]-x,p[1]-y)<11);
    if(i<0){
      for(let j=0;j<mesh.triangles.length;j+=3){
        ctx.beginPath();for(let k=0;k<3;k++)ctx.lineTo(...points[mesh.triangles[j+k]]);
        if(ctx.isPointInPath(x,y)){state.face=j;paint();return;}
      }
      return;
    }
    state.points=e.shiftKey?[...state.points.filter(j=>j!==i),i].slice(-3):[i];paint();
    drag={id:e.pointerId,x,y,old:{...mesh.vertices[i]}};
    if(state.view==='uv2')updateUV2(mesh);canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    const [x,y]=locate(e),p=mesh.vertices[index()];
    if(isUV()){
      const suffix=state.view==='uv2'?'2':'';
      p['u'+suffix]=Math.max(0,Math.min(1,(x-24)/464));
      p['v'+suffix]=Math.max(0,Math.min(1,(y-24)/464));
    }else{
      p.x=drag.old.x+(x-drag.x)*width/464;p.y=drag.old.y+(y-drag.y)*height/464;
    }
    drag.changed=true;paint();
  };
  function finish(save){
    if(!drag)return;
    const {id,changed,old}=drag;drag=null;
    if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
    if(save&&changed)apply('拖动网格顶点');
    else{mesh=structuredClone(layer.fxMesh);paint();}
  }
  canvas.onpointerup=e=>{if(drag?.id===e.pointerId)finish(true);};
  canvas.onpointercancel=canvas.onlostpointercapture=canvas.onblur=()=>finish(false);
  canvas.onkeydown=e=>{if(e.key==='Escape'&&drag){e.stopPropagation();e.preventDefault();finish(false);}};
}

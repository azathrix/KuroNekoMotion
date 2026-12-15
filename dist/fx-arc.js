import {writeFxKey} from './fx-keys.js';
import {arcMesh,arcChannels,sampleArcLayer} from './fx-render.js';
import {addImageNode,sceneOrigin,presetRoot} from './asset-model.js';

// A single white texel is the neutral RGBA input for procedural surfaces.
const white='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAANSURBVAiZY/j///9/AAn7A/0I0egeAAAAAElFTkSuQmCC';
const limits={
  radius:['半径',4,4096],thickness:['厚度',.1,4096],angle:['开角 °',1,359],direction:['朝向 °',-360,360],
  bias:['厚度偏向',-.95,.95],segments:['细分',4,256],tail:['尾部收尖',.05,8],tip:['前端收尖',.05,8],
  cx:['中心偏移 X',-8192,8192],cy:['中心偏移 Y',-8192,8192],tile:['平铺长度',0,8192]
};
export function setArc(layer,node,values){
  const arc={...layer.fxArc,...values};
  for(const [key,[name,min,max]] of Object.entries(limits)){
    if(!Number.isFinite(arc[key])||arc[key]<min||arc[key]>max||key==='segments'&&!Number.isInteger(arc[key]))
      throw Error(name+' 需在 '+min+' 到 '+max+' 之间');
  }
  if(!/^#[\da-f]{6}$/i.test(arc.color))throw Error('请选择有效的颜色');
  Object.assign(layer,{fxArc:arc,width:arc.radius*2,height:arc.radius*2,
    x:node.x+arc.cx-arc.radius,y:node.y+arc.cy-arc.radius});
}
export function addArc(scene,options={},parent=presetRoot(scene).id,at=sceneOrigin(scene),name='月牙弧面'){
  const radius=Math.max(4,Math.min(4096,Math.round(Math.min(scene.canvas.width,scene.canvas.height)*.34)));
  const node=addImageNode(scene,parent,{name,src:white,width:1,height:1},at.x,at.y,1);
  const layer=scene.layers.at(-1);
  scene.textures[layer.texture].name='弧面 · 白色基底';
  setArc(layer,node,{radius,thickness:Math.max(1,Math.round(radius*.34)),angle:145,direction:-90,
    color:'#ffe599',cx:0,cy:0,bias:.35,tail:1.2,tip:.55,segments:64,tile:0,reverse:false,...options});
  return {layer,node};
}

export function mountArc(body,layer,node,api){
  const clip=api.animation?.(),target='layer:'+layer.id,updates=[];
  let time=api.state?.time??0;
  const recording=api.state?.autoKey&&api.state.stage!=='rig';
  const arc={...sampleArcLayer(layer,clip,time).fxArc},section=document.createElement('section');
  section.className='panel-section';section.dataset.dccKey='fxArc';
  const locked=node.locked||node.instanceOwner||layer.locked||layer.instanceOwner||!api.canEdit();
  section.innerHTML='<h3 class="section-title">月牙弧面</h3><fieldset class="property-grid" style="border:0;padding:0;margin:0;min-width:0" '+(locked?'disabled':'')+'>'+
    Object.entries(limits).map(([key,[name,min,max]])=>'<label class="field"><span>'+name+'</span><input class="input" type="number" step="'+(key==='segments'?1:'any')+'" min="'+min+'" max="'+max+'" id="arc-'+key+'" value="'+Number(arc[key])+'"></label>').join('')+
    '<label class="field"><span>底色</span><input class="input" type="color" id="arc-color"></label></fieldset>';
  body.append(section);
  const color=section.querySelector('#arc-color');color.value=arc.color;
  function change(values){
    if(locked||!section.isConnected)return;
    if(!api.commit('编辑月牙弧面',doc=>{
      const item=doc.layers.find(l=>l.id===layer.id);
      const base={};
      for(const [key,value] of Object.entries(values)){
        const field='arc.'+key;
        if(recording&&Object.hasOwn(arcChannels,field))writeFxKey(doc.animations.find(a=>a.id===clip.id),target,field,time,value);
        else base[key]=value;
      }
      if(Object.keys(base).length)setArc(item,node,base);
    }))api.refresh();
  }
  for(const key of Object.keys(limits)){
    const input=section.querySelector('#arc-'+key);
    const field='arc.'+key;
    if(Object.hasOwn(arcChannels,field)&&clip){
      const keyed=()=>clip.fxKeys?.[target]?.[field]?.some(k=>Math.abs(k.time-time)<1e-6);
      const button=document.createElement('button');
      button.type='button';button.className='btn small secondary';updates.push(()=>{
        button.textContent=keyed()?'◆':'◇';
        button.title=(keyed()?'删除':'记录')+limits[key][0]+'关键帧';
        if(document.activeElement!==input)input.value=+arc[key].toFixed(5);
      });
      updates.at(-1)();
      input.title=recording?'录制弧面关键帧':'编辑基础值 · 点击菱形记录当前帧';
      const group=document.createElement('div');group.style.cssText='display:flex;min-width:0;gap:3px';
      input.replaceWith(group);group.append(input,button);
      button.onclick=()=>api.commit(button.title,doc=>writeFxKey(doc.animations.find(a=>a.id===clip.id),target,field,time,keyed()?null:arc[key]));
    }
    input.onchange=()=>change({[key]:input.valueAsNumber});
    input.onkeydown=e=>{
      if(e.key==='Escape')input.value=arc[key];
      if(['Escape','Enter'].includes(e.key)){e.preventDefault();e.stopPropagation();input.blur();}
    };
  }
  section.insertAdjacentHTML('beforeend','<div class="property-grid"><label class="field"><span>显示</span><select class="input" id="arc-view"><option value="">最终材质</option><option value="outline">轮廓</option><option value="wire">线框</option><option value="uv">UV 棋盘格</option></select></label><label class="field" title="平铺长度 0 表示全长铺一次，镜像时纹理随形状翻转"><span>反向流动</span><input type="checkbox" id="arc-reverse"></label></div>');
  const reverse=section.querySelector('#arc-reverse'),view=section.querySelector('#arc-view');
  reverse.checked=!!arc.reverse;reverse.disabled=!!locked;
  reverse.onchange=()=>change({reverse:reverse.checked});
  view.value=api.debug?.layerId===layer.id?api.debug.mode:'';
  view.onchange=()=>api.inspect(view.value?{layerId:layer.id,mode:view.value}:null);
  const repaint=arcHandles(section,arc,change,locked);
  section.syncArc=()=>{
    if(time===api.state?.time)return;
    time=api.state.time;
    Object.assign(arc,sampleArcLayer(layer,clip,time).fxArc);
    for(const update of updates)update();
    repaint();
  };
  color.onchange=()=>change({color:color.value});
}

function arcHandles(section,arc,change,locked){
  const c=document.createElement('canvas');
  c.width=560;c.height=330;c.tabIndex=0;c.id='arc-handles';
  c.style.cssText='display:block;width:100%;background:#191a1e;touch-action:none;border-radius:4px';
  c.title='橙色调整外弧 · 蓝色调整内弧 · 十字调整锚点 · Esc 取消';
  section.querySelector('fieldset').before(c);
  let s=134/arc.radius;
  const ctx=c.getContext('2d'),origin={x:280,y:165};
  let pending=null,grips=[];
  function paint(data){
    const {points,outline}=arcMesh(data);
    const screen=({x,y})=>({x:origin.x+(x-data.radius)*s,y:origin.y+(y-data.radius)*s});
    const mid=Math.round(data.segments/2)*2;
    const line=(a,b)=>{ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();};
    ctx.clearRect(0,0,c.width,c.height);
    ctx.beginPath();
    for(const i of outline){const {x,y}=screen(points[i]);ctx.lineTo(x,y);}
    ctx.closePath();ctx.fillStyle=data.color+'80';ctx.fill();
    ctx.lineWidth=2;ctx.strokeStyle=data.color;ctx.stroke();
    grips=[{...screen(points[mid]),color:'#ffa65b'},{...screen(points[mid+1]),color:'#59cdec'},
      {x:origin.x-data.cx*s,y:origin.y-data.cy*s,color:'#fff'}];
    ctx.strokeStyle='#aaa';line(origin,grips[0]);
    grips.forEach((g,i)=>{
      ctx.beginPath();ctx.arc(g.x,g.y,10,0,Math.PI*2);ctx.fillStyle=g.color;ctx.fill();
      if(i===2){ctx.strokeStyle='#fff';line({x:g.x-18,y:g.y},{x:g.x+18,y:g.y});line({x:g.x,y:g.y-18},{x:g.x,y:g.y+18});}
    });
  }
  const repaint=()=>{if(!pending){s=134/arc.radius;paint(arc);}};
  paint(arc);
  if(locked)return repaint;
  const point=e=>{const r=c.getBoundingClientRect();return {x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height};};
  c.onpointerdown=e=>{
    if(e.button||pending)return;
    const p=point(e),index=grips.findIndex(g=>Math.hypot(p.x-g.x,p.y-g.y)<22);
    if(index<0)return;
    e.stopPropagation();e.preventDefault();c.focus({preventScroll:true});c.setPointerCapture(e.pointerId);
    pending={id:e.pointerId,index,p};
  };
  c.onpointermove=e=>{
    if(!pending||pending.id!==e.pointerId)return;
    const p=point(e),dx=p.x-origin.x,dy=p.y-origin.y;
    const dist=Math.hypot(dx,dy)/s;
    const clamp=(x,min,max)=>Math.max(min,Math.min(max,Math.round(x*10)/10));
    pending.values=pending.index===0?{radius:clamp(dist,4,4096),direction:Math.atan2(dy,dx)*180/Math.PI}:
      pending.index===1?{thickness:clamp(arc.radius-dist,.1,arc.radius*.98)}:
      {cx:clamp(arc.cx-(p.x-pending.p.x)/s,-8192,8192),cy:clamp(arc.cy-(p.y-pending.p.y)/s,-8192,8192)};
    paint({...arc,...pending.values});
  };
  function end(apply){
    if(!pending)return;
    const {id,values}=pending;pending=null;
    if(c.hasPointerCapture(id))c.releasePointerCapture(id);
    if(apply&&values)change(values);else paint(arc);
  }
  c.onpointerup=e=>{if(pending?.id===e.pointerId)end(true);};
  c.onlostpointercapture=c.onpointercancel=c.onblur=()=>end(false);
  c.onkeydown=e=>{if(e.key==='Escape'&&pending){e.preventDefault();e.stopPropagation();end(false);}};
  return repaint;
}

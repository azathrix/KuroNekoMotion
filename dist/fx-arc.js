import {addImageNode,sceneOrigin,presetRoot} from './asset-model.js';

// A single white texel is the neutral RGBA input for procedural surfaces.
const white='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAANSURBVAiZY/j///9/AAn7A/0I0egeAAAAAElFTkSuQmCC';
const limits={
  radius:['半径',4,4096],thickness:['厚度',.1,4096],angle:['开角 °',1,359],direction:['朝向 °',-360,360]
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
  const arc=layer.fxArc,section=document.createElement('section');
  section.className='panel-section';section.dataset.dccKey='fxArc';
  const locked=node.locked||node.instanceOwner||layer.locked||layer.instanceOwner||!api.canEdit();
  section.innerHTML='<h3 class="section-title">月牙弧面</h3><fieldset class="property-grid" style="border:0;padding:0;margin:0;min-width:0" '+(locked?'disabled':'')+'>'+
    Object.entries(limits).map(([key,[name,min,max]])=>'<label class="field"><span>'+name+'</span><input class="input" type="number" step="'+(key==='segments'?1:'any')+'" min="'+min+'" max="'+max+'" id="arc-'+key+'" value="'+Number(arc[key])+'"></label>').join('')+
    '<label class="field"><span>底色</span><input class="input" type="color" id="arc-color"></label></fieldset>';
  body.append(section);
  const color=section.querySelector('#arc-color');color.value=arc.color;
  function change(values){
    if(locked||!section.isConnected)return;
    if(!api.commit('编辑月牙弧面',doc=>setArc(doc.layers.find(l=>l.id===layer.id),node,values)))api.refresh();
  }
  for(const key of Object.keys(limits)){
    const input=section.querySelector('#arc-'+key);
    input.onchange=()=>change({[key]:input.valueAsNumber});
    input.onkeydown=e=>{
      if(e.key==='Escape')input.value=arc[key];
      if(['Escape','Enter'].includes(e.key)){e.preventDefault();e.stopPropagation();input.blur();}
    };
  }
  color.onchange=()=>change({color:color.value});
}

import {reprojectSkin} from './skin-weights.js';
import {getLayerAppearance, validateProject} from './engine.js';
import {icon} from './icons.js';

export const EDGE_PADDING=64;
const P=EDGE_PADDING;
const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
const make=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
// Brush previews deliberately inspect one choice inside the image's owner
// without changing that owner's selected skin or the main preset appearance.
const variantTexture=(layer,catalog,id)=>layer.textureOverrides?.[id] ||
  (layer.appearanceLinked!==false?catalog[id]?.texture:null) || layer.texture || 'normal';
function target(project,id){
  const l=project.layers?.find(x=>x.id===id);
  if(project.renderMode!=='layers'||!l)throw Error('请先选择要补绘的独立图层。');
  if(l.locked)throw Error('请先解锁图层。');
  const r=l.rect;
  if(![r.width,r.height,r.x,r.y].every(Number.isInteger))throw Error('补绘需要整数像素裁片，请先将部件导出并重新导入。');
  if((r.width+2*P)*(r.height+2*P)>16000000||Math.max(r.width,r.height)+2*P>16384)throw Error('当前裁片过大，请先拆出较小部件。');
  return l;
}
function crop(project,l,images,id){
  const t=project.textures[id],im=images instanceof Map?images.get(id):images[id],r=l.rect;
  if(!im||!t||im.complete===false)throw Error('图片尚未载入，请稍后重试。');
  const sx=(im.naturalWidth||im.width)/t.width,sy=(im.naturalHeight||im.height)/t.height;
  const c=make(r.width+2*P,r.height+2*P),g=c.getContext('2d',{willReadFrequently:true});
  g.drawImage(im,r.x*sx,r.y*sy,r.width*sx,r.height*sy,P,P,r.width,r.height);
  return g.getImageData(0,0,c.width,c.height);
}

// Exact Euclidean nearest-source indices. First scan rows, then construct the
// lower envelope of the row-distance parabolas in each column. No filled
// pixel can seed another pixel, even if the user paints over a spot twice.
export function nearestEdge({data,width:w,height:h}){
  const src=new Int32Array(w*h).fill(-1);
  let maxAlpha=0;
  for(let k=3;k<data.length;k+=4)maxAlpha=Math.max(maxAlpha,data[k]);
  if(!maxAlpha)return src;
  const threshold=Math.min(maxAlpha,128);
  for(let y=0;y<h;y++){
    const row=y*w;
    let left=-1,right=-1;
    for(let i=row;i<row+w;i++){
      if(data[i*4+3]>=threshold)left=i;
      src[i]=left;
    }
    for(let i=row+w-1;i>=row;i--){
      if(data[i*4+3]>=threshold)right=i;
      if(right>=0&&(src[i]<0||right-i<i-src[i]))src[i]=right;
    }
  }
  const seeds=new Int32Array(h),cost=new Float64Array(h),cut=new Float64Array(h);
  for(let x=0;x<w;x++){
    let n=0;
    for(let y=0;y<h;y++){
      const i=y*w+x,s=src[i];
      if(s<0)continue;
      const v=(s-i)**2+y*y;
      let start=-Infinity;
      while(n){
        start=(v-cost[n-1])/(2*(y-Math.floor(seeds[n-1]/w)));
        if(start>cut[n-1])break;
        n--;
      }
      cut[n]=n?start:-Infinity;seeds[n]=s;cost[n]=v;n++;
    }
    for(let y=0,k=0;y<h;y++){
      while(k+1<n&&cut[k+1]<y)k++;
      src[y*w+x]=seeds[k];
    }
  }
  return src;
}

export function extendEdge(image,mask,reach,nearest=nearestEdge(image)){
  const {data,width:w,height:h}=image;
  if(mask?.length!==w*h||nearest.length!==w*h||!Number.isInteger(reach)||reach<1||reach>P)throw Error('补绘范围或距离无效。');
  const out=new Uint8ClampedArray(data);
  let count=0;
  for(let i=0;i<mask.length;i++){
    const s=nearest[i],off=4*i;
    if(!mask[i]||data[off+3]||s<0)continue;
    if((s%w-i%w)**2+(Math.floor(s/w)-Math.floor(i/w))**2>reach*reach)continue;
    out[off]=data[s*4];out[off+1]=data[s*4+1];out[off+2]=data[s*4+2];out[off+3]=data[s*4+3];
    count++;
  }
  return {pixels:out,count};
}

// Each unique skin is cropped separately. Opposite margins have the same
// size to retain the old center of rotation and original pixel-to-bone scale.
export function repairEdges(project,layerId,textureImages,{mask,reach,appearance,all=true}){
  const layer=target(project,layerId),r=layer.rect,w=r.width+2*P,h=r.height+2*P;
  if(!Number.isInteger(reach)||reach<1||reach>P||mask?.length!==w*h)throw Error('无效的补绘范围。');
  const context=getLayerAppearance(project,layer),catalog=context.catalog;appearance??=context.id;
  const skins=[...new Set([...Object.keys(catalog),...Object.keys(layer.textureOverrides||{})])];
  if(!skins.length)skins.push(context.id);
  if(!skins.includes(appearance))throw Error('该外观不存在。');
  let padX=0,padY=0;
  for(let i=0;i<mask.length;i++)if(mask[i]){
    const x=i%w,y=Math.floor(i/w);
    padX=Math.max(padX,Math.min(reach,Math.max(P-x,x-(w-P-1))));
    padY=Math.max(padY,Math.min(reach,Math.max(P-y,y-(h-P-1))));
  }
  const copy=structuredClone(project),l=copy.layers.find(x=>x.id===layerId);
  const width=r.width+2*padX,height=r.height+2*padY;
  const variants=new Map();
  let total=0;
  function build(id,paint){
    const key=JSON.stringify([id,paint]);
    if(variants.has(key))return variants.get(key);
    const bitmap=crop(project,layer,textureImages,id);
    if(paint){
      const patch=extendEdge(bitmap,mask,reach);
      total+=patch.count;bitmap.data.set(patch.pixels);
    }
    const canvas=make(width,height);
    canvas.getContext('2d').putImageData(bitmap,padX-P,padY-P);
    const src=canvas.toDataURL('image/png');
    if(!src.startsWith('data:image/png'))throw Error('无法保存补绘贴图。');
    const texture='repair_'+(globalThis.crypto?.randomUUID?.()||Date.now()+'_'+Math.random().toString(36).slice(2));
    copy.textures[texture]={name:(l.name||l.id)+' · '+(paint?'补绘':'原貌')+' '+(project.textures[id].name||id),src,width,height};
    variants.set(key,texture);
    return texture;
  }
  l.texture=build(layer.texture,all);
  l.textureOverrides=Object.fromEntries(skins.map(s=>[s,build(variantTexture(layer,catalog,s),all||s===appearance)]));
  if(!total)throw Error('所选范围内没有可以补绘的透明像素。');
  l.appearanceLinked=false;
  const dx=padX*l.width/r.width,dy=padY*l.height/r.height;
  l.x-=dx;l.y-=dy;l.width+=dx*2;l.height+=dy*2;
  if(layer.skin)l.skin=reprojectSkin(layer.skin,layer,l);
  l.rect={x:0,y:0,width,height};
  const errors=validateProject(copy);if(errors.length)throw Error(errors[0]);
  return copy;
}

export function openEdgeRepair({project,layerId,textureImages,modal,closeDialog,toast,apply}){
  let layer,original,initial,context;
  const source=skin=>crop(project,layer,textureImages,variantTexture(layer,context.catalog,skin));
  try{layer=target(project,layerId);context=getLayerAppearance(project,layer);initial=context.id;original=source(initial);}
  catch(error){toast(error.message,true);return;}
  modal('关节补绘',
    '<div id="er-root"><section class="er-left">'+
    '<div class="er-toolbar"><div class="er-choices" aria-label="预览方式"><button id="er-before">原图</button><button id="er-after" aria-pressed="true">补绘后</button><button id="er-diff">标记新增</button></div>'+
    '<button class="icon-btn" id="er-undo" aria-label="撤销笔画" title="撤销笔画 · Ctrl Z">'+icon('undo',16)+'</button>'+
    '<button class="icon-btn" id="er-redo" aria-label="重做笔画" title="重做笔画 · Ctrl Shift Z">'+icon('redo',16)+'</button>'+
    '<button class="btn ghost small" id="er-clear">清空</button></div>'+
    '<div class="er-surface"><canvas id="er-view" aria-label="在所选部件的透明缺口处涂抹"></canvas></div>'+
    '<div class="er-stats"><span id="er-count" role="status"></span><output id="er-scale"></output><button class="btn secondary small" id="er-fit">适应画布</button></div></section>'+
    '<aside class="er-side"><div class="er-title"><span class="badge sage">本地处理</span><strong id="er-name"></strong></div>'+
    '<p>在接缝的透明一侧涂抹，松开后查看效果。只延展邻近纹理，已有像素保持原样。</p>'+
    '<div class="er-choices"><button id="er-paint" aria-pressed="true">'+icon('brush',15)+'画笔</button><button id="er-erase">擦除</button><button id="er-pan">'+icon('hand',15)+'平移</button></div>'+
    '<label class="er-slider" for="er-size">画笔直径<output id="er-diameter"></output></label>'+
    '<input id="er-size" type="range" min="2" max="260" step="1">'+
    '<label class="er-slider" for="er-reach">最大延展距离<output id="er-range"></output></label>'+
    '<input id="er-reach" type="range" min="1" max="64" value="12" step="1">'+
    '<label class="field"><span>预览外观</span><select id="er-skin"></select></label>'+
    '<label class="er-all"><input type="checkbox" checked id="er-all">同步补绘所有外观</label>'+
    '<p id="er-help"></p></aside></div>',
    '<span class="er-hint">滚轮缩放 · 右键拖动画布 · Shift 临时擦除</span>'+
    '<button class="btn secondary" id="er-cancel">取消</button><button class="btn primary" id="er-apply" disabled>应用补绘</button>');
  const root=document.getElementById('er-root').closest('.modal');
  root.classList.add('er-modal');
  const get=id=>root.querySelector('#er-'+id);
  const {width:w,height:h}=original,view=get('view'),g=view.getContext('2d');
  const maskCanvas=make(w,h),mg=maskCanvas.getContext('2d',{willReadFrequently:true}),result=make(w,h),rg=result.getContext('2d');
  const mask=new Uint8Array(w*h);
  const skin=get('skin'),reach=get('reach'),size=get('size'),all=get('all');
  const strokes=[],future=[];
  let drag=null,tool='paint',mode='after',cursor=null,scale=1,dx=0,dy=0,nearest=null,patch,count=0,busy=false;
  let current=initial;
  const skins=Object.entries(context.catalog);
  for(const id of Object.keys(layer.textureOverrides||{}))if(!skins.some(([key])=>key===id))skins.push([id,{name:id}]);
  if(!skins.some(([s])=>s===initial))skins.unshift([initial,{name:initial}]);
  for(const [key,appearance] of skins)skin.add(new Option(appearance.name||key,key));
  skin.value=initial;
  get('name').textContent=layer.name||layer.id;
  size.value=clamp(Math.round(Math.max(w-2*P,h-2*P)*.12),14,200);
  function select(ids,id){
    for(const key of ids)get(key).setAttribute('aria-pressed',String(key===id));
  }
  function status(){
    get('diameter').textContent=size.value+' px';get('range').textContent=reach.value+' px';
    get('help').textContent=all.checked?'每套外观从自己的纹理取色。应用后，这个部件使用独立贴图，不再跟随整张图集替换。':'只补绘当前预览外观。其他外观保留原貌，部件改用独立贴图。';
    get('undo').disabled=get('clear').disabled=!strokes.length;
    get('redo').disabled=!future.length;
    get('count').textContent=count?'本外观新增 '+count.toLocaleString()+' 像素':strokes.length?'未覆盖缺口，请靠近边缘涂抹':'在透明缺口处涂抹';
    get('apply').disabled=!count||busy;
    get('apply').textContent=busy?'正在应用…':all.checked?'应用补绘':'仅应用到'+skin.selectedOptions[0].textContent;
  }
  function draw(){
    if(!view.isConnected)return;
    const rect=view.getBoundingClientRect(),density=Math.min(2,window.devicePixelRatio||1);
    const vw=Math.max(1,Math.round(rect.width*density)),vh=Math.max(1,Math.round(rect.height*density));
    if(view.width!==vw||view.height!==vh){view.width=vw;view.height=vh;}
    g.setTransform(density,0,0,density,0,0);g.clearRect(0,0,rect.width,rect.height);
    g.save();g.translate(rect.width/2+dx,rect.height/2+dy);g.scale(scale,scale);g.translate(-w/2,-h/2);
    g.imageSmoothingEnabled=scale<3;g.drawImage(result,0,0);
    if(drag?.stroke){
      g.globalAlpha=.34;g.drawImage(maskCanvas,0,0);g.globalAlpha=1;
    }
    if(cursor&&tool!=='pan'&&!drag?.pan){
      g.beginPath();g.arc(cursor.x,cursor.y,size.valueAsNumber/2,0,2*Math.PI);
      g.lineWidth=3/scale;g.strokeStyle='#10151bba';g.stroke();
      g.lineWidth=1.3/scale;g.strokeStyle=cursor.erase?'#f99e84':'#8fefdc';g.stroke();
    }
    g.restore();get('scale').textContent=Math.round(scale*100)+'%';
  }
  function fit(){
    const rect=view.getBoundingClientRect();
    scale=Math.min(rect.width/(w-P),rect.height/(h-P),8);dx=dy=0;cursor=null;draw();
  }
  function preview(){
    const out=rg.createImageData(w,h);
    if(mode==='before'||!patch)out.data.set(original.data);
    else {
      out.data.set(patch.pixels);
      if(mode==='diff'){
        for(let i=3;i<out.data.length;i+=4)if(out.data[i]&&!original.data[i]){
          out.data[i-3]=84;out.data[i-2]=231;out.data[i-1]=201;out.data[i]=255;
        }
      }
    }
    rg.putImageData(out,0,0);status();draw();
  }
  function update(){
    if(!strokes.length){patch=null;count=0;mask.fill(0);}
    else{
      const alpha=mg.getImageData(0,0,w,h).data;
      for(let i=0;i<mask.length;i++)mask[i]=alpha[i*4+3]>=128?1:0;
      nearest??=nearestEdge(original);
      patch=extendEdge(original,mask,reach.valueAsNumber,nearest);count=patch.count;
    }
    preview();
  }
  function strokePath(s){
    if(s.clear){mg.clearRect(0,0,w,h);return;}
    mg.globalCompositeOperation=s.erase?'destination-out':'source-over';
    mg.fillStyle=mg.strokeStyle='#76ecd2';
    mg.lineWidth=s.size;mg.lineCap=mg.lineJoin='round';
    mg.beginPath();
    if(s.pts.length===1){mg.arc(s.pts[0].x,s.pts[0].y,s.size/2,0,Math.PI*2);mg.fill();}
    else {mg.moveTo(s.pts[0].x,s.pts[0].y);for(let i=1;i<s.pts.length;i++)mg.lineTo(s.pts[i].x,s.pts[i].y);mg.stroke();}
  }
  function replay(){
    mg.clearRect(0,0,w,h);
    for(const stroke of strokes)strokePath(stroke);
    update();
  }
  function history(redo){
    if(drag||busy)return;
    const a=redo?future:strokes,b=redo?strokes:future;
    if(a.length){b.push(a.pop());replay();}
  }
  get('undo').onclick=()=>history(false);get('redo').onclick=()=>history(true);
  get('clear').onclick=()=>{if(!drag){strokes.push({clear:true});future.length=0;replay();}};
  root.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&drag){e.preventDefault();e.stopPropagation();drag=null;replay();return;}
    if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){
      e.preventDefault();history(e.shiftKey||e.key.toLowerCase()==='y');
    }
  });
  for(const name of ['before','after','diff'])get(name).onclick=()=>{
    mode=name;select(['before','after','diff'],name);preview();
  };
  for(const name of ['paint','erase','pan'])get(name).onclick=()=>{
    tool=name;select(['paint','erase','pan'],name);view.style.cursor=name==='pan'?'grab':'crosshair';cursor=null;draw();
  };
  get('fit').onclick=fit;
  size.oninput=()=>{status();draw();};
  reach.oninput=status;reach.onchange=update;
  all.onchange=status;
  skin.onchange=()=>{
    try{original=source(skin.value);nearest=null;current=skin.value;update();}
    catch(error){skin.value=current;toast(error.message,true);}
  };
  function pointer(e){
    const r=view.getBoundingClientRect();
    return {x:w/2+(e.clientX-r.left-r.width/2-dx)/scale,y:h/2+(e.clientY-r.top-r.height/2-dy)/scale,erase:e.shiftKey||tool==='erase'};
  }
  view.onwheel=e=>{
    e.preventDefault();if(drag)return;
    const c=pointer(e),before=scale;
    scale=clamp(scale*Math.pow(1.18,-Math.sign(e.deltaY)),.01,32);
    dx+=(c.x-w/2)*(before-scale);dy+=(c.y-h/2)*(before-scale);cursor=c;draw();
  };
  view.oncontextmenu=e=>e.preventDefault();
  view.onpointerdown=e=>{
    if(drag||busy)return;
    view.setPointerCapture(e.pointerId);
    const pan=tool==='pan'||e.button!==0;
    drag={id:e.pointerId,pan,x:e.clientX-dx,y:e.clientY-dy};
    if(!pan){
      if(mode==='before')get('after').click();
      cursor=pointer(e);drag.stroke={pts:[cursor],size:size.valueAsNumber,erase:cursor.erase};strokePath(drag.stroke);
    }
    draw();
  };
  view.onpointermove=e=>{
    if(drag&&drag.id!==e.pointerId)return;
    cursor=pointer(e);
    if(drag?.pan){dx=e.clientX-drag.x;dy=e.clientY-drag.y;}
    else if(drag){
      const s=drag.stroke;
      strokePath({...s,pts:[s.pts.at(-1),cursor]});s.pts.push(cursor);
    }
    draw();
  };
  view.onpointerleave=()=>{cursor=null;draw();};
  view.onpointerup=view.onlostpointercapture=view.onpointercancel=e=>{
    if(drag?.id!==e.pointerId)return;
    const s=drag.stroke;drag=null;
    if(s&&e.type!=='pointercancel'){strokes.push(s);future.length=0;}
    replay();
  };
  get('cancel').onclick=()=>{
    if(strokes.length&&typeof window!=='undefined'&&window.confirm&&!window.confirm('当前有未应用的补绘草稿，确定放弃并关闭吗？'))return;
    closeDialog();
  };
  get('apply').onclick=async()=>{
    if(busy||drag||!count)return;
    busy=true;status();
    try{
      const next=repairEdges(project,layerId,textureImages,{mask,reach:reach.valueAsNumber,appearance:current,all:all.checked});
      await apply(next,'关节补绘');
    }catch(error){toast(error.message,true);}
    finally{busy=false;if(view.isConnected)status();}
  };
  const resize=new ResizeObserver(()=>{if(view.isConnected)draw();else resize.disconnect();});
  resize.observe(view);
  preview();fit();
}

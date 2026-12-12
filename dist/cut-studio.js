import {rasterLayer,splitLayerByMask} from './source-layers.js';
import {icon} from './icons.js';
import {flood,maskBounds,edge,segmentStroke,polygonMask,parsePart,partMessages} from './mask-tools.js';
import {listRigParentNodes} from './skin-tools.js';
const $=s=>document.getElementById(s), esc=s=>String(s??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const cap=(x,a,b)=>Math.min(b,Math.max(a,x));
const button=(id,ico,text,title=text)=>`<button type="button" id="${id}" class="mc-btn" aria-label="${esc(title)}" title="${esc(title)}">${ico?icon(ico,16):''}${text}</button>`;
const tools=[
  ['rect','mesh','框选','拖动框选，透明像素不会出现在预览里。'],
  ['polygon','curve','多边形','逐点点击轮廓，双击或 Enter 完成；Esc 取消当前轮廓。'],
  ['lasso','scissors','套索','按住鼠标沿部件描边，松开后自动闭合。'],
  ['wand','sparkles','点选','点击相近颜色，调容差后重新点击。透明处会截断选区。'],
  ['paint','brush','添加','拖动画笔补入选区。按住 Alt 临时擦除。'],
  ['erase','x','擦除','拖动画笔擦掉多选的部分，原始图像保持不变。'],
  ['joint','bone','关节','在图上从旋转中心拖到骨骼末端，或拖动已有端点。'],
  ['pan','hand','平移','拖动画布，滚轮缩放。任意工具下按住中键也能拖动。']
];
export function openCutStudio({project,layerId,textureImages,modal,closeDialog,toast,ai,apply}){
  const source=project.layers.find(l=>l.id===layerId);
  const raster=rasterLayer(project,layerId,textureImages);
  const {width:w,height:h,canvas:base}=raster,n=w*h;
  if(n>20000000)throw Error('精细拆层每次最多处理 2000 万像素，请先用圈选缩小范围。');
  const pixels=base.getContext('2d').getImageData(0,0,w,h).data;
  const detail=tools.map(([id,ico,label,hint])=>button('mc-'+id,ico,label,label+' · '+hint)).join('');
  const parentCandidates=listRigParentNodes(project,{ownerId:source.bone});
  const parents=parentCandidates.map(b=>`<option value="${esc(b.id)}" ${b.id===source.bone?'selected':''}>${esc(b.name)}</option>`).join('');
  modal('精细拆层',`<div class="mc-main" id="mcMain"><div class="mc-left">
  <div class="mc-toolbar">${detail}</div>
  <div class="mc-settings"><div id="mc-modes">${button('mc-replace','','替换')}${button('mc-add','','加选')}${button('mc-sub','','减选')}</div>
  <label id="mc-wand-set" hidden>容差 <input aria-label="点选容差" id="mc-tol" type="range" min="0" max="150" value="32"><output id="mc-tolv">32</output> <input id="mc-connected" type="checkbox">整块连通</label>
  <label id="mc-brush-set" hidden>直径 <input aria-label="画笔直径" id="mc-size" type="range" min="1" max="240" value="${cap(Math.round(w/32),10,90)}"><output id="mc-sizev"></output></label>
  <span id="mc-note"></span><i></i>${button('mc-undo','undo','','撤销选区修改')+button('mc-redo','redo','','重做选区修改')}</div>
  <div id="mc-board"><canvas id="mc-stage" tabindex="0" aria-label="原画选区与关节编辑画布"></canvas>
  <div class="mc-polybar" id="mc-polybar" hidden><span id="mc-polycount" role="status" aria-live="polite"></span>${button('mc-poly-back','undo','撤回一点','撤回最后一个点 · Backspace')+button('mc-poly-done','check','完成轮廓','完成多边形轮廓 · Enter')+button('mc-poly-cancel','x','','取消未完成轮廓 · Esc')}</div>
  <div class="mc-tag">${esc(source.name)} <span>${w} × ${h}</span></div><div class="mc-zoom">${button('mc-less','zoom-out','','缩小')}<span id="mc-factor"></span>${button('mc-more','zoom-in','','放大')+button('mc-fit','fit','','适应画布')}</div></div>
  <div class="mc-bottom">${button('mc-invert','','反选')+button('mc-clear','','清空')+button('mc-grow','','扩张 1 px')+button('mc-erode','','收缩 1 px')}<i></i><label><input type="checkbox" checked id="mc-overlay">显示选区</label></div></div>
  <aside class="mc-side">
  <div class="mc-sec"><div class="mc-title">部件预览 <small id="mc-area">尚未选择</small></div>
  <div class="mc-pair"><div><canvas id="mc-part" width="256" height="262"></canvas>选中部件</div><div><canvas id="mc-rest" width="256" height="262"></canvas>剩余部分</div></div>
  <label class="mc-field">部件名称<input id="mc-name" class="input" maxlength="70" placeholder="例如 头部、前发、左上臂"></label>
  <div id="mc-examples">${['头部','前发','胸腔','左上臂','左前臂','裙摆'].map(s=>`<button>${s}</button>`).join('')}</div></div>
  <div class="mc-sec"><div class="mc-title"><label><input id="mc-bone" type="checkbox" checked> 创建独立骨骼</label>${button('mc-place','bone','定位关节')}</div>
  <label class="mc-field">父骨骼<select id="mc-parent" class="input">${parents}</select></label><p id="mc-pivottext">选择部件后可直接拖出关节。</p></div>
  <div class="mc-sec"><div class="mc-title">${icon('sparkles',15)} 视觉模型辅助</div>
  <p id="mc-aiinfo">${ai.hasConnection()?'只在点击下方按钮时向已配置的模型发送当前图层的缩略图和部件名。可手工修正建议。':'可选。请先在设置中配置能看图的动作模型。手工工具均可离线使用。'}</p>
  <button id="mc-ai" class="btn secondary full" ${ai.hasConnection()?'':'disabled'}>${icon('sparkles',16)} AI 建议轮廓与关节</button></div>
  </aside></div>`,`<div id="mc-hint" role="status"></div><button class="btn ghost" id="mc-cancel">取消</button><button class="btn secondary" id="mc-next" disabled>拆出并继续</button><button class="btn primary" id="mc-apply" disabled>确认拆层</button>`);
  const root=$('mcMain'),dialog=root.closest('.modal'),stage=$('mc-stage'),board=$('mc-board'),ctx=stage.getContext('2d');
  dialog.classList.add('mc-modal');
  const overlay=document.createElement('canvas');overlay.width=w;overlay.height=h;
  const oc=overlay.getContext('2d'),tint=oc.createImageData(w,h);
  let mask=new Uint8Array(n),bounds=null,points=null,tool='rect',mode='replace',scale=1,ox=0,oy=0;
  let drag=null,polygon=null,polygonClosed=null,cursor=null,busy=false,revision=0,frame=0;
  const history=[],future=[],limit=cap(Math.floor(36000000/n),2,24);
  const coord=(e)=>{const r=stage.getBoundingClientRect();return {x:cap((e.clientX-r.left-ox)/scale,0,w),y:cap((e.clientY-r.top-oy)/scale,0,h)};};
  function fit(){scale=Math.max(.001,Math.min((board.clientWidth-48)/w,(board.clientHeight-54)/h));ox=(board.clientWidth-w*scale)/2;oy=(board.clientHeight-h*scale)/2;draw();}
  function zoom(factor,x=board.clientWidth/2,y=board.clientHeight/2){
    const prev=scale;scale=cap(scale*factor,Math.min(.08,board.clientWidth/w*.5,board.clientHeight/h*.5),Math.max(10,prev*1.001));ox=x-(x-ox)*scale/prev;oy=y-(y-oy)*scale/prev;draw();
  }
  function toolSet(name){
    if(name!==tool){if(polygon)cancelPolygon();if(drag)stage.onpointercancel();}
    tool=name;
    for(const t of tools)$('mc-'+t[0]).setAttribute('aria-pressed',String(name===t[0]));
    $('mc-wand-set').hidden=name!=='wand';$('mc-brush-set').hidden=!['paint','erase'].includes(name);
    $('mc-modes').hidden=!['rect','wand','lasso','polygon'].includes(name);
    $('mc-note').textContent=name==='wand'?'':tools.find(t=>t[0]===name)[3];
    if(name==='joint'){$('mc-bone').checked=true;$('mc-parent').disabled=false;}
    stage.style.cursor=name==='pan'?'grab':'crosshair';draw();
  }
  function modeSet(name){mode=name;for(const id of ['replace','add','sub'])$('mc-'+id).setAttribute('aria-pressed',String(id===mode));if(polygon){polygon.op=mode;polygonUI();}}
  function message(text,error=false){$('mc-hint').textContent=text;$('mc-hint').classList.toggle('warn',error);}
  function line(p,q,color){ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();}
  function circle(p,r,color){ctx.beginPath();ctx.arc(p.x,p.y,r/scale,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#192329';ctx.stroke();}
  function draw(){
    if(!root.isConnected)return;
    const dpr=Math.min(devicePixelRatio||1,2),cw=board.clientWidth,ch=board.clientHeight;
    if(!cw||!ch)return;
    if(stage.width!==Math.round(cw*dpr)||stage.height!==Math.round(ch*dpr)){stage.width=Math.round(cw*dpr);stage.height=Math.round(ch*dpr);}
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,cw,ch);
    ctx.translate(ox,oy);ctx.scale(scale,scale);ctx.imageSmoothingEnabled=scale<2;ctx.lineWidth=1/scale;
    ctx.strokeStyle='#737a854f';ctx.strokeRect(0,0,w,h);ctx.drawImage(base,0,0);
    if($('mc-overlay').checked)ctx.drawImage(overlay,0,0);
    if(drag&&['lasso','rect'].includes(drag.t)){
      ctx.setLineDash([5/scale,3/scale]);ctx.strokeStyle='#ffe2bf';ctx.fillStyle='#ffa77326';ctx.beginPath();
      if(drag.t==='rect')ctx.rect(drag.a.x,drag.a.y,drag.b.x-drag.a.x,drag.b.y-drag.a.y);
      else {for(const p of drag.path)ctx.lineTo(p.x,p.y);ctx.closePath();}
      ctx.fill();ctx.stroke();ctx.setLineDash([]);
    }
    if(polygon){
      const path=polygon.path,first=path[0],last=path.at(-1),hover=cursor||last;
      ctx.lineWidth=1.5/scale;ctx.strokeStyle='#ffe2bf';ctx.fillStyle='#ffa77320';ctx.beginPath();ctx.moveTo(first.x,first.y);
      for(const p of path.slice(1))ctx.lineTo(p.x,p.y);
      ctx.stroke();ctx.lineTo(hover.x,hover.y);ctx.closePath();ctx.fill();
      ctx.setLineDash([5/scale,3/scale]);ctx.beginPath();ctx.moveTo(last.x,last.y);ctx.lineTo(hover.x,hover.y);ctx.lineTo(first.x,first.y);ctx.stroke();ctx.setLineDash([]);
      for(const p of path)circle(p,3,'#ffe2bf');
      circle(first,5,path.length>=3?'#8cebd6':'#ffc18f');
      if(path.length>=3&&Math.hypot(hover.x-first.x,hover.y-first.y)*scale<=9){ctx.beginPath();ctx.arc(first.x,first.y,9/scale,0,Math.PI*2);ctx.strokeStyle='#8cebd6';ctx.stroke();}
    }
    if(points&&$('mc-bone').checked){
      ctx.lineWidth=4/scale;line(points.pivot,points.tip,'#1b171dba');ctx.lineWidth=2/scale;line(points.pivot,points.tip,'#ffd5a3');
      circle(points.pivot,7,'#ffac81');circle(points.tip,5,'#ffeacf');
    }
    if(cursor&&['paint','erase'].includes(tool)){
      ctx.beginPath();ctx.arc(cursor.x,cursor.y,+$('mc-size').value/2,0,Math.PI*2);ctx.lineWidth=3/scale;ctx.strokeStyle='#17181bb0';ctx.stroke();ctx.lineWidth=1/scale;ctx.strokeStyle=tool==='paint'?'#9aefde':'#ffac8a';ctx.stroke();
    }
    $('mc-factor').textContent=Math.round(scale*100)+'%';
  }
  function preview(id,part){
    const cv=$(id),g=cv.getContext('2d');
    g.clearRect(0,0,cv.width,cv.height);
    const b=part?bounds:{x:0,y:0,width:w,height:h};if(!b)return;
    const s=Math.min((cv.width-16)/b.width,(cv.height-16)/b.height),args=[b.x,b.y,b.width,b.height,(cv.width-s*b.width)/2,(cv.height-s*b.height)/2,b.width*s,b.height*s];
    g.drawImage(base,...args);g.globalCompositeOperation=part?'destination-in':'destination-out';g.drawImage(overlay,...args);g.globalCompositeOperation='source-over';
  }
  function paintOverlay(final=false){
    const d=tint.data;
    for(let i=0,j=0;i<n;i++,j+=4){
      if(!mask[i]||(!final&&!pixels[j+3])){d[j+3]=0;continue;}
      const rim=(!mask[i+1]||!mask[i-1]||!mask[i-w]||!mask[i+w]||!pixels[j-1]||!pixels[j+7]||!pixels[j+3-w*4]||!pixels[j+3+w*4]);
      d[j]=rim?176:66;d[j+1]=rim?255:213;d[j+2]=rim?238:188;d[j+3]=final?255:rim?249:102;
    }
    oc.putImageData(tint,0,0);
  }
  function sync(){
    revision++;bounds=maskBounds(mask,w,pixels);
    paintOverlay(true);preview('mc-part',true);preview('mc-rest',false);paintOverlay();
    $('mc-area').textContent=bounds?bounds.width+' × '+bounds.height+' px':'尚未选择';
    $('mc-pivottext').textContent=points?'旋转中心 '+Math.round(points.pivot.x+raster.x)+'，'+Math.round(points.pivot.y+raster.y)+'　末端 '+Math.round(points.tip.x+raster.x)+'，'+Math.round(points.tip.y+raster.y):'默认从选区顶部中心向下。点「定位关节」可自行拖出方向。';
    message(bounds?bounds.count.toLocaleString()+' 个有效像素 · 原图将隐藏保留':'先框选一个部件，再用画笔添加或擦除。');polygonUI();draw();
  }
  const snapshot=()=>({mask:mask.slice(),points:structuredClone(points)});
  function checkpoint(){history.push(snapshot());if(history.length>limit)history.shift();future.length=0;}
  function rewind(from,to){if(busy||drag)return;if(polygon){if(from===history)backPolygon();return;}if(!from.length)return;to.push(snapshot());({mask,points}=from.pop());sync();}
  function combine(next,op){
    if(op==='replace'){mask=next;points=null;return;}
    for(let i=0;i<n;i++)if(next[i])mask[i]=op==='add'?1:0;
  }
  function brush(a,b){segmentStroke(mask,w,h,a,b,+$('mc-size').value/2,drag.t==='paint'?1:0);}
  function polygonUI(){
    const count=polygon?.path.length||0;
    $('mc-polybar').hidden=!count;$('mc-polycount').textContent=count+' 点 · '+({replace:'替换',add:'加选',sub:'减选'}[polygon?.op]||'');
    $('mc-poly-done').disabled=count<3;$('mc-poly-back').disabled=!count;
    $('mc-undo').disabled=!count&&!history.length;$('mc-redo').disabled=!!count||!future.length;
    $('mc-next').disabled=$('mc-apply').disabled=!bounds||busy||!!count;
    if(count)message(count+' 个轮廓点 · 双击、Enter 或点击起点完成 · Backspace 撤回一点 · Esc 取消');
  }
  function cancelPolygon(notify=true){
    if(!polygon)return;polygon=null;revision++;polygonUI();draw();
    if(notify)message('已取消未完成轮廓，原有选区保持不变。');
  }
  function backPolygon(){
    if(!polygon||busy)return;polygon.path.pop();revision++;
    if(!polygon.path.length){cancelPolygon();return;}polygonUI();draw();
  }
  function finishPolygon(){
    if(!polygon||busy||drag)return;
    if(polygon.path.length<3){message('至少放置 3 个轮廓点后再完成。',true);return;}
    const next=polygonMask(polygon.path,w,h);
    if(!next.includes(1)){message('轮廓没有围出面积，请再添加一个不在同一直线上的点。',true);return;}
    checkpoint();combine(next,polygon.op);polygon=null;sync();
    message(bounds?'轮廓已完成 · '+bounds.count.toLocaleString()+' 个有效像素，可继续加选或减选。':'轮廓已完成，但没有覆盖可见像素。请重新选择部件。',!bounds);
  }
  stage.onpointerdown=e=>{
    if(busy||drag||e.button===2)return;
    e.preventDefault();stage.focus({preventScroll:true});
    const p=coord(e),t=e.button===1?'pan':tool;
    if(t==='polygon'){
      cursor=p;
      if(!polygon&&polygonClosed&&e.timeStamp-polygonClosed.time<400&&Math.hypot(e.clientX-polygonClosed.x,e.clientY-polygonClosed.y)<=9)return;
      if(polygon?.path.length>=3&&Math.hypot(p.x-polygon.path[0].x,p.y-polygon.path[0].y)*scale<=9){finishPolygon();if(!polygon)polygonClosed={time:e.timeStamp,x:e.clientX,y:e.clientY};return;}
      if(!polygon)polygon={path:[],op:e.altKey?'sub':e.shiftKey?'add':mode};
      const last=polygon.path.at(-1);
      if(!last||Math.hypot(p.x-last.x,p.y-last.y)*scale>1){polygon.path.push(p);revision++;}
      polygonUI();draw();return;
    }
    stage.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,t,a:p,b:p,path:[p],px:e.clientX,py:e.clientY,ox,oy,op:e.altKey?'sub':e.shiftKey?'add':mode};
    if(t==='pan')return;
    checkpoint();
    if(t==='paint'||t==='erase'){if(e.altKey)drag.t='erase';brush(p,p);paintOverlay();}
    if(t==='joint'){
      const near=a=>Math.hypot(a.x-p.x,a.y-p.y)*scale<=14;
      if(points&&near(points.pivot))drag.anchor='pivot';
      else if(points&&near(points.tip))drag.anchor='tip';
      else {points={pivot:p,tip:p};drag.anchor='tip';}
    }
    draw();
  };
  stage.onpointermove=e=>{
    if(busy)return;
    const p=coord(e);cursor=p;
    if(drag&&drag.id===e.pointerId){
      if(drag.t==='pan'){ox=drag.ox+e.clientX-drag.px;oy=drag.oy+e.clientY-drag.py;}
      if(drag.t==='joint')points[drag.anchor]=p;
      if(drag.t==='paint'||drag.t==='erase')brush(drag.b,p);
      if(drag.t==='lasso')drag.path.push(p);
      drag.b=p;
    }
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(drag&&['paint','erase'].includes(drag.t))paintOverlay();draw();});
  };
  stage.onpointerleave=()=>{cursor=null;draw();};
  stage.ondblclick=e=>{if(tool==='polygon'&&polygon){e.preventDefault();e.stopPropagation();finishPolygon();}};
  stage.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const {a,t,path,op}=drag,b=coord(e);
    if(t==='rect')combine(polygonMask([a,{x:b.x,y:a.y},b,{x:a.x,y:b.y}],w,h),op);
    if(t==='lasso')combine(polygonMask([...path,b],w,h),op);
    if(t==='wand'){
      const next=flood(pixels,w,h,a.x,a.y,+$('mc-tol').value,$('mc-connected').checked);
      if(!next.includes(1)){history.pop();drag=null;message('这里是透明像素，请点击部件内部。',true);return;}
      combine(next,op);
    }
    if(t==='paint'||t==='erase')brush(drag.b,b);
    if(t==='joint'){points[drag.anchor]=b;if(Math.hypot(points.pivot.x-points.tip.x,points.pivot.y-points.tip.y)<1)points=null;}
    drag=null;if(t!=='pan')sync();
  };
  stage.onpointercancel=()=>{if(!drag)return;if(drag.t!=='pan')({mask,points}=history.pop());drag=null;sync();};
  stage.onlostpointercapture=()=>{if(drag)stage.onpointercancel();};
  stage.onwheel=e=>{e.preventDefault();if(!drag)zoom(e.deltaY>0?.84:1/.84,e.offsetX,e.offsetY);};
  $('mc-fit').onclick=fit;$('mc-less').onclick=()=>zoom(.8);$('mc-more').onclick=()=>zoom(1.25);
  $('mc-poly-back').onclick=backPolygon;$('mc-poly-done').onclick=finishPolygon;$('mc-poly-cancel').onclick=()=>cancelPolygon();
  for(const [id] of tools)$('mc-'+id).onclick=()=>toolSet(id);
  for(const id of ['add','sub','replace'])$('mc-'+id).onclick=()=>modeSet(id);
  $('mc-place').onclick=()=>toolSet('joint');
  $('mc-bone').onchange=e=>{$('mc-parent').disabled=!e.target.checked;if(!e.target.checked&&tool==='joint')toolSet('rect');draw();};
  $('mc-overlay').onchange=draw;
  for(const id of ['size','tol']){const range=$('mc-'+id);range.oninput=()=>{$('mc-'+id+'v').textContent=range.value;draw();};range.oninput();}
  $('mc-connected').onchange=e=>{$('mc-tol').disabled=e.target.checked;};
  $('mc-examples').onclick=e=>{if(e.target.tagName==='BUTTON')$('mc-name').value=e.target.textContent;};
  $('mc-undo').onclick=()=>rewind(history,future);$('mc-redo').onclick=()=>rewind(future,history);
  for(const name of ['invert','clear','grow','erode'])$('mc-'+name).onclick=()=>{
    if(busy||drag)return;if(polygon)cancelPolygon(false);checkpoint();
    if(name==='clear'){mask.fill(0);points=null;}
    else if(name==='invert'){for(let i=0;i<n;i++)mask[i]=1-mask[i];points=null;}
    else mask=edge(mask,w,h,name==='grow');sync();
  };
  dialog.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&drag){e.preventDefault();e.stopPropagation();stage.onpointercancel();return;}
    if(e.key==='Escape'&&polygon){e.preventDefault();e.stopPropagation();cancelPolygon();return;}
    if(/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;
    const key=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;
    if(polygon&&!mod&&['enter','backspace'].includes(key)){
      e.preventDefault();e.stopPropagation();if(key==='enter')finishPolygon();else backPolygon();
    }else if(mod&&['z','y'].includes(key)){
      e.preventDefault();if(key==='y'||e.shiftKey)rewind(future,history);else rewind(history,future);
    }else if(!mod&&['b','e','g','v','p','l','h','j'].includes(key)){
      toolSet(({b:'paint',e:'erase',g:'wand',v:'rect',p:'polygon',l:'lasso',h:'pan',j:'joint'})[key]);
    }
  });
  const aiBtn=$('mc-ai');
  aiBtn.onclick=async()=>{
    if(polygon){message('请先完成或取消正在绘制的轮廓。',true);return;}
    const name=$('mc-name').value.trim();
    if(!name){message('先填入要拆出的部件名称。',true);$('mc-name').focus();return;}
    const initial=revision;
    aiBtn.disabled=true;aiBtn.textContent='正在定位部件…';
    try{
      const cv=document.createElement('canvas'),s=Math.min(1,1280/Math.max(w,h));cv.width=Math.max(1,Math.round(w*s));cv.height=Math.max(1,Math.round(h*s));
      cv.getContext('2d').drawImage(base,0,0,cv.width,cv.height);
      const result=await ai.locatePart(partMessages(name,cv.toDataURL('image/png')));
      if(!root.isConnected)return;
      if(drag||polygon||busy||revision!==initial||name!==$('mc-name').value.trim())throw Error('已保留新的手工修改，过期建议未应用。');
      const next=parsePart(result,w,h);
      if(!maskBounds(next.mask,w,pixels))throw Error('轮廓没有覆盖可见部件。请手动框选。');
      checkpoint();mask=next.mask;points=next.pivot&&next.tip?{pivot:next.pivot,tip:next.tip}:null;
      sync();message('已显示模型建议。请检查选区、旋转中心和末端，确认后才会拆层。');
    }catch(e){if(root.isConnected)message(e.message,true);}
    finally{aiBtn.disabled=false;aiBtn.textContent='AI 建议轮廓与关节';}
  };
  async function save(again){
    if(busy||!bounds||drag||polygon)return;
    const name=$('mc-name').value.trim()||'部件 '+project.bones.length;
    busy=true;root.inert=true;$('mc-next').disabled=$('mc-apply').disabled=true;
    message('正在保存图层与外观…');
    const world=p=>({x:raster.x+p.x,y:raster.y+p.y});
    try{
      const result=await splitLayerByMask(project,layerId,{x:raster.x,y:raster.y,width:w,height:h,data:mask},textureImages,
        {name,newBone:$('mc-bone').checked,parentId:$('mc-parent').value,...(points?{pivot:world(points.pivot),tip:world(points.tip)}:{})});
      if(root.isConnected)await apply(result,again,root);
    }catch(e){if(root.isConnected){busy=false;root.inert=false;sync();message(e.message,true);}}
  }
  $('mc-apply').onclick=()=>save(false);$('mc-next').onclick=()=>save(true);
  $('mc-cancel').onclick=closeDialog;
  // Do not lose an intricate selection on a stray click outside the editor.
  dialog.parentElement.addEventListener('pointerdown',e=>{if(e.target===dialog.parentElement)e.stopImmediatePropagation();},true);
  let oldWidth=board.clientWidth,oldHeight=board.clientHeight;
  const sizeObserver=new ResizeObserver(()=>{
    const dw=board.clientWidth-oldWidth,dh=board.clientHeight-oldHeight;
    if(Math.abs(dw)>120||Math.abs(dh)>120)fit();
    else {ox+=dw/2;oy+=dh/2;draw();}
    oldWidth=board.clientWidth;oldHeight=board.clientHeight;
  });
  sizeObserver.observe(board);
  const cleanup=new MutationObserver(()=>{if(!root.isConnected){sizeObserver.disconnect();cleanup.disconnect();if(frame)cancelAnimationFrame(frame);}});
  cleanup.observe($('dialogRoot'),{childList:true});
  toolSet('rect');modeSet('replace');sync();fit();
}

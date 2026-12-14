import {renderCharacter,samplePose,getLayerTextureId,getLayerVertices,getLayerTriangles,collectBounds} from './engine.js';
import {makeSkin,resizeSkin,gradientSkin,paintSkin} from './skin-weights.js';
import {softParts,initialSkin,skinPreset,scanFolds,setInfluence,listSkinInfluenceNodes} from './skin-tools.js';
import {icon} from './icons.js';
import {getSceneBindPose} from './scene-model.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
const option=(v,t)=>`<option value="${esc(v)}">${esc(t)}</option>`;
const byId=id=>document.getElementById('sk-'+id);
const btn=(id,label,ic='')=>`<button type="button" id="sk-${id}" class="btn secondary small">${ic?icon(ic,15):''}${label}</button>`;
const slider=(id,min,max,val,label)=>`<input aria-label="${label}" type="range" min="${min}" max="${max}" value="${val}" id="sk-${id}">`;
const combo=(id,label,options)=>`<select aria-label="${label}" class="input" id="sk-${id}">${options}</select>`;
const tint=w=>w<.5?blend([93,152,255],[87,223,200],w*2):blend([87,223,200],[255,164,99],w*2-1);
function blend(a,b,t){return 'rgb('+a.map((n,i)=>Math.round(n+(b[i]-n)*t)).join(',')+')';}
function surface(canvas){
  const {width:w,height:h}=canvas.getBoundingClientRect(),d=Math.min(devicePixelRatio||1,2),ctx=canvas.getContext('2d');
  const W=Math.max(1,Math.round(w*d)),H=Math.max(1,Math.round(h*d));
  if(canvas.width!==W||canvas.height!==H){canvas.width=W;canvas.height=H;}
  ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);
  return {ctx,w,h};
}
export function openSkinStudio({project,textureImages,layerId,animationId,time,modal,closeDialog,commit,onReady,toast}){
  const candidates=softParts(project),layers=project.layers.filter(l=>!l.surface&&l.visible!==false&&!l.locked);
  if(!layers.length&&project.layers.some(l=>l.surface))throw Error('导入的三角网格保留原始权重，暂不支持矩形网格画笔。');
  if(!layers.length)throw Error('需要至少一个可见且未锁定的图层。');
  const first=layers.find(l=>l.id===layerId)||candidates[0]||layers.find(l=>l.skin)||layers[0];
  let influenceNodes=listSkinInfluenceNodes(project,first);
  if(influenceNodes.length<2)throw Error('请先添加 Bone2D 骨骼建立第二个控制节点；图片与粒子节点不能作为蒙皮骨骼控制器。');
  const bones=influenceNodes.map(b=>option(b.id,b.name||b.id)).join('');
  modal('柔性蒙皮',`<div class="sk-bar">
      <div class="sk-group">${icon('layers',16)}${combo('layers','编辑图层','')}${btn('batch','自动蒙皮','mesh')}</div>
      <div class="sk-group">${btn('undo','撤销','undo')}${btn('redo','重做','redo')}</div>
      <span class="sk-spacer"></span><span class="sk-note">预览外观</span>${combo('appearance','预览外观',Object.entries(project.appearances).map(([id,s])=>option(id,s.name||id)).join(''))}
    </div>
    <div class="sk-layout">
      <section class="sk-zone">
        <div class="sk-title"><strong>权重画布</strong><span id="sk-count"></span><span class="sk-spacer"></span>${btn('fit','适应','fit')}</div>
        <div class="sk-view"><canvas id="sk-map" aria-label="可绘制的部件权重图"></canvas>
          <div class="sk-badge" id="sk-weight"></div>
          <div id="sk-exact" hidden><span id="sk-vertex"></span><input id="sk-amount" aria-label="顶点权重百分比" class="input" type="number" min="0" max="100" step="0.1">%<button id="sk-enter" class="btn small secondary">设定</button><button id="sk-clear" class="icon-btn" aria-label="取消点选">×</button></div><div class="sk-legend"><span>0%</span><i></i><span>100%</span></div></div>
        <div class="sk-bottom"><span class="sk-note">Alt 点选顶点 · 滚轮缩放 · 右键平移</span><span class="sk-spacer"></span><span id="sk-scale"></span></div>
      </section>
      <section class="sk-zone">
        <div class="sk-title"><strong>变形预览</strong><span class="sk-spacer"></span>${btn('solo','单层')}${btn('wire','网格')}${btn('rigid','对比刚性')}</div>
        <div class="sk-view sk-scene"><canvas id="sk-result" aria-label="应用网格后的动作预览"></canvas><div id="sk-label" class="sk-badge"></div><span id="sk-warning" hidden></span></div>
        <div class="sk-bottom">${combo('clip','试摆或试播',option('','关节试摆')+project.animations.map(a=>option(a.id,a.name)).join(''))}<button id="sk-play" class="icon-btn" aria-label="试播"></button>${slider('seek',-45,45,18,'试摆角度或动画进度')}<output id="sk-value"></output></div>
      </section>
      <aside class="sk-rail">
        <section>
          <h3>权重画笔</h3>
          ${combo('bone','绘制骨骼',bones)}
          <div class="sk-mode">${btn('add','增强','brush')}${btn('erase','减弱')}${btn('smooth','平滑')}</div>
          <label>半径 ${slider('radius',3,60,21,'笔刷半径')}<output id="sk-size"></output></label>
          <label>力度 ${slider('power',1,100,35,'笔刷力度')}<output id="sk-powerText"></output></label>
        </section>
        <section>
          <h3>渐变绑定</h3>
          <label>固定端 ${combo('anchor','固定端骨骼',bones)}</label>
          <label>摆动端 <span id="sk-moving"></span></label>
          <label>方向 ${combo('axis','渐变方向',option('down','从上到下')+option('up','从下到上')+option('right','从左到右')+option('left','从右到左'))}</label>
          <label>起点 ${slider('start',0,95,16,'过渡起点')}<output id="sk-a"></output></label>
          <label>终点 ${slider('end',5,100,88,'过渡终点')}<output id="sk-b"></output></label>
          ${btn('applyGrad','重建渐变权重','mesh')}
        </section>
        <section><h3>网格密度</h3>
          <label>列数 ${slider('cols',2,16,6,'网格列数')}<output id="sk-nx"></output></label>
          <label>行数 ${slider('rows',2,16,8,'网格行数')}<output id="sk-ny"></output></label>
          ${btn('remove','恢复单骨骼绑定')}
        </section>
      </aside>
    </div>`,`<span id="sk-status" role="status"></span><button class="btn secondary" id="sk-scan" title="检查全部动作在 60 Hz 采样时是否出现翻折">检查翻折</button><button class="btn secondary" id="sk-jump" hidden>定位翻折</button><button class="btn ghost" id="sk-cancel">取消</button><button class="btn primary" id="sk-save">应用到工程</button>`);
  const $=byId,canvas=$('map'),scene=$('result'),root=scene.closest('.modal');
  root.classList.add('sk-modal');
  const draft=new Map(),undo=[],redo=[];
  let picked=-1,scan,scanResult,jumpIndex=0;
  let active,skin,mode='add',view,zoom=1,panX=0,panY=0,stroke,cursor,wire=false,rigid=false,solo=false;
  let angle=18,progress=time||0,playing=false,last=0,request=0,pan,appearance=project.appearance||'normal',frameRequest=0;
  const current=l=>draft.has(l.id)?draft.get(l.id):l.skin||null;
  const brushSize=()=>Math.max(1,Math.min(active.width,active.height)*Number($('radius').value)/100);
  const updateOptions=()=>{
    $('layers').innerHTML=layers.map(l=>option(l.id,(draft.has(l.id)?'• ':'')+l.name+(current(l)?'　· 网格':''))).join('');
    $('layers').value=active.id;
    const pending=candidates.filter(l=>!current(l));
    $('batch').disabled=!pending.length;
    $('batch').innerHTML=icon('mesh',15)+(pending.length?'自动蒙皮 '+pending.length+' 层':'自动蒙皮');
    $('batch').title=pending.length?'为以下图层创建渐变权重，保留已有网格。'+pending.map(l=>l.name).join('、'):'没有待绑定的发丝或衣摆图层';
    $('undo').disabled=!undo.length;$('redo').disabled=!redo.length;
    $('remove').disabled=!current(active);$('save').disabled=!draft.size;
    $('status').textContent=draft.size?`${draft.size} 个图层待应用 · 所有动作与外观共用权重`:
      (!skin?'当前为单骨骼绑定，可先重建渐变权重。':'调整画笔或试播动作，应用后可在主编辑器撤销。');
  };
  function setCurrent(l,s){
    if(JSON.stringify(l.skin||null)===JSON.stringify(s))draft.delete(l.id);
    else draft.set(l.id,s);
  }
  function resetScan(){
    scan?.abort();scan=null;scanResult=null;jumpIndex=0;
    $('scan').textContent='检查翻折';$('jump').hidden=true;
  }
  function applyChanges(changes,selected=active,prev=null){
    resetScan();
    const entries=changes.map(([l,s])=>({l,from:prev&&l===active?prev.value:current(l),to:s})).filter(e=>JSON.stringify(e.from)!==JSON.stringify(e.to));
    if(entries.length){
      undo.push({entries,selected});if(undo.length>60)undo.shift();redo.length=0;
      for(const e of entries)setCurrent(e.l,e.to);
    }
    activate(selected);
  }
  function history(back){
    if(stroke)return;
    resetScan();const op=(back?undo:redo).pop();if(!op)return;
    (back?redo:undo).push(op);
    for(const e of op.entries)setCurrent(e.l,back?e.from:e.to);
    activate(op.selected);
  }
  function activate(l){
    picked=-1;$('exact').hidden=true;
    if(active!==l){
      const cfg=skinPreset(project,l);active=l;
      influenceNodes=listSkinInfluenceNodes(project,{...l,skin:current(l)||l.skin});
      const opts=influenceNodes.map(b=>option(b.id,b.name||b.id)).join('');
      $('bone').innerHTML=opts;$('anchor').innerHTML=opts;
      $('bone').value=influenceNodes.some(b=>b.id===l.bone)?l.bone:(influenceNodes[0]?.id||'');
      $('anchor').value=cfg.anchor&&influenceNodes.some(b=>b.id===cfg.anchor)?cfg.anchor:(influenceNodes.find(node=>node.id!==l.bone)?.id||$('bone').value);
      $('axis').value=cfg.axis;
      for(const o of $('anchor').options)o.disabled=o.value===l.bone;
      $('moving').textContent=project.bones.find(b=>b.id===l.bone)?.name||l.bone;
      $('start').value=cfg.start*100;$('end').value=cfg.end*100;
      zoom=1;panX=panY=0;cursor=null;
    }
    skin=current(l);
    const size=skin||skinPreset(project,l);
    $('cols').value=size.cols;$('rows').value=size.rows;
    updateControls();updateOptions();drawMap();drawResult();
  }
  function updateControls(){
    $('size').textContent=Math.round(brushSize())+' px';$('powerText').textContent=$('power').value+'%';
    $('a').textContent=$('start').value+'%';$('b').textContent=$('end').value+'%';
    $('nx').textContent=$('cols').value;$('ny').textContent=$('rows').value;
    $('count').textContent=skin?skin.weights.length+' 顶点':'刚性';
    for(const m of ['add','erase','smooth'])$(''+m).setAttribute('aria-pressed',m===mode);
    for(const [m,b] of Object.entries({wire,rigid,solo}))$(m).setAttribute('aria-pressed',b);
    $('play').innerHTML=icon(playing?'pause':'play',15);
    $('play').setAttribute('aria-label',playing?'暂停试播':'试播');
  }
  function drawMap(){
    const {ctx:g,w,h}=surface(canvas);
    if(!active||w<1||h<1)return;
    const scale=Math.max(.001,Math.min((w-58)/active.width,(h-90)/active.height))*zoom;
    const W=active.width*scale,H=active.height*scale,x=(w-W)/2+panX,y=(h-H)/2+panY;
    view={x,y,W,H,scale};
    const id=getLayerTextureId(project,active,appearance),img=textureImages[id],t=project.textures[id],r=active.rect;
    if(img){
      const sx=(img.naturalWidth||img.width)/t.width,sy=(img.naturalHeight||img.height)/t.height;
      g.drawImage(img,r.x*sx,r.y*sy,r.width*sx,r.height*sy,x,y,W,H);
    }
    const grid=skin||makeSkin(active,Number($('cols').value),Number($('rows').value));
    const {cols,rows}=grid,weights=grid.weights.map(a=>a.find(v=>v.bone===$('bone').value)?.weight||0);
    const pts=weights.map((v,i)=>({x:x+i%(cols+1)*W/cols,y:y+Math.floor(i/(cols+1))*H/rows}));
    g.lineWidth=.7;g.strokeStyle='#e8f6ff45';g.beginPath();
    for(const [ia,ib,ic] of getLayerTriangles(grid)){
      const a=pts[ia],b=pts[ib],c=pts[ic];
      g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.lineTo(c.x,c.y);g.closePath();
    }
    g.stroke();
    for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
      const i=row*(cols+1)+col,pt=pts[i],fill=g.createLinearGradient(pt.x,pt.y,pt.x,pt.y+H/rows);
      fill.addColorStop(0,tint((weights[i]+weights[i+1])/2));fill.addColorStop(1,tint((weights[i+cols+1]+weights[i+cols+2])/2));
      g.globalAlpha=.18;g.fillStyle=fill;g.fillRect(pt.x,pt.y,W/cols,H/rows);g.globalAlpha=1;
    }
    const near=cursor?clamp(Math.round(cursor.v*rows),0,rows)*(cols+1)+clamp(Math.round(cursor.u*cols),0,cols):-1;
    pts.forEach((pt,i)=>{
      g.fillStyle=tint(weights[i]);g.strokeStyle='#151d26';g.lineWidth=1;
      g.beginPath();g.arc(pt.x,pt.y,i===picked?7:i===near?5:Math.max(1.4,Math.min(3.1,W/cols*.19,H/rows*.19)),0,Math.PI*2);g.fill();g.stroke();
      if(i===picked){g.strokeStyle='#fff';g.lineWidth=1.9;g.stroke();}
    });
    if(cursor){
      g.lineWidth=1.2;g.strokeStyle='#fff';g.beginPath();g.arc(x+cursor.u*W,y+cursor.v*H,brushSize()*scale,0,2*Math.PI);g.stroke();
    }
    $('weight').textContent=$('bone').selectedOptions[0].textContent+(near>=0?'　'+Math.round(weights[near]*100)+'%':'');
    $('scale').textContent=Math.round(zoom*100)+'%';
  }

  function pick(i){
    picked=i;$('exact').hidden=i<0;
    if(i>=0){
      const grid=skin||makeSkin(active,Number($('cols').value),Number($('rows').value));
      $('vertex').textContent='顶点 '+(i+1);
      $('amount').value=Math.round((grid.weights[i].find(w=>w.bone===$('bone').value)?.weight||0)*1000)/10;
    }
    drawMap();
  }
  $('enter').onclick=()=>{
    if(picked<0)return;
    const amount=$('amount').valueAsNumber;
    if(!Number.isFinite(amount)||amount<0||amount>100){$('status').textContent='请输入 0 到 100 之间的百分比。';return;}
    const grid=skin||makeSkin(active,+$('cols').value,+$('rows').value),bone=$('bone').value;
    rigid=false;applyChanges([[active,setInfluence(grid,picked,bone,amount/100,bone===active.bone?$('anchor').value:active.bone)]]);
  };
  $('amount').onkeydown=e=>{if(e.key==='Enter')$('enter').click();};
  $('clear').onclick=()=>pick(-1);
  const clip=()=>project.animations.find(a=>a.id===$('clip').value);
  const rest=getSceneBindPose(project);
  const testPose=rotation=>({...rest,[active.bone]:{...rest[active.bone],rotation}});
  let sceneBox=null,sceneKey='';
  function drawResult(){
    const {ctx:g,w,h}=surface(scene);
    if(!active||w<1||h<1)return;
    const a=clip(),pose=a?samplePose(project,a.id,progress):testPose(angle);
    const display={...project,appearance,layers:(solo?[active]:project.layers).map(l=>{
      const next={...l},s=active===l?(rigid?null:skin):current(l);
      if(s)next.skin=s;else delete next.skin;
      return next;
    })};
    const l=display.layers.find(l=>l.id===active.id);
    const key=JSON.stringify([solo,active.id,a?.id]);
    if(sceneKey!==key){
      sceneKey=key;
      const bounds=[];
      for(let n=0;n<=(a?20:2);n++){
        const test=a?samplePose(project,a.id,a.duration*n/20):testPose((n-1)*25);
        const box=collectBounds(display,test);
        bounds.push({x:box.minX,y:box.minY},{x:box.maxX,y:box.maxY});
      }
      sceneBox=collectBounds(bounds);
    }
    const box=sceneBox,scale=Math.max(.0001,Math.min((w-24)/Math.max(1,box.width),(h-52)/Math.max(1,box.height)));
    const centerX=(box.minX+box.maxX)/2,centerY=(box.minY+box.maxY)/2;
    g.save();g.translate(w/2,h/2+5);g.scale(scale,scale);g.translate(-centerX,-centerY);
    renderCharacter(g,display,pose,null,{textureImages,appearance});
    let inverted=0;
    if(l.skin){
      const ps=getLayerVertices(display,pose,l),tri=ps.length?getLayerTriangles(l.skin):[];
      for(const ids of tri){
        const [A,B,C]=ids.map(i=>ps[i]);
        const folded=(B.x-A.x)*(C.y-A.y)-(B.y-A.y)*(C.x-A.x)<=0;
        if(folded)inverted++;
        if(!wire)continue;
        g.lineWidth=.64/scale;g.strokeStyle=folded?'#ff6e5e':'#8adee291';
        g.beginPath();g.moveTo(A.x,A.y);g.lineTo(B.x,B.y);g.lineTo(C.x,C.y);g.closePath();g.stroke();
        if(folded){g.fillStyle='#ff715051';g.fill();}
      }
    }else if(wire){
      const pts=getLayerVertices(display,pose,l);g.strokeStyle='#f5b992';g.lineWidth=1/scale;g.beginPath();
      pts.forEach((p,i)=>i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y));g.closePath();g.stroke();
    }
    g.restore();
    $('warning').hidden=!inverted;$('warning').textContent=inverted+' 个三角形发生翻折，试试平滑权重';
    $('label').textContent=(rigid?'刚性对照':l.skin?'柔性':'刚性')+'　·　'+(a?a.name:'试摆');
    $('value').textContent=a?progress.toFixed(2)+'s':Math.round(angle)+'°';
    $('seek').value=a?Math.round(progress/a.duration*1000):Math.round(angle);
  }
  function frame(now){
    if(!root.isConnected||!playing)return;
    if(now-last>=1000/60-1){
      const dt=Math.min(.1,(now-last)/1000);last=now;
      const a=clip();
      if(a)progress=(progress+dt)%a.duration;else angle=Math.sin(now/600)*21;
      drawResult();
    }
    request=requestAnimationFrame(frame);
  }
  function play(v){
    playing=v;cancelAnimationFrame(request);last=performance.now();
    if(playing)request=requestAnimationFrame(frame);
    updateControls();
  }
  function point(e){
    const r=canvas.getBoundingClientRect();return {u:(e.clientX-r.left-view.x)/view.W,v:(e.clientY-r.top-view.y)/view.H};
  }
  function dab(pos,shift){
    const prev=stroke.prev||pos;
    const radius=brushSize(),bone=$('bone').value;
    const distance=Math.hypot((pos.u-prev.u)*active.width,(pos.v-prev.v)*active.height);
    const n=clamp(Math.ceil(distance/(radius*.32)),1,45);
    if(!skin)skin=makeSkin(active,Number($('cols').value),Number($('rows').value));
    for(let i=1;i<=n;i++)skin=paintSkin(skin,{
      u:prev.u+(pos.u-prev.u)*i/n,v:prev.v+(pos.v-prev.v)*i/n,width:active.width,height:active.height,
      strength:Number($('power').value)/100,radius,bone,mode:shift?'erase':mode,fallback:bone===active.bone?$('anchor').value:active.bone
    });
    stroke.prev=pos;
    if(!frameRequest)frameRequest=requestAnimationFrame(()=>{frameRequest=0;if(root.isConnected){drawMap();drawResult();}});
  }
  canvas.oncontextmenu=e=>e.preventDefault();
  canvas.onpointerdown=e=>{
    if(stroke||pan)return;
    e.preventDefault();canvas.setPointerCapture(e.pointerId);cursor=point(e);
    if(e.button!==0){pan={x:e.clientX-panX,y:e.clientY-panY,id:e.pointerId};return;}
    if(Math.min(cursor.u,cursor.v)<0||Math.max(cursor.u,cursor.v)>1)return;
    if(e.altKey||e.ctrlKey||e.metaKey){
      const cols=skin?.cols||+$('cols').value,rows=skin?.rows||+$('rows').value;
      pick(Math.round(cursor.v*rows)*(cols+1)+Math.round(cursor.u*cols));return;
    }
    if(picked!==-1)pick(-1);
    if(rigid){rigid=false;updateControls();}
    stroke={value:skin?structuredClone(skin):null,id:e.pointerId};dab(cursor,e.shiftKey);
  };
  canvas.onpointermove=e=>{
    cursor=point(e);
    if(pan){if(pan.id===e.pointerId){panX=e.clientX-pan.x;panY=e.clientY-pan.y;cursor=null;drawMap();}return;}
    if(stroke){if(stroke.id===e.pointerId)dab(cursor,e.shiftKey);return;}
    drawMap();
  };
  canvas.onpointerleave=()=>{if(!stroke){cursor=null;drawMap();}};
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    if(pan?.id===e.pointerId)pan=null;
    if(stroke?.id!==e.pointerId)return;
    const prev=stroke;stroke=null;
    if(e.type==='pointercancel'){skin=prev.value;drawMap();drawResult();return;}
    applyChanges([[active,skin]],active,prev);
  };
  canvas.onwheel=e=>{
    e.preventDefault();if(stroke||pan)return;
    const p=point(e),old=zoom;zoom=clamp(zoom*Math.exp(-e.deltaY*.0014),.45,6);
    panX-=(p.u-.5)*view.W*(zoom/old-1);panY-=(p.v-.5)*view.H*(zoom/old-1);drawMap();
  };
  $('clip').onchange=()=>{
    play(false);
    const a=clip();progress=a?.id===animationId?time:0;
    $('seek').min=a?0:-45;$('seek').max=a?1000:45;
    drawResult();if(a)play(true);
  };
  $('seek').oninput=e=>{play(false);const a=clip();if(a)progress=a.duration*e.target.value/1000;else angle=Number(e.target.value);drawResult();};
  $('play').onclick=()=>play(!playing);
  $('layers').onchange=e=>activate(layers.find(l=>l.id===e.target.value));
  $('appearance').value=appearance;
  $('appearance').onchange=e=>{appearance=e.target.value;drawMap();drawResult();};
  $('bone').onchange=()=>pick(picked);
  $('fit').onclick=()=>{zoom=1;panX=panY=0;drawMap();};
  $('wire').onclick=()=>{wire=!wire;updateControls();drawResult();};
  $('solo').onclick=()=>{solo=!solo;updateControls();drawResult();};
  $('rigid').onclick=()=>{rigid=!rigid;updateControls();drawResult();};
  for(const m of ['add','erase','smooth'])$(m).onclick=()=>{mode=m;updateControls();};
  for(const id of ['radius','power','start','end','rows','cols'])$(id).oninput=()=>{
    if(+$('start').value>=+$('end').value){
      if(id==='start')$('end').value=+$('start').value+1;
      else $('start').value=+$('end').value-1;
    }
    updateControls();drawMap();
  };
  for(const id of ['cols','rows'])$(id).onchange=()=>{
    pick(-1);if(skin)applyChanges([[active,resizeSkin(skin,+$('cols').value,+$('rows').value)]]);
  };
  $('applyGrad').onclick=()=>{
    rigid=false;$('bone').value=active.bone;
    applyChanges([[active,gradientSkin(active,+$('cols').value,+$('rows').value,$('anchor').value,$('axis').value,+$('start').value/100,+$('end').value/100)]]);
  };
  $('batch').onclick=()=>{
    const pending=candidates.filter(l=>!current(l));
    if(!pending.length)return;
    // Batch changes should not move the user's brush to another body part.
    // activate() retains brush settings and viewport when this layer is kept.
    const selected=layers.find(l=>l.id===active?.id&&l.visible!==false&&!l.locked)||pending[0];
    rigid=false;applyChanges(pending.map(l=>[l,initialSkin(project,l)]),selected);
  };
  $('remove').onclick=()=>applyChanges([[active,null]]);
  $('undo').onclick=()=>history(true);$('redo').onclick=()=>history(false);
  $('scan').onclick=async()=>{
    if(scan){resetScan();updateOptions();return;}
    resetScan();play(false);
    const job=scan=new AbortController();
    $('scan').textContent='停止检查';
    const p={...project,layers:layers.map(l=>({...l,skin:current(l)}))};
    try{
      const result=await scanFolds(p,{signal:job.signal,report:(n,max)=>{
        if(root.isConnected&&scan===job)$('status').textContent='正在检查网格翻折　'+n+' / '+max;
      }});
      if(!result||!root.isConnected||scan!==job)return;
      scanResult=result;
      $('status').textContent=result.layerCount+' 层 · '+p.animations.length+' 个动作 · '+result.samples+' 次采样 · '+(result.foldFrames?result.foldFrames+' 帧翻折':'未发现网格翻折');
      $('jump').hidden=!result.regions.length;
    }catch(e){if(root.isConnected)$('status').textContent=e.message;}
    finally{if(root.isConnected&&scan===job){scan=null;$('scan').textContent='检查翻折';}}
  };
  $('jump').onclick=()=>{
    if(!scanResult?.regions.length)return;
    play(false);
    const regions=scanResult.regions,hit=regions[jumpIndex++%regions.length];
    const l=layers.find(l=>l.id===hit.layerId);
    rigid=false;wire=true;solo=true;
    $('clip').value=hit.animationId;progress=hit.time;$('seek').min=0;$('seek').max=1000;
    activate(l);
    $('status').textContent='翻折区间 '+((jumpIndex-1)%regions.length+1)+' / '+regions.length+'　'+l.name+'　'+hit.start.toFixed(2)+' 至 '+hit.end.toFixed(2)+' 秒';
  };
  $('save').onclick=()=>{
    if(!draft.size||stroke)return;
    if(commit('柔性蒙皮 · '+draft.size+' 层',next=>{
      for(const [id,s] of draft){
        const l=next.layers.find(l=>l.id===id);if(!l||l.locked)throw Error('请检查图层与锁定状态。');
        if(s)l.skin=structuredClone(s);else delete l.skin;
      }
    })){
      closeDialog();onReady(active.id);toast('已更新 '+draft.size+' 个图层的权重，关键帧保持不变');
    }
  };
  $('cancel').onclick=()=>{
    if(draft.size&&typeof window!=='undefined'&&window.confirm&&!window.confirm('当前有未应用的蒙皮权重草稿，确定放弃并关闭吗？'))return;
    closeDialog();
  };
  root.onkeydown=e=>{
    if(e.key==='Escape'&&stroke){e.preventDefault();e.stopPropagation();skin=stroke.value;stroke=null;drawMap();drawResult();return;}
    if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();history(e.key.toLowerCase()==='z'&&!e.shiftKey);}
    if(e.code==='Space'&&!/BUTTON|SELECT|INPUT/.test(e.target.tagName)){e.preventDefault();play(!playing);}
  };
  root.parentElement.addEventListener('pointerdown',e=>{if(e.target===root.parentElement&&draft.size)e.stopImmediatePropagation();},true);
  activate(first);
  const observer=new ResizeObserver(()=>{if(root.isConnected){drawMap();drawResult();}else observer.disconnect();});
  observer.observe(canvas);observer.observe(scene);
  const monitor=new MutationObserver(()=>{
    if(!root.isConnected){scan?.abort();observer.disconnect();monitor.disconnect();cancelAnimationFrame(request);cancelAnimationFrame(frameRequest);}
  });
  monitor.observe(document.getElementById('dialogRoot'),{childList:true});
}

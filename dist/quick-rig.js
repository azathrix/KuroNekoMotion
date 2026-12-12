import {remapSkin} from './skin-weights.js';
import {renderCharacter, getLayerTextureId, getLayerAppearance, getLayerMatrix, transformPoint, validateProject} from './engine.js';

const esc=v=>String(v??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
const coords=['x','y','tipX','tipY'];
const round=x=>Math.round(x*100)/100;
const labels={custom:'其他部件',pelvis:'骨盆',body:'躯干',head:'头部',hair:'头发 / 头饰',cloth:'衣摆',cape:'披风'};
const limbs={arm:'上臂',fore:'前臂',hand:'手',thigh:'大腿',shin:'小腿',foot:'脚'};
for(const [id,name] of Object.entries(limbs))for(const s of ['l','r'])labels[id+'_'+s]=(s==='l'?'左':'右')+name;
const parentRole={body:'pelvis',head:'body',hair:'head',cloth:'pelvis',cape:'body',arm:'body',fore:'arm',hand:'fore',thigh:'pelvis',shin:'thigh',foot:'shin'};
const visible=l=>l.visible!==false&&(l.opacity??1)>0;
const locate=(p,id)=>p.bones.find(b=>b.id===id);
const matches=[
  ['head',/头部|脑袋|面部|脸部|脸与|^头$|head(?!wear)|face/],
  ['hair',/头发|髮|发丝|头饰|头纱|前发|后发|刘海|hair|veil|headwear/],
  ['fore',/前臂|小臂|下臂|forearm|lowerarm/],
  ['arm',/上臂|大臂|胳膊|手臂|upperarm|arm/],
  ['hand',/手掌|手部|手腕|左手|右手|^手$|hand|wrist/],
  ['thigh',/大腿|上腿|thigh|upperleg/],
  ['shin',/小腿|下腿|shin|calf|lowerleg/],
  ['foot',/脚|足部|靴|鞋|foot|boot|shoe/],
  ['cape',/披风|披肩|斗篷|cloak|cape/],
  ['pelvis',/骨盆|腰带|腰部|髋|pelvis|hips?/],
  ['cloth',/衣摆|裙摆|裙子|skirt|dress/],
  ['body',/胸腔|躯干|身体|上身|胸部|torso|body|chest|spine/]
];

export function inferRigRole(name) {
  const text=String(name).trim().toLowerCase().replace(/\.(png|webp|avif|jpg)$/,'');
  const compact=text.replace(/[\s_.-]/g,'');
  for(const [role,pat] of matches){
    if(!pat.test(compact))continue;
    if(!limbs[role])return role;
    const side=/左|left|^l[_\s.-]|[_\s.-]l$/.test(text)?'l':/右|right|^r[_\s.-]|[_\s.-]r$/.test(text)?'r':null;
    return side?role+'_'+side:'custom';
  }
  return 'custom';
}

// Sample a bounded thumbnail of the crop, never the entire atlas. A trimmed
// principal axis is more stable than corners for slanted, padded limbs.
function silhouette(p,l,textures){
  const id=getLayerTextureId(p,l,'normal'),img=textures?.[id],t=p.textures[id];
  if(!img||!t||typeof document==='undefined')return [];
  const c=document.createElement('canvas'),r=l.rect;
  const max=Math.max(l.width,l.height);
  c.width=Math.max(2,Math.ceil(144*l.width/max)); c.height=Math.max(2,Math.ceil(144*l.height/max));
  const ctx=c.getContext('2d',{willReadFrequently:true});
  const sx=(img.naturalWidth||img.width)/t.width,sy=(img.naturalHeight||img.height)/t.height;
  ctx.drawImage(img,r.x*sx,r.y*sy,r.width*sx,r.height*sy,0,0,c.width,c.height);
  const data=ctx.getImageData(0,0,c.width,c.height).data;
  const m=getLayerMatrix(p,{},l),out=[];
  for(let i=0;i<data.length;i+=4)if(data[i+3]>=45)out.push(transformPoint(m,{x:((i/4)%c.width+.5)*l.width/c.width,y:(Math.floor(i/4/c.width)+.5)*l.height/c.height}));
  return out;
}

export function rigAxis(l,role,points=[]){
  const kind=role.split('_')[0], up=['body','head','pelvis'].includes(kind);
  const forceVertical=up||['cloth','cape','hair'].includes(kind);
  const angle=(l.rotation||0)*Math.PI/180;
  let dx=-Math.sin(angle),dy=Math.cos(angle);
  const center={x:l.x+l.width/2,y:l.y+l.height/2};
  let a,b;
  if(points.length>=6) {
    const n=points.length;
    center.x=points.reduce((s,q)=>s+q.x,0)/n;center.y=points.reduce((s,q)=>s+q.y,0)/n;
    if(!forceVertical) {
      let xx=0,xy=0,yy=0;
      for(const q of points){const x=q.x-center.x,y=q.y-center.y;xx+=x*x;xy+=x*y;yy+=y*y;}
      const theta=Math.atan2(2*xy,xx-yy)/2;
      if(Math.hypot(2*xy,xx-yy)>.09*(xx+yy)){dx=Math.cos(theta);dy=Math.sin(theta);}
    }
    const axis=q=>(q.x-center.x)*dx+(q.y-center.y)*dy;
    const sorted=points.slice().sort((x,y)=>axis(x)-axis(y));
    const edge=list=>({x:list.reduce((s,p)=>s+p.x,0)/list.length,y:list.reduce((s,p)=>s+p.y,0)/list.length});
    const count=Math.max(1,Math.floor(.16*n));
    a=edge(sorted.slice(0,count));b=edge(sorted.slice(-count));
  }else{
    const horizontal=!forceVertical&&l.width>l.height;
    if(horizontal){dx=Math.cos(angle);dy=Math.sin(angle);}
    const r=(horizontal?l.width:l.height)*.4;
    a={x:center.x-dx*r,y:center.y-dy*r};b={x:center.x+dx*r,y:center.y+dy*r};
  }
  if(up?b.y>a.y:b.y<a.y)[a,b]=[b,a];
  return {x:round(a.x),y:round(a.y),tipX:round(b.x),tipY:round(b.y)};
}

function protectedIds(p){
  const protectedBones=new Set();
  function guard(id){while(id&&!protectedBones.has(id)){protectedBones.add(id);id=locate(p,id)?.parent;}}
  for(const a of p.animations)for(const [id,keys] of Object.entries(a.tracks||{}))if(keys.length)guard(id);
  for(const c of Object.values(p.rig?.chains||{})){guard(c.upper);guard(c.lower);guard(c.end);}
  for(const b of p.bones)if(b.locked)guard(b.id);
  for(const l of p.layers)if(l.locked)guard(l.bone);
  return protectedBones;
}
function uniqueBone(p,l){
  const node=locate(p,l.bone);
  return l.bone!=='root'&&(node?.kind??'bone')==='bone'&&p.layers.filter(a=>visible(a)&&a.bone===l.bone).length===1;
}
const bindName=l=>String(l.name||l.id).replace(/\s*·\s*关节待校准$/,'');
export function quickRigRows(p,textures={}){
  const guarded=protectedIds(p),used=new Set(p.bones.map(b=>b.id));
  let index=0;
  const rows=p.layers.filter(visible).map(l=>{
    const old=locate(p,l.bone),existing=uniqueBone(p,l);
    let id=old.id;
    if(!existing){do{id='quick_'+(++index);}while(used.has(id));used.add(id);}
    const name=bindName(l),role=l.rigRole && Object.hasOwn(labels,l.rigRole)?l.rigRole:inferRigRole(name);
    const reason=l.locked||old.locked?'已锁定':p.id==='char_selene_layered'?'示例保护':guarded.has(old.id)&&(existing||(old.kind??'bone')!=='bone')?'已有动作或约束':l.id==='source'&&p.layers.filter(visible).length===1?'请先拆层':'';
    const calibrated=existing&&(old.quickRigCalibrated||!/待校准/.test(old.name));
    const record={layerId:l.id,id,role,name,calibrated,existing,reason,old,baseParent:existing?old.parent:old.id,appearanceRoot:getLayerAppearance(p,l).rootId,checked:false};
    if(!reason){
      let points=[];
      try{points=silhouette(p,l,textures);}catch{/* Unreadable source pixels can still use crop geometry. */}
      const vertical=rigAxis(l,'hair',points),axis=rigAxis(l,'custom',points);
      record.geometry={vertical,axis,pixels:points.length>=6};
      record.checked=!l.rigRole&&role!=='custom'&&!/余片/.test(name)&&(!existing||/待校准/.test(old.name));
    }
    return record;
  });
  return suggestRig(rows);
}

export function suggestRig(rows){
  const match=(role,skip)=>{const all=rows.filter(r=>r!==skip&&r.role===role&&r.appearanceRoot===skip.appearanceRoot&&(r.existing||r.checked));return all.length===1?all[0]:null;};
  for(const r of rows){
    if(r.reason){r.draft={...r.old};continue;}
    const [kind,side]=r.role.split('_');
    const up=['head','body','pelvis'].includes(kind);
    const shape=up||['hair','cape','cloth'].includes(kind)?r.geometry.vertical:r.geometry.axis;
    const bone={...shape,parent:r.baseParent};
    if(up){[bone.x,bone.tipX]=[bone.tipX,bone.x];[bone.y,bone.tipY]=[bone.tipY,bone.y];}
    let role=parentRole[kind],found=null;
    while(role&&!found){found=match(limbs[role]?role+'_'+side:role,r);role=parentRole[role];}
    if(found)bone.parent=found.id;
    r.link=found;
    r.proposal=bone;
    if(!r.modified)r.draft=r.calibrated&&!r.remapped?{...r.old}:{...bone};
  }
  // Orient each limb toward the nearest end of its direct parent, proceeding
  // from the torso outwards so the next joint can reuse the proposed tip.
  for(const kind of ['arm','thigh','fore','shin','hand','foot'])for(const r of rows){
    if(r.reason||!r.role.startsWith(kind+'_')||!r.link)continue;
    const parent=r.link.checked?r.link.draft:r.link.old,b=r.proposal;
    const connected=['fore','shin','hand','foot'].includes(kind)&&r.link.role.split('_')[0]===parentRole[kind];
    const weight=connected ? 1 : r.link.role==='body'&&kind==='arm' ? .88 : .5;
    const x=parent.x+(parent.tipX-parent.x)*weight,y=parent.y+(parent.tipY-parent.y)*weight;
    const dist=(vx,vy)=>Math.hypot(vx-x,vy-y);
    if(dist(b.x,b.y)>dist(b.tipX,b.tipY)){
      [b.x,b.tipX]=[b.tipX,b.x];[b.y,b.tipY]=[b.tipY,b.y];
    }
    if(connected&&dist(b.x,b.y)<.35*Math.hypot(b.x-b.tipX,b.y-b.tipY)){b.x=x;b.y=y;}
    if(!r.modified&&(!r.calibrated||r.remapped))r.draft={...b};
  }
  return rows;
}

// Produce a validated immutable edit plan. No keyframe, texture, or hidden
// source layer is altered. Parent links can target other included proposals.
export function planQuickRig(p,rows){
  const selected=rows.filter(r=>r.checked),guarded=protectedIds(p);
  if(!selected.length)throw Error('先勾选需要应用的部件。');
  if(p.id==='char_selene_layered')throw Error('示例骨架已受保护。请用自己的分层角色建立关节。');
  const bones=p.bones.map(b=>({...b})),layers=p.layers.map(l=>({...l})),seen=new Set();
  for(const r of selected){
    const l=layers.find(l=>l.id===r.layerId),d=r.draft;
    if(!l||!visible(l)||l.locked||locate(p,l.bone)?.locked||r.reason)throw Error('部件已锁定或不可用。');
    if(!Object.hasOwn(labels,r.role)||seen.has(r.layerId))throw Error('部位设置无效。');
    seen.add(r.layerId);
    if(!coords.every(k=>Number.isFinite(d[k]))||Math.hypot(d.x-d.tipX,d.y-d.tipY)<.01)throw Error(bindName(l)+' 的起点与末端必须为不同的有效坐标。');
    const values={parent:d.parent||null,quickRigCalibrated:true};
    for(const k of coords)values[k]=d[k];
    if(r.existing){
      if(l.bone!==r.id||!uniqueBone(p,l)||guarded.has(r.id))throw Error('不能覆盖已有动作、约束或共享骨骼。');
      const b=bones.find(b=>b.id===r.id);
      Object.assign(b,values);
      if(/待校准/.test(b.name))b.name=bindName(l);
    }else{
      if(!r.id||bones.some(b=>b.id===r.id))throw Error('骨骼标识冲突。');
      bones.push({...values,id:r.id,name:bindName(l),kind:'bone',visible:true,locked:false});if(l.skin)l.skin=remapSkin(l.skin,l.bone,r.id);l.bone=r.id;
    }
    l.rigRole=r.role;
  }
  for(const b of bones)if(b.parent&&!bones.some(a=>a.id===b.parent))throw Error('请勾选对应的父级部件，或更改父骨骼。');
  for(const b of bones){
    const chain=new Set();
    for(let n=b;n;n=locate({bones},n.parent)){
      if(chain.has(n.id))throw Error('父级形成循环，请重新选择父骨骼。');
      chain.add(n.id);
    }
  }
  const errors=validateProject({...p,bones,layers});
  if(errors.length)throw Error(errors[0]);
  return {bones,layers};
}

export function openQuickRig({project:p,textureImages,selectedLayer,modal,closeDialog,toast,commit}){
  if(p.renderMode!=='layers')return toast('请先打开分层角色。',true);
  const images=textureImages instanceof Map?Object.fromEntries(textureImages):textureImages;
  const rows=quickRigRows(p,images),sid=selectedLayer?.id||selectedLayer;
  if(!rows.length)return toast('请先显示要绑定的图层。',true);
  let current=rows.find(r=>r.layerId===sid)||rows.find(r=>r.checked)||rows[0];
  const allLocked=rows.every(r=>r.reason);
  const fields=coords.map((k,i)=>`<label class="field"><span>${['起点 X','起点 Y','末端 X','末端 Y'][i]}</span><input id="qr-${k}" type="number" step="any" class="input"></label>`).join('');
  modal('快速绑定',`<div id="qr-work">
    <aside><header><strong>可见部件</strong><span>${rows.length}</span></header>
      <div id="qr-list">${rows.map((r,i)=>`<div class="qr-row">
        <input type="checkbox" id="qr-on-${i}" aria-label="应用 ${esc(r.name)}" ${r.reason?'disabled':''}>
        <button id="qr-row-${i}" title="${esc(r.name)}"><strong>${esc(r.name)}</strong><small></small></button></div>`).join('')}</div>
    </aside>
    <div id="qr-stage"><canvas id="qr-view" aria-label="绑定姿势，拖动圆形起点和方形末端"></canvas>
      <div class="qr-tools"><button id="qr-fit">完整角色</button><button id="qr-focus">聚焦部件</button></div>
      <div id="qr-caption">圆点为旋转中心，方点为末端</div>
    </div>
    <section id="qr-details">
      <strong id="qr-name"></strong><small id="qr-info"></small>
      <label class="field"><span>部位映射</span><select class="input" id="qr-role">${Object.entries(labels).map(([id,n])=>`<option value="${id}">${n}</option>`).join('')}</select></label>
      <label class="field"><span>父骨骼</span><select class="input" id="qr-parent"></select></label>
      <div class="qr-fields">${fields}</div>
      <div class="qr-reset"><button id="qr-revert">恢复原值</button><button id="qr-suggest">采用建议</button></div>
      <div class="qr-test"><label for="qr-turn">试转关节</label><button id="qr-zero">0°</button></div>
      <input type="range" min="-75" max="75" step="1" value="0" id="qr-turn">
      <p id="qr-help"></p><div role="alert" id="qr-error"></div>
    </section></div>`,`<span id="qr-status"></span><button class="btn secondary" id="qr-close">关闭</button><button class="btn primary" id="qr-apply">应用绑定</button>`);
  const el=id=>document.getElementById('qr-'+id);
  el('work').closest('.modal').classList.add('qr-modal');
  const view=el('view'),ctx=view.getContext('2d');
  let focus=false,drag=null,transform,planned=null;
  function draw(){
    const W=view.clientWidth,H=view.clientHeight;
    if(!W||!H)return;
    const dpr=Math.min(2,window.devicePixelRatio||1);
    view.width=Math.round(W*dpr);view.height=Math.round(H*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const l=p.layers.find(x=>x.id===current.layerId);
    const side=Math.hypot(l.width,l.height)*1.24;
    const w=focus?side:p.canvas.width,h=focus?side:p.canvas.height;
    const scale=Math.min((W-18)/w,(H-96)/h);
    const cx=focus?l.x+l.width/2:w/2,cy=focus?l.y+l.height/2:h/2;
    const tx=W/2-cx*scale,ty=H/2+7-cy*scale;
    transform={scale,tx,ty};
    const screen=(x,y)=>[x*scale+tx,y*scale+ty];
    const project=planned?{...p,...planned}:p;
    const turn=Number(el('turn').value),boneId=(planned&&current.checked)?current.id:current.old.id;
    const pose=turn?{[boneId]:{rotation:turn}}:{};
    ctx.save();ctx.translate(tx,ty);ctx.scale(scale,scale);
    renderCharacter(ctx,project,pose,null,{textureImages:images,drawBones:false});
    ctx.restore();
    if(turn)return;
    for(const r of [...rows.filter(r=>r!==current),current]){
      if(!r.checked&&r!==current&&!r.existing)continue;
      const active=r===current,b=(r.checked||active)?r.draft:r.old;
      if(!coords.every(k=>Number.isFinite(b[k])))continue;
      const [x,y]=screen(b.x,b.y),[u,v]=screen(b.tipX,b.tipY);
      const color=active?'#ffb38d':r.checked?'#93dbc6':'#b4c7d1';
      ctx.globalAlpha=active?1:.64;
      ctx.lineCap='round';ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);
      ctx.lineWidth=active?6:4;ctx.strokeStyle='#141417db';ctx.stroke();
      ctx.lineWidth=active?3:1.8;ctx.strokeStyle=color;ctx.stroke();
      ctx.lineWidth=2;ctx.strokeStyle='#222328';ctx.fillStyle=color;
      ctx.beginPath();ctx.arc(x,y,active?7:4,0,Math.PI*2);ctx.fill();ctx.stroke();
      if(active){ctx.fillStyle='#fff4dd';ctx.fillRect(u-5,v-5,10,10);ctx.strokeRect(u-5,v-5,10,10);}
    }
    ctx.globalAlpha=1;
  }
  function status(){
    planned=null;
    const count=rows.filter(r=>r.checked).length;
    el('error').textContent='';
    if(count)try{planned=planQuickRig(p,rows);}catch(e){el('error').textContent=e.message;}
    el('apply').disabled=!planned;
    el('status').textContent=allLocked?'只读预览':'已勾选 '+count+' / '+rows.length+' 个部件';
    el('turn').disabled=!current.reason&&(!current.checked||!planned);
    if(el('turn').disabled)el('turn').value='0';
    el('zero').textContent=el('turn').value+'° ↺';
    el('caption').textContent=Number(el('turn').value)?'试转仅用于检查，点击角度归零':'圆点为旋转中心，方点为末端';
    draw();
  }
  function fill(){
    for(const k of coords)el(k).value=Number.isFinite(current.draft[k])?round(current.draft[k]):'';
  }
  function refresh(){
    const r=current;
    rows.forEach((a,i)=>{
      el('on-'+i).checked=a.checked;
      el('row-'+i).querySelector('small').textContent=a.reason||labels[a.role]+(a.modified?' · 已调':'');
      el('row-'+i).parentElement.classList.toggle('active',a===r);
    });
    el('name').textContent=r.name;
    el('info').textContent=r.reason||(r.existing?'校准现有关节':'新建独立关节')+' · '+(r.geometry.pixels?'像素轮廓':'图层边界');
    el('role').value=r.role;
    const parents=[...p.bones,...rows.filter(a=>!a.existing&&a.checked).map(a=>({id:a.id,name:a.name}))];
    el('parent').innerHTML='<option value="">无父级</option>'+parents.filter(b=>b.id!==r.id).map(b=>`<option value="${esc(b.id)}">${esc(b.name||b.id)}</option>`).join('');
    el('parent').value=r.draft.parent||'';
    for(const id of [...coords,'parent','role','revert','suggest'])el(id).disabled=!!r.reason;
    el('revert').disabled=!!r.reason||!r.existing;
    el('help').textContent=r.reason?'保留已有绑定。可用试转检查关节，制作新绑定请先拆分自己的原画。':'按名称与形状在本地估算，无需模型。拖动关节或输入坐标校准，只有勾选的部件会应用。';
    el('turn').value='0';fill();status();
  }
  function setCurrent(r){
    current=r;refresh();
  }
  rows.forEach((r,i)=>{
    el('on-'+i).onchange=e=>{r.checked=e.target.checked;suggestRig(rows);setCurrent(r);};
    el('row-'+i).onclick=()=>setCurrent(r);
  });
  el('role').onchange=e=>{
    current.role=e.target.value;current.checked=true;current.modified=false;current.remapped=true;
    suggestRig(rows);refresh();
  };
  function edit(values){
    current.checked=true;current.modified=true;
    Object.assign(current.draft,values);
    suggestRig(rows);
    el('on-'+rows.indexOf(current)).checked=true;
    el('turn').value='0';status();
  }
  el('parent').onchange=e=>{edit({parent:e.target.value||null});refresh();};
  for(const k of coords)el(k).oninput=e=>edit({[k]:e.target.valueAsNumber});
  el('suggest').onclick=()=>{current.checked=true;current.modified=false;current.remapped=true;suggestRig(rows);refresh();};
  el('revert').onclick=()=>{edit({...current.old});refresh();};
  el('fit').onclick=()=>{focus=false;draw();};
  el('focus').onclick=()=>{focus=true;draw();};
  el('turn').oninput=status;
  el('zero').onclick=()=>{el('turn').value='0';status();};
  const point=e=>{const t=transform,r=view.getBoundingClientRect();return {x:round((e.clientX-r.left-t.tx)/t.scale),y:round((e.clientY-r.top-t.ty)/t.scale)};};
  view.onpointerdown=e=>{
    if(!transform||e.button!==0||Number(el('turn').value))return;
    const {x,y}=point(e);
    let hit=null,dist=16/transform.scale;
    for(const r of [current,...rows.filter(a=>a!==current&&(a.checked||a.existing))]){
      const b=r===current||r.checked?r.draft:r.old;
      for(const tip of [false,true]){
        const d=Math.hypot(x-(tip?b.tipX:b.x),y-(tip?b.tipY:b.y));
        if(d<dist){hit={r,tip};dist=d;}
      }
      if(r===current&&hit)break;
    }
    if(!hit)return;
    if(hit.r!==current){setCurrent(hit.r);el('row-'+rows.indexOf(current)).scrollIntoView({block:'nearest'});return;}
    if(current.reason)return;
    drag=hit;view.setPointerCapture(e.pointerId);
  };
  view.onpointermove=e=>{
    if(!drag)return;
    const {x,y}=point(e);
    edit(drag.tip?{tipX:x,tipY:y}:{x,y});fill();
  };
  view.onlostpointercapture=view.onpointercancel=view.onpointerup=()=>{if(drag){drag=null;refresh();}};
  el('close').onclick=closeDialog;
  el('apply').onclick=()=>{
    if(!planned)return;
    if(commit('快速绑定',doc=>Object.assign(doc,planQuickRig(doc,rows)))){
      closeDialog();toast('已应用 '+rows.filter(r=>r.checked).length+' 个部件，可撤销');
    }
  };
  const observer=new ResizeObserver(()=>draw());observer.observe(view);
  const cleanup=new MutationObserver(()=>{if(!view.isConnected){observer.disconnect();cleanup.disconnect();}});
  cleanup.observe(el('work').closest('.modal-backdrop').parentElement,{childList:true});
  refresh();
}

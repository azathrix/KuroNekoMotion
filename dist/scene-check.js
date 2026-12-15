import {bindResourcePicker} from './resource-picker.js';
import {samplePose, collectBounds, renderCharacter, getLayerTextureId} from './engine.js';
import {sampleSparsePose, buildTransitionRenderPlan, renderTransitionPlan, applyLayerSwapsToProject} from './animation-blend.js';
import {icon} from './icons.js';
import {createPreviewPlayback} from './playback.js';
import {download} from './io.js';

const W=1920, H=1080;
const clamp=(n,lo,hi)=>Math.min(Math.max(n,lo),hi);
const esc=v=>String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const option=(key,label)=>'<option value="'+esc(key)+'">'+esc(label)+'</option>';

// This transform stays fixed when the user switches between animations.
// Using the current frame's bounds would introduce camera drift.
export function sceneAnchor(project){
  const rest=project.animations.find(a=>a.id==='idle') || project.animations[0];
  const b=collectBounds(project,samplePose(project,rest.id,0));
  const originX=(b.minX+b.maxX)*.5;
  const originY=Number.isFinite(project.rig?.groundY)?project.rig.groundY:b.maxY;
  return {originX,originY,baseScale:Math.min(H*.54/Math.max(1,originY-b.minY),W*.72/Math.max(1,b.width))};
}

export function paintScene(ctx,project,assets,frame){
  const {animationId,appearance,time,x,y,zoom,flip,anchor,background,contain,transition}=frame;
  ctx.save();
  ctx.setTransform(1,0,0,1,0,0);
  const gradient=ctx.createLinearGradient(0,0,0,H);
  gradient.addColorStop(0,'#181b23');gradient.addColorStop(.65,'#363846');gradient.addColorStop(1,'#191c23');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,W,H);
  if(background){
    const bw=background.naturalWidth||background.width,bh=background.naturalHeight||background.height;
    const scale=(contain?Math.min:Math.max)(W/bw,H/bh);
    ctx.drawImage(background,(W-bw*scale)*.5,(H-bh*scale)*.5,bw*scale,bh*scale);
  }
  const scale=anchor.baseScale*zoom/100;
  ctx.translate(x,y);ctx.scale(flip?-scale:scale,scale);ctx.translate(-anchor.originX,-anchor.originY);
  let result;
  const options={textureImages:assets.textureImages,appearanceImages:assets.appearances,fallback:false,...frame.playback?.renderOptions};
  const livePlan=frame.playback?.plan(appearance);
  if(livePlan){
    result=renderTransitionPlan(ctx,livePlan,assets.image,options);
  }else if(transition&&transition.progress<1){
    const sFrom=sampleSparsePose(project,transition.fromAnimationId,transition.fromTime,{appearance:transition.fromAppearance});
    const sTo=sampleSparsePose(project,animationId,time,{appearance});
    const plan=buildTransitionRenderPlan(project,sFrom,project,sTo,transition.progress,{
      mode:transition.mode||'crossfade',
      attachmentMode:transition.attachmentMode||'crossfade',
      inertialSnapshot:transition.snapshotPose||null,duration:transition.duration
    });
    result=renderTransitionPlan(ctx,plan,assets.image,options);
  }else{
    const targetClip=project.animations?.find(a=>a.id===animationId);
    const activeProj=applyLayerSwapsToProject(project,appearance||targetClip?.appearance,targetClip?.layerSwaps);
    const sampled=targetClip?.loop&&time===targetClip.duration?{...targetClip,loop:false}:targetClip;
    result=renderCharacter(ctx,activeProj,samplePose(project,sampled,time,options),assets.image,
      {...options,appearance:activeProj.appearance,animationId:sampled,time});
  }
  ctx.restore();
  return result;
}

export function openSceneCheck({project,textures=[],animationId,time,image,textureImages,appearances,modal,closeDialog,toast}){
  const refs=(project.references||[]).filter(r=>r?.src);
  const known=new Set(refs.map(r=>r.src));
  for(const item of textures)if(item.src&&!known.has(item.src)){refs.push(item);known.add(item.src);}
  const actions=project.animations;
  let clip=actions.find(a=>a.id===animationId)||actions[0];
  if(!clip){toast('请先新建动作。',true);return;}
  const skins=Object.entries(project.appearances||{normal:{name:'常态'}});
  const assets={image,textureImages,appearances};
  const defaults={x:W/2,y:Math.round(H*.83),zoom:100,flip:false};
  const frame={...defaults,animationId:clip.id,time:clamp(time||0,0,clip.duration),
    appearance:project.appearance||'normal',anchor:sceneAnchor(project),background:null,contain:false};
  const field=(label,id,content)=>'<label class="field"><span>'+label+'</span><select class="input" id="scene-'+id+'">'+content+'</select></label>';
  const coord=(id,label,max)=>'<label class="field"><span>'+label+'</span><input class="input" type="number" step="1" id="scene-'+id+'" min="0" max="'+max+'"></label>';
  modal('游戏场景预览',
    '<div id="scene-check">'+
    '<section class="scene-stage">'+
    '<div class="scene-matte"><canvas id="scene-canvas" width="1920" height="1080" aria-label="游戏场景画布，可拖动角色调整站位"></canvas></div>'+
    '<div class="scene-bar">'+
      '<button id="scene-home" class="icon-btn" title="回到开头" aria-label="回到开头">'+icon('skip-back')+'</button>'+
      '<button id="scene-play" class="btn primary small">播放</button>'+
      '<input aria-label="场景预览进度" id="scene-seek" type="range" min="0" step="any">'+
      '<output id="scene-time"></output>'+
      '<button id="scene-repeat" class="icon-btn" title="循环预览" aria-label="循环预览" aria-pressed="true">'+icon('loop')+'</button>'+
      '<select aria-label="场景播放速度" id="scene-speed"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>'+
    '</div><div class="scene-status"><span>1920 × 1080</span><span id="scene-message" role="status"></span></div>'+
    '</section><aside class="scene-options">'+
      field('动作','clip',actions.map(a=>option(a.id,a.name)).join(''))+
      field('切换过渡','blend',option('0','直接切换 (0s)')+option('0.18','快速交叉过渡 (0.18s)')+option('0.3','柔和交叉过渡 (0.30s)')+option('inertial','惯性连续衔接 (0.22s)'))+
      field('外观','skin',skins.map(([id,s])=>option(id,s.name||id)).join(''))+
      '<div class="scene-bg">'+field('背景','background',option('dark','深色背景')+refs.map((r,i)=>option(String(i),r.name||'参考图 '+(i+1))).join(''))+
      '<button id="scene-upload" class="btn secondary" title="选择本地背景图" aria-label="选择本地背景图">'+icon('upload',16)+'</button></div>'+
      '<label class="scene-tick"><input type="checkbox" id="scene-contain">完整显示背景图</label>'+
      '<div class="scene-zoom"><label for="scene-zoom">角色缩放</label><output id="scene-factor"></output></div>'+
      '<input aria-label="角色缩放" id="scene-zoom" type="range" min="10" max="300" step="1">'+
      '<div class="scene-placement">'+coord('x','位置 X',W)+coord('y','落点 Y',H)+'</div>'+
      '<div class="scene-placement"><label class="scene-tick"><input id="scene-flip" type="checkbox">水平翻转</label><button id="scene-reset" class="btn secondary small">重置站位</button></div>'+
    '</aside></div>',
    '<span class="scene-description">预览设置仅在此窗口生效</span><button id="scene-back" class="btn secondary">返回编辑</button>'+
    '<button id="scene-png" class="btn primary">'+icon('download',16)+'保存画面 PNG</button>');
  const dialog=document.getElementById('scene-check').closest('.modal');
  dialog.classList.add('scene-dialog');
  const get=id=>dialog.querySelector('#scene-'+id);
  const canvas=get('canvas'),ctx=canvas.getContext('2d');
  let playing=false,repeat=true,prev=0,raf=0,drag=null,bgRevision=0,bgLoading=false,local=null,active='dark';
  const hint='拖动画布调整站位，滚轮缩放角色';
  let skinMessage='',eventMessage='';
  const playback=createPreviewPlayback({ownerId:'scene',onEvent:detail=>{
    frame.time=playback.time;
    eventMessage=`事件 · ${detail.name} · ${detail.time.toFixed(3)} s`;
    canvas.dispatchEvent(new CustomEvent('atelier:animation-event',{detail}));
  }});
  frame.playback=playback;
  playback.seek(project,clip,frame.time);
  function skinNotice(){
    const state=frame.appearance, normal=state==='normal';
    const override=project.renderMode==='layers'
      ?project.layers.some(l=>l.visible!==false && getLayerTextureId(project,l,state)!==getLayerTextureId(project,l,'normal'))
      :!!appearances?.[state];
    skinMessage=normal || override ? '' : '此外观没有独立贴图，正在使用常态';
  }
  function render(){
    if(!canvas.isConnected)return;
    const result=paintScene(ctx,project,assets,frame);
    get('seek').value=frame.time;
    get('time').textContent=frame.time.toFixed(2)+' / '+clip.duration.toFixed(2)+' s';
    get('message').textContent=bgLoading?'正在读取背景图…':!result.ready?'请检查可见图层及贴图是否已加载':skinMessage||eventMessage||hint;
    get('png').disabled=bgLoading||!result.ready;
  }
  function placement(){
    get('x').value=frame.x;get('y').value=frame.y;
    get('zoom').value=frame.zoom;get('factor').textContent=frame.zoom+'%';
    get('flip').checked=frame.flip;
    render();
  }
  function play(run){
    cancelAnimationFrame(raf);
    playing=run;
    if(run && frame.time>=clip.duration){frame.time=0;eventMessage='';playback.seek(project,clip,0);}
    get('play').innerHTML=icon(run?'pause':'play',15)+(run?'暂停':'播放');
    if(run){
      prev=performance.now();
      raf=requestAnimationFrame(tick);
    }
    render();
  }
  function tick(now){
    if(!canvas.isConnected){playback.clear();return;}
    if(!playing)return;
    const dt=Math.min(.1,Math.max(0,(now-prev)/1000));
    prev=now;
    const speed=Number(get('speed').value);
    const next=playback.advance(dt,{speed,loop:repeat});
    if(next.interrupted||!playing||!canvas.isConnected||playback.time!==next.time)return;
    frame.time=next.time;
    if(!next.playing){play(false);return;}
    render();raf=requestAnimationFrame(tick);
  }
  get('play').onclick=()=>play(!playing);
  function seek(at){eventMessage='';frame.time=at;playback.seek(project,clip,at);play(false);}
  get('home').onclick=()=>seek(0);
  get('seek').oninput=e=>seek(e.target.valueAsNumber);
  get('repeat').onclick=e=>{repeat=!repeat;e.currentTarget.setAttribute('aria-pressed',String(repeat));};
  get('clip').onchange=e=>{
    const prevClipId=clip.id,prevApp=frame.appearance;
    const blendOpt=get('blend')?.value||'0';
    clip=actions.find(a=>a.id===e.target.value);
    if(clip.appearance&&project.appearances?.[clip.appearance]){
      frame.appearance=clip.appearance;
      get('skin').value=clip.appearance;
    }
    const blend=blendOpt!=='0'&&prevClipId!==clip.id;
    playback.switchTo(clip,{fromAppearance:prevApp,attachmentMode:'crossfade',
      mode:blendOpt==='inertial'?'inertial':'crossfade',duration:blend?(blendOpt==='inertial'?.22:Number(blendOpt)):0});
    eventMessage='';skinNotice();
    frame.animationId=clip.id;frame.time=0;get('seek').max=clip.duration;
    play(playing||blend);
  };
  get('skin').onchange=e=>{frame.appearance=e.target.value;skinNotice();render();};
  get('flip').onchange=e=>{frame.flip=e.target.checked;render();};
  get('reset').onclick=()=>{Object.assign(frame,defaults);placement();};
  get('zoom').oninput=e=>{frame.zoom=e.target.valueAsNumber;placement();};
  for(const id of ['x','y'])get(id).onchange=e=>{
    const n=e.target.valueAsNumber;
    if(Number.isFinite(n))frame[id]=clamp(Math.round(n),0,id==='x'?W:H);
    placement();
  };
  canvas.onwheel=e=>{
    e.preventDefault();frame.zoom=clamp(frame.zoom-Math.sign(e.deltaY)*4,10,300);placement();
  };
  canvas.onpointerdown=e=>{
    if(e.button!==0||drag)return;
    canvas.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:frame.x,y:frame.y,clientX:e.clientX,clientY:e.clientY};
  };
  canvas.onpointermove=e=>{
    if(!drag||e.pointerId!==drag.id)return;
    const rect=canvas.getBoundingClientRect();
    frame.x=clamp(Math.round(drag.x+(e.clientX-drag.clientX)*W/rect.width),0,W);
    frame.y=clamp(Math.round(drag.y+(e.clientY-drag.clientY)*H/rect.height),0,H);
    placement();
  };
  canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=e=>{
    if(drag?.id===e.pointerId)drag=null;
  };
  async function background(key,file){
    const revision=++bgRevision;
    let url=null;
    bgLoading=true;render();
    try{
      let next=null;
      if(key==='local'&&!file)next=local;
      else if(key!=='dark'){
        const source=file?(url=URL.createObjectURL(file)):refs[Number(key)].src;
        next=new Image();
        if(!/^(data:|blob:)/i.test(source))next.crossOrigin='anonymous';
        await new Promise((resolve,reject)=>{
          next.onload=()=>next.naturalWidth&&next.naturalHeight?resolve():reject();
          next.onerror=reject;
          next.src=source;
        });
      }
      if(revision!==bgRevision||!canvas.isConnected)return;
      if(file){
        local=next;
        const item=get('background').querySelector('option[value="local"]') || new Option('','local');
        item.textContent=file.name;
        if(!item.parentElement)get('background').append(item);
      }
      active=key;frame.background=next;
    }catch{
      if(revision===bgRevision&&canvas.isConnected)toast('背景无法读取，已保留之前的画面。请使用有效的图片文件。',true);
    }finally{
      if(url)URL.revokeObjectURL(url);
      if(revision===bgRevision&&canvas.isConnected){
        bgLoading=false;get('background').value=active;get('contain').disabled=!frame.background;render();
      }
    }
  }
  bindResourcePicker(get('background'),{kind:'texture',stop:()=>play(false),
    items:()=>refs.map((r,i)=>({...r,id:String(i),kind:'texture',name:r.name||'参考图 '+(i+1)}))});
  get('background').onchange=e=>background(e.target.value);
  get('contain').onchange=e=>{frame.contain=e.target.checked;render();};
  get('upload').onclick=()=>{
    const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp,image/avif';
    input.onchange=()=>{if(input.files[0]&&canvas.isConnected)background('local',input.files[0]);};
    input.click();
  };
  get('back').onclick=closeDialog;
  get('png').onclick=()=>{
    play(false);
    const file=('scene_'+clip.id+'_'+frame.appearance+'_'+frame.time.toFixed(3)).replace(/[^A-Za-z0-9._-]/g,'_')+'.png';
    try{
      canvas.toBlob(async blob=>{
        if(!blob){toast('当前画面无法编码为 PNG。',true);return;}
        try{
          const result=await download(blob,file);
          if(!result.canceled)toast(result.path?'画面已保存 · '+result.path:'已开始下载 · '+file);
        }catch(error){toast('画面导出失败 · '+error.message,true);}
      },'image/png');
    }catch{toast('无法导出此画面，请检查图片权限。',true);}
  };
  get('clip').value=clip.id;
  get('skin').value=frame.appearance;
  get('seek').max=clip.duration;
  get('contain').disabled=true;
  skinNotice();placement();play(false);
  return ()=>{playing=false;cancelAnimationFrame(raf);playback.clear();};
}

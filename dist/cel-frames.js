import {newAsset,addNode,fresh} from './asset-model.js';
import {copyScene} from './scene-copy.js';
import {insertImageSequence} from './image-desk.js';

export const motions={
  idle:['待机','Breathe subtly with both feet planted. Let hair and fabric settle back to the opening pose.'],
  guard:['格挡','Raise a guard, absorb one impact with a short recoil and hold a braced stance.'],
  counter:['反击','Start braced, strike once in a fast clear arc, then recover under control.'],
  clash:['拼刀','Meet an opposing force at the front of the reach, hold briefly, then recoil.'],
  attack:['攻击','Wind up, deliver one clean strike with a readable contact pose, then settle.'],
  hurt:['受击','Take a short sharp impact through the torso, regain balance and settle.'],
  leap:['前扑','Compress, push off from planted feet, travel in a low arc, land forefeet first and absorb weight.'],
  float:['悬浮前扑','A floating character. Coil, accelerate forward in a short descending arc, brake with trailing fabric and settle. No walking, no sudden jumps.'],
  retreat:['悬浮回位','From the exact forward pose, recoil in a shallow upward arc, decelerate and settle into the hover. Keep mask, crown and fabric consistent. No walk cycle.'],
  back:['后撤','Shift weight back, lift and replant the feet in sequence, finish stable. No skating.'],
  bridge:['过渡','Continue from the exact starting weight and silhouette into the final pose without a pause.'],
  art:['角色原画','Single full-body character design for a hand-painted 2D game. Transparent PNG. Include the entire silhouette with clean edges and ample margin.']
};

export function suggestion(action){
  const move=motions[action][1];
  return action==='art'?move:'Fixed camera. Preserve the exact illustrated character, face, costume and pixel scale. '+move+
    ' Full body inside frame. Flat solid background matching the first frame. No camera movement, shadows, text, extra characters or particles.';
}

// Measure in the original camera plane. A changing silhouette must never re-center a sprite.
export function examine(data,width,height,{key=false,color='#17b58c',threshold=56}={}){
  const rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
  const [r,g,b]=rgb;
  let left=width,top=height,right=-1,bottom=-1,count=0,sx=0,sy=0;
  for(let p=0,y=0;y<height;y++)for(let x=0;x<width;x++,p+=4){
    if(!data[p+3])continue;
    if(key){
      const d=(data[p]-r)**2+(data[p+1]-g)**2+(data[p+2]-b)**2;
      if(d<(threshold+36)**2){
        const coverage=Math.max(0,(Math.sqrt(d)-threshold)/36);
        data[p+3]=Math.round(data[p+3]*coverage);
        if(coverage>0)for(let k=0;k<3;k++)data[p+k]=(data[p+k]-rgb[k]*(1-coverage))/coverage;
      }
    }
    if(data[p+3]<128)continue;
    count++;sx+=x;sy+=y;
    if(x<left)left=x;if(y<top)top=y;if(x>right)right=x;if(y>bottom)bottom=y;
  }
  if(!count)return {box:null,touch:false,center:null};
  return {box:[left,top,right,bottom],touch:left<2||top<2||right>=width-2||bottom>=height-2,
    center:[Math.round(sx/count*10)/10,Math.round(sy/count*10)/10]};
}

export function selectedFrames(first,last,omit=''){
  const skip=new Set();
  if(omit.trim())for(const chunk of omit.split(/[,，]/)){
    const m=/^\s*[fF]?(\d+)\s*(?:[-–]\s*[fF]?(\d+))?\s*$/.exec(chunk);
    if(!m)throw Error('排除帧请填 3, 15-19 这样的原片帧号。');
    const from=Number(m[1]),to=Number(m[2]??m[1]);
    if(from<first||to>last||to<from)throw Error('排除帧必须在选段内，且按从小到大填写。');
    for(let i=from;i<=to;i++)skip.add(i);
  }
  const keep=[];
  for(let i=first;i<=last;i++)if(!skip.has(i))keep.push(i);
  if(!keep.length)throw Error('选段需要保留至少一帧。');
  return keep;
}

export function clipInfo({action,name,first,last,contact,loop,fps,width,height,foot,frames,omit='',holds='',replacements=[],events={},kind='character',hasMainLight=true,actorProfileRevision=null,sockets=['foot']}){
  if(!Number.isInteger(first)||!Number.isInteger(last)||first<0||last<first||last>=frames)throw Error('请核对起止帧，首帧从 0 开始。');
  if(contact!=null&&(!Number.isInteger(contact)||contact<first||contact>last))throw Error('接触帧应在选段内，也可以留空。');
  if(!foot.every(Number.isInteger)||foot[0]<0||foot[0]>width||foot[1]<0||foot[1]>height)throw Error('脚底坐标超出画布。');
  if(!Number.isFinite(fps)||fps<1||fps>60)throw Error('请填写 1 到 60 的原始帧率。');
  if(kind!=='character'&&kind!=='effect')throw Error('用途须为 character 或 effect。');
  const sourceFrames=selectedFrames(first,last,omit),frameCount=sourceFrames.length;
  const hit=contact==null?null:sourceFrames.indexOf(contact);
  if(hit===-1)throw Error('接触帧已排除，请先修改标记或排除区间。');
  const counts=new Map();
  if(holds.trim())for(const part of holds.split(/[,，]/)){
    const m=/^\s*[fF]?(\d+)\s*(?:[-–]\s*[fF]?(\d+)\s*)?=\s*(\d+)\s*$/.exec(part);
    if(!m)throw Error('停留帧请填 3=2, 5-8=3。');
    const a=+m[1],b=+(m[2]??m[1]),count=+m[3];
    if(a<first||b>last||a>b||count<1||count>240)throw Error('停留范围须在选段内，每张可停留 1 至 240 帧。');
    for(let i=a;i<=b;i++)counts.set(i,count);
  }
  const exposures=sourceFrames.map(n=>counts.get(n)??1);
  let totalFrames=0;const starts=exposures.map(count=>{const start=totalFrames;totalFrames+=count;return start;});
  if(totalFrames/fps>120)throw Error('选段超过 120 秒，请缩短停留或选段。');
  const visualEvents=[];
  if(hit!=null)visualEvents.push({name:'hit_frame',sourceFrame:contact,index:hit,frame:starts[hit],time:starts[hit]/fps});
  if(events&&typeof events==='object'){
    for(const [evName,srcFrame] of Object.entries(events)){
      if(srcFrame==null||srcFrame==='')continue;
      if(!Number.isInteger(srcFrame)||srcFrame<first||srcFrame>last)throw Error(`事件 ${evName} 帧号超出选段范围。`);
      const idx=sourceFrames.indexOf(srcFrame);
      if(idx===-1)throw Error(`事件 ${evName} 所在帧 F${srcFrame} 已被排除，请重新指定。`);
      if(evName==='hit_frame'&&hit!=null)continue;
      visualEvents.push({name:evName,sourceFrame:srcFrame,index:idx,frame:starts[idx],time:starts[idx]/fps});
    }
  }
  return {action,name:name.trim()||(motions[action]?.[0]||action),kind,size:[width,height],anchor:foot,fps,frameCount,loop,
    exposures,starts,totalFrames,contactFrame:hit==null?null:starts[hit],replacements:replacements.filter(n=>sourceFrames.includes(n)),
    sourceRange:[first,last],sourceFrames,contact:hit,visualEvents,hasMainLight:Boolean(hasMainLight),
    actorProfileRevision:Number.isInteger(actorProfileRevision)?actorProfileRevision:null,
    sockets:Array.isArray(sockets)&&sockets.length?sockets:[kind==='effect'?'origin':'foot']};
}

export function canAppend(scene){
  return scene?.bones?.some(n=>n.id==='root'&&n.preset?.type==='character')&&
    scene.bones.some(n=>n.id==='foot'&&n.kind==='anchor'&&n.parent==='root')&&
    scene.bones.some(n=>n.id==='body'&&n.kind==='sprite'&&n.parent==='root')&&
    scene.layers.filter(l=>l.bone==='body').length===1;
}

export function canAppendEffect(scene){
  return scene?.bones?.some(n=>n.id==='root'&&n.preset?.type==='effect')&&
    scene.bones.some(n=>n.id==='origin'&&n.kind==='anchor'&&n.parent==='root')&&
    scene.bones.some(n=>n.id==='fx'&&n.kind==='sprite'&&n.parent==='root')&&
    scene.layers.filter(l=>l.bone==='fx').length===1;
}

export function sourceFrameForEvent(anim,eventName){
  if(!anim||!Array.isArray(anim.events))return null;
  if(anim.eventSources&&Number.isInteger(anim.eventSources[eventName]))return anim.eventSources[eventName];
  const ev=anim.events.find(e=>e.name===eventName);
  if(!ev)return null;
  const fps=anim.fps||24;
  const starts=anim.starts;
  const sourceFrames=anim.sourceFrames;
  if(Array.isArray(starts)&&Array.isArray(sourceFrames)){
    const frame=Math.round(ev.time*fps);
    let idx=0;
    for(let i=0;i<starts.length;i++)if(starts[i]<=frame)idx=i;
    return sourceFrames[idx]??null;
  }
  return null;
}

export function toScene(info,images,character,existing=null){
  const {size:[width,height],anchor:[x,y],frameCount,fps,contact}=info;
  const isEffect=info.kind==='effect';
  const anchorId=isEffect?'origin':'foot';
  const spriteId=isEffect?'fx':'body';
  if(images.length!==frameCount||images.some(f=>f.width!==width||f.height!==height))throw Error('片段帧数或尺寸不一致。');
  if(existing&&!(isEffect?canAppendEffect(existing):canAppend(existing)))throw Error(isEffect?'请先新建或打开独立特效预设。':'请先新建或打开工坊的整身角色预设。');
  const scene=existing?copyScene(existing):newAsset(isEffect?'effect':'character',character,width,height,null,{rootKind:'group',rootOrigin:{x,y}});
  if(!existing){
    addNode(scene,'anchor','root',isEffect?'特效原点':'脚底',anchorId,x,y);
    if(!isEffect&&Array.isArray(info.sockets)){
      for(const sock of info.sockets){
        if(sock&&sock!=='foot'&&!scene.bones.some(b=>b.id===sock)){
          addNode(scene,'anchor','root',sock,sock,x,Math.max(0,y-Math.round(height*0.35)));
        }
      }
    }
    addNode(scene,'sprite','root',isEffect?'特效':'整身',spriteId,x,y);
    scene.animations=[];
  }
  const anchor=scene.bones.find(n=>n.id===anchorId),layer=scene.layers.find(l=>l.bone===spriteId);
  const id=fresh(scene.animations,info.action);
  const name=scene.animations.some(a=>a.name===info.name)?info.name+' · '+id:info.name;
  const animEvents=(info.visualEvents&&info.visualEvents.length)
    ? info.visualEvents.map(ev=>({name:ev.name,time:ev.time}))
    : (contact==null?[]:[{name:'hit_frame',time:(info.contactFrame??contact)/fps}]);
  const eventSources=info.visualEvents&&info.visualEvents.length
    ? Object.fromEntries(info.visualEvents.map(ev=>[ev.name,ev.sourceFrame]))
    : undefined;
  scene.animations.push({
    id,name,duration:(info.totalFrames??frameCount)/fps,loop:info.loop,tracks:{},
    events:animEvents,
    ...(eventSources?{eventSources}:{}),
    fps,
    sourceRange:info.sourceRange,
    sourceFrames:info.sourceFrames,
    starts:info.starts,
    exposures:info.exposures,
    hasMainLight:info.hasMainLight!==false,
    actorProfileRevision:info.actorProfileRevision??null
  });
  const result=insertImageSequence(scene,{nodeId:spriteId,layerId:layer?.id,animationId:id,time:0,
    interval:1/fps,images,actualSize:true});
  const dest=result.next.layers.find(l=>l.id===result.layerId);
  if(!existing)Object.assign(dest,{x:0,y:0,width,height,name:isEffect?'特效':'整身'});
  const keys=result.next.animations.at(-1).imageTracks[dest.id];
  for(const [i,key] of keys.entries()){
    if(info.starts)key.time=Number((info.starts[i]/fps).toFixed(9));
    key.x=anchor.x-x-dest.x;key.y=anchor.y-y-dest.y;
  }
  return {...result,id};
}

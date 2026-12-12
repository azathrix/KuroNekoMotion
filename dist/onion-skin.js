import {samplePose,renderCharacter} from './engine.js';

const cap=(value,min,max)=>Math.max(min,Math.min(max,value));
export const onionDefaults=Object.freeze({frames:3,count:1,opacity:.24});

/** Editor-only sampling. Never manufactures endpoint duplicates or asset keys. */
export function onionSampleTimes({time,duration,loop=false,fps=24,frames=3,count=1}={}){
  if(!Number.isFinite(time)||!Number.isFinite(duration)||duration<=0||!Number.isFinite(fps)||fps<=0)return[];
  frames=cap(Math.round(Number(frames)||3),1,24);count=cap(Math.round(Number(count)||1),1,2);
  const mod=t=>((t%duration)+duration)%duration;
  const current=loop?mod(time):cap(time,0,duration),seen=[current],result=[];
  for(let distance=count;distance>=1;distance--)for(const side of [-1,1]){
    const at=current+side*frames*distance/fps;
    if(!loop&&(at<0||at>duration))continue;
    const value=loop?mod(at):at;
    if(seen.some(t=>Math.abs(t-value)<1e-7))continue;
    seen.push(value);result.push({time:value,side,distance});
  }
  return result;
}

const MAX_SIDE=1400,MAX_PIXELS=1_400_000;
export function createOnionSkin(){
  let tint=null,composite=null,last=null;
  function surface(ctx,previous,w,h){
    const next=previous||ctx.canvas.ownerDocument?.createElement('canvas')||new OffscreenCanvas(w,h);
    if(next.width!==w)next.width=w;if(next.height!==h)next.height=h;return next;
  }
  function clear(canvas){const g=canvas.getContext('2d');g.setTransform(1,0,0,1,0,0);g.globalAlpha=1;g.globalCompositeOperation='source-over';g.clearRect(0,0,canvas.width,canvas.height);return g;}
  return{
    clear(){tint=composite=last=null;},
    draw(ctx,{project,animationId,time,textureImages={},fps=24,frames=3,count=1,opacity=.24,revision=0}={}){
      const clip=project.animations?.find(a=>a.id===animationId),samples=onionSampleTimes({time,duration:clip?.duration,loop:clip?.loop,fps,frames,count});
      if(!samples.length||!ctx.canvas.width||!ctx.canvas.height)return{drawn:false,samples:[]};
      const view=ctx.getTransform(),width=ctx.canvas.width,height=ctx.canvas.height;
      const scale=Math.min(1,MAX_SIDE/Math.max(width,height),Math.sqrt(MAX_PIXELS/(width*height)));
      const w=Math.max(1,Math.floor(width*scale)),h=Math.max(1,Math.floor(height*scale));
      const alpha=cap(Number.isFinite(opacity)?opacity:.24,.05,.6);
      const signature=JSON.stringify([revision,animationId,samples,alpha,project.appearance,width,height,w,h,view.a,view.b,view.c,view.d,view.e,view.f]);
      const cacheHit=last?.project===project&&last.textures===textureImages&&last.signature===signature;
      if(!cacheHit){
        tint=surface(ctx,tint,w,h);composite=surface(ctx,composite,w,h);const target=clear(composite);
        for(const sample of samples){
          const g=clear(tint);g.setTransform(view.a*scale,view.b*scale,view.c*scale,view.d*scale,view.e*scale,view.f*scale);
          renderCharacter(g,project,samplePose(project,clip,sample.time),null,{textureImages,effects:false});
          g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='source-in';g.fillStyle=sample.side<0?'#6dbde6':'#ed9aa8';g.fillRect(0,0,w,h);g.globalCompositeOperation='source-over';
          target.globalAlpha=alpha/sample.distance;target.drawImage(tint,0,0);
        }
        last={project,textures:textureImages,signature};
      }
      ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.drawImage(composite,0,0,w,h,0,0,width,height);ctx.restore();
      return{drawn:true,samples,cacheHit:!!cacheHit,width:w,height:h};
    }
  };
}

import {samplePose,renderCharacter,getBoneWorld,computeBoneMatrices} from './engine.js';
import {applyLayerSwapsToProject} from './animation-blend.js';
import {subtree} from './asset-model.js';

const cap=(value,min,max)=>Math.max(min,Math.min(max,value));
export const onionDefaults=Object.freeze({frames:3,count:1,opacity:.24,mode:'frames',direction:'both',branch:false});

function visualKeys(clip,layers,nodes){
  const times=new Set(),add=keys=>{for(const key of keys||[])times.add(key.time);};
  for(const group of [clip.tracks,clip.meshMotion?.basis,clip.meshMotion?.tint]){
    for(const [id,keys] of Object.entries(group||{}))if(!nodes||nodes.has(id))add(keys);
  }
  for(const [id,ik] of Object.entries(clip.ikTargets||{}))if(!nodes||nodes.has(id)||nodes.has(ik.upper))add(ik.keys);
  for(const {id} of layers){add(clip.imageTracks?.[id]);add(clip.meshMotion?.deform?.[id]);add(clip.materials?.[id]);}
  add(clip.wardrobe);add(clip.meshMotion?.order);
  return [...times];
}

/** Editor-only sampling. Never manufactures endpoint duplicates or asset keys. */
export function onionSampleTimes({time,duration,loop=false,fps=24,frames=3,count=1,direction='both',keys=null}={}){
  if(!Number.isFinite(time)||!Number.isFinite(duration)||duration<=0||!Number.isFinite(fps)||fps<=0)return[];
  frames=cap(Math.round(Number(frames)||3),1,24);count=cap(Math.round(Number(count)||1),1,2);
  const mod=t=>((t%duration)+duration)%duration;
  const current=loop?mod(time):cap(time,0,duration),seen=[current],result=[];
  const sides=direction==='before'?[-1]:direction==='after'?[1]:[-1,1];
  if(keys){
    const candidates=[];
    for(const key of keys){
      const at=loop&&key===duration?0:key;
      if(Math.abs(at-current)<1e-7)continue;
      for(const side of sides){
        const gap=(at-current)*side;
        if(gap>0||loop)candidates.push({side,time:at,gap:gap>0?gap:gap+duration});
      }
    }
    const counts={1:0,'-1':0};
    for(const {side,time} of candidates.sort((a,b)=>a.gap-b.gap)){
      if(counts[side]>=count||seen.some(t=>Math.abs(t-time)<1e-7))continue;
      seen.push(time);result.push({time,side,distance:++counts[side]});
      if(result.length===count*sides.length)break;
    }
    return result.sort((a,b)=>b.distance-a.distance||a.side-b.side);
  }
  for(let distance=count;distance>=1;distance--)for(const side of sides){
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
    draw(ctx,{project,animationId,time,textureImages={},fps=24,frames=3,count=1,opacity=.24,revision=0,mode,direction,branch,selected,skeleton=false}={}){
      const clip=project.animations?.find(a=>a.id===animationId);
      if(!clip)return {drawn:false,samples:[]};
      const nodes=branch&&selected?subtree(project,selected):null,visual=applyLayerSwapsToProject(project,clip.appearance,clip.layerSwaps);
      const viewProject=nodes?{...visual,layers:visual.layers.filter(l=>nodes.has(l.bone))}:visual;
      // A parent key moves an entire branch even when only its child is drawn.
      const influences=nodes&&new Set(nodes);
      if(influences&&mode==='keys'){
        const byId=new Map(project.bones.map(n=>[n.id,n]));
        for(let n=byId.get(selected);n?.parent&&!influences.has(n.parent);n=byId.get(n.parent)){
          if(byId.get(n.parent)?.kind==='node')break;
          influences.add(n.parent);
        }
      }
      const keys=mode==='keys'?visualKeys(clip,viewProject.layers,influences):null;
      const samples=onionSampleTimes({time,duration:clip.duration,loop:clip.loop,fps,frames,count,direction,keys});
      if(!samples.length||!ctx.canvas.width||!ctx.canvas.height)return{drawn:false,samples:[]};
      const view=ctx.getTransform(),width=ctx.canvas.width,height=ctx.canvas.height;
      const scale=Math.min(1,MAX_SIDE/Math.max(width,height),Math.sqrt(MAX_PIXELS/(width*height)));
      const w=Math.max(1,Math.floor(width*scale)),h=Math.max(1,Math.floor(height*scale));
      const alpha=cap(Number.isFinite(opacity)?opacity:.24,.05,.6);
      const signature=JSON.stringify([revision,animationId,samples,alpha,skeleton,project.appearance,branch&&selected,width,height,w,h,view.a,view.b,view.c,view.d,view.e,view.f]);
      const cacheHit=last?.project===project&&last.textures===textureImages&&last.signature===signature;
      if(!cacheHit){
        tint=surface(ctx,tint,w,h);composite=surface(ctx,composite,w,h);const target=clear(composite);
        for(const sample of samples){
          const g=clear(tint);g.setTransform(view.a*scale,view.b*scale,view.c*scale,view.d*scale,view.e*scale,view.f*scale);
          const pose=samplePose(project,clip,sample.time);
          renderCharacter(g,viewProject,pose,null,{textureImages,effects:false});
          if(skeleton){
            const matrices=computeBoneMatrices(project,pose),unit=1/Math.max(.001,Math.hypot(view.a,view.b));
            g.lineWidth=2*unit;g.strokeStyle='#fff';g.beginPath();
            for(const n of project.bones){
              if((n.kind??'bone')!=='bone'||nodes&&!nodes.has(n.id))continue;
              const w=getBoneWorld(project,pose,n.id,matrices);if(!w)continue;
              g.moveTo(w.x,w.y);g.lineTo(w.tipX,w.tipY);
              g.moveTo(w.x+3*unit,w.y);g.arc(w.x,w.y,3*unit,0,Math.PI*2);
            }
            g.stroke();
          }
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

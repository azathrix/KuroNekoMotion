import {computeBoneMatrices,getBoneWorld,samplePose,transformPoint,getSetupMatrix,multiplyMatrices} from './engine.js';
import {hiddenNodeIds} from './scene-guards.js';

const DEG=Math.PI/180,EPS=1e-7;
const clone=value=>structuredClone(value);
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const angle=(x,y)=>Math.atan2(y,x)/DEG;
const wrap=value=>((value+180)%360+360)%360-180;
const point=value=>value&&Number.isFinite(value.x)&&Number.isFinite(value.y);

export function sampleTarget(keys,time){
  const i=keys.findLastIndex(k=>k.time<=time+1e-9);
  if(i<0)return keys[0];
  const a=keys[i],b=keys[i+1];if(!b)return a;
  const t=clamp((time-a.time)/(b.time-a.time),0,1);
  return Object.fromEntries(['x','y','weight'].map(f=>[f,a[f]+(b[f]-a[f])*t]));
}

export function checkTargets(project,clip,nodes){
  if(!clip.ikTargets||Array.isArray(clip.ikTargets)||typeof clip.ikTargets!=='object')return ['IK 轨道无效。'];
  const owned=new Set(),errors=[];
  for(const [id,track] of Object.entries(clip.ikTargets||{})){
    const lower=nodes.get(id),upper=nodes.get(lower?.parent);
    const valid=[lower,upper].every(n=>n&&(n.kind??'bone')==='bone'&&!n.instanceOwner&&!owned.has(n.id));
    if(!valid||track?.upper!==upper.id||![1,-1].includes(track.bend)||!Array.isArray(track.limits)||track.limits.length!==4||
      !track.limits.every(v=>Number.isFinite(v)&&Math.abs(v)<=180)||track.limits[0]>track.limits[1]||track.limits[2]>track.limits[3]||
      !Array.isArray(track.keys)||!track.keys.length||!track.keys.every((k,i)=>point(k)&&Number.isFinite(k.weight)&&k.weight>=0&&k.weight<=1&&Number.isFinite(k.time)&&k.time>=0&&k.time<=clip.duration&&(!i||track.keys[i-1].time<k.time))){
      errors.push(`请检查双骨骼 IK 层级、目标键和角度范围 · ${id}`);continue;
    }
    owned.add(id);owned.add(upper.id);
  }
  for(const chain of Object.values(project.rig?.chains||{}))if(clip.contactConstraintsEnabled!==false&&clip.contactConstraints?.some(c=>c.bone===chain.end)&&[chain.upper,chain.lower,chain.end].some(id=>owned.has(id)))errors.push('双骨骼 IK 与接地约束不能同时控制相同关节。');
  return errors;
}

export function applyTargets(project,clip,time,pose,hidden){
  for(const [id,track] of Object.entries(clip.ikTargets)){
    if(hidden.has(id)||hidden.has(track.upper))continue;
    const target=sampleTarget(track.keys,time);if(!target.weight)continue;
    let solved;
    try{solved=solveTwoBoneDetailed(project,pose,track.upper,id,target,track.bend).pose;}
    catch(error){if(/重合|不可逆/.test(error.message))continue;throw error;}
    for(const [index,bone] of [track.upper,id].entries()){
      const base=pose[bone].rotation||0,limit=2*index;
      const angle=clamp(solved[bone].rotation,track.limits[limit],track.limits[limit+1]);
      pose[bone].rotation=base+wrap(angle-base)*target.weight;
    }
  }
}

// Keep the original FK and target keys editable. Only the outgoing animation
// contains the sampled result, including exact authored beats between frames.
export function bakeTargets(project,clip){
  if(!clip.ikTargets)return clip;
  const {ikTargets,...out}=clip,tracks=out.tracks={...clip.tracks};
  const ids=new Set(Object.entries(ikTargets).flatMap(([id,t])=>[id,t.upper]));
  const times=makeSampleTimes(clip.duration,60,[...Object.values(ikTargets).flatMap(t=>t.keys.map(k=>k.time)),...Object.values(clip.tracks).flatMap(t=>t.map(k=>k.time))]);
  const source={...clip,loop:false};
  for(const id of ids)tracks[id]=[];
  for(const time of times){
    const pose=samplePose(project,source,time);
    for(const id of ids)if(pose[id])tracks[id].push({time,...pose[id],easing:'linear'});
  }
  return out;
}

// Solve in the upper node's parent space. Subtracting a parent angle would
// only be correct for pure rotation, not for scale/shear higher in the tree.
function localVector(m,x,y){
  const det=m[0]*m[3]-m[1]*m[2];
  if(!Number.isFinite(det)||!det)throw Error('父节点变换不可逆，请检查缩放。');
  return {x:(x*m[3]-y*m[2])/det,y:(y*m[0]-x*m[1])/det};
}

// An anisotropic upper scale turns the lower link's locus into an ellipse.
// Search on the requested bend side, refining the first distance crossing.
function scaledBend(sx,sy,first,len,side,distance){
  const a=Math.atan2(first.y,first.x);
  const radius=t=>Math.hypot(sx*(first.x+len*Math.cos(a-side*t)),sy*(first.y+len*Math.sin(a-side*t)));
  let start=0,prev=radius(0)-distance,best=0,err=Math.abs(prev);
  for(let i=1;i<=96;i++){
    let end=Math.PI*i/96;
    const next=radius(end)-distance;
    if(next*prev<=0){
      for(let n=0;n<40;n++){
        const mid=(start+end)/2;
        if((radius(mid)-distance)*prev<=0)end=mid;
        else start=mid;
      }
      return (start+end)/2;
    }
    if(Math.abs(next)<err){best=end;err=Math.abs(next);}
    start=end;prev=next;
  }
  return best;
}

// Setup on the lower link can introduce anisotropic scale before its animated
// rotation. Its endpoint follows an ellipse, so the ordinary cosine rule no
// longer applies. Solve the lower angle in that exact affine space, then align
// the upper link with the target. The analytic path remains for ordinary rigs.
function affineBend(first,second,setup,sx,sy,distance,side,current){
  const sample=t=>{
    const c=Math.cos(t),s=Math.sin(t),rx=c*second.x-s*second.y,ry=s*second.x+c*second.y;
    const lx=setup[0]*rx+setup[2]*ry,ly=setup[1]*rx+setup[3]*ry;
    const vector={x:sx*(first.x+lx),y:sy*(first.y+ly)};
    return {t,vector,error:Math.hypot(vector.x,vector.y)-distance,bend:first.x*ly-first.y*lx};
  };
  const sideOk=v=>Math.abs(v.bend)<1e-7||v.bend*side<0;
  const step=Math.PI/360,roots=[];let previous=sample(-Math.PI),best=previous;
  const improve=v=>{
    if((sideOk(v)&&!sideOk(best))||(sideOk(v)===sideOk(best)&&Math.abs(v.error)<Math.abs(best.error)))best=v;
  };
  for(let i=1;i<=720;i++){
    const next=sample(-Math.PI+i*step);improve(next);
    if(Math.abs(previous.error)<1e-9)roots.push(previous);
    if(previous.error*next.error<0){
      let lo=previous.t,hi=next.t,sign=previous.error;
      for(let j=0;j<48;j++){const mid=(lo+hi)/2,v=sample(mid);if(v.error*sign<=0)hi=mid;else lo=mid;}
      roots.push(sample((lo+hi)/2));
    }
    previous=next;
  }
  if(Math.abs(previous.error)<1e-9)roots.push(previous);
  if(roots.length){
    const preferred=roots.filter(sideOk),list=preferred.length?preferred:roots;
    list.sort((a,b)=>Math.abs(wrap(a.t/DEG-current))-Math.abs(wrap(b.t/DEG-current)));return list[0];
  }
  let lo=best.t-step,hi=best.t+step;
  for(let j=0;j<48;j++){
    const a=sample(lo+(hi-lo)/3),b=sample(hi-(hi-lo)/3);
    const cost=v=>Math.abs(v.error)+(sideOk(v)?0:1e8);
    if(cost(a)<=cost(b))hi=b.t;else lo=a.t;
  }
  const refined=sample((lo+hi)/2);improve(refined);return best;
}

/** Two-link planar IK. Returns a new pose; the runtime remains ordinary FK. */
export function solveTwoBone(project,pose,upperId,lowerId,target,bendSign=1){
  return solveTwoBoneDetailed(project,pose,upperId,lowerId,target,bendSign).pose;
}

export function solveTwoBoneDetailed(project,pose,upperId,lowerId,target,bendSign=1,endId=null){
  const upper=project.bones.find(bone=>bone.id===upperId),lower=project.bones.find(bone=>bone.id===lowerId);
  if(!upper||!lower||lower.parent!==upperId||!point(target))throw new Error('Two-bone IK needs a connected chain and a finite world target.');
  const end=endId?project.bones.find(bone=>bone.id===endId):null;
  if(endId&&end?.parent!==lowerId)throw new Error('脚骨的父级必须是小腿，请先调整骨骼层级。');
  const output=clone(pose||{}),matrices=computeBoneMatrices(project,output);
  const parent=multiplyMatrices(upper.parent?matrices[upper.parent]:[1,0,0,1,0,0],getSetupMatrix(upper));
  const delta=output[upperId]||{};
  const origin=transformPoint(parent,{x:upper.x+(delta.x||0),y:upper.y+(delta.y||0)});
  // For a user-authored chain the ankle pivot can differ from the lower tip.
  // Child translations live in parent space and must survive the solve.
  const kneeOffset=output[lowerId]||{},ankleOffset=end?(output[endId]||{}):{};
  const knee=transformPoint(getSetupMatrix(lower),{x:lower.x+(kneeOffset.x||0),y:lower.y+(kneeOffset.y||0)});
  const ankle=end?transformPoint(getSetupMatrix(end),{x:end.x+(ankleOffset.x||0),y:end.y+(ankleOffset.y||0)}):{x:lower.tipX,y:lower.tipY};
  const link1={x:knee.x-upper.x,y:knee.y-upper.y};
  const link2={x:ankle.x-lower.x,y:ankle.y-lower.y};
  link2.x*=kneeOffset.sx??1;link2.y*=kneeOffset.sy??1;
  const l1=Math.hypot(link1.x,link1.y),l2=Math.hypot(link2.x,link2.y);
  if(l1<EPS||l2<EPS)throw new Error('骨链有两个重合的关节，请检查骨骼起点和位移。');
  const d=localVector(parent,target.x-origin.x,target.y-origin.y);
  const requested=Math.hypot(d.x,d.y),sx=delta.sx??1,sy=delta.sy??1,side=bendSign<0?-1:1;
  let upperRotation,lowerRotation;
  if(lower.setupTransform){
    const result=affineBend(link1,link2,getSetupMatrix(lower),sx,sy,requested,side,kneeOffset.rotation||0);
    upperRotation=wrap((requested<EPS?90:angle(d.x,d.y))-angle(result.vector.x,result.vector.y));
    lowerRotation=wrap(result.t/DEG);
  }else{
    const distance=clamp(requested/sx,Math.abs(l1-l2),l1+l2);
    const bend=sx===sy ? Math.acos(clamp((distance*distance-l1*l1-l2*l2)/(2*l1*l2),-1,1))
      : scaledBend(sx,sy,link1,l2,side,requested);
    const lowerAngle=Math.atan2(link1.y,link1.x)-side*bend;
    const vx=sx*(link1.x+l2*Math.cos(lowerAngle)),vy=sy*(link1.y+l2*Math.sin(lowerAngle));
    upperRotation=wrap((requested<EPS?90:angle(d.x,d.y))-angle(vx,vy));
    lowerRotation=wrap(lowerAngle/DEG-angle(link2.x,link2.y));
  }
  output[upperId]={...delta,rotation:upperRotation,x:delta.x||0,y:delta.y||0};
  output[lowerId]={...kneeOffset,rotation:lowerRotation,x:kneeOffset.x||0,y:kneeOffset.y||0};
  const solved=computeBoneMatrices(project,output);
  const elbow=transformPoint(solved[lowerId],lower);
  const reached=end?transformPoint(solved[endId],end):transformPoint(solved[lowerId],{x:lower.tipX,y:lower.tipY});
  const error=Math.hypot(reached.x-target.x,reached.y-target.y);
  return{pose:output,origin,elbow,reached,error,clamped:error>1e-4};
}

/** Set a bone's world deformation angle, relative to its bind orientation. */
export function setWorldRotation(project,pose,boneId,rotation=0){
  const bone=project.bones.find(item=>item.id===boneId);
  if(!bone)return pose;
  const matrices=computeBoneMatrices(project,pose),parent=multiplyMatrices(bone.parent?matrices[bone.parent]:[1,0,0,1,0,0],getSetupMatrix(bone));
  const d=localVector(parent,Math.cos(rotation*DEG),Math.sin(rotation*DEG));
  pose[boneId]={...(pose[boneId]||{x:0,y:0}),rotation:wrap(angle(d.x,d.y))};
  return pose;
}

export function makeSampleTimes(duration,fps=60,extras=[]){
  const times=[0,duration,...extras.filter(time=>Number.isFinite(time)&&time>=0&&time<=duration)];
  for(let i=1;i<Math.ceil(duration*fps);i++)times.push(i/fps);
  return times.sort((a,b)=>a-b).filter((value,index,all)=>!index||value-all[index-1]>1e-6);
}

// Derived IK tracks must jump at the same instant as an authored held pose.
// A left-limit sample plus step interpolation prevents the normal bake grid
// from smoothing that discontinuity over the preceding animation frame.
function contactSampleTimes(animation,fps,extras,controlled){
  const times=makeSampleTimes(animation.duration,fps,[...extras,...Object.values(animation.tracks||{}).flatMap(keys=>keys.map(key=>key.time))]);
  const authored=Object.entries(animation.tracks||{}).filter(([id])=>!controlled.has(id)).map(([,keys])=>keys);
  const boundaries=makeSampleTimes(animation.duration,fps,[...extras,...authored.flatMap(keys=>keys.map(key=>key.time))]);
  const jumps=new Set(),heldTimes=new Set();
  for(const keys of authored){
    for(const field of ['rotation','x','y','sx','sy','opacity']){
      const lane=keys.filter(k=>!k.channels||k.channels.includes(field));
      const neutral=['sx','sy','opacity'].includes(field)?1:0;
      const jump=(a,b)=>(a.fieldEasing?.[field]?.easing??a.easing)==='step'&&(a[field]??neutral)!==(b[field]??neutral);
      for(let i=1;i<lane.length;i++)if(jump(lane[i-1],lane[i]))jumps.add(lane[i].time);
      if(animation.loop&&lane.length>1&&jump(lane.at(-1),lane[0]))jumps.add(lane[0].time||animation.duration);
    }
  }
  for(const time of jumps){
    if(time<=0||time>animation.duration)continue;
    const previous=boundaries.findLast(value=>value<time)??0;
    const before=time-Math.min(1e-7,(time-previous)/4);
    if(!(before>previous&&before<time))throw new Error('保持帧过于接近，无法保持脚底约束；请拉开关键帧时间。');
    heldTimes.add(before);times.push(before,time);
  }
  return {times:[...new Set(times)].sort((a,b)=>a-b),heldTimes};
}

/** Re-bake active foot contacts after an author edits the root or torso.
 * SOURCE and older documents without rig/contact metadata are safe no-ops.
 * Locked chains and disabled contacts are never overwritten.
 */
export function rebakeContacts(project,animationId,{fps=project.rig?.bakeFps||60,strict=true}={}){
  const output=clone(project),animation=output.animations?.find(item=>item.id===animationId);
  if(!animation||animation.contactConstraintsEnabled===false||!Array.isArray(animation.contactConstraints)||!animation.contactConstraints.length||!output.rig?.chains)return output;
  const bones=new Map(output.bones.map(bone=>[bone.id,bone]));
  const controlledIds=new Set(Object.values(output.rig.chains).flatMap(chain=>[chain.upper,chain.lower,chain.end]));
  const lockedEnds=new Set(Object.values(output.rig.chains).filter(chain=>chain.end&&[chain.upper,chain.lower,chain.end].some(id=>bones.get(id)?.locked)).map(chain=>chain.end));
  if(strict&&lockedEnds.size){
    const {times:checks}=contactSampleTimes(animation,clamp(fps,24,120),animation.contactConstraints.flatMap(c=>[c.start,c.end]),controlledIds);
    for(const time of checks)for(const error of contactError(output,animationId,time))if(lockedEnds.has(error.bone)&&(error.position>1||error.rotation>.5))throw new Error(`锁定的 ${error.bone} 接地约束会失效；请减小重心修改、解锁该腿，或关闭接触约束。`);
  }
  const hidden=hiddenNodeIds(output);
  const chains=Object.values(output.rig.chains).filter(chain=>chain.end&&[chain.upper,chain.lower,chain.end].every(id=>bones.has(id)&&!bones.get(id).locked&&!hidden.has(id)));
  const constraints=animation.contactConstraints.filter(item=>chains.some(chain=>chain.end===item.bone)&&point(item.target)&&Number.isFinite(item.start)&&Number.isFinite(item.end));
  if(!constraints.length)return output;
  const {times,heldTimes}=contactSampleTimes(animation,clamp(fps,24,120),constraints.flatMap(item=>[item.start,item.end]),controlledIds);
  const controlled=[...new Set(chains.filter(chain=>constraints.some(c=>c.bone===chain.end)).flatMap(chain=>[chain.upper,chain.lower,chain.end]))];
  const tracks=Object.fromEntries(controlled.map(id=>[id,[]]));
  let worstError=0;
  for(const time of times){
    let pose=samplePose(project,animationId,time);
    for(const chain of chains){
      // On a loop, the two seam keys must describe one foot pose even if
      // the user created only a leading or only a trailing contact window.
      const seam=animation.loop&&(time===0||time===animation.duration);
      const constraint=constraints.find(item=>item.bone===chain.end&&(
        (time>=item.start-1e-7&&time<=item.end+1e-7)||
        (seam&&(item.start===0||item.end===animation.duration))));
      if(!constraint)continue;
      const solved=solveTwoBoneDetailed(output,pose,chain.upper,chain.lower,constraint.target,constraint.bendSign??chain.bendSign,chain.end);
      worstError=Math.max(worstError,solved.error);
      if(strict&&solved.error>1)throw new Error(`脚底目标超出 ${chain.end} 的可达范围（${solved.error.toFixed(1)} px）；请减小重心位移或关闭接触约束。`);
      pose=solved.pose;setWorldRotation(output,pose,chain.end,constraint.rotation||0);
    }
    for(const id of controlled){const value=pose[id]||{rotation:0,x:0,y:0};tracks[id].push({time,...value,rotation:value.rotation,x:value.x||0,y:value.y||0,easing:heldTimes.has(time)?'step':'linear'});}
  }
  Object.assign(animation.tracks,tracks);
  animation.contactBake={fps:clamp(fps,24,120),samples:times.length,maxReachError:worstError};
  return output;
}

export function contactError(project,animationId,time){
  const animation=project.animations.find(item=>item.id===animationId),pose=samplePose(project,animationId,time),errors=[];
  if(!animation||animation.contactConstraintsEnabled===false)return errors;
  for(const contact of animation.contactConstraints||[]){
    if(time<contact.start-1e-7||time>contact.end+1e-7)continue;
    const bone=getBoneWorld(project,pose,contact.bone);if(!bone)continue;
    const m=computeBoneMatrices(project,pose)[contact.bone];
    errors.push({bone:contact.bone,position:Math.hypot(bone.x-contact.target.x,bone.y-contact.target.y),rotation:Math.abs(wrap(angle(m[0],m[1])-(contact.rotation||0)))});
  }
  return errors;
}

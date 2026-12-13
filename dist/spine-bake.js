// Convert resolved transforms, original UVs, topology and influence offsets.
// The CLI and the worker both provide one clip at a time. No disk access here.
import {inverseMatrix,multiplyMatrices as mul,transformPoint,validateProject} from './engine.js';
import {rigidParent} from './mesh-motion.js';
const round=(v,k=1e6)=>Math.round(v*k)/k;
const groups=(v,n)=>Array.from({length:v.length/n},(_,i)=>v.slice(i*n,i*n+n));
const arc=v=>v-360*Math.floor((v+180)/360);
const id=(text,fallback)=>/^[a-zA-Z_][\w-]*$/.test(text)&&!(text in Object.prototype)?text:fallback;
function distinct(used,text,fallback){
  let key=id(text,fallback);
  while(used.has(key))key+='_';
  used.add(key);return key;
}

export function bakeSpine(src,{name,textureFor,framesFor,first,study=false,markers={}}){
const textures={},textureIds=new Map();
for(const page of new Set(src.parts.map(p=>p.page))){
  const key=`atlas_${textureIds.size}`;
  textures[key]=textureFor(page);
  textureIds.set(page,key);
}
if(src.slots.some(s=>!['Normal','Additive','Multiply','Screen'].includes(s.blend)))throw Error('不支持的插槽混合模式。');
const white=[1,1,1,0,0,0];
const tintOf=([r,g,b,,dr=0,dg=0,db=0])=>[r,g,b,dr,dg,db].map(v=>Math.max(0,Math.min(1,v)));
const isTinted=value=>value.some((v,i)=>v!==white[i]);

// The source has a Y-up space. Bind points and all relative deltas in the
// editor use Y-down canvas space, including offsets for weighted deforms.
const ox=1360,oy=1950;
const world=([a,c,b,d,x,y])=>[a,-c,b,-d,ox+x,oy-y];
const rest=src.bind.matrices.map(world),inverse=rest.map(inverseMatrix);
const used=new Set(src.slots.map((_,i)=>`slot_${i}`)),clipIds=new Set();
const boneIds=src.bones.map((b,i)=>distinct(used,b.name,`joint_${i}`));
const bones=src.bones.map(({name,parent,length,mode},i)=>{
  const [a,b,,,x,y]=rest[i];
  return {id:boneIds[i],name,parent:boneIds[parent]??null,kind:parent==null?'group':'bone',x,y,
    tipX:x+a*(length||16),tipY:y+b*(length||16),visible:length>0||parent==null,locked:false,
    ...(mode>=3?{rigidParent:true}:{}),...(parent==null?{preset:{type:'character'}}:{})};
});
const slots=src.slots.map(({name,bone},i)=>{
  const {x,y}=bones[bone];
  return {id:`slot_${i}`,name:`◇ ${name}`,parent:boneIds[bone],kind:'sprite',x,y,tipX:x,tipY:y-12,visible:false,locked:false};
});
const influences=[];
function maskPoints(index,frame){
  const mask=src.masks[index],m=rest[src.slots[mask.slot].bone];
  return groups(frame.polygons[index]||mask.vertices,2).flatMap(([x,y])=>{
    const p=transformPoint(m,{x,y});return [round(p.x,1e4),round(p.y,1e4)];
  });
}
const setupMasks=new Map();
for(const {mask,from,to} of src.bind.ranges||[]){
  const shape={bone:slots[src.masks[mask].slot].id,points:maskPoints(mask,src.bind)};
  for(let i=from;i<to;i++)setupMasks.set(src.bind.order[i],shape);
}
let normalized=0;
const layers=src.parts.map((p,i)=>{
  const texture=textureIds.get(p.page),page=textures[texture],rect=p.rect;
  const uv=groups(p.uv,2).map(([u,v])=>({x:round((u*page.width-rect.x)/rect.width,1e8),y:round((v*page.height-rect.y)/rect.height,1e8)}));
  let k=0,j=0;
  const refs=[];
  const weights=uv.map(()=>{
    const count=p.bones?p.bones[k++]:1,row=[];
    for(let a=0;a<count;a++){
      const n=p.bones?p.bones[k++]:src.slots[p.slot].bone;
      const x=p.vertices[j++],y=p.vertices[j++],weight=p.bones?p.vertices[j++]:1;
      refs.push({n,x,y});
      row.push({bone:boneIds[n],weight,...transformPoint(rest[n],{x,y})});
    }
    // Some 3.6 meshes store a small negative residual on one influence.
    // Keep it in the row so subsequent deform offsets still address the
    // original influences. Reject large errors before normalizing the row.
    let sum=0,adjusted=false;
    for(const w of row){
      if(!Number.isFinite(w.weight)||w.weight<-.0001)throw Error(`网格「${p.name}」含有无效的骨骼权重。`);
      if(w.weight<0){w.weight=0;adjusted=true;}
      sum+=w.weight;
    }
    if(Math.abs(sum-1)>=.01)throw Error(`网格「${p.name}」的顶点权重总和不正确。`);
    if(adjusted||Math.abs(sum-1)>=.001){
      for(const w of row)w.weight/=sum;
      normalized++;
    }
    return row;
  });
  if(j!==p.vertices.length||k!==(p.bones?.length||0))throw Error(`Invalid weights ${p.name}`);
  influences.push(refs);
  const xs=weights.flat().map(w=>w.x),ys=weights.flat().map(w=>w.y),x=Math.min(...xs),y=Math.min(...ys);
  const width=Math.max(.001,Math.max(...xs)-x),height=Math.max(.001,Math.max(...ys)-y);
  const blend=src.slots[p.slot].blend,tint=p.color.slice(0,3);
  return {id:`part_${i}`,name:p.name,bone:slots[p.slot].id,texture,rect,appearanceLinked:false,
    x,y,width,height,z:p.slot,opacity:p.color[3],visible:true,locked:false,
    surface:{version:1,bind:[x,y,width,height],origin:[ox,oy],uv,weights,triangles:groups(p.triangles,3),hull:p.hull,
        active:src.bind.order.includes(i),region:!p.mesh,...(blend==='Additive'?{additive:true}:{}),
        ...(setupMasks.has(i)?{mask:setupMasks.get(i)}:{}),
        ...(['Multiply','Screen'].includes(blend)?{blend:blend.toLowerCase()}:{}),...(tint.some(v=>v!==1)?{tint}:{})}};
});

// Keep a key only where linear interpolation would exceed the component's
// error budget. This also removes the numerical noise of rigid parent chains.
function reduce(samples,times,budgets,steps,epsilon,angle=-1){
  const keep=new Set([0,samples.length-1]);
  const value=(v,i)=>i===angle?arc(v):v;
  function split(start,end){
    if(end<=start+1)return;
    const a=samples[start],b=samples[end];
    const change=a.map((x,i)=>value(b[i]-x,i));
    let worst=1,at=0;
    for(let k=start+1;k<end;k++){
      const u=(times[k]-times[start])/(times[end]-times[start]);
      for(let i=0;i<a.length;i++){
        const error=Math.abs(value(samples[k][i]-a[i]-change[i]*u,i))/((epsilon[i]??epsilon[0])*budgets[k]);
        if(error>worst){worst=error;at=k;}
      }
    }
    if(at){keep.add(at);split(start,at);split(at,end);}
  }
  let start=0;
  for(const step of steps){
    keep.add(step);keep.add(step+1);split(start,step);start=step+1;
  }
  split(start,samples.length-1);
  if(keep.size===2&&samples.at(-1).every((v,i)=>Math.abs(value(v-samples[0][i],i))<=(epsilon[i]??epsilon[0])))return [0];
  return [...keep].sort((a,b)=>a-b);
}
function clipData({name,duration,events},idx){
  const {source,edges,refine=[],schedule}=framesFor(idx);
  if(!schedule&&Math.abs((source.length-1)/src.fps-duration)>1e-5)throw Error(`Choose a sample rate aligned with ${name}`);
  duration=schedule?schedule.at(-1):(source.length-1)/src.fps;
  const frames=[],times=[],probes=new Set(),extra=new Set();
  let next=0;
  for(const [k,f] of source.entries()){
    const instant=schedule?schedule[k]:k/src.fps;
    while(next<refine.length&&refine[next].time<instant){
      const {time,frame}=refine[next++];
      extra.add(frames.length);frames.push(frame);times.push(time);
    }
    if(edges.has(k)){
      probes.add(frames.length);
      frames.push(edges.get(k));times.push(instant);
    }
    frames.push(f);times.push(instant);
  }
  // A channel can move continuously right up to a stepped pose change. Keep
  // its incoming value just outside the editor's 1e-5 s key matching window.
  // Only discontinuous channels get a guard. Do not freeze other joints.
  function keysFor(values,epsilon,angle=-1,flips=null,studyEpsilon=epsilon){
    const indices=[];
    for(let k=0;k<values.length;k++){
      if(probes.has(k)&&values[k].every((v,j)=>{
        const delta=v-values[k+1][j];
        return Math.abs(j===angle?arc(delta):delta)<=4*(epsilon[j]??epsilon[0]);
      }))continue;
      indices.push(k);
    }
    const t=indices.map(k=>times[k]-(probes.has(k) ? .00002 : 0));
    // The regular samples remain precise. Intermediate checks keep changes
    // above the resolution of the source runtime's angle lookup table.
    const budgets=indices.map(k=>extra.has(k)&&!study ? 128 : 1);
    const steps=[];
    for(let j=0;j<indices.length-1;j++){
      const k=indices[j],after=indices[j+1];
      if(probes.has(k)||flips&&flips[k][1]!==flips[after][1])steps.push(j);
    }
    const hold=new Set(steps);
    return reduce(indices.map(k=>values[k]),t,budgets,steps,study?studyEpsilon:epsilon,angle).map(j=>{
      const k=indices[j];return {k,time:t[j],step:hold.has(j)};
    });
  }
  const tracks={},basis={},deform={},order=[],tint={},tints=new Map();
  const poses=bones.map(()=>[]),bases=bones.map(()=>[]),alphas=slots.map(()=>[]);
  const deformed=new Set();
  for(const [k,f] of frames.entries()){
    const matrices=f.matrices.map((m,i)=>mul(world(m),inverse[i]));
    const inv=matrices.map(m=>Math.abs(m[0]*m[3]-m[1]*m[2])<1e-8?null:inverseMatrix(m));
    for(const [i,m] of matrices.entries()){
      const parent=src.bones[i].parent;
      // A mirrored hand can pass through zero width. At that instant the
      // child's local coordinates cannot be recovered by inverting its parent.
      const undo=parent==null?null:bones[i].rigidParent?inverseMatrix(rigidParent(matrices[parent],bones[i])):inv[parent];
      if(parent!=null&&!undo){
        if(!poses[i].length)throw Error(`Singular initial parent of ${boneIds[i]} in ${name}`);
        poses[i].push(poses[i].at(-1));bases[i].push(bases[i].at(-1));continue;
      }
      const local=parent==null?m:mul(undo,m);
      const [a,b,c,d]=local,sx=Math.hypot(a,b);
      const angle=sx>1e-10?Math.atan2(b,a):(poses[i].at(-1)?.[2]??0)*Math.PI/180;
      const sy=Math.cos(angle)*d-Math.sin(angle)*c;
      const pos=transformPoint(local,bones[i]);
      const scale=v=>Math.max(.001,Math.abs(v));
      poses[i].push([pos.x-bones[i].x,pos.y-bones[i].y,angle*180/Math.PI,scale(sx),scale(sy)]);
      bases[i].push([Math.cos(angle)*c+Math.sin(angle)*d,Math.abs(sy)>1e-9?Math.sign(sy):bases[i].at(-1)?.[1]??1]);
    }
    const ids=f.order.map(n=>layers[n].id),last=order.at(-1),ranges=f.ranges?.filter(r=>r.to>r.from);
    const masksChanged=(ranges?.length||0)!==(last?.ranges?.length||0)||ranges?.some(({mask,from,to},i)=>{
      const prev=last.ranges[i];return mask!==prev.mask||from!==prev.from||to!==prev.to;
    });
    if(!probes.has(k)&&(!last||masksChanged||ids.length!==last.ids.length||ids.some((v,j)=>v!==last.ids[j])))
      order.push({time:times[k],ids,...(ranges?.length?{ranges}:{})});
    const alpha=slots.map(()=>1);
    for(const [part,rgba] of Object.entries(f.colors)){
      const slot=src.parts[part].slot,value=tintOf(rgba);
      if(isTinted(value)){
        if(!tints.has(slot))tints.set(slot,new Array(frames.length).fill(white));
        tints.get(slot)[k]=value;
      }
      alpha[slot]=Math.max(0,Math.min(1,rgba[3]));
    }
    alpha.forEach((a,i)=>alphas[i].push([a]));
    for(const n in f.deforms)deformed.add(Number(n));
  }
  const eps=[.0008,.0008,.00015,.000003,.000003],defaults=[0,0,0,1,1];
  for(const [i,samples] of poses.entries()){
    // Large full-screen effects can reach 1000x. Bake those axes in the basis
    // and keep the ordinary editable scale multipliers within their range.
    const large=samples.some(row=>row[3]>100||row[4]>100);
    if(large)for(const [k,row] of samples.entries()){
      bases[i][k]=[...bases[i][k],row[3],row[4]];
      samples[k]=[row[0],row[1],row[2],1,1];
    }
    const keys=keysFor(samples,eps,2,bases[i],[.09,.09,.03,.0004,.0004]),key=boneIds[i];
    if(keys.length>1||samples[0].some((v,j)=>Math.abs(v-defaults[j])>eps[j])){
      const channels=['x','y','rotation','sx','sy'];
      const include=channels.map((_,j)=>keys.some(({k})=>Math.abs(samples[k][j]-defaults[j])>eps[j]));
      tracks[key]=keys.map(({k,time,step})=>{
        const entry={time};
        channels.forEach((field,j)=>{if(include[j])entry[field]=round(samples[k][j],j<3?1e5:1e7);});
        if(step)entry.easing='step';
        return entry;
      });
    }
    if(large||bases[i].some(([skew,sign])=>Math.abs(skew)>.000003||sign!==1)){
      basis[key]=keysFor(bases[i],[.000003,.001],-1,bases[i],[.0004,.001]).map(({k,time,step})=>({time,values:bases[i][k].map(v=>round(v,1e7)),...(step?{step}:{})}));
    }
  }
  for(const [i,values] of alphas.entries())if(values.some(v=>v[0]!==1)){
    tracks[slots[i].id]=keysFor(values,[.000001]).map(({k,time,step})=>({time,opacity:values[k][0],...(step?{easing:'step'}:{})}));
  }
  for(const [i,values] of tints){
    tint[slots[i].id]=keysFor(values,[.0002]).map(({k,time,step})=>({time,values:values[k],...(step?{step}:{})}));
  }
  for(const n of deformed){
    const offsets=frames.map(f=>{
      const v=f.deforms[n],out=[];
      for(const [j,ref] of influences[n].entries()){
        const x=v?v[2*j]-(src.parts[n].bones?0:ref.x):0,y=v?v[2*j+1]-(src.parts[n].bones?0:ref.y):0;
        const [a,b,c,d]=rest[ref.n];
        out.push(round(a*x+c*y,1e4),round(b*x+d*y,1e4));
      }
      return out;
    });
    if(offsets.some(row=>row.some(v=>v!==0)))deform[layers[n].id]=keysFor(offsets,[.0005]).map(({k,time,step})=>({time,values:offsets[k],...(step?{step}:{})}));
  }
  const masks=src.masks?.map(({slot},index)=>{
    const values=frames.map(f=>maskPoints(index,f));
    const keys=keysFor(values,[.001]).map(({k,time,step})=>({time,values:values[k],...(step?{step}:{})}));
    return {bone:slots[slot].id,keys};
  });
  return {id:distinct(clipIds,name,`clip_${idx}`),name,duration,loop:/idle|walk|^move$/i.test(name),tracks,
    events:events.map(e=>({...e,time:Math.min(e.time,duration)})),
    phases:(Object.hasOwn(markers,name)?markers[name]:[]).map(([frame,label])=>({time:frame/30,name:label})),
    meshMotion:{version:1,order,basis,deform,...(tints.size?{tint}:{}),...(masks?.length?{masks}:{})}};
}
const animations=src.clips.map(clipData).sort((a,b)=>Number(b.name===first)-Number(a.name===first));
const project={format:'atelier-motion',version:2,renderMode:'layers',name,id:id(name,'imported_rig'),canvas:{width:2720,height:2400},
  bones:[...bones,...slots],layers,textures,animations,appearance:'normal',appearances:{normal:{name:'原始图集'}},
  parts:[],references:[],rig:{groundY:oy,ownShadow:src.slots.some(s=>s.name==='shadow')},sourceRig:{version:src.version,sampleRate:src.fps,origin:[ox,oy]}};
if(normalized)project.sourceRig.normalizedVertices=normalized;
const errors=validateProject(project);
if(errors.length)throw Error(errors.join('\n'));
return project;
}

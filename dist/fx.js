/* Stateless particles and authored ribbon trails. See docs/FX_CONTRACT.md.
 * Pure sampling receives the same pose evaluator used by the image renderer.
 */
import {createPropertySampler} from './property-animation.js';
import {hiddenNodeIds} from './scene-guards.js';
import {drawFxMesh,fxComposite,fxDefaults,fxQuad,fxShader,sampleFxMaterial} from './fx-render.js';
export const emitterDefaults=Object.freeze({seed:51,rate:30,burst:0,life:1.2,speed:80,speedRandom:.35,direction:-90,spread:40,gravityX:0,gravityY:-10,radius:10,size:10,endSize:0,opacity:.9,color:'#ffc778',endColor:'#ee6e42',blend:'add',shape:'glow',space:'asset',z:20});
export const trailDefaults=Object.freeze({life:.22,width:42,endWidth:0,samples:24,opacity:.8,color:'#ffdf9b',endColor:'#b96dff',blend:'add',point:'pivot',offsetX:0,offsetY:0,z:19});
export const effectLimits=Object.freeze({nodes:64,windows:512,particlesPerNode:512,particles:4096,pointsPerNode:256,points:4096,meshTriangles:16384,childParticles:512,childDepth:3,childBurst:16});
export const fxImageRanges={columns:[1,64,1],rows:[1,64,1],fps:[0,240,1],spin:[-3600,3600,1]};
export const trailImageRanges={tileLength:[0,8192,1],scroll:[-100,100,.01]};
// Channels 0–3 drive motion. Keep these channel indices stable across saves.
export const particleLifeChannels=Object.freeze({
  mainX:['主图 U 偏移',-4,4,4],mainY:['主图 V 偏移',-4,4,5],
  progress:['溶解增量',-1,1,6],color:['粒子染色强度',0,1,7],intensity:['亮度倍率',0,8,8]
});
export function lifeSample(values,u,base){
  if(!values)return base;
  const index=clamp(u,0,1)*(values.length-1),i=Math.floor(index);
  return lerp(values[i],values[Math.min(i+1,values.length-1)],index-i);
}
const EPS=1e-9,DEG=Math.PI/180,TAU=Math.PI*2;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const lerp=(a,b,t)=>a+(b-a)*t;
const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const meshCache=new WeakMap();
const meshFields=['x','y','u','v','u2','v2'];
const validMesh=mesh=>{
  if(!object(mesh)||!Array.isArray(mesh.vertices)||mesh.vertices.length<3||mesh.vertices.length>128||
    !Array.isArray(mesh.triangles)||!mesh.triangles.length||mesh.triangles.length%3||mesh.triangles.length>384)return false;
  const {vertices,triangles,rect}=mesh;
  if(vertices.some(v=>!object(v)||meshFields.some((k,i)=>!Number.isFinite(v[k])||i<2&&Math.abs(v[k])>100000||i>=2&&(v[k]<0||v[k]>1))))return false;
  if(rect!==undefined&&(!object(rect)||!['x','y','width','height'].every(k=>Number.isFinite(rect[k])&&rect[k]>=0)||!rect.width||!rect.height))return false;
  if(triangles.some(i=>!Number.isInteger(i)||i<0||i>=vertices.length))return false;
  for(let i=0;i<triangles.length;i+=3){
    const [a,b,c]=triangles.slice(i,i+3).map(j=>vertices[j]);
    if(Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))<EPS)return false;
  }
  return true;
};
function sampleMesh(mesh){
  if(!mesh)return null;
  if(meshCache.has(mesh))return meshCache.get(mesh);
  const xs=mesh.vertices.map(v=>v.x),ys=mesh.vertices.map(v=>v.y);
  const left=Math.min(...xs),top=Math.min(...ys),right=Math.max(...xs),bottom=Math.max(...ys);
  const x=(left+right)/2,y=(top+bottom)/2,span=Math.max(right-left,bottom-top);
  const vertices=mesh.vertices.map(v=>({...v,x:(v.x-x)/span,y:(v.y-y)/span}));
  const triangles=[];
  for(let i=0;i<mesh.triangles.length;i+=3)triangles.push(mesh.triangles.slice(i,i+3));
  const result={vertices,triangles,uv:vertices.map(v=>({x:v.u,y:v.v,u2:v.u2,v2:v.v2})),rect:mesh.rect};
  meshCache.set(mesh,result);
  return result;
}
const colorValue=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
const point=(m,x,y)=>({x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5]});
const rgba=(a,b,t,alpha)=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t),lerp(a[2],b[2],t),alpha];

export function effectRandom(seed,index,channel){
  let h=(seed^Math.imul(index+1,0x45d9f3b)^Math.imul(channel+1,0x27d4eb2d))>>>0;
  h=Math.imul(h^(h>>>16),0x7feb352d)>>>0;
  h=Math.imul(h^(h>>>15),0x5bd1e995)>>>0;
  return ((h^(h>>>16))>>>0)/4294967296;
}

export function validateEffects(project){
  const errors=[],nodes=(project.bones||[]).filter(n=>n&&['emitter','trail'].includes(n.kind));
  const ids=new Map(nodes.map(n=>[n.id,n]));
  if(nodes.length>effectLimits.nodes)errors.push('At most 64 particle or ribbon nodes are supported.');
  if(nodes.length&&project.version!==2)errors.push('Particle and ribbon nodes require version 2.');
  const ranges={seed:[0,2147483647,true],rate:[0,240],burst:[0,512,true],life:[.01,10],speed:[0,5000],speedRandom:[0,1],direction:[-360,360],spread:[0,360],gravityX:[-10000,10000],gravityY:[-10000,10000],radius:[0,2000],size:[0,2000],endSize:[0,2000],opacity:[0,1],z:[-100000,100000],width:[0,2000],endWidth:[0,2000],samples:[2,64,true],offsetX:[-100000,100000],offsetY:[-100000,100000]};
  const choices={blend:['normal','add'],shape:['glow','circle','spark'],space:['asset','local','world'],point:['pivot','tip']};
  for(const node of nodes){
    const key=node.kind==='emitter'?'emitter':'trail',defaults=key==='emitter'?emitterDefaults:trailDefaults,config=node[key];
    if(!object(config)){errors.push(`Missing ${key} configuration: ${node.id}.`);continue;}
    for(const [k,v] of Object.entries(config)){
      if(k==='texture'){
        if(v!==''&&(typeof v!=='string'||!Object.hasOwn(project.textures||{},v)))errors.push(`特效贴图不存在 · ${node.id}`);
        continue;
      }
      if(key==='emitter'&&k==='particleTrail'){
        if(!object(v)||Object.keys(v).length!==3||!Number.isFinite(v.life)||v.life<.01||v.life>2||
          !Number.isFinite(v.width)||v.width<=0||v.width>2000||!Number.isInteger(v.samples)||v.samples<2||v.samples>16)
          errors.push(`逐粒子拖尾参数无效 · ${node.id}`);
        continue;
      }
      if(key==='emitter'&&k==='subEmitter'){
        if(!object(v)||Object.keys(v).some(key=>key!=='target'&&key!=='count')||ids.get(v.target)?.kind!=='emitter'||
          (ids.get(v.target)?.instanceOwner??null)!==(node.instanceOwner??null)||!Number.isInteger(v.count)||v.count<1||v.count>effectLimits.childBurst)
          errors.push(`子发射器无效 · ${node.id}`);
        continue;
      }
      if(key==='emitter'&&k==='mesh'){
        if(!validMesh(v))errors.push(`粒子网格无效 · ${node.id}`);
        continue;
      }
      if(key==='emitter'&&k==='particleLife'){
        if(!object(v)||Object.entries(v).some(([target,binding])=>{
          if(!Object.hasOwn(particleLifeChannels,target)||!object(binding)||Object.keys(binding).some(key=>key!=='random'&&key!=='curve'))return true;
          const [,min,max]=particleLifeChannels[target],{random=[1,1],curve}=binding;
          return !Array.isArray(random)||random.length!==2||!random.every(n=>Number.isFinite(n)&&n>=0&&n<=1)||random[0]>random[1]||
            !Array.isArray(curve)||curve.length<2||curve.length>32||!curve.every(n=>Number.isFinite(n)&&n>=min&&n<=max);
        }))errors.push(`逐粒子生命周期参数无效 · ${node.id}`);
        continue;
      }
      if(key==='emitter'&&['sizeCurve','alphaCurve'].includes(k)){
        if(!Array.isArray(v)||v.length<2||v.length>32||!v.every(n=>Number.isFinite(n)&&n>=0&&n<=1))errors.push(`生命周期曲线无效 · ${node.id}`);
        continue;
      }
      const limits=key==='emitter'?fxImageRanges:trailImageRanges;
      if(Object.hasOwn(limits,k)){
        const [min,max]=limits[k];
        if(!Number.isFinite(v)||v<min||v>max||['columns','rows'].includes(k)&&!Number.isInteger(v))errors.push(`序列帧参数无效 · ${node.id}`);
        continue;
      }
      if(!Object.hasOwn(defaults,k)){errors.push(`Unknown ${key} property ${k}: ${node.id}.`);continue;}
      if(k==='color'||k==='endColor'){
        if(typeof v!=='string'||!/^#[0-9a-f]{6}$/i.test(v))errors.push(`Invalid ${key} ${k}: ${node.id}.`);
      }else if(choices[k]){
        if(!choices[k].includes(v))errors.push(`Invalid ${key} ${k}: ${node.id}.`);
      }else{
        const [min,max,integer]=k==='life'&&key==='trail'?[.01,5]:ranges[k];
        if(!Number.isFinite(v)||v<min||v>max||integer&&!Number.isInteger(v))errors.push(`Invalid ${key} ${k}: ${node.id}.`);
      }
    }
  }
  for(const node of nodes){
    const visited=new Set([node.id]);
    for(let next=node.emitter?.subEmitter?.target;next;next=ids.get(next)?.emitter?.subEmitter?.target){
      if(visited.has(next)||visited.size>effectLimits.childDepth){errors.push(`子发射器存在循环或超过 ${effectLimits.childDepth} 层 · ${node.id}`);break;}
      visited.add(next);
    }
  }
  for(const a of Array.isArray(project.animations)?project.animations:[]){
    if(!a||a.effects===undefined)continue;
    if(!object(a.effects)){errors.push(`Invalid effect schedules: ${a.id}.`);continue;}
    for(const [id,windows] of Object.entries(a.effects)){
      if(!ids.has(id))errors.push(`Effect schedule references a missing effect node: ${a.id}/${id}.`);
      if(!Array.isArray(windows)||windows.length>effectLimits.windows){errors.push(`Invalid effect windows: ${a.id}/${id}.`);continue;}
      let prev=-Infinity;
      for(const w of windows){
        if(!object(w)){errors.push(`Invalid effect window: ${a.id}/${id}.`);continue;}
        const end=Object.hasOwn(w,'cutoff')?w.cutoff:a.duration;
        if(Object.keys(w).some(k=>!['start','end','cutoff'].includes(k))||![w.start,w.end,end].every(Number.isFinite)||w.start<0||w.end<w.start||end<w.end||end>a.duration+EPS||w.start<prev)errors.push(`Invalid effect window: ${a.id}/${id}.`);
        prev=w.start;
      }
    }
  }
  return errors;
}

function particlePosition({matrix,x,y,vx,vy,initial},age){
  return point(matrix,x+vx*age+.5*initial.gravityX*age*age,y+vy*age+.5*initial.gravityY*age*age);
}
function particleAt(data,age){
  const {id,node,matrix,vx,vy,initial,cfg,from,to,inherited,seed,index}=data;
  let {fx}=data;
  if(age>=cfg.life-EPS)return null;
  const xy=particlePosition(data,age);
  const u=age/cfg.life,alpha=cfg.opacity*lifeSample(cfg.alphaCurve,u,(1-u)*(1-u))*inherited,size=lerp(initial.size,initial.endSize,lifeSample(cfg.sizeCurve,u,u));
  if(alpha<=0||size<=0)return null;
  const rotation=(cfg.spin||0)*age*DEG+(cfg.shape==='spark'||cfg.mesh?Math.atan2(vy+initial.gravityY*age,vx+initial.gravityX*age):0),c=Math.cos(rotation),s=Math.sin(rotation);
  const a=matrix[0]*c+matrix[2]*s,b=matrix[1]*c+matrix[3]*s,c2=-matrix[0]*s+matrix[2]*c,d=-matrix[1]*s+matrix[3]*c;
  const columns=cfg.columns||1,rows=cfg.rows||1,count=columns*rows;
  const frame=cfg.fps?Math.floor(age*cfg.fps+EPS)%count:Math.min(count-1,Math.floor(u*count));
  const color=rgba(from,to,u,alpha);
  let controls;
  if(cfg.particleLife&&Object.keys(cfg.particleLife).length){
    controls={};
    for(const [key,binding] of Object.entries(cfg.particleLife)){
      const [min,max]=binding.random??[1,1];
      controls[key]=lifeSample(binding.curve,u,0)*lerp(min,max,effectRandom(seed,index,particleLifeChannels[key][3]));
    }
    if(controls.color!==undefined)for(let i=0;i<3;i++)color[i]=lerp(1,color[i],controls.color);
  }
  const mesh=sampleMesh(cfg.mesh);
  if((controls||mesh)&&!fx)fx={params:{...fxDefaults,blend:cfg.blend},time:0};
  return {node,id,age,x:xy.x,y:xy.y,a,b,c:c2,d,size,color,shape:cfg.shape,blend:cfg.blend,z:cfg.z,...(cfg.texture?{texture:cfg.texture,columns,rows,frame}:{}),...(fx?{fx}:{}),...(controls?{controls}:{}),...(mesh?{mesh}:{})};
}

function particleKinematics(cfg,seed,index,x=0,y=0){
  const disk=effectRandom(seed,index,0)*TAU,radius=cfg.radius*Math.sqrt(effectRandom(seed,index,1));
  const angle=(cfg.direction+(effectRandom(seed,index,2)-.5)*cfg.spread)*DEG;
  const speed=cfg.speed*(1-cfg.speedRandom+2*cfg.speedRandom*effectRandom(seed,index,3));
  return {x:x+Math.cos(disk)*radius,y:y+Math.sin(disk)*radius,vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed};
}

const particleHorizon=(cfg,sub)=>cfg.life+Math.max(cfg.particleTrail?.life||0,sub?.horizon||0);
function particleFamily(data,age,draw,claim,hidden,depth=0){
  draw(data,age);
  if(age<data.cfg.life-EPS)return;
  const sub=data.sub;
  if(!sub||hidden?.has(sub.node)||depth>=effectLimits.childDepth)return;
  const nextAge=Math.max(0,age-data.cfg.life);
  if(nextAge>=sub.horizon-EPS)return;
  const death=particlePosition(data,data.cfg.life);
  const matrix=[...data.matrix.slice(0,4),death.x,death.y];
  const seed=Math.floor(effectRandom(data.seed^sub.cfg.seed,data.index,9)*2147483648);
  for(let i=0;i<sub.count;i++){
    if(!claim(sub.cfg))return;
    particleFamily({...sub,...particleKinematics(sub.cfg,seed,i),matrix,id:`${data.id}/death:${i}`,seed,index:i,
      inherited:data.inherited},nextAge,draw,claim,hidden,depth+1);
  }
}

function particleBounds({x,y,size,a,b,c,d,shape,texture,fx,mesh},bound){
  if(mesh){
    for(const v of mesh.vertices)bound(x+size*(a*v.x+c*v.y),y+size*(b*v.x+d*v.y));
  }else if(texture||fx?.params.mainTexture){
    const rx=(Math.abs(a)+Math.abs(c))*size/2,ry=(Math.abs(b)+Math.abs(d))*size/2;bound(x-rx,y-ry);bound(x+rx,y+ry);
  }else if(shape==='spark'){
    for(const [dx,dy] of [[-size/2,0],[0,-size*.12],[size/2,0],[0,size*.12]])bound(x+a*dx+c*dy,y+b*dx+d*dy);
  }else{
    const rx=size/2*Math.hypot(a,c),ry=size/2*Math.hypot(b,d);
    bound(x-rx,y-ry);bound(x+rx,y+ry);
  }
}

function ribbonAt(node,id,cfg,points,bound,time,fx){
  if(points.length<2||points.every(p=>p.width<=0||p.color[3]<=0))return null;
  const sides=[];
  for(let i=0;i<points.length;i++){
    const p=points[i],left=points[Math.max(0,i-1)],right=points[Math.min(points.length-1,i+1)];
    let dx=right.x-left.x,dy=right.y-left.y,len=Math.hypot(dx,dy);
    if(len<1e-6){const next=i+1<points.length?points[i+1]:points[i-1];dx=next.x-p.x;dy=next.y-p.y;len=Math.hypot(dx,dy);}
    const nx=-dy/len*p.width/2,ny=dx/len*p.width/2;
    sides.push([{x:p.x+nx,y:p.y+ny},{x:p.x-nx,y:p.y-ny}]);
  }
  const quads=[];
  for(let i=1;i<points.length;i++){
    const q={points:[sides[i-1][0],sides[i-1][1],sides[i][1],sides[i][0]],colors:[points[i-1].color,points[i-1].color,points[i].color,points[i].color]};
    for(const p of q.points)bound(p.x,p.y);
    quads.push(q);
  }
  if(cfg.texture||fx){
    let length=0;
    for(let i=0;i<points.length;i++){
      if(i)length+=Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y);
      points[i].u=length;
    }
    const phase=(time*(cfg.scroll||0))%1;
    for(const p of points){
      if(fx)p.baseU=p.u/(length||1);
      p.u=p.u/(cfg.tileLength||length||1)+phase;
    }
  }
  return {node,id,blend:cfg.blend,z:cfg.z,points,quads,...(cfg.texture?{texture:cfg.texture}:{}),...(fx?{fx,sides}:{})};
}

function particleTrailAt(data,age,bound,claim){
  const {cfg,node,id,trailMatrixAt,trailHistory}=data,trail=cfg.particleTrail;
  if(!trail)return null;
  const end=Math.min(age,cfg.life),start=Math.max(0,age-trail.life);
  if(end-start<=EPS||!claim(node,trail.samples))return null;
  const points=[],history=[];
  for(let i=0;i<trail.samples;i++){
    const at=lerp(start,end,i/(trail.samples-1));
    const matrix=trailMatrixAt?.(at)||data.matrix;
    const span=Math.sqrt(Math.abs(matrix[0]*matrix[3]-matrix[1]*matrix[2]));
    let xy=particlePosition({...data,matrix},at),scale=span;
    if(trailHistory?.length&&at<=trailHistory.at(-1).age){
      const upper=trailHistory.findIndex(p=>p.age>=at);
      const right=trailHistory[upper],left=trailHistory[Math.max(0,upper-1)];
      const u=right.age===left.age?0:(at-left.age)/(right.age-left.age);
      xy={x:lerp(left.x,right.x,u),y:lerp(left.y,right.y,u)};
      scale=lerp(left.scale,right.scale,u);
    }
    history.push({...xy,age:at,scale});
    const fade=clamp(1-(age-at)/trail.life,0,1);
    const color=rgba(data.from,data.to,at/cfg.life,cfg.opacity*data.inherited*fade*fade);
    const next={...xy,width:trail.width*scale*fade,color};
    const prev=points.at(-1);
    if(prev&&Math.hypot(next.x-prev.x,next.y-prev.y)<1e-6)points.pop();
    points.push(next);
  }
  if(trailMatrixAt)data.trailHistory=history;
  return ribbonAt(node,id+'/trail',{blend:cfg.blend,z:cfg.z-.01},points,bound,0,null);
}

// evaluate(time) -> {matrices: {[nodeId]: affine6}, opacity:{[nodeId]:number}}
export function evaluateEffects(project,animation,time,evaluate,playback=null,source=null,budget={particles:0,points:0}){
  const frame={time,particles:[],ribbons:[],bounds:null,truncated:false};
  if(!animation||!project.bones?.length)return frame;
  const poses=new Map(),at=t=>{
    if(!poses.has(t))poses.set(t,evaluate(t));
    return poses.get(t);
  };
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  const bound=(x,y)=>{minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);};
  const hidden=budget.hidden??hiddenNodeIds(project);
  const stop=source?.emissionEnd??budget.emissionEnd??Infinity;
  const material=node=>{
    const key='node:'+node.id;
    return node.fxMaterial||animation.fxKeys?.[key]?{params:sampleFxMaterial(project,node.fxMaterial,animation,key,time,node.fxInstance),time}:null;
  };
  let emitters;
  function children(cfg,depth=0){
    if(!cfg.subEmitter||depth>=effectLimits.childDepth)return null;
    emitters??=new Map(project.bones.filter(node=>node.kind==='emitter').map(node=>[node.id,node]));
    const node=emitters.get(cfg.subEmitter.target);
    if(!node||hidden.has(node.id))return null;
    const child={...emitterDefaults,...node.emitter};
    const sub=children(child,depth+1);
    return {node:node.id,cfg:child,initial:child,count:cfg.subEmitter.count,fx:material(node),sub,
      from:colorValue(child.color),to:colorValue(child.endColor),horizon:particleHorizon(child,sub)};
  }
  const trailPoints=new Map();
  const claimTrail=(id,count)=>{
    const used=trailPoints.get(id)||0;
    if(used+count>effectLimits.pointsPerNode||budget.points+count>effectLimits.points){frame.truncated=true;return false;}
    trailPoints.set(id,used+count);budget.points+=count;return true;
  };
  const drawParticle=(data,age)=>{
    const p=particleAt(data,age);
    if(p){frame.particles.push(p);particleBounds(p,bound);}
    const ribbon=particleTrailAt(data,age,bound,claimTrail);
    if(ribbon)frame.ribbons.push(ribbon);
  };
  const claimChild=cfg=>{
    const triangles=cfg.mesh?cfg.mesh.triangles.length/3:0;
    if((budget.childParticles||0)>=effectLimits.childParticles||budget.particles>=effectLimits.particles||
      (budget.meshTriangles||0)+triangles>effectLimits.meshTriangles){frame.truncated=true;return false;}
    budget.childParticles=(budget.childParticles||0)+1;budget.particles++;
    if(triangles)budget.meshTriangles=(budget.meshTriangles||0)+triangles;
    return true;
  };
  for(const node of project.bones){
    if(!['emitter','trail'].includes(node.kind)||hidden.has(node.id))continue;
    const windows=animation.effects?.[node.id];
    if(!windows?.length)continue;
    const capture=playback?.track(node.id,source);
    const current=at(time),inherited=current.opacity[node.id]??1;
    if(inherited<=0)continue;
    const properties=animation.propertyTracks?.[node.id]?createPropertySampler(animation,node):null;
    const baseConfig={...(node.kind==='emitter'?emitterDefaults:trailDefaults),...node[node.kind]};
    const cfg=properties?properties.apply(baseConfig,time,'current'):baseConfig;
    if(cfg.opacity<=0)continue;
    const fx=material(node);
    const sub=node.kind==='emitter'?children(cfg):null,horizon=particleHorizon(cfg,sub);
    const from=colorValue(cfg.color),to=colorValue(cfg.endColor);
    let nodeParticles=0,nodePoints=0;
    for(let wi=0;wi<windows.length;wi++){
      const window=windows[wi],cutoff=window.cutoff??animation.duration;
      if(time<window.start-EPS||time>=cutoff-EPS||window.start>=stop-EPS)continue;
      const w=window.end>stop?{...window,end:stop}:window;
      if(node.kind==='emitter'){
        const triangles=cfg.mesh?cfg.mesh.triangles.length/3:0;
        const capacity=()=>Math.max(0,Math.min(effectLimits.particlesPerNode-nodeParticles,effectLimits.particles-budget.particles,
          triangles?Math.floor((effectLimits.meshTriangles-(budget.meshTriangles||0))/triangles):Infinity));
        const emit=(kind,n,birth)=>{
          // Charge attempted samples as well as visible results. Zero-sized
          // births must not bypass the work limit in overlapping windows.
          nodeParticles++;budget.particles++;
          if(triangles)budget.meshTriangles=(budget.meshTriangles||0)+triangles;
          // Schedule copying changes the order of decimal additions. Treat a
          // nanosecond-wide clock boundary consistently on both runtimes.
          const rawAge=time-birth,age=Math.max(0,rawAge);
          if(rawAge < -EPS||age>=horizon-EPS)return;
          // Initial particle parameters belong to its birth, while an emitter
          // opacity key fades all currently living particles together.
          const initialCfg=properties?properties.apply(cfg,birth,'birth'):cfg;
          const index=kind==='burst'?n+1048576:n;
          const seed=Number.isFinite(budget.seed)?budget.seed:cfg.seed;
          const pose=cfg.space==='local'?(age>=cfg.life-EPS?at(birth+cfg.life):current):at(birth);
          let matrix=pose.matrices[node.id],worldMatrix;
          if(!matrix)return;
          if(cfg.space==='world'&&pose.world){
            worldMatrix=budget.toWorld(pose.world,matrix);
            matrix=budget.projectWorld(worldMatrix);
          }
          const data={node:node.id,id:`${node.id}:${wi}:${kind}:${n}`,matrix,...particleKinematics(initialCfg,seed,index,node.x,node.y),
            initial:initialCfg,cfg,from,to,inherited,fx,seed,index,worldMatrix,sub};
          if(cfg.particleTrail&&cfg.space==='local')data.trailMatrixAt=t=>at(birth+t).matrices[node.id];
          const before=frame.particles.length;
          particleFamily(data,age,drawParticle,claimChild,hidden);
          delete data.trailMatrixAt;
          if(sub||cfg.particleTrail||frame.particles.length>before)capture?.push({data,age,remaining:Math.min(horizon-age,(w.cutoff??Infinity)-time)});
        };
        if(time-w.start<horizon-EPS){
          const count=Math.min(cfg.burst,capacity());
          if(count<cfg.burst)frame.truncated=true;
          for(let n=0;n<count;n++)emit('burst',n,w.start);
        }
        if(properties?.has('emitter.rate')){
          const scheduled=properties.rateBirths(w,time,horizon,capacity());
          if(scheduled.truncated)frame.truncated=true;
          for(const birth of scheduled.births)emit('rate',birth.index,birth.time);
        }else if(cfg.rate>0&&w.end>w.start){
          const first=Math.max(0,Math.floor((time-horizon-w.start+EPS)*cfg.rate)+1);
          const last=Math.min(Math.floor((time-w.start+EPS)*cfg.rate),Math.ceil((w.end-w.start-EPS)*cfg.rate)-1);
          const count=Math.max(0,last-first+1),take=Math.min(count,capacity());
          if(take<count)frame.truncated=true;
          for(let n=last-take+1;n<=last;n++)emit('rate',n,w.start+n/cfg.rate);
        }
      }else{
        const start=Math.max(w.start,time-cfg.life),end=Math.min(w.end,time);
        if(end-start<=EPS)continue;
        const available=Math.min(effectLimits.pointsPerNode-nodePoints,effectLimits.points-budget.points);
        if(available<cfg.samples){frame.truncated=true;continue;}
        // Stationary trails collapse to no geometry, but still cost sampling.
        nodePoints+=cfg.samples;budget.points+=cfg.samples;
        const points=[],history=capture?[]:null;
        for(let i=0;i<cfg.samples;i++){
          const t=lerp(start,end,i/(cfg.samples-1)),m=at(t).matrices[node.id];
          if(!m)continue;
          const initialCfg=properties?properties.apply(cfg,t,'birth'):cfg;
          const base=cfg.point==='tip'?{x:node.tipX,y:node.tipY}:node;
          const p=point(m,base.x+initialCfg.offsetX,base.y+initialCfg.offsetY),u=clamp((time-t)/cfg.life,0,1);
          const alpha=cfg.opacity*(1-u)*(1-u)*inherited;
          const scale=Math.sqrt(Math.abs(m[0]*m[3]-m[1]*m[2]));
          const width=lerp(initialCfg.width,initialCfg.endWidth,u)*scale;
          const next={...p,width,color:rgba(from,to,u,alpha)};
          const old=points.at(-1);
          if(old&&Math.hypot(old.x-p.x,old.y-p.y)<1e-6){points.pop();history?.pop();}
          points.push(next);
          history?.push({...p,age:time-t,width:initialCfg.width*scale,endWidth:initialCfg.endWidth*scale});
        }
        const ribbon=ribbonAt(node.id,`${node.id}:${wi}`,cfg,points,bound,time,fx);
        if(!ribbon)continue;
        frame.ribbons.push(ribbon);
        capture?.push({data:{node:node.id,id:ribbon.id,cfg,from,to,inherited,time,fx},history,remaining:Math.min(cfg.life-history.at(-1).age,(w.cutoff??Infinity)-time)});
      }
    }
  }
  if(minX!==Infinity)frame.bounds={x:minX,y:minY,width:maxX-minX,height:maxY-minY,minX,minY,maxX,maxY};
  return frame;
}

// A live preview owns only the most recent visible births and path samples.
// Stopping seals their transforms. No old clip, texture or scene is retained.
export function createEffectPlayback(){
  let active=new Map(),next=new Map(),tails=[],clock=0,wall=0,serial=0,stopped=false;
  const elapsed=item=>((item.independent?wall:clock)-item.at)*item.rate;
  function retire(group){
    const prefix=`tail${++serial}/`;
    for(const item of group.items)tails.push({...item,prefix,at:group.at,independent:group.independent,rate:group.rate});
  }
  function stop(){
    for(const group of active.values())retire(group);
    active.clear();next.clear();stopped=true;
  }
  function interrupt(){stop();stopped=false;}
  function clear(){active.clear();next.clear();tails=[];clock=wall=0;stopped=false;}
  function advance(dt,realDt=dt){
    if(Number.isFinite(dt)&&dt>0)clock+=dt;
    if(Number.isFinite(realDt)&&realDt>0)wall+=realDt;
    tails=tails.filter(t=>elapsed(t)<t.remaining-EPS);
  }
  function track(node,source){
    const {owner='',independent=false,rate=1}=source||{};
    const group={owner,independent,rate,at:independent?wall:clock,items:[]};
    next.set(node,group);
    return group.items;
  }
  function finish(frame,hidden,projectWorld){
    for(const [node,group] of active)if(!hidden?.has(node)&&next.get(node)?.owner!==group.owner)retire(group);
    active=next;next=new Map();
    if(!tails.length)return frame;
    const bounds=frame.bounds,counts=new Map(),pathCounts=new Map();
    let minX=bounds?.minX??Infinity,minY=bounds?.minY??Infinity,maxX=bounds?.maxX??-Infinity,maxY=bounds?.maxY??-Infinity;
    const bound=(x,y)=>{minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);};
    let points=0,children=0,triangles=frame.particles.reduce((total,p)=>total+(p.mesh?.triangles.length||0),0);
    for(const p of frame.particles)counts.set(p.node,(counts.get(p.node)||0)+1);
    for(const r of frame.ribbons){pathCounts.set(r.node,(pathCounts.get(r.node)||0)+r.points.length);points+=r.points.length;}
    const claimTrail=(id,count)=>{
      const used=pathCounts.get(id)||0;
      if(points+count>effectLimits.points||used+count>effectLimits.pointsPerNode){frame.truncated=true;return false;}
      points+=count;pathCounts.set(id,used+count);return true;
    };
    // New emissions have priority. Discard excess retired items permanently
    // so they cannot reappear when a rendering budget frees up later.
    const kept=[];
    for(let i=tails.length-1;i>=0;i--){
      const item=tails[i],{data,history,prefix}=item,dt=elapsed(item);
      if(dt>=item.remaining-EPS||hidden?.has(data.node))continue;
      const {node,cfg,from,to,inherited}=data;
      const fx=data.fx?{...data.fx,time:data.fx.time+dt}:null;
      if(history){
        if(!claimTrail(node,history.length))continue;
        const path=history.map(p=>{
          const u=clamp((p.age+dt)/cfg.life,0,1);
          return {x:p.x,y:p.y,width:lerp(p.width,p.endWidth,u),color:rgba(from,to,u,cfg.opacity*(1-u)*(1-u)*inherited)};
        });
        const ribbon=ribbonAt(node,prefix+data.id,cfg,path,bound,data.time+dt,fx);
        if(!ribbon)continue;
        frame.ribbons.push(ribbon);
      }else{
        const matrix=data.worldMatrix&&projectWorld?projectWorld(data.worldMatrix):data.matrix;
        const draw=(member,age)=>{
          const ribbon=particleTrailAt(member,age,bound,claimTrail);
          if(ribbon){ribbon.id=prefix+ribbon.id;frame.ribbons.push(ribbon);}
          const p=particleAt(member,age);
          if(!p)return;
          const count=counts.get(p.node)||0,cost=p.mesh?.triangles.length||0;
          if(count>=effectLimits.particlesPerNode||frame.particles.length>=effectLimits.particles||
            triangles+cost>effectLimits.meshTriangles){frame.truncated=true;return;}
          triangles+=cost;
          p.id=prefix+p.id;frame.particles.push(p);counts.set(p.node,count+1);particleBounds(p,bound);
        };
        particleFamily({...data,fx,matrix},item.age+dt,draw,()=>{
          if(children<effectLimits.childParticles){children++;return true;}
          frame.truncated=true;return false;
        },hidden);
      }
      kept.push(item);
    }
    tails=kept.reverse();
    if(minX!==Infinity)frame.bounds={minX,minY,maxX,maxY,x:minX,y:minY,width:maxX-minX,height:maxY-minY};
    return frame;
  }
  return {track,finish,stop,interrupt,clear,advance,get stopped(){return stopped;},get draining(){return tails.length>0;}};
}

const css=(c,a=c[3])=>`rgba(${Math.round(c[0]*255)},${Math.round(c[1]*255)},${Math.round(c[2]*255)},${a})`;
function ribbonTriangle(ctx,pattern,p,q,r,u,v,du,dv,alpha){
  if(Math.abs(du)<1e-7||alpha<=0)return;
  const a=(q.x-p.x)/du,b=(q.y-p.y)/du,c=(r.x-p.x)/dv,d=(r.y-p.y)/dv;
  if(Math.abs(a*d-b*c)<1e-10)return;
  ctx.save();ctx.globalAlpha*=alpha;ctx.transform(a,b,c,d,p.x-a*u-c*v,p.y-b*u-d*v);
  ctx.fillStyle=pattern;ctx.beginPath();ctx.moveTo(u,v);ctx.lineTo(u+du,v);ctx.lineTo(u,v+dv);ctx.closePath();ctx.fill();ctx.restore();
}

function drawMaterialEffect(ctx,item,images,cache,missing){
  const {fx,texture}=item;
  const shape=!item.quads&&!item.mesh&&!texture&&!fx.params.mainTexture?item.shape:null;
  const img=images?.[texture];
  let rect;
  if(!item.quads&&img&&!fx.params.mainTexture){
    if(item.mesh?.rect){
      const {x,y,width,height}=item.mesh.rect;
      rect=[x,y,width,height];
    }else{
      const w=(img.naturalWidth||img.width)/item.columns,h=(img.naturalHeight||img.height)/item.rows;
      rect=[(item.frame%item.columns)*w,Math.floor(item.frame/item.columns)*h,w,h];
    }
  }
  let params=fx.params;
  const controls=item.controls;
  if(controls){
    const {mainX=0,mainY=0,intensity=1,progress=0}=controls;
    params={...params,mainX:params.mainX+mainX,mainY:params.mainY+mainY,intensity:params.intensity*intensity,
      progress:clamp(params.progress+progress,0,1),dissolve:params.dissolve==='off'&&progress>0?'direction':params.dissolve};
    cache=null;
  }
  const key=rect?item.frame:-1;
  let shaders=cache?.get(fx);
  if(!shaders&&cache)cache.set(fx,shaders=new Map());
  if(shaders&&!shaders.has(key))shaders.set(key,fxShader(ctx,images,fx.params,fx.time,{texture,rect,shape,missing}));
  const shade=shaders?shaders.get(key):fxShader(ctx,images,params,fx.time,{texture,rect,shape,missing});
  if(!shade)return 0;
  ctx.save();ctx.globalCompositeOperation=fxComposite(fx.params.blend);
  let submitted;
  if(item.quads){
    const uv=[],triangles=[],colors=[];
    for(const [index,p] of item.points.entries()){
      uv.push({x:p.baseU,y:0,lengthX:p.u},{x:p.baseU,y:1,lengthX:p.u});
      colors.push(p.color,p.color);
      if(index+1<item.points.length){const i=2*index;triangles.push([i,i+1,i+2],[i+1,i+3,i+2]);}
    }
    submitted=drawFxMesh(ctx,{uv,triangles,colors},item.sides.flat(),shade);
  }else{
    const r=item.size/2;
    ctx.transform(item.a,item.b,item.c,item.d,item.x,item.y);
    if(item.mesh){
      submitted=drawFxMesh(ctx,item.mesh,item.mesh.vertices.map(v=>({x:v.x*item.size,y:v.y*item.size})),shade,item.color);
    }else submitted=drawFxMesh(ctx,fxQuad,[{x:-r,y:-r},{x:r,y:-r},{x:r,y:r},{x:-r,y:r}],shade,item.color);
  }
  ctx.restore();
  return submitted;
}

export function drawEffect(ctx,item,images,cache,missing){
  if(item.fx)return drawMaterialEffect(ctx,item,images,cache,missing);
  let triangles=0;
  ctx.save();ctx.globalCompositeOperation=item.blend==='add'?'lighter':'source-over';
  if(item.quads){
    triangles=item.quads.length*2;
    const img=images?.[item.texture],pattern=item.texture&&img?.width&&ctx.createPattern(img,'repeat');
    for(let i=0;i<item.quads.length;i++){
      const q=item.quads[i],a=item.points[i],b=item.points[i+1];
      if(pattern){
        const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,du=(b.u-a.u)*w,[p0,p1,p2,p3]=q.points;
        const alpha=(a.color[3]+b.color[3])/2;
        ribbonTriangle(ctx,pattern,p0,p3,p1,a.u*w,0,du,h,alpha);
        ribbonTriangle(ctx,pattern,p2,p1,p3,b.u*w,h,-du,-h,alpha);continue;
      }
      const g=ctx.createLinearGradient(a.x,a.y,b.x,b.y);
      g.addColorStop(0,css(a.color));g.addColorStop(1,css(b.color));ctx.fillStyle=g;
      ctx.beginPath();q.points.forEach((p,j)=>j?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.fill();
    }
  }else{
    ctx.transform(item.a,item.b,item.c,item.d,item.x,item.y);
    const r=item.size/2;
    const image=images?.[item.texture];
    if(item.texture&&image?.width){
      triangles=2;
      const w=(image.naturalWidth||image.width)/item.columns,h=(image.naturalHeight||image.height)/item.rows;
      ctx.globalAlpha*=item.color[3];ctx.drawImage(image,(item.frame%item.columns)*w,Math.floor(item.frame/item.columns)*h,w,h,-r,-r,item.size,item.size);
    }else if(item.shape==='glow'){
      const g=ctx.createRadialGradient(0,0,0,0,0,r);
      for(const [at,a] of [[0,1],[.2,.82],[.55,.26],[1,0]])g.addColorStop(at,css(item.color,item.color[3]*a));
      ctx.fillStyle=g;ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.fill();
    }else if(item.shape==='spark'){
      triangles=2;
      ctx.fillStyle=css(item.color);ctx.beginPath();ctx.moveTo(-r,0);ctx.lineTo(0,-item.size*.12);ctx.lineTo(r,0);ctx.lineTo(0,item.size*.12);ctx.closePath();ctx.fill();
    }else{
      ctx.fillStyle=css(item.color);ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.fill();
    }
  }
  ctx.restore();
  return triangles;
}

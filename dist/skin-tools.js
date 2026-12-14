import {gradientSkin,makeSkin} from './skin-weights.js';
import {samplePose,getLayerTriangles,getLayerVertices,getLayerMatrix,computeBoneMatrices,isHiddenTransform} from './engine.js';
import {resolveImageLayer} from './image-tracks.js';
import {layerMask,surfaceFrame} from './mesh-motion.js';
import {isSpatialNode,isInstanceChild,hiddenNodeIds} from './scene-guards.js';

/**
 * Check whether a node is an explicitly compatible bone / deformation controller.
 * Bone pickers exclude non-spatial Node, particle/trail emitters, read-only linked
 * descendants, and arbitrary unrelated image/socket nodes.
 */
export function isBoneControllerNode(node,{ownerId=null,extraIds=null}={}){
  if(!node||!isSpatialNode(node)||isInstanceChild(node))return false;
  const kind=node.kind||'bone';
  if(kind==='emitter'||kind==='trail')return false;
  if(kind==='bone'||kind==='group')return true;
  if(ownerId&&node.id===ownerId)return true;
  if(extraIds&&extraIds.has(node.id))return true;
  return false;
}

/** List compatible influence bones/controllers for a skinned sprite layer. */
export function listSkinInfluenceNodes(project,layer=null){
  const extraIds=new Set();
  for(const vertex of layer?.skin?.weights||[])for(const entry of vertex||[])if(entry?.bone)extraIds.add(entry.bone);
  const ownerId=layer?.bone||null;
  return (project?.bones||[]).filter(node=>isBoneControllerNode(node,{ownerId,extraIds}));
}

/** List valid parent nodes for rig / cut-out bone parenting (no particles/trails or arbitrary unrelated sprites). */
export function listRigParentNodes(project,{excludeIds=null,ownerId=null}={}){
  const blocked=excludeIds instanceof Set?excludeIds:new Set(excludeIds||[]);
  return (project?.bones||[]).filter(node=>{
    if(!node||isInstanceChild(node)||blocked.has(node.id))return false;
    const kind=node.kind||'bone';
    if(kind==='emitter'||kind==='trail')return false;
    if(kind==='bone'||kind==='group'||kind==='node')return true;
    return Boolean(ownerId&&node.id===ownerId);
  });
}

export function softParts(project){
  return project.layers.filter(l=>{
    const bone=project.bones.find(b=>b.id===l.bone);
    if(l.surface||l.visible===false||l.locked||!bone?.parent||bone.locked)return false;
    if(l.rigRole)return ['hair','cloth','cape'].includes(l.rigRole);
    return /后发|长发|头发|发丝|马尾|头纱|衣摆|裙摆|披风|披肩|飘带|裙子|hair|veil|skirt|cape|ribbon|scarf/i.test(l.name+' '+l.id)&&!/脸|面部|头部|face|head\b/i.test(l.name);
  });
}
export function skinPreset(project,l){
  const bone=project.bones.find(b=>b.id===l.bone);
  if(!isSpatialNode(bone))throw Error('蒙皮附件需要绑定到 Node2D 或其派生节点。');
  const parent=project.bones.find(b=>b.id===bone.parent);
  // Do not paint a logical Node, particle/trail, or unrelated image node.
  // An independent image starts rigid until a compatible joint controller is chosen.
  const anchor=isBoneControllerNode(parent,{ownerId:l.bone})?parent.id:undefined;
  const angle=(l.rotation||0)*Math.PI/180,dx=bone.tipX-bone.x,dy=bone.tipY-bone.y;
  const X=dx*Math.cos(angle)+dy*Math.sin(angle),Y=dy*Math.cos(angle)-dx*Math.sin(angle);
  const axis=Math.abs(X)>Math.abs(Y)?(X>0?'right':'left'):(Y>0?'down':'up');
  const cols=Math.max(3,Math.round(8*l.width/Math.max(l.width,l.height)));
  const rows=Math.max(3,Math.round(8*l.height/Math.max(l.width,l.height)));
  return {anchor,axis,cols,rows,start:.16,end:.88};
}
export function initialSkin(project,l){
  const {anchor,axis,cols,rows,start,end}=skinPreset(project,l);
  return anchor?gradientSkin(l,cols,rows,anchor,axis,start,end):makeSkin(l,cols,rows);
}
// Convert screen-picked character-space points through the active mesh, including folded triangles.
export function layerUV(project,pose,l,p,matrices=null){
  matrices??=computeBoneMatrices(project,pose);
  if(isHiddenTransform(matrices,l.bone))return null;
  if(l.surface?.mask||pose?.[surfaceFrame]?.masks?.has(l.id)){
    const mask=layerMask(l,pose,matrices);
    if(mask){
      let inside=false;
      for(let i=0,j=mask.length-1;i<mask.length;j=i++){
        const a=mask[i],b=mask[j];
        if((a.y>p.y)!==(b.y>p.y)&&p.x<a.x+(p.y-a.y)*(b.x-a.x)/(b.y-a.y))inside=!inside;
      }
      if(!inside)return null;
    }
  }
  if(!l.skin&&!l.surface){
    l=resolveImageLayer(project,l,pose);
    const m=getLayerMatrix(project,pose,l,matrices),det=m[0]*m[3]-m[1]*m[2];if(Math.abs(det)<1e-8)return null;
    const px=p.x-m[4],py=p.y-m[5];
    const u=(m[3]*px-m[2]*py)/det/l.width,v=(-m[1]*px+m[0]*py)/det/l.height;
    return u>=0&&v>=0&&u<=1&&v<=1?{u,v}:null;
  }
  const {cols,rows}=l.skin||{},grid=cols+1,points=getLayerVertices(project,pose,l,matrices);
  const tris=l.surface?.triangles||getLayerTriangles(l.skin);
  for(let t=tris.length-1;t>=0;t--){
    const tri=tris[t],[a,b,c]=tri.map(i=>points[i]),x=b.x-a.x,y=b.y-a.y,r=c.x-a.x,s=c.y-a.y,det=x*s-y*r;
    if(Math.abs(det)<1e-9)continue;
    const wb=((p.x-a.x)*s-(p.y-a.y)*r)/det,wc=(x*(p.y-a.y)-y*(p.x-a.x))/det,wa=1-wb-wc;
    if(Math.min(wa,wb,wc)<-1e-7)continue;
    const w=[wa,wb,wc],mix=fn=>tri.reduce((n,i,k)=>n+w[k]*fn(i),0);
    if(l.surface)return {u:mix(i=>l.surface.uv[i].x),v:mix(i=>l.surface.uv[i].y)};
    return {u:mix(i=>i%grid)/cols,v:mix(i=>Math.floor(i/grid))/rows};
  }
  return null;
}

export function foldedCount(skin,vertices){
  let count=0;
  for(const [i,j,k] of getLayerTriangles(skin)){
    const a=vertices[i],b=vertices[j],c=vertices[k];
    if((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)<=0)count++;
  }
  return count;
}
export async function scanFolds(p,{rate=60,signal,report=()=>{},yieldFrame=()=>new Promise(r=>setTimeout(r,0))}={}){
  if(!Number.isInteger(rate)||rate<1||rate>120)throw Error('采样率应在 1 到 120 之间。');
  const hidden=hiddenNodeIds(p);
  const layers=p.layers.filter(l=>l.skin&&l.visible!==false&&!hidden.has(l.bone)&&!l.locked&&l.opacity!==0);
  const total=p.animations.reduce((n,a)=>n+1+Math.ceil(a.duration*rate),0);
  if(!Number.isSafeInteger(total)||total>250000)throw Error('动作总时长超出检查范围，请缩短动作后再试。');
  if(!layers.length)throw Error('还没有可检查的柔性图层。');
  const result={samples:0,layerCount:layers.length,foldFrames:0,regions:[],triangles:0};
  let last=performance.now();
  for(const a of p.animations){
    const end=Math.ceil(a.duration*rate),ranges=new Map();
    for(let i=0;i<=end;i++){
      if(signal?.aborted)return null;
      const time=Math.min(i/rate,a.duration),pose=samplePose(p,a,time);
      result.samples++;
      let bad=false;
      for(const l of layers){
        const n=foldedCount(l.skin,getLayerVertices(p,pose,l));
        result.triangles+=l.skin.rows*l.skin.cols*2;
        if(!n){ranges.delete(l.id);continue;}
        bad=true;
        let range=ranges.get(l.id);
        if(!range){
          range={layerId:l.id,animationId:a.id,time,count:n,start:time,end:time};
          ranges.set(l.id,range);if(result.regions.length<500)result.regions.push(range);
        }
        range.end=time;
        if(n>range.count){range.time=time;range.count=n;}
      }
      if(bad)result.foldFrames++;
      if(performance.now()-last>16){report(result.samples,total);await yieldFrame();last=performance.now();}
    }
  }
  return result;
}

// Set an exact influence, preserving the ratios between remaining bones.
export function setInfluence(skin,index,bone,amount,fallback){
  if(!Number.isInteger(index)||!skin.weights[index]||!Number.isFinite(amount)||amount<0||amount>1||!bone||!fallback||bone===fallback)
    throw Error('请选择有效顶点和权重。');
  let rest=skin.weights[index].filter(w=>w.bone!==bone).sort((a,b)=>b.weight-a.weight);
  if(!rest.length)rest=[{bone:fallback,weight:1}];
  if(amount>0)rest=rest.slice(0,3);
  const sum=rest.reduce((s,w)=>s+w.weight,0),weights=skin.weights.slice();
  weights[index]=[...(amount>0?[{bone,weight:amount}]:[]),...(amount<1?rest.map(w=>({bone:w.bone,weight:(w.weight/sum)*(1-amount)})):[])];
  return {...skin,weights};
}

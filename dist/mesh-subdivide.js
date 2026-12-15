import {meshSampleTimes,weightProblem,winding} from './mesh-audit.js';
import {getLayerVertices} from './engine.js';
import {sampleEditorPose} from './node-transform.js';
import {applyLayerSwapsToProject} from './animation-blend.js';
import {isSpatialNode} from './scene-guards.js';

const area=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);

// A new point inherits each influence in barycentric proportion. Combining
// coincident bones requires averaging their positions by contribution, too.
function insert(s,q){
  for(const [face,tri] of s.triangles.entries()){
    const [a,b,c]=tri.map(i=>s.uv[i]),det=area(a,b,c);
    if(Math.abs(det)<1e-10)continue;
    const mix=[area(q,b,c),area(a,q,c),area(a,b,q)].map(x=>x/det);
    if(!mix.every(Number.isFinite)||Math.min(...mix)<1e-5)continue;
    const row=new Map();
    tri.forEach((i,j)=>{
      for(const w of s.weights[i]){
        const r=row.get(w.bone)||{bone:w.bone,x:0,y:0,weight:0},v=mix[j]*w.weight;
        r.x+=w.x*v;r.y+=w.y*v;r.weight+=v;if(v>0)row.set(w.bone,r);
      }
    });
    const index=s.uv.length;
    s.weights.push([...row.values()].map(w=>({...w,x:w.x/w.weight,y:w.y/w.weight})));
    s.uv.push(q);s.triangles.splice(face,1,...tri.map((i,j)=>[i,tri[(j+1)%3],index]));
    delete s.region;return {index,face,tri,mix};
  }
  throw Error('请在三角形内部加点，避开边线。');
}

export function splitFace(s,q){return insert(s,q).index;}

// Deform values are pairs per influence in storage order, including zero
// weights. A bone may occur more than once even within the same vertex.
function migration(doc,original,surface,next,{tri,mix,index}){
  const bones=new Set(doc.bones.filter(isSpatialNode).map(n=>n.id)),starts=[];
  let count=0;
  for(const [i,row] of surface.weights.entries()){
    const issue=weightProblem(row,bones);
    if(issue)throw Error('顶点 #'+i+' · '+issue);
    const old=original.weights[i];
    if(old&&(old.length!==row.length||old.some((w,j)=>w.bone!==row[j].bone)))throw Error('原有影响骨顺序无法对应。');
    starts.push(count);count+=row.length*2;
  }
  const row=next.weights[index],byBone=new Map(row.map((w,j)=>[w.bone,j]));
  const contributions=[];
  tri.forEach((i,k)=>{
    surface.weights[i].forEach(({weight,bone},j)=>{
      if(!weight)return;
      const target=byBone.get(bone);
      if(target===undefined)throw Error('无法对应影响骨 '+bone);
      contributions.push({from:starts[i]+j*2,to:target*2,ratio:mix[k]*weight/row[target].weight});
    });
  });
  return key=>{
    if(key.values?.length!==count||!key.values.every(Number.isFinite))throw Error('变形键长度或数值与网格不符。');
    const pairs=Array(row.length*2).fill(0);
    for(const {from,to,ratio} of contributions){
      pairs[to]+=key.values[from]*ratio;
      pairs[to+1]+=key.values[from+1]*ratio;
    }
    if(!pairs.every(Number.isFinite))throw Error('变形偏移超限。');
    return {...key,values:key.values.concat(pairs)};
  };
}

function withKeys(clip,id,keys){
  const motion=clip.meshMotion;
  return keys?{...clip,meshMotion:{...motion,deform:{...motion.deform,[id]:keys}}}:clip;
}

// Nothing is written to the document or the previous draft until every
// action has passed both the position and winding checks.
export async function splitAnimated(doc,layer,q,{surface=layer.surface,tracks=new Map(),progress,limit=1e-4}={}){
  const next=structuredClone(surface),split=insert(next,q);
  const {index,tri,mix,face}=split,updated=new Map();
  const extend=migration(doc,layer.surface,surface,next,split);
  let maxError=0,samples=0,checkpoint=performance.now();
  for(const clip of doc.animations){
    const keys=tracks.get(clip.id)??clip.meshMotion?.deform[layer.id];
    const expanded=keys?.map(extend);
    if(expanded)updated.set(clip.id,expanded);
    const before=withKeys(clip,layer.id,keys),after=withKeys(clip,layer.id,expanded);
    const view=applyLayerSwapsToProject(doc,clip.appearance,clip.layerSwaps);
    const displayed=view.layers.find(l=>l.id===layer.id);
    const original={...displayed,surface},candidate={...displayed,surface:next};
    for(const time of meshSampleTimes(clip)){
      if(progress&&performance.now()-checkpoint>12){
        if(await progress(clip,time)===false)return null;
        checkpoint=performance.now();
      }
      const points=getLayerVertices(view,sampleEditorPose(view,before,time),original);
      const changed=getLayerVertices(view,sampleEditorPose(view,after,time),candidate);
      if(!points.length||!changed[index])throw Error('当前附件无法取样。');
      const at=axis=>tri.reduce((sum,i,k)=>sum+points[i][axis]*mix[k],0);
      let error=Math.hypot(changed[index].x-at('x'),changed[index].y-at('y'));
      for(let i=0;i<points.length;i++)error=Math.max(error,Math.hypot(points[i].x-changed[i].x,points[i].y-changed[i].y));
      if(!Number.isFinite(error)||error>limit)throw Error(clip.name+' · '+time+' s 加点前后位置偏差超限。');
      const sign=winding(...tri.map(i=>points[i]));
      for(let j=0;j<3;j++){
        const child=next.triangles[face+j];
        if(winding(...child.map(i=>changed[i]))!==sign)throw Error(clip.name+' · '+time+' s 加点导致翻面或退化。');
      }
      samples++;maxError=Math.max(maxError,error);
    }
  }
  return {surface:next,tracks:updated,index,maxError,samples};
}

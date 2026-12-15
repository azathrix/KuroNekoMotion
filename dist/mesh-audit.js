import {computeBoneMatrices,getLayerVertices} from './engine.js';
import {sampleEditorPose} from './node-transform.js';
import {layerDepth,surfaceFrame} from './mesh-motion.js';
import {applyLayerSwapsToProject} from './animation-blend.js';
import {hiddenNodeIds} from './scene-guards.js';
import {sampleTimes} from './motion-compare.js';

// Also sample the displayed motion between sparse transform keys.
export function meshSampleTimes(clip){
  const times=new Set(sampleTimes(clip));
  for(let i=1;i/60<clip.duration;i++)times.add(i/60);
  return [...times].sort((a,b)=>a-b);
}

const det=m=>m[0]*m[3]-m[1]*m[2];
const length2=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
export function winding(a,b,c){
  const area=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  return Math.abs(area)>1e-9*Math.max(1,length2(a,b),length2(b,c),length2(c,a))?Math.sign(area):0;
}

export function weightProblem(row,bones){
  if(!Array.isArray(row)||!row.length)return '缺少权重';
  let sum=0;
  for(const w of row){
    if(!w||!bones.has(w.bone))return '影响骨缺失';
    if(![w.x,w.y,w.weight].every(Number.isFinite)||w.weight<0||w.weight>1)return '权重或绑定位置越界';
    sum+=w.weight;
  }
  // Imported meshes may round individual weights to five decimal places.
  return Math.abs(sum-1)>1e-4?'权重和异常 '+sum.toFixed(5):null;
}

function prepare(doc,layer,bones,base){
  const {weights,triangles,uv}=layer.surface,problems=[],starts=[];
  let k=0;
  for(let i=0;i<uv.length;i++){
    const message=weightProblem(weights[i],bones);
    if(message)problems.push({kind:'weight',message,vertex:i,triangle:triangles.findIndex(t=>t.includes(i))});
    starts.push(k);k+=2*(weights[i]?.length||0);
  }
  if(problems.length)return {layer,problems};
  const bind=getLayerVertices(doc,{},layer,base);
  const faces=triangles.map(tri=>({
    tri,orientation:winding(...tri.map(i=>bind[i])),
    influences:[...new Set(tri.flatMap(i=>weights[i].filter(w=>w.weight>0).map(w=>w.bone)))]
  }));
  return {layer,problems,faces,starts,parent:bones.get(layer.bone).parent};
}

function dominantVertex(tri,starts,weights,offsets){
  let selected=tri[0],max=0;
  if(offsets)for(const i of tri){
    let j=starts[i],d=0;
    for(const w of weights[i]){d+=w.weight*Math.hypot(offsets[j],offsets[j+1]);j+=2;}
    if(d>max){max=d;selected=i;}
  }
  return selected;
}

// Compare handedness with the setup of each influence, then account for the
// slot delta applied *after* skinning. Uniform mirroring is not a fold.
export async function auditMeshes(project,{clipId,progress}={}){
  const hits=[],hidden=hiddenNodeIds(project),base=computeBoneMatrices(project);
  const bones=new Map(project.bones.map(b=>[b.id,b]));
  let samples=0,mirrored=0,checkpoint=performance.now();
  for(const clip of project.animations){
    if(clipId&&clip.id!==clipId)continue;
    const doc=applyLayerSwapsToProject(project,clip.appearance,clip.layerSwaps);
    const layers=doc.layers.filter(l=>l.surface&&!l.instanceOwner&&l.visible!==false&&!hidden.has(l.bone))
      .map(l=>prepare(doc,l,bones,base));
    if(!layers.length)continue;
    const seen=new Set();
    for(const time of meshSampleTimes(clip)){
      if(progress&&performance.now()-checkpoint>12){
        if(await progress(clip,time)===false)return null;
        checkpoint=performance.now();
      }
      const pose=sampleEditorPose(doc,clip,time),matrices=computeBoneMatrices(doc,pose);
      const reflected=id=>det(matrices[id])*det(base[id])<0;
      samples++;
      for(const {layer,problems,faces,starts,parent} of layers){
        if(layerDepth(layer,pose,doc.appearance)==null)continue;
        const record=issue=>{
          const key=JSON.stringify([layer.id,issue.kind,issue.kind==='weight'?issue.vertex:issue.triangle]);
          if(seen.has(key))return;
          seen.add(key);
          hits.push({clipId:clip.id,clipName:clip.name,nodeId:layer.bone,layerId:layer.id,layerName:layer.name,time,...issue});
        };
        if(problems.length){problems.forEach(record);continue;}
        const points=getLayerVertices(doc,pose,layer,matrices);
        const slotMirror=reflected(layer.bone)!==reflected(parent);
        for(const [triangle,{tri,orientation,influences}] of faces.entries()){
          const direction=winding(points[tri[0]],points[tri[1]],points[tri[2]]);
          const mirror=slotMirror!==influences.every(reflected);
          if(orientation&&direction===orientation*(mirror?-1:1)){
            if(mirror)mirrored++;
            continue;
          }
          const folded=!!(orientation&&direction);
          const vertex=dominantVertex(tri,starts,layer.surface.weights,pose[surfaceFrame]?.deform.get(layer.id));
          record({kind:folded?'fold':'degenerate',message:folded?'局部翻面':'三角形退化',triangle,vertex});
        }
      }
    }
  }
  return {hits,samples,mirrored};
}

export function openMeshAudit({project,modal,closeDialog,locate}){
  modal('网格检查','<div class="mesh-bar"><select id="auditClip" aria-label="检查动作" class="input"><option value="">全部动作</option></select><button class="btn secondary small" id="auditRun">重新检查</button></div>'+
    '<p class="help-text" id="auditStatus" role="status"></p><div id="auditIssues"></div>',
    '<button class="btn secondary" id="auditPrev">上一页</button><button class="btn secondary" id="auditNext">下一页</button><button class="btn primary" id="auditFirst">定位首个异常</button>');
  const get=id=>document.getElementById('audit'+id);
  const select=get('Clip'),status=get('Status'),list=get('Issues'),first=get('First'),prev=get('Prev'),next=get('Next');
  if(!select)return;
  for(const clip of project.animations)select.add(new Option(clip.name+' · '+clip.id,clip.id));
  let revision=0;
  const jump=hit=>{closeDialog();locate(hit);};
  async function run(){
    const request=++revision,current=()=>request===revision&&list.isConnected;
    list.replaceChildren();prev.disabled=next.disabled=first.disabled=true;
    status.textContent='检查中…';
    try{
      const report=await auditMeshes(project,{clipId:select.value,progress:async(clip,t)=>{
        if(!current())return false;
        status.textContent=clip.name+' · '+t.toFixed(3)+' s';
        await new Promise(resolve=>requestAnimationFrame(resolve));
        return current();
      }});
      if(!current()||!report)return;
      const {hits,samples,mirrored}=report;
      let start=0;
      function render(){
        list.replaceChildren();
        prev.disabled=!start;next.disabled=start+10>=hits.length;
        status.textContent=samples+' 个采样时刻 · 排除正常镜像 '+mirrored+' 次 · '+hits.length+' 项异常（每项仅列首次出现）';
        for(const hit of hits.slice(start,start+10)){
          const b=document.createElement('button');
          b.className='btn secondary small';b.style.cssText='display:block;margin-bottom:4px;max-width:100%;white-space:normal;text-align:left';
          b.textContent=[hit.clipName,Number(hit.time.toFixed(6))+' s',hit.layerName,hit.triangle<0?'孤立点':'三角形 #'+hit.triangle,'顶点 #'+hit.vertex,hit.message].join(' · ');
          b.onclick=()=>jump(hit);list.append(b);
        }
      }
      prev.onclick=()=>{start-=10;render();};next.onclick=()=>{start+=10;render();};
      first.disabled=!hits.length;first.onclick=()=>jump(hits[0]);render();
    }catch(error){if(current())status.textContent='检查失败 · '+error.message;}
  }
  select.onchange=get('Run').onclick=run;run();
}

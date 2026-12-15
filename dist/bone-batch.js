import {automaticBones} from './timing.js';
import {isSpatialNode} from './scene-guards.js';
import {boneCoords,setBoneCoord} from './rig-authoring.js';
import {assertCanTransformNodes} from './scene-authoring.js';
import {hiddenNodeIds} from './scene-guards.js';

function editableBones(p,ids){
  assertCanTransformNodes(p,ids);
  const hidden=hiddenNodeIds(p),byId=new Map(p.bones.map(n=>[n.id,n]));
  return [...new Set(ids)].map(id=>{
    const n=byId.get(id);
    if((n.kind||'bone')!=='bone'||hidden.has(id)||n.locked||n.instanceOwner)throw Error('请选择可见且未锁定的本地骨骼。');
    return n;
  });
}

function protectContactChains(p,ids){
  const byId=new Map(p.bones.map(n=>[n.id,n])),targets=new Set(ids);
  for(const clip of p.animations){
    const visited=new Set();
    for(const end of automaticBones(p,clip)){
      for(let n=byId.get(end);isSpatialNode(n)&&!visited.has(n.id);n=byId.get(n.parent)){
        if(targets.has(n.id))throw Error(clip.name+' 启用了接地约束，请先解除接地再修改 '+n.name+'。');
        visited.add(n.id);
      }
    }
  }
}

export function adjustBones(p,ids,{dx=0,dy=0,scale=1,length=null}={}){
  const bones=editableBones(p,ids);
  protectContactChains(p,ids);
  if(![dx,dy,scale,length??1].every(Number.isFinite)||scale<=0||(length??1)<=0)throw Error('请输入有效的偏移和正长度。');
  // Compute from the original geometry so parent/child order is immaterial.
  const patches=bones.map(n=>{
    const vx=n.tipX-n.x,vy=n.tipY-n.y,d=Math.hypot(vx,vy);
    if(!(d>.001))throw Error(n.name+' 的长度为零，无法确定方向。');
    const k=length===null?scale:length/d,x=n.x+dx,y=n.y+dy;
    const patch={x,y,tipX:x+vx*k,tipY:y+vy*k};
    if(!Object.values(patch).every(Number.isFinite)||d*k<=.001)throw Error('骨骼长度超出范围。');
    return patch;
  });
  bones.forEach((n,i)=>Object.assign(n,patches[i]));
}

export function openBoneBatch({project,ids,modal,field,esc,commit,close,toast}){
  let bones;
  try{bones=editableBones(project,ids);}catch(e){return toast(e.message,true);}
  const get=id=>document.getElementById(id);
  modal('批量调整绑定骨骼',`<p class="help-text">${bones.map(n=>esc(n.name)).join(' · ')}</p>
    <div class="property-grid">${field('局部偏移 X','batchDX',0,.1)}${field('局部偏移 Y','batchDY',0,.1)}
    <label class="field"><span>长度模式</span><select id="boneLengthMode" class="input"><option value="ratio">按比例 %</option><option value="length">统一长度 px</option></select></label>
    ${field('骨骼长度','batchLength',100,.1)}</div>
    <p class="help-text">修改所选骨骼的绑定起点和末端。未选子骨骼的绑定坐标保持原值。</p>`,
    '<button id="applyBones" class="btn primary">应用到所选骨骼</button>');
  get('applyBones').onclick=()=>{
    const v=get('batchLength').valueAsNumber;
    const opts={dx:get('batchDX').valueAsNumber,dy:get('batchDY').valueAsNumber,
      ...(get('boneLengthMode').value==='ratio'?{scale:v/100}:{length:v})};
    if(commit('批量调整绑定骨骼',p=>adjustBones(p,ids,opts)))close();
  };
}

export function mirrorBones(project,pairs,axis){
  if(!Number.isFinite(axis)||!pairs.length)throw Error('请指定镜像轴和目标骨骼。');
  const ids=pairs.map(pair=>pair[1]);
  if(new Set(ids).size!==ids.length)throw Error('每个目标骨骼只能配对一次。');
  editableBones(project,pairs.flat());
  protectContactChains(project,ids);
  // Capture sources before writing either side. Mirrored parents change their
  // descendants' world transforms, so write targets from the root downward.
  const copy={...project,bones:project.bones.map(b=>({...b}))};
  const byId=new Map(copy.bones.map(n=>[n.id,n]));
  const depth=id=>{let level=0;for(let n=byId.get(id);n;n=byId.get(n.parent))level++;return level;};
  const plans=pairs.map(([source,id])=>{
    if(source===id)throw Error('请选择另一根骨骼作为镜像目标。');
    const {x,y,tipX,tipY}=boneCoords(project,source,'world');
    return {id,values:{x:axis*2-x,y,tipX:axis*2-tipX,tipY}};
  }).sort((a,b)=>depth(a.id)-depth(b.id));
  for(const {id,values} of plans){
    for(const [key,value] of Object.entries(values))setBoneCoord(copy,id,'world',key,value);
    const actual=boneCoords(copy,id,'world');
    if(Object.keys(values).some(k=>!(Math.abs(values[k]-actual[k])<1e-5)))throw Error('当前父级变换无法精确镜像。');
  }
  for(const id of ids)Object.assign(project.bones.find(n=>n.id===id),byId.get(id));
}

export function openMirrorBones({project,ids,modal,field,esc,commit,close,toast}){
  let bones;
  try{bones=editableBones(project,ids);}catch(e){return toast(e.message,true);}
  const choices=project.bones.filter(n=>(n.kind||'bone')==='bone'&&!n.locked&&!n.instanceOwner&&!hiddenNodeIds(project).has(n.id));
  const flip=s=>s.replace(/左|右|(?:^|[._-])(L|R|left|right)(?=$|[._-])/i,(word,side)=>{
    const pairs={左:'右',右:'左',l:'r',r:'l',left:'right',right:'left'};
    return side?word.slice(0,-side.length)+pairs[side.toLowerCase()]:pairs[word];
  }).toLowerCase();
  modal('镜像绑定骨骼',field('场景对称轴 X','mirrorAxis',project.canvas.width/2,.1)+
    bones.map((b,i)=>{
      const candidates=choices.filter(n=>n!==b),matches=candidates.filter(n=>
        n.id.toLowerCase()===flip(b.id)||flip(b.name)!==b.name.toLowerCase()&&n.name.toLowerCase()===flip(b.name));
      return `<label class="field"><span>${esc(b.name)} →</span><select id="mirrorBone${i}" class="input"><option value="">选择目标骨骼</option>${candidates.map(n=>`<option value="${esc(n.id)}" ${matches.length===1&&matches[0]===n?'selected':''}>${esc(n.name)} · ${esc(n.id)}</option>`).join('')}</select></label>`;
    }).join('')+'<p class="help-text">仅更新目标骨骼的绑定起点和末端。动画、贴图和权重保持原值。</p>',
    '<button class="btn primary" id="applyMirrorBones">写入镜像</button>');
  document.getElementById('applyMirrorBones').onclick=()=>{
    const pairs=bones.map((b,i)=>[b.id,document.getElementById('mirrorBone'+i).value]);
    const axis=document.getElementById('mirrorAxis').valueAsNumber;
    if(commit('镜像绑定骨骼',p=>mirrorBones(p,pairs,axis)))close();
  };
}

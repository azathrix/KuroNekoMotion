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

export function adjustBones(p,ids,{dx=0,dy=0,scale=1,length=null}={}){
  const bones=editableBones(p,ids);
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

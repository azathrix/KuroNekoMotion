// Authoring helpers. The grid has (cols + 1) × (rows + 1) vertices in row-major
// order. Every operation creates independent weight records, including undo copies.
function requireBone(id){
  if(typeof id!=='string'||!id.trim())throw Error('请选择有效的骨骼。');
}
function grid(cols,rows,at){
  if(![cols,rows].every(n=>Number.isInteger(n)&&n>=2&&n<=16))throw Error('网格行列数须为 2 到 16 的整数。');
  const weights=[];
  for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++)weights.push(at(x,y,weights.length));
  return {cols,rows,weights};
}

const single=bone=>[{bone,weight:1}];
const copy=weights=>weights.map(({bone,weight})=>({bone,weight}));
function blend(...groups){
  const sums=new Map();
  for(const [weights,factor] of groups){
    if(factor<=0)continue;
    for(const {bone,weight} of weights)sums.set(bone,(sums.get(bone)||0)+factor*weight);
  }
  const top=Array.from(sums,([bone,weight])=>({bone,weight}))
    .filter(w=>w.weight>1e-12).sort((a,b)=>b.weight-a.weight).slice(0,4);
  const total=top.reduce((t,w)=>t+w.weight,0);
  if(!total||!Number.isFinite(total))throw Error('顶点权重无效。');
  return top.map(({bone,weight})=>({bone,weight:weight/total}));
}
function smoothstep(t){
  t=Math.max(0,Math.min(1,t));
  return t*t*(3-2*t);
}

export function makeSkin(layer,cols,rows){
  requireBone(layer.bone);
  return grid(cols,rows,()=>single(layer.bone));
}

export function gradientSkin(layer,cols,rows,anchorId,axis='down',start=0,end=1){
  requireBone(layer.bone);requireBone(anchorId);
  if(!['down','up','left','right'].includes(axis))throw Error('请选择渐变方向。');
  if(![start,end].every(Number.isFinite)||start<0||end>1||start>=end)throw Error('渐变起点须在终点之前，范围为 0% 到 100%。');
  return grid(cols,rows,(x,y)=>{
    const t={down:y/rows,up:1-y/rows,left:1-x/cols,right:x/cols}[axis];
    const w=smoothstep((t-start)/(end-start));
    return blend([single(anchorId),1-w],[single(layer.bone),w]);
  });
}

// Interpolate over the renderers' TL–BR diagonal. Snap sub-pixel rotation
// round-off so an unmodified layer reproduces every original record exactly.
function sample(skin,u,v){
  const {cols:w,rows:h,weights}=skin;
  const snap=(p,n)=>Math.max(0,Math.min(n,Math.abs(p-Math.round(p))<1e-10?Math.round(p):p));
  u=snap(u,w);v=snap(v,h);
  if(Number.isInteger(u)&&Number.isInteger(v))return copy(weights[v*(w+1)+u]);
  const col=Math.min(Math.floor(u),w-1),row=Math.min(Math.floor(v),h-1);
  const du=u-col,dv=v-row,tl=row*(w+1)+col,bl=tl+w+1;
  return blend([weights[tl],1-Math.max(du,dv)],
    [weights[du>=dv?tl+1:bl],Math.abs(du-dv)],[weights[bl+1],Math.min(du,dv)]);
}

export function resizeSkin(skin,cols,rows){
  return grid(cols,rows,(x,y)=>sample(skin,x*skin.cols/cols,y*skin.rows/rows));
}

export function reprojectSkin(skin,source,target){
  for(const layer of [source,target]){
    if(![layer.x,layer.y,layer.width,layer.height,layer.rotation??0].every(Number.isFinite)||layer.width<=0||layer.height<=0)
      throw Error('请检查重映射图层的位置和尺寸。');
  }
  const {cols,rows}=skin;
  const a=(source.rotation??0)*Math.PI/180,b=(target.rotation??0)*Math.PI/180;
  const dx=target.x-source.x+(target.width-source.width)/2;
  const dy=target.y-source.y+(target.height-source.height)/2;
  // Compose target-to-world and world-to-source about the two layer centers.
  const ox=Math.cos(a)*dx+Math.sin(a)*dy,oy=Math.cos(a)*dy-Math.sin(a)*dx;
  const c=Math.cos(b-a),s=Math.sin(b-a);
  return grid(cols,rows,(x,y)=>{
    const px=(x/cols-.5)*target.width,py=(y/rows-.5)*target.height;
    const u=.5+(ox+c*px-s*py)/source.width,v=.5+(oy+s*px+c*py)/source.height;
    return sample(skin,u*cols,v*rows);
  });
}

export function remapSkin(skin,fromBone,toBone){
  requireBone(fromBone);requireBone(toBone);
  return grid(skin.cols,skin.rows,(_x,_y,i)=>{
    const source=skin.weights[i];
    if(fromBone===toBone||!source.some(w=>w.bone===fromBone))return copy(source);
    return blend([source.map(({bone,weight})=>({bone:bone===fromBone?toBone:bone,weight})),1]);
  });
}

export function paintSkin(skin,{u,v,width,height,radius,strength,bone,mode='add',fallback}){
  if(!['add','erase','smooth'].includes(mode))throw Error('请选择权重画笔模式。');
  if(mode!=='smooth')requireBone(bone);
  if(![u,v,width,height,radius,strength].every(Number.isFinite)||width<=0||height<=0||radius<0||strength<0||strength>1)
    throw Error('请检查笔刷半径、强度和图层尺寸。');
  const {cols,rows,weights}=skin,stride=cols+1;
  return grid(cols,rows,(x,y,i)=>{
    const old=weights[i],distance=Math.hypot((x/cols-u)*width,(y/rows-v)*height);
    if(!strength||distance>=radius)return copy(old);
    const amount=strength*smoothstep(1-distance/radius);
    if(amount<=1e-12)return copy(old);
    if(mode==='smooth'){
      // Sample only the incoming field so a stroke has no scanline bias.
      const neighbors=[];
      if(x)neighbors.push(weights[i-1]);
      if(x<cols)neighbors.push(weights[i+1]);
      if(y)neighbors.push(weights[i-stride]);
      if(y<rows)neighbors.push(weights[i+stride]);
      // Include the center to prevent alternating holes after repeated dabs.
      const share=amount/(neighbors.length+1);
      return blend([old,1-amount+share],...neighbors.map(w=>[w,share]));
    }
    const current=old.find(w=>w.bone===bone)?.weight||0;
    if(mode==='erase'){
      if(!current)return copy(old);
      const rest=old.filter(w=>w.bone!==bone);
      if(!rest.length){
        if(!fallback||fallback===bone)return copy(old);
        requireBone(fallback);
        rest.push(...single(fallback));
      }
      return blend([old,1-amount],[blend([rest,1]),amount]);
    }
    // Reserve a slot for a new target even at low strength. Redistribute the
    // weakest prior influence across the other three when all slots are used.
    const prior=!current&&old.length===4?
      blend([old.slice().sort((a,b)=>b.weight-a.weight).slice(0,3),1]):old;
    return blend([prior,1-amount],[single(bone),amount]);
  });
}

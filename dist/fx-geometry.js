// Positions are local pixels, UVs are normalized. Indices are flat on disk.
export function radialMesh(width,height,ring=true,segments=24){
  const vertices=[],triangles=[];
  const push=(x,y)=>vertices.push({x:width*x,y:height*y,u:x,v:y});
  if(!ring)push(.5,.5);
  for(let i=0;i<=(ring?segments-1:segments);i++){
    const t=i/segments,angle=ring?t*Math.PI*2:(t-.5)*Math.PI;
    const x=Math.cos(angle),y=Math.sin(angle);
    push(.5+.46*x,.5+.46*y);
    if(ring){
      push(.5+.31*x,.5+.31*y);
      const a=i*2,b=(a+2)%(2*segments);
      triangles.push(a,b,a+1,a+1,b,b+1);
    }else if(i)triangles.push(0,i,i+1);
  }
  return {vertices,triangles};
}

export function meshIssue(mesh){
  const {vertices:v,triangles:t}=mesh??{};
  if(!Array.isArray(v)||v.length<3||v.length>512||!Array.isArray(t)||t.length<3||t.length>3072||t.length%3)return '需要 3–512 个顶点和 1–1024 个三角形';
  const second=v.some(p=>p?.u2!==undefined||p?.v2!==undefined);
  for(const [i,p] of v.entries()){
    if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)||Math.max(Math.abs(p.x),Math.abs(p.y))>100000||
      !(second?['u','v','u2','v2']:['u','v']).every(k=>Number.isFinite(p[k])&&p[k]>=0&&p[k]<=1))return '顶点 '+(i+1)+' 的坐标或 UV 无效';
  }
  const seen=new Set();
  for(let i=0;i<t.length;i+=3){
    const indices=t.slice(i,i+3),[a,b,c]=indices.map(j=>v[j]),label='三角形 '+(i/3+1);
    if(indices.some(j=>!Number.isInteger(j)||j<0||j>=v.length))return label+' 的顶点不存在';
    if(Math.abs((b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y))<1e-6)return label+' 已退化，请分开顶点';
    const key=indices.sort((a,b)=>a-b).join(',');
    if(seen.has(key))return label+' 重复';
    seen.add(key);
  }
  return '';
}
export function removeVertex(mesh,index){
  const {vertices,triangles}=mesh;
  const keep=[];
  for(let i=0;i<triangles.length;i+=3){
    const face=triangles.slice(i,i+3);
    if(!face.includes(index))keep.push(...face.map(n=>n>index?n-1:n));
  }
  vertices.splice(index,1);mesh.triangles=keep;
}
export function splitFace(mesh,offset){
  const {vertices,triangles}=mesh,[a,b,c]=triangles.slice(offset,offset+3);
  const n=vertices.length,point={};
  for(const key of Object.keys(vertices[a]))point[key]=(vertices[a][key]+vertices[b][key]+vertices[c][key])/3;
  vertices.push(point);triangles.splice(offset,3,a,b,n,b,c,n,c,a,n);
}
export function meshGrid(mesh){
  const triangles=[];
  for(let i=0;i<mesh.triangles.length;i+=3)triangles.push(mesh.triangles.slice(i,i+3));
  return {triangles,uv:mesh.vertices.map(({u:x,v:y,u2,v2})=>({x,y,u2,v2}))};
}

export function updateUV2(mesh,mode){
  const points=mesh.vertices;
  const x=points.map(p=>p.x),y=points.map(p=>p.y);
  const left=Math.min(...x),top=Math.min(...y);
  const w=Math.max(...x)-left,h=Math.max(...y)-top;
  for(const p of points){
    p.u2??=p.u;p.v2??=p.v;
    if(mode==='copy'){p.u2=p.u;p.v2=p.v;}
    if(mode==='project'){p.u2=(p.x-left)/w;p.v2=(p.y-top)/h;}
    if(mode==='flipU')p.u2=1-p.u2;
    if(mode==='flipV')p.v2=1-p.v2;
  }
}

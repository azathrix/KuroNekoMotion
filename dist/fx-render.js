// Screen-space rasterization composites each effect mesh once, including
// translucent interior edges shared by two triangles.
const DEG=Math.PI/180,EPS=1e-9;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const smoothstep=(a,b,v)=>{const t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t);};
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));

export const arcDefaults=Object.freeze({radius:128,thickness:42,angle:145,direction:-90,color:'#ffe599',
  cx:0,cy:0,bias:.35,tail:1.2,tip:.55,segments:64,tile:0,reverse:false});

const arcCache=new WeakMap();
export function arcMesh(arc){
  const {radius,thickness,angle,direction,bias,tail,tip,segments,tile,reverse}={...arcDefaults,...arc};
  const n=clamp(Math.round(segments),2,512), key=[radius,thickness,angle,direction,bias,tail,tip,n,tile,reverse].join(',');
  if(arcCache.get(arc)?.key===key)return arcCache.get(arc).mesh;
  const points=[],uv=[],triangles=[],outline=[];
  const repeat=tile>0?radius*angle*DEG/tile:1;
  for(let i=0;i<=n;i++){
    const t=i/n,phi=(direction+(t-.5)*angle)*DEG,c=Math.cos(phi),s=Math.sin(phi);
    const width=i===0||i===n?0:clamp(thickness*Math.pow(Math.sin(Math.PI*t),lerp(tail,tip,t))*(1+bias*(2*t-1)),0,radius*.98);
    const lengthX=(reverse?1-t:t)*repeat;
    points.push({x:radius+radius*c,y:radius+radius*s},{x:radius+(radius-width)*c,y:radius+(radius-width)*s});
    uv.push({x:t,y:0,lengthX},{x:t,y:1,lengthX});
    outline.push(2*i);
    if(i===n)continue;
    const j=2*i;
    if(i!==0)triangles.push([j,j+1,j+2]);
    if(i!==n-1)triangles.push([j+1,j+3,j+2]);
  }
  for(let i=n-1;i>0;i--)outline.push(2*i+1);
  const mesh={points,uv,triangles,outline};
  arcCache.set(arc,{key,mesh});
  return mesh;
}

export function fxSurface(ctx,w,h){
  if(typeof OffscreenCanvas!=='undefined')return new OffscreenCanvas(w,h);
  if(typeof document==='undefined')return new ctx.canvas.constructor(w,h);
  const surface=document.createElement('canvas');surface.width=w;surface.height=h;
  return surface;
}

let tile;
export function drawFxMesh(ctx,mesh,points,shade){
  const m=ctx.getTransform();
  const vertices=points.map(p=>({x:m.a*p.x+m.c*p.y+m.e,y:m.b*p.x+m.d*p.y+m.f}));
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const p of vertices){minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);}
  const left=Math.max(0,Math.floor(minX)),top=Math.max(0,Math.floor(minY));
  const w=Math.min(ctx.canvas.width,Math.ceil(maxX))-left,h=Math.min(ctx.canvas.height,Math.ceil(maxY))-top;
  if(w<=0||h<=0)return;
  const tw=Math.ceil(w/64)*64,th=Math.ceil(h/64)*64;
  if(!tile||tile.surface.width<tw||tile.surface.height<th||tile.surface.width*tile.surface.height>Math.max(4194304,tw*th*16)){
    const surface=fxSurface(ctx,tw,th),g=surface.getContext('2d');
    tile={surface,g,frame:g.createImageData(tw,th)};
  }
  const {surface,g,frame}=tile,stride=surface.width,out=frame.data;
  out.fill(0,0,stride*h*4);
  const uv=mesh.uv, colors=mesh.colors;
  for(const [i,j,k] of mesh.triangles){
    const p=vertices[i],q=vertices[j],r=vertices[k];
    const dx=q.x-p.x,dy=q.y-p.y,ex=r.x-p.x,ey=r.y-p.y,det=dx*ey-dy*ex;
    if(Math.abs(det)<EPS)continue;
    const x0=Math.max(left,Math.ceil(Math.min(p.x,q.x,r.x)-.5-EPS)),x1=Math.min(left+w-1,Math.floor(Math.max(p.x,q.x,r.x)-.5+EPS));
    const y0=Math.max(top,Math.ceil(Math.min(p.y,q.y,r.y)-.5-EPS)),y1=Math.min(top+h-1,Math.floor(Math.max(p.y,q.y,r.y)-.5+EPS));
    const a=uv[i],b=uv[j],c=uv[k],db=ey/det,dc=-dy/det;
    const ca=colors?.[i],cb=colors?.[j],cc=colors?.[k];
    const du1=b.x-a.x,du2=c.x-a.x,dv1=b.y-a.y,dv2=c.y-a.y;
    const ax=a.lengthX??a.x,dx1=(b.lengthX??b.x)-ax,dx2=(c.lengthX??c.x)-ax;
    for(let y=y0;y<=y1;y++){
      let beta=(x0+.5-p.x)*db-(y+.5-p.y)*ex/det,gamma=(x0+.5-p.x)*dc+(y+.5-p.y)*dx/det;
      let offset=((y-top)*stride+x0-left)*4;
      for(let x=x0;x<=x1;x++,beta+=db,gamma+=dc,offset+=4){
        if(beta<-EPS||gamma<-EPS||beta+gamma>1+EPS)continue;
        shade(out,offset,a.x+du1*beta+du2*gamma,a.y+dv1*beta+dv2*gamma,ax+dx1*beta+dx2*gamma,ca,cb,cc,beta,gamma);
      }
    }
  }
  g.putImageData(frame,0,0,0,0,w,h);
  ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(surface,0,0,w,h,left,top,w,h);ctx.restore();
}

export function drawFxArc(ctx,arc,mesh,points,mode){
  if(mode==='outline'||mode==='wire'){
    ctx.strokeStyle=mode==='outline'?'#ffbf7a':'#8be7ff';
    const m=ctx.getTransform();ctx.lineWidth=1/Math.max(.01,Math.hypot(m.a,m.b));
    ctx.beginPath();
    for(const path of mode==='outline'?[mesh.outline]:mesh.triangles){
      ctx.moveTo(points[path[0]].x,points[path[0]].y);
      for(const index of path.slice(1))ctx.lineTo(points[index].x,points[index].y);
      ctx.closePath();
    }
    ctx.stroke();return;
  }
  if(mode==='uv'){
    drawFxMesh(ctx,mesh,points,(out,i,u,v,lengthU)=>{
      const bright=(Math.floor(lengthU*8)+Math.floor(v*4))%2===0;
      out[i]=bright?231:53;out[i+1]=bright?221:88;out[i+2]=bright?188:114;out[i+3]=255;
    });
    return;
  }
  const color=rgb(arc.color??arcDefaults.color);
  drawFxMesh(ctx,mesh,points,(out,i,u,v)=>{
    const core=.7*(1-smoothstep(0,.18,v));
    for(let ch=0;ch<3;ch++)out[i+ch]=lerp(color[ch],255,core);
    out[i+3]=255*Math.pow(clamp(1-v,0,1),1.3);
  });
}

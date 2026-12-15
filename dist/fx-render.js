import {evaluateEasing} from './easing.js';

// Screen-space rasterization composites each effect mesh once, including
// translucent interior edges shared by two triangles.
const DEG=Math.PI/180,EPS=1e-9;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const smoothstep=(a,b,v)=>{const t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t);};
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));

export const arcDefaults=Object.freeze({radius:128,thickness:42,angle:145,direction:-90,color:'#ffe599',
  cx:0,cy:0,bias:.35,tail:1.2,tip:.55,segments:64,tile:0,reverse:false});

export const arcChannels=Object.freeze({
  'arc.radius':['半径',4,4096],'arc.angle':['开角',1,359],'arc.thickness':['厚度',.1,4096],'arc.direction':['方向',-360,360]
});
export function sampleArcLayer(layer,clip,time){
  if(!layer.fxArc)return layer;
  const lanes=clip?.fxKeys?.['layer:'+layer.id];
  if(!lanes)return layer;
  let arc;
  for(const field of Object.keys(arcChannels))if(lanes[field]?.length){
    arc??={...layer.fxArc};
    arc[field.slice(4)]=fxKeyValue(lanes[field],time);
  }
  if(!arc)return layer;
  const offset=layer.fxArc.radius-arc.radius;
  return {...layer,fxArc:arc,x:layer.x+offset,y:layer.y+offset,width:arc.radius*2,height:arc.radius*2};
}

const uvDefaults=prefix=>Object.fromEntries(Object.entries({UV:'length',Clock:'local',ScaleX:1,ScaleY:1,X:0,Y:0,
  Rotation:0,SpeedX:0,SpeedY:0,Wrap:'repeat'}).map(([key,v])=>[prefix+key,v]));
export const gradientLimit=8;
export const fxDefaults=Object.freeze({gradientEnabled:false,gradientStops:Object.freeze([]),color:'#ffffff',alpha:1,intensity:1,blend:'normal',mainTexture:'',mainChannel:'rgba',
  maskTexture:'',maskChannel:'r',maskInvert:false,maskStrength:1,maskSoftness:0,dissolve:'off',progress:0,softness:.04,
  edgeWidth:.06,edgeColor:'#fff9df',edgeIntensity:1,noiseTexture:'',distort:0,dirX:1,dirY:0,affect:'main',
  detailTexture:'',detailEnabled:false,detailAlpha:1,detailBlend:'over',
  ...uvDefaults('main'),...uvDefaults('mask'),...uvDefaults('noise'),...uvDefaults('detail')});

const hexColor=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
export function validGradientStops(stops){
  return Array.isArray(stops)&&stops.length>=2&&stops.length<=gradientLimit&&stops.every((stop,index)=>
    stop&&Object.keys(stop).length===3&&Number.isFinite(stop.position)&&stop.position>=0&&stop.position<=1&&
    (!index||stop.position>stops[index-1].position)&&hexColor(stop.color)&&
    Number.isFinite(stop.alpha)&&stop.alpha>=0&&stop.alpha<=1);
}
function gradientSampler(stops){
  const colors=stops.map(({position,color,alpha})=>[position,[...rgb(color),alpha]]);
  const out=[0,0,0,0];
  return value=>{
    let index=1;
    while(index<colors.length-1&&value>colors[index][0])index++;
    const [from,left]=colors[index-1],[to,right]=colors[index];
    const t=clamp((value-from)/(to-from),0,1);
    for(let i=0;i<4;i++)out[i]=lerp(left[i],right[i],t);
    return out;
  };
}

export function fxKeyValue(keys,time){
  let lo=0,hi=keys.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(keys[mid].time<=time)lo=mid+1;else hi=mid;}
  if(lo===0||lo===keys.length)return keys[Math.max(0,lo-1)].value;
  const a=keys[lo-1],b=keys[lo];
  const t=evaluateEasing(a,(time-a.time)/(b.time-a.time));
  return mixFxValue(a.value,b.value,t);
}
export function mixFxValue(from,toValue,t){
  if(Number.isFinite(from)&&Number.isFinite(toValue))return lerp(from,toValue,t);
  if(hexColor(from)&&hexColor(toValue)){
    const to=rgb(toValue);
    return '#'+rgb(from).map((v,i)=>Math.round(lerp(v,to[i],t)).toString(16).padStart(2,'0')).join('');
  }
  return from;
}

export function hasLinkedFx(scene,clip){
  return (Array.isArray(scene?.layers)&&scene.layers.some(l=>l?.fxArc||l?.fxMesh||l?.fxMaterial))||
    (Array.isArray(scene?.bones)&&scene.bones.some(n=>n?.fxMaterial))||
    (clip?!!clip.fxKeys:Array.isArray(scene?.animations)&&scene.animations.some(a=>a?.fxKeys));
}

export function sampleFxMaterial(project,ref,clip,targetId,time=0,instance){
  const source=ref?.id&&Object.hasOwn(project.fxMaterials||{},ref.id)?project.fxMaterials[ref.id]:null;
  const resolved={...fxDefaults};
  for(const values of [source,ref?.overrides])for(const [key,value] of Object.entries(values||{})){
    if(key==='gradientStops'?validGradientStops(value):Object.hasOwn(fxDefaults,key)&&typeof value===typeof fxDefaults[key]&&
      (typeof value!=='number'||Number.isFinite(value)))resolved[key]=value;
  }
  for(const [key,list] of Object.entries(clip?.fxKeys?.[targetId]||{})){
    if(!Array.isArray(list)||!list.length||!Object.hasOwn(fxDefaults,key))continue;
    if(!Number.isFinite(fxDefaults[key])&&!['color','edgeColor'].includes(key))continue;
    const value=fxKeyValue(list,time);
    if(Number.isFinite(fxDefaults[key])?Number.isFinite(value):hexColor(value))resolved[key]=value;
  }
  if(instance){
    if(instance.color){
      const filter=rgb(instance.color);
      for(const field of ['color','edgeColor'])resolved[field]='#'+rgb(resolved[field]).map((channel,i)=>
        Math.round(channel*filter[i]/255).toString(16).padStart(2,'0')).join('');
    }
    resolved.intensity*=instance.intensity??1;
    resolved.edgeIntensity*=instance.intensity??1;
  }
  return resolved;
}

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

function fxSurface(ctx,w,h){
  if(typeof OffscreenCanvas!=='undefined')return new OffscreenCanvas(w,h);
  if(typeof document==='undefined')return new ctx.canvas.constructor(w,h);
  const surface=document.createElement('canvas');surface.width=w;surface.height=h;
  return surface;
}

let imagePixels=new WeakMap();
const imageSize=image=>[image?.naturalWidth||image?.width||0,image?.naturalHeight||image?.height||0];
function croppedPixels(ctx,image,rect){
  const [iw,ih]=imageSize(image);
  if(!iw||!ih||image.complete===false)return null;
  const [x,y,w,h]=rect||[0,0,iw,ih];
  // Select only pixel centers inside this atlas cell. Interpolation below
  // stays inside those pixels, even when a transformed UV crosses the seam.
  const left=clamp(Math.ceil(x-.5),0,iw-1),top=clamp(Math.ceil(y-.5),0,ih-1);
  const width=clamp(Math.ceil(x+w-.5)-left,1,iw-left),height=clamp(Math.ceil(y+h-.5)-top,1,ih-top);
  const key=[left,top,width,height].join(',');
  const immutable=typeof image.getContext!=='function';
  let cache=imagePixels.get(image);
  if(immutable&&!cache)imagePixels.set(image,cache=new Map());
  if(cache?.has(key))return cache.get(key);
  const surface=fxSurface(ctx,width,height),g=surface.getContext('2d',{willReadFrequently:true});
  let result=null;
  try{
    g.drawImage(image,left,top,width,height,0,0,width,height);
    result={width,height,data:g.getImageData(0,0,width,height).data};
  }catch(_){/* A tainted image cannot serve as a sampled material input. */}
  if(immutable){
    if(cache.size>=64)cache.delete(cache.keys().next().value);
    cache.set(key,result);
  }
  return result;
}

function sampleTexture({data,width,height},u,v,smooth,out){
  const x=clamp(u*width-.5,0,width-1),y=clamp(v*height-.5,0,height-1);
  if(!smooth||width===1&&height===1){
    const i=(Math.round(y)*width+Math.round(x))*4;
    out[0]=data[i];out[1]=data[i+1];out[2]=data[i+2];out[3]=data[i+3];return;
  }
  const ix=Math.floor(x),iy=Math.floor(y),dx=x-ix,dy=y-iy;
  const a=(iy*width+ix)*4,b=ix+1<width?a+4:a,c=iy+1<height?a+width*4:a,d=c+b-a;
  const wa=(1-dx)*(1-dy)*data[a+3],wb=dx*(1-dy)*data[b+3],wc=(1-dx)*dy*data[c+3],wd=dx*dy*data[d+3];
  const alpha=wa+wb+wc+wd;
  out[3]=alpha;
  for(let k=0;k<3;k++)out[k]=alpha?(wa*data[a+k]+wb*data[b+k]+wc*data[c+k]+wd*data[d+k])/alpha:0;
}

const fract=v=>v-Math.floor(v);
function uvSampler(params,prefix,time,texture,smooth,channel=-1){
  const clock=params[prefix+'Clock']==='fixed'?0:time;
  const length=params[prefix+'UV']==='length',second=params[prefix+'UV']==='uv2';
  const sx=params[prefix+'ScaleX'],sy=params[prefix+'ScaleY'];
  const rotation=params[prefix+'Rotation']*DEG,c=Math.cos(rotation),s=Math.sin(rotation);
  const ox=.5+params[prefix+'X']+params[prefix+'SpeedX']*clock,oy=.5+params[prefix+'Y']+params[prefix+'SpeedY']*clock;
  const wrap=params[prefix+'Wrap']==='clamp'?v=>clamp(v,0,1):fract;
  const pixel=[255,255,255,255];
  return (u,v,lengthU,dx=0,dy=0,u2=u,v2=v)=>{
    if(second){u=u2;v=v2;}
    const x=((length?lengthU:u)-.5)*sx,y=(v-.5)*sy;
    const tu=wrap(c*x+s*y+ox+dx),tv=wrap(-s*x+c*y+oy+dy);
    if(!texture)return fract(Math.floor(tu*47)*.754877666+Math.floor(tv*47)*.569840296);
    sampleTexture(texture,tu,tv,smooth,pixel);
    return channel<0?pixel:pixel[channel]/255;
  };
}

const chan={r:0,g:1,b:2,a:3};
const identityColor=[1,1,1,1];
const glowAlpha=p=>p<.2?lerp(1,.82,p/.2):p<.55?lerp(.82,.26,(p-.2)/.35):lerp(.26,0,(p-.55)/.45);
export function fxComposite(blend){
  // ImageData uses straight RGBA. Canvas premultiplies it exactly once when
  // compositing both normal and premultiplied source-over inputs.
  return blend==='add'?'lighter':'source-over';
}

export function fxShader(ctx,images,params,time,{texture,rect,arc=false,shape,tint=identityColor,missing}={}){
  const fetch=(id,crop)=>{
    if(!id)return null;
    const pixels=croppedPixels(ctx,images?.[id],crop);
    if(!pixels)missing?.add(id);
    return pixels;
  };
  const main=fetch(params.mainTexture||texture,params.mainTexture?null:rect);
  const mask=fetch(params.maskTexture),noise=fetch(params.noiseTexture);
  if((params.mainTexture||texture)&&!main||params.maskTexture&&!mask||params.noiseTexture&&!noise)return null;
  const detail=params.detailEnabled&&params.detailAlpha>0?fetch(params.detailTexture):null;
  if(params.detailEnabled&&params.detailAlpha>0&&params.detailTexture&&!detail)return null;
  const smooth=ctx.imageSmoothingEnabled;
  const mainChannel=chan[params.mainChannel]??-1;
  const primary=main&&uvSampler(params,'main',time,main,smooth,mainChannel);
  const secondary=detail&&uvSampler(params,'detail',time,detail,smooth);
  const masking=mask&&uvSampler(params,'mask',time,mask,smooth,params.maskChannel==='a'?3:0);
  const field=params.distort!==0||params.dissolve==='noise'?uvSampler(params,'noise',time,noise,smooth,0):null;
  const useMain=params.affect!=='mask',useMask=params.affect!=='main';
  const color=rgb(hexColor(params.color)?params.color:fxDefaults.color).map(v=>v/255);
  const edge=rgb(hexColor(params.edgeColor)?params.edgeColor:fxDefaults.edgeColor);
  const gradient=params.gradientEnabled&&validGradientStops(params.gradientStops)?gradientSampler(params.gradientStops):null;
  const dissolve=params.dissolve!=='off',progress=clamp(params.progress,0,1);
  const soft=Math.max(0,params.softness),slope=Math.max(.00001,soft),edgeWidth=Math.max(.00001,params.edgeWidth);
  const limit=lerp(-soft,1+soft,progress),intensity=Math.max(0,params.intensity),alpha=clamp(params.alpha,0,1);
  return (out,i,u,v,lengthU,a,b,c,beta,gamma,u2=u,v2=v)=>{
    if(alpha===0||dissolve&&progress>=1){out[i+3]=0;return;}
    const n=field?.(u,v,lengthU,0,0,u2,v2)??.5,shift=(n-.5)*params.distort;
    const dx=shift*params.dirX,dy=shift*params.dirY;
    const sample=primary?.(u,v,lengthU,useMain?dx:0,useMain?dy:0,u2,v2);
    let mainAlpha=sample===undefined?1:mainChannel<0?sample[3]/255:sample;
    const mapped=gradient?.(sample===undefined?1:mainChannel<0?(sample[0]*.2126+sample[1]*.7152+sample[2]*.0722)/255:sample);
    if(mapped)mainAlpha*=mapped[3];
    const detailSample=secondary?.(u,v,lengthU,0,0,u2,v2);
    const detailAlpha=detailSample?detailSample[3]/255*params.detailAlpha:0;
    const compositeAlpha=detailAlpha+mainAlpha*(1-detailAlpha);
    const mainWeight=params.detailBlend==='add'?mainAlpha:mainAlpha*(1-detailAlpha);
    let opacity=alpha*compositeAlpha;
    if(masking){
      let m=masking(u,v,lengthU,useMask?dx:0,useMask?dy:0,u2,v2);
      if(params.maskInvert)m=1-m;
      if(params.maskSoftness>0)m=smoothstep(.5-params.maskSoftness,.5+params.maskSoftness,m);
      opacity*=lerp(1,m,clamp(params.maskStrength,0,1));
    }
    let core=0,glow=0;
    if(arc){opacity*=Math.pow(clamp(1-v,0,1),1.3);core=.7*(1-smoothstep(0,.18,v));}
    if(shape){
      const x=2*u-1,y=2*v-1,p=Math.hypot(x,y);
      if(shape==='spark'?Math.abs(x)+Math.abs(y)/.24>1:p>1){out[i+3]=0;return;}
      if(shape==='glow')opacity*=glowAlpha(p);
    }
    if(dissolve&&progress>0){
      const f=(params.dissolve==='direction'?u:n)-limit;
      opacity*=smoothstep(-slope,slope,f);
      if(params.edgeWidth>0)glow=params.edgeIntensity*(1-smoothstep(0,edgeWidth,Math.abs(f)));
    }
    const weight=a?1-beta-gamma:0;
    out[i+3]=255*opacity*(a?a[3]*weight+b[3]*beta+c[3]*gamma:tint[3]);
    for(let k=0;k<3;k++){
      const primaryColor=mapped?mapped[k]:sample&&mainChannel<0?sample[k]:255;
      const base=detailAlpha?(primaryColor*mainWeight+detailSample[k]*detailAlpha)/compositeAlpha:primaryColor;
      const tone=lerp(color[k],1,core),local=a?a[k]*weight+b[k]*beta+c[k]*gamma:tint[k];
      out[i+k]=base*tone*intensity*local+edge[k]*glow;
    }
  };
}

export const fxQuad={triangles:[[0,1,2],[0,2,3]],uv:[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}]};

let tile;
export function releaseFxSurfaces(){
  imagePixels=new WeakMap();
  if(tile){
    tile.surface.width=tile.surface.height=1;
    tile=null;
  }
}
export function drawFxMesh(ctx,mesh,points,shade,tint){
  const m=ctx.getTransform();
  const vertices=points.map(p=>({x:m.a*p.x+m.c*p.y+m.e,y:m.b*p.x+m.d*p.y+m.f}));
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const p of vertices){minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);}
  const left=Math.max(0,Math.floor(minX)),top=Math.max(0,Math.floor(minY));
  const w=Math.min(ctx.canvas.width,Math.ceil(maxX))-left,h=Math.min(ctx.canvas.height,Math.ceil(maxY))-top;
  if(w<=0||h<=0)return 0;
  let tw=Math.ceil(w/64)*64,th=Math.ceil(h/64)*64;
  // Alternating wide and tall ribbons otherwise allocate a new native bitmap
  // for every draw. Grow each axis independently within a bounded area.
  if(tile&&(tile.surface.width<tw||tile.surface.height<th)){
    const x=Math.max(tw,tile.surface.width),y=Math.max(th,tile.surface.height);
    if(x*y<=4194304){tw=x;th=y;}
  }
  if(!tile||tile.surface.width<tw||tile.surface.height<th||tile.surface.width*tile.surface.height>Math.max(4194304,tw*th*16)){
    if(tile)tile.surface.width=tile.surface.height=1;
    const surface=fxSurface(ctx,tw,th),g=surface.getContext('2d');
    tile={surface,g,frame:g.createImageData(tw,th)};
  }
  const {surface,g,frame}=tile,stride=surface.width,out=frame.data;
  out.fill(0,0,stride*h*4);
  const uv=mesh.uv, colors=mesh.colors;
  let triangles=0;
  for(const [i,j,k] of mesh.triangles){
    const p=vertices[i],q=vertices[j],r=vertices[k];
    const dx=q.x-p.x,dy=q.y-p.y,ex=r.x-p.x,ey=r.y-p.y,det=dx*ey-dy*ex;
    if(Math.abs(det)<EPS)continue;
    const x0=Math.max(left,Math.ceil(Math.min(p.x,q.x,r.x)-.5-EPS)),x1=Math.min(left+w-1,Math.floor(Math.max(p.x,q.x,r.x)-.5+EPS));
    const y0=Math.max(top,Math.ceil(Math.min(p.y,q.y,r.y)-.5-EPS)),y1=Math.min(top+h-1,Math.floor(Math.max(p.y,q.y,r.y)-.5+EPS));
    if(x0>x1||y0>y1)continue;
    triangles++;
    const a=uv[i],b=uv[j],c=uv[k],db=ey/det,dc=-dy/det;
    const ca=colors?.[i]??tint,cb=colors?.[j]??tint,cc=colors?.[k]??tint;
    const du1=b.x-a.x,du2=c.x-a.x,dv1=b.y-a.y,dv2=c.y-a.y;
    const hasUV2=a.u2!==undefined;
    const ax=a.lengthX??a.x,dx1=(b.lengthX??b.x)-ax,dx2=(c.lengthX??c.x)-ax;
    for(let y=y0;y<=y1;y++){
      let beta=(x0+.5-p.x)*db-(y+.5-p.y)*ex/det,gamma=(x0+.5-p.x)*dc+(y+.5-p.y)*dx/det;
      let offset=((y-top)*stride+x0-left)*4;
      for(let x=x0;x<=x1;x++,beta+=db,gamma+=dc,offset+=4){
        if(beta<-EPS||gamma<-EPS||beta+gamma>1+EPS)continue;
        shade(out,offset,a.x+du1*beta+du2*gamma,a.y+dv1*beta+dv2*gamma,ax+dx1*beta+dx2*gamma,ca,cb,cc,beta,gamma,
          hasUV2?a.u2+(b.u2-a.u2)*beta+(c.u2-a.u2)*gamma:undefined,
          hasUV2?a.v2+(b.v2-a.v2)*beta+(c.v2-a.v2)*gamma:undefined);
      }
    }
  }
  g.putImageData(frame,0,0,0,0,w,h);
  ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(surface,0,0,w,h,left,top,w,h);ctx.restore();
  return triangles;
}

export function drawFxArc(ctx,arc,mesh,points,mode,shader=null){
  if(mode==='outline'||mode==='wire'){
    ctx.strokeStyle=mode==='outline'?'#ffbf7a':'#8be7ff';
    const m=ctx.getTransform();ctx.lineWidth=1/Math.max(.01,Math.hypot(m.a,m.b));
    ctx.beginPath();
    for(const path of mode==='outline'?[mesh.outline]:mesh.triangles){
      ctx.moveTo(points[path[0]].x,points[path[0]].y);
      for(const index of path.slice(1))ctx.lineTo(points[index].x,points[index].y);
      ctx.closePath();
    }
    ctx.stroke();return 0;
  }
  if(mode==='uv'){
    return drawFxMesh(ctx,mesh,points,(out,i,u,v,lengthU)=>{
      const bright=(Math.floor(lengthU*8)+Math.floor(v*4))%2===0;
      out[i]=bright?231:53;out[i+1]=bright?221:88;out[i+2]=bright?188:114;out[i+3]=255;
    });
  }
  if(shader)return drawFxMesh(ctx,mesh,points,shader);
  const color=rgb(arc.color??arcDefaults.color);
  return drawFxMesh(ctx,mesh,points,(out,i,u,v)=>{
    const core=.7*(1-smoothstep(0,.18,v));
    for(let ch=0;ch<3;ch++)out[i+ch]=lerp(color[ch],255,core);
    out[i+3]=255*Math.pow(clamp(1-v,0,1),1.3);
  });
}

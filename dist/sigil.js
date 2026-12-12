// Draw reusable RGBA components, then animate with ordinary node tracks.
// No model, raster sheet or gameplay logic is needed.
import {newAsset,addImageNode,addNode} from './asset-model.js';
const TAU=Math.PI*2;
function texture(size,name,paint){
  const c=document.createElement('canvas');c.width=size;c.height=size;
  const g=c.getContext('2d');g.translate(size/2,size/2);paint?.(g,size);
  return {name,width:size,height:size,src:c.toDataURL('image/png')};
}
export const transparent=()=>texture(1,'').src;
function aura(g,r,stops){
  const h=g.createRadialGradient(0,0,0,0,0,r);
  for(const [at,c] of stops)h.addColorStop(at,c);
  g.fillStyle=h;g.fillRect(-r,-r,r*2,r*2);
}
function ring(g,r,w=1,color='#ffe6ab',start=0,end=TAU){
  g.strokeStyle=color;g.lineWidth=w;g.beginPath();g.arc(0,0,r,start,end);g.stroke();
}
function path(g,points,fill,stroke,w=1){
  g.beginPath();points.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();
  if(fill){g.fillStyle=fill;g.fill();}if(stroke){g.lineWidth=w;g.strokeStyle=stroke;g.stroke();}
}
function radial(g,count,fn){g.save();for(let i=0;i<count;i++){fn(i);g.rotate(TAU/count);}g.restore();}
function diamond(g,r,h,w,fill='#fff0b7',stroke){path(g,[[0,r-h],[w,r],[0,r+h],[-w,r]],fill,stroke,1.3);}
function sparks(g,i){
  const r=257+(i%9)*5;g.fillStyle=i%4?'#ffd48b':'#f8faf7';g.beginPath();g.arc(0,r,i%3===0?1.8:1,0,TAU);g.fill();
}
export function sealEffect(){
  const p=newAsset('effect','星仪 · 流金',800,800,transparent(),{rootKind:'group'});
  const idle=p.animations[0];idle.duration=4;idle.name='星轨循环';
  const burst={id:'bloom',name:'显现与消散',duration:1.6,loop:false,tracks:{},events:[]};p.animations.push(burst);
  const key=(time,rotation,scale,opacity=1,easing='smooth')=>({time,rotation,sx:scale,sy:scale,x:0,y:0,opacity,easing});
  const image=(t,parent='root')=>addImageNode(p,parent,t,400,400,1).id;
  const halo=image(texture(800,'琥珀光晕',g=>{
    aura(g,397,[[0,'#fffece'],[.09,'#ffc44caa'],[.3,'#d56b2860'],[.54,'#64355440'],[.63,'#f3a63739'],[.87,'#e38d250e'],[1,'#ff741000']]);
    g.shadowBlur=20;g.shadowColor='#ff9a26';ring(g,216,11,'#ffbd433a');ring(g,126,4,'#ffdc9060');
  }));
  const outer=image(texture(742,'星仪外环',g=>{
    g.shadowColor='#ffa636';g.shadowBlur=7;
    for(const [r,w] of [[232,1.7],[239,1],[260,2],[278,.8],[296,1.1]])ring(g,r,w);
    radial(g,120,i=>{g.fillStyle=i%5?'#ffd89bad':'#fff8d8';g.fillRect(-1,260,2,i%5?6:13);});
    radial(g,12,i=>{
      ring(g,306,.9,'#ffd681',.05,.47);ring(g,311,2.5,'#ffd681',.175,.35);
      diamond(g,292,i%3===0?61:32,i%3===0?11:7,'#593d2b','#ffd77f');
      diamond(g,294,i%3===0?45:22,4,'#fff7c9');
      g.save();g.translate(0,232);ring(g,8,1.7);diamond(g,0,4,3);g.restore();
    });
    g.shadowBlur=0;
    radial(g,48,i=>{
      path(g,[[-4,245],[0,254],[6,246],[1,249]],null,'#ffda92',1.2);
      if(i%3===0)diamond(g,284,3,2);
    });
    radial(g,12,()=>{g.fillStyle='#ffc973c0';g.fillRect(-.6,313,1.2,35);});
  }));
  const inner=image(texture(512,'内环花纹',g=>{
    g.shadowBlur=6;g.shadowColor='#ffc782';ring(g,207,2);ring(g,196,.8);ring(g,132,1.5);ring(g,112,1);
    radial(g,8,()=>{
      path(g,[[0,219],[45,110],[0,56],[-45,110]],'#ffd58e10','#ffd48b',1.3);
      path(g,[[0,208],[11,150],[0,126],[-11,150]],'#e49a4d45','#ffdda4',1.3);
      diamond(g,162,32,4);ring(g,184,2,'#ffdb99',.17,.62);
      g.save();g.rotate(TAU/16);diamond(g,204,14,4);g.translate(0,122);ring(g,67,1,'#fddc8aaa');g.restore();
    });
    radial(g,64,i=>diamond(g,101,i%4===0?9:4,1.3,'#ffe7b7'));
  }));
  const heart=image(texture(422,'星芒核心',g=>{
    aura(g,194,[[0,'#ffffff'],[.09,'#ffed9e'],[.25,'#ffae3877'],[.5,'#f3983035'],[1,'#f9911600']]);
    g.shadowBlur=12;g.shadowColor='#ffb731';ring(g,65,1.6);
    radial(g,4,()=>{diamond(g,64,96,7,'#fff4cb');g.save();g.rotate(Math.PI/4);diamond(g,32,49,6,'#fff2bb');g.restore();});
    diamond(g,0,49,37,'#fffad0');aura(g,42,[[0,'white'],[.55,'#ffffffcb'],[1,'#fffbcd00']]);
  }));
  const dust=image(texture(684,'星尘环',g=>{g.shadowBlur=6;g.shadowColor='#ffdb8f';radial(g,97,i=>sparks(g,i));radial(g,19,i=>diamond(g,301+(i*31)%35,3+i%4,1.4));}));
  addNode(p,'anchor','root','光心','center',400,400);
  const turn=(n,a)=>idle.tracks[n]=[0,1,2,3,4].map(i=>key(i,i*a/4,1,1,'linear'));
  turn(dust,-360);
  // 12-fold / 8-fold symmetry permits slower continuous cycles.
  idle.tracks[outer]=[key(0,0,1,1,'linear'),key(4,120,1,1,'linear')];
  idle.tracks[inner]=[key(0,0,1,1,'linear'),key(4,-90,1,1,'linear')];
  for(const n of [halo,heart])idle.tracks[n]=[0,1,2,3,4].map(i=>key(i,0,i%2?1.08:.89,i%2?1:.7));
  for(const [i,n] of [halo,outer,inner,heart,dust].entries()){
    const sign=i%2?1:-1;
    burst.tracks[n]=[key(0,0,.26,0),key(.25+.05*i,sign*53,1.1),key(.8,sign*85,.93),key(1.16,sign*126,1),key(1.55,sign*183,1.24,0)];
  }
  burst.events=[{time:.45,name:'light_peak'}];p.selectedBone=outer;p.selectedLayer=p.layers.find(l=>l.bone===outer).id;
  p.asset={...p.textures[p.layers.find(l=>l.bone===inner).texture]};return p;
}
// Author a small burst or a repeating field of lights as editable sprite tracks.
export function emberEffect({count=10,color='#ffb367',duration=3,seed=51}={}){
  const p=newAsset('effect','浮光 · 微尘',640,640,transparent(),{rootKind:'group'});
  if(!Number.isInteger(count)||count<1||count>32||!Number.isFinite(duration)||duration<.25||duration>12||!/^#[\da-f]{6}$/i.test(color))throw Error('请检查光点数量、颜色和周期。');
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const t=texture(72,'微光',g=>{aura(g,35,[[0,'#fffbe7'],[.06,color],[.21,color+'92'],[1,color+'00']]);diamond(g,0,8,2.5,'#fffdeb');});
  const a=p.animations[0];a.duration=duration;a.name='上浮循环';
  let tid;
  for(let i=0;i<count;i++){
    const size=.36+rand()*.87;
    const n=addImageNode(p,'root',{...t,name:'光点 '+String(i+1).padStart(2,'0')},45+rand()*550,468+rand()*120,size);
    const l=p.layers.at(-1);
    if(tid){delete p.textures[l.texture];l.texture=tid;}else tid=l.texture;
    const dx=rand()*84-42,dy=rand()*215+175,phase=rand();
    const points=[0,.16,.42,.68,.9,.9999].map((u,k)=>({time:((u+phase)%1)*a.duration,x:Math.sin(u*TAU)*dx,y:-dy*u,rotation:dx*u,opacity:[0,.86,.56,1,.23,0][k],easing:'linear'}));
    a.tracks[n.id]=points.sort((a,b)=>a.time-b.time);
  }
  p.asset={...t};return p;
}

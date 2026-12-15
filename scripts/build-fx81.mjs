// Regenerate the portable, editable projects and their Godot asset twins.
import {createCanvas} from '@napi-rs/canvas';
import {mkdirSync,writeFileSync} from 'node:fs';
import {newAsset,addNode} from '../dist/asset-model.js';
import {addArc} from '../dist/fx-arc.js';
import {exportRuntime} from '../dist/engine.js';
import {assertGodotExportSupported} from '../dist/build-diagnostics.js';
import {emitterDefaults} from '../dist/fx.js';

const out='dist/assets/fx81/';
mkdirSync(out,{recursive:true});
const at={x:640,y:360};
const write=(file,obj)=>writeFileSync(out+file,JSON.stringify(obj)+'\n');
function texture(name,fn){
  const width=128,height=32,canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
  const image=ctx.createImageData(width,height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const c=255*fn((x+.5)/width,(y+.5)/height);
    image.data.set([c,c,c,255],(y*width+x)*4);
  }
  ctx.putImageData(image,0,0);
  return {src:canvas.toDataURL('image/png'),width,height,name};
}
const timed=(time,opacity,rotation=0,sx=1,sy=1)=>({time,x:0,y:0,rotation,sx,sy,opacity,easing:'smooth'});
const key=(time,value)=>({time,value,easing:'smooth'});
const profiles={
  sweep:{name:'横扫',angle:119,direction:-97,thickness:78,radius:275,bias:.55,tail:1.6,tip:.43},
  diagonal:{name:'斜向',angle:79,direction:-47,thickness:98,radius:281,bias:.33,tail:2.2,tip:.65},
  reverse:{name:'回旋',angle:144,direction:122,thickness:58,radius:207,bias:.68,tail:1.2,tip:.34,reverse:true},
  heavy:{name:'沉月',angle:100,direction:-37,thickness:130,radius:258,bias:.56,tail:2.15,tip:.49}
};

function make(heavy,blue){
  const variant=heavy?'heavy':'sweep',palette=blue?'azure':'gold',name=(heavy?'沉月 · 独立重劈':'流光 · 横扫')+(blue?' · 蓝白':' · 金白');
  const p=newAsset('effect',name,1280,720,null,{rootKind:'group',rootName:'演出原点'});
  p.id='fx81_'+variant+'_'+palette;
  addNode(p,'anchor','root','接触点','contact',at.x,at.y);
  p.textures.filament=texture('绸光 · 主图',(u,v)=>.87+.083*Math.sin(6*Math.PI*(u+v*.33))+.046*Math.sin(22*Math.PI*u+v*14));
  p.textures.fade=texture('内缘 · 定形',(u,v)=>Math.min(1,Math.pow(1-v,.38)*1.32,Math.sqrt(u)*3));
  const settings={mainTexture:'filament',maskTexture:'fade',mainSpeedX:-1.55,maskUV:'base',maskWrap:'clamp',
    maskClock:'fixed',distort:.028,noiseScaleX:.51,noiseScaleY:.17,noiseSpeedX:.6,dissolve:'direction',
    softness:.12,edgeWidth:.045,edgeIntensity:.78,intensity:1.13,blend:'normal'};
  p.fxMaterials={gold:{...settings,name:'日冕 · 金白',color:'#ffb541',edgeColor:'#fff6de'},
    azure:{...settings,name:'霜华 · 蓝白',color:'#48bbff',edgeColor:'#cefcff'}};
  const gold=blue?'#98eaff':'#ffe7a4',deep=blue?'#2687ff':'#ff8544';
  const layers=new Map(),actions=heavy?['heavy']:['sweep','diagonal','reverse'];
  for(const id of actions){
    const {name:label,...shape}=profiles[id],endAngle=(shape.direction+shape.angle/2)*Math.PI/180;
    const cx=-Math.cos(endAngle)*shape.radius,cy=-Math.sin(endAngle)*shape.radius;
    const parts=[];
    for(const rim of [false,true]){
      const {layer,node}=addArc(p,{...shape,cx,cy,segments:88,thickness:rim?shape.thickness*.104:shape.thickness},
        'root',at,label+(rim?' · 亮边':' · 主体'));
      layer.fxMaterial={id:palette,overrides:rim?{blend:'add',intensity:1.45,alpha:.84}:{}};
      layer.z=rim?12:10;
      parts.push({layer,node,rim});
    }
    layers.set(id,parts);
  }
  function emit(id,label,cfg){
    const b=addNode(p,'emitter','root',label,id,at.x,at.y);
    b.emitter={...emitterDefaults,seed:518,burst:8,rate:0,life:.19,gravityY:320,speed:285,direction:-80,spread:158,
      size:13,opacity:.9,radius:4,color:gold,endColor:deep,shape:'spark',z:22,...cfg};
  }
  emit('pin','碰点 · 亮芯',{shape:'glow',color:'#ffffff',size:heavy?168:112,endSize:12,speed:0,burst:1,life:.094,radius:0});
  emit('chip','碎屑 · 飞散',{burst:heavy?18:9,size:heavy?19:14,speed:heavy?418:308,life:heavy?.36:.25});
  if(heavy){
    emit('dust','落点 · 尘屑',{color:'#c49763',endColor:'#836a6c',shape:'circle',blend:'normal',size:4,endSize:10,
      gravityY:490,life:.38,direction:-90,spread:170,radius:22,speed:170,opacity:.65,burst:26});
    emit('charge','蓄势 · 聚光',{shape:'glow',size:46,endSize:1,rate:12,burst:0,life:.21,speed:48,opacity:.43});
    const b=p.bones.at(-1);b.x-=306;b.y-=300;b.tipX=b.x;b.tipY=b.y-40;
  }else{
    emit('guard','格挡 · 单侧',{burst:7,direction:-146,spread:62,life:.17,size:15});
    emit('left','拼刀 · 左',{direction:-153,spread:88,burst:9,life:.23});
    emit('right','拼刀 · 右',{direction:-27,spread:88,burst:9,life:.23,seed:74});
  }
  p.animations=[];
  for(const id of heavy?actions:[...actions,'block','clash']){
    const regular=layers.has(id),f=heavy?36:regular?12:0,t=f/60;
    const clip={id,name:profiles[id]?.name??(id==='block'?'格挡':'拼刀'),duration:t+.45,loop:false,tracks:{},
      events:[{name:'contact',time:t}],effects:{},fxKeys:{}};
    for(const [owner,parts] of layers)for(const {layer,node,rim} of parts){
      if(owner!==id){clip.tracks[node.id]=[timed(0,0)];continue;}
      const early=heavy?0:t-7/60,sign=id==='reverse'?-1:1;
      clip.tracks[node.id]=[
        timed(early,0,-sign*(heavy?44:20),.16,.4),
        ...(heavy?[timed(.39,.2,-sign*28,.21,.46)]:[]),
        timed(t-4/60,.72,-sign*9,.66,.83),timed(t,1),timed(t+(rim?4:11)/60,0)
      ];
      clip.fxKeys['layer:'+layer.id]={
        progress:[key(0,0),key(t+.042,0),key(t+.19,1)],
        intensity:[key(0,.9),key(t-2/60,1.07),key(t,rim?1.7:1.24),key(t+.1,.96)]
      };
    }
    const point=(id,start=t,end=start)=>{clip.effects[id]=[{start,end}];};
    point('pin');
    if(regular)point('chip');
    if(heavy){point('dust',t+1/60);point('charge',.18,.4);}
    if(id==='block')point('guard');
    if(id==='clash'){point('left');point('right');}
    p.animations.push(clip);
  }
  p.selectedBone=layers.get(variant)[0].node.id;
  assertGodotExportSupported(p);
  const file=variant+'-'+palette;
  write(file+'.json',p);
  write(file+'.motion.json',exportRuntime(p));
}
for(const heavy of [false,true])for(const blue of [false,true])make(heavy,blue);

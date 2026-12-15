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
function texture(name,width,height,sample){
  const canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
  const image=ctx.createImageData(width,height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    image.data.set(sample((x+.5)/width,(y+.5)/height),(y*width+x)*4);
  }
  ctx.putImageData(image,0,0);
  return {src:canvas.toDataURL('image/png'),width,height,name};
}
const gray=value=>[255*value,255*value,255*value,255];
const wave=(u,cycles)=>Math.sin(Math.PI*2*u*cycles);
const ridge=(v,center,width)=>Math.exp(-Math.pow((v-center)/width,2));
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};

function silk(u,v){
  const broad=wave(u+v*.26,3)*.07+wave(u-v*.18,7)*.064;
  const bands=ridge(v,.20+wave(u,2)*.086,.062)*(.23+wave(u,5)*.11)
    +ridge(v,.44+wave(u+.18,2)*.095,.048)*(.26+wave(u+.11,4)*.13)
    +ridge(v,.68+wave(u+.1,3)*.075,.036)*(.24+wave(u+.32,7)*.12);
  const value=.45+broad+bands+ridge(v,0,.2)*.32;
  return [value*255,value*238,value*225,255];
}
function bodyMask(u,v){
  const feather=.55+wave(u+.04,3)*.11+wave(u+.17,7)*.05;
  const density=1-smooth(feather,1,v);
  const cuts=ridge(v,.60+wave(u+.2,2)*.17,.11)*smooth(.32,.86,wave(u+v*.23,6));
  return gray((.38+.62*smooth(0,.2,u))*density*(1-.48*cuts));
}
function flash(u,v,blue){
  const x=2*u-1,y=2*v-1;
  const blade=1-smooth(.06,1,Math.abs(x)+5.7*Math.abs(y+.11*x));
  const cross=1-smooth(.03,1,2.35*Math.abs(y)+10*Math.abs(x-.18*y));
  const center=1-smooth(.03,.27,Math.hypot(1.35*x,2.7*y));
  const heat=Math.max(center,blade*.7,cross*.6);
  const accent=blue?[85,191,255]:[255,144,57];
  return [...accent.map(channel=>channel+(255-channel)*heat),255*Math.max(center,blade*.86,cross*.69)];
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
  p.textures.filament=texture('绸光 · 流纹',256,48,silk);
  p.textures.fade=texture('内缘 · 断续羽化',256,48,bodyMask);
  p.textures.rim=texture('刃线 · 锻纹',128,16,(u,v)=>gray(.77+.16*wave(u+v*.1,4)+.063*wave(u,13)));
  p.textures.echo=texture('余锋 · 断续线',192,16,(u,v)=>gray((1-smooth(.31,1,v))*smooth(.06,.23,u)
    *(1-smooth(.72,.98,u))*(.15+.85*smooth(-.68,.49,wave(u+.1,3)))));
  p.textures.pin=texture('接触 · 锐星',128,128,(u,v)=>flash(u,v,blue));
  const settings={mainTexture:'filament',maskTexture:'fade',mainSpeedX:-2.35,mainWrap:'repeat',maskUV:'base',maskWrap:'clamp',
    maskClock:'fixed',dissolve:'direction',softness:.11,edgeWidth:.022,edgeIntensity:.28,intensity:1.18,blend:'normal'};
  p.fxMaterials={gold:{...settings,name:'日冕 · 金白',color:'#ff9b3d',edgeColor:'#ffcf95'},
    azure:{...settings,name:'霜华 · 蓝白',color:'#47b8ff',edgeColor:'#b7f4ff'}};
  const light=blue?'#d6faff':'#fff0c2',deep=blue?'#36a8ff':'#f68743';
  const layers=new Map(),actions=heavy?['heavy']:['sweep','diagonal','reverse'];
  for(const id of actions){
    const {name:label,...shape}=profiles[id],endAngle=(shape.direction+shape.angle/2)*Math.PI/180;
    const cx=-Math.cos(endAngle)*shape.radius,cy=-Math.sin(endAngle)*shape.radius;
    const parts=[];
    const surfaces=[
      {role:'body',name:'主体',arc:{},material:{},z:10},
      {role:'rim',name:'亮边',arc:{thickness:shape.thickness*.125,tail:1.09,tip:.42},
        material:{mainTexture:'rim',maskTexture:'',blend:'add',intensity:1.34,alpha:.88},z:12},
      // A shorter, broken line above the silhouette separates the cutting edge from the travelling wake.
      {role:'echo',name:'余锋',arc:{radius:shape.radius+(heavy?17:12),angle:shape.angle-13,direction:shape.direction-1,
        thickness:heavy?12:8.8,tail:.74,tip:.52},
        material:{mainTexture:'rim',mainSpeedX:-1,maskTexture:'echo',blend:'add',alpha:.72},z:8}
    ];
    for(const {role,name,arc,material,z} of surfaces){
      const {layer,node}=addArc(p,{...shape,cx,cy,segments:88,...arc},'root',at,label+' · '+name);
      layer.fxMaterial={id:palette,overrides:material};
      layer.z=z;
      parts.push({layer,node,role});
    }
    layers.set(id,parts);
  }
  function emit(id,label,cfg){
    const b=addNode(p,'emitter','root',label,id,at.x,at.y);
    b.emitter={...emitterDefaults,seed:518,burst:8,rate:0,life:.19,gravityY:320,speed:285,direction:-80,spread:158,
      size:13,opacity:.9,radius:4,color:light,endColor:deep,shape:'spark',z:22,...cfg};
    return b;
  }
  emit('pin','碰点 · 亮芯',{texture:'pin',size:heavy?136:104,endSize:12,speed:0,direction:0,spread:0,gravityY:0,
    burst:1,life:.079,radius:0,alphaCurve:[.92,1,.58,.13,0]});
  emit('chip','碎屑 · 飞散',{seed:908,burst:heavy?13:7,size:heavy?29:21,speed:heavy?470:368,
    direction:heavy?-68:-26,spread:heavy?152:114,speedRandom:.63,life:heavy?.32:.255,radius:9,
    alphaCurve:[.8,1,.76,.31,0],sizeCurve:[.1,0,.18,.66,1]});
  emit('fleck','余火 · 细屑',{seed:719,burst:0,rate:heavy?100:78,size:heavy?9:7,endSize:1,gravityY:248,
    speed:heavy?265:235,direction:heavy?-80:-30,spread:heavy?186:158,speedRandom:.67,life:heavy?.34:.27,
    radius:12,opacity:.78,alphaCurve:[.72,1,.61,.22,0]});
  if(heavy){
    emit('dust','落点 · 尘屑',{color:blue?'#7591ad':'#c39b78',endColor:'#736875',shape:'circle',blend:'normal',
      size:4,endSize:8,gravityY:510,life:.33,direction:-90,spread:170,radius:20,speed:153,opacity:.55,burst:17,z:9});
    const charge=emit('charge','蓄势 · 聚光',{size:19,endSize:2,rate:25,burst:0,life:.26,speed:138,speedRandom:.6,
      direction:56,spread:27,gravityY:0,opacity:.78,radius:19,alphaCurve:[0,1,.72,.34,0]});
    charge.x-=142;charge.y-=168;charge.tipX=charge.x;charge.tipY=charge.y-40;
  }else{
    emit('guard','格挡 · 单侧',{burst:9,direction:-146,spread:66,life:.21,size:19,speedRandom:.53});
    emit('left','拼刀 · 左',{direction:-153,spread:81,burst:9,life:.26,size:17,speedRandom:.52});
    emit('right','拼刀 · 右',{direction:-27,spread:81,burst:9,life:.26,size:17,speedRandom:.52,seed:74});
  }
  p.animations=[];
  for(const id of heavy?actions:[...actions,'block','clash']){
    const regular=layers.has(id),f=heavy?36:regular?12:0,t=f/60;
    const clip={id,name:profiles[id]?.name??(id==='block'?'格挡':'拼刀'),duration:t+.45,loop:false,tracks:{},
      events:[{name:'contact',time:t}],effects:{},fxKeys:{}};
    for(const [owner,parts] of layers)for(const {layer,node,role} of parts){
      if(owner!==id){clip.tracks[node.id]=[timed(0,0)];continue;}
      const early=heavy?0:t-7/60,sign=id==='reverse'?-1:1,rim=role==='rim',echo=role==='echo';
      clip.tracks[node.id]=[
        timed(early,0,-sign*(heavy?44:20),.16,.4),
        ...(heavy?[timed(.39,rim?.09:.18,-sign*28,.21,.46)]:[]),
        timed(t-4/60,rim?.51:echo?.28:.71,-sign*9,.66,.83),timed(t,echo?.65:1),
        timed(t+(rim?3:echo?5:4)/60,rim?.45:echo?.49:.73,sign*(rim?2.2:echo?9:4),1.023,1.038),
        timed(t+(rim?6:echo?15:11)/60,0,sign*(echo?21:9),1.08,1.11)
      ];
      clip.fxKeys['layer:'+layer.id]={
        progress:[key(0,0),key(t+(rim?.014:echo?.042:.026),0),key(t+(echo?.23:.17),1)],
        intensity:[key(0,.96),key(t-2/60,1.17),key(t,rim?1.58:echo?1.26:1.29),key(t+.1,.92)]
      };
    }
    const point=(id,start=t,end=start)=>{clip.effects[id]=[{start,end}];};
    const shape=profiles[id];
    const tangent=shape?shape.direction+shape.angle/2+90: (id==='block'?-41:-17);
    clip.tracks.pin=[timed(0,1,tangent)];
    point('pin');
    if(regular){point('chip');point('fleck',t+1/60,t+6/60);}
    if(heavy){
      point('dust',t+1/60);point('charge',.18,.4);
      clip.tracks.charge=[timed(.18,1),{...timed(.4,1),x:57,y:65}];
    }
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

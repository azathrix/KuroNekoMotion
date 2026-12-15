import {newAsset,addNode,nodeOf} from './asset-model.js';
import {emitterDefaults,trailDefaults} from './fx.js';
import {transparent} from './sigil.js';
import {renderCharacter,samplePose} from './engine.js';

export const fxPresets={
  emitter:{name:'粒子发射器',kind:'emitter',generic:true,note:'通用参数，可自由设置发射、运动和外观',config:{seed:1,rate:20,burst:0,life:1,speed:80,speedRandom:0,direction:-90,spread:30,gravityX:0,gravityY:0,radius:0,size:8,endSize:8,color:'#ffffff',endColor:'#ffffff',opacity:1,shape:'circle',blend:'normal',space:'asset'}},
  trail:{name:'拖尾',kind:'trail',generic:true,note:'跟随挂点运动，宽度、颜色和保留时间可调',config:{life:.2,width:24,endWidth:0,samples:24,color:'#ffffff',endColor:'#ffffff',opacity:1,blend:'normal',point:'pivot',offsetX:0,offsetY:0}},
  ember:{name:'余烬',kind:'emitter',note:'缓缓上浮，随时间缩小',config:{rate:26,life:2.2,speed:54,speedRandom:.55,direction:-90,spread:32,gravityY:-8,radius:85,size:8,endSize:1,color:'#ffd398',endColor:'#b44a3a',opacity:.85,shape:'glow'}},
  spark:{name:'迸发火花',kind:'emitter',note:'瞬间绽开，飞散并下落',config:{rate:0,burst:52,life:.68,speed:230,speedRandom:.65,direction:-90,spread:300,gravityY:220,radius:6,size:11,endSize:1,color:'#fff0c4',endColor:'#ff703c',opacity:1,shape:'spark'}},
  mist:{name:'雾光',kind:'emitter',note:'柔和光团，适合环境氛围',config:{rate:8,life:3,speed:24,speedRandom:.5,direction:-90,spread:70,gravityY:-3,radius:100,size:30,endSize:80,color:'#8eb5d8',endColor:'#7284af',opacity:.16,shape:'glow',blend:'normal'}},
  slash:{name:'刀光拖尾',kind:'trail',note:'沿挂点的运动轨迹留下光带',config:{life:.22,width:46,endWidth:0,samples:32,color:'#ffedc2',endColor:'#e17b48',opacity:.85}}
};

export function attachFx(project,clipId,presetId,parentId,x,y){
  const preset=fxPresets[presetId];
  const parent=nodeOf(project,parentId),a=project.animations.find(v=>v.id===clipId);
  if(!preset||!parent||!a)throw Error('请选择有效的特效、挂点和动作。');
  const b=addNode(project,preset.kind,parent.id,preset.name,'',x,y);
  b[preset.kind]=structuredClone({...((preset.kind==='emitter')?emitterDefaults:trailDefaults),...preset.config});
  b[preset.kind].z=Math.max(0,...project.layers.map(l=>l.z),...project.bones.map(n=>(n.emitter||n.trail)?.z||0))+1;
  return b;
}

function ribbonBrush(core){
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=64;
  const ctx=canvas.getContext('2d'),image=ctx.createImageData(canvas.width,canvas.height);
  const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
  for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
    const u=(x+.5)/canvas.width,v=(y+.5)/canvas.height*2-1;
    const width=Math.pow(Math.sin(Math.PI*u),core ? .33 : .63);
    const profile=Math.max(0,1-Math.abs(v)/width);
    const taper=smooth(0,.2,u)*(1-smooth(core ? .91 : .84,1,u));
    const ripple=Math.sin(u*15+v*6);
    const strand=Math.exp(-Math.pow((Math.abs(v)-width*.49-ripple*.06)/.063,2));
    // Put a hot ridge against the outside, and let the translucent inner
    // wake catch a second fine reflection as the ribbon turns.
    const ridge=Math.exp(-Math.pow((v+width*.44+ripple*.04)/.19,2));
    const filament=Math.exp(-Math.pow((v+width*.59+ripple*.04)/.036,2));
    const light=176+14*Math.sin(u*26-v*3)+45*strand;
    const warm=core?[255,243+12*u,202+53*u]:
      [255,light*(.54+.4*u)+88*ridge+55*filament,light*(.21+.1*u)+85*ridge+140*filament];
    const alpha=255*taper*(core?Math.pow(profile,.66):
      Math.pow(profile,.42)*(.68+.33*strand+.82*ridge+.45*filament));
    image.data.set([...warm,alpha],(y*canvas.width+x)*4);
  }
  ctx.putImageData(image,0,0);
  return canvas;
}

// A reproducible asset demonstrates authored motion plus genuinely simulated particles.
// No combat state, movement target or impact decision is stored here.
export function slashDemo(){
  const p=newAsset('effect','流火 · 刀光与星屑',800,800,transparent(),{rootKind:'group'});
  p.id='atelier_slash_v8';
  p.animations=[{id:'slash',name:'弦月 · 斩击',duration:1.8,loop:true,tracks:{},events:[{time:.49,name:'slash_peak'}]},
    {id:'double_slash',name:'双斩 · 回旋',duration:2.6,loop:true,tracks:{},events:[{time:.47,name:'slash_peak'},{time:1.25,name:'slash_peak'}]}];
  const pivot=addNode(p,'group','root','挥动轴','swing',380,425);
  const blade=addNode(p,'anchor',pivot.id,'刀尖挂点','blade_tip',605,425);
  blade.tipX=625;blade.tipY=425;
  const halo=attachFx(p,'slash','slash',blade.id,blade.x,blade.y);halo.name='刀光 · 琥珀光晕';
  halo.trail={...halo.trail,width:135,endWidth:35,life:.24,opacity:1,color:'#ff9446',endColor:'#9b3646',samples:48,
    blend:'normal',offsetX:-26};
  const edge=attachFx(p,'slash','slash',blade.id,blade.x,blade.y);edge.name='刀光 · 明亮刃线';
  edge.trail={...edge.trail,width:24,endWidth:7,life:.20,opacity:1,color:'#fff3d7',endColor:'#f6ad5e',samples:48,offsetX:3};
  const textureImages={};
  for(const [node,id,name] of [[halo,'sweep_body','琥珀刀光 · 流纹'],[edge,'sweep_edge','刀光 · 锐缘']]){
    const brush=ribbonBrush(node===edge);
    p.textures[id]={name,width:brush.width,height:brush.height,src:brush.toDataURL('image/png')};
    textureImages[id]=brush;
    node.trail.texture=id;
  }
  const sparks=attachFx(p,'slash','spark',blade.id,blade.x,blade.y);sparks.name='刃尖 · 飞散星屑';
  sparks.emitter={...sparks.emitter,seed:191,rate:92,burst:0,life:.42,speed:182,direction:6,spread:140,
    gravityY:72,size:11,endSize:1,radius:9,color:'#ffe7aa',endColor:'#f38b4b',alphaCurve:[.74,1,.42,.08,0]};
  const flash=attachFx(p,'slash','spark',blade.id,blade.x,blade.y);flash.name='亮点 · 短促爆发';
  flash.emitter={...flash.emitter,seed:831,burst:8,life:.24,speed:298,direction:8,spread:174,size:25,
    gravityY:110,radius:8,alphaCurve:[.76,1,.64,.13,0]};
  const key=(time,rotation,x=0,y=0,easing='smooth')=>({time,rotation,x,y,easing});
  p.animations[0].tracks[pivot.id]=[key(0,-65),key(.18,-76,-12,8),key(.30,-72,-10,8),key(.57,84,20,-12),key(.72,90,23,-12),key(1.18,-65),key(1.8,-65)];
  p.animations[1].tracks[pivot.id]=[key(0,-65),key(.20,-76,-12,8),key(.30,-72),key(.58,84,20,-12),key(.84,90,18,-6),key(1.06,95,16,0),key(1.38,-95,-18,-5),key(1.56,-100,-18,-5),key(2.15,-65),key(2.6,-65)];
  for(const a of p.animations){
    const windows=a.id==='slash'?[{start:.30,end:.59}]:[{start:.30,end:.60},{start:1.06,end:1.40}];
    a.effects={[halo.id]:structuredClone(windows),[edge.id]:structuredClone(windows),[sparks.id]:structuredClone(windows),[flash.id]:[{start:.49,end:.49},...(a.id==='double_slash'?[{start:1.24,end:1.24}]:[])]};
  }
  p.selectedBone=halo.id;
  const preview=document.createElement('canvas');preview.width=800;preview.height=800;
  renderCharacter(preview.getContext('2d'),p,samplePose(p,'slash',.52),null,{animationId:'slash',time:.52,textureImages});
  p.asset={src:preview.toDataURL('image/png'),width:800,height:800,name:'刀光预览'};
  return p;
}

export function withAtmosphere(project){
  const p=structuredClone(project),clip=p.animations[0];
  const sparks=attachFx(p,clip.id,'ember','balcony',800,795);
  sparks.name='深渊 · 上浮余烬';
  sparks.emitter={...sparks.emitter,rate:30,life:2.6,radius:170,direction:-90,spread:42,speed:70,size:6,endSize:0,gravityY:-12,seed:91};
  const dust=attachFx(p,clip.id,'mist','choir',800,350);
  dust.name='月光 · 漂浮微尘';
  dust.emitter={...dust.emitter,rate:9,life:2.4,radius:185,speed:13,size:5,endSize:10,opacity:.48,blend:'add',color:'#a4c5e1',endColor:'#5a7cae',seed:104};
  for(const a of p.animations){
    (a.effects??={})[sparks.id]=[{start:0,end:Math.max(.1,a.duration-2.6)}];
    a.effects[dust.id]=[{start:0,end:Math.max(.1,a.duration-2.4)}];
  }
  return p;
}

export function withSwordFx(project){
  const p=structuredClone(project),sword=nodeOf(p,'sword');
  if(!sword)return p;
  const a=p.animations.find(a=>a.id==='attack_01');if(!a)return p;
  const halo=attachFx(p,a.id,'slash',sword.id,sword.tipX,sword.tipY);
  halo.name='剑刃 · 琥珀刀光';halo.trail={...halo.trail,life:.16,width:58,opacity:.35,color:'#ffc98a',endColor:'#ce795c',samples:32};
  const edge=attachFx(p,a.id,'slash',sword.id,sword.tipX,sword.tipY);
  edge.name='剑刃 · 明亮拖尾';edge.trail={...edge.trail,life:.12,width:12,opacity:.9,color:'#fff0cd',endColor:'#ffc579',samples:32};
  for(const clip of p.animations){
    if(!(clip.id.startsWith('attack')||clip.id==='heavy_attack'))continue;
    const windows=clip.events.filter(e=>/^hit_\d$|^heavy_hit$/.test(e.name)).map(e=>({start:Math.max(0,e.time-.10),end:Math.min(clip.duration,e.time+.09)}));
    (clip.effects??={})[halo.id]=structuredClone(windows);clip.effects[edge.id]=structuredClone(windows);
  }
  return p;
}

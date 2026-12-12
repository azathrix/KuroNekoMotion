import {newAsset} from './asset-model.js';
import {attachFx} from './fx-presets.js';
import {transparent} from './sigil.js';

export function createPropertyDemo(){
  const project=newAsset('effect','能量脉冲 · 属性动画',800,800,transparent(),{rootKind:'group'});
  project.id='atelier_property_demo_v18';
  project.animations=[{id:'pulse',name:'蓄力与消散',duration:3,loop:true,tracks:{},events:[],effects:{},propertyTracks:{}}];
  const clip=project.animations[0];
  const halo=attachFx(project,clip.id,'emitter','root',400,430);halo.name='脉冲 · 发射速率';
  halo.emitter={...halo.emitter,seed:18,rate:25,life:.9,speed:160,speedRandom:.45,direction:-90,spread:360,radius:9,size:30,endSize:0,color:'#96e8f2',endColor:'#6683d8',shape:'glow',blend:'add'};
  const sparks=attachFx(project,clip.id,'emitter','root',400,430);sparks.name='星屑 · 柔光';
  sparks.emitter={...sparks.emitter,seed:73,rate:30,life:1.4,speed:90,speedRandom:.5,direction:-90,spread:300,radius:25,size:7,endSize:0,color:'#f3d3a5',endColor:'#ce915d',shape:'spark',blend:'add'};
  clip.effects[halo.id]=[{start:0,end:2.4}];clip.effects[sparks.id]=[{start:.25,end:2.2}];
  clip.propertyTracks[halo.id]={
    'emitter.rate':[{time:0,value:4,easing:'smooth'},{time:.8,value:150,easing:'smooth'},{time:1.45,value:40,easing:'smooth'},{time:2.4,value:0,easing:'linear'},{time:3,value:4,easing:'linear'}],
    'emitter.opacity':[{time:0,value:.18,easing:'smooth'},{time:.65,value:1,easing:'linear'},{time:1.6,value:.75,easing:'smooth'},{time:2.8,value:0,easing:'linear'},{time:3,value:.18,easing:'linear'}],
  };
  project.selectedBone=halo.id;
  return project;
}

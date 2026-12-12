// Small generated technical preset for interpolation/runtime verification.
// Uses one existing texture, two rigid/weighted layers, all transform channels,
// and effects whose birth/history queries must use the same easing as geometry.
import {newAsset,addNode,addImageNode} from '../../dist/asset-model.js';
import {gradientSkin} from '../../dist/skin-weights.js';

export const easingCases=[
  {id:'implicit_linear'},
  {id:'linear',easing:'linear'},
  {id:'smooth',easing:'smooth'},
  {id:'step',easing:'step'},
  {id:'ease',easing:'bezier',curve:[.25,.1,.25,1]},
  {id:'ease_in',easing:'bezier',curve:[.42,0,1,1]},
  {id:'ease_out',easing:'bezier',curve:[0,0,.58,1]},
  {id:'ease_in_out',easing:'bezier',curve:[.42,0,.58,1]},
  {id:'vertical_start',easing:'bezier',curve:[0,1,0,1]},
  {id:'vertical_end',easing:'bezier',curve:[1,0,1,0]},
  {id:'crossed_handles',easing:'bezier',curve:[1,0,0,1]},
  {id:'flat_handles',easing:'bezier',curve:[0,0,1,1]}
];

export function easingFixture(texture){
  const project=newAsset('generic','Interpolation verification',192,192,undefined,{rootKind:'group'});
  project.id='easing_verification_v15';
  project.bones[0].setupTransform={x:3,y:-2,rotation:8,sx:1.12,sy:.92};
  const joint=addNode(project,'bone','root','Joint','joint',70,72);
  joint.setupTransform={rotation:-12,sx:.85,sy:1.15};
  const sprite=addImageNode(project,'joint',texture,78,79,12/texture.width);
  const skin=project.layers.at(-1);skin.opacity=.8;skin.skin=gradientSkin(skin,2,2,'root');
  const rigid=addImageNode(project,'root',texture,125,92,9/texture.width);
  project.layers.at(-1).opacity=.7;
  const tip=addNode(project,'anchor','joint','Weapon tip','tip',102,56);
  const emitter=addNode(project,'emitter',tip.id,'Birth history','spark',102,56);
  Object.assign(emitter.emitter,{space:'asset',rate:7,burst:2,life:.7,speed:17,speedRandom:.2,
    direction:20,spread:60,radius:2,gravityX:1,gravityY:3,size:4,endSize:1,opacity:.8});
  const local=addNode(project,'emitter',tip.id,'Current transform','local_spark',102,56);
  Object.assign(local.emitter,{...emitter.emitter,space:'local',rate:5});
  const trail=addNode(project,'trail',tip.id,'Weapon history','trail',102,56);
  Object.assign(trail.trail,{life:.4,width:6,endWidth:0,samples:6,opacity:.7});
  const mode=entry=>entry.easing?{easing:entry.easing,...(entry.curve?{curve:[...entry.curve]}:{})}:{};
  const rootKeys=entry=>[
    {time:0,x:0,y:0,rotation:170,sx:.7,sy:1.3,opacity:.8,...mode(entry)},
    {time:1,x:36,y:-13,rotation:-170,sx:1.6,sy:.6,opacity:.2}
  ];
  const jointKeys=entry=>[
    {time:0,x:-3,y:2,rotation:-20,sx:.9,sy:1.2,opacity:.9,...mode(entry)},
    {time:1,x:14,y:9,rotation:61,sx:1.2,sy:.8,opacity:.4}
  ];
  const effects={spark:[{start:0,end:1.8}],local_spark:[{start:0,end:1.8}],trail:[{start:0,end:1.8}]};
  project.animations=easingCases.map(entry=>({id:entry.id,name:entry.id,duration:2,loop:false,
    tracks:{root:rootKeys(entry),joint:jointKeys(entry),[sprite.id]:[{time:0,opacity:.8}],
      [rigid.id]:[{time:0,rotation:-12},{time:2,rotation:23}]},events:[{time:.25,name:'windup'},{time:.75,name:'hit'}],effects:structuredClone(effects)}));
  for(const entry of [easingCases.find(c=>c.id==='step'),easingCases.find(c=>c.id==='crossed_handles')]){
    const seam=mode(entry),rootTrack=rootKeys(entry),jointTrack=jointKeys(entry);
    rootTrack[0].time=.25;rootTrack[1]={...rootTrack[1],time:1.5,...seam};
    jointTrack[0].time=.25;jointTrack[1]={...jointTrack[1],time:1.5,...seam};
    project.animations.push({id:entry.id+'_loop',name:entry.id+' loop seam',duration:2,loop:true,
      tracks:{root:rootTrack,joint:jointTrack},events:[],effects:structuredClone(effects)});
  }
  return project;
}

export const easingSampleTimes=[-.1,0,1e-10,.03,.14285714285714285,.249999999,.25,.250000001,
  .499999999,.5,.500000001,.749999999,.75,.999999999,1,1.000000001,1.499999999,1.5,1.999999999,2,2.25];

import { validateProject, samplePose, getBoneWorld } from './engine.js';
import {solveTwoBoneDetailed,setWorldRotation,makeSampleTimes} from './kinematics.js';

export const ATLAS_PART_ORDER = ['head','hair_back','torso','pelvis','upper_arm_l','forearm_l','upper_arm_r','forearm_r','thigh_l','shin_l','thigh_r','shin_r','skirt_l','skirt_r','veil','sword'];

// Source-space crop and socket estimates for the supplied 1254px atlas. Custom
// metadata can replace every crop and anchor; the editor can adjust the result.
const SOURCE = {
  head:{rect:[72,23,198,284],anchors:{pivot:[177,249]}},
  hair_back:{rect:[339,7,264,302],anchors:{pivot:[156,27]}},
  torso:{rect:[693,9,202,300],anchors:{pivot:[162,26],waist:[170,272],shoulder_l:[91,78],shoulder_r:[218,90]}},
  pelvis:{rect:[969,75,253,188],anchors:{pivot:[152,88],hip_l:[106,144],hip_r:[205,146]}},
  upper_arm_l:{rect:[92,325,120,291],anchors:{pivot:[173,37],tip:[139,282]}},
  forearm_l:{rect:[385,327,123,279],anchors:{pivot:[155,30],tip:[136,235]}},
  upper_arm_r:{rect:[732,326,116,286],anchors:{pivot:[138,26],tip:[177,286]}},
  forearm_r:{rect:[1046,318,142,302],anchors:{pivot:[132,16],tip:[219,256]}},
  thigh_l:{rect:[93,638,134,293],anchors:{pivot:[156,24],tip:[183,287]}},
  shin_l:{rect:[433,636,89,292],anchors:{pivot:[157,24],tip:[151,220]}},
  thigh_r:{rect:[716,638,132,292],anchors:{pivot:[157,24],tip:[120,289]}},
  shin_r:{rect:[1063,636,89,292],anchors:{pivot:[153,24],tip:[165,220]}},
  skirt_l:{rect:[50,945,194,305],anchors:{pivot:[210,15]}},
  skirt_r:{rect:[380,947,195,300],anchors:{pivot:[97,21]}},
  veil:{rect:[656,949,209,300],anchors:{pivot:[176,24],face_opening:[186,69]}},
  sword:{rect:[1052,945,87,301],anchors:{pivot:[151,38],tip:[154,302]}}
};
const NAMES = {head:'脸与前发',hair_back:'后发',torso:'胸衣与躯干',pelvis:'腰带与内裙',upper_arm_l:'左上臂',forearm_l:'左前臂与袖口',hand_l:'握剑手 · 独立腕骨',upper_arm_r:'右上臂',forearm_r:'右前臂与手',thigh_l:'左大腿',shin_l:'左小腿',foot_l:'左脚 · 独立附件',thigh_r:'右大腿',shin_r:'右小腿',foot_r:'右脚 · 独立附件',skirt_l:'左衣摆',skirt_r:'右衣摆',veil:'头纱',sword:'长剑'};
const DEG = Math.PI/180;
const clone = value => structuredClone(value);

/** Assemble the supplied 16-part atlas into a version-2 editable character.
 * rects accepts an id->rect map, metadata.parts, or the complete metadata object.
 * A part entry may include alpha_bbox, cell and suggested_anchors_in_cell.
 */
export function createLayeredProject({textures,rects=null,rigParts=null,name='SELENE · 分层动作示例',sourceSrc='assets/hero.png'}={}) {
  if (!textures?.normal?.src || !(textures.normal.width>0) || !(textures.normal.height>0)) throw new Error('A normal atlas texture with src, width and height is required.');
  const textureMap=clone(textures), atlas=textureMap.normal, densityX=atlas.width/1254, densityY=atlas.height/1254;
  const supplied=Array.isArray(rects)?Object.fromEntries(rects.map(item=>[item.id,item])):Array.isArray(rects?.parts)?Object.fromEntries(rects.parts.map(item=>[item.id,item])):rects||{};
  const parts={};
  for(const [index,id] of ATLAS_PART_ORDER.entries()) {
    const entry=supplied[id], source=SOURCE[id], col=index%4,row=Math.floor(index/4);
    const x0=Math.round(col*atlas.width/4),y0=Math.round(row*atlas.height/4),x1=Math.round((col+1)*atlas.width/4),y1=Math.round((row+1)*atlas.height/4);
    const baseCell={x:Math.round(col*1254/4),y:Math.round(row*1254/4),width:Math.round((col+1)*1254/4)-Math.round(col*1254/4),height:Math.round((row+1)*1254/4)-Math.round(row*1254/4)};
    const cell=entry?.cell||{x:x0,y:y0,width:x1-x0,height:y1-y0};
    const candidate=entry?.alpha_bbox||entry?.rect||(entry?.x!==undefined?entry:null);
    const rect=candidate?clone(candidate):{x:source.rect[0]*densityX,y:source.rect[1]*densityY,width:source.rect[2]*densityX,height:source.rect[3]*densityY};
    const anchors={};
    for(const [key,value] of Object.entries(entry?.suggested_anchors_in_cell||source.anchors)) anchors[key]={
      x:cell.x+value[0]*(entry?.suggested_anchors_in_cell?1:cell.width/baseCell.width),
      y:cell.y+value[1]*(entry?.suggested_anchors_in_cell?1:cell.height/baseCell.height)};
    parts[id]={rect,anchors};
  }
  // Calibrated sockets overlap the solid sleeve/knee artwork rather than the
  // artificial cut-end ellipses painted into the source atlas.
  const sourcePoint=(x,y)=>({x:x*densityX,y:y*densityY});
  const cropY=(id,top,bottom)=>{const rect=parts[id].rect;rect.y=top*densityY;rect.height=(bottom-top)*densityY;};
  parts.torso.anchors.shoulder_l=sourcePoint(710,86);
  parts.upper_arm_l.anchors.tip=sourcePoint(139,574);cropY('upper_arm_l',325,581);
  parts.forearm_l.anchors.pivot=sourcePoint(469,367);cropY('forearm_l',344,609);
  parts.upper_arm_r.anchors.tip=sourcePoint(804,574);cropY('upper_arm_r',326,592);
  parts.forearm_r.anchors.pivot=sourcePoint(1073,355);cropY('forearm_r',340,623);
  parts.thigh_l.anchors.tip=sourcePoint(184,897);parts.thigh_r.anchors.tip=sourcePoint(749,898);
  for(const [side,x,pivotX,soleX] of [['l',432,467,511],['r',1062,1097,1141]]){
    const id='shin_'+side;parts[id].rect={x:x*densityX,y:635*densityY,width:93*densityX,height:195*densityY};
    parts[id].anchors.tip=sourcePoint(pivotX,824);
    parts['foot_'+side]={rect:{x:x*densityX,y:812*densityY,width:93*densityX,height:119*densityY},anchors:{pivot:sourcePoint(pivotX,824),tip:sourcePoint(soleX,927)}};
  }
  // Optional example-only masked parts. New AI atlases do not inherit this
  // character's hand outline or pixels unless a caller explicitly supplies it.
  const separateHand=Boolean(rigParts?.hand_l&&rigParts?.forearm_l);
  if(separateHand){
    const hand=rigParts.hand_l,arm=rigParts.forearm_l;
    parts.forearm_l.rect=clone(arm.sourceRect);parts.forearm_l.anchors.tip={x:hand.pivot.x,y:hand.pivot.y};
    parts.hand_l={rect:clone(hand.sourceRect),anchors:{pivot:clone(hand.pivot),tip:clone(hand.grip)}};
  }
  const layers=[], placed={};
  function place(id,bone,z,target,sx,sy=sx,rotation=0,anchor='pivot') {
    const data=parts[id],rect=data.rect,sourceAnchor=data.anchors[anchor]||data.anchors.pivot;
    sx/=densityX;sy/=densityY;
    const width=rect.width*sx,height=rect.height*sy,angle=rotation*DEG,c=Math.cos(angle),s=Math.sin(angle);
    const u=(sourceAnchor.x-rect.x)*sx-width/2,v=(sourceAnchor.y-rect.y)*sy-height/2;
    const layer={id,name:NAMES[id],bone,z,visible:true,locked:false,texture:'normal',appearanceLinked:true,
      rect:clone(rect),x:target.x-c*u+s*v-width/2,y:target.y-s*u-c*v-height/2,width,height,rotation,opacity:1};
    layers.push(layer);placed[id]={layer,sx,sy};return layer;
  }
  function socket(id,key='pivot') {
    const {layer,sx,sy}=placed[id],anchor=parts[id].anchors[key]||parts[id].anchors.pivot;
    const u=(anchor.x-layer.rect.x)*sx-layer.width/2,v=(anchor.y-layer.rect.y)*sy-layer.height/2;
    const c=Math.cos(layer.rotation*DEG),s=Math.sin(layer.rotation*DEG);
    return{x:layer.x+layer.width/2+c*u-s*v,y:layer.y+layer.height/2+s*u+c*v};
  }
  const neck={x:530,y:300},headNeck={x:550,y:304};
  place('torso','chest',36,neck,1.2);
  place('head','head',48,headNeck,1.04);
  place('hair_back','hair_l',2,{x:542,y:100},1.45,1.55);
  place('veil','hair_r',0,{x:550,y:154},1.75,1.75,0,'face_opening');
  const waist=socket('torso','waist');
  place('pelvis','root',24,{x:waist.x,y:waist.y+8},1.08,.80);
  place('upper_arm_l','upper_arm_l',45,socket('torso','shoulder_l'),.95,.95,8);
  place('forearm_l','forearm_l',44,socket('upper_arm_l','tip'),.92,.92,12);
  if(separateHand)place('hand_l','hand_l',46,socket('forearm_l','tip'),.92,.92,12);
  place('upper_arm_r','upper_arm_r',10,socket('torso','shoulder_r'),.87,.87,-9);
  place('forearm_r','forearm_r',12,socket('upper_arm_r','tip'),.80,.80,-7);
  place('thigh_l','thigh_l',16,socket('pelvis','hip_l'),1.02,1.20,10);
  place('shin_l','shin_l',15,socket('thigh_l','tip'),1.30,1.30,2);
  place('foot_l','foot_l',17,socket('shin_l','tip'),1.30,1.30,0);
  place('thigh_r','thigh_r',14,socket('pelvis','hip_r'),1.02,1.20,-10);
  place('shin_r','shin_r',13,socket('thigh_r','tip'),1.30,1.30,-2);
  place('foot_r','foot_r',18,socket('shin_r','tip'),1.30,1.30,0);
  place('skirt_l','skirt_l',28,{x:waist.x-60,y:waist.y+8},1.70,2.10,2);
  place('skirt_r','skirt_r',29,{x:waist.x+50,y:waist.y+8},1.70,2.10,-2);
  place('sword','sword',43,socket(separateHand?'hand_l':'forearm_l','tip'),2.40,2.40,0);
  const hipsL=socket('pelvis','hip_l'),hipsR=socket('pelvis','hip_r'),hips={x:(hipsL.x+hipsR.x)/2,y:(hipsL.y+hipsR.y)/2};
  const bone=(id,name,parent,start,end)=>({id,name,parent,x:start.x,y:start.y,tipX:end.x,tipY:end.y,locked:false,visible:true});
  const tipDown=(id,distance)=>{const p=socket(id);return{x:p.x,y:p.y+distance};};
  const bones=[
    bone('root','骨盆 · Root',null,hips,waist),bone('chest','胸腔 · Chest','root',waist,neck),
    bone('head','头部 · Head','chest',headNeck,{x:550,y:170}),
    bone('hair_l','后发','head',socket('hair_back'),tipDown('hair_back',390)),bone('hair_r','头纱','head',socket('veil'),tipDown('veil',450)),
    bone('upper_arm_l',NAMES.upper_arm_l,'chest',socket('upper_arm_l'),socket('upper_arm_l','tip')),
    bone('forearm_l',NAMES.forearm_l,'upper_arm_l',socket('forearm_l'),socket('forearm_l','tip')),
    ...(separateHand?[bone('hand_l',NAMES.hand_l,'forearm_l',socket('hand_l'),socket('hand_l','tip'))]:[]),
    bone('upper_arm_r',NAMES.upper_arm_r,'chest',socket('upper_arm_r'),socket('upper_arm_r','tip')),
    bone('forearm_r',NAMES.forearm_r,'upper_arm_r',socket('forearm_r'),socket('forearm_r','tip')),
    bone('thigh_l',NAMES.thigh_l,'root',hipsL,socket('thigh_l','tip')),
    bone('shin_l',NAMES.shin_l,'thigh_l',socket('shin_l'),socket('shin_l','tip')),
    bone('foot_l',NAMES.foot_l,'shin_l',socket('foot_l'),socket('foot_l','tip')),
    bone('thigh_r',NAMES.thigh_r,'root',hipsR,socket('thigh_r','tip')),
    bone('shin_r',NAMES.shin_r,'thigh_r',socket('shin_r'),socket('shin_r','tip')),
    bone('foot_r',NAMES.foot_r,'shin_r',socket('foot_r'),socket('foot_r','tip')),
    bone('skirt_l',NAMES.skirt_l,'root',socket('skirt_l'),tipDown('skirt_l',600)),
    bone('skirt_r',NAMES.skirt_r,'root',socket('skirt_r'),tipDown('skirt_r',600)),
    bone('sword','长剑 · 刚性附件',separateHand?'hand_l':'forearm_l',socket('sword'),socket('sword','tip'))
  ];
  const project={format:'atelier-motion',version:2,renderMode:'layers',id:'char_selene_layered',name,
    canvas:{width:1024,height:1536},asset:{src:sourceSrc,width:1024,height:1536},textures:textureMap,layers,bones,
    animations:[],appearance:'normal',
    appearances:{normal:{name:'常态',texture:'normal',src:null},light:{name:'轻度战损',texture:textureMap.light?'light':null,src:null},heavy:{name:'重度战损',texture:textureMap.heavy?'heavy':null,src:null}},
    mesh:{vertices:[],triangles:[]},selectedBone:'chest',selectedLayer:'torso'};
  for(const node of bones)node.kind='bone';
  bones.find(node=>!node.parent).parent='preset_root';
  bones.unshift({id:'preset_root',name:'角色根',kind:'group',preset:{type:'character'},parent:null,x:0,y:0,tipX:0,tipY:24,visible:true,locked:false});
  bones.find(bone=>bone.id==='sword').locked=true;
  const groundY=Math.max(socket('foot_l','tip').y,socket('foot_r','tip').y);
  project.editorRevision='motion-r3';
  project.rig={version:1,facing:1,groundY,bakeFps:60,chains:{
    leg_l:{upper:'thigh_l',lower:'shin_l',end:'foot_l',bendSign:-1},leg_r:{upper:'thigh_r',lower:'shin_r',end:'foot_r',bendSign:-1},
    arm_l:{upper:'upper_arm_l',lower:'forearm_l',bendSign:1}
  },feet:Object.fromEntries(['l','r'].map(side=>{const id='foot_'+side,a=socket(id),sole=socket(id,'tip');return[id,{ankle:{x:a.x+(side==='l'?-18:24),y:a.y+groundY-sole.y},rotation:0}];}))};
  project.rig.weapon={bone:'sword',hand:separateHand?'hand_l':'forearm_l',localRotation:0};
  if(rigParts){
    project.rigParts=clone(rigParts);
    for(const [id,part] of Object.entries(rigParts)){
      const layer=layers.find(layer=>layer.id===id),texture=textureMap[part.texture];if(!layer||!texture)continue;
      layer.texture=part.texture;layer.appearanceLinked=false;layer.textureOverrides=clone(part.textureOverrides||{});
      layer.rect={x:0,y:0,width:texture.width,height:texture.height};
    }
  }
  project.animations=createRebuiltMotions(project);
  const errors=validateProject(project);if(errors.length)throw new Error(errors.join('\n'));
  return project;
}

function createRebuiltMotions(project){
  const handBone=project.bones.find(b=>b.id==='hand_l');
  const grip=getBoneWorld(project,{},handBone?'hand_l':'forearm_l'),blade=getBoneWorld(project,{},'sword');
  const neutral={rootX:0,rootY:32,rootR:0,chest:0,head:0,handX:grip.tipX,handY:grip.tipY-45,swordAngle:70,
    armR:0,foreR:0,hairL:0,hairR:0,skirtL:0,skirtR:0};
  const feet=project.rig.feet,legIds=['thigh_l','shin_l','foot_l','thigh_r','shin_r','foot_r'];
  const contact=(bone,start,end,target)=>({bone,start,end,target:{...target},rotation:0});
  const footPlan=(bone,steps=[])=>time=>{
    let target={...feet[bone].ankle};
    for(const step of steps){
      if(time<step.start)break;
      const to={x:feet[bone].ankle.x+step.x,y:feet[bone].ankle.y+(step.y||0)};
      if(time>=step.end){target=to;continue;}
      const u=(time-step.start)/(step.end-step.start),s=u*u*(3-2*u);
      return{target:{x:target.x+(to.x-target.x)*s,y:target.y+(to.y-target.y)*s-Math.sin(Math.PI*u)*(step.lift||35)},rotation:-Math.sin(Math.PI*u)*8};
    }
    return{target,rotation:0};
  };
  function bake(id,name,duration,loop,milestones,{events=[],phases=[],leftSteps=[],rightSteps=[],contacts=[]}={}){
    let current={...neutral};
    const controls=milestones.map(item=>{current={...current,...item,easing:item.easing||'smooth'};return{...current};});
    const tracks={},sparseIds=project.bones.map(b=>b.id).filter(id=>!legIds.includes(id));
    let armReachError=0;
    for(const key of controls){
      let pose=Object.fromEntries(project.bones.map(b=>[b.id,{rotation:0,x:0,y:0}]));
      pose.root={rotation:key.rootR,x:key.rootX,y:key.rootY};pose.chest.rotation=key.chest;pose.head.rotation=key.head;
      pose.upper_arm_r.rotation=key.armR;pose.forearm_r.rotation=key.foreR;
      pose.hair_l.rotation=key.hairL;pose.hair_r.rotation=key.hairR;pose.skirt_l.rotation=key.skirtL;pose.skirt_r.rotation=key.skirtR;
      const handAngle=key.swordAngle-blade.rotation,hr=handAngle*DEG;
      const hv=handBone?{x:handBone.tipX-handBone.x,y:handBone.tipY-handBone.y}:{x:0,y:0};
      const wrist={x:key.handX-(Math.cos(hr)*hv.x-Math.sin(hr)*hv.y),y:key.handY-(Math.sin(hr)*hv.x+Math.cos(hr)*hv.y)};
      const arm=solveTwoBoneDetailed(project,pose,'upper_arm_l','forearm_l',wrist,1);
      pose=arm.pose;armReachError=Math.max(armReachError,arm.error);
      if(handBone)setWorldRotation(project,pose,'hand_l',handAngle);
      pose.sword={rotation:0,x:0,y:0};
      for(const bone of sparseIds)(tracks[bone]||=[]).push({time:key.time,...pose[bone],easing:key.easing||'smooth'});
    }
    const animation={id,name,duration,loop,tracks,events,phases,contactConstraints:contacts,contactConstraintsEnabled:true,derivedTracks:[...legIds]};
    const temp={...project,animations:[animation]},left=footPlan('foot_l',leftSteps),right=footPlan('foot_r',rightSteps);
    const times=makeSampleTimes(duration,60,[...controls.map(k=>k.time),...contacts.flatMap(c=>[c.start,c.end]),...leftSteps.flatMap(s=>[s.start,s.end]),...rightSteps.flatMap(s=>[s.start,s.end])]);
    const dense=Object.fromEntries(legIds.map(id=>[id,[]]));let worstError=0;
    for(const time of times){
      let pose=samplePose(temp,id,time);
      for(const [side,plan] of [['l',left],['r',right]]){
        const target=plan(time),chain=project.rig.chains['leg_'+side],solved=solveTwoBoneDetailed(project,pose,chain.upper,chain.lower,target.target,chain.bendSign);
        pose=solved.pose;worstError=Math.max(worstError,solved.error);setWorldRotation(project,pose,chain.end,target.rotation);
      }
      for(const bone of legIds)dense[bone].push({time,...pose[bone],easing:'linear'});
    }
    Object.assign(tracks,dense);animation.contactBake={fps:60,samples:times.length,maxReachError:worstError};animation.armReachError=armReachError;
    if(worstError>1)throw new Error(`${id}: unreachable foot target (${worstError.toFixed(2)} px).`);
    return animation;
  }
  const both=(duration)=>[contact('foot_l',0,duration,feet.foot_l.ankle),contact('foot_r',0,duration,feet.foot_r.ankle)];
  const idle=bake('idle','待机 · 支撑与呼吸',3.2,true,[
    {time:0,...neutral,chest:-.35,head:.2,hairL:-.6,hairR:.4},
    {time:.8,rootY:33.5,chest:.2,head:-.1,hairL:.1,hairR:-.2},
    {time:1.6,rootY:32,chest:.55,head:-.25,hairL:.8,hairR:-.5},
    {time:2.4,rootY:30.8,chest:.1,head:0,hairL:.2,hairR:.1},
    {time:3.2,...neutral,chest:-.35,head:.2,hairL:-.6,hairR:.4}
  ],{contacts:both(3.2),phases:[{name:'呼吸起点',time:0},{name:'吸气',time:1.6}]});
  const front={x:feet.foot_r.ankle.x+95,y:feet.foot_r.ankle.y};
  const heavy=bake('heavy_attack','重击 · 踏步斩落',1.62,false,[
    {time:0,...neutral},
    {time:.22,rootX:-18,rootY:46,rootR:-3,chest:-6,head:3,handX:570,handY:470,swordAngle:-20,armR:-12,foreR:-15,hairL:2,skirtL:1},
    {time:.44,rootX:-24,rootY:52,rootR:-4,chest:-8,head:5,handX:650,handY:300,swordAngle:-112,armR:-24,foreR:-22,hairL:3,hairR:2},
    {time:.58,rootX:-14,rootY:48,rootR:-3,chest:-6,head:4,handX:665,handY:295,swordAngle:-120,armR:-20,foreR:-20,easing:'linear'},
    {time:.66,rootX:30,rootY:50,rootR:1,chest:3,head:-2,handX:700,handY:425,swordAngle:-50,armR:8,foreR:-25,easing:'linear'},
    {time:.74,rootX:65,rootY:55,rootR:3,chest:10,head:-7,handX:800,handY:525,swordAngle:22,armR:25,foreR:-25,hairL:-4,hairR:-3,skirtL:-3,skirtR:2,easing:'linear'},
    {time:.80},
    {time:.94,rootX:65,rootY:60,rootR:4,chest:12,head:-6,handX:755,handY:610,swordAngle:50,armR:22,foreR:-18,hairL:-6,hairR:-4,skirtL:-4,skirtR:3},
    {time:1.10,rootX:45,rootY:52,rootR:2,chest:6,head:-3,handX:640,handY:630,swordAngle:65,armR:12,foreR:-10,hairL:2,hairR:1,skirtL:2,skirtR:-1},
    {time:1.38,rootX:10,rootY:38,rootR:0,chest:1,head:0,handX:neutral.handX+30,handY:neutral.handY-10,swordAngle:72,armR:2,foreR:-2,hairL:-1,hairR:-.5,skirtL:-.5,skirtR:.3},
    {time:1.62,...neutral}
  ],{events:[{name:'charge_ready',time:.58},{name:'heavy_hit',time:.74},{name:'recover',time:1.10}],
    phases:[{name:'起式',time:0},{name:'沉身蓄力',time:.22},{name:'举剑',time:.58},{name:'命中',time:.74},{name:'随势',time:.94},{name:'收势',time:1.38}],
    rightSteps:[{start:.38,end:.64,x:95,lift:30},{start:1.14,end:1.48,x:0,lift:26}],
    contacts:[contact('foot_l',0,1.62,feet.foot_l.ankle),contact('foot_r',0,.38,feet.foot_r.ankle),contact('foot_r',.64,1.14,front),contact('foot_r',1.48,1.62,feet.foot_r.ankle)]});
  const movingFront=(distance)=>({x:feet.foot_r.ankle.x+distance,y:feet.foot_r.ankle.y});
  const attack1=bake('attack_01','普攻 I · 踏步横斩',.92,false,[
    {time:0,...neutral},{time:.12,rootX:-8,rootY:40,rootR:-2,chest:-4,head:2,handX:545,handY:500,swordAngle:-60,armR:-6,foreR:-10},
    {time:.24,rootX:-5,rootY:42,rootR:-1,chest:-3,head:2,handX:610,handY:430,swordAngle:-85,easing:'linear'},
    {time:.34,rootX:32,rootY:46,rootR:2,chest:7,head:-4,handX:775,handY:535,swordAngle:8,armR:18,foreR:-18,hairL:-2,hairR:-1,skirtL:-2,easing:'linear'},
    {time:.39},{time:.50,rootX:34,rootY:50,rootR:2,chest:8,head:-3,handX:735,handY:620,swordAngle:44,hairL:-4,hairR:-2,skirtL:-3,skirtR:2},
    {time:.68,rootX:18,rootY:40,rootR:1,chest:3,head:-1,handX:560,handY:650,swordAngle:65,armR:8,foreR:-6,hairL:1,hairR:.5,skirtL:1,skirtR:-.5},
    {time:.92,...neutral}
  ],{events:[{name:'hit_01',time:.34},{name:'combo_window',time:.50}],phases:[{name:'起式',time:0},{name:'引剑',time:.24},{name:'命中',time:.34},{name:'随势',time:.50},{name:'收势',time:.68}],
    rightSteps:[{start:.12,end:.32,x:45,lift:24},{start:.56,end:.84,x:0,lift:20}],
    contacts:[contact('foot_l',0,.92,feet.foot_l.ankle),contact('foot_r',0,.12,feet.foot_r.ankle),contact('foot_r',.32,.56,movingFront(45)),contact('foot_r',.84,.92,feet.foot_r.ankle)]});
  const attack2=bake('attack_02','普攻 II · 反手上挑',.98,false,[
    {time:0,...neutral},{time:.16,rootX:-5,rootY:42,rootR:-1,chest:-2,head:1,handX:550,handY:650,swordAngle:58,armR:-6,foreR:-8},
    {time:.27,rootX:-8,rootY:46,rootR:-2,chest:-3,head:2,handX:590,handY:650,swordAngle:65,easing:'linear'},
    {time:.39,rootX:28,rootY:42,rootR:1,chest:3,head:-2,handX:810,handY:460,swordAngle:-30,armR:15,foreR:-15,hairL:3,hairR:2,skirtR:-2,easing:'linear'},
    {time:.45},{time:.58,rootX:34,rootY:40,rootR:0,chest:-2,head:1,handX:730,handY:345,swordAngle:-65,hairL:4,hairR:2,skirtL:2},
    {time:.74,rootX:12,rootY:36,rootR:0,chest:0,head:0,handX:530,handY:580,swordAngle:30,armR:6,foreR:-5,hairL:-1,hairR:-.5,skirtL:-.5,skirtR:.5},
    {time:.98,...neutral}
  ],{events:[{name:'hit_02',time:.39},{name:'combo_window',time:.58}],phases:[{name:'起式',time:0},{name:'沉腕',time:.27},{name:'上挑命中',time:.39},{name:'随势',time:.58},{name:'收势',time:.74}],
    rightSteps:[{start:.16,end:.37,x:45,lift:23},{start:.62,end:.88,x:0,lift:20}],
    contacts:[contact('foot_l',0,.98,feet.foot_l.ankle),contact('foot_r',0,.16,feet.foot_r.ankle),contact('foot_r',.37,.62,movingFront(45)),contact('foot_r',.88,.98,feet.foot_r.ankle)]});
  const attack3=bake('attack_03','普攻 III · 弓步直刺',1.12,false,[
    {time:0,...neutral},{time:.16,rootX:-10,rootY:45,rootR:-2,chest:-4,head:2,handX:560,handY:540,swordAngle:2,armR:-10,foreR:-12},
    {time:.30,rootX:-22,rootY:50,rootR:-2,chest:-6,head:3,handX:555,handY:550,swordAngle:0,armR:-15,foreR:-16,easing:'linear'},
    {time:.40,rootX:72,rootY:56,rootR:3,chest:8,head:-5,handX:850,handY:540,swordAngle:0,armR:20,foreR:-20,hairL:-3,hairR:-2,skirtL:-3,easing:'linear'},
    {time:.46},{time:.60,rootX:65,rootY:54,rootR:2,chest:6,head:-3,handX:690,handY:560,swordAngle:10,hairL:-5,hairR:-3,skirtR:2},
    {time:.78,rootX:30,rootY:45,rootR:1,chest:2,head:-1,handX:540,handY:620,swordAngle:45,armR:8,foreR:-8,hairL:2,hairR:1,skirtL:1,skirtR:-1},
    {time:1.12,...neutral}
  ],{events:[{name:'hit_03',time:.40},{name:'combo_end',time:.60}],phases:[{name:'起式',time:0},{name:'收剑蓄力',time:.30},{name:'突刺命中',time:.40},{name:'撤剑',time:.60},{name:'收势',time:.78}],
    rightSteps:[{start:.23,end:.40,x:100,lift:25},{start:.70,end:1.02,x:0,lift:24}],
    contacts:[contact('foot_l',0,1.12,feet.foot_l.ankle),contact('foot_r',0,.23,feet.foot_r.ankle),contact('foot_r',.40,.70,movingFront(100)),contact('foot_r',1.02,1.12,feet.foot_r.ankle)]});
  const combo=bake('attack_combo','三连击 · 连续追击',1.76,false,[
    {time:0,...neutral},{time:.12,rootX:-10,rootY:42,rootR:-2,chest:-4,head:2,handX:550,handY:500,swordAngle:-60,easing:'linear'},
    {time:.26,rootX:28,rootY:46,rootR:2,chest:7,head:-4,handX:775,handY:535,swordAngle:8,armR:16,foreR:-18,hairL:-2,skirtL:-2,easing:'linear'},
    {time:.30},{time:.40,rootX:30,rootY:50,chest:8,head:-3,handX:730,handY:620,swordAngle:45,hairL:-4,hairR:-2},
    {time:.49,rootX:12,rootY:52,rootR:-1,chest:-3,head:2,handX:630,handY:650,swordAngle:65,armR:-4,foreR:-8,easing:'linear'},
    {time:.61,rootX:35,rootY:46,rootR:1,chest:4,head:-2,handX:805,handY:475,swordAngle:-30,armR:16,foreR:-15,hairL:3,hairR:2,easing:'linear'},
    {time:.65},{time:.77,rootX:36,rootY:43,rootR:0,chest:-2,head:1,handX:725,handY:355,swordAngle:-65,hairL:4,skirtR:-2},
    {time:.88,rootX:20,rootY:48,rootR:-1,chest:-4,head:2,handX:575,handY:545,swordAngle:0,armR:-8,foreR:-12},
    {time:.98,rootX:24,rootY:54,rootR:-2,chest:-6,head:3,easing:'linear'},
    {time:1.10,rootX:84,rootY:60,rootR:3,chest:10,head:-6,handX:875,handY:540,swordAngle:0,armR:22,foreR:-20,hairL:-4,hairR:-3,skirtL:-3,skirtR:2,easing:'linear'},
    {time:1.16},{time:1.30,rootX:68,rootY:55,rootR:2,chest:6,head:-3,handX:730,handY:560,swordAngle:18,hairL:-5},
    {time:1.50,rootX:30,rootY:44,rootR:1,chest:2,head:-1,handX:500,handY:640,swordAngle:55,armR:8,foreR:-8,hairL:2,hairR:1,skirtL:1,skirtR:-1},
    {time:1.76,...neutral}
  ],{events:[{name:'hit_01',time:.26},{name:'combo_window',time:.40},{name:'hit_02',time:.61},{name:'combo_window',time:.77},{name:'hit_03',time:1.10},{name:'combo_end',time:1.30}],
    phases:[{name:'起式',time:0},{name:'第一斩',time:.26},{name:'反手接势',time:.49},{name:'第二斩',time:.61},{name:'收剑转刺',time:.88},{name:'第三击',time:1.10},{name:'收势',time:1.50}],
    rightSteps:[{start:.10,end:.26,x:45,lift:24},{start:.84,end:1.08,x:110,lift:27},{start:1.32,end:1.66,x:0,lift:24}],
    contacts:[contact('foot_l',0,1.76,feet.foot_l.ankle),contact('foot_r',0,.10,feet.foot_r.ankle),contact('foot_r',.26,.84,movingFront(45)),contact('foot_r',1.08,1.32,movingFront(110)),contact('foot_r',1.66,1.76,feet.foot_r.ankle)]});
  const hit=bake('hit','受击 · 失衡后撤',.78,false,[
    {time:0,...neutral,easing:'linear'},{time:.055,rootX:-12,rootY:43,rootR:-4,chest:-8,head:7,handX:neutral.handX-15,handY:neutral.handY+5,swordAngle:62,armR:-15,foreR:-12,easing:'linear'},
    {time:.12,rootX:-28,rootY:56,rootR:-6,chest:-12,head:10,handX:neutral.handX-30,handY:neutral.handY+12,swordAngle:55,armR:-22,foreR:-18,hairL:4,hairR:3,easing:'linear'},
    {time:.19},{time:.30,rootX:-35,rootY:55,rootR:-4,chest:-7,head:6,handX:neutral.handX-25,handY:neutral.handY+8,swordAngle:60,hairL:6,hairR:4,skirtL:3,skirtR:-2},
    {time:.46,rootX:-15,rootY:42,rootR:-2,chest:-3,head:2,handX:neutral.handX-10,handY:neutral.handY+3,swordAngle:67,armR:-8,foreR:-6,hairL:-2,hairR:-1},
    {time:.78,...neutral}
  ],{events:[{name:'hit_react',time:.055},{name:'recover',time:.46}],phases:[{name:'受击前',time:0},{name:'冲击',time:.055},{name:'短停',time:.12},{name:'后撤支撑',time:.30},{name:'恢复',time:.46}],
    leftSteps:[{start:.12,end:.28,x:-55,lift:24},{start:.42,end:.68,x:0,lift:20}],
    contacts:[contact('foot_r',0,.78,feet.foot_r.ankle),contact('foot_l',0,.12,feet.foot_l.ankle),contact('foot_l',.28,.42,{x:feet.foot_l.ankle.x-55,y:feet.foot_l.ankle.y}),contact('foot_l',.68,.78,feet.foot_l.ankle)]});
  const injured=bake('injured_idle','战损待机 · 屈膝支撑',3.4,true,[
    {time:0,...neutral,rootY:48,rootR:1,chest:6.5,head:7,handX:neutral.handX+12,handY:neutral.handY+3,swordAngle:60,armR:5,foreR:4,hairL:1,hairR:-.4},
    {time:.85,rootY:50,chest:7.5,head:8.5,hairL:1.8,hairR:.1},
    {time:1.7,rootY:52,chest:8.5,head:10,hairL:2.2,hairR:.5},
    {time:2.55,rootY:49,chest:7.3,head:8,hairL:1.5,hairR:0},
    {time:3.4,rootY:48,chest:6.5,head:7,hairL:1,hairR:-.4}
  ],{contacts:both(3.4),phases:[{name:'支撑',time:0},{name:'疲惫呼吸',time:1.7}]});
  const cast=bake('cast','技能 · 凝聚与释放',1.8,false,[
    {time:0,...neutral},{time:.18,rootY:38,rootR:-1,chest:-2,head:1,armR:-18,foreR:-30,handX:neutral.handX+8,swordAngle:69},
    {time:.48,rootY:27,rootR:-2,chest:-3,head:2,armR:-40,foreR:-35,hairL:2,hairR:-2,skirtL:1,skirtR:-1},
    {time:.82,rootY:29,armR:-43,foreR:-38,hairL:3,hairR:-3,easing:'linear'},
    {time:.92,rootX:10,rootY:36,rootR:1,chest:4,head:-2,armR:-55,foreR:-48,handX:neutral.handX+10,handY:neutral.handY-2,swordAngle:68,hairL:4,hairR:-4,skirtL:2,skirtR:-2,easing:'linear'},
    {time:1.02},{time:1.30,rootX:4,rootY:32,rootR:0,chest:1,head:0,armR:-35,foreR:-25,hairL:1,hairR:-1},
    {time:1.8,...neutral}
  ],{contacts:both(1.8),events:[{name:'cast_start',time:.48},{name:'skill_release',time:.92},{name:'cast_end',time:1.30}],phases:[{name:'起式',time:0},{name:'凝聚',time:.48},{name:'释放',time:.92},{name:'收势',time:1.30}]});
  const result=[idle,attack1,attack2,attack3,combo,heavy,cast,hit,injured];
  // Preserve useful authored keys; remove only keys strictly inside constant
  // spans. Dense derived foot tracks stay intact for subpixel contact fidelity.
  for(const animation of result)for(const [id,keys] of Object.entries(animation.tracks))if(!legIds.includes(id)){
    if(keys.every(key=>Math.abs(key.rotation)<1e-7&&Math.abs(key.x)<1e-7&&Math.abs(key.y)<1e-7)){delete animation.tracks[id];continue;}
    const same=(a,b)=>['rotation','x','y'].every(field=>Math.abs(a[field]-b[field])<1e-7);
    animation.tracks[id]=keys.filter((key,index)=>!index||index===keys.length-1||!same(key,keys[index-1])||!same(key,keys[index+1]));
  }
  return result;
}

import {getBoneWorld,samplePose} from '../../dist/engine.js';
import {solveTwoBoneDetailed,setWorldRotation} from '../../dist/kinematics.js';
import {ANKLE,feet} from './rig.mjs';

// Beat sheet in frames at 30 Hz. The upper-body angles are absolute so a
// change in the lean does not inadvertently rotate a hand or the gaze.
// frame, hip x/y, pelvis, spine, head, near arm/elbow/wrist, far arm/elbow/wrist
const rest=[0,20,0,2,0,23,10,4,-12,-87,-91];
const clips=[{
  id:'idle',name:'听风 · 待机',phases:[[0,'听风'],[32,'吸气'],[58,'回落']],blink:[46],
  keys:[[0,...rest],[17,-3,18,-1,0,-2,26,13,9,-10,-91,-95],
    [34,-6,15,-1,-2,-4,28,16,8,-13,-98,-99],[56,-1,22,1,3,2,20,7,1,-10,-83,-88],[72,...rest]]
},{
  id:'summon',name:'引风 · 托铃',phases:[[0,'起势'],[16,'合袖'],[33,'引风'],[46,'舒展']],blink:[14],
  events:[[32,'summon']],
  keys:[[0,...rest],[8,4,29,2,7,6,5,-31,-20,-17,-75,-81],
    [16,12,45,4,14,12,-19,-99,-85,-11,-89,-106],
    [23,6,34,1,9,4,-37,-116,-123,-26,-99,-110],
    [33,-11,17,-3,-8,-20,-67,-136,-160,-42,-129,-131],
    [43,-19,19,-4,-12,-15,-13,-85,-118,-60,-119,-121],
    [53,-9,24,0,-3,-6,33,-3,-18,-37,-103,-108],[66,...rest]]
},{
  id:'strike',name:'穿云 · 踏步',phases:[[0,'定步'],[13,'蓄力'],[21,'踏入'],[25,'推掌'],[43,'回撤']],blink:[47],
  events:[[19,'step'],[25,'release']],
  keys:[[0,...rest],[7,-21,36,-4,-7,5,54,-11,-26,-34,-85,-80],
    [13,-39,59,-7,-13,7,65,-45,-55,-55,-86,-97],
    [17,-7,54,-4,4,6,56,-54,-81,-61,-91,-103],
    [21,96,73,3,25,5,-8,-70,-99,7,-34,-61],
    [25,152,119,6,36,9,-73,-91,-118,81,65,48],
    [29,155,123,6,38,9,-79,-92,-111,89,77,58],
    [36,111,93,4,29,6,-55,-80,-86,76,63,52],
    [43,53,50,2,13,8,6,-67,-78,25,-35,-60],
    [51,0,26,-2,-4,-3,36,12,5,-5,-82,-95],[60,...rest]],
  // Only the far foot travels. The support heel doesn't move during this clip.
  step:[[13,748,0,0],[17,822,-74,-11],[21,937,0,0],[36,937,0,0],[42,850,-47,19],[49,748,0,0]]
},{
  id:'leap',name:'踏岚 · 凌空',phases:[[0,'压低'],[13,'蹬地'],[28,'腾空'],[39,'点地'],[44,'缓冲']],blink:[46],
  events:[[17,'lift'],[28,'crest'],[39,'land']],
  keys:[[0,...rest],[7,8,49,4,13,7,40,19,9,-41,-99,-98],
    [13,2,102,9,34,22,66,38,17,-24,-58,-77],
    [17,3,24,0,5,-9,24,-41,-54,-58,-116,-126],
    [22,14,-43,-6,-10,-18,-39,-108,-130,-85,-132,-141],
    [28,32,-62,-8,-7,-11,-91,-136,-151,69,53,42],
    [34,26,-37,-1,17,7,-69,-96,-108,83,67,41],
    [39,6,34,3,29,19,-30,-49,-56,72,53,35],
    [44,7,112,10,44,31,-6,-15,-18,39,-3,-18],
    [50,-1,87,8,35,25,6,-17,-38,16,-35,-53],
    [63,-7,17,-2,-3,-5,27,16,12,-18,-101,-95],[72,...rest]],
  // Airborne poses are FK angles, interpolated from and to exact IK solutions.
  air:{l:[[22,-9,44,17],[28,-65,101,21],[34,-55,75,29]],r:[[22,-46,64,23],[28,14,50,21],[34,6,41,18]]}
}];

const round=v=>Math.round(v*10000)/10000;
const smooth=u=>u*u*(3-2*u);
function between(keys,f){
  if(f<=keys[0][0])return keys[0].slice(1);
  if(f>=keys.at(-1)[0])return keys.at(-1).slice(1);
  const i=keys.findIndex(k=>k[0]>=f),a=keys[i-1],b=keys[i];
  const t=smooth((f-a[0])/(b[0]-a[0]));
  return a.slice(1).map((n,j)=>n+(b[j+1]-n)*t);
}
function key(f,rotation=0,x=0,y=0,extra={}){
  return {time:f/30,x:round(x),y:round(y),rotation:round(rotation),easing:'smooth',...extra};
}

// Pass through in-between arm and torso poses without stopping every joint at
// once. A reversal has zero tangent. Match the angular velocity on either side
// of the other keys using the harmonic mean of the incoming/outgoing speeds.
function flow(keys){
  const slopes=keys.slice(1).map((b,i)=>(b.rotation-keys[i].rotation)/(b.time-keys[i].time));
  const tangent=i=>{
    const a=slopes[i-1],b=slopes[i];
    return a*b>0?2*a*b/(a+b):0;
  };
  slopes.forEach((s,i)=>{
    if(!s||(!tangent(i)&&!tangent(i+1)))return;
    keys[i].easing='bezier';
    keys[i].curve=[1/3,round(tangent(i)/(3*s)),2/3,round(1-tangent(i+1)/(3*s))];
  });
}

function legs(doc,a,clip){
  const end=clip.keys.at(-1)[0];
  for(const s of ['l','r']){
    const {upper,lower,end:foot}=doc.rig.chains['leg_'+s];
    const ids=[upper,lower,foot],step=clip.step&&s==='r';
    const holds=clip.air?[[0,17],[39,end]]:step?[[0,13],[21,36,937],[49,end]]:[[0,end]];
    for(const [first,last,x=feet[s]] of holds){
      a.contactConstraints.push({bone:foot,start:first/30,end:last/30,target:{x,y:ANKLE},rotation:0,bendSign:-1});
    }
    function solve(f){
      const [x,h,rotation]=step?between(clip.step,f):[feet[s],0,0];
      const result=solveTwoBoneDetailed(doc,samplePose(doc,a,f/30),upper,lower,{x,y:ANKLE+h},-1,foot);
      if(result.error>.01)throw Error(`${a.id} ${s} frame ${f} unreachable by ${result.error.toFixed(2)} px`);
      setWorldRotation(doc,result.pose,foot,rotation);
      return ids.map(id=>result.pose[id].rotation);
    }
    const tracks=ids.map(()=>[]);
    const append=(f,angles,easing='linear')=>angles.forEach((r,i)=>tracks[i].push(key(f,r,0,0,{easing})));
    // Subdivide only if FK interpolation loses contact or changes the knee arc.
    // This keeps a quiet hold sparse and concentrates keys at take-off/landing.
    const cache=new Map();
    function angles(f){if(!cache.has(f))cache.set(f,solve(f));return cache.get(f);}
    function span(left,right){
      const start=angles(left),finish=angles(right);
      if(right-left>.125&&[.5,.25,.75].some(u=>{
        const target=angles(left+(right-left)*u);
        let total=0;
        return target.some((v,i)=>{
          total+=start[i]+(finish[i]-start[i])*u-v;
          return Math.abs(total)>(i===2?.008:.042);
        });
      })){
        const mid=(left+right)/2;span(left,mid);span(mid,right);
      }else append(left,start);
    }
    const boundaries=new Set(clip.keys.map(k=>k[0]));
    if(step)for(const [f] of clip.step)boundaries.add(f);
    const times=[...boundaries].sort((a,b)=>a-b);
    for(let i=0;i<times.length-1;i++){
      const f=times[i];
      if(clip.air&&f>=17&&f<39){
        if(f===17){
          append(f,angles(f),'smooth');
          for(const [time,...pose] of clip.air[s])append(time,pose,'smooth');
        }
      }else span(f,times[i+1]);
    }
    append(end,angles(end));
    ids.forEach((id,i)=>a.tracks[id]=tracks[i]);
  }
}

function movement(doc,clip){
  const end=clip.keys.at(-1)[0],duration=end/30;
  const markers=rows=>rows.map(([f,name])=>({time:f/30,name}));
  const a={id:clip.id,name:clip.name,loop:clip.id==='idle',duration,tracks:{},phases:markers(clip.phases),events:markers(clip.events||[]),effects:{},contactConstraints:[]};
  const add=(id,k)=>(a.tracks[id]??=[]).push(k);
  const rot=(id,f,v)=>add(id,key(f,v));
  for(const [f,x,y,pelvis,spine,gaze,u,l,w,v,m,h] of clip.keys){
    const k=key(f,pelvis,x,y);
    // Preserve vertical velocity through take-off and landing, and hang at the apex.
    if(clip.air||clip.step){
      const curve=(clip.air?{13:[.32,0,.68,.52],17:[.25,.5,.62,.82],22:[.28,.67,.67,1],28:[.34,0,.72,.31],34:[.35,.18,.7,.49],39:[.27,.55,.64,1]}
        :{13:[.3,0,.7,.34],17:[.3,.2,.72,.74],21:[.27,.46,.67,.94],25:[.27,.32,.6,1],29:[.32,0,.66,.5],36:[.33,.32,.67,.69],43:[.33,.41,.67,1]})[f];
      if(curve)Object.assign(k,{easing:'bezier',curve});
    }
    add('root',k);rot('chest',f,spine-pelvis);rot('head',f,gaze-spine);
    for(const [side,b,c,d] of [['l',u,l,w],['r',v,m,h]]){
      rot('upper_arm_'+side,f,b-spine);rot('forearm_'+side,f,c-b);rot('hand_'+side,f,d-c);
    }
    const lift=Math.max(0,20-y)/95;
    add('shadow',key(f,0,x,0,{sx:round(1+x/620-lift*.24),sy:1,opacity:round(.93-lift*.47)}));
  }
  for(const [id,keys] of Object.entries(a.tracks))if(id!=='root'&&id!=='shadow')flow(keys);
  legs(doc,a,clip);
  const pulse=clip.blink[0];
  for(const [f,opacity] of [[0,0],[pulse-2,0],[pulse,1],[pulse+2,1],[pulse+4,0],[end,0]])add('blink',key(f,0,0,0,{opacity}));
  // Delayed bone rotations in the local frames of the head, arm and belt.
  // Dissipate residual acceleration at the end so even a one-shot action can
  // join idle or the next action without a pop in the train or the sleeves.
  const upperBody={...a,loop:false,tracks:Object.fromEntries(Object.entries(a.tracks).filter(([id])=>['root','chest','upper_arm_l','upper_arm_r','forearm_l','forearm_r'].includes(id)))};
  function sample(f){
    const pose=samplePose(doc,upperBody,f/30),{x,y,rotation:p}=pose.root;
    const lean=p+pose.chest.rotation,u=lean+pose.upper_arm_l.rotation;
    return {x,y,p,lean,u,l:u+pose.forearm_l.rotation,m:lean+pose.upper_arm_r.rotation+pose.forearm_r.rotation};
  }
  for(let f=0;f<=end;f+=3){
    const t=f/end*2*Math.PI,fade=Math.sin(t/2)**2;
    const {x,y,p,lean,u,l,m}=sample(f);
    const previous=sample(f-4*smooth(Math.min(1,(end-f)/8))),speed=(x-previous.x)/4,fall=(y-previous.y)/4;
    const lag=(lean-previous.lean)*.45;
    const wind=9*Math.sin(2*t)+4*Math.cos(3*t)+speed*.32+fall*.46;
    rot('silk',f,-lean-3+wind);rot('silk_mid',f,13*Math.sin(2*t-1.45)+fall*.17);
    rot('silk_end',f,16*Math.sin(2*t-2.8)+4*Math.cos(4*t)-lag*.34);
    rot('hair',f,3*Math.sin(t)+lag*.41+fall*.35);rot('hair_tip',f,6*Math.sin(t*2-1.4)+wind*.36);
    rot('ear_l',f,3*Math.cos(t*2)-fade*lag*.7-11*Math.exp(-(((f-pulse)/2.1)**2)));
    rot('ear_r',f,4*Math.sin(t*2)+lag*.41);
    rot('chime',f,8*Math.cos(2*t)-lean*.6+lag);
    rot('knot',f,-u*.79+6*Math.cos(t*2)+.49*(u-previous.u));
    rot('tassel',f,5*Math.sin(t*2)-p+speed*.82);
    rot('train',f,12+wind*.56+speed*.58-p*.6);rot('train_end',f,10*Math.sin(t*2-2)+speed*.47);
    const flare=Math.max(0,20-y)*.17+Math.max(0,y-30)*.075;
    rot('hem_l',f,4+3*Math.sin(2*t)+speed*.29+flare-p*.65);
    rot('hem_r',f,-4+2*Math.cos(2*t)+speed*.18-flare-p*.65);
    rot('sleeve_l',f,Math.max(-11,Math.min(11,-l*.07+(previous.l-l)*.12)));
    rot('sleeve_r',f,Math.max(-11,Math.min(11,-m*.07+(previous.m-m)*.12)));
  }
  // These are already samples of a smooth sway. Easing every small segment
  // separately would briefly stop the cloth ten times a second.
  for(const id of ['silk','silk_mid','silk_end','hair','hair_tip','ear_l','ear_r','chime','knot','tassel','train','train_end','hem_l','hem_r','sleeve_l','sleeve_r']){
    for(const k of a.tracks[id])k.easing='linear';
  }
  effects(doc,a,end);
  return a;
}

function effects(doc,a,end){
  function fx(id,rows){
    a.tracks[id]=rows.map(([f,opacity=1,scale=1,r=0,x=0,y=0,sy=scale])=>key(f,r,x,y,{opacity,sx:scale,sy}));
  }
  function window(id,start,finish=start){a.effects[id]=[{start:start/30,end:finish/30}];}
  const hidden=[[0,0,.1],[end,0,.1]];
  for(const id of ['seal','circle','gust','wave','flash'])fx(id,hidden);
  fx('haze',[[0,.1],[end,.1]]);fx('glow',[[0,.97,.9],[end/2,1,1.17],[end,.97,.9]]);
  a.tracks.ring=[0,1,2,3,4].map(i=>key(i*end/4,i*90,0,0,{easing:'linear'}));
  fx('star',[[0,1,.85],[end/2,.95,1.25,45],[end,1,.85]]);
  window('motes',0,end-10);
  if(a.id==='summon'){
    fx('glow',[[0,.97,.9],[16,.85,.6],[33,1,1.85],[45,1,1.36],[end,.97,.9]]);
    fx('seal',[[0,0,.1],[15,.23,.38,16],[34,1,1.08,112],[49,.69,1.15,154],[end-2,0,1.25,190],[end,0,.1]]);
    fx('circle',[[0,0,.1],[23,.81,.86],[40,.9,1],[end-2,0,1.2],[end,0,.1]]);
    fx('haze',[[0,.1],[28,.46],[42,.36],[end,.1]]);
    window('ribbon_r',12,47);window('ribbon_l',8,44);
  }
  if(a.id==='strike'){
    fx('glow',[[0,.97,.9],[10,.78,.6],[20,0,.3],[39,0,.3],[end,.97,.9]]);
    fx('flash',[[0,0,.1],[14,.77,.36],[23,1,.61],[25,1,1.74],[33,.83,.67],[42,0,.1],[end,0,.1]]);
    window('spray',25);window('ribbon_l',12,35);window('ribbon_r',7,23);
    const palm=getBoneWorld(doc,samplePose(doc,a,25/30),'palm_l');
    const x=palm.x-1100,y=palm.y-374;
    fx('wave',[[0,0,.1],[23,0,.27,1,x-50,y],[26,1,.83,78,x+63,y],[31,.98,1.29,179,x+347,y-28],[38,0,1.64,318,x+636,y-61],[end,0,.1]]);
    fx('haze',[[0,.1],[20,.26],[30,.35],[40,.1],[end,.1]]);
  }
  if(a.id==='leap'){
    fx('glow',[[0,.97,.9],[15,1,1.1],[27,.26,.35],[45,.48,.46],[end,.97,.9]]);
    fx('circle',[[0,0,.1],[13,1,.67],[25,0,1.14],[35,0,.2],[41,.98,1.1],[55,0,1.38],[end,0,.1]]);
    fx('gust',[[0,0,.1],[13,0,.52,-133],[22,.73,1.04,-32],[29,.8,1.23,82],[37,.75,1.31,203],[44,0,1.47,317],[end,0,.1]]);
    fx('haze',[[0,.1],[16,.23],[29,.32],[46,.14],[end,.1]]);
    window('landing',39);window('ribbon_l',13,36);window('ribbon_r',10,37);
  }
}

function scenery(a){
  const t=a.duration;
  a.tracks.sun=[0,.5,1].map(k=>key(t*k*30,0,0,0,{opacity:k===.5?.27:.14}));
  for(let i=0;i<9;i++){
    const track=[];
    for(let n=0;n<=16;n++){
      const phase=n/16,angle=Math.PI*2*phase+i,alpha=Math.min(1,n/2,(16-n)/2);
      const x=125+(i*347)%1140+Math.cos(angle)*124,y=70+(i*223)%517+phase*213+36*Math.sin(2*angle);
      track.push(key(t*phase*30,phase*540+i*63,x,y,{easing:'linear',sy:round(.12+.88*Math.abs(Math.sin(angle*2))),opacity:alpha*.86}));
    }
    a.tracks['maple'+i]=track;
  }
  return a;
}

function showcase(actions){
  const a={id:'showcase',name:'云上引风 · 全段',duration:0,loop:true,tracks:{},phases:[],events:[],effects:{},contactConstraints:[]};
  let offset=0;
  for(const action of actions){
    const shift=t=>Math.round((offset+t)*1e10)/1e10;
    for(const [id,keys] of Object.entries(action.tracks)){
      const track=a.tracks[id]??=[];
      if(track.length)track.pop();
      for(const k of keys)track.push({...k,time:shift(k.time)});
    }
    for(const [id,windows] of Object.entries(action.effects))for(const w of windows){
      (a.effects[id]??=[]).push({start:shift(w.start),end:shift(w.end)});
    }
    for(const marker of action.events)a.events.push({...marker,time:shift(marker.time)});
    for(const c of action.contactConstraints)a.contactConstraints.push({...c,start:shift(c.start),end:shift(c.end)});
    if(action.id==='idle')a.phases.push({name:'听风',time:offset});
    for(const p of action.phases)if(['合袖','引风','蓄力','推掌','腾空','缓冲'].includes(p.name))a.phases.push({...p,time:shift(p.time)});
    offset=shift(action.duration);
  }
  a.duration=offset;
  return a;
}

export function animate(doc){
  const actions=clips.map(clip=>movement(doc,clip));
  doc.animations=[showcase(actions),...actions].map(scenery);
  return doc;
}

// Original poses are registered by the hips and the lowest supporting foot.
// [atlas x, y, w, h, pivot in crop x, ground in crop y, painted scale, label]
const cels={
  idle:[662,6,293,622,132,619,.75,'望月'],blink:[6,6,293,622,132,619,.75,'眨眼'],
  ready:[1974,2630,400,618,295,615,.75,'抬手'],chant:[2630,6,411,626,271,623,.715,'结印'],
  brace:[1318,6,409,524,234,521,.72,'屈膝'],wind:[6,662,500,544,289,541,.69,'拧身'],
  dash:[662,662,515,533,290,530,.68,'蹬地'],palm:[1974,6,639,452,350,449,.72,'破晓掌'],
  sweep:[1318,662,624,548,320,545,.69,'回旋'],low:[1974,662,511,416,217,413,.735,'掠地'],
  open:[2630,662,534,490,256,487,.75,'展袖'],rise:[6,1318,474,564,310,561,.78,'弦月'],
  high:[662,1318,459,601,294,598,.79,'引月'],tuck:[1318,1318,378,472,210,469,.713,'蓄力'],
  jump:[1974,1318,393,611,236,608,.75,'纵身'],spin:[2630,1318,586,535,325,532,.705,'空旋'],
  apex:[6,1974,477,575,338,572,.74,'揽星'],dive:[662,1974,529,529,225,526,.786,'星落'],
  land:[1318,1974,476,521,213,518,.762,'落印'],kneel:[1974,1974,479,462,249,459,.716,'缓冲'],
  recover:[6,2630,407,471,225,468,.775,'收袖'],hop:[662,2630,476,507,286,504,.79,'后跃'],
  touch:[1318,2630,400,577,265,574,.78,'点地'],up:[2630,1974,393,557,210,554,.8,'起身']
};
const enemy={
  float:[6,6,593,543,208,264,.576,'守灯'],drift:[662,6,602,576,204,282,.55,'垂爪'],
  hurt:[6,662,612,517,215,265,.54,'惊觉'],thrown:[662,662,618,516,211,252,.555,'失衡']
};
const W=1600,H=900,X=481,Y=773,foeX=1090,foeY=526,contactX=1016;
const pos=(x,y)=>({x,y,tipX:x,tipY:y+24});
const time=f=>f/30;
const restHidden={x:0,y:0,rotation:0,sx:1,sy:1,opacity:0};
const fixed=n=>Math.round(n*1000)/1000;

function setup(magic){
  const doc={format:'atelier-motion',version:2,renderMode:'layers',id:'moonbell',name:'月铃 · 枫庭连舞',
    canvas:{width:W,height:H},bones:[],layers:[],textures:{},animations:[],appearance:'normal',
    appearances:{normal:{name:'月夜'}},references:[],parts:[],mesh:{vertices:[],triangles:[]},selectedBone:'moonbell'};
  for(const [id,name,width,height] of [['court','枫庭夜景',W,H],['mio','澪 · 动作原画',3220,3252],['lantern','灯灵 · 原画',1284,1183],['magic','月纹 · 光与绸',magic.width,magic.height]]){
    doc.textures[id]={name,width,height,src:`assets/moonbell/${id}.webp`};
  }
  function node(id,name,parent,x,y,kind='group',data={}){
    const b={id,name,parent,kind,locked:false,visible:true,...(kind==='node'?{}:pos(x,y)),...data};doc.bones.push(b);return b;
  }
  function picture(id,name,parent,z,x,y,w,h,texture,rect,px=x+w/2,py=y+h/2){
    node(id,name,parent,px,py,'sprite');
    doc.layers.push({id,bone:id,name,texture,rect,x:fixed(x),y:fixed(y),width:fixed(w),height:fixed(h),z,appearanceLinked:false,visible:true,locked:false,rotation:0,opacity:1});
  }
  function mark(id,name,art,parent,z,x,y,w,h=w){picture(id,name,parent,z,x-w/2,y-h/2,w,h,'magic',magic.rects[art]);}
  function alt(id,name,parent,x,y){node(id,name,parent,x,y,'group',{editorPlacement:{...restHidden}});}
  function poses(data,base,others,z,tx,cx,cy){
    for(const [key,[x,y,width,height,px,py,k,name]] of Object.entries(data)){
      const id=`cel_${key}`;
      picture(id,name,key===Object.keys(data)[0]?base:others,z,cx-px*k,cy-py*k,width*k,height*k,tx,{x,y,width,height},cx,cy);
    }
  }
  function emit(id,name,parent,z,x,y,config){node(id,name,parent,x,y,'emitter',{emitter:{rate:0,space:'asset',z,...config}});}
  node('moonbell',doc.name,null,0,0,'node',{preset:{type:'scene'}});
  node('garden','枫庭 · 夜风','moonbell',800,450);
  picture('temple','山巅回廊','garden',0,0,0,W,H,'court',{x:0,y:0,width:W,height:H});
  mark('mist','流岚','haze','garden',1,727,464,1010,172);
  mark('pool','月光倒影','glint','garden',1,795,814,496,103);
  for(const x of [80,1536])mark('lamp'+x,'檐灯','sun','garden',2,x,285,126,189);
  mark('moon','月晕','sun','garden',2,800,184,218);
  emit('fireflies','山萤','garden',3,800,508,{seed:3027,rate:12,life:2.8,speed:28,speedRandom:.55,direction:-122,spread:64,radius:411,size:11,endSize:3,gravityY:-3,color:'#ffea9b',endColor:'#ffa45a',space:'local'});
  node('wind','飘枫','garden',800,470);
  for(let i=0;i<12;i++)mark('leaf'+i,'枫叶 '+(i+1),'leaf','wind',3,164+(i*349)%1260,219+(i*217)%384,18+i%5*5,20+i%5*5);

  node('mio','澪 · 巡夜人','moonbell',X,Y);
  mark('foot','脚下阴影','shade','mio',10,X,Y,414,57);
  node('travel','步法与腾空','mio',X,Y);
  node('heel','足底','travel',X,Y,'anchor');
  alt('keys','动作原画','travel',X,Y);
  poses(cels,'travel','keys',25,'mio',X,Y);
  node('breeze','红绸 · 风向','travel',X-34,Y-374);
  alt('ripples','绸带逐帧','breeze',X-34,Y-374);
  for(let i=0;i<12;i++)mark('silk'+i,'风 '+(i+1),'silk'+i,i?'ripples':'breeze',23,X-129,Y-354,201,139.5);
  node('palm','掌心','mio',X+94,Y-320,'anchor');
  mark('wish','掌心星','star','palm',33,X+94,Y-320,92);
  alt('spells','术式 · 三叠','mio',X,Y);
  mark('night','夜色压暗','veil','spells',6,800,450,W,H);
  mark('halo','月轮','mandala','spells',12,650,390,624);
  mark('petals','丹印','seal','spells',13,650,390,500);
  mark('dashLight','踏风','aqua','spells',14,620,Y-3,570,94);
  mark('wave','一式 · 流光','surf','spells',22,850,529,516,398);
  mark('arc','二式 · 挽月','surf','spells',22,838,493,613,646);
  mark('solar','三式 · 朱弦','flare','spells',22,828,436,696,675);
  mark('bolt','星火','meteor','spells',22,820,410,834,264);
  mark('groundSeal','足下阵纹','seal','spells',14,682,Y-2,638,111);
  node('comet','流星轨迹','spells',0,0,'trail',{trail:{life:.14,width:8,endWidth:0,samples:11,color:'#fbffff',endColor:'#18d7ff',opacity:.88,z:34}});
  mark('cometTip','星尖','star','comet',35,0,0,88);
  emit('dust','起步碎光','spells',30,485,Y-8,{seed:448,burst:17,direction:-152,spread:69,speed:325,gravityY:806,life:.36,size:22,shape:'spark',color:'#9fffff',endColor:'#227ceb'});
  emit('flecks','扬起的光屑','spells',35,916,668,{seed:42,burst:26,radius:79,direction:-72,spread:81,speed:534,gravityY:487,life:.51,size:15,shape:'spark',color:'#b2ffff',endColor:'#357cff'});
  emit('landing','落地余烬','spells',35,796,765,{seed:749,burst:55,radius:46,spread:172,speed:546,gravityY:1060,life:.65,size:24,shape:'spark',color:'#ffffda',endColor:'#ff6b24'});
  node('lantern','面灯 · 守庭灵','moonbell',foeX,foeY);
  mark('foeShadow','灯影','shade','lantern',18,foeX+14,Y,338,63);
  node('hover','浮动与受击','lantern',foeX,foeY);
  mark('backlight','妖火','sun','hover',19,foeX+6,foeY+62,337);
  alt('responses','受击原画','hover',foeX,foeY);
  poses(enemy,'hover','responses',20,'lantern',foeX,foeY);
  node('target','命中点','hover',contactX,foeY,'anchor');
  node('bloom','铃响 · 接触特效','moonbell',contactX,foeY,'group',{editorPlacement:{...restHidden}});
  mark('core','闪点','nova','bloom',44,contactX,foeY,389);
  mark('echo','波纹','shock','bloom',43,contactX,foeY,405);
  mark('crest','绽放','seal','bloom',42,contactX,foeY,550);
  mark('floorGlow','石阶反光','sun','bloom',40,contactX,Y-5,572,106);
  emit('sparks','火星','bloom',45,contactX,foeY,{seed:304,burst:35,life:.45,speed:495,spread:360,gravityY:590,radius:9,size:36,shape:'spark',color:'#fff9cb',endColor:'#ff6221'});
  emit('embers','流萤','bloom',45,contactX,foeY,{seed:449,burst:23,life:.69,speed:329,spread:305,gravityY:282,radius:34,size:23,shape:'glow',color:'#fff195',endColor:'#ff3546'});
  return doc;
}

// The score uses integer exposures at 30 fps. Cels switch on held keys. Only
// the travel path, light and effect pivots interpolate between drawings.
function clip(id,name,frames,loop=false){
  const data={id,name,duration:time(frames),loop,tracks:{},events:[],effects:{}};
  function key(node,f,x=0,y=0,rotation=0,sx=1,sy=sx,opacity=1,easing='smooth'){
    const keys=data.tracks[node]??=[],k={time:time(f),x:fixed(x),y:fixed(y),rotation:fixed(rotation),sx:fixed(sx),sy:fixed(sy),opacity:fixed(opacity),easing};
    if(keys.at(-1)?.time===k.time)keys.pop();
    keys.push(k);
  }
  const track=(node,values,offset=0)=>{for(const [f,...v] of values)key(node,f+offset,...v);};
  const alpha=(node,f,a,easing='step')=>key(node,f,0,0,0,1,1,a,easing);
  function effect(node,start,end=start){(data.effects[node]??=[]).push({start:time(start),end:time(end)});}
  function event(name,f){data.events.push({name,time:time(f)});}
  function expose(sequence,names,prefix){
    for(const n of names){
      let prev;
      for(const [f,frame] of sequence){
        const visible=Number(n===frame);
        if(visible!==prev)alpha(prefix+n,f,visible);
        prev=visible;
      }
    }
  }
  return {data,frames,key,track,alpha,effect,event,expose};
}

function garden({frames,key,effect}){
  effect('fireflies',0,frames);
  const tau=2*Math.PI;
  // The breeze has the same period in a short attack and the complete loop.
  for(let j=0;j<=Math.ceil(frames/12);j++){
    const f=Math.min(j*12,frames),a=tau*f/144;
    key('mist',f,109*Math.sin(a),14*Math.cos(a),0,1,1,.55+.28*Math.cos(a));
    key('pool',f,9*Math.cos(a),4*Math.sin(2*a),0,1,.96+.1*Math.cos(3*a),.19+.12*Math.sin(4*a));
    key('moon',f,0,0,0,1,1,.21+.07*Math.cos(a));
    for(const x of [80,1536])key('lamp'+x,f,0,0,0,1,1,.42+.18*Math.cos(3*a+x)+.06*Math.cos(5*a));
  }
  for(let i=0;i<12;i++){
    const phase=i*3.75,drift=80+(i*59)%145,drop=227+(i*71)%148;
    // Keep both ends of a leaf's return to the canopy invisible.
    for(let j=0;j<=Math.ceil(frames/6);j++){
      const f=Math.min(j*6,frames),p=(f+84*i)%144/144,a=tau*p;
      key('leaf'+i,f,(.5-p)*drift+45*Math.sin(2*a+phase),drop*(p-.5)+18*Math.sin(3*a),
        5*f+i*25,.75+.24*Math.sin(3*a+phase),.62+.37*Math.cos(3*a),Math.max(0,Math.min(1,7*p,(23/24-p)*7))*.89,'linear');
    }
  }
}

// One contact schedule drives the editor storyboard and the game signals.
const strikes={
  first:[[0,'ready',7],[2,'chant',5],[5,'brace',22],[7,'wind',54],[9,'dash',112],[11,'palm',215],[16,'sweep',203]],
  second:[[0,'low',202],[3,'open',196],[6,'rise',222],[10,'high',267]],
  third:[[0,'tuck',218],[4,'jump',188,-53],[7,'spin',176,-166],[10,'apex',172,-224],[16,'dive',199,-160],[20,'land',239],[26,'kneel',223]],
  return:[[0,'recover',191],[3,'hop',135,-44],[6,'touch',19],[9,'up',14],[12,'ready',7],[15,'idle',0]]
};
const sequence={
  attack_01:{duration:38,steps:[['first',0],['return',19]],hits:[[1,13]]},
  attack_02:{duration:40,steps:[['second',8],['return',22]],hits:[[2,14]]},
  attack_03:{duration:52,steps:[['third',5],['return',34]],hits:[[3,23]]},
  combo:{duration:85,steps:[['first',0],['second',18],['third',32],['return',62]],hits:[[1,13],[2,24],[3,50]]}
};

function dancer(c,action,delay=0){
  const {key,track,alpha,effect,event,expose,frames}=c,plan=sequence[action];
  const poses=[[0,'idle',0,0]],hits=[];
  if(!plan||delay)poses.push([16,'blink',0,0],[19,'idle',0,0]);
  if(!plan&&frames>105)poses.push([99,'blink',0,0],[102,'idle',0,0]);
  const append=(f,id,x,y=0)=>{
    if(poses.at(-1)[0]===f)poses.pop();
    poses.push([f,id,x,y]);
  };
  if(action==='attack_02'||action==='attack_03'){
    append(0,'ready',0);append(2,'brace',51);append(4,'dash',124);
    if(action==='attack_02')append(6,'sweep',185);
  }
  for(const [part,offset] of plan?.steps??[])for(const [f,...args] of strikes[part])append(delay+offset+f,...args);
  for(const [i,f] of plan?.hits??[]){hits.push([i,delay+f]);event(`cast_0${i}`,delay+f-[0,5,4,12][i]);event(`hit_0${i}`,delay+f);}
  expose(poses,Object.keys(cels),'cel_');
  for(const [f,id,x,y] of poses){
    const air=['jump','spin','dive','hop','dash'].includes(id);
    // Boot offsets are part of each drawing. Hold each planted pose in place
    // until the supporting foot changes. Interpolate only the travelling poses.
    const plant=['ready','chant','brace','palm','sweep','low','open','rise','high','land','kneel','touch','up'].includes(id);
    key('travel',f,x,y,0,1,1,1,plant?'step':air?'linear':'smooth');
    const size=y<0?.83+y/840:1;
    key('foot',f,x,0,0,size,size,Math.max(.22,.88+y/346));
    const rest=id==='idle'||id==='blink';alpha('breeze',f,Number(rest));
  }
  // Bolt release, apex and heel strike have different spacing. Additional arc
  // samples keep the dancer in the air between key drawings.
  for(const [part,offset] of plan?.steps??[]){
    const extra=part==='first'?[[8,56,0]]:part==='third'?[[3,213,0],[5,184,-96],[13,178,-228],[15,184,-206],[18,219,-91],[19,232,-43]]:
      part==='return'?[[2,182,0],[5,59,-39]]:[];
    for(const [df,x,y] of extra)key('travel',delay+offset+df,x,y,0,1,1,1,'linear');
  }
  // A quiet shift of weight around the ankles. The drawn eye closes at the
  // bottom of the first breath. Neither foot is translated during the hold.
  if(!plan||delay){
    const end=plan?delay:frames,tauBreath=2*Math.PI/time(72);
    for(const k of c.data.tracks.travel)if(k.time<time(end)){
      const breath=Math.sin(k.time*tauBreath);
      k.rotation=fixed(.38*breath);k.sy=fixed(1-.006*breath);
    }
    for(let f=18;f<end;f+=18){
      const breath=Math.sin(time(f)*tauBreath);
      key('travel',f,0,0,.38*breath,1,1-.006*breath);
    }
    if(!plan)key('travel',frames);
  }
  c.data.tracks.travel.sort((a,b)=>a.time-b.time);
  const silk=[];
  for(let f=0;f<frames;f+=3)silk.push([f,Math.floor(f/3)%12]);
  expose(silk,Array.from({length:12},(_,i)=>i),'silk');
  if(plan){
    if(delay){key('palm',0);key('palm',16,0,-12,23);key('palm',delay-1,0,0,0,1,1,1);}
    const end=delay+plan.steps.at(-1)[1]+15;
    alpha('palm',delay,0);alpha('palm',end,0,'smooth');alpha('palm',end+3,1);
  }else for(let i=0;i<=8;i++)key('palm',frames*i/8,0,-11*Math.sin(i*Math.PI/2),i*45,.96+.17*Math.sin(i*Math.PI/2));
  for(const id of ['wave','arc','solar','bolt','groundSeal','night','dashLight','halo','petals','cometTip'])alpha(id,0,0);
  if(plan){
    alpha('night',delay,0,'smooth');alpha('night',delay+7,.25,'smooth');
    const [lastHit,last]=hits.at(-1);alpha('night',last,lastHit===3 ? .53 : .29,'smooth');alpha('night',last+14,0);
    effect('dust',delay+4);
    track('dashLight',[[2,-130,0,0,.1,.5,0],[9,-27,0,0,1.2,1,.79],[15,90,0,0,1.1,.43,0]],delay);
  }
  for(const [i,f] of hits){
    if(i===1){
      track('wave',[[-4,-165,49,-56,.15,.19,0],[-2,-92,19,-21,.69,.55,.95],[0,-25,0,-7,1,.89,1],[2,70,-17,18,1.12,1,.94],[6,204,-62,49,1.19,1.08,0]],f);
      track('comet',[[-4,658,600],[-2,821,543],[0,1016,520],[3,1240,483]],f);effect('comet',f-4,f+3);
      track('cometTip',[[-4,0,0,0,.18,.18,0],[-2,0,0,24,.87,.87,1],[2,0,0,49,1,1,.87],[4,0,0,63,.48,.48,0,'step']],f);
    }else if(i===2){
      track('arc',[[-5,-10,147,82,.1,.26,0],[-3,1,82,64,.53,.62,.89],[0,8,-4,3,1,1,1],[3,35,-55,-49,1.14,1,.93],[8,66,-123,-122,1.2,.98,0]],f);
      track('comet',[[-5,831,731],[-3,970,663],[-1,1062,551],[1,1066,401],[3,990,293],[5,811,243]],f);effect('comet',f-5,f+5);effect('flecks',f-2);
      track('cometTip',[[-5,0,0,0,.4,.4,0],[-3,0,0,-22,.96,.96,1],[4,0,0,-71,1.09,1.09,1],[7,0,0,-88,.24,.24,0]],f);
    }else{
      track('halo',[[-17,0,74,-35,.42,.42,0],[-9,0,-13,-9,.93,.93,.83],[-4,0,-26,18,1.08,1.08,1],[3,0,0,40,1.19,1.19,0]],f);
      track('petals',[[-11,0,-18,27,.29,.29,0],[-4,0,-25,-15,.92,.92,1],[1,0,-25,-47,1.27,1.27,0]],f);
      track('solar',[[-7,-46,-67,-81,.3,.3,0],[-3,-29,-46,-44,.92,.86,.94],[0,40,0,15,1,1,1],[6,129,90,78,1.24,1,0]],f);
      track('bolt',[[-5,-138,-148,35,.12,.2,0],[-2,-54,-49,37,.46,.75,1],[0,11,0,37,.78,1,1],[3,125,113,37,.99,1.32,.88],[7,206,199,37,.53,.4,0]],f);
      track('groundSeal',[[-15,-53,0,0,.38,.49,0],[-11,-32,0,0,.87,.9,.87],[-4,-22,0,0,1,1,.43],[2,61,0,0,1.18,1.1,1],[12,80,0,0,1.38,1.2,0]],f);
      effect('landing',f+2);event('land',f+2);
    }
  }
  return hits;
}

function defender(c,hits){
  const {alpha,key,track,effect,frames,expose}=c,poses=[[0,'float']];
  // Contacts can interrupt recovery. Stop authoring the previous response at
  // the next marker, just as the game's play_animation call replaces it.
  for(const id of ['core','echo','crest','floorGlow'])alpha(id,0,0);
  function hover(start,end){
    if(start>=end)return;
    for(let t=start;t<end;t+=12){
      const cycle=(t-start)/12%4;
      poses.push([t,cycle===1||cycle===2?'drift':'float']);
      key('hover',t,[0,5,0,-5][cycle],[0,-19,0,15][cycle],[0,2,0,-2][cycle]);
      key('foeShadow',t,0,0,0,cycle===1?.91:1,1,.77);
      alpha('backlight',t,cycle===1?.82:.48,'smooth');
    }
  }
  hover(0,hits[0]?.[1]??frames);
  for(const [n,[i,f]] of hits.entries()){
    const end=hits[n+1]?.[1]??frames+1;
    const big=i===3,up=i===2,k=[0,.83,1.02,1.37][i];
    const place=(id,keys)=>{
      track(id,keys.filter(([dt])=>dt+f<end),f);
      // An extinguished light must hold zero through the next contact.
      const last=c.data.tracks[id].at(-1);
      if(last.opacity===0)last.easing='step';
    };
    const steps=big?[[0,'hurt'],[2,'thrown'],[12,'hurt'],[18,'drift'],[23,'float']]:[[0,'hurt'],[2,up?'thrown':'hurt'],[7,'drift'],[11,'float']];
    for(const [dt,pose] of steps)if(f+dt<end)poses.push([f+dt,pose]);
    const recoil=big?[[0,0,0],[2,18,4],[6,159,-67,31],[10,194,-86,37],[15,157,18,15],[18,101,37,-8],[23,5,-9,-4],[27,0,0]]:
      up?[[0,0,0],[2,30,-29,13],[5,86,-121,24],[8,80,-108,18],[13,7,10,-6],[16,0,0]]:
        [[0,0,0],[1,13,0,3],[4,70,-21,13],[7,56,-12,4],[11,0,0]];
    place('hover',recoil);
    place('foeShadow',recoil.map(([t,x,y])=>[t,x,0,0,1+y/500,1,.7+y/250]));
    place('backlight',[[0,0,0,0,1.4,1.4,1],[5,0,0,0,1,1,.72],[9,0,0,0,1,1,.42]]);
    place('core',[[0,0,0,-14,k,k,1],[1,0,0,-9,k*1.12,k*1.12,1],[5,0,0,15,k*.47,k*.47,0]]);
    place('echo',[[0,0,0,0,.34,.34,1],[3,0,0,22,k,k,.96],[9,0,0,48,1.46*k,1.46*k,0]]);
    place('floorGlow',[[0,0,0,0,k,k,.95],[3,0,0,0,k*1.21,k,.7],[10,0,0,0,1.44,.65,0]]);
    if(big)place('crest',[[0,0,0,10,.37,.37,.38],[4,0,0,28,1.02,1.02,.9],[12,0,0,71,1.4,1.4,0]]);
    effect('sparks',f);effect('embers',f);
    hover(f+recoil.at(-1)[0],end-1);
  }
  if(c.data.loop){key('hover',frames);key('foeShadow',frames,0,0,0,1,1,.77);alpha('backlight',frames,.48);}
  expose(poses,Object.keys(enemy),'cel_');
}

export function score(magic){
  const scene=setup(magic);
  for(const [id,name,duration,loop] of [
    ['showcase','枫庭 · 完整演示',144,true],['idle','待机 · 听风',144,true],['combo','三叠 · 连舞'],
    ['attack_01','一式 · 流光'],['attack_02','二式 · 挽月'],['attack_03','三式 · 星落'],
    ['hit_01','受击 · 惊退',32],['hit_02','受击 · 浮空',32],['hit_03','受击 · 破印',39]
  ]){
    const c=clip(id,name,duration??sequence[id].duration,loop);
    garden(c);
    const hits=id==='showcase'?dancer(c,'combo',36):dancer(c,id);
    defender(c,id.startsWith('hit_')?[[Number(id.at(-1)),0]]:hits);
    c.data.phases=c.data.events.map(({name,time})=>({time,name:({cast_01:'踏风',hit_01:'流光',cast_02:'转身',hit_02:'挽月',cast_03:'蓄力',hit_03:'星落',land:'落地'})[name]}));
    scene.animations.push(c.data);
  }
  return scene;
}

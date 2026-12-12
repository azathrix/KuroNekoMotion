// Bind-space units are canvas pixels. No animation pose or full body sprite is
// stored in the atlas. Each mesh references actual, editable scene bones.
export const X=665,HIP=433,ANKLE=753,GROUND=799;
export const feet={l:560,r:748};
const clamp=t=>Math.max(0,Math.min(1,t));
const ramp=(a,b,t)=>{const u=clamp((t-a)/(b-a));return u*u*(3-2*u);};
const mix=(a,b,t)=>({[a]:1-t,[b]:t});
function skin(cols,rows,fn){
  const weights=[];
  for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++){
    const entries=Object.entries(fn(x/cols,y/rows)).filter(([,w])=>w>1e-6);
    const sum=entries.reduce((n,[,w])=>n+w,0);
    weights.push(entries.map(([bone,w])=>({bone,weight:w/sum})));
  }
  return {cols,rows,weights};
}
function chain(names,t){
  const p=clamp(t)*(names.length-1),i=Math.min(Math.floor(p),names.length-2);
  return mix(names[i],names[i+1],ramp(0,1,p-i));
}

export function rig(mio,wind){
  const doc={format:'atelier-motion',version:2,renderMode:'layers',id:'windbell',name:'风铃 · 云上引风',
    canvas:{width:1600,height:900},bones:[],layers:[],textures:{},animations:[],appearance:'normal',
    appearances:{normal:{name:'朱绳金铃'}},parts:[],references:[],mesh:{vertices:[],triangles:[]},selectedBone:'chest',
    rig:{version:1,groundY:GROUND,facing:1,bakeFps:60,chains:{},feet:{}}};
  for(const [id,name,{width,height}] of [['terrace','晚霞云海',doc.canvas],['mio','澪 · 分层原画',mio],['wind','风纹与落叶',wind]]){
    doc.textures[id]={name,width,height,src:`assets/windbell/${id}.webp`};
  }
  const bones=new Map();
  function node(id,name,parent,x,y,tipX=x,tipY=y+12,kind='bone',config){
    const b={id,name,parent,x,y,tipX,tipY,kind,locked:false,visible:true};
    if(config)b[kind]=config;
    doc.bones.push(b);bones.set(id,b);return b;
  }
  function attach(bone,art,z,w,h,mesh=null,id=bone,tx='mio',dx=0,dy=0){
    const b=bones.get(bone),{pivot,...rect}=art;
    const x=b.x+dx-w*(pivot?pivot[0]/rect.width:.5),y=b.y+dy-h*(pivot?pivot[1]/rect.height:.5);
    const l={id,name:b.name,bone,texture:tx,rect,x,y,width:w,height:h,z,visible:true,locked:false,appearanceLinked:false,rotation:0,opacity:1};
    if(mesh)l.skin=mesh;
    doc.layers.push(l);return l;
  }
  const A=mio.frames;
  function sprite(id,name,parent,art,z,x,y,w,h=w){
    node(id,name,parent,x,y,x,y+12,'sprite');
    return attach(id,wind.frames[art],z,w,h,null,id,'wind');
  }
  function emit(id,name,parent,x,y,config){
    node(id,name,parent,x,y,x,y-15,'emitter',{rate:0,space:'asset',...config});
  }
  node('windbell',doc.name,null,X,GROUND,X,GROUND-25,'group').preset={type:'scene'};
  node('terrace','云台 · 晚霞','windbell',800,450,800,462,'group');
  attach('terrace',{x:0,y:0,width:1600,height:900},0,1600,900,null,'sky','terrace').locked=true;
  const sun=sprite('sun','落日余晖','terrace','sun',1,1585,423,502,472);
  sun.rect.width=134;sun.width=266;
  sprite('haze','天空压光','terrace','veil',2,800,450,1600,900);
  for(let i=0;i<9;i++)sprite('maple'+i,'风中红叶 '+(i+1),'terrace','leaf',3,0,0,24+i%4*8,16+i%4*4);

  node('mio','澪 · 角色','windbell',X,GROUND,X,GROUND-28,'group');
  sprite('shadow','投影','mio','shade',4,X,GROUND,507,60);
  node('root','重心 · 髋','mio',X,HIP,X,350);
  node('chest','胸背','root',X,350,644,242);
  node('head','头部','chest',644,232,660,158);
  node('hair','后发','head',638,164,582,200);
  node('hair_tip','发梢','hair',582,200,553,220);
  node('ear_l','近耳','head',638,146,660,101);
  node('ear_r','远耳','head',680,150,701,115);
  node('blink','眼睑','head',666.85,183.07,673,183,'sprite');
  node('chime','领铃','chest',663,257,671,275);
  node('silk','红绸 · 结','chest',628,245,558,252);
  node('silk_mid','红绸 · 中','silk',558,252,480,255);
  node('silk_end','红绸 · 梢','silk_mid',480,255,381,280);
  node('hem_l','裙摆 · 左','root',647,369,600,508);
  node('hem_r','裙摆 · 右','root',682,369,734,512);
  node('train','后裾','root',642,368,596,490);
  node('train_end','后裾 · 梢','train',596,490,543,595);
  node('tassel','腰绳流苏','root',660,376,655,466);

  for(const s of ['l','r']){
    const near=s==='l',side=near?'近侧':'远侧',n=id=>id+'_'+s;
    const shoulder=near?607:679,elbow=371,wrist=477,hip=near?637:693;
    const upper=n('upper_arm'),lower=n('forearm'),hand=n('hand'),sleeve=n('sleeve');
    const thigh=n('thigh'),shin=n('shin'),foot=n('foot');
    node(upper,side+'上臂','chest',shoulder,near?275:283,shoulder,elbow);
    node(lower,side+'前臂',upper,shoulder,elbow,shoulder,wrist);
    node(hand,side+'手腕',lower,shoulder,wrist,shoulder,wrist+59);
    node(sleeve,side+'袖口',lower,shoulder,elbow+14,shoulder-32,wrist-4);
    node(n('palm'),side+'掌心',hand,shoulder,wrist+41,shoulder,wrist+56,'anchor');
    node(n('ribbon'),side+'指尖流光',hand,shoulder,wrist+60,shoulder,wrist+75,'trail',{
      z:near?50:15,life:.23,width:near?24:14,endWidth:1,samples:20,color:near?'#ddffff':'#fff3bc',endColor:near?'#14bbff':'#ee772e'});
    node(thigh,side+'大腿','root',hip,HIP,hip,586);
    node(shin,side+'小腿',thigh,hip,586,hip,749);
    node(foot,side+'脚踝',shin,hip,749,hip+45,795);
    node(n('sole'),side+'足底',foot,hip,795,hip+12,795,'anchor');
    doc.rig.chains[n('leg')]={upper:thigh,lower:shin,end:foot,bendSign:-1};
    doc.rig.chains[n('arm')]={upper,lower,bendSign:1};
    doc.rig.feet[foot]={ankle:{x:feet[s],y:ANKLE},rotation:0};
    const art=id=>A[id+(near?'':'_far')];
    const z=near?42:11;
    attach(upper,art('upper_arm'),z,near?74:65,near?146:135,skin(4,7,(_,v)=>mix(upper,lower,.28*ramp(.68,.97,v))));
    attach(lower,art('forearm'),z-1,100,130,skin(7,8,(u,v)=>{
      const cloth=ramp(.27,.88,v)*ramp(.03,.51,Math.abs(u-.57));
      const seam=.23*ramp(.28,.06,v);
      return {[upper]:seam,[lower]:1-seam-cloth,[sleeve]:cloth};
    }));
    attach(hand,near?A.hand:A.palm,z+1,near?30:36,near?77:81,null,hand,'mio',0,-3);
    attach(thigh,art('thigh'),near?22:18,75,205,skin(4,9,(_,v)=>mix(thigh,shin,.26*ramp(.7,.98,v))));
    attach(shin,art('shin'),near?21:17,63,201,skin(4,9,(_,v)=>{
      const k=.32*ramp(.27,.03,v),a=.29*ramp(.77,1,v);
      return {[thigh]:k,[shin]:1-k-a,[foot]:a};
    }));
    attach(foot,art('foot'),near?20:16,86,62);
  }
  node('knot','袖绳','upper_arm_l',600,365,595,412);
  attach('knot',A.knot,45,52,68);
  attach('chest',A.chest,26,148,175,skin(6,8,(_,v)=>mix('chest','root',ramp(.63,1,v))));
  attach('head',A.head,32,137,120);
  attach('hair',A.hair,25,151,110,skin(9,6,(u,v)=>chain(['head','hair','hair_tip'],.62*(1-u)+.5*v)));
  attach('ear_l',A.ear,33,44,69);
  attach('ear_r',A.ear,27,36,56);
  attach('blink',A.lid,34,149*137/528,126*120/488);
  attach('chime',A.chime,35,33,34);
  attach('silk',A.silk,10,293,113,skin(16,5,u=>chain(['silk','silk_mid','silk_end'],(.84-u)*1.6)));
  const hem=skin(10,8,(u,v)=>{
    const sway=ramp(.16,.95,v),side=ramp(.26,.73,u);
    return {root:1-sway,hem_l:sway*(1-side),hem_r:sway*side};
  });
  attach('root',A.skirt,28,194,155,hem,'skirt', 'mio',0,-78).name='裙摆 · 前片';
  attach('root',A.lining,14,204,161,structuredClone(hem),'lining','mio',0,-63).name='裙摆 · 里衬';
  attach('tassel',A.tassel,30,86,107,skin(6,9,(_,v)=>mix('root','tassel',ramp(.1,.66,v))));
  attach('train',A.train,8,136,218,skin(6,10,(_,v)=>chain(['root','train','train_end'],v*1.13)));

  node('effects','术式 · 风纹','mio',X,420,X,435,'group');
  node('glow','掌上风铃','palm_r',727,520,727,530,'group');
  sprite('star','星芒','glow','spark',54,727,520,88);
  sprite('ring','掌纹','glow','seal',53,727,520,85);
  sprite('flash','推掌','palm_l','spark',51,607,547,180);
  sprite('seal','八重风纹','effects','seal',6,X,416,606);
  sprite('circle','足下阵','effects','seal',5,X,GROUND,720,123);
  sprite('gust','回风','effects','gust',7,X,408,629);
  sprite('wave','云涌','effects','gust',49,1100,374,421);
  emit('motes','指尖星屑','glow',725,520,{z:51,seed:113,rate:19,life:.54,radius:17,speed:108,direction:-72,spread:117,size:13,endSize:2,color:'#fff9ba',endColor:'#ff9325'});
  emit('spray','推掌碎光','palm_l',607,537,{z:52,seed:65,burst:54,life:.59,radius:34,speed:633,direction:-99,spread:128,size:18,shape:'spark',gravityY:825,color:'#d8fffa',endColor:'#40adec'});
  emit('landing','落地金砂','effects',X,GROUND-5,{z:51,seed:57,burst:67,life:.57,radius:25,speed:413,direction:-90,spread:164,size:16,shape:'spark',gravityY:899,color:'#ffffcc',endColor:'#ff712d'});
  // Editor-only rest view. Keep the setup pose clear of all animated lights.
  for(const id of ['effects','haze','blink','glow','flash']){
    const b=bones.get(id);b.kind='group';
    b.editorPlacement={x:0,y:0,sx:1,sy:1,rotation:0,opacity:0};
  }
  // Put the character's editable tracks first. Z-order belongs to attachments.
  const background=doc.bones.splice(1,doc.bones.findIndex(b=>b.id==='mio')-1);
  doc.bones.push(...background);
  return doc;
}

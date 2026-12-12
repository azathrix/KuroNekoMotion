// An original, deterministic vector set. Run from the source root with node scripts/make-night-scene.mjs.
import fs from 'node:fs';
import {createRequire} from 'node:module';
const req=createRequire(import.meta.url);
let gfx;
try{gfx=req('@napi-rs/canvas')}catch{gfx=req(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas')}
const W=1600,H=900,out='dist/assets/night/',pi=Math.PI,tau=2*pi;
fs.mkdirSync(out,{recursive:true});
const project={format:'atelier-motion',version:2,renderMode:'layers',assetType:'scene',id:'moonchapel',name:'月蚀礼拜堂',canvas:{width:W,height:H},textures:{},bones:[],layers:[],animations:[],appearance:'normal',appearances:{normal:{name:'月白',src:null,texture:'normal'},light:{name:'暮金',src:null,texture:null},heavy:{name:'绯月',src:null,texture:null}},mesh:{vertices:[],triangles:[]},parts:[],references:[],selectedBone:'lantern_l',selectedLayer:'lantern_l'};
let seed=1897;
function rn(a=0,b=1){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return a+(b-a)*(seed/4294967296)}
const n=(m,f)=>{for(let i=0;i<m;i++)f(i)};
let c,g;
function bone(id,kind,name,parent,x,y,tip=46){project.bones.push({id,kind,name,parent,x,y,tipX:x,tipY:y+tip,locked:false,visible:true})}
bone('root','group','礼拜堂',null,800,450);
bone('choir','group','远景 · 祭坛','root',800,360);
bone('nave','group','中景 · 拱廊','root',800,460);
bone('balcony','group','前景 · 露台','root',800,727);
bone('stage_left','anchor','左侧挂点','balcony',397,773,-50);
bone('stage_right','anchor','右侧挂点','balcony',1203,773,-50);
function surface(x,y,w,h){c=gfx.createCanvas(w,h);g=c.getContext('2d');g.translate(-x,-y);g.lineJoin='round';g.lineCap='round'}
function save(id,name){fs.writeFileSync(out+id+'.png',c.toBuffer('image/png'));project.textures[id]={name,width:c.width,height:c.height,src:'assets/night/'+id+'.png'}}
function sprite(id,name,parent,x=0,y=0,w=W,h=H,px=x+w/2,py=y+h/2,tip=46){
  save(id,name);bone(id,'sprite',name,parent,px,py,tip);
  project.layers.push({id,name,bone:id,z:project.layers.length,texture:id,visible:true,locked:false,appearanceLinked:false,rect:{x:0,y:0,width:w,height:h},x,y,width:w,height:h,rotation:0,opacity:1});
}
const hex=t=>Math.min(255,Math.max(0,Math.round(t*255))).toString(16).padStart(2,'0');
function grad(d,cc){cc.forEach((k,i)=>d.addColorStop(i/(cc.length-1),k));return d}
function linear(x,y,x2,y2,...colors){return grad(g.createLinearGradient(x,y,x2,y2),colors)}
function rect(x,y,w,h,col){g.fillStyle=col;g.fillRect(x,y,w,h)}
function dot(x,y,r,col,ry=r){g.fillStyle=col;g.beginPath();g.ellipse(x,y,r,ry,0,0,tau);g.fill()}
function stroke(col,w){g.lineWidth=w;g.strokeStyle=col;g.stroke()}
function path(p){g.beginPath();g.moveTo(p[0],p[1]);for(let i=2;i<p.length;i+=2)g.lineTo(p[i],p[i+1])}
function line(col,w,...p){path(p);stroke(col,w)}
function poly(col,...p){path(p);g.fillStyle=col;g.fill()}
function halo(x,y,r,col,alpha=1,ry=r){
  g.save();g.translate(x,y);g.scale(1,ry/r);
  const f=g.createRadialGradient(0,0,0,0,0,r);
  [1,.72,.35,.11,0].forEach((v,i)=>f.addColorStop([0,.12,.33,.67,1][i],col+hex(v*alpha)));
  rect(-r,-r,2*r,2*r,f);g.restore()
}
function ring(x,y,r,col,w=1){g.beginPath();g.arc(x,y,r,0,tau);stroke(col,w)}
function around(x,y,count,f){g.save();g.translate(x,y);n(count,i=>{f(i);g.rotate(tau/count)});g.restore()}
function both(f){g.save();f();g.translate(W,0);g.scale(-1,1);f();g.restore()}
function arch(x,y,a,b,base){
  g.beginPath();g.moveTo(x-a,base);g.lineTo(x-a,y+b);
  g.bezierCurveTo(x-a,y+b*.55,x-a*.52,y+b*.21,x,y);
  g.bezierCurveTo(x+a*.52,y+b*.21,x+a,y+b*.55,x+a,y+b);g.lineTo(x+a,base);
}
function arcade(x,y,a,b,base,depth=1){
  const m=depth===1?['#1b3145','#3c586b','#627d8d','#284356']:['#0d1725','#233043','#42596a','#1a2636'];
  const k=depth===1?.65:1;
  for(const [off,col,size] of [[22,m[0],47],[42,m[1],4],[36,m[2],1.5],[29,m[1],9],[22,m[0],2],[16,m[1],4],[10,m[2],1.5],[5,m[0],6],[1,m[2],1]]){
    arch(x,y-off*k*1.29,a+off*k,b+off*k*1.29,base);stroke(col,size*k);
  }
  bothSpandrels(x,y+b,a,k,m);
}
function bothSpandrels(x,y,a,k,m){
  for(const dir of [-1,1]){
    g.save();g.translate(x+dir*(a+22*k),y);g.scale(k,k);
    poly(m[0],-27,-18,27,-18,13,17,-13,17);
    for(const [yy,w] of [[-20,50],[-13,44],[0,38],[9,30],[14,32],[20,25]]){
      rect(-w/2,yy,w,5,m[3]);rect(-w/2,yy,w,1.7,m[2]);
    }g.restore()
  }
}
function rose(x,y,r){
  const k='#132438',rim='#29374a';
  g.save();g.translate(x,y);g.scale(r/177,r/177);
  dot(0,0,208,'#193047');
  for(const [rr,col,w] of [[212,'#879eb2',1.1],[207,'#47667d',4],[202,'#688ba0',1.3],[192,'#0e1c2b',9],[185,'#8399a9',2],[179,'#0b1826',6]])ring(0,0,rr,col,w);
  around(0,0,96,()=>{poly('#3c5b71',-4,193,0,199,4,193,0,188);line('#658093',1,0,190,3,194)});
  dot(0,0,174,grad(g.createRadialGradient(0,0,0,0,0,180),['#eaffff','#b1ecf9','#64b7db','#618bba','#436690']));
  around(0,0,16,i=>{
    g.fillStyle=i%2?'#7dbad5':'#b4d9ed';
    g.beginPath();g.moveTo(0,39);g.bezierCurveTo(-17,74,-28,106,0,136);g.bezierCurveTo(28,106,17,74,0,39);g.fill();stroke(k,4);
    line('#426281',1.4,0,48,0,132);
    poly('#e8ffff',0,63,7,92,0,117,-7,92);stroke('#547490',1.4);
    line('#345169',1,-14,100,0,110,14,100);
    line('#bbdbe8',2,-14,85,-10,69);
    dot(0,151,14,'#83e2f2');ring(0,151,14,k,4);ring(0,151,9,'#437791',1.7);
    around(0,151,4,()=>{dot(0,6,4,'#e4ffff');ring(0,6,4,'#367095')});
    g.rotate(pi/16);
    line(rim,5.5,0,37,0,174);
    dot(0,121,10,'#c2d9fa');ring(0,121,10,k,3.7);
    poly(i%2?'#a9abd2':'#ffc396',0,131,10,150,0,166,-10,150);stroke(k,3);
    dot(0,150,3,'#fff2d2');g.rotate(-pi/16)
  });
  ring(0,0,170,k,4);ring(0,0,175,'#5c8ca4',1.7);dot(0,0,46,'#88cfe5');ring(0,0,45,k,5);
  around(0,0,8,()=>{dot(0,28,10,'#fff7df');ring(0,28,11,k,3.5)});
  dot(0,0,13,'#fffbe6');ring(0,0,14,rim,2.5);g.restore()
}
function window(x,y,w,bottom){
  const b=w*1.75;
  arch(x,y,w,b,bottom);g.fillStyle=linear(x-w,y,x+w,y,'#456985','#bfe7f1','#456985');g.fill();
  g.save();g.clip();
  const ink='#1c3246';
  for(let j=-4;j<5;j++)line(ink,1.25,x+j*w*.23,y,x+j*w*.23,bottom);
  for(let yy=y+w*.8;yy<bottom;yy+=w*.47)line('#294a64',1.6,x-w,yy,x+w,yy);
  for(const i of [-.5,.5]){arch(x+i*w,y+w*1.42,w*.46,w*.92,bottom);stroke(ink,w*.09)}
  dot(x,y+w, w*.41,'#649bb9');ring(x,y+w,w*.41,ink,4);
  around(x,y+w,5,()=>{dot(0,w*.21,w*.109,'#fff6d9');ring(0,w*.21,w*.109,ink,1.4)});
  g.restore();arch(x,y,w,b,bottom);stroke(ink,6);arch(x,y-6,w+5,b+5,bottom);stroke('#617e96',1.5);
}
function pillar(x,y,w,bottom,dark=false){
  const [a,b,c,d,e]=dark?['#0a121f','#111c2a','#273341','#364253','#526073']:['#19283c','#273a50','#405873','#546b84','#748da4'];
  const k=w/90,lit=linear(x-w*.5,y,x+w*.5,y,a,c,b,a,d,b);
  rect(x-w/2,y,w,bottom-y,lit);
  for(let i=0;i<6;i++){
    const x0=x-w*.5+i*w/6;
    rect(x0,y,w/6,bottom-y,linear(x0,y,x0+w/6,y,a,b,i===3?c:b,i===4?d:c,a));
    n(8,()=>{const yy=rn(y,bottom);line('#02071370',1,x0,yy,x0+w/6,yy+1)});
  }
  function trim(base,sign){
    g.save();g.translate(x,base);g.scale(k,k*sign);
    poly(a,-68,0,68,0,45,55,-45,55);
    for(const [j,span,ht] of [[0,70,13],[14,64,4],[21,58,4],[35,53,6],[45,48,5],[52,50,6],[63,46,4]]){
      rect(-span,j,span*2,ht,linear(-span,j,span,j,a,b,d,c,a,c,b,d));
      line(d,1.4,-span,j,span,j);line(a,1.8,-span,j+ht,span,j+ht);
    }
    n(7,i=>{const px=(i-3)*14;poly(c,px,37,px-6,28,px,20,px+6,29);line(d,.9,px,21,px+4,29)});
    g.restore()
  }
  trim(y,1);trim(bottom,-1);line(e+'66',1.4,x+w/2,y,x+w/2,bottom)
}


function spire(x,y,size,light){
  g.save();g.translate(x,y);g.scale(size,size);
  poly('#162439',-19,110,-11,25,-5,16,0,-23,7,17,13,28,20,110);
  poly(light,0,-23,2,19,6,32,4,91,-1,91);
  line(light,1.5,-14,33,14,33);line(light,2,-6,-11,6,-11);dot(0,-25,2,light);
  g.restore()
}
function stairs(x,y,w,count){
  n(count,i=>{
    const a=w+i*20,yy=y+i*10;
    rect(x-a,yy,a*2,10,linear(x-a,yy,x+a,yy,'#15253b','#354b63','#1e3646'));
    rect(x-a,yy,a*2,2,'#8292a4');n(15,()=>{const xx=x+rn(-a,a);line('#0e1c2b65',2,xx,yy+2,xx+rn(-3,3),yy+9)});
  })
}
surface(0,0,W,H);
rect(0,0,W,H,linear(0,0,0,H,'#0b1725','#213c54','#456381','#1d3448','#081322'));
halo(800,294,580,'#99d2ea',.55);
both(()=>{
  n(7,i=>window(550+40*i,352+Math.abs(i-3)*6,17,575));
  n(3,i=>{window(90+153*i,18+i*28,56,522);arcade(90+153*i,-13+i*28,64,115,536,1)});
  pillar(467,111,51,592);pillar(504,76,33,584);
  n(12,i=>{const x=382+rn(-144,140),y=rn(284,438),k=rn(.3,1.4);rect(x-14*k,y+91*k,28*k,605-y-91*k,'#162439');spire(x,y,k,'#38516b')});
});
arcade(800,-172,268,332,585,1);
rose(800,216,169);
halo(800,217,436,'#84d7ff',.36);
halo(794,196,178,'#d9f6ff',.35);
both(()=>{
  for(let i=0;i<4;i++){const j=310+i*110;pillar(j,480,16,580);spire(j,421,.8,'#548099')}
  n(5,i=>{const x=600+i*36,y=478+rn(-52,26),k=rn(.55,1.06);rect(x-14*k,y+91*k,28*k,542-y-91*k,'#162439');spire(x,y,k,'#698893')});
  rect(483,537,249,43,'#203347');line('#879db0',4,483,537,731,537)
});
rect(687,531,226,75,linear(688,540,900,540,'#182534','#466075','#273849'));
rect(675,523,250,10,'#1c2c41');line('#a4bac4',2,675,523,925,523);
n(15,i=>{let x=697+i*15;rect(x,538,4,34,'#152031')});
stairs(800,572,180,9);
halo(800,486,560,'#8ccddc',.4,300);
both(()=>{
  n(3,i=>{const x=450-i*174;arcade(x,31-i*37,72,124,612,2);pillar(x-89,138-i*30,51,630,true)});
  pillar(548,141,51,642);pillar(501,175,23,632);
  line('#9bacc2',2,0,516,511,554);
  n(15,i=>{const x=i*30;rect(x,515+i*2,12,90,'#131e31')})
});
rect(0,646,W,254,linear(0,646,0,900,'#183148','#152438','#0a1324'));
n(9,i=>{const y=647+i*(6+i);line('#48617c95',2,0,y,W,y);n(15,j=>{const x=800+(j-7)*(52+i*28)+(i%2)*20;line('#0913238c',2,x,y,x+(j-7)*27,y+2*i+7)})});
halo(800,635,456,'#9dddf9',.24,137);
halo(800,791,233,'#bf9198',.4,288);
n(4000,()=>{const x=rn(0,W),y=rn(0,H);line(rn()>.5?'#d4def414':'#02071a19',rn(.5,1.5),x,y,x+rn(-1,1),y+rn(1,7))});
sprite('normal','玫瑰窗与祭坛','choir');
project.asset={src:project.textures.normal.src,width:W,height:H};
function variation(id,title,color,warm){
  const px=g.getImageData(0,0,W,H),d=px.data;
  for(let i=0;i<d.length;i+=4){
    let v=(d[i]*.22+d[i+1]*.63+d[i+2]*.15)/255;
    const l=Math.pow(v,.89);
    d[i]=l*color[0]+warm;d[i+1]=(v*.45+v*v*.55)*color[1];d[i+2]=l*color[2]+16;
  }
  g.putImageData(px,0,0);save(id,title)
}
const master=g.getImageData(0,0,W,H);
variation('gold','暮金祭坛',[334,236,153],0);g.putImageData(master,0,0);
variation('ruby','绯月祭坛',[345,113,153],2);g.putImageData(master,0,0);
project.layers[0].textureOverrides={light:'gold',heavy:'ruby'};

surface(310,0,980,645);
halo(800,214,475,'#84d1ff',.47);halo(800,213,231,'#c1efff',.42);
n(24,()=>{
  const x=rn(680,938),y=rn(80,250),w=rn(3,21);
  poly(linear(x,y,x-66,615,'#c9faff00','#caf3ff'+hex(rn(.02,.105)),'#cee6ff00'),
    x,y,x+w,y,x+rn(-12,212),632,x-rn(50,265),632);
});
sprite('rays','月光 · 窗影','choir',310,0,980,645,800,200);
function haze(y,spread,col,alpha){
  n(84,()=>{const x=rn(60,1540),yy=rn(y-spread,y+spread)+Math.cos(x/145)*18;
    halo(x,yy,rn(90,374),col,alpha*rn(.5,1.3),rn(15,85))});
}
surface(0,400,W,350);haze(568,43,'#aac8d9',.069);haze(615,26,'#9ad1ea',.068);
sprite('haze','夜雾 · 远','choir',0,400,W,350);
function chain(x,y,X,Y,sag,scale=1){
  const f=t=>[x+(X-x)*t,y+(Y-y)*t+4*sag*t*(1-t)];
  let carry=0,o=f(0),i=0;
  n(900,j=>{const pt=f((j+1)/900);carry+=Math.hypot(...[pt[0]-o[0],pt[1]-o[1]]);o=pt;
    if(carry<10*scale)return;carry-=10*scale;
    g.save();g.translate(...o);g.rotate(Math.atan2(Y-y+4*sag*(1-2*j/900),X-x));g.scale(scale,scale);
    g.beginPath();g.ellipse(0,0,7,i++%2?3.4:1.8,0,0,tau);stroke('#080f1b',3.5);g.beginPath();g.ellipse(0,0,7,3.5,0,pi+.22,tau-.82);stroke('#627283',.7);g.restore()
  })
}
surface(-28,-10,1656,753);
both(()=>{
  arcade(183,-54,128,228,674,2);
  pillar(342,115,80,666,true);
  pillar(294,135,33,686,true);
  pillar(372,201,38,669,true);
  arcade(800,-226,450,395,607,2);
  chain(33,-40,607,-104,218,1.28);
  chain(320,-18,577,-36,150,.92);
  n(3,i=>{const x=i*73+31;spire(x,324+rn(-40,65),1.56,'#30475c');rect(x-21,454,47,208,'#101b2a')});
  for(const x of [64,270,304,353]){line('#253949',2,x,0,x,120);line('#0b1627',3,x+4,0,x+4,118)}
  poly('#0b1425',-23,391,43,509,222,662,-23,688);
  n(9,i=>{const x=297-i*33,y=573-i*4;rect(x,y,14,105,'#0c1825');rect(x-4,y,22,6,'#2e3c50');dot(x+7,y-6,7,'#161e2c')});
  line('#0c1522',21,12,535,304,570);line('#3e5268',2,12,525,304,560);
});
sprite('ribs','拱顶与连廊','nave',-28,-10,1656,753);
surface(-36,413,1672,347);
haze(641,26,'#7fbac9',.047);
sprite('fog','夜雾 · 近','nave',-36,413,1672,347);
function lamp(x,y,s){
  chain(x,-22,x,y-89*s,0,s*.7);
  g.save();g.translate(x,y);g.scale(s,s);
  halo(0,4,186,'#fc883d',.51);halo(0,8,97,'#ffab4d',.77);
  const ink='#211925',bronze='#b2632e';
  ring(0,-79,12,ink,4);ring(0,-79,10,'#eda85e');
  poly(ink,-41,-27,-24,-49,-15,-52,-4,-81,0,-93,4,-81,15,-52,24,-49,41,-27,26,37,9,55,0,85,-9,55,-26,37);
  poly(linear(-31,0,31,0,'#d5531c','#ffbb45','#fffbc7','#ffdc78','#e67917'),-33,-25,33,-25,19,32,-19,32);
  poly('#fffedf',0,-20,10,22,0,32,-11,20);
  for(const sign of [-1,1]){
    const b=sign;
    line(bronze,1.7,b*3,-70,b*18,-44,b*33,-33);
    line(ink,4,b*12,-28,b*9,33);
    line(ink,2,b*10,-13,b*26,3,b*10,22);
    line('#f4bb68',1.4,b*40,-48,b*32,-26,b*20,32,b*31,41,b*17,36);
    dot(b*35,-29,4,bronze);dot(b*27,37,3,bronze)
  }
  for(const [yy,w] of [[-48,21],[-31,41],[35,30],[42,22],[54,10]]){rect(-w,yy,w*2,6,ink);line('#c99657',1.8,-w,yy,w,yy)}
  dot(0,65,5,bronze);halo(0,9,108,'#ff9a22',.34);halo(0,11,58,'#fff09e',.71);
  g.restore()
}
for(const [id,name,x,y,s] of [['lantern_l','吊灯 · 左',425,321,1.04],['lantern_r','吊灯 · 右',1175,364,.94]]){
  surface(x-206,-20,412,602);lamp(x,y,s);sprite(id,name,'nave',x-206,-20,412,602,x,0,y);
}
surface(0,154,W,574);
n(150,()=>{const x=rn(27,W-20),y=rn(211,661),r=rn(.3,2.3);halo(x,y,r*5,'#ffb966',.5);dot(x,y,r,'#ffdd93'+hex(rn(.22,.97)),r*rn(.5,1.75))})
sprite('motes','浮尘 · 金','nave',0,154,W,574);


surface(-32,490,1664,425);
halo(800,921,353,'#fd5c4b',.71,271);halo(835,875,245,'#f89882',.47,124);
chain(611,729,978,745,120,1.45);chain(512,702,1044,741,210,.82);
both(()=>{
  const edge=[-34,638,248,654,458,660,630,672,685,704,655,760,704,779,680,800,586,821,553,851,360,859,226,930,-34,930];
  poly('#0b1424',...edge.map((v,i)=>i%2?v+27:v));
  n(48,()=>{
    const i=Math.floor(rn(3,11))*2,t=rn();
    const x=edge[i]+t*(edge[i+2]-edge[i]),y=edge[i+1]+t*(edge[i+3]-edge[i+1]);
    poly(rn()>.5?'#132032':'#192637',x-31,y,x+8,y,x+rn(-14,11),y+rn(54,193),x-29,y+63);
    line('#304457',1,x+3,y+8,x+rn(-17,4),y+rn(40,110))
  });
  g.save();path(edge);g.clip();
  rect(-35,633,800,301,linear(0,633,0,903,'#1e2f42','#44556a','#273346','#101a28'));
  let y=625;
  n(8,r=>{
    const hh=18+r*8;
    let x=815;
    while(x>-210){
      const w=rn(.65,1.46)*(61+r*26);
      const dx=(x-800)*.116;
      const tint=rn()>.55?'#8db0d619':'#07132627';
      poly(tint,x-w,y,x,y,x+dx,y+hh,x-w+dx,y+hh);
      line('#0b1425',3,x,y,x+dx,y+hh,x-w+dx,y+hh);
      line('#7a8b9d',1.2,x-4,y+hh-2,x-w+dx+11,y+hh-2);
      n(15,()=>{const a=rn(x-w,x),b=rn(y,y+hh);line('#859ab037',rn(.5,2),a,b,a+rn(-1,21),b+rn(-1,1))});
      x-=w
    }y+=hh
  });
  halo(620,679,267,'#c8e8f6',.5,126);
  n(37,()=>{const x=rn(-20,674),y=rn(658,878),s=rn(2,19);
    line('#101e30bb',2,x,y,x+s,y+2,x+1.1*s,y+9,x+rn(-s,2*s),y+rn(8,31))});
  g.restore();
  line('#94aec1',2,...edge.slice(0,20));
  n(36,()=>{
    const x=rn(6,661),y=rn(644,807),w=rn(4,30);
    if(x>452&&y>687)return;
    poly('#101925',x,y,x+4,y-w*.4,x+w*.7,y-w*.58,x+w,y,x+w*.5,y+w*.14);
    poly('#58697a',x+4,y-w*.4,x+w*.7,y-w*.58,x+w,y,x+w*.6,y-w*.26)
  });
  n(4,i=>{
    const x=i*54+19;rect(x,551,30,139,'#0b1421');
    for(const [y,w] of [[569,36],[606,32],[668,39],[683,46]]){rect(x+15-w*.5,y,w,9,'#233045');line('#54677e',1.5,x+15-w*.5,y,x+15+w*.5,y)}
    spire(x+15,499,.68,'#435262');
  });
  line('#0a1221',27,0,528,233,560);line('#50697a',3,0,513,233,545);pillar(182,520,67,703,true);
  halo(306,672,166,'#fd8c3c',.25,30);
  n(10,i=>{
    const x=rn(224,373),y=rn(659,680),h=rn(12,56),w=rn(4,11);
    rect(x,y-h,w,h,linear(x,y-h,x,y,'#e9b782','#645258','#252435'));dot(x+w/2,y-h-5,2.25,'#fff5af',5);
    halo(x+w/2,y-h-4,27,'#ff9a28',.82);dot(x+w/2,y-h-4,1.7,'#ffffe2',3.8)
  });
});
sprite('ledge','断桥 · 石台','balcony',-32,490,1664,425);
surface(-21,-16,1642,932);
both(()=>{
  pillar(6,-136,168,665,true);
  n(3,i=>{const x=i*46-8;spire(x,634+i*45,1.4,'#243243');rect(x-26,765+i*43,53,296,'#0a121b')});
  chain(-15,275,193,-18,78,1.78);
  chain(-53,677,325,998,100,2.3);
});
rect(-21,-16,1642,932,grad(g.createRadialGradient(800,386,319,800,460,926),['#03081700','#06071722','#060815ab']));
sprite('edges','石柱与悬链','balcony',-21,-16,1642,932);
surface(500,564,614,395);
n(114,()=>{const y=rn(640,950),x=rn(558,1054),r=rn(.42,2.38)*(y-517)/300;
  halo(x,y,r*9,'#ff6a18',.87);line('#ffbf69',r,x,y,x+rn(-3,3),y-r*rn(1,4))});
sprite('embers','余烬 · 深渊','balcony',500,564,614,395);
function clip(id,name,duration,strong){
  const t={}, amp=strong?1.7:1;
  function track(node,values,linear=false){
    t[node]=values.map((v,i)=>({time:+(duration*i/(values.length-1)).toFixed(4),x:0,y:0,rotation:0,easing:linear?'linear':'smooth',...v}));
  }
  const swing=(name,amt,cycles,p)=>track(name,Array.from({length:cycles*4+1},(_,i)=>({rotation:+(amp*amt*Math.sin(i*pi/2+p)).toFixed(4)})));
  track('nave',[{x:-4},{x:4},{x:-4}]);track('edges',[{x:8},{x:-8},{x:8}]);
  track('haze',[{x:-64,y:10,opacity:.76},{x:62,y:-6,opacity:.96},{x:-64,y:10,opacity:.76}]);
  track('fog',[{x:135,opacity:.98},{x:-100,opacity:.47},{x:135,opacity:.98}]);
  swing('lantern_l',5.2,2,-.7);swing('lantern_r',4,3,.58);
  track('motes',[{x:18,y:29,opacity:.65},{x:0,y:0,opacity:.93},{x:28,y:-26,opacity:.64},{x:9,y:11,opacity:.95},{x:18,y:29,opacity:.65}]);
  track('rays',(strong?[.2,.21,.98,.47,.89,.96,.4,.88,.2]:[.85,.44,.73,.31,.85]).map(opacity=>({opacity,sx:.74+.25*opacity,sy:1})));
  track('embers',[{x:15,y:-28,opacity:.95},{x:0,y:-66,opacity:.78},{x:7,y:-104,opacity:0},{x:0,y:48,opacity:0},{x:-8,y:10,opacity:.86},{x:15,y:-28,opacity:.95}],true);
  project.animations.push({id,name,duration,tracks:t,loop:true,events:[]})
}
clip('idle','静夜 · 风灯',8,false);clip('veil','暗涌 · 风起',5,true);
fs.writeFileSync(out+'project.json',JSON.stringify(project,null,2)+'\n');


// The spell art and idle cloth are drawn at atlas resolution. Edges have a
// transparent gutter so Godot and Canvas can both use bilinear filtering.
import {createCanvas,Path2D} from '@napi-rs/canvas';
import {writeFileSync} from 'node:fs';

const tau=Math.PI*2;
export function paint(file){
  const page=createCanvas(3072,3072),atlas=page.getContext('2d'),rects={};
  let seed=253,x=4,y=4,row=0,g;
  function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
  function stamp(id,w,h,paint){
    if(x+w+4>page.width){x=4;y+=row+8;row=0;}
    if(y+h+4>page.height)throw Error(`No room for ${id}`);
    const art=createCanvas(w,h);g=art.getContext('2d');g.translate(w/2,h/2);g.lineJoin='round';
    paint();atlas.drawImage(art,x,y);rects[id]={x,y,width:w,height:h};x+=w+8;row=Math.max(row,h);
  }
  function gradient(grad,stops){for(const [pos,color] of stops)grad.addColorStop(pos,color);return grad;}
  function fill(path,color,edge,weight=1){
    const p=typeof path==='string'?new Path2D(path):path;
    g.fillStyle=color;g.fill(p);if(edge){g.lineWidth=weight;g.strokeStyle=edge;g.stroke(p);}
  }
  function halo(r,color,power=1,core=.12){
    const f=g.createRadialGradient(0,0,0,0,0,r);
    for(const [t,a] of [[0,1],[core,.86],[.45,.32],[.77,.055],[1,0]])f.addColorStop(t,color+Math.round(a*power*255).toString(16).padStart(2,'0'));
    g.fillStyle=f;g.fillRect(-r,-r,r*2,r*2);
  }
  function ring(radius,color,width=1,from=0,to=tau){
    g.beginPath();g.arc(0,0,radius,from,to);g.lineWidth=width;g.strokeStyle=color;g.stroke();
  }
  function rays(count,draw){g.save();for(let i=0;i<count;i++){draw(i);g.rotate(tau/count);}g.restore();}
  function flower(r,core){
    g.save();g.scale(r/100,r/100);
    rays(5,()=>fill('M0 -5 Q-58 -50 -15 -96 L0 -80 L15 -96 Q58 -50 0 -5',core,'#fff3c6',2));
    rays(5,()=>fill('M0 -58 L4 -21 L0 0 L-4 -21Z','#ffedaf'));
    ring(12,'#fffde5',7);g.restore();
  }
  // Moon seal behind the dancer. The inner blossoms counter-rotate in the score.
  stamp('mandala',638,638,()=>{
    halo(316,'#1bdcf2',.4);g.shadowColor='#53efff';g.shadowBlur=8;
    for(const [r,w] of [[272,2],[265,4],[236,1],[224,2],[162,1],[98,1]])ring(r,'#acffff',w);
    rays(12,i=>{
      fill('M0 -109 Q-14 -149 -50 -187 Q-17 -217 0 -233 Q17 -217 50 -187 Q14 -149 0 -109','#139bb14a','#88ffff',2);
      fill('M0 -285 L7 -261 L0 -237 L-7 -261Z','#fff8bf');
      if(i%2===0){g.save();g.translate(0,-189);flower(25,'#42f6ffbb');g.restore();}
      else fill('M0 -235 L7 -186 L0 -169 L-7 -186Z','#ddffff');
    });
    g.shadowBlur=0;rays(96,i=>fill(`M-1 -243 L1 -243 L1 ${i%2?-252:-259} L-1 -256Z`,'#c3ffff'));
  });
  // Painted crescents contain several tapering filaments with different lengths.
  for(const [id,edge,mid,tip] of [['surf','#215dcc','#18dfff','#edffff'],['flare','#e52247','#ff8524','#fffcd0']]){
    stamp(id,700,650,()=>{
      function stroke(start,end,radius,width,color,phase){
        const path=new Path2D();
        for(const side of [1,-1])for(let n=0;n<=94;n++){
          const t=side>0?n/94:1-n/94,a=start+(end-start)*t;
          const r=radius+phase*Math.sin(t*6.28)+side*width*Math.pow(Math.sin(Math.PI*t),1.3)*(.12+t*.75);
          const X=Math.cos(a)*r-19,Y=Math.sin(a)*r;
          if(n===0&&side>0)path.moveTo(X,Y);else path.lineTo(X,Y);
        }
        path.closePath();fill(path,color);
      }
      g.shadowColor=mid;g.shadowBlur=27;
      stroke(-2.97,1.62,235,115,edge+'77',-18);
      stroke(-2.65,1.95,250,76,mid+'b5',-11);
      stroke(-2.52,1.71,266,29,tip,1);g.shadowBlur=4;
      stroke(-2.42,1,281,9,'#ffffff',0);
      for(let i=0;i<17;i++)stroke(-3+random()*2.6,random()*1.6,172+random()*123,1+random()*9,i%3?mid+'cd':tip,random()*12);
      g.shadowBlur=0;
      for(let i=0;i<52;i++){
        const a=random()*4-2.35,r=180+random()*123;g.save();g.translate(r*Math.cos(a)-19,r*Math.sin(a));g.rotate(a);
        const s=.3+random()*1.35;g.scale(s,s);fill('M-2 0 L1 -9 L2 2 L0 9Z',i%3?tip:mid);g.restore();
      }
    });
  }
  stamp('nova',704,704,()=>{
    halo(351,'#ff5728',.64);halo(192,'#ffc641',.96);g.shadowColor='#ff9334';g.shadowBlur=15;
    rays(27,i=>{
      g.save();g.rotate(random()*.15);const k=i%4===0?1:.2+random()*.6;g.scale(k,k);
      fill('M-3 28 L-11 -75 L-3 -140 L0 -321 L11 -88 L4 0Z',i%3?'#fff9ce':'#ffbd41','#ffb441',3);g.restore();
    });
    g.shadowBlur=0;halo(103,'#fff6bc',1,.34);halo(65,'#ffffff',1,.36);
  });
  stamp('shock',558,558,()=>{
    for(let i=0;i<37;i++){
      const a=random()*tau;g.shadowColor='#ff723e';g.shadowBlur=7;
      ring(177+random()*73,i%5?'#fff2a7':'#fffdf1',1+random()*3,a,a+random()*.72);
    }
    rays(8,()=>fill('M0 -186 L9 -226 L0 -271 L-9 -226Z','#fff2ab'));
  });
  stamp('seal',496,496,()=>{
    halo(248,'#ff4723',.54);g.shadowColor='#ff6632';g.shadowBlur=13;
    ring(207,'#ffe597',2);ring(191,'#ffe394',5);ring(123,'#ffeda4',1);
    rays(10,i=>{
      fill('M0 -242 L5 -201 L0 -160 L-5 -201Z','#ffffcf');
      g.save();g.translate(0,-142);g.rotate(Math.PI);flower(i%2?12:29,'#ffb531');g.restore();
    });
    flower(117,'#ff8b1d98');
  });
  stamp('meteor',860,288,()=>{
    const paint=(shape,colors)=>fill(shape,gradient(g.createLinearGradient(-410,0,370,0),colors.map((c,i)=>[i/(colors.length-1),c])));
    g.shadowColor='#ff6423';g.shadowBlur=22;
    paint('M-408 57 Q-349 9 -200 17 Q-262 33 -268 41 Q-132 28 21 -47 L-46 -41 Q170 -131 326 -54 L405 0 Q280 96 50 67 L138 56 Q-15 63 -136 50 Q-96 43 -64 31 Q-273 89 -408 57',['#d1254d00','#ff284766','#ff7835','#fff664']);
    paint('M-311 -76 Q-48 4 53 -20 L-48 -67 Q117 -27 182 -36 L129 -64 Q302 -50 395 0 Q292 49 119 25 L212 11 Q48 25 -32 13 L8 9 Q-112 1 -311 -76',['#ff522000','#ffc345','#fffde7']);
    for(let i=0;i<30;i++){
      const y=random()*212-106,L=random()*660-410;
      paint(`M${L} ${y} Q${L+25} ${y+2} 319 0 Q${L+54} ${y-4-random()*9} ${L} ${y}`,['#ffbf3c00','#ffd354','#ffffee']);
    }
  });
  stamp('haze',980,206,()=>{
    for(let i=0;i<76;i++){
      g.save();g.translate(random()*732-366,random()*98-49);g.scale(1,.18+random()*.2);
      halo(50+random()*68,'#7ce7fe',.065);g.restore();
    }
  });
  stamp('glint',780,164,()=>{
    for(let i=0;i<95;i++){
      const yy=random()*144-72,xx=(random()-.5)*630;g.fillStyle=i%4?'#a4eef970':'#fff3d2be';g.fillRect(xx,yy,random()*49+2,random()*2+.4);
    }
  });
  for(const [id,col] of [['sun','#ff731b'],['aqua','#26dbff'],['shade','#061120']])stamp(id,242,242,()=>halo(121,col,1,.17));
  stamp('star',200,200,()=>{
    halo(100,'#50dfff',.96);halo(56,'#8affff');
    rays(4,()=>fill('M-13 -13 Q-4 -16 0 -94 Q4 -16 13 -13 L0 27Z','#fffde4'));halo(24,'#ffffff');
  });
  stamp('leaf',72,80,()=>{
    const tint=gradient(g.createLinearGradient(-25,-26,18,26),[[0,'#ffbc52'],[.43,'#fa4132'],[1,'#8f1934']]);
    fill('M0 11 L-24 17 L-21 11 L-32 5 L-16 3 L-26 -11 L-17 -8 L-23 -23 L-4 -11 L-2 -35 L8 -12 L25 -24 L17 -7 L24 -10 L17 2 L32 5 L21 10 L26 14 L3 12 L8 34 L5 34Z',tint,'#811733');
    fill('M-2 -29 L2 10 L-25 -19 L1 6 L21 -20 L2 10 L24 6 L1 13Z','#ffae56');
  });
  stamp('veil',16,16,()=>{g.fillStyle='#06081e';g.fillRect(-8,-8,16,16);});

  // Travelling wave from the knot to each free tip. Each side has its own
  // phase and foreshortening, with a fold shadow when the fabric turns.
  for(let f=0;f<12;f++)stamp(`silk${f}`,268,186,()=>{
    g.translate(124,-23);
    for(const side of [1,0]){
      const points=[];
      for(let i=0;i<=60;i++){
        const t=i/60,phase=tau*(f/12-.94*t)+side*1.2,fold=Math.sin(phase*1.4+f/12*tau*(-.4));
        const center=6+side*13*t+19*t*t+Math.sqrt(t)*(30*Math.sin(phase)+8*Math.sin(2*phase));
        const width=(7+14*Math.sin(t*Math.PI))*(1-.32*fold)*Math.min(1,(1-t)*9);
        points.push([-(side?199:232)*t+7*t*Math.cos(phase),center,width]);
      }
      function edge(a,b,from,to,col,line){
        const p=new Path2D();
        for(let i=from;i<=to;i++){const [x,y,w]=points[i];p.lineTo(x,y+a*w);}
        for(let i=to;i>=from;i--){const [x,y,w]=points[i];p.lineTo(x,y+b*w);}
        p.closePath();fill(p,col,line,1.8);
      }
      edge(-1,1,0,60,side?'#921335':'#d3263a','#3e1830');
      for(let i=0;i<60;i++){
        const d=points[i+1][1]-points[i][1];
        if(d<-.4)edge(-.35,.95,i,i+1,'#700e2e99');
        if(d>.25)edge(-.98,-.59,i,i+1,'#ff7040b0');
      }
      edge(-.99,-.93,5,55,side?'#cf3040':'#ff9e6d');
    }
  });
  const cropped=createCanvas(page.width,y+row+4);cropped.getContext('2d').drawImage(page,0,0);
  writeFileSync(file,cropped.toBuffer('image/webp',96));
  return {width:cropped.width,height:cropped.height,rects};
}

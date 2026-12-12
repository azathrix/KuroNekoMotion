import {createCanvas,Path2D} from '@napi-rs/canvas';
import {writeFileSync} from 'node:fs';

// Static brushwork only. The screen-space trails come from the animated hands.
export function paint(path){
  const page=createCanvas(1536,1024),atlas=page.getContext('2d'),frames={};
  const tau=2*Math.PI;
  function cell(id,x,y,width,height,draw){
    const img=createCanvas(width,height),g=img.getContext('2d');
    g.translate(width/2,height/2);g.lineJoin='round';
    draw(g);atlas.drawImage(img,x,y);frames[id]={x,y,width,height};
  }
  function glow(g,r,color,alpha=1){
    const grad=g.createRadialGradient(0,0,0,0,0,r);
    for(const [t,v] of [[0,1],[.16,.82],[.38,.42],[.64,.12],[1,0]]){
      grad.addColorStop(t,color+Math.round(v*alpha*255).toString(16).padStart(2,'0'));
    }
    g.fillStyle=grad;g.fillRect(-r,-r,2*r,2*r);
  }
  function shape(g,d,color,edge,width=1){
    const p=new Path2D(d);g.fillStyle=color;g.fill(p);
    if(edge){g.strokeStyle=edge;g.lineWidth=width;g.stroke(p);}
  }
  function circle(g,r,color,width=1,start=0,end=tau){
    g.beginPath();g.arc(0,0,r,start,end);g.strokeStyle=color;g.lineWidth=width;g.stroke();
  }
  cell('seal',4,4,744,744,g=>{
    glow(g,370,'#2afff6',.34);g.shadowBlur=8;g.shadowColor='#06e4ff';
    for(const r of [130,212,266,298,302,324])circle(g,r,'#a8fff9',r===298?3:1.5);
    for(let i=0;i<8;i++){
      g.rotate(tau/8);
      shape(g,'M0 -109 Q-5 -159 -76 -194 Q-38 -214 0 -283 Q38 -214 76 -194 Q5 -159 0 -109Z','#19567839','#e3fffa',2);
      shape(g,'M0 -102 C8 -174 71 -167 0 -248 C-71 -167 -8 -174 0 -102Z','#42c8d644','#aaffff',2);
      shape(g,'M0 -337 L9 -302 L0 -272 L-9 -302Z M0 -217 L5 -191 L0 -154 L-5 -191Z','#fffac4');
      circle(g,280,'#ffeaa1',3,.105,.68);
      g.save();g.rotate(Math.PI/8);g.translate(0,-315);
      for(let j=0;j<5;j++){
        g.rotate(tau/5);
        shape(g,'M0 -1 Q-16 -12 -3 -24 L0 -18 L3 -24 Q16 -12 0 -1Z','#fffad9','#ffc267');
      }
      g.restore();
    }
    g.shadowBlur=0;
    for(let i=0;i<120;i++){
      g.rotate(tau/120);g.fillStyle='#bcfffa';g.fillRect(-1,-266,2,i%5?6:16);
    }
  });
  cell('gust',755,4,772,742,g=>{
    for(let i=0;i<6;i++){
      g.save();g.rotate([.2,1.6,3.4,4.6,5.1,6.1][i]);
      const k=[1,.93,.96,.81,.73,.61][i];g.scale(k,k);
      const paint=g.createLinearGradient(-270,-70,278,-80);
      for(const [x,c] of [[0,'#0a40ab00'],[.28,'#0087ee66'],[.68,'#17fff5ad'],[1,'#fffddb']])paint.addColorStop(x,c);
      g.shadowColor='#17ffff';g.shadowBlur=12;
      shape(g,'M-315 32 C-303 -263 -34 -361 136 -278 L78 -288 Q218 -255 310 -67 Q208 -207 134 -212 L163 -199 C-6 -305 -283 -165 -315 32',paint);
      shape(g,'M-274 -137 C-83 -415 250 -298 316 -37 C227 -273 -69 -405 -274 -137','#f4fff5e3');
      for(let j=0;j<5;j++)circle(g,267+j*16,j%2?'#d9ffffcb':'#80faff9a',j%3+1,3.6+j*.2,5.1+j*.22);
      g.restore();
    }
  });
  cell('shade',4,758,252,252,g=>glow(g,125,'#090a28'));
  cell('spark',263,758,252,252,g=>{
    glow(g,125,'#09edff');glow(g,69,'#54ffff');glow(g,24,'#ffffff');
    for(let i=0;i<4;i++){
      g.rotate(Math.PI/2);shape(g,'M-8 -8 L0 -109 L8 -8 L0 16Z','#fffde2');
    }
  });
  cell('sun',523,758,252,252,g=>glow(g,125,'#ff9930'));
  cell('leaf',784,758,98,60,g=>{
    shape(g,'M-45 13 Q-33 -19 8 -17 L3 -13 Q22 -13 45 -24 Q29 15 -45 13','#d82a26','#74203c',2);
    shape(g,'M-45 13 Q-28 -12 8 -17 L3 -13 Q12 -11 45 -24 Q16 -8 -45 13','#ffac47');
    shape(g,'M-46 19 Q-34 5 27 -12 Q-22 5 -46 19','#ffc781');
  });
  cell('veil',903,760,16,16,g=>{g.fillStyle='#080e30';g.fillRect(-8,-8,16,16);});
  writeFileSync(path,page.toBuffer('image/webp',97));
  return {width:page.width,height:page.height,frames};
}

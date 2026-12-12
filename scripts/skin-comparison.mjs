// Real rig render. Run from repo root with @napi-rs/canvas and ffmpeg installed.
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {samplePose,renderCharacter,collectBounds} from '../dist/engine.js';
const require=createRequire(import.meta.url);
let graphics;
try{graphics=require('@napi-rs/canvas')}catch{graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas')}
const p=JSON.parse(fs.readFileSync('dist/assets/layered/project.json'));
const rigid={...p,layers:p.layers.map(({skin,...l})=>l)};
const textures=Object.fromEntries(await Promise.all(Object.entries(p.textures).map(async([id,t])=>[id,await graphics.loadImage(t.src.startsWith('data:')?t.src:'dist/'+t.src)])));
const size=[1280,800], c=graphics.createCanvas(...size),g=c.getContext('2d');
const fps=30,output=process.argv[2]||'skin-comparison.mp4';
const enc=spawn('ffmpeg',['-v','error','-y','-f','rawvideo','-pix_fmt','rgba','-s',size.join('x'),'-r',''+fps,'-i','-','-pix_fmt','yuv420p','-c:v','libx264','-preset','fast','-crf','17','-movflags','+faststart',output],{stdio:['pipe','inherit','inherit']});
const complete=once(enc,'close');
function text(str,x,y,px,color){g.fillStyle=color;g.font=px+'px "Noto Sans CJK SC",sans-serif';g.textAlign='center';g.fillText(str,x,y);}
for(const [name,clip,len,appearance,trial] of [
  ['后发与头纱　/　关节试摆','idle',3.2,'normal','hair'],
  ['左右衣摆　/　关节试摆','idle',3.2,'normal','cloth'],
  ['受击　/　重度战损　·　0.5×','hit',1.56,'heavy'],
  ['技能　/　常态　·　0.75×','cast',2.4,'normal']
]){
  let frameCount=Math.round(len*fps),clipDuration=p.animations.find(a=>a.id===clip).duration,points=[];
  const poses=Array.from({length:frameCount},(_,i)=>{
    const t=i/frameCount,pose=samplePose(p,clip,t*clipDuration),phase=Math.sin(t*2*Math.PI);
    if(trial==='hair'){pose.hair_l.rotation+=19*phase;pose.hair_r.rotation+=15*phase;}
    if(trial==='cloth'){pose.skirt_l.rotation+=15*phase;pose.skirt_r.rotation-=15*phase;}
    for(const rig of [p,rigid]){const b=collectBounds(rig,pose);points.push({x:b.minX,y:b.minY},{x:b.maxX,y:b.maxY});}
    return pose;
  });
  const b=collectBounds(points),scale=trial==='hair'?.804:trial==='cloth'?.49:Math.min(592/b.width,677/b.height);
  const cx=trial?516:(b.minX+b.maxX)/2,cy=trial==='hair'?439:trial==='cloth'?700:(b.minY+b.maxY)/2;
  for(let i=0;i<frameCount;i++){
    g.fillStyle='#191b20';g.fillRect(0,0,...size);
    for(let k=0;k<2;k++){
      const x=k*640;
      g.save();g.beginPath();g.rect(x+10,59,620,688);g.clip();
      let grad=g.createRadialGradient(x+310,310,5,x+300,300,538);grad.addColorStop(0,'#423f47');grad.addColorStop(1,'#24252b');g.fillStyle=grad;g.fillRect(x,0,640,800);
      g.translate(x+320,403);g.scale(scale,scale);g.translate(-cx,-cy);
      renderCharacter(g,k?p:rigid,poses[i],null,{textureImages:textures,appearance});g.restore();
      text(k?'柔性蒙皮':'单骨骼绑定',x+320,39,23,k?'#ffc49b':'#ddd9d8');
    }
    text(name,640,782,20,'#d6cfc7');g.fillStyle='#e9ab88';g.fillRect(10,746,1260*(i+1)/frameCount,2);
    if(!enc.stdin.write(Buffer.from(g.getImageData(0,0,...size).data)))await once(enc.stdin,'drain');
  }
}
enc.stdin.end();if((await complete)[0])throw Error('ffmpeg encoding failed');


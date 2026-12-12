// Optional documentation renderer. Install @napi-rs/canvas and ffmpeg to run locally.
// This renders the actual project through engine.js; it does not generate artwork.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { samplePose, renderCharacter, collectBounds } from '../dist/engine.js';

const require=createRequire(import.meta.url);
let graphics;
try{graphics=require('@napi-rs/canvas');}
catch(error){
  if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;
  graphics=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'@napi-rs/canvas'));
}
const root=fileURLToPath(new URL('../',import.meta.url)),dist=path.join(root,'dist');
const output=path.resolve(process.argv[2]||path.join(dist,'previews'));
await fs.mkdir(output,{recursive:true});
const project=JSON.parse(await fs.readFile(path.join(dist,'assets/layered/project.json'),'utf8'));
const textures=Object.fromEntries(await Promise.all(Object.entries(project.textures).map(async([id,t])=>[
  id,await graphics.loadImage(t.src.startsWith('data:')?t.src:path.join(dist,t.src))
])));
function boundsFor(ids){
  const points=[];
  for(const id of ids){const clip=project.animations.find(a=>a.id===id);for(let i=0;i<=90;i++){
    const b=collectBounds(project,samplePose(project,id,clip.duration*i/90));
    points.push({x:b.minX,y:b.minY},{x:b.maxX,y:b.maxY});
  }}
  return collectBounds(points,null,30);
}
function background(ctx,w,h){
  const g=ctx.createRadialGradient(w*.48,h*.42,20,w*.48,h*.5,h*.85);g.addColorStop(0,'#33323b');g.addColorStop(1,'#1a1c21');ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
  ctx.fillStyle='#ffffff07';for(let y=28;y<h;y+=28)for(let x=28;x<w;x+=28)ctx.fillRect(x,y,1,1);
}
function drawPose(ctx,id,time,rect,bounds,appearance='normal'){
  const s=Math.min(rect.width/bounds.width,rect.height/bounds.height);
  ctx.save();ctx.beginPath();ctx.rect(rect.x,rect.y,rect.width,rect.height);ctx.clip();
  ctx.translate(rect.x+rect.width/2-(bounds.minX+bounds.maxX)*s/2,rect.y+rect.height/2-(bounds.minY+bounds.maxY)*s/2);ctx.scale(s,s);
  const gy=project.rig?.groundY??project.canvas.height*.94;
  ctx.save();ctx.translate(project.canvas.width*.5,gy+5);ctx.scale(1,.10);
  const shadow=ctx.createRadialGradient(0,0,10,0,0,project.canvas.width*.28);shadow.addColorStop(0,'#00000077');shadow.addColorStop(1,'#0000');ctx.fillStyle=shadow;ctx.fillRect(-500,-500,1000,1000);ctx.restore();
  renderCharacter(ctx,project,samplePose(project,id,time),null,{textureImages:textures,appearance});ctx.restore();
}

const heavy=project.animations.find(a=>a.id==='heavy_attack'),heavyBounds=boundsFor(['heavy_attack']);
const phases=[{name:'起式',time:0},
  heavy.phases.find(p=>/举剑/.test(p.name))||heavy.phases[1],
  heavy.phases.find(p=>/命中/.test(p.name))||heavy.phases[2],
  heavy.phases.find(p=>/随势/.test(p.name))||heavy.phases.at(-2)];
const sheet=graphics.createCanvas(1280,1460),g=sheet.getContext('2d');background(g,sheet.width,sheet.height);
for(let i=0;i<phases.length;i++){
  const x=i%2*640,y=Math.floor(i/2)*730;
  g.fillStyle='#efc7aa';g.font='22px "Noto Sans CJK SC", sans-serif';g.fillText(`${String(i+1).padStart(2,'0')}  ${phases[i].name}`,x+28,y+42);
  g.fillStyle='#93969e';g.font='14px "Noto Sans CJK SC", sans-serif';g.fillText(`${phases[i].time.toFixed(2)} s`,x+28,y+68);
  drawPose(g,'heavy_attack',phases[i].time,{x:x+18,y:y+80,width:604,height:630},heavyBounds);
}
await fs.writeFile(path.join(output,'heavy_attack_phases.png'),sheet.toBuffer('image/png'));

const sequence=[{id:'heavy_attack',appearance:'normal',label:'重击 · 常态'},
  {id:'attack_combo',appearance:'normal',label:'三连击 · 常态'},
  {id:'hit',appearance:'heavy',label:'受击 · 重度战损'},
  {id:'injured_idle',appearance:'heavy',label:'战损待机'}];
const bounds=boundsFor(sequence.map(s=>s.id)),frames=await fs.mkdtemp(path.join(os.tmpdir(),'atelier-motion-preview-'));
const frame=graphics.createCanvas(1120,900),ctx=frame.getContext('2d'),fps=30;let index=0;
try{
  for(const item of sequence){
    const clip=project.animations.find(a=>a.id===item.id),total=clip.duration+.5;
    for(let i=0;i<Math.ceil(total*fps);i++){
      const time=Math.min(clip.duration,i/fps),active=(clip.phases||[]).filter(p=>p.time<=time).at(-1);
      background(ctx,frame.width,frame.height);
      ctx.fillStyle='#e5b697';ctx.font='20px "Noto Sans CJK SC", sans-serif';ctx.fillText('ATELIER MOTION',30,38);
      ctx.fillStyle='#ddd8cf';ctx.font='18px "Noto Sans CJK SC", sans-serif';ctx.fillText(item.label,30,68);
      ctx.textAlign='right';ctx.fillStyle='#a5a8ac';ctx.font='14px "Noto Sans CJK SC", sans-serif';ctx.fillText(active?.name||'',frame.width-30,42);ctx.textAlign='left';
      drawPose(ctx,item.id,time,{x:24,y:86,width:1072,height:755},bounds,item.appearance);
      ctx.fillStyle='#4b4541';ctx.fillRect(30,858,1060,2);ctx.fillStyle='#ddb28d';ctx.fillRect(30,858,1060*Math.min(1,time/clip.duration),2);
      ctx.fillStyle='#8f9299';ctx.font='12px "Noto Sans CJK SC", sans-serif';ctx.fillText('实际工程渲染  ·  可编辑关键帧  ·  Godot 播放数据',30,883);
      await fs.writeFile(path.join(frames,String(index++).padStart(5,'0')+'.png'),frame.toBuffer('image/png'));
    }
  }
  const filename=path.join(output,'motion_r3_preview.mp4');
  const encoded=spawnSync('ffmpeg',['-y','-loglevel','error','-framerate',String(fps),'-i',path.join(frames,'%05d.png'),'-c:v','libx264','-pix_fmt','yuv420p','-crf','19','-movflags','+faststart',filename],{encoding:'utf8'});
  if(encoded.status!==0)throw new Error(encoded.stderr||'ffmpeg failed');
  console.log(JSON.stringify({projectRevision:project.editorRevision,layers:project.layers.length,bones:project.bones.length,frames:index,fps,video:filename,phases:path.join(output,'heavy_attack_phases.png')}));
}finally{await fs.rm(frames,{recursive:true,force:true});}

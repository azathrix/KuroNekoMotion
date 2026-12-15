// Render directly through the editor sampler at 60 Hz. No Godot display is opened.
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {samplePose,renderCharacter,sampleEffects} from '../dist/engine.js';
import {fxStageScenario} from '../dist/fx-stage.js';

const out=process.argv[2]||'release/0.81.23-特效验收';
mkdirSync(out,{recursive:true});
const width=1920,height=1080,canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
const bank={};
for(const shape of ['sweep','heavy'])for(const palette of ['gold','azure']){
  const id=shape+'-'+palette;
  const scene=JSON.parse(readFileSync('dist/assets/fx81/'+id+'.json'));
  const textureImages=Object.fromEntries(await Promise.all(Object.entries(scene.textures).map(async([k,v])=>[k,await loadImage(v.src)])));
  bank[id]={scene,textureImages};
}
function text(str,x,y,size,color='#f6f3ed',bold=false){
  ctx.fillStyle=color;
  ctx.font=(bold?'bold ':'')+size+'px "Microsoft YaHei", "Segoe UI", sans-serif';
  ctx.fillText(str,x,y);
}
function rect(x,y,w,h,color){
  ctx.fillStyle=color;ctx.fillRect(x,y,w,h);
}
const amber='#f2ae68',dim='#9fa9bb';
function drawFx(asset,action,t,x,y,scale,solo=false,mirror=false,seed){
  const {scene,textureImages}=asset,clip=scene.animations.find(a=>a.id===action);
  if(t<0||t>=clip.duration)return;
  ctx.save();
  ctx.translate(x,y);ctx.scale(mirror?-scale:scale,scale);ctx.translate(-640,-360);
  const result=renderCharacter(ctx,scene,samplePose(scene,clip,t),null,{
    animationId:action,time:t,textureImages,fxSolo:solo?new Set([scene.layers[0].bone]):null,
    fxFrame:seed===undefined?undefined:sampleEffects(scene,clip,t,{effectSeed:seed})
  });
  if(result.missingTextures.length)throw Error('Missing FX texture');
  ctx.restore();
}
const display={combo8:'八连击',interrupt:'第三击中止',counter:'格挡后反击',clash:'拼刀'};
function frame(phase,f,frames,solo=false){
  const unit=phase===0,rel=f-36;
  rect(0,0,width,height,'#0d1018');
  rect(50,38,6,39,amber);
  text('KuroNeko Motion',74,69,32,'#ede8df',true);
  text('0.81.23    /    2D FX',389,67,22,dim);
  text(unit?(solo?'主体独显':'接触帧对齐'):phase===1?'连续触发与中止':'攻防事件',825,69,30,'#ede8df',true);
  text(unit?(rel===0?'接触当帧':(rel>0?'+':'')+rel+' F'):(f/60).toFixed(3)+' s',1660,69,28,amber,true);
  for(let row=0;row<2;row++)for(let col=0;col<2;col++){
    const x=48+col*921,y=108+row*444;
    const palette=col?'azure':'gold',tone=col?'#80d3ff':'#ffd489';
    const kind=phase===1?(row?'interrupt':'combo8'):(row?'clash':'counter');
    const shape=unit&&row?'heavy':'sweep',asset=bank[shape+'-'+palette];
    ctx.save();ctx.translate(x,y);
    rect(0,0,903,428,'#171d2a');
    ctx.beginPath();ctx.rect(0,0,903,428);ctx.clip();
    text(unit?(row?'沉月   /   独立重劈':'流光   /   普通横扫'):display[kind],32,48,25,'#eceff3',true);
    rect(34,71,25,3,tone);
    text(col?'霜华 · 蓝白':'日冕 · 金白',71,79,20,tone);
    if(unit){
      const t=asset.scene.animations[0].events[0].time+rel/60;
      drawFx(asset,shape,t,row?615:698,row?347:295,row?.91:1.07,solo);
    }else{
      const cues=fxStageScenario(kind).filter(c=>!c.clear);
      const t=f/60;
      for(const [i,cue] of cues.entries()){
        const attack=cue.kind==='strike'?['sweep','diagonal','reverse'][i%3]:cue.kind==='counter'?'sweep':cue.kind;
        const lead=asset.scene.animations.find(a=>a.id===attack).events[0].time;
        const local=t-cue.time+lead;
        if(local>=cue.span+lead)continue;
        drawFx(asset,attack,local,365+cue.x,274+cue.y,.64,false,cue.mirror,51);
      }
      text(cues.filter(c=>c.time<=t+1e-9).length+' / '+cues.length,784,50,24,tone,true);
    }
    ctx.restore();
  }
  rect(49,1018,1822,4,'#2b3241');rect(49,1018,1822*(f+1)/frames,4,amber);
  text('编辑器采样   /   60 fps',49,1058,20,dim);
  text('0'+(phase+1)+'     /     03',1736,1058,20,dim);
}
function still(name){writeFileSync(out+'/'+name+'.png',canvas.toBuffer('image/png'));}
for(const f of [-1,0,2,8]){frame(0,36+f,66);still(f===0?'接触当帧':f<0?'接触前1帧':'接触后'+f+'帧');}
frame(0,36,66,true);still('主体独显');
frame(1,10.2,120);still('第二击起手');
frame(1,43,120);still('第四击与中止');
if(!process.argv.includes('--stills')){
  const encoder=spawn('ffmpeg',['-loglevel','error','-y','-f','rawvideo','-pixel_format','rgba','-video_size','1920x1080',
    '-framerate','60','-i','pipe:0','-c:v','libx264','-preset','fast','-crf','15','-pix_fmt','yuv420p','-movflags','+faststart',out+'/原速.mp4'],
    {windowsHide:true,stdio:['pipe','ignore','inherit']});
  const done=once(encoder,'close');
  for(const [phase,frames] of [66,120,66].entries())for(let f=0;f<frames;f++){
    frame(phase,f,frames);
    const bytes=ctx.getImageData(0,0,width,height).data;
    if(!encoder.stdin.write(Buffer.from(bytes.buffer)))await once(encoder.stdin,'drain');
  }
  encoder.stdin.end();
  if((await done)[0])throw Error('video encoding failed');
}

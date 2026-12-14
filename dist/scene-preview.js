import {collectBounds,renderCharacter} from './engine.js';
import {sampleEditorPose} from './node-transform.js';

export function coverFrame(scene,choice){
  const clip=scene.animations.find(a=>a.id===choice?.clip)||scene.animations[0];
  if(!clip)throw Error('场景没有可预览的动作。');
  const time=choice?.clip===clip.id&&Number.isFinite(choice.time)?Math.max(0,Math.min(clip.duration,choice.time)):0;
  return {clip,time};
}
function paint(canvas,scene,resources,clip,time,bounds){
  const pose=sampleEditorPose(scene,clip,time),ctx=canvas.getContext('2d');
  const b=bounds||collectBounds(scene,pose),k=.9*Math.min(canvas.width/Math.max(1,b.width),canvas.height/Math.max(1,b.height));
  ctx.resetTransform();ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.translate(canvas.width/2,canvas.height/2);ctx.scale(k,k);ctx.translate(-b.x-b.width/2,-b.y-b.height/2);
  renderCharacter(ctx,scene,pose,resources.image,{textureImages:resources.textures,appearanceImages:resources.appearances,animationId:clip.id,time});
  return b;
}
export async function sceneCover(scene,choice,prepare){
  const {clip,time}=coverFrame(scene,choice),canvas=document.createElement('canvas');canvas.width=canvas.height=112;
  paint(canvas,scene,await prepare(scene),clip,time);return canvas.toDataURL();
}
export function previewScene({scene,resources,choice,modal,save,close}){
  let {clip,time}=coverFrame(scene,choice),start=null,frame,bounds;
  modal('预览已保存场景 · '+scene.name,`<canvas id="puPreview" width="840" height="440" style="width:100%;background:#19191b"></canvas>
    <div class="pu-preview-controls"><select class="input" aria-label="预览动作"></select><button class="btn secondary">播放</button><output></output></div>
    <input style="width:100%" type="range" min="0" step="any" aria-label="封面时间">`,
    '<button class="btn primary" id="puCover">设为封面</button>');
  const canvas=document.getElementById('puPreview'),box=canvas.parentNode,select=box.querySelector('select'),range=box.querySelector('input'),play=box.querySelector('button');
  for(const a of scene.animations)select.add(new Option(a.name,a.id,false,a===clip));
  function draw(){
    range.max=clip.duration;range.value=time;box.querySelector('output').textContent=time.toFixed(3)+' s';
    bounds=paint(canvas,scene,resources,clip,time,bounds);
  }
  function stop(){cancelAnimationFrame(frame);start=null;play.textContent='播放';}
  function tick(now){if(!canvas.isConnected)return;time=((now-start)/1000)%clip.duration;draw();frame=requestAnimationFrame(tick);}
  play.onclick=()=>{if(start!==null)return stop();start=performance.now()-time*1000;play.textContent='暂停';frame=requestAnimationFrame(tick);};
  select.onchange=()=>{stop();clip=scene.animations[select.selectedIndex];time=0;bounds=null;draw();};
  range.oninput=()=>{stop();time=range.valueAsNumber;draw();};
  document.getElementById('puCover').onclick=async()=>{stop();if(await save({clip:clip.id,time})&&canvas.isConnected)close();};
  draw();play.focus();return stop;
}

import {applyLayerSwapsToProject} from './animation-blend.js';
import {samplePose,getBoneWorld,renderCharacter} from './engine.js';
import {resolveImageLayer} from './image-tracks.js';
import {layerDepth} from './mesh-motion.js';
import {hiddenNodeIds} from './scene-guards.js';

export function sampleTimes(clip,start=0,end=clip.duration){
  const times=new Set([start,end]);
  function visit(o){
    if(!o||typeof o!=='object')return;
    for(const [name,v] of Object.entries(o)){
      if(['time','start','end'].includes(name)&&Number.isFinite(v)&&v>=start&&v<=end)times.add(v);
      else if(name!=='values'&&v&&typeof v==='object')visit(v);
    }
  }
  visit(clip);
  const sorted=[...times].sort((a,b)=>a-b);
  for(let i=1;i<sorted.length;i++){
    const l=sorted[i-1],r=sorted[i],epsilon=Math.min((r-l)/4,1e-6);
    times.add((l+r)/2);times.add(l+epsilon);times.add(r-epsilon);
  }
  return [...times].sort((a,b)=>a-b);
}

export function alignedTime(left,right,time,mode,eventA,eventB){
  const t=mode==='progress'?time/left.duration*right.duration:mode==='event'?time-eventA+eventB:time;
  if(!Number.isFinite(t))throw Error('请在两个动作中各选一个事件。');
  return Math.max(0,Math.min(right.duration,t));
}

export function comparisonFrame(scene,clip,time,boneId){
  const doc=applyLayerSwapsToProject(scene,clip.appearance,clip.layerSwaps);
  const pose=samplePose(doc,clip,time),hidden=hiddenNodeIds(doc);
  const joint=doc.bones.some(b=>b.id===boneId)?getBoneWorld(doc,pose,boneId):null;
  const order=doc.layers.filter(l=>resolveImageLayer(doc,l,pose,doc.appearance).visible!==false&&!hidden.has(l.bone)).map(l=>({id:l.id,z:layerDepth(l,pose,doc.appearance)}))
    .filter(l=>l.z!==null).sort((a,b)=>a.z-b.z).map(l=>l.id);
  return {doc,pose,joint,order};
}

export function openComparison({workspace,current,clip,time,fps,bone,modal,esc,prepareImages,toast}){
  const choices=[];
  function include(scene,tag){
    for(const action of scene.animations)choices.push({scene,action,label:tag+' · '+scene.name+' / '+action.name});
  }
  for(const id of workspace.openTabIds){
    const item=workspace.documents[id];
    include(id===workspace.activeDocumentId?current:item.scene,'标签 '+(workspace.openTabIds.indexOf(id)+1));
    if(item.dirty&&workspace.assets[item.assetId])include(workspace.assets[item.assetId].scene,'已保存');
  }
  const opts=choices.map((c,i)=>`<option value="${i}">${esc(c.label)}</option>`).join('');
  const joints=new Map(choices.flatMap(c=>c.scene.bones.filter(b=>b.kind!=='node').map(b=>[b.id,b.name])));
  modal('动作对照',`<div id="motionCompare" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">
    ${['a','b'].map(side=>`<section style="min-width:0"><select class="input" data-side="${side}" aria-label="动作 ${side}">${opts}</select>
      <select class="input" data-event="${side}" aria-label="对齐事件 ${side}"></select>
      <canvas width="512" height="320" style="width:100%;background:#202225"></canvas>
      <div data-info style="overflow-wrap:anywhere;max-height:115px;overflow:auto"></div></section>`).join('')}</div>
    <label>对齐方式 <select id="syncMode"><option value="seconds">秒数</option><option value="progress">相对进度</option><option value="event">事件</option></select></label>
    <select id="syncBone" aria-label="关节">${[...joints].map(([id,name])=>`<option value="${esc(id)}">${esc(name)} · ${esc(id)}</option>`).join('')}</select>
    <input id="syncTime" type="range" style="width:100%" step="any" min="0">
    <button id="syncBack">上一帧</button><select id="syncFPS">${[12,15,24,25,30,48,60].map(n=>`<option value="${n}">${n} fps</option>`).join('')}</select>
    <button id="syncNext">下一帧</button> <span id="syncDelta"></span>`);
  const $=id=>document.getElementById(id),host=$('motionCompare'),timeline=$('syncTime'),mode=$('syncMode');
  host.closest('.modal').style.width='min(1000px,95vw)';
  const sides=[...host.querySelectorAll('section')].map(s=>({pick:s.querySelector('[data-side]'),event:s.querySelector('[data-event]'),canvas:s.querySelector('canvas'),info:s.querySelector('[data-info]')}));
  const first=Math.max(0,choices.findIndex(c=>c.action===clip));
  sides[0].pick.value=first;sides[1].pick.value=(first+1)%choices.length;
  $('syncFPS').value=fps;$('syncBone').value=bone;
  const images=new Map();let generation=0;
  async function paint(){
    const gen=++generation,items=sides.map(s=>choices[+s.pick.value]);
    try{
      const t=+timeline.value,u=alignedTime(items[0].action,items[1].action,t,mode.value,...sides.map(s=>s.event.value===''?NaN:+s.event.value));
      $('syncDelta').textContent='时间差 '+(u-t).toFixed(5)+' s';
      for(const [i,{action,scene}] of items.entries()){
        if(!images.has(scene))images.set(scene,prepareImages(scene));
        const resources=await images.get(scene);if(gen!==generation||!host.isConnected)return;
        const at=i?u:t,{doc,pose,joint,order}=comparisonFrame(scene,action,at,$('syncBone').value);
        const {canvas,info}=sides[i],c=canvas.getContext('2d'),scale=Math.min(canvas.width/doc.canvas.width,canvas.height/doc.canvas.height);
        c.resetTransform();c.clearRect(0,0,canvas.width,canvas.height);
        c.setTransform(scale,0,0,scale,(canvas.width-doc.canvas.width*scale)/2,(canvas.height-doc.canvas.height*scale)/2);
        renderCharacter(c,doc,pose,resources.image,{textureImages:resources.textures,appearanceImages:resources.appearances,animationId:action.id,time:at});
        info.textContent=at.toFixed(5)+' s · '+(joint?'X '+joint.x.toFixed(2)+'  Y '+joint.y.toFixed(2):'无对应关节')+' · 层序 '+order.join(' → ');
      }
    }catch(e){if(host.isConnected&&gen===generation)$('syncDelta').textContent=e.message;}
  }
  function reset(){
    for(const s of sides){
      const item=choices[+s.pick.value];
      s.event.innerHTML=(item.action.events||[]).map(e=>`<option value="${e.time}">${esc(e.name)} · ${+e.time.toFixed(5)} s</option>`).join('');
      s.event.hidden=mode.value!=='event';
      s.pick.onchange=reset;s.event.onchange=paint;
    }
    timeline.max=choices[+sides[0].pick.value].action.duration;
    paint();
  }
  for(const [button,dir] of [['syncBack',-1],['syncNext',1]])$(button).onclick=()=>{timeline.value=+timeline.value+dir/+$('syncFPS').value;paint();};
  mode.onchange=reset;timeline.oninput=paint;$('syncBone').onchange=paint;
  timeline.max=clip.duration;timeline.value=time;reset();
}

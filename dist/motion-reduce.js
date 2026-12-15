import {createTrackSampler,poseFields} from './engine.js';
import {sampleTimes} from './motion-compare.js';

// Compare local channel values in their native units, before IK and linked playback.
function sampler(clip,id,keys){
  return createTrackSampler({},{loop:clip.loop,duration:clip.duration,meshMotion:!!clip.meshMotion,tracks:{[id]:keys}},id);
}
function measure(a,b,time,peak){
  for(const field of poseFields){
    const d=Math.abs((a[field]??1)-(b[field]??1));
    if(d>peak.error)Object.assign(peak,{error:d,field,time});
  }
}
function simplify(keys,id,clip,start,end,limit){
  const keep=new Set([0,keys.length-1]);
  keys.forEach((k,i)=>{
    if(k.time<=start||k.time>=end)keep.add(i);
    if(k.easing&&k.easing!=='linear'){keep.add(i);if(i+1<keys.length)keep.add(i+1);}
  });
  const bounds=[...keep].sort((a,b)=>a-b),pending=bounds.slice(1).map((b,i)=>[bounds[i],b]);
  const before=sampler(clip,id,keys);
  while(pending.length){
    const [l,r]=pending.pop();
    if(r<=l+1)continue;
    const straight=sampler(clip,id,[keys[l],keys[r]]),peak={error:limit};
    let split;
    for(let i=l+1;i<r;i++){
      const t=keys[i].time,old=peak.error;
      measure(before(t),straight(t),t,peak);
      if(peak.error>old)split=i;
    }
    if(split){keep.add(split);pending.push([l,split],[split,r]);}
  }
  return keys.filter((_,i)=>keep.has(i));
}

export function reduceMotion(clip,{start=0,end=clip.duration,boneIds=[]},limit){
  if(!Number.isFinite(limit)||limit<0||!(end>start&&start>=0&&end<=clip.duration))throw Error('请检查时间范围与容差。');
  const result=structuredClone(clip),peak={error:0},times=sampleTimes(clip);
  let removed=0;
  for(const [id,keys] of Object.entries(result.tracks)){
    if(boneIds.length&&!boneIds.includes(id))continue;
    // Preserve independently keyed channels and authored per-channel easing.
    if(keys.length<3||keys.some((k,i)=>k.channels||k.fieldEasing||i&&keys[i-1].time>=k.time))continue;
    const next=simplify(keys,id,clip,start,end,limit);
    if(next.length===keys.length)continue;
    const before=sampler(clip,id,keys),after=sampler(clip,id,next),local={error:0,id};
    for(const t of times){
      measure(before(t),after(t),t,local);
      if(local.error>limit)break;
    }
    if(local.error>limit)continue;
    if(local.error>peak.error)Object.assign(peak,local);
    result.tracks[id]=next;removed+=keys.length-next.length;
  }
  return {result,removed,peak};
}

export function openReduction({clip,range,modal,esc,save}){
  modal('精简变换键',`<p>${range.start} – ${range.end} 秒 · ${range.boneIds.length||'全部'} 条节点轨道</p>
    <label>局部通道容差（像素、度、比例）<input type="number" id="reduceLimit" value="0.01" min="0" step="any"></label>
    <p>只精简整组变换键，保留独立通道键、跳变、换图、变形和事件。</p>
    <label>新动作名称 <input id="reduceName" maxlength="40" value="${esc(clip.name+' · 精简')}"></label>
    <p id="reduceStats"></p>`, '<button class="btn" id="reducePreview">预览</button><button class="btn primary" disabled id="reduceSave">生成新动作</button>');
  const $=id=>document.getElementById(id);
  $('reduceLimit').oninput=()=>{$('reduceSave').disabled=true;$('reduceStats').textContent='请重新预览';};
  $('reducePreview').onclick=()=>{
    $('reduceSave').disabled=true;
    try{
      const {result,removed,peak}=reduceMotion(clip,range,$('reduceLimit').valueAsNumber);
      $('reduceStats').textContent='移除 '+removed+' 键 · 采样最大偏差 '+peak.error+(peak.id?' · '+peak.id+' / '+peak.field+' @ '+peak.time+' s':'');
      $('reduceSave').disabled=!removed;
      $('reduceSave').onclick=()=>save({...result,name:$('reduceName').value.trim()||clip.name+' · 精简',id:'clip_'+Date.now()});
    }catch(e){$('reduceStats').textContent=e.message;}
  };
}

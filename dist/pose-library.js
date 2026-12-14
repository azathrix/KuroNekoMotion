import {isSpatialNode} from './scene-guards.js';
import {assertCanTransformNodes} from './scene-authoring.js';
import {automaticBones} from './timing.js';
import {subtree} from './asset-model.js';
import {renderCharacter,collectBounds} from './engine.js';
import {sampleEditorPose} from './node-transform.js';

const labels={x:'平移 X',y:'平移 Y',rotation:'旋转',sx:'缩放 X',sy:'缩放 Y',opacity:'透明度'};
const channels=Object.keys(labels);
const rest=b=>JSON.stringify([b.kind,b.parent,b.x,b.y,b.tipX,b.tipY,b.setupTransform,b.editorPlacement]);
const opposite={l:'r',r:'l',L:'R',R:'L',left:'right',right:'left',Left:'Right',Right:'Left',左:'右',右:'左'};
function counterpart(id){return id.replace(/左|右|(?:^|[._-])(left|right|Left|Right|l|r|L|R)(?=$|[._-])/, (word,side)=>side?word.slice(0,-side.length)+opposite[side]:opposite[word]);}

export function capturePose(scene,ids,pose,name,branch=true){
  const selected=new Set(ids.flatMap(id=>branch?[...subtree(scene,id)]:[id]));
  const rig=scene.bones.filter(n=>isSpatialNode(n)&&!n.instanceOwner);
  const entries=rig.filter(n=>selected.has(n.id)).map(n=>({id:n.id,values:Object.fromEntries(channels.map(k=>[k,pose[n.id]?.[k]??(['x','y','rotation'].includes(k)?0:1)]))}));
  if(!entries.length)throw Error('请选择包含可编辑二维节点的分支。');
  if(!name.trim())throw Error('请填写姿势名。');
  return {name:name.trim(),entries,bind:Object.fromEntries(rig.map(n=>[n.id,rest(n)]))};
}

export function poseEdits(scene,clip,time,entry,{mirror=false,pairs={},fields=channels}={}){
  const used=new Set(),automated=automaticBones(scene,clip),errors=[],byId=new Map(scene.bones.map(n=>[n.id,n]));
  if(!fields.length||fields.some(key=>!channels.includes(key)))throw Error('请选择有效的变换通道。');
  const edits=entry.entries.map(({id,values})=>{
    const target=mirror?(pairs[id]||counterpart(id)):id,node=byId.get(target);
    if(!node||!isSpatialNode(node))errors.push(id+' → 缺少 '+target);
    else if(used.has(target))errors.push('重复目标 '+target);
    else if(automated.has(target))errors.push('自动接地控制 '+target);
    else if(node.kind!==byId.get(id)?.kind||rest(node)!==entry.bind[target]||rest(byId.get(id))!==entry.bind[id])errors.push('绑定不兼容 '+target);
    used.add(target);
    const key=Object.fromEntries(fields.map(k=>[k,mirror&&(k==='x'||k==='rotation')?-values[k]:values[k]]));
    if(!Object.values(key).every(Number.isFinite))throw Error('姿势数值损坏 · '+id);
    const old=clip.tracks[target]?.find(k=>k.time===time);
    if(old)key.easing=old.easing??'linear';
    return {type:'set_key',animationId:clip.id,boneId:target,time,key};
  });
  if(errors.length)throw Error(errors.join('，'));
  assertCanTransformNodes(scene,[...used]);return edits;
}

export function openPoseLibrary({scene,clip,time,ids,pose,records,save,apply,modal,close,resources,toast}){
  modal('姿势库 · '+clip.name+' · '+time.toFixed(3)+' s',`<div class="pu-preview-controls"><input class="input" id="poseName" maxlength="50" aria-label="姿势名"><label><input type="checkbox" id="poseBranch" checked>含子节点</label><button class="btn secondary" id="poseSave">保存</button></div>
    <div class="pu-preview-controls"><select class="input" id="poseList" aria-label="已存姿势"></select><label><input id="poseMirror" type="checkbox">左右镜像</label><button class="btn ghost" id="poseRemove">移除</button></div>
    <div id="poseFields" style="display:flex;gap:10px;flex-wrap:wrap">${channels.map(k=>`<label><input type="checkbox" value="${k}" checked>${labels[k]}</label>`).join('')}</div>
    <details><summary>镜像配对</summary><div id="posePairs" style="max-height:120px;overflow:auto"></div></details>
    <canvas id="poseProof" width="720" height="310" style="width:100%;background:#19191b;margin-top:10px"></canvas><p class="help-text" id="poseStatus" role="status"></p>`,
    '<button class="btn primary" id="poseApply">写入当前帧</button>');
  const $=id=>document.getElementById('pose'+id),list=$('List'),canvas=$('Proof'),ctx=canvas.getContext('2d');
  $('Name').value=clip.name+' '+time.toFixed(2)+' s';
  const before=sampleEditorPose(scene,clip,time);
  let edits=[];
  function redraw(){
    $('Apply').disabled=true;ctx.resetTransform();ctx.clearRect(0,0,canvas.width,canvas.height);
    try{
      const entry=records[list.selectedIndex];if(!entry)throw Error('保存选中姿势后，可在其他动作中预览和写入。');
      const pairs=Object.fromEntries([...$('Pairs').querySelectorAll('input')].map((s,i)=>[entry.entries[i].id,s.value.trim()]));
      const fields=[...$('Fields').querySelectorAll(':checked')].map(e=>e.value);
      edits=poseEdits(scene,clip,time,entry,{mirror:$('Mirror').checked,pairs,fields});
      const after={...before};for(const e of edits)after[e.boneId]={...before[e.boneId],...e.key};
      const bounds=[before,after].map(p=>collectBounds(scene,p));
      const x=Math.min(...bounds.map(b=>b.x)),y=Math.min(...bounds.map(b=>b.y));
      const w=Math.max(...bounds.map(b=>b.maxX))-x,h=Math.max(...bounds.map(b=>b.maxY))-y,k=Math.min(338/Math.max(1,w),295/Math.max(1,h));
      for(const [i,p] of [before,after].entries()){
        ctx.save();ctx.translate(i*360+180,155);ctx.scale(k,k);ctx.translate(-x-w/2,-y-h/2);
        renderCharacter(ctx,scene,p,resources.image,{...resources,animationId:clip.id,time,effects:false});ctx.restore();
      }
      $('Status').textContent=`左侧当前，右侧应用后 · ${edits.length} 个节点 · ${fields.length} 个通道 · 保留图片键`;
      $('Apply').disabled=false;
    }catch(error){$('Status').textContent=error.message;}
  }
  function select(){
    $('Pairs').replaceChildren();const entry=records[list.selectedIndex];$('Remove').disabled=!entry;
    const targets=document.createElement('datalist');targets.id='poseTargets';$('Pairs').append(targets);
    for(const n of scene.bones)if(isSpatialNode(n)&&!n.instanceOwner)targets.append(new Option(n.name,n.id));
    for(const item of entry?.entries||[]){
      const row=document.createElement('label'),s=document.createElement('input');row.className='sc-reset';s.className='input';
      s.setAttribute('list',targets.id);s.placeholder='自动 · '+counterpart(item.id);
      row.append(item.id,s);$('Pairs').append(row);
    }
    redraw();
  }
  function render(){list.replaceChildren(...records.map((r,i)=>new Option(r.name,String(i))));list.selectedIndex=records.length-1;select();}
  async function store(next){if(await save(next)&&canvas.isConnected){records=next;render();}}
  $('Save').onclick=()=>{try{void store([...records,capturePose(scene,ids,pose,$('Name').value,$('Branch').checked)]);}catch(error){toast(error.message,true);}};
  $('Remove').onclick=()=>store(records.filter((_,i)=>i!==list.selectedIndex));
  $('Apply').onclick=()=>{if(apply(edits))close();};
  list.onchange=select;$('Fields').onchange=$('Pairs').oninput=$('Mirror').onchange=redraw;render();
}

import {isSpatialNode,hiddenNodeIds} from './scene-guards.js';
import {assertCanTransformNodes} from './scene-authoring.js';
import {automaticBones} from './timing.js';
import {subtree} from './asset-model.js';
import {renderCharacter,collectBounds,keyedFields} from './engine.js';
import {sampleEditorPose} from './node-transform.js';

const labels={x:'平移 X',y:'平移 Y',rotation:'旋转',sx:'缩放 X',sy:'缩放 Y',opacity:'透明度'};
const channels=Object.keys(labels);
const rest=b=>JSON.stringify([b.kind,b.parent,b.x,b.y,b.tipX,b.tipY,b.setupTransform,b.editorPlacement]);
const opposite={l:'r',r:'l',left:'right',right:'left',左:'右',右:'左'};
let clipboard=null;

function swapSide(side){
  const other=opposite[side.toLowerCase()];
  if(side===side.toLowerCase())return other;
  return side===side.toUpperCase()?other.toUpperCase():other[0].toUpperCase()+other.slice(1);
}

function counterpart(label){
  const swapped=label.replace(/左|右|(?<![\p{L}\d])(?:left|right|l|r)(?![\p{L}\d])/iu,swapSide);
  return swapped!==label?swapped:label.replace(/^(?:[Ll]eft|[Rr]ight)(?=[A-Z])|(?<=[a-z0-9])(?:Left|Right)(?![a-z0-9])/,swapSide);
}

function mirrorResolver(nodes,pairs={}){
  const byId=new Map(),byName=new Map(),manual=new Map();
  for(const node of nodes){
    if(!isSpatialNode(node)||node.instanceOwner)continue;
    byId.set(node.id,node);
    const matches=byName.get(node.name)||[];
    matches.push(node);byName.set(node.name,matches);
  }
  for(const [source,target] of Object.entries(pairs)){
    if(!target)continue;
    if((manual.has(source)&&manual.get(source)!==target)||(manual.has(target)&&manual.get(target)!==source))
      throw Error('镜像配对冲突 · '+source+' ↔ '+target);
    manual.set(source,target);manual.set(target,source);
  }
  return id=>{
    if(manual.has(id))return manual.get(id);
    const source=byId.get(id),idMatch=counterpart(id);
    if(!source||idMatch!==id&&byId.has(idMatch))return idMatch;
    const nameMatch=counterpart(source.name);
    if(nameMatch!==source.name){
      const matches=(byName.get(nameMatch)||[]).filter(target=>target.kind===source.kind);
      if(matches.length>1)throw Error('镜像目标重名，请指定节点 ID · '+nameMatch);
      if(matches.length)return matches[0].id;
      if(idMatch===id)throw Error('缺少镜像目标 · '+nameMatch);
    }
    return idMatch;
  };
}

const selectedIds=(scene,ids,branch)=>new Set(ids.flatMap(id=>branch?[...subtree(scene,id)]:[id]));

export function capturePose(scene,ids,pose,name,branch=true){
  const selected=selectedIds(scene,ids,branch);
  const rig=scene.bones.filter(n=>isSpatialNode(n)&&!n.instanceOwner);
  const hidden=hiddenNodeIds(scene);
  const entries=rig.filter(n=>selected.has(n.id)&&!hidden.has(n.id)).map(n=>({id:n.id,values:Object.fromEntries(channels.map(k=>[k,pose[n.id]?.[k]??(['x','y','rotation'].includes(k)?0:1)]))}));
  if(!entries.length)throw Error('请选择包含可编辑二维节点的分支。');
  if(!name.trim())throw Error('请填写姿势名。');
  return {name:name.trim(),entries,bind:Object.fromEntries(rig.map(n=>[n.id,rest(n)]))};
}

export function poseEdits(scene,clip,time,entry,{mirror=false,pairs={},fields=channels}={}){
  const used=new Set(),automated=automaticBones(scene,clip),errors=[],byId=new Map(scene.bones.map(n=>[n.id,n]));
  if(!fields.length||new Set(fields).size!==fields.length||fields.some(key=>!channels.includes(key)))throw Error('请选择有效的变换通道。');
  const hidden=hiddenNodeIds(scene);
  const ik=new Set(Object.entries(clip.ikTargets||{}).flatMap(([id,track])=>[id,track.upper]));
  const resolve=mirror?mirrorResolver(scene.bones,pairs):id=>id;
  const edits=entry.entries.map(({id,values})=>{
    const target=resolve(id),node=byId.get(target);
    if(!node||!isSpatialNode(node))errors.push(id+' → 缺少 '+target);
    else if(used.has(target))errors.push('重复目标 '+target);
    else if(hidden.has(target))errors.push('请先显示目标 '+target);
    else if(ik.has(target)&&fields.includes('rotation'))errors.push('双骨骼 IK 控制旋转 '+target);
    else if(automated.has(target))errors.push('自动接地控制 '+target);
    else if(node.kind!==byId.get(id)?.kind||rest(node)!==entry.bind[target]||rest(byId.get(id))!==entry.bind[id])errors.push('绑定不兼容 '+target);
    used.add(target);
    const key=Object.fromEntries(fields.map(k=>[k,mirror&&(k==='x'||k==='rotation')?-values[k]:values[k]]));
    if(!Object.values(key).every(Number.isFinite))throw Error('姿势数值损坏 · '+id);
    return {type:'set_key',animationId:clip.id,boneId:target,time,key:{...key,channels:fields}};
  });
  if(errors.length)throw Error(errors.join('，'));
  assertCanTransformNodes(scene,[...used]);return edits;
}

export function poseComparisonFrames(scene,clip,ids,branch=true){
  const selected=selectedIds(scene,ids,branch),frames=new Map([[0,'起始'],[clip.duration,'结束']]);
  for(const node of scene.bones){
    if(!selected.has(node.id)||!isSpatialNode(node)||node.instanceOwner)continue;
    for(const key of clip.tracks[node.id]||[])if(keyedFields(key).length&&!frames.has(key.time))frames.set(key.time,'关键帧');
  }
  for(const phase of clip.phases||[])frames.set(phase.time,phase.name||phase.label||'阶段');
  return [...frames].sort(([a],[b])=>a-b).map(([time,name])=>({time,name}));
}

export function openPoseLibrary({scene,clip,time,ids,pose,records,save,apply,modal,close,resources,toast}){
  const currentName=clip.name+' '+time.toFixed(2)+' s';
  modal('姿势库 · '+clip.name+' · '+time.toFixed(3)+' s',`<div class="pu-preview-controls"><input class="input" id="poseName" maxlength="50" aria-label="姿势名"><label><input type="checkbox" id="poseBranch" checked>含子节点</label><button class="btn secondary" id="poseSave">保存</button><button class="btn secondary" id="poseCopy" aria-keyshortcuts="Control+C Meta+C">复制当前姿势</button></div>
    <div class="pu-preview-controls"><select class="input" id="poseList" aria-label="姿势来源"></select><label><input id="poseMirror" type="checkbox">左右镜像</label><button class="btn ghost" id="poseRemove">移除</button></div>
    <div id="poseFields" style="display:flex;gap:10px;flex-wrap:wrap">${channels.map(k=>`<label><input type="checkbox" value="${k}" checked>${labels[k]}</label>`).join('')}</div>
    <details><summary>镜像配对</summary><div id="posePairs" style="max-height:120px;overflow:auto"></div><button class="btn ghost" id="poseResetPairs">还原自动配对</button></details>
    <div class="pu-preview-controls"><label for="poseReference">左侧对照</label><select class="input" id="poseReference"></select><span id="poseResultLabel"></span></div>
    <canvas id="poseProof" width="720" height="310" style="width:100%;background:#19191b"></canvas><p class="help-text" id="poseStatus" role="status"></p>`,
    '<button class="btn primary" id="poseApply">写入当前帧</button>');
  const $=id=>document.getElementById('pose'+id),list=$('List'),reference=$('Reference'),canvas=$('Proof'),ctx=canvas.getContext('2d');
  const before=sampleEditorPose(scene,clip,time), manual=new Map(), pairInputs=new Map(), nodes=new Map(scene.bones.map(n=>[n.id,n]));
  const automatic=mirrorResolver(scene.bones);
  $('Name').value=currentName;
  let edits=[],saving=false;
  const savedIndex=()=>list.value!==''&&list.value!=='clipboard'?Number(list.value):-1;
  const selectedEntry=()=>list.value==='clipboard'?clipboard:records[savedIndex()];
  function refreshReferences(){
    const previous=reference.value;
    reference.replaceChildren(new Option('当前帧',''),...poseComparisonFrames(scene,clip,ids,$('Branch').checked)
      .filter(frame=>frame.time!==time).map(frame=>new Option(`${frame.name} · ${String(frame.time)} s`,String(frame.time))));
    reference.value=[...reference.options].some(option=>option.value===previous)?previous:'';
  }
  function redraw(){
    const entry=selectedEntry(),referenceTime=reference.value===''?time:Number(reference.value);
    const left=referenceTime===time?before:sampleEditorPose(scene,clip,referenceTime);
    let right=before,result='右侧当前帧',message='保存或复制当前姿势后，即可选择通道写入。';
    edits=[];ctx.resetTransform();ctx.clearRect(0,0,canvas.width,canvas.height);
    try{
      if(entry){
        const fields=[...$('Fields').querySelectorAll(':checked')].map(e=>e.value);
        edits=poseEdits(scene,clip,time,entry,{mirror:$('Mirror').checked,pairs:Object.fromEntries(manual),fields});
        right={...before};
        for(const [i,e] of edits.entries()){
          const {channels,...values}=e.key;
          right[e.boneId]={...before[e.boneId],...values};
          if($('Mirror').checked){
            const input=pairInputs.get(entry.entries[i].id);
            input.placeholder=(manual.has(e.boneId)?'反向 · ':'自动 · ')+e.boneId;
          }
        }
        result='右侧写入预览';
        message=`${edits.length} 个节点 · ${fields.length} 个通道 · 保留图片键`;
      }
    }catch(error){message=error.message;}
    try{
      const bounds=[left,right].map(p=>collectBounds(scene,p));
      const x=Math.min(...bounds.map(b=>b.x)),y=Math.min(...bounds.map(b=>b.y));
      const w=Math.max(...bounds.map(b=>b.maxX))-x,h=Math.max(...bounds.map(b=>b.maxY))-y,k=Math.min(338/Math.max(1,w),295/Math.max(1,h));
      for(const [i,p] of [left,right].entries()){
        ctx.save();
        try{
          ctx.beginPath();ctx.rect(i*360,0,360,310);ctx.clip();
          ctx.translate(i*360+180,155);ctx.scale(k,k);ctx.translate(-x-w/2,-y-h/2);
          renderCharacter(ctx,scene,p,resources.image,{...resources,animationId:clip.id,time:i?time:referenceTime,
            effects:false,drawBones:!scene.layers.length});
        }finally{ctx.restore();}
      }
    }catch(error){edits=[];message=error.message;}
    $('ResultLabel').textContent=result;$('Status').textContent=message;$('ResetPairs').disabled=!manual.size;
    $('Apply').disabled=saving||!edits.length;
    $('Apply').textContent=list.value==='clipboard'?'粘贴到当前帧':'写入当前帧';
    if(list.value==='clipboard')$('Apply').setAttribute('aria-keyshortcuts','Control+V Meta+V');
    else $('Apply').removeAttribute('aria-keyshortcuts');
  }
  function select(){
    const entry=selectedEntry();
    $('Pairs').replaceChildren();pairInputs.clear();$('Remove').disabled=saving||savedIndex()<0;
    $('Mirror').disabled=!entry;
    const targets=document.createElement('datalist');targets.id='poseTargets';$('Pairs').append(targets);
    for(const n of scene.bones)if(isSpatialNode(n)&&!n.instanceOwner)targets.append(new Option(n.name,n.id));
    for(const item of entry?.entries||[]){
      const row=document.createElement('label'),s=document.createElement('input');row.className='sc-reset';s.className='input';
      s.setAttribute('list',targets.id);s.value=manual.get(item.id)??'';pairInputs.set(item.id,s);
      try{s.placeholder='自动 · '+automatic(item.id);}catch{s.placeholder='指定目标节点 ID';}
      s.oninput=()=>{const value=s.value.trim();if(value)manual.set(item.id,value);else manual.delete(item.id);redraw();};
      const name=nodes.get(item.id)?.name;
      row.append(name&&name!==item.id?`${name} · ${item.id}`:item.id,s);$('Pairs').append(row);
    }
    redraw();
  }
  function render(value=records.length?String(records.length-1):''){
    const options=records.map((r,i)=>new Option(r.name,String(i)));
    if(clipboard)options.unshift(new Option('剪贴板 · '+clipboard.name,'clipboard'));
    if(options.length)options.push(new Option('只对照当前帧',''));
    list.replaceChildren(...options);list.value=value;select();
  }
  async function store(next){
    saving=true;$('Save').disabled=$('Remove').disabled=$('Apply').disabled=true;
    try{if(await save(next))records=next;}catch(error){toast(error.message,true);}
    finally{saving=false;if(canvas.isConnected){$('Save').disabled=false;render();}}
  }
  function copyCurrent(){
    try{clipboard=capturePose(scene,ids,pose,currentName,$('Branch').checked);render('clipboard');}
    catch(error){toast(error.message,true);}
  }
  $('Save').onclick=()=>{try{void store([...records,capturePose(scene,ids,pose,$('Name').value,$('Branch').checked)]);}catch(error){toast(error.message,true);}};
  $('Copy').onclick=copyCurrent;
  $('Remove').onclick=()=>store(records.filter((_,i)=>i!==savedIndex()));
  $('ResetPairs').onclick=()=>{manual.clear();select();};
  $('Apply').onclick=()=>{if(apply(edits))close();};
  list.onchange=select;$('Fields').onchange=$('Mirror').onchange=reference.onchange=redraw;
  $('Branch').onchange=()=>{refreshReferences();redraw();};
  canvas.closest('[role=dialog]').addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.isComposing||event.altKey||event.shiftKey||!(event.ctrlKey||event.metaKey)||
      event.target.isContentEditable||event.target.matches('input:not([type=checkbox]),textarea'))return;
    const key=event.key.toLowerCase();
    if(key==='c'||key==='v'&&clipboard){
      event.preventDefault();
      if(event.repeat)return;
      if(key==='c')copyCurrent();
      else{list.value='clipboard';select();if(!$('Apply').disabled)$('Apply').click();}
    }
  });
  refreshReferences();render(clipboard?'clipboard':undefined);
}

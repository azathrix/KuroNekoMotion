const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const binding=b=>[b.kind,b.x,b.y,b.tipX,b.tipY,!!b.rigidParent,b.setupTransform];
const attachment=l=>[l.name,l.bone,l.rect,l.surface];

// Slot and part IDs are ordinal in baked Spine files. Matching the ID alone
// would silently attach a deform or draw-order key to a different picture.
export function compareSpine(target,source){
  const issues=[],notes=[];
  function compare(list,prior,label,shape){
    const old=new Map(prior.map(x=>[x.id,x]));
    for(const item of list){
      const other=old.get(item.id);
      if(!other)issues.push('目标缺少'+label+' '+item.name);
      else if(!same(shape(item),shape(other)))issues.push(label+'绑定差异 '+item.name+' / '+other.name);
      old.delete(item.id);
    }
    for(const other of old.values())notes.push('仅当前场景有'+label+' '+other.name);
  }
  for(const slot of [false,true]){
    const select=b=>(b.kind==='sprite')===slot;
    compare(source.bones.filter(select),target.bones.filter(select),slot?'插槽':'骨骼',b=>[b.name,b.parent,binding(b)]);
  }
  compare(source.layers,target.layers,'附件',attachment);
  const clips=source.animations.map(clip=>{
    const existing=target.animations.find(a=>a.id===clip.id||a.name===clip.name);
    return {clip,exists:!!existing,label:existing?(same(existing,clip)?'一致':'有变化，保留当前'):'可追加'};
  });
  for(const a of target.animations)if(!clips.some(({clip})=>clip.id===a.id||clip.name===a.name))notes.push('仅当前场景有动作 '+a.name);
  return {issues,notes,clips};
}

export function appendSpine(target,source,ids){
  const {issues,clips}=compareSpine(target,source);
  if(issues.length)throw Error(issues[0]);
  const chosen=clips.filter(({clip,exists})=>!exists&&ids.includes(clip.id));
  if(!chosen.length||chosen.length!==ids.length)throw Error('请选择尚未导入的动作。');
  target.animations.push(...chosen.map(({clip})=>structuredClone(clip)));
}

export function openReimport({target,source,modal,esc,append,separate}){
  const {issues,notes,clips}=compareSpine(target,source);
  modal('对照 Spine 再导入',`<p>${esc(source.name)} → ${esc(target.name)} · ${issues.length} 项绑定冲突</p>
    <div style="max-height:48vh;overflow:auto">
    ${[...issues,...notes].map(s=>'<p>'+esc(s)+'</p>').join('')}
    ${clips.map(({clip,exists,label},i)=>`<label style="display:block"><input type="checkbox" data-append="${i}" ${exists||issues.length?'disabled':''}> ${esc(clip.name)} · ${esc(clip.id)} · ${label}</label>`).join('')}</div>`,
    '<button id="separateRig" class="btn">导入独立场景</button><button id="appendMotion" class="btn primary" disabled>只追加所选动作</button>');
  const inputs=[...document.querySelectorAll('[data-append]')],button=document.getElementById('appendMotion');
  for(const input of inputs)input.onchange=()=>button.disabled=!inputs.some(box=>box.checked);
  button.onclick=()=>append(inputs.filter(box=>box.checked).map(box=>clips[box.dataset.append].clip.id));
  document.getElementById('separateRig').onclick=separate;
}

const ancestorNode=b=>['node','group','bone'].includes(b.kind)&&!b.instanceOwner&&!b.sceneInstance;
const eventKey=e=>JSON.stringify([e.name,e.time]);
export function pairTracks(source,a,target,b){
  const pairs=new Map(),lookup=new Map(source.bones.map(x=>[x.id,x]));
  function pair(node){
    if(pairs.has(node.id))return pairs.get(node.id);
    const parent=lookup.get(node.parent),ancestor=parent?pair(parent):null;
    const matching=target.bones.filter(t=>ancestorNode(t)&&t.parent===(ancestor?.to?.id??null));
    const names=matching.filter(t=>t.name===node.name);
    const to=matching.find(t=>t.id===node.id&&(t.name===node.name||!parent))||(names.length===1?names[0]:null);
    const message=!ancestorNode(node)?'跳过附件或实例':ancestor?.message?'父级不兼容':!to?'缺少配对或父级不同':
      !same(binding(node),binding(to))?'绑定轴或位置不同':to.locked?'目标锁定':
      a.meshMotion?.basis?.[node.id]&&!b.meshMotion?'目标不支持绑定基底':'';
    const row={node,to,message,path:(ancestor?ancestor.path+' / ':'')+node.name};
    pairs.set(node.id,row);return row;
  }
  const tracks=source.bones.filter(node=>ancestorNode(node)&&node.kind!=='node'&&a.tracks[node.id]?.length).map(pair);
  for(const r of tracks){
    if(r.to&&tracks.some(o=>o!==r&&o.to===r.to))r.message='配对不唯一';
    if(a.tracks[r.node.id].some(k=>k.time>b.duration)||a.meshMotion?.basis?.[r.node.id]?.some(k=>k.time>b.duration))r.message='超出目标时长';
  }
  const dest=new Map((b.events||[]).map(e=>[eventKey(e),e]));
  const events=(a.events||[]).map(e=>{
    const existing=dest.get(eventKey(e));
    const label=existing?(same(existing,e)?'相同':'同刻同名，保留目标'):e.time>b.duration?'超出目标时长':'可追加';
    dest.set(eventKey(e),e);return {e,label};
  });
  return {tracks,events,onlyTarget:(b.events||[]).filter(e=>!a.events?.some(x=>eventKey(e)===eventKey(x)))};
}

export function syncBranch(source,a,target,b,ids,copyEvents){
  const {tracks,events}=pairTracks(source,a,target,b);
  const selected=tracks.filter(row=>ids.includes(row.node.id));
  if(!ids.length||selected.length!==ids.length||selected.some(row=>row.message))throw Error('请检查所选骨骼配对与绑定。');
  for(const {node,to} of selected){
    b.tracks[to.id]=structuredClone(a.tracks[node.id]);
    const basis=a.meshMotion?.basis?.[node.id];
    if(basis)(b.meshMotion.basis??={})[to.id]=structuredClone(basis);
    else if(b.meshMotion?.basis)delete b.meshMotion.basis[to.id];
  }
  if(copyEvents){
    for(const {e,label} of events)if(label==='可追加')(b.events??=[]).push(structuredClone(e));
    b.events?.sort((x,y)=>x.time-y.time);
  }
}

export function openBranchSync({sources,target,clip,esc,modal,apply}){
  const choices=sources.flatMap(s=>s.animations.map(a=>({s,a})));
  const options=names=>names.map((n,i)=>`<option value="${i}">${esc(n)}</option>`).join('');
  modal('同步骨骼分支',`<label>来源 <select id="transferFrom">${options(choices.map(({s,a})=>s.name+' / '+a.name))}</select></label>
    <label>写入当前场景 <select id="transferTo">${options(target.animations.map(a=>a.name))}</select></label>
    <p>勾选后将替换对应的整条变换轨，保留其余轨道、附件与变形。</p>
    <div id="pairList" style="max-height:40vh;overflow:auto"></div>
    <label><input id="transferEvents" type="checkbox"> 一并追加缺少的事件</label>`,
    '<button class="btn primary" id="transferApply" disabled>写入所选轨道</button>');
  const $=id=>document.getElementById(id),from=$('transferFrom'),to=$('transferTo'),save=$('transferApply');
  to.value=target.animations.indexOf(clip);
  function render(){
    const {s,a}=choices[+from.value],b=target.animations[+to.value],{tracks,events,onlyTarget}=pairTracks(s,a,target,b);
    save.disabled=true;$('transferEvents').checked=false;
    $('pairList').innerHTML=tracks.map(({path,to,message},i)=>`<div><label><input type="checkbox" data-pair="${i}" ${message?'disabled':''}>
      ${esc(path)} → ${esc(to?.name||'—')} · ${message||'绑定一致'}</label> <button data-branch="${i}">选分支</button></div>`).join('')+
      '<p>事件</p>'+events.map(({e,label})=>esc(e.name)+' @ '+e.time+' s · '+label).concat(onlyTarget.map(e=>esc(e.name)+' @ '+e.time+' s · 仅目标')).join('<br>');
    const boxes=[...$('pairList').querySelectorAll('[data-pair]')];
    const update=()=>save.disabled=!boxes.some(x=>x.checked);
    boxes.forEach(box=>box.onchange=update);
    for(const button of $('pairList').querySelectorAll('button'))button.onclick=()=>{
      const branch=new Set([tracks[button.dataset.branch].node.id]);
      for(let size=-1;size!==branch.size;){
        size=branch.size;
        for(const node of s.bones)if(branch.has(node.parent))branch.add(node.id);
      }
      boxes.forEach((box,i)=>{if(!box.disabled&&branch.has(tracks[i].node.id))box.checked=true;});update();
    };
    save.onclick=()=>apply(s,a,b.id,tracks.filter((r,i)=>boxes[i].checked).map(r=>r.node.id),$('transferEvents').checked);
  }
  from.onchange=to.onchange=render;render();
}

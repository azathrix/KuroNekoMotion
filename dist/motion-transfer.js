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

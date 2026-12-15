export function actionMatches(workspace,current,query,all=false){
  const term=query.trim().toLowerCase(),matches=text=>text?.toLowerCase().includes(term);
  const hits=[];
  for(const documentId of workspace.openTabIds){
    const active=documentId===workspace.activeDocumentId;
    if(!active&&!all)continue;
    const doc=workspace.documents[documentId],scene=active?current:doc.scene;
    const path=workspace.assets[doc.assetId]?.path;
    for(const clip of scene.animations){
      const item={documentId,scene:scene.name,path,clipId:clip.id,name:clip.name};
      if(!term||matches(clip.name)||matches(clip.id))hits.push({...item,time:0});
      if(term)for(const event of (clip.events||[]).filter(e=>matches(e.name)).sort((a,b)=>a.time-b.time)){
        hits.push({...item,event:event.name,time:event.time});
      }
    }
  }
  return hits;
}

export function searchActions({workspace,current,modal,closeDialog,open,esc,loadOpenTabs}){
  modal('搜索动作与事件',`<input class="input" id="actionQuery" aria-label="动作名称、播放 ID 或事件" placeholder="动作名称、播放 ID 或事件" role="combobox" aria-expanded="true" aria-controls="actionHits">
    <label class="field checkbox"><input type="checkbox" id="allActions">搜索所有已打开的场景</label>
    <div id="actionHits" role="listbox" aria-label="搜索结果"></div>
    <p class="help-text">↑ ↓ 选择　Enter 定位　Esc 取消</p>`);
  const input=document.getElementById('actionQuery'),scope=document.getElementById('allActions'),list=document.getElementById('actionHits');
  let hits=[],index=0,expanded=false;
  function highlight(next){
    if(!hits.length)return;
    list.children[index].ariaSelected='false';
    index=Math.max(0,Math.min(next,hits.length-1));
    const row=list.children[index];
    row.ariaSelected='true';input.setAttribute('aria-activedescendant',row.id);
    row.scrollIntoView({block:'nearest'});
  }
  function render(){
    hits=actionMatches(workspace,current,input.value,scope.checked&&expanded);
    input.removeAttribute('aria-activedescendant');
    list.innerHTML=hits.map((h,i)=>`<div role="option" id="actionHit${i}" data-hit="${i}">
      <strong>${esc(h.name)}</strong> · ${esc(h.clipId)} ${h.event?'／ '+esc(h.event)+' · '+Number(h.time.toFixed(9))+' s':''}
      <small>${esc(h.scene)} · ${esc(h.path||'未保存 · 标签 '+(workspace.openTabIds.indexOf(h.documentId)+1))}</small></div>`).join('')||'<p class="help-text">没有匹配的动作或事件</p>';
    index=0;highlight(0);
  }
  function choose(hit){if(hit){closeDialog();open(hit);}}
  list.onclick=e=>choose(hits[e.target.closest('[data-hit]')?.dataset.hit]);
  input.oninput=render;
  scope.onchange=async()=>{
    if(scope.checked&&!expanded){
      scope.disabled=true;
      input.setAttribute('aria-busy','true');
      const loaded=loadOpenTabs?await loadOpenTabs():workspace;
      if(!scope.isConnected)return;
      scope.disabled=false;
      input.removeAttribute('aria-busy');
      if(loaded){workspace=loaded;expanded=true;}
      else scope.checked=false;
    }
    render();input.focus();
  };
  input.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Enter')choose(hits[index]);
    else if(e.key==='ArrowUp'||e.key==='ArrowDown')highlight(index+(e.key==='ArrowUp'?-1:1));
    else return;
    e.preventDefault();e.stopPropagation();
  };
  render();input.focus();
}

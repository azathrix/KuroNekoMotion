import {downloadProject,prepareWorkspace,listRecentProjects,listRecoveryProjects,loadRecentProject,loadRecoveryProject,downloadStoredProject,downloadRecoveryData} from './io.js';
import { icon } from './icons.js';

const DB = 'atelier-motion-snapshots';
const escape = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp = date => Number.isFinite(+new Date(date))?new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(date)):'时间未知';
const preview = src => /^data:image\/(png|jpeg|webp);base64,/i.test(src||'') ?
  `<img alt="" loading="lazy" src="${escape(src)}">` : icon('image',24);

// List thumbnails independently of the much larger project data. Both stores
// participate in one transaction for create/delete, including quota failures.
async function transaction(write, action) {
  if (!globalThis.indexedDB) throw new Error('当前浏览器没有可用的本地存储。请用「文件 → 导出场景」保存可编辑场景。');
  const db = await new Promise((resolve,reject)=>{
    const open = indexedDB.open(DB,1);
    open.onupgradeneeded = ()=>{
      open.result.createObjectStore('entries',{keyPath:'id',autoIncrement:true});
      open.result.createObjectStore('documents');
    };
    open.onerror = ()=>reject(open.error);
    open.onblocked = ()=>reject(new Error('工程管理被其他页面占用，请关闭旧页面后重试。'));
    open.onsuccess = ()=>resolve(open.result);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx = db.transaction(['entries','documents'],write?'readwrite':'readonly');
      let result,reason;
      tx.oncomplete = ()=>resolve(result);
      tx.onerror = event=>{reason ||= event.target.error;};
      tx.onabort = ()=>reject(reason||tx.error||new Error('未完成本地读写。'));
      const fail = error=>{reason=error;tx.abort();};
      const on = (request,fn = value=>{result=value;})=>{
        request.onsuccess=()=>{try{fn(request.result);}catch(error){fail(error);}};
      };
      try{action(tx.objectStore('entries'),tx.objectStore('documents'),on);}
      catch(error){fail(error);}
    });
  } finally { db.close(); }
}

function required(value){
  if (!value) throw new Error('这个版本已移除，请重新打开工程管理。');
  return value;
}

export function openShelf({project,navigation=[],modal,closeDialog,toast,replaceProject,beginProjectLoad,restoreWorkspace,thumbnail}){
  let thumb='';
  try{thumb=thumbnail()||'';}catch{/* A missing thumbnail should not prevent a backup. */}
  const freshName=()=>`${(project.name||'角色工程').slice(0,54)} · ${stamp(new Date())}`;
  modal('本地工程管理',`<div class="project-shelf">
    <form data-save><div class="shelf-thumb">${preview(thumb)}</div>
      <div><label for="snapshotName">当前工程 · ${escape(project.name)}</label>
        <div class="shelf-line"><input class="input" id="snapshotName" required maxlength="80" value="${escape(freshName())}" aria-label="快照名称">
        <button class="btn primary" type="submit">${icon('plus',15)}新建快照</button></div></div>
    </form>
    <div class="shelf-tabs" role="tablist" aria-label="工程管理分类"><button role="tab" aria-selected="true" data-shelf-tab="recent">最近工程</button><button role="tab" aria-selected="false" data-shelf-tab="recovery">自动恢复</button><button role="tab" aria-selected="false" data-shelf-tab="manual">手动快照</button></div><p class="shelf-note" data-note></p>
    <div class="shelf-filter"><strong data-count>全部版本</strong><label>${icon('search',15)}<input aria-label="搜索工程与版本" type="search" placeholder="搜索工程或版本"></label></div>
    <p class="shelf-status" role="status">正在读取工程管理…</p>
    <div class="shelf-rows"></div>
  </div>`);
  const root=document.querySelector('#dialogRoot .project-shelf');
  root.closest('.modal')?.classList.add('shelf-window');
  const rows=root.querySelector('.shelf-rows'),form=root.querySelector('[data-save]'),status=root.querySelector('[role=status]');
  const name=root.querySelector('#snapshotName'),filter=root.querySelector('[type=search]');
  let entries=[],busy=false,editId=null,deleteId=null,view='recent';
  const notes={recent:'每份工程分别保留最新自动保存；源预设草稿会保留返回路径。记录仅在此浏览器，重要内容请下载备份。',recovery:'切换前自动保留最近 20 个恢复版本，较旧历史会被替换；最近工程和手动快照不会随之删除。',manual:'手动快照独立保留，不随继续编辑而覆盖。源预设快照包含返回路径。清除站点数据会移除本地记录。'};
  const titles={recent:'最近工程',recovery:'自动恢复',manual:'手动快照'};
  function render(){
    const search=filter.value.trim().toLowerCase();
    const matches=entries.filter(v=>[v.name,v.character,v.label].some(label=>String(label??'').toLowerCase().includes(search)));
    root.querySelector('[data-count]').textContent=`${titles[view]} · ${entries.length}`;
    root.querySelector('[data-note]').textContent=notes[view];
    root.querySelectorAll('[data-shelf-tab]').forEach(button=>{const selected=button.dataset.shelfTab===view;button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;});
    if(view!=='manual'){
    rows.innerHTML=matches.map(v=>`<article data-id="${escape(v.id)}"><div class="shelf-thumb ${v.source?'is-linked':'is-scene'}">${icon(v.source?'link':'scene',25)}</div><div class="shelf-card"><div class="shelf-title"><strong title="${escape(v.name)}">${escape(v.name)}</strong><time>${stamp(new Date(v.savedAt))}</time></div><p>${v.source?'源预设草稿 · ':''}${v.raw?'原始恢复记录 · ':''}${v.nodes} 节点 · ${v.clips} 动作${v.navigationDepth?' · '+v.navigationDepth+' 层返回路径':''}</p><p class="shelf-reason">${escape(v.label)}</p><div class="shelf-actions"><button class="btn secondary small" data-action="open">${view==='recent'?'继续编辑':'恢复此版本'}</button><button class="btn ghost small" data-action="download">下载工程</button><button class="btn ghost small" data-action="raw">下载恢复数据</button></div></div></article>`).join('')||`<div class="shelf-empty">${icon('folder',24)}<span>${entries.length?'没有匹配的工程':view==='recent'?'编辑后会自动保存每份工程。':'切换场景前会自动建立恢复版本。'}</span></div>`;return;
    }
    rows.innerHTML=matches.map(v=>{
      const info=`${escape(v.character)} · ${v.bones} 骨骼 · ${v.clips} 动作`;
      const actions=deleteId===v.id ?
        `<div class="shelf-confirm"><span>只删除此本地快照，无法撤销。</span><button class="btn ghost small" data-action="cancel">取消</button>
          <button class="btn secondary small" data-action="remove">确认删除</button></div>` :
        editId===v.id ?
        `<form class="shelf-line" data-rename><input class="input" aria-label="修改快照名称" maxlength="80" required value="${escape(v.name)}">
          <button class="btn secondary small" type="submit">保存名称</button><button type="button" class="btn ghost small" data-action="cancel">取消</button></form>` :
        `<div class="shelf-actions"><button class="btn secondary small" data-action="open" title="在编辑器打开此快照，可撤销">打开</button>
          <button class="btn ghost small" data-action="rename">重命名</button>
          <button class="btn ghost small" data-action="download">${icon('download',14)}下载</button>
          <button class="btn ghost small" data-action="raw">下载恢复数据</button>
          <button class="btn ghost small" data-action="confirm">删除</button></div>`;
      return `<article data-id="${Number(v.id)}"><div class="shelf-thumb">${preview(v.thumb)}</div><div class="shelf-card">
        <div class="shelf-title"><strong title="${escape(v.name)}">${escape(v.name)}</strong><time>${stamp(v.time)}</time></div>
        <p>${info}</p>${actions}</div></article>`;
    }).join('') || `<div class="shelf-empty">${icon('folder',24)}<span>${entries.length?'没有符合条件的版本':'还没有快照。保存第一个版本后，就能随时回到这里继续编辑。'}</span></div>`;
  }

  async function list(){
    entries=view==='recent'?await listRecentProjects():view==='recovery'?await listRecoveryProjects():(await transaction(false,(meta,_docs,on)=>on(meta.getAll()))).reverse();
    editId=deleteId=null;render();
  }
  async function run(message,job){
    if (busy) return;
    busy=true;root.setAttribute('aria-busy','true');
    status.textContent=message;status.classList.remove('error');
    for(const input of root.querySelectorAll('button,input'))input.disabled=true;
    try{
      await job();status.textContent='';
    }catch(error){
      status.classList.add('error');
      status.textContent=error.name==='QuotaExceededError'?'浏览器存储空间不足。请先下载备份，再删除不需要的快照。':error.message||'操作失败，请重试。';
    }finally{
      busy=false;root.removeAttribute('aria-busy');
      for(const input of root.querySelectorAll('button,input'))input.disabled=false;
    }
  }
  function checkName(input){
    input.value=input.value.trim();
    if(!input.value){input.reportValidity();input.focus();return false;}
    return true;
  }

  const tabs=[...root.querySelectorAll('[data-shelf-tab]')];
  tabs.forEach((button,index)=>{
    button.onclick=()=>{if(busy)return;view=button.dataset.shelfTab;return run('正在读取'+titles[view]+'…',list);};
    button.onkeydown=async event=>{
      if(busy||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
      await tabs[next].onclick();if(root.isConnected)tabs[next].focus();
    };
  });
  filter.oninput=()=>{editId=deleteId=null;render();};
  form.onsubmit=event=>{
    event.preventDefault();if(!checkName(name))return;
    run('正在保存快照…',async()=>{
      const snapshot={workspaceVersion:1,...await prepareWorkspace(project,navigation)};
      const entry={name:name.value,character:project.name||'角色工程',time:Date.now(),thumb,
        bones:project.bones.length,clips:project.animations.length};
      await transaction(true,(meta,docs,on)=>on(meta.add(entry),id=>on(docs.add(snapshot,id))));
      filter.value='';name.value=freshName();view='manual';await list();toast('已保存快照「'+entry.name+'」');
    });
  };
  rows.onsubmit=event=>{
    event.preventDefault();
    const input=event.target.querySelector('input'),id=Number(event.target.closest('article').dataset.id);
    if(!checkName(input))return;
    run('正在更新名称…',async()=>{
      await transaction(true,(meta,_docs,on)=>on(meta.get(id),value=>on(meta.put({...required(value),name:input.value}))));
      await list();toast('已重命名快照');
    });
  };
  rows.onclick=event=>{
    const button=event.target.closest('button[data-action]');if(!button||busy)return;
    const key=button.closest('article').dataset.id,action=button.dataset.action;
    if(view!=='manual'){
      const kind=view,opening=action==='open',operation=opening?{...beginProjectLoad(),host:root}:null;
      run(opening?'正在恢复工作区…':'正在准备下载…',async()=>{
        if(action==='raw'){if(!(await downloadStoredProject(kind,key)).canceled)toast('已导出恢复数据');return;}
        const workspace=await(kind==='recent'?loadRecentProject(key):loadRecoveryProject(key));
        if(!root.isConnected)return;
        if(opening){
          if(restoreWorkspace)await restoreWorkspace(workspace,'恢复「'+workspace.project.name+'」',operation);
          else if(workspace.navigation.length)throw new Error('此版本需要恢复源预设路径，请更新编辑器后打开。');
          else await replaceProject(workspace.project,'恢复工程',operation);
          if(root.isConnected)closeDialog();toast('工作区已恢复，当前修改已另存恢复版本');
        }else if(!(await downloadProject(workspace.project)).canceled)toast('已导出可编辑场景');
      });return;
    }
    const id=Number(key);editId=deleteId=null;
    if(['confirm','rename','cancel'].includes(action)){
      if(action==='confirm')deleteId=id;
      if(action==='rename')editId=id;
      render();rows.querySelector('[data-rename] input')?.select();return;
    }
    if(action==='remove'){
      run('正在删除快照…',async()=>{
        await transaction(true,(meta,docs,on)=>{on(meta.delete(id));on(docs.delete(id));});
        await list();toast('已删除本地快照');
      });
      return;
    }
    const opening=action==='open',operation=opening?{...beginProjectLoad(),host:root}:null;
    run(opening?'正在读取快照…':'正在准备工程文件…',async()=>{
      const saved=required(await transaction(false,(_meta,docs,on)=>on(docs.get(id))));
      if(!root.isConnected)return;
      const version=entries.find(v=>v.id===id),workspace=saved.workspaceVersion===1?saved:{project:saved,navigation:[]};
      if(action==='raw'){
        if(!(await downloadRecoveryData({...workspace,rawSnapshot:saved},{name:version.name})).canceled)toast('已导出完整快照与返回路径');return;
      }
      if(opening){
        if(restoreWorkspace)await restoreWorkspace(workspace,'打开快照「'+version.name+'」',operation);
        else if(workspace.navigation.length)throw new Error('此快照需要恢复源预设路径，请更新编辑器后打开。');
        else await replaceProject(workspace.project,'打开快照「'+version.name+'」',operation);
        if(root.isConnected)closeDialog();
        toast('已打开快照，继续编辑不会覆盖原版本');
      }else{
        if(!(await downloadProject({...workspace.project,name:version.name})).canceled)toast('已导出可编辑场景');
      }
    });
  };
  run('正在读取工程管理…',list);
}

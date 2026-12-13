import {icon} from './icons.js';
import {reservedFolderPart} from './folder-project.js';
import {versionLabel,releaseHistoryHTML} from './releases.js';
import {openContextMenu,isContextMenuOpen} from './context-menu.js';

const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const when=iso=>Number.isFinite(Date.parse(iso))?date.format(new Date(iso)):'—';
const examples=[
  ['pmOpenDemo','月铃 · 枫庭连舞','逐帧动画、连击节奏与动态场景'],
  ['pmOpenWindbell','风铃 · 云上引风','骨骼、换图与衣摆蒙皮'],
  ['pmOpenLayered','SELENE · 分层角色','支撑脚、骨骼绑定与三套外观'],
  ['pmOpenProperties','能量脉冲 · 属性动画','粒子发射速率与透明度曲线'],
  ['pmOpenSlash','刀光与粒子','挂点、拖尾与发射时段'],
  ['pmOpenNight','月蚀礼拜堂','多层场景与环境循环'],
  ['pmOpenSeal','星仪分层','叠加图层与旋转动画'],
  ['pmOpenSword','SELENE · 动作特效','角色与跟随特效']
];
const action=(id,glyph,label,style='')=>`<button type="button" id="${id}" class="pm-action ${style}">${icon(glyph,17)}${label}</button>`;

export function showProjectManager(host,{projects,controller,folders,initial,finish,demos,importFiles,legacy,toast}){
  const current=controller.ready?controller.projectKey():null;
  const $=id=>host.querySelector('#'+id);
  host.innerHTML=`<div class="pm-shell">
    <aside class="pm-sidebar">
      <div class="pm-brand"><img src="./assets/app-icon.svg" width="49" height="49" alt=""><img src="./assets/wordmark.svg" width="136" alt="KuroNeko Motion"></div>
      <div class="pm-start-actions">${action('pmNewToggle','plus','新建工程','pm-primary')}${folders?action('pmOpenFolder','folder','打开工程…','pm-outline'):''}</div>
      <nav aria-label="工程管理">${action('pmRecent','scene','最近项目')}${action('pmExamples','layers','示例工程')}</nav>
      <div class="pm-sidebar-bottom">${current?action('pmClose','arrow-right','返回编辑器','pm-outline'):''}<button type="button" id="pmHistory" title="版本与更新记录">${escape(versionLabel)}<small>更新记录</small></button></div>
    </aside>
    <main class="pm-main">
      <section id="pmRecentPage" class="pm-page">
        <header><h1>最近项目 <span id="pmCount"></span></h1>
          <label class="pm-search">${icon('search',16)}<input id="pmSearch" type="search" placeholder="搜索名称或路径" aria-label="搜索工程名称或路径" autocomplete="off" spellcheck="false"></label>
        </header>
        <div class="pm-columns"><button data-pm-sort="name">工程名称与位置</button><span>场景</span><button data-pm-sort="savedAt">最近使用</button><span></span></div>
        <div class="pm-projects" id="pmProjects" aria-label="最近项目列表"></div>
        <footer>${icon('folder',15)}${folders?'打开已有工程时，请选择工程目录中的 project.kuro。':'工程保存在当前浏览器中，可导出完整项目备份。'}</footer>
      </section>
      <section id="pmExamplePage" class="pm-page" hidden>
        <header><h1>示例工程</h1></header><p>选择示例后新建工程。场景和素材会复制到新工程中，修改只保存在你的工程里。</p>
        <div class="pm-gallery">${examples.map(([id,name,desc],i)=>`<button class="pm-example" id="${id}"><span aria-hidden="true" style="background-position:${i%4*100/3}% ${Math.floor(i/4)*100}%"></span><span><strong>${name}</strong><small>${desc}</small></span>${icon('chevron-right',16)}</button>`).join('')}</div>
      </section>
      <section id="pmCreateForm" class="pm-page" hidden>
        <header><h1>新建工程</h1></header>
        <form class="pm-form">
          <label for="pmNewName">工程名称</label><input class="input" id="pmNewName" value="未命名工程" maxlength="80" autocomplete="off" required>
          ${folders?`<label for="pmDestination">工程路径</label><div id="pmDirectory"><textarea id="pmDestination" class="input" rows="1" readonly placeholder="请选择工程的上级目录" aria-describedby="pmPathHint"></textarea><button type="button" class="btn secondary" id="pmChooseParent">${icon('folder',16)}浏览…</button></div>
          <p id="pmPathHint">将在所选位置创建与工程同名的文件夹。</p>`:''}
          <span id="pmSourceLabel" hidden></span><div id="pmSource" hidden></div>
          <div class="pm-form-actions"><button type="button" id="pmCancel" class="btn ghost">取消</button><button class="btn primary" id="pmCreateConfirm">创建并打开</button></div>
        </form>
      </section>
      <section id="pmHistoryPage" class="pm-page" hidden><header><h1 tabindex="-1">版本与更新记录</h1></header>${releaseHistoryHTML(escape)}</section>
      <div class="pm-feedback" id="pmFeedback" role="status" hidden></div>
    </main>
  </div>`;
  let page,sort='savedAt',direction=-1,parent=null,selected=null,visible=[],pending=false,example=null,files=null;
  const list=$('pmProjects'),search=$('pmSearch'),feedback=$('pmFeedback');
  function section(name){
    page=name;feedback.hidden=true;
    for(const [id,view,key] of [['pmRecent','pmRecentPage','recent'],['pmExamples','pmExamplePage','examples'],['pmNewToggle','pmCreateForm','new'],['pmHistory','pmHistoryPage','history']]){
      $(view).hidden=name!==key;$(id).setAttribute('aria-pressed',String(name===key));
    }
    if(name==='new')$('pmNewName').select();
    else if(name==='examples')$(example?.[0]||'pmOpenDemo').focus();
    else if(name==='history')$('pmHistoryPage').querySelector('h1').focus();
    else search.focus();
  }
  async function run(task){
    if(pending)return;
    pending=true;host.setAttribute('aria-busy','true');feedback.hidden=false;feedback.dataset.error='false';feedback.textContent='正在处理…';
    try{await task();}
    catch(error){toast(error.message||String(error),true);}
    finally{pending=false;host.removeAttribute('aria-busy');if(feedback.textContent==='正在处理…')feedback.hidden=true;}
  }
  function open(id){
    return run(async()=>{if(id===current||await controller.switchProject(id))finish();});
  }
  function more(item,x,y){
    const items=[{label:item.id===current?'继续编辑':'打开工程',action:()=>open(item.id)}];
    if(item.folder)items.push({label:'在资源管理器中打开',action:()=>folders.revealRecent(item.id)},
      {label:'复制工程路径',action:async()=>{await navigator.clipboard.writeText(item.path);toast('已复制工程路径');}});
    if(item.id!==current)items.push({separator:true},{label:item.folder?'从最近项目移除':'删除本机工程…',danger:!item.folder,action:()=>{
      const remove=()=>run(async()=>{
        await controller.deleteProject(item.id);projects=projects.filter(p=>p!==item);selected=null;paint();
        toast(item.folder?'已从最近项目移除，工程文件已保留':'已删除本机工程');
      });
      if(item.folder)return remove();
      feedback.hidden=false;
      feedback.innerHTML=`<span>永久删除「${escape(item.name)}」及其本机草稿？</span><button class="btn secondary" id="pmKeep">取消</button><button class="btn danger" id="pmRemove">确认删除</button>`;
      $('pmKeep').onclick=()=>{feedback.hidden=true;};$('pmKeep').focus();$('pmRemove').onclick=remove;
    }});
    openContextMenu({x,y,label:item.name,items});
  }
  function paint(){
    const query=search.value.trim().toLocaleLowerCase();
    visible=projects.filter(p=>[p.name,p.path].join(' ').toLocaleLowerCase().includes(query))
      .sort((a,b)=>direction*String(a[sort]||'').localeCompare(String(b[sort]||''),'zh-CN',{numeric:true}));
    $('pmCount').textContent=visible.length;
    for(const button of host.querySelectorAll('[data-pm-sort]'))button.dataset.direction=sort===button.dataset.pmSort?(direction===1?'↑':'↓'):'';
    const match=visible.find(p=>p.id===selected)||visible[0];selected=match?.id;
    list.innerHTML=visible.map((p,index)=>{
      const name=escape(p.name||'未命名工程'),active=p.id===current;
      return `<div class="pm-row${active?' is-current':''}" data-pm-row="${escape(p.id)}" data-index="${index}">
        <button class="pm-open" data-pm-open="${escape(p.id)}" title="${escape(p.path||p.name)}" tabindex="${selected===p.id?0:-1}">
          ${icon(p.folder?'folder':'scene',20)}<span class="pm-row-info"><strong>${name}</strong><small>${escape(p.path||'当前浏览器')}</small></span>
          ${active?'<span class="pm-current">当前</span>':''}<span class="pm-count">${p.assetCount}</span><time>${when(p.savedAt)}</time>
        </button><button class="icon-btn pm-more" aria-haspopup="menu" aria-label="${name} 的更多操作">${icon('more',17)}</button></div>`;
    }).join('')||`<div class="pm-blank">${icon(projects.length?'search':'folder',36)}<h2>${projects.length?'没有匹配的工程':'还没有最近项目'}</h2>
      <p>${projects.length?'换个关键词或清除筛选。':'新建一个空白工程，或从示例开始。'}</p>
      <button class="btn secondary" id="pmBlankAction">${projects.length?'清除筛选':'浏览示例工程'}</button></div>`;
    if($('pmBlankAction'))$('pmBlankAction').onclick=()=>{if(!projects.length)return section('examples');search.value='';paint();search.focus();};
    if(legacy&&!projects.length){
      const button=document.createElement('button');button.className='btn ghost';button.textContent='恢复旧版工作区';button.onclick=()=>run(legacy);list.querySelector('.pm-blank').append(button);
    }
  }
  list.onclick=event=>{
    const row=event.target.closest('[data-index]');if(!row)return;
    const item=visible[row.dataset.index];selected=item.id;
    if(event.target.closest('.pm-more')){const b=event.target.closest('button').getBoundingClientRect();more(item,b.left,b.bottom);}
    else void open(item.id);
  };
  list.oncontextmenu=event=>{
    const row=event.target.closest('[data-index]');if(!row)return;event.preventDefault();more(visible[row.dataset.index],event.clientX,event.clientY);
  };
  search.oninput=paint;
  for(const button of host.querySelectorAll('[data-pm-sort]'))button.onclick=()=>{
    const key=button.dataset.pmSort;direction=sort===key?-direction:key==='name'?1:-1;sort=key;paint();
  };
  $('pmRecent').onclick=()=>section('recent');$('pmCancel').onclick=()=>section(example?'examples':'recent');
  $('pmNewToggle').onclick=()=>create();$('pmExamples').onclick=()=>section('examples');
  $('pmHistory').onclick=()=>section('history');
  if(current)$('pmClose').onclick=finish;
  const name=()=>$('pmNewName').value.trim();
  function destination(){
    const invalid=!name()||folders&&(/[\\/:*?"<>|]|[.]$/.test(name())||reservedFolderPart.test(name()));
    $('pmNewName').setCustomValidity(invalid?'请输入有效的工程名称，避开系统保留名称和路径分隔符。':'');
    $('pmCreateConfirm').disabled=!!(folders&&!parent);
    if(folders){
      const field=$('pmDestination');
      field.value=field.title=parent?parent.path.replace(/[\\/]$/,'')+(parent.path.includes('\\')?'\\':'/')+name():'';
      $('pmPathHint').textContent=parent?'将在此目录创建 project.kuro 和资源文件。':'将在所选位置创建与工程同名的文件夹。';
    }
  }
  function create(template=null,dropped=null){
    example=template;files=dropped;
    $('pmNewName').value=example?.[1]||files?.[0].name.replace(/(?:\.(?:atelier-project|atelier|recovery))?\.[^.]+$/i,'').slice(0,80)||'未命名工程';
    $('pmSourceLabel').hidden=$('pmSource').hidden=!example&&!files;
    $('pmSourceLabel').textContent=example?'初始示例':'创建后导入';
    $('pmSource').textContent=example?.[1]||(files?files[0].name+(files.length>1?' 等 '+files.length+' 个文件':''):'');
    section('new');destination();
  }
  $('pmNewName').oninput=()=>{feedback.hidden=true;destination();};
  if(folders){
    $('pmOpenFolder').onclick=()=>run(async()=>{if(await controller.openFolder())finish();});
    $('pmChooseParent').onclick=()=>run(async()=>{parent=await folders.chooseParent()||parent;destination();});
    $('pmDestination').onclick=()=>$('pmChooseParent').click();
  }
  $('pmCreateForm').querySelector('form').onsubmit=event=>{
    event.preventDefault();
    if(folders&&!parent)return;
    void run(async()=>{
      const id=example?.[0];
      if(!await controller.createNewProject({name:name(),loadScene:demos[id],parentToken:parent?.token}))return;
      finish(id);
      if(files)await importFiles(files);
    });
  };
  for(const item of examples)$(item[0]).onclick=()=>create(item);
  host.onkeydown=event=>{
    if(event.isComposing||isContextMenuOpen())return;
    if(pending){event.preventDefault();return;}
    const key=event.key;
    if(key==='Escape'){
      if(!feedback.hidden)feedback.hidden=true;
      else if(page==='new')$('pmCancel').click();
      else if(page!=='recent')section('recent');
      else if(search.value){search.value='';paint();}
      else if(current&&!pending)finish();
    }else if(event.ctrlKey&&key.toLowerCase()==='n')create();
    else if(event.ctrlKey&&key.toLowerCase()==='o'&&folders)$('pmOpenFolder').click();
    else if(event.ctrlKey&&key.toLowerCase()==='f'){section('recent');search.focus();search.select();}
    else if(page==='recent'&&event.target===search&&key==='Enter'&&selected)void open(selected);
    else if(page==='recent'&&(event.target===search||list.contains(event.target))&&['ArrowDown','ArrowUp'].includes(key)&&visible.length){
      const buttons=[...list.querySelectorAll('[data-pm-open]')];
      const i=buttons.indexOf(event.target),next=i<0?0:Math.max(0,Math.min(buttons.length-1,i+(key==='ArrowUp'?-1:1)));
      buttons.forEach((b,j)=>{b.tabIndex=next===j?0:-1;});selected=visible[next].id;buttons[next].focus();
    }else return;
    event.preventDefault();event.stopPropagation();
  };
  paint();section(initial);destination();
  return input=>run(async()=>{
    const dropped=await input;
    if(!dropped.length)throw Error('没有找到可导入的文件。');
    if(dropped.some(file=>/\.kuro$/i.test(file.name)))throw Error('请通过「打开工程」选择已有的 project.kuro。');
    create(null,dropped);
  });
}

import {openContextMenu,closeContextMenu} from './context-menu.js';
import {icon} from './icons.js';
import {workspacePanels,workspaceLayoutNameLimit} from './workspace-layout.js';

// A presentation adapter for the editor's existing actions. This is deliberately
// separate from the document model: menus never mutate project data themselves.
export const DENSITY_KEY='atelier-motion.ui-density';
export function normalizeDensity(value){return value==='comfortable'?'comfortable':'compact';}
export function filterCommands(commands,query=''){
  const words=String(query).trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter(command=>words.every(word=>[command.label,command.group,command.submenu,command.keywords,command.shortcut].filter(Boolean).join(' ').toLocaleLowerCase().includes(word)));
}
export function commandAvailability(command,{writable=true,element=null}={}){
  if(command.mutates&&!writable)return{disabled:true,reason:'当前工程暂不可编辑'};
  if(command.enabled&& !command.enabled())return{disabled:true,reason:command.reason||'当前选择不适用'};
  if(command.selector&&(!element||element.disabled))return{disabled:true,reason:element?.title||'当前状态不可用'};
  return{disabled:false,reason:''};
}

export function createDesktopShell({workspace,canEdit=()=>true,toast=()=>{},extraCommands=[],modal,closeDialog}={}){
  const $=id=>document.getElementById(id),root=document.documentElement,bar=$('appMenuBar');
  let density='compact';try{density=normalizeDensity(localStorage.getItem(DENSITY_KEY));}catch{}
  function setDensity(value){density=normalizeDensity(value);root.dataset.uiDensity=density;try{localStorage.setItem(DENSITY_KEY,density);}catch{}window.dispatchEvent(new Event('resize'));}
  setDensity(density);
  function saveLayoutDialog(){
    if($('dialogRoot')?.firstElementChild)return;
    modal('保存工作区布局',`<form id="workspaceLayoutForm"><label class="field"><span>布局名称</span>
      <input id="workspaceLayoutName" class="input" maxlength="${workspaceLayoutNameLimit}" required autocomplete="off"></label>
      <p id="workspaceLayoutError" class="help-text" role="alert" hidden></p></form>`,
    '<button type="button" class="btn ghost" id="workspaceLayoutCancel">取消</button><button type="submit" class="btn primary" form="workspaceLayoutForm">保存布局</button>');
    const form=$('workspaceLayoutForm');if(!form)return;
    const input=$('workspaceLayoutName'),errorMessage=$('workspaceLayoutError');
    $('workspaceLayoutCancel').onclick=closeDialog;
    form.onsubmit=event=>{
      event.preventDefault();
      try{workspace.saveNamedLayout(input.value);}
      catch(error){errorMessage.textContent=error.message;errorMessage.hidden=false;input.focus();return;}
      closeDialog();toast('已保存工作区布局');
    };
    input.focus();
  }
  const button=(id,label,group,options={})=>({id,label,group,selector:'#'+id,...options});
  const commands=[
    button('createPipelineBtn','新建场景…','文件',{shortcut:'Ctrl N',keywords:'new node preset character effect scene',mutates:true}),
    button('saveBtn','保存当前场景','文件',{section:1,shortcut:'Ctrl S',keywords:'save 保存',mutates:true}),
    button('fileName','重命名当前场景…','文件',{section:2,mutates:true}),
    button('sceneSettingsBtn','场景信息…','文件',{section:2}),
    button('importBtn','添加图片节点…','文件',{section:4,submenu:'导入',keywords:'import png',mutates:true}),
    button('exportBtn','导出场景…','文件',{section:5,keywords:'export runtime 导出 PNG 图片 Godot JSON 精灵图 序列帧'}),
    button('undoBtn','撤销','编辑',{shortcut:'Ctrl Z',mutates:true}),
    button('redoBtn','重做','编辑',{shortcut:'Ctrl Shift Z',mutates:true}),
    button('manageAppearanceBtn','管理外观与换皮…','编辑',{section:1,keywords:'skin 战损 皮肤',mutates:true}),
    button('drawOrderBtn','绘制顺序…','编辑',{section:1,keywords:'遮挡 排序 图层',mutates:true}),
    button('addPartBtn','添加节点…','节点',{keywords:'node 骨骼 图片 网格 分组',mutates:true}),
    button('instanceSceneBtn','实例化子场景…','节点',{keywords:'instance 引用 嵌套',mutates:true}),
    button('insertEffectBtn','添加特效…','节点',{keywords:'particle emitter trail 粒子 发射器 刀光',mutates:true}),
    button('newAnimationBtn','新建动作…','动画',{keywords:'animation 动画',mutates:true}),
    button('manageClip','动作设置…','动画',{mutates:true}),
    button('playBtn','播放 / 暂停','动画',{section:1,shortcut:'Space'}),
    button('enterAnimateBtn','切换动画预览','动画',{section:1}),
    button('autoKeyBtn','切换录制','动画',{section:2,mutates:true}),
    button('addKeyBtn','记录当前姿势','动画',{section:2,shortcut:'K',mutates:true}),
    button('motionReviewBtn','姿势对照…','动画',{section:3}),
    button('topSeeds','动作起稿…','动画',{section:3,keywords:'animation',mutates:true}),
    button('topCut','精细拆层…','工具',{keywords:'layer 拆图',mutates:true}),
    button('topRepair','关节补绘…','工具',{keywords:'edge repair',mutates:true}),
    button('topRig','快速绑定…','工具',{section:1,keywords:'bone rig 骨骼',mutates:true}),
    button('topSkin','柔性蒙皮…','工具',{section:1,keywords:'weight mesh 网格 权重',mutates:true}),
    button('fitBtn','适应画布','视图',{shortcut:'Home',keywords:'frame fit'}),
    button('bonesToggle','骨骼控制点','视图',{section:1,keywords:'bone'}),
    button('meshToggle','变形网格','视图',{section:1,keywords:'mesh'}),
    button('bgToggle','透明棋盘背景','视图',{section:1,keywords:'checker'}),
    button('onionToggle','前后帧叠影','视图',{section:2,submenu:'叠影',keywords:'onion skin'}),
    button('onionSettingsBtn','叠影设置…','视图',{section:2,submenu:'叠影'}),
    button('trajectoryToggle','运动轨迹','视图',{section:2}),
    button('sceneCheckBtn','实机预览…','视图',{section:3}),
    button('wsFocusBtn','专注画布 / 还原','视图',{section:3,shortcut:'Shift F'}),
    ...Object.entries(workspacePanels).map(([id,panel])=>({id:'panel.'+id,label:id==='hierarchy'?'场景树':id==='animation'?'动画时间轴':panel.title,group:'窗口',submenu:'面板',
      section:id.startsWith('ai')?2:['hierarchy','inspector','resources','animation','tools'].includes(id)?0:1,
       keywords:id==='ai-settings'?'provider 模型 API 服务':'',checked:()=>!workspace.getLayout().hidden.includes(id),run:()=>workspace.focusPanel(id)})),
    ...[['standard','标准布局'],['animation','动画布局'],['scene','场景布局']].map(([preset,label])=>({id:'layout.'+preset,label,section:3,group:'窗口',submenu:'工作区布局',checked:()=>workspace.getLayout().preset===preset,run:()=>workspace.setPreset(preset)})),
    {id:'density.compact',label:'紧凑间距',section:3,group:'窗口',submenu:'界面密度',run:()=>setDensity('compact'),checked:()=>density==='compact'},
    {id:'density.comfortable',label:'舒适间距',section:3,group:'窗口',submenu:'界面密度',run:()=>setDensity('comfortable'),checked:()=>density==='comfortable'},
    button('helpBtn','使用指南与快捷键…','帮助',{keywords:'help 文档'}),
    {id:'commands',label:'搜索命令…',group:'帮助',shortcut:'Ctrl Shift P',run:()=>openPalette()},
    ...extraCommands
  ];
  const layoutCommand={group:'窗口',submenu:'工作区布局'};
  const getCommands=()=>[
    ...commands,
    ...(workspace.listNamedLayouts?.()||[]).map(name=>({id:'layout.named.'+name,label:name,section:4,...layoutCommand,run:()=>workspace.applyNamedLayout(name)})),
    ...(modal&&closeDialog?[{id:'layout.save',label:'保存当前布局…',section:5,...layoutCommand,run:saveLayoutDialog}]:[])
  ];
  const findElement=command=>command.selector?document.querySelector(command.selector):null;
  function availability(command){return commandAvailability(command,{writable:canEdit(),element:findElement(command)});}
  function invoke(command){
    const status=availability(command);if(status.disabled){toast(status.reason,true);return false;}
    // Keep file-input clicks in the original user gesture.
    if(command.run)Promise.resolve(command.run()).catch(error=>toast(error.message||String(error),true));else findElement(command).click();return true;
  }
  let menuIndex=-1,menuElement=null,menuObserver=null,palette=null,previousFocus=null,results=[],activeIndex=0;
  const menuButtons=[];
  function resetMenu(){menuIndex=-1;menuElement=null;menuObserver?.disconnect();menuObserver=null;menuButtons.forEach(button=>button.setAttribute('aria-expanded','false'));}
  function showMenu(index){
    closeContextMenu({restoreFocus:false});resetMenu();
    const trigger=menuButtons[index],group=trigger.textContent,bounds=trigger.getBoundingClientRect();
    menuIndex=index;trigger.setAttribute('aria-expanded','true');
    const items=[],branches=new Map(),sections=new Map();
    function append(list,row,section){
      if(list.length&&sections.get(list)!==section)list.push({separator:true});
      sections.set(list,section);list.push(row);
    }
    for(const command of getCommands().filter(c=>c.group===group).sort((a,b)=>(a.section||0)-(b.section||0))){
      const {section=0,submenu}=command;
      if(submenu&&!branches.has(submenu)){
        const children=[];branches.set(submenu,children);append(items,{label:submenu,children},section);
      }
      const pressed=findElement(command)?.getAttribute('aria-pressed');
      const checked=command.checked?.()??(pressed==null?undefined:pressed==='true');
      append(branches.get(submenu)||items,{label:command.label,shortcut:command.shortcut,checked,...availability(command),action:()=>invoke(command)},section);
    }
    menuElement=openContextMenu({x:bounds.left,y:bounds.bottom+1,label:group,items,menuClass:'dcc-app-menu',ignoreOutside:target=>bar?.contains(target)});
    menuObserver=new MutationObserver(()=>{if(!menuElement?.isConnected)resetMenu();});menuObserver.observe(document.body,{childList:true});
  }
  for(const group of ['文件','编辑','项目','节点','动画','工具','视图','窗口','帮助']){
    const trigger=document.createElement('button'),index=menuButtons.length;
    trigger.type='button';trigger.className='dcc-menu-trigger';trigger.textContent=group;trigger.setAttribute('role','menuitem');trigger.setAttribute('aria-haspopup','menu');trigger.setAttribute('aria-expanded','false');
    // Top-level triggers handle their own toggle, including pointerdown/click
    // microtasks. Other outside targets still dismiss the shared context menu.
    trigger.onclick=()=>{if(menuIndex===index){closeContextMenu();resetMenu();}else showMenu(index);};
    trigger.onpointerenter=()=>{if(menuIndex>=0&&menuIndex!==index)showMenu(index);};
    trigger.onkeydown=event=>{if(['Enter',' ','ArrowDown'].includes(event.key)){event.preventDefault();showMenu(index);}};
    menuButtons.push(trigger);bar?.append(trigger);
  }
  function closePalette({restoreFocus=true}={}){
    if(!palette)return;palette.remove();palette=null;results=[];
    if(restoreFocus&&previousFocus?.isConnected)previousFocus.focus({preventScroll:true});
  }
  function chooseResult(index){
    const command=results[index];if(!command||availability(command).disabled)return;
    closePalette();try{invoke(command);}catch(error){toast(error.message||String(error),true);}
  }
  function highlight(){
    const input=palette.querySelector('input');
    palette.querySelectorAll('[role=option]').forEach((row,index)=>{const active=index===activeIndex;row.setAttribute('aria-selected',String(active));if(active){input.setAttribute('aria-activedescendant',row.id);row.scrollIntoView({block:'nearest'});}});
    if(!results.length)input.removeAttribute('aria-activedescendant');
  }
  function renderResults(query){
    results=filterCommands(getCommands().filter(command=>command.id!=='commands'),query);activeIndex=0;
    const list=palette.querySelector('[role=listbox]');list.replaceChildren();
    for(const [index,command] of results.entries()){
      const status=availability(command),row=document.createElement('div');row.className='dcc-command-row';row.id='dcc-command-'+index;row.setAttribute('role','option');row.setAttribute('aria-disabled',String(status.disabled));
      const group=document.createElement('span');group.className='dcc-command-group';group.textContent=command.group;
      const label=document.createElement('span');label.className='dcc-command-label';label.textContent=command.label;
      const hint=document.createElement('kbd');hint.textContent=status.disabled?'不可用':command.shortcut||'';
      row.append(group,label,hint);if(status.reason)row.title=status.reason;
      row.onpointerdown=event=>event.preventDefault();row.onclick=()=>chooseResult(index);row.onpointermove=()=>{activeIndex=index;highlight();};list.append(row);
    }
    if(!results.length){const empty=document.createElement('div');empty.className='dcc-command-empty';empty.textContent='没有匹配的命令';list.append(empty);}
    palette.querySelector('.dcc-command-count').textContent=results.length+' 个命令';highlight();
  }
  function openPalette(){
    if(palette){palette.querySelector('input').focus();return;}
    if($('dialogRoot')?.firstElementChild||$('app')?.inert)return;
    closeContextMenu();resetMenu();previousFocus=document.activeElement;
    palette=document.createElement('div');palette.className='dcc-command-backdrop';
    palette.innerHTML='<section class="dcc-command-palette" role="dialog" aria-modal="true" aria-label="搜索编辑器命令"><label class="dcc-command-search">'+icon('search')+'<input type="search" role="combobox" aria-label="搜索编辑器命令" aria-expanded="true" aria-autocomplete="list" aria-controls="dcc-command-results" placeholder="输入命令名称，例如：蒙皮、粒子、资源库" autocomplete="off"><kbd>Esc</kbd></label><div id="dcc-command-results" role="listbox" aria-label="编辑器命令"></div><footer><span class="dcc-command-count"></span><span>↑ ↓ 选择　Enter 执行　Esc 关闭</span></footer></section>';
    palette.onpointerdown=event=>{if(event.target===palette)closePalette();};document.body.append(palette);
    const input=palette.querySelector('input');input.oninput=()=>renderResults(input.value);renderResults('');input.focus();
  }
  function keyboard(event){
    if(event.isComposing||$('projectStartupScreen')?.dataset.active==='true')return;
    if(palette){
      event.stopImmediatePropagation();
      if((event.ctrlKey||event.metaKey)&&['s','p'].includes(event.key.toLowerCase())){
        event.preventDefault();if(event.shiftKey&&event.key.toLowerCase()==='p')closePalette();
      }else if(event.key==='Escape'){event.preventDefault();closePalette();}
      else if(event.key==='Tab'){event.preventDefault();palette.querySelector('input').focus();}
      else if(['ArrowDown','ArrowUp'].includes(event.key)){
        event.preventDefault();activeIndex=results.length?(activeIndex+(event.key==='ArrowDown'?1:-1)+results.length)%results.length:0;highlight();
      }else if(event.key==='Enter'){event.preventDefault();chooseResult(activeIndex);}
      return;
    }
    if((event.ctrlKey||event.metaKey)&&event.shiftKey&&event.key.toLowerCase()==='p'){
      event.preventDefault();event.stopImmediatePropagation();openPalette();return;
    }
    if(menuIndex>=0&&['ArrowLeft','ArrowRight'].includes(event.key)){
      if(event.key==='ArrowRight'&&event.target.getAttribute('aria-haspopup')==='menu'||event.key==='ArrowLeft'&&menuElement.querySelector('[aria-expanded=true]'))return;
      event.preventDefault();event.stopImmediatePropagation();showMenu((menuIndex+(event.key==='ArrowRight'?1:-1)+menuButtons.length)%menuButtons.length);
    }else if(event.key==='F10'&&!event.shiftKey&&!event.ctrlKey&&!event.metaKey&&!$('dialogRoot')?.firstElementChild&&!$('app')?.inert){
      event.preventDefault();event.stopImmediatePropagation();showMenu(0);
    }
  }
  document.addEventListener('keydown',keyboard,true);
  $('commandPaletteBtn')?.addEventListener('click',openPalette);
  return{openPalette,setDensity,getDensity:()=>density,get commands(){return getCommands();},invoke,destroy(){closePalette();closeContextMenu();resetMenu();document.removeEventListener('keydown',keyboard,true);$('commandPaletteBtn')?.removeEventListener('click',openPalette);menuButtons.forEach(button=>button.remove());}};
}

import {openContextMenu,closeContextMenu} from './context-menu.js';
import {icon} from './icons.js';
import {workspacePanels} from './workspace-layout.js';

// A presentation adapter for the editor's existing actions. This is deliberately
// separate from the document model: menus never mutate project data themselves.
export const DENSITY_KEY='atelier-motion.ui-density';
export function normalizeDensity(value){return value==='comfortable'?'comfortable':'compact';}
export function filterCommands(commands,query=''){
  const words=String(query).trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter(command=>words.every(word=>[command.label,command.group,command.keywords,command.shortcut].filter(Boolean).join(' ').toLocaleLowerCase().includes(word)));
}
export function commandAvailability(command,{writable=true,element=null}={}){
  if(command.mutates&&!writable)return{disabled:true,reason:'当前工程暂不可编辑'};
  if(command.enabled&& !command.enabled())return{disabled:true,reason:command.reason||'当前选择不适用'};
  if(command.selector&&(!element||element.disabled))return{disabled:true,reason:element?.title||'当前状态不可用'};
  return{disabled:false,reason:''};
}

export function createDesktopShell({workspace,canEdit=()=>true,toast=()=>{},extraCommands=[]}={}){
  const $=id=>document.getElementById(id),root=document.documentElement,bar=$('appMenuBar');
  let density='compact';try{density=normalizeDensity(localStorage.getItem(DENSITY_KEY));}catch{}
  function setDensity(value){density=normalizeDensity(value);root.dataset.uiDensity=density;try{localStorage.setItem(DENSITY_KEY,density);}catch{}window.dispatchEvent(new Event('resize'));}
  setDensity(density);
  const button=(id,label,group,options={})=>({id,label,group,selector:'#'+id,...options});
  const commands=[
    button('createPipelineBtn','新建预设…','文件',{shortcut:'Ctrl N',keywords:'new node preset character effect scene',mutates:true}),
    button('shelfBtn','项目资源','文件',{keywords:'project assets 资源 目录'}),
    button('importBtn','导入图片 / 工程…','文件',{keywords:'import png json psd',mutates:true}),
    button('saveBtn','保存当前预设','文件',{shortcut:'Ctrl S',keywords:'save 保存',mutates:true}),
    button('exportBtn','导出到 Godot / 图片…','文件',{keywords:'export runtime 导出'}),
    button('fileName','重命名当前预设…','文件',{mutates:true}),
    button('undoBtn','撤销','编辑',{shortcut:'Ctrl Z',mutates:true}),
    button('redoBtn','重做','编辑',{shortcut:'Ctrl Shift Z',mutates:true}),
    button('sceneSettingsBtn','预设设置…','编辑',{keywords:'尺寸 根节点 类型 canvas',mutates:true}),
    button('manageAppearanceBtn','管理外观 / 换皮','编辑',{keywords:'skin 战损 皮肤',mutates:true}),
    button('drawOrderBtn','绘制顺序…','编辑',{keywords:'遮挡 排序 图层',mutates:true}),
    button('addPartBtn','添加节点…','创建',{keywords:'node 骨骼 图片 网格 分组',mutates:true}),
    button('instanceSceneBtn','实例化预设…','创建',{keywords:'instance 引用 嵌套',mutates:true}),
    button('insertEffectBtn','添加特效…','创建',{keywords:'particle emitter trail 粒子 发射器 刀光',mutates:true}),
    button('newAnimationBtn','新建动作…','创建',{keywords:'animation 动画',mutates:true}),
    button('topCut','精细拆层…','工具',{keywords:'layer 拆图',mutates:true}),
    button('topRepair','关节补绘…','工具',{keywords:'edge repair',mutates:true}),
    button('topRig','快速绑定…','工具',{keywords:'bone rig 骨骼',mutates:true}),
    button('topSkin','柔性蒙皮…','工具',{keywords:'weight mesh 网格 权重',mutates:true}),
    button('topSeeds','动作起稿…','工具',{keywords:'animation',mutates:true}),
    button('settingsBtn','AI 服务设置…','工具',{keywords:'provider 模型 API'}),
    button('fitBtn','适应画布','视图',{shortcut:'Home',keywords:'frame fit'}),
    button('bonesToggle','切换骨骼控制点','视图',{keywords:'bone'}),
    button('meshToggle','切换网格显示','视图',{keywords:'mesh'}),
    button('bgToggle','切换透明背景','视图',{keywords:'checker'}),
    button('onionToggle','切换前后帧叠影','视图',{keywords:'onion skin'}),
    button('onionSettingsBtn','叠影设置…','视图'),
    button('trajectoryToggle','切换武器轨迹','视图'),
    button('motionReviewBtn','姿势对照…','视图'),
    button('sceneCheckBtn','实机预览…','视图'),
    ...Object.entries(workspacePanels).map(([id,panel])=>({id:'panel.'+id,label:panel.title,group:'窗口',run:()=>workspace.focusPanel(id)})),
    {id:'layout.standard',label:'布局：标准',group:'窗口',run:()=>workspace.setPreset('standard')},
    {id:'layout.animation',label:'布局：动画',group:'窗口',run:()=>workspace.setPreset('animation')},
    {id:'layout.scene',label:'布局：场景',group:'窗口',run:()=>workspace.setPreset('scene')},
    {id:'density.compact',label:'界面密度：紧凑',group:'窗口',run:()=>setDensity('compact')},
    {id:'density.comfortable',label:'界面密度：舒适',group:'窗口',run:()=>setDensity('comfortable')},
    button('wsFocusBtn','专注画布 / 还原','窗口',{shortcut:'Shift F'}),
    button('helpBtn','使用指南与快捷键…','帮助',{keywords:'help 文档'}),
    {id:'commands',label:'搜索命令…',group:'帮助',shortcut:'Ctrl Shift P',run:()=>openPalette()},
    ...extraCommands
  ];
  const findElement=command=>command.selector?document.querySelector(command.selector):null;
  function availability(command){return commandAvailability(command,{writable:canEdit(),element:findElement(command)});}
  function invoke(command){
    const status=availability(command);if(status.disabled){toast(status.reason,true);return false;}
    // Keep file-input clicks in the original user gesture.
    if(command.run)command.run();else findElement(command).click();return true;
  }
  let menuIndex=-1,menuElement=null,menuObserver=null,palette=null,previousFocus=null,results=[],activeIndex=0;
  const menuButtons=[];
  function resetMenu(){menuIndex=-1;menuElement=null;menuObserver?.disconnect();menuObserver=null;menuButtons.forEach(button=>button.setAttribute('aria-expanded','false'));}
  function showMenu(index){
    closeContextMenu({restoreFocus:false});resetMenu();
    const trigger=menuButtons[index],group=trigger.textContent,bounds=trigger.getBoundingClientRect();
    menuIndex=index;trigger.setAttribute('aria-expanded','true');
    const items=commands.filter(command=>command.group===group).map(command=>({label:command.label,shortcut:command.shortcut,...availability(command),action:()=>invoke(command)}));
    menuElement=openContextMenu({x:bounds.left,y:bounds.bottom+1,label:group,items,ignoreOutside:target=>bar?.contains(target)});menuElement.classList.add('dcc-app-menu');
    menuObserver=new MutationObserver(()=>{if(!menuElement?.isConnected)resetMenu();});menuObserver.observe(document.body,{childList:true});
  }
  for(const group of ['文件','编辑','创建','工具','视图','窗口','帮助']){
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
    results=filterCommands(commands.filter(command=>command.id!=='commands'),query);activeIndex=0;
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
    if(event.isComposing)return;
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
      event.preventDefault();event.stopImmediatePropagation();showMenu((menuIndex+(event.key==='ArrowRight'?1:-1)+menuButtons.length)%menuButtons.length);
    }else if(event.key==='F10'&&!event.shiftKey&&!event.ctrlKey&&!event.metaKey&&!$('dialogRoot')?.firstElementChild&&!$('app')?.inert){
      event.preventDefault();event.stopImmediatePropagation();showMenu(0);
    }
  }
  document.addEventListener('keydown',keyboard,true);
  $('commandPaletteBtn')?.addEventListener('click',openPalette);
  return{openPalette,setDensity,getDensity:()=>density,commands,invoke,destroy(){closePalette();closeContextMenu();resetMenu();document.removeEventListener('keydown',keyboard,true);$('commandPaletteBtn')?.removeEventListener('click',openPalette);menuButtons.forEach(button=>button.remove());}};
}

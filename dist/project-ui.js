import {icon} from './icons.js';
import {openContextMenu} from './context-menu.js';
import {nodeClassName} from './scene-guards.js';
import {markActivation,syncRows} from './ui-rows.js';

export const PROJECT_ASSET_MIME='application/x-atelier-project-asset';
export const PROJECT_FOLDER_MIME='application/x-atelier-project-folder';
const TAB_MIME='application/x-atelier-project-tab';
const VIEW_KEY='atelier-motion-project-view';
const listGlyph='<svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1"/></svg>';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const order=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
const pathOf=value=>String(value||'').replace(/\\/g,'/').replace(/^\/+|\/+$/g,'');
const parentPath=value=>pathOf(value).split('/').slice(0,-1).join('/');
const sceneType=scene=>scene?.bones?.find(node=>!node.parent)?.preset?.type || 'generic';
const typeNames={character:'场景',effect:'场景',scene:'场景',generic:'场景',texture:'纹理',material:'特效材质',reference:'参考图',folder:'文件夹'};
const typeIcon=kind=>({preset:'scene',scene:'scene',texture:'image',material:'layers',reference:'image',folder:'folder'}[kind]||'file');
const rootFolder=project=>Object.values(project?.folders||{}).find(folder=>!pathOf(folder.path))?.id || 'root';
const parentId=(project,folder)=>folder.parentId??(folder.id===rootFolder(project)?null:Object.values(project?.folders||{}).find(value=>pathOf(value.path)===parentPath(folder.path))?.id??rootFolder(project));
const itemKey=item=>`${item.kind}:${item.id}`;
const placeable=item=>item?.kind==='preset'&&item.projectAsset || item?.kind==='texture'&&typeof (item.draft?item.sourceDocumentId:item.sourceAssetId)==='string'&&typeof item.textureId==='string';
const projectShortcut=event=>event.code==='Space'&&!event.shiftKey||
  (event.ctrlKey||event.metaKey)&&(['s','n','o','w','z','y'].includes(event.key.toLowerCase())||event.key==='Tab');

export function projectTabItems(project){
  const tabs=(project?.openTabIds||[]).filter(id=>project.documents?.[id]).map(id=>{
    const document=project.documents[id],asset=project.assets?.[document.assetId];
    return {id,assetId:document.assetId||null,name:document.scene?.name||asset?.name||'未命名场景',path:asset?.path||'',type:sceneType(document.scene),dirty:!!document.dirty,unsaved:!asset,active:id===project.activeDocumentId};
  });
  const byName=new Map();
  for(const tab of tabs){
    if(!byName.has(tab.name))byName.set(tab.name,[]);
    byName.get(tab.name).push(tab);
  }
  for(const group of byName.values()){
    if(group.length<2)continue;
    let drafts=0;
    const folders=group.map(tab=>parentPath(tab.path));
    for(const tab of group){
      const folder=parentPath(tab.path);
      if(tab.unsaved){tab.qualifier='草稿 '+(++drafts);continue;}
      if(!folder){tab.qualifier='根目录';continue;}
      // Keep only the directory suffix needed to distinguish these tabs.
      const parts=folder.split('/');let name=parts.pop();
      while(parts.length&&folders.some(other=>other!==folder&&(other===name||other.endsWith('/'+name))))name=parts.pop()+'/'+name;
      tab.qualifier=name;
    }
  }
  return tabs;
}
export function reorderProjectTabs(ids,movingId,targetId,after=false){
  if(!ids.includes(movingId)||!ids.includes(targetId)||movingId===targetId)return [...ids];
  const next=ids.filter(id=>id!==movingId),index=next.indexOf(targetId)+(after?1:0);
  next.splice(index,0,movingId);return next;
}
export function projectFolderTrail(project,folderId){
  const trail=[],seen=new Set();let current=project?.folders?.[folderId];
  while(current&&!seen.has(current.id)){trail.unshift(current);seen.add(current.id);current=project.folders[parentId(project,current)];}
  return trail;
}
export function projectFolderRows(project,expanded=new Set()){
  const folders=Object.values(project?.folders||{}),rows=[],seen=new Set();
  function visit(folder,depth){
    if(seen.has(folder.id))return;seen.add(folder.id);
    const children=folders.filter(value=>value.id!==folder.id&&parentId(project,value)===folder.id).sort((a,b)=>order.compare(a.name,b.name));
    rows.push({...folder,depth,hasChildren:children.length>0,expanded:expanded.has(folder.id)});
    if(expanded.has(folder.id))for(const child of children)visit(child,depth+1);
  }
  for(const folder of folders.filter(value=>parentId(project,value)===null))visit(folder,0);
  return rows;
}
export function projectAssetItems(project,extras=[]){
  const values=new Map();
  for(const asset of Object.values(project?.assets||{})){
    const scene=asset.scene,rootKind=scene?.bones?.find(node=>!node.parent)?.kind||'group';
    const item={...asset,kind:asset.kind||'preset',type:sceneType(scene),rootKind,nodeCount:scene?.bones?.length||0,animationCount:scene?.animations?.length||0,width:scene?.canvas?.width,height:scene?.canvas?.height,projectAsset:true};
    if(project.session?.covers?.[asset.id])item.cover=project.session.covers[asset.id];
    values.set(itemKey(item),item);
  }
  for(const extra of Array.isArray(extras)?extras:[]){
    if(!extra||typeof extra.id!=='string'||!extra.kind)continue;
    const key=itemKey(extra),existing=values.get(key);
    values.set(key,existing?{...existing,...extra,projectAsset:true}:{...extra,type:extra.type||extra.kind,projectAsset:false});
  }
  return [...values.values()].map(item=>({...item,key:itemKey(item),folderId:item.folderId||Object.values(project?.folders||{}).find(folder=>pathOf(folder.path)===parentPath(item.path))?.id||rootFolder(project)}));
}
export function projectFolderItems(project,folderId,{query='',kind='all',extras=[],sort='name',direction='ascending',items=projectAssetItems(project,extras)}={}){
  const folder=project?.folders?.[folderId];if(!folder)return [];
  const text=String(query).trim().toLocaleLowerCase(),folderPath=pathOf(folder.path);
  const within=item=>!folderPath || pathOf(item.path).startsWith(folderPath+'/');
  const folders=Object.values(project.folders).filter(value=>value.id!==folderId&&(text?within(value):parentId(project,value)===folderId)).map(value=>({...value,kind:'folder',type:'folder',key:'folder:'+value.id}));
  const assets=items.filter(value=>(text?within(value):value.folderId===folderId)&&(kind==='all'||value.kind===kind));
  return [...folders,...assets].filter(item=>!text||`${item.name||''} ${item.path||''} ${item.id} ${typeNames[item.type]||item.type}`.toLocaleLowerCase().includes(text)).sort((a,b)=>{
    if(a.kind==='folder'&&b.kind!=='folder')return -1;if(a.kind!=='folder'&&b.kind==='folder')return 1;
    const value=sort==='type'?order.compare(typeNames[a.type]||a.type,typeNames[b.type]||b.type):order.compare(a.name||a.id,b.name||b.id);
    return value*(direction==='descending'?-1:1)||order.compare(a.path||a.id,b.path||b.id);
  });
}

/** UI owns only navigation/selection. Every project mutation is a host callback.
 * onOpen uses assetId; onActivateDocument/onSave/onSaveAs/onClose use documentId.
 * New/import/saveBranch receive {folderId}.
 * onRename receives {kind:'asset'|'folder',id}. Return false from onClose to cancel
 * a close-others sequence. getAssetItems supplies optional real texture entries.
 */
export function createProjectUI(api={}){
  const {tabsHost,resourcesHost,getProject=()=>null,getActiveScene=()=>null,getAssetItems=()=>[],contextMenu=openContextMenu,toast=()=>{}}=api;
  if(!tabsHost&&!resourcesHost)throw Error('项目界面需要标签栏或资源容器。');
  const doc=(tabsHost||resourcesHost).ownerDocument,controller=new AbortController(),signal=controller.signal;
  let folderId='root',projectId='',selection='',query='',kind='all',view='list',sort='name',direction='ascending',busy=false,destroyed=false,visible=[],tabDrag=null,lastActive='';
  let tabSignature='',resourceSignature='',accessSignature='';
  const expanded=new Set();
  let draggedItem=null;
  const imageStamps=new Map();let nextImageStamp=0;
  try{const saved=doc.defaultView?.localStorage?.getItem(VIEW_KEY);if(saved==='grid')view=saved;}catch(_){}
  const listen=(element,event,callback,options={})=>element?.addEventListener(event,callback,{...options,signal});
  const writable=()=>!busy&&api.canEdit?.()!==false;
  const actionButton=(action,label,glyph,extra='')=>`<button type="button" data-pu-action="${action}" title="${esc(label)}" aria-label="${esc(label)}" ${extra}>${icon(glyph,14)}<span>${esc(label)}</span></button>`;
  const readProject=()=>getProject()||null;
  const folderTitle=path=>api.folderPath?.()?['Assets',path].filter(Boolean).join('/'):path;
  const displayPath=item=>item?.kind==='folder'?folderTitle(item.path):api.displayPath?api.displayPath(item):item?.path||'';
  const findItem=key=>visible.find(item=>item.key===key)||null;
  const snapshot=()=>{const project=readProject();return {project,extras:project?(getAssetItems(project)||[]):[]};};
  function imageStamp(item){
    const source=item.thumbnail||item.src||'',previous=imageStamps.get(item.key);
    if(previous?.source===source)return previous.stamp;
    const stamp=++nextImageStamp;imageStamps.set(item.key,{source,stamp});return stamp;
  }
  // Share the same comparison fields for the whole browser and each row.
  // Store a small image stamp instead of serializing the embedded texture.
  function resourceFields(item){
    return [item.key,item.name,item.path,item.folderId,item.type,item.rootKind,item.nodeCount,item.animationCount,
      item.width,item.height,item.color,item.active,item.draft,item.projectAsset,item.sourceDocumentId,item.sourceAssetId,item.textureId,
      item.kind==='folder'?0:imageStamp(item),item.cover,item.revision];
  }
  function selectElement(host,attribute,value){return [...(host?.querySelectorAll(`[${attribute}]`)||[])].find(element=>element.getAttribute(attribute)===value);}
  async function run(callback,...args){
    if(typeof callback!=='function'||busy||destroyed)return false;
    busy=true;render(true);
    try{return await callback(...args);}catch(error){toast(error?.message||String(error),true);return false;}
    finally{busy=false;if(!destroyed)render(true);}
  }
  function menu(items,label,event){if(!items.length)return;contextMenu({items,label,x:event.clientX??event.x??0,y:event.clientY??event.y??0});}
  function newItems(targetFolder=folderId){
    const items=[];
    if(api.onNew)items.push({label:'新建场景…',disabled:!writable(),action:()=>run(api.onNew,{folderId:targetFolder,saveInResources:true})});
    if(api.onMaterial)items.push({label:'特效材质…',disabled:!writable(),action:()=>api.onMaterial()});
    if(api.onNewFolder)items.push({label:'新建文件夹…',disabled:!writable(),action:()=>run(api.onNewFolder,targetFolder)});
    return items;
  }
  async function copyPath(path){
    try{await doc.defaultView.navigator.clipboard.writeText(path);toast('已复制 · '+path);}
    catch{api.showPath?.(path);}
  }
  function diskItems(item){
    if(!api.folderPath?.())return [];
    // Send only the identity, never a scene payload or a caller-supplied path.
    const {kind,id,sourceAssetId,textureId}=item,target={kind,id,sourceAssetId,textureId};
    const root=api.folderPath();
    return [{label:kind==='folder'?'在资源管理器中打开':'在资源管理器中显示',action:()=>api.onReveal(target)},
      {label:'复制绝对路径',action:async()=>copyPath(await api.itemPath(target))},
      {label:'复制项目相对路径',action:async()=>copyPath((await api.itemPath(target)).slice(root.length+1).replaceAll('\\','/'))}];
  }
  function assetMenu(item,event){
    const items=[],project=readProject(),activeDocument=project?.documents?.[project.activeDocumentId];
    if(!item||item.kind==='folder'){
      const id=item?.id||folderId;
      if(item)items.push({label:'打开文件夹',action:()=>showFolder(id)});
      items.push(...diskItems({kind:'folder',id}));
      if(items.length)items.push({separator:true});
      items.push(...newItems(id));
      if(api.onImport)items.push({label:'导入场景或资源…',disabled:!writable(),action:()=>run(api.onImport,{folderId:id})});
      if(item&&api.onRename&&id!==rootFolder(project))items.push({separator:true},{label:'重命名文件夹…',shortcut:'F2',disabled:!writable(),action:()=>run(api.onRename,{kind:'folder',id})});
    }else if(item){
      if(['preset','texture'].includes(item.kind)&&api.onOpen)items.push({label:item.kind==='preset'?'打开场景':'打开贴图',shortcut:'Enter',action:()=>run(api.onOpen,item.id)});
      if(item.kind==='preset'&&api.onPreview)items.push({label:'预览与封面',shortcut:'Shift+Space',action:()=>run(api.onPreview,item.id)});
      if(placeable(item)&&api.onInstantiate){
        const reason=!activeDocument||!getActiveScene()?'先新建或打开需要接收资源的场景。':item.kind==='preset'&&item.id===activeDocument.assetId?'当前场景不能引用自身。':!writable()?'当前场景暂不可编辑。':'';
        items.push({label:item.kind==='preset'?'实例化到当前场景':'放入当前场景',disabled:!!reason,reason,action:()=>run(api.onInstantiate,item.id)});
      }
      if(item.kind==='material'){
        items.push({label:'引用到选中节点',disabled:!writable(),action:()=>api.onBindMaterial(item)});
        if(item.active)items.push({label:'复制材质…',disabled:!writable(),action:()=>api.onCopyMaterial(item)});
      }
      if(!['preset','texture','material'].includes(item.kind)&&api.onSelectResource)items.push({label:'查看资源',action:()=>api.onSelectResource(item)});
      if(!item.draft&&(item.projectAsset||item.kind==='texture')&&api.onLocations)items.push({separator:true},...diskItems(item),
        ...(api.folderPath?.()?[]:[{label:'复制资源路径',action:()=>copyPath(item.path)}]),{separator:true},
        ...(item.projectAsset?[{label:'查看依赖',action:()=>api.onLocations(item.id,'dependencies')}]:[]),
        {label:'查看引用者',action:()=>api.onLocations(item.id,'users')});
      if(item.projectAsset&&api.onLocations)items.push({separator:true});
      if(api.onRename&&item.projectAsset)items.push({label:api.onLocations?'重命名 / 移动…':'重命名…',shortcut:'F2',disabled:!writable(),action:()=>run(api.onRename,{kind:'asset',id:item.id})});
      if(item.projectAsset&&api.onDuplicate)items.push({label:'复制场景…',shortcut:'Ctrl D',disabled:!writable(),action:()=>api.onDuplicate(item.id)});
      if(item.projectAsset&&api.onDelete)items.push({label:'删除场景…',shortcut:'Delete',danger:true,disabled:!writable(),action:()=>api.onDelete(item.id)});
    }
    menu(items,item?.name||'项目资源',event);
  }
  function tabMenu(id,event){
    const project=readProject(),document=project?.documents?.[id],items=[];if(!document)return;
    if(api.onSave)items.push({label:'保存场景',shortcut:'Ctrl S',disabled:!writable(),action:()=>run(api.onSave,id)});
    if(api.onSaveAs)items.push({label:'场景另存为…',disabled:!writable(),action:()=>run(api.onSaveAs,id,{folderId})});
    if(document.assetId&&api.folderPath?.())items.push({separator:true},...diskItems({kind:'preset',id:document.assetId}));
    if(api.onClose){
      if(items.length)items.push({separator:true});
      items.push({label:'关闭场景',action:()=>run(api.onClose,id)});
      if(project.openTabIds.length>1)items.push({label:'关闭其他场景',action:()=>run(async()=>{
        for(const other of [...project.openTabIds])if(other!==id){if(readProject()?.id!==project.id)return false;if(await api.onClose(other)===false)return false;}
        return true;
      })});
    }
    menu(items,document.scene.name||id,event);
  }
  if(tabsHost){tabsHost.classList.add('project-document-tabs');tabsHost.innerHTML='<div class="pu-tabs-scroll" role="tablist" aria-label="打开的场景"></div><div class="pu-tab-tools"></div>';}
  if(resourcesHost){
    resourcesHost.classList.add('project-assets');
    resourcesHost.innerHTML=`<div class="pu-toolbar"><div class="pu-file-actions">${api.onImport?actionButton('import','导入','upload'):''}${api.onNew||api.onNewFolder?actionButton('new','新建','plus'):''}</div><label class="pu-search">${icon('search',14)}<input type="search" aria-label="搜索当前目录及子目录" placeholder="搜索资源" autocomplete="off" spellcheck="false"></label><div class="pu-views" aria-label="项目资源视图"><button type="button" data-pu-view="list" title="详细列表" aria-label="详细列表">${listGlyph}</button><button type="button" data-pu-view="grid" title="缩略图" aria-label="缩略图">${icon('grid',14)}</button></div></div><div class="pu-browser"><aside class="pu-folders"><div class="pu-folder-heading">项目目录</div><div class="pu-folder-tree" role="tree" aria-label="项目文件夹"></div></aside><div class="pu-files"><div class="pu-address"><nav class="pu-breadcrumbs" aria-label="资源路径"></nav><select class="pu-filter" aria-label="筛选资源类型"></select></div><div class="pu-file-list" tabindex="0" aria-label="项目资源列表"></div></div></div><div class="pu-footer"><span class="pu-summary" aria-live="polite"></span><span class="pu-selection-name"></span></div>`;
  }
  const tablist=tabsHost?.querySelector('.pu-tabs-scroll'),tabtools=tabsHost?.querySelector('.pu-tab-tools');
  if(tabtools)tabtools.innerHTML=(api.onNew?actionButton('new-tab','新建场景','plus'):'')+
    actionButton('list-tabs','已打开的场景','chevron-down','hidden aria-haspopup="menu"');
  const tree=resourcesHost?.querySelector('.pu-folder-tree'),fileList=resourcesHost?.querySelector('.pu-file-list'),crumbs=resourcesHost?.querySelector('.pu-breadcrumbs'),search=resourcesHost?.querySelector('input[type=search]'),filter=resourcesHost?.querySelector('.pu-filter');
  function layoutTabs(reveal=true){
    const list=tabtools?.querySelector('[data-pu-action="list-tabs"]');
    if(!list||!tabsHost.clientWidth)return;
    // Fit complete tabs on either side of the active scene, including after a dock resize.
    const count=tablist.childElementCount,available=tabsHost.clientWidth-tabtools.offsetWidth+list.offsetWidth;
    list.hidden=count<2||count*115<=available;
    const width=tablist.clientWidth;
    tablist.classList.toggle('has-overflow',!list.hidden);
    tablist.style.setProperty('--tab-slots',String(Math.max(1,Math.floor(width/115))));
    if(reveal)tablist.querySelector('.pu-document-tab.is-active')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  const tabResize=tablist&&typeof ResizeObserver==='function'?new ResizeObserver(()=>layoutTabs()):null;
  tabResize?.observe(tabsHost);
  function renderTabs(project,tabs,next){
    if(!tablist)return;
    const add=tabtools.querySelector('[data-pu-action="new-tab"]');
    if(add)add.disabled=!writable();
    tabsHost.setAttribute('aria-busy',String(busy));
    if(next===tabSignature)return;
    tabSignature=next;
    // Activity and the dirty dot can change several times during one save.
    // Keep the tab itself alive across all those changes.
    const rows=tabs.map(tab=>({...tab,key:tab.id,revision:JSON.stringify([tab.name,tab.qualifier])}));
    syncRows(tablist,rows,tab=>{
      const label=esc(tab.name+(tab.qualifier?' · '+tab.qualifier:''));
      return `<div class="pu-document-tab" role="presentation" data-pu-tab-id="${esc(tab.id)}" draggable="${!!api.onReorder}">
        <button type="button" class="pu-tab-button" role="tab" data-pu-open-tab="${esc(tab.id)}">
          <span class="pu-preset-icon">${icon('scene',16)}</span><span class="pu-tab-name">${esc(tab.name)}</span>${tab.qualifier?`<small class="pu-tab-folder">${esc(tab.qualifier)}</small>`:''}
        </button>${api.onClose?`<button type="button" class="pu-tab-close" data-pu-close-tab="${esc(tab.id)}" aria-label="关闭 ${label}" title="关闭 ${label}" tabindex="-1">${icon('x',12)}</button>`:''}</div>`;
    },'<span class="pu-no-document">未打开场景</span>');
    const changed=project?.activeDocumentId!==lastActive;
    tabs.forEach((tab,index)=>{
      const row=tablist.children[index],button=row.firstElementChild,dot=button.querySelector('.pu-dirty-dot');
      const label=tab.name+(tab.qualifier?' · '+tab.qualifier:'');
      row.classList.toggle('is-active',tab.active);
      if(!tab.active)row.classList.remove('just-activated');
      else if(changed&&lastActive)markActivation(row);
      button.tabIndex=tab.active?0:-1;
      button.setAttribute('aria-selected',String(tab.active));
      button.setAttribute('aria-label',label+(tab.dirty?'，未保存':''));
      button.title=(displayPath(tab)||label)+(tab.dirty?' · 未保存':'');
      if(tab.dirty&&!dot)button.insertAdjacentHTML('beforeend','<span class="pu-dirty-dot" aria-hidden="true"></span>');
      if(!tab.dirty)dot?.remove();
    });
    layoutTabs(true);lastActive=project?.activeDocumentId||'';
  }
  function thumb(item){
    const source=item.thumbnail||item.src;
    if(item.kind==='preset'&&item.cover)return '<span class="pu-resource-icon pu-type-preset" data-cover>'+icon('scene',17)+'</span>';
    if(item.kind==='material')return '<span class="pu-resource-icon pu-type-material" style="--swatch:'+(/^#[0-9a-f]{6}$/i.test(item.color)?item.color:'#ffffff')+'"></span>';
    const glyph=typeIcon(item.kind),hasImage=typeof source==='string'&&source;
    return `<span class="pu-resource-icon pu-type-${esc(item.kind)}">${hasImage?`<img src="${esc(source)}" alt="" loading="lazy" draggable="false">`:icon(glyph,view==='grid'?28:17)}</span>`;
  }
  function contents(item){
    if(item.kind==='folder')return '';
    if(item.kind==='preset')return `${item.nodeCount} 节点 · ${item.animationCount} 动作`;
    return item.width&&item.height?`${Math.round(item.width)} × ${Math.round(item.height)}`:'';
  }
  function fileRow(item){
    const type=item.draft?'待保存':typeNames[item.type]||item.type||item.kind,name=item.name||item.id,path=displayPath(item)||name;
    const detail=contents(item),cell=view==='list'?'role="gridcell"':'';
    const title=[type+' · '+path];
    if(item.kind==='preset')title.push(nodeClassName(item.rootKind)+' · '+detail,'双击打开 · 拖入文件夹移动 · 拖入其他场景创建引用');
    else if(item.kind==='folder')title.push('双击打开 · 拖到其他目录移动');
    else if(detail)title.push(detail);
    if(item.kind==='material')title.push('拖到特效材质字段引用 · '+item.ownerName);
    if(item.draft)title.push('可拖入当前场景 · Ctrl S 保存后可在其他场景使用');
    const location=item.kind==='folder'?item.path:parentPath(item.path)||'根目录';
    const draggable=item.kind==='folder'?!!api.onMove:item.kind==='material'||!!placeable(item)&&!!api.onInstantiate;
    return `<div class="pu-file-row ${selection===item.key?'is-selected':''}" role="${view==='list'?'row':'option'}" data-pu-item="${esc(item.key)}" tabindex="-1" aria-selected="${selection===item.key}" aria-label="${esc(type+' · '+path)}" draggable="${draggable}" title="${esc(title.join('\n'))}">
      <span class="pu-file-name" ${cell}>${thumb(item)}<span><strong>${esc(name)}</strong>${query?`<small>${esc(location)}</small>`:''}</span>${item.draft?'<i class="pu-dirty-dot" aria-hidden="true"></i>':''}</span>
      <span class="pu-file-type" ${cell}>${esc(type)}</span><span class="pu-file-content" ${cell}>${esc(detail)}</span></div>`;
  }
  function renderResources(project,all,next){
    if(!resourcesHost)return;
    resourcesHost.setAttribute('aria-busy',String(busy));
    for(const button of resourcesHost.querySelectorAll('.pu-file-actions button'))button.disabled=!writable();
    if(next===resourceSignature)return;
    resourceSignature=next;
    const folders=projectFolderRows(project,expanded);
    const rootId=rootFolder(project);
    const folderRows=folders.map(folder=>({...folder,key:folder.id,revision:JSON.stringify([folder.depth,folder.name,folderTitle(folder.path),folder.hasChildren,folder.id===rootId?project.name:null])}));
    syncRows(tree,folderRows,folder=>{
      const root=folder.id===rootId,label=esc(root?project.name||folder.name:folder.name);
      const toggle=folder.hasChildren?`<button type="button" class="pu-folder-toggle" data-pu-expand="${esc(folder.id)}" tabindex="-1" aria-label="${expanded.has(folder.id)?'折叠':'展开'} ${label}">${icon('chevron-down',11)}</button>`:'<span class="pu-folder-spacer"></span>';
      return `<div class="pu-folder-row" role="treeitem" data-pu-folder="${esc(folder.id)}" draggable="${!root&&!!api.onMove}" aria-label="${label}" aria-level="${folder.depth+1}" style="--folder-depth:${Math.min(folder.depth,20)}">${toggle}${icon('folder',14)}<span title="${esc(folderTitle(folder.path))||label}">${root?`<span class="pu-project-name">${label}</span><span class="pu-root-name">根目录</span>`:label}</span></div>`;
    },'<div class="pu-tree-empty">尚未打开工程</div>');
    folders.forEach((folder,index)=>{
      const row=tree.children[index],chosen=folder.id===folderId;
      row.classList.toggle('is-selected',chosen);row.tabIndex=chosen?0:-1;
      row.setAttribute('aria-selected',String(chosen));
      if(folder.hasChildren){
        row.setAttribute('aria-expanded',String(folder.expanded));
        row.querySelector('[data-pu-expand]').setAttribute('aria-label',(folder.expanded?'折叠 ':'展开 ')+row.getAttribute('aria-label'));
      }
    });
    crumbs.innerHTML=projectFolderTrail(project,folderId).map((folder,index,trail)=>{
      const name=index?esc(folder.name):`<span class="pu-project-name">${esc(project.name||folder.name)}</span><span class="pu-root-name">根目录</span>`;
      return `${index?'<span aria-hidden="true">/</span>':''}<button type="button" data-pu-breadcrumb="${esc(folder.id)}" ${index===trail.length-1?'aria-current="location"':''} title="${esc(folderTitle(folder.path)||project.name)}">${name}</button>`;
    }).join('');
    const kinds=[...new Set(all.map(item=>item.kind))];
    if(kind!=='all'&&!kinds.includes(kind))kind='all';
    filter.hidden=kinds.length<2&&kind==='all';
    filter.innerHTML='<option value="all">全部</option>'+kinds.map(value=>`<option value="${esc(value)}" ${kind===value?'selected':''}>${esc(({preset:'场景',texture:'纹理',material:'特效材质',reference:'参考图',scene:'场景引用'})[value]||value)}</option>`).join('');
    filter.title='筛选资源类型 · '+filter.selectedOptions[0].textContent;
    visible=projectFolderItems(project,folderId,{query,kind,items:all,sort,direction});
    if(!visible.some(item=>item.key===selection))selection='';
    fileList.dataset.view=view;fileList.setAttribute('role',view==='list'?'grid':'listbox');fileList.setAttribute('aria-multiselectable','false');
    const head=view==='list'&&visible.length?`<div class="pu-columns" role="row">${[['name','名称'],['type','类型']].map(([key,label])=>`<div role="columnheader" aria-sort="${sort===key?direction:'none'}"><button type="button" data-pu-sort="${key}" aria-label="按${label}${sort===key&&direction==='ascending'?'降序':'升序'}排列">${label}<span aria-hidden="true">${sort===key?(direction==='ascending'?'↑':'↓'):''}</span></button></div>`).join('')}<div role="columnheader" class="pu-content-heading">内容</div></div>`:'';
    const searching=query||kind!=='all',empty=!project?'未打开项目':searching?'没有匹配的资源':'当前目录为空';
    const scratch=project?.documents?.[project.activeDocumentId];
    const hint=!project?'':searching?(query?'清空搜索或切换目录':'将资源类型切换为「全部」'):scratch&&!scratch.assetId&&!all.length?'<span>拖入图片、场景 JSON 或 Spine 文件夹</span><span>Ctrl S 保存当前场景</span>':'拖入图片、场景 JSON、Spine 文件夹或节点';
    const rows=visible.map(item=>({key:item.key,item,revision:JSON.stringify([view,!!query,displayPath(item),resourceFields(item)])}));
    if(head)rows.unshift({key:'columns',revision:head});
    syncRows(fileList,rows,row=>row.item?fileRow(row.item):head,`<div class="pu-empty" ${view==='list'?'role="row"':''}><div ${view==='list'?'role="gridcell" aria-colspan="3"':''}>${icon(searching?'search':'folder',22)}<strong>${empty}</strong><span>${hint}</span></div></div>`);
    for(const button of resourcesHost.querySelectorAll('[data-pu-view]'))button.setAttribute('aria-pressed',String(button.dataset.puView===view));
    for(const slot of fileList.querySelectorAll('[data-cover]')){
      const item=findItem(slot.closest('[data-pu-item]').dataset.puItem);
      if(item&&api.cover&&!slot.dataset.loading){
        slot.dataset.loading='1';
        api.cover(item,slot).then(src=>{if(src&&slot.isConnected){const image=new Image();image.src=src;image.alt='';image.draggable=false;slot.replaceChildren(image);}}).catch(()=>{slot.title='Shift+Space 预览已保存场景';});
      }
    }
    const count=visible.filter(item=>item.kind==='folder').length;
    resourcesHost.querySelector('.pu-summary').textContent=`${count} 个文件夹 · ${visible.length-count} 个资源${query?' · 搜索结果':''}`;
    updateSelection();
  }
  function updateSelection(){
    if(!resourcesHost)return;
    for(const row of fileList.querySelectorAll('[data-pu-item]')){const picked=row.dataset.puItem===selection;row.classList.toggle('is-selected',picked);row.setAttribute('aria-selected',String(picked));}
    const item=findItem(selection),label=resourcesHost.querySelector('.pu-selection-name');
    label.textContent=item?`${typeNames[item.type]||item.kind} · ${item.name}`:'';
    label.title=item?.kind==='texture'&&fileList.querySelector('.pu-file-row.is-selected')?.dataset.diskTitle||displayPath(item);
  }
  function render(force=false){
    if(destroyed)return;
    const {project,extras}=snapshot();
    if((project?.id||'')!==projectId){
      projectId=project?.id||'';folderId=rootFolder(project);selection='';expanded.clear();expanded.add(folderId);
      query='';kind='all';if(search)search.value='';
      tabSignature='';lastActive='';endTabDrag();endDrag();
    }
    if(!project?.folders?.[folderId])folderId=rootFolder(project);
    const allItems=projectAssetItems(project,extras),keys=new Set(allItems.map(item=>item.key));
    for(const key of imageStamps.keys())if(!keys.has(key))imageStamps.delete(key);
    const tabs=projectTabItems(project),documents=JSON.stringify(tabs),access=JSON.stringify([busy,writable()]);
    const resources=JSON.stringify([project?.id,project?.name,!allItems.length&&!!tabs.find(tab=>tab.active)?.unsaved,
      Object.values(project?.folders||{}),allItems.map(resourceFields),folderId,[...expanded],query,kind,sort,direction,view]);
    if(!force&&documents===tabSignature&&resources===resourceSignature&&access===accessSignature)return;
    accessSignature=access;
    const focus=doc.activeElement,focusedTab=focus?.dataset?.puOpenTab,focusedItem=focus?.dataset?.puItem,focusedFolder=focus?.closest?.('[data-pu-folder]')?.dataset.puFolder;
    renderTabs(project,tabs,documents);renderResources(project,allItems,resources);
    if(focusedTab)selectElement(tablist,'data-pu-open-tab',focusedTab)?.focus({preventScroll:true});
    if(focusedItem)selectElement(fileList,'data-pu-item',focusedItem)?.focus({preventScroll:true});
    if(focusedFolder)selectElement(tree,'data-pu-folder',focusedFolder)?.focus({preventScroll:true});
  }
  function showFolder(id){
    const project=readProject(),folder=project?.folders?.[id]||Object.values(project?.folders||{}).find(value=>value.path===id);
    if(!folder)return false;
    folderId=folder.id;query='';if(search)search.value='';selection='';for(const ancestor of projectFolderTrail(project,folderId))expanded.add(ancestor.id);render(true);
    if(fileList){fileList.scrollTop=0;updateSelection();}
    if(crumbs)crumbs.scrollLeft=crumbs.scrollWidth;
    return true;
  }
  function selectItem(item,{focus=false,inspect=true}={}){
    selection=item?.key||'';updateSelection();
    if(inspect&&item&&item.kind!=='folder')api.onSelectResource?.(item);
    if(focus){const row=selectElement(fileList,'data-pu-item',selection);row?.focus({preventScroll:true});row?.scrollIntoView({block:'nearest',inline:'nearest'});}
  }
  function openItem(item){if(item?.kind==='folder'){showFolder(item.id);fileList.focus({preventScroll:true});}else if(item?.kind==='material')api.onBindMaterial(item);else if(item&&['preset','texture'].includes(item.kind)&&api.onOpen)run(api.onOpen,item.id);else if(item)api.onSelectResource?.(item);}
  function eventItem(event){return findItem(event.target.closest('[data-pu-item]')?.dataset.puItem);}
  listen(tabsHost,'click',event=>{
    const list=event.target.closest('[data-pu-action="list-tabs"]');
    if(list){
      const box=list.getBoundingClientRect();
      menu(projectTabItems(readProject()).map(tab=>({
        label:tab.name+(tab.qualifier?' · '+tab.qualifier:'')+(tab.dirty?' · 未保存':''),
        shortcut:tab.active?'当前':'',reason:displayPath(tab),
        action:async()=>{
          if(!tab.active)await run(api.onActivateDocument||api.onOpen,tab.id);
          tablist.querySelector('[aria-selected="true"]')?.focus();
        }
      })),'已打开的场景',{x:box.left,y:box.bottom});return;
    }
    const close=event.target.closest('[data-pu-close-tab]');if(close){run(api.onClose,close.dataset.puCloseTab);return;}
    const tab=event.target.closest('[data-pu-open-tab]');if(tab){if(tab.getAttribute('aria-selected')!=='true')run(api.onActivateDocument||api.onOpen,tab.dataset.puOpenTab);return;}
    if(event.target.closest('[data-pu-action="new-tab"]'))run(api.onNew,{folderId});
  });
  listen(tabsHost,'auxclick',event=>{const tab=event.target.closest('[data-pu-tab-id]');if(event.button===1&&tab&&api.onClose){event.preventDefault();run(api.onClose,tab.dataset.puTabId);}});
  listen(tabsHost,'mousedown',event=>{if(event.button===1&&event.target.closest('[data-pu-tab-id]'))event.preventDefault();});
  listen(tabsHost,'contextmenu',event=>{const tab=event.target.closest('[data-pu-tab-id]');if(tab){event.preventDefault();event.stopPropagation();tabMenu(tab.dataset.puTabId,event);}});
  listen(tabsHost,'keydown',event=>{
    if(event.isComposing||projectShortcut(event))return;
    event.stopPropagation();
    const buttons=[...(tablist?.querySelectorAll('[role=tab]')||[])],at=buttons.indexOf(event.target),id=event.target.dataset?.puOpenTab;if(at<0)return;
    if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){
      event.preventDefault();event.stopPropagation();const index=event.key==='Home'?0:event.key==='End'?buttons.length-1:(at+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;
      if(index===at)return;
      if(event.altKey&&api.onReorder){const ids=readProject().openTabIds;run(api.onReorder,reorderProjectTabs(ids,id,buttons[index].dataset.puOpenTab,index>at));}
      else{buttons[index].focus();run(api.onActivateDocument||api.onOpen,buttons[index].dataset.puOpenTab);}return;
    }
    if(event.key==='Delete'&&api.onClose){event.preventDefault();event.stopPropagation();run(api.onClose,id);}
    if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey){event.preventDefault();event.stopPropagation();const box=event.target.getBoundingClientRect();tabMenu(id,{clientX:box.left,clientY:box.bottom});}
  });
  listen(tablist,'wheel',event=>{if(Math.abs(event.deltaY)>Math.abs(event.deltaX)&&tablist.scrollWidth>tablist.clientWidth){event.preventDefault();tablist.scrollLeft+=event.deltaY;}},{passive:false});
  listen(tablist,'dragstart',event=>{
    const tab=event.target.closest('[data-pu-tab-id]');if(!tab||!api.onReorder||!event.dataTransfer){event.preventDefault();return;}
    tabDrag={projectId:readProject()?.id,documentId:tab.dataset.puTabId};event.dataTransfer.setData(TAB_MIME,JSON.stringify(tabDrag));event.dataTransfer.effectAllowed='move';tab.classList.add('is-dragging');
  });
  listen(tablist,'dragover',event=>{
    const tab=event.target.closest('[data-pu-tab-id]');if(!tab||!tabDrag||tabDrag.projectId!==readProject()?.id)return;
    event.preventDefault();const box=tab.getBoundingClientRect(),side=event.clientX>box.left+box.width/2?'drop-after':'drop-before';
    if(!tab.classList.contains(side)){clearTabDrop();tab.classList.add(side);}
  });
  function clearTabDrop(){tablist?.querySelector('.drop-before,.drop-after')?.classList.remove('drop-before','drop-after');}
  function endTabDrag(){tabDrag=null;clearTabDrop();tablist?.querySelector('.is-dragging')?.classList.remove('is-dragging');}
  listen(tablist,'dragleave',event=>{if(!tablist.contains(event.relatedTarget))clearTabDrop();});
  listen(tablist,'drop',event=>{
    const tab=event.target.closest('[data-pu-tab-id]');if(!tab||!tabDrag||tabDrag.projectId!==readProject()?.id)return;
    event.preventDefault();event.stopPropagation();const box=tab.getBoundingClientRect(),ids=reorderProjectTabs(readProject().openTabIds,tabDrag.documentId,tab.dataset.puTabId,event.clientX>box.left+box.width/2);endTabDrag();run(api.onReorder,ids);
  });
  listen(tablist,'dragend',endTabDrag);
  listen(search,'input',()=>{query=search.value;selection='';render(true);fileList.scrollTop=0;});
  listen(search,'keydown',event=>{
    if(event.isComposing||event.ctrlKey||event.metaKey||event.altKey||!visible.length)return;
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();selectItem(event.key==='ArrowDown'?visible[0]:visible.at(-1),{focus:true});
    }else if(event.key==='Enter'){
      event.preventDefault();openItem(visible[0]);
    }
  });
  listen(filter,'change',()=>{kind=filter.value;selection='';render(true);});
  listen(resourcesHost,'click',event=>{
    const toggle=event.target.closest('[data-pu-expand]');if(toggle){const id=toggle.dataset.puExpand;expanded.has(id)?expanded.delete(id):expanded.add(id);render(true);selectElement(tree,'data-pu-folder',id)?.focus({preventScroll:true});return;}
    const folder=event.target.closest('[data-pu-folder]');if(folder){const id=folder.dataset.puFolder;showFolder(id);selectElement(tree,'data-pu-folder',id)?.focus({preventScroll:true});return;}
    const crumb=event.target.closest('[data-pu-breadcrumb]');if(crumb){showFolder(crumb.dataset.puBreadcrumb);return;}
    const viewButton=event.target.closest('[data-pu-view]');if(viewButton){view=viewButton.dataset.puView;try{doc.defaultView?.localStorage?.setItem(VIEW_KEY,view);}catch(_){}render(true);return;}
    const sortButton=event.target.closest('[data-pu-sort]');if(sortButton){const next=sortButton.dataset.puSort;direction=sort===next&&direction==='ascending'?'descending':'ascending';sort=next;render(true);selectElement(fileList,'data-pu-sort',next)?.focus();return;}
    const action=event.target.closest('[data-pu-action]');if(action){
      if(action.dataset.puAction==='import')run(api.onImport,{folderId});
      if(action.dataset.puAction==='new'){const box=action.getBoundingClientRect();menu(newItems(),'新建',{clientX:box.left,clientY:box.bottom});}return;
    }
    const item=eventItem(event);if(item)selectItem(item);else if(event.target===fileList){selection='';updateSelection();}
  });
  listen(fileList,'dblclick',event=>{const item=eventItem(event);if(item)openItem(item);});
  // Resolve physical texture filenames on demand, without IPC per thumbnail.
  function textureTooltip(event){
    if(!api.folderPath?.()||!api.texturePath)return;
    const row=event.target.closest('[data-pu-item]'),item=row&&findItem(row.dataset.puItem);
    if(item?.kind!=='texture'||item.draft||row.dataset.diskTitle!==undefined)return;
    row.dataset.diskTitle='';
    api.texturePath(item).then(path=>{
      if(!row.isConnected)return;
      row.title=[item.name,path,contents(item)].filter(Boolean).join('\n');
      row.dataset.diskTitle=path;
      if(selection===item.key)resourcesHost.querySelector('.pu-selection-name').title=path;
    }).catch(()=>{delete row.dataset.diskTitle;});
  }
  listen(fileList,'pointerover',textureTooltip);listen(fileList,'focusin',textureTooltip);
  listen(resourcesHost,'contextmenu',event=>{
    if(event.target.closest('input,select'))return;event.preventDefault();event.stopPropagation();
    const folder=event.target.closest('[data-pu-folder],[data-pu-breadcrumb]'),project=readProject();
    if(folder){const value=project?.folders?.[folder.dataset.puFolder||folder.dataset.puBreadcrumb];if(value)assetMenu({...value,kind:'folder'},event);return;}
    const item=eventItem(event);if(item)selectItem(item);assetMenu(item,event);
  });
  listen(resourcesHost,'keydown',event=>{
    if(event.isComposing||projectShortcut(event))return;
    event.stopPropagation();
    if(event.target.closest('input,select')){event.stopPropagation();return;}
    if(event.target.closest('[data-pu-sort]')){event.stopPropagation();return;}
    const folder=event.target.closest('[data-pu-folder]');
    if(folder&&(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)){
      event.preventDefault();const value=readProject()?.folders?.[folder.dataset.puFolder],box=folder.getBoundingClientRect();if(value)assetMenu({...value,kind:'folder'},{clientX:box.left,clientY:box.bottom});return;
    }
    if(folder&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','Enter','F2'].includes(event.key)){
      event.preventDefault();event.stopPropagation();const project=readProject(),rows=projectFolderRows(project,expanded),index=rows.findIndex(row=>row.id===folder.dataset.puFolder),current=rows[index];if(!current)return;
      let target=current.id;
      if(event.key==='ArrowDown')target=rows[Math.min(rows.length-1,index+1)].id;
      if(event.key==='ArrowUp')target=rows[Math.max(0,index-1)].id;
      if(event.key==='Home')target=rows[0].id;if(event.key==='End')target=rows.at(-1).id;
      if(event.key==='ArrowRight'){if(current.hasChildren&&!expanded.has(current.id)){expanded.add(current.id);render(true);return;}if(current.hasChildren)target=rows[index+1]?.id||current.id;}
      if(event.key==='ArrowLeft'){if(expanded.has(current.id)&&current.hasChildren){expanded.delete(current.id);render(true);return;}target=parentId(project,current)||current.id;}
      if(event.key==='F2'){if(current.id!==rootFolder(project)&&writable())run(api.onRename,{kind:'folder',id:current.id});return;}
      showFolder(target);selectElement(tree,'data-pu-folder',target)?.focus();return;
    }
    if(!fileList?.contains(event.target))return;
    if(event.code==='Space'&&event.shiftKey&&api.onPreview&&findItem(selection)?.kind==='preset'){
      event.preventDefault();if(!event.repeat)run(api.onPreview,findItem(selection).id);return;
    }
    event.stopPropagation();
    if(event.key==='Backspace'){
      event.preventDefault();const project=readProject(),folder=project?.folders?.[folderId];
      if(folder&&folder.id!==rootFolder(project)&&showFolder(parentId(project,folder)))selectItem(findItem('folder:'+folder.id),{focus:true});
      return;
    }
    if(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(event.key)){
      event.preventDefault();const index=visible.findIndex(item=>item.key===selection);
      let step=1;
      if(view==='grid'&&(event.key==='ArrowDown'||event.key==='ArrowUp')){
        const first=fileList.querySelector('[data-pu-item]');
        for(let next=first?.nextElementSibling;next&&next.offsetTop===first.offsetTop;next=next.nextElementSibling)step++;
      }
      const delta=event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:event.key==='ArrowLeft'?-1:1,next=event.key==='Home'?0:event.key==='End'?visible.length-1:Math.max(0,Math.min(visible.length-1,index<0?0:index+delta));if(visible[next])selectItem(visible[next],{focus:true});return;
    }
    const item=findItem(selection);
    if(item?.projectAsset&&writable()){
      if(event.key==='Delete'&&api.onDelete){event.preventDefault();api.onDelete(item.id);return;}
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='d'&&api.onDuplicate){event.preventDefault();api.onDuplicate(item.id);return;}
    }
    if(event.key==='Enter'){event.preventDefault();openItem(item);}
    if(event.key==='F2'&&item&&api.onRename&&writable()){event.preventDefault();if(item.kind==='folder'||item.projectAsset)run(api.onRename,{kind:item.kind==='folder'?'folder':'asset',id:item.id});}
    if(event.key==='Escape'){event.preventDefault();selection='';updateSelection();}
    if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey){event.preventDefault();const box=event.target.getBoundingClientRect();assetMenu(item,{clientX:box.left,clientY:box.bottom});}
  });
  listen(resourcesHost,'dragstart',event=>{
    const row=event.target.closest('[data-pu-folder],[data-pu-item]');
    if(!row)return;
    const project=readProject(),folder=project?.folders[row.dataset.puFolder];
    const item=folder?{...folder,kind:'folder'}:eventItem(event),transfer=event.dataTransfer;
    const movable=item?.kind==='folder'&&item.id!==rootFolder(project)&&api.onMove;
    if(!transfer||!writable()||(!movable&&item?.kind!=='material'&&!(placeable(item)&&api.onInstantiate))){event.preventDefault();return;}
    // Do not open the texture inspector during dragstart. Docking can remove
    // the dragged element before Chromium has started the native gesture.
    if(!folder){selection=item.key;updateSelection();}
    draggedItem={projectId:project.id,id:item.id,kind:item.kind,name:item.name};
    transfer.setData(movable?PROJECT_FOLDER_MIME:PROJECT_ASSET_MIME,JSON.stringify({projectId:project.id,assetId:item.id}));
    transfer.setData('text/plain',displayPath(item)||item.name);
    transfer.effectAllowed=movable?'move':item.projectAsset&&api.onMove?'copyMove':'copy';
    row.classList.add('is-dragging');
    row.addEventListener('dragend',endDrag,{once:true});
  });
  function endDrag(){
    draggedItem=null;
    resourcesHost?.querySelector('.is-dragging')?.classList.remove('is-dragging');
  }
  render(true);
  return {render,showFolder,diskItems,getFolder:()=>folderId,getSelection:()=>findItem(selection),focusSearch(){search?.focus();},
    getDrag:()=>draggedItem,
    moveDragged(folderId){const source=draggedItem;endDrag();return source&&writable()?run(api.onMove,source,folderId):false;},
    focusAsset(id,{inspect=true}={}){const {project,extras}=snapshot(),item=projectAssetItems(project,extras).find(value=>value.id===id);if(!item)return false;if(kind!=='all'||query||folderId!==item.folderId||!visible.some(v=>v.key===item.key)){kind='all';showFolder(item.folderId);}const current=visible.find(value=>value.key===item.key);if(current)selectItem(current,{focus:true,inspect});return !!current;},
    destroy(){destroyed=true;controller.abort();tabResize?.disconnect();tabsHost?.replaceChildren();resourcesHost?.replaceChildren();tabsHost?.classList.remove('project-document-tabs');resourcesHost?.classList.remove('project-assets');}};
}

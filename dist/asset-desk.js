import {icon} from './icons.js';
import {syncRows} from './ui-rows.js';
import {renderCharacter,samplePose} from './engine.js';
import {newAsset,nodeOf,addNode,subtree,orderedNodes,insertEffect,addImageNode,addEmptyImageNode,typeOf,assetNames,presetRoot,presetRootNames,sceneOrigin,isPresetProject,setPresetType,nodeNames,nodeIcons,nodeTypeCatalog,findNodeTypes,nodeInheritanceChain,nodeCreationSupport,selectedBranchRoots,reparentNodes,reparentNodeError,duplicateBranches,deleteBranches,setNodesLocked,branchEditError,previewNodeTypeChange,changeNodeType} from './asset-model.js';
import {transparent,sealEffect,emberEffect} from './sigil.js';
import {slashDemo,withAtmosphere,withSwordFx} from './fx-presets.js';
import {importProjectFile} from './io.js';
import {loadLayeredDemo} from './workflow.js';
import {assertEditableNode,isInstanceChild,isSceneInstance,isSpatialNode,nodeClassName} from './scene-guards.js';
import {openContextMenu} from './context-menu.js';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const option=(value,t,active=false)=>`<option value="${esc(value)}" ${active?'selected':''}>${esc(t)}</option>`;
const textField=(id,title,value,extra='')=>`<label class="field"><span>${esc(title)}</span><input class="input" id="an-${id}" value="${esc(value)}" ${extra}></label>`;
const num=(id,t,v)=>textField(id,t,Math.round(v*100)/100,'type="number" step="any"');
const pick=(id,t,html)=>`<label class="field"><span>${t}</span><select class="input" id="an-${id}" aria-label="${esc(t)}">${html}</select></label>`;
const submit=(t='确认')=>`<button class="btn ghost" id="an-close">取消</button><button class="btn primary" id="an-ok">${t}</button>`;
const btn=(id,t,ic='plus')=>`<button id="an-${id}" class="btn secondary small">${icon(ic,15)}${t}</button>`;
const field=id=>$('an-'+id);
const value=id=>field(id).value;
const number=id=>field(id).valueAsNumber;
async function night(){
  const r=await fetch('./assets/night/project.json');if(!r.ok)throw Error('示例场景无法载入。');
  return withAtmosphere(await r.json());
}
export function renderNodeTypeTreeHTML(visibleTypes,{idPrefix='an-type-',folded=null,query='',currentKind=null}={}){
  if(!visibleTypes.length)return '<div class="an-node-empty">没有匹配的节点类型<br><small>试试 Node2D、Sprite2D、骨骼或粒子</small></div>';
  const searching=!!String(query).trim();
  return visibleTypes.map(type=>{
    const depth=searching?0:(type.parentKind===null?0:type.parentKind==='node'?1:2);
    const hasChildren=!searching&&nodeTypeCatalog.some(other=>other.parentKind===type.kind);
    const closed=hasChildren&&folded?.has(type.kind);
    const fold=hasChildren?`<span class="an-type-fold ${closed?'closed':''}" data-type-fold="${type.kind}" aria-hidden="true">${icon('chevron-down',11)}</span>`:'<span class="an-type-spacer" aria-hidden="true"></span>';
    return `<button type="button" id="${idPrefix}${type.kind}" class="an-node-type" role="option" data-node-kind="${type.kind}" aria-selected="false" tabindex="-1" style="padding-left:${6+depth*16}px">${fold}<span class="an-ic an-${type.kind}">${icon(nodeIcons[type.kind],15)}</span><span class="an-type-row-label"><strong>${esc(type.className)}</strong><small>${esc(type.name)}${type.kind===currentKind?' · 当前':''}</small></span></button>`;
  }).join('');
}
// and focusing an internal node opens its ancestors without expanding every ref.
export function createNodeFoldState(){
  const folded=new Set(),seen=new Set();let documentKey;
  function sync(p){
    const key=[p.id,p.sceneLibraryId,p.editorSceneResource].join('\u0000');
    if(key!==documentKey){folded.clear();seen.clear();documentKey=key;}
    const ids=new Set(p.bones.map(n=>n.id));
    for(const id of folded)if(!ids.has(id))folded.delete(id);
    for(const id of seen)if(!ids.has(id))seen.delete(id);
    for(const node of p.bones)if(isSceneInstance(node)&&!seen.has(node.id)){folded.add(node.id);seen.add(node.id);}
    return folded;
  }
  function reveal(p,id){
    sync(p);const visited=new Set();let node=nodeOf(p,id);
    if(node&&!isSceneInstance(node))folded.delete(node.id);
    while(node?.parent&&!visited.has(node.parent)){visited.add(node.parent);folded.delete(node.parent);node=nodeOf(p,node.parent);}
    return folded;
  }
  function capture(){return {folded:[...folded],expandedInstances:[...seen].filter(id=>!folded.has(id))};}
  function restore(p,view){
    folded.clear();seen.clear();sync(p);
    if(!Array.isArray(view?.folded))return false;
    const closed=new Set(view.folded),open=new Set(Array.isArray(view.expandedInstances)?view.expandedInstances:[]);
    for(const node of p.bones){
      if(closed.has(node.id))folded.add(node.id);
      else if(seen.has(node.id)&&open.has(node.id))folded.delete(node.id);
    }
    return true;
  }
  return {sync,reveal,capture,restore,toggle(id){folded.has(id)?folded.delete(id):folded.add(id);}};
}
export function nodeBranchActions(p,id){
  const node=nodeOf(p,id),ids=subtree(p,id),nodes=p.bones.filter(n=>ids.has(n.id));
  const referenced=nodes.some(n=>isSceneInstance(n)||isInstanceChild(n));
  const root=!node?.parent,locked=nodes.some(n=>n.locked),layered=isPresetProject(p);
  return {readonly:isInstanceChild(node),referenced,canCopy:!!node&&!root&&!locked&&!referenced&&layered,
    canDelete:!!node&&!root&&!locked&&!referenced&&layered&&!p.layers?.some(l=>ids.has(l.bone)&&l.locked),
    reason:referenced?'分支包含引用预设，请从实例设置管理。':root?'预设根节点不能复制或删除。':locked?'分支内有锁定节点，请先解锁。':!layered?'请打开有效的当前格式预设。':''};
}
export function assetDesk(api){
  const {project,state,modal,closeDialog,beginProjectLoad,replaceProject,prepareImages,commit,refresh,fit,toast,fileData,loadImage,animation,stop,creationDialog,recordNew,sceneAction,onNewPreset,onSaveBranch,contextMenu=openContextMenu}=api;
  const folds=createNodeFoldState();
  let treeDrag=null;
  const current=()=>nodeOf(project(),state.selected)||project().bones[0];
  const selectedIds=()=>[...new Set(api.getSelectedIds?.()||[state.selected])].filter(id=>nodeOf(project(),id));
  const selectionFor=id=>selectedIds().includes(id)?selectedIds():[id];
  const parents=(id,except)=>project().bones.filter(b=>!b.instanceOwner&&!except?.has(b.id)).map(b=>option(b.id,b.name,b.id===id)).join('');
  function show(title,body,action,save){
    stop();modal(title,body,submit(action));
    const el=field('ok');field('close').onclick=closeDialog;
    el.onclick=async()=>{
      try{el.disabled=true;await save(el);}
      catch(e){toast(e.message,true);}finally{el.disabled=false;}
    };
  }
  function focusSelection(ids,id=ids[0],stage=state.stage){
    state.selected=id;state.tree='bones';state.stage=stage;state.tool=stage==='rig'?'select':'move';state.right='properties';state.isolate=false;state.cut=[];
    const item=project().layers?.find(l=>l.bone===id&&!l.carrier);
    state.selectedLayer=item?.id||null;
    if(api.selectNodes)api.selectNodes(ids,{primary:id,refresh:false});else state.selectedIds=ids.slice();
    folds.reveal(project(),id);
    refresh();
    $('treeList').querySelector('.selected')?.scrollIntoView({block:'nearest'});
    $('timelineTracks').querySelector('.current')?.scrollIntoView({block:'nearest'});
  }
  function focus(id,stage=state.stage){focusSelection([id],id,stage);}
  function matchesTreeKind(p,node,kindFilter){
    if(!kindFilter||kindFilter==='all')return true;
    const k=node.kind||'bone';
    if(kindFilter==='bone')return k==='bone';
    if(kindFilter==='sprite')return k==='sprite'||Boolean(p.layers?.some(l=>l.bone===node.id&&!l.carrier));
    if(kindFilter==='fx')return k==='emitter'||k==='trail';
    return true;
  }
  function tree(q,kindFilter='all'){
    const p=project(),folded=folds.sync(p),selected=new Set(selectedIds());
    const list=$('treeList');
    list.setAttribute('aria-multiselectable','true');
    const accept=kindFilter&&kindFilter!=='all'?node=>matchesTreeKind(p,node,kindFilter):null;
    const rows=orderedNodes(p,q,folded,accept),filtering=!!(q?.trim()||accept);
    // Draw connectors for visible children only, including filtered branches.
    const lastChild=new Map(rows.map(({node,parentId})=>[parentId,node.id])),branches=[];
    for(const row of rows){
      const {node:b,depth,parentId}=row;
      const level=Math.min(8,depth),last=lastChild.get(parentId)===b.id;
      row.guides=branches.slice(1,level).join('')+(level?`<i class="an-guide joint${last?' last':''}" style="--level:${level-1}"></i>`:'');
      branches[level]=last?'':`<i class="an-guide" style="--level:${level-1}"></i>`;
      row.key=b.id;
      row.revision=JSON.stringify([b.name,b.kind,b.visible,!!b.instanceOwner,!!b.sceneInstance,nodeClassName(b),parentId,depth,row.folder,row.contextOnly,filtering,row.guides]);
    }
    syncRows(list,rows,({node:b,parentId,depth,folder,closed,contextOnly,guides})=>{
      const kind=b.kind||'bone',id=esc(b.id),typeLabel=nodeClassName(b),level=Math.min(8,depth);
      const hint=b.instanceOwner?'引用子节点只读 · 双击编辑源场景':b.sceneInstance?'引用实例 · 双击设置外观':'拖到节点改父级，或拖到资源库保存为场景';
      return `<div role="treeitem" aria-level="${depth+1}" tabindex="${b.id===state.selected?'0':'-1'}" class="tree-row an-row ${selected.has(b.id)?'selected':''} ${b.id===state.selected?'primary-selection':''} ${b.sceneInstance?'sc-instance-row':''} ${b.instanceOwner?'sc-inherited-row':''} ${contextOnly?'an-context-only':''}" data-bone="${id}" draggable="${!b.instanceOwner}" data-tree-parent="${esc(parentId)}" title="${esc(b.name)} · ${esc(typeLabel)}&#10;${hint}" aria-selected="${selected.has(b.id)}" ${folder?`aria-expanded="${!closed}"`:''} style="padding-left:${level*13+5}px">${guides}
      ${folder&&!filtering?`<button class="an-fold ${closed?'closed':''}" data-fold="${id}" aria-label="${closed?'展开':'折叠'}${esc(b.name)}">${icon('chevron-down',13)}</button>`:'<i class="an-space"></i>'}<span class="an-ic an-${kind}">${icon(b.sceneInstance?'link':nodeIcons[kind],16)}</span>
      <span class="tree-name">${esc(b.name)}</span>
      <span class="tree-actions"><button class="icon-btn" data-visible="${id}" title="显示或隐藏控制点" aria-label="${b.visible===false?'显示':'隐藏'}${esc(b.name)}的控制点" ${b.instanceOwner?'disabled':''}>${icon(b.visible===false?'eye-off':'eye',13)}</button><button class="icon-btn an-node-menu" data-node-menu="${id}" title="节点操作" aria-label="节点操作 · ${esc(b.name)}" aria-haspopup="menu">${icon(b.instanceOwner?'link':'more',14)}</button></span></div>`;
    },'<div class="empty-state">未找到匹配节点</div>');
    let index=0;
    for(let el=list.firstElementChild;el&&index<rows.length;el=el.nextElementSibling){
      const {node,closed,folder}=rows[index++],primary=node.id===state.selected,picked=selected.has(node.id);
      el.classList.toggle('primary-selection',primary);
      if((el.tabIndex===0)!==primary)el.tabIndex=primary?0:-1;
      if(el.getAttribute('aria-selected')!==String(picked)){
        el.classList.toggle('selected',picked);el.setAttribute('aria-selected',String(picked));
      }
      if(folder&&el.getAttribute('aria-expanded')!==String(!closed)){
        el.setAttribute('aria-expanded',String(!closed));
        const toggle=el.querySelector('[data-fold]');
        toggle?.classList.toggle('closed',closed);toggle?.setAttribute('aria-label',(closed?'展开':'折叠')+node.name);
      }
    }
    list.querySelectorAll('[data-fold]').forEach(el=>el.onclick=e=>{
      e.stopPropagation();folds.toggle(el.dataset.fold);tree(q,kindFilter);
    });
    list.querySelectorAll('[data-node-menu]').forEach(el=>el.onclick=e=>{e.stopPropagation();const r=el.getBoundingClientRect();context(el.dataset.nodeMenu,{x:r.right,y:r.bottom});});
    bindTreeDrag(list);
  }
  function clearDropTarget(){
    const row=treeDrag?.target;if(!row)return;
    row.classList.toggle('is-drop-parent',false);row.classList.toggle('is-drop-invalid',false);
    row.title=row.dataset.dragTitle;delete row.dataset.dragTitle;treeDrag.target=null;
  }
  function finishTreeDrag(list){
    clearDropTarget();treeDrag=null;state.suppressTreeClickUntil=Date.now()+250;
    list.querySelectorAll('[data-bone]').forEach(item=>item.classList.toggle('is-node-dragging',false));
  }
  function bindTreeDrag(list){
    list.querySelectorAll('[data-bone]').forEach(row=>{
      if(row.ondragstart)return;
      row.ondragstart=e=>{
        if(e.target.closest?.('button')){e.preventDefault();return;}
        const p=project(),ids=selectionFor(row.dataset.bone);
        if(!ids.length||ids.some(id=>isInstanceChild(nodeOf(p,id)))){e.preventDefault();toast('引用预设的只读子节点不能直接拖动，请拖动实例根节点或打开源预设。',true);return;}
        stop();
        // The receiving tree or resource browser selects on a successful drop.
        // Changing selection here would leave the inspector stale on Escape.
        treeDrag={ids,project:p,revision:state.revision};
        e.dataTransfer.effectAllowed='copyMove';e.dataTransfer.setData('application/x-atelier-node-ids',JSON.stringify(ids));
        list.querySelectorAll('[data-bone]').forEach(item=>item.classList.toggle('is-node-dragging',ids.includes(item.dataset.bone)));
      };
      row.ondragover=e=>{
        if(!treeDrag||treeDrag.project!==project()||treeDrag.revision!==state.revision)return;
        e.preventDefault();e.stopPropagation();
        if(treeDrag.target===row){e.dataTransfer.dropEffect=treeDrag.effect;return;}
        clearDropTarget();treeDrag.target=row;
        const reason=reparentNodeError(project(),treeDrag.ids,row.dataset.bone);
        treeDrag.effect=reason?'none':'move';e.dataTransfer.dropEffect=treeDrag.effect;
        row.classList.toggle(reason?'is-drop-invalid':'is-drop-parent',true);
        row.dataset.dragTitle=row.title||'';row.title=reason||'释放以成为「'+nodeOf(project(),row.dataset.bone).name+'」的子节点';
      };
      row.ondragleave=e=>{if(treeDrag?.target===row&&!row.contains?.(e.relatedTarget))clearDropTarget();};
      row.ondrop=e=>{
        if(!treeDrag)return;
        e.preventDefault();e.stopPropagation();const active=treeDrag;finishTreeDrag(list);
        if(active.project!==project()||active.revision!==state.revision)return toast('工程已改变，请重新拖动。',true);
        const parent=row.dataset.bone,reason=reparentNodeError(project(),active.ids,parent);
        if(reason)return toast(reason,true);
        const roots=selectedBranchRoots(project(),active.ids);
        if(roots.every(id=>nodeOf(project(),id).parent===parent))return;
        if(commit('移动节点到新父级',doc=>reparentNodes(doc,active.ids,parent))){
          folds.reveal(project(),roots[0]);focusSelection(active.ids,roots[0]);
          toast('已调整父级 · 节点位置保持，动画会继承新父级');
        }
      };
      row.ondragend=()=>{
        if(!treeDrag)return;
        finishTreeDrag(list);
        if(row.ownerDocument?.activeElement===row)list.querySelector('.primary-selection')?.focus({preventScroll:true});
      };
    });
  }
  function routeScene(action,id){closeDialog();if(sceneAction)sceneAction(action,id);else toast('请从右侧实例属性进入源预设。');}
  function duplicate(id){
    duplicateSelected(selectionFor(id));
  }
  function removeDialog(id){
    removeSelected(selectionFor(id));
  }
  function duplicateSelected(ids=selectedIds()){
    const reason=branchEditError(project(),ids,'copy');if(reason)return toast(reason,true);
    let next;if(commit('复制所选节点分支',doc=>{next=duplicateBranches(doc,ids);})){closeDialog();focusSelection(next,next[0]);}
  }
  function removeSelected(ids=selectedIds()){
    const p=project(),reason=branchEditError(p,ids,'delete');if(reason)return toast(reason,true);
    const roots=selectedBranchRoots(p,ids),used=new Set(roots.flatMap(id=>[...subtree(p,id)])),layers=p.layers.filter(layer=>used.has(layer.bone)&&!layer.carrier);
    show(roots.length===1?'删除分支':'删除所选分支',`<p>将删除 ${roots.length} 个分支中的 ${used.size} 个节点、${layers.length} 个图层及其动画轨道。可以一次撤销恢复。</p><p class="help-text">${roots.map(id=>esc(nodeOf(p,id).name)).join('、')}</p>`,'删除分支',()=>{
      if(project()!==p)throw Error('工程已改变，请重新选择要删除的节点。');
      let parent;if(commit('删除所选节点分支',doc=>{parent=deleteBranches(doc,ids);})){closeDialog();focus(parent,state.stage);}
    });
  }
  function setSelectedLocked(locked,ids=selectedIds()){
    if(!ids.length)return;
    if(commit(locked?'锁定所选节点':'解锁所选节点',doc=>setNodesLocked(doc,ids,locked)))toast((locked?'已锁定 ':'已解锁 ')+ids.length+' 个节点');
  }
  function actions(id){
    const p=project(),b=nodeOf(p,id);if(!b)return;
    stop();focus(id,state.stage);
    const access=nodeBranchActions(p,id),source=isInstanceChild(b),instance=isSceneInstance(b);
    const item=(key,label,ic,disabled=false)=>`<button class="an-action ${key==='remove'?'danger':''}" id="an-action-${key}" ${disabled?'disabled':''}>${icon(ic,17)}<span>${label}</span>${icon('chevron-right',13)}</button>`;
    modal('节点操作 · '+b.name,`<div class="an-action-menu"><p class="an-action-caption">${source?'引用子节点只读。修改源预设后，应用到实例即可更新。':instance?'引用实例的变换可在当前预设调整；内部节点由源预设管理。':`${esc(nodeNames[b.kind||'bone'])} · ${esc(b.id)}`}</p>
      ${source?item('source','编辑源场景','scene')+item('owner','选择实例根节点','link'):
        item('settings',instance?'实例设置':'节点设置','settings')+(instance?item('source','编辑源场景','scene'):'')+item('add',instance?'添加本地子节点':'添加子节点','plus')+
        item('visible',b.visible===false?'显示控制点':'隐藏控制点',b.visible===false?'eye':'eye-off')+
        item('lock',b.locked?'解锁节点':'锁定节点',b.locked?'unlock':'lock')+
        (instance?'':`<div class="an-action-separator"></div>${item('copy','复制分支','copy',!access.canCopy)}${item('remove','删除分支','trash',!access.canDelete)}${access.reason?`<p class="an-action-caption">${access.reason}</p>`:''}`)}
      </div>`);
    const bind=(key,fn)=>{const el=field('action-'+key);if(el)el.onclick=fn;};
    bind('source',()=>routeScene('source',id));bind('owner',()=>{closeDialog();focus(b.instanceOwner);});
    bind('settings',()=>instance?routeScene('settings',id):details());
    bind('add',()=>nodeDialog());bind('copy',()=>duplicate(id));bind('remove',()=>removeDialog(id));
    for(const key of ['visible','lock'])bind(key,()=>{
      if(commit(key==='visible'?'切换控制点可见性':'切换节点锁定',doc=>{
        const node=assertEditableNode(doc,id);if(!node)throw Error('节点已不存在。');
        if(key==='visible')node.visible=node.visible===false;else node.locked=!node.locked;
      }))closeDialog();
    });
  }
  function context(id,position,extra=[]){
    const b=nodeOf(project(),id);if(!b)return;
    const ids=selectionFor(id);stop();focusSelection(ids,id,state.stage);
    $('treeList').querySelector('.selected')?.focus({preventScroll:true});
    if(ids.length>1){
      const readonly=ids.some(key=>isInstanceChild(nodeOf(project(),key))),copyReason=branchEditError(project(),ids,'copy'),deleteReason=branchEditError(project(),ids,'delete');
      const items=[
        {label:'主选节点属性',shortcut:'F2',action:details},
        ...(onSaveBranch?[{label:'保存为场景…',disabled:readonly||selectedBranchRoots(project(),ids).length!==1,reason:'请选择一个完整的本地节点分支。',action:()=>onSaveBranch(selectedBranchRoots(project(),ids)[0])}]:[]),
        {separator:true},
        {label:'锁定所选节点',disabled:readonly,reason:readonly?'引用子节点需进入源预设编辑。':'',action:()=>setSelectedLocked(true,ids)},
        {label:'解锁所选节点',disabled:readonly,reason:readonly?'引用子节点需进入源预设编辑。':'',action:()=>setSelectedLocked(false,ids)},
        {separator:true},
        {label:'复制选中分支',shortcut:'Ctrl D',disabled:!!copyReason,reason:copyReason,action:()=>duplicateSelected(ids)},
        {label:'删除选中分支…',shortcut:'Delete',danger:true,disabled:!!deleteReason,reason:deleteReason,action:()=>removeSelected(ids)}
      ];
      if(extra.length)items.push({separator:true},...extra);
      return contextMenu({...position,label:'已选 '+ids.length+' 个节点 · '+selectedBranchRoots(project(),ids).length+' 个分支',items});
    }
    const access=nodeBranchActions(project(),id),source=isInstanceChild(b),instance=isSceneInstance(b);
    const owner=source?nodeOf(project(),b.instanceOwner):b;
    const assetId=project().sceneLibrary?.[owner?.sceneInstance?.resourceId]?.projectAssetId;
    const editSource={label:assetId?'编辑源场景':'编辑源预设',action:()=>routeScene('source',id)};
    const convertDisabled=instance||b.locked,convertReason=instance?'引用实例根节点必须保持为 Node2D；请先解除引用。':b.locked?'请先解锁节点。':'';
    const items=source?[
      editSource,
      {label:'选择实例根节点',action:()=>focus(b.instanceOwner,state.stage)}
    ]:[
      {label:instance?'实例设置':'节点属性 / 重命名',shortcut:'F2',action:()=>instance?routeScene('settings',id):details()},
      ...(instance?[editSource]:[]),
      {label:'更改类型…',disabled:convertDisabled,reason:convertReason,action:()=>changeTypeDialog(id)},
      {label:'添加子节点…',action:()=>nodeDialog()},
      ...(onSaveBranch?[{label:'保存为场景…',action:()=>onSaveBranch(id)}]:[]),
      {separator:true},
      {label:b.visible===false?'显示控制点':'隐藏控制点',action:()=>commit('切换控制点可见性',doc=>{const n=assertEditableNode(doc,id);n.visible=n.visible===false;})},
      {label:b.locked?'解锁节点':'锁定节点',action:()=>commit('切换节点锁定',doc=>{const n=assertEditableNode(doc,id);n.locked=!n.locked;})},
      {separator:true},
      {label:'复制分支',shortcut:'Ctrl D',disabled:!access.canCopy,reason:access.reason,action:()=>duplicate(id)},
      {label:'删除分支…',shortcut:'Delete',danger:true,disabled:!access.canDelete,reason:access.reason,action:()=>removeDialog(id)}
    ];
    if((instance||source)&&api.onRevealSource){
      if(assetId)items.splice(source?1:2,0,{label:'在资源库中定位',action:()=>api.onRevealSource(assetId)},
        ...(!source&&api.onRelink?[{label:'重新关联场景…',disabled:!!b.locked,reason:'请先解锁实例。',action:()=>api.onRelink(id)}]:[]));
    }
    if(extra.length)items.push({separator:true},...extra);
    return contextMenu({...position,label:(nodeClassName(b)||'节点')+' · '+b.name,items});
  }
  function changeTypeDialog(id=current()?.id){
    const p=project(),b=nodeOf(p,id);
    if(!isPresetProject(p))return toast('请打开有效的当前格式预设。',true);
    if(!b)return toast('节点已不存在。',true);
    if(isInstanceChild(b))return routeScene('source',b.id);
    if(isSceneInstance(b))return toast('引用实例根节点必须保持为 Node2D；请先解除引用后再更改类型。',true);
    const stage=state.stage,fromKind=b.kind||'bone';
    show('更改节点类型 · '+b.name,`<div id="an-convertEditor" class="an-node-creator">
      <p class="an-create-intro">当前类型：<strong>${esc(nodeClassName(b))}</strong>（${esc(b.name)}）。选择新的节点类型，兼容属性会保留，不兼容的数据会提前列出。</p>
      <div class="an-node-layout"><div class="an-node-browser">
        <label class="an-node-search">${icon('search',16)}<input id="an-convertSearch" type="search" placeholder="搜索节点类型…" aria-label="搜索目标节点类型" autocomplete="off"></label>
        <div id="an-convertList" class="an-type-list" role="listbox" aria-label="目标节点类型"></div>
      </div><div class="an-node-config">
        <input id="an-convertKind" type="hidden" value="${esc(fromKind)}">
        <div class="an-type-heading"><span id="an-convertIcon" class="an-type-icon"></span><div><h3 id="an-convertName"></h3><span id="an-convertClass"></span></div></div>
        <p id="an-convertDesc" class="an-type-description"></p>
        <div id="an-convertPreview" class="an-convert-preview" role="status"></div>
      </div></div></div>`,'更改类型',()=>{
      if(project()!==p)throw Error('工程已改变，请重新打开更改类型窗口。');
      const targetKind=value('convertKind'),preview=previewNodeTypeChange(p,b.id,targetKind);
      if(!preview.allowed)throw Error(preview.blockers[0]);
      if(!preview.changed){closeDialog();return;}
      const confirmed=!!field('convertConfirm')?.checked;
      if(preview.destructive&&!confirmed)throw Error('请先勾选确认移除不兼容属性。');
      if(commit('更改节点类型',doc=>changeNodeType(doc,b.id,targetKind,{allowDestructive:confirmed}))){
        closeDialog();focus(b.id,stage);
        toast('已将「'+b.name+'」更改为 '+preview.toClass);
      }
    });
    field('convertEditor').closest?.('.modal')?.classList.add('an-node-dialog');
    let visibleTypes=[];const foldedTypes=new Set();
    const sync=()=>{
      const kind=value('convertKind'),type=nodeTypeCatalog.find(t=>t.kind===kind)||nodeTypeCatalog[0];
      const preview=previewNodeTypeChange(p,b.id,kind),chain=nodeInheritanceChain(kind);
      field('convertName').textContent=type.className+' · '+type.name;
      field('convertClass').textContent=chain.length>1?'继承：'+chain.slice(1).join(' ◁ '):'基础根节点类';
      field('convertIcon').innerHTML=icon(nodeIcons[kind],22);field('convertIcon').className='an-type-icon an-'+kind;
      field('convertDesc').textContent=type.description;
      const blocks=[];
      if(preview.blockers.length)blocks.push(`<div class="an-convert-box is-danger"><strong>无法更改类型</strong><ul>${preview.blockers.map(item=>`<li>${esc(item)}</li>`).join('')}</ul></div>`);
      if(preview.removed.length)blocks.push(`<div class="an-convert-box is-warning"><strong>将移除的不兼容属性</strong><ul>${preview.removed.map(item=>`<li>${esc(item)}</li>`).join('')}</ul><label class="an-convert-confirm"><input type="checkbox" id="an-convertConfirm"><span>我已确认移除上述不兼容属性（可一次撤销恢复）</span></label></div>`);
      if(preview.warnings.length)blocks.push(`<div class="an-convert-box"><strong>变更说明</strong><ul>${preview.warnings.map(item=>`<li>${esc(item)}</li>`).join('')}</ul></div>`);
      if(preview.kept.length)blocks.push(`<div class="an-convert-box"><strong>保留内容</strong><ul>${preview.kept.map(item=>`<li>${esc(item)}</li>`).join('')}</ul></div>`);
      field('convertPreview').innerHTML=blocks.join('');
      const updateSubmit=()=>{
        const confirmed=!preview.destructive||!!field('convertConfirm')?.checked;
        field('ok').disabled=!preview.allowed||!preview.changed||!confirmed;
        field('ok').textContent=!preview.changed?'当前类型':preview.destructive?'确认更改为 '+type.className:'更改为 '+type.className;
      };
      if(field('convertConfirm'))field('convertConfirm').onchange=updateSubmit;
      updateSubmit();
      field('convertList').querySelectorAll('[data-node-kind]').forEach(el=>{
        const active=el.dataset.nodeKind===kind;el.classList.toggle('selected',active);el.setAttribute('aria-selected',String(active));el.tabIndex=active?0:-1;
      });
    };
    const choose=kind=>{field('convertKind').value=kind;sync();};
    const renderTypes=()=>{
      const q=value('convertSearch');
      visibleTypes=findNodeTypes(q,foldedTypes);
      field('convertList').innerHTML=renderNodeTypeTreeHTML(visibleTypes,{idPrefix:'an-convert-type-',folded:foldedTypes,query:q,currentKind:fromKind});
      if(visibleTypes.length&&!visibleTypes.some(t=>t.kind===value('convertKind')))field('convertKind').value=visibleTypes[0].kind;
      field('convertList').querySelectorAll('[data-node-kind]').forEach(el=>{
        el.onclick=e=>{
          const fold=e?.target?.closest?.('[data-type-fold]');
          if(fold?.dataset?.typeFold){e.stopPropagation?.();const k=fold.dataset.typeFold;foldedTypes.has(k)?foldedTypes.delete(k):foldedTypes.add(k);renderTypes();return;}
          choose(el.dataset.nodeKind);
        };
        el.ondblclick=()=>{choose(el.dataset.nodeKind);if(!field('ok').disabled)field('ok').click();};
        el.onkeydown=e=>{
          if(e.key==='ArrowDown'||e.key==='ArrowUp'){
            e.preventDefault();const i=visibleTypes.findIndex(t=>t.kind===el.dataset.nodeKind),next=visibleTypes[(i+(e.key==='ArrowDown'?1:-1)+visibleTypes.length)%visibleTypes.length];
            choose(next.kind);field('convert-type-'+next.kind)?.focus();
          }else if(e.key==='Enter'){e.preventDefault();if(!field('ok').disabled)field('ok').click();}
        };
      });
      sync();
    };
    field('convertSearch').oninput=renderTypes;
    renderTypes();field('convertSearch').focus();
  }
  function details(){
    const b=current(),kind=b.kind||'bone',p=project(),fixed=!b.parent||b.locked;
    if(!isPresetProject(p))return toast('请打开有效的当前格式预设。',true);
    const root=b===presetRoot(p);
    if(isInstanceChild(b)||isSceneInstance(b))return routeScene(isInstanceChild(b)?'source':'settings',b.id);
    const used=subtree(p,b.id),ls=(p.layers||[]).filter(l=>used.has(l.bone)&&!l.carrier);
    const access=nodeBranchActions(p,b.id);
    show('节点设置',`<div class="an-edit"><div class="an-hint">${nodeClassName(b)}　·　${esc(b.id)}　·　${ls.length} 个图片附件</div>
      ${textField('label','显示名称',b.name,'maxlength="72"')}
      ${root?'<details class="an-node-advanced" hidden>'+pick('purpose','导出分类',Object.entries(assetNames).map(([k,t])=>option(k,t,k===typeOf(p))).join(''))+'</details>':''}
      ${fixed?'':pick('parent','父节点',parents(b.parent,used))}
      ${isSpatialNode(b)?'<div class="property-grid">'+num('x','轴心 X',b.x)+num('y','轴心 Y',b.y)+'</div>':''}
      <p class="help-text">${kind==='node'?'Node 只组织父子层级，不包含二维变换。需要位置或动画时，在其下添加 Node2D 或更改节点类型。':kind==='bone'?'坐标基于绑定画布。修改父级或轴心会影响这个节点下的所有动作，绑定原图位置保持不变。':'坐标基于预设画布。这里调整节点轴心，图片在初始姿势中的位置保持不变；修改父级或轴心会影响连续二维子节点的动作。'}</p>
      <div class="an-buttons">${btn('add','添加子节点')}${b.locked?'':btn('change-type','更改类型…','settings')}${access.canCopy?btn('dup','复制分支','copy'):''}${access.canDelete?btn('del','删除分支','trash'):''}</div></div>`,'保存设置',()=>{
      if(b.locked)throw Error('请先解锁节点。');
      const x=isSpatialNode(b)?number('x'):undefined,y=isSpatialNode(b)?number('y'):undefined,name=value('label').trim(),parent=field('parent')?.value;
      if(!name||isSpatialNode(b)&&![x,y].every(Number.isFinite))throw Error('请输入名称和有效坐标。');
      if(commit('编辑节点',doc=>{
        const v=assertEditableNode(doc,b.id);v.name=name;if(isSpatialNode(v)){v.tipX+=x-v.x;v.tipY+=y-v.y;v.x=x;v.y=y;}
        if(root)setPresetType(doc,value('purpose'));
        if(parent&&parent!==v.parent)reparentNodes(doc,[v.id],parent);
      })){closeDialog();focus(b.id,state.stage);}
    });
    if(field('add'))field('add').onclick=()=>nodeDialog();
    if(field('change-type'))field('change-type').onclick=()=>changeTypeDialog(b.id);
    if(access.canCopy)field('dup').onclick=()=>duplicate(b.id);
    if(access.canDelete)field('del').onclick=()=>removeDialog(b.id);
  }
  function nodeDialog(defaultKind='node'){
    const p=project();if(!isPresetProject(p))return toast('请打开有效的当前格式预设。',true);
    const parent=nodeOf(p,state.selected)||presetRoot(p);
    // A new node under a logical Node starts its own local transform chain.
    const parentId=parent.id,{x,y}=isSpatialNode(parent)?parent:{x:0,y:0};
    const stage=state.stage,initial=nodeTypeCatalog.some(t=>t.kind===defaultKind)?defaultKind:'node';
    const selectCreated=id=>{
      focus(id,stage);
      $('treeList').querySelector('.primary-selection')?.focus({preventScroll:true});
    };
    show('添加节点',`<div id="an-nodeEditor" class="an-node-creator">
      <div class="an-node-layout"><div class="an-node-browser">
        <label class="an-node-search">${icon('search',15)}<input id="an-typeSearch" type="search" placeholder="搜索节点类型…" aria-label="搜索节点类型" autocomplete="off"></label>
        <div id="an-typeList" class="an-type-list" role="listbox" aria-label="节点类型"></div>
      </div><div class="an-node-config">
        <input id="an-kind" type="hidden" value="${initial}">
        <div class="an-type-heading"><span id="an-typeIcon" class="an-type-icon"></span><div><h3 id="an-typeName"></h3><span id="an-typeClass"></span></div></div>
        <p id="an-desc" class="an-type-description"></p>
        <div id="an-unavailable" class="an-node-unavailable" role="status" hidden><p id="an-unavailableText"></p></div>
      </div></div>
      <div class="an-node-bottom-bar">
        <div class="an-destination">${icon('hierarchy',14)}<span>父节点 · ${esc(parent.name)}</span></div>
        <label class="an-bottom-name-field"><span>节点名称</span><input class="input" id="an-label" maxlength="64" autocomplete="off"></label>
      </div></div>`,'创建',async el=>{
      if(project()!==p)throw Error('工程已改变，请重新打开添加节点窗口。');
      const kind=value('kind'),support=nodeCreationSupport(p,kind,parentId);
      if(!support.allowed)throw Error(support.reason);
      const name=value('label').trim();
      if(kind==='sprite'){
        const next=structuredClone(p),context=api.captureContext();
        const id=addEmptyImageNode(next,parentId,name,'',x,y,transparent()).id;
        if(await recordNew(next,context,el,'添加图片节点'))selectCreated(id);
        return;
      }
      let id;
      if(commit('添加'+nodeNames[kind],next=>{
        id=addNode(next,kind,parentId,name,'',x,y).id;
        if(kind==='emitter'||kind==='trail'){
          const a=next.animations.find(a=>a.id===animation().id);
          if(a)(a.effects??={})[id]=[{start:state.time>=a.duration?0:state.time,end:a.duration}];
        }
      })){closeDialog();selectCreated(id);}
    });
    field('nodeEditor').closest?.('.modal')?.classList.add('an-node-dialog');
    let visibleTypes=[];const foldedTypes=new Set();
    const sync=()=>{
      const kind=value('kind'),type=nodeTypeCatalog.find(t=>t.kind===kind),support=nodeCreationSupport(p,kind,parentId);
      const chain=nodeInheritanceChain(kind);
      field('typeName').textContent=type.className+' · '+type.name;field('typeClass').textContent=chain.length>1?'继承：'+chain.slice(1).join(' ◁ '):'基础节点';
      field('typeClass').title=field('typeClass').textContent;
      field('typeIcon').innerHTML=icon(nodeIcons[kind],20);field('typeIcon').className='an-type-icon an-'+kind;
      field('desc').textContent=type.description;
      field('label').placeholder=type.className;
      field('unavailable').hidden=support.allowed;field('unavailableText').textContent=support.reason;
      field('ok').disabled=!support.allowed||!visibleTypes.length;
      field('typeList').querySelectorAll('[data-node-kind]').forEach(el=>{
        const active=el.dataset.nodeKind===kind;el.classList.toggle('selected',active);el.setAttribute('aria-selected',String(active));el.tabIndex=active?0:-1;
      });
    };
    const choose=kind=>{field('kind').value=kind;sync();};
    const renderTypes=()=>{
      const q=value('typeSearch');
      visibleTypes=findNodeTypes(q,foldedTypes);
      field('typeList').innerHTML=renderNodeTypeTreeHTML(visibleTypes,{idPrefix:'an-type-',folded:foldedTypes,query:q});
      if(visibleTypes.length&&!visibleTypes.some(t=>t.kind===value('kind')))field('kind').value=visibleTypes[0].kind;
      field('typeList').querySelectorAll('[data-node-kind]').forEach(el=>{
        el.onclick=e=>{
          const fold=e?.target?.closest?.('[data-type-fold]');
          if(fold?.dataset?.typeFold){e.stopPropagation?.();const k=fold.dataset.typeFold;foldedTypes.has(k)?foldedTypes.delete(k):foldedTypes.add(k);renderTypes();return;}
          choose(el.dataset.nodeKind);
        };
        el.ondblclick=e=>{
          if(e.target.closest('[data-type-fold]'))return;
          choose(el.dataset.nodeKind);
          if(!field('ok').disabled)field('ok').click();
        };
        el.onkeydown=e=>{
          if(e.isComposing)return;
          if(e.key==='ArrowDown'||e.key==='ArrowUp'){
            e.preventDefault();const i=visibleTypes.findIndex(t=>t.kind===el.dataset.nodeKind),next=visibleTypes[(i+(e.key==='ArrowDown'?1:-1)+visibleTypes.length)%visibleTypes.length];
            choose(next.kind);field('type-'+next.kind)?.focus();
          }else if(e.key==='Enter'){e.preventDefault();if(!field('ok').disabled)field('ok').click();}
        };
      });
      sync();
    };
    field('typeSearch').oninput=renderTypes;
    field('typeSearch').onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='ArrowDown'&&visibleTypes.length){e.preventDefault();choose(visibleTypes[0].kind);field('type-'+visibleTypes[0].kind)?.focus();}
      else if(e.key==='Enter'&&visibleTypes.length){e.preventDefault();if(!field('ok').disabled)field('ok').click();}
    };
    field('label').onkeydown=e=>{if(!e.isComposing&&e.key==='Enter'&&!field('ok').disabled){e.preventDefault();field('ok').click();}};
    renderTypes();field('typeSearch').focus();
  }
  async function addImages(files,parent,x,y,el){
    const support=nodeCreationSupport(project(),'sprite',parent);if(!support.allowed)throw Error(support.reason);
    const next=structuredClone(project()),context=api.captureContext(),stage=state.stage;
    if(!files.length||files.length>40)throw Error('请选择 1 到 40 张图片。');
    const sources=await Promise.all(files.map(async f=>{
      const src=await fileData(f),im=await loadImage(src);
      return {src,width:im.naturalWidth,height:im.naturalHeight,name:f.name.replace(/\.[^.]+$/,'')};
    }));
    let id;
    for(const img of sources)id=addImageNode(next,parent,img,x,y).id;
    if(!next.layers.some(l=>l.visible!==false&&!sources.some(img=>next.textures[l.texture]?.src===img.src)))next.asset={...sources[0]};
    if(await recordNew(next,context,el,'导入图片节点'))focus(id,stage);
  }
  async function swap(task,host){
    const op={...beginProjectLoad(),host},next=await task;
    if(!host.isConnected)return;
    const opened=await replaceProject(next,'打开'+assetNames[typeOf(next)]+'预设',op);
    if(opened===false||!host.isConnected)return;
    closeDialog();focus(next.selectedBone||presetRoot(next).id);
    fit();
  }
  function hub(){
    if(onNewPreset)return emptyDialog();
    stop();
    const cards=[['character','角色','瑟琳 · 分层与蒙皮'],['effect','特效','流火 · 刀光与星屑'],['scene','场景','月蚀礼拜堂 · 环境循环']];
    modal('新建预设',`<p class="an-intro">所有作品都是可复用的预设。根节点定义用途，内部自由组合图片、骨骼、蒙皮、动作、粒子与特效。场景也使用同一套编辑方式。</p>
      <div class="an-starts"><button id="an-char" class="an-start primary">${icon('image',22)}<span><strong>从图片开始</strong><small>创建图片节点，再按需要拆分与制作动作</small></span>${icon('arrow-right',18)}</button><button id="an-empty" class="an-start">${icon('plus',22)}<span><strong>空白预设</strong><small>选择根节点用途，自由添加内容</small></span>${icon('arrow-right',18)}</button><button id="an-load" class="an-start">${icon('scene',22)}<span><strong>打开预设</strong><small>继续编辑已保存的预设工程</small></span>${icon('arrow-right',18)}</button></div>
      <div class="an-examples-title"><h3>先看看示例</h3><p>演示素材会作为独立工程打开，可随时回到你的工程。</p></div>
      <div class="an-cards">${cards.map(([k,title,sub])=>`<button class="an-card" data-demo="${k}"><canvas width="560" height="338" aria-label="${title}示例预览"></canvas><div><strong>${title}示例</strong><small>${sub}</small></div></button>`).join('')}</div>
      <div class="an-links">${btn('dust','更多示例：星仪分层','sparkles')}<span>示例用于熟悉工具，正式作品可从自己的图片开始。</span></div>`);
    const host=$('dialogRoot').querySelector('.modal');host.classList.add('an-hub');
    const tasks={scene:night,effect:async()=>slashDemo(),character:async()=>withSwordFx(await loadLayeredDemo())};
    for(const card of host.querySelectorAll('[data-demo]')){
      const key=card.dataset.demo;let job;
      const ready=()=>job||(job=tasks[key]().catch(error=>{job=null;throw error;}));
      card.onclick=async()=>{
        card.disabled=true;
        try{await swap(ready(),host);if(key==='effect'){state.time=.52;refresh();}}catch(error){toast(error.message,true);}
        finally{card.disabled=false;}
      };
      ready().then(async d=>{
        if(!host.isConnected)return;
        const res=await prepareImages(d);if(!host.isConnected)return;
        const c=card.querySelector('canvas'),g=c.getContext('2d'),w=d.canvas.width,h=d.canvas.height;
        const z=key==='scene'?Math.max(c.width/w,c.height/h):c.height/h*(key==='character'?1.58:1.04);
        g.translate(c.width/2,key==='character'?6:c.height/2);g.scale(z,z);g.translate(-w/2,key==='character'?0:-h/2);
        const time=key==='effect'?.52:.15;
        renderCharacter(g,d,samplePose(d,d.animations[0].id,time),res.image,{textureImages:res.textures,appearanceImages:res.appearances,animationId:d.animations[0].id,time});
      }).catch(e=>{if(card.isConnected)card.querySelector('small').textContent='预览加载失败，点按重试';});
    }
    field('char').onclick=creationDialog;
    field('empty').onclick=emptyDialog;
    field('dust').onclick=async()=>{try{await swap(sealEffect(),host);}catch(e){toast(e.message,true);}};
    field('load').onclick=()=>{closeDialog();$('projectInput').click();};
  }
  function emptyDialog(){
    stop();
    if(onNewPreset)return onNewPreset({type:'generic',rootKind:'node'});
    const rootOptions=nodeTypeCatalog.map(t=>option(t.kind,`${t.className} · ${t.name}`,t.kind==='node')).join('');
    show('新建预设',`<div class="an-edit">${textField('name','预设名称','','placeholder="未命名预设"')}${pick('rootKind','根节点类型',rootOptions)}<div class="property-grid">${num('width','宽度 px',1024)}${num('height','高度 px',1024)}</div><p class="help-text">可选择 Node、Node2D 或任意功能节点作为初始根节点；稍后也可随时更改类型。</p></div>`,'创建预设',el=>swap(newAsset('generic',value('name'),number('width'),number('height'),transparent(),{rootKind:value('rootKind')}),el));
  }
  function effectDialog(standalone=false){
    const p=project(),root=p.bones.find(b=>!b.parent),a=animation(),now=state.time>=a.duration?0:state.time;
    let custom;
    const {x,y}=sceneOrigin(p);
    show(standalone?'制作浮光特效':'插入特效副本',`<div class="an-edit">
      ${standalone?'':pick('preset','来源预设',option('dust','浮光 · 微尘')+option('seal','星仪 · 流金')+option('file','从预设工程导入'))}
      <div id="an-open" hidden><input type="file" accept=".json" id="an-fxFile"></div>
      <div id="an-embers" class="property-grid">${num('count','光点数量 1 – 32',10)+num('duration','上浮周期 s',3)+textField('color','颜色','#ffa453','type="color"')+num('seed','随机种子',51)}</div>
      ${standalone?'':`<div id="an-clipHost" hidden>${pick('fxClip','来源动作','')}</div>
      ${pick('parent','附着节点',parents(root.id))}
      <div class="property-grid">${num('x','节点位置 X',x)+num('y','节点位置 Y',y)+num('time','开始时间 s',now)+num('scale','缩放 %',Math.round(Math.min(p.canvas.width,p.canvas.height)*.09))}</div>
      <label class="an-tick"><input id="an-repeat" type="checkbox" checked> 重复到当前片段结束</label>`}
      <p class="help-text">${standalone?'光点会生成独立的图片节点和关键帧，可以继续编辑。':'只插入「'+esc(a.name)+'」并复制当前外观。各节点可独立编辑，源文件的后续修改不会同步。'}</p>
    </div>`,standalone?'新建特效':'插入当前动作',async el=>{
      const preset=standalone?'dust':value('preset');
      const fx=preset==='dust'?emberEffect({count:number('count'),duration:number('duration'),color:value('color'),seed:number('seed')}):preset==='seal'?sealEffect():custom;
      if(!fx)throw Error('请选择预设工程文件。');
      if(standalone)return swap(fx,el);
      const next=structuredClone(p),context=api.captureContext(),at=number('time');
      if(!Number.isFinite(at))throw Error('请填写特效开始时间。');
      const id=insertEffect(next,fx,{parent:value('parent'),clipId:a.id,sourceClip:value('fxClip'),at,x:number('x'),y:number('y'),scale:number('scale')/100,repeat:field('repeat').checked});
      if(await recordNew(next,context,el,'插入特效副本')){state.time=at;focus(id);toast('已生成独立分组与动画轨道');}
    });
    if(standalone)return;
    const clipSelect=fx=>{
      field('clipHost').hidden=!fx;
      field('fxClip').innerHTML=fx?.animations.map(a=>option(a.id,a.name)).join('')||'';
    };
    field('preset').onchange=()=>{
      const k=value('preset');field('embers').hidden=k!=='dust';field('open').hidden=k!=='file';
      clipSelect(k==='seal'?sealEffect():k==='file'?custom:null);
    };
    field('fxFile').onchange=async e=>{
      const f=e.target.files[0];custom=null;clipSelect(null);if(!f)return;
      try{const candidate=await importProjectFile(f);if(!e.target.isConnected||e.target.files[0]!==f)return;
        if(!isPresetProject(candidate))throw Error('请选择有效的预设工程。');
        custom=candidate;if(value('preset')==='file')clipSelect(custom);
      }catch(err){toast(err.message,true);}
    };
    field('fxClip').onchange=()=>{const src=value('preset')==='seal'?sealEffect():custom;field('repeat').checked=!!src?.animations.find(a=>a.id===value('fxClip'))?.loop;};
    field('parent').onchange=()=>{const b=nodeOf(p,value('parent'));field('x').value=b.x??x;field('y').value=b.y??y;};
  }
  return {hub,tree,details,changeTypeDialog,focus,nodeDialog,addImages,effectDialog,context,duplicate,remove:removeDialog,duplicateSelected,removeSelected,setSelectedLocked,reveal:id=>folds.reveal(project(),id),
    captureTreeView:()=>({...folds.capture(),kindFilter:state.treeKindFilter,scrollTop:$('treeList').scrollTop}),restoreTreeView:view=>folds.restore(project(),view)};
}

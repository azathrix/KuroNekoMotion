import {icon} from './icons.js';
import {openContextMenu, closeContextMenu} from './context-menu.js';
import {renderCharacter, samplePose, collectBounds} from './engine.js';
import {openSceneResource} from './scene-model.js';
import {RESOURCE_MIME, MAX_RESOURCE_PLACEMENT, resourceKinds, resourceKey, resourceDocumentKey, findResource, listResources,
  renameResource, removeUnusedResources, encodeResourceDragMany, decodeResourceDragMany} from './resource-model.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ref = resource => resource ? {kind:resource.kind, id:resource.id} : null;
const gridIcon = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>';
const listIcon = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1"/></svg>';
const dimensions = item => item.width && item.height ? `${Math.round(item.width)} × ${Math.round(item.height)}` : '图片资源';
export const RESOURCE_BROWSER_VIEW_KEY = 'atelier-motion-resource-view';
const columnNames = {name:'名称',type:'类型',size:'尺寸',references:'引用'};
const nameOrder = new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
let resourceBrowserCount = 0;
const resourceType = item => item.kind==='scene' ? `${item.category || '通用'}预设` : item.subkind==='sheet' ? `图集 · ${item.sprites.length} 切片` : item.subkind==='frame' ? '动画帧' : resourceKinds[item.kind] || item.kind;
const resourceArea = item => Number.isFinite(item.width) && Number.isFinite(item.height) && item.width>0 && item.height>0 ? item.width*item.height : null;

/** Sort only the view; missing dimensions stay last in either direction. */
export function sortResourceItems(items, key='source', direction='ascending') {
  if(!Object.hasOwn(columnNames,key))return [...items];
  const sign=direction==='descending'?-1:1;
  return items.map((item,index)=>({item,index})).sort((left,right)=>{
    const a=left.item,b=right.item;
    let order=0;
    if(key==='name')order=nameOrder.compare(a.name,b.name);
    else if(key==='type')order=nameOrder.compare(resourceType(a),resourceType(b));
    else if(key==='references')order=(a.usages?.length || 0)-(b.usages?.length || 0);
    else {
      const x=resourceArea(a),y=resourceArea(b);
      if(x===null || y===null)return x===y?left.index-right.index:x===null?1:-1;
      order=x-y || a.width-b.width || a.height-b.height;
    }
    return order*sign || nameOrder.compare(a.name,b.name) || left.index-right.index;
  }).map(({item})=>item);
}

/**
 * A view of the document's real textures, references and sceneLibrary.
 * All writes go through the host's existing commit / image-install paths.
 * Importing this module is safe without document, window or a mounted editor.
 */
export function initResourceBrowser(api) {
  const {container, getProject, commit, onImport, onPlace, onPlaceMany, onReimport, onOpenScene, onReveal, onImportFiles, onEditSprites,
    contextMenu=openContextMenu, toast=()=>{}} = api;
  if (!container || typeof getProject !== 'function') throw Error('资源库需要内容容器和 getProject。');
  const doc = container.ownerDocument;
  const detailsId = `resource-details-${++resourceBrowserCount}`;
  const controller = new AbortController(), signal = controller.signal;
  let savedView;
  try {savedView=(doc.defaultView?.localStorage ?? globalThis.localStorage)?.getItem(RESOURCE_BROWSER_VIEW_KEY);} catch (_) {}
  let projectRef = null, accessFlag = null, documentKey = '', items = [], visible = [], selected = null, selection = [], anchor = '', filter = 'all', query = '', view = savedView==='grid'?'grid':'list';
  let sortKey='source',sortDirection='ascending';
  let editingName = false, busy = false, destroyed = false, dragSession = null, previewDialog = null, detailsOpen = false;
  let resourceIndex = new Map();
  const imageCache = new Map(), previewCache = new Map();
  const canWrite = () => !busy && api.canEdit?.() !== false;
  const canPlace = item => !!item && !item.readOnly && !!(onPlace || onPlaceMany) && getProject().renderMode==='layers' && getProject().version===2 && canWrite();
  const selectedItem = () => selected ? findResource(getProject(), selected) : null;
  const selectedItems = () => selection.map(resource=>findResource(getProject(),resource)).filter(Boolean);
  const canPlaceItems = values => values.length>0 && values.length<=MAX_RESOURCE_PLACEMENT && values.every(canPlace) && (values.length===1 || !!onPlaceMany);
  const canReimport = item => item?.kind==='texture' && !item.readOnly && !!onReimport && canWrite();
  const listen = (element, type, handler) => element.addEventListener(type, handler, {signal});
  const report = error => toast(error?.message || String(error), true);
  function run(action) {
    if (busy || destroyed) return;
    try {
      const result = action();
      if (result?.then) {
        busy = true; updateBusy();
        Promise.resolve(result).catch(report).finally(()=>{busy=false;if(!destroyed){render();updateBusy();}});
      }
      return result;
    } catch (error) { report(error); }
  }

  container.classList.add('resource-browser');
  container.innerHTML = `<div class="rb-toolbar">
    <button class="rb-import" type="button" data-rb-action="import" title="导入资源" aria-label="导入资源">${icon('plus',15)}<span>导入</span>${icon('chevron-down',12)}</button>
    <label class="rb-search">${icon('search',14)}<input type="search" placeholder="搜索资源" aria-label="搜索资源" autocomplete="off" spellcheck="false"></label>
    <div class="rb-views" aria-label="资源显示方式"><button type="button" data-rb-view="list" aria-label="详细列表" title="详细列表" aria-pressed="${view==='list'}">${listIcon}</button><button type="button" data-rb-view="grid" aria-label="紧凑缩略图" title="紧凑缩略图" aria-pressed="${view==='grid'}">${gridIcon}</button></div>
  </div><div class="rb-context"><div class="rb-location" aria-label="资源位置"></div>
  <div class="rb-filters" aria-label="资源类别">${[['all','全部'],...Object.entries(resourceKinds)].map(([kind,name])=>`<button type="button" data-rb-filter="${kind}" aria-pressed="${kind==='all'}">${name}<span data-rb-count="${kind}">0</span></button>`).join('')}</div></div>
  <div class="rb-main"><div class="rb-list" role="${view==='list'?'grid':'listbox'}" aria-label="当前工程资源" aria-multiselectable="true" tabindex="0"></div><aside id="${detailsId}" class="rb-inspector" aria-label="资源详情"></aside></div>
  <div class="rb-footer"><span class="rb-count" aria-live="polite"></span><span class="rb-hint">拖入场景以复用</span><button type="button" class="rb-details-toggle" data-rb-action="toggle-details" aria-label="展开资源详情" aria-controls="${detailsId}" aria-expanded="false" disabled>${icon('chevron-down',12)}详情</button></div>`;
  const list = container.querySelector('.rb-list'), details = container.querySelector('.rb-inspector'), search = container.querySelector('input[type=search]'), location = container.querySelector('.rb-location');
  const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(entries=>{
    for (const entry of entries) if (entry.isIntersecting) {observer.unobserve(entry.target);paintScene(entry.target);}
  }, {root:list, rootMargin:'100px'}) : null;

  function itemForElement(element) {
    return resourceIndex.get(element?.closest?.('[data-resource-key]')?.dataset.resourceKey) || null;
  }
  function readImage(src) {
    if (!imageCache.has(src)) {
      const promise = new Promise((resolve,reject)=>{
        const image = new Image();
        image.decoding='async'; image.onload=()=>resolve(image); image.onerror=()=>reject(Error('图片预览暂不可用。'));
        image.src=src;
      });
      imageCache.set(src,promise);
      if(imageCache.size>80)imageCache.delete(imageCache.keys().next().value);
    }
    return imageCache.get(src);
  }
  async function scenePreview(project, id) {
    // Definitions and their revision numbers are authoritative; thumbnails are
    // disposable derived views and never become project image assets.
    const stamp = resourceDocumentKey(project)+'/'+id+'/'+JSON.stringify(Object.entries(project.sceneLibrary || {}).map(([key,value])=>[key,value.revision]));
    if (!previewCache.has(stamp)) {
      const promise = (async()=>{
        const source = openSceneResource(project,id), clip = source.animations[0], time = Math.min(.7,clip.duration*.35);
        const textureImages = Object.fromEntries(await Promise.all(Object.entries(source.textures || {}).map(async([key,value])=>[key,await readImage(value.src)])));
        const pose=samplePose(source,clip.id,time), bounds=collectBounds(source,pose,Math.max(source.canvas.width,source.canvas.height)*.035);
        const canvas=doc.createElement('canvas');canvas.width=480;canvas.height=320;
        const context=canvas.getContext('2d'), scale=Math.min(452/Math.max(1,bounds.width),292/Math.max(1,bounds.height));
        context.translate(240-(bounds.x+bounds.width/2)*scale,160-(bounds.y+bounds.height/2)*scale);context.scale(scale,scale);
        renderCharacter(context,source,pose,null,{textureImages,animationId:clip.id,time});
        return canvas;
      })();
      // Store a handled rejection so a discarded/offscreen preview never emits
      // an unhandled rejection after the user switches documents.
      promise.catch(()=>{});previewCache.set(stamp,promise);
      if(previewCache.size>40)previewCache.delete(previewCache.keys().next().value);
    }
    return previewCache.get(stamp);
  }
  function paintScene(canvas) {
    const id=canvas.dataset.rbScene, project=getProject();
    if(!id || !project.sceneLibrary?.[id])return;
    scenePreview(project,id).then(source=>{
      if(destroyed || !canvas.isConnected)return;
      const context=canvas.getContext('2d');context.clearRect(0,0,canvas.width,canvas.height);context.drawImage(source,0,0,canvas.width,canvas.height);
      canvas.classList.add('rb-preview-ready');
    }).catch(()=>{if(canvas.isConnected)canvas.parentElement?.classList.add('rb-preview-failed');});
  }
  function thumb(item,large=false) {
    if(item.kind==='scene')return `<span class="rb-thumb rb-scene-thumb">${icon('scene',large?28:23)}<canvas width="${large?480:180}" height="${large?320:120}" data-rb-scene="${esc(item.id)}" aria-label="${esc(item.name)}静态预览"></canvas></span>`;
    return `<span class="rb-thumb"><img src="${esc(item.src)}" alt="" loading="lazy" draggable="false"></span>`;
  }
  function itemTitle(item) {
    return `${item.name}\n${item.kind==='scene'?`${item.category}场景 · ${item.nodeCount} 个节点`:dimensions(item)}\n${item.usages.length?`关联 ${item.usages.length} 处`:'尚未使用'}${canPlace(item)?(item.kind==='scene'?'\n拖入场景创建实例；双击编辑源预设':'\n拖入场景或双击添加图片节点'):''}`;
  }
  function renderList() {
    observer?.disconnect();
    const text=query.trim().toLocaleLowerCase();
    visible=sortResourceItems(items.filter(item=>(filter==='all'||item.kind===filter)&&(!text||`${item.name} ${item.id} ${resourceKinds[item.kind]} ${item.category || ''}`.toLocaleLowerCase().includes(text))),sortKey,sortDirection);
    resourceIndex=new Map(items.map(item=>[item.key,item]));
    list.dataset.view=view;
    list.setAttribute('role',view==='list'?'grid':'listbox');
    if(view==='list')list.setAttribute('aria-colcount','4');else list.removeAttribute('aria-colcount');
    const project=getProject(),category=filter==='all'?'全部资源':resourceKinds[filter];
    location.innerHTML=`${icon('folder',13)}<span class="rb-project-name" title="${esc(project.name || '未命名工程')}">${esc(project.name || '未命名工程')}</span><span class="rb-path-separator" aria-hidden="true">/</span><span class="rb-current-category">${esc(category)}</span>${text?'<span class="rb-search-state" title="'+esc(query.trim())+'">'+icon('search',11)+'搜索结果</span>':''}`;
    list.setAttribute('aria-label',`${project.name || '未命名工程'} · ${category}${text?' · 搜索 '+query.trim():''}`);
    const headings=view==='list'?`<div class="rb-columns" role="row">${Object.entries(columnNames).map(([key,name])=>{
      const current=sortKey===key,order=current?sortDirection:'none',next=current&&sortDirection==='ascending'?'降序':'升序';
      const explanation=key==='size'?'按像素面积排序；预设显示画布尺寸':key==='references'?'按实际使用位置数量排序':`按${name}排序`;
      return `<div class="rb-column rb-column-${key}" role="columnheader" aria-sort="${order}"><button type="button" data-rb-sort="${key}" aria-label="${name}${current?'，当前'+(sortDirection==='ascending'?'升序':'降序'):''}，点击${next}排列" title="${explanation}"><span>${name}</span><span class="rb-sort-arrow" aria-hidden="true">${current?(sortDirection==='ascending'?'↑':'↓'):''}</span></button></div>`;
    }).join('')}</div>`:'';
    if(!visible.length) {
      const empty=`<div class="rb-empty">${icon(text?'search':'folder',27)}<strong>${text?'没有匹配的资源':'这里还没有'+(filter==='all'?'资源':resourceKinds[filter])}</strong><p>${text?'试试资源名称、类型或 ID。':'导入图片或预设文件，之后可反复拖入画布。'}</p>${text?'<button type="button" data-rb-action="clear-search">清空搜索</button>':'<button type="button" data-rb-action="import">'+icon('plus',14)+'导入资源</button>'}</div>`;
      list.innerHTML=headings+(view==='list'?`<div role="row"><div role="gridcell" aria-colspan="4">${empty}</div></div>`:empty);
    } else {
      const keys=new Set(selection.map(resourceKey));
      const cellRole=view==='list'?' role="gridcell"':'';
      const tag=view==='list'?'div':'button',type=view==='list'?'':' type="button"';
      list.innerHTML=headings+visible.map(item=>`<${tag}${type} class="rb-item" role="${view==='list'?'row':'option'}" tabindex="-1" aria-selected="${keys.has(item.key)}" data-resource-key="${esc(item.key)}" draggable="${canPlace(item)}" title="${esc(itemTitle(item))}"><span class="rb-name-cell"${cellRole}>${thumb(item)}<span class="rb-item-text"><strong>${esc(item.name)}</strong><small>${item.kind==='scene'?esc(item.category)+' · 预设':item.legacy?'原始设计图 · 只读':item.kind==='reference'?'参考图':dimensions(item)}</small></span></span><span class="rb-cell-type"${cellRole}>${esc(resourceType(item))}</span><span class="rb-cell-size"${cellRole}>${resourceArea(item)===null?'—':dimensions(item)}</span><span class="rb-use ${item.usages.length?'is-used':''}"${cellRole} title="${item.usages.length?'使用位置 '+item.usages.length+' 处':'未使用'}">${item.usages.length}</span></${tag}>`).join('');
      for(const canvas of list.querySelectorAll('[data-rb-scene]'))observer?observer.observe(canvas):paintScene(canvas);
    }
    updateSelectionSummary();
  }
  function updateSelectionSummary() {
    container.querySelector('.rb-count').textContent=`${visible.length} 项${visible.length!==items.length?' / 共 '+items.length+' 项':''}${selection.length?' · 已选 '+selection.length+' 项':''}`;
    container.querySelector('.rb-hint').textContent=getProject().renderMode==='layers'?(selection.length?'Ctrl 加选 · Shift 连选':'选择资源 · 拖入场景复用'):'原图与参考 · 只读预览';
  }
  function updateBusy() {
    container.setAttribute('aria-busy',String(busy));
    for(const button of details.querySelectorAll('[data-rb-action="place"],[data-rb-action="rename"],[data-rb-action="remove"],[data-rb-action="reimport"]')) {
      const item=selectedItem(), values=selectedItems(), action=button.dataset.rbAction;
      button.disabled=action==='place'?!canPlaceItems(values):action==='reimport'?!canReimport(item):!canWrite()||!item||(action==='rename'?item.readOnly:values.some(value=>!value.canRemove));
    }
  }
  function renderDetails() {
    const item=selectedItem(), values=selectedItems();
    details.hidden=!item;
    details.classList.toggle('has-selection',!!item);
    details.classList.toggle('has-multiple',values.length>1);
    details.classList.toggle('is-expanded',detailsOpen);
    const toggle=container.querySelector('[data-rb-action="toggle-details"]');
    if(toggle){toggle.disabled=!item;toggle.setAttribute('aria-expanded',String(!!item&&detailsOpen));toggle.setAttribute('aria-label',detailsOpen?'收起资源详情':'展开资源详情');}
    if(!item) {details.innerHTML='<div class="rb-unselected">'+icon('image',20)+'<span>选择资源，查看预览和用途</span></div>';return;}
    if(values.length>1) {
      const blocked=values.filter(value=>!value.canRemove || value.readOnly), placeable=canPlaceItems(values);
      const reason=blocked.length?`${blocked.length} 项仍在使用，整批移除不可用。`: '全部尚未使用，可整体移除并撤销。';
      details.innerHTML=`<div class="rb-multi-heading">${icon('layers',19)}<div><strong>已选择 ${values.length} 项资源</strong><span>${esc(values.slice(0,3).map(value=>value.name).join('、'))}${values.length>3?'…':''}</span></div></div><div class="rb-detail-actions"><button type="button" data-rb-action="place" ${placeable?'':'disabled'}>${icon('plus',13)}全部放入场景</button><button type="button" data-rb-action="remove" ${!blocked.length&&commit&&canWrite()?'':'disabled'} title="${esc(reason)}">${icon('trash',13)}移除所选</button><button type="button" class="rb-compact-action" data-rb-action="clear-selection" title="取消选择" aria-label="取消资源选择">${icon('x',13)}</button></div><p class="rb-selection-note">${values.length>MAX_RESOURCE_PLACEMENT?`每次最多放入 ${MAX_RESOURCE_PLACEMENT} 项。`:reason}</p>`;
      return;
    }
    const editable=!item.readOnly&&!!commit&&canWrite();
    details.innerHTML=`<div class="rb-detail-top"><button type="button" class="rb-preview-button" data-rb-action="preview" title="放大预览 ${esc(item.name)}" aria-label="放大预览 ${esc(item.name)}">${thumb(item,true)}</button><div class="rb-detail-copy">${editingName?
      `<form class="rb-rename-form"><input aria-label="资源名称" value="${esc(item.name)}" maxlength="120" required><button type="submit" aria-label="保存名称" title="保存名称">${icon('check',14)}</button><button type="button" data-rb-action="cancel-rename" aria-label="取消重命名">${icon('x',14)}</button></form>`:
      `<strong class="rb-detail-name" title="${esc(item.name)}">${esc(item.name)}</strong>`}
      <span class="rb-detail-type">${item.legacy?'原始设计图 · 只读':resourceKinds[item.kind]} · ${item.kind==='scene'?`${item.nodeCount} 个节点 · 版本 ${item.revision}`:dimensions(item)}</span>
      <div class="rb-detail-actions"><button type="button" data-rb-action="place" ${canPlace(item)?'':'disabled'} title="${canPlace(item)?'放入当前预设，继续调整节点位置':'请先打开分层场景'}">${icon('plus',13)}放入场景</button>${item.kind==='scene'?`<button type="button" data-rb-action="open" ${onOpenScene?'':'disabled'} title="编辑共享的源预设">${icon('settings',13)}编辑源</button>`:''}${item.kind==='texture'&&!item.readOnly&&onEditSprites?`<button type="button" data-rb-action="edit-sprites" title="打开 Unity 风格 Sprite 切片编辑器（批量切图 / Pivot）">${icon('grid',13)}切片编辑</button>`:''}${item.kind==='texture'&&!item.readOnly?`<button type="button" data-rb-action="reimport" ${canReimport(item)?'':'disabled'} title="选择同尺寸图片，更新全部使用位置">${icon('upload',13)}重新导入</button>`:''}<button type="button" class="rb-compact-action" data-rb-action="more" aria-label="资源操作" title="资源操作">${icon('chevron-down',13)}</button></div>
    </div></div>
    ${item.kind==='texture'&&item.sprites?.length?`<details class="rb-usages" open><summary>已切分 Sprite · ${item.sprites.length} 项（目录：${esc(item.folder||'Sheets')}）</summary><div class="rb-usage-list">${item.sprites.slice(0,24).map(s=>`<div style="display:flex;justify-content:space-between;padding:2px 6px;font-size:11.5px"><span>${esc(s.name)}</span><small class="muted">${s.rect.width}×${s.rect.height} · Pivot (${s.pivot.x},${s.pivot.y})</small></div>`).join('')}${item.sprites.length>24?`<small class="muted" style="padding:2px 6px">…共 ${item.sprites.length} 个切片</small>`:''}</div></details>`:''}
    <details class="rb-usages"><summary>${icon('link',12)}${item.usages.length?`使用位置 · ${item.usages.length} 处`:'尚未使用，可拖入场景'}</summary>${item.usages.length?`<div class="rb-usage-list">${item.usages.map((use,index)=>`<button type="button" data-rb-usage="${index}" ${(use.kind==='document'||!onReveal)&&!(use.kind==='source'&&onOpenScene)?'disabled':''}><span>${esc(use.name)}</span><small>${esc(use.detail)}</small>${icon('arrow-right',12)}</button>`).join('')}</div>`:'<p>移除未使用资源可撤销。场景内节点不会随资源重命名。</p>'}</details>`;
    details.querySelectorAll('[data-rb-scene]').forEach(paintScene);
    if(editingName) {
      const form=details.querySelector('.rb-rename-form'), input=form.querySelector('input');
      input.focus();input.select();
      form.onsubmit=event=>{event.preventDefault();finishRename(input.value);};
      input.onkeydown=event=>{event.stopPropagation();if(event.key==='Escape'){editingName=false;renderDetails();list.focus();}};
    }
    if(!editable&&editingName){editingName=false;renderDetails();}
  }
  function syncSelection({focus=false}={}) {
    const keys=new Set(selection.map(resourceKey));
    for(const button of list.querySelectorAll('[data-resource-key]'))button.setAttribute('aria-selected',String(keys.has(button.dataset.resourceKey)));
    updateSelectionSummary();
    renderDetails();
    if(focus) {
      const button=[...list.querySelectorAll('[data-resource-key]')].find(element=>element.dataset.resourceKey===resourceKey(selected));
      button?.focus({preventScroll:true});button?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
  }
  function selectMany(resources, {focus=false,primary,keepAnchor=false}={}) {
    selection=[...new Map((resources || []).map(resource=>findResource(getProject(),resource)).filter(Boolean).map(item=>[item.key,ref(item)])).values()];
    selected=selection.find(resource=>resourceKey(resource)===resourceKey(primary)) || selection.at(-1) || null;
    if(!keepAnchor)anchor=resourceKey(selected);
    editingName=false;syncSelection({focus});
  }
  function select(resource, options={}) {selectMany(resource?[resource]:[],options);}
  function choose(item, {toggle=false,range=false,focus=false}={}) {
    if(!item)return select(null);
    const at=visible.findIndex(value=>value.key===item.key), from=visible.findIndex(value=>value.key===anchor);
    if(range && at>=0 && from>=0) {
      const span=visible.slice(Math.min(at,from),Math.max(at,from)+1).map(ref);
      selectMany(toggle?[...selection,...span]:span,{focus,primary:item,keepAnchor:true});
    } else if(toggle) {
      const exists=selection.some(value=>resourceKey(value)===item.key);
      selectMany(exists?selection.filter(value=>resourceKey(value)!==item.key):[...selection,ref(item)],{focus,primary:exists?undefined:item});
    } else select(item,{focus});
  }
  function render() {
    if(destroyed)return;
    const project=getProject();
    const access=canWrite();
    if(project===projectRef&&access===accessFlag)return;
    const key=resourceDocumentKey(project);
    if(key!==documentKey){selected=null;selection=[];anchor='';editingName=false;previewDialog?.close();documentKey=key;}
    projectRef=project;accessFlag=access;
    const previousIndex=new Map(items.map(item=>[item.key,item]));
    items=listResources(project);
    selection=selection.filter(resource=>{
      const current=findResource(project,resource),previous=previousIndex.get(resourceKey(resource));
      return current && (resource.kind!=='reference'||!previous||previous.src===current.src);
    });
    if(!selection.some(resource=>resourceKey(resource)===resourceKey(selected)))selected=selection.at(-1)||null;
    if(!selection.some(resource=>resourceKey(resource)===anchor))anchor=resourceKey(selected);
    for(const counter of container.querySelectorAll('[data-rb-count]'))counter.textContent=counter.dataset.rbCount==='all'?items.length:items.filter(item=>item.kind===counter.dataset.rbCount).length;
    renderList();renderDetails();
  }
  function finishRename(name) {
    const item=selectedItem();
    if(!item||!commit||!canWrite())return;
    if(String(name).trim()===item.name){editingName=false;renderDetails();return;}
    run(()=>{
      const result=commit('重命名资源',project=>renameResource(project,item,name));
      if(result!==false){editingName=false;render();select(item,{focus:true});toast('资源已重命名');}
    });
  }
  function beginRename(item) {
    if(!item||item.readOnly||!commit||!canWrite())return;
    select(item);detailsOpen=true;editingName=true;renderDetails();
  }
  function removeSelection() {
    const values=selectedItems();
    if(!values.length||!commit||!canWrite())return;
    run(()=>{
      const result=commit(values.length>1?`移除 ${values.length} 项资源`:'移除未使用资源',project=>removeUnusedResources(project,values));
      if(result!==false){select(null);render();list.focus();toast(`已移除 ${values.length} 项资源，可撤销`);}
    });
  }
  function reveal(use) {
    if(!use)return;
    if(use.kind==='source'&&onOpenScene)run(()=>onOpenScene(use.sourceId));
    else if(use.kind!=='document'&&onReveal)run(()=>onReveal(use));
  }
  function placeItems(values,placement) {
    if(!canPlaceItems(values)) {
      if(values.length>MAX_RESOURCE_PLACEMENT)report(Error(`每次最多放入 ${MAX_RESOURCE_PLACEMENT} 项资源。`));
      return;
    }
    const resources=values.map(ref);
    run(()=>resources.length===1&&onPlace?onPlace(resources[0],placement):onPlaceMany(resources,placement));
  }
  function placeSelection(placement) {placeItems(selectedItems(),placement);}
  function reimport(item) {if(canReimport(item))run(()=>onReimport(ref(item)));}
  function importMenu(x,y) {
    contextMenu({x,y,label:'导入资源',items:[
      {label:'导入纹理图片…',disabled:!onImport||!canWrite()||getProject().renderMode!=='layers',action:()=>run(()=>onImport('texture'))},
      {label:'导入预设文件…',disabled:!onImport||!canWrite()||getProject().renderMode!=='layers',action:()=>run(()=>onImport('scene'))},
      {label:'添加参考图…',disabled:!onImport||!canWrite(),action:()=>run(()=>onImport('reference'))}
    ]});
  }
  function resourceMenu(item,x,y) {
    if(!selection.some(resource=>resourceKey(resource)===item.key))select(item);
    else{selected=ref(item);syncSelection();}
    const current=selectedItem(), values=selectedItems(), firstUse=current.usages.find(use=>use.kind!=='document');
    if(values.length>1) {
      const blocked=values.filter(value=>!value.canRemove || value.readOnly);
      contextMenu({x,y,label:`已选择 ${values.length} 项资源`,items:[
        {label:'全部放入当前预设',shortcut:'Enter',disabled:!canPlaceItems(values),reason:values.length>MAX_RESOURCE_PLACEMENT?`每次最多放入 ${MAX_RESOURCE_PLACEMENT} 项。`:'请先打开可编辑的分层场景。',action:()=>placeSelection()},
        {label:'选择当前列表全部资源',shortcut:'Ctrl A',action:()=>selectMany(visible)},
        {separator:true},
        {label:blocked.length?'移除所选资源（部分仍在使用）':'移除所选资源',shortcut:'Delete',disabled:!commit||!!blocked.length||!canWrite(),reason:blocked.length?`「${blocked[0].name}」仍在使用；整批 ${values.length} 项均会保留。`:'当前工程只读。',action:removeSelection},
        {label:'取消选择',shortcut:'Esc',action:()=>select(null)}
      ]});
      return;
    }
    contextMenu({x,y,label:current.name,items:[
      {label:'放入当前预设',shortcut:'Enter',disabled:!canPlace(current),action:()=>placeSelection()},
      ...(current.kind==='scene'?[{label:'编辑源预设',disabled:!onOpenScene,action:()=>run(()=>onOpenScene(current.id))}]:[]),
      {label:'放大预览',action:()=>openPreview(current)},
      {label:'定位使用位置',disabled:!firstUse||(!onReveal&&!(firstUse.kind==='source'&&onOpenScene)),action:()=>reveal(firstUse)},
      {separator:true},
      {label:'重命名',shortcut:'F2',disabled:!commit||current.readOnly||!canWrite(),action:()=>beginRename(current)},
      ...(current.kind==='texture'&&onEditSprites?[{label:'Sprite 切片编辑器…',disabled:current.readOnly||!canWrite(),action:()=>run(()=>onEditSprites(ref(current)))}]:[]),
      ...(current.kind==='texture'?[{label:current.readOnly?'重新导入（原图只读）':'重新导入同尺寸图片…',disabled:!canReimport(current),reason:current.readOnly?'原始设计图只读；请从图片新建分层工程。':'重新导入会更新全部使用位置，保留节点、动作和蒙皮。',action:()=>reimport(current)}]:[]),
      {label:current.canRemove?'移除资源':'移除资源（仍在使用）',shortcut:'Delete',disabled:!commit||!current.canRemove||!canWrite(),action:removeSelection}
    ]});
  }
  function openPreview(item) {
    previewDialog?.close();
    const dialog=doc.createElement('dialog');dialog.className='rb-preview-dialog';dialog.setAttribute('aria-label',item.name+'预览');
    dialog.innerHTML=`<header><div><strong>${esc(item.name)}</strong><small>${item.kind==='scene'?'场景静态预览':dimensions(item)}</small></div><button type="button" aria-label="关闭预览">${icon('x',19)}</button></header><div class="rb-preview-stage">${thumb(item,true)}</div><footer>${item.kind==='scene'?'编辑源预设可预览完整动作。':item.kind==='reference'?'参考图随工程保存，也可以作为图片节点放入分层场景。':'图片节点可共享此纹理，各自调整变换和动画。'}</footer>`;
    dialog.querySelector('header button').onclick=()=>dialog.close();
    dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
    dialog.addEventListener('keydown',event=>event.stopPropagation());
    dialog.addEventListener('close',()=>{dialog.remove();if(previewDialog===dialog)previewDialog=null;list.focus();},{once:true});
    doc.body.append(dialog);previewDialog=dialog;dialog.showModal();dialog.querySelectorAll('[data-rb-scene]').forEach(paintScene);
  }

  function pruneToVisible() {
    const keys=new Set(visible.map(item=>item.key));
    selectMany(selection.filter(resource=>keys.has(resourceKey(resource))),{primary:selected,keepAnchor:true});
    if(!keys.has(anchor))anchor=resourceKey(selected);
  }
  listen(search,'input',()=>{query=search.value;renderList();pruneToVisible();});
  listen(container,'click',event=>{
    const sortButton=event.target.closest('[data-rb-sort]');
    if(sortButton){
      const key=sortButton.dataset.rbSort;if(!Object.hasOwn(columnNames,key))return;
      sortDirection=sortKey===key&&sortDirection==='ascending'?'descending':'ascending';sortKey=key;
      renderList();list.querySelector(`[data-rb-sort="${key}"]`)?.focus({preventScroll:true});return;
    }
    const filterButton=event.target.closest('[data-rb-filter]');
    if(filterButton){filter=filterButton.dataset.rbFilter;for(const button of container.querySelectorAll('[data-rb-filter]'))button.setAttribute('aria-pressed',String(button===filterButton));renderList();pruneToVisible();return;}
    const viewButton=event.target.closest('[data-rb-view]');
    if(viewButton){
      if(!['grid','list'].includes(viewButton.dataset.rbView))return;
      view=viewButton.dataset.rbView;
      try {(doc.defaultView?.localStorage ?? globalThis.localStorage)?.setItem(RESOURCE_BROWSER_VIEW_KEY,view);} catch (_) {}
      for(const button of container.querySelectorAll('[data-rb-view]'))button.setAttribute('aria-pressed',String(button===viewButton));renderList();return;
    }
    const usage=event.target.closest('[data-rb-usage]');
    if(usage){reveal(selectedItem()?.usages[Number(usage.dataset.rbUsage)]);return;}
    const action=event.target.closest('[data-rb-action]'), item=selectedItem();
    if(action){
      const name=action.dataset.rbAction;
      if(name==='import'){const box=action.getBoundingClientRect();importMenu(box.left,box.bottom+3);}
      if(name==='clear-search'){query='';search.value='';renderList();search.focus();}
      if(name==='place')placeSelection();
      if(name==='remove')removeSelection();
      if(name==='reimport')reimport(item);
      if(name==='edit-sprites'&&item&&onEditSprites)run(()=>onEditSprites(ref(item)));
      if(name==='clear-selection')select(null);
      if(name==='toggle-details'){detailsOpen=!detailsOpen;renderDetails();}
      if(name==='open'&&item&&onOpenScene)run(()=>onOpenScene(item.id));
      if(name==='preview'&&item)openPreview(item);
      if(name==='more'&&item){const box=action.getBoundingClientRect();resourceMenu(item,box.left,box.bottom+3);}
      if(name==='cancel-rename'){editingName=false;renderDetails();}
      return;
    }
    const clicked=itemForElement(event.target);if(clicked)choose(clicked,{toggle:event.ctrlKey||event.metaKey,range:event.shiftKey});
    else if(event.target===list)select(null);
  });
  listen(list,'dblclick',event=>{
    const item=itemForElement(event.target);if(!item)return;
    if(event.ctrlKey||event.metaKey||event.shiftKey)return;
    select(item);
    if(item.kind==='scene'&&onOpenScene)run(()=>onOpenScene(item.id));
    else if(canPlace(item))placeItems([item]);
    else openPreview(item);
  });
  listen(container,'contextmenu',event=>{
    if(event.target.closest('input,textarea'))return;
    event.preventDefault();event.stopPropagation();
    const item=itemForElement(event.target)||(details.contains(event.target)?selectedItem():null);
    if(item)resourceMenu(item,event.clientX,event.clientY);else importMenu(event.clientX,event.clientY);
  });
  listen(container,'keydown',event=>{
    // Do not let editor-global shortcuts interpret Project selection as a node
    // selection (Delete, for example, must only act on the selected resource).
    if(event.target.closest('input,textarea')){event.stopPropagation();return;}
    if(event.code==='Space'&&!event.shiftKey)return;
    if(event.target.closest('[data-rb-sort]')){event.stopPropagation();return;}
    if(!event.ctrlKey&&!event.metaKey&&/^[fvhrk]$/i.test(event.key))event.stopPropagation();
    if(!list.contains(event.target)) {
      if(['Delete','Backspace','F2',' '].includes(event.key))event.stopPropagation();
      return;
    }
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a') {
      event.preventDefault();event.stopPropagation();selectMany(visible,{focus:false});return;
    }
    const index=visible.findIndex(item=>item.key===resourceKey(selected));
    if(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      event.preventDefault();event.stopPropagation();
      const first=list.querySelector('.rb-item'), step=view==='grid'&&first?Math.max(1,Math.floor(list.clientWidth/Math.max(1,first.offsetWidth+6))):1;
      const delta=event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:event.key==='ArrowLeft'?-1:1;
      const next=event.key==='Home'?0:event.key==='End'?visible.length-1:index<0?0:Math.min(visible.length-1,Math.max(0,index+delta));
      if(visible[next])choose(visible[next],{focus:true,range:event.shiftKey,toggle:event.shiftKey&&(event.ctrlKey||event.metaKey)});return;
    }
    const item=selectedItem();
    if(['Enter','Delete','Backspace','F2',' ','Escape','ContextMenu'].includes(event.key)||event.key==='F10'&&event.shiftKey){event.preventDefault();event.stopPropagation();}
    if(event.key==='Enter'&&item)placeSelection();
    if(event.key==='F2'&&selection.length===1)beginRename(item);
    if(event.key==='Delete'||event.key==='Backspace')removeSelection();
    if(event.key===' '&&event.shiftKey&&item&&!event.repeat)openPreview(item);
    if(event.key==='Escape'){closeContextMenu();select(null);}
    if((event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)&&item){const box=event.target.getBoundingClientRect();resourceMenu(item,box.left+12,box.bottom);}
  });
  listen(list,'dragstart',event=>{
    const item=itemForElement(event.target);
    if(!canPlace(item)||!event.dataTransfer){event.preventDefault();return;}
    if(!selection.some(resource=>resourceKey(resource)===item.key))select(item);
    const values=selectedItems();
    if(!canPlaceItems(values)){event.preventDefault();report(Error(`请选择可放置的资源，每次最多 ${MAX_RESOURCE_PLACEMENT} 项。`));return;}
    dragSession={project:getProject(),resources:values.map(ref)};
    event.dataTransfer.setData(RESOURCE_MIME,encodeResourceDragMany(getProject(),values));
    event.dataTransfer.setData('text/plain',values.map(value=>value.name).join('\n'));event.dataTransfer.effectAllowed='copy';
    container.classList.add('rb-dragging');
  });
  listen(list,'dragend',()=>{container.classList.remove('rb-dragging');dragSession=null;});
  listen(container,'dragover',event=>{
    if(event.dataTransfer?.types.includes('Files')&&onImportFiles){event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';container.classList.add('rb-drop-target');}
  });
  listen(container,'dragleave',event=>{if(!container.contains(event.relatedTarget))container.classList.remove('rb-drop-target');});
  listen(container,'drop',event=>{
    container.classList.remove('rb-drop-target');
    if(event.dataTransfer?.files.length&&onImportFiles){event.preventDefault();event.stopPropagation();const files=[...event.dataTransfer.files];run(()=>onImportFiles(files,getProject().renderMode!=='layers'||filter==='reference'?'reference':filter==='scene'?'scene':'texture'));}
  });

  /** Synchronous handled flag; async image installation stays with the host. */
  function handleDrop(event, placement) {
    const transfer=event.dataTransfer;
    if(!transfer?.types.includes(RESOURCE_MIME))return false;
    event.preventDefault();
    try {
      if(dragSession&&dragSession.project!==getProject())throw Error('工程在拖动时已改变，请从资源库重新拖入。');
      const resources=decodeResourceDragMany(getProject(),transfer.getData(RESOURCE_MIME)), values=resources.map(resource=>findResource(getProject(),resource));
      if(!canPlaceItems(values))throw Error('请先打开可编辑的分层场景，再拖入资源。');
      placeItems(values,placement);
    } catch(error) {report(error);}
    return true;
  }
  render();
  return {render, select, selectMany, getSelection:()=>ref(selected), getSelections:()=>selection.map(ref), handleDrop,
    destroy(){destroyed=true;controller.abort();observer?.disconnect();previewDialog?.close();previewCache.clear();imageCache.clear();container.replaceChildren();container.classList.remove('resource-browser');}};
}

import {createProject,createDocument,activateDocument,addPreset,openDocument,updateDocument,saveDocument,saveDocumentAs,closeDocument,reorderDocuments,createFolder,renameAsset,renameFolder,getAssetList,extractBranchPreset,extractAndReplaceBranch,instantiateProjectAsset,resolveProjectScene,refreshProjectReferences,validateProjectWorkspace,normalizeProjectWorkspace,installHydratedAsset} from './project-model.js';
import {saveProjectWorkspace,loadProjectWorkspace,listProjectWorkspaces,deleteProjectWorkspace,hasProjectWorkspace} from './project-store.js';
import {createWorkspaceWriter} from './project-writer.js';
import {folderSession,folderScenePath,folderResourceName} from './folder-project.js';
import {nodeTypeCatalog,findNodeTypes,nodeInheritanceChain,assetNames,selectedBranchRoots,branchEditError,nodeIcons} from './asset-model.js';
import {renderNodeTypeTreeHTML} from './asset-desk.js';
import {icon} from './icons.js';
import {projectAssetLocations,projectTextureLocations,duplicateProjectAsset,removeProjectAsset,relinkProjectAsset,moveProjectItem,projectMovePath,importProjectBundle} from './project-model.js';
import {copyScene} from './scene-copy.js';

const copy=value=>structuredClone(value);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cleanName=value=>String(value||'未命名预设').trim().replace(/[\\/:*?"<>|]/g,'_').replace(/\.atelier\.json$/i,'');
const join=(folder,name)=>[String(folder||'').replace(/^\/+|\/+$/g,''),cleanName(name)+'.atelier.json'].filter(Boolean).join('/');

/** Project ownership and document lifecycle. The canvas remains an adapter. */
export function createProjectController(api){
  let project=null,ui=null,busy=false,ready=false,lastCapture=null,saveQueue=Promise.resolve();
  let queuedDraft=null;
  const publishedCopies=new WeakMap(),inlineScenes=new WeakSet();
  const writeWorkspace=createWorkspaceWriter(saveProjectWorkspace,publishedCopies);
  const folders=api.folders;
  let folder=null;
  const projectKey=()=>folder?.key??project?.id;
  const displayPath=asset=>folder&&asset?.path&&!['texture','material'].includes(asset.kind)?folderScenePath(asset.path):asset?.path||'';
  async function texturePath({kind,sourceAssetId,textureId}){
    const destination=folder;
    const file=await destination.itemPath({kind,sourceAssetId,textureId});
    return file.slice(destination.path.length+1).replaceAll('\\','/');
  }
  const active=()=>project?.activeDocumentId;
  const current=()=>project?.documents[active()];
  const setBusy=value=>{busy=value;api.onBusy?.(value);ui?.render();};
  const render=()=>{ui?.render();api.renderStatus?.();};
  // A standalone scene can share its previous, immutable snapshot with the
  // undo stack. Missing revisions and linked presets require full resolution.
  const historySignatures=new WeakMap();
  function historySnapshot(revision=api.getRevision?.()){
    const scene=current()?.scene;
    if(!ready||!scene||!Number.isInteger(revision)||lastCapture?.revision!==revision||lastCapture.documentId!==active()||
        Object.keys(scene.sceneLibrary||{}).length)return null;
    historySignatures.set(scene,{projectId:project.id,documentId:active(),signature:current().signature});
    return scene;
  }
  // Validate the detached model before making it visible. The synchronous
  // record/capture pair consumes it once, only against the same revision.
  const recordings=new WeakMap();
  function prepareRecording(scene,id){
    const base=historySnapshot(),clip=scene.animations.find(a=>a.id===id);
    if(!base||scene.id!==base.id||!clip)return false;
    const doc=updateDocument(project,active(),{recordedAnimation:clip}).documents[active()];
    recordings.set(scene,{base,clip,doc});
    return true;
  }
  function restoreRecording(snapshot,previous,clipId){
    const live=api.getScene(),known=historySignatures.get(snapshot);
    if(!previous||previous!==historySnapshot()||known?.projectId!==project.id||known.documentId!==active()||
       snapshot.bones!==previous.bones||snapshot.layers!==previous.layers||snapshot.fxMaterialLinks||
       snapshot.animations.length!==previous.animations.length||live.animations.length!==previous.animations.length)return null;
    const index=snapshot.animations.findIndex(a=>a.id===clipId);
    if(index<0||!snapshot.animations.every((clip,i)=>live.animations[i].id===clip.id&&
        (i===index||clip===previous.animations[i])))return null;
    // Only the live scene can donate mutable tracks. Never hand the editor
    // a reference owned by a saved snapshot or a different document.
    const animations=live.animations.slice();
    animations[index]=copyScene(snapshot.animations[index]);
    return {...live,animations};
  }
  function capture({recordedAnimation,restoredScene}={}){
    if(!ready||!active()||!api.getScene())return;
    const scene=api.getScene(),revision=api.getRevision?.();
    const view=api.captureView(),history=api.captureHistory();
    // Updating view/history is cheap; signatures are only rebuilt after edits.
    if(lastCapture?.scene===scene&&lastCapture.revision===revision&&lastCapture.documentId===active()){
      project={...project,documents:{...project.documents,[active()]:{...current(),view,history}}};
    }else{
      const known=historySignatures.get(restoredScene);
      if(known?.projectId===project.id&&known.documentId===active()){
        const doc=current(),signature=known.signature;
        const restored={...doc,scene:restoredScene,view,history,signature,dirty:signature!==doc.savedSignature};
        project={...project,documents:{...project.documents,[active()]:restored}};
      }else{
        const base=recordedAnimation&&historySnapshot(revision-1);
        const clip=base&&scene.id===base.id&&scene.animations.find(a=>a.id===recordedAnimation);
        const change=clip&&base.animations.some(a=>a.id===clip.id)?{recordedAnimation:clip}:{scene};
        const pending=recordings.get(scene);
        recordings.delete(scene);
        if(pending&&pending.base===base&&pending.clip===clip){
          const doc={...pending.doc,view:copy(view),history};
          project={...project,documents:{...project.documents,[active()]:doc}};
        }else project=updateDocument(project,active(),{...change,view,history});
      }
      lastCapture={scene,revision,documentId:active()};
    }
  }
  // Scene snapshots belong to the model and are replaced, never edited in
  // place. Copy the small mutable view state before awaiting the save queue.
  const snapshotWorkspace=value=>({...value,session:copy(value.session),openTabIds:[...value.openTabIds],
    folders:copy(value.folders),assets:Object.fromEntries(Object.entries(value.assets).map(([id,asset])=>[id,{...asset}])),
    documents:Object.fromEntries(Object.entries(value.documents).map(([id,doc])=>[id,{...doc,view:copy(doc.view),history:{past:[],future:[]}}]))});
  async function portable(snapshot){
    const result=snapshot,cache=new WeakMap();let converted=false;
    const needsPreparation=value=>{
      if(!value||typeof value!=='object')return false;
      for(const key of Object.keys(value)){
        const item=value[key];
        if(key==='src'&&typeof item==='string'&&item&&!/^data:image\/(?:png|jpe?g|webp);base64,/i.test(item))return true;
        if(item&&typeof item==='object'&&needsPreparation(item))return true;
      }
      return false;
    };
    const prepare=async scene=>{
      if(inlineScenes.has(scene))return scene;
      if(!needsPreparation(scene)){inlineScenes.add(scene);return scene;}
      converted=true;if(!cache.has(scene))cache.set(scene,api.prepareScene(copy(scene)));return await cache.get(scene);
    };
    for(const asset of Object.values(result.assets)){if(asset.scene)asset.scene=await prepare(asset.scene);}
    for(const doc of Object.values(result.documents)){doc.scene=await prepare(doc.scene);doc.history={past:[],future:[]};}
    // Inline snapshots already have valid caches and signatures. Recompiling
    // every nested preset on each save would stall large image projects.
    return converted?refreshProjectReferences(result):result;
  }
  async function persist(draft=false){
    if(!ready)return false;
    capture();const snapshot=snapshotWorkspace(project),destination=folder;
    if(draft&&queuedDraft?.destination===destination&&queuedDraft.snapshot.id===snapshot.id){
      // Every caller waits for the newest queued recovery copy. An in-flight
      // write or an explicit save/navigation keeps its own transaction.
      queuedDraft.snapshot=snapshot;
      await queuedDraft.task;return true;
    }
    const entry={snapshot,destination};
    const task=saveQueue.catch(()=>{}).then(async()=>{
      if(queuedDraft===entry)queuedDraft=null;
      const payload=await portable(entry.snapshot);
      return destination?destination.write(payload):writeWorkspace(payload);
    }).catch(error=>{error.persistenceFailure=true;throw error;});
    entry.task=task;queuedDraft=draft?entry:null;saveQueue=task;await task;return true;
  }
  async function install(id,options={}){
    options.assertCurrent?.();
    project=activateDocument(project,id);lastCapture=null;
    const document=project.documents[id];
    await api.activateScene(copyScene(document.scene),document,options);
    lastCapture={scene:api.getScene(),revision:api.getRevision?.(),documentId:id};
    render();
  }
  async function perform(work,required=[]){
    if(busy||!ready||api.canEdit?.()===false)return false;
    capture();let previous=project;const previousActive=active(),previousScene=api.getScene(),previousFolder=folder;
    setBusy(true);
    try{
      if(folder?.deferred.size){
        for(const id of required==='all'?[...folder.deferred]:required){
          if(!folder.deferred.has(id))continue;
          await saveQueue.catch(()=>{});
          const {scene,signature}=await folder.hydrate(id,{details:true});
          project=installHydratedAsset(project,id,scene,signature);
          previous=project;
        }
      }
      const result=await work();
      if(folder!==previousFolder)previousFolder?.close();
      return result;
    }catch(error){
      if(folder!==previousFolder)folder?.close();
      folder=previousFolder;project=previous;lastCapture=null;
      if(api.getScene()!==previousScene&&previous.documents[previousActive]){
        try{await api.activateScene(copy(previous.documents[previousActive].scene),previous.documents[previousActive],{preserveView:true});}catch{}
      }
      if(error.persistenceFailure)api.onFailure?.(error);api.toast(error.message||String(error),true);return false;
    }
    finally{setBusy(false);render();}
  }
  const folderPath=id=>project?.folders[id]?.path??id??'';
  function watchDialogClosed(callback){
    const root=document.getElementById('dialogRoot'),host=root?.firstElementChild;
    if(!host||typeof MutationObserver!=='function')return()=>{};
    const observer=new MutationObserver(()=>{if(!host.isConnected){observer.disconnect();callback();}});
    observer.observe(root,{childList:true});return()=>observer.disconnect();
  }
  function prompt(title,{name,folder='',label='保存',description='',includeFolder=true,onCancel=()=>{}}={},accept){
    api.stop?.();
    api.modal(title,(description?'<p class="help-text">'+escape(description)+'</p>':'')+
      '<label class="field"><span>名称</span><input class="input" id="projectAssetName" value="'+escape(name||'未命名预设')+'" maxlength="80"></label>'+
      (includeFolder?'<label class="field"><span>项目目录</span><input class="input" id="projectAssetFolder" value="'+escape(folder)+'" placeholder="例如：角色 / 特效 / 场景"></label>':''),
      '<button id="projectAssetCancel" class="btn ghost">取消</button><button id="projectAssetAccept" class="btn primary">'+label+'</button>');
    const nameInput=document.getElementById('projectAssetName'),folderInput=document.getElementById('projectAssetFolder');
    let finished=false,unwatch=()=>{};
    const cancel=()=>{if(finished)return;finished=true;unwatch();api.closeDialog();onCancel();};
    document.getElementById('projectAssetCancel').onclick=cancel;
    const confirm=()=>{if(finished)return;const value=cleanName(nameInput.value),directory=folderInput?.value.trim()||'';if(!nameInput.value.trim()){nameInput.focus();return;}finished=true;unwatch();api.closeDialog();void accept(value,directory);};
    document.getElementById('projectAssetAccept').onclick=confirm;
    nameInput.onkeydown=event=>{if(!event.isComposing&&event.key==='Enter'){event.preventDefault();confirm();}};
    const close=document.getElementById('closeDialogBtn');if(close)close.onclick=cancel;
    unwatch=watchDialogClosed(()=>{if(!finished){finished=true;onCancel();}});
    nameInput.select();
  }
  async function openExistingDocument(id){return perform(async()=>{if(id===active())return true;await install(id);await persist();return true;},[project?.documents[id]?.assetId]);}
  async function openAsset(id){return perform(async()=>{project=openDocument(project,id);await install(active());await persist();return true;},[id]);}
  function open(id){return project?.documents[id]?openExistingDocument(id):openAsset(id);}
  // Keep ownership through all phases. Yield only between complete snapshots.
  async function yieldPaint(){
    if(!globalThis.requestAnimationFrame||globalThis.document?.hidden)return;
    await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
  }
  async function add(scene,{folderId='',untitled=false,open=true,assertCurrent,path,large=false,beforeInstall}={}){
    return perform(async()=>{
      assertCurrent?.();
      const folder=folderPath(folderId);
      if(untitled){
        if(!open)throw Error('未保存文档需要在标签页中打开。');
        if(beforeInstall)await beforeInstall();
        project=createDocument(project,scene,{suggestedFolder:folder});const id=active();
        await install(id,{assertCurrent});await persist();render();return id;
      }
      const oldIds=new Set(Object.keys(project.assets));
      const targetPath=path||uniquePath(folder,scene.name);
      const start=performance.now(),next=addPreset(project,scene,{path:targetPath,open});
      if(large&&performance.now()-start>12)await yieldPaint();
      if(beforeInstall)await beforeInstall();
      project=next;
      const id=Object.keys(project.assets).find(key=>!oldIds.has(key)&&project.assets[key].scene?.id===scene.id);
      if(open)await install(active(),{assertCurrent});else assertCurrent?.();
      await persist();render();
      if(id)ui?.focusAsset?.(id);
      return id;
    });
  }
  function uniquePath(folder,name){
    let path=join(folder,name),index=2;const used=new Set(Object.values(project.assets).map(a=>a.path));
    while(used.has(path))path=join(folder,name+' '+index++);return path;
  }
  function ensureOpenDocument(){
    if(!project.openTabIds.length)project=createDocument(project,api.newPreset('未命名场景','node'));
  }
  function uniqueNameInFolder(folder,base){
    const used=new Set(Object.values(project?.assets||{}).map(a=>a.path));
    let name=cleanName(base),index=2;
    while(used.has(join(folder,name)))name=cleanName(base)+' '+index++;
    return name;
  }
  async function create(options={}){
    const name=String(options.name||'').trim()||'未命名场景',rootKind=options.rootKind||'node';
    const scene=api.newPreset(name,rootKind,options);
    if(!ready)return recover(scene,{untitled:true});
    return add(scene,{folderId:options.folderId,untitled:options.untitled!==false,path:options.path});
  }
  function newPresetDialog(options={}){
    if(busy||api.canEdit?.()===false)return;
    api.stop?.();
    const initialKind=nodeTypeCatalog.some(t=>t.kind===options.rootKind)?options.rootKind:'group';
    const targetFolderId=options.folderId!==undefined?options.folderId:(ui?.getFolder?.()||'root');
    const directory=folderPath(targetFolderId);
    api.modal('新建场景',
      '<div id="newPresetEditor" class="an-node-creator">'+
      '<div class="an-node-layout"><div class="an-node-browser">'+
      '<label class="an-node-search">'+icon('search',15)+'<input id="newPresetTypeSearch" type="search" placeholder="搜索根节点类型…" aria-label="搜索根节点类型" autocomplete="off"></label>'+
      '<div id="newPresetTypeList" class="an-type-list" role="listbox" aria-label="根节点类型"></div>'+
      '</div><div class="an-node-config">'+
      '<input type="hidden" id="newPresetRootKind" value="'+escape(initialKind)+'">'+
      '<div class="an-type-heading"><span id="newPresetTypeIcon" class="an-type-icon"></span><div><h3 id="newPresetTypeName"></h3><span id="newPresetTypeClass"></span></div></div>'+
      '<p id="newPresetTypeDesc" class="an-type-description"></p>'+
      '</div></div>'+
      '<div class="an-node-bottom-bar">'+
      '<div class="an-destination">'+icon('folder',14)+'<span>保存到 · '+escape([project?.name||'项目',directory].filter(Boolean).join(' / '))+'</span></div>'+
      '<label class="an-bottom-name-field"><span>场景名称</span><input class="input" id="newPresetName" value="'+escape(options.name||'')+'" placeholder="未命名场景" maxlength="80" autocomplete="off" aria-describedby="newPresetError"></label>'+
      '<div id="newPresetError" role="alert"></div>'+
      '</div></div>',
      '<button id="newPresetCancel" class="btn ghost">取消</button><button id="newPresetAccept" class="btn primary">创建</button>');
    const editorEl=document.getElementById('newPresetEditor');
    editorEl?.closest?.('.modal')?.classList.add('an-node-dialog');
    const nameInput=document.getElementById('newPresetName'),kindInput=document.getElementById('newPresetRootKind');
    const searchInput=document.getElementById('newPresetTypeSearch'),listEl=document.getElementById('newPresetTypeList');
    const iconEl=document.getElementById('newPresetTypeIcon'),titleEl=document.getElementById('newPresetTypeName'),classEl=document.getElementById('newPresetTypeClass'),descEl=document.getElementById('newPresetTypeDesc');
    const acceptBtn=document.getElementById('newPresetAccept'),nameError=document.getElementById('newPresetError');
    if(nameInput)nameInput.oninput=()=>{nameError.textContent='';nameInput.removeAttribute('aria-invalid');};
    document.getElementById('newPresetCancel').onclick=api.closeDialog;
    let visibleTypes=[];const foldedTypes=new Set();
    const sync=()=>{
      const kind=kindInput?.value||'group',type=nodeTypeCatalog.find(t=>t.kind===kind)||nodeTypeCatalog[1];
      const chain=nodeInheritanceChain(type.kind);
      if(titleEl)titleEl.textContent=type.className+' · '+type.name;
      if(classEl)classEl.textContent=chain.length>1?'继承：'+chain.slice(1).join(' ◁ '):'基础根节点类';
      if(iconEl){iconEl.innerHTML=icon(nodeIcons[type.kind],20);iconEl.className='an-type-icon an-'+type.kind;}
      if(descEl)descEl.textContent=type.description;
      acceptBtn.disabled=!visibleTypes.length;
      listEl?.querySelectorAll?.('[data-node-kind]')?.forEach(el=>{
        const active=el.dataset.nodeKind===type.kind;el.classList.toggle('selected',active);el.setAttribute('aria-selected',String(active));el.tabIndex=active?0:-1;
      });
    };
    const choose=kind=>{if(kindInput)kindInput.value=kind;sync();};
    const confirm=()=>{
      if(acceptBtn.disabled)return;
      const enteredName=nameInput?.value.trim()||'';
      const chosenName=enteredName?cleanName(enteredName):uniqueNameInFolder(directory,'未命名场景');
      const targetPath=join(directory,chosenName);
      const duplicate=enteredName&&Object.values(project?.assets||{}).some(asset=>asset.path===targetPath);
      if(duplicate||!chosenName.trim()){
        nameError.textContent=duplicate?'此目录已有「'+chosenName+'」，请换一个名称。':'请填写场景名称。';
        nameInput.setAttribute('aria-invalid','true');
        nameInput?.focus();nameInput?.select();return;
      }
      const chosenKind=kindInput?.value||'group';
      api.closeDialog();
      void create({name:chosenName,rootName:chosenName,rootOrigin:{x:0,y:0},rootKind:chosenKind,type:'generic',folderId:directory,path:targetPath,untitled:false});
    };
    const renderTypes=()=>{
      const q=searchInput?.value||'';
      visibleTypes=findNodeTypes(q,foldedTypes);
      if(listEl){
        listEl.innerHTML=renderNodeTypeTreeHTML(visibleTypes,{idPrefix:'new-root-type-',folded:foldedTypes,query:q});
        if(visibleTypes.length&&!visibleTypes.some(t=>t.kind===kindInput?.value))kindInput.value=visibleTypes[0].kind;
        listEl.querySelectorAll?.('[data-node-kind]')?.forEach(el=>{
          el.onclick=e=>{
            const fold=e?.target?.closest?.('[data-type-fold]');
            if(fold?.dataset?.typeFold){e.stopPropagation?.();const k=fold.dataset.typeFold;foldedTypes.has(k)?foldedTypes.delete(k):foldedTypes.add(k);renderTypes();return;}
            choose(el.dataset.nodeKind);
          };
          el.ondblclick=e=>{if(!e.target.closest('[data-type-fold]')){choose(el.dataset.nodeKind);confirm();}};
          el.onkeydown=e=>{
            if(e.isComposing)return;
            if(e.key==='ArrowDown'||e.key==='ArrowUp'){
              e.preventDefault();const i=visibleTypes.findIndex(t=>t.kind===el.dataset.nodeKind),next=visibleTypes[(i+(e.key==='ArrowDown'?1:-1)+visibleTypes.length)%visibleTypes.length];
              choose(next.kind);document.getElementById('new-root-type-'+next.kind)?.focus();
            }else if(e.key==='Enter'){e.preventDefault();confirm();}
          };
        });
      }
      sync();
    };
    if(searchInput){
      searchInput.oninput=renderTypes;
      searchInput.onkeydown=e=>{
        if(e.isComposing)return;
        if(e.key==='ArrowDown'&&visibleTypes.length){e.preventDefault();choose(visibleTypes[0].kind);document.getElementById('new-root-type-'+visibleTypes[0].kind)?.focus();}
        else if(e.key==='Enter'&&visibleTypes.length){e.preventDefault();confirm();}
      };
    }
    acceptBtn.onclick=confirm;
    renderTypes();
    if(nameInput)nameInput.onkeydown=event=>{if(!event.isComposing&&event.key==='Enter'){event.preventDefault();confirm();}};
    searchInput?.focus();
  }
  async function recover(value,{assertCurrent,untitled=false}={}){
    if(busy||ready||api.canRecover?.()!==true)return false;
    setBusy(true);const previous=project;
    try{
      assertCurrent?.();
      const next=value?.format==='atelier-motion-project'?normalizeProjectWorkspace(copy(value)):
        untitled?createDocument(createProject(undefined,{name:'恢复的项目'}),value):createProject(value,{name:'恢复的项目',path:join('预设',value.name)});
      const errors=validateProjectWorkspace(next);if(errors.length)throw Error(errors[0]);
      if(value?.format==='atelier-motion-project')next.id='project_'+crypto.randomUUID();
      project=next;ensureOpenDocument();
      await install(active(),{assertCurrent});ready=true;
      await persist();api.toast('已打开恢复项目，原始保存记录仍然保留');return true;
    }catch(error){
      if(!ready){project=previous;lastCapture=null;}
      if(error.persistenceFailure)api.onFailure?.(error);api.toast(error.message||String(error),true);return false;
    }finally{setBusy(false);render();}
  }
  async function saveNow(id,{name,folder,persistSave=true}={}){
    const document=project.documents[id];if(!document)throw Error('这个文档已经关闭。');
    if(name&&document.assetId)project=renameAsset(project,document.assetId,{name,path:join(folder,name)});
    const before=current().scene;
    project=saveDocument(project,id,name?{name,path:join(folder,name)}:{});
    // saveDocument keeps the draft object only when the asset is its exact
    // standalone copy. Reuse this provenance solely for the worker transfer.
    if(project.documents[id].scene===document.scene&&!Object.hasOwn(document.scene,'editorSceneResource')){
      const published=project.assets[document.assetId].scene;
      publishedCopies.set(published,document.scene);
      if(inlineScenes.has(document.scene))inlineScenes.add(published);
    }
    if(current().scene!==before)await install(active(),{preserveView:true});
    if(persistSave){
      await persist();
      if(active()===id)api.onSceneSaved?.();
      api.toast('已保存到项目资源 · '+displayPath(project.assets[project.documents[id].assetId])+(api.hasPoseDraft?.()?' · 试摆尚未记录':''));
    }
    return true;
  }
  function requestSave(id,{closeAfter=false,onComplete=()=>{},onCancel=()=>{}}={}){
    if(!ready||!project?.documents[id]){onComplete(false);return false;}
    const doc=project.documents[id],projectId=project.id;
    const run=async options=>{
      const result=await perform(async()=>{
        if(project.id!==projectId||!project.documents[id])throw Error('原文档已关闭或项目已切换，请重新保存。');
        await saveNow(id,{...options,persistSave:!closeAfter});
        if(closeAfter){await closeNow(id);api.toast('场景已保存并关闭');}
        return true;
      },[doc.assetId,...(closeAfter?nextTabAssets(id):[])]);onComplete(result);return result;
    };
    if(!doc.assetId){prompt('保存场景到项目资源',{name:doc.scene.name,folder:doc.suggestedFolder||'',onCancel},(name,folder)=>run({name,folder}));return false;}
    return run({});
  }
  async function save(id=active()){
    return requestSave(id);
  }
  function saveAs(id=active(),options={}){
    if(!ready||!id)return;
    const document=project.documents[id];
    if(document&&!document.assetId)return requestSave(id);
    const asset=project.assets[document?.assetId||id];if(!asset)return;
    prompt('场景另存为',{name:asset.name+' 副本',folder:options.folderId?folderPath(options.folderId):asset.path.split('/').slice(0,-1).join('/')},(name,folder)=>perform(async()=>{
      capture();
      if(!document){project=addPreset(project,{...project.assets[id].scene,id:'preset_'+crypto.randomUUID()},{name,path:join(folder,name),open:true});}
      else project=saveDocumentAs(project,id,{name,path:join(folder,name)});
      await install(active());await persist();api.toast('新场景已保存，原资源保持独立');return true;
    },[asset.id]));
  }
  async function closeNow(id,discard=false){
    capture();const closingActive=id===active();project=closeDocument(project,id,{discard});
    api.onDocumentClosed?.(id);
    ensureOpenDocument();
    if(!closingActive){render();}else await install(active());
    await persist();return true;
  }
  function nextTabAssets(id){
    if(id!==active())return [];
    const ids=project.openTabIds,index=ids.indexOf(id);
    return [project.documents[ids[index+1]??ids[index-1]]?.assetId];
  }
  async function close(id=active()){
    capture();const doc=project?.documents[id];if(!doc)return true;
    if(api.beforeCloseDocument&&!(await api.beforeCloseDocument(id)))return false;
    if(!doc.dirty)return perform(()=>closeNow(id),nextTabAssets(id));
    return new Promise(resolve=>{
      api.modal('保存对“'+doc.scene.name+'”的修改？','<p class="help-text">'+(doc.assetId?'保存会更新项目里的场景及其引用。放弃只撤销这个标签页尚未保存的修改。':'首次保存会选择名称与目录，再创建场景资源。放弃会关闭草稿，不留下资源。')+'</p>',
        '<button id="closePresetCancel" class="btn ghost">取消</button><button id="closePresetDiscard" class="btn secondary">放弃修改</button><button id="closePresetSave" class="btn primary">保存并关闭</button>');
      let decided=false,unwatch=()=>{};
      const decide=fn=>{if(decided)return;decided=true;unwatch();api.closeDialog();fn();};
      document.getElementById('closePresetCancel').onclick=()=>decide(()=>resolve(false));
      document.getElementById('closePresetDiscard').onclick=()=>decide(()=>{void perform(()=>closeNow(id,true),nextTabAssets(id)).then(resolve);});
      document.getElementById('closePresetSave').onclick=()=>decide(()=>{requestSave(id,{closeAfter:true,onComplete:resolve,onCancel:()=>resolve(false)});});
      const x=document.getElementById('closeDialogBtn');if(x)x.onclick=()=>decide(()=>resolve(false));
      unwatch=watchDialogClosed(()=>{if(!decided){decided=true;resolve(false);}});
    });
  }
  async function reorder(ids){return perform(async()=>{capture();project=reorderDocuments(project,ids);await persist();return true;});}
  async function instantiate(id,placement={}){
    return perform(async()=>{
      capture();const target=active();if(id===current()?.assetId)throw Error('不能把场景实例化到自身。');
      if(!project.assets[id])throw Error('请从资源库选择已保存的场景。');
      const scene=api.getScene(),clip=api.getAnimation();
      const targetParentId=placement.parent||api.getSelectedNode?.()||scene.bones.find(n=>!n.parent).id;
      const options={parent:targetParentId,clipId:clip.id,at:0,scale:1,...placement};
      const result=instantiateProjectAsset(project,target,id,options);
      const next=result.project.documents[target].scene;
      // The canvas command records one undo transaction, then capture installs it.
      await api.installSceneChange(next,'实例化场景 · '+project.assets[id].name,result.instanceId);
      project=result.project;lastCapture=null;capture();await persist();api.toast('已创建引用实例 · '+project.assets[id].name);return result.instanceId;
    },[id]);
  }
  function saveBranch(options={}){
    if(!ready||busy||api.canEdit?.()===false)return;
    const scene=api.getScene();
    const rawIds=Array.isArray(options.ids)&&options.ids.length?options.ids:api.getSelectedIds();
    const ids=[...new Set(rawIds)].filter(id=>scene?.bones?.some(n=>n.id===id));
    if(!ids.length){api.toast('请先选择要保存为场景的节点。',true);return;}
    if(ids.some(id=>scene.bones.find(n=>n.id===id)?.instanceOwner)){api.toast('引用场景的只读子节点不能直接保存，请打开源场景或选择实例根节点。',true);return;}
    const roots=selectedBranchRoots(scene,ids);
    const single=roots.length===1?scene.bones.find(n=>n.id===roots[0]):null;
    const isRoot=Boolean(single&&!single.parent);
    const destination=options.folderId??ui?.getFolder?.();
    const targetFolder=destination==null?current()?.suggestedFolder||'':folderPath(destination);
    const currentAsset=current()?.assetId?project.assets[current().assetId]:null;
    let defaultName=isRoot?(currentAsset?.name||scene.name||'新场景'):(single?.name||'新场景');
    if(Object.values(project.assets).some(asset=>asset.path===join(targetFolder,defaultName))){
      defaultName=defaultName+' 副本';
    }
    const deleteReason=single&&!isRoot&&!single.sceneInstance?branchEditError(scene,[single.id],'delete'):'';
    const canReplace=Boolean(single&&!isRoot&&!single.sceneInstance&&!deleteReason);
    const description=isRoot?'将完整场景保存为项目资源库中的独立场景，不会覆盖当前文档或已有资源。':'将所选节点及其子节点、动作和贴图保存为可复用场景；拖回画布或节点树可创建引用实例。';
    const replaceBlock=isRoot?'<p class="help-text">根节点始终保存为独立场景，不会替换当前文档根。</p>':
      roots.length===1&&!single?.sceneInstance?
        '<label class="sc-tick"><input id="projectAssetReplace" type="checkbox"'+(canReplace?'':' disabled')+'> 将当前场景中的原节点替换为引用实例</label>'+
        (deleteReason?'<p class="help-text">暂不可替换原节点：'+escape(deleteReason)+'</p>':''):'';
    api.stop?.();
    api.modal('保存为场景',
      '<p class="help-text">'+escape(description)+'</p>'+
      '<label class="field"><span>场景名称</span><input class="input" id="projectAssetName" value="'+escape(defaultName)+'" maxlength="80"></label>'+
      '<label class="field"><span>项目目录</span><input class="input" id="projectAssetFolder" value="'+escape(targetFolder)+'" placeholder="留空表示项目根目录，例如：角色 / 特效 / 场景"></label>'+
      replaceBlock,
      '<button id="projectAssetCancel" class="btn ghost">取消</button><button id="projectAssetAccept" class="btn primary">保存场景</button>');
    const nameInput=document.getElementById('projectAssetName'),folderInput=document.getElementById('projectAssetFolder'),replaceInput=document.getElementById('projectAssetReplace');
    document.getElementById('projectAssetCancel').onclick=api.closeDialog;
    const confirm=()=>{
      const value=cleanName(nameInput.value),directory=folderInput.value.trim(),replace=Boolean(replaceInput?.checked&&canReplace);
      if(!nameInput.value.trim()){nameInput.focus();return;}
      const targetPath=join(directory,value);
      if(Object.values(project.assets).some(asset=>asset.path===targetPath)){
        api.toast('该项目路径已存在，请使用其他名称或目录：'+targetPath,true);
        nameInput.focus();nameInput.select();return;
      }
      api.closeDialog();
      void perform(async()=>{
        capture();
        const result=extractAndReplaceBranch(project,active(),ids,{name:value,path:targetPath,replace,clipId:api.getAnimation?.()?.id});
        if(result.replaced){
          const nextScene=result.project.documents[active()].scene;
          await api.installSceneChange(nextScene,'保存为场景并替换为引用实例 · '+value,result.instanceId);
          project=result.project;lastCapture=null;capture();await persist();
          ui?.focusAsset?.(result.assetId);
          api.toast('已保存场景并替换为引用实例 · '+displayPath(project.assets[result.assetId]));
        }else{
          project=result.project;await persist();render();
          ui?.focusAsset?.(result.assetId);
          api.toast('已保存到项目资源 · '+displayPath(project.assets[result.assetId]));
        }
        return result.assetId;
      });
    };
    document.getElementById('projectAssetAccept').onclick=confirm;
    nameInput.onkeydown=event=>{if(!event.isComposing&&event.key==='Enter'){event.preventDefault();confirm();}};
    nameInput.select();
  }
  function newFolder(parentId='root'){
    const base=folderPath(parentId);
    prompt('新建文件夹',{name:'新建文件夹',label:'创建',includeFolder:false},(name)=>perform(async()=>{capture();project=createFolder(project,[base,name].filter(Boolean).join('/'));await persist();render();return true;}));
  }
  function moveItem(source,folderId){
    return perform(async()=>{
      project=moveProjectItem(project,source,folderId);
      await persist();api.onPathsChanged?.();
      api.toast('已移至 '+(folderPath(folderId)||'根目录')+' · '+source.name);
      return true;
    },moveAssets(source));
  }
  function moveAssets(item){
    if(item.kind!=='folder')return [item.id];
    const prefix=folderPath(item.id)+'/';
    return Object.values(project.assets).filter(asset=>asset.path.startsWith(prefix)).map(asset=>asset.id);
  }
  function rename(item){
    if(item.kind==='folder'){
      const source=project.folders[item.id];if(!source||item.id==='root')return;
      prompt('重命名 / 移动目录',{name:source.name,folder:source.path.split('/').slice(0,-1).join('/'),label:'应用'},(name,folder)=>perform(async()=>{
        capture();project=renameFolder(project,item.id,[folder,name].filter(Boolean).join('/'));
        await persist();api.onPathsChanged?.();render();return true;
      },moveAssets(item)));return;
    }
    const asset=project.assets[item.id];if(!asset)return;
    prompt('重命名 / 移动场景',{name:asset.name,folder:asset.path.split('/').slice(0,-1).join('/'),label:'应用'},(name,folder)=>perform(async()=>{
      capture();const before=current().scene;
      project=renameAsset(project,item.id,{name,path:join(folder,name)});
      if(current().scene!==before)await install(active(),{preserveView:true});
      await persist();render();ui?.focusAsset?.(item.id);return true;
    },[item.id]));
  }
  function renameDocument(id=active()){
    const doc=project?.documents[id];if(!doc)return;
    if(doc.assetId)return rename({kind:'asset',id:doc.assetId});
    prompt('重命名未保存场景',{name:doc.scene.name,label:'应用',includeFolder:false,description:'只修改草稿名称；首次保存时再选择资源目录。'},name=>perform(async()=>{
      capture();const document=project.documents[id];if(!document)throw Error('这个文档已经关闭。');
      const oldName=document.scene.name;
      const nextBones=(document.scene.bones||[]).map(b=>(!b.parent&&b.name===oldName)?{...b,name}:b);
      project=updateDocument(project,id,{scene:{...document.scene,name,bones:nextBones}});
      if(id===active())await install(id,{preserveView:true});await persist();render();return true;
    }));
  }
  async function openLocation(location){
    const {documentId,assetId}=location;
    // A saved reference may point back to the active document. Reinstalling
    // its scene would discard the current track search and branch scope.
    const tab=documentId||(assetId&&current()?.assetId===assetId?active():null);
    const opened=tab?await openExistingDocument(tab):await openAsset(assetId);
    if(opened)api.revealLocation?.(location);
    return opened;
  }
  async function openSource(resourceId,location){
    capture();const assetId=current()?.scene.sceneLibrary?.[resourceId]?.projectAssetId;
    if(!assetId||!project.assets[assetId]){api.toast('源预设尚未登记到项目资源，请先保存当前文档。',true);return false;}
    return location?openLocation({...location,assetId}):openAsset(assetId);
  }
  function showLocations(id,direction){
    if(folder?.deferred.size&&id.startsWith('texture:'))return perform(()=>showLocations(id,direction),'all');
    capture();api.stop?.();
    const asset=project.assets[id]||assetItems().find(item=>item.id===id);if(!asset)return;
    const rows=asset.kind==='texture'?projectTextureLocations(project,asset.src):projectAssetLocations(project,id,direction),users=direction==='users';
    if(folder)for(const row of rows){
      if(row.assetId)row.owner=displayPath(project.assets[row.assetId]);
      if(row.sourceId)row.source=displayPath(project.assets[row.sourceId]);
    }
    api.modal(users?'查看引用者':'查看依赖',`<section class="pu-locations"><div class="pu-location-title"><b>${escape(displayPath(asset))}</b><span id="puMatchCount"></span></div>
      <input id="puLocationSearch" class="input" type="search" placeholder="搜索场景、节点或动作" aria-label="筛选引用位置">
      <div id="puMatches"></div></section>`);
    const input=document.getElementById('puLocationSearch'),host=document.getElementById('puMatches');
    if(folder&&asset.kind==='texture'){
      const title=host.closest('.pu-locations').querySelector('.pu-location-title b');
      texturePath(asset).then(path=>{if(title.isConnected)title.textContent=path;})
        .catch(error=>{if(title.isConnected)title.textContent=error.message;});
    }
    function renderMatches(){
      const query=input.value.trim().toLowerCase();let count=0;
      host.innerHTML=rows.map((row,i)=>{
        const title=users?row.owner:row.source;
        const parts=[row.draft?'草稿':row.saved?'已保存':'',row.via.length?'经 '+row.via.join(' → '):'',row.nodeName,
          users||row.textureId?row.clipName:row.sourceClipName,row.materialName?'材质 · '+row.materialName:row.textureId?'贴图':row.mode==='independent'?'独立时钟':''].filter(Boolean);
        if(![title,row.source,row.owner,row.clipName,row.sourceClipName,...parts].join(' ').toLowerCase().includes(query))return '';
        count++;
        return `<button type="button" class="pu-location-row" data-match="${i}">${icon(row.textureId?'image':'link',16)}<span><b>${escape(title)}</b><small>${escape(parts.join(' · ')||'场景引用')}</small></span><span>${row.time==null?'':row.time.toFixed(3)+' s'}</span>${icon('chevron-right',14)}</button>`;
      }).join('')||`<p class="help-text">${query?'没有匹配项':users?'没有场景引用此资源':'没有场景或贴图依赖'}</p>`;
      document.getElementById('puMatchCount').textContent=count+' 项';
    }
    host.onclick=e=>{
      const button=e.target.closest('[data-match]');if(!button)return;
      const row=rows[+button.dataset.match];api.closeDialog();
      void openLocation(users||row.textureId?row:{assetId:row.sourceId,clipId:row.sourceClip,time:row.offset});
    };
    input.oninput=renderMatches;input.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='Enter')host.querySelector('button')?.click();
      if(e.key==='ArrowDown'){e.preventDefault();host.querySelector('button')?.focus();}
    };
    host.onkeydown=e=>{if(['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();const row=e.target.closest('button');
      if(row)(e.key==='ArrowDown'?row.nextElementSibling:row.previousElementSibling||input)?.focus();
    }};
    renderMatches();input.focus();
  }
  function duplicateAsset(id){
    const asset=project.assets[id];if(!asset)return;
    prompt('复制场景',{name:asset.name+' 副本',folder:asset.path.split('/').slice(0,-1).join('/'),label:'复制',description:'复制已保存的场景，保留对子场景的引用。'},(name,folder)=>perform(async()=>{
      const assetId='asset_'+crypto.randomUUID();
      project=duplicateProjectAsset(project,id,{assetId,name,path:join(folder,name)});
      await persist();ui?.focusAsset?.(assetId);api.toast('已复制场景 · '+name);return true;
    },[id]));
  }
  function deleteAsset(id){
    capture();const asset=project.assets[id];if(!asset)return;
    if(projectAssetLocations(project,id).length){showLocations(id,'users');api.toast('此场景仍在使用，请先移除引用或重新关联。',true);return;}
    if(Object.values(project.documents).some(doc=>doc.assetId===id)){api.toast('请先关闭要删除的场景标签。',true);return;}
    api.modal('删除场景',`<p>从项目中删除「${escape(displayPath(asset))}」？此操作无法撤销。</p>`,
      '<button id="puKeep" class="btn secondary">取消</button><button id="puRemove" class="btn danger">删除</button>');
    document.getElementById('puKeep').onclick=api.closeDialog;
    document.getElementById('puRemove').onclick=()=>{
      api.closeDialog();void perform(async()=>{
        const before=current().scene;project=removeProjectAsset(project,id);
        if(before!==current().scene)await install(active(),{preserveView:true});
        await persist();api.toast('已删除场景 · '+asset.name);return true;
      },[id]);
    };
  }
  function relink(instanceId){
    if(folder?.deferred.size)return perform(()=>relink(instanceId),'all');
    capture();const target=active(),scene=current().scene,ref=scene.bones.find(n=>n.id===instanceId)?.sceneInstance;
    if(!ref)return;
    const old=scene.sceneLibrary[ref.resourceId];
    const choices=getAssetList(project).filter(a=>a.id!==old.projectAssetId&&a.id!==current().assetId);
    if(!choices.length){api.toast('项目中暂无其他可关联的场景。');return;}
    api.modal('重新关联场景',`<p class="help-text">当前来源 · ${escape(displayPath(project.assets[old.projectAssetId])||old.name)}</p>
      <label class="field">新来源<select class="input" id="puNewSource">${choices.map(a=>`<option value="${escape(a.id)}">${escape(displayPath(a))}</option>`).join('')}</select></label>
      <p class="help-text">仅更新此实例。按动作 ID 或唯一同名动作匹配，保留变换、外观和片段时间。</p><p id="puRelinkError" role="alert"></p>`,
      '<button id="puRelinkCancel" class="btn secondary">取消</button><button id="puRelinkApply" class="btn primary">应用</button>');
    document.getElementById('puRelinkCancel').onclick=api.closeDialog;
    document.getElementById('puRelinkApply').onclick=()=>{
      let result;
      try{result=relinkProjectAsset(project,target,instanceId,document.getElementById('puNewSource').value);}
      catch(error){document.getElementById('puRelinkError').textContent=error.message;return;}
      api.closeDialog();void perform(async()=>{
        if(active()!==target)throw Error('当前场景已改变，请重新选择实例。');
        await api.installSceneChange(result.project.documents[target].scene,'重新关联场景',instanceId);
        project=result.project;lastCapture=null;await persist();api.toast('实例来源已更新');return true;
      });
    };
  }
  async function backup(){return perform(async()=>{
    capture();const payload=await portable(snapshotWorkspace(project));
    const file=await api.download(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),cleanName(project.name)+'.atelier-project.json');
    if(file?.canceled)return false;
    api.toast(file?.path?'备份已保存 · '+file.path:'已生成完整项目备份，包含场景、贴图和未保存文档');return true;
  },'all');}
  async function importBundle(value,folderId){
    // An explicit drop target always imports into the current project. Only
    // the legacy browser recovery path can open a backup as its own workspace.
    if(folders||folderId!==undefined){
      if(!ready||(folders&&!folder))throw Error('请先新建或打开工程。');
      return perform(async()=>{
        const parent=project.folders[folderId??'root']?.path;
        if(parent===undefined)throw Error('目标目录已改变，请重新选择。');
        const base=folderResourceName(String(value.name||'导入备份').slice(0,76));
        const used=new Set(Object.values(project.folders).map(item=>item.path.toLowerCase()));
        for(const asset of Object.values(project.assets)){
          used.add(asset.path.toLowerCase());
          if(folder)used.add(displayPath(asset).split('/').slice(1,-1).join('/').toLowerCase());
        }
        const prefix=parent?parent+'/':'';
        let directory=prefix+base,index=2;
        while(used.has(directory.toLowerCase()))directory=prefix+base+' '+index++;
        const previous=active();
        project=importProjectBundle(project,value,directory);
        if(active()!==previous)await install(active());
        await persist();api.toast('备份已导入 · '+(folder?'Assets/':'')+directory);return true;
      });
    }
    async function openBackup(){
      const next=normalizeProjectWorkspace(copy(value)),errors=validateProjectWorkspace(next);
      if(errors.length)throw Error(errors[0]);
      // Backups retain their project ID. Importing an older snapshot must
      // never replace a newer local workspace with that same ID.
      const duplicate=project?.id===next.id||await hasProjectWorkspace(next.id);
      if(duplicate){next.id=createProject().id;next.name=next.name.slice(0,112)+' · 导入副本';}
      if(ready)await persist();
      folder=null;project=next;ensureOpenDocument();await install(active());ready=true;await persist();
      api.toast('项目已打开 · '+project.name);return true;
    }
    if(!ready){
      if(api.canRecover?.()===true)return recover(value);
      if(busy)return false;
      setBusy(true);const previous=project;
      try{return await openBackup();}catch(error){
        ready=false;project=previous;lastCapture=null;
        api.toast(error.message||String(error),true);return false;
      }finally{setBusy(false);render();}
    }
    return perform(openBackup);
  }
  async function listProjects(){
    return folders?folders.list():listProjectWorkspaces();
  }
  // Retain the old destination until both scene activation and storage succeed.
  // On a failed switch perform() reinstalls the old tab, including its drafts.
  async function enterProject(load){
    if(busy)return false;
    async function enter(){
      if(ready)await persist();
      const target=await load();if(!target)return false;
      if(!target.project)throw Error('找不到所选项目。');
      folder=target.folder||null;project=target.project;ensureOpenDocument();
      await install(active());ready=true;await persist();
      api.toast('已打开项目 · '+project.name);return true;
    }
    if(ready)return perform(enter);
    setBusy(true);
    try{return await enter();}
    catch(error){
      folder?.close();folder=null;ready=false;project=null;lastCapture=null;
      api.toast(error.message||String(error),true);return false;
    }finally{setBusy(false);render();}
  }
  async function openFolder(key){
    return enterProject(async()=>{
      const opened=await folders.open(key);
      return opened&&{project:opened.project,folder:folderSession(folders,opened,publishedCopies)};
    });
  }
  async function switchProject(projectId){
    if(ready&&projectId===projectKey())return true;
    if(folders)return openFolder(projectId);
    return enterProject(async()=>({project:await loadProjectWorkspace(projectId)}));
  }
  async function createNewProject({name='未命名项目',rootKind='group',scene,loadScene,parentToken}={}){
    const projectName=String(name||'').trim()||'未命名项目';
    return enterProject(async()=>{
      if(folders&&!parentToken)throw Error('请先选择工程路径。');
      const opened=folders&&await folders.create(projectName,parentToken);
      if(folders&&!opened)return null;
      const destination=opened&&folderSession(folders,opened,publishedCopies);
      try{
        const initial=loadScene?await loadScene():scene||api.newPreset('主场景',rootKind,{rootName:'主场景',rootOrigin:{x:0,y:0}});
        const created=createProject(initial,{name:projectName,path:join('',initial.name)});
        if(destination)created.textureLayout='structured';
        return {project:created,folder:destination};
      }catch(error){destination?.close();throw error;}
    });
  }
  async function deleteProject(projectId){
    if(ready&&projectId===projectKey())throw Error('不能删除当前正在打开的项目，请先切换到其他项目。');
    if(folders)return folders.forget(projectId);
    await deleteProjectWorkspace(projectId);
    return true;
  }
  function assetItems(){
    if(!project)return[];
    const textures=[],seen=new Set();
    for(const asset of Object.values(project.assets)){
      const scene=asset.scene;
      for(const [id,texture]of Object.entries(scene.textures||{})){
        if(scene.fxEmbedded?.[id]||texture.placeholder||texture.instanceOwner||texture.fxLinkTexture||!texture.src||seen.has(texture.src))continue;seen.add(texture.src);
        textures.push({id:'texture:'+asset.id+':'+id,kind:'texture',name:texture.name||id,path:asset.path.split('/').slice(0,-1).concat(texture.name||id).join('/'),src:texture.src,width:texture.width,height:texture.height,sourceAssetId:asset.id,textureId:id,sprites:Array.isArray(texture.sprites)&&texture.sprites.length?texture.sprites:null,folder:texture.folder||''});
      }
    }return textures;
  }
  // A dropped image is immediately usable in the receiving document. Only
  // published textures belong to the project and can appear in other tabs.
  function browserTextures(){
    const textures=assetItems(),doc=current(),imports=[...(doc?.view?.importedTextureIds||[])];
    // Field-local images become project resources only on explicit publication.
    if(doc?.dirty)for(const id of Object.keys(doc.scene.textures||{})){
      if(id.startsWith('fxtex_')&&!doc.scene.fxEmbedded?.[id])imports.push(id);
    }
    if(!doc?.dirty||!Array.isArray(imports)||!imports.length)return textures;
    const seen=new Set(textures.map(item=>item.src)),asset=project.assets[doc.assetId];
    const folder=asset?asset.path.split('/').slice(0,-1).join('/'):doc.suggestedFolder;
    for(const id of imports){
      const image=doc.scene.textures?.[id];
      if(doc.scene.fxEmbedded?.[id]||typeof id!=='string'||!image?.src||image.instanceOwner||image.placeholder||seen.has(image.src))continue;
      seen.add(image.src);
      textures.push({id:'texture:draft:'+doc.id+':'+id,kind:'texture',name:image.name||id,
        path:[folder,image.name||id].filter(Boolean).join('/'),src:image.src,width:image.width,height:image.height,
        sourceDocumentId:doc.id,textureId:id,draft:true,sprites:Array.isArray(image.sprites)&&image.sprites.length?image.sprites:null,folder:image.folder||''});
    }
    return textures;
  }
  function loadOpenTabs(){
    if(!folder?.deferred.size)return true;
    const ids=project.openTabIds.map(id=>project.documents[id].assetId).filter(id=>folder.deferred.has(id));
    return ids.length?perform(()=>true,ids):true;
  }
  return{
    loadAll:()=>folder?.deferred.size?perform(()=>true,'all'):true,
    loadOpenTabs,isAssetLoaded:id=>!folder?.deferred.has(id),
    addScenes(scenes,folderId,open,large=false,beforeInstall){
      if(scenes.length===1)return add(scenes[0],{folderId,open,large,beforeInstall});
      return perform(async()=>{
        const folder=folderPath(folderId);
        for(const scene of scenes){
          project=addPreset(project,scene,{path:uniquePath(folder,scene.name),open:false});
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        if(beforeInstall)await beforeInstall();
        await persist();return true;
      });
    },
    restoreRecording,prepareRecording,projectKey,openFolder,displayPath,texturePath,folderPath:()=>folder?.path,
    reveal:item=>folder?.reveal(item),itemPath:item=>folder?.itemPath(item),
    get ready(){return ready;},get busy(){return busy;},getProject:()=>project,getActiveId:active,getActiveDocumentId:active,getActiveAssetId:()=>current()?.assetId||null,getDocument:current,
    getAssetList:options=>project?getAssetList(project,options):[],getAssetItems:assetItems,getBrowserTextures:browserTextures,
    previewAsset:id=>perform(()=>project.assets[id]?.scene,[id]),
    savePoses:poses=>perform(async()=>{
      project={...project,session:{...project.session,poses:copy(poses)}};await persist();return true;
    }),
    setCover:(id,scene,choice)=>perform(async()=>{
      if(project.assets[id]?.scene!==scene)throw Error('源场景已改变，请重新预览。');
      project={...project,session:{...project.session,covers:{...project.session.covers,[id]:choice}}};
      await persist();return true;
    }),
    attachUI(value){ui=value;render();},capture,historySnapshot,render,persistDraft:()=>persist(true),
    async initialize(fallback,{draft=true,example}={}){
      if(busy)throw Error('项目正在载入，请稍候。');
      ready=false;setBusy(true);
      try{
        const loaded=await loadProjectWorkspace(),saved=loaded?null:(typeof fallback==='function'?await fallback():fallback);
        if(loaded)project=loaded;
        else if(!saved&&example){
          const demo=await example();
          project=createProject(demo,{name:demo.name,path:join('',demo.name)});
        }else{
          const scene=saved||api.newPreset('未命名场景','node');
          project=draft?createDocument(createProject(undefined,{name:'黑猫项目'}),scene):createProject(scene,{name:'黑猫项目',path:join('预设',scene.name)});
        }
        ensureOpenDocument();await install(active());ready=true;return !!loaded;
      }finally{setBusy(false);render();}
    },
    normalizeScene:scene=>ready?resolveProjectScene(project,scene,{allowEmbedded:true,fromHistory:true}):scene,
    showLocations,duplicateAsset,deleteAsset,relink,moveItem,
    checkMove(source,folderId){return projectMovePath(project,source,folderId);},
    open,openDocument:openExistingDocument,openAsset,add,recover,newPreset:create,newPresetDialog,save,saveAs,close,reorder,instantiate,saveBranch,createPresetFromNodes:saveBranch,newFolder,rename,renameDocument,openSource,backup,importBundle,listProjects,switchProject,createNewProject,deleteProject,
    status(){const doc=current(),asset=project?.assets[doc?.assetId];return{ready,dirty:!!doc?.dirty,unsaved:!!doc&&!asset,documentId:active(),assetId:doc?.assetId||null,path:asset?displayPath(asset):'',name:doc?.scene.name||'',projectName:project?.name||''};}
  };
}

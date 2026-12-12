import {createProject,createDocument,activateDocument,addPreset,openDocument,updateDocument,saveDocument,saveDocumentAs,closeDocument,reorderDocuments,createFolder,renameAsset,renameFolder,getAssetList,extractBranchPreset,instantiateProjectAsset,resolveProjectScene,refreshProjectReferences,validateProjectWorkspace,normalizeProjectWorkspace} from './project-model.js';
import {saveProjectWorkspace,loadProjectWorkspace} from './project-store.js';

const copy=value=>structuredClone(value);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cleanName=value=>String(value||'未命名预设').trim().replace(/[\\/:*?"<>|]/g,'_').replace(/\.atelier\.json$/i,'');
const join=(folder,name)=>[String(folder||'').replace(/^\/+|\/+$/g,''),cleanName(name)+'.atelier.json'].filter(Boolean).join('/');

/** Project ownership and document lifecycle. The canvas remains an adapter. */
export function createProjectController(api){
  let project=null,ui=null,busy=false,ready=false,lastCapture=null,saveQueue=Promise.resolve();
  const active=()=>project?.activeDocumentId;
  const current=()=>project?.documents[active()];
  const setBusy=value=>{busy=value;api.onBusy?.(value);ui?.render();};
  const render=()=>{ui?.render();api.renderStatus?.();};
  function capture(){
    if(!ready||!active()||!api.getScene())return;
    const scene=api.getScene(),revision=api.getRevision?.();
    const view=api.captureView(),history=api.captureHistory();
    // Updating view/history is cheap; signatures are only rebuilt after edits.
    if(lastCapture?.scene===scene&&lastCapture.revision===revision&&lastCapture.documentId===active()){
      project={...project,documents:{...project.documents,[active()]:{...current(),view,history}}};
    }else{
      project=updateDocument(project,active(),{scene,view,history});
      lastCapture={scene,revision,documentId:active()};
    }
  }
  const snapshotWorkspace=value=>copy({...value,documents:Object.fromEntries(Object.entries(value.documents).map(([id,doc])=>[id,{...doc,history:{past:[],future:[]}}]))});
  async function portable(snapshot){
    const result=snapshot,cache=new WeakMap();let converted=false;
    const needsPreparation=value=>{
      if(!value||typeof value!=='object')return false;
      return Object.entries(value).some(([key,item])=>key==='src'&&typeof item==='string'&&item&&!/^data:image\/(?:png|jpe?g|webp);base64,/i.test(item)||item&&typeof item==='object'&&needsPreparation(item));
    };
    const prepare=async scene=>{
      if(!needsPreparation(scene))return scene;
      converted=true;if(!cache.has(scene))cache.set(scene,api.prepareScene(scene));return await cache.get(scene);
    };
    for(const asset of Object.values(result.assets)){if(asset.scene)asset.scene=await prepare(asset.scene);}
    for(const doc of Object.values(result.documents)){doc.scene=await prepare(doc.scene);doc.history={past:[],future:[]};}
    // Inline snapshots already have valid caches and signatures. Recompiling
    // every nested preset on each save would stall large image projects.
    return converted?refreshProjectReferences(result):result;
  }
  async function persist(){
    if(!ready)return false;
    capture();const snapshot=snapshotWorkspace(project);
    const task=saveQueue.catch(()=>{}).then(async()=>saveProjectWorkspace(await portable(snapshot))).catch(error=>{error.persistenceFailure=true;throw error;});saveQueue=task;await task;return true;
  }
  async function install(id,options={}){
    options.assertCurrent?.();
    project=activateDocument(project,id);lastCapture=null;
    const document=project.documents[id];
    await api.activateScene(copy(document.scene),document,options);
    lastCapture={scene:api.getScene(),revision:api.getRevision?.(),documentId:id};
    render();
  }
  async function perform(work){
    if(busy||!ready||api.canEdit?.()===false)return false;
    capture();const previous=project,previousActive=active(),previousScene=api.getScene();
    setBusy(true);
    try{return await work();}catch(error){
      project=previous;lastCapture=null;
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
    nameInput.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();confirm();}};
    const close=document.getElementById('closeDialogBtn');if(close)close.onclick=cancel;
    unwatch=watchDialogClosed(()=>{if(!finished){finished=true;onCancel();}});
    nameInput.select();
  }
  async function openExistingDocument(id){return perform(async()=>{if(id===active())return true;capture();await install(id);await persist();return true;});}
  async function openAsset(id){return perform(async()=>{capture();project=openDocument(project,id);await install(active());await persist();return true;});}
  function open(id){return project?.documents[id]?openExistingDocument(id):openAsset(id);}
  async function add(scene,{folderId='',untitled=false,open=true,assertCurrent}={}){
    return perform(async()=>{
      assertCurrent?.();
      capture();const folder=folderPath(folderId)||'预设';
      if(untitled){
        if(!open)throw Error('未保存文档需要在标签页中打开。');
        project=createDocument(project,scene,{suggestedFolder:folder});const id=active();
        await install(id,{assertCurrent});await persist();render();return id;
      }
      const oldIds=new Set(Object.keys(project.assets));
      project=addPreset(project,scene,{path:uniquePath(folder,scene.name),open});
      const id=Object.keys(project.assets).find(key=>!oldIds.has(key)&&project.assets[key].scene?.id===scene.id);
      if(open)await install(active(),{assertCurrent});else assertCurrent?.();await persist();render();return id;
    });
  }
  function uniquePath(folder,name){
    let path=join(folder,name),index=2;const used=new Set(Object.values(project.assets).map(a=>a.path));
    while(used.has(path))path=join(folder,name+' '+index++);return path;
  }
  function ensureOpenDocument(){
    if(!project.openTabIds.length)project=createDocument(project,api.newPreset('未命名场景','node'));
  }
  async function create(options={}){
    const name='未命名场景',scene=api.newPreset(name,options.rootKind||'node');
    if(!ready)return recover(scene,{untitled:true});
    return add(scene,{folderId:options.folderId,untitled:true});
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
    capture();
    const document=project.documents[id];if(!document)throw Error('这个文档已经关闭。');
    if(name&&document.assetId)project=renameAsset(project,document.assetId,{name,path:join(folder,name)});
    project=saveDocument(project,id,name?{name,path:join(folder,name)}:{});
    const activeDocument=current();
    await api.activateScene(copy(activeDocument.scene),activeDocument,{preserveView:true});
    lastCapture=null;
    if(persistSave){await persist();api.toast('已保存到项目资源 · '+project.assets[project.documents[id].assetId].path+(api.hasPoseDraft?.()?' · 试摆尚未记录':''));}
    return true;
  }
  function requestSave(id,{closeAfter=false,onComplete=()=>{},onCancel=()=>{}}={}){
    if(!ready||!project?.documents[id]){onComplete(false);return false;}
    const doc=project.documents[id],projectId=project.id;
    const run=async options=>{
      const result=await perform(async()=>{
        if(project.id!==projectId||!project.documents[id])throw Error('原文档已关闭或项目已切换，请重新保存。');
        await saveNow(id,{...options,persistSave:!closeAfter});
        if(closeAfter){await closeNow(id);api.toast('预设已保存并关闭');}
        return true;
      });onComplete(result);return result;
    };
    if(!doc.assetId){prompt('保存预设到项目资源',{name:doc.scene.name,folder:doc.suggestedFolder||'预设',onCancel},(name,folder)=>run({name,folder}));return false;}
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
    prompt('预设另存为',{name:asset.name+' 副本',folder:options.folderId?folderPath(options.folderId):asset.path.split('/').slice(0,-1).join('/')},(name,folder)=>perform(async()=>{
      capture();
      if(!document){project=addPreset(project,{...asset.scene,id:'preset_'+crypto.randomUUID()},{name,path:join(folder,name),open:true});}
      else project=saveDocumentAs(project,id,{name,path:join(folder,name)});
      await install(active());await persist();api.toast('新预设已保存，原资源保持独立');return true;
    }));
  }
  async function closeNow(id,discard=false){
    capture();const closingActive=id===active();project=closeDocument(project,id,{discard});
    ensureOpenDocument();
    if(!closingActive){render();}else await install(active());
    await persist();return true;
  }
  async function close(id=active()){
    capture();const doc=project?.documents[id];if(!doc)return true;
    if(!doc.dirty)return perform(()=>closeNow(id));
    return new Promise(resolve=>{
      api.modal('保存对“'+doc.scene.name+'”的修改？','<p class="help-text">'+(doc.assetId?'保存会更新项目里的预设及其引用。放弃只撤销这个标签页尚未保存的修改。':'首次保存会选择名称与目录，再创建预设资源。放弃会关闭草稿，不留下资源。')+'</p>',
        '<button id="closePresetCancel" class="btn ghost">取消</button><button id="closePresetDiscard" class="btn secondary">放弃修改</button><button id="closePresetSave" class="btn primary">保存并关闭</button>');
      let decided=false,unwatch=()=>{};
      const decide=fn=>{if(decided)return;decided=true;unwatch();api.closeDialog();fn();};
      document.getElementById('closePresetCancel').onclick=()=>decide(()=>resolve(false));
      document.getElementById('closePresetDiscard').onclick=()=>decide(()=>{void perform(()=>closeNow(id,true)).then(resolve);});
      document.getElementById('closePresetSave').onclick=()=>decide(()=>{requestSave(id,{closeAfter:true,onComplete:resolve,onCancel:()=>resolve(false)});});
      const x=document.getElementById('closeDialogBtn');if(x)x.onclick=()=>decide(()=>resolve(false));
      unwatch=watchDialogClosed(()=>{if(!decided){decided=true;resolve(false);}});
    });
  }
  async function reorder(ids){return perform(async()=>{capture();project=reorderDocuments(project,ids);await persist();return true;});}
  async function instantiate(id,placement={}){
    return perform(async()=>{
      capture();const target=active();if(id===current()?.assetId)throw Error('不能把预设实例化到自身。');
      if(!project.assets[id])throw Error('请从资源库选择已保存的预设。');
      const scene=api.getScene(),clip=api.getAnimation(),sourceClip=project.assets[id].scene.animations[0];
      const options={parent:placement.parent||api.getSelectedNode?.()||scene.bones.find(n=>!n.parent).id,x:placement.x??scene.canvas.width/2,y:placement.y??scene.canvas.height/2,clipId:clip.id,sourceClip:sourceClip.id,repeat:sourceClip.loop,at:0,scale:1,...placement};
      const result=instantiateProjectAsset(project,target,id,options);
      const next=result.project.documents[target].scene;
      // The canvas command records one undo transaction, then capture installs it.
      await api.installSceneChange(next,'实例化预设 · '+project.assets[id].name,result.instanceId);
      project=result.project;lastCapture=null;capture();await persist();api.toast('已创建引用实例 · '+project.assets[id].name);return result.instanceId;
    });
  }
  function saveBranch(options={}){
    if(!ready)return;
    const ids=api.getSelectedIds();if(!ids.length){api.toast('请先选择一个节点分支',true);return;}
    const name=api.getScene().bones.find(n=>n.id===ids[0])?.name||'新预设';
    prompt('将选中分支保存为预设',{name,folder:folderPath(options.folderId)||'预设',description:'保存节点、子节点及其动作和贴图依赖。原分支保留；可从资源库拖入新预设来复用。'},(name,folder)=>perform(async()=>{
      capture();const scene=extractBranchPreset(api.getScene(),ids,{name});
      project=addPreset(project,scene,{path:join(folder,name),open:false});await persist();render();api.toast('分支已保存到资源库 · '+name);return true;
    }));
  }
  function newFolder(parentId='root'){
    const base=folderPath(parentId);
    prompt('新建资源目录',{name:'新建文件夹',folder:base,label:'创建'},(name,folder)=>perform(async()=>{capture();project=createFolder(project,[folder,name].filter(Boolean).join('/'));await persist();render();return true;}));
  }
  function rename(item){
    if(item.kind==='folder'){
      const source=project.folders[item.id];if(!source||item.id==='root')return;
      prompt('重命名 / 移动目录',{name:source.name,folder:source.path.split('/').slice(0,-1).join('/'),label:'应用'},(name,folder)=>perform(async()=>{capture();project=renameFolder(project,item.id,[folder,name].filter(Boolean).join('/'));await persist();render();return true;}));return;
    }
    const asset=project.assets[item.id];if(!asset)return;
    prompt('重命名 / 移动预设',{name:asset.name,folder:asset.path.split('/').slice(0,-1).join('/'),label:'应用'},(name,folder)=>perform(async()=>{
      capture();project=renameAsset(project,item.id,{name,path:join(folder,name)});if(item.id===current()?.assetId)await install(active());await persist();render();return true;
    }));
  }
  function renameDocument(id=active()){
    const doc=project?.documents[id];if(!doc)return;
    if(doc.assetId)return rename({kind:'asset',id:doc.assetId});
    prompt('重命名未保存场景',{name:doc.scene.name,label:'应用',includeFolder:false,description:'只修改草稿名称；首次保存时再选择资源目录。'},name=>perform(async()=>{
      capture();const document=project.documents[id];if(!document)throw Error('这个文档已经关闭。');
      project=updateDocument(project,id,{scene:{...document.scene,name}});
      if(id===active())await install(id,{preserveView:true});await persist();render();return true;
    }));
  }
  async function openSource(resourceId){capture();const assetId=current()?.scene.sceneLibrary?.[resourceId]?.projectAssetId;if(!assetId||!project.assets[assetId]){api.toast('源预设尚未登记到项目资源，请先保存当前文档。',true);return false;}return openAsset(assetId);}
  async function backup(){return perform(async()=>{capture();const payload=await portable(snapshotWorkspace(project));api.download(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),cleanName(project.name)+'.atelier-project.json');api.toast('完整项目备份已下载，包含预设、贴图和未保存文档');return true;});}
  async function importBundle(value){if(!ready)return recover(value);return perform(async()=>{const next=normalizeProjectWorkspace(copy(value)),errors=validateProjectWorkspace(next);if(errors.length)throw Error(errors[0]);capture();await persist();project=next;ensureOpenDocument();await install(active());await persist();api.toast('项目已打开');return true;});}
  function assetItems(){
    if(!project)return[];
    const textures=[],seen=new Set();
    for(const asset of Object.values(project.assets)){
      const scene=asset.scene;
      for(const [id,texture]of Object.entries(scene.textures||{})){
        if(texture.placeholder||!texture.src||seen.has(texture.src))continue;seen.add(texture.src);
        textures.push({id:'texture:'+asset.id+':'+id,kind:'texture',name:texture.name||id,path:asset.path.split('/').slice(0,-1).concat(texture.name||id).join('/'),src:texture.src,width:texture.width,height:texture.height,sourceAssetId:asset.id,textureId:id});
      }
    }return textures;
  }
  return{
    get ready(){return ready;},get busy(){return busy;},getProject:()=>project,getActiveId:active,getActiveDocumentId:active,getActiveAssetId:()=>current()?.assetId||null,getDocument:current,
    getAssetList:options=>project?getAssetList(project,options):[],getAssetItems:assetItems,
    attachUI(value){ui=value;render();},capture,render,persistDraft:persist,
    async initialize(fallback,{draft=true}={}){
      if(busy)throw Error('项目正在载入，请稍候。');
      ready=false;setBusy(true);
      try{
        const loaded=await loadProjectWorkspace(),scene=loaded?null:(typeof fallback==='function'?await fallback():fallback)||api.newPreset('未命名场景','node');
        project=loaded||(draft?createDocument(createProject(undefined,{name:'Atelier 项目'}),scene):createProject(scene,{name:'Atelier 项目',path:join('预设',scene.name)}));
        ensureOpenDocument();await install(active());ready=true;return !!loaded;
      }finally{setBusy(false);render();}
    },
    normalizeScene:scene=>ready?resolveProjectScene(project,scene,{allowEmbedded:true}):scene,
    open,openDocument:openExistingDocument,openAsset,add,recover,newPreset:create,save,saveAs,close,reorder,instantiate,saveBranch,newFolder,rename,renameDocument,openSource,backup,importBundle,
    status(){const doc=current(),asset=project?.assets[doc?.assetId];return{ready,dirty:!!doc?.dirty,unsaved:!!doc&&!asset,documentId:active(),assetId:doc?.assetId||null,path:asset?.path||'',name:doc?.scene.name||'',projectName:project?.name||''};}
  };
}

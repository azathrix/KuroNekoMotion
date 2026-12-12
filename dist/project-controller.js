import {createProject,addPreset,openDocument,updateDocument,saveDocument,saveDocumentAs,closeDocument,reorderDocuments,createFolder,renameAsset,renameFolder,getAssetList,extractBranchPreset,instantiateProjectAsset,resolveProjectScene,refreshProjectReferences,validateProjectWorkspace} from './project-model.js';
import {saveProjectWorkspace,loadProjectWorkspace} from './project-store.js';

const copy=value=>structuredClone(value);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cleanName=value=>String(value||'未命名预设').trim().replace(/[\\/:*?"<>|]/g,'_').replace(/\.atelier\.json$/i,'');
const join=(folder,name)=>[String(folder||'').replace(/^\/+|\/+$/g,''),cleanName(name)+'.atelier.json'].filter(Boolean).join('/');

/** Project ownership and document lifecycle. The canvas remains an adapter. */
export function createProjectController(api){
  let project=null,ui=null,busy=false,ready=false,lastCapture=null,saveQueue=Promise.resolve();
  const active=()=>project?.activeAssetId;
  const current=()=>project?.documents[active()];
  const setBusy=value=>{busy=value;api.onBusy?.(value);ui?.render();};
  const render=()=>{ui?.render();api.renderStatus?.();};
  function capture(){
    if(!ready||!active()||!api.getScene())return;
    const scene=api.getScene(),revision=api.getRevision?.();
    const view=api.captureView(),history=api.captureHistory();
    // Updating view/history is cheap; signatures are only rebuilt after edits.
    if(lastCapture?.scene===scene&&lastCapture.revision===revision&&lastCapture.assetId===active()){
      project={...project,documents:{...project.documents,[active()]:{...current(),view,history}}};
    }else{
      project=updateDocument(project,active(),{scene,view,history});
      lastCapture={scene,revision,assetId:active()};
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
    project=openDocument(project,id);lastCapture=null;
    const document=project.documents[id];
    await api.activateScene(copy(document.scene),document,options);
    lastCapture={scene:api.getScene(),revision:api.getRevision?.(),assetId:id};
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
  function prompt(title,{name,folder='',label='保存',description=''}={},accept){
    api.stop?.();
    api.modal(title,(description?'<p class="help-text">'+escape(description)+'</p>':'')+
      '<label class="field"><span>名称</span><input class="input" id="projectAssetName" value="'+escape(name||'未命名预设')+'" maxlength="80"></label>'+
      '<label class="field"><span>项目目录</span><input class="input" id="projectAssetFolder" value="'+escape(folder)+'" placeholder="例如：角色 / 特效 / 场景"></label>',
      '<button id="projectAssetCancel" class="btn ghost">取消</button><button id="projectAssetAccept" class="btn primary">'+label+'</button>');
    const nameInput=document.getElementById('projectAssetName'),folderInput=document.getElementById('projectAssetFolder');
    document.getElementById('projectAssetCancel').onclick=api.closeDialog;
    const confirm=()=>{const value=cleanName(nameInput.value),directory=folderInput.value.trim();if(!nameInput.value.trim()){nameInput.focus();return;}api.closeDialog();void accept(value,directory);};
    document.getElementById('projectAssetAccept').onclick=confirm;
    nameInput.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();confirm();}};
    nameInput.select();
  }
  async function open(id){return perform(async()=>{if(id===active())return true;capture();await install(id);await persist();return true;});}
  async function add(scene,{folderId='',untitled=false,open=true,assertCurrent}={}){
    return perform(async()=>{
      assertCurrent?.();
      capture();const oldIds=new Set(Object.keys(project.assets)),folder=folderPath(folderId)||'预设';
      project=addPreset(project,scene,{path:uniquePath(folder,scene.name),open});
      const id=Object.keys(project.assets).find(key=>!oldIds.has(key)&&project.assets[key].scene?.id===scene.id)??project.activeAssetId;
      if(untitled){project.assets[id]={...project.assets[id],untitled:true};if(project.documents[id])project.documents[id]={...project.documents[id],dirty:true};}
      if(open)await install(id,{assertCurrent});else assertCurrent?.();await persist();render();return id;
    });
  }
  function uniquePath(folder,name){
    let path=join(folder,name),index=2;const used=new Set(Object.values(project.assets).map(a=>a.path));
    while(used.has(path))path=join(folder,name+' '+index++);return path;
  }
  async function create(options={}){
    const name='未命名预设',scene=api.newPreset(name,options.rootKind||'node');
    if(!ready)return recover(scene,{untitled:true});
    return add(scene,{folderId:options.folderId,untitled:true});
  }
  async function recover(value,{assertCurrent,untitled=false}={}){
    if(busy||ready||api.canRecover?.()!==true)return false;
    setBusy(true);const previous=project;
    try{
      assertCurrent?.();
      const next=value?.format==='atelier-motion-project'?copy(value):createProject(value,{name:'恢复的项目',path:join('预设',value.name)});
      const errors=validateProjectWorkspace(next);if(errors.length)throw Error(errors[0]);
      if(value?.format==='atelier-motion-project')next.id='project_'+crypto.randomUUID();
      if(untitled){next.assets[next.activeAssetId].untitled=true;next.documents[next.activeAssetId].dirty=true;}
      project=next;if(!project.openTabIds.length)project=openDocument(project,Object.keys(project.assets)[0]);
      await install(project.activeAssetId,{assertCurrent});ready=true;
      await persist();api.toast('已打开恢复项目，原始保存记录仍然保留');return true;
    }catch(error){
      if(!ready){project=previous;lastCapture=null;}
      if(error.persistenceFailure)api.onFailure?.(error);api.toast(error.message||String(error),true);return false;
    }finally{setBusy(false);render();}
  }
  async function saveNow(id,{name,folder}={}){
    capture();
    if(name)project=renameAsset(project,id,{name,path:join(folder,name)});
    project=saveDocument(project,id);
    project.assets[id]={...project.assets[id],untitled:false};
    project.documents[id]={...project.documents[id],dirty:false};
    const activeDocument=current();
    await api.activateScene(copy(activeDocument.scene),activeDocument,{preserveView:true});
    lastCapture=null;await persist();api.toast('已保存到项目资源 · '+project.assets[id].path+(api.hasPoseDraft?.()?' · 试摆尚未记录':''));return true;
  }
  async function save(id=active()){
    if(!ready||!id)return false;
    const asset=project.assets[id];
    if(asset.untitled){prompt('保存预设到项目资源',{name:asset.name,folder:asset.path.split('/').slice(0,-1).join('/')},(name,folder)=>perform(()=>saveNow(id,{name,folder})));return false;}
    return perform(()=>saveNow(id));
  }
  function saveAs(id=active(),options={}){
    if(!ready||!id)return;
    const asset=project.assets[id];
    prompt('预设另存为',{name:asset.name+' 副本',folder:options.folderId?folderPath(options.folderId):asset.path.split('/').slice(0,-1).join('/')},(name,folder)=>perform(async()=>{
      capture();if(!project.documents[id])project=openDocument(project,id);project=saveDocumentAs(project,id,{name,path:join(folder,name)});await install(project.activeAssetId);await persist();api.toast('新预设已保存，原资源保持独立');return true;
    }));
  }
  async function closeNow(id,discard=false){
    capture();const closingActive=id===active();project=closeDocument(project,id,{discard});
    if(!project.openTabIds.length){
      const scene=api.newPreset('未命名预设','node');project=addPreset(project,scene,{path:uniquePath('预设',scene.name)});project.assets[project.activeAssetId].untitled=true;project.documents[project.activeAssetId].dirty=true;
    }
    if(!closingActive){render();}else await install(active());
    await persist();return true;
  }
  async function close(id=active()){
    capture();const doc=project?.documents[id];if(!doc)return true;
    if(!doc.dirty&&!project.assets[id].untitled)return perform(()=>closeNow(id));
    return new Promise(resolve=>{
      api.modal('保存对“'+project.assets[id].name+'”的修改？','<p class="help-text">保存会更新项目里的预设及其引用。放弃只撤销这个标签页尚未保存的修改。</p>',
        '<button id="closePresetCancel" class="btn ghost">取消</button><button id="closePresetDiscard" class="btn secondary">放弃修改</button><button id="closePresetSave" class="btn primary">保存并关闭</button>');
      document.getElementById('closePresetCancel').onclick=()=>{api.closeDialog();resolve(false);};
      document.getElementById('closePresetDiscard').onclick=()=>{api.closeDialog();void perform(()=>closeNow(id,true)).then(resolve);};
      document.getElementById('closePresetSave').onclick=()=>{api.closeDialog();void perform(async()=>{await saveNow(id);return closeNow(id);}).then(resolve);};
      const x=document.getElementById('closeDialogBtn');if(x)x.onclick=()=>{api.closeDialog();resolve(false);};
    });
  }
  async function reorder(ids){return perform(async()=>{capture();project=reorderDocuments(project,ids);await persist();return true;});}
  async function instantiate(id,placement={}){
    return perform(async()=>{
      capture();const target=active();if(id===target)throw Error('不能把预设实例化到自身。');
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
      capture();project=renameAsset(project,item.id,{name,path:join(folder,name)});if(item.id===active())await install(item.id);await persist();render();return true;
    }));
  }
  async function openSource(resourceId){capture();const assetId=current()?.scene.sceneLibrary?.[resourceId]?.projectAssetId;if(!assetId||!project.assets[assetId]){api.toast('源预设尚未登记到项目资源，请先保存当前文档。',true);return false;}return open(assetId);}
  async function backup(){return perform(async()=>{capture();const payload=await portable(snapshotWorkspace(project));api.download(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),cleanName(project.name)+'.atelier-project.json');api.toast('完整项目备份已下载，包含预设、贴图和未保存文档');return true;});}
  async function importBundle(value){if(!ready)return recover(value);return perform(async()=>{const errors=validateProjectWorkspace(value);if(errors.length)throw Error(errors[0]);capture();await persist();project=copy(value);if(!project.openTabIds?.length)project=openDocument(project,Object.keys(project.assets)[0]);await install(project.activeAssetId);await persist();api.toast('项目已打开');return true;});}
  function assetItems(){
    if(!project)return[];
    const textures=[],seen=new Set();
    for(const asset of Object.values(project.assets)){
      const scene=project.documents[asset.id]?.scene||asset.scene;
      for(const [id,texture]of Object.entries(scene.textures||{})){
        if(texture.placeholder||!texture.src||seen.has(texture.src))continue;seen.add(texture.src);
        textures.push({id:'texture:'+asset.id+':'+id,kind:'texture',name:texture.name||id,path:asset.path.split('/').slice(0,-1).concat(texture.name||id).join('/'),src:texture.src,width:texture.width,height:texture.height,sourceAssetId:asset.id,textureId:id});
      }
    }return textures;
  }
  return{
    get ready(){return ready;},get busy(){return busy;},getProject:()=>project,getActiveId:active,getDocument:current,
    getAssetList:options=>project?getAssetList(project,options):[],getAssetItems:assetItems,
    attachUI(value){ui=value;render();},capture,render,persistDraft:persist,
    async initialize(fallback){
      if(busy)throw Error('项目正在载入，请稍候。');
      ready=false;setBusy(true);
      try{
        const loaded=await loadProjectWorkspace(),scene=loaded?null:typeof fallback==='function'?await fallback():fallback;project=loaded||createProject(scene,{name:'Atelier 项目',path:join('预设',scene.name)});
        if(!project.openTabIds.length)project=openDocument(project,Object.keys(project.assets)[0]);await install(project.activeAssetId);ready=true;return !!loaded;
      }finally{setBusy(false);render();}
    },
    normalizeScene:scene=>ready?resolveProjectScene(project,scene):scene,
    open,add,recover,newPreset:create,save,saveAs,close,reorder,instantiate,saveBranch,newFolder,rename,openSource,backup,importBundle,
    status(){const doc=current(),asset=project?.assets[active()];return{ready,dirty:!!doc?.dirty||!!asset?.untitled,path:asset?.path||'',name:asset?.name||'',projectName:project?.name||''};}
  };
}

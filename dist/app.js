import {reuseBranchMotion} from './branch-reuse.js';
import {createMotionPath} from './motion-path.js';
import {requiresContactBake} from './timing.js';
import {openChainDesk} from './chain-desk.js';
import {openBoneBatch,openMirrorBones} from './bone-batch.js';
import {openMeshAudit} from './mesh-audit.js';
import {createMultiInspector} from './multi-inspector.js';
import {createStageMesh} from './mesh-stage.js';
import {openReimport,appendSpine,openBranchSync,syncBranch} from './motion-transfer.js';
import {openReduction} from './motion-reduce.js';
import {openComparison} from './motion-compare.js';
import {importReader} from './import-reader.js';
import {searchActions} from './action-search.js';
import {transparent,sealEffect} from './sigil.js';
import {assetDesk} from './asset-desk.js';
import {materialItems,saveDialog,textureField} from './fx-resource-field.js';
import {createMaterialDesk} from './fx-material-desk.js';
import {openFxStage} from './fx-stage.js';
import {addFxGeometry,mountFxGeometry} from './fx-geometry-desk.js';
import {addArc,mountArc} from './fx-arc.js';
import {createFxDesk} from './fx-desk.js';
import {createSceneDesk,instanceOverrides,resetInstanceOverride} from './scene-desk.js';
import {refreshSceneInstances,getSceneBindPose} from './scene-model.js';
import {typeOf,presetRoot,presetRootNames,setPresetType,newPreset,addNode,assetNames,nodeNames,nodeIcons,nodeTypeCatalog,fresh,selectedBranchRoots,reorderLayers,subtree,isSpatialNode,nodeClassName,sceneOrigin,nodeCreationSupport} from './asset-model.js';
import {createProjectController} from './project-controller.js';
import {previewScene,sceneCover} from './scene-preview.js';
import {imagePool,idleCovers,recoveryDiff} from './project-performance.js';
import {copyScene} from './scene-copy.js';
import {createProjectUI,PROJECT_ASSET_MIME,PROJECT_FOLDER_MIME} from './project-ui.js';
import {showProjectManager} from './project-manager.js';
import {versionLabel,releaseHistoryHTML} from './releases.js';
import {slashDemo,withAtmosphere,withSwordFx} from './fx-presets.js';
import {computeBoneMatrices,sampleEffects,keyedFields} from './engine.js';
import {drawBone} from './rig-authoring.js';
import {springClip,addBakedClip,composeClip} from './motion-bake.js';
import {openMeshEditor,openDeform} from './mesh-editor.js';
import {layerDepth,inAppearance,costumeAt,recordCostume,wardrobeFrame} from './mesh-motion.js';
import {materialAt} from './mesh-motion.js';
import {projectFileTypes,hasSpineFiles,readProjectDrop,openSpineImport,isSpineDrop} from './spine-import.js';
import {openSkinStudio} from './skin-studio.js';
import {layerUV,softParts,listSkinInfluenceNodes,listRigParentNodes} from './skin-tools.js';
import {remapSkin,paintSkin} from './skin-weights.js';
import {openCutStudio} from './cut-studio.js';
import {openQuickRig} from './quick-rig.js';
import {openEdgeRepair} from './edge-repair.js';
import {openMotionSeeds} from './motion-seeds.js';
import {createTimeline} from './timeline.js';
import {createMotionSession} from './motion-session.js';
import {createImageDesk} from './image-desk.js';
import {getImageTrack,resolveImageLayer} from './image-tracks.js';
import {addClipTrackSegment,defaultSourceClip} from './clip-track.js';
import {openEasingEditor} from './easing-ui.js';
import {createOnionSkin,onionDefaults} from './onion-skin.js';
import {setupWorkspace} from './workspace.js';
import {createDesktopShell} from './desktop-shell.js';
import {createInspectorPresentation,layoutInspectorProperties} from './inspector-dcc.js';
import {createInspectorFocus} from './inspector-focus.js';
import {openRigTools} from './rig-tools.js';
import {openShelf} from './project-shelf.js';
import {openSceneCheck} from './scene-check.js';
import {samplePose,renderCharacter,getBoneWorld,applyEdit,validateProject,getLayerTextureId,getLayerAppearance,collectBounds} from './engine.js';
import {saveProject,loadSavedProject,download,importProjectFile} from './io.js';
import {createAIController} from './ai.js';
import {createWorkflowController,loadLayeredDemo,loadMoonbellDemo,loadWindbellDemo} from './workflow.js';
import {showExportDialog} from './export-dialog.js';
import {icon} from './icons.js';
import {createSourceLayerProject,splitLayerByPolygon} from './source-layers.js';
import {rebakeContacts,sampleTarget,solveTwoBoneDetailed} from './kinematics.js';
import {createDocumentLock} from './document-lock.js';
import {checkpointProject,checkpointStoredCurrent,downloadStoredProject,importWorkspaceFile,importWorkspaceData,prepareWorkspace,downloadRecoveryData} from './io.js';
import {openContextMenu,closeContextMenu,isContextMenuOpen} from './context-menu.js';
import {releaseFxSurfaces} from './fx-render.js';
import {selectionGeometry,drawSelectionOverlay,createSelectionGlow} from './selection-overlay.js';
import {getGizmo,hitGizmo,drawGizmo,gizmoGesture} from './transform-gizmo.js';
import {createNumericScrubber,resolveNumericField} from './numeric-scrub.js';
import {getNodeLocalTransform,setNodeLocalTransform,sampleEditorPose,canvasDropPlacement,removeFieldKey,setOpacityKey} from './node-transform.js';
import {assertCanTransformNodes,getNodeSetupTransform,setNodeSetupTransform,transformSceneNodes} from './scene-authoring.js';
import {playbackStart,createPreviewPlayback} from './playback.js';
import {createPlaybackMonitor} from './playback-monitor.js';
import {openPoseLibrary} from './pose-library.js';
import {assertEditableNode,assertEditableLayer,hasLockedTiming,instancePlacementParents,hiddenNodeIds,setNodeHidden} from './scene-guards.js';
import {initResourceBrowser} from './resource-browser.js';
import {addTextureResource,placeTextureResource,findResource,RESOURCE_MIME,replaceTextureResource,MAX_RESOURCE_PLACEMENT,textureAudit,textureReplacementPlan,removeUnusedResources} from './resource-model.js';
import {addSceneResource,instantiateScene} from './scene-model.js';
import {canEditPose,createPosePreview,setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,localPoseDelta,localSetupVector,localAttachmentDelta,transformGesture,transformSelection} from './editor-interaction.js';
import {createEditorCore} from './editor-core.js';
import {createToolShelf} from './editor-workbench.js';
import {registerWorkspacePanel} from './workspace-layout.js';
import {createPropertyDesk} from './property-desk.js';
import {createSkeletonDesk,createSkinDesk,createImageCutDesk,createParticlesDesk,createTransitionDesk} from './specialist-desks.js';
import {createToolSessionStore} from './tool-session-store.js';
import {sampleSparsePose,blendSparsePoses,applyAdditivePose,buildTransitionRenderPlan,renderTransitionPlan,applyLayerSwapsToProject} from './animation-blend.js';
import {createPropertyDemo} from './property-demo.js';

const $ = id => document.getElementById(id);
const appTitle=document.title;
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = x => x?.bones && x?.animations ? copyScene(x) : structuredClone(x);
const clamp = (n,a,b) => Math.min(b,Math.max(a,n));
const num = n => Math.round(n*100)/100;
let displayedFrame=null;
const motionPath=createMotionPath();
const state = {autoKey:false,selectedIds:[],stage:'assets',tool:'move',tree:'bones',treeKindFilter:'all',weightBrush:{boneId:null,mode:'add',radius:22,power:35},inspectLayer:false,right:'properties',animation:'idle',selected:'chest',selectedLayer:'torso',time:0,playing:false,speed:1,loop:true,zoom:1,panX:0,panY:0,bones:false,mesh:false,checker:false,timeline:'keys',cut:[],activePart:null,isolate:false,trajectory:false,cutting:false,dirty:false,revision:0};
const posePreview=createPosePreview();
const selectionGlow=createSelectionGlow();
const onionSkin=createOnionSkin();
state.onionEnabled=false;state.onion={...onionDefaults};
let project = newPreset('generic','未命名预设',1024,1024,transparent());
const history = [], future = [];
let image = null, appearances = {}, textureImages={}, drag = null, saveTimer = null, lastFrame = 0, lastDraw = 0, lastTimeline = 0, pendingAppearance = null;
let projectLoadToken=0,imageLoadToken=0,workspaceBusy=null,recoveryIssue=null,workspaceReady=false,pendingSaves=0;
let selectionViewKey=null;
let inspectorFocus=null,inspectorRenderedWhileProjectBusy=false;
let projectController=null,projectUI=null,motion=null;
let editorCore=null,toolShelf=null,propertyDesk=null,skeletonDesk=null,skinDesk=null,cutDesk=null,particlesDesk=null,transitionDesk=null,authoringSession=null;
const toolSessionStore=createToolSessionStore();
let numericScrubber=null,numericTransaction=null;
const numericBindings=new WeakMap();
const writer=createDocumentLock({onChange:()=>{if(workspaceReady)syncWorkspaceAccess();}});
const documentKey=p=>JSON.stringify([p.id||'',p.editorSceneResource||'',p.sceneLibraryId||'']);
const captureContext=()=>({project,revision:state.revision});
function contextIsCurrent(context){
  const editingDrag=drag&&['layer','scene','bind','pose','weights'].includes(drag.kind);
  const editingKeyDrag=['key','event','box','clip-move','clip-resize','fx-window'].includes(trackDrag?.kind);
  return project===context.project&&state.revision===context.revision&&!editingDrag&&!editingKeyDrag&&!numericTransaction&&(!workspaceBusy||workspaceBusy===context);
}
function beginProjectLoad(){return{...captureContext(),token:++projectLoadToken};}
const canvas = $('stageCanvas'), ctx = canvas.getContext('2d');
const stageMesh=createStageMesh({canvas,state,project:()=>project,layer:()=>layer(),clip:()=>animation(),
  documentId:()=>projectController?.getActiveDocumentId(),draw,seek,commit,canEdit,toast,screenPoint});
const playbackMonitor=createPlaybackMonitor($('playbackMonitor'),location=>{
  if(location.nodeId)revealLocation(location);
  else {state.playing=false;state.animation=location.clipId;timeline.reset();seek(location.time);refresh();}
});
const preview=createPreviewPlayback({ownerId:'timeline',onEvent:detail=>{
  // A listener may pause and redraw synchronously. Keep the editor cursor at
  // the frame being delivered so refresh() cannot seek back over this marker.
  state.time=preview.time;
  playbackMonitor.event(project,animation(),detail);
  canvas.dispatchEvent(new CustomEvent('atelier:animation-event',{detail}));
}});
state.playback=preview;
const animation = () => project.animations.find(a=>a.id===state.animation) || project.animations[0];
const bone = () => project.bones.find(b=>b.id===state.selected) || project.bones[0];
function placementParent(){
  const selected=project.bones.find(node=>node.id===state.selected);
  return selected?.instanceOwner||selected?.id||presetRoot(project).id;
}
const isLayered = () => project.renderMode==='layers' && Array.isArray(project.layers);
const layer = () => (project.layers||[]).find(l=>l.id===state.selectedLayer);
const poseContext=()=>({project,revision:state.revision,animationId:animation().id,time:state.time,stage:state.stage});
function pose(){
  if(state.stage==='rig'||state.stage==='assets')return getSceneBindPose(project);
  state.playback?.sync(project,animation(),state.time);
  return posePreview.apply(poseContext(),sampleEditorPose(project,animation().id,state.time,state.playback?.renderOptions));
}
const selectedNodeIds=()=>syncNodeSelection(project,state);
function hasAutomaticContact(id){
  const a=animation();if(a.contactConstraintsEnabled===false)return false;
  return Object.values(project.rig?.chains||{}).some(chain=>[chain.upper,chain.lower,chain.end].includes(id)&&(a.contactConstraints||[]).some(contact=>contact.bone===chain.end));
}

let noticeTimer;
function toast(message,error=false){
  const feedback=$('pmFeedback');
  if(feedback&&$('projectStartupScreen')?.dataset.active==='true'){
    feedback.hidden=false;feedback.dataset.error=String(error);feedback.textContent=message;return;
  }
  const notice=$('statusNotice');
  if(!error&&!$('dialogRoot').firstElementChild&&notice.parentElement.getClientRects().length){
    clearTimeout(noticeTimer);
    notice.textContent=notice.title=message;
    noticeTimer=setTimeout(()=>{notice.textContent=notice.title='';},3000);
    return;
  }
  const node=document.createElement('div');node.className='toast'+(error?' error':'');
  node.innerHTML=icon(error?'x':'check',16)+'<span>'+esc(message)+'</span>';
  $('toastRegion').append(node);setTimeout(()=>node.remove(),4500);
}
function record(label,before=clone(project),previousTime,navigation=scenes.captureNavigation(),keysOnly=false){
  posePreview.clear();
  const keySnapshot=keysOnly&&projectController?.historySnapshot?.();
  history.push({project:keySnapshot||before,label,previousTime,clipId:state.animation,keysOnly:!!keySnapshot,navigation:clone(navigation)});if(history.length>35)history.shift();future.length=0;
  markChanged(keysOnly);
}
function markChanged(keysOnly=false){
  state.playback?.clear();
  state.dirty=true;state.revision++;projectController?.capture(keysOnly?{recordedAnimation:state.animation}:undefined);renderSaveStatus();
  clearTimeout(saveTimer);saveTimer=setTimeout(autoSave,700);refresh({keysOnly});
}
function workspaceEditable(){return writer.writable&&!workspaceBusy&&!recoveryIssue&&!projectController?.busy;}
function canEdit(){return workspaceEditable()&&!motion?.active;}
function saveCurrentPreset(asCopy=false){
  if(numericScrubber?.active){toast('请先松开数值拖拽，再保存。');return false;}
  const field=document.activeElement;
  const focused=inspectorFocus?.capture();
  if(field?.closest?.('#app')&&/INPUT|TEXTAREA|SELECT/.test(field.tagName)){
    if(field.checkValidity&&!field.checkValidity()){toast('请先修正当前输入，再保存预设。',true);return false;}
    // Commit change/blur edits before the controller snapshots the document.
    field.blur();
  }
  if(asCopy)return projectController.saveAs();
  const saving=projectController.save();
  return focused?saving.finally(()=>inspectorFocus.restore(focused)):saving;
}
async function downloadCurrentWorkspace(){
  if(projectController?.ready)return projectController.backup();
  const workspace=await prepareWorkspace(project,scenes.captureNavigation());
  await downloadRecoveryData({...workspace,label:'当前工作区备份',savedAt:new Date().toISOString()});
}
function renderSaveStatus(){
  const el=$('saveState'),source=scenes.status();
  if(projectController?.ready){
    const status=projectController.status();
    const title=status.projectName+' — '+appTitle;
    if(document.title!==title)document.title=title;
    el.textContent=!writer.writable?'另一窗口正在编辑':projectController.busy?'正在处理场景…':state.saveError?'保存失败':state.savePending?'正在保存恢复副本…':status.unsaved?'未保存场景':status.dirty?'有未保存修改':'已保存到项目';
    if(writer.writable&&!projectController.busy&&!state.saveError&&!state.savePending&&(status.unsaved||status.dirty)){
      const detail=document.createElement('span');detail.textContent=' · 恢复副本自动保存';el.append(detail);
    }
    el.title=el.textContent+' · '+(status.path||'Ctrl S 保存到项目资源')+(posePreview.has(poseContext())?' · 当前试摆尚未记录为关键帧':'');el.dataset.status=state.saveError?'error':status.dirty?'dirty':'ok';
    $('fileName').title=status.projectName+' / '+(status.path||status.name+' · 未保存');$('sceneContext').hidden=true;return;
  }
  const text=!writer.writable?'另一窗口正在编辑':recoveryIssue?'上次工程恢复失败':state.saveError?'保存失败 · 可下载备份':state.dirty||state.savePending?'正在保存草稿…':source.active?(source.dirty?'源草稿已保存 · 尚未应用':'与已应用版本一致'):state.hasSaved?'已保存到本机':'尚未保存';
  el.textContent=text+(posePreview.has(poseContext())?' · 试摆未记录':'');el.title=el.textContent;el.dataset.status=state.saveError||recoveryIssue?'error':'ok';
  scenes.renderContext();
}
function syncWorkspaceAccess(){
  $('app').inert=!workspaceReady||$('projectStartupScreen')?.dataset.active==='true'||!writer.writable||!!workspaceBusy||!!recoveryIssue||!!projectController?.busy||!!motion?.active;
  $('dialogRoot').inert=!writer.writable||!!workspaceBusy;
  $('documentBusy').hidden=workspaceReady&&!workspaceBusy;
  if($('documentBusy').firstElementChild)$('documentBusy').firstElementChild.textContent=workspaceBusy?'正在保存并打开预设…':'正在载入工程与图片…';
  const host=$('persistenceNotice');
  const kind=!writer.writable&&workspaceReady?'locked':recoveryIssue?'recovery':state.saveError?'save':null;
  host.hidden=!kind;if(!kind)return;
  const copy=kind==='locked'?['另一窗口正在编辑这个工作区','请先关闭正在编辑的窗口，再重新载入。此窗口暂不写入工程，避免两个窗口互相覆盖。']:kind==='recovery'?['上次工程没有成功恢复','原始保存记录仍然保留。可以下载恢复数据、从工程管理找回版本，或打开另一份工程。'+recoveryIssue]:['本机保存失败，修改仍在当前页面','请重试保存或立即下载工程备份。切换场景会在保存成功后继续。'+state.saveError];
  host.innerHTML='<h2>'+esc(copy[0])+'</h2><p>'+esc(copy[1])+'</p><div class="persistence-actions"><button class="btn primary" data-persist="retry">'+(kind==='save'?'重试保存':'重新载入')+'</button><button class="btn secondary" data-persist="download">'+(kind==='save'?'下载工作区备份':'下载恢复数据')+'</button>'+(kind==='recovery'?'<button class="btn secondary" data-persist="shelf">打开工程管理</button><button class="btn ghost" data-persist="open">打开工程文件</button><button class="btn ghost" data-persist="new">新建预设</button>':'')+'</div>';
  host.querySelector('[data-persist="retry"]').onclick=()=>kind==='save'?autoSave():location.reload();
  host.querySelector('[data-persist="download"]').onclick=async()=>{try{if(kind==='save')await downloadCurrentWorkspace();else await downloadStoredProject('current');}catch(e){toast(e.message,true);}};
  host.querySelector('[data-persist="shelf"]')?.addEventListener('click',openProjectShelf);
  host.querySelector('[data-persist="open"]')?.addEventListener('click',()=>$('projectInput').click());
  host.querySelector('[data-persist="new"]')?.addEventListener('click',()=>desk.hub());
}
function setWorkspaceBusy(operation){workspaceBusy=operation;syncWorkspaceAccess();}
function persistenceFailure(error){state.saveError=error.message||String(error);renderSaveStatus();syncWorkspaceAccess();}
function commit(label,fn,keysOnly=false){
  if(!canEdit()){toast('当前工作区正在保存或只读，请稍后再修改。',true);return false;}
  // Recorded transform inputs write only to this clip. Never alias the live
  // canvas to the snapshot used for an undo or a pending storage operation.
  const base=keysOnly&&projectController?.historySnapshot?.();
  const previous=base||project,next=base?{...project,animations:project.animations.map(a=>a.id===state.animation?copyScene(a):a)}:clone(project);
  try{
    fn(next);
    if(!base||!projectController.prepareRecording?.(next,state.animation)){
      const errors=validateProject(next);if(errors.length)throw new Error(errors[0]);
    }
    project=next;record(label,previous,undefined,undefined,keysOnly);return true;
  }
  catch(e){toast(e.message,true);return false;}
}
async function autoSave(){
  if(!canEdit())return false;
  // In-place drag edits are provisional until pointerup. A pending autosave
  // must not persist them before Esc or pointercancel can restore the document.
  if(numericTransaction||drag&&(['layer','scene','bind','weights'].includes(drag.kind)||drag.kind==='pose'&&drag.autoKey)){
    clearTimeout(saveTimer);saveTimer=setTimeout(autoSave,700);return false;
  }
  clearTimeout(saveTimer);const revision=state.revision,current=project,navigation=scenes.captureNavigation();
  pendingSaves++;state.savePending=true;renderSaveStatus();
  try{if(projectController?.ready)await projectController.persistDraft();else await saveProject(current,{navigation});if(current===project&&revision===state.revision){state.dirty=false;state.saveError=null;state.hasSaved=true;}return true;}
  catch(e){if(current===project){state.dirty=true;persistenceFailure(e);}return false;}
  finally{pendingSaves--;state.savePending=pendingSaves>0;renderSaveStatus();syncWorkspaceAccess();}
}
async function undo(redo=false){
  if(!canEdit())return;
  numericScrubber?.cancel('undo');
  if(posePreview.has(poseContext())){discardPosePreview();refresh();return;}
  const source=redo?future:history,target=redo?history:future,item=source.at(-1);if(!item)return;
  const follow=Number.isFinite(item.previousTime)&&item.clipId===state.animation;
  const snapshot=projectController?.historySnapshot?.();
  const counterpart={project:snapshot||project,label:item.label,clipId:item.clipId,keysOnly:!!snapshot&&item.keysOnly,previousTime:follow?state.time:undefined,navigation:clone(scenes.captureNavigation()),workspaceBoundary:item.workspaceBoundary};
  if(item.workspaceBoundary||(!projectController?.ready&&documentKey(project)!==documentKey(item.project))){
    const nextSource=source.slice(0,-1),nextTarget=[...target,counterpart];
    const operation={...beginProjectLoad(),nextNavigation:item.navigation||[],sceneHistory:{past:redo?nextTarget:nextSource,future:redo?nextSource:nextTarget}};
    try{await replaceProject(clone(item.project),(redo?'重做：':'撤销：')+item.label,operation);toast((redo?'重做：':'撤销：')+item.label);}catch(e){toast(e.message,true);}return;
  }
  let next;
  try{
    const restored=counterpart.keysOnly&&projectController?.restoreRecording?.(item.project,snapshot,item.clipId);
    next=restored||projectController?.normalizeScene(item.project)||item.project;
  }
  catch(error){toast('无法恢复此步骤 · '+error.message,true);return;}
  source.pop();target.push(counterpart);
  if(follow)state.time=item.previousTime;
  project=next;state.revision++;projectController?.capture({restoredScene:item.project});
  timeline.reset();state.playing=false;state.time=Math.min(state.time,animation().duration);state.dirty=true;
  const prior=counterpart.project,changedImages=key=>Object.entries(next[key]||{}).some(([id,item])=>item.src!==prior[key]?.[id]?.src);
  if(prior.asset?.src!==next.asset?.src||changedImages('textures')||changedImages('appearances'))loadImages().then(refresh);
  clearTimeout(saveTimer);saveTimer=setTimeout(autoSave,400);toast((redo?'重做：':'撤销：')+item.label);
  refresh({restoredKeys:counterpart.keysOnly&&item.clipId===state.animation});renderSaveStatus();
}
function editCommands(edits,label='AI 调整',previousTime){
  if(!canEdit()){toast('工作区正在保存或只读，候选修改尚未应用。',true);return false;}
  try{
    const before=project;let next=applyEdit(project,{type:'batch',edits});
    for(const id of new Set(edits.map(e=>e.animationId).filter(Boolean)))if(requiresContactBake(next,next.animations.find(a=>a.id===id),edits))next=rebakeContacts(next,id);
    const keysOnly=edits.length>0&&edits.every(e=>['set_key','delete_key'].includes(e.type)&&e.animationId===state.animation);
    project=next;record(label,before,previousTime,undefined,keysOnly);toast('已应用，可随时撤销');return true;
  }
  catch(e){toast(e.message,true);return false;}
}
const ai=createAIController({getProject:()=>project,getAnimationId:()=>animation().id,getSelectedBone:()=>state.selected,getTimelineSelection:()=>timeline.selection(),applyEdits:editCommands,toast,markDirty:()=>{},onOpenSettings:()=>openAiSettingsPanel()});
const workflow=createWorkflowController({getProject:()=>project,replaceProject,modal,closeModal:closeDialog,toast});
async function replaceProject(next,label='打开分层角色',operation=beginProjectLoad()){
  if(projectController&&!projectController.ready&&recoveryIssue&&!operation.projectSwitch&&!operation.sceneNavigation){
    const assertCurrent=()=>{
      if(operation.host&&!operation.host.isConnected)throw Error('已取消恢复项目。');
      if(operation.token!==projectLoadToken||!contextIsCurrent(operation))throw Error('恢复操作已过期，请重新选择文件。');
    };
    return projectController.recover(next,{assertCurrent});
  }
  if(projectController?.ready&&!operation.projectSwitch&&!operation.sceneNavigation){
    const assertCurrent=()=>{
      if(operation.host&&!operation.host.isConnected)throw Error('已取消打开预设。');
      if(operation.token!==projectLoadToken||!contextIsCurrent(operation))throw Error('当前文档已改变，较早的加载结果未应用。');
    };
    assertCurrent();
    return projectController.add(next,{open:true,assertCurrent});
  }
  if(!writer.writable)throw new Error('另一窗口正在编辑；请关闭该窗口后重新载入。');
  if(workspaceBusy)throw new Error('正在保存场景切换，请稍候。');
  const errors=validateProject(next);if(errors.length)throw new Error(errors[0]);
  const resources=await prepareImages(next);
  if(operation.host&&!operation.host.isConnected)throw new Error('已取消资产加载。');
  if(operation.token!==projectLoadToken||!contextIsCurrent(operation))throw new Error('工程已改变，较早的加载结果未应用。请重新打开需要的角色。');
  const before=clone(project),oldNavigation=scenes.captureNavigation();
  const nextNavigation=operation.nextNavigation??(documentKey(next)===documentKey(project)?oldNavigation:[]);
  const sourceContext=nextNavigation.at(-1);
  if(next.editorSceneResource&&(!sourceContext||sourceContext.resourceId!==next.editorSceneResource||sourceContext.libraryId!==next.sceneLibraryId||sourceContext.sourceId!==next.id))throw new Error('源预设缺少匹配的父场景返回路径，请从工程管理恢复完整工作区。');
  clearTimeout(saveTimer);setWorkspaceBusy(operation);
  try{
    if(recoveryIssue)await checkpointStoredCurrent();
    else await checkpointProject(before,{label:'切换前 · '+before.name,navigation:oldNavigation});
    await saveProject(next,{navigation:nextNavigation});
  }catch(error){persistenceFailure(error);setWorkspaceBusy(null);throw error;}
  try{
  project=next;project.parts??=[];project.references??=[];installImages(resources);imageLoadToken++;
  clearLayerSelection(state);
  recoveryIssue=null;state.saveError=null;state.hasSaved=true;
  if(!operation.sceneNavigation)scenes.restoreNavigation(nextNavigation);
  state.animation=next.animations.find(a=>a.id==='idle')?.id||next.animations[0].id;state.selected=next.selectedBone||next.bones.find(b=>b.id==='chest')?.id||next.bones[0].id;state.selectedLayer=next.selectedLayer||'torso';
  state.time=0;state.playing=false;state.stage='assets';state.right='properties';state.tree='bones';state.inspectLayer=false;state.tool='move';state.isolate=false;state.bones=false;
  state.previewLoop=null;state.activePart=null;state.cutRemainderId=null;$('layerSearch').value='';
  if(operation.sceneHistory){
    history.splice(0,history.length,...operation.sceneHistory.past);future.splice(0,future.length,...operation.sceneHistory.future);
    if(operation.applySceneBefore)record(label,operation.applySceneBefore,undefined,nextNavigation);else markChanged();
  }else{record(label,before,undefined,oldNavigation);if(operation.nextNavigation!==undefined&&!operation.sceneNavigation)history.at(-1).workspaceBoundary=true;}
  clearTimeout(saveTimer);state.dirty=false;renderSaveStatus();fit();
  }finally{setWorkspaceBusy(null);}
}
async function restoreWorkspace(workspace,label='恢复工程',operation=beginProjectLoad()){
  return replaceProject(workspace.project,label,{...operation,nextNavigation:workspace.navigation||[]});
}
const loadImage=imagePool((src,priority)=>new Promise((resolve,reject)=>{
  const im=new Image();im.fetchPriority=priority||'auto';im.decoding='async';
  im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('图片加载失败'));im.src=src;
}));
async function prepareImages(next,view){
  const start=globalThis.kuroBenchmark&&performance.now();
  const resources=await loadImage.prepare(next,view);
  if(globalThis.kuroBenchmark)performance.measure('kuro.images',{start});
  return resources;
}
function installImages(resources){
  selectionGlow.clear();motionPath.clear();onionSkin.clear();releaseFxSurfaces();
  image=resources.image;appearances=resources.appearances;textureImages=resources.textures;
  if(globalThis.kuroMemoryBenchmark)globalThis.kuroMemorySnapshot=()=>({
    ...loadImage.stats(),texturePages:Object.keys(textureImages).length,historyEntries:history.length+future.length
  });
}
async function loadImages(){
  const current=project,token=++imageLoadToken,resources=await prepareImages(current);
  if(current===project&&token===imageLoadToken){installImages(resources);return true;}return false;
}
function tabs(selector,key,value){
  document.querySelectorAll(selector).forEach(el=>{const on=el.dataset[key]===value;el.classList.toggle('active',on);el.setAttribute(el.hasAttribute('aria-pressed')?'aria-pressed':'aria-selected',String(on));});
}
function refresh({treeView,keysOnly=false,restoredKeys=false,deferDraw=false}={}){
  // A transform edit and its undo can reuse the current preview inspector.
  // Rebuild it on changes to the selected node, attachment or editing mode.
  const sameSelection=selectionViewKey===documentKey(project)+'|'+state.selected;
  const reusePreview=(keysOnly||restoredKeys)&&sameSelection&&isAnimationPreview()&&$('transformTime')&&
    state.right==='properties'&&state.selectedIds?.length===1&&!state.inspectLayer&&
    (!$('imageKeyLayer')||$('imageKeyLayer').value===state.selectedLayer)&&
    $('rightContent').querySelector('.node-transform-section')?.dataset.recording===String(state.autoKey);
  if(reusePreview||keysOnly&&sameSelection&&state.stage==='animate'&&state.autoKey){
    editorCore?.syncContext();timeline.prepare();preview.sync(project,animation(),state.time);
    $('undoBtn').disabled=!history.length;$('redoBtn').disabled=!future.length;
    if($('app').dataset.stage!==state.stage){$('app').dataset.stage=state.stage;tabs('#stageTabs [data-stage]','stage',state.stage);}
    imageDesk.tick();
    renderTimeline();updateTransport();renderPoseControls();draw();
    projectController?.render();renderVisibleTools();return;
  }
  const placements=instancePlacementParents(project);
  // A view saved with the earlier hierarchy can point at a compiled wrapper.
  if(placements.size){
    const visibleId=id=>placements.get(id)??id;
    state.selected=visibleId(state.selected);
    state.selectionAnchor=visibleId(state.selectionAnchor);
    if(state.selectedIds)state.selectedIds=state.selectedIds.map(visibleId);
  }
  editorCore?.syncContext();
  if(!project.animations.some(a=>a.id===state.animation))state.animation=project.animations[0].id;
  selectedNodeIds();
  if(isLayered()&&!project.layers.some(l=>l.id===state.selectedLayer&&l.bone===state.selected))state.selectedLayer=project.layers.find(l=>l.bone===state.selected&&!l.carrier)?.id||null;
  $('mcLaunch').hidden=!isLayered();
  $('insertEffectBtn').hidden=!isLayered();
  state.tree='bones';
  const hasBones=project.bones.some(b=>!b.kind||b.kind==='bone');
  $('topSeeds').hidden=!hasBones;$('topRig').hidden=!hasBones;
  $('sceneCheckBtn').hidden=false;
  $('trajectoryToggle').hidden=!project.bones.some(isSpatialNode);
  state.time=clamp(state.time,0,animation().duration);state.loop=state.previewLoop??animation().loop;timeline.prepare();$('app').dataset.stage=state.stage;
  state.transitionSession=toolSessionStore.getSession(projectController?.getActiveDocumentId()||documentKey(project),'transition');
  preview.sync(project,animation(),state.time);
  const selectionKey=documentKey(project)+'|'+state.selected;
  const selectionChanged=selectionViewKey!==selectionKey;
  const restoringTree=treeView!==undefined&&desk.restoreTreeView(treeView);
  if(selectionChanged&&!restoringTree)desk.reveal(state.selected);
  selectionViewKey=selectionKey;
  // During launcher startup the controller snapshots the restored tree and
  // grid before entering the workspace. Build the other panels just once,
  // after the project has opened and editing permissions are known.
  if(!workspaceReady){
    renderTree();
    if(restoringTree&&Number.isFinite(treeView.scrollTop))$('treeList').scrollTop=treeView.scrollTop;
    else if(selectionChanged)$('treeList').querySelector('.selected')?.scrollIntoView({block:'nearest'});
    return;
  }
  $('leftPanel').querySelector('h1').textContent='节点树';
  $('fileName').textContent=project.name;$('presetTypeBadge').hidden=true;$('undoBtn').disabled=!history.length;$('redoBtn').disabled=!future.length;
  tabs('#stageTabs [data-stage]','stage',state.stage);tabs('[data-tree]','tree',state.tree);tabs('[data-right]','right',state.right);
  tabs('[data-tool]','tool',state.tool);tabs('[data-timeline]','timeline',state.timeline);
  $('actionSelect').innerHTML=project.animations.map(a=>'<option value="'+esc(a.id)+'"'+(a.id===state.animation?' selected':'')+'>'+esc(a.name)+'</option>').join('');
  const treeStart=globalThis.kuroBenchmark&&performance.now();
  renderTree();renderAssets();
  if(globalThis.kuroBenchmark)performance.measure('kuro.tree',{start:treeStart});
  if($('projectDependenciesDrawer').open)resourceBrowser.render();
  renderRight();renderAiPanel();renderAiSettingsPanel();renderTimeline();renderPhases();updateTransport();updateStatus(project.bones.length-placements.size);renderSaveStatus();renderPoseControls();renderEditingContext();if(!deferDraw)draw();projectController?.render();
  if(!projectController?.busy)renderVisibleTools();
  if(restoringTree&&Number.isFinite(treeView.scrollTop))$('treeList').scrollTop=treeView.scrollTop;
  else if(selectionChanged)$('treeList').querySelector('.selected')?.scrollIntoView({block:'nearest'});
}
function renderTree(){
  const kindFilter=state.treeKindFilter||'all';
  $('layerSearch').placeholder={bone:'筛选骨骼',sprite:'筛选图片',fx:'筛选特效'}[kindFilter]||'筛选节点';
  desk.tree($('layerSearch').value.toLowerCase(),kindFilter);
}
function isAnimationPreview(){return ['animate','preview','states'].includes(state.stage);}
// Most drags end in a commit. Keep the controller's pre-drag snapshot for
// undo and only detach it for editing if the gesture actually rolls back.
function gestureSnapshot(){
  const snapshot=projectController?.historySnapshot?.();
  return {before:snapshot||clone(project),sharedBefore:!!snapshot};
}
function restoreGesture({before,sharedBefore}){project=sharedBefore?clone(before):before;}
function prepareTransformEdit(){
  state.playing=false;
  if(state.autoKey){state.stage='animate';return;}
  if(isAnimationPreview()){
    posePreview.clear();state.stage='assets';
    toast('已退出动画预览，正在修改基础变换。');
  }
  renderEditingContext();renderPoseControls();updateTransport();
}
function renderEditingContext(){
  const host=$('editingContext'),preview=isAnimationPreview(),recording=state.autoKey&&state.stage==='animate',binding=state.stage==='rig';
  host.hidden=!(binding||preview);host.dataset.mode=binding?'rig':recording?'record':'preview';
  const label=binding?'骨骼绑定':recording?'正在录制':'动画预览';
  host.innerHTML=host.hidden?'':'<span class="context-state">'+(recording?'<i class="record-dot"></i>':'')+label+'</span><button class="btn ghost small" id="exitAnimationPreview" title="'+label+' · 返回基础编辑">'+(binding?'完成绑定':recording?'结束录制':'退出预览')+'</button>';
  $('exitAnimationPreview')?.addEventListener('click',()=>{
    setWriteTarget('assets');
    if(recording)toast('已结束录制，当前编辑基础变换。');
  });
  const appearances=Object.entries(project.appearances||{});
  $('appearancePreviewWrap').hidden=appearances.length<2;
  $('appearancePreview').innerHTML=appearances.map(([id,a])=>'<option value="'+esc(id)+'"'+(id===project.appearance?' selected':'')+'>'+esc(a.name||id)+'</option>').join('');
  $('appearancePreview').title='预览外观 · '+($('appearancePreview').selectedOptions[0]?.text||'默认');
  for(const [tool,label,key]of [['move','移动','W'],['rotate','旋转','E'],['scale','缩放','R']]){
    const button=document.querySelector('[data-tool="'+tool+'"]'),enabled=isSpatialNode(bone())&&!binding&&!state.inspectLayer;
    if(button){button.disabled=!enabled;button.title=enabled?label+' · '+key:state.inspectLayer?'返回节点后可'+label:'请选择可编辑的二维节点';}
  }
  $('drawOrderBtn').disabled=!isLayered();
}
function setWriteTarget(target){
  if(!['assets','animate','rig'].includes(target))return;
  if(target==='rig'&&(bone()?.kind||'bone')!=='bone'){toast('请选择骨骼节点后调整绑定。');return;}
  numericScrubber?.cancel('context-change');discardPosePreview(false);state.stage=target;state.playing=false;state.inspectLayer=false;state.isolate=false;state.right='properties';state.tool=target==='rig'?'select':'move';state.cut=[];
  if(target!=='animate')state.autoKey=false;
  if(target==='rig')state.bones=true;
  refresh();
}
function addInspectorBack(label,callback){
  const button=document.createElement('button');button.className='inspector-back';button.innerHTML=icon('arrow-right',13)+esc(label);button.onclick=callback;$('rightContent').prepend(button);
}
function exitImageAttachment(){state.inspectLayer=false;state.isolate=false;selectNodes(selectedNodeIds(),{primary:state.selected,refresh:false});refresh();}
function openImageAttachment(id){
  const item=project.layers?.find(l=>l.id===id);if(!item)return;
  setStage('assets');selectLayers([id],{primary:id,refresh:false});state.inspectLayer=true;refresh();
}
function changeAppearance(id){
  if(!project.appearances?.[id]||id===project.appearance)return;
  const pending=posePreview.entries(poseContext());
  if(commit('切换预览外观',doc=>{doc.appearance=id;})){
    for(const [nodeId,value]of Object.entries(pending))posePreview.update(poseContext(),nodeId,value);
    if(Object.keys(pending).length){renderRight();renderPoseControls();renderSaveStatus();draw();}
  }
}
function sceneMoveError(id){
  try{assertCanTransformNodes(project,[id]);return '';}catch(error){return error.message;}
}
const nodeFields={nodeSceneX:'x',nodeSceneY:'y',nodeSceneRotation:'rotation',nodeSceneSx:'sx',nodeSceneSy:'sy',nodeSceneOpacity:'opacity'};
let copiedNumber=null,copiedGroup=null;
const propertyPairs=[
  ['位置','nodeSceneX','nodeSceneY'],['缩放','nodeSceneSx','nodeSceneSy'],
  ['图片偏移','imageKeyX','imageKeyY'],['图片尺寸','imageKeyWidth','imageKeyHeight'],
  ['重力','fx-param-gravityX','fx-param-gravityY'],['拖尾偏移','fx-param-offsetX','fx-param-offsetY']
];
function pairActions(input){
  const pair=propertyPairs.find(([,a,b])=>input.id===a||input.id===b);
  if(!pair)return [];
  const [name,...ids]=pair,inputs=ids.map($);
  if(inputs.some(item=>!item))return [];
  const context=captureContext(),values=inputs.map(el=>el.valueAsNumber);
  const specs=inputs.map(el=>numericBindings.get(el));
  const blocked=inputs.some(el=>el.matches(':disabled'))||specs.some(s=>!s)||!canEdit();
  const reason=blocked?'这组属性包含只读项':!copiedGroup?'请先复制同类属性':
    copiedGroup.name!==name?'只能粘贴同类属性，已复制'+copiedGroup.name:'';
  return [{label:'复制'+name,disabled:!values.every(Number.isFinite),action:()=>{copiedGroup={name,values};}},
    {label:'粘贴'+name,disabled:!!reason,reason,action:()=>{
      if(!contextIsCurrent(context)||!canEdit()||inputs.some(el=>!el.isConnected||el.matches(':disabled')))return;
      const [x,y]=copiedGroup.values;
      const transform=ids[0].startsWith('nodeScene');
      if(transform&&state.autoKey&&!requirePoseEdit([state.selected]))return;
      specs[0].prepare?.();
      commit('粘贴'+name,doc=>{
        // Write XY together so a rotated setup never sees a half-updated pair.
        if(transform)setNodeLocalTransform(doc,state.selected,name==='位置'?{x,y}:{sx:x/100,sy:y/100},
          {recording:state.autoKey,animationId:state.animation,time:state.time});
        else{specs[0].apply(doc,x);specs[1].apply(doc,y);}
      });
    }}];
}
function poseKeyState(input,id,field){
  const keys=animation().tracks[id]||[],has=k=>k.channels?k.channels.includes(field):Object.hasOwn(k,field);
  const now=keys.some(k=>Math.abs(k.time-state.time)<1e-5&&has(k));
  const status=now?'current':keys.some(has)?'animated':'base';
  if(input.dataset.keyState!==status){
    input.dataset.keyState=status;
    input.title=({current:'当前帧有键',animated:'属性已动画化',base:'无属性键'})[status]+' · 右键编辑属性';
  }
}
function bindPoseMenu(input,id,field,blocked){
  poseKeyState(input,id,field);
  input.closest('.field').oncontextmenu=event=>{
    if(event.target===input&&document.activeElement===input)return;
    event.preventDefault();event.stopPropagation();stopForDialog();
    const value=input.valueAsNumber,scale=['sx','sy','opacity'].includes(field)?100:1;
    const disabled=blocked||state.stage==='rig'||!canEdit()||hasAutomaticContact(id);
    const write=(n,key)=>{
      if(key&&!requirePoseEdit([id]))return;
      if(!key)prepareTransformEdit();
      commit(key?'记录单项属性':'修改基础值',p=>field==='opacity'?setOpacityKey(p,id,state.animation,state.time,n/100):setNodeLocalTransform(p,id,{[field]:n/scale},{recording:key,animationId:state.animation,time:state.time}),key);
    };
    openContextMenu({x:event.clientX,y:event.clientY,label:input.closest('.field').textContent,items:[
      {label:'复制数值',action:()=>{copiedNumber=value;}},
      {label:'粘贴数值',disabled:input.disabled||copiedNumber===null,action:()=>write(copiedNumber,state.autoKey)},
      ...pairActions(input),
      ...(bone().sceneInstance&&!state.autoKey?[{
        label:'还原实例覆盖',disabled:input.disabled||!instanceOverrides(project,id).some(o=>o.key===field),
        action:()=>{prepareTransformEdit();commit('还原实例覆盖',p=>resetInstanceOverride(p,id,field));}
      }]:[{
        label:state.autoKey?'重置当前键':'重置基础值',disabled:input.disabled,
        action:()=>write(state.autoKey?(field==='opacity'?100:getNodeLocalTransform(project,id)[field]*scale):scale===100?100:0,state.autoKey)
      }]),
      {separator:true},{label:'记录此属性',disabled,action:()=>write(value,true)},
      {label:'删除此属性的键',disabled:disabled||input.dataset.keyState!=='current',action:()=>commit('删除单项属性键',p=>removeFieldKey(p,id,state.animation,state.time,field),true)},
      {label:'查看属性曲线',action:()=>{workspace.showPanel('animation');timeline.reveal(id,null,field);tabs('[data-timeline]','timeline','curves');}}
    ]});
  };
}
let arcDebug=null,soloFx=null;
function renderSceneNodeProperties(){
  const area=$('rightContent'),b=bone(),kind=b.kind||'bone',preview=isAnimationPreview(),readonly=!!b.locked||!!b.instanceOwner;
  const linked=!!b.sceneInstance&&!b.instanceOwner;
  const caption=nodeClassName(b)+(b.instanceOwner?' · 引用只读':linked?' · 引用实例':'');
  const inherited=hiddenNodeIds(project).has(b.parent);
  const visibility=b.hidden?'显示节点及子节点':inherited?'父节点已隐藏':'隐藏节点及子节点';
  const eye=`<label class="node-eye ${inherited?'is-inherited':''}" title="${visibility}">
    <input id="nodeHidden" aria-label="隐藏节点" type="checkbox" ${b.hidden?'checked':''} ${b.instanceOwner?'disabled':''}>
    ${icon(b.hidden?'eye-off':'eye',15)}</label>`;
  const heading=`<div class="selected-heading" title="${esc(b.name)} · ID ${esc(b.id)}"><span class="selection-icon" data-kind="${linked?'instance':esc(kind)}">${icon(linked?'link':nodeIcons[kind],21)}</span><input aria-label="节点名称" id="logicalNodeName" class="input" value="${esc(b.name)}" ${readonly?'disabled':''}><span class="node-type-caption">${caption}</span>${eye}${b.locked&&!b.instanceOwner?'<span class="badge">已锁定</span>':''}</div>`;
  function showSource(){
    if(!isLayered()||!scenes.owner(b))return;
    const section=document.createElement('div');section.innerHTML=scenes.panelHTML(b);
    if(b.instanceOwner)area.querySelector('.selected-heading').closest('section').after(section);
    else area.append(section);
    scenes.bindPanel(section,b);
  }
  area.innerHTML=`<div class="scene-node-properties"><section class="panel-section">${heading}${inherited?'<span class="badge">父节点已隐藏</span>':''}</section></div>`;
  const body=area.firstElementChild;
  $('logicalNodeName').onchange=e=>{
    const value=e.target.value.trim();if(!value||value===b.name){e.target.value=b.name;return;}
    commit('重命名节点',doc=>{assertEditableNode(doc,b.id).name=value;});
  };
  $('nodeHidden').onchange=e=>commit('切换节点显隐',doc=>setNodeHidden(doc,b.id,e.target.checked));
  if(!isSpatialNode(b)){showSource();return;}
  const own=(project.layers||[]).filter(l=>l.bone===b.id&&!l.carrier);
  function attachmentRow(layer){
    const inherited=!!(b.instanceOwner||layer.instanceOwner),empty=project.textures?.[layer.texture]?.placeholder;
    const description=empty?'尚未指定贴图':layer.surface?'三角网格 · '+layer.surface.uv.length+' 顶点':layer.skin?'柔性蒙皮':'刚性图片';
    const preview=`<canvas width="44" height="52" data-layer-preview="${esc(layer.id)}"></canvas>`;
    const text=`<span><strong>${esc(layer.name)}</strong><small>${description}${inherited?'':empty?' · 点击设置':' · 点击编辑'}</small></span>`;
    if(inherited)return `<div class="node-image-card is-inherited">${preview}${text}</div>`;
    return `<button class="node-image-card" data-open-attachment="${esc(layer.id)}">${preview}${text}${icon('arrow-right',14)}</button>`;
  }
  const recording=state.autoKey&&state.stage!=='rig',options={recording,animationId:animation().id,time:state.time};
  const moveError=sceneMoveError(b.id),positionReadonly=readonly||!!moveError||!!(recording&&(b.hidden||inherited)),setup=getNodeLocalTransform(project,b.id,options);
  const positionHelp=b.instanceOwner?'':moveError;
  const axisField=(label,axis,id,value,unit='')=>field(`<span>${label} </span><b>${axis}</b>${unit?`<span> ${unit}</span>`:''}`,id,value,.1);
  const specialized=own.filter(l=>l.skin||l.surface||l.instanceOwner||b.instanceOwner||linked);
  const extra=specialized.length?'<div class="node-image-list">'+specialized.map(attachmentRow).join('')+'</div>':'';
  const binding=kind==='bone'&&!readonly?'<button class="btn secondary small full" id="editNodeBinding">编辑绑定</button>':'';
  if(kind==='bone'||kind==='anchor'||extra)body.insertAdjacentHTML('beforeend',`<section class="panel-section node-specific"><h3 class="section-title">${nodeClassName(b)}</h3>${extra}${binding}${kind==='anchor'?'<p class="help-text">游戏端可通过节点 ID 读取挂点位置。</p>':''}</section>`);
  if(isLayered()&&fx.isFx(b)){
    body.insertAdjacentHTML('beforeend',fx.panelHTML(b,animation(),b.hidden||inherited));fx.bindPanel(body,b,animation());
  }
  body.insertAdjacentHTML('beforeend',
    '<section class="panel-section node-transform-section" data-dcc-key="Node2D" data-recording="'+recording+'" data-preview="'+(preview&&!recording)+'"><h3 class="section-title">Node2D<span class="badge">'+(recording?'录制':preview?'预览':'基础值')+((preview||recording)?' <span id="transformTime">'+state.time.toFixed(2)+' s</span>':'')+'</span></h3><div class="property-grid setup-transform-grid">'+
      axisField('位置','X','nodeSceneX',setup.x)+axisField('位置','Y','nodeSceneY',setup.y)+field('旋转 °','nodeSceneRotation',setup.rotation,.1)+
      axisField('缩放','X','nodeSceneSx',setup.sx*100,'%')+axisField('缩放','Y','nodeSceneSy',setup.sy*100,'%')+field('动画透明度 %','nodeSceneOpacity',100,.1)+'</div>'+(positionHelp?'<p class="help-text">'+esc(positionHelp)+'</p>':'')+'</section>');
  $('editNodeBinding')?.addEventListener('click',()=>setStage('rig'));
  const arcLayer=own.find(layer=>layer.fxArc),geometry=own.find(layer=>layer.fxMesh);
  if(arcLayer)mountArc(body,arcLayer,b,{commit,canEdit,refresh,state,animation,debug:arcDebug,inspect:value=>{arcDebug=value;draw();}});
  else if(geometry)mountFxGeometry(body,geometry,b,{commit,toast,canEdit,state});
  else if(isLayered())imageDesk.mount(body,b,own,{hidden:b.hidden||inherited});
  if(arcLayer||geometry||fx.isFx(b)||own.some(l=>l.fxMaterial)||soloFx){
    const solo=document.createElement('button');
    solo.type='button';solo.dataset.fxSolo='';solo.className='node-eye';
    solo.title=soloFx?'退出独显 (Esc)':'独显当前节点';
    solo.setAttribute('aria-label',solo.title);solo.setAttribute('aria-pressed',String(!!soloFx));
    solo.innerHTML=icon('solo',16);
    solo.onclick=()=>{soloFx=soloFx?null:b.id;refresh();};
    body.querySelector('.selected-heading .node-eye').before(solo);
    if(arcLayer){
      const depth=document.createElement('label');depth.className='field';depth.innerHTML='<span>层级</span><input class="input" type="number" step="1" id="arc-depth">';
      const z=depth.lastElementChild;z.disabled=!!(readonly||arcLayer.locked);z.value=arcLayer.z;
      z.onchange=()=>{
        const value=z.valueAsNumber;
        if(!Number.isInteger(value)||Math.abs(value)>100000){z.value=arcLayer.z;return toast('层级应为 ±100000 内的整数。',true);}
        commit('调整弧面层级',doc=>{doc.layers.find(l=>l.id===arcLayer.id).z=value;});
      };
      body.querySelector('[data-dcc-key=fxArc] fieldset').append(depth);
    }
  }
  materialDesk.mount(body,b,own,readonly);
  const alpha=$('nodeSceneOpacity');alpha.disabled=positionReadonly||!recording;
  bindNumeric(alpha,{min:0,max:100,keysOnly:true,label:'记录动画透明度',prepare:prepareTransformEdit,apply:(p,v)=>setOpacityKey(p,b.id,state.animation,state.time,v/100)});
  for(const [id,key]of [['nodeSceneX','x'],['nodeSceneY','y'],['nodeSceneRotation','rotation'],['nodeSceneSx','sx'],['nodeSceneSy','sy']]){
    const input=$(id),scale=key==='sx'||key==='sy';input.disabled=positionReadonly;
    if(scale){const base=getNodeSetupTransform(project,b.id)[key];input.min=String(recording?Math.max(.1,base*.1):.1);input.max=String(recording?Math.min(10000,base*10000):10000);}
    bindNumeric(input,{label:recording?'记录节点变换':'调整节点变换',keysOnly:recording,prepare:prepareTransformEdit,pixelsPerStep:scale||key==='rotation'?.4:.1,
      scrubStart:()=>!recording&&isAnimationPreview()?getNodeLocalTransform(project,b.id)[key]*(scale?100:1):undefined,
      apply:(doc,value)=>setNodeLocalTransform(doc,b.id,{[key]:scale?value/100:value},{...options,animationId:state.animation,time:state.time})});
  }
  for(const [input,key]of Object.entries(nodeFields))bindPoseMenu($(input),b.id,key,positionReadonly||b.hidden||inherited);
  area.querySelectorAll('[data-open-attachment]').forEach(el=>el.onclick=()=>openImageAttachment(el.dataset.openAttachment));drawLayerThumbnails(area);
  if(b.parent&&b.preset?.appearances&&!scenes.owner(b)){
    const section=document.createElement('section');section.className='panel-section';
    section.innerHTML='<h3 class="section-title">子预设换皮 <span class="badge">'+esc(assetNames[b.preset.type])+'</span></h3><label class="field"><span>当前外观</span><select class="input" id="nodePresetAppearance"'+(readonly?' disabled':'')+'>'+Object.entries(b.preset.appearances).map(([id,value])=>'<option value="'+esc(id)+'"'+(b.preset.appearance===id?' selected':'')+'>'+esc(value.name||id)+'</option>').join('')+'</select></label><p class="help-text">只切换这个子预设的贴图，保留动作、蒙皮及其他实例的外观。</p>';
    area.append(section);$('nodePresetAppearance').onchange=e=>{const value=e.target.value,pending=posePreview.entries(poseContext());if(commit('切换子预设外观',doc=>{doc.bones.find(node=>node.id===b.id).preset.appearance=value;}))for(const [id,pose]of Object.entries(pending))posePreview.update(poseContext(),id,pose);if(Object.keys(pending).length){renderRight();renderPoseControls();}draw();};
  }
  showSource();
  updateTransformInputs();
}
function sceneSettingsDialog(){
  stopForDialog();modal('场景设置','<div class="readonly-pose"><div><small>画布宽</small><strong>'+project.canvas.width+' px</strong></div><div><small>画布高</small><strong>'+project.canvas.height+' px</strong></div><div><small>根节点类型</small><strong>'+esc(nodeClassName(presetRoot(project)))+'</strong></div></div><p class="help-text">场景能力由根节点及其子节点类型决定，不再需要单独选择用途分类。如需更改根节点类型，请在节点树右键选择「更改类型…」。</p>','<button class="btn primary" id="closeSceneSettings">完成</button>');
  $('closeSceneSettings').onclick=closeDialog;
}
function reuseMotionDialog(){
  const target=animation(),ctx=captureContext(),root=bone();
  if(!root)return toast('请先选择需要复用动作的分支。',true);
  const fields={rotation:'旋转',x:'位移 X',y:'位移 Y',sx:'缩放 X',sy:'缩放 Y',opacity:'透明度'};
  const options=project.animations.map(a=>`<option value="${esc(a.id)}">${esc(a.name)} · ${num(a.duration)} s</option>`).join('');
  bakeDialog('局部动作复用',`<p class="help-text">目标动作 · ${esc(target.name)}　分支 · ${esc(root.name)} 与子节点</p>
    <div class="property-grid"><label class="field"><span>来源动作</span><select class="input" id="reuseSource">${options}</select></label>
    ${field('目标起点 s','reuseAt',state.time,.001)}${field('来源起点 s','reuseStart',0,.001)}${field('来源终点 s','reuseEnd',0,.001)}</div>
    <div class="chain-actions" id="reuseFields">${Object.entries(fields).map(([k,v])=>`<label><input type="checkbox" value="${k}" ${k==='rotation'?'checked':''}>${v}</label>`).join('')}</div>
    <p><label><input type="checkbox" id="reuseOverwrite"> 允许在新动作内替换所选区间的同通道键</label></p>`,a=>{
    if(!contextIsCurrent(ctx)||animation()!==target)throw Error('目标动作已改变，请重新打开工具。');
    const source=project.animations.find(item=>item.id===$('reuseSource').value);
    const channels=[...$('reuseFields').querySelectorAll(':checked')].map(input=>input.value);
    return reuseBranchMotion(project,a,source,{rootId:root.id,channels,at:$('reuseAt').valueAsNumber,
      start:$('reuseStart').valueAsNumber,end:$('reuseEnd').valueAsNumber,overwrite:$('reuseOverwrite').checked}).clip;
  });
  const source=$('reuseSource');
  source.value=(project.animations.find(a=>a!==target)||target).id;
  $('reuseAt').value=state.time;
  source.onchange=()=>{
    $('reuseStart').value=0;
    $('reuseEnd').value=Math.min(project.animations.find(a=>a.id===source.value).duration,Math.max(0,target.duration-$('reuseAt').valueAsNumber));
  };
  source.onchange();
}
function bakeDialog(title,body,make){
  stopForDialog();const a=animation();
  modal(title,`<label class="field"><span>新动作名称</span><input class="input" id="bakeName" value="${esc(a.name+' · '+title)}" maxlength="60"></label>${body}<p class="help-text" id="bakeHelp">生成独立动作，保留原动作及其事件。</p>`,
    '<button class="btn primary" id="bakeConfirm">生成新动作</button>');
  $('bakeConfirm').onclick=()=>{
    let result,id;try{result=make(a);}catch(e){$('bakeHelp').textContent=e.message;return;}
    if(commit(title,p=>{id=addBakedClip(p,a,result,$('bakeName').value);})){closeDialog();state.animation=id;timeline.reset();seek(0);refresh();}
  };
}
function composeDialog(){
  const options=project.animations.filter(a=>a.id!==state.animation);
  if(!options.length)return toast('合成需要至少两个动作。',true);
  bakeDialog('动作合成',`<div class="property-grid"><label class="field"><span>叠加动作</span><select class="input" id="mixSource">${options.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label>
    <label class="field"><span>方式</span><select class="input" id="mixMode"><option value="blend">按权重混合</option><option value="add">相对首帧叠加</option></select></label>
    <label class="field"><span>范围</span><select class="input" id="mixScope"><option value="branch">${esc(bone().name)} 分支</option><option value="all">全身</option></select></label>
    <label class="field"><span>通道</span><select class="input" id="mixFields"><option value="rotation">旋转</option><option value="x,y">位置</option><option value="sx,sy">缩放</option><option value="opacity">透明度</option><option value="">全部姿势通道</option></select></label>
    ${field('权重 %','mixWeight',75)}${field('起点 s','mixStart',0,.01)}${field('速度','mixSpeed',1,.05)}${field('淡入淡出 s','mixFade',.1,.01)}</div><p class="help-text">采样姿势通道，图片、网格、特效和事件沿用基础动作。</p>`,
    a=>composeClip(project,a,options.find(o=>o.id===$('mixSource').value),{root:$('mixScope').value==='branch'?bone().id:null,channels:$('mixFields').value?$('mixFields').value.split(','):null,weight:$('mixWeight').valueAsNumber/100,offset:$('mixStart').valueAsNumber,speed:$('mixSpeed').valueAsNumber,fade:$('mixFade').valueAsNumber,additive:$('mixMode').value==='add'}));
}
function springDialog(){
  const id=bone().id;
  bakeDialog('弹性跟随',`<p class="help-text">${esc(bone().name)} · 选中末梢骨骼，按轴心加速度和朝向计算惯性。每秒采样 60 次。</p><div class="property-grid">${field('频率 Hz · 0.2–12','springFreq',3,.1)}${field('阻尼比 · 0.05–2','springDamp',.55,.05)}${field('最大偏角 °','springLimit',35)}${field('权重 %','springMix',100)}</div>`,a=>springClip(project,a,id,{frequency:$('springFreq').valueAsNumber,damping:$('springDamp').valueAsNumber,limit:$('springLimit').valueAsNumber,mix:$('springMix').valueAsNumber/100}));
}
function materialDialog(){
  const l=layer(),a=animation(),t=state.time;
  if(!l||l.locked||l.instanceOwner||bone().locked||l.carrier)return toast('请先选择可编辑的图片。',true);
  stopForDialog();const v=materialAt(l,a,t),key=a.materials?.[l.id]?.find(k=>Math.abs(k.time-t)<1e-8);
  modal(`图片材质 · ${l.name} · ${t.toFixed(3)} s`,
    `<canvas id="materialView" width="360" height="210" style="display:block;max-width:100%;margin:auto"></canvas>
     <div class="property-grid">${['红 %','绿 %','蓝 %','灰度 %','闪白 %','溶解 %'].map((label,i)=>field(label,'mat'+i,v[i]*100,.1)).join('')}</div>
     <label><input id="matStep" type="checkbox" ${key?.step?'checked':''}>保持到下一键</label>`,
    `<button id="matClear" class="btn secondary">清除基础材质</button><button id="matBase" class="btn secondary">设为基础</button><button id="matDelete" class="btn secondary" ${key?'':'disabled'}>删除当前键</button><button id="matKey" class="btn primary">记录材质</button>`);
  const values=()=>v.map((_,i)=>$('mat'+i).valueAsNumber/100);
  const view=$('materialView'),g=view.getContext('2d');
  function previewMaterial(){
    const scale=Math.min(350/l.width,200/l.height),w=l.width*scale,h=l.height*scale;
    const item={...l,surface:undefined,skin:undefined,rotation:0,visible:true,x:(360-w)/2,y:(210-h)/2,width:w,height:h,material:values(),appearanceIds:undefined};
    g.clearRect(0,0,360,210);renderCharacter(g,{...project,layers:[item],bones:[{id:l.bone,kind:'group',x:0,y:0}]},{},null,{textureImages});
  }
  for(let i=0;i<6;i++)$('mat'+i).oninput=previewMaterial;previewMaterial();
  function write(base,clear){
    const ok=commit('编辑图片材质',p=>{
      if(base){const target=assertEditableLayer(p,l.id);if(clear)delete target.material;else target.material=values();return;}
      const clip=p.animations.find(c=>c.id===a.id),group=clip.materials??={},keys=(group[l.id]||[]).filter(k=>k!==null&&Math.abs(k.time-t)>=1e-8);
      if(!clear)keys.push({time:t,values:values(),step:$('matStep').checked});
      if(keys.length)group[l.id]=keys.sort((a,b)=>a.time-b.time);else delete group[l.id];
      if(!Object.keys(group).length)delete clip.materials;
    },!base);
    if(ok){closeDialog();if(!base)seek(t);}
  }
  $('matBase').onclick=()=>write(true,false);$('matClear').onclick=()=>write(true,true);$('matDelete').onclick=()=>write(false,true);$('matKey').onclick=()=>write(false,false);
}
function wardrobeDialog(){
  stopForDialog();const clip=animation(),t=state.time,current=costumeAt(clip,t),entries=structuredClone(current?.layers||{});
  const rows=project.layers.filter(l=>!l.carrier&&!l.instanceOwner).sort((a,b)=>(entries[b.id]?.z??b.z)-(entries[a.id]?.z??a.z));
  modal(`外观与遮挡键 · ${clip.name} · ${t.toFixed(3)} s`,
    `<label class="field"><span>外观</span><select id="costume" class="input"><option value="">沿用场景或动作</option>${Object.entries(project.appearances||{}).map(([id,a])=>`<option value="${esc(id)}">${esc(a.name||id)}</option>`).join('')}</select></label>
    <p class="help-text">选择本帧起的外观和附件。Z 越大越靠前，留空沿用原顺序。显示同一插槽的新附件会隐藏其他附件。</p>
    <div class="scene-order-list">${rows.map((l,i)=>`<div class="mesh-bar"><canvas width="36" height="34" data-layer-preview="${esc(l.id)}"></canvas><span style="flex:1">${esc(l.name)}</span>
    <select id="expose${i}" class="input" aria-label="${esc(l.name)}显示"><option value="">沿用</option><option value="yes">显示</option><option value="no">隐藏</option></select>
    <label>Z <input class="input" id="depth${i}" type="number" step="1" placeholder="${l.z}"></label></div>`).join('')}</div>`,
    `<button class="btn secondary" id="dropCostume" ${Math.abs((current?.time??-1)-t)>1e-8?'disabled':''}>删除当前键</button><button class="btn primary" id="keyCostume">记录外观与遮挡</button>`);
  $('costume').value=current?.appearance||'';drawLayerThumbnails($('dialogRoot'));
  rows.forEach((l,i)=>{
    const input=$('expose'+i),z=$('depth'+i),v=entries[l.id]||{};
    input.value=v.show===undefined?'':v.show?'yes':'no';z.value=v.z??'';
    input.disabled=z.disabled=!!(l.locked||project.bones.find(b=>b.id===l.bone)?.locked);
    input.onchange=()=>{if(l.surface&&input.value==='yes')rows.forEach((s,j)=>{if(j!==i&&s.surface&&s.bone===l.bone&&!$('expose'+j).disabled)$('expose'+j).value='no';});};
  });
  function save(remove){
    const layers={};rows.forEach((l,i)=>{
      const visible=$('expose'+i).value,z=$('depth'+i);
      if(visible||z.value!=='')layers[l.id]={...(visible?{show:visible==='yes'}:{}),...(z.value!==''?{z:z.valueAsNumber}:{})};
    });
    if(commit('编辑外观与遮挡键',p=>recordCostume(p.animations.find(a=>a.id===clip.id),t,remove?null:{appearance:$('costume').value,layers}),true)){closeDialog();seek(t);}
  }
  $('dropCostume').onclick=()=>save(true);$('keyCostume').onclick=()=>save(false);
}
function drawOrderDialog(){
  if(!isLayered())return;stopForDialog();
  const paint=()=>{
    const rows=[...project.layers].reverse().sort((a,b)=>b.z-a.z).filter(l=>!l.carrier);
    modal('绘制顺序','<p class="help-text">上方图片绘制在前面。节点树负责父子关系，这里调整图片之间的遮挡。</p><div class="scene-order-list">'+rows.map(l=>'<div class="scene-order-item"><canvas width="44" height="52" data-layer-preview="'+esc(l.id)+'"></canvas><span>'+esc(l.name)+'<small>'+esc(project.bones.find(b=>b.id===l.bone)?.name||'')+'</small></span><div class="scene-order-actions"><button class="icon-btn" data-order-layer="'+esc(l.id)+'" data-direction="forward" title="前移一层" aria-label="前移 '+esc(l.name)+'"'+(l.locked||l.instanceOwner?' disabled':'')+'>↑</button><button class="icon-btn" data-order-layer="'+esc(l.id)+'" data-direction="backward" title="后移一层" aria-label="后移 '+esc(l.name)+'"'+(l.locked||l.instanceOwner?' disabled':'')+'>↓</button><button class="icon-btn" data-inspect-order="'+esc(l.id)+'" title="编辑图片" aria-label="编辑 '+esc(l.name)+'">'+icon('settings',14)+'</button></div></div>').join('')+'</div>');
    drawLayerThumbnails($('dialogRoot'));
    $('dialogRoot').querySelectorAll('[data-order-layer]').forEach(el=>el.onclick=()=>{if(commit('调整图片遮挡',doc=>reorderLayers(doc,[el.dataset.orderLayer],{direction:el.dataset.direction})))paint();});
    $('dialogRoot').querySelectorAll('[data-inspect-order]').forEach(el=>el.onclick=()=>{closeDialog();openImageAttachment(el.dataset.inspectOrder);});
  };paint();
}
function renderAssets(){
  const refs=project.references||[];
  const hasRef=Boolean(project.asset?.src||refs.length);
  if($('referenceDrawer'))$('referenceDrawer').hidden=!hasRef;
  const label='设计参考';
  $('assetList').innerHTML=(project.asset?.src?'<button class="asset-card active" data-base-asset title="'+label+'"><span class="asset-thumb"><img src="'+esc(project.asset.src)+'" alt="'+label+'"></span><span>'+label+'</span><span class="asset-kind">'+project.canvas.width+' × '+project.canvas.height+'</span></button>':'')+
    refs.slice(0,3).map((r,i)=>'<button class="asset-card" data-reference="'+i+'"><span class="asset-thumb"><img src="'+esc(r.src)+'" alt="'+esc(r.name)+'"></span><span>'+esc(r.name)+'</span><span class="asset-kind">参考图</span></button>').join('');
}
let aiPanelSignature='',aiSettingsRendered=false;
function renderAiPanel(){
  const host=$('aiPanelBody');if(!host)return;
  const sig=JSON.stringify([documentKey(project),project.bones.length,project.animations.length,state.selected,state.animation]);
  if(sig===aiPanelSignature&&host.contains(document.activeElement))return;
  aiPanelSignature=sig;
  host.innerHTML='<section class="pipeline-card"><div class="pipeline-card-title">'+icon('layers',19)+'<strong>从原画开始制作</strong><span class="badge">'+(isLayered()?project.layers.filter(l=>l.visible!==false).length+' 可见图层':'创作流程')+'</span></div><p>保留原画像素拆层，或选择图像模型重绘；每一步都能手工调整。</p><button class="btn primary full" id="pipelineCardBtn">'+icon('sparkles',16)+'原画拆层与图像工作流</button></section><div id="motionAiHost">'+ai.renderHTML({includeInlineSettings:false})+'</div>';
  ai.bind($('motionAiHost'));
  const cardBtn=host.querySelector('#pipelineCardBtn');if(cardBtn)cardBtn.onclick=creationDialog;
}
function renderAiSettingsPanel(){
  const host=$('aiSettingsBody');if(!host||aiSettingsRendered&&host.contains(document.activeElement))return;
  if(aiSettingsRendered&&host.firstElementChild)return;
  aiSettingsRendered=true;
  host.innerHTML='<section class="panel-section"><h3 class="section-title">动作模型 · 修改关键帧与特效</h3>'+ai.settingsHTML()+'</section><section class="panel-section"><details class="workflow-connection" open><summary>图像模型 · 拆层、补绘与外观</summary>'+workflow.settingsHTML()+'</details></section>';
  ai.bindSettings(host);workflow.bindSettings(host);
}
function field(label,id,value,step=1){
  return '<label class="field"><span>'+label+'</span><input class="input" id="'+id+'" type="number" step="'+step+'" value="'+num(value)+'"></label>';
}
// The menu writes through the same binding as a keyboard edit. In particular,
// an image field may represent an attachment or a key at the playhead.
function bindValueMenu(input,spec,write){
  const field=input.closest('label.field');
  if(!field)return;
  field.oncontextmenu=event=>{
    if(event.target===input&&document.activeElement===input)return;
    event.preventDefault();event.stopPropagation();stopForDialog();
    const value=input.valueAsNumber,context=captureContext();
    const keyed=!!input.dataset.fxRecord||input.id.startsWith('imageKey')&&state.autoKey;
    const writable=!input.matches(':disabled')&&canEdit();
    const apply=n=>{
      if(!input.isConnected||!contextIsCurrent(context)||input.matches(':disabled')||!canEdit())return;
      write(n);
    };
    const items=[{label:'复制数值',disabled:!Number.isFinite(value),action:()=>{copiedNumber=value;}}];
    if(writable){
      items.push({label:'粘贴数值',disabled:copiedNumber===null,action:()=>apply(copiedNumber)});
      items.push(...pairActions(input));
      if(spec.defaultValue)items.push({label:keyed?'重置当前键':'重置基础值',action:()=>apply(spec.defaultValue())});
      if(keyed)items.push({label:input.dataset.fxRecord?'记录此属性':'记录当前图片帧',action:()=>apply(value)});
    }
    openContextMenu({x:event.clientX,y:event.clientY,label:field.querySelector('span').textContent,items});
  };
}
function bindNumeric(input,spec){
  if(!input)return;
  numericBindings.set(input,spec);
  const label=input.closest('label.field')?.querySelector(':scope > span');
  if(label&&!input.matches(':disabled')){label.classList.add('numeric-label');label.title='拖动调整 · Shift 精调 · Esc 取消 · 单击输入';}
  for(const key of ['min','max','step'])if(spec[key]!==undefined)input[key]=String(spec[key]);
  input.onfocus=()=>{if(state.playing){state.playing=false;updateTransport();}};
  const write=value=>{
    if(!Number.isFinite(value)||input.min!==''&&value<Number(input.min)||input.max!==''&&value>Number(input.max)){toast('数值超出允许范围。',true);renderRight();return;}
    if(!canEdit())return;
    spec.prepare?.();
    if(!commit(spec.label||'修改属性',doc=>{spec.apply(doc,value);},spec.keysOnly))refresh();
  };
  input.onchange=()=>write(input.valueAsNumber);
  if(/^imageKey(X|Y|Width|Height)$|^fx-param-/.test(input.id))bindValueMenu(input,spec,write);
}
function installNumericScrubbing(root){
  numericScrubber=createNumericScrubber({root,
    resolve:target=>{
      const found=resolveNumericField(target,root);if(!found)return false;
      const input=found.input,spec=numericBindings.get(input);
      const fine=input.step==='any'&&(/(time|duration|speed|scale|offset|start|end|rate|length|delay)/i.test(input.id)||input.max!==''&&Number(input.max)<=10);
      const step=spec?.dragStep??(fine ? .01 : undefined);
      return {...found,pixelsPerStep:spec?.pixelsPerStep??(fine?1:4),...(step!==undefined?{step}:{})};
    },
    begin:({input})=>{
      if(drag)return false;
      const spec=numericBindings.get(input);
      if(spec&&!canEdit())return false;
      if(state.playing){state.playing=false;updateTransport();}
      return {spec,overrideStartValue:spec?.scrubStart?.(),...(spec?gestureSnapshot():{}),projectRef:project,revision:state.revision,selected:state.selected,layer:state.selectedLayer,clip:state.animation,time:state.time,stage:state.stage,beforeStage:state.stage,started:false};
    },
    isCurrent:({context:c})=>c.projectRef===project&&c.revision===state.revision&&c.selected===state.selected&&c.layer===state.selectedLayer&&c.clip===state.animation&&c.time===state.time&&c.stage===state.stage,
    preview:({context:c,value})=>{
      if(!c.spec)return true;
      if(!canEdit())return false;
      if(!c.started){c.spec.prepare?.();state.playing=false;c.stage=state.stage;c.started=true;numericTransaction=c;}
      c.spec.apply(project,value);c.spec.preview?.();draw();updateTransport();return true;
    },
    commit:({context:c,input})=>{
      // Modal forms and tool panels keep ownership of validation and history.
      // The scrubber has changed only the field until this single release.
      if(!c.spec){
        input.dispatchEvent(new Event('input',{bubbles:true}));
        if(input.isConnected)input.dispatchEvent(new Event('change',{bubbles:true}));
        return true;
      }
      try{
        if(state.autoKey&&state.stage==='animate'&&animation().contactConstraints?.length)project=rebakeContacts(project,animation().id);
        const errors=validateProject(project);if(errors.length)throw Error(errors[0]);
        numericTransaction=null;record(c.spec.label||'调整数值',c.before,undefined,undefined,c.spec.keysOnly);return true;
      }catch(error){restoreGesture(c);numericTransaction=null;refresh();toast(error.message,true);return false;}
    },
    cancel:({context:c,current})=>{
      if(c.started&&c.projectRef===project&&c.revision===state.revision){
        restoreGesture(c);
        if(current){
          state.stage=c.beforeStage;
          if(c.stage!==c.beforeStage&&isAnimationPreview())toast('已取消调整，恢复动画预览。');
        }
        numericTransaction=null;refresh();
      }
      else if(numericTransaction===c)numericTransaction=null;
    },
    onError:error=>toast(error.message,true)
  });
}
function renderRight(){
  inspectorRenderedWhileProjectBusy=!!projectController?.busy;
  // The workspace is inert while installing a document. Its unlock handler
  // mounts the editable inspector exactly once, including rollback.
  if(inspectorRenderedWhileProjectBusy&&$('app').inert)return;
  const start=globalThis.kuroBenchmark&&performance.now();
  const render=()=>{renderRightContents();layoutInspectorProperties($('rightContent'));inspectorPresentation.refresh();};
  const result=inspectorFocus?inspectorFocus.preserve(render):render();
  if(globalThis.kuroBenchmark)performance.measure('kuro.inspector',{start});
  return result;
}
function renderRightContents(){
  const area=$('rightContent');
  if(state.right==='ai'){state.right='properties';workspace.focusPanel('ai');renderAiPanel();}
  if(state.right==='appearance'){renderStates();addInspectorBack('返回节点属性',()=>{state.right='properties';refresh();});return;}
  if(!state.selected){area.innerHTML='<div class="empty-state"><h2>选择需要编辑的对象</h2><p>在画布或层级中选择。Ctrl 加选，Shift 连选；拖动画布空白可框选。</p></div>';return;}
  if(!isSpatialNode(bone())&&selectedNodeIds().length===1){renderSceneNodeProperties();return;}
  if(selectedNodeIds().length>1||state.stage==='assets'&&state.inspectLayer&&selectedLayerIds().length>1){renderMultiSelection();return;}
  if(isLayered()&&state.inspectLayer&&!layer()?.instanceOwner&&state.stage==='assets'){renderLayerProperties();addInspectorBack('返回节点 · '+bone().name,exitImageAttachment);return;}
  if(state.stage!=='rig'||(bone().kind||'bone')!=='bone'||bone().instanceOwner){renderSceneNodeProperties();return;}
  const b=bone();
  area.innerHTML='<section class="panel-section"><div class="selected-heading" title="内部节点 ID：'+esc(b.id)+'"><span class="selection-icon">'+icon('bone',21)+'</span><div><h2>'+esc(b.name)+'</h2><span class="muted tiny">Bone2D</span></div></div></section><section class="panel-section"><h3 class="section-title">绑定位置</h3><p class="help-text">调整骨骼轴心与末端，所有动作共用。</p><div class="property-grid">'+field('起点 X','bindX',b.x)+field('起点 Y','bindY',b.y)+field('末端 X','tipX',b.tipX)+field('末端 Y','tipY',b.tipY)+'</div><label class="field"><span>父节点</span><select class="input" id="boneParent"></select></label><button class="btn secondary full" id="bindingSkin">编辑网格与蒙皮</button><button class="btn ghost full" id="bindingContacts">编辑脚底接触</button></section>';
  const blocked=subtree(project,b.id);
  $('boneParent').innerHTML=listRigParentNodes(project,{excludeIds:blocked,ownerId:b.parent}).map(n=>'<option value="'+esc(n.id)+'"'+(n.id===b.parent?' selected':'')+'>'+esc(n.name)+'</option>').join('');
  $('boneParent').disabled=!!b.locked||!!b.instanceOwner||!b.parent;
  $('boneParent').onchange=e=>commit('调整骨骼层级',doc=>{assertEditableNode(doc,b.id).parent=e.target.value;});
  for(const [id,key]of [['bindX','x'],['bindY','y'],['tipX','tipX'],['tipY','tipY']]){
    $(id).disabled=!!b.locked||!!b.instanceOwner;
    bindNumeric($(id),{label:'调整绑定',pixelsPerStep:1,apply:(doc,value)=>{const n=assertEditableNode(doc,b.id);if(n.locked)throw Error('该节点已锁定');n[key]=value;}});
  }
  $('bindingSkin').onclick=()=>startSkin(project.layers.find(l=>l.bone===b.id&&!l.carrier&&!l.locked)?.id);
  $('bindingContacts').onclick=openContacts;
}
function renderStates(){renderLayeredStates();}
function drawLayerThumbnails(container){
  if(!isLayered())return;
  container.querySelectorAll('[data-layer-preview]').forEach(c=>{
    const l=project.layers.find(l=>l.id===c.dataset.layerPreview);if(!l)return;
    const im=textureImages[getLayerTextureId(project,l,c.dataset.appearance||project.appearance)];if(!im)return;
    const g=c.getContext('2d'),r=l.rect,scale=Math.min((c.width-8)/r.width,(c.height-8)/r.height);
    g.clearRect(0,0,c.width,c.height);g.drawImage(im,r.x,r.y,r.width,r.height,(c.width-r.width*scale)/2,(c.height-r.height*scale)/2,r.width*scale,r.height*scale);
  });
}
function changeLayer(label,fn){
  const id=state.selectedLayer;commit(label,p=>{const l=assertEditableLayer(p,id);if(!l)throw new Error('请先选择图层');if(l.locked)throw new Error('图层已锁定');fn(l,p);});
}
function renderLayerProperties(){
  const l=layer();if(!l){$('rightContent').innerHTML='<div class="empty-state">请选择一个图层</div>';return;}
  const appearance=getLayerAppearance(project,l),linked=l.appearanceLinked!==false,override=l.textureOverrides?.[appearance.id]||'';
  const validLayerBones=listSkinInfluenceNodes(project,l);
  $('rightContent').innerHTML='<section class="panel-section"><div class="selected-heading" title="内部图层 ID：'+esc(l.id)+'"><span class="selection-icon">'+icon('layers',21)+'</span><div><h2>'+esc(l.name)+'</h2><span class="muted tiny">Sprite2D 贴图附件</span></div><span class="badge">'+(l.locked?'已锁定':'独立图层')+'</span></div><div class="layer-preview-large"><canvas width="250" height="190" data-layer-preview="'+esc(l.id)+'" aria-label="当前图层贴图"></canvas></div><div class="row layer-shortcuts"><button id="isolateLayerBtn" aria-pressed="'+!!state.isolate+'" title="临时单独查看，Esc 退出，不保存到工程" class="btn secondary small">'+icon(state.isolate?'layers':'eye',14)+(state.isolate?'显示全部':'单独查看')+'</button><button id="replaceLayerBtn" class="btn secondary small">'+icon('upload',14)+'替换贴图</button></div></section>'+
    '<section class="panel-section"><div class="mc-layer-actions"><button class="btn primary" id="layerStudio">'+icon('scissors',15)+'精细拆层</button><button class="btn secondary" id="layerRepair">关节补绘</button><button class="btn secondary" id="layerRig">快速绑定</button><button class="btn secondary" id="layerSkin">'+icon('mesh',15)+'柔性蒙皮'+(l.skin?' · '+l.skin.weights.length+' 顶点':'')+'</button></div><button id="cutSelectedLayerBtn" class="btn ghost full">'+icon('scissors',15)+'圈选拆出部件</button>'+(project.layers.some(x=>x.id===state.cutRemainderId&&x.visible!==false)?'<button id="continueSourceCutBtn" class="btn secondary full" style="margin-top:8px">继续拆剩余部分</button>':'')+'<p class="help-text">保留选区和余片的原像素与位置。隐藏区域需要另外补绘。</p><h3 class="section-title">绑定与遮挡</h3><label class="field"><span>图层名称</span><input id="layerName" class="input" value="'+esc(l.name)+'"></label><label class="field"><span>绑定骨骼</span><select id="layerBone" class="input">'+validLayerBones.map(b=>'<option value="'+b.id+'"'+(l.bone===b.id?' selected':'')+'>'+esc(b.name)+'</option>').join('')+'</select></label><div class="layer-order-actions"><button id="forwardLayerBtn" class="btn secondary small">前移一层</button><button id="backwardLayerBtn" class="btn secondary small">后移一层</button><button id="raiseLayerBtn" class="btn secondary small">置于最前</button><button id="lowerLayerBtn" class="btn secondary small">置于最后</button></div><p class="help-text">场景树右上角的“绘制顺序”可查看所有图片的遮挡关系。</p></section>'+
    '<section class="panel-section"><h3 class="section-title">贴图位置 · 绑定姿势</h3><div class="property-grid">'+field('X','layerX',l.x)+field('Y','layerY',l.y)+field('宽度','layerWidth',l.width)+field('高度','layerHeight',l.height)+field('角度 °','layerRotation',l.rotation||0,.5)+field('不透明度 %','layerOpacity',(l.opacity??1)*100)+'</div><p class="help-text">可直接拖动当前图片。这里修改静态贴图位置，会影响该部件的所有动作。</p></section>'+
    '<section class="panel-section"><h3 class="section-title">当前状态的部件外观</h3><label class="field"><span>'+esc(appearance.catalog[appearance.id]?.name||appearance.id)+'</span><select id="layerAppearanceOverride" class="input"><option value="">'+(linked?'跟随整体外观':'使用独立贴图')+'</option>'+Object.entries(project.textures||{}).filter(([id,t])=>id===override||!t.placeholder&&!t.instanceOwner).map(([id,t])=>'<option value="'+esc(id)+'"'+(override===id?' selected':'')+'>'+esc(project.appearances[id]?.name||t.name||id)+'</option>').join('')+'</select></label><p class="help-text">可以组合不同部位的战损程度，例如让衣摆重损、上衣保持完整。</p></section>'+
    '<section class="panel-section"><button id="importExtraLayerBtn" class="btn secondary full">'+icon('plus',16)+'导入新的独立图层</button><button id="layerExportBtn" class="btn ghost full">'+icon('download',16)+'导出全部部件 PNG</button></section>';
  drawLayerThumbnails($('rightContent'));
  if(project.textures[l.texture]?.placeholder){$('replaceLayerBtn').innerHTML=icon('image',14)+'指定贴图…';}
  $('layerStudio').onclick=()=>startStudio();$('layerRepair').onclick=startRepair;$('layerRig').onclick=startQuickRig;$('layerSkin').onclick=()=>startSkin(l.id);$('layerSkin').disabled=!!l.locked||l.visible===false;
  $('cutSelectedLayerBtn').onclick=()=>setTool('cut');
  $('continueSourceCutBtn')?.addEventListener('click',()=>{state.selectedLayer=state.cutRemainderId;state.selected=layer().bone;refresh();startStudio();});
  $('isolateLayerBtn').onclick=()=>{state.isolate=!state.isolate;renderRight();draw();};
  $('replaceLayerBtn').onclick=()=>importLayerDialog(true);
  $('importExtraLayerBtn').onclick=()=>importLayerDialog(false);
  $('layerExportBtn').onclick=()=>exportDialog('layers');
  $('layerName').onchange=e=>changeLayer('重命名图层',l=>{l.name=e.target.value.trim()||l.name;});
  $('layerBone').onchange=e=>{const id=e.target.value;changeLayer('重新绑定图层',l=>{if(l.skin)l.skin=remapSkin(l.skin,l.bone,id);l.bone=id;state.selected=id;});};
  const fields={layerX:'x',layerY:'y',layerWidth:'width',layerHeight:'height',layerRotation:'rotation',layerOpacity:'opacity'};
  for(const [id,key] of Object.entries(fields)){
    const input=$(id);input.disabled=!!l.locked||!!l.instanceOwner;
    bindNumeric(input,{label:'调整图片附件',pixelsPerStep:1,...(['width','height'].includes(key)?{min:1}:key==='opacity'?{min:0,max:100}:{}),apply:(doc,value)=>{const item=assertEditableLayer(doc,l.id);if(item.locked)throw Error('图层已锁定');item[key]=key==='opacity'?value/100:value;}});
  }
  $('raiseLayerBtn').onclick=()=>orderSelectedLayers({direction:'front'});$('forwardLayerBtn').onclick=()=>orderSelectedLayers({direction:'forward'});
  $('lowerLayerBtn').onclick=()=>orderSelectedLayers({direction:'back'});$('backwardLayerBtn').onclick=()=>orderSelectedLayers({direction:'backward'});
  const appearanceField=$('layerAppearanceOverride');
  appearanceField.disabled=!!(l.locked||l.instanceOwner||bone()?.locked||!canEdit());
  textureField(materialApi,appearanceField,(doc,id)=>{
    const item=assertEditableLayer(doc,l.id);
    if(id)(item.textureOverrides??={})[appearance.id]=id;
    else if(item.textureOverrides)delete item.textureOverrides[appearance.id];
  },appearanceField.disabled);
  const stateImport=document.createElement('button');stateImport.className='btn secondary full';stateImport.id='importLayerStateBtn';stateImport.textContent='替换当前状态的部件';
  $('layerAppearanceOverride').closest('.field').after(stateImport);stateImport.onclick=importLayerState;
  imageDesk.mount($('rightContent'),bone(),[l],{attachment:true});
}
function importLayerState(){
  const target=layer(),context=target?getLayerAppearance(project,target):{id:'normal',catalog:{}},appearance=context.id,operation=captureContext();
  if(!target||target.locked){toast('请先选择未锁定的部件',true);return;}
  const input=document.createElement('input');input.type='file';input.accept='image/*';
  input.onchange=async()=>{
    if(!input.files[0])return;
    try{
      const src=await fileData(input.files[0]),im=await loadImage(src),r=target.rect;
      if(im.naturalWidth!==r.width||im.naturalHeight!==r.height)throw new Error('此部件需要 '+r.width+' × '+r.height+' 像素的透明 PNG。可先“导出全部部件 PNG”，修改对应文件后导入。');
      const c=document.createElement('canvas');c.width=Math.ceil(r.x+r.width);c.height=Math.ceil(r.y+r.height);c.getContext('2d').drawImage(im,r.x,r.y);
      const packed=c.toDataURL('image/png'),textureId='appearance_'+Date.now(),readyImage=await loadImage(packed);
      if(!contextIsCurrent(operation)||target.locked)throw new Error('工程已改变，请重新选择部件');
      textureImages[textureId]=readyImage;
      if(commit('替换部件状态贴图',p=>{p.textures[textureId]={src:packed,width:c.width,height:c.height,name:target.name+' · '+(context.catalog[appearance]?.name||appearance)};const current=p.layers.find(item=>item.id===target.id);current.textureOverrides??={};current.textureOverrides[appearance]=textureId;}))toast('已更新当前状态的部件');
    }catch(error){toast(error.message,true);}
  };input.click();
}
function newAppearanceDialog(){
  stopForDialog();
  modal('新建外观','<label class="field"><span>外观名称</span><input id="skinName" class="input" maxlength="64" placeholder="例如 绯月、重损、冰霜"></label><p class="help-text">从当前外观复制贴图映射，动画保持共用。之后可以逐图层替换。</p>','<button class="btn primary" id="skinCreate">创建外观</button>');
  $('skinCreate').onclick=()=>{
    const name=$('skinName').value.trim();if(!name){toast('请输入外观名称',true);return;}
    const id=fresh(Object.keys(project.appearances).map(id=>({id})),'skin');
    if(commit('新建外观',p=>{
      const source=p.appearance;p.appearances[id]={...p.appearances[source],name};
      for(const l of p.layers.filter(l=>!l.instanceOwner&&(!l.appearanceRoot||l.appearanceRoot===presetRoot(p).id))){
        l.textureOverrides??={};l.textureOverrides[id]=getLayerTextureId(p,l,source);
        for(const clip of p.animations)for(const key of getImageTrack(clip,l.id)){
          if(key.textureOverrides?.[source])key.textureOverrides[id]=key.textureOverrides[source];
        }
      }
      p.appearance=id;
    })){closeDialog();refresh();}
  };
}
function renderLayeredStates(){
  $('rightContent').innerHTML='<section class="panel-section"><span class="eyebrow">LAYERED APPEARANCE</span><h2>外观与换皮</h2><p class="help-text">为同一资产保存不同部件贴图。'+project.layers.filter(l=>!l.carrier).length+' 个图层共享节点和动画。</p><div class="state-list">'+Object.entries(project.appearances).map(([id,a])=>{
    const ready=id==='normal'||!!(a.texture&&project.textures[a.texture])||project.layers.some(l=>l.visible!==false&&getLayerTextureId(project,l,id)!==getLayerTextureId(project,l,'normal'));
    return '<div class="state-card '+(project.appearance===id?'selected':'')+'"><button class="state-select" data-state="'+id+'"><span class="state-preview layered-state-preview"><canvas width="90" height="128" data-state-preview="'+id+'"></canvas></span><span><strong>'+esc(a.name)+'</strong><small>'+(ready?'已接入独立部件贴图':'待添加状态图集')+'</small></span>'+icon(project.appearance===id?'check':'image',17)+'</button><button class="btn ghost small" data-state-import="'+id+'">'+icon('upload',14)+'替换图集</button></div>';
  }).join('')+'</div><button id="addAppearanceBtn" class="btn secondary full">'+icon('plus',16)+'新建外观</button><button id="playInjuredBtn" class="btn secondary full">'+icon('play',16)+'播放战损待机</button><button id="editDamageLayersBtn" class="btn ghost full">'+icon('layers',16)+'编辑各图层外观</button><p class="help-text">在图层属性中替换当前外观的贴图，可以保留其他图层的基础外观。</p></section>';
  $('rightContent').querySelectorAll('[data-state]').forEach(el=>el.onclick=()=>changeAppearance(el.dataset.state));
  $('rightContent').querySelectorAll('[data-state-import]').forEach(el=>el.onclick=()=>{pendingAppearance=el.dataset.stateImport;$('appearanceInput').click();});
  if(project.creation?.method==='source_pixels'||typeOf(project)!=='character'){
    $('rightContent').querySelector('.help-text').textContent='每个图层可分别替换贴图，所有外观共用节点和动作。未替换的图层会显示基础外观。';
    $('rightContent').querySelectorAll('[data-state-import]').forEach(el=>{el.textContent='编辑状态部件';el.onclick=()=>{changeAppearance(el.dataset.stateImport);if(layer())openImageAttachment(layer().id);else{state.right='properties';refresh();toast('请先选择含图片的节点，再编辑该部位外观。');}};});
  }
  $('addAppearanceBtn').onclick=newAppearanceDialog;
  if(!project.animations.some(a=>a.id==='injured_idle'))$('playInjuredBtn').remove();
  $('playInjuredBtn')?.addEventListener('click',()=>{const a=project.animations.find(a=>a.id==='injured_idle');if(a){discardPosePreview();state.animation=a.id;state.time=0;state.stage='preview';state.inspectLayer=false;state.playing=true;refresh();fit();}});
  $('editDamageLayersBtn').onclick=()=>{if(layer())openImageAttachment(layer().id);else{state.right='properties';refresh();toast('选择一个含图片的节点，点击图片附件即可编辑。');}};
  $('rightContent').querySelectorAll('[data-state-preview]').forEach(c=>{
    const g=c.getContext('2d'),s=Math.min(c.width/project.canvas.width,c.height/project.canvas.height);
    g.clearRect(0,0,c.width,c.height);g.translate((c.width-project.canvas.width*s)/2,(c.height-project.canvas.height*s)/2);g.scale(s,s);
    renderCharacter(g,project,getSceneBindPose(project),image,{textureImages,appearance:c.dataset.statePreview});
  });
}
function importLayerDialog(replace=false){
  if(!isLayered()){workflow.open();return;}
  const operation=captureContext(),targetId=layer()?.id,boneId=bone().instanceOwner||bone().id,input=document.createElement('input');input.type='file';input.accept='image/*';
  input.onchange=async()=>{
    if(!input.files[0])return;
    try{
      const file=input.files[0],src=await fileData(file),im=await loadImage(src),textureId='texture_'+Date.now(),id=replace?targetId:'layer_'+Date.now();
      if(!contextIsCurrent(operation))throw new Error('工程已改变，请重新导入部件');
      const next=clone(project),target=next.layers.find(l=>l.id===targetId);
      next.textures[textureId]={src,width:im.naturalWidth,height:im.naturalHeight,name:file.name};
      if(replace){
        if(!target||target.locked)throw new Error('图层已锁定或不存在');
        if(next.textures[target.texture]?.placeholder){const scale=Math.min(1,300/im.naturalHeight,next.canvas.width/im.naturalWidth,next.canvas.height/im.naturalHeight),owner=next.bones.find(b=>b.id===target.bone);target.width=im.naturalWidth*scale;target.height=im.naturalHeight*scale;target.x=owner.x-target.width/2;target.y=owner.y-target.height/2;}
        Object.assign(target,{texture:textureId,rect:{x:0,y:0,width:im.naturalWidth,height:im.naturalHeight},appearanceLinked:false,textureOverrides:{}});
      }
      else {const scale=Math.min(1,300/im.naturalHeight),b=next.bones.find(b=>b.id===boneId);if(!b)throw new Error('绑定骨骼已不存在');next.layers.push({id,name:file.name.replace(/\.[^.]+$/,''),bone:b.id,z:Math.max(0,...next.layers.map(l=>l.z))+1,visible:true,locked:false,texture:textureId,rect:{x:0,y:0,width:im.naturalWidth,height:im.naturalHeight},x:b.x-im.naturalWidth*scale/2,y:b.y,width:im.naturalWidth*scale,height:im.naturalHeight*scale,rotation:0,opacity:1,appearanceLinked:false});}
      const errors=validateProject(next);if(errors.length)throw new Error(errors[0]);const resources=await prepareImages(next);
      if(!contextIsCurrent(operation))throw new Error('工程已改变，请重新导入部件');
      const previous=clone(project);project=next;installImages(resources);imageLoadToken++;
      state.selectedLayer=id;state.tree='bones';state.inspectLayer=true;state.stage='assets';state.right='properties';record(replace?'替换图层贴图':'添加独立图层',previous);toast('独立图层已载入');
    }catch(e){toast(e.message,true);}
  };input.click();
}
const alphaCache=new WeakMap();
// Only share transforms within one operation. A provisional drag can change
// the pose between events without changing the document revision or time.
function poseGeometry(current,layerIds=null){
  const opacity=Object.create(null),matrices=computeBoneMatrices(project,current,opacity);
  return {opacity,matrices,layerIds};
}
function hitLayer(p,current){
  if(!isLayered())return null;
  const {opacity,matrices}=poseGeometry(current);
  const clip=animation(),swaps=!state.isolate&&['animate','preview','states'].includes(state.stage);
  const view=swaps&&(clip.appearance||clip.layerSwaps)?applyLayerSwapsToProject(project,clip.appearance,clip.layerSwaps):project;
  const depth=layer=>layerDepth(layer,current,view.appearance);
  for(const item of view.layers.filter(l=>depth(l)!==null).reverse().sort((a,b)=>depth(b)-depth(a))){
    const appearance=current[wardrobeFrame]?.appearance||view.appearance,frame=resolveImageLayer(view,item,current,appearance);
    if(frame.visible===false||(frame.opacity??1)*(opacity[item.bone]??1)<.03||(state.isolate&&item.id!==state.selectedLayer))continue;
    const l=view===project?item:project.layers.find(l=>l.id===item.id);
    const uv=layerUV(project,current,l,p,matrices);if(!uv)continue;
    const textureId=getLayerTextureId(view,frame,appearance);
    const im=textureImages[textureId];if(!im)return l;
    try{
      if(!alphaCache.has(im)){const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(im,0,0);alphaCache.set(im,g.getImageData(0,0,c.width,c.height).data);}
      const t=project.textures[textureId];
      const coord=(q,start,size,actual,base)=>clamp(Math.floor((start+clamp(q,0,.99999999)*size)*actual/base),0,actual-1);
      const sx=coord(uv.u,frame.rect.x,frame.rect.width,im.naturalWidth,t.width),sy=coord(uv.v,frame.rect.y,frame.rect.height,im.naturalHeight,t.height);
      if(alphaCache.get(im)[(sy*im.naturalWidth+sx)*4+3]>25)return l;
    }catch{return l;}
  }return null;
}
function requirePoseEdit(ids=selectedNodeIds()){
  if(state.stage==='rig'){toast('请先结束绑定工具，再为动画记录姿势。',true);return false;}
  ensureAnimationContext();
  if(!canEdit()||!ids.length)return false;
  for(const id of ids){const b=project.bones.find(n=>n.id===id);
    if(!b||b.locked||b.instanceOwner){toast('选择中有锁定或引用节点，请先解锁或打开源预设。',true);return false;}
    if(!isSpatialNode(b)){toast('Node 没有二维姿势。请选择 Node2D、骨骼或其他二维节点。',true);return false;}
    if(hasAutomaticContact(id)){toast('腿脚由接地约束控制，请先关闭“保持脚底接触”。',true);return false;}
  }return true;
}
function discardPosePreview(notify=true){
  const had=posePreview.clear();
  if(had&&notify)toast('已还原未记录试摆；先按 K 可将姿势写入动作。');
  renderPoseControls();return had;
}
function renderPoseControls(){
  const preview=posePreview.entries(poseContext()),count=Object.keys(preview).length,button=$('autoKeyBtn'),bar=$('posePreviewBar');
  if(button){button.disabled=state.stage==='rig';button.hidden=false;button.setAttribute('aria-pressed',String(state.autoKey));button.title=state.autoKey?'录制开启：变换、图片和可动画特效属性写入当前帧':'录制关闭：字段修改基础值';button.querySelector('.auto-key-label').textContent=state.autoKey?'录制中':'录制';}
  if(bar){bar.hidden=!count;$('posePreviewMessage').textContent='未记录变换 · '+count+' 个节点 · '+state.time.toFixed(2)+' s';}
  if($('addKeyBtn')){$('addKeyBtn').disabled=state.stage==='rig'||!selectedNodeIds().length||selectedNodeIds().some(id=>!isSpatialNode(project.bones.find(n=>n.id===id)));$('addKeyBtn').hidden=false;}
}
function setKey(values={}){
  const ids=selectedNodeIds(),visible=pose(),pending=posePreview.entries(poseContext()),all=[...new Set([...ids,...Object.keys(pending)])];
  if(!requirePoseEdit(all))return false;
  if(state.playing){state.playing=false;updateTransport();}
  const current=visible,patches={...pending};
  for(const id of ids)patches[id]={...current[id],...values};
  const ok=editCommands(Object.entries(patches).map(([id,pose])=>({type:'set_key',animationId:animation().id,boneId:id,time:state.time,...pose})),'记录姿势');
  if(ok)posePreview.clear();return ok;
}
function editPose(values={}){
  const ids=selectedNodeIds();if(!requirePoseEdit(ids))return false;
  if(state.playing){state.playing=false;updateTransport();}
  if(state.autoKey)return setKey(values);
  const current=pose();
  try{for(const id of ids){const patch={...current[id],...values};if(values.easing&&values.easing!=='bezier')delete patch.curve;posePreview.update(poseContext(),id,patch);}}
  catch(error){toast(error.message,true);renderRight();return false;}
  renderRight();renderPoseControls();renderSaveStatus();draw();return true;
}
function applyBatchTransform(){
  const ids=selectedBranchRoots(project,selectedNodeIds()),dx=Number($('multiX').value),dy=Number($('multiY').value),angle=Number($('multiRotation')?.value||0),scale=Number($('multiScale')?.value??100)/100;
  if(![dx,dy,angle,scale].every(Number.isFinite)||scale<=0)return toast('请输入有效数值，缩放必须大于零。',true);
  if(state.stage!=='rig'&&!state.inspectLayer){
    const hidden=state.autoKey?hiddenNodeIds(project):null;
    for(const id of selectedNodeIds()){
      const reason=sceneMoveError(id)||(hidden?.has(id)?'隐藏节点不能录制。':'');
      if(reason)return toast((project.bones.find(b=>b.id===id)?.name||id)+' · '+reason,true);
    }
    if(state.autoKey&&!requirePoseEdit(selectedNodeIds()))return;
    prepareTransformEdit();
  }
  if(state.stage==='animate'){
    if(!requirePoseEdit(ids))return;
    if(state.playing){state.playing=false;updateTransport();}
    const current=pose(),patches={};
    try{for(const id of ids){const delta=localPoseDelta(project,current,id,dx,dy);patches[id]={...current[id],x:num((current[id]?.x||0)+delta.x),y:num((current[id]?.y||0)+delta.y),rotation:num((current[id]?.rotation||0)+angle),sx:(current[id]?.sx??1)*scale,sy:(current[id]?.sy??1)*scale};}}
    catch(error){toast(error.message,true);return;}
    if(state.autoKey)editCommands(Object.entries(patches).map(([id,value])=>({type:'set_key',animationId:animation().id,boneId:id,time:state.time,...value})),'调整选中姿势');
    else{for(const [id,value]of Object.entries(patches))posePreview.update(poseContext(),id,value);refresh();}
  }else if(state.stage==='rig')commit('移动选中关节',doc=>{for(const id of selectedNodeIds()){const n=assertEditableNode(doc,id);if(n.locked)throw Error('选择中有锁定节点。');n.x+=dx;n.y+=dy;n.tipX+=dx;n.tipY+=dy;}});
  else if(state.stage==='assets')commit(state.inspectLayer?'移动选中图片':'移动节点',doc=>{
    if(!state.inspectLayer)return transformSceneNodes(doc,ids,{dx,dy,rotation:angle,sx:scale,sy:scale});
    for(const id of selectedLayerIds()){const l=assertEditableLayer(doc,id);if(l.locked)throw Error('选择中有锁定图片。');l.x+=dx;l.y+=dy;}
  });
}
const multiInspector=createMultiInspector({
  root:$('rightContent'),field,esc,commit,prepare:prepareTransformEdit,stop:stopForDialog,toast,openContextMenu,
  getContext:()=>({project,ids:selectedNodeIds(),primary:state.selected,animationId:animation().id,time:state.time,
    recording:state.autoKey,preview:isAnimationPreview(),canEdit:canEdit(),hasAutomaticContact}),
  setLocked:value=>desk.setSelectedLocked(value),
  readClipboard:()=>copiedNumber,writeClipboard:value=>{copiedNumber=value;}
});
function renderMultiSelection(){
  const byLayer=state.stage==='assets'&&state.layerSelectionSource==='layers',ids=byLayer?selectedLayerIds():selectedNodeIds(),items=ids.map(id=>(byLayer?project.layers:project.bones).find(n=>n.id===id)),unit=byLayer?'图层':'节点';
  const mode=state.stage==='animate'?'世界位移增量；旋转和缩放分别绕各自轴心。父子同时选中时，只调整最上层节点。':state.stage==='rig'?'移动选中关节的轴心和末端。':byLayer?'只移动选中的图片，保留骨骼和其他同骨骼图层的位置。':isAnimationPreview()?'关闭录制时，修改将退出预览并写入基础变换。':'调整初始布局，全部动作沿用。旋转和缩放绕各自轴心，父子同时选中时只调整最上层节点。';
  const transformable=state.stage!=='rig'&&!byLayer;
  if(transformable&&isLayered()){
    multiInspector.render();
    materialDesk.mountBatch($('rightContent'),'node',ids);
    const common=$('rightContent').querySelector('[data-multi-transform]');
    if(common){
      common.insertAdjacentHTML('afterend','<details class="panel-section"><summary>增量变换</summary><p class="help-text">'+mode+'</p><div class="property-grid">'+
        field('平移增量 X','multiX',0)+field('平移增量 Y','multiY',0)+field('旋转增量 °','multiRotation',0,.5)+field('缩放倍率 %','multiScale',100,1)+
        '</div><button class="btn secondary full" id="applyMultiTransform">应用增量</button></details>');
      $('applyMultiTransform').onclick=applyBatchTransform;
    }
    return;
  }
  $('rightContent').innerHTML='<section class="panel-section"><h2>已选择 '+ids.length+' 个'+unit+'</h2><div class="batch-selection-list">'+items.slice(0,10).map(n=>'<span>'+esc(n.name)+'</span>').join('')+'</div><p class="help-text">'+mode+'</p><div class="property-grid">'+field('平移增量 X','multiX',0)+field('平移增量 Y','multiY',0)+(transformable?field('旋转增量 °','multiRotation',0,.5)+field('缩放倍率 %','multiScale',100,1):'')+'</div><button class="btn primary full" id="applyMultiTransform">'+'应用增量'+'</button><div class="stack" style="margin-top:14px"><button class="btn secondary" id="lockSelection">锁定选中'+unit+'</button><button class="btn secondary" id="unlockSelection">解锁选中'+unit+'</button></div></section>';
  materialDesk.mountBatch($('rightContent'),byLayer?'layer':'node',ids);
  const lock=locked=>byLayer?commit(locked?'锁定选中图层':'解锁选中图层',doc=>{for(const id of ids)assertEditableLayer(doc,id).locked=locked;}):desk.setSelectedLocked(locked);
  $('applyMultiTransform').onclick=applyBatchTransform;$('lockSelection').onclick=()=>lock(true);$('unlockSelection').onclick=()=>lock(false);
  if(state.stage==='assets'&&!isLayered()){
    $('multiX').disabled=true;$('multiY').disabled=true;$('applyMultiTransform').textContent='写入当前动画';$('applyMultiTransform').onclick=()=>setWriteTarget('animate');
  }
}
function deleteKey(){
  if(!requirePoseEdit())return;
  if(hasAutomaticContact(bone().id)){toast('请先关闭“保持脚底接触”，再编辑腿脚关键帧。',true);return;}
  if(bone().locked){toast('该节点已锁定',true);return;}
  const keys=animation().tracks[bone().id]||[];
  const key=keys.find(k=>k.time===state.time)||keys.find(k=>Math.abs(k.time-state.time)<1e-5);
  if(!key){toast('当前时间没有选中节点的关键帧');return;}
  editCommands([{type:'delete_key',animationId:animation().id,boneId:bone().id,time:key.time}],'删除关键帧');
}
function renderTimeline(){
  if(!globalThis.kuroBenchmark)return timeline.render();
  const start=performance.now();timeline.render();performance.measure('kuro.tracks',{start});
}
function updateTransport(){
  $('playBtn').innerHTML=icon(state.playing?'pause':'play');$('playBtn').setAttribute('aria-label',state.playing?'暂停':'播放');
  $('timeDisplay').textContent=state.time.toFixed(2)+' / '+animation().duration.toFixed(2)+' s';
  $('loopBtn').classList.toggle('active',state.loop);$('loopBtn').setAttribute('aria-pressed',String(state.loop));
  const phases=animation().phases||[];
  const active=phases.findLastIndex(p=>p.time<=state.time+1e-9);
  $('phaseRail').querySelectorAll('[data-pi]').forEach(el=>el.classList.toggle('active',Number(el.dataset.pi)===active));
}
function renderPhases(){timeline.phases();}
function poseLibrary(){
  stopForDialog();ensureAnimationContext();const start=captureContext(),clip=animation(),time=state.time;
  openPoseLibrary({scene:project,clip,time,ids:selectedNodeIds(),pose:pose(),modal,close:closeDialog,toast,
    records:projectController.getProject().session.poses||[],save:projectController.savePoses,
    resources:{image,textureImages,appearanceImages:appearances},apply:edits=>{
      if(!contextIsCurrent(start)||clip!==animation()||time!==state.time){toast('当前动作已改变，请重新打开姿势库。',true);return false;}
      return editCommands(edits,'应用姿势');
    }});
}
function motionReviewDialog(){
  state.playing=false;updateTransport();
  const a=animation(),phases=(a.phases?.length?a.phases:[{name:'起始',time:0},{name:'预备',time:a.duration*.25},{name:'动作中段',time:a.duration*.5},{name:'收势',time:a.duration*.85}]),bounds=motionBounds();
  modal('姿势对照 · '+a.name,'<p class="help-text">对照同一动作的关键姿势。点击任意一张，回到该时间继续编辑。</p><div class="pose-review-grid">'+phases.map((p,i)=>'<button class="pose-review-card" data-review-time="'+p.time+'"><canvas width="560" height="540" data-review-index="'+i+'" aria-label="'+esc(p.name||p.label)+'姿势"></canvas><span>'+esc(p.name||p.label)+'<small>'+p.time.toFixed(2)+' s</small></span></button>').join('')+'</div><p class="help-text tiny">每张都来自当前工程的实际骨骼与贴图。检查握剑、支撑脚、关节遮挡和出手方向。</p>');
  document.querySelector('.modal').classList.add('pose-review-modal');
  $('dialogRoot').querySelectorAll('[data-review-index]').forEach(c=>{
    const g=c.getContext('2d'),p=phases[Number(c.dataset.reviewIndex)],s=Math.min((c.width-32)/bounds.width,(c.height-32)/bounds.height);
    g.fillStyle='#202226';g.fillRect(0,0,c.width,c.height);g.translate((c.width-bounds.width*s)/2-bounds.minX*s,(c.height-bounds.height*s)/2-bounds.minY*s);g.scale(s,s);
    if(Number.isFinite(project.rig?.groundY)){g.strokeStyle='#737766';g.lineWidth=1/s;g.beginPath();g.moveTo(bounds.minX,project.rig.groundY);g.lineTo(bounds.maxX,project.rig.groundY);g.stroke();}
    renderCharacter(g,project,samplePose(project,a.id,p.time),image,{textureImages,appearanceImages:appearances,animationId:a.id,time:p.time});
  });
  $('dialogRoot').querySelectorAll('[data-review-time]').forEach(el=>el.onclick=()=>{closeDialog();seek(Number(el.dataset.reviewTime));refresh();});
}
function updateStatus(nodeCount){
  const hidden=hiddenNodeIds(project),shown=project.layers.filter(l=>l.visible!==false&&!hidden.has(l.bone));
  $('statusLeft').textContent=(shown.length+' 图片 · '+shown.filter(l=>l.skin||l.surface&&!l.surface.region).length+' 蒙皮')+'  ·  '+nodeCount+' 节点  ·  '+project.animations.length+' 动作';
  $('statusMiddle').textContent=state.stage==='rig'?'绑定姿势':animation().name+' · '+(project.appearances[project.appearance]?.name||'原始外观');
  $('statusRight').textContent={select:'Q 选择 · W 移动 · E 旋转 · R 缩放',move:'W 移动 · Shift 锁轴 · Ctrl 吸附',rotate:'E 旋转 · Ctrl 吸附 15°',scale:'R 缩放 · 中心等比 · Ctrl 吸附',pan:'H 平移 · 滚轮缩放',cut:'单击加点 · 双击完成 · Esc 取消',weights:'涂抹增加所选骨骼权重'}[state.tool]||'';
  $('canvasInfo').textContent=state.tool==='cut'?'圈出部件 · Enter 完成':state.stage==='rig'?'拖动关节调整绑定 · 完成后返回场景':state.inspectLayer?'图片附件布局 · 返回节点可操作整个分支':state.autoKey?'● 录制已开启 · 修改写入当前帧':isAnimationPreview()?'预览中 · 拖时间尺可预览 · 修改对象会返回基础变换':'W 移动 · E 旋转 · R 缩放 · F 聚焦 · Alt 点选内部节点';
  canvas.style.cursor=state.tool==='pan'?'grab':['rotate','scale','draw-bone'].includes(state.tool)?'crosshair':'default';
  if(state.tool==='draw-bone')$('canvasInfo').textContent='连续画骨 · Shift 吸附 15° · Esc 结束';
  const selected=bone(),status=$('selectionStatus');
  const count=selectedNodeIds().length;
  if(count===1&&selected.instanceOwner)$('statusRight').textContent='双击树节点编辑源场景 · F 聚焦';
  else if(state.stage==='rig')$('statusRight').textContent='拖动关节调整绑定 · Esc 取消拖动';
  const label=!state.selected?'未选择 · 拖动空白框选':count>1?'已选择 '+count+' 个节点':(selected.sceneInstance?'引用实例':nodeNames[selected.kind||'bone']||'节点')+' · '+selected.name+(selected.instanceOwner?' · 引用只读':selected.locked?' · 已锁定':'');
  if(status.textContent!==label)status.textContent=status.title=label;
}

function viewport(){
  const r=$('canvasWrap').getBoundingClientRect();
  return {w:r.width,h:r.height,ox:r.width/2-project.canvas.width*state.zoom/2+state.panX,oy:r.height/2-project.canvas.height*state.zoom/2+state.panY};
}
let motionBoundsCache=null;
function motionBounds(automatic=false){
  const key=state.revision+'|'+animation().id+'|'+state.stage+'|'+automatic;
  if(motionBoundsCache?.key===key)return motionBoundsCache.bounds;
  let points=[];
  const count=['animate','states','preview'].includes(state.stage)?48:0;
  const hasArtwork=!isLayered()||project.layers.some(l=>l.visible!==false&&!l.carrier);
  const hasFxNodes=project.bones.some(fx.isFx);
  const onlyEffects=!hasArtwork&&hasFxNodes&&count;
  const fitEffects=count&&(hasFxNodes||animation().clipTracks||project.sceneLibrary);
  if(!hasArtwork&&!onlyEffects){
    const bindPose=getSceneBindPose(project),matrices=computeBoneMatrices(project,bindPose);
    const pivots=project.bones.filter(isSpatialNode).map(b=>getBoneWorld(project,bindPose,b.id,matrices)).filter(Boolean);
    const cx=pivots.length?pivots.reduce((s,p)=>s+p.x,0)/pivots.length:0;
    const cy=pivots.length?pivots.reduce((s,p)=>s+p.y,0)/pivots.length:0;
    const halfW=180,halfH=140;
    points=[{x:cx-halfW,y:cy-halfH},{x:cx+halfW,y:cy+halfH},...pivots];
    const bounds=collectBounds(points,null,18);motionBoundsCache={key,bounds};return bounds;
  }
  // Compare costumes at the same scale and ground line. Explicit Fit still
  // frames just the current look, including a user-selected effects-free view.
  const framing=automatic&&project.layers?.some(l=>l.appearanceIds)?
    {...project,layers:project.layers.map(l=>({...l,appearanceIds:undefined}))}:project;
  for(let i=0;i<=count;i++){
    const b=collectBounds(framing,count?samplePose(project,animation().id,animation().duration*i/count):getSceneBindPose(project));
    if(!onlyEffects)points.push({x:b.minX,y:b.minY},{x:b.maxX,y:b.maxY});
    if(fitEffects){const e=sampleEffects(project,animation().id,animation().duration*i/count).bounds;if(e)points.push({x:e.minX??e.x,y:e.minY??e.y},{x:e.maxX,y:e.maxY});}
  }
  if(!points.length){const b=collectBounds(project,getSceneBindPose(project));points=[{x:b.minX,y:b.minY},{x:b.maxX,y:b.maxY}];}
  const bounds=collectBounds(points,null,18);motionBoundsCache={key,bounds};return bounds;
}
function fit({automatic=false,paint=true}={}){
  const v=viewport();
  state.manualView=false;
  // The transparent corners of rotating spell textures extend beyond the shot.
  // Frame the authored canvas on open and resize. Home still fits every layer.
  if(automatic&&['moonbell','windbell'].includes(project.id)&&state.stage==='preview'){
    state.zoom=clamp(Math.min((v.w-40)/project.canvas.width,(v.h-40)/project.canvas.height),.06,1);
    state.panX=state.panY=0;if(paint)draw();return;
  }
  const b=motionBounds(automatic);
  state.zoom=clamp(Math.min((v.w-85)/Math.max(1,b.width),(v.h-72)/Math.max(1,b.height)),.06,1);
  state.panX=(project.canvas.width/2-(b.minX+b.maxX)/2)*state.zoom;
  state.panY=(project.canvas.height/2-(b.minY+b.maxY)/2)*state.zoom;if(paint)draw();
}
function frameSelection(){
  const current=pose(),frame=poseGeometry(current,state.stage==='assets'&&state.layerSelectionSource==='layers'?selectedLayerIds():null);
  const bounds=selectedNodeIds().map(id=>selectionGeometry(project,current,id,id===state.selected?state.selectedLayer:null,frame)?.bounds).filter(Boolean);if(!bounds.length)return fit();
  const b=collectBounds(bounds.flatMap(b=>[{x:b.minX,y:b.minY},{x:b.maxX,y:b.maxY}]));
  const v=viewport(),w=Math.max(80,b.width),h=Math.max(80,b.height);
  state.manualView=true;
  state.zoom=clamp(Math.min((v.w-140)/w,(v.h-120)/h),.06,3);
  state.panX=(project.canvas.width/2-(b.minX+b.maxX)/2)*state.zoom;
  state.panY=(project.canvas.height/2-(b.minY+b.maxY)/2)*state.zoom;draw();
}
function screenPoint(x,y){
  const r=canvas.getBoundingClientRect(),v=viewport();return {x:(x-r.left-v.ox)/state.zoom,y:(y-r.top-v.oy)/state.zoom};
}
let paintedViewport=null;
function draw(){
  if(!canvas.isConnected)return;
  const canvasStart=globalThis.kuroBenchmark&&performance.now();
  const v=viewport(),dpr=Math.min(window.devicePixelRatio||1,2);
  paintedViewport={w:v.w,h:v.h,dpr};
  if(canvas.width!==Math.round(v.w*dpr)||canvas.height!==Math.round(v.h*dpr)){canvas.width=Math.round(v.w*dpr);canvas.height=Math.round(v.h*dpr);}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,v.w,v.h);
  ctx.fillStyle='#29292c';ctx.fillRect(0,0,v.w,v.h);
  if(state.checker){for(let y=0;y<v.h;y+=20)for(let x=0;x<v.w;x+=20){ctx.fillStyle=((x+y)/20)%2?'#39383e':'#323137';ctx.fillRect(x,y,20,20);}}
  ctx.save();ctx.translate(v.ox,v.oy);ctx.scale(state.zoom,state.zoom);
  if(!state.checker&&!project.rig?.ownShadow&&typeOf(project)==='character'&&!presetRoot(project)?.hidden){const radius=project.canvas.width*.25;ctx.save();ctx.translate(project.canvas.width*.5,(project.rig?.groundY??project.canvas.height*.94)+5);ctx.scale(1,.12);const shadow=ctx.createRadialGradient(0,0,3,0,0,radius);shadow.addColorStop(0,'#00000066');shadow.addColorStop(1,'#00000000');ctx.fillStyle=shadow;ctx.fillRect(-radius,-radius,radius*2,radius*2);ctx.restore();}
  let current=pose();
  const onionAllowed=['animate','preview'].includes(state.stage),onionVisible=state.onionEnabled&&onionAllowed&&!state.playing;
  if(onionVisible)onionSkin.draw(ctx,{project,animationId:animation().id,time:state.time,textureImages,revision:state.revision,fps:1/timeline.step(),...state.onion,selected:state.selected});
  if($('onionToggle')){$('onionToggle').disabled=!onionAllowed;$('onionToggle').classList.toggle('active',!!state.onionEnabled);$('onionToggle').setAttribute('aria-pressed',String(!!state.onionEnabled));$('onionSettingsBtn').disabled=!onionAllowed;}
  if($('onionLegend')){
    const legend=$('onionLegend');legend.hidden=!state.onionEnabled||!onionAllowed;
    if(!legend.hidden){
      legend.querySelector('.onion-before').hidden=state.onion?.direction==='after';
      legend.querySelector('.onion-after').hidden=state.onion?.direction==='before';
      $('onionState').textContent=state.playing?'播放时暂隐藏':state.onion?.mode==='keys'?'相邻关键帧':'间隔 '+(state.onion?.frames??3)+' 帧';
    }
  }
  if(isLayered()&&!project.layers.some(l=>l.visible!==false&&!l.carrier)){
    ctx.save();ctx.lineWidth=1/state.zoom;
    const span=40000;
    ctx.strokeStyle='#c97a6345';ctx.beginPath();ctx.moveTo(-span,0);ctx.lineTo(span,0);ctx.stroke();
    ctx.strokeStyle='#7a9e7e45';ctx.beginPath();ctx.moveTo(0,-span);ctx.lineTo(0,span);ctx.stroke();
    ctx.restore();
  }
  const pathButton=$('trajectoryToggle'),showPath=state.trajectory&&onionAllowed;
  pathButton.classList.toggle('active',!!state.trajectory);
  pathButton.setAttribute('aria-pressed',String(!!state.trajectory));
  pathButton.title='运动轨迹 · '+(state.trajectoryPoint==='pivot'?'轴心':'末端')+' · 右键切换取样点';
  if(showPath){
    const points=motionPath.points(project,animation(),state.selected,state.revision,state.trajectoryPoint);
    ctx.save();ctx.strokeStyle='#efb87cba';ctx.lineWidth=1.4/state.zoom;ctx.setLineDash([4/state.zoom,4/state.zoom]);ctx.beginPath();
    for(const [i,w] of points.entries())if(i)ctx.lineTo(w.x,w.y);else ctx.moveTo(w.x,w.y);
    ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#f5c48d';
    for(let i=0;i<points.length;i+=8){
      const {x,y}=points[i];ctx.beginPath();ctx.arc(x,y,1.8/state.zoom,0,2*Math.PI);ctx.fill();
    }
    ctx.restore();
  }
  let drawProject=state.isolate&&isLayered()?{...project,layers:project.layers.map(l=>l.id===state.selectedLayer?l:{...l,visible:false,opacity:0})}:project;
  const activeAnim=animation(),meshFrame=stageMesh.frame();
  if(!state.isolate&&['animate','preview','states'].includes(state.stage)&&(activeAnim.appearance||activeAnim.layerSwaps)){
    drawProject=applyLayerSwapsToProject(drawProject,activeAnim.appearance,activeAnim.layerSwaps);
  }
  const effectsClip=state.stage==='assets'?{...activeAnim,tracks:Object.fromEntries(Object.entries(getSceneBindPose(project)).map(([id,value])=>[id,[{time:0,...value}]])),propertyTracks:{}}:activeAnim.loop&&state.time===activeAnim.duration?{...activeAnim,loop:false}:activeAnim;
  const effectsTime=state.stage==='assets'?(state.time||Math.min(.35,activeAnim.duration/2)):state.time;
  const live=!state.isolate&&onionAllowed&&!meshFrame;
  const options={fxSolo:soloFx&&project.bones.some(b=>b.id===soloFx)?new Set([soloFx]):null,fxDebug:arcDebug?.layerId===state.selectedLayer?arcDebug:null,appearanceImages:appearances,textureImages,wireframe:state.mesh,wireWidth:.7/state.zoom,wireColor:'#c8afe850',effects:!state.isolate&&state.stage!=='rig',...(live?preview.renderOptions:{})};
  const trSession=state.transitionSession;
  let plan=live&&preview.plan();
  if(live&&trSession?.previewActive){
    const cfg=trSession,progress=clamp(cfg.scrubProgress,0,1);
    const sFrom=sampleSparsePose(project,cfg.fromClipId,state.time,{appearance:cfg.fromAppearance});
    const sTo=sampleSparsePose(project,cfg.toClipId,progress*cfg.duration,{appearance:cfg.toAppearance});
    plan=buildTransitionRenderPlan(project,sFrom,project,sTo,progress,{...cfg,
      mask:cfg.maskRootBoneId?{rootBoneId:cfg.maskRootBoneId}:null,inertialSnapshot:sFrom.pose});
  }
  if(live&&!plan&&trSession?.overlayEnabled&&trSession.overlayClipId){
    const maskSpec=trSession.maskRootBoneId?{rootBoneId:trSession.maskRootBoneId}:null;
    const ovClip=project.animations.find(a=>a.id===trSession.overlayClipId);
    if(ovClip){
      const w=(trSession.overlayWeight??100)/100;
      const referenceSample=sampleSparsePose(project,ovClip,0),base=current;
      options.effectPoseAt=at=>{
        const baseSparse=sampleSparsePose(project,activeAnim,at,options);
        if(at===state.time)baseSparse.pose=base;
        const ovSparse=sampleSparsePose(project,ovClip,at,{mask:maskSpec});
        return trSession.overlayMode==='additive'
          ?applyAdditivePose(project,baseSparse,ovSparse,{weight:w,mask:maskSpec,referenceSample}).pose
          :blendSparsePoses(project,baseSparse,ovSparse,clamp(w,0,1),{mask:maskSpec,unauthoredPolicy:'preserve'}).pose;
      };
      current=options.effectPoseAt(state.time);
    }
  }
  let result;
  if(meshFrame){drawProject=meshFrame.project;current=meshFrame.pose;options.effects=false;}
  if(plan){
    current=plan.blendedPose;
    result=renderTransitionPlan(ctx,plan,image,options);
  }else{
    result=renderCharacter(ctx,drawProject,current,image,{...options,appearance:drawProject.appearance,animationId:effectsClip,time:effectsTime});
  }
  displayedFrame=isAnimationPreview()?{project,renderProject:drawProject,time:state.time,animation:activeAnim,pose:current,
    transition:plan&&trSession?.previewActive?trSession.scrubProgress:null,
    overlay:live&&!plan&&trSession?.overlayEnabled&&trSession.overlayClipId}:null;
  updateTransformInputs();
  imageDesk.tick();
  materialDesk.tick();
  $('arc-handles')?.closest('section')?.syncArc?.();
  fx.updateStats(result.effects);
  playbackMonitor.update(project,activeAnim,state.time,live?preview.renderOptions.clipRuntime:null,result);
  if(state.bones||state.stage==='rig'){
    const matrices=plan?computeBoneMatrices(project,current):result.matrices;
    for(const b of project.bones){
      const selected=b.id===state.selected;
      if(b.visible===false||selected||!inAppearance(b,current[wardrobeFrame]?.appearance||project.appearance))continue;
      const p=getBoneWorld(project,current,b.id,matrices);if(!p)continue;
      const kind=b.kind||'bone',r=(selected?6:4)/state.zoom;
      ctx.strokeStyle=selected?'#f2ae8c':kind==='anchor'?'#9acbd5':'#b5b0c78a';ctx.fillStyle=selected?'#f2ae8c':'#b5b0c7';
      ctx.lineWidth=(selected?1.6:1)/state.zoom;ctx.beginPath();
      if(kind==='bone'){
        ctx.moveTo(p.x,p.y);ctx.lineTo(p.tipX,p.tipY);ctx.stroke();
        ctx.beginPath();ctx.arc(p.x,p.y,r*.65,0,Math.PI*2);ctx.fill();
        if(selected){ctx.beginPath();ctx.arc(p.tipX,p.tipY,4/state.zoom,0,Math.PI*2);ctx.stroke();}
      }else{
        if(kind==='anchor'){ctx.moveTo(p.x-r*1.5,p.y);ctx.lineTo(p.x+r*1.5,p.y);ctx.moveTo(p.x,p.y-r*1.5);ctx.lineTo(p.x,p.y+r*1.5);}
        else{ctx.moveTo(p.x,p.y-r);ctx.lineTo(p.x+r,p.y);ctx.lineTo(p.x,p.y+r);ctx.lineTo(p.x-r,p.y);ctx.closePath();}
        ctx.stroke();ctx.beginPath();ctx.arc(p.x,p.y,2/state.zoom,0,Math.PI*2);ctx.fill();
      }
      if(selected){ctx.fillStyle='#f2c2a8';ctx.font=(11/state.zoom)+'px sans-serif';ctx.fillText(b.name,p.x+12/state.zoom,p.y-9/state.zoom);}
    }
  }
  const selectedLayers=state.stage==='assets'&&state.layerSelectionSource==='layers'?selectedLayerIds():null;
  const cleanPreview=!!meshFrame||state.playing&&activeAnim.meshMotion&&!state.bones&&!state.autoKey;
  if(!cleanPreview){
    selectionGlow.draw(ctx,{project:drawProject,pose:current,image,textureImages,appearanceImages:appearances,selectedIds:selectedNodeIds(),layerIds:selectedLayers,animationId:animation().id,time:state.time,revision:state.revision,cache:!drag&&!numericTransaction,zoom:state.zoom,pixelRatio:dpr,fxFrame:result.effects,effects:!state.isolate&&!['rig','assets'].includes(state.stage)});
    drawEditorSelection(current,selectedLayers);
  }
  const part=(project.parts||[]).find(p=>p.id===state.activePart);
  if(part&&state.stage==='assets'&&state.tool==='cut')drawPolygon(part.points,true);
  if(state.cut.length)drawPolygon(state.cut,false);
  if(drag?.kind==='draw-bone'){
    const {start,current:end}=drag;drawPolygon([start,end],false);
    ctx.fillStyle='#ffd1ab';ctx.font=`${12/state.zoom}px sans-serif`;
    ctx.fillText(`${Math.round(Math.hypot(end.x-start.x,end.y-start.y))} px`,end.x+8/state.zoom,end.y-6/state.zoom);
  }
  if(meshFrame)stageMesh.overlay(ctx,meshFrame);
  ctx.restore();$('zoomLabel').textContent=Math.round(state.zoom*100)+'%';
  for(const id of ['bones','mesh','bg']){const el=$(id+'Toggle'),on=id==='bg'?state.checker:state[id];el.classList.toggle('active',on);el.setAttribute('aria-pressed',String(on));}
  if(globalThis.kuroBenchmark)performance.measure('kuro.canvas',{start:canvasStart});
}
function drawEditorSelection(current,selectedLayers){
  const effective=transformSelection(project,selectedNodeIds(),state.selected);
  const frame=poseGeometry(current,selectedLayers),gizmo=activeGizmo(current,frame.matrices);
  for(const id of selectedNodeIds())drawSelectionOverlay(ctx,selectionGeometry(project,current,id,id===state.selected?state.selectedLayer:null,frame),{zoom:state.zoom,tool:state.tool,stage:state.stage,primary:id===(state.stage==='rig'?state.selected:effective.primary),showBones:state.bones,showOrigin:!gizmo||id!==effective.primary});
  drawGizmo(ctx,gizmo,{hover:state.gizmoHover,active:drag?.handle});
  if(drag?.kind==='box'){const a=drag.start,b=drag.current;ctx.fillStyle='#e8b18a18';ctx.strokeStyle='#e8b18a';ctx.lineWidth=1/state.zoom;ctx.setLineDash([4/state.zoom,3/state.zoom]);ctx.fillRect(a.x,a.y,b.x-a.x,b.y-a.y);ctx.strokeRect(a.x,a.y,b.x-a.x,b.y-a.y);ctx.setLineDash([]);}
}
function drawPolygon(points,closed){
  ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));if(closed)ctx.closePath();
  ctx.strokeStyle='#f2ae8c';ctx.lineWidth=1.5/state.zoom;ctx.fillStyle='#f2ae8c20';if(closed)ctx.fill();ctx.stroke();
  for(const p of points){ctx.fillStyle='#f2ae8c';ctx.beginPath();ctx.arc(p.x,p.y,3/state.zoom,0,Math.PI*2);ctx.fill();}
}
function nearestBone(p,current){
  let best=null;const matrices=computeBoneMatrices(project,current);
  for(const b of project.bones){
    if(!inAppearance(b,current[wardrobeFrame]?.appearance||project.appearance)||b.visible===false&&b.id!==state.selected)continue;const w=getBoneWorld(project,current,b.id,matrices);if(!w)continue;
    if(b.kind&&b.kind!=='bone'){const d=Math.hypot(p.x-w.x,p.y-w.y)*state.zoom;if(d<17&&(!best||d<best.d))best={b,w,d,tip:false};continue;}
    const length=(w.tipX-w.x)**2+(w.tipY-w.y)**2;
    const t=length?clamp(((p.x-w.x)*(w.tipX-w.x)+(p.y-w.y)*(w.tipY-w.y))/length,0,1):0;
    const d=Math.hypot(p.x-w.x-(w.tipX-w.x)*t,p.y-w.y-(w.tipY-w.y)*t)*state.zoom;
    if(d<17&&(!best||d<best.d))best={b,w,d,tip:Math.hypot(p.x-w.tipX,p.y-w.tipY)<Math.hypot(p.x-w.x,p.y-w.y)};
  }return best;
}
function sceneHit(p,{deep=false}={}){
  const current=pose();
  const transformable=state.stage!=='rig'&&!state.inspectLayer;
  const ids=selectedNodeIds(),effective=transformSelection(project,ids,state.selected);
  const selected=transformable?project.bones.find(node=>node.id===effective.primary)||bone():bone(),pivot=getBoneWorld(project,current,selected.id);
  const gizmo=activeGizmo(current),handle=!deep&&hitGizmo(gizmo,p);
  if(handle)return{b:selected,w:pivot,tip:false,gizmo,handle};
  const touched=hitLayer(p,current),near=nearestBone(p,current);
  // Visible controls take precedence. When all controls are hidden, only the
  // current selection's drawn handle can intercept artwork picking.
  if(near&&(!deep||!touched)&&(state.stage==='rig'||state.bones||pivot&&near.b.id===selected.id&&Math.hypot(p.x-pivot.x,p.y-pivot.y)*state.zoom<8))return{...near,layer:touched?.bone===near.b.id?touched:project.layers?.find(l=>l.bone===near.b.id&&!l.carrier)};
  if(touched){
    let b=project.bones.find(b=>b.id===touched.bone);
    if(!deep&&!state.inspectLayer&&state.stage!=='rig'){
      if(b.instanceOwner)b=project.bones.find(node=>node.id===b.instanceOwner)||b;
      const group=effective.roots.map(id=>project.bones.find(node=>node.id===id)).find(node=>node.kind==='group'&&!node.instanceOwner&&subtree(project,node.id).has(b.id));
      if(group)b=group;
    }
    return{b,w:getBoneWorld(project,current,b.id),tip:false,layer:b.id===touched.bone?touched:null};
  }
  if(near&&['emitter','trail','anchor','group'].includes(near.b.kind))return near;
  return state.bones||state.stage==='rig'?near:null;
}
function selectNodes(ids,{primary,refresh:render=true,reveal=false,layerId}={}){
  numericScrubber?.cancel('selection-change');setNodeSelection(project,state,ids,{primary});timeline.clearKeys();state.cut=[];state.isolate=false;state.inspectLayer=false;state.right='properties';state.playing=false;
  const owned=project.layers?.find(l=>l.id===layerId&&l.bone===state.selected)||project.layers?.find(l=>l.bone===state.selected&&!l.carrier);
  state.selectedLayer=owned?.id||null;
  if(reveal&&state.selected)desk.reveal(state.selected);
  if(render)refresh();return state.selectedIds;
}
function selectNode(id,layerId){
  if(!project.bones.some(b=>b.id===id))return;
  selectNodes([id],{primary:id,layerId});state.selectionAnchor=id;
}
function selectLayers(ids,{primary,refresh:render=true}={}){
  numericScrubber?.cancel('selection-change');setLayerSelection(project,state,ids,{primary});timeline.clearKeys();state.cut=[];state.isolate=false;state.inspectLayer=true;state.right='properties';state.playing=false;
  if(state.stage==='assets'&&!['select','pan'].includes(state.tool))state.tool='select';
  if(render)refresh();return state.selectedLayerIds;
}
function selectFromTree(id,e,layerId){
  if(layerId){
    const visible=[...$('treeList').querySelectorAll('[data-layer]')].filter(row=>row.getClientRects().length).map(row=>row.dataset.layer);
    const ids=clickedSelection(selectedLayerIds(),layerId,{toggle:e.ctrlKey||e.metaKey,range:e.shiftKey,anchor:state.layerSelectionAnchor,visible});
    selectLayers(ids,{primary:layerId});if(!e.shiftKey)state.layerSelectionAnchor=state.selectedLayer;
    $('treeList').querySelector('[aria-selected="true"][tabindex="0"]')?.focus({preventScroll:true});return;
  }
  const visible=[...$('treeList').querySelectorAll('[data-bone],[data-layer]')].filter(row=>row.getClientRects().length).map(row=>row.dataset.bone||project.layers.find(l=>l.id===row.dataset.layer)?.bone).filter(Boolean);
  const ids=clickedSelection(selectedNodeIds(),id,{toggle:e.ctrlKey||e.metaKey,range:e.shiftKey,anchor:state.selectionAnchor,visible});
  selectNodes(ids,{primary:id,layerId});if(!e.shiftKey)state.selectionAnchor=state.selected;
  $('treeList').querySelector('[aria-selected="true"][tabindex="0"]')?.focus({preventScroll:true});
}
function boxSelection(a,b){
  const left=Math.min(a.x,b.x),right=Math.max(a.x,b.x),top=Math.min(a.y,b.y),bottom=Math.max(a.y,b.y),current=pose();
  const frame=poseGeometry(current);
  return project.bones.filter(n=>n.parent&&!n.instanceOwner).filter(n=>{
    const geometry=selectionGeometry(project,current,n.id,null,frame);if(!geometry)return false;
    const own=geometry.outlines.filter(out=>project.layers?.find(l=>l.id===out.id)?.bone===n.id),points=own.flatMap(out=>out.points);
    if(points.length){const xs=points.map(p=>p.x),ys=points.map(p=>p.y);return Math.max(...xs)>=left&&Math.min(...xs)<=right&&Math.max(...ys)>=top&&Math.min(...ys)<=bottom;}
    if(n.kind==='group'||n.visible===false)return false;
    const w=geometry.world;return w.x>=left&&w.x<=right&&w.y>=top&&w.y<=bottom;
  }).map(n=>n.id);
}
function sceneContextMenu(e){
  e.preventDefault();if(drag)return;
  canvas.focus({preventScroll:true});
  const hit=sceneHit(screenPoint(e.clientX,e.clientY));
  if(hit){
    if(!selectedNodeIds().includes(hit.b.id))selectNode(hit.b.id,hit.layer?.id);
    const editable=state.stage==='animate'&&!hit.b.locked&&!hit.b.instanceOwner&&!hasAutomaticContact(hit.b.id);
    desk.context(hit.b.id,{x:e.clientX,y:e.clientY},[
      {label:'聚焦选中节点',shortcut:'F',action:frameSelection},
      {label:'记录当前姿势',shortcut:'K',disabled:!editable,action:()=>setKey()},
      {label:'查看全部场景',shortcut:'Home',action:fit}
    ]);return;
  }
  openContextMenu({x:e.clientX,y:e.clientY,label:'场景画布',items:[
    {label:state.playing?'暂停预览':'播放预览',shortcut:'Space',action:togglePlay},
    {label:'聚焦选中节点',shortcut:'F',action:frameSelection},
    {label:'查看全部场景',shortcut:'Home',action:fit},
    {separator:true},
    {label:'添加节点…',action:()=>desk.nodeDialog()},
    {label:'添加粒子 / 刀光…',disabled:!isLayered(),action:()=>fx.addDialog()},
    {label:'打开资源库',action:()=>workspace.focusPanel('resources')},
    {separator:true},
    {label:state.bones?'隐藏其他骨骼':'显示全部骨骼',action:()=>{state.bones=!state.bones;draw();}},
    {label:state.checker?'关闭透明棋盘':'显示透明棋盘',action:()=>{state.checker=!state.checker;draw();}}
  ]});
}
function setTool(tool){
  if(['move','rotate','scale'].includes(tool)&&(state.stage==='rig'||state.inspectLayer)){toast(state.inspectLayer?'返回节点后可操作整个分支。':'请先完成骨骼绑定工具。');return;}
  if(tool==='weights'){
    workspace.focusPanel('skin');
    const target=layer()||project.layers.find(l=>l.bone===state.selected&&!l.carrier)||project.layers.find(l=>!l.carrier&&!project.textures?.[l.texture]?.placeholder);
    if(target?.skin){state.selectedLayer=target.id;state.tool='weights';state.playing=false;refresh();}
    return;
  }
  if(!['select','move','rotate','scale','pan'].includes(tool))discardPosePreview();
  numericScrubber?.cancel('tool-change');state.tool=tool;state.playing=false;
  if(tool==='cut'){state.stage='assets';state.autoKey=false;state.right='properties';state.tree='bones';state.inspectLayer=true;state.time=0;}
  refresh();
}
function setStage(stage){
  if(stage==='states'){state.right='appearance';refresh();return;}
  if(stage==='animate'&&!state.autoKey)stage='preview';
  numericScrubber?.cancel('context-change');if(stage!==state.stage)discardPosePreview(false);
  timeline.clearKeys();state.stage=stage;state.playing=false;state.cut=[];state.tool=stage==='rig'?'select':'move';
  state.right='properties';state.inspectLayer=false;state.isolate=false;state.tree='bones';clearLayerSelection(state);
  if(stage==='rig'||stage==='assets')state.autoKey=false;
  refresh();
}
function ensureAnimationContext(){
  if(state.stage==='animate')return;
  numericScrubber?.cancel('animation-change');state.stage='animate';state.inspectLayer=false;state.isolate=false;
  if(!['select','move','rotate','scale','pan'].includes(state.tool))state.tool='move';
  state.cut=[];state.right='properties';
}
function seek(t){
  numericScrubber?.cancel('time-change');
  if(Math.abs(t-state.time)>1e-8)discardPosePreview(false);
  const target=state.autoKey?'animate':'preview',changed=state.stage!==target;
  state.stage=target;state.inspectLayer=false;state.isolate=false;state.cut=[];
  if(!['select','move','rotate','scale','pan'].includes(state.tool))state.tool='move';
  state.time=clamp(t,0,animation().duration);state.playing=false;state.playback?.seek(project,animation(),state.time);
  if(state.transitionSession)state.transitionSession.previewActive=false;
  if(changed)refresh();else{draw();updateTimelinePosition();}
}
function updateTransformInputs(){
  if(!numericScrubber?.active&&state.selectedIds?.length>1)multiInspector.tick(displayedFrame);
  const frame=displayedFrame,badge=$('transformTime');
  if(!badge||!isAnimationPreview()||frame?.project!==project||frame.animation!==animation()||frame.time!==state.time||numericScrubber?.active||!isSpatialNode(bone()))return;
  const value=getNodeLocalTransform(project,bone().id,{displayPose:frame.pose});
  value.opacity=frame.pose[bone().id]?.opacity??1;
  for(const [id,key]of Object.entries(nodeFields)){
    const input=$(id),text=String(num(value[key]*(['sx','sy','opacity'].includes(key)?100:1)));
    if(input)poseKeyState(input,bone().id,key);
    if(input&&input!==document.activeElement&&input.value!==text)input.value=text;
  }
  const stamp=(frame.transition!=null?'过渡 '+Math.round(frame.transition*100)+'% · ':frame.overlay?'叠加 · ':'')+frame.time.toFixed(2)+' s';
  if(badge.textContent!==stamp)badge.textContent=stamp;
}
function updateTimelinePosition(){
  imageDesk.tick();
  timeline.position();updateTransport();if(!$('propertyAnimationPanel').hidden)propertyDesk?.tick();
  const label=$('editingContext').querySelector('.write-time');if(label&&isAnimationPreview())label.textContent=animation().name+' · '+state.time.toFixed(2)+' s';
}
function writePoseKey(id,time,values){
  const a=animation();a.tracks[id]??=[];
  let key=a.tracks[id].find(k=>k.time===time)||a.tracks[id].find(k=>Math.abs(k.time-time)<1e-5);
  if(!key){key={time,rotation:0,x:0,y:0,easing:'smooth'};a.tracks[id].push(key);}
  if(key.channels)key.channels=[...new Set([...keyedFields(key),...keyedFields(values)])];
  Object.assign(key,values);a.tracks[id].sort((a,b)=>a.time-b.time);
}
function activeGizmo(current=pose(),matrices=null){
  if(state.stage==='rig'||state.inspectLayer||!state.selected)return null;
  const effective=transformSelection(project,selectedNodeIds(),state.selected),node=project.bones.find(n=>n.id===effective.primary);
  if(!node)return null;
  return getGizmo({tool:state.tool,world:getBoneWorld(project,current,node.id,matrices),zoom:state.zoom,locked:node.locked||node.instanceOwner});
}
function startNodeDrag(start,hit,previousSelection){
  if(!canEdit())return;
  try{
    prepareTransformEdit();
    const selection=selectedNodeIds(),effective=transformSelection(project,selection,state.selected);
    assertCanTransformNodes(project,selection);
    const ids=effective.roots;
    const recording=state.autoKey&&state.stage==='animate';if(recording&&!requirePoseEdit(ids))return;
    const initial=pose(),world=getBoneWorld(project,initial,effective.primary);
    if(!world)return;
    const pivot={x:world.x,y:world.y},operation=state.tool;
    const vector=(recording?localPoseDelta:localSetupVector)(project,initial,effective.primary,start.x-pivot.x,start.y-pivot.y);
    const gizmo=getGizmo({tool:operation,world,zoom:state.zoom}),handle=hit.handle||(operation==='rotate'?'rotate':'xy');
    if(!gizmo)return;
    const scales=ids.map(id=>recording?initial[id]:getNodeSetupTransform(project,id));
    const limits=Object.fromEntries(['sx','sy'].map(key=>[key,{min:Math.max(...scales.map(v=>.001/(v[key]??1))),max:Math.min(...scales.map(v=>100/(v[key]??1)))}]));
    drag={kind:recording?'pose':'scene',previousSelection,...gestureSnapshot(),projectRef:project,revision:state.revision,clipId:state.animation,time:state.time,stage:state.stage,
      start,changed:false,ids,initial,primary:effective.primary,pivot,operation,gizmo,handle,limits,angle:Math.atan2(vector.y,vector.x),
      autoKey:recording,previewBefore:posePreview.capture(),last:{dx:0,dy:0,rotation:0,sx:1,sy:1}};
  }catch(error){toast(error.message,true);}
}
function boundedGizmoGesture(active,point,event,angle){
  const value=gizmoGesture(active.gizmo,active.handle,active.start,point,{snap:event.ctrlKey||event.metaKey,constrain:event.shiftKey,angle,previousRotation:active.last.rotation});
  if(active.operation==='scale'&&active.handle==='xy'){const factor=clamp(value.sx,Math.max(active.limits.sx.min,active.limits.sy.min),Math.min(active.limits.sx.max,active.limits.sy.max));value.sx=factor;value.sy=factor;}
  else for(const key of ['sx','sy'])value[key]=clamp(value[key],active.limits[key].min,active.limits[key].max);
  return value;
}
canvas.addEventListener('pointerdown',e=>{
  if(e.button===2)return;e.preventDefault();canvas.focus();canvas.setPointerCapture(e.pointerId);
  closeContextMenu({restoreFocus:false});const p=screenPoint(e.clientX,e.clientY);
  if(state.tool==='pan'||e.button===1){drag={kind:'pan',x:e.clientX,y:e.clientY,panX:state.panX,panY:state.panY};return;}
  if(state.tool==='draw-bone'&&state.stage==='rig'){
    if(!canEdit())return;
    const parent=state.selected||presetRoot(project).id,last=parent===state.chainEnd&&getBoneWorld(project,pose(),parent);
    drag={kind:'draw-bone',parent,start:last?{x:last.tipX,y:last.tipY}:p,current:p,projectRef:project,revision:state.revision};draw();return;
  }
  if(state.tool==='cut'){
    const last=state.cut.at(-1),first=state.cut[0],near=q=>q&&Math.hypot(q.x-p.x,q.y-p.y)*state.zoom<5;
    if(state.cut.length>=3&&(near(first)||near(last))){finishCut();return;}
    if(!near(last))state.cut.push(p);draw();return;
  }
  if(state.tool==='weights'){
    if(!canEdit()){toast('当前文档暂时不可编辑。',true);return;}
    const target=layer()||project.layers.find(l=>l.bone===state.selected&&l.skin&&!l.carrier)||project.layers.find(l=>l.skin&&!l.carrier&&!l.locked&&!l.instanceOwner);
    if(!target||!target.skin||target.locked||target.instanceOwner){toast('请先在蒙皮窗口中为目标图片启用柔性网格。',true);openSkinWorkspace();return;}
    const validControllers=listSkinInfluenceNodes(project,target);
    const preferredBone=state.weightBrush?.boneId&&validControllers.some(n=>n.id===state.weightBrush.boneId)?state.weightBrush.boneId
      :(validControllers.some(n=>n.id===state.selected)?state.selected:target.bone);
    const fallbackBone=preferredBone===target.bone?(validControllers.find(n=>n.id!==target.bone)?.id||target.bone):target.bone;
    const poseSnap=pose();
    const uv=layerUV(project,poseSnap,target,p);
    drag={...gestureSnapshot(),projectRef:project,revision:state.revision,clipId:state.animation,time:state.time,stage:state.stage,start:p,changed:false,
      kind:'weights',layerId:target.id,boneId:preferredBone,fallbackBone,poseSnap,prevUV:uv||null,shiftKey:e.shiftKey};
    if(uv){
      const liveLayer=project.layers.find(l=>l.id===target.id);
      const rad=Math.max(2,Math.min(liveLayer.width,liveLayer.height)*clamp(Number(state.weightBrush?.radius)||22,3,80)/100);
      liveLayer.skin=paintSkin(liveLayer.skin,{u:uv.u,v:uv.v,width:liveLayer.width,height:liveLayer.height,strength:clamp(Number(state.weightBrush?.power)||35,1,100)/100,radius:rad,bone:preferredBone,mode:e.shiftKey?'erase':(state.weightBrush?.mode||'add'),fallback:fallbackBone});
      drag.changed=true;draw();
    }
    return;
  }
  timeline.clearKeys();const hit=sceneHit(p,{deep:e.altKey}),touched=hit?.layer,ids=selectedNodeIds();
  if(!hit){drag={kind:'box',start:p,current:p,previous:[...ids],additive:e.ctrlKey||e.metaKey||e.shiftKey,changed:false};draw();return;}
  const previousSelection=!state.inspectLayer&&ids.length>1&&ids.includes(hit.b.id)&&hit.b.id!==state.selected?
    {ids,primary:state.selected,anchor:state.selectionAnchor,layerId:state.selectedLayer}:null;
  if(state.stage==='assets'&&state.inspectLayer&&touched){
    const layerIds=selectedLayerIds();
    if(e.ctrlKey||e.metaKey){selectLayers(clickedSelection(layerIds,touched.id,{toggle:true}),{primary:touched.id});return;}
    selectLayers(layerIds.includes(touched.id)?layerIds:[touched.id],{primary:touched.id,refresh:false});
  }else{
  if(e.ctrlKey||e.metaKey){selectNodes(clickedSelection(ids,hit.b.id,{toggle:true}),{primary:hit.b.id,layerId:touched?.id});state.selectionAnchor=state.selected;return;}
  if(!ids.includes(hit.b.id))selectNodes([hit.b.id],{primary:hit.b.id,layerId:touched?.id,refresh:false});
  else if(touched&&state.layerSelectionSource==='layers')selectLayers(selectedLayerIds().includes(touched.id)?selectedLayerIds():[touched.id],{primary:touched.id,refresh:false});
  else selectNodes(ids,{primary:hit.b.id,layerId:touched?.id,refresh:false});
  }
  state.playing=false;state.right='properties';state.selectionAnchor=hit.b.id;
  if(state.tool==='select'&&state.stage!=='rig'&&!state.inspectLayer){refresh();return;}
  const selected=selectedNodeIds(),context={projectRef:project,revision:state.revision,clipId:state.animation,time:state.time,stage:state.stage,start:p,changed:false};
  // Check every selected node before a preview gesture or parent/child reduction.
  if(selected.some(id=>{const n=project.bones.find(b=>b.id===id);return n?.locked||n?.instanceOwner;})||!canEdit()){refresh();toast('选择中有锁定或引用节点，不能拖动。');return;}
  if(isAnimationPreview()&&!state.autoKey){
    drag={kind:'preview-gesture',previousSelection,start:p,hit,projectRef:project,revision:state.revision,selected:state.selected,time:state.time};refresh();return;
  }
  if(state.stage==='assets'&&isLayered()){
    if(!state.inspectLayer){startNodeDrag(p,hit,previousSelection);refresh();return;}
    const affected=new Set(selected.flatMap(id=>[...subtree(project,id)]));
    const layerIds=selectedLayerIds(),layers=state.layerSelectionSource==='layers'?project.layers.filter(l=>layerIds.includes(l.id)):project.layers.filter(l=>affected.has(l.bone)&&!l.carrier);
    if(layers.some(l=>l.locked||l.instanceOwner)){refresh();toast('选择中有锁定或引用图层。');return;}
    if(layers.length){drag={...context,...gestureSnapshot(),kind:'layer',initial:pose(),layers:layers.map(l=>({id:l.id,bone:l.bone,x:l.x,y:l.y}))};refresh();return;}
  }
  if(state.stage==='assets'){refresh();return;}
  if(state.stage==='rig'){
    if(selected.some(id=>(project.bones.find(n=>n.id===id)?.kind||'bone')!=='bone')){refresh();toast('绑定工具仅调整骨骼；其他节点请返回预设编辑。');return;}
    if(selected.some(id=>project.bones.find(n=>n.id===id)?.sceneInstance)){refresh();toast('实例根节点请在动画模式调整。');return;}
    drag={...context,...gestureSnapshot(),kind:'bind',initial:pose(),id:hit.b.id,tip:hit.tip&&selected.length===1,binds:selected.map(id=>{const n=project.bones.find(b=>b.id===id);return{id,x:n.x,y:n.y,tipX:n.tipX,tipY:n.tipY};})};refresh();return;
  }
  startNodeDrag(p,hit,previousSelection);refresh();
});
canvas.addEventListener('pointermove',e=>{
  const p=screenPoint(e.clientX,e.clientY);
  if(!drag){const hover=hitGizmo(activeGizmo(),p);if(hover!==state.gizmoHover){state.gizmoHover=hover;canvas.style.cursor=hover?'move':'';draw();}return;}
  if(drag.kind==='preview-gesture'){
    if(drag.projectRef!==project||drag.revision!==state.revision||drag.selected!==state.selected||drag.time!==state.time){cancelCanvasDrag();return;}
    if(Math.hypot(p.x-drag.start.x,p.y-drag.start.y)*state.zoom<3)return;
    const pending=drag;drag=null;startNodeDrag(pending.start,pending.hit,pending.previousSelection);renderRight();renderEditingContext();if(!drag)return;
  }
  if(drag.kind==='pan'){state.panX=drag.panX+e.clientX-drag.x;state.panY=drag.panY+e.clientY-drag.y;draw();return;}
  if(drag.kind==='draw-bone'){
    const {start}=drag,dx=p.x-start.x,dy=p.y-start.y,r=Math.hypot(dx,dy),a=Math.round(Math.atan2(dy,dx)*12/Math.PI)*Math.PI/12;
    drag.current=e.shiftKey?{x:start.x+r*Math.cos(a),y:start.y+r*Math.sin(a)}:p;draw();return;
  }
  if(drag.kind==='box'){drag.current=p;drag.changed=Math.hypot(p.x-drag.start.x,p.y-drag.start.y)*state.zoom>=3;draw();return;}
  if(!canEdit()||drag.projectRef!==project||drag.revision!==state.revision||drag.clipId!==state.animation||drag.stage!==state.stage||drag.time!==state.time){cancelCanvasDrag();return;}
  if(!drag.changed&&Math.hypot(p.x-drag.start.x,p.y-drag.start.y)*state.zoom<3)return;
  const dx=p.x-drag.start.x,dy=p.y-drag.start.y;
  if(drag.kind==='scene'){
    try{
      const vector=localSetupVector(drag.before,drag.initial,drag.primary,p.x-drag.pivot.x,p.y-drag.pivot.y);
      const angle=(Math.atan2(vector.y,vector.x)-drag.angle)*180/Math.PI;
      const next=boundedGizmoGesture(drag,p,e,angle),last=drag.last;
      transformSceneNodes(project,drag.ids,{dx:next.dx-last.dx,dy:next.dy-last.dy,rotation:next.rotation-last.rotation,sx:next.sx/last.sx,sy:next.sy/last.sy});
      drag.last=next;drag.changed=true;draw();
    }
    catch(error){cancelCanvasDrag();toast(error.message,true);}return;
  }
  if(drag.kind==='layer'){
    try{for(const before of drag.layers){const l=project.layers.find(l=>l.id===before.id),delta=localAttachmentDelta(project,drag.initial,before.bone,dx,dy);l.x=num(before.x+delta.x);l.y=num(before.y+delta.y);}drag.changed=true;draw();}
    catch(error){cancelCanvasDrag();toast(error.message,true);}return;
  }
  if(drag.kind==='bind'){
    try{for(const before of drag.binds){const b=project.bones.find(n=>n.id===before.id),delta=(drag.tip?localAttachmentDelta:localSetupVector)(drag.before,drag.initial,b.id,dx,dy);if(drag.tip){b.tipX=num(before.tipX+delta.x);b.tipY=num(before.tipY+delta.y);}else{b.x=num(before.x+delta.x);b.y=num(before.y+delta.y);}}drag.changed=true;draw();}
    catch(error){cancelCanvasDrag();toast(error.message,true);}return;
  }
  if(drag.kind==='weights'){
    try{
      const liveLayer=project.layers.find(l=>l.id===drag.layerId);
      if(!liveLayer?.skin){cancelCanvasDrag();return;}
      const uv=layerUV(project,drag.poseSnap,liveLayer,p);
      if(!uv)return;
      const prev=drag.prevUV||uv;
      const rad=Math.max(2,Math.min(liveLayer.width,liveLayer.height)*clamp(Number(state.weightBrush?.radius)||22,3,80)/100);
      const dist=Math.hypot((uv.u-prev.u)*liveLayer.width,(uv.v-prev.v)*liveLayer.height);
      const steps=clamp(Math.ceil(dist/(rad*.35)),1,32);
      for(let i=1;i<=steps;i++){
        liveLayer.skin=paintSkin(liveLayer.skin,{
          u:prev.u+(uv.u-prev.u)*i/steps,v:prev.v+(uv.v-prev.v)*i/steps,
          width:liveLayer.width,height:liveLayer.height,
          strength:clamp(Number(state.weightBrush?.power)||35,1,100)/100,radius:rad,
          bone:drag.boneId,mode:e.shiftKey?'erase':(state.weightBrush?.mode||'add'),fallback:drag.fallbackBone
        });
      }
      drag.prevUV=uv;drag.changed=true;draw();
    }catch(error){cancelCanvasDrag();toast(error.message,true);}
    return;
  }
  if(drag.kind==='pose'){
    if(!canEditPose(state.stage)){cancelCanvasDrag();return;}
    try{
      const vector=localPoseDelta(project,drag.initial,drag.primary,p.x-drag.pivot.x,p.y-drag.pivot.y),angle=(Math.atan2(vector.y,vector.x)-drag.angle)*180/Math.PI;
      const transform=boundedGizmoGesture(drag,p,e,angle);drag.last=transform;
      for(const id of drag.ids){
        const initial=drag.initial[id],delta=localPoseDelta(project,drag.initial,id,transform.dx,transform.dy);
        const values=drag.operation==='scale'?{...initial,sx:(initial.sx??1)*transform.sx,sy:(initial.sy??1)*transform.sy}:drag.operation==='rotate'?{...initial,rotation:num((initial.rotation||0)+transform.rotation)}:{...initial,x:num((initial.x||0)+delta.x),y:num((initial.y||0)+delta.y)};
        if(drag.autoKey)writePoseKey(id,drag.time,values);else posePreview.update(poseContext(),id,values);
      }
      drag.changed=true;renderPoseControls();draw();
    }catch(error){cancelCanvasDrag();toast(error.message,true);}
  }
});
function endCanvasDrag(){
  if(!drag)return;
  if(drag.kind==='draw-bone'){
    const {parent,start,current,projectRef,revision}=drag;drag=null;
    if(project!==projectRef||state.revision!==revision||state.tool!=='draw-bone'||Math.hypot(current.x-start.x,current.y-start.y)*state.zoom<3){draw();return;}
    let id;
    if(commit('绘制骨骼',p=>{id=drawBone(p,parent,start,current).id;})){state.chainEnd=id;selectNode(id);}
    else draw();return;
  }
  if(drag.kind==='pan'){
    if(state.panX!==drag.panX||state.panY!==drag.panY)state.manualView=true;
    drag=null;return;
  }
  if(drag.kind==='preview-gesture'){drag=null;refresh();return;}
  if(drag.kind==='box'){const ids=drag.changed?boxSelection(drag.start,drag.current):[];const next=drag.additive?[...new Set([...drag.previous,...ids])]:ids;drag=null;selectNodes(next,{primary:next.at(-1)});return;}
  if(drag.before&&(drag.projectRef!==project||drag.revision!==state.revision||drag.clipId!==state.animation||drag.stage!==state.stage||drag.time!==state.time)){cancelCanvasDrag();return;}
  const active=drag;drag=null;
  try{
    if(active.kind==='pose'&&active.changed&&active.autoKey&&animation().contactConstraints?.length)project=rebakeContacts(project,animation().id);
    if(active.changed&&['bind','weights','layer','scene','pose'].includes(active.kind)&&(active.kind!=='pose'||active.autoKey)){const errors=validateProject(project);if(errors.length)throw Error(errors[0]);}
    if(['bind','weights','layer','scene'].includes(active.kind)&&active.changed||active.kind==='pose'&&active.changed&&active.autoKey)
      return record({pose:'拖动姿势',bind:'调整关节',weights:'涂抹权重',layer:'移动图层',scene:'调整初始变换'}[active.kind],active.before,undefined,undefined,active.kind==='pose');
  }catch(error){restoreGesture(active);toast(error.message,true);}
  refresh();
}
function cancelCanvasDrag(){
  if(!drag)return;
  if(drag.kind==='pan'){state.panX=drag.panX;state.panY=drag.panY;drag=null;draw();return;}
  const previous=drag.projectRef===project&&drag.revision===state.revision&&drag.previousSelection;
  if(drag.kind==='pose'&&!drag.autoKey)posePreview.restore(drag.previewBefore);
  else if(drag.before&&drag.projectRef===project&&drag.revision===state.revision)restoreGesture(drag);
  drag=null;
  if(previous){
    selectNodes(previous.ids,{primary:previous.primary,layerId:previous.layerId,refresh:false});
    state.selectionAnchor=previous.anchor;
  }
  refresh();
}
canvas.addEventListener('pointerup',endCanvasDrag);canvas.addEventListener('pointercancel',cancelCanvasDrag);
window.addEventListener('blur',cancelCanvasDrag);
canvas.addEventListener('dblclick',()=>{if(state.tool==='cut')finishCut();});
canvas.addEventListener('contextmenu',sceneContextMenu);
function zoomAt(factor,x,y){
  const rect=canvas.getBoundingClientRect();
  x??=rect.left+rect.width/2;y??=rect.top+rect.height/2;
  const before=screenPoint(x,y);
  state.manualView=true;
  state.zoom=clamp(state.zoom*factor,.06,3);
  const after=screenPoint(x,y);
  state.panX+=(after.x-before.x)*state.zoom;state.panY+=(after.y-before.y)*state.zoom;draw();
}
canvas.addEventListener('wheel',e=>{e.preventDefault();zoomAt(Math.exp(-e.deltaY*.001),e.clientX,e.clientY);},{passive:false});
function finishCut(){
  if(state.cut.length<3){toast('至少需要 3 个点');return;}
  cutLayerSelection();
}
async function cutLayerSelection(){
  if(state.cutting)return;
  const selected=layer();if(!selected){toast('请先选择需要拆分的图层');return;}
  if(selected.locked){toast('图层已锁定',true);return;}
  const operation=captureContext(),before=clone(project),points=clone(state.cut);state.cutting=true;
  try{
    const result=await splitLayerByPolygon(project,selected.id,points,textureImages,{name:selected.name+' · 部件',newBone:true});
    const nextTextures=Object.fromEntries(await Promise.all(Object.entries(result.project.textures).map(async([id,texture])=>[id,await loadImage(texture.src)])));
    if(!contextIsCurrent(operation))throw new Error('工程已改变，请重新圈选');
    project=result.project;textureImages=nextTextures;state.cut=[];state.selectedLayer=result.selectedLayerId;state.selected=project.layers.find(l=>l.id===result.selectedLayerId).bone;
    state.cutRemainderId=result.remainderLayerId;state.tool='select';state.isolate=false;
    record('从原画拆出部件',before);toast('部件已拆出，剩余像素也已保留；可以继续拆余片');
  }catch(error){toast(error.message,true);}finally{state.cutting=false;}
}

function inside(p,points){let yes=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const a=points[i],b=points[j];if(((a.y>p.y)!==(b.y>p.y))&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)yes=!yes;}return yes;}

let trackDrag=null;
let gridSaveQueued=false;
function persistTimelineView(){
  if(gridSaveQueued||!projectController?.ready||!canEdit())return;
  gridSaveQueued=true;
  queueMicrotask(()=>{
    gridSaveQueued=false;
    if(!canEdit()||trackDrag||drag||numericTransaction)return;
    void projectController.persistDraft().catch(persistenceFailure);
  });
}
function boneBatchTool(open){
  stopForDialog();
  const current=project;
  open({project,ids:selectedNodeIds(),modal,field,esc,close:closeDialog,toast,
    commit:(label,fn)=>current===project&&commit(label,fn)});
}
function installMotionCopy(source,result,name,label){
  let id;
  if(commit(label,p=>{id=addBakedClip(p,source,result.clip,name);})){
    closeDialog();state.animation=id;timeline.reset();seek(0);refresh();
    return true;
  }
  return false;
}
function chainDesk(){
  stopForDialog();
  const ctx=captureContext(),clip=animation(),time=state.time;
  const valid=()=>contextIsCurrent(ctx)&&clip===animation()&&time===state.time&&canEdit();
  try{
    openChainDesk({project,clip,time,id:state.selected,modal,close:closeDialog,field,esc,
      resources:{image,textureImages,appearanceImages:appearances},
      bake:(result,name)=>{
        if(!valid())throw Error('动作已改变，请重新打开工具。');
        if(installMotionCopy(clip,result,name,'烘焙关节约束'))toast('已采样 '+result.samples+' 帧 · IK 最大偏差 '+num(result.maxReachError)+' px');
      },
      apply:edits=>{
        if(!valid()){toast('动作已改变，请重新打开工具。',true);return false;}
        ensureAnimationContext();
        return editCommands(edits,'记录关节姿势');
      }});
  }catch(e){toast(e.message,true);}
}
function openArmIK(){
  const lower=bone(),upper=project.bones.find(n=>n.id===lower?.parent),a=animation(),t=state.time;
  if(![upper,lower].every(n=>n&&(n.kind||'bone')==='bone'&&!n.locked&&!n.instanceOwner)||hiddenNodeIds(project).has(lower.id))return toast('请选择两根相连可编辑骨骼中的下段。',true);
  stopForDialog();const id=lower.id,track=a.ikTargets?.[id],initial=sampleEditorPose(project,{...a,ikTargets:undefined},t);
  const w=getBoneWorld(project,initial,id),goal=track?sampleTarget(track.keys,t):{x:w.tipX,y:w.tipY,weight:1};
  const limits=track?.limits??[-180,180,-180,180];
  modal('双骨骼 IK',`<p class="help-text">${esc(upper.name)} → ${esc(lower.name)} · ${t.toFixed(3)} s · 目标使用场景坐标</p>
    <div class="property-grid">${field('目标 X','ikX',goal.x,.1)}${field('目标 Y','ikY',goal.y,.1)}${field('权重 %','ikMix',goal.weight*100)}
    <label class="field"><span>弯曲方向</span><select id="ikSide" class="input"><option value="1">正向</option><option value="-1">反向</option></select></label>
    ${limits.map((v,i)=>field(['上段下限 °','上段上限 °','下段下限 °','下段上限 °'][i],'ikLimit'+i,v)).join('')}</div>
    <p class="help-text" id="ikStatus"></p>${(track?.keys||[]).map((key,i)=>`<button class="btn secondary small" data-ikt="${i}">${num(key.time)} s · ${num(key.weight*100)}%</button>`).join('')}`,
    '<button class="btn secondary" id="ikRemove">删除当前键</button><button class="btn primary" id="ikRecord">记录目标和权重</button>');
  $('ikSide').value=String(track?.bend??1);
  const at=track?.keys.findIndex(k=>Math.abs(k.time-t)<1e-5)??-1;
  $('ikRemove').disabled=at<0;
  const value=id=>$(id).valueAsNumber;
  function write(remove){
    if(!canEdit()||animation()!==a)return;
    const key={time:t,x:value('ikX'),y:value('ikY'),weight:value('ikMix')/100},bend=+$('ikSide').value;
    if(!remove){
      if(![key.x,key.y,key.weight].every(Number.isFinite)||key.weight<0||key.weight>1){$('ikStatus').textContent='输入有效的坐标和 0–100% 权重。';return;}
      try{solveTwoBoneDetailed(project,initial,upper.id,id,key,bend);}catch(e){$('ikStatus').textContent=e.message;return;}
    }
    const ok=commit(remove?'删除 IK 键':'记录双骨骼 IK',p=>{
      const clip=p.animations.find(c=>c.id===a.id),tracks=clip.ikTargets??={},keys=tracks[id]?.keys||[];
      if(at>=0)keys.splice(at,1);
      if(!remove)keys.push(key);
      if(keys.length)tracks[id]={upper:upper.id,bend,keys:keys.sort((a,b)=>a.time-b.time),limits:limits.map((_,i)=>value('ikLimit'+i))};
      else delete tracks[id];
      if(!Object.keys(tracks).length)delete clip.ikTargets;
    },true);
    if(ok){closeDialog();seek(t);refresh();}
  }
  $('ikStatus').textContent='目标与权重按时间线性变化，角度范围和弯曲方向作用于整条约束。点击已有键可跳转。';
  $('ikRecord').onclick=()=>write(false);$('ikRemove').onclick=()=>write(true);
  for(const b of $('dialogRoot').querySelectorAll('[data-ikt]'))b.onclick=()=>{closeDialog();seek(track.keys[b.dataset.ikt].time);openArmIK();};
}
function openContacts(){
  state.playing=false;updateTransport();
  openRigTools({project,animationId:animation().id,selectedBone:state.selected,time:state.time,modal,closeDialog,toast,commit});
}
const timeline=createTimeline({controller:()=>projectController,state,project:()=>project,clip:animation,seek,refresh,updateTransport,editable:()=>canEdit()&&state.stage!=='rig',
  onViewChange:persistTimelineView,
  onImageDrop:(...args)=>imageDesk.drop(...args),onImageSelect:(...args)=>imageDesk.select(...args),
  onImageBlank:(...args)=>imageDesk.blank(...args),
  isImageDrag:()=>projectUI?.getDrag()?.kind==='texture',getTextureImages:()=>textureImages,
  edit:(next,label,previousTime,keysOnly)=>{if(!canEdit())return;ensureAnimationContext();const before=project;project=next;record(label,before,previousTime,undefined,keysOnly);},
  editSource:(id,location)=>scenes.openSource(id,location),commit:(label,fn)=>{ensureAnimationContext();return commit(label,fn);},commands:(edits,label,time)=>{ensureAnimationContext();return editCommands(edits,label,time);},toast,modal,closeDialog,rig:openContacts,onDrag:d=>trackDrag=d,insert:setKey});
const imageDesk=createImageDesk({modal,closeDialog,project:()=>project,animation,state,step:timeline.step,canEdit,commit,stop:stopForDialog,seek,ensureAnimationContext,refresh,bindNumeric,
  prepareEdit:()=>{stopForDialog();if(!state.autoKey&&isAnimationPreview()){posePreview.clear();state.stage='assets';}},
  displayedFrame:()=>displayedFrame?.project===project&&displayedFrame.animation===animation()&&displayedFrame.time===state.time?displayedFrame:null,
  captureContext,contextIsCurrent,imageFile,fileData,loadImage,install:installResourceChange,selectNodes,showInspector:()=>workspace.showPanel('inspector'),
  getProjectTexture,projectTextures:()=>projectController.getBrowserTextures(),droppedAssetId,toast,getTextureImage:id=>textureImages[id],menu:openContextMenu,
  saveTexture:id=>saveDialog({project:()=>project,stop:stopForDialog,modal,closeDialog,captureContext,contextIsCurrent,commit,toast,reveal:revealFxResource},'texture',id)});
const desk=assetDesk({project:()=>project,state,modal,closeDialog,beginProjectLoad,replaceProject,prepareImages,
  commit,refresh,fit,toast,fileData,loadImage,animation,stop:stopForDialog,creationDialog,captureContext,getSelectedIds:selectedNodeIds,selectNodes,
  onNewPreset:next=>next?.format?projectController.add(next,{untitled:true}):projectController.newPresetDialog(next||{}),
  onSaveBranch:(ids,opts={})=>projectController.saveBranch({ids:Array.isArray(ids)?ids:ids?[ids]:undefined,...opts}),
  onRevealSource:id=>{workspace.focusPanel('resources');projectUI.focusAsset(id);},onRelink:id=>projectController.relink(id),
  sceneAction:(action,id)=>{const node=project.bones.find(item=>item.id===id),root=node&&scenes.owner(node);if(!root)return;if(action==='settings')scenes.instanceDialog(root.sceneInstance.resourceId,root.id);else if(action==='source')scenes.openSource(root.sceneInstance.resourceId);},
  recordNew:(next,context,host,label)=>insertLayers(next,label,context,host,null,{preserveContext:true})});
function fxMaterialItems(){return materialItems(projectController?.getProject(),project);}
function revealFxResource(kind,id,sourceAssetId){
  const item=kind==='material'?fxMaterialItems().find(m=>(sourceAssetId?m.sourceAssetId===sourceAssetId:m.active)&&m.materialId===id):
    projectController.getBrowserTextures().find(t=>t.src===project.textures[id]?.src);
  if(item){
    workspace.focusPanel('resources');projectUI.focusAsset(item.id,{inspect:false});
  }
}
const materialApi={state,animation,seek,selectedLayers:selectedLayerIds,selectedNodes:selectedNodeIds,preview:isAnimationPreview,hidden:id=>hiddenNodeIds(project).has(id),
  project:()=>project,esc,commit,modal,closeDialog,toast,stop:stopForDialog,captureContext,contextIsCurrent,canEdit,refresh,
  menu:openContextMenu,drag:()=>projectUI?.getDrag(),materials:fxMaterialItems,workspace:()=>projectController.getProject(),
  textures:()=>projectController?.getBrowserTextures()||[],install:installResourceChange,fileData,loadImage,reveal:revealFxResource,loadAsset:id=>projectController.previewAsset(id)};
const materialDesk=createMaterialDesk(materialApi);
const fx=createFxDesk({project:()=>project,state,animation,commit,refresh,modal,closeDialog,toast,onAnimateProperty:openPropertyAnimation,bindNumeric,
  stop:stopForDialog,focus:(id)=>desk.focus(id),openLegacy:()=>desk.effectDialog()});
const legacyScenes=createSceneDesk({project:()=>project,state,animation,modal,closeDialog,commit,refresh,toast,
  installChange:installResourceChange,
  focus:id=>desk.focus(id),fit,stop:stopForDialog,captureContext,beginProjectLoad,replaceProject,
  openProjectSource:id=>projectController.openSource(id),
  getProjectAsset:id=>{
    const asset=projectController?.getProject?.()?.assets?.[id];
    return asset?{...asset,path:projectController.displayPath(asset)}:null;
  },
  openClipDialog:(instanceId,segId)=>{
    workspace.focusPanel('animation');
    $('timelineTracks').focus({preventScroll:true});
    timeline.openClipDialog(instanceId,segId);
  },
  captureHistory:()=>({past:[...history],future:[...future]}),
  recordNew:(next,context,host,label)=>insertLayers(next,label,context,host,null,{preserveContext:true})});
const scenes={...legacyScenes,openSource:(id,location)=>projectController?.ready?projectController.openSource(id,location):legacyScenes.openSource(id)};
const resourceBrowser=initResourceBrowser({container:$('resourcePanel'),getProject:()=>project,commit,canEdit,toast,
  onImport:importResources,onImportFiles:importResourceFiles,onPlace:placeResource,onPlaceMany:placeResources,onReimport:reimportTexture,onOpenScene:id=>scenes.openSource(id),onReveal:revealResourceUsage,
  onEditSprites:async res=>{
    const tid=res?.id, tex=tid&&project.textures?.[tid], img=tid&&getTextureImage(tid);
    if(!tex||!img){toast('纹理尚未加载完成，请稍后重试。',true);return;}
    const {openSpriteEditor}=await import('./sprite-editor.js');
    openSpriteEditor({
      textureId:tid,texture:tex,image:img,modal,closeDialog,toast,
      onApply:async sprites=>{
        commit(`更新 Sprite 切片（${sprites.length} 张）`,next=>{
          if(next.textures[tid])next.textures[tid]={...next.textures[tid],sprites:structuredClone(sprites),folder:sprites.length?'Sheets':next.textures[tid].folder};
        });
        resourceBrowser.render();
        toast(`已保存 ${sprites.length} 个 Sprite 切片`);
      }
    });
  }});
$('projectDependenciesDrawer').addEventListener('toggle',event=>{if(event.target.open)resourceBrowser.render();});
registerWorkspacePanel('tools',{element:'editorToolsPanel',title:'工具',icon:'settings',home:'left',defaultVisible:true,floatingSize:{width:290,height:510}});
registerWorkspacePanel('property-animation',{element:'propertyAnimationPanel',title:'属性动画',icon:'key',home:'right',defaultVisible:true,floatingSize:{width:430,height:600}});
registerWorkspacePanel('skeleton',{element:'skeletonPanel',title:'骨骼',icon:'bone',home:'right',defaultVisible:false,floatingSize:{width:360,height:520}});
registerWorkspacePanel('skin',{element:'skinPanel',title:'蒙皮',icon:'mesh',home:'right',defaultVisible:false,floatingSize:{width:390,height:560}});
registerWorkspacePanel('cut',{element:'cutPanel',title:'拆层',icon:'scissors',home:'right',defaultVisible:false,floatingSize:{width:560,height:560}});
registerWorkspacePanel('particles',{element:'particlesPanel',title:'粒子',icon:'sparkles',home:'right',defaultVisible:false,floatingSize:{width:390,height:560}});
registerWorkspacePanel('transition',{element:'transitionPanel',title:'过渡',icon:'loop',home:'right',defaultVisible:false,floatingSize:{width:400,height:580}});
registerWorkspacePanel('monitor',{element:'playbackMonitor',title:'播放诊断',icon:'play',home:'right',defaultVisible:false,floatingSize:{width:370,height:500}});
registerWorkspacePanel('ai',{element:'aiPanel',title:'AI 对话',icon:'sparkles',home:'right',defaultVisible:false,floatingSize:{width:360,height:540}});
registerWorkspacePanel('ai-settings',{element:'aiSettingsPanel',title:'AI 设置',icon:'settings',home:'right',defaultVisible:false,floatingSize:{width:360,height:460}});
function promptPendingToolDraft({title,summary,onDiscard,onApply}){
  stopForDialog();
  modal(title,
    '<p class="help-text">当前文档存在尚未写入工程的编辑草稿：<strong>'+esc(summary)+'</strong>。</p>'+
    '<p class="help-text">可以选择应用草稿、放弃草稿，或留在此窗口继续编辑。</p>',
    '<button type="button" class="btn ghost" id="draftPromptStay">继续编辑</button>'+
    '<button type="button" class="btn secondary" id="draftPromptDiscard">放弃草稿</button>'+
    (onApply?'<button type="button" class="btn primary" id="draftPromptApply">应用并继续</button>':''));
  $('draftPromptStay').onclick=closeDialog;
  $('draftPromptDiscard').onclick=()=>{closeDialog();onDiscard?.();};
  if(onApply&&$('draftPromptApply'))$('draftPromptApply').onclick=()=>{closeDialog();void onApply();};
}
function renderVisibleTools(only){
  const render=(id,panel,tool)=>{if((!only||only===id)&&!$(panel).hidden)tool?.render();};
  render('tools','editorToolsPanel',toolShelf);
  render('property-animation','propertyAnimationPanel',propertyDesk);
  render('skeleton','skeletonPanel',skeletonDesk);
  render('skin','skinPanel',skinDesk);
  render('cut','cutPanel',cutDesk);
  render('particles','particlesPanel',particlesDesk);
  render('transition','transitionPanel',transitionDesk);
  render('monitor','playbackMonitor',playbackMonitor);
}
const workspace=setupWorkspace({
  previewPreferences:{
    get:()=>imageDesk.getPreviewPreferences(),
    set:value=>imageDesk.setPreviewPreferences(value),
    cancel:()=>imageDesk.cancelPreviewResize()
  },
  onPanelShown:renderVisibleTools,
  fit:()=>{if(!state.manualView&&canvas.clientWidth&&canvas.clientHeight)fit({automatic:true});},
  onPanelActivated:id=>{
    if(id==='property-animation'&&state.stage!=='animate'){ensureAnimationContext();state.playing=false;refresh();}
    else if(id==='ai')renderAiPanel();
    else if(id==='ai-settings')renderAiSettingsPanel();
  },
  beforeClosePanel:(id,proceed)=>{
    if(id!=='skin'&&id!=='cut')return true;
    const docId=editorContext().documentId;
    const pending=toolSessionStore.describePendingDraft({documentId:docId,panelId:id});
    if(!pending.hasDraft)return true;
    promptPendingToolDraft({
      title:'关闭窗口前处理未应用草稿？',
      summary:pending.summary,
      onDiscard:()=>{toolSessionStore.discardDrafts({documentId:docId,panelId:id});refresh();proceed();},
      onApply:async()=>{
        const ok=id==='skin'?skinDesk?.applyDraft():await cutDesk?.applyDraft();
        if(ok!==false)proceed();
      }
    });
    return false;
  }
});
function editorContext(){return{documentId:projectController?.getActiveDocumentId()||documentKey(project),project,revision:state.revision,stage:state.stage,mesh:state.mesh,tool:state.tool,brushRadius:state.brushRadius||95,selection:{nodeId:state.selected,layerId:state.selectedLayer,nodeIds:[...selectedNodeIds()]},animationId:animation().id,time:state.time};}
editorCore=createEditorCore({getContext:editorContext,commit,onError:error=>toast(error.message,true)});
function openPropertyAnimation(propertyId){
  ensureAnimationContext();state.playing=false;workspace.focusPanel('property-animation');refresh();if(typeof propertyId==='string')propertyDesk?.focusProperty(propertyId);
}
function createBoneUnderSelection(){
  if(!canEdit())return;
  const current=bone(),parent=current?.instanceOwner||current?.id||presetRoot(project)?.id;
  const pNode=project.bones.find(n=>n.id===parent);
  const px=isSpatialNode(pNode)&&Number.isFinite(pNode.x)?pNode.x:0;
  const py=isSpatialNode(pNode)&&Number.isFinite(pNode.y)?pNode.y:0;
  let newId=null;
  if(commit('添加骨骼节点',doc=>{newId=addNode(doc,'bone',parent,'Bone2D','',px,py).id;})){
    selectNode(newId);
    toast('已添加 Bone2D 骨骼节点');
  }
}
function openSkeletonWorkspace(){
  workspace.focusPanel('skeleton');
  skeletonDesk?.render();
}
function toggleBoneDrawing(){
  if(state.tool==='draw-bone'){setStage('assets');return;}
  if(!canEdit())return;
  const parent=state.selected||presetRoot(project).id,support=nodeCreationSupport(project,'bone',parent);
  if(!support.allowed||hiddenNodeIds(project).has(parent))return toast(support.reason||'请先显示父节点。',true);
  setStage('rig');state.chainEnd=null;state.bones=true;state.tool='draw-bone';refresh();canvas.focus();
  toast('拖动画骨，下一段从末端接续 · Shift 吸附 15° · Esc 结束');
}
function openSkinWorkspace(layerId){
  if(layerId)state.selectedLayer=layerId;
  workspace.focusPanel('skin');
  skinDesk?.render();
}
function openCutWorkspace(subMode='cut',layerId=state.selectedLayer){
  if(layerId)state.selectedLayer=layerId;
  workspace.focusPanel('cut');
  cutDesk?.setSubMode(subMode,layerId);
}
function openParticlesWorkspace(){
  workspace.focusPanel('particles');
  particlesDesk?.render();
}
function openTransitionWorkspace(){
  workspace.focusPanel('transition');
  transitionDesk?.render();
}
function openAiChatPanel(){
  workspace.focusPanel('ai');
  renderAiPanel();
}
function openAiSettingsPanel(){
  workspace.focusPanel('ai-settings');
  renderAiSettingsPanel();
}
function showToolGuidanceModal(title,message,actionLabel,onAction){
  stopForDialog();
  modal(title,'<div class="sd-empty" style="border-bottom:0;padding:18px 10px"><p>'+esc(message)+'</p></div>',
    '<button class="btn ghost" id="toolGuideClose">关闭</button>'+(actionLabel?'<button class="btn primary" id="toolGuideAct">'+esc(actionLabel)+'</button>':''));
  $('toolGuideClose').onclick=closeDialog;
  if(actionLabel&&$('toolGuideAct'))$('toolGuideAct').onclick=()=>{closeDialog();onAction?.();};
}
function runEditorTool(id,args){if(authoringSession)closeDialog();return editorCore.runTool(id,args);}
function ownToolDialog(session,open){
  authoringSession=session;let owned=null;
  session.onDispose(()=>{if(authoringSession===session)authoringSession=null;if(owned?.isConnected){owned.remove();workflow.notifyClosed();}});
  try{open();}finally{owned=$('dialogRoot').firstElementChild;}
}
const hasRealEditableLayers=p=>p.renderMode==='layers'&&p.layers?.some(item=>!item.carrier&&!item.instanceOwner&&!item.locked&&!p.textures?.[item.texture]?.placeholder);
editorCore.registerTool({id:'image.cut',title:'精细拆层',icon:'scissors',group:'图像与网格',description:'从现有图片框选或勾勒拆出独立部件',readOnly:true,run:(session,args)=>{openCutWorkspace('cut',args?.layerId);session.dispose('completed');}});
editorCore.registerTool({id:'image.repair',title:'关节补绘',icon:'brush',group:'图像与网格',description:'修补透明边缘与关节旋转缺口',readOnly:true,run:(session,args)=>{openCutWorkspace('repair',args?.layerId);session.dispose('completed');}});
editorCore.registerTool({id:'mesh.skin',title:'网格与蒙皮',icon:'mesh',group:'图像与网格',description:'划分变形网格并绘制骨骼权重',readOnly:true,run:session=>{openSkinWorkspace();session.dispose('completed');}});
editorCore.registerTool({id:'skeleton.bind',title:'骨骼绑定',icon:'bone',group:'骨骼与动画',description:'查看与编辑关节起点、末端和绑定姿势',readOnly:true,run:session=>{openSkeletonWorkspace();session.dispose('completed');}});
editorCore.registerTool({id:'skeleton.quick',title:'骨架与关节',icon:'link',group:'骨骼与动画',description:'调整骨骼父级、轴心与旋转范围',canRun:()=>canEdit(),run:session=>ownToolDialog(session,()=>openQuickRigTool(session))});
editorCore.registerTool({id:'animation.timeline',title:'动画时间轴',icon:'curve',group:'骨骼与动画',description:'关键帧、曲线、事件与播放区间',readOnly:true,run:session=>{ensureAnimationContext();workspace.focusPanel('animation');refresh();session.dispose('completed');}});
editorCore.registerTool({id:'animation.monitor',title:'播放诊断',icon:'play',group:'骨骼与动画',description:'父子时钟、事件来源与粒子存活数',readOnly:true,run:session=>{ensureAnimationContext();workspace.focusPanel('monitor');draw();session.dispose('completed');}});
editorCore.registerTool({id:'animation.poses',title:'姿势库',icon:'bone',group:'骨骼与动画',description:'保存分支、镜像配对、按通道写入当前帧',canRun:()=>canEdit(),run:session=>ownToolDialog(session,poseLibrary)});
editorCore.registerTool({id:'animation.transitions',title:'可选过渡与叠加',icon:'loop',group:'骨骼与动画',description:'稀疏骨骼混合、局部遮罩、叠加动作与换图兼容检查',readOnly:true,run:session=>{openTransitionWorkspace();session.dispose('completed');}});
editorCore.registerTool({id:'animation.seeds',title:'动作起稿',icon:'play',group:'骨骼与动画',description:'基于骨骼映射创建可编辑动作',canRun:()=>canEdit(),run:session=>ownToolDialog(session,()=>openMotionSeedsTool(session))});
editorCore.registerTool({id:'animation.properties',title:'属性动画',icon:'key',group:'粒子与参数',description:'发射速率、透明度和尺寸的关键帧',readOnly:true,run:session=>{openPropertyAnimation();session.dispose('completed');}});
editorCore.registerTool({id:'particles.desk',title:'粒子与拖尾工作台',icon:'sparkles',group:'粒子与参数',description:'管理粒子发射器、光带拖尾与发射时段',readOnly:true,run:session=>{openParticlesWorkspace();session.dispose('completed');}});
editorCore.registerTool({id:'particles.add',title:'新建粒子 / 拖尾…',icon:'plus',group:'粒子与参数',description:'选择模板快速添加粒子或光带节点',canRun:()=>canEdit()&&isLayered(),disabledReason:'请先打开一个 2D 场景',run:session=>{fx.addDialog();session.dispose('completed');}});
editorCore.registerTool({id:'ai.assistant',title:'AI 对话',icon:'sparkles',group:'辅助窗口',description:'动作生成与本地快捷调整窗口',readOnly:true,run:session=>{openAiChatPanel();session.dispose('completed');}});
editorCore.registerTool({id:'ai.settings',title:'AI 设置',icon:'settings',group:'辅助窗口',description:'配置动作与图像模型 API 连接',readOnly:true,run:session=>{openAiSettingsPanel();session.dispose('completed');}});
toolShelf=createToolShelf({host:$('editorToolsBody'),core:editorCore,getContext:editorContext,runTool:runEditorTool});
propertyDesk=createPropertyDesk({host:$('propertyAnimationBody'),getContext:()=>({...editorContext(),selectedNodeId:state.selected}),commit:(label,change)=>editorCore.commit(label,change),seek,toast,refresh,canEdit});
skeletonDesk=createSkeletonDesk({
  drawChain:toggleBoneDrawing,
  host:$('skeletonBody'),getContext:editorContext,sessionStore:toolSessionStore,
  selectNode:id=>{selectNode(id);},
  createBone:createBoneUnderSelection,
  setBindMode:on=>{
    if(on){
      if((bone()?.kind||'bone')!=='bone'||bone().instanceOwner||bone().locked){
        const candidate=project.bones.find(n=>(n.kind||'bone')==='bone'&&!n.instanceOwner&&!n.locked);
        if(candidate)selectNode(candidate.id);
      }
      setWriteTarget('rig');
    }else setWriteTarget('assets');
  },
  commit,bindNumeric,
  openQuickRig:startQuickRig,
  openMotionSeeds:startMotionSeeds,
  openContacts,
  focusViewport:()=>frameSelection(),
  contextMenu:openContextMenu,
  toast,canEdit
});
skinDesk=createSkinDesk({
  host:$('skinBody'),getContext:editorContext,sessionStore:toolSessionStore,
  getTextureImages:()=>textureImages,
  selectLayer:layerId=>{
    const item=project.layers.find(l=>l.id===layerId);if(!item)return;
    selectNode(item.bone,item.id);
  },
  selectNode:id=>selectNode(id),
  importSprite:()=>desk.nodeDialog('sprite'),
  createBone:createBoneUnderSelection,
  toggleWireframe:force=>{state.mesh=typeof force==='boolean'?force:!state.mesh;refresh();},
  toggleWeightBrush:(on,layerId,boneId)=>{
    if(!on){state.tool='move';refresh();return;}
    if(layerId)state.selectedLayer=layerId;
    if(boneId&&project.bones.some(b=>b.id===boneId)){state.weightBrush.boneId=boneId;}
    state.tool='weights';state.playing=false;state.mesh=true;refresh();
  },
  setBrushState:cfg=>{state.weightBrush={...state.weightBrush,...cfg};},
  commit,bindNumeric,
  openSkinStudio:layerId=>openSkinStudioModal(layerId),
  contextMenu:openContextMenu,
  toast,canEdit
});
cutDesk=createImageCutDesk({
  host:$('cutBody'),getContext:editorContext,sessionStore:toolSessionStore,
  getTextureImages:()=>textureImages,
  selectLayer:layerId=>{
    const item=project.layers.find(l=>l.id===layerId);if(!item)return;
    selectNode(item.bone,item.id);
  },
  importSprite:()=>desk.nodeDialog('sprite'),
  applyCutSplit:async result=>{
    const origin=captureContext();
    const ok=await insertLayers(result.project,'精细拆层',origin,$('cutPanel'),result);
    if(ok)toast('已拆出「'+layer().name+'」');
    return ok;
  },
  applyEdgeRepairResult:async(next,label)=>{
    const origin=captureContext();
    const ok=await insertLayers(next,label,origin,$('cutPanel'));
    if(ok)toast('边缘补绘已应用，可随时撤销');
    return ok;
  },
  toast,canEdit
});
particlesDesk=createParticlesDesk({
  host:$('particlesBody'),getContext:editorContext,sessionStore:toolSessionStore,
  fxDesk:fx,
  selectNode:id=>selectNode(id),
  addFxDialog:kind=>fx.addDialog(kind),
  openPropertyAnimation,
  focusViewport:()=>frameSelection(),
  commit,
  contextMenu:openContextMenu,
  canEdit
});
transitionDesk=createTransitionDesk({
  host:$('transitionBody'),getContext:editorContext,sessionStore:toolSessionStore,
  onPreviewChange:(session,opts={})=>{
    const entering=(opts.scrubbing||session.overlayEnabled)&&!isAnimationPreview();
    if(entering){state.stage='preview';state.isolate=false;state.inspectLayer=false;}
    if(opts.scrubbing){
      state.playing=false;
      preview.seek(project,animation(),state.time);
    }else{
      session.previewActive=false;
    }
    if(entering){renderRight();renderEditingContext();$('app').dataset.stage=state.stage;}
    if(opts.scrubbing)updateTransport();
    draw();
  },
  onTriggerTransition:session=>{
    if(!['animate','preview'].includes(state.stage))state.stage='preview';
    session.previewActive=false;
    const target=project.animations.find(a=>a.id===session.toClipId);
    if(!target)return;
    preview.sync(project,animation(),state.time);
    preview.switchTo(target,session);
    state.animation=target.id;state.time=0;state.previewLoop=null;
    state.playing=true;state.isolate=false;timeline.reset();refresh();
  },
  commit,
  canEdit
});
$('toolsPanelBtn').onclick=()=>{workspace.focusPanel('tools');toolShelf.focus();};
$('boneWorkspaceBtn').onclick=openSkeletonWorkspace;$('skinWorkspaceBtn').onclick=()=>openSkinWorkspace();
$('cutWorkspaceBtn').onclick=()=>openCutWorkspace('cut');$('particlesWorkspaceBtn').onclick=openParticlesWorkspace;
$('transitionWorkspaceBtn').onclick=openTransitionWorkspace;
$('animationWorkspaceBtn').onclick=()=>runEditorTool('animation.timeline');$('propertyWorkspaceBtn').onclick=()=>openPropertyAnimation();
const inspectorPresentation=createInspectorPresentation({root:$('rightContent')});
inspectorFocus=createInspectorFocus({root:$('rightContent'),
  getContext:()=>JSON.stringify([projectController?.getActiveDocumentId(),documentKey(project),state.selectedIds,state.selected,state.selectedLayer,state.stage==='rig',state.right,state.animation,state.inspectLayer]),
  isBlocked:()=>!!$('dialogRoot').firstElementChild||state.playing||numericScrubber?.active||!!workspaceBusy||!writer.writable});
installNumericScrubbing(document.body);
const folderHost=globalThis.atelierHost?.folders;
if(folderHost&&globalThis.kuroMotion){
  motion=createMotionSession(globalThis.kuroMotion,{
    scene:()=>project,record,refresh,
    context(){
      if(!workspaceReady||!projectController?.ready||$('projectStartupScreen')?.dataset.active==='true')throw Error('请先打开工程。');
      if(!workspaceEditable()||drag||trackDrag||numericScrubber?.active||state.cutting||$('dialogRoot').firstElementChild||
        state.stage==='rig'||posePreview.has(poseContext())||document.activeElement?.matches('input,textarea,select,[contenteditable=true]'))
        throw Error('请先完成当前编辑或关闭对话框。');
      return {clip:animation(),options:{fps:Math.round(1/timeline.step()),time:state.time,textureImages,selected:state.selected}};
    },
    lock(active){
      $('motionCancel').hidden=!active;
      syncWorkspaceAccess();
      if(active)stopForDialog();
      else if(state.dirty){clearTimeout(saveTimer);saveTimer=setTimeout(autoSave,700);}
    },
    replace(next,time){
      project=next;state.time=time;state.playing=false;state.stage=state.autoKey?'animate':'preview';
      state.inspectLayer=false;state.isolate=false;preview.clear();
      if(state.transitionSession)state.transitionSession.previewActive=false;
    },
    seek(start,end){
      if(end!==null&&!timeline.setRange(start,end))throw Error('播放区间过短。');
      seek(start);state.playing=end!==null;refresh();
    },
    async undo(redo){
      const stack=redo?future:history,length=stack.length;
      if(!length||stack.at(-1).workspaceBoundary)throw Error('当前场景没有可用的历史步骤。');
      await undo(redo);
      if(stack.length!==length-1)throw Error('未能恢复历史步骤。');
      return {label:(redo?history:future).at(-1).label};
    },
    status(enabled){
      $('saveState').classList.toggle('motion-connected',enabled);
      toast(enabled?'本机 MCP 已开启，同一账户下的客户端可查看并修改当前场景。':'本机 MCP 已关闭。');
    }
  });
  $('motionCancel').onclick=()=>motion.cancel().catch(error=>toast(error.message,true));
}
function compareRecovery(id){
  stopForDialog();projectController.capture();
  const workspace=projectController.getProject(),doc=workspace.documents[id]||projectController.getDocument(),asset=workspace.assets[doc?.assetId];
  if(!doc)return;
  const rows=recoveryDiff(asset?.scene,doc.scene);
  const tabs=workspace.openTabIds.map(key=>{
    const item=workspace.documents[key];
    return `<option value="${esc(key)}" ${item===doc?'selected':''}>${esc(item.scene.name)} · ${item.dirty?'草稿':'已保存'}</option>`;
  }).join('');
  const values=(scene,r)=>{
    const group=({节点:'bones',图层:'layers',动作:'animations',贴图:'textures',外观:'appearances',引用:'sceneLibrary'})[r.name];
    const data=group?scene?.[group]:scene;
    const value=Array.isArray(data)?data.find(x=>x.id===r.id):data?.[r.id];
    if(value===undefined)return '无';
    const json=JSON.stringify(value,(k,v)=>typeof v==='string'&&v.startsWith('data:image/')?'内嵌图片 · '+v.length+' 字符':v);
    return esc(json.length>240?json.slice(0,240)+'…':json);
  };
  modal('对照恢复副本 · '+doc.scene.name,`<select class="input" aria-label="对照标签" id="recoveryTab">${tabs}</select><p>${asset?'已保存场景 → 当前草稿':'尚未保存的场景'} · ${rows.length} 项差异</p>
    <p class="help-text">${esc(state.saveError|| (state.savePending||state.dirty?'当前修改仍在等待写入。':'重开工程时，自动恢复的内容在当前草稿中。'))}</p>
    <div style="max-height:44vh;overflow:auto">${rows.map(r=>`<details style="overflow-wrap:anywhere"><summary>${r.name} · ${esc(r.label)} · ${r.state}</summary><p>已保存　${values(asset?.scene,r)}</p><p>草稿　${values(doc.scene,r)}</p></details>`).join('')}</div>`,
    '<button class="btn secondary" id="draftDownload">导出项目备份</button><button class="btn primary" id="draftCopy">另存恢复副本</button>');
  $('recoveryTab').onchange=e=>compareRecovery(e.target.value);
  $('draftDownload').onclick=()=>{closeDialog();projectController.backup();};
  $('draftCopy').onclick=()=>{closeDialog();projectController.saveAs(doc.id);};
}
const desktopShell=createDesktopShell({workspace,canEdit,toast,modal,closeDialog,extraCommands:[
  {id:'project.textures',label:'载入全部场景资源',group:'项目',section:1,run:async()=>{if(await projectController.loadAll())toast('已载入全部场景与贴图');}},
  {id:'project.compare',label:'对照恢复副本…',group:'项目',section:1,run:compareRecovery},
  ...(motion?[motion.command]:[]),
  ...(globalThis.atelierHost?.cel?[{id:'cel.workshop',label:'整身动画工坊…',group:'工具',section:2,mutates:true,
    keywords:'H3 Wan Seedance Codex 逐帧 角色 原画 视频',run:async()=>{
      stopForDialog();
      const {openWorkshop}=await import('./cel-workshop.js');
      if(!canEdit())return;
      openWorkshop({host:globalThis.atelierHost.cel,modal,closeDialog,toast,captureContext,contextIsCurrent,canEdit,
        openAISettings:()=>openAiSettingsPanel(),
        add:next=>projectController.add(next,{untitled:true}),
        append:(result,context)=>installResourceChange(result.next,'追加整身动作',context,'body',result.ids,{
          onInstall(){state.animation=result.id;state.time=0;}
        })});
    }}]:[]),
  {id:'project.new',label:'新建工程…',group:'项目',run:()=>openProjectManager({create:true})},
  ...(folderHost?[{id:'project.folder-open',label:'打开工程…',group:'项目',shortcut:'Ctrl Shift O',keywords:'project.kuro',run:()=>projectController.openFolder()}]:[]),
  {id:'project.manager',label:'工程管理…',keywords:'切换 最近 项目管理',group:'项目',run:()=>openProjectManager()},
  ...(folderHost?[{id:'project.reveal',label:'打开工程目录',group:'项目',section:1,run:()=>projectController.reveal()}]:[]),
  {id:'project.backup',label:'导出完整项目备份…',group:'项目',section:1,run:()=>projectController.backup()},
  {id:'project.open',label:'导入场景或资源…',group:'文件',section:3,submenu:'导入',shortcut:'Ctrl O',keywords:'JSON PNG 图片 备份',mutates:true,run:()=>importProjectAssets()},
  {id:'project.spine',label:'导入 Spine 文件夹…',group:'文件',section:3,submenu:'导入',mutates:true,run:()=>pickSpineFolder(files=>importProjectFiles(files,projectUI.getFolder()))},
  {id:'image.reference',label:'添加参考图…',group:'文件',section:4,submenu:'导入',mutates:true,run:()=>chooseImage('reference')},
  {id:'image.source',label:'从原画新建场景…',group:'文件',section:4,submenu:'导入',mutates:true,run:()=>chooseImage('character')},
  {id:'project.restore',label:'导入备份或恢复文件…',group:'项目',section:1,mutates:true,run:()=>$('projectInput').click()},
  {id:'view.frame-selection',label:'聚焦选中节点',group:'视图',shortcut:'F',run:frameSelection},
  ...[['all','全部节点'],['bone','骨骼节点'],['sprite','图片节点'],['fx','特效节点']].map(([kind,label])=>({
    id:'view.hierarchy.'+kind,label,group:'视图',section:1,submenu:'场景树筛选',checked:()=>(state.treeKindFilter||'all')===kind,run:()=>{state.treeKindFilter=kind;renderTree();}
  })),
  {id:'project.new-2d',label:'新建 2D 场景…',group:'文件',shortcut:'Ctrl Shift N',mutates:true,run:()=>projectController.newPresetDialog({rootKind:'group'})},
  {id:'project.save-as',label:'场景另存为…',group:'文件',section:1,shortcut:'Ctrl Shift S',mutates:true,run:()=>saveCurrentPreset(true)},
  {id:'project.close',label:'关闭当前场景',group:'文件',section:2,shortcut:'Ctrl W',run:()=>projectController.close()},
  {id:'editor.fx-examples',label:'新建特效样例…',group:'文件',section:1,mutates:true,run:()=>{
    stopForDialog();
    modal('新建特效样例','<form class="stack" id="fxSampleForm"><label class="field"><span>动作</span><select class="input" id="fxSampleName"><option value="sweep">流光 · 普通横扫</option><option value="heavy">沉月 · 独立重劈</option></select></label>'+
      '<label class="field"><span>配色</span><select class="input" id="fxSamplePalette"><option value="gold">日冕 · 金白</option><option value="azure">霜华 · 蓝白</option></select></label>'+
      '<p>将在当前项目新建独立场景。可在「工具」中与其他角色动作联合预览。</p></form>',
      '<button class="btn primary" form="fxSampleForm" type="submit">创建样例</button>');
    const form=$('fxSampleForm'),context=captureContext();
    form.onsubmit=async e=>{
      e.preventDefault();
      if(form.dataset.pending)return;
      form.dataset.pending='true';
      try{
        const file=$('fxSampleName').value+'-'+$('fxSamplePalette').value;
        const response=await fetch(new URL('./assets/fx81/'+file+'.json',import.meta.url));
        if(!response.ok)throw Error('特效样例加载失败');
        const scene=await response.json();
        if(!contextIsCurrent(context)||!form.isConnected)return;
        scene.id='preset_'+crypto.randomUUID();
        closeDialog();
        if(!await projectController.add(scene,{folderId:projectUI.getFolder(),open:true}))return;
        selectNode(scene.layers[0].bone);
        seek(scene.animations[0].events[0].time);
        fit();
      }catch(error){toast(error.message,true);}
      finally{delete form.dataset.pending;}
    };
  }},
  {id:'editor.fx-stage',label:'角色与特效联合预览…',group:'工具',section:1,run:async()=>{
    stopForDialog();
    if(!await projectController.loadOpenTabs())return;
    const workspace=projectController.getProject(),active=projectController.getDocument(),id=active?.assetId||'current';
    const scenes=[{id,name:project.name+' · 当前',path:workspace.assets[id]?.path,scene:project}];
    let pending=Promise.resolve();
    function loadAsset(assetId){
      const task=pending.then(async()=>{
        if(projectController.getProject()?.id!==workspace.id)throw Error('项目已改变，请重新打开联合预览。');
        const scene=await projectController.previewAsset(assetId);
        if(!scene)throw Error('无法载入场景 · '+(workspace.assets[assetId]?.path||assetId));
        return scene;
      });
      pending=task.catch(()=>{});
      return task;
    }
    for(const asset of Object.values(workspace.assets)){
      if(asset.id===id||asset.kind==='texture')continue;
      const tab=Object.values(workspace.documents).find(d=>d.assetId===asset.id);
      scenes.push({id:asset.id,name:asset.name,path:asset.path,type:typeOf(asset.scene),
        scene:tab?.scene||(projectController.isAssetLoaded(asset.id)?asset.scene:null),load:()=>loadAsset(asset.id)});
    }
    const sample=newPreset('effect','月牙弧面 · 内置',512,512,null,{rootKind:'group'});
    addArc(sample);
    sample.animations[0].name='固定触点';
    scenes.push({id:'builtin:arc',name:sample.name,scene:sample});
    const effect=typeOf(project)==='effect';
    const other=scenes.slice(1).find(entry=>entry.type===(effect?'character':'effect'));
    disposeScenePreview=openFxStage({level:23,modal,root:$('dialogRoot'),scenes,prepare:prepareImages,projectId:workspace.id,
      characterId:effect?other?.id||scenes[1].id:id,effectId:effect?id:other?.id||'builtin:arc',
      ...(effect?{effectClip:state.animation}:{characterClip:state.animation})});
  }},
  {id:'node.arc',label:'添加月牙弧面',group:'节点',section:1,mutates:true,run:async()=>{
    stopForDialog();
    try{
      const context=captureContext(),next=copyScene(project),{node}=addArc(next);
      await installResourceChange(next,'添加月牙弧面',context,node.id,[],{onInstall:()=>{
        state.inspectLayer=false;setNodeSelection(project,state,[node.id],{primary:node.id});
      }});
      desk.focus(node.id);
    }catch(error){toast(error.message,true);}
  }},
  {id:'node.fxGeometry',label:'添加特效网格',group:'节点',section:1,mutates:true,run:async()=>{
    stopForDialog();
    try{
      const context=captureContext(),next=copyScene(project),{node}=addFxGeometry(next);
      await installResourceChange(next,'添加特效网格',context,node.id,[],{onInstall:()=>{
        state.inspectLayer=false;setNodeSelection(project,state,[node.id],{primary:node.id});
      }});
      desk.focus(node.id);
    }catch(error){toast(error.message,true);}
  }},
  {id:'node.change-type',label:'更改节点类型…',group:'节点',section:1,mutates:true,run:()=>desk.changeTypeDialog()},
  {id:'project.save-branch',label:'将选中节点保存为场景…',group:'节点',section:1,mutates:true,run:()=>projectController.saveBranch()},
  {id:'project.demo',label:'示例工程…',group:'项目',section:2,run:()=>openProjectManager({examples:true})},
  {id:'help.versions',label:'版本与更新记录…',group:'帮助',keywords:'更新日志 版本号 changelog',run:()=>{stopForDialog();modal('KuroNeko Motion · '+versionLabel,releaseHistoryHTML(esc));}},
  {id:'editor.artwork',label:'原画与部件重绘…',group:'工具',run:creationDialog},
  {id:'texture.audit',label:'纹理查重与替换…',group:'工具',section:2,run:textureAuditDialog},
  {id:'editor.properties',label:'编辑属性动画',section:3,group:'动画',keywords:'particle curve key rate 发射速率',run:()=>openPropertyAnimation()},
  {id:'editor.bind',label:'编辑骨骼绑定姿势',section:1,group:'工具',mutates:true,run:()=>runEditorTool('skeleton.bind')},
  {id:'editor.draw-bone',label:'连续画骨',section:1,group:'工具',mutates:true,run:toggleBoneDrawing},
  {id:'editor.bones',label:'批量调整绑定骨骼…',section:1,group:'工具',mutates:true,run:()=>boneBatchTool(openBoneBatch)},
  {id:'editor.mirror-bones',label:'镜像绑定骨骼…',section:1,group:'工具',mutates:true,run:()=>boneBatchTool(openMirrorBones)},
  {id:'editor.branch-motion',label:'局部动作复用…',section:1,group:'动画',mutates:true,run:reuseMotionDialog},
  {id:'editor.chain',label:'多关节 IK 与约束…',section:1,group:'工具',mutates:true,run:chainDesk},
  {id:'editor.ik',label:'双骨骼 IK…',section:1,group:'工具',mutates:true,run:openArmIK},
  {id:'editor.compare-motion',label:'动作对照…',group:'工具',section:1,run:async()=>{
    stopForDialog();
    if(!await projectController.loadOpenTabs())return;
    projectController.capture();
    openComparison({workspace:projectController.getProject(),current:project,clip:animation(),time:state.time,fps:Math.round(1/timeline.step()),bone:state.selected,modal,esc,prepareImages,toast});
  }},
  {id:'editor.reduce',label:'精简变换键…',section:1,group:'工具',mutates:true,run:()=>{
    stopForDialog();
    const clip=animation();
    openReduction({clip,range:timeline.selection(),modal,esc,save:result=>{
      if(commit('精简变换键',doc=>{
        doc.animations.push(result);
        for(const b of doc.bones)if(b.sceneInstance?.bindings[clip.id])b.sceneInstance.bindings[result.id]=clone(b.sceneInstance.bindings[clip.id]);
        if(doc.bones.some(b=>b.sceneInstance))refreshSceneInstances(doc);
      })){closeDialog();state.animation=result.id;timeline.reset();seek(0);refresh();}
    }});
  }},
  {id:'editor.reimport',label:'对照 Spine 再导入…',section:1,group:'工具',mutates:true,run:()=>pickSpineFolder(async files=>{
    const context=captureContext();
    stopForDialog();
    try{
      const source=await openSpineImport(files);
      if(!source)return;
      const valid=()=>contextIsCurrent(context)&&canEdit()||toast('当前场景已改变，请重新导入。',true);
      if(!valid())return;
      openReimport({target:project,source,modal,esc,append:ids=>{
        if(valid()&&commit('追加 Spine 动作',doc=>appendSpine(doc,source,ids)))closeDialog();
      },separate:async()=>{
        if(!valid())return;
        closeDialog();
        try{await projectController.add(source,{open:true,folderId:projectUI.getFolder()});}catch(e){toast(e.message,true);}
      }});
    }catch(e){modal('Spine 导入失败','<p>'+esc(e.message)+'</p>');}
  })},
  {id:'editor.transfer',label:'同步骨骼分支…',section:1,group:'工具',mutates:true,run:async()=>{
    stopForDialog();
    if(!await projectController.loadOpenTabs())return;
    const workspace=projectController.getProject();
    const sources=workspace.openTabIds.filter(id=>id!==workspace.activeDocumentId).map(id=>workspace.documents[id].scene);
    if(!sources.length)return toast('请先在另一标签打开来源场景。',true);
    openBranchSync({sources,target:project,clip:animation(),esc,modal,apply:(src,a,id,ids,events)=>{
      if(commit('同步骨骼分支',doc=>syncBranch(src,a,doc,doc.animations.find(b=>b.id===id),ids,events)))closeDialog();
    }});
  }},
  {id:'editor.mesh-stage',label:'画布网格编辑',section:1,group:'工具',mutates:true,run:()=>{
    stopForDialog();if(!['preview','animate'].includes(state.stage))setStage('animate');stageMesh.open();
  }},
  {id:'editor.mesh-audit',label:'网格检查…',section:1,group:'工具',run:()=>{
    stopForDialog();
    openMeshAudit({project,modal,closeDialog,locate:hit=>{
      if(!['preview','animate'].includes(state.stage))setStage('animate');
      revealLocation(hit);stageMesh.open(hit);
    }});
  }},
  {id:'editor.mesh',label:'自由网格…',section:1,group:'工具',mutates:true,run:()=>{stopForDialog();openMeshEditor({project,layer:layer(),textureImages,modal,closeDialog,commit,toast});}},
  {id:'editor.deform',label:'顶点变形…',section:1,group:'工具',mutates:true,run:()=>{stopForDialog();openDeform({project,layer:layer(),clip:animation(),time:state.time,textureImages,modal,closeDialog,commit,toast,seek});}},
  {id:'editor.wardrobe',label:'外观与遮挡键…',section:1,group:'工具',mutates:true,run:wardrobeDialog},
  {id:'editor.material',label:'图片材质…',section:1,group:'工具',mutates:true,run:materialDialog},
  {id:'editor.spring',label:'弹性跟随…',section:1,group:'工具',mutates:true,run:springDialog},
  {id:'editor.compose',label:'动作合成…',section:1,group:'工具',mutates:true,run:composeDialog},
]});
const viewKeys=['stage','tool','right','animation','selected','selectedIds','selectionAnchor','selectedLayer','selectedLayerIds','layerSelectionAnchor','time','speed','loop','previewLoop','autoKey','zoom','panX','panY','manualView','bones','mesh','checker','timeline','inspectLayer','onionEnabled','onion','trajectory','trajectoryPoint','importedTextureIds'];
function captureEditorView(){return{interactionVersion:19,...Object.fromEntries(viewKeys.map(key=>[key,clone(state[key])])),layerSearch:$('layerSearch').value};}
async function activateProjectDocument(next,document={},options={}){
  const validationStart=globalThis.kuroBenchmark&&performance.now();
  const errors=validateProject(next);
  if(globalThis.kuroBenchmark)performance.measure('kuro.validate',{start:validationStart});
  if(errors.length)throw Error(errors[0]);
  if(['moonbell','windbell'].includes(next.id)&&!document.view?.stage&&next.animations.some(a=>a.id==='showcase')){
    const folded=next.id==='windbell'?['terrace','glow','silk','head','train','effects','hand_l','hand_r']:['garden','travel','palm','spells','lantern','bloom'];
    document={...document,view:{stage:'preview',animation:'showcase',mesh:false,treeView:{folded},grid:{fps:30,showPhases:true},...document.view}};
  }
  if(!document.view?.stage&&next.animations[0].meshMotion){
    document={...document,view:{stage:'preview',mesh:false,grid:{fps:30,showPhases:true},...document.view}};
  }
  numericScrubber?.cancel('document-change');
  const pending=options.preserveView?posePreview.entries(poseContext()):{};
  const resources=await prepareImages(next,document.view);options.assertCurrent?.();clearTimeout(saveTimer);cancelCanvasDrag();posePreview.clear();
  if(!options.preserveView){timeline.reset();timeline.restoreGrid(document.view?.grid);}
  project=next;project.parts??=[];project.references??=[];imageLoadToken++;installImages(resources);scenes.restoreNavigation([]);
  history.splice(0,history.length,...(document.history?.past||[]));future.splice(0,future.length,...(document.history?.future||[]));
  arcDebug=null;soloFx=null;
  Object.assign(state,{trajectory:false,trajectoryPoint:'tip',stage:'assets',tool:'move',tree:'bones',right:'properties',manualView:false,selected:next.bones[0].id,selectedIds:[next.bones[0].id],selectionAnchor:null,layerSelectionAnchor:null,selectedLayer:null,selectedLayerIds:[],animation:next.animations[0].id,time:0,autoKey:false,playing:false,bones:false,inspectLayer:false,isolate:false,previewLoop:null,cut:[]});
  for(const key of viewKeys)if(document.view?.[key]!==undefined)state[key]=clone(document.view[key]);
  state.chainEnd=null;if(state.tool==='draw-bone'){state.tool='move';state.stage='assets';}
  if(!document.dirty||!Array.isArray(document.view?.importedTextureIds))state.importedTextureIds=[];
  if((document.view?.interactionVersion||0)<19&&state.tool==='select')state.tool='move';
  if(state.stage==='states')state.stage='preview';
  if(state.stage==='animate'&&!state.autoKey)state.stage='preview';
  if(state.autoKey&&state.stage!=='rig')state.stage='animate';
  state.playing=false;state.dirty=false;state.saveError=null;state.revision++;state.hasSaved=true;recoveryIssue=null;
  $('layerSearch').value=document.view?.layerSearch||'';selectionViewKey=null;
  const filter=document.view?.treeView?.kindFilter;
  state.treeKindFilter=['bone','sprite','fx'].includes(filter)?filter:'all';
  for(const [id,value]of Object.entries(pending))if(next.bones.some(n=>n.id===id&&isSpatialNode(n)))posePreview.update(poseContext(),id,value);
  // A desktop launcher can still cover the editor. Lay out the canvas before
  // fitting a new document so its first persisted viewport has real dimensions.
  if($('app').hidden){$('app').hidden=false;workspace.layoutSizes();}
  const start=performance.now(),view=document.view;
  const needFit=!view||![view.zoom,view.panX,view.panY].every(Number.isFinite)||view.zoom<.06||view.zoom>3;
  refresh({treeView:view?.treeView??null,deferDraw:needFit});
  if(needFit)fit({automatic:true,paint:workspaceReady});
  if(globalThis.kuroBenchmark){
    performance.measure('kuro.layout',{start});
    requestAnimationFrame(()=>performance.measure('kuro.frame',{start}));
  }

}
async function installProjectSceneChange(next,label,selectedId){
  const before=clone(project),errors=validateProject(next);if(errors.length)throw Error(errors[0]);
  const resources=await prepareImages(next);project=next;imageLoadToken++;installImages(resources);
  if(selectedId){state.selected=selectedId;state.selectedIds=[selectedId];state.inspectLayer=false;state.right='properties';state.playing=false;state.tool='move';}
  record(label,before);return true;
}
function revealLocation({nodeId,layerId,clipId,time,segmentId,sourceId,textureId}){
  const target=project.animations.find(a=>a.id===clipId);
  const node=project.bones.find(n=>n.id===nodeId),seg=target?.clipTracks?.[nodeId]?.find(s=>s.id===segmentId);
  if((nodeId&&!node)||(clipId&&!target)||(segmentId&&!seg)||(sourceId&&project.sceneLibrary?.[node?.sceneInstance?.resourceId]?.projectAssetId!==sourceId)||
      (textureId&&!project.textures[textureId])||(layerId&&!project.layers.some(l=>l.id===layerId&&l.bone===nodeId))){
    toast('此位置已在当前草稿中更改。',true);return;
  }
  state.playing=false;
  if(target&&nodeId)timeline.prepareReveal(nodeId);
  if(nodeId){$('layerSearch').value='';state.treeKindFilter='all';selectNodes([nodeId],{reveal:true,refresh:false,layerId});}
  if(target){
    state.animation=clipId;state.previewLoop=null;state.autoKey=false;timeline.reset();
    seek(seg?.start??node?.sceneInstance?.bindings?.[clipId]?.at??time??0);workspace.showPanel('animation');
  }
  refresh();
  if(target)timeline.reveal(nodeId,segmentId);
  else if(nodeId)workspace.showPanel('hierarchy');
  else if(textureId){const texture=projectController.getAssetItems().find(t=>t.src===project.textures[textureId].src);if(texture)projectUI.focusAsset(texture.id);}
}
// The document lock temporarily makes the entire editor inert. Remember the
// tab strip's focus before that happens, including Ctrl+Tab, close and reorder.
let tabFocus=null;
function projectBusyChanged(busy){
  if(busy&&document.activeElement?.closest('[data-pu-tab-id]')){
    const guard=new AbortController(),cancel=()=>guard.abort();
    tabFocus={projectId:projectController.getProject()?.id,guard};
    // A later click or another control taking focus ends this interaction,
    // even when that control disappears before the write finishes.
    for(const type of ['pointerdown','focusin'])document.addEventListener(type,cancel,{capture:true,signal:guard.signal});
    window.addEventListener('blur',cancel,{signal:guard.signal});
  }
  syncWorkspaceAccess();renderSaveStatus();if(!busy)renderVisibleTools();
  // A document can be mounted while the project lock disables its controls.
  if(!busy&&inspectorRenderedWhileProjectBusy)renderRight();
  if(!busy&&tabFocus){
    const {guard,projectId}=tabFocus;tabFocus=null;
    const resume=!guard.signal.aborted&&projectController.getProject()?.id===projectId;
    guard.abort();
    if(resume&&document.activeElement===document.body&&!$('app').inert&&!$('dialogRoot').firstElementChild&&!isContextMenuOpen()){
      $('documentTabs').querySelector('[role=tab][aria-selected=true]')?.focus({preventScroll:true});
    }
  }
}
projectController=createProjectController({folders:folderHost,getScene:()=>motion?.original||project,getRevision:()=>state.revision,captureView:()=>({...captureEditorView(),grid:timeline.captureGrid(),treeView:desk.captureTreeView()}),captureHistory:()=>({past:[...history],future:[...future]}),revealLocation,
  onPathsChanged:()=>{if($('sc-open-source'))renderRight();},
  activateScene:activateProjectDocument,installSceneChange:installProjectSceneChange,prepareScene:async scene=>(await prepareWorkspace(scene,[])).project,
  onSceneSaved:()=>{clearTimeout(saveTimer);state.dirty=false;state.saveError=null;state.hasSaved=true;state.importedTextureIds=[];},
  canRecover:()=>workspaceReady&&writer.writable&&!workspaceBusy&&!!recoveryIssue,
  canEdit:()=>writer.writable&&!workspaceBusy&&!recoveryIssue&&!drag&&!trackDrag&&!numericScrubber?.active&&!motion?.active,onBusy:projectBusyChanged,onFailure:persistenceFailure,renderStatus:renderSaveStatus,toast,modal,closeDialog,stop:stopForDialog,
  beforeCloseDocument:docId=>{
    const pending=toolSessionStore.describePendingDraft({documentId:docId});
    if(!pending.hasDraft)return true;
    return new Promise(resolve=>{
      promptPendingToolDraft({
        title:'关闭场景标签前处理未应用草稿？',
        summary:pending.summary,
        onDiscard:()=>{toolSessionStore.discardDrafts({documentId:docId});refresh();resolve(true);},
        onApply:docId===editorContext().documentId?async()=>{
          let ok=true;
          if(pending.panelIds.includes('skin'))ok=skinDesk?.applyDraft()!==false;
          if(ok&&pending.panelIds.includes('cut'))ok=(await cutDesk?.applyDraft())!==false;
          resolve(ok);
        }:null
      });
    });
  },
  onDocumentClosed:docId=>toolSessionStore.deleteDocument(docId),
  newPreset:(name,rootKind,opts={})=>newPreset(opts.type||'generic',name,opts.width||1024,opts.height||1024,transparent(),{rootKind,rootName:opts.rootName,rootOrigin:opts.rootOrigin??{x:0,y:0}}),getAnimation:animation,getSelectedIds:selectedNodeIds,
  getSelectedNode:placementParent,hasPoseDraft:()=>posePreview.has(poseContext()),download});
projectUI=createProjectUI({onMaterial:()=>materialDesk.library(),tabsHost:$('documentTabs'),resourcesHost:$('projectAssets'),getProject:projectController.getProject,getActiveScene:()=>project,getAssetItems:()=>[...projectController.getBrowserTextures(),...fxMaterialItems()],
  onBindMaterial:item=>materialDesk.assignSelected(item),onCopyMaterial:item=>materialDesk.library(null,item.materialId),
  cover:idleCovers(item=>sceneCover(item.scene,item.cover,prepareImages)),
  async onPreview(id){
    stopForDialog();const scene=await projectController.previewAsset(id);if(!scene)return;
    const resources=await prepareImages(scene),p=projectController.getProject();
    if(p.assets[id]?.scene!==scene||$('dialogRoot').firstElementChild)return;
    disposeScenePreview=previewScene({scene,resources,choice:p.session.covers?.[id],modal,close:closeDialog,save:c=>projectController.setCover(id,scene,c)});
  },
  onOpen:id=>id.startsWith('texture:')?showProjectTexture(id):projectController.openAsset(id),onActivateDocument:id=>projectController.openDocument(id),onNew:opts=>projectController.newPresetDialog(opts),onSave:projectController.save,onSaveAs:projectController.saveAs,onClose:projectController.close,onReorder:projectController.reorder,
  onInstantiate:(id,placement)=>id.startsWith('texture:')?placeProjectTexture(id,placement):projectController.instantiate(id,placement),onNewFolder:projectController.newFolder,onRename:projectController.rename,onSaveBranch:opts=>projectController.saveBranch(opts),
  onLocations:projectController.showLocations,onDuplicate:projectController.duplicateAsset,onDelete:projectController.deleteAsset,onMove:projectController.moveItem,
  folderPath:projectController.folderPath,displayPath:projectController.displayPath,texturePath:projectController.texturePath,onReveal:projectController.reveal,itemPath:projectController.itemPath,
  showPath:path=>{modal('复制资源路径','<input class="input" id="puPath" readonly aria-label="资源路径">');$('puPath').value=path;$('puPath').select();},
  onImport:importProjectAssets,onSelectResource:item=>{if(item.kind==='texture')showProjectTexture(item.id);},canEdit,toast,contextMenu:openContextMenu});
projectController.attachUI(projectUI);
document.addEventListener('atelier:menu-error',e=>toast(e.detail,true));

async function installResourceChange(next,label,context,selectedId=null,importedIds=[],{onInstall,animationId}={}){
  const errors=validateProject(next);if(errors.length)throw Error(errors[0]);
  const prepared=await prepareImages(next);
  if(!canEdit()||!contextIsCurrent(context)||animationId&&animation().id!==animationId)throw Error('工程已改变，请重新操作资源。');
  const before=project;project=next;imageLoadToken++;installImages(prepared);
  if(importedIds.length)state.importedTextureIds=[...new Set([...(state.importedTextureIds||[]),...importedIds])];
  if(selectedId){
    state.selected=selectedId;const l=project.layers.find(l=>l.bone===selectedId);if(l)state.selectedLayer=l.id;
    state.right='properties';state.tree='bones';state.playing=false;state.tool='move';state.cut=[];state.isolate=false;
  }
  onInstall?.();record(label,before);return true;
}
function importProjectAssets({folderId=projectUI.getFolder()}={}){
  const input=document.createElement('input');input.type='file';input.multiple=true;input.accept=projectFileTypes;
  input.onchange=()=>importProjectFiles([...input.files],folderId);input.click();
}
function pickSpineFolder(receive){
  const input=document.createElement('input');input.type='file';input.webkitdirectory=true;
  input.onchange=()=>{
    const files=[...input.files];
    if(!hasSpineFiles(files))return toast('请选择包含 .skel 或 Spine JSON、.atlas 和 PNG 的角色目录。',true);
    void receive(files);
  };
  input.click();
}
function imageFile(file){
  if(file.type.startsWith('image/'))return file;
  const type=({png:'png',jpg:'jpeg',jpeg:'jpeg',webp:'webp'})[file.name.split('.').pop().toLowerCase()];
  if(!type||typeof type!=='string')throw Error('无法导入「'+file.name+'」。请选择 PNG、JPG 或 WebP 图片。');
  return new File([file],file.name,{type:'image/'+type});
}
async function importSpineScene(files,folderId){
  const context=captureContext();
  if(workspaceReady)stopForDialog();
  const scene=await openSpineImport(files);
  if(!scene)return;
  if(!contextIsCurrent(context)||!canEdit())throw Error('当前项目已改变，请重新导入。');
  if(!await projectController.add(scene,{folderId,open:true}))return;
  const loose=scene.sourceRig.loosePages?' · 已用同名拆件补齐图集':'';
  toast(`已导入 ${scene.name} · ${scene.animations.length} 个动作 · ${scene.layers.length} 个附件${loose}`);
}
async function importProjectFiles(files,folderId){
  let reader;
  try{
    const original=projectController.getProject()?.id;
    files=await files;
    if(original!==projectController.getProject()?.id)throw Error('项目已改变，请重新导入。');
    if(!canEdit())throw Error('当前项目暂不可编辑。');
    if(!files.length)throw Error('请拖入图片、场景 JSON 或 Spine 角色文件夹。');
    if(hasSpineFiles(files))return await importSpineScene(files,folderId);
    const context=captureContext(),images=[],scenes=[];
    reader=importReader(files);
    for(const file of files){
      if(!/\.json$/i.test(file.name)){images.push(imageFile(file));continue;}
      const data=await reader.read(file);
      if(data.skeleton?.spine){reader.finish();return await importSpineScene(files,folderId);}
      if(data.format==='atelier-motion-project'){
        if(files.length!==1)throw Error('请单独打开完整项目备份。');
        if(!contextIsCurrent(context))throw Error('项目已改变，请重新导入。');
        reader.finish();await projectController.importBundle(data,folderId);return;
      }
      const start=performance.now();
      scenes.push((await importWorkspaceData(data,reader)).project);
      if(globalThis.kuroBenchmark)performance.measure('kuro.decode',{start});
      await reader.checkpoint();
    }
    if(!contextIsCurrent(context))throw Error('项目已改变，请重新导入。');
    // Mixed drops start their own resource transaction at the first image.
    if(images.length){reader.finish();await importResourceFiles(images,'texture',{fromProject:true});}
    const beforeInstall=images.length?undefined:async()=>{
      await reader.checkpoint('准备切换场景');
      if(!contextIsCurrent(context))throw Error('项目已改变，请重新导入。');
      reader.finish();
    };
    if(scenes.length&&!await projectController.addScenes(scenes,folderId,!images.length,reader.large,beforeInstall))return;
    if(scenes.length){workspace.showPanel('resources');toast('已导入当前工程 · '+(scenes.length===1?scenes[0].name:scenes.length+' 个场景'));}
    projectController.render();
  }catch(error){toast(error.message,error.name!=='AbortError');}
  finally{reader?.dispose();}
}
function getProjectTexture(id){return projectController.getBrowserTextures().find(item=>item.id===id);}
async function placeProjectTexture(id,placement={}){
  const item=getProjectTexture(id);if(!item)return toast('图片资源已不存在',true);
  if(!canEdit())return false;
  try{
    const context=captureContext(),next=clone(project),texture=addTextureResource(next,{name:item.name,src:item.src,width:item.width,height:item.height});
    const parent=placement.parent||placementParent();
    const node=placeTextureResource(next,texture,{parent,x:placement.x,y:placement.y});
    return await installResourceChange(next,'从项目资源放入图片',context,node);
  }catch(error){toast(error.message,true);return false;}
}
function showProjectTexture(id){
  const item=getProjectTexture(id);if(!item)return;
  workspace.showPanel('inspector');state.right='properties';
  $('rightContent').innerHTML='<section class="panel-section project-texture"><h2>'+esc(item.name)+'</h2><p class="node-type-caption">Texture2D · '+(item.draft?'当前场景 · 待保存':'项目资源')+'</p><img class="project-texture-preview" src="'+esc(item.src)+'" alt="'+esc(item.name)+'"><p class="help-text">'+item.width+' × '+item.height+' px</p><p class="help-text" id="projectTexturePath">'+(item.draft?'Ctrl S 保存场景后可在其他场景使用':esc(item.path))+'</p><button class="btn primary full" id="projectTexturePlace">放入当前场景</button>'+(item.draft?'':'<button class="btn secondary full" id="projectTextureSource">打开所属场景</button>')+'</section>';
  $('projectTexturePlace').onclick=()=>placeProjectTexture(id);
  if(!item.draft){
    $('projectTextureSource').onclick=()=>projectController.openAsset(item.sourceAssetId);
    if(projectController.folderPath()){
      const label=$('projectTexturePath');
      label.classList.add('sc-source-path');
      projectController.texturePath(item).then(file=>{
        if(label.isConnected)label.textContent=label.title=file;
      }).catch(error=>{if(label.isConnected)label.textContent=error.message;});
    }
  }
}
function importResources(kind='texture'){
  const input=document.createElement('input');input.type='file';input.multiple=kind!=='scene';input.accept=kind==='scene'?'.json,application/json':'image/*';
  input.onchange=async()=>{try{await importResourceFiles([...input.files],kind);}catch(error){toast(error.message,true);}};
  input.click();
}
async function importResourceFiles(files,kind='texture',{fromProject=false}={}){
  if(!files.length)return;
  if(files.length>40)throw Error('请每次导入最多 40 份资源。');
  if(!canEdit())throw Error('工作区暂时只读，请稍后导入。');
  const context=captureContext(),next=clone(project),importedIds=[];let selected;
  for(const file of files){
    if(kind==='scene'||file.name.toLowerCase().endsWith('.json')){
      const source=await importProjectFile(file);selected={kind:'scene',id:addSceneResource(next,source)};
    }else{
      const src=await fileData(file),im=await loadImage(src),data={src,width:im.naturalWidth,height:im.naturalHeight,name:file.name.replace(/\.[^.]+$/,'')};
      if(kind==='reference'){next.references??=[];next.references.push(data);selected={kind:'reference',id:String(next.references.length-1)};}
      else{
        selected={kind:'texture',id:addTextureResource(next,data)};
        if(fromProject)importedIds.push(selected.id);
      }
    }
  }
  if(await installResourceChange(next,'导入资源',context,null,importedIds)){
    workspace.showPanel('resources');resourceBrowser.select(selected);
    if(fromProject){
      const item=projectController.getBrowserTextures().find(texture=>texture.src===next.textures[selected.id].src);
      if(item)projectUI.focusAsset(item.id,{inspect:false});
      toast(item?.draft?'图片可拖入当前场景 · Ctrl S 保存后可跨场景使用':'图片已在资源库中，可拖入画布使用');
    }else toast('已导入资源库，可拖入画布使用');
  }
}
async function placeResource(resource,placement={}){return placeResources([resource],placement);}
async function placeResources(resources,placement={}){
  if(!canEdit())throw Error('工作区暂时只读，请稍后放置资源。');
  if(!resources.length||resources.length>MAX_RESOURCE_PLACEMENT)throw Error('每次可放入 1 到 '+MAX_RESOURCE_PLACEMENT+' 项资源。');
  const context=captureContext(),next=clone(project),created=[];
  const parent=placement.parent||presetRoot(next).id,origin=sceneOrigin(next);
  for(const [index,resource]of resources.entries()){
    const entry=findResource(next,resource);if(!entry)throw Error('资源已不存在，请重新选择。');
    const offset=index*24,options={parent,x:(placement.x??origin.x)+offset,y:(placement.y??origin.y)+offset};let id;
    if(resource.kind==='scene'){
      const source=next.sceneLibrary[resource.id].scene,clip=defaultSourceClip(source,animation());
      id=instantiateScene(next,resource.id,{...options,clipId:animation().id,sourceClip:clip.id,at:0,repeat:clip.loop,useClipTrack:true,
        scale:Math.min(1,next.canvas.width/source.canvas.width,next.canvas.height/source.canvas.height)});
    }else{
      let textureId=resource.id;
      if(resource.kind==='reference'){const im=await loadImage(entry.src);textureId=addTextureResource(next,{...entry,width:im.naturalWidth,height:im.naturalHeight});}
      id=placeTextureResource(next,textureId,options);
    }created.push(id);
  }
  if(await installResourceChange(next,resources.length>1?'放入 '+resources.length+' 项资源':'放入资源',context,created.at(-1))){
    selectNodes(created,{primary:created.at(-1)});workspace.showPanel('hierarchy');workspace.showPanel('inspector');canvas.focus({preventScroll:true});toast('已放入场景 · '+resources.length+' 项，可整体撤销');
  }
}
function textureAuditDialog(){
  stopForDialog();const context=captureContext(),rows=textureAudit(project);
  const label=i=>`${esc(i.name)} · ${i.width} × ${i.height}`;
  modal('纹理查重与替换',`<p class="help-text">当前场景 · ${rows.length} 张纹理，${rows.filter(i=>i.duplicates.length).length} 张内容重复。按同名或资源 ID 匹配，尺寸须相同。</p>
    <input class="input" type="file" id="auditFiles" multiple accept="image/png,image/jpeg,image/webp"><p class="help-text" role="status" id="auditPlan"></p>
    ${rows.map((i,n)=>`<details><summary>${label(i)} · 引用 ${i.usages.length}${i.duplicates.length?' · 同图 '+esc(i.duplicates.join('、')):''}</summary>
      ${i.usages.map((u,j)=>`<button class="btn ghost full" data-use="${n},${j}">${esc(u.name)} · ${esc(u.detail)}</button>`).join('')}
      ${i.canRemove?`<button class="btn secondary" data-prune="${n}">移除未用纹理</button>`:''}</details>`).join('')}`,
    '<button id="auditApply" class="btn primary" disabled>替换匹配项</button>');
  const files=$('auditFiles'),apply=$('auditApply'),summary=$('auditPlan');let plan=[];
  for(const el of $('dialogRoot').querySelectorAll('[data-use]'))el.onclick=()=>{
    const [n,j]=el.dataset.use.split(','),usage=rows[n].usages[j];closeDialog();revealResourceUsage(usage);
  };
  for(const el of $('dialogRoot').querySelectorAll('[data-prune]'))el.onclick=()=>{
    if(canEdit()&&contextIsCurrent(context)&&commit('移除未用纹理',p=>removeUnusedResources(p,[rows[el.dataset.prune]]))){closeDialog();textureAuditDialog();}
  };
  files.onchange=async()=>{
    apply.disabled=files.disabled=true;plan=[];summary.textContent='正在核对…';
    try{
      const images=[];
      for(const file of files.files){const src=await fileData(file),im=await loadImage(src);images.push({name:file.name,src,width:im.naturalWidth,height:im.naturalHeight});}
      plan=textureReplacementPlan(project,images).filter(({image,item})=>image.src!==item.src);
      summary.textContent=plan.length?'将替换 '+plan.map(({item})=>`${item.name}（${item.usages.length} 处引用）`).join('、'):'没有内容变化';
      apply.disabled=!canEdit()||!plan.length;
    }catch(error){summary.textContent=error.message;}
    finally{files.disabled=false;}
  };
  apply.onclick=async()=>{
    apply.disabled=files.disabled=true;
    try{
      const next=clone(project);
      for(const {item,image} of plan)replaceTextureResource(next,item.id,image);
      $('dialogRoot').firstElementChild.dataset.exporting='true';
      try{await installResourceChange(next,`替换 ${plan.length} 张纹理`,context);}
      finally{delete $('dialogRoot').firstElementChild.dataset.exporting;}
      closeDialog();
    }catch(error){summary.textContent=error.message;files.disabled=false;}
  };
}
function reimportTexture(resource){
  const entry=findResource(project,resource);if(!entry||entry.kind!=='texture'||entry.readOnly)return toast('此资源不支持重新导入。',true);
  const context=captureContext(),input=document.createElement('input');input.type='file';input.accept='image/*';
  input.onchange=async()=>{
    if(!input.files[0])return;
    try{
      const src=await fileData(input.files[0]),im=await loadImage(src);
      if(!canEdit()||!contextIsCurrent(context))throw Error('工程已改变，请重新选择要更新的资源。');
      const next=clone(project);replaceTextureResource(next,resource.id,{src,width:im.naturalWidth,height:im.naturalHeight});
      if(await installResourceChange(next,'重新导入纹理 · '+entry.name,context)){resourceBrowser.select(resource);toast('已更新原纹理，所有使用处同步；可撤销。');}
    }catch(error){toast(error.message,true);}
  };input.click();
}
function revealResourceUsage(usage){
  if(usage.clipId){state.animation=usage.clipId;state.time=usage.time;state.stage='preview';state.autoKey=false;}
  if(usage.kind==='layer'||usage.kind==='instance'||usage.kind==='node'){
    state.tree='bones';selectNode(usage.nodeId,usage.kind==='layer'?usage.id:undefined);workspace.focusPanel('hierarchy');frameSelection();
  }else if(usage.kind==='appearance'){
    commit('切换外观预览',p=>{p.appearance=usage.id;});setStage('states');workspace.showPanel('inspector');
  }else if(usage.kind==='source')return scenes.openSource(usage.sourceId);
}

let lastFocus=null,disposeScenePreview=null;
function closeDialog(){if(workspaceBusy||$('dialogRoot').querySelector('[data-exporting]'))return;disposeScenePreview?.();disposeScenePreview=null;const session=authoringSession;authoringSession=null;session?.dispose('closed');workflow.notifyClosed();$('dialogRoot').innerHTML='';lastFocus?.focus?.();}
function modal(title,body,footer=''){
  if(workspaceBusy)return;
  $('toastRegion').replaceChildren();
  disposeScenePreview?.();disposeScenePreview=null;
  closeContextMenu({restoreFocus:false});
  lastFocus=document.activeElement;
  $('dialogRoot').innerHTML='<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="dialogTitle"><header class="modal-header"><h2 id="dialogTitle">'+esc(title)+'</h2><button class="icon-btn" id="closeDialogBtn" aria-label="关闭">'+icon('x')+'</button></header><div class="modal-body">'+body+'</div>'+(footer?'<footer class="modal-footer">'+footer+'</footer>':'')+'</section></div>';
  $('closeDialogBtn').onclick=closeDialog;
  $('dialogRoot').firstElementChild.addEventListener('pointerdown',e=>{if(e.target===e.currentTarget)closeDialog();});
  const dialog=$('dialogRoot').firstElementChild;
  requestAnimationFrame(()=>{
    if(dialog.isConnected&&!dialog.contains(document.activeElement))dialog.querySelector('input:not([type=hidden]),textarea,button')?.focus();
  });
}
function settingsDialog(){
  modal('AI 连接设置','<h3>动作模型 · 修改关键帧</h3>'+ai.settingsHTML()+'<div class="divider"></div><details class="workflow-connection"><summary>图像模型 · 拆层、补绘与战损</summary>'+workflow.settingsHTML()+'</details>');
  ai.bindSettings($('dialogRoot'));workflow.bindSettings($('dialogRoot'));
}
function onionSettingsDialog(){
  const current={...onionDefaults,...state.onion};
  modal('前后帧叠影',`<p class="onion-settings-note">蓝色为前帧，粉色为后帧。叠影只在暂停时显示，导出时自动隐藏。</p><div class="onion-settings-grid">
    <label class="field"><span>采样方式</span><select class="input" id="onionMode"><option value="frames">固定帧间隔</option><option value="keys">相邻关键帧</option></select></label>
    <label class="field"><span>采样间隔（帧）</span><input id="onionFrames" class="input" aria-label="叠影采样间隔" type="number" min="1" max="24" step="1" value="${esc(current.frames)}"></label>
    <label class="field"><span>方向</span><select class="input" id="onionDirection"><option value="both">前后帧</option><option value="before">仅前帧</option><option value="after">仅后帧</option></select></label>
    <label class="field"><span>每侧姿势数</span><select id="onionCount" class="input" aria-label="每侧叠影数量"><option value="1">1 个</option><option value="2">2 个</option></select></label>
    <label class="field"><span>不透明度 %</span><input id="onionOpacity" class="input" aria-label="叠影不透明度" type="number" min="5" max="60" step="1" value="${Math.round(current.opacity*100)}"></label>
    <label><input type="checkbox" id="onionBranch" ${current.branch?'checked':''}> 仅所选分支</label>
    <label><input type="checkbox" id="onionSkeleton" ${current.skeleton?'checked':''}> 叠加骨架</label></div><p class="onion-settings-note">间隔沿用时间轴帧率。循环动作可跨首尾比较。粒子和拖尾不参与叠影。</p>`, '<button class="btn ghost" id="onionCancel">取消</button><button class="btn primary" id="onionApply">应用预览设置</button>');
  $('onionCount').value=String(current.count);$('onionMode').value=current.mode;$('onionDirection').value=current.direction;
  $('onionMode').onchange=()=>{$('onionFrames').disabled=$('onionMode').value==='keys';};$('onionMode').onchange();
  $('onionCancel').onclick=closeDialog;
  $('onionApply').onclick=()=>{
    const frames=$('onionFrames').disabled?current.frames:Number($('onionFrames').value),count=Number($('onionCount').value),opacity=Number($('onionOpacity').value)/100;
    if(!Number.isInteger(frames)||frames<1||frames>24||![1,2].includes(count)||!Number.isFinite(opacity)||opacity<.05||opacity>.6)return toast('间隔为 1–24 帧，不透明度为 5%–60%。',true);
    state.onion={frames,count,opacity,skeleton:$('onionSkeleton').checked,mode:$('onionMode').value,direction:$('onionDirection').value,branch:$('onionBranch').checked};state.onionEnabled=true;closeDialog();draw();
  };
}
async function openSourceImage(src,name,operation=beginProjectLoad(),{openCut=true}={}){
  const im=await loadImage(src),next=createSourceLayerProject({src,width:im.naturalWidth,height:im.naturalHeight,name});
  await replaceProject(next,'从原画新建预设',{...operation,nextNavigation:[]});state.stage='assets';state.tree='bones';state.inspectLayer=false;state.right='properties';state.tool='move';state.cutRemainderId=null;state.time=0;
  refresh();fit();if(openCut)startStudio();
}
function creationDialog(){
  stopForDialog();
  modal('原画与部件重绘','<div class="art-choices">'+
    '<h3>拆分原画</h3><button id="sourceCreateOption">'+icon('folder',18)+'从图片文件新建场景…</button>'+
    '<button id="sourceCurrentOption">'+icon('image',18)+'从当前原画新建场景<span>'+esc(project.asset?.src?project.name:'无原画')+'</span></button>'+
    '<h3>部件重绘</h3><button id="aiRedrawOption">'+icon('sparkles',18)+'AI 重绘部件图集…<span>需要图像服务</span></button></div>');
  $('sourceCreateOption').onclick=()=>{closeDialog();chooseImage('character');};
  $('sourceCurrentOption').disabled=!project.asset?.src;
  $('sourceCurrentOption').onclick=async()=>{try{const src=project.asset.src,name=project.name;closeDialog();await openSourceImage(src,name+' · 原画拆层');}catch(e){toast(e.message,true);}};
  $('aiRedrawOption').onclick=()=>workflow.open();
}
function chooseImage(mode){
  state.importMode=mode;$('fileInput').multiple=mode!=='character';$('fileInput').click();
}
async function exportDialog(initial){
  stopForDialog();
  if(!await projectController.loadAll())return;
  showExportDialog({scene:project,workspace:projectController.getProject(),clip:animation(),time:state.time,range:timeline.selection(),hasDraft:posePreview.has(poseContext()),
    blending:displayedFrame?.transition!=null||!!displayedFrame?.overlay,modal,closeDialog,toast,initial});
}
function newAnimationDialog(){
  modal('新建动作','<label class="field"><span>动作名称</span><input class="input" id="newActionName" value="新动作" maxlength="40"></label><label class="field"><span>创建方式</span><select class="input" id="newActionMode"><option value="clone">复制当前动作，继续调整</option><option value="empty">从空白动作开始</option></select></label>', '<button class="btn primary" id="createActionBtn">创建动作</button>');
  $('createActionBtn').onclick=()=>{
    state.playing=false;state.stage='animate';state.tool='select';state.right='properties';const name=$('newActionName').value.trim()||'新动作',mode=$('newActionMode').value,id='clip_'+Date.now();
    commit('创建动作',p=>{
      const origin=animation().id,a=mode==='clone'?clone(animation()):{duration:1.2,loop:false,tracks:{},events:[]};a.id=id;a.name=name;p.animations.push(a);
      for(const b of p.bones)if(b.sceneInstance&&mode==='clone'&&b.sceneInstance.bindings[origin])b.sceneInstance.bindings[id]=clone(b.sceneInstance.bindings[origin]);
      if(p.bones.some(b=>b.sceneInstance))refreshSceneInstances(p);
      state.animation=id;state.time=0;
    });closeDialog();
  };
}
function eventDialog(){timeline.marker('events');}
function helpDialog(){
  modal('编辑器使用指南',`<div class="help-intro"><span class="eyebrow">KuroNeko Motion · ${esc(versionLabel)}</span><h2>从一个场景开始</h2><p>在资源库点「新建」创建场景。旧版场景 JSON 可以直接拖入资源库。骨骼、蒙皮、时间轴和属性动画共用当前场景与撤销历史。</p></div><div class="help-steps">
    <div><b>01</b><span><strong>拖入图片与场景</strong><small>把图片拖到画布或节点树可创建图片节点。拖到资源库会显示可直接放置的贴图，Ctrl S 保存后可跨场景复用。拖入单个场景 JSON 会导入并打开。切到另一个场景，再把源场景拖到画布创建引用实例。</small></span></div>
    <div><b>Spine</b><span><strong>导入 Spine 3.6 动作</strong><small>拖入角色文件夹，或按 Ctrl O 一起选中 .skel 或 Spine JSON、.atlas 和图集 PNG。每次导入新建一个场景，约束烘焙为关键帧。若只有 .spine 源工程，请先在 Spine 中导出骨架与图集。</small></span></div>
    <div><b>02</b><span><strong>选择与编辑</strong><small>点击“添加节点”选择 Node、Node2D、图片、骨骼、挂点、粒子或刀光。Node 只组织层级，Node2D 及空间节点才有变换。点击画布或场景树选中，Ctrl / Cmd 多选，Shift 连选。W 移动、E 旋转、R 缩放，F 聚焦；Alt 点击选择引用内部节点。</small></span></div>
    <div><b>03</b><span><strong>预览与录制</strong><small>拖动标尺或播放时，检查器显示当前帧的局部变换。退出预览可查看基础值。开启「录制」后，修改变换会在当前时间写入关键帧。</small></span></div>
    <div><b>轨道</b><span><strong>选择一拍并移帧</strong><small>展开时间轴分组，右键轨道名固定常用轨。「仅有键」显示当前动作有变换键或图片键的节点。拖空白处可跨屏框选，也可 Shift 拖标尺后按 Ctrl A。右键所选键，点「移动所选关键帧…」输入 +2 或 -2。切到曲线后横拖整组改时，纵拖单键改值。</small></span></div>
    <div><b>04</b><span><strong>预览与绑定工具</strong><small>拖动时间尺或播放头只改变时间。Shift 拖标尺建立循环选区；清除选区回到整段。循环按钮只控制预览，动作默认循环在“管理动作”里设置。骨骼绑定、网格、权重各从选中节点的检查器进入，完成工具后继续当前文档。</small></span></div>
    <div><b>05</b><span><strong>整理自己的工作区</strong><small>在场景标签上按左右键切换，配合 Alt 调整顺序。拖窗口标签可停靠或浮动，双击最大化，Esc 恢复。把场景或目录拖到文件夹或路径栏可移动资源。将节点拖进资源库能另存为场景。</small></span></div>
    <div><b>06</b><span><strong>属性动画与保存</strong><small>选中粒子或拖尾，点击参数旁的菱形，或打开属性动画窗口。改值或点击菱形在当前时间打帧，可调整曲线、移动和删除关键帧。Ctrl S 保存预设，完整项目备份可迁移工程。Godot 支持粒子初值、透明度和拖尾属性。</small></span></div></div>
    <h3 class="section-title">常用快捷键</h3><div class="shortcut-grid">${[['空格','播放 / 暂停'],['Shift 空格','预览选中资源 / 设置场景封面'],['K','记录当前姿势'],['Ctrl Z / Ctrl Shift Z','撤销 / 重做'],['Ctrl S / Ctrl Shift S','保存预设 / 另存为'],['Ctrl N / Ctrl Shift N','新建场景 / 新建 2D 场景'],['F / Home','聚焦选择 / 查看全部'],['W / E / R / H','移动 / 旋转 / 缩放 / 平移画布'],['拖动标尺','连续预览'],['Shift 拖标尺','建立循环选区'],['Ctrl C / V','时间轴内复制 / 粘贴关键帧'],['Ctrl D','层级内复制分支'],['Delete','删除所在面板选中的内容'],['F2','重命名节点或资源'],['Shift F','专注画布'],['Ctrl Shift P','搜索编辑器命令'],['F10','打开应用菜单']].map(([key,desc])=>'<span class="shortcut">'+key+'</span><span>'+desc+'</span>').join('')}</div>
    <div class="connection-note">${folderHost?'Ctrl Shift O 打开 project.kuro。「项目 → 打开工程目录」查看当前工程。右键资源、文件夹或动作可在资源管理器中定位。<br>':''}「文件 → 导出场景」输出场景、图片、透明序列、运行包或 Godot Bank 工程。可展开查看受限的节点和通道。「项目 → 导出完整项目备份」保留全部场景与草稿。</div>`);
}
function fileData(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('无法读取文件'));reader.readAsDataURL(file);});}
async function importImages(files,mode){
  if(!files.length)return;
  try{
    if(mode==='append'){
      const origin=sceneOrigin(project);
      await desk.addImages([...files],presetRoot(project).id,origin.x,origin.y,$('canvasWrap'));
      toast('图片已追加到当前场景');return;
    }
    if(mode==='reference'){
      const operation=captureContext();
      const refs=await Promise.all([...files].map(async f=>({name:f.name,src:await fileData(f)})));
      if(!contextIsCurrent(operation))throw new Error('工程已改变，请重新导入参考图');
      commit('添加参考图',p=>{p.references??=[];p.references.push(...refs);});toast('参考图已添加到素材库');return;
    }
    const operation=beginProjectLoad(),src=await fileData(files[0]);await openSourceImage(src,files[0].name.replace(/\.[^.]+$/,''),operation);
  }catch(e){toast(e.message,true);}
}
$('fileInput').addEventListener('change',async e=>{await importImages(e.target.files,state.importMode||'reference');e.target.value='';});
$('projectInput').addEventListener('change',async e=>{
  if(projectController.ready){const files=[...e.target.files];e.target.value='';if(files.length)await importProjectFiles(files,projectUI.getFolder());return;}
  try{if(!e.target.files[0])return;const file=e.target.files[0],data=JSON.parse(await file.text());if(data.format==='atelier-motion-project'){await projectController.importBundle(data);return;}const operation=beginProjectLoad(),workspace=await importWorkspaceFile(file);await restoreWorkspace(workspace,'打开预设',operation);toast('预设已打开');}
  catch(error){toast(error.message,true);}e.target.value='';
});
$('appearanceInput').addEventListener('change',async e=>{
  try{if(!e.target.files[0]||!pendingAppearance)return;const operation=captureContext(),appearanceId=pendingAppearance,src=await fileData(e.target.files[0]),im=await loadImage(src);if(!contextIsCurrent(operation))throw new Error('工程已改变，请重新导入状态图');
    const base=project.textures.normal||project.textures[project.layers[0]?.texture];
    if(!base)throw new Error('当前预设没有可替换的图集，请先添加图片节点。');
    if(im.naturalWidth!==base.width||im.naturalHeight!==base.height)throw new Error('换皮图集必须与默认图集像素尺寸、部件布局一致');
    const id=appearanceId;commit('导入换皮图集',p=>{p.textures[id]={src,width:im.naturalWidth,height:im.naturalHeight};p.appearances[id].texture=id;p.appearance=id;});await loadImages();refresh();toast('各部件已接入新的换皮贴图');
  }catch(error){toast(error.message,true);}finally{e.target.value='';pendingAppearance=null;}
});
document.querySelectorAll('#stageTabs [data-stage]').forEach(el=>el.onclick=()=>setStage(el.dataset.stage));
document.querySelectorAll('[data-tool]').forEach(el=>el.onclick=()=>setTool(el.dataset.tool));
document.querySelectorAll('[data-tree]').forEach(el=>el.onclick=()=>{state.tree=el.dataset.tree;refresh();});
document.querySelectorAll('[data-right]').forEach(el=>el.onclick=()=>{if(el.dataset.right==='ai'){workspace.focusPanel('ai');renderAiPanel();return;}state.right=el.dataset.right;refresh();});
document.querySelectorAll('[data-timeline]').forEach(el=>el.onclick=()=>{
  if(trackDrag||state.timeline===el.dataset.timeline)return;
  state.timeline=el.dataset.timeline;tabs('[data-timeline]','timeline',state.timeline);renderTimeline();
});
$('layerSearch').oninput=renderTree;
$('layerSearch').onkeydown=e=>{
  if(e.isComposing||e.ctrlKey||e.altKey||e.metaKey||!['Enter','ArrowDown','ArrowUp'].includes(e.key))return;
  const results=$('treeList').querySelectorAll('[data-bone]:not(.an-context-only)');
  const row=results[e.key==='ArrowUp'?results.length-1:0];
  if(!row)return;
  e.preventDefault();selectNode(row.dataset.bone);
  $('treeList').querySelector('.primary-selection')?.focus();
};
$('treeList').setAttribute('aria-multiselectable','true');
$('treeList').onclick=e=>{
  if(Date.now()<(state.suppressTreeClickUntil||0))return;
  const layerVisible=e.target.closest('[data-layer-visible]'),layerLock=e.target.closest('[data-layer-lock]'),layerRow=e.target.closest('[data-layer]');
  if(layerVisible){commit('切换图层显隐',p=>{const l=assertEditableLayer(p,layerVisible.dataset.layerVisible);l.visible=l.visible===false;});return;}
  if(layerLock){commit('切换图层锁定',p=>{const l=assertEditableLayer(p,layerLock.dataset.layerLock);l.locked=!l.locked;});return;}
  if(layerRow){const selected=project.layers.find(l=>l.id===layerRow.dataset.layer);selectFromTree(selected.bone,e,selected.id);return;}
  const lock=e.target.closest('[data-lock]'),visible=e.target.closest('[data-visible]'),row=e.target.closest('[data-bone]'),part=e.target.closest('[data-part]');
  if(lock){commit('切换骨骼锁定',p=>{const b=p.bones.find(x=>x.id===lock.dataset.lock);b.locked=!b.locked;});return;}
  if(visible){commit('切换节点显隐',p=>setNodeHidden(p,visible.dataset.visible,visible.getAttribute('aria-pressed')!=='true'));return;}
  if(row){
    // A selection change can move a row before the second click arrives.
    if(e.detail===2&&row.dataset.bone===state.selected&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&isLayered())return desk.details();
    selectFromTree(row.dataset.bone,e);$('timelineTracks').querySelector('.t-row.current')?.scrollIntoView({block:'nearest'});
  }
  if(part){state.activePart=part.dataset.part;state.stage='assets';state.right='properties';refresh();}
};
$('treeList').addEventListener('contextmenu',e=>{
  e.preventDefault();
  const row=e.target.closest('[data-bone]'),layerRow=e.target.closest('[data-layer]');
  if(row){desk.context(row.dataset.bone,{x:e.clientX,y:e.clientY},[{label:'聚焦选中节点',shortcut:'F',action:frameSelection}]);return;}
  if(layerRow){layerContextMenu(layerRow.dataset.layer,e.clientX,e.clientY);return;}
  openContextMenu({x:e.clientX,y:e.clientY,label:'层级',items:[
    {label:'添加节点…',action:()=>desk.nodeDialog()},
    {label:'实例化子场景…',disabled:!isLayered(),action:openQuickInstantiateDialog},
    {label:'打开资源库',action:()=>workspace.focusPanel('resources')}
  ]});
});
$('treeList').addEventListener('keydown',e=>{
  if(e.isComposing||e.target.closest('button,input'))return;
  const rows=[...$('treeList').querySelectorAll('[role="treeitem"]')],at=rows.findIndex(row=>row.dataset.bone?row.dataset.bone===state.selected:row.dataset.layer===state.selectedLayer);
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){e.preventDefault();e.stopPropagation();if(state.tree==='parts'&&isLayered()){const ids=rows.map(row=>row.dataset.layer);selectLayers(ids,{primary:ids.at(-1)});}else{const ids=rows.map(row=>row.dataset.bone).filter(id=>project.bones.find(n=>n.id===id)?.parent);selectNodes(ids,{primary:ids.at(-1)});}return;}
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    const step=e.key==='ArrowDown'?1:-1;
    let next=at+step;
    while(rows[next]?.classList.contains('an-context-only'))next+=step;
    e.preventDefault();e.stopPropagation();
    const target=rows[next];
    if(target){
      const item=target.dataset.layer&&project.layers.find(l=>l.id===target.dataset.layer);
      selectFromTree(target.dataset.bone||item?.bone,e,item?.id);
      $('treeList').querySelector('.primary-selection')?.scrollIntoView({block:'nearest'});
    }
  }else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
    const selected=rows[at],expanded=selected?.getAttribute('aria-expanded'),fold=selected?.querySelector('[data-fold]');
    if(fold&&expanded===(e.key==='ArrowRight'?'false':'true'))fold.click();
    else if(e.key==='ArrowLeft'&&selected?.dataset.treeParent)selectNode(selected.dataset.treeParent);
    else if(e.key==='ArrowRight'&&expanded==='true'&&Number(rows[at+1]?.getAttribute('aria-level'))>Number(selected.getAttribute('aria-level')))selectNode(rows[at+1].dataset.bone);
    const current=$('treeList').querySelector('[aria-selected="true"][tabindex="0"]');
    current?.focus({preventScroll:true});current?.scrollIntoView({block:'nearest'});
    e.preventDefault();e.stopPropagation();
  }
});
function selectedLayerIds(){
  return syncLayerSelection(project,state);
}
function orderSelectedLayers(options){const ids=selectedLayerIds();if(ids.length)commit('调整图层前后顺序',doc=>reorderLayers(doc,ids,options));}
let layerOrderDrag=null;
$('treeList').addEventListener('dragstart',e=>{
  const row=e.target.closest('[data-layer]');if(!row)return;
  const item=project.layers.find(l=>l.id===row.dataset.layer);if(!item||item.locked||item.instanceOwner){e.preventDefault();return;}
  const ids=selectedLayerIds();selectLayers(ids.includes(item.id)?ids:[item.id],{primary:item.id,refresh:false});
  layerOrderDrag={project,revision:state.revision,ids:selectedLayerIds()};e.dataTransfer.setData('application/x-atelier-layers',JSON.stringify(layerOrderDrag.ids));e.dataTransfer.effectAllowed='move';
});
function clearLayerDrop(){for(const row of $('treeList').querySelectorAll('.layer-drop-before,.layer-drop-after'))row.classList.remove('layer-drop-before','layer-drop-after');}
$('treeList').addEventListener('dragover',e=>{
  if(!layerOrderDrag)return;const row=e.target.closest('[data-layer]');if(!row)return;e.preventDefault();clearLayerDrop();
  const rect=row.getBoundingClientRect();row.classList.add(e.clientY<rect.top+rect.height/2?'layer-drop-before':'layer-drop-after');e.dataTransfer.dropEffect='move';
});
$('treeList').addEventListener('drop',e=>{
  if(!layerOrderDrag)return;e.preventDefault();const active=layerOrderDrag,row=e.target.closest('[data-layer]');layerOrderDrag=null;clearLayerDrop();state.suppressTreeClickUntil=Date.now()+250;
  if(!row||active.project!==project||active.revision!==state.revision)return;
  const rect=row.getBoundingClientRect(),side=e.clientY<rect.top+rect.height/2?'after':'before';
  commit('拖动图层排序',doc=>reorderLayers(doc,active.ids,{targetId:row.dataset.layer,side}));
});
$('treeList').addEventListener('dragend',()=>{layerOrderDrag=null;clearLayerDrop();state.suppressTreeClickUntil=Date.now()+250;});
function layerContextMenu(id,x,y){
  const item=project.layers.find(l=>l.id===id);if(!item)return;
  state.tree='bones';state.inspectLayer=true;const ids=selectedLayerIds();selectLayers(ids.includes(id)?ids:[id],{primary:id});
  const readonly=!!item.instanceOwner||!!bone().instanceOwner,locked=readonly||item.locked;
  openContextMenu({x,y,label:'图层 · '+item.name,items:[
    {label:'图层属性',action:()=>{state.stage='assets';state.right='properties';refresh();workspace.focusPanel('inspector');}},
    {label:'聚焦选中图层',shortcut:'F',action:frameSelection},
    {label:state.isolate?'显示全部图层':'单独查看该图层',action:()=>{state.isolate=!state.isolate;refresh();}},
    {separator:true},
    {label:item.visible===false?'显示图层':'隐藏图层',disabled:readonly,action:()=>commit('切换图层显隐',p=>{const l=assertEditableLayer(p,id);l.visible=l.visible===false;})},
    {label:item.locked?'解锁图层':'锁定图层',disabled:readonly,action:()=>commit('切换图层锁定',p=>{const l=assertEditableLayer(p,id);l.locked=!l.locked;})},
    {label:'前移一层',disabled:locked,action:()=>orderSelectedLayers({direction:'forward'})},
    {label:'后移一层',disabled:locked,action:()=>orderSelectedLayers({direction:'backward'})},
    {label:'置于最前',disabled:locked,action:()=>orderSelectedLayers({direction:'front'})},
    {label:'置于最后',disabled:locked,action:()=>orderSelectedLayers({direction:'back'})},
    {separator:true},
    {label:'拆分图层…',disabled:locked,action:()=>startStudio(id)},
    {label:'编辑蒙皮…',disabled:locked||item.visible===false,action:()=>startSkin(id)},
    {label:'替换贴图…',disabled:locked,action:()=>importLayerDialog(true)}
  ]});
}
$('assetList').onclick=e=>{
  const ref=e.target.closest('[data-reference]');if(ref){const r=project.references[Number(ref.dataset.reference)];modal(r.name,'<img class="reference-image" alt="'+esc(r.name)+'" src="'+esc(r.src)+'">');return;}
  if(e.target.closest('[data-base-asset]')){setStage('assets');}
};
function openQuickInstantiateDialog(){
  if(!canEdit())return;
  if(!projectController?.ready)return scenes.chooser();
  stopForDialog();
  const activeAssetId=projectController.getActiveAssetId();
  const allAssets=projectController.getAssetList().filter(a=>a.id!==activeAssetId).map(a=>({...a,path:projectController.displayPath(a)}));
  const selected=project.bones.find(n=>n.id===state.selected);
  const targetParent=selected?.instanceOwner||selected?.id||presetRoot(project)?.id;
  const parentName=project.bones.find(n=>n.id===targetParent)?.name||'根节点';
  modal('实例化子场景',
    '<p class="help-text">选择一个项目场景，作为引用实例挂载到「'+esc(parentName)+'」下。</p>'+
    (allAssets.length?
      '<label class="an-node-search" style="border:1px solid var(--line);border-radius:3px;margin-bottom:10px">'+icon('search',15)+'<input id="instSceneSearch" type="search" role="combobox" aria-label="搜索场景名称或路径" aria-expanded="true" aria-controls="instSceneList" placeholder="搜索场景名称或路径…" autocomplete="off"></label>'+
      '<div id="instSceneList" class="pm-list" style="max-height:280px" role="listbox" aria-label="可实例化的场景"></div>'
    :'<div class="pm-empty">当前项目中还没有其他可引用的场景。<br>请先新建另一个场景，或将节点保存为独立场景。</div>'),
    '<button class="btn ghost" id="instSceneCancel">取消</button>'+(allAssets.length?'<button class="btn primary" id="instSceneConfirm">实例化</button>':'<button class="btn primary" id="instSceneNew">新建场景…</button>'));
  $('instSceneCancel').onclick=closeDialog;
  if(!allAssets.length){
    $('instSceneNew').onclick=()=>{closeDialog();projectController.newPresetDialog();};
    return;
  }
  let picked=allAssets[0].id,filtered=allAssets;
  const listEl=$('instSceneList'),searchEl=$('instSceneSearch'),confirmBtn=$('instSceneConfirm');
  const applyNow=async()=>{
    if(!picked||!listEl.isConnected)return;
    closeDialog();
    await projectController.instantiate(picked,{parent:targetParent});
  };
  function selectCandidate(id){
    picked=id;
    for(const btn of listEl.querySelectorAll('[data-inst-id]')){
      const selected=btn.dataset.instId===picked;
      btn.classList.toggle('is-selected',selected);btn.setAttribute('aria-selected',String(selected));
      if(selected){searchEl.setAttribute('aria-activedescendant',btn.id);btn.scrollIntoView({block:'nearest'});}
    }
    if(!picked)searchEl.removeAttribute('aria-activedescendant');
    confirmBtn.disabled=!picked;
  }
  const paint=()=>{
    const q=(searchEl.value||'').trim().toLowerCase();
    filtered=allAssets.filter(a=>!q||(a.name+' '+a.path).toLowerCase().includes(q));
    listEl.innerHTML=filtered.map((a,i)=>`<button type="button" role="option" id="inst-option-${i}" tabindex="-1" class="sd-list-row" data-inst-id="${esc(a.id)}" title="${esc(a.path)}">${icon('scene',18)}<span class="sd-row-name">${esc(a.name)}<small>${esc(a.path)}</small></span></button>`).join('')||'<div class="pm-empty">没有匹配的场景</div>';
    selectCandidate(filtered.some(a=>a.id===picked)?picked:filtered[0]?.id);
  };
  listEl.onclick=e=>{const row=e.target.closest('[data-inst-id]');if(row){selectCandidate(row.dataset.instId);searchEl.focus({preventScroll:true});}};
  listEl.ondblclick=e=>{if(e.target.closest('[data-inst-id]'))void applyNow();};
  searchEl.oninput=paint;
  searchEl.onkeydown=e=>{
    if(e.isComposing||!filtered.length)return;
    if(e.key==='Enter'){e.preventDefault();void applyNow();return;}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();const index=filtered.findIndex(a=>a.id===picked);
      selectCandidate(filtered[clamp(index+(e.key==='ArrowDown'?1:-1),0,filtered.length-1)].id);
    }
  };
  confirmBtn.onclick=applyNow;
  paint();searchEl.focus();
}
$('addPartBtn').onclick=()=>desk.nodeDialog();
$('instanceSceneBtn').onclick=openQuickInstantiateDialog;
$('sceneSettingsBtn').onclick=sceneSettingsDialog;
$('drawOrderBtn').onclick=drawOrderDialog;
$('appearancePreview').onchange=e=>changeAppearance(e.target.value);
$('manageAppearanceBtn').onclick=()=>{state.right='appearance';refresh();};
$('insertEffectBtn').onclick=()=>fx.addDialog();
$('uploadAssetBtn').onclick=()=>chooseImage('reference');
$('importBtn').onclick=()=>chooseImage('append');$('exportBtn').onclick=()=>exportDialog();$('settingsBtn').onclick=openAiSettingsPanel;$('helpBtn').onclick=helpDialog;
async function insertLayers(next,label,context,host,result=null,{preserveContext=false}={}){
  const errors=validateProject(next);if(errors.length)throw Error(errors[0]);
  const prepared=await prepareImages(next);
  if(!host?.isConnected)return false;
  if(!contextIsCurrent(context))throw Error('工程已有修改。请重新选择图层。');
  const before=project;project=next;imageLoadToken++;installImages(prepared);
  if(result){
    state.selectedLayer=result.selectedLayerId;state.selected=layer().bone;
    state.cutRemainderId=result.remainderLayerId;
  }
  state.cut=[];state.tool='select';state.isolate=false;state.tree='bones';
  if(!preserveContext){state.stage='assets';state.inspectLayer=true;state.time=0;state.bones=false;}
  state.right='properties';
  $('layerSearch').value='';closeDialog();record(label,before);
  $('treeList').querySelector('.selected')?.scrollIntoView({block:'nearest'});
  return true;
}
function startStudio(layerId=state.selectedLayer){return runEditorTool('image.cut',{layerId});}
function openCutTool(session,{layerId=state.selectedLayer}={}){
  if(!hasRealEditableLayers(project)){
    showToolGuidanceModal('精细拆层','当前场景还没有可拆分的图片贴图。先导入一张角色或道具图片，即可在此框选或勾勒轮廓拆出独立部件。','导入图片节点…',()=>desk.nodeDialog('sprite'));
    return;
  }
  stopForDialog();
  const origin=session.capture();
  try{openCutStudio({project,textureImages,layerId,modal,closeDialog,toast,ai,
    apply:async (result,again,root)=>{
      if(!session.isCurrent(origin))return toast('工具上下文已改变，请重新打开拆层。',true);
      if(!await insertLayers(result.project,'精细拆层',origin,root,result))return;
      if(again&&result.remainderLayerId){startStudio(result.remainderLayerId);return;}
      toast('已拆出「'+layer().name+'」。可在骨骼窗口中绑定关节。');
    }
  });}catch(error){toast(error.message,true);}
}
function startRepair(){return runEditorTool('image.repair');}
function openRepairTool(session){
  if(!hasRealEditableLayers(project)){
    showToolGuidanceModal('关节补绘','当前场景还没有可补绘的图片贴图。请先导入图片节点或选中可编辑的图片部件。','导入图片节点…',()=>desk.nodeDialog('sprite'));
    return;
  }
  stopForDialog();
  const origin=session.capture();
  let host;
  try{openEdgeRepair({project,layerId:state.selectedLayer,textureImages,modal,closeDialog,toast,
    apply:async(next,label)=>{if(!session.isCurrent(origin))return toast('工具上下文已改变，请重新打开补绘。',true);if(await insertLayers(next,label,origin,host))toast('补绘已保存，可通过撤销恢复。');}
  });host=$('dialogRoot').firstElementChild;}catch(e){toast(e.message,true);}
}
function startQuickRig(){return runEditorTool('skeleton.quick');}
function openQuickRigTool(session){
  if(!hasRealEditableLayers(project)&&!project.bones.some(n=>(n.kind||'bone')==='bone')){
    showToolGuidanceModal('骨架与关节','当前场景还没有骨骼或图片部件。添加 Bone2D 骨骼或导入分层图片后，可在此快速整理父级与关节旋转中心。','打开骨骼窗口',openSkeletonWorkspace);
    return;
  }
  stopForDialog();
  try{openQuickRig({project,textureImages,selectedLayer:state.selectedLayer,modal,closeDialog,toast,commit:(label,change)=>session.commit(label,change)});}
  catch(e){toast(e.message,true);}
}
function startMotionSeeds(){return runEditorTool('animation.seeds');}
function openMotionSeedsTool(session){
  if(!project.bones.some(n=>(n.kind||'bone')==='bone')){
    showToolGuidanceModal('动作起稿','当前场景还没有 Bone2D 骨骼节点。请先添加骨骼建立关节链，再从模板生成待机、行走或挥击起稿动作。','创建 Bone2D 骨骼',()=>{createBoneUnderSelection();openSkeletonWorkspace();});
    return;
  }
  stopForDialog();
  try{openMotionSeeds({project,textureImages,modal,closeDialog,toast,commit:(label,change)=>session.commit(label,change),onReady:id=>{
    state.animation=id;state.time=0;state.bones=false;state.isolate=false;state.right='properties';state.tree='bones';
    const active=Object.keys(animation().tracks)[0];if(active)state.selected=active;
    setStage('animate');fit();
  }});}catch(e){toast(e.message,true);}
}
$('topCut').onclick=()=>startStudio();
$('topRepair').onclick=startRepair;
function openSkinStudioModal(layerId){
  if(!hasRealEditableLayers(project)){openSkinWorkspace();return;}
  const selected=layerId||((layer()?.skin||softParts(project).includes(layer()))?state.selectedLayer:softParts(project)[0]?.id||state.selectedLayer);
  const targetLayer=project.layers.find(l=>l.id===selected)||layer();
  const controllerCount=listSkinInfluenceNodes(project,targetLayer).length;
  if(controllerCount<2){openSkinWorkspace(selected);toast('请先在蒙皮或骨骼窗口中添加至少一个 Bone2D 子骨骼节点。');return;}
  stopForDialog();
  try{openSkinStudio({project,textureImages,layerId:selected,animationId:animation().id,time:state.time,modal,closeDialog,toast,
    commit:(label,fn)=>editorCore.commit(label,fn),
    onReady:id=>{state.selectedLayer=id;state.selected=layer().bone;state.tree='bones';state.inspectLayer=true;state.right='properties';refresh();}
  });}catch(e){toast(e.message,true);}
}
function startSkin(layerId){
  if(layerId)state.selectedLayer=layerId;
  openSkinWorkspace();
}
$('topSkin').onclick=()=>startSkin();
$('topRig').onclick=startQuickRig;
$('topSeeds').onclick=startMotionSeeds;
function stopForDialog(){state.playing=false;updateTransport();}
$('sceneCheckBtn').onclick=()=>{
  stopForDialog();disposeScenePreview=openSceneCheck({project,textures:projectController.getBrowserTextures(),animationId:animation().id,time:state.time,image,textureImages,appearances,modal,closeDialog,toast});
};
function openProjectShelf(){
  stopForDialog();
  const thumbnail=()=>{
    const c=document.createElement('canvas');c.width=240;c.height=240;
    const ctx=c.getContext('2d'),b=collectBounds(project,pose(),8),s=Math.min(230/b.width,230/b.height);
    ctx.translate(120-(b.minX+b.maxX)*s/2,120-(b.minY+b.maxY)*s/2);ctx.scale(s,s);
    renderCharacter(ctx,project,pose(),image,{appearanceImages:appearances,textureImages,animationId:animation().id,time:state.time});return c.toDataURL('image/png');
  };
  openShelf({project,navigation:scenes.captureNavigation(),modal,closeDialog,toast,replaceProject,restoreWorkspace,beginProjectLoad,thumbnail});
}
$('shelfBtn').onclick=()=>{workspace.focusPanel('resources');projectUI.focusSearch();};
$('actionSelect').addEventListener('contextmenu',event=>{
  if(!projectController.folderPath())return;
  event.preventDefault();
  const clip=animation(),sourceAssetId=projectController.getActiveAssetId();
  const published=projectController.getProject().assets[sourceAssetId]?.scene.animations.some(a=>a.id===clip.id);
  openContextMenu({x:event.clientX,y:event.clientY,label:clip.name,items:[
    {label:'动作设置…',action:()=>$('manageClip').click()},{separator:true},
    ...published?projectUI.diskItems({kind:'animation',sourceAssetId,id:clip.id}):[{label:'在资源管理器中显示',disabled:true,reason:'请先保存场景'}]
  ]});
});
$('manageClip').onclick=()=>{
  stopForDialog();const a=animation(),blocked=hasLockedTiming(project,a);
  modal('动作设置','<label class="field"><span>名称</span><input id="clipName" class="input" maxlength="64" value="'+esc(a.name)+'"></label><p class="help-text">播放 ID：'+esc(a.id)+'</p>'+field('时长（秒）','clipDuration',a.duration,.01)+'<label class="field checkbox"><input id="clipLoop" type="checkbox" '+(a.loop?'checked':'')+'>默认循环播放</label>'+(a.contactConstraints?.length?'<label class="field checkbox"><input id="clipContacts" type="checkbox" '+(a.contactConstraintsEnabled!==false?'checked':'')+'>保持脚底接触</label>':'')+'<p class="help-text">'+(blocked?'请先解锁参与此动作的轨道，再修改时长。':'关键帧、事件和同步 Clip 等比缩放，独立 Clip 仅移动起点。')+'</p><button class="btn secondary small" id="clipAddEvent">添加游戏事件…</button><p class="help-text">已有 '+a.events.length+' 个事件。可在时间轴中选择、移动或右键删除。</p>',
    '<button class="btn ghost" id="removeClip" '+(project.animations.length===1?'disabled':'')+'>删除动作</button><button id="cloneClip" class="btn secondary">复制</button><button class="btn primary" id="renameClip">应用</button>');
  $('clipDuration').min='.1';$('clipDuration').max='30';$('clipDuration').disabled=blocked;
  $('clipAddEvent').onclick=()=>{closeDialog();eventDialog();};
  $('renameClip').onclick=()=>{
    const value=$('clipName').value.trim(),loop=$('clipLoop').checked,duration=$('clipDuration').valueAsNumber,contacts=$('clipContacts')?.checked;
    if(!value||!Number.isFinite(duration)||duration<.1||duration>30){toast('请输入名称和 0.1–30 秒的时长。',true);return;}
    const before=clone(project),previousTime=state.time;
    try{
      const edits=[{type:'rename_animation',animationId:a.id,name:value},{type:'set_loop',animationId:a.id,loop}];
      if(duration!==a.duration)edits.unshift({type:'retime',animationId:a.id,duration});
      let next=applyEdit(project,{type:'batch',edits});
      const clip=next.animations.find(x=>x.id===a.id);
      if(contacts!==undefined){clip.contactConstraintsEnabled=contacts;if(contacts)next=rebakeContacts(next,a.id);}
      const errors=validateProject(next);if(errors.length)throw Error(errors[0]);
      project=next;state.time=previousTime*duration/a.duration;if(loop!==a.loop)state.previewLoop=null;record('修改动作设置',before,previousTime);closeDialog();
    }catch(error){toast(error.message,true);}
  };
  $('cloneClip').onclick=()=>{closeDialog();newAnimationDialog();$('newActionName').value=a.name+' · 副本';};
  $('removeClip').onclick=e=>{
    if(!e.currentTarget.dataset.confirm){e.currentTarget.dataset.confirm='yes';e.currentTarget.textContent='确认删除';return;}
    if(commit('删除动作',p=>{p.animations=p.animations.filter(x=>x.id!==a.id);for(const b of p.bones)if(b.sceneInstance)delete b.sceneInstance.bindings[a.id];if(p.bones.some(b=>b.sceneInstance))refreshSceneInstances(p);state.time=0;}))closeDialog();
  };
};
$('createPipelineBtn').onclick=()=>projectController.newPresetDialog({rootKind:'node'});
$('undoBtn').onclick=()=>undo();$('redoBtn').onclick=()=>undo(true);
$('saveBtn').onclick=()=>saveCurrentPreset();
$('fileName').onclick=()=>projectController.renameDocument();
$('newAnimationBtn').onclick=newAnimationDialog;$('addKeyBtn').onclick=()=>setKey();
$('enterAnimateBtn').onclick=()=>setStage(isAnimationPreview()?'assets':'preview');
$('recordPreviewBtn').onclick=()=>setKey();$('discardPreviewBtn').onclick=()=>{discardPosePreview(false);refresh();};
$('autoKeyBtn').onclick=()=>{if(state.stage==='rig')return;numericScrubber?.cancel('record-change');state.autoKey=!state.autoKey;state.stage=state.autoKey?'animate':'preview';state.playing=false;state.inspectLayer=false;refresh();toast(state.autoKey?'录制已开启，可动画字段将写入当前帧。':'录制已关闭，字段修改基础值。');};
$('findAction').onclick=()=>searchActions({workspace:projectController.getProject(),current:project,modal,closeDialog,esc,
  loadOpenTabs:async()=>await projectController.loadOpenTabs()?projectController.getProject():null,
  open:async hit=>{
    if(hit.documentId!==projectController.getActiveDocumentId()&&!await projectController.openDocument(hit.documentId))return;
    discardPosePreview(false);
    revealLocation(hit);
  }
});
$('actionSelect').onchange=e=>{
  discardPosePreview();if(state.transitionSession)state.transitionSession.previewActive=false;
  state.animation=e.target.value;state.time=0;state.previewLoop=null;state.loop=animation().loop;
  if(state.playing)state.playback?.switchTo(animation());else state.playback?.seek(project,animation(),0);
  state.inspectLayer=false;state.isolate=false;state.tool='move';state.cut=[];state.stage=state.autoKey?'animate':'preview';refresh();
  if(animation().meshMotion&&!state.manualView)fit({automatic:true});
  $('timelineTracks').focus({preventScroll:true});
};
$('speedSelect').onchange=e=>{state.speed=Number(e.target.value);};
function togglePlay(){
  discardPosePreview();
  if(state.transitionSession)state.transitionSession.previewActive=false;
  const range=timeline.playRange();
  if(state.stage==='rig')state.autoKey=false;
  state.stage=state.autoKey?'animate':'preview';state.inspectLayer=false;state.isolate=false;
  if(!state.playing)state.time=playbackStart(state.time,animation().duration,range);
  state.playing=!state.playing;refresh();
}
$('playBtn').onclick=togglePlay;$('prevBtn').onclick=()=>{seek(state.time-timeline.step());renderRight();};$('nextBtn').onclick=()=>{seek(state.time+timeline.step());renderRight();};
$('loopBtn').onclick=()=>{state.previewLoop=!state.loop;state.loop=state.previewLoop;updateTransport();};
$('bonesToggle').onclick=()=>{state.bones=!state.bones;draw();};$('meshToggle').onclick=()=>{state.mesh=!state.mesh;draw();};$('bgToggle').onclick=()=>{state.checker=!state.checker;draw();};
$('motionReviewBtn').onclick=motionReviewDialog;
function showTrajectory(enabled,point=state.trajectoryPoint||'tip'){
  if(enabled&&(!isSpatialNode(bone())||hiddenNodeIds(project).has(state.selected)))return toast('请选择可见的二维节点。',true);
  if(enabled&&state.stage==='rig')return toast('请先结束绑定操作。',true);
  state.trajectory=enabled;state.trajectoryPoint=point;
  if(!enabled)motionPath.clear();
  if(enabled&&!isAnimationPreview())seek(state.time);else draw();
}
$('trajectoryToggle').onclick=()=>showTrajectory(!state.trajectory);
$('trajectoryToggle').oncontextmenu=e=>{
  e.preventDefault();e.stopPropagation();
  openContextMenu({x:e.clientX,y:e.clientY,label:'运动轨迹取样点',items:['pivot','tip'].map(point=>({
    label:point==='pivot'?'节点轴心':'节点末端',checked:(state.trajectoryPoint||'tip')===point,action:()=>showTrajectory(true,point)
  }))});
};
$('onionToggle').onclick=()=>{state.onionEnabled=!state.onionEnabled;draw();};
$('onionSettingsBtn').onclick=onionSettingsDialog;
$('fitBtn').onclick=fit;$('zoomIn').onclick=()=>zoomAt(1.15);$('zoomOut').onclick=()=>zoomAt(1/1.15);
$('mobileLeftBtn').onclick=()=>workspace.toggleMobilePanel('hierarchy');
$('mobileRightBtn').onclick=()=>workspace.toggleMobilePanel('inspector');
document.addEventListener('keydown',e=>{
  if(motion?.active){e.preventDefault();if(e.key==='Escape')$('motionCancel').click();return;}
  if(e.isComposing||$('projectStartupScreen')?.dataset?.active==='true')return;
  if(workspaceBusy||projectController?.busy||!writer.writable){if((e.ctrlKey||e.metaKey)&&['s','z','y','n','w','o'].includes(e.key.toLowerCase()))e.preventDefault();return;}
  const editing=e.target.isContentEditable||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName),dialog=$('dialogRoot').firstElementChild;
  if(dialog){
    if(e.key==='Escape'){closeDialog();e.preventDefault();}
    if(e.key==='Tab'){const all=[...dialog.querySelectorAll('button,input,select,textarea,a[href]')].filter(n=>!n.disabled&&n.tabIndex>=0&&n.getClientRects().length);const first=all[0],last=all.at(-1);if(e.shiftKey&&document.activeElement===first){last?.focus();e.preventDefault();}else if(!e.shiftKey&&document.activeElement===last){first?.focus();e.preventDefault();}}
    return;
  }
  if(recoveryIssue)return;
  if(isContextMenuOpen())return;
  if(drag){e.preventDefault();if(e.key==='Escape')cancelCanvasDrag();return;}
  if(numericScrubber?.active){if(e.key!=='Shift')e.preventDefault();return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();saveCurrentPreset(e.shiftKey);return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='n'){e.preventDefault();projectController.newPresetDialog({rootKind:e.shiftKey?'group':'node'});return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='o'){e.preventDefault();if(e.shiftKey&&folderHost)void projectController.openFolder();else importProjectAssets();return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='w'){e.preventDefault();projectController.close();return;}
  if((e.ctrlKey||e.metaKey)&&e.key==='Tab'){e.preventDefault();const p=projectController.getProject(),ids=p.openTabIds,i=ids.indexOf(p.activeDocumentId);if(ids.length<2)return;inspectorFocus?.discardEdit();projectController.openDocument(ids[(i+(e.shiftKey?-1:1)+ids.length)%ids.length]);return;}
  if(editing)return;
  if(e.key==='Escape'&&soloFx){e.preventDefault();soloFx=null;refresh();return;}
  if(e.key==='Escape'&&state.isolate){e.preventDefault();state.isolate=false;refresh();return;}
  if(e.key==='Escape'&&state.tool==='draw-bone'){e.preventDefault();toggleBoneDrawing();return;}
  const inTimeline=!!e.target.closest?.('#timelinePanel'),inTree=!!e.target.closest?.('#leftPanel'),inScene=e.target===canvas;
  if((inTimeline||trackDrag)&&timeline.shortcut(e)){e.preventDefault();return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='d'&&(inTree||inScene)){e.preventDefault();desk.duplicateSelected();return;}
  if(e.ctrlKey||e.metaKey){if(!['z','y'].includes(e.key.toLowerCase()))return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();undo(e.shiftKey);return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='y'){e.preventDefault();undo(true);return;}
  if(e.code==='Space'){
    if(e.defaultPrevented||e.altKey||e.shiftKey||e.target.closest?.('[data-tab-action],[data-pu-close-tab],.ws-floating-actions button,#wsExitBtn'))return;
    e.preventDefault();if(!e.repeat)togglePlay();return;
  }
  if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){
    if(inScene||inTree){e.preventDefault();const box=(inScene?canvas:$('treeList').querySelector('.selected')||$('treeList')).getBoundingClientRect();desk.context(state.selected,{x:box.left+30,y:box.top+30},[{label:'聚焦选中节点',shortcut:'F',action:frameSelection}]);return;}
  }
  if(e.key==='F2'&&(inTree||inScene)){e.preventDefault();if(state.selected)desk.details();return;}
  if(e.key.toLowerCase()==='k'&&(inScene||inTree||inTimeline))setKey();
  if(e.key.toLowerCase()==='f'&&!e.shiftKey){e.preventDefault();frameSelection();}
  if(e.key==='Home'&&(inScene||inTree)){e.preventDefault();fit();}
  if(['q','v'].includes(e.key.toLowerCase()))setTool('select');if(e.key.toLowerCase()==='w')setTool('move');if(e.key.toLowerCase()==='e')setTool('rotate');if(e.key.toLowerCase()==='r')setTool('scale');if(e.key.toLowerCase()==='h')setTool('pan');
  if((inTimeline||inScene)&&e.key==='ArrowLeft'){e.preventDefault();seek(state.time-timeline.step());renderRight();}if((inTimeline||inScene)&&e.key==='ArrowRight'){e.preventDefault();seek(state.time+timeline.step());renderRight();}
  if(e.key==='Delete'||e.key==='Backspace'){if(inTree||inScene){e.preventDefault();desk.removeSelected();}else if(inTimeline){e.preventDefault();deleteKey();}}
  if(e.key==='Escape'){discardPosePreview(false);state.cut=[];state.tool='move';$('leftPanel').classList.remove('open');$('rightPanel').classList.remove('open');refresh();}
  if(e.key==='Enter'&&state.tool==='cut')finishCut();
});
// Keep the artwork visible under the pointer. HTML drag data is protected
// until drop, so only the local drag session can supply a name during hover.
function showDropHint(event,label,reason='',effect='copy'){
  event.preventDefault();event.dataTransfer.dropEffect=reason?'none':effect;
  const text=reason||label;
  if(dropHint.textContent!==text)dropHint.textContent=text;
  dropHint.classList.toggle('is-invalid',!!reason);
  if(!dropHint.isConnected)document.body.append(dropHint);
  const x=Math.min(event.clientX+16,innerWidth-dropHint.offsetWidth-10);
  const y=event.clientY+dropHint.offsetHeight+24>innerHeight?event.clientY-dropHint.offsetHeight-12:event.clientY+16;
  dropHint.style.translate=Math.max(6,x)+'px '+Math.max(6,y)+'px';
}
function placementError(event,parent){
  if(!canEdit())return '当前工作区暂不可编辑';
  if(event.dataTransfer.types.includes(PROJECT_ASSET_MIME)){
    const source=projectUI.getDrag();
    if(source?.kind==='material')return '请拖到检查器的特效材质字段';
    if(source?.kind==='preset'&&source.id===projectController.getActiveAssetId())return '场景不能引用自身，请切到另一场景后再拖入';
  }
  return isLayered()?nodeCreationSupport(project,'sprite',parent).reason:'';
}
function clearCanvasDrop(){ $('canvasWrap').classList.remove('drag-over','drop-blocked');dropHint.remove(); }
const projectDrop=transfer=>isSpineDrop(transfer)||[...transfer.files].some(file=>/\.json$/i.test(file.name));
const jsonDrag=transfer=>Array.from(transfer.items||[]).some(item=>item.type==='application/json');
$('canvasWrap').addEventListener('dragover',e=>{
  if(![...e.dataTransfer.types].some(type=>type==='Files'||type===RESOURCE_MIME||type===PROJECT_ASSET_MIME))return;
  if(jsonDrag(e.dataTransfer))return showDropHint(e,'导入当前工程');
  const reason=placementError(e,placementParent()),source=projectUI.getDrag();
  showDropHint(e,source?.kind==='preset'?'创建引用实例 · '+source.name:e.dataTransfer.types.includes(RESOURCE_MIME)?'放置所选资源':isLayered()?'在此添加图片节点':'添加为参考图',reason);
  $('canvasWrap').classList.toggle('drag-over',!reason);$('canvasWrap').classList.toggle('drop-blocked',!!reason);
});
$('canvasWrap').addEventListener('dragleave',e=>{if(!$('canvasWrap').contains(e.relatedTarget))clearCanvasDrop();});
$('canvasWrap').addEventListener('drop',async e=>{
  e.preventDefault();clearCanvasDrop();if(!canEdit())return;
  try{
    if(projectDrop(e.dataTransfer))return importProjectFiles(readProjectDrop(e.dataTransfer),projectUI.getFolder());
    const reason=placementError(e,placementParent());if(reason)throw Error(reason);
    const point=canvasDropPlacement(project,pose(),placementParent(),screenPoint(e.clientX,e.clientY));
    if(e.dataTransfer.types.includes(PROJECT_ASSET_MIME)){await dropProjectAsset(e,point);return;}
    if(resourceBrowser.handleDrop(e,point))return;
    const files=[...e.dataTransfer.files].map(imageFile);
    if(files.length){
      if(isLayered())await desk.addImages(files,point.parent,point.x,point.y,$('canvasWrap'));
      else await importImages(files,'reference');
    }else if(e.dataTransfer.types.includes('Files'))throw Error('请拖入图片文件，暂不支持整个目录。');
  }catch(error){toast(error.message,true);}
});
function droppedAssetId(event){
  const data=JSON.parse(event.dataTransfer.getData(PROJECT_ASSET_MIME));
  if(data.projectId!==projectController.getProject().id)throw Error('请从当前项目的资源库放入资源。');
  if(typeof data.assetId!=='string')throw Error('无效的项目资源。');
  return data.assetId;
}
async function dropProjectAsset(event,placement={}){
  try{
    const id=droppedAssetId(event);
    if(id.startsWith('material:'))return toast('请将材质拖到检查器的特效材质字段。');
    if(id.startsWith('texture:'))await placeProjectTexture(id,placement);
    else await projectController.instantiate(id,placement);
  }catch(error){toast(error.message,true);}
}
const dropHint=document.createElement('div');dropHint.className='drop-hint';
const clipDropLine=document.createElement('div');clipDropLine.className='t-clip-drop';
$('timelineTracks').addEventListener('dragover',event=>{
  if(!event.dataTransfer.types.includes(PROJECT_ASSET_MIME))return;
  event.preventDefault();const target=timeline.dropTarget(event);
  const reason=projectUI.getDrag()?.kind==='texture'?'请将贴图拖到画布或节点树':!target?'请放到时间尺或可编辑轨道':placementError(event,target.id||presetRoot(project).id);
  if(reason){clipDropLine.remove();showDropHint(event,'',reason);return;}
  dropHint.remove();event.dataTransfer.dropEffect='copy';
  const rect=$('timelineTracks').getBoundingClientRect();
  clipDropLine.dataset.time=target.time.toFixed(3)+' s';
  Object.assign(clipDropLine.style,{left:target.x+'px',top:rect.top+'px',height:rect.height+'px'});
  if(!clipDropLine.isConnected)document.body.append(clipDropLine);
});
$('timelineTracks').addEventListener('dragleave',e=>{if(!$('timelineTracks').contains(e.relatedTarget)){clipDropLine.remove();dropHint.remove();}});
$('timelineTracks').addEventListener('drop',async event=>{
  clipDropLine.remove();if(!event.dataTransfer.types.includes(PROJECT_ASSET_MIME))return;
  event.preventDefault();event.stopPropagation();const target=timeline.dropTarget(event);if(!target)return;
  try{
    const assetId=droppedAssetId(event),a=animation(),start=target.time;
    if(!projectController.getProject().assets[assetId])throw Error('请将场景资源拖到时间轴。');
    const node=project.bones.find(n=>n.id===target.id),ref=node?.sceneInstance;
    if(node?.locked||node?.instanceOwner)throw Error('请放到可编辑轨道或时间标尺上。');
    const entry=project.sceneLibrary?.[ref?.resourceId];
    let id,segmentId;
    if(entry?.projectAssetId===assetId){
      id=node.id;const child=defaultSourceClip(entry.scene,a);
      if(!commit('添加子场景 Clip',next=>{
        segmentId=addClipTrackSegment(next,a.id,id,{sourceClip:child.id,start,loop:child.loop,
          duration:Math.min(child.loop?Infinity:child.duration,a.duration-start)},{rebuildFn:refreshSceneInstances,preserveBinding:true});
      }))return;
    }else{
      const parent=node&&!ref?node.id:project.bones.find(n=>!n.parent).id;
      id=await projectController.instantiate(assetId,{parent,at:start});if(!id)return;
      segmentId=animation().clipTracks?.[id]?.[0]?.id;
    }
    revealLocation({nodeId:id,clipId:a.id,time:start,segmentId});
  }catch(error){toast(error.message,true);}
});
function clearTreePresetDrop(){$('treeList').querySelectorAll('.is-drop-preset,.is-drop-invalid').forEach(el=>el.classList.remove('is-drop-preset','is-drop-invalid'));dropHint.remove();}
const isTreeDrop=event=>[PROJECT_ASSET_MIME,RESOURCE_MIME,'Files'].some(type=>event.dataTransfer.types.includes(type));
$('treeList').addEventListener('dragover',event=>{
  if(!isTreeDrop(event))return;
  if(jsonDrag(event.dataTransfer))return showDropHint(event,'导入当前工程');
  const row=event.target.closest('[data-bone]'),targetNode=row?project.bones.find(n=>n.id===row.dataset.bone):presetRoot(project);
  const reason=!isLayered()?'请先打开分层场景':placementError(event,targetNode?.id);
  showDropHint(event,'添加到「'+targetNode?.name+'」下',reason);
  const previous=$('treeList').querySelector('.is-drop-preset,.is-drop-invalid');
  if(previous!==row)previous?.classList.remove('is-drop-preset','is-drop-invalid');
  row?.classList.toggle('is-drop-invalid',!!reason);row?.classList.toggle('is-drop-preset',!reason);
});
$('treeList').addEventListener('dragleave',event=>{if(!$('treeList').contains(event.relatedTarget))clearTreePresetDrop();});
$('treeList').addEventListener('drop',async event=>{
  clearTreePresetDrop();if(!isTreeDrop(event))return;
  event.preventDefault();event.stopPropagation();
  const parent=event.target.closest('[data-bone]')?.dataset.bone||project.bones.find(n=>!n.parent)?.id||project.bones[0].id;
  try{
    if(projectDrop(event.dataTransfer))return importProjectFiles(readProjectDrop(event.dataTransfer),projectUI.getFolder());
    const reason=placementError(event,parent);if(reason)throw Error(reason);
    if(!isLayered())throw Error('请先打开分层场景。');
    if(event.dataTransfer.types.includes(PROJECT_ASSET_MIME))return dropProjectAsset(event,{parent});
    if(resourceBrowser.handleDrop(event,{parent}))return;
    const {x,y}=sceneOrigin(project);
    await desk.addImages([...event.dataTransfer.files].map(imageFile),parent,x,y,$('treeList'));
  }catch(error){toast(error.message,true);}
});
function clearAssetDropTargets(){
  $('projectAssets').classList.remove('pu-branch-drop');dropHint.remove();
  $('projectAssets').querySelectorAll('.pu-branch-drop-target,.drop-blocked').forEach(el=>el.classList.remove('pu-branch-drop-target','drop-blocked'));
}
function dropFolderTarget(event){
  const folderRow=event.target.closest?.('[data-pu-folder]');
  if(folderRow)return {element:folderRow,folderId:folderRow.dataset.puFolder};
  const crumb=event.target.closest?.('[data-pu-breadcrumb]');
  if(crumb)return {element:crumb,folderId:crumb.dataset.puBreadcrumb};
  const itemRow=event.target.closest?.('[data-pu-item]');
  if(itemRow?.dataset.puItem?.startsWith('folder:'))return {element:itemRow,folderId:itemRow.dataset.puItem.slice('folder:'.length)};
  return {element:null,folderId:projectUI.getFolder()};
}
function resourceDropKind(event){
  const types=event.dataTransfer.types;
  if(types.includes('application/x-atelier-node-ids'))return 'node';
  if(types.includes(PROJECT_ASSET_MIME)||types.includes(PROJECT_FOLDER_MIME))return 'move';
  if(types.includes('Files'))return 'files';
}
$('projectAssets').addEventListener('dragover',event=>{
  const kind=resourceDropKind(event);if(!kind)return;
  const {element,folderId}=dropFolderTarget(event),folder=projectController.getProject().folders[folderId];
  const name=folder?.path||'根目录';
  let reason=canEdit()?'':'当前项目暂不可编辑';
  if(kind==='move'&&!reason){
    const source=projectUI.getDrag();
    if(!source)reason='请从当前项目拖动资源';
    else if(!element&&(!event.target.closest('.pu-file-list')||event.target.closest('[data-pu-item]')))reason='请拖到目标文件夹或路径栏';
    else try{projectController.checkMove(source,folderId);}catch(error){reason=error.message;}
  }
  const previous=$('projectAssets').querySelector('.pu-branch-drop-target,.drop-blocked');
  if(previous!==element)previous?.classList.remove('pu-branch-drop-target','drop-blocked');
  element?.classList.toggle('pu-branch-drop-target',!reason);element?.classList.toggle('drop-blocked',!!reason);
  $('projectAssets').classList.toggle('pu-branch-drop',!element&&!reason);
  const action=kind==='move'?'移动到 '+name:kind==='node'?'保存场景到 '+name:'场景导入 '+name+' · 图片加入当前场景';
  showDropHint(event,action,reason,kind==='move'?'move':'copy');
});
$('projectAssets').addEventListener('dragleave',event=>{if(!$('projectAssets').contains(event.relatedTarget))clearAssetDropTargets();});
$('projectAssets').addEventListener('drop',event=>{
  const kind=resourceDropKind(event);if(!kind)return;
  event.preventDefault();event.stopPropagation();
  try{
    const {element,folderId}=dropFolderTarget(event);
    if(!canEdit())throw Error('当前项目暂不可编辑。');
    if(kind==='files')return void importProjectFiles(readProjectDrop(event.dataTransfer),folderId);
    if(kind==='move'){
      const source=projectUI.getDrag();
      if(!source||!element&&(!event.target.closest('.pu-file-list')||event.target.closest('[data-pu-item]')))return;
      const data=JSON.parse(event.dataTransfer.getData(source.kind==='folder'?PROJECT_FOLDER_MIME:PROJECT_ASSET_MIME));
      if(data.projectId!==source.projectId||data.assetId!==source.id)throw Error('拖动的资源已改变，请重新操作。');
      return void projectUI.moveDragged(folderId);
    }
    const ids=JSON.parse(event.dataTransfer.getData('application/x-atelier-node-ids'));
    if(!Array.isArray(ids)||!ids.length||!ids.every(id=>project.bones.some(n=>n.id===id)))throw Error('节点分支已改变，请重新拖放。');
    selectNodes(ids);
    projectController.saveBranch({ids,folderId});
  }catch(error){toast(error.message,true);}
});
function clearDragFeedback(){clearCanvasDrop();clearTreePresetDrop();clearAssetDropTargets();clipDropLine.remove();}
document.addEventListener('dragend',clearDragFeedback,true);
document.addEventListener('drop',event=>{
  clearDragFeedback();
  // Dropping outside a target must not navigate the tab away from the editor.
  if(event.dataTransfer.types.includes('Files'))event.preventDefault();
},true);
document.addEventListener('dragover',event=>{
  if(!event.defaultPrevented&&event.dataTransfer.types.includes('Files')){event.preventDefault();event.dataTransfer.dropEffect='none';}
});
new ResizeObserver(()=>{
  if(!workspaceReady)return;
  // A synchronous refresh may already have painted this size during a tab switch.
  const {w,h}=viewport(),dpr=Math.min(window.devicePixelRatio||1,2);
  if(paintedViewport?.w!==w||paintedViewport.h!==h||paintedViewport.dpr!==dpr)draw();
}).observe($('canvasWrap'));
function tick(now){
  const dt=lastFrame?Math.min((now-lastFrame)/1000,.08):0;lastFrame=now;
  if(state.playing){
    preview.sync(project,animation(),state.time);
    const next=preview.advance(dt,{speed:state.speed,loop:state.loop,range:timeline.playRange()});
    if(state.playing&&!next.interrupted&&preview.time===next.time){
      state.time=next.time;state.playing=next.playing;
      if(!state.playing){updateTransport();updateTimelinePosition();renderRight();draw();}
    }
  }
  if(now-lastDraw>(state.playing&&animation().meshMotion?14:30)){if(state.playing)draw();lastDraw=now;}
  if(state.playing&&now-lastTimeline>35){updateTimelinePosition();lastTimeline=now;}requestAnimationFrame(tick);
}
async function trimOfflineDownloads(){
  if(!globalThis.caches)return;
  try{
    for(const name of await caches.keys())if(name.startsWith('atelier-motion-')){
      const cache=await caches.open(name);
      for(const request of await cache.keys()){
        const url=new URL(request.url);
        if(url.origin===location.origin&&(url.pathname.includes('/downloads/')||/\.(zip|tar|gz)$/i.test(url.pathname)))await cache.delete(request);
      }
    }
  }catch{/* The editor and its IndexedDB projects do not depend on offline caches. */}
}
function ensureStartupScreen(){
  let el=$('projectStartupScreen');
  if(!el){el=document.createElement('div');el.id='projectStartupScreen';el.className='pm-startup';el.hidden=true;document.body.append(el);}
  return el;
}
function enterEditorWorkspace(){
  const screen=$('projectStartupScreen');if(screen){screen.hidden=true;screen.dataset.active='false';}
  $('app').hidden=false;
  workspaceReady=true;state.tree='bones';
  refresh();syncWorkspaceAccess();$('canvasWrap').classList.add('is-ready');
}
async function openProjectManager({startup=false,create=false,examples=false}={}){
    if(!startup)stopForDialog();
    const host=ensureStartupScreen();
    if(startup)$('app').hidden=true;
    host.innerHTML='<div class="pm-loading" role="status">正在读取最近项目…</div>';
    host.hidden=false;host.dataset.active='true';syncWorkspaceAccess();
    let projects=[],legacy=null;
    try{
      projects=await projectController.listProjects();
      if(!folderHost&&!projects.length&&startup)legacy=await loadSavedProject();
    }catch(error){toast(error.message||String(error),true);}
    const previous=projectController.projectKey();
    const finishEnter=id=>{
      if(startup||previous!==projectController.projectKey()){
        enterEditorWorkspace();
        const layout=workspace.getLayout();
        if(Object.entries(layout.active).some(([zone,id])=>id==='property-animation'&&layout.zones[zone].includes('inspector'))&&!fx.isFx(bone()))workspace.showPanel('inspector');
      }
      else {host.hidden=true;host.dataset.active='false';syncWorkspaceAccess();}
      host.replaceChildren();host.onkeydown=host.ondrop=host.ondragover=host.ondragleave=null;
      $('stageCanvas').focus({preventScroll:true});
      if(id==='pmOpenProperties'){selectNode(project.selectedBone);openPropertyAnimation('emitter.rate');seek(.8);fit();}
      if(id==='pmOpenSlash'){selectNode(project.selectedBone);seek(.52);fit();}
    };
    const demos={pmOpenDemo:loadMoonbellDemo,pmOpenWindbell:loadWindbellDemo,pmOpenLayered:loadLayeredDemo,
      pmOpenProperties:createPropertyDemo,pmOpenSlash:slashDemo,pmOpenSeal:sealEffect,
      pmOpenSword:async()=>({...withSwordFx(await loadLayeredDemo()),name:'SELENE · 动作特效'}),pmOpenNight:async()=>{
        const response=await fetch('./assets/night/project.json');
        if(!response.ok)throw Error('无法载入场景示例。');
        return withAtmosphere(await response.json());
      }};
    const stageImport=showProjectManager(host,{projects,controller:projectController,folders:folderHost,finish:finishEnter,demos,toast,
      importFiles:files=>importProjectFiles(files,'root'),
      initial:create?'new':examples?'examples':'recent',legacy:legacy?async()=>{if(await projectController.createNewProject({name:legacy.name,scene:legacy}))finishEnter();}:null});
    const dropHost=host;
    dropHost.ondragover=event=>{
      if(!event.dataTransfer.types.includes('Files'))return;
      showDropHint(event,'新建工程后导入');dropHost.classList.add('pm-drop');
    };
    const leave=()=>{dropHost.classList.remove('pm-drop');dropHint.remove();};
    dropHost.ondragleave=event=>{if(!dropHost.contains(event.relatedTarget))leave();};
    dropHost.ondrop=event=>{
      if(!event.dataTransfer.types.includes('Files'))return;
      event.preventDefault();leave();
      void stageImport(readProjectDrop(event.dataTransfer));
    };
}
async function applyLaunchTarget(target){
  if(!target?.projectDir||!folderHost)return false;
  const curDir=String(projectController.folderPath?.()||'').trim().toLowerCase();
  const wantDir=String(target.projectDir||'').trim().toLowerCase();
  let ok=curDir&&wantDir&&curDir===wantDir;
  if(!ok){
    ok=await projectController.openFolder('__launch__');
  }
  if(!ok)return false;
  hideStartupScreen();
  enterEditorWorkspace();
  if(target.assetId){
    const proj=projectController.getProject?.();
    const assets=proj?.assets||{};
    let matchId=assets[target.assetId]?target.assetId:'';
    if(!matchId){
      const low=String(target.assetId).toLowerCase();
      matchId=Object.keys(assets).find(k=>k.toLowerCase()===low||String(assets[k]?.name||'').toLowerCase()===low)||'';
    }
    if(matchId)await projectController.openAsset(matchId);
  }
  return true;
}
async function init(){
  let installed=false;
  const startInManager=document.body?.dataset.startup==='manager';
  syncWorkspaceAccess();await writer.acquire();await trimOfflineDownloads();
  if('serviceWorker' in navigator&&location.protocol!=='app:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
  window.atelierHost?.launchTarget?.onRequest?.(target=>{void applyLaunchTarget(target);});
  const initialLaunch=await window.atelierHost?.launchTarget?.take?.().catch(()=>null);
  if(initialLaunch?.projectDir&&writer.writable){
    const opened=await applyLaunchTarget(initialLaunch);
    if(opened)return;
  }
  if(startInManager&&writer.writable){
    await openProjectManager({startup:true});
    return;
  }
  try{
    await projectController.initialize(loadSavedProject,{example:loadMoonbellDemo});
    installed=true;
  }catch(error){
    recoveryIssue=error.message||String(error);state.playing=false;toast('项目恢复失败，原始记录已保留。',true);
  }
  enterEditorWorkspace();
  if(installed&&writer.writable&&!recoveryIssue)await autoSave();
}
window.addEventListener('beforeunload',event=>{
  if(writer.writable&&(state.dirty||state.savePending||workspaceBusy)){event.preventDefault();event.returnValue='';}
});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&state.dirty&&!workspaceBusy)void autoSave();});
window.addEventListener('pagehide',()=>{if(state.dirty&&!workspaceBusy)void autoSave();});
requestAnimationFrame(tick);
init().catch(e=>{toast('工作台加载失败：'+e.message,true);$('canvasInfo').textContent='图片加载失败，可导入其他工程重试';});

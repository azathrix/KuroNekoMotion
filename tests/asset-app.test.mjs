import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {newAsset,typeOf,assetNames,presetRoot,isSpatialNode} from '../dist/asset-model.js';
import {assetDesk} from '../dist/asset-desk.js';
import {getSceneBindPose} from '../dist/scene-model.js';
import {validateProject,applyEdit,samplePose} from '../dist/engine.js';
import {canEditPose,createPosePreview,syncNodeSelection,clearLayerSelection} from '../dist/editor-interaction.js';
import {getNodeLocalTransform,setNodeLocalTransform,sampleEditorPose,setOpacityKey} from '../dist/node-transform.js';
import {getNodeSetupTransform} from '../dist/scene-authoring.js';
import {copyScene} from '../dist/scene-copy.js';
import {formatCurveValue,dragCurveValue} from '../dist/timeline.js';

const [app,desk]=await Promise.all([
  readFile(new URL('../dist/app.js',import.meta.url),'utf8'),
  readFile(new URL('../dist/asset-desk.js',import.meta.url),'utf8')
]);
function excerpt(source,from,to){
  const start=source.indexOf(from),end=source.indexOf(to,start);
  assert.ok(start>=0&&end>start,`Test observation boundary changed for ${from}`);
  return source.slice(start,end);
}
const EMPTY='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const blank=(type='scene',options={})=>newAsset(type,'Test '+type,1600,900,EMPTY,options);
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve};};
const decoding=(editor,operation)=>Promise.race([editor.started.promise,operation.then(value=>{throw value instanceof Error?value:Error('Asset operation finished before image decoding began.');})]);

// Exercise actual app commits together with the actual desk swap, delaying only
// decoding and observing UI effects. No copied loader implementation is used.
function loader(initial,options={}){
  const ready=deferred(),started=deferred();
  const source=[
    excerpt(app,'const documentKey=','\nconst canvas ='),
    excerpt(app,'async function replaceProject(','\nconst loadImage='),
    excerpt(desk,'async function swap(','\n  function hub(')
  ].join('\n');
  const build=new Function('initial','ready','started','validateProject','typeOf','assetNames','presetRoot','createPosePreview','clearLayerSelection','options',`
    let project=initial,drag=null,trackDrag=null,numericTransaction=null,numericScrubber=null,projectLoadToken=0,imageLoadToken=0,workspaceBusy=null,recoveryIssue=null,saveTimer=null;
    // This harness exercises bootstrap and explicit scene-navigation replacement.
    // The project controller is absent at that production lifecycle boundary.
    const projectController=null;
    let navigation=structuredClone(options.navigation||[]),savedCurrent=structuredClone(initial);
    const state={revision:0,previewLoop:true,activePart:'previous_part',cutRemainderId:'previous_remainder'},records=[],closed=[],focused=[],history=[],future=[],checkpoints=[],saves=[],attempts=[],busyStates=[];
    const elements=new Map([['layerSearch',{value:options.search||''}]]),$=id=>elements.get(id)||null;
    const writer={writable:true};
    const posePreview=createPosePreview();
    const clone=structuredClone,isLayered=()=>project.renderMode==='layers';
    const prepareImages=async()=>{started.resolve();await ready.promise;return{};};
    const installImages=()=>{},fit=()=>{};
    const scenes={captureNavigation:()=>clone(navigation),restoreNavigation:value=>navigation=clone(value)};
    const setWorkspaceBusy=value=>{workspaceBusy=value;busyStates.push(!!value);};
    const renderSaveStatus=()=>{},persistenceFailure=error=>{state.saveError=error.message;};
    const checkpointProject=async(doc,metadata)=>{attempts.push('checkpoint');if(options.fail==='checkpoint')throw Error('checkpoint blocked');checkpoints.push({project:clone(doc),metadata:clone(metadata)});};
    const checkpointStoredCurrent=async()=>{attempts.push('raw checkpoint');};
    const saveProject=async(doc,metadata)=>{attempts.push('save');if(options.fail==='save')throw Error('save blocked');savedCurrent=clone(doc);saves.push({project:clone(doc),metadata:clone(metadata)});};
    const markChanged=()=>{state.revision++;state.dirty=true;};
    const record=(label,before,previousTime,navigation)=>{records.push({label,before,previousTime,navigation});state.revision++;};
    const closeDialog=()=>closed.push(true),focus=id=>focused.push(id);
    ${source}
    return {swap,state,records,closed,focused,checkpoints,saves,attempts,busyStates,
      get:()=>project,busy:()=>workspaceBusy,saved:()=>savedCurrent,navigation:()=>navigation,search:()=>$('layerSearch').value,
      edit:()=>{if(workspaceBusy)return false;project.name+=' edited';state.revision++;return true;}};
  `);
  return {...build(initial,ready,started,validateProject,typeOf,assetNames,presetRoot,createPosePreview,clearLayerSelection,options),ready,started};
}

test('blank presets commit as a usable declared root without a synthetic compatibility layer',async()=>{
  const initial=blank('character'),next=blank(),editor=loader(initial,{search:'旧角色骨骼'}),host={isConnected:true};
  const operation=editor.swap(next,host);
  await decoding(editor,operation);editor.ready.resolve();await operation;
  assert.equal(editor.get(),next);assert.equal(editor.state.animation,'idle');
  assert.equal(editor.state.selected,'root');assert.equal(editor.state.tree,'bones');
  assert.equal(editor.state.stage,'assets');assert.equal(editor.search(),'');
  assert.equal(editor.state.previewLoop,null);assert.equal(editor.state.activePart,null);assert.equal(editor.state.cutRemainderId,null);
  assert.deepEqual(next.layers,[]);assert.deepEqual(next.textures,{});
  assert.equal(editor.state.playing,false);assert.equal(editor.state.time,0);
  assert.deepEqual(validateProject(editor.get()),[]);assert.equal(editor.records.length,1);
  assert.deepEqual(editor.attempts,['checkpoint','save']);
  assert.deepEqual(editor.checkpoints[0].project,initial);assert.deepEqual(editor.saved(),next);
  assert.deepEqual(editor.busyStates,[true,false]);
});

test('closing an asset dialog before its data arrives cancels replacement',async()=>{
  const initial=blank(),editor=loader(initial),host={isConnected:true},task=deferred();
  const operation=editor.swap(task.promise,host);
  host.isConnected=false;task.resolve(blank('effect'));editor.ready.resolve();
  await operation;
  assert.equal(editor.get(),initial);assert.equal(editor.records.length,0);assert.equal(editor.closed.length,0);
});

test('closing an asset dialog during image decoding cannot replace the project or close a newer dialog',async()=>{
  const initial=blank(),editor=loader(initial),host={isConnected:true};
  const operation=editor.swap(blank('effect'),host).catch(error=>error);
  await decoding(editor,operation);host.isConnected=false;editor.ready.resolve();await operation;
  assert.equal(editor.get(),initial,'a cancelled asset load replaced the active document');
  assert.equal(editor.records.length,0);assert.equal(editor.closed.length,0,'a cancelled load closed an unrelated dialog');
});

test('editing during image decoding still invalidates pending asset replacement',async()=>{
  const initial=blank(),editor=loader(initial),host={isConnected:true};
  const operation=editor.swap(blank('effect'),host).catch(error=>error);
  await decoding(editor,operation);editor.edit();editor.ready.resolve();await operation;
  assert.equal(editor.get(),initial);assert.match(editor.get().name,/edited/);
  assert.equal(editor.records.length,0);assert.equal(editor.closed.length,0);
});

test('checkpoint failure retains the active project, navigation and saved current record',async()=>{
  const initial=blank(),before=structuredClone(initial),navigation=[{resourceId:'hero',sourceId:'source_hero'}];
  const editor=loader(initial,{fail:'checkpoint',navigation}),host={isConnected:true};
  const operation=editor.swap(blank('effect'),host).catch(error=>error);
  await decoding(editor,operation);editor.ready.resolve();const error=await operation;
  assert.match(error.message,/checkpoint blocked/);
  assert.equal(editor.get(),initial);assert.deepEqual(editor.get(),before);assert.deepEqual(editor.saved(),before);
  assert.deepEqual(editor.navigation(),navigation);assert.deepEqual(editor.attempts,['checkpoint']);
  assert.equal(editor.saves.length,0);assert.equal(editor.records.length,0);assert.equal(editor.closed.length,0);
  assert.equal(editor.busy(),null);assert.equal(editor.state.saveError,'checkpoint blocked');
});

test('new-project save failure retains the old workspace and a recoverable checkpoint',async()=>{
  const initial=blank(),before=structuredClone(initial),navigation=[{resourceId:'hero',sourceId:'source_hero'}];
  const editor=loader(initial,{fail:'save',navigation}),host={isConnected:true};
  const operation=editor.swap(blank('effect'),host).catch(error=>error);
  await decoding(editor,operation);editor.ready.resolve();const error=await operation;
  assert.match(error.message,/save blocked/);
  assert.equal(editor.get(),initial);assert.deepEqual(editor.saved(),before);assert.deepEqual(editor.navigation(),navigation);
  assert.deepEqual(editor.attempts,['checkpoint','save']);assert.equal(editor.checkpoints.length,1);
  assert.deepEqual(editor.checkpoints[0].project,before);assert.deepEqual(editor.checkpoints[0].metadata.navigation,navigation);
  assert.equal(editor.records.length,0);assert.equal(editor.closed.length,0);assert.equal(editor.focused.length,0);
  assert.equal(editor.busy(),null);assert.equal(editor.state.saveError,'save blocked');
});

test('obsolete documents cannot open a partial properties editor or mutate their old content',()=>{
  const initial={...blank(),version:1,renderMode:'mesh'},before=structuredClone(initial),messages=[];
  const controller=assetDesk({project:()=>initial,state:{selected:initial.bones[0].id},stop(){},toast:(text,error)=>messages.push({text,error}),
    modal(){assert.fail('An unsupported document opened an editor.');},commit(){assert.fail('An unsupported document was mutated.');}});
  controller.details();controller.nodeDialog();
  assert.equal(messages.length,2);assert.ok(messages.every(item=>item.error&&/当前格式预设/.test(item.text)));
  assert.deepEqual(initial,before);
});

// Run the current inspector's real bindings and transaction function against the
// real local-transform model. Only DOM fields and rendering are observation hooks.
function numericInspector(initial,{recording=false}={}){
  const fields=Object.fromEntries(['nodeSceneX','nodeSceneY','nodeSceneRotation','nodeSceneSx','nodeSceneSy','nodeSceneOpacity'].map(id=>[id,{
    id,type:'number',dataset:{},value:'',min:'',max:'',step:'.1',disabled:false,
    matches(selector){return selector===':disabled'&&this.disabled;},get valueAsNumber(){return this.value===''?NaN:Number(this.value);},
    closest(){return {querySelector:()=>({classList:{add(){}},title:''})};}
  }]));
  const source=[excerpt(app,'function commit(','\nasync function autoSave('),
    excerpt(app,'function prepareTransformEdit(){','\nfunction renderEditingContext('),
    excerpt(app,'function bindNumeric(','\nfunction installNumericScrubbing('),
    excerpt(app,'const nodeFields=', '\nfunction renderSceneNodeProperties()'),
    excerpt(app,"  const alpha=$('nodeSceneOpacity')", "\n  area.querySelectorAll('[data-open-attachment]')")].join('\n');
  const build=new Function('initial','$','recording','validateProject','setNodeLocalTransform','getNodeSetupTransform','createPosePreview','copyScene','setOpacityKey',`
    let project=structuredClone(initial),renders=0;
    const projectController={historySnapshot:()=>copyScene(project)};
    const clone=structuredClone,numericBindings=new WeakMap(),history=[],messages=[],b=project.bones[0],positionReadonly=false,inherited=false;
    const animation=()=>project.animations[0];
    const state={stage:recording?'animate':'assets',autoKey:recording,animation:project.animations[0].id,time:0,playing:false};
    const options={recording,animationId:project.animations[0].id,time:0},posePreview=createPosePreview();
    const canEdit=()=>true,renderRight=()=>renders++,toast=(message,error)=>messages.push({message,error});
    const record=(label,before)=>history.push({label,before}),isAnimationPreview=()=>state.stage==='preview';
    const renderEditingContext=()=>{},renderPoseControls=()=>{},updateTransport=()=>{};
    ${source}
    return {get:()=>project,history,messages,renders:()=>renders,bindings:()=>numericBindings};
  `);
  const inspector=build(initial,id=>fields[id],recording,validateProject,setNodeLocalTransform,getNodeSetupTransform,createPosePreview,copyScene,setOpacityKey);
  return {...inspector,fields,change(id,value){fields[id].value=String(value);fields[id].onchange();}};
}

test('the unified node inspector converts scale percentages and rejects zero, out-of-range or nonnumeric values atomically',()=>{
  const initial=blank('effect',{rootKind:'group'}),editor=numericInspector(initial),initialTracks=structuredClone(initial.animations);
  for(const [id,raw,key,expected]of [['nodeSceneSx',150,'sx',1.5],['nodeSceneSy',75,'sy',.75],['nodeSceneSx',.1,'sx',.001],['nodeSceneSy',10000,'sy',100]]){
    const count=editor.history.length;editor.change(id,raw);assert.equal(getNodeLocalTransform(editor.get(),'root')[key],expected);assert.equal(editor.history.length,count+1);
  }
  const before=structuredClone(editor.get()),count=editor.history.length;
  for(const [id,raw]of [['nodeSceneSx',0],['nodeSceneSy',100000],['nodeSceneSx',NaN],['nodeSceneSy','']])editor.change(id,raw);
  assert.deepEqual(editor.get(),before);assert.equal(editor.history.length,count);assert.equal(editor.renders(),4);assert.equal(editor.messages.filter(item=>item.error).length,4);
  assert.deepEqual(editor.get().animations,initialTracks,'base transform editing must not write pose keys');assert.deepEqual(validateProject(editor.get()),[]);
});

test('recording through the same inspector preserves position, rotation and zero opacity, and respects setup-relative scale limits',()=>{
  const initial=blank('effect',{rootKind:'group'});initial.bones[0].setupTransform={sx:2,sy:.5};
  initial.animations[0].tracks.root=[{time:0,rotation:15,x:10,y:20,sx:1.5,sy:.75,opacity:0}];
  const setup=structuredClone(initial.bones),editor=numericInspector(initial,{recording:true});
  assert.equal(editor.fields.nodeSceneOpacity.dataset.keyState,'current');
  assert.equal(editor.fields.nodeSceneSx.min,'0.2');assert.equal(editor.fields.nodeSceneSy.max,'5000');
  editor.change('nodeSceneSx',400);editor.change('nodeSceneSy',100);
  assert.deepEqual(editor.messages.filter(item=>item.error),[],'valid changes must target the live selected animation');
  assert.deepEqual(samplePose(editor.get(),'idle',0).root,{rotation:15,x:10,y:20,sx:2,sy:2,opacity:0});assert.equal(editor.history.length,2);
  assert.equal(editor.history[0].before.animations[0].tracks.root[0].sx,1.5);
  assert.equal(editor.history[1].before.animations[0].tracks.root[0].sy,.75);
  assert.deepEqual(editor.get().bones,setup,'recording must not change the skeleton setup');
  const before=structuredClone(editor.get());editor.change('nodeSceneSx',.1);editor.change('nodeSceneSy',6000);assert.deepEqual(editor.get(),before);assert.equal(editor.history.length,2);
  assert.deepEqual(validateProject(editor.get()),[]);
});

test('the opacity curve still displays percentages and reaches both zero and full opacity',()=>{
  const source={opacity:.8};assert.equal(formatCurveValue(source.opacity,'opacity'),'80%');
  assert.equal(dragCurveValue(source,'opacity',80,1,100),0);assert.equal(formatCurveValue(0,'opacity'),'0%');
  assert.equal(dragCurveValue(source,'opacity',200,1,100),0);assert.equal(dragCurveValue(source,'opacity',-200,1,100),1);assert.equal(formatCurveValue(1,'opacity'),'100%');
  assert.deepEqual(source,{opacity:.8});
});

test('manual parameter edits preserve existing rotation, translation, scale and opacity channels',()=>{
  let project=blank('effect',{rootKind:'group'});
  project.animations[0].tracks.root=[{time:0,rotation:15,x:10,y:20,sx:1.5,sy:.75,opacity:.8}];
  const source=[
    excerpt(app,'const poseContext=','\nfunction hasAutomaticContact('),
    excerpt(app,'function requirePoseEdit(','\nfunction discardPosePreview('),
    excerpt(app,'function setKey(values={}){','\nfunction applyBatchTransform('),
    excerpt(app,'function ensureAnimationContext(){','\nfunction seek(')
  ].join('\n');
  const panel=new Function('samplePose','sampleEditorPose','applyEdit','createPosePreview','syncNodeSelection','canEditPose','getSceneBindPose','isSpatialNode','api',`
    let project=api.get();
    const state={time:0,revision:0,stage:'animate',selected:'root',autoKey:false,playing:false},posePreview=createPosePreview();
    const canEdit=()=>true,hasAutomaticContact=()=>false,toast=()=>{},animation=()=>project.animations[0];
    const renderRight=()=>{},renderPoseControls=()=>{},renderSaveStatus=()=>{},draw=()=>{},updateTransport=()=>{};
    const editCommands=edits=>{project=applyEdit(project,{type:'batch',edits});api.set(project);state.revision++;return true;};
    ${source}
    return {editPose,setKey,preview:()=>posePreview.entries(poseContext())};
  `)(samplePose,sampleEditorPose,applyEdit,createPosePreview,syncNodeSelection,canEditPose,getSceneBindPose,isSpatialNode,{get:()=>project,set:value=>project=value});
  const before=structuredClone(project);
  panel.editPose({opacity:0});
  assert.deepEqual(project,before,'a property trial must not write the document before recording');
  assert.deepEqual(panel.preview().root,{rotation:15,x:10,y:20,sx:1.5,sy:.75,opacity:0});
  assert.equal(panel.setKey(),true);
  assert.deepEqual(panel.preview(),{});
  assert.deepEqual(samplePose(project,'idle',0).root,{rotation:15,x:10,y:20,sx:1.5,sy:.75,opacity:0});
  panel.editPose({sx:2});
  assert.deepEqual(samplePose(project,'idle',0).root,{rotation:15,x:10,y:20,sx:1.5,sy:.75,opacity:0});
  assert.equal(panel.setKey(),true);
  assert.deepEqual(samplePose(project,'idle',0).root,{rotation:15,x:10,y:20,sx:2,sy:.75,opacity:0});
  assert.deepEqual(validateProject(project),[]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {newAsset,typeOf,assetNames,presetRoot,isSpatialNode} from '../dist/asset-model.js';
import {assetDesk} from '../dist/asset-desk.js';
import {getSceneBindPose} from '../dist/scene-model.js';
import {validateProject,applyEdit,samplePose} from '../dist/engine.js';
import {canEditPose,createPosePreview,syncNodeSelection,clearLayerSelection} from '../dist/editor-interaction.js';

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
    excerpt(app,'async function replaceProject(','\nfunction loadImage('),
    excerpt(desk,'async function swap(','\n  function hub(')
  ].join('\n');
  const build=new Function('initial','ready','started','validateProject','typeOf','assetNames','presetRoot','createPosePreview','clearLayerSelection','options',`
    let project=initial,drag=null,trackDrag=null,projectLoadToken=0,imageLoadToken=0,workspaceBusy=null,recoveryIssue=null,saveTimer=null;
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

test('scale and opacity inputs convert percentages, allow zero alpha and reject nonnumeric changes',()=>{
  const source=excerpt(app,"  [['poseSx','sx'],['poseSy','sy'],['poseAlpha','opacity']].forEach", "\n  $('propertyKeyBtn')");
  const fields=Object.fromEntries(['poseSx','poseSy','poseAlpha'].map(id=>[id,{events:{},addEventListener(name,handler){this.events[name]=handler;}}]));
  const keys=[];let renders=0;
  new Function('$','editPose','clamp','renderRight',source)(id=>fields[id],value=>keys.push(value),(v,min,max)=>Math.max(min,Math.min(max,v)),()=>renders++);
  for(const [id,raw,expected] of [['poseSx',150,{sx:1.5}],['poseSy',75,{sy:.75}],['poseAlpha',0,{opacity:0}],['poseSx',0,{sx:.001}],['poseSy',100000,{sy:100}],['poseAlpha',110,{opacity:1}]]){
    fields[id].valueAsNumber=raw;fields[id].events.change();assert.deepEqual(keys.at(-1),expected);
  }
  const count=keys.length;fields.poseAlpha.valueAsNumber=NaN;fields.poseAlpha.events.change();
  assert.equal(keys.length,count);assert.equal(renders,1);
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
  const panel=new Function('samplePose','applyEdit','createPosePreview','syncNodeSelection','canEditPose','getSceneBindPose','isSpatialNode','api',`
    let project=api.get();
    const state={time:0,revision:0,stage:'animate',selected:'root',autoKey:false,playing:false},posePreview=createPosePreview();
    const canEdit=()=>true,hasAutomaticContact=()=>false,toast=()=>{},animation=()=>project.animations[0];
    const renderRight=()=>{},renderPoseControls=()=>{},renderSaveStatus=()=>{},draw=()=>{},updateTransport=()=>{};
    const editCommands=edits=>{project=applyEdit(project,{type:'batch',edits});api.set(project);state.revision++;return true;};
    ${source}
    return {editPose,setKey,preview:()=>posePreview.entries(poseContext())};
  `)(samplePose,applyEdit,createPosePreview,syncNodeSelection,canEditPose,getSceneBindPose,isSpatialNode,{get:()=>project,set:value=>project=value});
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

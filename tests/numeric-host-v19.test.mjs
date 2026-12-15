import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Script} from 'node:vm';
import {newPreset,addNode} from '../dist/asset-model.js';
import {getNodeLocalTransform,setNodeLocalTransform} from '../dist/node-transform.js';
import {getNodeSetupTransform} from '../dist/scene-authoring.js';
import {validateProject} from '../dist/engine.js';
import {rebakeContacts} from '../dist/kinematics.js';

// Execute production host callbacks. The numeric controller's pointer/capture
// behavior has its own tests; this driver supplies only its documented phases.
// Rendering, storage transport and timers are the external test boundaries.
const source=await readFile(new URL('../dist/app.js',import.meta.url),'utf8');
function excerpt(start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a,'Host boundary changed: '+start);return source.slice(a,b);}
const hostSource=[
  excerpt('function record(','\nfunction saveCurrentPreset('),
  excerpt('function commit(','\nasync function undo('),
  excerpt('function isAnimationPreview()','\nfunction renderEditingContext()'),
  excerpt('const nodeFields=','\nfunction renderSceneNodeProperties()'),
  excerpt('function bindNumeric(','\nfunction renderRight()'),
  excerpt('function ensureAnimationContext()','\nfunction updateTransformInputs()')
].join('\n');
const transformLoop=excerpt("  for(const [id,key]of [['nodeSceneX','x']",'\n  area.querySelectorAll');
const inspectorSource=excerpt('function renderSceneNodeProperties()','\nfunction sceneSettingsDialog()');
const recordingDeclaration=inspectorSource.match(/const recording=[^;]+;/)?.[0];assert.ok(recordingDeclaration);
const initial=()=>{const p=newPreset('generic','Numeric host',400,300,undefined,{rootKind:'group'});addNode(p,'group','root','Child','child',230,180);p.animations[0].loop=false;return p;};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const compileHost=(...args)=>new Script('(function('+args.slice(0,-1).join(',')+') {'+args.at(-1)+'\n})',{filename:'numeric-host-extracted.js'}).runInThisContext();

function harness(options={}){
  const build=compileHost('initial','validateProject','getNodeLocalTransform','setNodeLocalTransform','getNodeSetupTransform','rebakeContacts','options',`
    let project=initial,workspaceBusy=null,recoveryIssue=null,drag=null,saveTimer=null,pendingSaves=0,numericTransaction=null,numericScrubber=null;
    const clone=structuredClone,history=[],future=[],numericBindings=new WeakMap(),messages=[],writes=[],captures=[],timers=new Map(),elements=new Map();
    let timerId=0,refreshes=0,draws=0,definition=null,gesture=null;
    const state={selected:'root',selectedLayer:null,revision:0,animation:project.animations[0].id,time:.5,stage:'assets',autoKey:false,playing:false,dirty:false,...options.state};
    const writer={writable:true},projectController={ready:false,busy:false,historySnapshot:options.historySnapshot,capture:()=>captures.push(clone(project))};
    const scenes={captureNavigation:()=>[]},posePreview={clears:0,clear(){this.clears++;}},motion=null;
    const animation=()=>project.animations.find(a=>a.id===state.animation),bone=()=>project.bones.find(n=>n.id===state.selected);
    const toast=(message,error)=>messages.push({message,error}),refresh=()=>{refreshes++;},draw=()=>{draws++;};
    const renderSaveStatus=()=>{},syncWorkspaceAccess=()=>{},renderRight=()=>{},renderEditingContext=()=>{},renderPoseControls=()=>{},updateTransport=()=>{},updateTimelinePosition=()=>{},updateTransformInputs=()=>{},discardPosePreview=()=>posePreview.clear();
    const persistenceFailure=error=>messages.push({error:error.message}),clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
    const saveProject=async(doc)=>{writes.push(clone(doc));};
    const setTimeout=fn=>{const id=++timerId;timers.set(id,fn);return id;},clearTimeout=id=>timers.delete(id);
    const $=id=>{if(!elements.has(id)){const label={classList:{add(){}},title:''};elements.set(id,{id,type:'number',dataset:{},value:'0',min:'',max:'',step:'1',disabled:false,
      matches(selector){return selector===':disabled'&&this.disabled;},get valueAsNumber(){return this.value===''?NaN:Number(this.value);},closest:()=>({querySelector:()=>label})});}return elements.get(id);};
    const resolveNumericLabel=()=>null;
    const createNumericScrubber=callbacks=>{
      definition=callbacks;return {active:false,cancel(reason){if(!this.active)return false;this.active=false;
        callbacks.cancel({context:gesture,reason,current:callbacks.isCurrent({context:gesture})});return true;}};
    };
    ${hostSource}
    installNumericScrubbing();
    function bindTransforms(){
      const b=bone(),positionReadonly=false,inherited=false;${recordingDeclaration}
      const value=getNodeLocalTransform(project,b.id,options);
      for(const [id,key]of [['nodeSceneX','x'],['nodeSceneY','y'],['nodeSceneRotation','rotation'],['nodeSceneSx','sx'],['nodeSceneSy','sy']])$(id).value=String(value[key]*(key==='sx'||key==='sy'?100:1));
      ${transformLoop}
    }
    return {state,history,messages,writes,captures,timers,posePreview,input:$,bindNumeric,bindTransforms,prepareTransformEdit,autoSave,seek,
      project:()=>project,replaceProject:next=>{project=next;},current:()=>gesture,transaction:()=>numericTransaction,active:()=>numericScrubber.active,
      stats:()=>({refreshes,draws,pendingSaves}),scheduleSave:()=>{saveTimer=setTimeout(autoSave,700);},
      runTimer:async()=>{const [id,fn]=timers.entries().next().value||[];if(!fn)return null;timers.delete(id);return await fn();},
      start(id='nodeSceneX'){gesture=definition.begin({input:$(id)});numericScrubber.active=gesture!==false;return gesture;},
      move(value){if(!numericScrubber.active)return false;if(!definition.isCurrent({context:gesture})){numericScrubber.cancel('stale');return false;}
        const result=definition.preview({context:gesture,value});if(result===false)numericScrubber.cancel('rejected');return result;},
      finish(){if(!numericScrubber.active)return false;if(!definition.isCurrent({context:gesture})){numericScrubber.cancel('stale');return false;}
        numericScrubber.active=false;return definition.commit({context:gesture});},
      cancel:reason=>numericScrubber.cancel(reason||'escape'),dispose:()=>numericScrubber.cancel('dispose')};
  `);
  const h=build(initial(),validateProject,getNodeLocalTransform,setNodeLocalTransform,getNodeSetupTransform,rebakeContacts,options);h.bindTransforms();return h;
}

test('many numeric previews update the real model without history, revision, draft capture or persistence; release commits once',async()=>{
  const h=harness(),before=structuredClone(h.project());h.start();h.move(210);h.move(220);h.move(235);
  assert.equal(getNodeLocalTransform(h.project(),'root').x,235);assert.equal(h.history.length,0);assert.equal(h.state.revision,0);assert.equal(h.captures.length,0);assert.equal(h.writes.length,0);
  assert.ok(h.transaction());assert.equal(h.stats().draws,3);assert.equal(h.finish(),true);assert.equal(h.finish(),false);
  assert.equal(h.history.length,1);assert.deepEqual(h.history[0].project,before);assert.equal(h.state.revision,1);assert.equal(h.captures.length,1);assert.equal(h.transaction(),null);
  assert.equal(h.writes.length,0);assert.equal(await h.runTimer(),true);assert.equal(h.writes.length,1);assert.equal(getNodeLocalTransform(h.writes[0],'root').x,235);h.dispose();
});

test('Esc restores the complete before-state without a history entry or persistence',()=>{
  const h=harness({state:{stage:'preview'}}),before=structuredClone(h.project());h.start();h.move(222);
  assert.equal(h.state.stage,'assets');h.cancel('escape');assert.deepEqual(h.project(),before);assert.equal(h.state.stage,'preview');
  assert.equal(h.history.length,0);assert.equal(h.state.revision,0);assert.equal(h.captures.length,0);assert.equal(h.writes.length,0);assert.equal(h.transaction(),null);assert.equal(h.active(),false);
});

test('a second gesture after Esc cannot mutate the snapshot held by a pending save or undo',()=>{
  const h=harness({state:{stage:'animate',autoKey:true},historySnapshot:()=>pending});
  const pending=structuredClone(h.project()),original=structuredClone(pending);
  h.start();h.move(235);assert.notDeepEqual(h.project(),original);h.cancel('escape');
  assert.deepEqual(h.project(),original);assert.equal(h.history.length,0);
  h.start();h.move(258);assert.equal(h.finish(),true);
  assert.deepEqual(pending,original);assert.deepEqual(h.history[0].project,original);
  assert.equal(h.captures.length,1);assert.deepEqual(h.captures[0],h.project());
  assert.equal(getNodeLocalTransform(h.project(),'root',{recording:true,animationId:h.state.animation,time:h.state.time}).x,258);
  h.dispose();
});

test('a scheduled autosave cannot persist provisional numbers and resumes with restored values after cancellation',async()=>{
  const h=harness();h.scheduleSave();h.start();h.move(275);
  assert.equal(await h.runTimer(),false);assert.equal(h.writes.length,0);assert.equal(h.captures.length,0);assert.equal(h.timers.size,1);
  h.cancel('escape');assert.equal(await h.runTimer(),true);assert.equal(h.writes.length,1);assert.equal(getNodeLocalTransform(h.writes[0],'root').x,200);h.dispose();
});

test('selection/time changes cancel the old provisional edit without taking over the new context',()=>{
  for(const change of ['selection','time','stage']){
    const h=harness({state:{stage:'preview'}});h.start();h.move(220);
    if(change==='selection')h.state.selected='child';if(change==='time'){h.state.time=1.2;h.state.stage='preview';}if(change==='stage')h.state.stage='rig';
    const expected={selected:h.state.selected,time:h.state.time,stage:h.state.stage};h.move(230);
    assert.equal(getNodeLocalTransform(h.project(),'root').x,200);assert.deepEqual({selected:h.state.selected,time:h.state.time,stage:h.state.stage},expected,change);
    assert.equal(h.active(),false);assert.equal(h.transaction(),null);assert.equal(h.history.length,0);h.dispose();
  }
});

test('a document replacement is never overwritten by a stale number drag',()=>{
  const h=harness();h.start();h.move(220);const next=initial();next.name='Next document';setNodeLocalTransform(next,'root',{x:70});h.replaceProject(next);h.move(240);
  assert.strictEqual(h.project(),next);assert.equal(getNodeLocalTransform(next,'root').x,70);assert.equal(h.transaction(),null);assert.equal(h.history.length,0);h.dispose();
});

test('real seek cancels provisional editing before changing playback time and keeps the new preview state',()=>{
  const h=harness();h.start();h.move(220);h.seek(1.25);
  assert.equal(getNodeLocalTransform(h.project(),'root').x,200);assert.equal(h.state.time,1.25);assert.equal(h.state.stage,'preview');assert.equal(h.state.playing,false);assert.equal(h.transaction(),null);assert.equal(h.history.length,0);h.dispose();
});

test('numeric interaction pauses playback without editing the preview; an ordinary drag changes only setup',()=>{
  const h=harness({state:{stage:'preview',playing:true}});h.project().animations[0].tracks.root=[{time:0,x:100,rotation:30}];h.bindTransforms();
  const before=structuredClone(h.project()),time=h.state.time;h.start();h.cancel('click');assert.equal(h.state.stage,'preview');assert.equal(h.state.playing,false);assert.equal(h.state.time,time);assert.deepEqual(h.project(),before);assert.equal(h.history.length,0);
  h.start();h.move(225);assert.equal(h.state.stage,'assets');assert.equal(h.state.playing,false);assert.equal(getNodeLocalTransform(h.project(),'root').x,225);
  assert.deepEqual(h.project().animations,before.animations);h.finish();assert.equal(h.history.length,1);h.dispose();
});

test('recording writes only the captured current frame and leaves base values unchanged',()=>{
  const h=harness({state:{autoKey:true,stage:'animate',time:.75}});setNodeLocalTransform(h.project(),'root',{rotation:90,sx:2,sy:.5});h.bindTransforms();
  const base=structuredClone(h.project().bones);h.start();h.move(230);h.move(240);assert.deepEqual(h.project().bones,base);assert.equal(h.history.length,0);
  const keys=h.project().animations[0].tracks.root;assert.equal(keys.length,1);assert.equal(keys[0].time,.75);close(getNodeLocalTransform(h.project(),'root').x,200);
  close(getNodeLocalTransform(h.project(),'root',{recording:true,animationId:'idle',time:.75}).x,240);h.finish();assert.equal(h.history.length,1);assert.deepEqual(h.project().bones,base);h.dispose();
});

test('recording from an appearance-preview state does not recursively cancel its own scrub or orphan a transaction',()=>{
  const h=harness({state:{autoKey:true,stage:'states',time:.75}}),before=structuredClone(h.project().bones);h.start();h.move(235);
  assert.equal(h.active(),true);assert.equal(h.state.stage,'animate');assert.ok(h.transaction());assert.deepEqual(h.project().bones,before);
  assert.equal(h.project().animations[0].tracks.root[0].time,.75);assert.equal(h.finish(),true);assert.equal(h.transaction(),null);assert.equal(h.history.length,1);h.dispose();
});

test('precise typed input uses the same transform operation, validates bounds and records one transaction',()=>{
  const h=harness(),input=h.input('nodeSceneX');input.value='234.125';input.onchange();
  assert.equal(getNodeLocalTransform(h.project(),'root').x,234.125);assert.equal(h.history.length,1);assert.equal(h.state.revision,1);assert.equal(h.transaction(),null);
  const scale=h.input('nodeSceneSx'),before=structuredClone(h.project());scale.value='0';scale.onchange();assert.deepEqual(h.project(),before);assert.equal(h.history.length,1);assert.ok(h.messages.at(-1).error);h.dispose();
});

test('a bound recording input writes the current frame after consecutive seeks instead of its render-time frame',t=>{
  const h=harness({state:{autoKey:true,stage:'animate',time:.5}}),base=structuredClone(h.project().bones),input=h.input('nodeSceneX');
  t.after(()=>{h.dispose();h.timers.clear();});
  // Keep the original DOM handler alive. A transport seek/tick may update the
  // displayed value without rebuilding the inspector or its binding closure.
  const change=input.onchange;
  h.seek(.75);h.seek(1.25);input.value='225';change();
  assert.deepEqual(h.project().animations[0].tracks.root.map(key=>key.time),[1.25]);
  close(getNodeLocalTransform(h.project(),'root',{recording:true,animationId:'idle',time:1.25}).x,225);
  h.seek(1.75);input.value='240';change();
  assert.deepEqual(h.project().animations[0].tracks.root.map(key=>key.time),[1.25,1.75]);
  close(getNodeLocalTransform(h.project(),'root',{recording:true,animationId:'idle',time:1.75}).x,240);
  assert.deepEqual(h.project().bones,base);assert.equal(h.history.length,2);
});

test('focusing a recording number pauses playback before typing and preserves the chosen frame',t=>{
  const h=harness({state:{autoKey:true,stage:'animate',time:.75,playing:true}}),before=structuredClone(h.project()),input=h.input('nodeSceneX');
  t.after(()=>{h.dispose();h.timers.clear();});
  input.onfocus();assert.equal(h.state.playing,false);assert.equal(h.state.time,.75);assert.equal(h.state.stage,'animate');
  assert.deepEqual(h.project(),before);assert.equal(h.history.length,0);
  input.value='232';input.onchange();
  assert.deepEqual(h.project().animations[0].tracks.root.map(key=>key.time),[.75]);assert.equal(h.history.length,1);
  close(getNodeLocalTransform(h.project(),'root',{recording:true,animationId:'idle',time:.75}).x,232);
});

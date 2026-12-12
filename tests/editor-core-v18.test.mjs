import test from 'node:test';
import assert from 'node:assert/strict';
import {createEditorCore,EditorCoreError} from '../dist/editor-core.js';

const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function harness(){
  let context={documentId:'hero',project:{name:'Hero',value:0},revision:1,selection:['root'],animationId:'idle',time:0};
  const history=[],errors=[];let core,attempts=0;
  const hostCommit=(label,mutate)=>{
    attempts++;
    const next=structuredClone(context.project);
    try{mutate(next);}catch{return false;}
    if(next.value<0)return false;
    history.push({label,before:context.project});
    context={...context,project:next,revision:context.revision+1};
    core.syncContext(); // The real host refreshes synchronously inside commit.
    return true;
  };
  core=createEditorCore({getContext:()=>context,commit:hostCommit,onError:(error,meta)=>errors.push({error,meta})});
  return {core,history,errors,get attempts(){return attempts;},get context(){return context;},patch:value=>{context={...context,...value};},
    edit(value){return core.commit('External change',draft=>{draft.value=value;});},
    undo(){const entry=history.pop();if(!entry)return;context={...context,project:entry.before,revision:context.revision+1};core.syncContext();}
  };
}
function open(h,definition={}){const id=definition.id||'weights';h.core.registerTool({id,title:'权重',run(){},...definition});return h.core.runTool(id);}

test('tool availability uses the current selection and exposes disabled reasons without running',()=>{
  const h=harness();let runs=0;
  h.core.registerTool({id:'weights',title:'蒙皮权重',group:'skin',canRun:ctx=>ctx.selection.includes('mesh'),disabledReason:'请选择蒙皮网格',run(){runs++;}});
  assert.deepEqual(h.core.listTools().map(({id,title,group,enabled,reason})=>({id,title,group,enabled,reason})),[
    {id:'weights',title:'蒙皮权重',group:'skin',enabled:false,reason:'请选择蒙皮网格'}
  ]);
  assert.equal(h.core.runTool('weights'),false);assert.equal(runs,0);assert.equal(h.errors.at(-1).error.code,'tool-unavailable');
  h.patch({selection:['mesh']});assert.equal(h.core.listTools()[0].enabled,true);assert.equal(h.core.listTools()[0].reason,'');
  const session=h.core.runTool('weights');assert.equal(runs,1);assert.deepEqual(session.context.selection,['mesh']);
});

test('registered commands validate before one host transaction and use its existing undo',()=>{
  const h=harness();const session=open(h);
  h.core.registerCommand({id:'set.value',label:args=>'设为 '+args.value,validate:args=>Number.isFinite(args.value)||'需要数值',apply:(draft,args)=>{draft.value=args.value;}});
  assert.equal(session.execute('set.value',{value:'wrong'}),false);assert.equal(h.attempts,0);assert.equal(h.history.length,0);
  assert.equal(session.execute('set.value',{value:4}),true);assert.equal(h.attempts,1);assert.equal(h.history.length,1);assert.equal(h.history[0].label,'设为 4');
  assert.equal(h.context.project.value,4);assert.equal(session.disposed,false);assert.equal(session.isCurrent(),true);
  h.undo();assert.equal(h.context.project.value,0);assert.equal(session.disposed,true);assert.equal(session.signal.aborted,true);
});

test('a session survives its own synchronous refresh and can perform a later independent operation',()=>{
  const h=harness();const session=open(h),first=session.capture();
  assert.equal(session.commit('First brush',draft=>{draft.value=1;}),true);
  assert.equal(session.disposed,false);assert.notEqual(session.context.project,first.project);assert.equal(session.context.revision,2);
  assert.equal(session.commit('Second brush',draft=>{draft.value=2;}),true);
  assert.equal(session.isCurrent(),true);assert.deepEqual(h.history.map(entry=>entry.label),['First brush','Second brush']);
});

test('an old explicit capture cannot overwrite a newer result from the same live session',()=>{
  const h=harness();const session=open(h),job=session.capture();
  session.commit('Manual correction',draft=>{draft.value=3;});
  assert.equal(session.commit('Late job',draft=>{draft.value=99;},job),false);
  assert.equal(h.context.project.value,3);assert.equal(h.history.length,1);assert.equal(session.lastError.code,'stale-context');
  assert.equal(session.disposed,false);assert.equal(session.commit('New correction',draft=>{draft.value=4;}),true);
});

for(const [name,patch] of [
  ['document ID',ctx=>({documentId:'effect'})],
  ['project reference',ctx=>({project:structuredClone(ctx.project)})],
  ['revision',ctx=>({revision:ctx.revision+1})]
])test('captured writes are rejected after changing '+name+', even without a host sync call',()=>{
  const h=harness();const session=open(h);h.patch(patch(h.context));
  assert.equal(session.isCurrent(),false);assert.equal(session.commit('Stale',draft=>{draft.value=8;}),false);
  assert.equal(h.attempts,0);assert.equal(h.context.project.value,0);assert.equal(session.disposed,true);
  assert.equal(session.disposeReason,'context-changed');assert.equal(session.signal.aborted,true);
});

test('selection and preview time changes preserve document validity but captured view data stays explicit',()=>{
  const h=harness();const session=open(h),old=session.capture();
  h.context.selection.push('mesh');h.patch({animationId:'attack',time:.5});
  assert.deepEqual(old.selection,['root']);assert.equal(old.animationId,'idle');assert.equal(old.time,0);
  assert.equal(session.isCurrent(old),true);
  const current=session.capture();assert.deepEqual(current.selection,['root','mesh']);assert.equal(current.animationId,'attack');assert.equal(current.time,.5);
  session.commit('Use captured view',(draft,context)=>{draft.animation=context.animationId;draft.at=context.time;},current);
  assert.equal(h.context.project.animation,'attack');assert.equal(h.context.project.at,.5);
});

test('async work is aborted on tab change, rejects its old result and cleans up after late startup',async()=>{
  const h=harness(),gate=deferred();let applied=null,cleaned=0,observedSignal;
  h.core.registerTool({id:'split',async run(session){
    const captured=session.capture();observedSignal=session.signal;
    await gate.promise;
    applied=session.commit('Import result',draft=>{draft.value=20;},captured);
    return ()=>{cleaned++;};
  }});
  const session=h.core.runTool('split');
  h.patch({documentId:'other',project:{name:'Other',value:7},revision:1});h.core.syncContext();
  assert.equal(observedSignal.aborted,true);assert.equal(h.core.activeSessions.length,0);
  const complete=session.dispose();gate.resolve();await session.ready;await complete;
  assert.equal(applied,false);assert.equal(cleaned,1);assert.equal(h.context.project.value,7);assert.equal(h.history.length,0);
});

test('dispose is idempotent, cancels the signal immediately and awaits cleanup despite one failure',async()=>{
  const h=harness(),gate=deferred(),calls=[];const session=open(h);
  session.onDispose(()=>{calls.push('first');});
  session.onDispose(async()=>{calls.push('async');await gate.promise;calls.push('finished');});
  session.onDispose(()=>{calls.push('broken');throw new Error('Cleanup failed');});
  let reentrant;
  session.signal.addEventListener('abort',()=>{reentrant=session.dispose('again');});
  const pending=session.dispose('cancel');assert.equal(session.dispose(),pending);assert.equal(reentrant,pending);
  assert.equal(session.signal.aborted,true);assert.deepEqual(calls,['broken','async','first']);
  let completed=false;pending.then(()=>{completed=true;});await Promise.resolve();assert.equal(completed,false);
  gate.resolve();await pending;assert.deepEqual(calls,['broken','async','first','finished']);
  assert.equal(h.errors.at(-1).error.message,'Cleanup failed');
  session.onDispose(()=>{calls.push('late');});assert.equal(calls.at(-1),'late');
});

test('a read-only tool can run and observe but cannot create a transaction',()=>{
  const h=harness();const session=open(h,{readOnly:true});
  assert.equal(session.context.project.value,0);assert.equal(session.isCurrent(),true);
  assert.equal(session.commit('Write',draft=>{draft.value=9;}),false);assert.equal(h.attempts,0);assert.equal(session.lastError.code,'read-only-tool');
});

test('host validation rejection adds no extra history and does not rebind the session',()=>{
  const h=harness();const session=open(h),before=session.context;
  assert.equal(session.commit('Invalid',draft=>{draft.value=-1;}),false);assert.equal(h.attempts,1);
  assert.equal(session.context,before);assert.equal(session.isCurrent(),true);assert.equal(h.history.length,0);
});

test('asynchronous mutation callbacks and command validators cannot publish partial drafts',async()=>{
  const h=harness();const session=open(h);
  assert.equal(session.commit('Async mutation',async draft=>{draft.value=9;await Promise.resolve();draft.value=10;}),false);
  assert.equal(session.lastError.code,'async-mutation');await Promise.resolve();assert.equal(h.context.project.value,0);assert.equal(h.history.length,0);
  h.core.registerCommand({id:'bad',validate:async()=>true,apply:draft=>{draft.value=2;}});
  assert.equal(session.execute('bad',{}),false);assert.equal(session.lastError.code,'async-validation');assert.equal(h.attempts,1);
});

test('a refused nested transaction cannot release the outer refresh guard',()=>{
  const h=harness();const session=open(h);let nested;
  assert.equal(session.commit('Outer',draft=>{
    nested=h.core.commit('Nested',other=>{other.value=90;});h.core.syncContext();draft.value=2;
  }),true);
  assert.equal(nested,false);assert.equal(session.isCurrent(),true);assert.equal(session.disposed,false);
  assert.equal(h.attempts,1);assert.equal(h.history.length,1);assert.equal(h.context.project.value,2);
});

test('a command can execute outside a panel with an explicit stale-write guard',()=>{
  const h=harness();h.core.registerCommand({id:'value',apply:(draft,args)=>{draft.value=args;}});
  const captured=h.core.capture();h.edit(1);
  assert.equal(h.core.execute('value',8,captured),false);assert.equal(h.context.project.value,1);assert.equal(h.history.length,1);
  assert.equal(h.core.execute('value',2),true);assert.equal(h.context.project.value,2);assert.equal(h.history.length,2);
});

test('a sibling tool is invalidated when another tool commits while the committing tool stays alive',()=>{
  const h=harness();const a=open(h,{id:'rig'}),b=open(h,{id:'skin'});let cleaned=0;
  b.onDispose(()=>{cleaned++;});assert.equal(a.commit('Rig adjustment',draft=>{draft.value=1;}),true);
  assert.equal(a.disposed,false);assert.equal(b.disposed,true);assert.equal(cleaned,1);assert.equal(h.core.activeSessions.length,1);
});

test('unregistering a tool closes only its sessions and duplicate IDs are rejected',async()=>{
  const h=harness();let cleanups=0;
  const unregister=h.core.registerTool({id:'rig',run:()=>()=>{cleanups++;}});
  const rig=h.core.runTool('rig'),other=open(h,{id:'skin'});
  assert.throws(()=>h.core.registerTool({id:'rig',run(){}}),cause=>cause instanceof EditorCoreError&&cause.code==='duplicate-registration');
  unregister();unregister();assert.equal(rig.disposed,true);assert.equal(other.disposed,false);assert.equal(cleanups,1);
  assert.deepEqual(h.core.listTools().map(item=>item.id),['skin']);await h.core.dispose();
  assert.equal(other.disposed,true);assert.equal(h.core.isCurrent(other.context),false);assert.deepEqual(h.core.listTools(),[]);
  assert.throws(()=>h.core.registerTool({id:'later',run(){}}),cause=>cause.code==='core-closed');
});

test('tool startup failures are surfaced and clean up the partially opened session',async()=>{
  const h=harness();let cleaned=0,signal;
  h.core.registerTool({id:'broken',run(session){signal=session.signal;session.onDispose(()=>{cleaned++;});throw new Error('Cannot open tool');}});
  assert.equal(h.core.runTool('broken'),false);assert.equal(cleaned,1);assert.equal(signal.aborted,true);assert.equal(h.core.activeSessions.length,0);
  assert.equal(h.errors.at(-1).error.message,'Cannot open tool');
  h.core.registerTool({id:'async-broken',async run(session){session.onDispose(()=>{cleaned++;});throw new Error('Async failure');}});
  const session=h.core.runTool('async-broken');await session.ready;assert.equal(session.disposed,true);assert.equal(cleaned,2);
});

test('a normal abort rejection does not show a failure after the user closes the tool',async()=>{
  const h=harness();h.core.registerTool({id:'job',run:session=>new Promise((resolve,reject)=>{
    session.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});
  })});
  const session=h.core.runTool('job');await session.dispose('cancel');assert.equal(h.errors.length,0);assert.equal(await session.ready,false);
});

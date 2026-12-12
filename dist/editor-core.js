/**
 * Small internal editor host. Documents and undo remain owned by the application.
 * A captured context identifies the exact document revision a tool may edit.
 */
export class EditorCoreError extends Error {
  constructor(code, message) { super(message); this.name='EditorCoreError'; this.code=code; }
}

const thenable=value=>value!=null&&typeof value.then==='function';
const contextMatches=(a,b)=>!!a&&!!b&&a.documentId===b.documentId&&a.project===b.project&&a.revision===b.revision;
const error=(code,message)=>new EditorCoreError(code,message);
const invalidResult=value=>value===false?'参数未通过校验。':typeof value==='string'&&value?value:Array.isArray(value)&&value.length?value.join('；'):null;

/**
 * getContext: () => {documentId, project, revision, selection, animationId, time}
 * commit: (label, mutateDraft) => boolean; synchronous, returns true on success.
 * onError: optional presentation callback; the core itself has no DOM or history.
 */
export function createEditorCore({getContext,commit:hostCommit,onError=()=>{}}) {
  if(typeof getContext!=='function'||typeof hostCommit!=='function')throw new TypeError('Editor core requires getContext and commit.');
  const tools=new Map(),commands=new Map(),sessions=new Set();
  let destroyed=false,committing=null,lastError=null,sequence=0;

  function capture() {
    const value=getContext();
    if(!value||value.documentId==null||!value.project||!Number.isFinite(value.revision))throw error('invalid-context','当前没有可用的预设文档。');
    // Copy transient selection only. The project reference is deliberately kept
    // for identity checks; mutations are allowed exclusively on host draft data.
    const selection=value.selection==null?null:structuredClone(value.selection);
    if(selection&&typeof selection==='object')Object.freeze(selection);
    return Object.freeze({documentId:value.documentId,project:value.project,revision:value.revision,selection,animationId:value.animationId??null,time:value.time??0});
  }
  function matches(context) { try{return !destroyed&&contextMatches(context,capture());}catch{return false;} }
  function report(cause,scope=null) {
    const problem=cause instanceof Error?cause:error('tool-failed',String(cause));
    lastError=problem;if(scope)scope.error=problem;
    try{onError(problem,{toolId:scope?.toolId??null,documentId:scope?.bound.documentId??null});}catch{/* Reporting cannot prevent cleanup or roll back a successful host commit. */}
    return false;
  }
  function register(map,definition,method) {
    if(destroyed)throw error('core-closed','编辑器已关闭。');
    if(!definition||typeof definition.id!=='string'||!definition.id.trim()||typeof definition[method]!=='function')throw new TypeError('A registered entry requires an id and '+method+' function.');
    if(map.has(definition.id))throw error('duplicate-registration','重复注册：'+definition.id);
    const entry=Object.freeze({...definition});map.set(entry.id,entry);
    return ()=>{if(map.get(entry.id)!==entry)return;map.delete(entry.id);if(map===tools)for(const scope of [...sessions])if(scope.toolId===entry.id)scope.public.dispose('tool-unregistered');};
  }
  function toolStatus(definition,context,args) {
    const {run,canRun,disabledReason,...metadata}=definition;
    let enabled=true,reason='';
    try{
      if(canRun){const result=canRun(context,args);if(thenable(result)){Promise.resolve(result).catch(()=>{});throw error('async-availability','工具可用性检查必须同步完成。');}enabled=!!result;}
      if(!enabled)reason=typeof disabledReason==='function'?disabledReason(context,args):disabledReason;
    }catch(cause){enabled=false;reason=cause.message||String(cause);}
    return {...metadata,enabled,reason:enabled?'':String(reason||'当前选择不适用于此工具。')};
  }
  function syncContext() {
    for(const scope of [...sessions])if(committing?.scope!==scope&&!matches(scope.bound))scope.public.dispose('context-changed');
  }
  function assertWritable(scope,expected) {
    if(destroyed)throw error('core-closed','编辑器已关闭。');
    if(scope?.disposed)throw error(scope.reason==='context-changed'?'stale-context':'tool-closed',scope.reason==='context-changed'?'预设已改变，请重新打开工具。':'此工具已关闭，操作未应用。');
    if(scope?.readOnly)throw error('read-only-tool','此工具只用于预览，不能修改预设。');
    if((scope&&!matches(scope.bound))||!matches(expected))throw error('stale-context','预设已改变，过期操作未应用，请重新打开工具。');
    if(committing)throw error('transaction-active','当前操作尚未完成，不能嵌套提交。');
  }
  function apply(label,mutate,expected,scope=null) {
    let mutationError=null,invoked=false,transaction=null;
    try{
      assertWritable(scope,expected);
      if(typeof mutate!=='function')throw new TypeError('A transaction requires a mutation function.');
      transaction={scope};committing=transaction;
      const accepted=hostCommit(label,draft=>{
        if(committing!==transaction)throw error('expired-transaction','此事务已经结束，不能延迟执行。');
        if(invoked)throw error('repeated-transaction','宿主重复执行了同一次编辑事务。');
        invoked=true;
        try{
          if(!matches(expected))throw error('stale-context','预设已改变，过期操作未应用。');
          const result=mutate(draft,expected);
          if(thenable(result)){
            Promise.resolve(result).catch(()=>{});
            throw error('async-mutation','请先完成异步计算，再通过同步事务提交结果。');
          }
          if(result===false)throw error('transaction-cancelled','操作已取消，未修改预设。');
        }catch(cause){mutationError=cause;throw cause;}
      });
      if(thenable(accepted)){Promise.resolve(accepted).catch(()=>{});throw error('async-host-commit','编辑器宿主必须同步提交事务。');}
      if(accepted!==true||!invoked){if(mutationError)throw mutationError;return false;}
      if(scope&&!scope.disposed)scope.bound=capture();
      lastError=null;if(scope)scope.error=null;
      return true;
    }catch(cause){return report(cause,scope);}
    finally{if(transaction&&committing===transaction)committing=null;if(!committing)syncContext();}
  }
  function execute(id,args,expected,scope=null) {
    try{
      assertWritable(scope,expected);
      const command=commands.get(id);if(!command)throw error('unknown-command','未注册的编辑命令：'+id);
      if(command.validate){
        const result=command.validate(args,expected);
        if(thenable(result)){Promise.resolve(result).catch(()=>{});throw error('async-validation','命令参数校验必须同步完成。');}
        const reason=invalidResult(result);if(reason)throw error('invalid-command',reason);
      }
      const label=typeof command.label==='function'?command.label(args,expected):command.label||command.title||id;
      return apply(label,draft=>command.apply(draft,args,expected),expected,scope);
    }catch(cause){return report(cause,scope);}
  }
  function createSession(definition,context) {
    const controller=new AbortController(),cleanups=new Set(),cleanupJobs=[];
    let settleReady;
    const ready=new Promise(resolve=>{settleReady=resolve;});
    const scope={id:++sequence,toolId:definition.id,bound:context,readOnly:!!definition.readOnly,disposed:false,reason:null,error:null,public:null,settleReady};
    function cleanup(fn){
      try{const result=fn(scope.reason);if(thenable(result))cleanupJobs.push(Promise.resolve(result).catch(cause=>{report(cause,scope);}));}
      catch(cause){report(cause,scope);}
    }
    let closed=null;
    const session={
      id:scope.id,toolId:scope.toolId,signal:controller.signal,ready,
      get context(){return scope.bound;},get disposed(){return scope.disposed;},get disposeReason(){return scope.reason;},get lastError(){return scope.error;},
      // Fresh view data may be captured within the same document revision. A
      // stale session can never adopt a different document or a newer revision.
      capture:()=>matches(scope.bound)?capture():scope.bound,
      isCurrent:(expected=scope.bound)=>!scope.disposed&&matches(scope.bound)&&matches(expected),
      commit:(label,mutate,expected=scope.bound)=>apply(label,mutate,expected,scope),
      execute:(id,args,expected=scope.bound)=>execute(id,args,expected,scope),
      onDispose(fn){
        if(typeof fn!=='function')throw new TypeError('Cleanup must be a function.');
        if(scope.disposed){cleanup(fn);return ()=>{};}
        cleanups.add(fn);return ()=>cleanups.delete(fn);
      },
      dispose(reason='closed'){
        if(scope.disposed)return closed;
        scope.disposed=true;scope.reason=reason;sessions.delete(scope);
        closed=ready.then(async()=>{await Promise.all(cleanupJobs);});
        controller.abort(reason);
        for(const fn of [...cleanups].reverse())cleanup(fn);cleanups.clear();
        // Also wait for startup to finish: a late async run() cleanup is invoked
        // immediately by onDispose, rather than leaking listeners after close.
        return closed;
      }
    };
    scope.public=Object.freeze(session);sessions.add(scope);return scope;
  }
  function runTool(id,args) {
    let scope;
    try{
      if(destroyed)throw error('core-closed','编辑器已关闭。');
      const definition=tools.get(id);if(!definition)throw error('unknown-tool','未注册的编辑工具：'+id);
      const context=capture(),status=toolStatus(definition,context,args);
      if(!status.enabled)throw error('tool-unavailable',status.reason);
      scope=createSession(definition,context);
      const finish=value=>{if(typeof value==='function')scope.public.onDispose(value);scope.settleReady(value);};
      const failed=cause=>{if(!scope.disposed||cause?.name!=='AbortError')report(cause,scope);scope.settleReady(false);scope.public.dispose('tool-failed');};
      const result=definition.run(scope.public,args);
      if(thenable(result))Promise.resolve(result).then(finish,failed);else finish(result);
      return scope.public;
    }catch(cause){report(cause,scope);if(scope){scope.settleReady(false);scope.public.dispose('tool-failed');}return false;}
  }
  return Object.freeze({
    registerTool:definition=>register(tools,definition,'run'),
    registerCommand:definition=>register(commands,definition,'apply'),
    listTools(args){if(destroyed)return [];const context=capture();return [...tools.values()].map(definition=>toolStatus(definition,context,args));},
    runTool,capture,isCurrent:matches,syncContext,
    commit:(label,mutate,expected=capture())=>apply(label,mutate,expected),
    execute:(id,args,expected=capture())=>execute(id,args,expected),
    disposeSessions(reason='closed'){return Promise.all([...sessions].map(scope=>scope.public.dispose(reason)));},
    dispose(){destroyed=true;tools.clear();commands.clear();return Promise.all([...sessions].map(scope=>scope.public.dispose('core-closed')));},
    get activeSessions(){return [...sessions].map(scope=>scope.public);},get lastError(){return lastError;}
  });
}

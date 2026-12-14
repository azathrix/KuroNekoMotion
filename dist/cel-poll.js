// Each workshop owns one wait. A manual refresh takes over an in-flight read
// without sending a second request, even if ComfyUI is already returning frames.
export function createLocalPoll({poll,waiting,finish,fail}){
  let active;
  const reads=new Map();
  function read(id){
    if(!reads.has(id))reads.set(id,Promise.resolve().then(()=>poll(id)).finally(()=>reads.delete(id)));
    return reads.get(id);
  }
  function stop(){
    if(!active)return;
    clearTimeout(active.next);
    clearTimeout(active.deadline);
    active=null;
    waiting(false);
  }
  function start(job){
    stop();
    if(job?.provider!=='h3'||job.status!=='running'||!job.localId)return false;
    const task=active={id:job.localId,edited:false};
    waiting(true);
    async function tick(){
      let result;
      try{result=await read(task.id);}
      catch(error){
        if(active===task){stop();fail(error);}
        return;
      }
      if(active!==task)return;
      if(result?.localId!==task.id||result.provider!=='h3'){
        stop();fail(Error('取回的任务与本机记录不符。'));return;
      }
      if(result.status==='running'){
        task.next=setTimeout(tick,5000);
        return;
      }
      stop();
      try{await finish(result,!task.edited);}
      catch(error){fail(error);}
    }
    task.next=setTimeout(tick,5000);
    task.deadline=setTimeout(()=>{
      if(active!==task)return;
      stop();fail(Error('本地 H3 等待已超过 30 分钟。'));
    },30*60*1000);
    return true;
  }
  return {start,stop,edited(){if(active)active.edited=true;},manual(id){stop();return read(id);}};
}

// A single browser tab owns writes to the local workspace. The Web Lock is
// released by the browser when its document closes; it has no stale lease TTL.
export function createDocumentLock({locks=globalThis.navigator?.locks,onChange=()=>{}}={}){
  let active=false,pending=null,release=null,closed=false;
  const supported=!!locks?.request;
  const notify=error=>onChange({writable:active,supported,error});
  async function acquire(){
    if(closed)return false;
    if(active)return true;
    if(pending)return pending;
    if(!supported){active=true;notify();return true;}
    let ready;
    pending=new Promise(resolve=>{ready=resolve;});
    const answer=pending;
    try{
      Promise.resolve(locks.request('atelier-motion.workspace.writer',{ifAvailable:true},async lock=>{
        if(closed){ready(false);return;}
        active=!!lock;notify();ready(active);
        if(lock){await new Promise(resolve=>{release=resolve;});release=null;active=false;notify();}
      })).catch(error=>{active=false;notify(error);ready(false);});
    }catch(error){active=false;notify(error);ready(false);}
    await answer;pending=null;return answer;
  }
  function dispose(){closed=true;release?.();active=false;notify();}
  return {acquire,dispose,get writable(){return active;},supported};
}

// Decode large files off the input thread. No project mutation before finish().
export function importReader(files){
  const large=files.length>1||files.some(f=>f.size>=256*1024);
  let panel,status,worker,rejectTask,closed=false;
  const abort=()=>{closed=true;worker?.terminate();rejectTask?.(new DOMException('已取消导入','AbortError'));panel?.close();panel?.remove();};
  if(large){
    panel=document.createElement('dialog');panel.className='modal';
    panel.innerHTML='<section class="modal-body"><p role="status"></p><button class="btn secondary">取消导入</button></section>';
    status=panel.querySelector('p');panel.querySelector('button').onclick=abort;
    panel.oncancel=abort;document.body.append(panel);panel.showModal();
  }
  const check=()=>{if(closed)throw new DOMException('已取消导入','AbortError');};
  return {
    large,
    async read(file){
      check();const start=performance.now();
      if(status)status.textContent='读取 · '+file.name;
      let data;
      if(large&&typeof Worker==='function'){
        worker=new Worker(new URL('./import-worker.js',import.meta.url));
        try{
          data=await new Promise((resolve,reject)=>{
            rejectTask=reject;
            worker.onerror=event=>reject(Error(event.message));
            worker.onmessage=({data})=>{
              if(data.error)return reject(Error(data.error));
              if(globalThis.kuroBenchmark)performance.measure('kuro.parse',{start,duration:data.parseMs});
              resolve(data.value);
            };
            worker.postMessage(file);
          });
        }finally{worker.terminate();worker=null;rejectTask=null;}
      }else{
        const text=await file.text(),parse=performance.now();
        data=JSON.parse(text);
        if(globalThis.kuroBenchmark)performance.measure('kuro.parse',{start:parse});
      }
      if(globalThis.kuroBenchmark)performance.measure('kuro.read',{start});
      if(status)status.textContent='检查场景和贴图 · '+file.name;
      await this.checkpoint();return data;
    },
    async checkpoint(label){
      if(status&&label)status.textContent=label;
      if(large)await new Promise(resolve=>setTimeout(resolve,0));
      check();
    },
    finish(){check();panel?.close();panel?.remove();},
    dispose:abort
  };
}

// Live documents retain their own decoded images. This budget only bounds
// reusable entries between documents, including previews of closed scenes.
export function imagePool(decode,budget=96*1024*1024){
  const cache=new Map();let bytes=0;
  return src=>{
    const hit=cache.get(src);
    if(hit){cache.delete(src);cache.set(src,hit);return hit.task;}
    const entry={size:0};cache.set(src,entry);
    entry.task=Promise.resolve().then(()=>decode(src)).then(image=>{
      if(cache.get(src)===entry){
        entry.size=4*image.naturalWidth*image.naturalHeight+src.length;bytes+=entry.size;
        while(bytes>budget&&cache.size){const key=cache.keys().next().value;bytes-=cache.get(key).size;cache.delete(key);}
      }
      return image;
    },error=>{if(cache.get(src)===entry)cache.delete(src);throw error;});
    return entry.task;
  };
}

export function idleCovers(generate){
  const cache=new WeakMap();let tail=Promise.resolve();
  const idle=()=>new Promise(resolve=>globalThis.requestIdleCallback?requestIdleCallback(resolve,{timeout:500}):setTimeout(resolve,16));
  return (item,slot)=>{
    const key=JSON.stringify([item.cover,item.revision]);
    const old=cache.get(item.scene);if(old?.key===key)return Promise.resolve(old.src);
    const task=tail.then(idle).then(async()=>{
      if(!slot.isConnected)return;
      const src=await generate(item);cache.set(item.scene,{key,src});return src;
    });
    tail=task.catch(()=>{});return task;
  };
}

export function recoveryDiff(base,draft){
  const rows=[];
  const compare=(name,a,b)=>{
    const left=new Map(a.map(x=>[x.id,x])),right=new Map(b.map(x=>[x.id,x]));
    for(const id of new Set([...left.keys(),...right.keys()])){
      const l=left.get(id),r=right.get(id);
      if(l===r||JSON.stringify(l)===JSON.stringify(r))continue;
      rows.push({name,label:r?.name||l?.name||id,id,state:!l?'新增':!r?'移除':'修改'});
    }
  };
  for(const [key,label] of Object.entries({bones:'节点',layers:'图层',animations:'动作'}))compare(label,base?.[key]||[],draft[key]||[]);
  for(const [key,label] of Object.entries({textures:'贴图',appearances:'外观',sceneLibrary:'引用'})){
    const entries=s=>Object.entries(s?.[key]||{}).map(([id,item])=>({...item,id}));compare(label,entries(base),entries(draft));
  }
  const other=s=>Object.entries(s||{}).filter(([id])=>!['bones','layers','animations','textures','appearances','sceneLibrary'].includes(id)).map(([id,value])=>({id,value}));
  compare('场景',other(base),other(draft));return rows;
}

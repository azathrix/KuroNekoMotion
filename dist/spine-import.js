// Browser and desktop use the same file picker, folder drop and worker.
export const projectFileTypes='image/*,.json,.skel,.atlas,.txt,.spine';
export const hasSpineFiles=files=>files.some(f=>/\.(?:skel|spine|atlas(?:\.txt)?)$/i.test(f.name));
export const isSpineDrop=transfer=>hasSpineFiles([...transfer.files])||Array.from(transfer.items||[]).some(item=>item.webkitGetAsEntry?.()?.isDirectory);
const paths=new WeakMap();
export const spineEntries=files=>files.map(file=>({file,path:paths.get(file)||file.webkitRelativePath||file.name}));

export async function readProjectDrop(transfer){
  // Capture entries before the drop event ends. Chromium returns directories
  // in batches of at most 100, even if the entire folder fits in memory.
  const files=[...transfer.files];
  const roots=Array.from(transfer.items||[],i=>i.webkitGetAsEntry?.()).filter(Boolean);
  if(!roots.some(entry=>entry.isDirectory))return files;
  const leaves=[];
  async function walk(entry){
    if(entry.isFile){
      if(/\.(?:png|skel|spine|atlas(?:\.txt)?|json)$/i.test(entry.name))leaves.push(entry);
      if(leaves.length>16000)throw Error('文件夹过大，请只拖入一个角色目录。');
      return;
    }
    const reader=entry.createReader();
    for(;;){
      const batch=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
      if(!batch.length)break;
      for(const child of batch)await walk(child);
    }
  }
  for(const root of roots)await walk(root);
  if(!hasSpineFiles(leaves))throw Error('文件夹中未找到 Spine 导出文件。请拖入包含骨架、.atlas 和 PNG 的目录。');
  return Promise.all(leaves.map(async entry=>{
    const file=await new Promise((resolve,reject)=>entry.file(resolve,reject));
    paths.set(file,entry.fullPath.slice(1));return file;
  }));
}

export async function openSpineImport(files){
  if(document.querySelector('.spine-import'))return null;
  const worker=new Worker(new URL('./spine-worker.js',import.meta.url),{type:'module'});
  const dialog=document.createElement('dialog');dialog.className='spine-import';
  dialog.setAttribute('aria-labelledby','spineHeading');
  dialog.innerHTML=`<h2 id="spineHeading">导入 Spine</h2><p role="status">正在读取骨架和图集…</p>
    <progress aria-label="动作转换进度"></progress><select class="input" hidden></select>
    <footer><button class="btn secondary" type="button">取消</button><button class="btn primary" type="button" hidden>导入</button></footer>`;
  const status=dialog.querySelector('p'),progress=dialog.querySelector('progress'),select=dialog.querySelector('select');
  const [cancel,accept]=dialog.querySelectorAll('button');
  document.body.append(dialog);
  try{
    dialog.onkeydown=e=>e.stopPropagation();
    dialog.showModal();
    return await new Promise((resolve,reject)=>{
      cancel.onclick=()=>resolve(null);
      dialog.oncancel=e=>{e.preventDefault();resolve(null);};
      worker.onerror=e=>reject(Error(e.message||'Spine 导入器没有启动，请重新载入编辑器。'));
      worker.onmessageerror=()=>reject(Error('读取转换结果失败，请重新导入。'));
      worker.onmessage=({data})=>{
        if(data.error)return reject(Error(data.error));
        if(data.scene)return resolve(data.scene);
        if(data.items){
          progress.hidden=true;accept.hidden=select.hidden=false;
          status.textContent=`选择要导入的${data.label}`;select.setAttribute('aria-label',data.label);
          select.replaceChildren(...data.items.map((name,i)=>new Option(name,String(i))));
          select.focus();
          accept.onclick=()=>{
            worker.postMessage({index:select.selectedIndex});
            progress.hidden=false;accept.hidden=select.hidden=true;cancel.focus();status.textContent='正在读取骨架和图集…';
          };
        }else{
          progress.max=data.total;progress.value=data.i;
          status.textContent=`正在转换动作 ${data.i+1} / ${data.total} · ${data.name}`;
        }
      };
      worker.postMessage({entries:spineEntries(files)});
    });
  }finally{worker.terminate();dialog.close();dialog.remove();}
}

import {chooseTextures} from './folder-repair.mjs';
import {randomUUID} from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {checkPath,hash} from './folder-files.mjs';
import {openFolderStore} from './folder-store.mjs';

// The renderer receives opaque handles. Only the native picker and this
// process's recent-project list can grant access to a project directory.
export function registerFolderHost({app,dialog,ipcMain,shell,getLaunchDir},getWindow) {
  const stores=new Map(),recentFile=path.join(app.getPath('userData'),'folder-projects.json');
  let recent,parent;
  async function list() {
    if (!recent) {
      try { recent=JSON.parse(await fs.readFile(recentFile,'utf8')); }
      catch { recent=[]; }
      if (!Array.isArray(recent)) recent=[];
    }
    return recent;
  }
  async function update(rows) {
    recent=rows.slice(0,40);
    const temp=recentFile+'.'+randomUUID();
    await fs.writeFile(temp,JSON.stringify(recent),{flag:'wx'});
    await fs.rename(temp,recentFile);
  }
  async function remember(entry) {
    const {store,key}=entry,p=store.project;
    const row={id:key,name:p.name,path:store.root,folder:true,savedAt:new Date().toISOString(),
      assetCount:Object.keys(p.assets).length,openTabCount:p.openTabIds.length};
    const rows=await list();
    if (rows[0]?.id===key && rows[0].name===row.name && rows[0].assetCount===row.assetCount && rows[0].openTabCount===row.openTabCount && entry.remembered) return;
    await update([row,...rows.filter(r=>r.id!==key)]);entry.remembered=true;
  }
  async function attach(directory,create) {
    const store=await openFolderStore(directory,{create,deferTextures:true,
      async archiveConflicts(bundle){
        const detail=bundle.conflicts.map(c=>c.name+' · 原版 '+c.required+' · 磁盘 '+(c.actual||'缺失')+'\n'+c.parts.map(p=>p.file).join('\n')).join('\n');
        const choice=await dialog.showMessageBox(getWindow(),{message:'草稿与磁盘版本冲突',detail:detail+'\n增量需要对应原版，不能直接打开。另存片段后，冲突标签将使用磁盘版本。其他草稿保留。',
          buttons:['另存增量并打开磁盘版本','取消'],cancelId:1,defaultId:1});
        if(choice.response!==0)return false;
        const result=await dialog.showSaveDialog(getWindow(),{defaultPath:'草稿-'+Date.now()+'.kuro-fragments.json'});
        if(result.canceled)return false;
        const data=JSON.stringify(bundle),file=await fs.open(result.filePath,'wx');
        try{await file.writeFile(data);await file.sync();}finally{await file.close();}
        if(await fs.readFile(result.filePath,'utf8')!==data)throw Error('草稿副本校验失败。');
        return true;
      },
      repairTextures:rows=>chooseTextures(dialog,getWindow(),rows),async findTexture({name,source}){
      const result=await dialog.showOpenDialog(getWindow(),{
        title:`${source} 缺少 ${name.slice(0,10)}… · 选择原图补回工程`,buttonLabel:'校验并补回',
        properties:['openFile'],filters:[{name:'原贴图',extensions:['png','jpg','jpeg','webp']}]
      });
      if(!result.canceled)return fs.readFile(result.filePaths[0]);
    }});
    const key='folder:'+hash(process.platform==='win32'?store.root.toLowerCase():store.root);
    const token=randomUUID(),entry={key,store};
    const data=create?{}:await store.load();
    stores.set(token,entry);
    if (!create) await remember(entry).catch(()=>{});
    return {key,token,path:store.root,prefetchClips:true,...data};
  }
  const session=token=>{
    const entry=stores.get(token);
    if (!entry) throw Error('工程已关闭，请重新打开。');
    return entry;
  };
  const handlers={
    list,
    async forget(key) { await update((await list()).filter(r=>r.id!==key)); },
    async revealRecent(key){
      const row=(await list()).find(r=>r.id===key);
      if(!row||!(await fs.lstat(row.path)).isDirectory())throw Error('找不到工程目录。');
      const error=await shell.openPath(row.path);if(error)throw Error(error);
    },
    async chooseParent(){
      const result=await dialog.showOpenDialog(getWindow(),{title:'选择工程的上级目录',properties:['openDirectory','createDirectory']});
      if(result.canceled)return null;
      parent={token:randomUUID(),path:result.filePaths[0]};return parent;
    },
    async create(name,parentToken) {
      if(!parentToken||parentToken!==parent?.token)throw Error('请重新选择工程路径。');
      const leaf=checkPath(String(name).trim());
      if(leaf.includes('/'))throw Error('工程名称不能包含路径分隔符。');
      return attach(path.join(parent.path,leaf),true);
    },
    async open(key) {
      if (key === '__launch__') {
        const launchDir = typeof getLaunchDir === 'function' ? String(getLaunchDir() || '').trim() : '';
        if (!launchDir) throw Error('未指定启动工程目录。');
        return attach(launchDir, false);
      }
      if (key) {
        const row=(await list()).find(r=>r.id===key);
        if (!row) throw Error('找不到这个工程，请重新选择 project.kuro。');
        return attach(row.path,false);
      }
      const {filePaths,canceled}=await dialog.showOpenDialog(getWindow(),{title:'打开工程 · 选择 project.kuro',
        properties:['openFile'],filters:[{name:'黑猫工程',extensions:['kuro']}]});
      if (canceled) return null;
      if (path.basename(filePaths[0]).toLowerCase()!=='project.kuro') throw Error('请选择工程目录中的 project.kuro。');
      return attach(path.dirname(filePaths[0]),false);
    },
    async save(token,packet) {
      const entry=session(token);
      const changed=await entry.store.save(packet);
      await remember(entry).catch(()=>{});
      return changed;
    },
    hydrate:(token,id,details,hasClips)=>details==='warm'?session(token).store.warmClips(id):
      session(token).store.hydrate(id,{details:details===true,hasClips:hasClips===true}),
    close:token=>stores.delete(token),
    async path(token,item) {return session(token).store.resolveItem(item);},
    async reveal(token,item) {
      const target=await session(token).store.resolveItem(item);
      if (item && item.kind!=='folder') shell.showItemInFolder(target);
      else {
        const error=await shell.openPath(target);
        if (error) throw Error(error);
      }
    }
  };
  for (const [name,handler] of Object.entries(handlers)) ipcMain.handle('kuro:folder:'+name,async(event,...args)=>{
    const contents=getWindow()?.webContents;
    if (!contents || event.sender!==contents || event.senderFrame!==contents.mainFrame || !contents.getURL().startsWith('app://atelier-motion/')) throw Error('无效的工作区。');
    try {return {value:await handler(...args)};}
    catch (error) {return {error:error.code==='ENOENT'?'工程路径已改变，请重新选择 project.kuro。':error.message};}
  });
  app.on('web-contents-created',(_event,contents)=>{
    contents.on('did-start-navigation',(_event,_url,inPage,mainFrame)=>{
      if (mainFrame && !inPage && getWindow()?.webContents===contents) {stores.clear();parent=null;}
    });
    contents.on('destroyed',()=>{if (getWindow()?.webContents===contents) stores.clear();});
  });
}

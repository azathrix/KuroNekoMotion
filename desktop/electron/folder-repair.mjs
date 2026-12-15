import * as fs from 'node:fs/promises';
import path from 'node:path';
import {hash,fileData} from './folder-files.mjs';

export async function scanImages(directory,wanted){
  const matches=new Map();
  async function visit(dir){
    const info=await fs.lstat(dir);
    if(!info.isDirectory()||info.isSymbolicLink())return;
    for(const entry of await fs.readdir(dir,{withFileTypes:true})){
      if(matches.size===wanted.size)break;
      if(entry.isSymbolicLink())continue;
      const file=path.join(dir,entry.name);
      if(entry.isDirectory()){await visit(file);continue;}
      if(!entry.isFile()||!/[.](png|webp|jpe?g)$/i.test(entry.name))continue;
      const digest=hash(await fs.readFile(file));
      if(wanted.has(digest))matches.set(digest,file);
    }
  }
  await visit(directory);return matches;
}

export async function repairTextures(disk,headers,indexed,choose,privateRefs=[]){
  const usages=new Map();
  function include(label,refs,published){
    for(const [,,{$kuroImage:name}] of refs){
      if(!/^[a-f0-9]{64}[.](png|jpg|webp)$/.test(name))throw Error('贴图路径无效。');
      if(!usages.has(name))usages.set(name,{owners:new Set(),published:false});
      const usage=usages.get(name);
      usage.owners.add(label);usage.published||=published;
    }
  }
  for(const [id,refs] of indexed)include(headers.get(id).data.name||id,refs,true);
  for(const [name,refs] of privateRefs)include(name,refs,false);
  async function exists(file){
    try{await fs.access(await disk.locate(file));return true;}
    catch(e){if(e.code!=='ENOENT')throw e;return false;}
  }
  const missing=[];
  for(const [name,{owners,published}] of usages){
    if(await exists('Textures/'+name))continue;
    if(!published&&await exists('.kuro/recovery/Textures/'+name))continue;
    missing.push({name,owners:[...owners],published});
  }
  if(!missing.length)return;
  const matches=await choose(missing);
  if(!matches)throw Error('已取消补图，工程未修改。');
  const writes=new Map();
  for(const {name,published} of missing){
    const file=matches.get(name.slice(0,64));
    if(!file)throw Error('仍缺少原图 · '+name);
    const data=fileData(await fs.readFile(file));
    if(data.hash!==name.slice(0,64))throw Error('候选文件已更改 · '+file);
    writes.set((published?'Textures/':'.kuro/recovery/Textures/')+name,data);
  }
  await disk.commit(new Map(),writes,new Set());
}

export async function chooseTextures(dialog,win,missing){
  const describe=(rows,found)=>rows.map(({name,owners})=>name+' · '+owners.join('、')+(found?' ← '+found.get(name.slice(0,64)):'')).join('\n');
  const ask=async(message,detail,ok)=>0===(await dialog.showMessageBox(win,{message,detail,buttons:[ok,'取消'],defaultId:1,cancelId:1})).response;
  if(!await ask('工程缺少 '+missing.length+' 张原图',describe(missing),'选择查找目录'))return;
  const result=await dialog.showOpenDialog(win,{title:'按 SHA-256 查找原图',properties:['openDirectory']});
  if(result.canceled)return;
  const found=await scanImages(result.filePaths[0],new Set(missing.map(m=>m.name.slice(0,64))));
  const gaps=missing.filter(m=>!found.has(m.name.slice(0,64)));
  if(gaps.length){
    await dialog.showMessageBox(win,{message:'仍缺少 '+gaps.length+' 张原图，未写入工程',detail:describe(gaps)});
    return;
  }
  if(await ask('补回以下原图？',describe(missing,found),'全部补回'))return found;
}

import * as fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {reservedFolderPart} from '../../dist/folder-project.js';

export const hash = data => createHash('sha256').update(data).digest('hex');
export const fileData = data => ({data,hash:hash(data)});
const validHash = value => value === null || /^[0-9a-f]{64}$/.test(value);
const pending = '.kuro/pending.json';
export function checkPath(relative) {
  if (typeof relative !== 'string' || relative.split('/').some(part => !part || /[\\<>:"|?*\x00-\x1f]|[. ]$/.test(part) || reservedFolderPart.test(part)))
    throw Error('工程内路径无效或包含系统保留名称。');
  return relative;
}
function managed(relative) {
  checkPath(relative);
  if (relative !== 'project.kuro' && relative !== '.kuro/editor/workspace.json' &&
      !/^(?:Assets|\.kuro\/recovery)\/.+\.(?:scene|rig|mesh|skin|anim)$/.test(relative) &&
      !/^(?:\.kuro\/recovery\/)?(?:Textures|SharedTextures)\/[0-9a-f]{64}\.(?:png|jpg|webp)$/.test(relative) &&
      !/^Assets\/.+\/(?:Sheets|Frames|Textures)\/.+\.(?:png|jpg|webp|sprites\.json)$/.test(relative))
    throw Error('文件不属于工程资源 · '+relative);
}
const missing = error => { if (error.code !== 'ENOENT') throw error; return null; };
async function writeNew(target, data) {
  const file = await fs.open(target,'wx');
  try { await file.writeFile(data); await file.sync(); } finally { await file.close(); }
}

// All paths originate in the project codec. Check every directory component
// as well, including junctions created after the project was opened.
export async function openFiles(directory, {create=false}={}) {
  if (create) await fs.mkdir(directory).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const info = await fs.lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw Error('请选择普通工程目录。');
  const root = await fs.realpath(directory);
  if (create && (await fs.readdir(root)).length) throw Error('目标目录已有文件，请选择空目录或其他位置。');
  const known = new Map();
  async function locate(relative, {folder=false,make=false}={}) {
    const parts=checkPath(relative).split('/');
    let target=root;
    for (const [index,part] of parts.entries()) {
      target=path.join(target,part);
      const dir=folder || index<parts.length-1;
      let stat=await fs.lstat(target).catch(missing);
      if (!stat && dir && make) {
        await fs.mkdir(target).catch(error=>{if(error.code!=='EEXIST')throw error;});
        stat=await fs.lstat(target);
      }
      if (stat && (stat.isSymbolicLink() || !(dir ? stat.isDirectory() : stat.isFile()))) throw Error('工程路径含链接或文件类型错误 · '+relative);
    }
    return target;
  }
  async function read(relative, optional=false) {
    managed(relative);
    const data = await fs.readFile(await locate(relative)).catch(missing);
    if (data===null && !optional) throw Error('找不到工程资源 · '+relative);
    const digest=data===null?null:hash(data);
    if (known.has(relative) && known.get(relative)!==digest) throw Error('文件已在外部修改，请重新打开工程 · '+relative);
    if (data!==null) known.set(relative,digest);
    return data;
  }
  async function rollback(journal) {
    const {id,items}=journal;
    if (!/^[a-f0-9-]{36}$/.test(id) || !Array.isArray(items)) throw Error('工程写入日志损坏，已停止恢复。');
    for (const [i,{name,before,after}] of items.entries()) {
      managed(name);
      if (!validHash(before) || !validHash(after)) throw Error('工程恢复校验值无效。');
      const target=await locate(name),data=await fs.readFile(target).catch(missing),digest=data===null?null:hash(data);
      if (digest===before) continue;
      if (digest!==after) throw Error('恢复时发现外部修改，已保留文件 · '+name);
      if (before===null) await fs.unlink(target);
      else {
        const backup=await locate(`.kuro/txn-${id}/${i}.old`);
        if (hash(await fs.readFile(backup))!==before) throw Error('无法校验恢复文件 · '+name);
        await fs.rename(backup,target);
      }
    }
    await fs.unlink(await locate(pending));
  }
  const interrupted=await fs.readFile(await locate(pending),'utf8').catch(missing);
  if (interrupted!==null) await rollback(JSON.parse(interrupted));

  // Compare the committed logical resources independently of the original
  // bytes. Opening a file formatted by a different editor must not rewrite it.
  async function commit(previous, next, directories, previousDirectories=[]) {
    const items=[];
    for (const [name,value] of next) {
      if (previous.has(name) && previous.get(name)?.hash===value?.hash) continue;
      if (!value) throw Error('请先加载再移动资源 · '+name);
      items.push({name,before:known.get(name)??null,after:value.hash});
    }
    for (const name of previous.keys()) if (!next.has(name)) {
      if (!known.has(name)) throw Error('尚未读取该资源，无法移除 · '+name);
      items.push({name,before:known.get(name),after:null});
    }
    if (!items.length) return [];
    const id=randomUUID(), journal={id,items};
    const stage=await locate('.kuro/txn-'+id,{folder:true,make:true});
    const marker=await locate(pending);
    let live=false,writing=pending;
    try {
      for (const dir of directories) {writing=dir;await locate(dir,{folder:true,make:true});}
      for (const [i,{name,before,after}] of items.entries()) {
        writing=name;
        managed(name);
        const target=await locate(name,{make:true});
        const data=await fs.readFile(target).catch(missing);
        if ((data===null?null:hash(data))!==before) throw Error('文件已在外部修改或被占用，请另存工程或重新打开 · '+name);
        if (data!==null) await writeNew(path.join(stage,i+'.old'),data);
        if (after!==null) await writeNew(path.join(stage,i+'.new'),next.get(name).data);
      }
      // Link a complete, durable journal without overwriting another writer.
      writing=pending;const log=path.join(stage,'journal');
      await writeNew(log,JSON.stringify(journal));
      await fs.link(log,marker); live=true;
      for (const [i,{name,after}] of items.entries()) {
        writing=name;
        const target=await locate(name);
        if (after===null) await fs.unlink(target);
        else await fs.rename(path.join(stage,i+'.new'),target);
      }
      writing=pending;await fs.unlink(marker);live=false;
      for (const {name,after} of items) {
        if (after===null) known.delete(name); else known.set(name,after);
      }
    } catch (error) {
      if (live) {
        try { await rollback(journal);live=false; }
        catch (cause) { throw Error('写入未完成，已保留恢复日志 · '+cause.message); }
      }
      const reason=error.code==='ENOSPC'?'磁盘空间不足':error.code==='EACCES'||error.code==='EPERM'?'文件被占用或不可写':error.message;
      throw Error(`工程写入失败 · ${writing} · ${reason}`,{cause:error});
    } finally {
      if (!live) await fs.rm(stage,{recursive:true,force:true}).catch(()=>{});
    }
    // Only prune empty directories that contained files owned by this project.
    const removed=new Set();
    for (const dir of previousDirectories) if (!directories.has(dir)) removed.add(dir);
    for (const {name,after} of items) if (after===null) {
      for (let dir=path.posix.dirname(name);dir.includes('/') && !directories.has(dir);dir=path.posix.dirname(dir)) removed.add(dir);
    }
    for (const dir of [...removed].sort((a,b)=>b.length-a.length)) {
      try { await fs.rmdir(await locate(dir,{folder:true})); } catch { /* May contain unrelated files. */ }
    }
    return items.map(item=>item.name);
  }
  return {root,locate,read,commit};
}

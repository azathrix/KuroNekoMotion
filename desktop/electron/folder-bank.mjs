import {readdir,lstat,stat,readFile,writeFile,rename,unlink,mkdir} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {join,dirname,basename,resolve} from 'node:path';
import {buildMotionBank,bankHash,objectName,validHash,validPointer} from '../../dist/motion-bank.js';

async function regular(path,directory=false){
  const entry=await lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(!entry)return false;
  if(entry.isSymbolicLink()||!(directory?entry.isDirectory():entry.isFile()))throw Error(`Bank 路径不是普通${directory?'目录':'文件'} · ${path}`);
  return true;
}
async function atomic(path,data,{missingOnly=false}={}){
  const temp=join(dirname(path),'.kuro-'+randomUUID());
  try{
    await writeFile(temp,data,{flag:'wx',flush:true});
    if(missingOnly&&await regular(path))throw Error('恢复期间出现同名文件 · '+path);
    await rename(temp,path);
  }catch(e){await unlink(temp).catch(()=>{});throw e;}
}
async function readObject(dir,hash){
  if(!validHash(hash))return null;
  const file=join(dir,objectName(hash));if(!await regular(file))return null;
  const data=await readFile(file);return await bankHash(data)===hash?data:null;
}
function parse(bytes){try{return JSON.parse(bytes);}catch{return null;}}
function uniqueIds(items){
  return Array.isArray(items)&&items.every(ref=>typeof ref?.id==='string'&&ref.id)&&new Set(items.map(ref=>ref.id)).size===items.length;
}
function validCatalogue(m){
  if(!uniqueIds(m.scenes)||!m.scenes.some(s=>s.id===m.entry))return false;
  const done=new Set();
  while(done.size<m.scenes.length){
    const count=done.size;
    for(const scene of m.scenes)if(Array.isArray(scene.dependencies)&&scene.dependencies.every(id=>done.has(id)))done.add(scene.id);
    if(count===done.size)return false;
  }
  return true;
}

async function complete(dir,pointer,verified,note,source=''){
  if(!validPointer(pointer))return false;
  const m=parse(await readObject(dir,pointer.revision));
  if(!m||m.asset!==pointer.asset||m.format!==pointer.format||m.version!==pointer.version)return false;
  note?.(pointer.revision,source+' · 清单');
  if(m.version===2){
    if(!validCatalogue(m))return false;
    for(const scene of m.scenes){
      const child={format:m.format,version:1,asset:scene.source,revision:scene.revision};
      if(!await complete(dir,child,verified,note,source+' / '+scene.id))return false;
    }
    verified.add(pointer.revision);return true;
  }
  if(!m.animations?.length||![m.animations,m.subClips,m.textures].every(uniqueIds))return false;
  const textures=new Set(m.textures.map(r=>r.id)),children=new Set(m.subClips.map(r=>r.id));
  for(const ref of [...m.animations,...m.subClips]){
    if(!Array.isArray(ref.textures)||!ref.textures.every(id=>textures.has(id))||
       !Array.isArray(ref.children)||!ref.children.every(id=>children.has(id)))return false;
  }
  const refs=[[m.layout,'布局']];
  for(const [label,list] of [['动作',m.animations],['子动作',m.subClips],['贴图',m.textures]]){
    for(const ref of list)refs.push([ref.hash,label+' '+ref.id]);
  }
  verified.add(pointer.revision);
  for(const [hash,role] of refs){
    note?.(hash,source+' · '+role);
    if(verified.has(hash))continue;
    if(!await readObject(dir,hash))return false;
    verified.add(hash);
  }
  return true;
}

// Windows named pipes and Linux abstract sockets release ownership on exit,
// even when the process dies between replacing previous.json and bank.json.
// File identity also covers differently cased names and aliased parent paths.
async function withBankLock(file,create,work){
  file=resolve(file);
  if(basename(file)!=='bank.json')throw Error('请选择 motion_bank 里的 bank.json。');
  const dir=dirname(file);
  if(create)await mkdir(dir,{recursive:true});
  if(!await regular(dir,true))throw Error('找不到 Bank 目录。');
  const {dev,ino}=await stat(dir,{bigint:true});
  const name='kuro-motion-bank-'+dev+'-'+ino;
  const path=process.platform==='win32'?'\\\\.\\pipe\\'+name:process.platform==='linux'?'\0'+name:join(tmpdir(),name+'.sock');
  const server=createServer(socket=>socket.destroy());
  await new Promise((accept,reject)=>{
    server.once('error',e=>reject(Error((e.code==='EADDRINUSE'?'此 Bank 正在更新或整理，请稍后重试。':'无法锁定 Bank · '+e.message)+' · '+dir)));
    server.listen({path,exclusive:true},accept);
  });
  try{return await work(file,dir);}
  finally{await new Promise(done=>server.close(done));}
}

async function operation(dir,start,work){
  const marker=join(dir,'.kuro-bank-operation.json');
  const recorded=await regular(marker),interrupted=recorded?parse(await readFile(marker)):null;
  if(recorded&&(interrupted?.format!=='kuro-bank-operation'||typeof interrupted.stage!=='string')){
    throw Error('未识别的 Bank 操作记录，已停止 · '+marker);
  }
  let stage;
  async function mark(label){
    await atomic(marker,JSON.stringify({format:'kuro-bank-operation',stage:label,pid:process.pid}));
    stage=label;
  }
  await mark(start);
  try{
    const result=await work(mark);
    await unlink(marker);
    return interrupted?{...result,interrupted:interrupted.stage}:result;
  }catch(e){
    // The marker describes hard exits. A handled failure reports its stage
    // immediately and retains any earlier interruption for the next retry.
    if(interrupted)await atomic(marker,JSON.stringify(interrupted));else await unlink(marker);
    throw Error(e.message+' · '+stage+' · '+dir,{cause:e});
  }
}

// The editor chooses an existing bank.json via a native picker. The CLI can
// also initialize an empty destination. Only names derived from SHA-256 enter
// the object directory, and publication is the last rename.
export async function writeMotionBank(file,runtime,{create=false}={}){
  return withBankLock(file,create,(file,dir)=>operation(dir,'准备 Bank 数据',async mark=>{
    const {objects,pointer}=await buildMotionBank(typeof runtime==='function'?await runtime():runtime);
    const previous=join(dir,'previous.json'),pool=join(dir,'objects');
    await mark('校验入口与依赖');
    const exists=await regular(file),backup=await regular(previous),hasPool=await regular(pool,true);
    if(!exists&&!create)throw Error('找不到 bank.json，请先解压首次导出的工程。');
    const original=exists?await readFile(file):null,current=parse(original);
    const prior=backup?parse(await readFile(previous)):null;
    if(current&&(current.format!==pointer.format||current.version!==pointer.version))throw Error('Bank 格式或版本不兼容，请重新导出到独立目录。');
    if((exists||backup)&&!validPointer(current)&&!validPointer(prior))throw Error('Bank 入口损坏或版本不兼容，请重新导出。');
    if([current,prior].some(entry=>entry?.asset&&entry.asset!==pointer.asset))throw Error(`Bank 属于另一个${pointer.version===2?'项目':'场景'}，请选择同一来源的 bank.json。`);
    if(backup&&!validPointer(prior))throw Error('目标目录的 previous.json 不是有效的 Bank 入口，已停止写入。');
    if(!hasPool)await mkdir(pool);
    const verified=new Set(),good=await complete(dir,current,verified);
    await mark('写入 objects');
    let written=0;
    for(const [hash,data] of objects){
      if(verified.has(hash)||await readObject(dir,hash))continue;
      await atomic(join(dir,objectName(hash)),data);
      if(!await readObject(dir,hash))throw Error(`Bank 写入校验失败 · ${hash}`);
      written++;
    }
    if(!exists||!good||current.revision!==pointer.revision){
      if(exists&&!(await readFile(file)).equals(original))throw Error('写入期间 Bank 已被其他窗口更新。');
      if(good){
        await mark('保留 previous.json');
        await atomic(previous,original);
      }
      await mark('发布 bank.json');
      await atomic(file,JSON.stringify(pointer));
    }
    return {path:file,revision:pointer.revision,written,reused:objects.size-written};
  }));
}

// A preview is read-only. Recompute the graph and object list under the same
// exclusive lock on confirmation so a stale preview can never authorize moves.
async function inventory(file,dir){
  const pool=join(dir,'objects'),previous=join(dir,'previous.json'),verified=new Set(),reasons=new Map();
  if(!await regular(file)||!await regular(pool,true))throw Error('缺少 bank.json 或 objects 目录。');
  const current=parse(await readFile(file)),backup=await regular(previous);
  const note=(hash,reason)=>{
    if(!reasons.has(hash))reasons.set(hash,new Set());
    reasons.get(hash).add(reason);
  };
  if(!await complete(dir,current,verified,note,'当前'))throw Error('bank.json 或其依赖损坏，已停止整理。');
  let prior=null;
  if(backup){
    prior=parse(await readFile(previous));
    if(prior?.asset!==current.asset||prior?.version!==current.version||!await complete(dir,prior,verified,note,'上一版')){
      throw Error('previous.json 或其依赖损坏或不匹配，已停止整理。');
    }
  }
  const objects=[];
  let totalBytes=0,unusedBytes=0,unusedCount=0;
  for(const name of (await readdir(pool)).sort()){
    if(!name.endsWith('.kmo')||!validHash(name.slice(0,-4)))continue;
    const hash=name.slice(0,-4),path=join(pool,name);
    if(!await regular(path))throw Error('对象已在检查期间移走 · '+name);
    const bytes=(await stat(path)).size,keep=Array.from(reasons.get(hash)||[]);
    if(!keep.length){
      if(!await readObject(dir,hash))throw Error('未引用对象校验失败，请手动核对 · '+name);
      unusedBytes+=bytes;unusedCount++;
    }
    totalBytes+=bytes;
    objects.push({hash,bytes,keep});
  }
  const digest=await bankHash(Buffer.from(JSON.stringify([file,current,prior,objects])));
  return {path:file,version:current.version,asset:current.asset,revision:current.revision,previous:prior?.revision??null,
    digest,objects,totalBytes,unusedCount,unusedBytes};
}

export const previewBank=file=>withBankLock(file,false,inventory);
const archiveDir='.kuro-bank-recovery';
export function archiveBank(file,digest){
  return withBankLock(file,false,async(file,dir)=>{
    const report=await inventory(file,dir);
    if(digest!==report.digest)throw Error('Bank 已改变，请重新预览。');
    if(!report.unusedCount)return {moved:0};
    const id=randomUUID(),root=join(dir,archiveDir),batch=join(root,id);
    const hashes=report.objects.filter(item=>!item.keep.length).map(item=>item.hash);
    return operation(dir,'整理对象 · '+id,async()=>{
      if(!await regular(root,true))await mkdir(root);
      await mkdir(batch);
      const manifest={format:'kuro-bank-archive',id,asset:report.asset,version:report.version,revision:report.revision,hashes};
      // Journal first: a partially moved batch can also be restored.
      await atomic(join(batch,'archive.json'),JSON.stringify(manifest));
      for(const hash of hashes)await rename(join(dir,objectName(hash)),join(batch,hash+'.kmo'));
      return {moved:hashes.length,bytes:report.unusedBytes,path:batch,id};
    });
  });
}

export function restoreBank(file,id){
  return withBankLock(file,false,async(file,dir)=>{
    if(typeof id!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.test(id))throw Error('恢复批次 ID 无效。');
    const root=join(dir,archiveDir),batch=join(root,id),manifest=join(batch,'archive.json');
    if(!await regular(root,true)||!await regular(batch,true)||!await regular(manifest))throw Error('未找到恢复记录。');
    const plan=parse(await readFile(manifest)),report=await inventory(file,dir);
    if(plan?.format!=='kuro-bank-archive'||plan.id!==id||plan.asset!==report.asset||plan.version!==report.version||
      !validHash(plan.revision)||!Array.isArray(plan.hashes)||!plan.hashes.every(validHash)||new Set(plan.hashes).size!==plan.hashes.length)throw Error('恢复记录无效或属于其他 Bank。');
    const pending=[];
    for(const hash of plan.hashes){
      const from=join(batch,hash+'.kmo'),to=join(dir,objectName(hash));
      if(await regular(to)){
        if(!await readObject(dir,hash))throw Error('恢复目标已损坏 · '+hash);
        continue;
      }
      if(!await regular(from)||await bankHash(await readFile(from))!==hash)throw Error('恢复对象缺失或校验失败 · '+hash);
      pending.push({from,to,hash});
    }
    // Preflight the entire batch first. A hard exit during a copy must not
    // leave a partial .kmo that prevents validation on the next attempt.
    return operation(dir,'恢复对象 · '+id,async()=>{
      for(const {from,to,hash} of pending){
        const bytes=await readFile(from);
        if(await bankHash(bytes)!==hash)throw Error('恢复对象已变化 · '+hash);
        await atomic(to,bytes,{missingOnly:true});
      }
      return {restored:pending.length,id};
    });
  });
}

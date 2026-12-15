import {lstat,stat,readFile,writeFile,rename,unlink,mkdir} from 'node:fs/promises';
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
async function atomic(path,data){
  const temp=join(dirname(path),'.kuro-'+randomUUID());
  try{
    await writeFile(temp,data,{flag:'wx',flush:true});await rename(temp,path);
  }catch(e){await unlink(temp).catch(()=>{});throw e;}
}
async function readObject(dir,hash){
  if(!validHash(hash))return null;
  const file=join(dir,objectName(hash));if(!await regular(file))return null;
  const data=await readFile(file);return await bankHash(data)===hash?data:null;
}
function parse(bytes){try{return JSON.parse(bytes);}catch{return null;}}
async function complete(dir,pointer,verified){
  if(!validPointer(pointer))return false;
  const m=parse(await readObject(dir,pointer.revision));
  if(!m||m.asset!==pointer.asset||m.format!==pointer.format||m.version!==pointer.version)return false;
  if(m.version===2){
    if(!Array.isArray(m.scenes)||!m.scenes.some(s=>s?.id===m.entry)||new Set(m.scenes.map(s=>s?.id)).size!==m.scenes.length)return false;
    for(const scene of m.scenes){
      if(!scene?.id||!await complete(dir,{format:m.format,version:1,asset:scene.source,revision:scene.revision},verified))return false;
    }
    verified.add(pointer.revision);return true;
  }
  if(![m.animations,m.subClips,m.textures].every(Array.isArray))return false;
  const refs=[m.layout,...[...m.animations,...m.subClips,...m.textures].map(ref=>ref?.hash)];
  verified.add(pointer.revision);
  for(const hash of new Set(refs)){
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

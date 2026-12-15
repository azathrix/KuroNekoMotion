import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {newAsset} from '../dist/asset-model.js';
import {exportRuntime} from '../dist/engine.js';
import {buildMotionBank,objectName} from '../dist/motion-bank.js';
import {writeMotionBank} from '../desktop/electron/folder-bank.mjs';

const cwd=fileURLToPath(new URL('../',import.meta.url));
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'kuro-operations-')),file=join(dir,'bank.json');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const scene=newAsset('generic','初稿',16,16,'',{rootKind:'group'}),runtime=exportRuntime(scene);
  await writeMotionBank(file,runtime,{create:true});
  return {dir,file,scene,runtime};
}
function cli(...args){
  return spawnSync(process.execPath,['scripts/build-bank.mjs',...args],{cwd,encoding:'utf8',timeout:15000});
}
async function hold(file,data){
  // Wait for the winner to own the directory before launching the real CLI.
  const child=spawn(process.execPath,['--input-type=module','-e',`
    import {writeMotionBank} from './desktop/electron/folder-bank.mjs';
    import {once} from 'node:events';
    await writeMotionBank(process.argv[1],async()=>{
      process.send('entered');
      const [runtime]=await once(process,'message');
      if(!runtime)process.exit(42);
      return runtime;
    });
  `,file],{cwd,stdio:['ignore','ignore','inherit','ipc']});
  const end=once(child,'exit');
  await Promise.race([once(child,'message'),end.then(()=>{throw Error('writer exited early');})]);
  return async()=>{child.send(data);return (await end)[0];};
}
test('a desktop writer and CLI contend for the physical Bank, and a hard exit releases ownership',async t=>{
  const {dir,file,scene,runtime}=await fixture(t),before=await readFile(file);
  const input=join(dir,'scene.json');
  await writeFile(input,JSON.stringify({...scene,name:'命令行'}));
  const release=await hold(file,{...runtime,name:'桌面'});
  try{
    const denied=cli(input,dir);
    assert.equal(denied.status,1);assert.match(denied.stderr,/正在更新/);
    assert.deepEqual(await readFile(file),before);
  }finally{assert.equal(await release(),0);}
  const winner=await readFile(file);
  assert.notDeepEqual(winner,before);
  assert.deepEqual(await readFile(join(dir,'previous.json')),before);
  const crash=await hold(file,null);
  assert.equal(await crash(),42);
  assert.deepEqual(await readFile(file),winner);
  const retry=cli(input,dir);
  assert.equal(retry.status,0,retry.stderr);
  assert.equal(JSON.parse(retry.stdout).interrupted,'准备 Bank 数据');
  assert.deepEqual(await readFile(join(dir,'previous.json')),winner);
  const desired=await buildMotionBank(exportRuntime({...scene,name:'命令行'}));
  assert.deepEqual(JSON.parse(await readFile(file)),desired.pointer);
  for(const [hash,bytes] of desired.objects)assert.deepEqual(await readFile(join(dir,objectName(hash))),Buffer.from(bytes));
});

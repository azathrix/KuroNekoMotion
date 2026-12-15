import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,writeFile,rename,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {newAsset} from '../dist/asset-model.js';
import {exportRuntime} from '../dist/engine.js';
import {buildMotionBank,objectName} from '../dist/motion-bank.js';
import {timelineFixture} from './helpers/timeline-fixture.mjs';
import {writeMotionBank,previewBank,archiveBank,restoreBank} from '../desktop/electron/folder-bank.mjs';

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

test('v1 preview keeps both revisions; stale and corrupted plans never move objects',async t=>{
  const {dir,file,runtime}=await fixture(t);
  const first=await buildMotionBank(runtime);
  const second=await writeMotionBank(file,{...runtime,name:'2'});
  const snapshot=await previewBank(file);
  assert.equal(snapshot.unusedCount,0);
  assert.ok(snapshot.objects.find(o=>o.hash===first.pointer.revision).keep.some(reason=>reason.includes('上一版')));
  const third=await writeMotionBank(file,{...runtime,name:'3'});
  await assert.rejects(archiveBank(file,snapshot.digest),/重新预览/);
  const plan=await previewBank(file);
  assert.equal(plan.unusedCount,2);
  const previous=join(dir,'previous.json');
  for(const target of [previous,file,join(dir,objectName(second.revision)),join(dir,objectName(third.revision))]){
    const data=await readFile(target);
    await writeFile(target,'broken');
    await assert.rejects(archiveBank(file,plan.digest),/损坏/);
    await writeFile(target,data);
    assert.deepEqual(await previewBank(file),plan);
  }
  const release=await hold(file,{...runtime,name:'3'});
  try{
    await assert.rejects(archiveBank(file,plan.digest),/正在更新/);
    await assert.rejects(previewBank(file),/正在更新/);
  }finally{assert.equal(await release(),0);}
  const result=await archiveBank(file,plan.digest);
  assert.equal(result.moved,2);assert.equal(result.bytes,plan.unusedBytes);
  assert.equal((await previewBank(file)).unusedCount,0);
  await assert.rejects(restoreBank(file,'../objects'),/ID 无效/);
  assert.equal((await restoreBank(file,result.id)).restored,2);
  assert.equal((await restoreBank(file,result.id)).restored,0);
  assert.deepEqual(await previewBank(file),plan);
});

test('a partial archive can be replayed and a damaged batch cannot introduce unverified objects',async t=>{
  const {dir,file,runtime}=await fixture(t);
  await writeMotionBank(file,{...runtime,name:'2'});
  await writeMotionBank(file,{...runtime,name:'3'});
  const plan=await previewBank(file),batch=await archiveBank(file,plan.digest);
  const [first,last]=plan.objects.filter(o=>!o.keep.length);
  const archived=join(batch.path,last.hash+'.kmo'),bytes=await readFile(archived);
  await writeFile(archived,'broken');
  await assert.rejects(restoreBank(file,batch.id),/校验失败/);
  assert.equal((await previewBank(file)).objects.length,plan.objects.length-2);
  await writeFile(archived,bytes);
  // Recreate the on-disk state of a writer interrupted between two moves.
  const stage='整理对象 · '+batch.id;
  await rename(join(batch.path,first.hash+'.kmo'),join(dir,objectName(first.hash)));
  await writeFile(join(dir,'.kuro-bank-operation.json'),JSON.stringify({format:'kuro-bank-operation',stage}));
  const result=await restoreBank(file,batch.id);
  assert.equal(result.interrupted,stage);
  assert.equal(result.restored,1);
  assert.deepEqual(await previewBank(file),plan);
});

test('CLI traces all v2 catalogue assets, preserves shared texture and action; archive and restore are reversible',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'kuro-v2-ops-')),file=join(dir,'bank.json');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const data=exportRuntime(timelineFixture()),initial=await buildMotionBank(data);
  const bank={format:'kuro-motion-collection',id:'cast',entry:'a',
    scenes:[{id:'a',runtime:data},{id:'b',runtime:{...data,id:'second'},dependencies:['a']}]};
  await writeMotionBank(file,bank,{create:true});
  await writeMotionBank(file,{...bank,entry:'b'});
  data.animations[0].tracks.T001[0].rotation=90;
  await writeMotionBank(file,bank);
  const preview=cli('--preview',dir);
  assert.equal(preview.status,0,preview.stderr);
  const report=JSON.parse(preview.stdout);
  assert.equal(report.version,2);assert.ok(report.unusedCount>0);
  const hashes=[initial.manifest.textures[0].hash,initial.manifest.animations[1].hash];
  for(const hash of hashes){
    const {keep}=report.objects.find(o=>o.hash===hash);
    for(const prefix of ['当前 / a','当前 / b','上一版 / a','上一版 / b'])assert.ok(keep.some(r=>r.startsWith(prefix)));
  }
  const moved=cli('--archive',dir,report.digest);
  assert.equal(moved.status,0,moved.stderr);
  const {id}=JSON.parse(moved.stdout);
  const after=await previewBank(file);
  assert.equal(after.unusedCount,0);
  assert.equal(after.totalBytes+report.unusedBytes,report.totalBytes);
  const replay=cli('--restore',dir,id);
  assert.equal(replay.status,0,replay.stderr);
  assert.deepEqual(await previewBank(file),report);
});

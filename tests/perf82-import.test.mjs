import test from 'node:test';
import assert from 'node:assert/strict';
import {importWorkspaceData} from '../dist/io.js';
import {importReader} from '../dist/import-reader.js';
import {newPreset} from '../dist/asset-model.js';

const fresh=()=>newPreset('generic','导入',256,256,null,{rootKind:'group'});
test('file-owned JSON normalises in place, public imports detach and both reject invalid data',async()=>{
  const input=fresh(),copy=structuredClone(input);
  const publicScene=await importWorkspaceData(input);
  assert.notEqual(publicScene.project,input);
  assert.deepEqual(input,copy);
  const reader=importReader([{size:1}]);
  assert.equal((await importWorkspaceData(input,reader)).project,input);
  input.animations[0].duration=-1;
  await assert.rejects(importWorkspaceData(input,reader),/校验失败/);
  await assert.rejects(importWorkspaceData(input),/校验失败/);
});
test('cancelling pending read, validation and last checkpoint stops the transaction',async()=>{
  const reader=importReader([{size:1}]);
  const pending=reader.read({text:async()=>'{}'});
  reader.dispose();
  await assert.rejects(pending,{name:'AbortError'});
  for(const at of [1,2,3]){
    let n=0;
    const r=importReader([{size:1}]),checkpoint=r.checkpoint.bind(r);
    r.checkpoint=()=>{if(++n===at)r.dispose();return checkpoint();};
    await assert.rejects(async()=>{
      await importWorkspaceData(fresh(),r);
      await r.checkpoint();r.finish();
    },{name:'AbortError'});
  }
});

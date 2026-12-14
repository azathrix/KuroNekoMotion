import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import {createLocalPoll} from '../dist/cel-poll.js';

const running={provider:'h3',status:'running',localId:'job-1'};
const done={...running,status:'done'};

function fixture(t,poll){
  t.mock.timers.enable({apis:['setTimeout']});
  const calls={poll:t.mock.fn(poll),finish:t.mock.fn(),fail:t.mock.fn(),waiting:t.mock.fn()};
  const watch=createLocalPoll(calls);
  t.after(()=>watch.stop());
  const tick=async ms=>{t.mock.timers.tick(ms);await setImmediate();};
  const args=name=>calls[name].mock.calls.map(c=>c.arguments);
  return {watch,tick,args};
}

test('only new running H3 tasks enter automatic polling',async t=>{
  const {watch,tick,args}=fixture(t,async()=>done);
  for(const provider of ['wan3','seedance','art'])assert.equal(watch.start({...running,provider}),false);
  for(const status of ['failed','done','unknown','submitting'])assert.equal(watch.start({...running,status}),false);
  assert.equal(watch.start({...running,localId:''}),false);
  await tick(60000);
  assert.deepEqual(args('poll'),[]);
  assert.deepEqual(args('waiting'),[]);
});

test('one query at a time, auto-preview once, then stop',async t=>{
  const first=Promise.withResolvers();
  let count=0;
  const {watch,tick,args}=fixture(t,()=>++count===1?first.promise:done);
  assert.equal(watch.start(running),true);
  await tick(4999);
  assert.deepEqual(args('poll'),[]);
  await tick(1);
  await tick(20000);
  assert.deepEqual(args('poll'),[['job-1']]);
  first.resolve(running);
  await tick(0);
  await tick(5000);
  await tick(3600000);
  assert.deepEqual(args('poll'),[['job-1'],['job-1']]);
  assert.deepEqual(args('finish'),[[done,true]]);
  assert.deepEqual(args('waiting'),[[true],[false]]);
  assert.deepEqual(args('fail'),[]);
});

test('editing or selecting fresh material during a read prevents replacement',async t=>{
  const read=Promise.withResolvers();
  const {watch,tick,args}=fixture(t,()=>read.promise);
  watch.start(running);
  await tick(5000);
  watch.edited();
  read.resolve(done);
  await tick(0);
  assert.deepEqual(args('finish'),[[done,false]]);
});

test('manual refresh takes over a pending read without duplicate host calls',async t=>{
  const read=Promise.withResolvers();
  const {watch,tick,args}=fixture(t,()=>read.promise);
  watch.start(running);
  await tick(5000);
  const manual=watch.manual(running.localId);
  read.resolve(done);
  assert.equal(await manual,done);
  await tick(3600000);
  assert.deepEqual(args('poll'),[['job-1']]);
  assert.deepEqual(args('finish'),[]);
  assert.deepEqual(args('fail'),[]);
});

test('closing or cancelling discards late results and clears both timers',async t=>{
  const read=Promise.withResolvers();
  const {watch,tick,args}=fixture(t,()=>read.promise);
  watch.start(running);
  watch.stop();
  await tick(5000);
  assert.deepEqual(args('poll'),[]);
  watch.start(running);
  await tick(5000);
  watch.stop();
  read.resolve(done);
  await tick(3600000);
  assert.deepEqual(args('poll'),[['job-1']]);
  assert.deepEqual(args('finish'),[]);
  assert.deepEqual(args('fail'),[]);
});

test('failed status, mismatched reply and host errors all stop polling',async t=>{
  const failed={...running,status:'failed',error:'生成失败'};
  const replies=[failed,{...done,localId:'other'}];
  const {watch,tick,args}=fixture(t,async()=>{
    if(replies.length)return replies.shift();
    throw Error('offline');
  });
  for(let i=0;i<3;i++){
    watch.start(running);
    await tick(5000);
    await tick(60000);
  }
  assert.equal(args('poll').length,3);
  assert.deepEqual(args('finish'),[[failed,true]]);
  assert.equal(args('fail').length,2);
  assert.match(args('fail')[1][0].message,/offline/);
});

test('timeout stops waiting without cancelling or resubmitting the job',async t=>{
  const read=Promise.withResolvers();
  const {watch,tick,args}=fixture(t,()=>read.promise);
  watch.start(running);
  await tick(5000);
  await tick(30*60*1000);
  read.resolve(done);
  await tick(0);
  assert.equal(args('fail').length,1);
  assert.match(args('fail')[0][0].message,/30/);
  assert.deepEqual(args('finish'),[]);
  assert.deepEqual(args('poll'),[['job-1']]);
  assert.equal(await watch.manual('job-1'),done);
});

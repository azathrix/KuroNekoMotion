import test from 'node:test';
import assert from 'node:assert/strict';
import {imagePool,idleCovers,recoveryDiff} from '../dist/project-performance.js';
test('bounded image pool coalesces pending reads, retries failures and retains recent entries',async()=>{
  const read=[],load=imagePool(src=>{read.push(src);if(src==='!')throw Error('bad');return {naturalWidth:1,naturalHeight:1};},10);
  const a=await Promise.all([load('a'),load('a')]);assert.equal(a[0],a[1]);
  await load('b');await load('a');await load('c');await load('b');await assert.rejects(load('!'));await assert.rejects(load('!'));
  assert.deepEqual(read,['a','b','c','b','!','!']);
});
test('cover cache skips detached slots and invalidates on revision and frame',async()=>{
  let n=0;const render=idleCovers(()=>++n),item={scene:{},cover:{time:0},revision:1},slot={isConnected:true};
  await render(item,{});await render(item,slot);await render(item,slot);assert.equal(n,1);
  item.cover.time=1;await render(item,slot);item.revision++;await render(item,slot);assert.equal(n,3);
});
test('recovery comparison reports changed action with equal key counts and removed texture',()=>{
  const old={animations:[{id:'a',tracks:{x:[{time:0,x:1}]}}],textures:{a:{src:'before'}}},next=structuredClone(old);
  next.animations[0].tracks.x[0].x=3;delete next.textures.a;
  assert.deepEqual(recoveryDiff(old,next).map(x=>x.state),['修改','移除']);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {dragEffectWindow,effectWindowSlots} from '../dist/timeline.js';

const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8,`${actual} ~= ${expected}`);

test('effect window moves snap at the start and preserve authored duration and cutoff offset',()=>{
  const original={start:.31,end:.63,cutoff:.95};
  const moved=dragEffectWindow(original,2,'move',.27,24);
  near(moved.start,14/24);
  near(moved.end-moved.start,.32);
  near(moved.cutoff-moved.end,.32);
  assert.deepEqual(original,{start:.31,end:.63,cutoff:.95});

  const left=dragEffectWindow(original,2,'move',-2,24);
  assert.equal(left.start,0);
  near(left.cutoff,.64);
  const right=dragEffectWindow(original,2,'move',2,24);
  near(right.start,1.36);
  assert.equal(right.cutoff,2);
});

test('effect window edges clamp against each other and preserve a missing cutoff',()=>{
  const original={start:.31,end:.63,cutoff:.95};
  assert.deepEqual(dragEffectWindow(original,2,'start',1,24),{...original,start:.63});
  assert.deepEqual(dragEffectWindow(original,2,'end',1,24),{...original,end:.95});
  assert.deepEqual(dragEffectWindow(original,2,'end',-1,24),{...original,end:.31});
  assert.deepEqual(dragEffectWindow(original,2,'cutoff',-1,24),{...original,cutoff:.63});
  assert.deepEqual(dragEffectWindow(original,2,'cutoff',2,24),{...original,cutoff:2});
  assert.deepEqual(dragEffectWindow(original,2,'move',0,24),original);
  assert.deepEqual(dragEffectWindow({start:.25,end:.25},2,'move',.25,24),{start:.5,end:.5});
  assert.deepEqual(dragEffectWindow({start:.25,end:.25},2,'end',.25,24),{start:.25,end:.5});
});

test('overlapping effect intervals, single-time bursts and cutoff grips retain separate hit areas',()=>{
  const windows=[{start:.1,end:.25,cutoff:.55},{start:.26,end:.4},{start:.26,end:.26},{start:.44,end:.44},{start:.6,end:.65}];
  assert.deepEqual(effectWindowSlots(windows,.04),{slots:[0,1,2,1,0],count:3});
  assert.deepEqual(effectWindowSlots([],0),{slots:[],count:0});
});

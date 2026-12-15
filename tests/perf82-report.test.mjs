import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildReport} from '../scripts/perf82-report.mjs';

const environment={platform:'win32',release:'test',arch:'x64',cpu:'test',cores:8,memBytes:1024,electron:'45',chrome:'149',offscreen:true};
const row=(ms,gap=17,pose=ms/2)=>({ms,gap,peakHeap:100,processKB:[120,80],stages:[['kuro.pose',pose],['kuro.pose',pose]]});
const entries=(a,b)=>[{width:1024,height:680,environment,open:a,back:b}];
const compare=({baseline,control,candidate,required})=>buildReport({
  sources:{timeline:{baseline,control,candidate}},sizes:['1024x680'],minRuns:2,required
});

test('performance report flags intentionally slower gestures and identifies their expensive stage',()=>{
  const report=compare({
    baseline:entries([row(100),row(102)],[row(40),row(42)]),
    control:entries([row(100),row(104)],[row(42),row(44)]),
    candidate:entries([row(146,51),row(158,51)],[row(28),row(31)])
  });
  const {open,back}=report.datasets.timeline['1024x680'].operations;
  assert.equal(open.ms.status,'regressed');
  assert.equal(open.gap.status,'regressed');
  assert.equal(open['kuro.pose'].status,'regressed');
  assert.equal(open.ms.delta,51);
  assert.deepEqual(open.processKB.baseline.samples,[200,200]);
  assert.deepEqual(open['kuro.pose'].baseline.samples,[100,102]);
  assert.equal(back.ms.status,'improved');
  assert.equal(report.regressions,3);
});

test('small differences stay within measured variation and missing timings remain unmeasured',()=>{
  const report=compare({
    baseline:entries([row(100),row(102)]),
    control:entries([row(106),row(108)]),
    candidate:entries([row(104),row(108)]),
    required:{timeline:['restore'],effects:['rewind']}
  });
  const {open,restore}=report.datasets.timeline['1024x680'].operations;
  assert.equal(open.ms.status,'within-variation');
  assert.equal(open.ms.tolerance,6);
  assert.equal(restore.ms.status,'unmeasured');
  assert.equal(report.datasets.effects['1024x680'].operations.rewind.gap.status,'unmeasured');
  assert.equal(report.datasets.wardrobe['1024x680'].status,'unmeasured');
});

test('wardrobe single-run files pool per window and changed renderer versions prevent comparison',()=>{
  const report=buildReport({minRuns:2,sizes:['1024x680','1440x900'],sources:{wardrobe:{
    baseline:[100,102].map(ms=>({width:1024,height:680,environment,open:row(ms)})),
    control:[104,106].map(ms=>({width:1024,height:680,environment,open:row(ms)})),
    candidate:[200,210].map(ms=>({width:1024,height:680,environment:{...environment,electron:'46'},open:row(ms)}))
  }}});
  const wardrobe=report.datasets.wardrobe;
  assert.equal(wardrobe['1024x680'].operations.open.ms.status,'environment-differs');
  assert.deepEqual(wardrobe['1024x680'].environmentDifferences,[{field:'electron',values:['45','46']}]);
  assert.equal(wardrobe['1440x900'].status,'unmeasured');
  assert.equal(report.regressions,0);
});

test('a zero-duration decode marker counts work, distinct from timing data',()=>{
  const sample=row(50);sample.stages.push(['kuro.imageDecode',0],['kuro.imageDecode',0]);
  const rows=entries([sample,sample]);
  const report=compare({baseline:rows,control:rows,candidate:rows});
  assert.equal(report.datasets.timeline['1024x680'].operations.open.decodedImages.candidate.median,2);
});

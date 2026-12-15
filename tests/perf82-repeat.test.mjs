import test from 'node:test';
import assert from 'node:assert/strict';
import {compareTimeline} from '../scripts/perf82-repeat.mjs';
const run=ms=>({width:1024,height:680,environment:{electron:'test',offscreen:true},
  ...Object.fromEntries('import importSelect importEdit importUndo save back restore restoreSelect restoreEdit restoreUndo'.split(' ').map(key=>[key,[{ms,gap:ms/2}]]))});
test('matched timeline runs preserve slowest frame and show both positive and negative changes',()=>{
  const a=run(100),b=run(60),c=run(40);
  assert.deepEqual(compareTimeline([a,b],[b,c]).operations.importEdit,
    {before:{runs:2,ms:80,gap:50},after:{runs:2,ms:50,gap:30},deltaMS:-30});
  assert.equal(compareTimeline([c],[b]).operations.restoreEdit.deltaMS,20);
  assert.throws(()=>compareTimeline([b],[{...c,width:1440}]));
  assert.throws(()=>compareTimeline([b],[{...c,save:[]}]));
  assert.throws(()=>compareTimeline([b,c],[a]));
});

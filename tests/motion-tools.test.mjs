import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addNode} from '../dist/asset-model.js';
import {alignedTime,sampleTimes,comparisonFrame} from '../dist/motion-compare.js';

function fixture(){
  const doc=newAsset('generic','动作',256,256,null,{rootKind:'group'});
  addNode(doc,'bone','root','肩','arm',10,10);
  const clip=doc.animations[0];
  clip.loop=false;clip.duration=1;
  clip.tracks.arm=Array.from({length:31},(_,i)=>({time:i/30,x:i,y:0,rotation:i,easing:'linear'}));
  clip.events=[{name:'pose',time:.5}];return doc;
}
test('second, normalized and event alignment sample without altering either clip',()=>{
  const doc=fixture(),a=doc.animations[0],b={duration:2},before=structuredClone(doc);
  assert.equal(alignedTime(a,b,.5,'progress'),1);
  assert.equal(alignedTime(a,b,.5,'seconds'),.5);
  assert.equal(alignedTime(a,b,.5,'event',.5,18/24),.75);
  assert.equal(comparisonFrame(doc,a,.5,'arm').joint.x,25);
  assert.ok(sampleTimes(a).includes(.5-1e-6));
  assert.deepEqual(doc,before);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {boxKeys,keySlice,rangeKeys} from '../dist/timeline-tracks.js';

test('dense detail lanes render a slice with authored indices while range and box selection use all keys',()=>{
  const keys=Array.from({length:4001},(_,i)=>({time:i/1000,value:i}));
  const lanes=['property','fx','material','deform'].map(kind=>({boneId:'only-node',kind,target:kind,keys}));
  const view={start:1.023,end:1.028};
  assert.deepEqual(keySlice(keys,view).map(([k,i])=>[k.value,i]),[[1023,1023],[1024,1024],[1025,1025],[1026,1026],[1027,1027]]);
  const selected=[];
  boxKeys(lanes.map((lane,i)=>({lane,y:i*20,height:20})),{left:1023,right:1027,top:0,bottom:80,width:4000,duration:4},
    (lane,time)=>selected.push([lane.kind,time]));
  assert.deepEqual(selected,lanes.flatMap(lane=>keys.slice(1023,1028).map(key=>[lane.kind,key.time])));
  assert.equal(rangeKeys(lanes).length,16004);
});

test('zoomed image lanes keep an exposure started earlier and end keys keep their original indices',()=>{
  const keys=[{time:0},{time:2},{time:3.9},{time:4}];
  assert.deepEqual(keySlice(keys,{start:2.9,end:3.1},true),[[keys[1],1]]);
  assert.deepEqual(keySlice(keys,{start:3.9,end:4.1},true),[[keys[1],1],[keys[2],2],[keys[3],3]]);
  assert.deepEqual(keySlice(keys,{start:3.9,end:4.1}),[[keys[2],2],[keys[3],3]]);
});

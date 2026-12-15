import test from 'node:test';
import assert from 'node:assert/strict';
import {createCurveCache,curveSignature} from '../dist/timeline-curves.js';
import {replaceKeysAroundButton} from '../dist/timeline.js';
import {propertyPoints} from '../dist/curve-comparison.js';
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

test('a key moving across a zoomed viewport draws only the current and translated time slices',()=>{
  const keys=Array.from({length:20},(_,time)=>({time}));
  const indices=(shift,exposure)=>keySlice(keys,{start:8,end:11,shift},exposure).map(([,i])=>i);
  assert.deepEqual(indices(7,false),[1,2,3,8,9,10]);
  assert.deepEqual(indices(-7,false),[8,9,10,15,16,17]);
  assert.deepEqual(indices(1,false),[7,8,9,10]);
  assert.deepEqual(indices(7,true),[0,1,2,3,7,8,9,10]);
});

test('an edit to the active rotation preserves a locked X curve but refreshes dependent poses',()=>{
  const cache=createCurveCache();
  const a={duration:1,loop:true,tracks:{root:[{time:0,x:0,rotation:30,easing:'step'},
    {time:.4,x:12,rotation:10,easing:'bezier',curve:[.25,.1,.25,1]},{time:1,x:2,rotation:0}]}};
  const sample=(clip,field,dependent=false)=>cache.get(field,dependent,
    ()=>curveSignature(clip,clip.tracks.root,field,'transform'),
    ()=>clip.tracks.root.map(key=>({time:key.time,value:key[field]})));
  const doc={};cache.begin(doc,a,0);
  const locked=sample(a,'x'),active=sample(a,'rotation'),ik=sample(a,'y',true);
  const edit=structuredClone(a);
  edit.tracks.root[1].rotation=44;
  cache.begin({},edit,1);
  assert.equal(sample(edit,'x'),locked);
  assert.notEqual(sample(edit,'rotation'),active);
  assert.notEqual(sample(edit,'y',true),ik);
  edit.tracks.root[1].curve[1]=.6;
  cache.begin({},edit,2);
  assert.notEqual(sample(edit,'x'),locked,'same values with a new easing curve invalidate the samples');
  cache.clear();cache.begin(doc,a,0);
  assert.notEqual(sample(a,'x'),locked);
});

test('scalar comparison plots hold boundaries and the authored end of the outgoing cycle',()=>{
  const field='emitter.rate',node={id:'dust',kind:'emitter'};
  const keys=[{time:0,value:1,easing:'step'},{time:.25,value:5,easing:'bezier',curve:[.25,.1,.25,1]},
    {time:1,value:3}];
  const clip={duration:1,loop:true,propertyTracks:{dust:{[field]:keys}}};
  const points=propertyPoints(clip,{node,field,keys});
  assert.deepEqual(points.filter(p=>p.time===.25).map(p=>p.value),[1,5]);
  assert.deepEqual(points.filter(p=>p.time===1).map(p=>p.value),[3]);
  assert.ok(points.find(p=>p.time===.5).value<4);
});

test('windowed rows update around the focused or dragged key without replacing it',()=>{
  const children=[];
  const dom={childNodes:children,ownerDocument:{createDocumentFragment(){
    return {children:[],appendChild(node){this.children.push(node);}};
  }}};
  const key=(name,index)=>({dataset:index===undefined?{}:{[name]:String(index)},
    remove(){children.splice(children.indexOf(this),1);},
    before(fragment){children.splice(children.indexOf(this),0,...fragment.children);},
    after(fragment){children.splice(children.indexOf(this)+1,0,...fragment.children);}
  });
  for(const name of ['ki','point','imageKey']){
    const retained=key(name,10),older=key(name,9),prefix=key(name),next=key(name,100);
    children.splice(0,children.length,older,retained);
    replaceKeysAroundButton(dom,[prefix,next],retained);
    assert.equal(children.length,3);
    assert.equal(children[0],prefix);
    assert.equal(children[1],retained);
    assert.equal(children[2],next);

    const matching=key(name,10),earlier=key(name,1);
    replaceKeysAroundButton(dom,[earlier,matching],retained);
    assert.equal(children.length,2);
    assert.equal(children[0],earlier);
    assert.equal(children[1],retained);
  }
});

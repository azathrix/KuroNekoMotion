import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSkin,gradientSkin,resizeSkin,remapSkin,reprojectSkin,paintSkin} from '../dist/skin-weights.js';

const layer={bone:'tip',x:-10,y:17,width:200,height:100};
const dab={u:.5,v:.5,width:200,height:100,radius:20,strength:1,bone:'root',fallback:'tip'};
const at=(s,i,key='root')=>s.weights[i].find(x=>x.bone===key)?.weight??0;
function check(s){
  assert.equal(s.weights.length,(s.rows+1)*(s.cols+1));
  for(const v of s.weights){
    assert.ok(v.length>=1&&v.length<=4);
    assert.equal(v.length,new Set(v.map(w=>w.bone)).size);
    assert.ok(v.every(w=>typeof w.bone==='string'&&!!w.bone&&Number.isFinite(w.weight)&&w.weight>0&&w.weight<=1));
    assert.ok(Math.abs(v.reduce((n,w)=>n+w.weight,0)-1)<1e-10);
  }
}

test('skin grid dimensions, IDs and stroke parameters are bounded',()=>{
  const skin=makeSkin(layer,16,2);
  check(skin);
  assert.ok(skin.weights.every(v=>v.length===1&&v[0].bone==='tip'));
  assert.notEqual(skin.weights[0][0],skin.weights[1][0]);
  for(const bad of [NaN,0,1,17,2.5])assert.throws(()=>makeSkin(layer,bad,3));
  assert.throws(()=>makeSkin({},3,4));
  assert.throws(()=>gradientSkin(layer,3,4,'root','down',.9,.3));
  assert.throws(()=>gradientSkin(layer,3,4,'root','invalid'));
  for(const bad of [{mode:'invalid'},{radius:-1},{strength:1.5},{width:0},{v:NaN}])
    assert.throws(()=>paintSkin(skin,{...dab,...bad}));
});

test('smoothstep anchors, four directions and clipped transition bands',()=>{
  for(const [axis,index] of [['down',5],['right',1],['left',3],['up',15]]){
    const s=gradientSkin(layer,4,4,'root',axis);
    check(s);assert.equal(at(s,index),.84375);assert.equal(at(s,12),.5);
    const clipped=gradientSkin(layer,4,4,'root',axis,.25,.75);
    assert.equal(at(clipped,index),1);assert.equal(at(clipped,24-index),0);
  }
  assert.deepEqual(gradientSkin(layer,4,4,'tip'),makeSkin(layer,4,4));
});

test('resampling follows triangle diagonal and preserves old vertices on subdivision',()=>{
  const s=paintSkin(makeSkin(layer,2,2),dab);
  const result=resizeSkin(s,4,4);
  check(result);
  assert.equal(at(result,6),.5);assert.equal(at(result,8),0);
  assert.equal(at(result,12),1);assert.equal(at(result,18),.5);
  assert.deepEqual(resizeSkin(result,2,2),s);
  assert.notEqual(result.weights[12][0],s.weights[4][0]);
});

test('weight transfer uses both rotations, crop and padding in world units',()=>{
  const s=gradientSkin(layer,4,4,'root','down');
  const rotated={...layer,rotation:90};
  assert.deepEqual(reprojectSkin(s,rotated,rotated),s);
  // Source top is now world right. New layer covers the rotated right half.
  const target={x:90,y:-33,width:50,height:200};
  const crop=reprojectSkin(s,rotated,target);
  check(crop);assert.equal(at(crop,0),.5);assert.equal(at(crop,4),1);assert.equal(at(crop,20),.5);
  const padded=reprojectSkin(s,layer,{...layer,height:200,y:-33});
  assert.equal(at(padded,5),1);assert.equal(at(padded,12),.5);assert.equal(at(padded,24),0);
  const turned=reprojectSkin(s,layer,{...layer,rotation:180});
  assert.equal(at(turned,0),0);assert.equal(at(turned,20),1);
  assert.throws(()=>reprojectSkin(s,{...layer,width:0},target));
});

test('brush size is circular in layer units and never mutates a prior snapshot',()=>{
  const s=makeSkin(layer,4,4),before=structuredClone(s);
  const next=paintSkin(s,{...dab,radius:50,strength:.5});
  check(next);assert.deepEqual(s,before);
  assert.equal(at(next,12),.5);assert.equal(at(next,7),.25);assert.equal(at(next,11),0);
  assert.notEqual(next.weights[0][0],s.weights[0][0]);
  assert.deepEqual(paintSkin(next,{...dab,strength:0}),next);
});

test('erase redistributes influence and uses the fallback only for sole weights',()=>{
  const pure=paintSkin(makeSkin(layer,2,2),dab);
  const half=paintSkin(pure,{...dab,mode:'erase',strength:.5});
  assert.equal(at(half,4),.5);assert.equal(at(half,4,'tip'),.5);
  const mixed=paintSkin(half,{...dab,bone:'third',strength:.5});
  const erased=paintSkin(mixed,{...dab,mode:'erase',bone:'third'});
  assert.equal(at(erased,4),.5);assert.equal(at(erased,4,'third'),0);
  assert.deepEqual(paintSkin(pure,{...dab,mode:'erase',fallback:'root'}),pure);
  check(erased);
});

test('smooth reads the prior snapshot and averages only existing axis neighbors',()=>{
  const s=paintSkin(makeSkin(layer,2,2),dab);
  const next=paintSkin(s,{...dab,mode:'smooth',radius:100});
  assert.equal(at(next,4),.2);assert.equal(at(next,1),.125);assert.equal(at(next,7),.125);
  check(next);
});

test('adding a fifth influence respects low brush strength, remapping merges duplicates',()=>{
  let s=makeSkin(layer,2,2);
  for(const bone of ['a','b','c','root'])s=paintSkin(s,{...dab,bone,strength:bone==='root'?.01:.25});
  assert.equal(s.weights[4].length,4);
  assert.ok(Math.abs(at(s,4)-.01)<1e-10);
  const before=at(s,4,'c')+at(s,4,'root'),after=remapSkin(s,'root','c');
  assert.equal(after.weights[4].length,3);
  assert.ok(Math.abs(at(after,4,'c')-before)<1e-10);
  check(after);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getLayerVertices,getLayerTriangles,validateProject,samplePose,applyEdit} from '../dist/engine.js';
import {layerUV,initialSkin,softParts,scanFolds,setInfluence} from '../dist/skin-tools.js';
import {makeSkin} from '../dist/skin-weights.js';
const p=JSON.parse(readFileSync(new URL('../dist/assets/layered/project.json',import.meta.url)));
test('demo skin suggestions are deterministic and limited to four soft attachments',()=>{
  const ls=softParts(p);
  assert.deepEqual(ls.map(l=>l.id),['hair_back','veil','skirt_l','skirt_r']);
  for(const l of ls)assert.deepEqual(initialSkin(p,l),l.skin);
  assert.equal(softParts({...p,layers:ls.map(l=>({...l,locked:true}))}).length,0);
  assert.deepEqual(validateProject(p),[]);
});
test('UV picking inverts every active cloth triangle in an actual pose and rigid rotations',()=>{
  const pose=samplePose(p,'hit',.18);
  for(const l of p.layers){
    const pts=getLayerVertices(p,pose,l);
    if(!l.skin){
      const ctr=pts.reduce((a,b)=>({x:a.x+b.x/4,y:a.y+b.y/4}),{x:0,y:0});
      const uv=layerUV(p,pose,l,ctr);assert.ok(Math.abs(uv.u-.5)+Math.abs(uv.v-.5)<1e-7);
      continue;
    }
    for(const ids of getLayerTriangles(l.skin)){
      const mix=f=>ids.reduce((n,i)=>n+f(i)/3,0);
      const uv=layerUV(p,pose,l,{x:mix(i=>pts[i].x),y:mix(i=>pts[i].y)});
      const {cols,rows}=l.skin;
      assert.ok(Math.abs(uv.u-mix(i=>i%(cols+1)/cols))<1e-8);
      assert.ok(Math.abs(uv.v-mix(i=>Math.floor(i/(cols+1))/rows))<1e-8);
    }
    assert.equal(layerUV(p,pose,l,{x:-2000,y:1800}),null);
  }
});
test('exact vertex edit respects a four-influence budget, ratios and endpoints',()=>{
  const s=makeSkin({bone:'a'},2,2);
  s.weights[0]=['a','b','c','d'].map((bone,i)=>({bone,weight:(4-i)/10}));
  const t=setInfluence(s,0,'e',.345,'a');
  assert.equal(t.weights[0][0].weight,.345);assert.equal(t.weights[0].length,4);
  assert.ok(Math.abs(t.weights[0].reduce((sum,w)=>sum+w.weight,0)-1)<1e-8);
  assert.equal(t.weights[0][1].weight/t.weights[0][3].weight,2);
  assert.deepEqual(setInfluence(s,1,'a',0,'b').weights[1],[{bone:'b',weight:1}]);
  assert.deepEqual(setInfluence(s,0,'z',1,'a').weights[0],[{bone:'z',weight:1}]);
  assert.throws(()=>setInfluence(s,1,'a',1.1,'b'));
});
test('sampling groups repeated folds, returns worst time and skips locked layers',async()=>{
  const l={...p.layers.find(l=>l.id==='hair_back'),rotation:0};
  l.skin=makeSkin(l,2,2);l.skin.weights[0]=[{bone:'head',weight:1}];
  const anim={duration:1,id:'test',loop:false,tracks:{hair_l:[{time:0,x:0},{time:.5,x:-1000},{time:1,x:0}]}};
  const project={...p,layers:[l,{...l,id:'ignore',locked:true}],animations:[anim]};
  const r=await scanFolds(project);
  assert.equal(r.samples,61);assert.equal(r.layerCount,1);assert.equal(r.regions.length,1);
  assert.ok(r.regions[0].count>0&&r.regions[0].start>0&&r.regions[0].end<1);
  assert.equal(await scanFolds(project,{signal:AbortSignal.abort()}),null);
  await assert.rejects(scanFolds(project,{rate:0}));
});
test('stock demo passes a 60 Hz mesh sweep and rebinds do not destroy weights',async()=>{
  const result=await scanFolds(p);assert.equal(result.foldFrames,0);assert.equal(result.layerCount,4);
  const next=applyEdit(p,{type:'update_layer',layerId:'veil',patch:{bone:'hair_l'}});
  const veil=next.layers.find(l=>l.id==='veil');
  assert.equal(veil.skin.weights.at(-1)[0].bone,'hair_l');assert.equal(veil.skin.weights[0][0].bone,'head');
  assert.deepEqual(next.animations,p.animations);
});

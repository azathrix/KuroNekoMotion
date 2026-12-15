import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addImageNode,addNode} from '../dist/asset-model.js';
import {editableSurface,paintInfluence,writeDeform} from '../dist/mesh-editor.js';
import {getLayerVertices,validateProject} from '../dist/engine.js';
import {sampleEditorPose} from '../dist/node-transform.js';
import {auditMeshes} from '../dist/mesh-audit.js';
import {splitAnimated} from '../dist/mesh-subdivide.js';

function fixture(){
  const doc=newAsset('generic','袖口',300,300,null,{rootKind:'group'});
  addNode(doc,'bone','root','手臂','arm',100,70);
  addImageNode(doc,'root',{name:'布',width:120,height:80,src:'cloth.png'},100,70,1);
  const layer=doc.layers[0],clip=doc.animations[0];
  layer.surface=editableSurface(doc,layer.id);
  const w=layer.surface.weights;
  paintInfluence(w[0],'arm',.25);
  paintInfluence(w[1],'arm',.7);
  w[1].reverse();w[1][0].x+=5;
  paintInfluence(w[2],'arm',0);
  const n=2*w.flat().length;
  clip.tracks.arm=[{time:0,rotation:5},{time:1,rotation:30}];
  clip.tracks[layer.bone]=[{time:0,rotation:2},{time:1,rotation:9}];
  const plain={...structuredClone(clip),id:'plain',name:'无变形'};
  writeDeform(clip,layer.id,0,Array.from({length:n},(_,i)=>i/2));
  writeDeform(clip,layer.id,.41,Array.from({length:n},(_,i)=>4-i/2),true);
  const second={...structuredClone(clip),id:'mirror',name:'镜像'};
  second.meshMotion.basis.root=[{time:0,values:[0,-1]}];
  second.meshMotion.deform[layer.id][0].values.reverse();
  doc.animations.push(second,plain);
  return {doc,layer,clip};
}

test('animated split migrates each bone pair through reversed rows, changing offsets, held keys, slot rotations and mirroring',async()=>{
  const {doc,layer}=fixture(),original=structuredClone(doc);
  const draft=await splitAnimated(doc,layer,{x:.7,y:.4});
  assert.deepEqual(doc,original);
  assert.equal(draft.index,4);
  assert.ok(draft.maxError<1e-10);
  assert.equal(draft.tracks.size,2);
  const second=await splitAnimated(doc,layer,{x:.2,y:.6},draft);
  assert.equal(second.index,5);
  assert.equal(draft.surface.uv.length,5);
  assert.deepEqual(doc,original);
  layer.surface=second.surface;
  for(const clip of doc.animations){
    const old=original.animations.find(a=>a.id===clip.id);
    if(second.tracks.has(clip.id)){
      const keys=second.tracks.get(clip.id);
      for(const [i,k] of keys.entries()){
        const prior=old.meshMotion.deform[layer.id][i];
        assert.deepEqual({...k,values:k.values.slice(0,prior.values.length)},prior);
      }
      clip.meshMotion.deform[layer.id]=keys;
    }else assert.deepEqual(clip,old);
    for(const t of [0,.1998,.3999,.41,.75,1]){
      const a=getLayerVertices(original,sampleEditorPose(original,old,t),layer.id);
      const b=getLayerVertices(doc,sampleEditorPose(doc,clip,t),layer);
      assert.deepEqual(b.slice(0,4),a);
      for(const axis of ['x','y'])assert.ok(Math.abs(b[4][axis]-(.3*a[0][axis]+.3*a[1][axis]+.4*a[2][axis]))<1e-9);
    }
  }
  assert.deepEqual(validateProject(doc),[]);
  assert.deepEqual((await auditMeshes(doc)).hits,[]);
});

test('invalid topology, influence identity, deform width or excessive deviation never modifies the original',async()=>{
  const {doc,layer,clip}=fixture(),q={x:.7,y:.4};
  const altered=structuredClone(layer.surface);
  altered.weights[0].reverse();
  const original=structuredClone(doc);
  await assert.rejects(splitAnimated(doc,layer,q,{surface:altered}),/影响骨顺序/);
  await assert.rejects(splitAnimated(doc,layer,{x:.5,y:.5}),/三角形内部/);
  await assert.rejects(splitAnimated(doc,layer,q,{limit:0}),/偏差超限/);
  assert.deepEqual(doc,original);
  clip.meshMotion.deform[layer.id][0].values.pop();
  const corrupt=structuredClone(doc);
  await assert.rejects(splitAnimated(doc,layer,q),/变形键长度/);
  assert.deepEqual(doc,corrupt);
});

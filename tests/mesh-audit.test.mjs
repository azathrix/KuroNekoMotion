import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addImageNode} from '../dist/asset-model.js';
import {editableSurface,meshMotion,writeDeform} from '../dist/mesh-editor.js';
import {auditMeshes} from '../dist/mesh-audit.js';

function fixture(){
  const doc=newAsset('generic','袖口',300,300,null,{rootKind:'group'});
  addImageNode(doc,'root',{name:'布',width:120,height:80,src:'cloth.png'},100,70,1);
  const layer=doc.layers[0],clip=doc.animations[0];
  layer.surface=editableSurface(doc,layer.id);
  const second={...structuredClone(clip),id:'second',name:'镜像'};
  doc.animations.push(second);
  meshMotion(second).basis.root=[{time:0,values:[0,-1]}];
  return {doc,layer,clip,second};
}

test('cross-clip audit distinguishes reflection from a brief local fold and jumps to the changed vertex',async()=>{
  const {doc,layer,clip,second}=fixture();
  const mirror=await auditMeshes(doc);
  assert.ok(mirror.mirrored>0);
  assert.deepEqual(mirror.hits,[]);
  writeDeform(clip,layer.id,.5,[0,0,0,0,0,-80,0,0],true);
  writeDeform(second,layer.id,.2441,[0,0,0,0,0,-100,0,0],true);
  writeDeform(second,layer.id,.2442,Array(8).fill(0),true);
  const original=structuredClone(doc),report=await auditMeshes(doc);
  assert.deepEqual(doc,original);
  assert.deepEqual(report.hits.map(h=>[h.kind,h.clipId,h.time,h.layerId,h.triangle,h.vertex]),[
    ['degenerate',clip.id,.5,layer.id,0,2],['fold',second.id,.2441,layer.id,0,2]
  ]);
  writeDeform(second,layer.id,.2441,null);
  assert.deepEqual((await auditMeshes(doc,{clipId:'second'})).hits,[]);
  assert.equal((await auditMeshes(doc)).hits.length,1);
});

test('audit identifies corrupt influences without dereferencing a missing bone, tolerates quantization and honors attachment order',async()=>{
  const {doc,layer,clip}=fixture(),rows=layer.surface.weights;
  rows[0][0].weight=.99998;
  rows[1][0].weight=.96;
  rows[2][0].bone='missing';
  rows[3][0].weight=-1;
  meshMotion(clip).order=[{time:0,ids:[]},{time:.37,ids:[layer.id]}];
  const {hits}=await auditMeshes(doc,{clipId:clip.id});
  assert.deepEqual(hits.map(h=>[h.kind,h.vertex,h.time]),[['weight',1,.37],['weight',2,.37],['weight',3,.37]]);
  layer.visible=false;
  assert.deepEqual((await auditMeshes(doc)).hits,[]);
});

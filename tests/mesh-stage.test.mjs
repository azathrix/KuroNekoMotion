import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addImageNode,addNode} from '../dist/asset-model.js';
import {getLayerVertices,samplePose,validateProject} from '../dist/engine.js';
import {editableSurface,paintInfluence,writeDeform} from '../dist/mesh-editor.js';
import {stageStroke} from '../dist/mesh-stage.js';

function scene(){
  const doc=newAsset('generic','袖口',300,300,null,{rootKind:'group'});
  addNode(doc,'bone','root','手臂','arm',100,70);
  addImageNode(doc,'root',{name:'布',width:120,height:80,src:'cloth.png'},100,70,1);
  const layer=doc.layers[0],clip=doc.animations[0];
  layer.surface=editableSurface(doc,layer.id);
  for(const row of layer.surface.weights)paintInfluence(row,'arm',.25);
  clip.tracks.arm=[{time:0,rotation:10},{time:1,rotation:70}];
  writeDeform(clip,layer.id,.5,Array(16).fill(1),true);
  return {doc,layer,clip,positions:getLayerVertices(doc,samplePose(doc,clip,.5),layer)};
}

test('stage weight brush follows a posed vertex, preserves animation and can abandon its draft',()=>{
  const {doc,layer,clip,positions}=scene(),before=structuredClone(doc);
  const stroke=stageStroke(doc,layer,clip,.5,positions[0],{mode:'weight',bone:'arm',weight:.8,zoom:2,radius:12});
  stroke.move(positions[1]);stroke.move(positions[0]);
  assert.equal(stroke.changed,true);
  assert.equal(stroke.surface.weights[0][1].weight,.8);
  assert.equal(stroke.surface.weights[1][1].weight,.8);
  assert.equal(stroke.surface.weights[2][1].weight,.25);
  assert.deepEqual(doc,before);
  stroke.apply(doc);
  assert.deepEqual(doc.animations,before.animations);
  assert.deepEqual(validateProject(doc),[]);
});

test('stage deform works at the bent frame, commits one key and never edits bind data',()=>{
  const {doc,layer,clip,positions}=scene(),before=structuredClone(doc);
  const start=positions[1],stroke=stageStroke(doc,layer,clip,.5,start,{mode:'deform',zoom:1});
  stroke.move({x:start.x+25,y:start.y-12});
  assert.deepEqual(doc,before);
  stroke.apply(doc);
  assert.deepEqual(doc.layers,before.layers);
  const key=clip.meshMotion.deform[layer.id][0];
  assert.equal(key.step,true);
  assert.equal(clip.meshMotion.deform[layer.id].length,1);
  const end=getLayerVertices(doc,samplePose(doc,clip,.5),layer)[1];
  assert.ok(Math.abs(end.x-start.x-25)<1e-7&&Math.abs(end.y-start.y+12)<1e-7);
  assert.deepEqual(validateProject(doc),[]);
});

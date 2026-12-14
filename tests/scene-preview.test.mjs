import test from 'node:test';
import assert from 'node:assert/strict';
import {newPreset,nodeOf} from '../dist/asset-model.js';
import {instantiateScene,addSceneResource} from '../dist/scene-model.js';
import {setNodeSetupTransform,getNodeSetupTransform} from '../dist/scene-authoring.js';
import {instanceOverrides,resetInstanceOverride} from '../dist/scene-desk.js';
import {coverFrame} from '../dist/scene-preview.js';

test('reset one wrapper channel without changing source or the two clips',()=>{
  const scene=newPreset('generic','Parent',400,300),child=newPreset('generic','Child',400,300);
  const res=addSceneResource(scene,child),a=instantiateScene(scene,res,{useClipTrack:true,x:42,appearance:'normal'}),b=instantiateScene(scene,res,{useClipTrack:true,x:15});
  setNodeSetupTransform(scene,a,{rotation:35,x:204,sx:2});setNodeSetupTransform(scene,b,{rotation:11});
  const before=structuredClone(scene);
  resetInstanceOverride(scene,a,'rotation');
  assert.equal(getNodeSetupTransform(scene,a).rotation,0);assert.ok(Math.abs(getNodeSetupTransform(scene,a).x-204)<1e-9);
  assert.equal(getNodeSetupTransform(scene,a).sx,2);assert.equal(getNodeSetupTransform(scene,b).rotation,11);
  resetInstanceOverride(scene,a,'appearance');assert.equal(nodeOf(scene,a).sceneInstance.appearance,undefined);
  assert.deepEqual(instanceOverrides(scene,a).map(r=>r.key),['x','sx']);
  assert.deepEqual(scene.sceneLibrary,before.sceneLibrary);assert.deepEqual(scene.animations,before.animations);
});
test('saved cover falls back after shortening or deleting the action',()=>{
  const scene={animations:[{id:'a',duration:1},{id:'b',duration:.6}]};
  assert.deepEqual(coverFrame(scene,{clip:'b',time:2}),{clip:scene.animations[1],time:.6});
  assert.equal(coverFrame(scene,{clip:'gone',time:.7}).time,0);
});

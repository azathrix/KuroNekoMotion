import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset} from '../dist/asset-model.js';
import {drawBone,boneCoords,setBoneCoord} from '../dist/rig-authoring.js';
import {getBoneWorld,samplePose,validateProject} from '../dist/engine.js';

const scene=()=>newAsset('generic','绑定',300,300,'',{rootKind:'group'});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
test('a chain drawn through a rotated, scaled parent keeps its endpoints in world space',()=>{
  const p=scene();p.bones[0].setupTransform={rotation:60,sx:2,sy:.8};
  const a=drawBone(p,'root',{x:15,y:15},{x:65,y:70}),b=drawBone(p,a.id,{x:65,y:70},{x:120,y:80});
  near(boneCoords(p,a.id,'world').tipY,70);near(boneCoords(p,b.id,'world').x,65);
  setBoneCoord(p,b.id,'world','tipX',103);const view=boneCoords(p,b.id,'world');near(view.tipX,103);near(view.tipY,80);
  setBoneCoord(p,b.id,'local','x',27);near(b.x,a.x+27);
  a.locked=true;assert.throws(()=>drawBone(p,b.id,{x:30,y:50},{x:40,y:60}),/锁定/);
  assert.deepEqual(validateProject(p),[]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset} from '../dist/asset-model.js';
import {drawBone,boneCoords,setBoneCoord} from '../dist/rig-authoring.js';
import {getBoneWorld,samplePose,validateProject,exportRuntime} from '../dist/engine.js';

const scene=()=>newAsset('generic','绑定',300,300,'',{rootKind:'group'});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
test('IK targets animate mix, clamp rotation and bake an independent runtime copy',()=>{
  const p=scene(),a=p.animations[0];a.duration=1;a.loop=false;
  const u=drawBone(p,'root',{x:0,y:0},{x:50,y:0}),l=drawBone(p,u.id,{x:50,y:0},{x:100,y:0});
  const track={upper:u.id,bend:1,limits:[-180,180,-180,180],keys:[{time:0,x:50,y:50,weight:0},{time:1,x:50,y:50,weight:1}]};
  a.ikTargets={[l.id]:track};assert.deepEqual(validateProject(p),[]);
  const at=t=>samplePose(p,a,t);near(at(0)[u.id].rotation,0);near(at(.5)[u.id].rotation,45);
  near(getBoneWorld(p,at(1),l.id).tipY,50);
  const movie=exportRuntime(p);assert.ok(!movie.animations[0].ikTargets);assert.ok(a.ikTargets);
  near(samplePose(movie,a.id,.5)[l.id].rotation,at(.5)[l.id].rotation);
  track.limits[1]=55;near(at(1)[u.id].rotation,55);
  track.keys[0].weight=-1;assert.ok(validateProject(p).length);
});
test('a chain drawn through a rotated, scaled parent keeps its endpoints in world space',()=>{
  const p=scene();p.bones[0].setupTransform={rotation:60,sx:2,sy:.8};
  const a=drawBone(p,'root',{x:15,y:15},{x:65,y:70}),b=drawBone(p,a.id,{x:65,y:70},{x:120,y:80});
  near(boneCoords(p,a.id,'world').tipY,70);near(boneCoords(p,b.id,'world').x,65);
  setBoneCoord(p,b.id,'world','tipX',103);const view=boneCoords(p,b.id,'world');near(view.tipX,103);near(view.tipY,80);
  setBoneCoord(p,b.id,'local','x',27);near(b.x,a.x+27);
  a.locked=true;assert.throws(()=>drawBone(p,b.id,{x:30,y:50},{x:40,y:60}),/锁定/);
  assert.deepEqual(validateProject(p),[]);
});

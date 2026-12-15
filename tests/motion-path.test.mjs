import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset} from '../dist/asset-model.js';
import {drawBone} from '../dist/rig-authoring.js';
import {createMotionPath} from '../dist/motion-path.js';
test('motion path samples selected pivots or tips, keeps authored loop end and invalidates on changes',()=>{
  const p=newAsset('generic','轨迹',240,200,'',{rootKind:'group'}),a=p.animations[0];
  const n=drawBone(p,'root',{x:5,y:10},{x:35,y:10});
  a.loop=true;a.tracks[n.id]=[{time:0,rotation:0},{time:a.duration,rotation:90}];
  const cache=createMotionPath(),points=cache.points(p,a,n.id,0);
  assert.equal(points.length,81);assert.deepEqual(points[0],{x:35,y:10});
  assert.equal(points.at(-1).y,40);assert.equal(points,cache.points(p,a,n.id,0));
  assert.notEqual(points,cache.points(p,a,n.id,1));
  assert.deepEqual(cache.points(p,a,n.id,1,'pivot').at(-1),{x:5,y:10});
  assert.deepEqual(cache.points(p,a,'missing',1),[]);
  n.hidden=true;cache.clear();assert.deepEqual(cache.points(p,a,n.id,1),[]);
});

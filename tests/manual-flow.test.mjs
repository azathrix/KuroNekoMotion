import test from 'node:test';
import assert from 'node:assert/strict';
import {buildManualFlowFixture,roundTripManualFlow} from '../scripts/manual-flow-check.mjs';

let fixture;
test('fresh artwork can be split and bound without losing any source pixels, with real damage variants',async()=>{
  fixture=await buildManualFlowFixture();
  assert.deepEqual(fixture.stages.source.bones.map(n=>[n.id,n.kind,n.parent]),[['root','group',null],['source_image','sprite','root']]);
  assert.equal(Object.keys(fixture.stages.source.animations[0].tracks).length,0);
  assert.equal(fixture.project.layers.filter(l=>l.visible!==false).length,8);
  assert.equal(fixture.project.bones.length,10);
  assert.equal(fixture.project.bones.filter(n=>(n.kind??'bone')==='bone').length,8);
  assert.equal(fixture.project.layers.filter(l=>l.skin).length,1);
  assert.ok(fixture.alpha.normal>fixture.alpha.light&&fixture.alpha.light>fixture.alpha.heavy);
  assert.ok(Object.values(fixture.preservation).every(v=>v.pixels===0&&v.maxAlpha===0));
});

test('the newly authored guard survives editable save/reopen and the real Godot archive export',async()=>{
  fixture??=await buildManualFlowFixture();
  const result=await roundTripManualFlow(fixture);
  assert.deepEqual(result.runtime.animations.map(a=>a.id),['idle','attack_01','attack_02','hit']);
  assert.equal(result.samples.length,20);
  assert.ok(result.vertexComparisons>1000);
  assert.ok(result.files.has('project.godot'));
  assert.ok(result.files.has('motion_player.gd'));
});

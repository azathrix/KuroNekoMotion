import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {motionSeedBones,createMotionSeeds} from '../dist/motion-seeds.js';
import {samplePose,validateProject,getLayerCorners,exportRuntime} from '../dist/engine.js';
import {createSourceLayerProject} from '../dist/source-layers.js';

const demo=JSON.parse(fs.readFileSync(new URL('../dist/assets/layered/project.json',import.meta.url)));

function split(){
  const p=createSourceLayerProject({src:'art.png',width:100,height:200});
  p.bones.push({id:'joint_1',name:'My part',kind:'bone',parent:'root',x:50,y:45,tipX:50,tipY:21,locked:false,visible:true});
  p.layers.push({...p.layers[0],name:'My part',id:'part_a',bone:'joint_1',width:40,height:45,x:30,y:0});
  return p;
}

test('three editable drafts preserve original tracks and round-trip through runtime JSON',()=>{
  const p=structuredClone(demo),clips=createMotionSeeds(p);
  assert.deepEqual(p,demo);
  p.animations.push(...clips);
  assert.deepEqual(clips.map(c=>c.loop),[true,false,true]);
  assert.equal(clips[1].phases[1].name,'后仰');
  assert.equal(clips[1].events.length,0);
  assert.equal(Object.keys(clips[0].tracks).length,10);
  for(const c of clips){
    assert.ok(c.tracks.chest && c.tracks.head && c.tracks.hair_l);
    assert.equal(c.tracks.root,undefined);
    assert.ok(c.tracks.chest[1].time<c.tracks.head[1].time);
    assert.ok(c.tracks.head[1].time<c.tracks.hair_l[1].time);
    assert.equal(c.tracks.upper_arm_l[1].rotation,-c.tracks.upper_arm_r[1].rotation);
    for(const keys of Object.values(c.tracks))assert.equal(keys[0].rotation,keys.at(-1).rotation);
  }
  p.animations.push(...createMotionSeeds(p));
  assert.equal(new Set(p.animations.map(c=>c.name)).size,p.animations.length);
  assert.deepEqual(validateProject(p),[]);
  assert.deepEqual(JSON.parse(JSON.stringify(exportRuntime(p))).animations,p.animations);
  assert.deepEqual(p.animations.slice(0,demo.animations.length),demo.animations);
});

test('a newly split unlabelled part needs an explicit mapping and only the selected part moves',()=>{
  const p=split();
  assert.equal(motionSeedBones(p)[0].role,'');
  assert.throws(()=>createMotionSeeds(p),/指定部位/);
  const mappings=[{id:'joint_1',role:'head'}];
  const [clip]=createMotionSeeds(p,{mappings,gain:.5,kinds:['hit']});
  assert.equal(clip.tracks.joint_1[1].rotation,-2.5);
  const pose=samplePose(p,clip,clip.tracks.joint_1[1].time);
  assert.deepEqual(getLayerCorners(p,{},'source'),getLayerCorners(p,pose,'source'));
  assert.notDeepEqual(getLayerCorners(p,{},'part_a'),getLayerCorners(p,pose,'part_a'));
  p.layers[1].name='头部';
  assert.equal(motionSeedBones(p)[0].role,'head');
});

test('source image and grouping nodes cannot be mistaken for bones in motion drafts',()=>{
  const p=split(),source=p.bones.find(b=>b.id==='source_image');source.name='头部';
  p.layers[0].name='头部';
  assert.deepEqual(motionSeedBones(p).map(b=>b.id),['joint_1']);
  assert.throws(()=>createMotionSeeds(p,{mappings:[{id:'source_image',role:'head'}]}),/不可用/);
  source.kind='group';
  assert.deepEqual(motionSeedBones(p).map(b=>b.id),['joint_1']);
  assert.throws(()=>createMotionSeeds(p,{mappings:[{id:'source_image',role:'head'}]}),/不可用/);
});

test('single-layer, locked, static and protected chain assignments cannot be forced by hand',()=>{
  const p=split();
  p.layers[0].visible=false;
  assert.deepEqual(motionSeedBones(p),[]);
  p.layers[0].visible=true;
  p.bones.find(b=>b.id==='joint_1').locked=true;
  assert.deepEqual(motionSeedBones(p),[]);
  p.bones.find(b=>b.id==='joint_1').locked=false;
  p.layers[1].locked=true;
  assert.deepEqual(motionSeedBones(p),[]);
  const mappings=[{id:'joint_1',role:'arm'}];
  assert.throws(()=>createMotionSeeds(p,{mappings}),/不可用/);
  p.layers[1].locked=false;
  p.rig={chains:{custom:{upper:'joint_1',lower:'lower',end:'contact'}}};
  assert.throws(()=>createMotionSeeds(p,{mappings}),/不可用/);
  for(const id of ['root','sword','shin_r','thigh_l','foot_l']){
    assert.throws(()=>createMotionSeeds(demo,{mappings:[{id,role:'body'}]}),/不可用/);
  }
});

test('invalid gain, duplicate targets or unknown roles cannot insert malformed tracks',()=>{
  const p=split(),m={id:'joint_1',role:'head'};
  for(const cfg of [{mappings:[m,m]},{mappings:[{...m,role:'junk'}]},{gain:NaN},{gain:20},{kinds:[]},{kinds:['test']}]){
    assert.throws(()=>createMotionSeeds(p,{mappings:[m],...cfg}));
  }
});


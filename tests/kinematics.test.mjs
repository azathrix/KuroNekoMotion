import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {samplePose,getBoneWorld,computeBoneMatrices,validateProject} from '../dist/engine.js';
import {solveTwoBoneDetailed,rebakeContacts,contactError} from '../dist/kinematics.js';
import {createLayeredProject} from '../dist/layered.js';
import {createSourceLayerProject} from '../dist/source-layers.js';
import {presetFixture} from './helpers/preset-fixture.mjs';

const project=JSON.parse(fs.readFileSync(new URL('../dist/assets/layered/project.json',import.meta.url)));
const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<=e,`${a} differs from ${b} by more than ${e}`);
const clone=value=>structuredClone(value);
const angle=m=>Math.atan2(m[1],m[0])*180/Math.PI;
const fixture=presetFixture({bones:[
  {id:'root',parent:null,x:0,y:0,tipX:0,tipY:20},
  {id:'upper',parent:'root',x:10,y:0,tipX:90,tipY:0},
  {id:'lower',parent:'upper',x:90,y:0,tipX:150,tipY:0}
]});

test('two-link IK reaches the world target under a rotated, translated parent',()=>{
  const input={root:{rotation:27,x:20,y:-10},upper:{rotation:-10,x:3,y:4}};
  const original=clone(input),target={x:95,y:84};
  const result=solveTwoBoneDetailed(fixture,input,'upper','lower',target,1);
  const actual=getBoneWorld(fixture,result.pose,'lower');
  near(actual.tipX,target.x);near(actual.tipY,target.y);near(result.error,0);
  assert.deepEqual(input,original,'author pose was mutated');
  const other=solveTwoBoneDetailed(fixture,input,'upper','lower',target,-1);
  assert.ok(Math.hypot(result.elbow.x-other.elbow.x,result.elbow.y-other.elbow.y)>20,'bend branches must be distinct');
});

test('unreachable targets clamp without NaN and report their remaining error',()=>{
  const result=solveTwoBoneDetailed(fixture,{},'upper','lower',{x:500,y:0},1);
  const actual=getBoneWorld(fixture,result.pose,'lower');
  assert.equal(result.clamped,true);assert.ok(result.error>300);near(actual.tipX,150,1e-3);
  assert.throws(()=>solveTwoBoneDetailed(fixture,{},'upper','root',{x:0,y:0}),/connected chain/);
});

test('the shipped layered document has clean source schema, a separate hand and a rigid sword',()=>{
  assert.deepEqual(validateProject(project),[]);assert.equal(project.version,2);assert.equal(project.editorRevision,'motion-r3');
  assert.equal(project.bones.filter(n=>n.kind==='bone').length,19);assert.equal(project.layers.length,19);
  const roots=project.bones.filter(n=>!n.parent);assert.equal(roots.length,1);
  assert.equal(roots[0].kind,'group');assert.equal(roots[0].preset.type,'character');
  assert.equal(project.bones.find(n=>n.id==='root').parent,roots[0].id,'the original animated pelvis remains under an identity preset root');
  const sword=project.bones.find(b=>b.id==='sword');assert.equal(sword.parent,'hand_l');assert.equal(sword.locked,true);
  const hand=project.layers.find(l=>l.id==='hand_l'),forearm=project.layers.find(l=>l.id==='forearm_l');
  assert.equal(hand.appearanceLinked,false);assert.equal(forearm.appearanceLinked,false);
  for(const id of ['grip_hand','forearm_l_normal','forearm_l_light','forearm_l_heavy'])assert.match(project.textures[id].src,/^data:image\/png;base64,/);
  assert.deepEqual(Object.keys(forearm.textureOverrides).sort(),['heavy','light','normal']);
});

test('custom atlas assembly does not inject the example hand mask or example texture pixels',()=>{
  const simple=createLayeredProject({textures:{normal:{src:'custom-atlas.png',width:1254,height:1254}}});
  assert.equal(simple.bones.some(b=>b.id==='hand_l'),false);
  assert.deepEqual(Object.keys(simple.textures),['normal']);
  assert.equal(simple.rigParts,undefined);assert.deepEqual(validateProject(simple),[]);
});

test('all nine animations preserve planted feet at off-grid times',()=>{
  assert.equal(project.animations.length,9);
  for(const animation of project.animations){
    assert.equal(animation.armReachError,0,animation.id+' unreachable arm control');
    for(let index=0;index<=397;index++){
      const time=animation.duration*index/397,errors=contactError(project,animation.id,time);
      assert.ok(errors.length>=1,animation.id+' must have support throughout');
      for(const error of errors){
        assert.ok(error.position<.5,`${animation.id} ${time}: ${error.bone} drift ${error.position}px`);
        assert.ok(error.rotation<.1,`${animation.id} ${time}: shoe angle drift ${error.rotation}°`);
      }
    }
  }
});

test('sword never rotates independently of the hand or detaches from its grip',()=>{
  for(const animation of project.animations){
    assert.equal(animation.tracks.sword,undefined,'zero sword tracks must not interfere with retiming');
    for(let i=0;i<=137;i++){
      const pose=samplePose(project,animation.id,animation.duration*i/137);
      const hand=getBoneWorld(project,pose,'hand_l'),sword=getBoneWorld(project,pose,'sword'),matrices=computeBoneMatrices(project,pose);
      near(hand.tipX,sword.x);near(hand.tipY,sword.y);near(angle(matrices.hand_l),angle(matrices.sword));
      assert.ok(sword.tipY<project.rig.groundY-10,animation.id+' sword penetrates the floor');
    }
  }
});

test('authored body and hand keys stay sparse while foot contact tracks are derived',()=>{
  const legs=['thigh_l','shin_l','foot_l','thigh_r','shin_r','foot_r'];
  for(const a of project.animations){
    assert.deepEqual(a.derivedTracks,legs);
    for(const id of legs){assert.ok(a.tracks[id].length>40);assert.ok(a.tracks[id].every(k=>k.easing==='linear'));}
    for(const id of ['root','upper_arm_l','forearm_l','hand_l'])assert.ok(a.tracks[id].length<=16,`${a.id} ${id}: dense authoring track`);
  }
});

test('heavy attack has an overhead charge, a rightward strike, and a separate follow-through',()=>{
  const a=project.animations.find(a=>a.id==='heavy_attack');
  const raised=getBoneWorld(project,samplePose(project,a.id,.58),'sword');
  const impact=getBoneWorld(project,samplePose(project,a.id,.74),'sword');
  const follow=getBoneWorld(project,samplePose(project,a.id,.94),'sword');
  assert.ok(raised.tipY<0,'blade must rise overhead');assert.ok(impact.tipX>1300,'impact must reach toward screen right');
  assert.ok(follow.tipY>impact.tipY+200,'follow-through must visibly continue down');
  assert.equal(a.events.find(e=>e.name==='heavy_hit').time,.74);
});

test('combo carries its stance between three hits without resetting to idle',()=>{
  const a=project.animations.find(a=>a.id==='attack_combo');
  assert.deepEqual(a.events.filter(e=>/^hit_/.test(e.name)).map(e=>e.time),[.26,.61,1.10]);
  for(const time of [.40,.49,.77,.88,.98])assert.ok(samplePose(project,a.id,time).root.x>=10,'combo reset its weight between hits');
  const left=getBoneWorld(project,samplePose(project,a.id,1.10),'foot_l');
  const right=getBoneWorld(project,samplePose(project,a.id,1.10),'foot_r');
  near(left.x,project.rig.feet.foot_l.ankle.x,1e-4);
  near(right.x,project.rig.feet.foot_r.ankle.x+110,1e-4);
});

test('rebaking a root edit fixes unlocked contacts and preserves authored hand curves',()=>{
  const edited=clone(project),a=edited.animations.find(a=>a.id==='heavy_attack');
  a.tracks.root.find(k=>k.time===.74).x+=10;
  const arm=clone(a.tracks.hand_l),rebaked=rebakeContacts(edited,a.id);
  assert.deepEqual(rebaked.animations.find(x=>x.id===a.id).tracks.hand_l,arm);
  for(const e of contactError(rebaked,a.id,.74))assert.ok(e.position<1e-5);
});

test('locked contact conflict is rejected and disabled/source-only rigs remain untouched',()=>{
  const locked=clone(project);locked.bones.find(b=>b.id==='foot_l').locked=true;
  const a=locked.animations.find(a=>a.id==='heavy_attack');a.tracks.root.find(k=>k.time===.74).x+=10;
  assert.throws(()=>rebakeContacts(locked,a.id),/锁定.*接地/);
  a.contactConstraintsEnabled=false;assert.deepEqual(rebakeContacts(locked,a.id),locked);
  const source=createSourceLayerProject({src:'source.png',width:100,height:100});
  assert.deepEqual(rebakeContacts(source,'idle'),source);
});

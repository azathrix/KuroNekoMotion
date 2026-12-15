import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {captureContact,contactChainFromEnd,planContactChange} from '../dist/rig-tools.js';
import {createSourceLayerProject} from '../dist/source-layers.js';
import {contactError,rebakeContacts} from '../dist/kinematics.js';
import {getBoneWorld,samplePose,exportRuntime,validateProject} from '../dist/engine.js';

const fixture=()=>{
  const p=createSourceLayerProject({src:'data:image/png;base64,fixture',width:320,height:300});
  const bone=(id,parent,x,y,tipX,tipY)=>({id,kind:'bone',parent,name:id,x,y,tipX,tipY});
  p.bones.push(bone('thigh','root',138,92,148,135),bone('shin','thigh',172,150,176,178),
    bone('foot','shin',140,225,172,246));
  const key=(time,x,y,rotation=0)=>({time,x,y,rotation,easing:'smooth'});
  p.animations[0].loop=false;
  p.animations[0].tracks={root:[key(0,0,0),key(.6,6,4,5),key(1,1,0)],shin:[key(0,4,-2)],foot:[key(0,2,2)]};
  p.animations.push({...structuredClone(p.animations[0]),id:'other'});
  return p;
};

const leg={upper:'thigh',lower:'shin',end:'foot'};
function proposal(p){return {chain:leg,start:0,end:1,...captureContact(p,'idle',leg,0)};}
function apply(p,id,change){
  const {rig,clip}=planContactChange(p,id,change);
  return {...p,rig,animations:p.animations.map(a=>a.id===id?clip:a)};
}

test('a source rig follows actual child pivots and preserves hand-authored translations, including a displaced ankle',()=>{
  const p=fixture(),original=structuredClone(p);
  assert.deepEqual(contactChainFromEnd(p,'foot'),leg);
  const plan=proposal(p);
  assert.deepEqual(plan.target,{x:146,y:225});
  assert.deepEqual(captureContact(p,'idle',leg,.5,true).target,{x:140,y:225});
  const q=apply(p,'idle',plan);
  assert.deepEqual(p,original);
  assert.deepEqual(validateProject(q),[]);
  assert.deepEqual(q.animations[1],p.animations[1]);
  assert.deepEqual(q.animations[0].tracks.root,p.animations[0].tracks.root);
  assert.ok(q.animations[0].tracks.shin.every(k=>k.x===4&&k.y===-2));
  assert.ok(q.animations[0].tracks.foot.every(k=>k.x===2&&k.y===2));
  assert.deepEqual(q.animations[0].derivedTracks,['thigh','shin','foot']);
  const runtime=exportRuntime(q);
  for(const t of [0,.152,.397,.5,.632,.899,1]){
    const [{position,rotation}]=contactError(runtime,'idle',t);
    assert.ok(position<.1); assert.ok(rotation<.01);
  }
});

test('changing bend in one clip leaves a shared leg in a second clip intact and rebakeable',()=>{
  const p=fixture(),w=proposal(p);
  const one=apply(p,'idle',w),two=apply(one,'other',w);
  const original=structuredClone(two.animations[1]);
  const q=apply(two,'idle',{...w,index:0,bendSign:-w.bendSign,rotation:12});
  assert.deepEqual(q.animations[1],original);
  const knee=(project,id)=>getBoneWorld(project,samplePose(project,id,.5),'shin').x;
  assert.ok(Math.abs(knee(q,'other')-knee(q,'idle'))>40);
  const r=rebakeContacts(q,'other');
  assert.ok(Math.abs(knee(q,'other')-knee(r,'other'))<1e-5);
  assert.ok(contactError(r,'idle',.5)[0].rotation<1e-5);
  const deleted=apply(r,'idle',{remove:true,index:0});
  assert.deepEqual(deleted.animations[0].derivedTracks,[]);
  assert.deepEqual(deleted.animations[0].tracks,r.animations[0].tracks);
  assert.equal(Object.keys(deleted.rig.chains).length,1);
  const final=apply(deleted,'other',{remove:true,index:0});
  assert.equal(Object.keys(final.rig.chains).length,0);
});

test('a split contact interval preserves intervening motion and rejects overlap, unreachable targets, locked bones and invalid ranges',()=>{
  const p=fixture(),w=proposal(p);
  const q=apply(p,'idle',{...w,end:.2});
  const r=apply(q,'idle',{...w,start:.75,target:{x:150,y:215}});
  assert.equal(contactError(r,'idle',.5).length,0);
  assert.ok(contactError(r,'idle',.8)[0].position<1e-4);
  assert.ok(Math.abs(getBoneWorld(p,samplePose(p,'idle',.5),'foot').x-getBoneWorld(r,samplePose(r,'idle',.5),'foot').x)<1e-5);
  const before=structuredClone(q);
  assert.throws(()=>apply(q,'idle',{...w,start:.15}),/已有/);
  assert.throws(()=>apply(q,'idle',{...w,start:.2}),/已有/);
  assert.throws(()=>apply(q,'idle',{...w,start:.5,end:1.5}),/时段/);
  assert.throws(()=>apply(q,'idle',{...w,start:.5,target:{x:99999,y:0}}),/可达/);
  assert.throws(()=>apply(q,'idle',{...w,start:.5,chain:{...leg,upper:'root'}}),/直接相连/);
  assert.deepEqual(q,before);
  q.bones.at(-1).locked=true;
  assert.throws(()=>apply(q,'idle',{...w,start:.5}),/解锁/);
});

test('an existing demo interval can be edited without affecting other clips, arm rig or texture references',()=>{
  const p=JSON.parse(readFileSync(new URL('../dist/assets/layered/project.json',import.meta.url)));
  const id='heavy_attack',a=p.animations.find(x=>x.id===id);
  const old=a.contactConstraints[0],chain=contactChainFromEnd(p,old.bone);
  const q=apply(p,id,{...old,index:0,chain,bendSign:-1,rotation:3});
  assert.deepEqual(q.rig,p.rig);
  assert.deepEqual(q.animations.filter(x=>x.id!==id),p.animations.filter(x=>x.id!==id));
  assert.deepEqual(q.textures,p.textures);
  for(const t of [.01,.418,.741,1.271,1.61]) for(const e of contactError(q,id,t)){
    assert.ok(e.position<.5); assert.ok(e.rotation<.1);
  }
});

test('a contact ending at the loop boundary also holds on the first frame, and conflicting seam poses are rejected',()=>{
  const p=fixture();p.animations[0].loop=true;
  const w={...proposal(p),start:.7,target:{x:150,y:223},rotation:8};
  const q=apply(p,'idle',w);
  const [last]=contactError(q,'idle',1);
  assert.ok(last.position<1e-5);assert.ok(last.rotation<1e-5);
  const first=getBoneWorld(q,samplePose(q,'idle',0),'foot');
  assert.ok(Math.hypot(first.x-150,first.y-223)<1e-5);
  assert.throws(()=>apply(q,'idle',{...w,start:0,end:.2,bendSign:-w.bendSign}),/首尾/);
});

test('contact bake keeps a channel-specific hold even across intervening keys',()=>{
  const p=fixture();
  p.animations[0].tracks.root=[
    {time:0,x:0,channels:['x'],fieldEasing:{x:{easing:'step'}}},
    {time:.3,opacity:.9,channels:['opacity']},{time:.435,x:3,channels:['x']}];
  const q=apply(p,'idle',proposal(p));
  for(const t of [.434999,.435])assert(contactError(q,'idle',t)[0].position<.01);
});

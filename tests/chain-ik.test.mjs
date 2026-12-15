import test from 'node:test';
import assert from 'node:assert/strict';
import {getBoneWorld} from '../dist/engine.js';
import {getIKChain,solveChainIK} from '../dist/chain-ik.js';

function fixture(count,placed=false){
  const root={id:'group',kind:'group',x:0,y:0,tipX:1,tipY:0};
  if(placed)root.setupTransform={x:40,y:12,rotation:33,sx:1.75,sy:.6};
  const bones=Array.from({length:count},(_,i)=>({id:`b${i}`,kind:'bone',parent:i?`b${i-1}`:'group',x:20*i,y:0,tipX:20*(i+1),tipY:0}));
  return {bones:[root,...bones,{id:'target',kind:'anchor',parent:'group',x:38,y:15,tipX:39,tipY:15}]};
}

test('multi-joint IK uses the scene target and the real transforms under affine parents',()=>{
  for(const count of [2,3,8]){
    const project=fixture(count,true),endId=`b${count-1}`;
    project.bones[2].setupTransform={rotation:8,sx:.9,sy:1.1};
    if(count>2)project.bones[3].rigidParent=true;
    const marker=Symbol('sample metadata'),input={[marker]:new Map(),b1:{x:3,y:-1,sx:1.1,opacity:.7},group:{rotation:14,x:-4,y:7}};
    const aimed=getBoneWorld(project,input,'target');
    const output=solveChainIK(project,input,{endId,count,target:'target',bend:1});
    assert.ok(output.error<1e-4,`${count} joints, error ${output.error}`);
    assert.ok(Math.hypot(output.reached.x-aimed.x,output.reached.y-aimed.y)<1e-4);
    assert.equal(output.pose[marker],input[marker]);
    assert.deepEqual(input.b1,{x:3,y:-1,sx:1.1,opacity:.7});
    const {rotation,...untouched}=output.pose.b1;
    assert.ok(Number.isFinite(rotation));
    assert.deepEqual(untouched,input.b1);
    assert.deepEqual(getIKChain(project,endId,count),Array.from({length:count},(_,i)=>`b${i}`));
  }
});

test('bend side selects opposite configurations and weight blends the authored joint rotations',()=>{
  const project=fixture(4),target={x:53,y:0},input={b0:{rotation:5}};
  const request={endId:'b3',count:4,target};
  const positive=solveChainIK(project,input,{...request,bend:1});
  const negative=solveChainIK(project,input,{...request,bend:-1});
  assert.ok(positive.error<1e-4&&negative.error<1e-4);
  assert.ok(getBoneWorld(project,positive.pose,'b1').y>0);
  assert.ok(getBoneWorld(project,negative.pose,'b1').y<0);
  const half=solveChainIK(project,input,{...request,weight:.5});
  assert.ok(Math.abs(half.pose.b0.rotation-(positive.pose.b0.rotation+5)/2)<1e-6);
  assert.deepEqual(solveChainIK(project,input,{...request,weight:0}).pose,input);
});

test('limits hold for restricted joints and unreachable targets report residual',()=>{
  const project=fixture(3),input={b0:{rotation:-28}};
  const request={endId:'b2',count:3,target:{x:300,y:0},limits:{b0:[0,0],b1:[-12,10]}};
  const result=solveChainIK(project,input,request);
  assert.equal(result.pose.b0.rotation,0);
  assert.ok(result.pose.b1.rotation>=-12&&result.pose.b1.rotation<=10);
  assert.equal(result.clamped,true);
  assert.ok(Math.abs(result.error-240)<1e-4,`unreachable residual ${result.error}`);
  assert.throws(()=>solveChainIK(project,input,{...request,limits:{b0:[30,-10]}}),/旋转范围/);
});

test('rejects invalid topology and conflicts before returning changes',()=>{
  const project=fixture(3),options={endId:'b2',count:3,target:{x:20,y:10}};
  assert.throws(()=>getIKChain(project,'b2',4),/连续父级/);
  assert.throws(()=>getIKChain(project,'b2',9),/2 至 8/);
  assert.throws(()=>solveChainIK(project,{}, {...options,target:'b2'}),/目标不能依赖/);
  assert.throws(()=>solveChainIK(project,{},{...options,clip:{ikTargets:{b1:{upper:'b0'}}}}),/接地控制/);
  assert.throws(()=>solveChainIK(project,{},{...options,clip:{contactConstraints:[{bone:'b2'}]}}),/接地控制/);
  for(const flag of ['hidden','locked','instanceOwner']){
    project.bones[2][flag]=flag;
    assert.throws(()=>solveChainIK(project,{},options),/未锁定/);
    delete project.bones[2][flag];
  }
});

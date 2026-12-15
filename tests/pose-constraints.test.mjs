import test from 'node:test';
import assert from 'node:assert/strict';
import {getBoneWorld} from '../dist/engine.js';
import {applyPoseConstraints} from '../dist/pose-constraints.js';

function fixture(){
  return {bones:[
    {id:'root',kind:'group',x:0,y:0,tipX:1,tipY:0,setupTransform:{x:35,y:23,rotation:27,sx:1.8,sy:.5}},
    {id:'left',kind:'bone',parent:'root',x:10,y:8,tipX:14,tipY:24,setupTransform:{x:7,y:2,rotation:-23,sx:.7,sy:1.3}},
    {id:'right',kind:'anchor',parent:'root',x:22,y:41,tipX:23,tipY:41},
    {id:'child',kind:'anchor',parent:'left',x:19,y:23,tipX:20,tipY:23}
  ]};
}
const near=(a,b,e=1e-7)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);

test('follow is a scene-space blend and preserves unowned pose channels and metadata',()=>{
  const project=fixture(),marker=Symbol('surface frame'),base={root:{rotation:21,sx:1.4},left:{x:5,rotation:18,opacity:.6},[marker]:{}};
  const target={x:-40,y:130},original=getBoneWorld(project,base,'left');
  const {pose,channels}=applyPoseConstraints(project,base,[{type:'follow',nodeId:'left',target,weight:.25}]);
  const reached=getBoneWorld(project,pose,'left');
  near(reached.x,original.x*.75+target.x*.25);near(reached.y,original.y*.75+target.y*.25);
  assert.deepEqual(channels,{left:['x','y']});
  assert.equal(pose[marker],base[marker]);
  assert.equal(pose.left.opacity,.6);assert.equal(pose.left.rotation,18);
  assert.deepEqual(base.left,{x:5,rotation:18,opacity:.6});
});

test('aim uses the transformed bone axis and execution order determines the final angle',()=>{
  const project=fixture(),base={left:{sx:2}},point=getBoneWorld(project,base,'right');
  const aim={type:'aim',nodeId:'left',target:'right'},limit={type:'limit',nodeId:'left',min:-14,max:14};
  const follow={type:'follow',nodeId:'left',target:{x:70,y:40}};
  const aimed=applyPoseConstraints(project,base,[limit,follow,aim]);
  const result=getBoneWorld(project,aimed.pose,'left');
  const angle=Math.atan2(point.y-result.y,point.x-result.x)*180/Math.PI;
  near(result.rotation,angle);
  assert.ok(Math.abs(aimed.pose.left.rotation)>14);
  const limited=applyPoseConstraints(project,base,[follow,aim,limit]);
  near(Math.abs(limited.pose.left.rotation),14);
  assert.deepEqual(limited.channels,{left:['x','y','rotation']});
});

test('following a target sees changes produced by earlier rules',()=>{
  const project=fixture(),targetPosition={x:15,y:-50};
  const shift={type:'follow',nodeId:'right',target:targetPosition},follow={type:'follow',nodeId:'left',target:'right'};
  const first=applyPoseConstraints(project,{},[shift,follow]);
  const other=applyPoseConstraints(project,{},[follow,shift]);
  near(getBoneWorld(project,first.pose,'left').x,15);
  near(getBoneWorld(project,first.pose,'left').y,-50);
  assert.notEqual(getBoneWorld(project,other.pose,'left').x,15);
});

test('rejects hidden, locked, read-only, self-dependent and conflicting rules',()=>{
  const project=fixture(),pose={left:{rotation:38}},limit={type:'limit',nodeId:'left',min:-10,max:10};
  assert.throws(()=>applyPoseConstraints(project,pose,[{type:'follow',nodeId:'left',target:'child'}]),/目标不能依赖/);
  assert.throws(()=>applyPoseConstraints(project,pose,[limit],{clip:{derivedTracks:['left']}}),/接地控制/);
  assert.throws(()=>applyPoseConstraints(project,pose,[limit],{clip:{contactConstraints:[{bone:'child'}]}}),/改变已接地/);
  for(const flag of ['locked','hidden','instanceOwner']){
    project.bones[1][flag]=flag;
    assert.throws(()=>applyPoseConstraints(project,pose,[limit]),/未锁定/);
    delete project.bones[1][flag];
  }
  assert.throws(()=>applyPoseConstraints(project,pose,[limit,{...limit,nodeId:'missing'}]),/未锁定/);
  assert.deepEqual(pose,{left:{rotation:38}});
  assert.deepEqual(applyPoseConstraints(project,pose,[{...limit,weight:0}]),{pose,channels:{}});
});

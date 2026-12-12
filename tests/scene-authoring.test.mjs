import {createLegacyProject} from './fixtures/legacy-project.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {translateSceneNodes} from '../dist/scene-authoring.js';
import {newAsset,addNode,addImageNode} from '../dist/asset-model.js';
import {getLayerVertices,getBoneWorld,samplePose,validateProject} from '../dist/engine.js';
import {makeSkin} from '../dist/skin-weights.js';

const EMPTY='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const node=(p,id)=>p.bones.find(item=>item.id===id);
const layer=(p,id)=>p.layers.find(item=>item.bone===id&&!item.carrier);
const close=(a,b,label='coordinate')=>assert.ok(Math.abs(a-b)<1e-9,`${label}: ${a} != ${b}`);
const translated=(before,after,dx,dy)=>{
  assert.equal(after.length,before.length);
  before.forEach((point,i)=>{close(after[i].x,point.x+dx);close(after[i].y,point.y+dy);});
};

function fixture(){
  const p=newAsset('scene','Scene placement',800,600,EMPTY,{rootKind:'group'});
  addNode(p,'group','root','Branch','branch',240,260);
  addNode(p,'bone','branch','Joint','joint',250,220);
  addNode(p,'anchor','joint','Grip','grip',270,200);
  addNode(p,'bone','root','Outside bone','outside',500,240);
  const rigid=addImageNode(p,'branch',{src:EMPTY,width:96,height:120,name:'Rigid image'},240,260,1);
  rigid.id='rigid';p.layers.at(-1).bone=rigid.id;
  const flexible=addImageNode(p,'joint',{src:EMPTY,width:128,height:80,name:'Flexible image'},290,280,1);
  flexible.id='flex';p.layers.at(-1).bone=flexible.id;
  const other=addImageNode(p,'root',{src:EMPTY,width:72,height:90,name:'Other image'},530,300,1);
  other.id='other';p.layers.at(-1).bone=other.id;
  layer(p,'rigid').rotation=21;
  const soft=layer(p,'flex');soft.rotation=-17;soft.skin=makeSkin(soft,3,2);
  soft.skin.weights=soft.skin.weights.map((_row,i)=>[
    {bone:'joint',weight:.25+i*.02},{bone:'outside',weight:.75-i*.02}
  ]);
  const shared=layer(p,'other');shared.skin=makeSkin(shared,2,2);
  shared.skin.weights=shared.skin.weights.map(()=>[{bone:'joint',weight:.4},{bone:'outside',weight:.6}]);
  p.animations[0].tracks={
    root:[{time:0,rotation:0},{time:1,rotation:9,x:7,y:-2}],
    branch:[{time:0,rotation:0},{time:1,rotation:16,x:5,y:3}],
    joint:[{time:0,rotation:0},{time:1,rotation:-23}],
    outside:[{time:0,rotation:0},{time:1,rotation:11}]
  };
  p.animations[0].events=[{time:.4,name:'hit'}];
  p.parts=[{id:'annotation',name:'Source selection',points:[{x:2,y:3},{x:12,y:3},{x:12,y:18}]}];
  p.appearances.damage={name:'Damaged',texture:null};
  assert.deepEqual(validateProject(p),[]);
  return p;
}

test('static placement moves owned geometry and pivots; external weighted images follow their actual influences',()=>{
  const p=fixture(),before=structuredClone(p),result=translateSceneNodes(p,['branch'],37.25,-18.5);
  assert.deepEqual(result.roots,['branch']);
  assert.deepEqual(new Set(result.nodeIds),new Set(['branch','joint','grip','rigid','flex']));
  for(const id of result.nodeIds){
    const old=getBoneWorld(before,{},id),next=getBoneWorld(p,{},id);
    close(next.x,old.x+37.25);close(next.y,old.y-18.5);
    close(next.tipX,old.tipX+37.25);close(next.tipY,old.tipY-18.5);
  }
  for(const id of ['rigid','flex'])translated(getLayerVertices(before,{},layer(before,id)),getLayerVertices(p,{},layer(p,id)),37.25,-18.5);
  assert.deepEqual(node(p,'outside'),node(before,'outside'));
  assert.deepEqual(layer(p,'other'),layer(before,'other'));
  translated(getLayerVertices(before,{},layer(before,'other')),getLayerVertices(p,{},layer(p,'other')),37.25*.4,-18.5*.4);
  assert.deepEqual(validateProject(p),[]);
});

test('scene placement preserves authored animation, weights including outside influences, textures, and metadata',()=>{
  const p=fixture(),before=structuredClone(p),weights=layer(p,'flex').skin.weights,animations=p.animations;
  translateSceneNodes(p,['branch'],-40,60);
  assert.strictEqual(p.animations,animations,'animation records must not be rewritten');
  assert.strictEqual(layer(p,'flex').skin.weights,weights,'weight records must not be resampled');
  assert.deepEqual(p.animations,before.animations);
  assert.deepEqual(samplePose(p,'idle',.6),samplePose(before,'idle',.6));
  for(const key of ['textures','appearances','parts','mesh','references','canvas','asset'])assert.deepEqual(p[key],before[key],key);
  for(const id of ['rigid','flex','other']){
    const a={...layer(p,id)},b={...layer(before,id)};delete a.x;delete a.y;delete b.x;delete b.y;
    assert.deepEqual(a,b,id+' non-placement data');
  }
});

test('parent, child, and repeated selections move each member exactly once, and root placement moves the complete preset',()=>{
  const p=fixture(),single=structuredClone(p),root=structuredClone(p),rootBefore=structuredClone(p);
  translateSceneNodes(single,['branch'],14,22);
  const result=translateSceneNodes(p,['joint','branch','rigid','branch'],14,22);
  assert.deepEqual(p,single);assert.deepEqual(result.roots,['branch']);
  translateSceneNodes(root,['root','joint'],-9,13);
  assert.equal(root.layers.some(item=>item.carrier),false);
  for(const item of root.layers.filter(item=>!item.carrier))translated(getLayerVertices(rootBefore,{},item.id),getLayerVertices(root,{},item.id),-9,13);
  // When the entire authored hierarchy moves, even animated geometry keeps the
  // same shape and receives just that world-space translation.
  const pose=samplePose(root,'idle',.7);
  for(const item of root.layers.filter(item=>!item.carrier))translated(getLayerVertices(rootBefore,pose,item.id),getLayerVertices(root,pose,item.id),-9,13);
});

test('selected or ancestor locks reject the whole multi-selection atomically',()=>{
  const setups=[
    p=>{node(p,'branch').locked=true;},
    p=>{node(p,'root').locked=true;},
    p=>{node(p,'other').locked=true;}
  ];
  for(const setup of setups){
    const p=fixture();setup(p);const before=structuredClone(p);
    assert.throws(()=>translateSceneNodes(p,['other','branch'],12,3),/锁定/);
    assert.deepEqual(p,before);
  }
});

test('locked children and image locks follow their editable parent without changing their local records',()=>{
  const p=fixture();node(p,'grip').locked=true;layer(p,'flex').locked=true;layer(p,'flex').visible=false;
  const before=structuredClone(p);translateSceneNodes(p,['branch'],10,20);
  assert.deepEqual(node(p,'grip'),node(before,'grip'));assert.deepEqual(p.layers,before.layers);
  translated(getLayerVertices(before,{},layer(before,'flex')),getLayerVertices(p,{},layer(p,'flex')),10,20);
});

test('directly selected reference descendants remain read-only',()=>{
  const p=fixture();node(p,'grip').instanceOwner='joint';const before=structuredClone(p);
  assert.throws(()=>translateSceneNodes(p,['other','grip'],10,20),/引用/);assert.deepEqual(p,before);
});

test('invalid selections, nonfinite deltas, coordinate overflow, and broken ancestry fail before any write',()=>{
  const cases=[
    {ids:[]},{ids:['branch','missing']},{ids:['branch'],dx:NaN},
    {ids:['branch'],dy:Infinity},
    {ids:['branch'],dx:Number.MAX_VALUE,setup:p=>{layer(p,'flex').x=Number.MAX_VALUE;}},
    {ids:['branch'],setup:p=>{node(p,'branch').parent='joint';}},
    {ids:['branch'],setup:p=>{node(p,'branch').parent='missing';}},
    {ids:['branch'],setup:p=>{node(p,'grip').tipY=NaN;}}
  ];
  for(const {ids,dx=1,dy=2,setup} of cases){
    const p=fixture();setup?.(p);const before=structuredClone(p);
    assert.throws(()=>translateSceneNodes(p,ids,dx,dy));assert.deepEqual(p,before);
  }
});

test('legacy single-image projects are rejected without changing their data',()=>{
  const p=createLegacyProject(EMPTY),before=structuredClone(p);
  assert.throws(()=>translateSceneNodes(p,['root'],10,20),/旧单图工程不能编辑/);
  assert.deepEqual(p,before);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addNode,addImageNode,nodeOf,insertEffect} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene,getSceneBindPose,refreshSceneInstances,updateSceneResource,duplicateSceneInstance,makeSceneLocal,flattenScene} from '../dist/scene-model.js';
import {getNodeSetupTransform,setNodeSetupTransform,transformSceneNodes,assertCanTransformNodes} from '../dist/scene-authoring.js';
import {getBoneWorld,getLayerVertices,samplePose,validateProject,exportRuntime,computeBoneMatrices,transformPoint} from '../dist/engine.js';
import {makeSkin} from '../dist/skin-weights.js';
import {solveTwoBoneDetailed,setWorldRotation,rebakeContacts,contactError} from '../dist/kinematics.js';
import {setupFixture,SETUP_PIXEL} from './fixtures/setup-transform-v14.mjs';

const copy=structuredClone;
const close=(a,b,label='coordinate')=>assert.ok(Math.abs(a-b)<1e-8,`${label}: ${a} != ${b}`);
const pointsEqual=(a,b)=>{assert.equal(a.length,b.length);a.forEach((p,i)=>{close(p.x,b[i].x);close(p.y,b[i].y);});};
const geometry=(p,pose={})=>p.layers.map(layer=>({id:layer.id,vertices:getLayerVertices(p,pose,layer)}));
const equalGeometry=(a,b)=>{assert.equal(a.length,b.length);a.forEach((l,i)=>{assert.equal(l.id,b[i].id);pointsEqual(l.vertices,b[i].vertices);});};
function simple(){
  const p=newAsset('character','Character',400,300,undefined,{rootKind:'group'});
  addNode(p,'group','root','Group','branch',140,180);
  addNode(p,'bone','branch','Joint','joint',150,170);
  addNode(p,'bone','root','External','outside',290,100);
  const sprite=addImageNode(p,'branch',{src:SETUP_PIXEL,width:1,height:1,name:'Cloth'},160,160,1);
  const layer=p.layers[0];layer.x=110;layer.y=105;layer.width=100;layer.height=110;
  layer.skin=makeSkin(layer,2,2);layer.skin.weights=layer.skin.weights.map(()=>[{bone:'joint',weight:.35},{bone:'outside',weight:.65}]);
  p.animations[0].loop=false;p.animations[0].duration=2;
  p.animations[0].tracks.joint=[{time:0,rotation:0},{time:2,rotation:35,x:9,y:-4}];
  p.animations[0].tracks.outside=[{time:0,rotation:0},{time:2,rotation:-15,x:-3,y:8}];
  return {p,sprite,layer};
}

test('setup transforms move the complete owned skin, including external weights, without modifying bind geometry or animation',()=>{
  const {p,layer}=simple(),before=copy(p),keys=p.animations,weights=layer.skin.weights;
  const beforeVertices=getLayerVertices(p,{},layer);
  transformSceneNodes(p,['branch'],{dx:37,dy:-19,rotation:90,sx:2,sy:.5});
  const expected=beforeVertices.map(point=>({x:140+37-(point.y-180)*.5,y:180-19+(point.x-140)*2}));
  pointsEqual(getLayerVertices(p,{},layer),expected);
  assert.strictEqual(p.animations,keys);assert.strictEqual(layer.skin.weights,weights);
  assert.deepEqual(p.layers,before.layers);assert.deepEqual(p.animations,before.animations);
  for(const n of p.bones)for(const k of ['x','y','tipX','tipY'])assert.equal(n[k],nodeOf(before,n.id)[k]);
  assert.deepEqual(validateProject(p),[]);
});

test('a skinned sprite with entirely external influences has an effective setup transform',()=>{
  const {p,sprite,layer}=simple();layer.skin.weights=layer.skin.weights.map(()=>[{bone:'outside',weight:1}]);
  for(const time of [0,.6,1.8]){
    const at=copy(p),pose=samplePose(at,'idle',time),before=getLayerVertices(at,pose,layer.id);
    transformSceneNodes(at,[sprite.id],{dx:21,dy:17});
    pointsEqual(getLayerVertices(at,pose,layer.id),before.map(point=>({x:point.x+21,y:point.y+17})));
  }
});

test('world dragging remains exact beneath rotated non-uniformly scaled parents and selected descendants do not double transform',()=>{
  const {p,sprite,layer}=simple();setNodeSetupTransform(p,'root',{rotation:37,sx:1.7,sy:.6,x:230,y:140});
  const original=getLayerVertices(p,{},layer),pivot=getNodeSetupTransform(p,'branch').pivot;
  const result=transformSceneNodes(p,['branch','joint',sprite.id,'branch'],{dx:41.5,dy:-27.25});
  assert.deepEqual(result.roots,['branch']);
  pointsEqual(getLayerVertices(p,{},layer),original.map(point=>({x:point.x+41.5,y:point.y-27.25})));
  const after=getNodeSetupTransform(p,'branch');close(after.pivot.x,pivot.x+41.5);close(after.pivot.y,pivot.y-27.25);
});

test('setting rotation and scale preserves the visible pivot of an inserted preset wrapper',()=>{
  const {p:source}=simple(),p=newAsset('scene','Container',1000,800);
  const id=insertEffect(p,source,{parent:'root',clipId:'idle',sourceClip:'idle',at:0,x:735,y:480,scale:.75});
  const before=getNodeSetupTransform(p,id),keys=copy(p.animations);
  setNodeSetupTransform(p,id,{rotation:63,sx:1.8,sy:.6});
  const after=getNodeSetupTransform(p,id);close(after.x,before.x);close(after.y,before.y);close(after.pivot.x,before.pivot.x);close(after.pivot.y,before.pivot.y);
  assert.deepEqual(p.animations,keys);assert.deepEqual(validateProject(p),[]);
});

test('shared instance placement survives source refresh, copy, local conversion, save/reopen and runtime export',()=>{
  const {p:source}=simple(),p=newAsset('scene','Instances',1000,800);
  const resource=addSceneResource(p,source),group=addNode(p,'group','root','Instances','instances',500,400);
  const first=instantiateScene(p,resource,{parent:group.id,x:220,y:300,scale:.7});
  const second=instantiateScene(p,resource,{parent:group.id,x:730,y:300,scale:.7});
  const sourceBefore=copy(p.sceneLibrary),keys=copy(p.animations),childRecords=copy(p.bones.filter(n=>n.instanceOwner===first));
  transformSceneNodes(p,[first],{dx:70,dy:20,rotation:23,sx:1.2,sy:.8});
  transformSceneNodes(p,[group.id],{dx:15,dy:-8,rotation:-14,sx:.9,sy:1.3});
  assert.deepEqual(p.sceneLibrary,sourceBefore);assert.deepEqual(p.animations,keys);assert.deepEqual(p.bones.filter(n=>n.instanceOwner===first),childRecords);
  const saved=copy(p),expected=geometry(p,getSceneBindPose(p));
  refreshSceneInstances(p);equalGeometry(geometry(p,getSceneBindPose(p)),expected);
  updateSceneResource(p,resource,source);equalGeometry(geometry(p,getSceneBindPose(p)),expected);
  const duplicate=duplicateSceneInstance(p,first);assert.deepEqual(nodeOf(p,duplicate).setupTransform,nodeOf(p,first).setupTransform);
  makeSceneLocal(p,duplicate);assert.deepEqual(nodeOf(p,duplicate).setupTransform,nodeOf(p,first).setupTransform);
  const reopened=JSON.parse(JSON.stringify(saved));equalGeometry(geometry(reopened,getSceneBindPose(reopened)),expected);
  const runtime=exportRuntime(flattenScene(saved));assert.deepEqual(nodeOf(runtime,first).setupTransform,nodeOf(saved,first).setupTransform);
  for(const t of [0,.47,1.6])equalGeometry(geometry(runtime,samplePose(runtime,'idle',t)),geometry(saved,samplePose(saved,'idle',t)));
  assert.equal(nodeOf(saved,second).setupTransform,undefined);assert.deepEqual(validateProject(p),[]);
});

test('setup transforms in a nested source propagate to every instance without flattening tracks',()=>{
  const {p:source}=simple();setNodeSetupTransform(source,'branch',{rotation:31,sx:1.4,sy:.7});
  const nested=newAsset('scene','Nested',700,500),sourceId=addSceneResource(nested,source);
  const inner=instantiateScene(nested,sourceId,{parent:'root',x:350,y:250});setNodeSetupTransform(nested,inner,{rotation:-12,sx:.8,sy:1.1});
  const outer=newAsset('scene','Outer',1200,800),nestedId=addSceneResource(outer,nested);
  instantiateScene(outer,nestedId,{parent:'root',x:600,y:400});
  assert.ok(outer.bones.filter(node=>node.instanceOwner&&node.setupTransform).length>=2);
  const before=geometry(outer,getSceneBindPose(outer));refreshSceneInstances(outer);equalGeometry(geometry(outer,getSceneBindPose(outer)),before);
  assert.deepEqual(validateProject(outer),[]);
});

test('setup keeps internally weighted skins exactly equal to ordinary bone matrices through animated sheared ancestors',()=>{
  const p=setupFixture(),layer=p.layers[0];layer.skin.weights=layer.skin.weights.map(()=>[{bone:'inside',weight:1}]);delete nodeOf(p,layer.bone).setupTransform;
  const bind=copy(p);bind.bones.forEach(node=>delete node.setupTransform);bind.animations[0].tracks={};
  const source=getLayerVertices(bind,{},layer.id);
  for(const time of [0,.17,.63,1.4,2]){
    const pose=samplePose(p,'idle',time),matrix=computeBoneMatrices(p,pose).inside;
    pointsEqual(getLayerVertices(p,pose,layer.id),source.map(point=>transformPoint(matrix,point)));
  }
});

test('invalid setup records fail validation and authoring is atomic on invalid values, references and selected locks',()=>{
  for(const setup of [null,[],{opacity:1},{x:NaN},{rotation:Infinity},{sx:0},{sy:101}]){
    const {p}=simple();nodeOf(p,'branch').setupTransform=setup;assert.ok(validateProject(p).some(message=>message.includes('setup')));
  }
  const {p}=simple();nodeOf(p,'joint').locked=true;
  assert.doesNotThrow(()=>assertCanTransformNodes(p,['branch']));
  for(const run of [
    ()=>transformSceneNodes(p,['branch'],{dx:Infinity}),
    ()=>transformSceneNodes(p,['branch'],{sx:0}),
    ()=>setNodeSetupTransform(p,'branch',{sy:101}),
    ()=>transformSceneNodes(p,['joint'],{dx:10}),
    ()=>setNodeSetupTransform(p,'branch',{unknown:5})
  ]){const before=copy(p);assert.throws(run);assert.deepEqual(p,before);}
  const source=addSceneResource(p,simple().p),instance=instantiateScene(p,source,{parent:'root',x:250,y:150});
  const child=p.bones.find(n=>n.instanceOwner===instance);assert.throws(()=>setNodeSetupTransform(p,child.id,{x:20}),/引用/);
  assert.doesNotThrow(()=>transformSceneNodes(p,[instance],{rotation:12}));
});

test('parent-plus-locked or referenced child selections reduce permissions to the changed root without concealing malformed ancestry',()=>{
  const {p}=simple();nodeOf(p,'joint').locked=true;
  const single=copy(p);
  transformSceneNodes(p,['branch','joint'],{dx:17,rotation:12,sx:1.2});
  transformSceneNodes(single,['branch'],{dx:17,rotation:12,sx:1.2});
  assert.deepEqual(p,single);
  const source=addSceneResource(p,simple().p),instance=instantiateScene(p,source,{parent:'root',x:250,y:150});
  const child=p.bones.find(n=>n.instanceOwner===instance),beforeChild=copy(child),oneRoot=copy(p);
  const result=transformSceneNodes(p,[instance,child.id],{dx:23,dy:-7,rotation:18});
  transformSceneNodes(oneRoot,[instance],{dx:23,dy:-7,rotation:18});
  assert.deepEqual(result.roots,[instance]);assert.deepEqual(p,oneRoot);assert.deepEqual(nodeOf(p,child.id),beforeChild);
  for(const damage of [
    doc=>{nodeOf(doc,child.id).instanceOwner='missing_owner';},
    doc=>{nodeOf(doc,child.id).parent='missing_parent';},
    doc=>{nodeOf(doc,child.id).parent=child.id;}
  ]){
    const broken=copy(p);damage(broken);const before=copy(broken);
    assert.throws(()=>transformSceneNodes(broken,[instance,child.id],{dx:10}));assert.deepEqual(broken,before);
  }
});

function legFixture(){
  const p=newAsset('character','Contact setup',400,300,undefined,{rootKind:'group'});nodeOf(p,'root').x=0;nodeOf(p,'root').y=0;
  addNode(p,'group','root','Rig','rig',0,0);
  addNode(p,'bone','rig','Upper','upper',0,0);
  addNode(p,'bone','upper','Lower','lower',80,0);
  addNode(p,'bone','lower','Foot','foot',140,10);
  p.rig={chains:{leg:{upper:'upper',lower:'lower',end:'foot',bendSign:1}}};
  p.animations[0]={id:'idle',name:'Contact',duration:1,loop:false,events:[],tracks:{
    upper:[{time:0,rotation:24},{time:1,rotation:24}],
    lower:[{time:0,rotation:-50},{time:1,rotation:-50}],
    foot:[{time:0,rotation:26},{time:1,rotation:26}]
  }};
  const foot=getBoneWorld(p,samplePose(p,'idle',0),'foot');
  p.animations[0].contactConstraints=[{bone:'foot',start:0,end:1,target:{x:foot.x,y:foot.y},rotation:0,bendSign:1}];
  p.animations[0].contactConstraintsEnabled=true;
  return p;
}

test('IK and world rotation honor setup on every joint, including lower-link anisotropic scale',()=>{
  const p=legFixture();
  nodeOf(p,'root').setupTransform={x:20,y:30,rotation:18,sx:1.4,sy:.7};
  nodeOf(p,'upper').setupTransform={x:3,y:-2,rotation:-12,sx:1.2,sy:.8};
  nodeOf(p,'lower').setupTransform={x:7,y:-5,rotation:31,sx:.65,sy:1.35};
  nodeOf(p,'foot').setupTransform={x:5,y:-3,rotation:17,sx:1.1,sy:.9};
  const known={upper:{rotation:23,x:3,y:4,sx:1.1,sy:.9},lower:{rotation:-70,x:2,y:-3,sx:.9,sy:1.2},foot:{rotation:0,x:3,y:-2}};
  const target=getBoneWorld(p,known,'foot'),input=copy(known);input.upper.rotation=-15;input.lower.rotation=5;
  const result=solveTwoBoneDetailed(p,input,'upper','lower',target,1,'foot');
  assert.ok(result.error<1e-7,`setup IK error: ${result.error}`);
  setWorldRotation(p,result.pose,'foot',11);
  const matrix=computeBoneMatrices(p,result.pose).foot;
  close(Math.atan2(matrix[1],matrix[0])*180/Math.PI,11);
});

test('contact baking leaves keys on a hidden leg intact',()=>{
  const p=legFixture();p.bones.find(n=>n.id==='upper').hidden=true;
  const before=copy(p.animations[0].tracks);
  assert.deepEqual(rebakeContacts(p,'idle').animations[0].tracks,before);
  assert.deepEqual(contactError(p,'idle',.5),[]);
});

test('whole-rig initial layout carries fixed contact targets and rebaking never pulls feet back to their old location',()=>{
  const p=legFixture(),before=copy(p),keys=copy(p.animations[0].tracks),target=copy(p.animations[0].contactConstraints[0].target);
  const result=transformSceneNodes(p,['root'],{dx:57,dy:-23,rotation:31,sx:1.4,sy:.7});
  assert.equal(result.updatedContactCount,1);assert.deepEqual(p.animations[0].tracks,keys);
  const a=31*Math.PI/180,expected={x:57+Math.cos(a)*target.x*1.4-Math.sin(a)*target.y*.7,y:-23+Math.sin(a)*target.x*1.4+Math.cos(a)*target.y*.7};
  close(p.animations[0].contactConstraints[0].target.x,expected.x);close(p.animations[0].contactConstraints[0].target.y,expected.y);
  for(const t of [0,.2,.6,1])for(const error of contactError(p,'idle',t)){assert.ok(error.position<1e-7);assert.ok(error.rotation<1e-7);}
  const baked=rebakeContacts(p,'idle');
  for(const t of [0,.2,.6,1])for(const error of contactError(baked,'idle',t)){assert.ok(error.position<1e-7);assert.ok(error.rotation<1e-7);}
  assert.notDeepEqual(p.animations[0].contactConstraints[0].target,before.animations[0].contactConstraints[0].target);
});

test('partial-joint setup leaves the fixed ground target intact and time-varying parent conflicts fail atomically',()=>{
  const p=legFixture(),beforeTarget=copy(p.animations[0].contactConstraints[0]);
  transformSceneNodes(p,['lower'],{dx:3,dy:4});assert.deepEqual(p.animations[0].contactConstraints[0],beforeTarget);
  const moving=legFixture();moving.animations[0].tracks.root=[{time:0,rotation:0},{time:1,rotation:50}];
  const before=copy(moving);assert.throws(()=>transformSceneNodes(moving,['rig'],{dx:20}),/完整角色根节点/);assert.deepEqual(moving,before);
  assert.doesNotThrow(()=>transformSceneNodes(moving,['root'],{dx:20}));
});

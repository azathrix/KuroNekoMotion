import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {newPreset,addNode,addImageNode,nodeClassName,isSpatialNode,isNode2D,nodeTypeCatalog,insertEffect} from '../dist/asset-model.js';
import {applyEdit,validateProject,samplePose,computeBoneMatrices,nodeOpacity,getBoneWorld,getLayerVertices,sampleEffects,exportRuntime} from '../dist/engine.js';
import {getNodeSetupTransform,setNodeSetupTransform,transformSceneNodes} from '../dist/scene-authoring.js';
import {addSceneResource,instantiateScene,flattenScene,openSceneResource,getSceneBindPose,updateSceneResource} from '../dist/scene-model.js';
import {transformSelection,createPosePreview} from '../dist/editor-interaction.js';
import {selectionGeometry} from '../dist/selection-overlay.js';
import {initialSkin,skinPreset} from '../dist/skin-tools.js';

const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==';
const fresh=()=>newPreset('generic','Node fixture',200,160,PNG);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} ≈ ${b}`);
function fixture(){
  const p=fresh();
  addNode(p,'group','root','Outer','outer',0,0).setupTransform={x:7,y:3};
  addNode(p,'anchor','outer','Direct','direct',10,20);
  addNode(p,'node','outer','Logical barrier','barrier');
  addNode(p,'group','barrier','Inner','inner',0,0).setupTransform={x:5,y:6};
  const art=addImageNode(p,'inner',{src:PNG,width:1,height:1,name:'Part'},30,40,10);
  const emitter=addNode(p,'emitter','inner','Particle','emitter',34,42);
  Object.assign(emitter.emitter,{rate:0,burst:1,life:1,speed:0,gravityX:0,gravityY:0,radius:0,space:'asset'});
  p.animations[0]={id:'idle',name:'Animate spatial nodes',duration:1,loop:false,tracks:{
    outer:[{time:0,x:100,y:10,rotation:90,sx:2,sy:1,opacity:.2}],
    inner:[{time:0,x:2,y:3,opacity:.5},{time:1,x:4,y:7,opacity:.8,easing:'linear'}]
  },effects:{emitter:[{start:0,end:.7}]},events:[]};
  return {p,art,layer:p.layers[0]};
}

test('v17 Node is the default nonspatial root; the type catalog declares inheritance',()=>{
  const p=fresh(),root=p.bones[0];
  assert.equal(root.kind,'node');assert.equal(root.name,'Node');
  for(const key of ['x','y','tipX','tipY','setupTransform'])assert.ok(!Object.hasOwn(root,key));
  assert.equal(nodeClassName(root),'Node');assert.equal(isSpatialNode(root),false);
  const spatial=newPreset('generic','2D',100,100,PNG,{rootKind:'group'}).bones[0];
  assert.equal(nodeClassName(spatial),'Node2D');assert.equal(isNode2D(spatial),true);
  assert.deepEqual(nodeTypeCatalog.slice(0,2).map(n=>[n.kind,n.parentKind]),[['node',null],['group','node']]);
  assert.ok(nodeTypeCatalog.slice(2).every(n=>n.parentKind==='group'&&n.extends==='Node2D'));
  assert.deepEqual(validateProject(p),[]);assert.equal(exportRuntime(p).bones[0].kind,'node');
  assert.deepEqual(samplePose(p,'idle',.5),{});assert.equal(getBoneWorld(p,{},'root'),null);
});

test('v17 a logical parent breaks transform and opacity inheritance without hiding descendants',()=>{
  const {p,art}=fixture(),pose=samplePose(p,'idle',0);
  assert.deepEqual(validateProject(p),[]);assert.ok(!Object.hasOwn(pose,'root'));assert.ok(!Object.hasOwn(pose,'barrier'));
  const direct=getBoneWorld(p,pose,'direct'),inside=getBoneWorld(p,pose,art.id);
  near(direct.x,87);near(direct.y,33);near(inside.x,37);near(inside.y,49);
  near(nodeOpacity(p,pose,'direct'),.2);near(nodeOpacity(p,pose,art.id),.5);
  const matrices=computeBoneMatrices(p,{...pose,barrier:{x:999,opacity:0}});
  assert.deepEqual(matrices.barrier,[1,0,0,1,0,0]);
  assert.equal(getBoneWorld(p,pose,'barrier'),null);
  const cyclic=structuredClone(p);cyclic.bones[0].parent='barrier';
  assert.ok(validateProject(cyclic).some(message=>/cycle/.test(message)));
});

test('v17 spatial writes reject Node atomically; setup edits stop at a logical boundary',()=>{
  const {p,art}=fixture(),before=structuredClone(p);
  for(const edit of [()=>setNodeSetupTransform(p,'root',{x:20}),()=>transformSceneNodes(p,['outer','barrier'],{dx:5}),
    ()=>applyEdit(p,{type:'set_key',boneId:'barrier',animationId:'idle',time:.5,x:7}),
    ()=>applyEdit(p,{type:'set_bone',boneId:'barrier',values:{x:5}})]){
    assert.throws(edit,/Node/);assert.deepEqual(p,before);
  }
  const inside=getLayerVertices(p,{},p.layers[0]);
  const result=transformSceneNodes(p,['outer'],{dx:23,dy:9});
  assert.deepEqual(result.nodeIds,['outer','direct']);assert.deepEqual(getLayerVertices(p,{},p.layers[0]),inside);
  const both=transformSceneNodes(p,['outer','inner'],{dx:11});
  assert.deepEqual(both.roots,['outer','inner']);near(getBoneWorld(p,{},art.id).x,46);
  assert.throws(()=>getNodeSetupTransform(p,'root'),/Node/);
});

test('v17 validator refuses logical-node channels, attachments and skin influences',()=>{
  const {p}=fixture();
  const bad=mutate=>{const next=structuredClone(p);mutate(next);assert.ok(validateProject(next).length);assert.throws(()=>exportRuntime(next));};
  for(const [key,value]of [['x',0],['setupTransform',{}],['editorPlacement',{}],['mesh',{}],['opacity',1]])bad(next=>next.bones[0][key]=value);
  bad(next=>next.animations[0].tracks.root=[]);
  bad(next=>next.layers[0].bone='root');
  bad(next=>next.layers[0].skin={cols:2,rows:2,weights:Array.from({length:9},()=>[{bone:'root',weight:1}])});
  bad(next=>next.bones[0].kind='unknown');
});

test('v17 selection, gizmos and automatic skinning never treat Node as a spatial joint',()=>{
  const {p,art}=fixture();
  assert.deepEqual(transformSelection(p,['outer','inner'],'inner'),{roots:['outer','inner'],primary:'inner'});
  assert.deepEqual(transformSelection(p,['root','outer'],'root'),{roots:['outer'],primary:'outer'});
  assert.deepEqual(transformSelection(p,['root'],'root'),{roots:[],primary:null});
  assert.equal(selectionGeometry(p,{},'root'),null);
  const trial=createPosePreview();
  assert.throws(()=>trial.update({project:p,stage:'animate',animationId:'idle',time:0,revision:0},'root',{x:1}),/Node/);
  assert.equal(skinPreset(p,p.layers[0]).anchor,'inner');
  art.parent='root';const skin=initialSkin(p,p.layers[0]);
  assert.equal(skinPreset(p,p.layers[0]).anchor,undefined);
  assert.ok(skin.weights.every(row=>row.every(weight=>weight.bone===art.id)));
});

test('v17 Node-root instances use an explicit spatial placement while the source stays logical',()=>{
  const source=fresh();addNode(source,'anchor','root','Grip','grip',110,80);
  source.animations[0].tracks.grip=[{time:0,x:3}];
  const original=structuredClone(source),host=fresh();
  const resourceId=addSceneResource(host,source);host.sceneLibrary[resourceId].projectAssetId='asset-authoritative';
  const instanceId=instantiateScene(host,resourceId,{x:50,y:40,scale:2});
  const instance=host.bones.find(n=>n.id===instanceId),grip=host.bones.find(n=>n.name==='Grip');
  assert.equal(instance.kind,'group');assert.match(instance.name,/实例$/);
  assert.deepEqual(source,original);assert.equal(openSceneResource(host,resourceId).bones[0].kind,'node');
  const pose=samplePose(host,'idle',0),point=getBoneWorld(host,pose,grip.id);
  near(point.x,76);near(point.y,40);
  const bind=getBoneWorld(host,getSceneBindPose(host),grip.id);near(bind.x,70);near(bind.y,40);
  assert.deepEqual(validateProject(host),[]);
  const runtime=exportRuntime(flattenScene(host));assert.equal(runtime.bones[0].kind,'node');
  assert.ok(runtime.bones.every(n=>n.kind!=='node'||!Object.hasOwn(runtime.animations[0].tracks,n.id)));
  updateSceneResource(host,resourceId,source);assert.equal(host.sceneLibrary[resourceId].projectAssetId,'asset-authoritative');
  const local=fresh(),mapped=insertEffect(local,source,{parent:'root',clipId:'idle',at:0,x:70,y:60,returnMapping:true});
  assert.equal(mapped.nodeIds.root,mapped.rootId);assert.equal(local.bones.find(n=>n.id===mapped.rootId).kind,'group');
  assert.deepEqual(validateProject(local),[]);
});

test('v17 exported Node document, skin, FX and independent spatial chains agree with native Godot',async t=>{
  const godot=process.env.GODOT_BIN||'godot',version=spawnSync(godot,['--version'],{encoding:'utf8'});
  if(version.error?.code==='ENOENT'){t.skip('Godot executable unavailable');return;}
  assert.equal(version.status,0,version.stderr);
  const {p,layer}=fixture();
  layer.skin={cols:2,rows:2,weights:Array.from({length:9},()=>[{bone:'inner',weight:1}])};
  const frames=[0,.25,.6,.9,1].map(time=>{const pose=samplePose(p,'idle',time);return {time,vertices:getLayerVertices(p,pose,layer),alpha:nodeOpacity(p,pose,layer.bone),effects:sampleEffects(p,'idle',time)};});
  const folder=await mkdtemp(path.join(tmpdir(),'atelier-node-v17-'));t.after(()=>rm(folder,{recursive:true,force:true}));
  const fixturePath=path.join(folder,'fixture.json');
  await writeFile(fixturePath,JSON.stringify({document:exportRuntime(p),frames}));
  const run=spawnSync(godot,['--headless','--path',path.resolve('runtime/godot'),'--script','tests/node_v17_test.gd','--',fixturePath],{
    encoding:'utf8',timeout:20000,env:{...process.env,GODOT_SILENCE_ROOT_WARNING:'1'}});
  assert.equal(run.status,0,run.stdout+'\n'+run.stderr);assert.match(run.stdout,/Node v17 checks: \d+ passed, 0 failed/);
  t.diagnostic(run.stdout.match(/Node v17 checks: \d+ passed, 0 failed/)[0]);
  assert.equal(await readFile('runtime/godot/motion_player.gd','utf8'),await readFile('dist/runtime/godot/motion_player.gd','utf8'));
});

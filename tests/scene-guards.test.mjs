import test from 'node:test';
import assert from 'node:assert/strict';
import {validateProject,applyEdit,exportRuntime,samplePose,getLayerVertices,sampleEffects} from '../dist/engine.js';
import {editTiming} from '../dist/timing.js';
import {emitterDefaults} from '../dist/fx.js';
import {validateSceneStructure} from '../dist/scene-guards.js';
import {sealSceneCache} from '../dist/scene-cache.js';
import {addNode,addImageNode,changeParent} from '../dist/asset-model.js';
import {attachFx} from '../dist/fx-presets.js';

const n=(id,kind,parent,x=0,y=0)=>({id,kind,parent,x,y,tipX:x+10,tipY:y});
function fixture(){
  const p={format:'atelier-motion',version:2,renderMode:'layers',canvas:{width:200,height:200},
    textures:{normal:{src:'unused.png',width:10,height:10}},appearances:{normal:{texture:'normal'}},appearance:'normal',
    bones:[n('root','group',null),n('instance','group','root',100,100),n('child','sprite','instance',100,100),n('spark','emitter','instance',100,100),n('local','sprite','root',30,30)],
    layers:[{id:'linked_art',bone:'child',z:0,texture:'normal',x:95,y:95,width:10,height:10,rect:{x:0,y:0,width:10,height:10}},
      {id:'local_art',bone:'local',z:1,texture:'normal',x:25,y:25,width:10,height:10,rect:{x:0,y:0,width:10,height:10}}],
    animations:[{id:'idle',name:'Idle',duration:2,loop:false,tracks:{instance:[{time:0,x:0},{time:2,x:20}],child:[{time:0,rotation:0},{time:2,rotation:20}]},effects:{spark:[{start:0,end:2}]}}]};
  p.bones[0].preset={type:'scene'};
  p.bones[3].emitter={...emitterDefaults,rate:5,life:.5};
  const source=structuredClone(p);
  p.sceneLibrary={source:{name:'Source',revision:1,scene:source}};
  p.bones[1].sceneInstance={resourceId:'source',bindings:{idle:{sourceClip:'idle',at:0,repeat:false}},scale:1};
  for(const id of ['child','spark'])Object.assign(p.bones.find(b=>b.id===id),{instanceOwner:'instance',locked:true,sceneSourceLocked:false});
  Object.assign(p.layers[0],{instanceOwner:'instance',locked:true,sceneSourceLocked:false});
  sealSceneCache(p,p.bones[1]);
  return p;
}
const current={animationId:'idle'};
test('cached scene child commands are immutable even when an internal caller supplies force',()=>{
  const p=fixture(),before=structuredClone(p);assert.deepEqual(validateProject(p),[]);
  for(const edit of [
    {type:'update_bone',boneId:'child',values:{locked:false}},
    {type:'set_bone',boneId:'child',values:{x:150}},
    {type:'set_key',boneId:'child',time:.5,rotation:90},
    {type:'delete_key',boneId:'child',time:0},
    {type:'set_emitter',boneId:'spark',values:{rate:30}},
    {type:'set_effect_window',boneId:'spark',windows:[]},
    {type:'update_layer',layerId:'linked_art',values:{locked:false}},
    {type:'reorder_layer',layerId:'linked_art',z:12},
    {type:'set_layer_texture',layerId:'linked_art',texture:'normal'},
    {type:'update_bone',boneId:'local',values:{parent:'child'}},
    {type:'update_layer',layerId:'local_art',values:{bone:'child'}}
  ])assert.throws(()=>applyEdit(p,{...current,...edit,force:true}),/引用预设的子节点/);
  assert.deepEqual(p,before,'failed edits must leave source and its derived cache unchanged');
});

test('instance root animation and ordinary nodes remain editable while the linked contents stay intact',()=>{
  const p=fixture(),original=p.bones[1].sceneInstance;
  const edited=applyEdit(p,{type:'batch',edits:[
    {...current,type:'set_key',boneId:'instance',time:1,x:40,y:-8,rotation:20,sx:1.2,sy:.9,opacity:.7},
    {...current,type:'update_bone',boneId:'local',values:{name:'Local image'}},
    {...current,type:'set_key',boneId:'local',time:1,rotation:30}
  ]});
  assert.deepEqual(edited.bones[1].sceneInstance,original);
  assert.deepEqual(edited.animations[0].tracks.child,p.animations[0].tracks.child);
  assert.deepEqual(edited.animations[0].effects.spark,p.animations[0].effects.spark);
  assert.equal(samplePose(edited,'idle',1).instance.x,40);
  assert.throws(()=>applyEdit(p,{type:'update_bone',boneId:'instance',values:{kind:'sprite'}}),/根节点必须保留为分组/);
});

test('timeline operations guard cached keys, permit root edits and reject retiming with explicit guidance',()=>{
  const p=fixture(),before=structuredClone(p);
  for(const cmd of [
    {type:'move',delta:.1,keys:[{boneId:'child',time:0}]},
    {type:'delete',keys:[{boneId:'child',time:0}]},
    {type:'paste',keys:[{boneId:'child',time:.5,x:12}]},
    {type:'ease',easing:'linear',keys:[{boneId:'child',time:0}]}
  ])assert.throws(()=>editTiming(p,'idle',cmd),/引用预设的子节点/);
  assert.throws(()=>editTiming(p,'idle',{type:'stretch',start:0,end:1,duration:1.5}),/暂不支持整体或区间变速/);
  assert.throws(()=>applyEdit(p,{...current,type:'set_duration',duration:3}),/暂不支持整体或区间变速/);
  assert.throws(()=>applyEdit(p,{...current,type:'retime',factor:.5}),/暂不支持整体或区间变速/);
  assert.throws(()=>applyEdit(p,{...current,type:'set_loop',loop:true}),/切换循环需要重新编译引用动作/);
  assert.equal(applyEdit(p,{...current,type:'set_loop',loop:false}).animations[0].loop,false);
  const edited=editTiming(p,'idle',{type:'move',delta:.2,keys:[{boneId:'instance',time:0}]});
  assert.equal(edited.animations[0].tracks.instance[0].time,.2);
  assert.deepEqual(p,before);
});

test('runtime export removes scene editing metadata while preserving the rendered geometry and effects',()=>{
  const p=fixture(),runtime=exportRuntime(p);
  assert.equal(runtime.sceneLibrary,undefined);
  for(const item of [...runtime.bones,...runtime.layers])for(const key of ['sceneInstance','instanceOwner','sceneSourceLocked'])assert.equal(item[key],undefined);
  const editable={...runtime,format:'atelier-motion'};assert.deepEqual(validateProject(editable),[]);
  for(const t of [0,.25,1,1.99]){
    assert.deepEqual(getLayerVertices(editable,samplePose(editable,'idle',t),'linked_art'),getLayerVertices(p,samplePose(p,'idle',t),'linked_art'));
    assert.deepEqual(sampleEffects(editable,'idle',t),sampleEffects(p,'idle',t));
  }
});

test('structural validation rejects broken resources and ownership but keeps standalone presets valid',()=>{
  for(const edit of [
    p=>delete p.sceneLibrary.source,
    p=>p.bones[1].sceneInstance.bindings=null,
    p=>p.bones[2].parent='root',
    p=>p.bones[2].instanceOwner='missing',
    p=>p.layers[0].instanceOwner='root',
    p=>delete p.layers[0].instanceOwner,
    p=>p.sceneLibrary=[]
  ]){const p=fixture();edit(p);assert.ok(validateSceneStructure(p).length>0);}
  const standalone=fixture().sceneLibrary.source.scene;
  assert.deepEqual(validateProject(standalone),[]);
  const retimed=applyEdit(standalone,{...current,type:'set_duration',duration:4});
  assert.equal(retimed.animations[0].duration,4);
});

test('source and cache fingerprints catch direct manual mutations without blocking independent root animation',()=>{
  for(const mutation of [
    p=>p.bones[2].x++,
    p=>p.layers[0].opacity=.5,
    p=>p.animations[0].tracks.child[0].rotation++,
    p=>p.animations[0].effects.spark[0].end=1,
    p=>p.textures.normal.src='changed.png'
  ]){
    const p=fixture();mutation(p);
    assert.match(validateProject(p).join('\n'),/只读缓存已被修改/);
    assert.throws(()=>exportRuntime(p),/只读缓存已被修改/);
  }
  for(const mutation of [
    p=>p.sceneLibrary.source.scene.name='Changed source',
    p=>p.bones[1].sceneInstance.bindings.idle.at=.2,
    p=>p.bones[1].x++,
    p=>p.animations[0].loop=true,
    p=>p.animations[0].duration=3
  ]){
    const p=fixture();mutation(p);assert.match(validateProject(p).join('\n'),/场景引用已改变/);
  }
  const p=fixture();p.animations[0].tracks.instance[1].rotation=25;p.bones[1].name='Independent instance label';
  assert.deepEqual(validateProject(p),[]);
});

test('local nodes cannot be attached beneath a cached source node even through a direct manual commit',()=>{
  for(const kind of ['group','sprite','bone','anchor','emitter','trail']){
    const p=fixture(),node={...n('external',kind,'child'),name:'External node'};
    if(kind==='emitter')node.emitter={...emitterDefaults};
    if(kind==='trail')node.trail={};
    p.bones.push(node);
    assert.match(validateProject(p).join('\n'),/普通节点不能挂在引用预设的只读子节点下/);
    assert.throws(()=>exportRuntime(p),/普通节点不能挂在引用预设的只读子节点下/);
  }
  const p=fixture();p.bones.find(n=>n.id==='local').parent='child';
  assert.match(validateProject(p).join('\n'),/普通节点不能挂在引用预设的只读子节点下/);
  p.bones.find(n=>n.id==='local').parent='root';p.layers[1].bone='child';
  assert.match(validateProject(p).join('\n'),/本地图层不能绑定引用预设的只读子节点/);
});

test('node, image, parent and particle creation reject cached parents before mutating the document',()=>{
  const p=fixture(),original=structuredClone(p);
  const img={src:'data:image/png;base64,unused',width:1,height:1,name:'Image'};
  for(const action of [
    ()=>addNode(p,'group','child','Local group','added',0,0),
    ()=>addImageNode(p,'child',img,0,0),
    ()=>attachFx(p,'idle','ember','child',0,0),
    ()=>attachFx(p,'idle','slash','child',0,0),
    ()=>changeParent(p,'local','child')
  ]){
    assert.throws(action,/引用预设的子节点/);assert.deepEqual(p,original);
  }
  const local=addNode(p,'group','instance','Local attachment','attachment',100,100);
  assert.equal(local.instanceOwner,undefined);
  const fx=attachFx(p,'idle','ember',local.id,100,100);
  p.animations[0].effects[fx.id]=[{start:0,end:1}];
  changeParent(p,'local',local.id);
  assert.deepEqual(validateProject(p),[],'independent children beneath an instance root remain editable');
  assert.equal(applyEdit(p,{type:'set_key',animationId:'idle',boneId:local.id,time:1,x:20}).animations[0].tracks[local.id][0].x,20);
});

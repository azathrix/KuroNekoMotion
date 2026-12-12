import test from 'node:test';
import assert from 'node:assert/strict';
import {newPreset,addNode,addImageNode,typeOf,presetRoot,setPresetType,isPresetProject,normalizeBundledPreset,insertEffect} from '../dist/asset-model.js';
import {createSourceLayerProject} from '../dist/source-layers.js';
import {samplePose,getLayerVertices,validateProject} from '../dist/engine.js';

const EMPTY='data:image/png;base64,fixture';
const make=(type='generic',options={})=>newPreset(type,'Preset',100,200,EMPTY,options);

test('a blank preset contains no implicit reference image and node creation preserves its single declared root',()=>{
  const p=make(),before=structuredClone(p);
  assert.equal(Object.hasOwn(p,'asset'),false);assert.deepEqual(p.layers,[]);assert.deepEqual(p.textures,{});
  assert.equal(presetRoot(p).kind,'node');
  for(const kind of ['node','group','sprite','bone','anchor','emitter','trail']){
    assert.throws(()=>addNode(p,kind,null,'Second root','second',10,20),/一个根节点/);
    assert.deepEqual(p,before);
  }
  const empty=structuredClone(p);empty.bones=[];
  for(const invalid of ['camera','',null,'constructor']){
    assert.throws(()=>addNode(empty,invalid,null,'Invalid root','root',10,20),/无效节点/);
    assert.deepEqual(empty.bones,[]);
  }
  for(const kind of ['node','group','sprite','bone','anchor','emitter','trail']){
    const candidate=structuredClone(empty);
    const root=addNode(candidate,kind,null,'Root','root',10,20);root.preset={type:'generic'};
    assert.equal(root.parent,null);assert.equal(root.kind,kind);assert.deepEqual(validateProject(candidate),[]);
  }
  const root=addNode(empty,'group',null,'Root','root',10,20);root.preset={type:'generic'};
  assert.equal(root.parent,null);assert.deepEqual(validateProject(empty),[]);
});

test('only the actual root declaration decides purpose, independently of images, bones and particles',()=>{
  const p=make();assert.equal(typeOf(p),'generic');assert.equal(isPresetProject(p),true);
  const marker=addNode(p,'emitter','root','Particles','particles',50,50);marker.preset={type:'effect'};
  addNode(p,'bone','root','Body','body',50,90);
  assert.equal(typeOf(p),'generic');
  p.assetType='scene';assert.equal(typeOf(p),'generic','the removed top-level category must not override the root');delete p.assetType;
  for(const type of ['character','effect','scene','generic']){
    setPresetType(p,type);assert.equal(typeOf(p),type);assert.deepEqual(presetRoot(p).preset,{type});
    assert.equal(presetRoot(p).name,'Node');assert.equal(presetRoot(p).kind,'node');
  }
  delete presetRoot(p).preset;assert.equal(typeOf(p),'generic');assert.equal(isPresetProject(p),false);
});

test('changing purpose preserves content, manually named roots and unrelated root metadata',()=>{
  const p=make('character',{rootKind:'group'});addImageNode(p,'root',{src:EMPTY,width:10,height:20,name:'Image'},10,20);
  const root=presetRoot(p);root.name='Boss assembly';root.preset.label='boss';
  p.animations[0].tracks.root=[{time:0,rotation:12}];
  const before=structuredClone(p);setPresetType(p,'effect');
  const expected=structuredClone(before);expected.bones[0].preset.type='effect';assert.deepEqual(p,expected);
  for(const invalid of ['other','constructor',null])assert.throws(()=>setPresetType(p,invalid),/用途/);
  const unchanged=structuredClone(p);assert.deepEqual(p,unchanged);
  root.locked=true;assert.throws(()=>setPresetType(p,'scene'),/解锁/);assert.equal(typeOf(p),'effect');
});

test('source-image creation produces a generic preset unless the caller explicitly chooses another purpose',()=>{
  for(const type of ['generic','character','effect','scene']){
    const p=createSourceLayerProject({src:EMPTY,width:32,height:48,name:'角色原画.png',...(type==='generic'?{}:{presetType:type})});
    assert.equal(typeOf(p),type);assert.deepEqual(presetRoot(p).preset,{type});assert.equal(presetRoot(p).kind,'group');
    assert.equal(p.layers[0].bone,'source_image');assert.equal(p.selectedBone,'source_image');
    assert.deepEqual(p.animations[0].tracks,{});assert.equal(Object.hasOwn(p,'assetType'),false);
    assert.deepEqual(Object.keys(p.appearances),type==='character'?['normal','light','heavy']:['normal']);
    assert.equal(p.appearances.normal.name,type==='character'?'常态':'默认外观');
    if(type==='character'){
      assert.deepEqual(p.appearances.light,{name:'轻度战损',texture:null,src:null});
      assert.deepEqual(p.appearances.heavy,{name:'重度战损',texture:null,src:null});
    }
  }
  assert.throws(()=>createSourceLayerProject({src:EMPTY,width:2,height:2,presetType:'invalid'}),/用途/);
});

test('development normalization wraps a skeletal root without changing any existing pose, image or skin influence',()=>{
  const source=make('character',{rootKind:'group'}),oldRoot=presetRoot(source);oldRoot.kind='bone';oldRoot.name='Pelvis';delete oldRoot.preset;
  source.assetType='character';addNode(source,'bone','root','Chest','chest',50,70);
  const sprite=addImageNode(source,'chest',{src:EMPTY,width:30,height:80,name:'Body'},50,80),layer=source.layers[0];
  layer.skin={cols:2,rows:2,weights:Array.from({length:9},()=>[{bone:'root',weight:.3},{bone:'chest',weight:.7}])};
  source.animations[0].tracks={root:[{time:0,rotation:-5,x:3,y:4},{time:2,rotation:11,x:8,y:5}],chest:[{time:0,rotation:20},{time:2,rotation:-20}]};
  const before=structuredClone(source),next=normalizeBundledPreset(source,'character'),root=presetRoot(next);
  assert.notEqual(root.id,'root');assert.equal(root.kind,'group');assert.equal(root.parent,null);assert.deepEqual(root.preset,{type:'character'});
  assert.equal(next.bones.find(n=>n.id==='root').kind,'bone');assert.equal(next.bones.find(n=>n.id==='root').name,'Pelvis');
  assert.equal(next.bones.find(n=>n.id==='root').parent,root.id);
  assert.equal(next.layers[0].bone,sprite.id);assert.deepEqual(next.layers,source.layers);assert.deepEqual(next.animations,source.animations);assert.deepEqual(next.textures,source.textures);
  for(const time of [0,.23,.8,1.5,1.99]){
    const oldPoints=getLayerVertices(source,samplePose(source,'idle',time),layer),newPoints=getLayerVertices(next,samplePose(next,'idle',time),layer);
    oldPoints.forEach((point,i)=>{assert.ok(Math.abs(point.x-newPoints[i].x)<1e-8);assert.ok(Math.abs(point.y-newPoints[i].y)<1e-8);});
  }
  assert.deepEqual(source,before);assert.deepEqual(validateProject(next),[]);
  assert.deepEqual(normalizeBundledPreset(next,'character'),next,'repeat authoring normalization should not add another root');
});

test('development normalization refuses v1 and ambiguous roots instead of exposing an import compatibility path',()=>{
  const p=make(),before=structuredClone(p);
  assert.throws(()=>normalizeBundledPreset({...p,version:1,renderMode:'mesh'},'character'),/开发期/);
  const extra=structuredClone(p);extra.bones.push({...extra.bones[0],id:'second'});
  assert.throws(()=>normalizeBundledPreset(extra,'generic'),/一个根/);assert.deepEqual(p,before);
});

test('a preset clip can be embedded regardless of its root purpose without changing the destination type',()=>{
  for(const type of ['generic','character','effect','scene']){
    const source=make(type),target=make('generic');source.animations[0].duration=1;target.animations[0].duration=3;
    addImageNode(source,'root',{src:EMPTY,width:8,height:8,name:'Image'},20,20);
    const id=insertEffect(target,source,{parent:'root',clipId:'idle',x:50,y:100,at:0});
    assert.equal(target.bones.find(n=>n.id===id).kind,'group');assert.equal(typeOf(target),'generic');
    assert.deepEqual(validateProject(target),[]);
  }
});

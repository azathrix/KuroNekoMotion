import {textureChoices} from '../dist/resource-picker.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,duplicateBranch,duplicateBranches} from '../dist/asset-model.js';
import {addArc} from '../dist/fx-arc.js';
import {markEmbedded,embedded,addEmbeddedTexture,releaseEmbedded,materialItems,publishResource,copyMaterialSource} from '../dist/fx-resource-field.js';
import {bindMaterial,createMaterial} from '../dist/fx-material-desk.js';
import {listResources,resourceUsage} from '../dist/resource-model.js';
import {exportRuntime,validateProject} from '../dist/engine.js';
import {createProject} from '../dist/project-model.js';

function setup(){
  const scene=newAsset('effect','带内嵌材质的特效',512,512,null,{rootKind:'group'});
  const {layer,node}=addArc(scene),id=markEmbedded(scene,createMaterial(scene,'新材质'));
  const mask=addEmbeddedTexture(scene,{...scene.textures[layer.texture],name:'局部遮罩'});
  Object.assign(scene.fxMaterials[id],{maskTexture:mask,alpha:.4});
  bindMaterial(scene,'layer',layer.id,id);
  return {scene,layer,node,id,mask};
}
test('field-local resources serialize and render without appearing in the browser',()=>{
  const {scene,id,mask}=setup(),doc=JSON.parse(JSON.stringify(scene));
  const p=createProject(doc);
  assert.deepEqual(validateProject(doc),[]);
  assert.equal(materialItems(p,doc).length,0);
  assert.deepEqual(listResources(doc,{kind:'material'}),[]);
  assert.ok(!listResources(doc).some(r=>r.id===mask));
  assert.equal(exportRuntime(doc).fxMaterials[id].maskTexture,mask);
  assert.throws(()=>publishResource(doc,'material',id,' / '));
  assert.equal(embedded(doc,id),true);
  publishResource(doc,'material',id,'月华');
  assert.equal(materialItems(p,doc)[0].materialId,id);
  assert.equal(embedded(doc,mask),true);
  publishResource(doc,'texture',mask,'固定遮罩');
  assert.equal(doc.fxEmbedded,undefined);
  assert.equal(resourceUsage(doc,{kind:'texture',id:mask}).length,1);
  assert.deepEqual(validateProject(doc),[]);
});

test('duplicating a local field isolates its values, while published references stay shared',()=>{
  for(const duplicate of [(p,id)=>duplicateBranch(p,id),(p,id)=>duplicateBranches(p,[id])[0]]){
    const {scene,id,node}=setup();
    const copy=duplicate(scene,node.id);
    const other=scene.layers.find(l=>l.bone===copy).fxMaterial.id;
    assert.notEqual(other,id);
    assert.equal(embedded(scene,other),true);
    scene.fxMaterials[other].alpha=1;
    assert.equal(scene.fxMaterials[id].alpha,.4);
    publishResource(scene,'material',id,'共享');
    const linked=duplicate(scene,node.id);
    assert.equal(scene.layers.find(l=>l.bone===linked).fxMaterial.id,id);
    assert.deepEqual(validateProject(scene),[]);
  }
});

test('another scene imports dependencies without aliasing resources or losing a published source',()=>{
  const {scene,id}=setup(),other=setup();
  assert.throws(()=>copyMaterialSource(other.scene,scene,id));
  publishResource(scene,'material',id,'共享');
  const received=copyMaterialSource(other.scene,scene,id);
  bindMaterial(other.scene,'layer',other.layer.id,received);
  releaseEmbedded(other.scene);
  assert.equal(other.scene.fxMaterials[other.id],undefined);
  assert.equal(other.scene.textures[other.mask],undefined);
  assert.ok(embedded(other.scene,other.scene.fxMaterials[received].maskTexture));
  assert.deepEqual(validateProject(other.scene),[]);
  bindMaterial(other.scene,'layer',other.layer.id,'');
  releaseEmbedded(other.scene);
  assert.ok(other.scene.fxMaterials[received]);
});

test('texture picker resolves project paths to local IDs and hides private or incompatible resources',()=>{
  const scene={textures:{a:{src:'used',name:'本场景'},b:{src:'private'},c:{src:'dummy',placeholder:true},
    d:{src:'child',instanceOwner:'child'},e:{src:'draft'}},fxEmbedded:{b:true}};
  const assets=[{id:'texture:s:a',src:'used',kind:'texture',path:'角色/外观/图片'},
    {id:'texture:t:b',src:'other',kind:'texture',path:'场景/其他'},{id:'m',kind:'material'}];
  const choices=textureChoices(scene,assets);
  assert.deepEqual(choices.map(x=>x.id),['a','texture:t:b','e']);
  assert.equal(choices[0].path,'角色/外观/图片');
  assert.equal(choices[0].name,'本场景');
  assert.equal(assets[0].id,'texture:s:a');
});

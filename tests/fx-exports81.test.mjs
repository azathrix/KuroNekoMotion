import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,basename} from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {addNode,deleteBranches,duplicateBranches,insertEffect,newAsset} from '../dist/asset-model.js';
import {assertGodotExportSupported,godotExportDiagnostics} from '../dist/build-diagnostics.js';
import {applyEdit,exportRuntime,samplePose,validateProject} from '../dist/engine.js';
import {addArc} from '../dist/fx-arc.js';
import {linkFxMaterial} from '../dist/fx-material-links.js';
import {copyMaterialSource,materialItems} from '../dist/fx-resource-field.js';
import {sampleFxMaterial} from '../dist/fx-render.js';
import {buildMotionBank,bankEntries} from '../dist/motion-bank.js';
import {folderDelta} from '../dist/folder-project.js';
import {addPreset,createProject,extractBranchPreset,projectAssetLocations,projectTextureLocations,removeProjectAsset,refreshProjectReferences,saveDocument,updateDocument} from '../dist/project-model.js';
import {addSceneResource,instantiateScene,refreshSceneInstances,setSceneFxOverride} from '../dist/scene-model.js';
import {removeUnusedResource,renameResource,resourceUsage} from '../dist/resource-model.js';
import {openFolderStore} from '../desktop/electron/folder-store.mjs';
import {surfaceFrame} from '../dist/mesh-motion.js';
import {nativeCheck,compare} from './helpers/godot-run.mjs';

function texture(color){
  const image=createCanvas(2,2),g=image.getContext('2d');
  g.fillStyle=color;g.fillRect(0,0,2,2);
  return {src:image.toDataURL('image/png'),width:2,height:2,name:color};
}
function fixture(){
  const scene=newAsset('effect','斜向金弧',320,240,null,{rootKind:'group'});
  const {layer,node}=addArc(scene,{radius:60}),clip=scene.animations[0];
  clip.name='横扫';clip.duration=1;
  scene.textures.grain=texture('red');scene.textures.iris=texture('blue');
  scene.fxMaterials={gold:{name:'金白',noiseTexture:'grain',color:'#ffcc80'}};
  layer.fxMaterial={id:'gold',overrides:{maskTexture:'iris'}};
  clip.fxKeys={['layer:'+layer.id]:{progress:[{time:.25,value:.1,easing:'bezier',curve:[.25,.1,.25,1]},{time:.75,value:1}]}};
  return {scene,layer,node,clip};
}

test('FX resources retain stable IDs through rename, branch extraction, duplication and deletion',()=>{
  const {scene,layer,node,clip}=fixture();
  assert.deepEqual(validateProject(scene),[]);
  for(const [id,kind] of [['iris','layer'],['grain','material']]){
    assert.equal(resourceUsage(scene,{kind:'texture',id})[0].kind,kind);
    assert.throws(()=>removeUnusedResource(scene,{kind:'texture',id}),/仍被/);
  }
  renameResource(scene,{kind:'material',id:'gold'},'金白共享');
  renameResource(scene,{kind:'texture',id:'grain'},'噪声');
  assert.equal(scene.fxMaterials.gold.name,'金白共享');
  assert.equal(scene.fxMaterials.gold.noiseTexture,'grain');
  assert.equal(layer.fxMaterial.id,'gold');
  assert.throws(()=>removeUnusedResource(scene,{kind:'material',id:'gold'}),/仍被/);
  assert.equal(projectTextureLocations(createProject(scene),scene.textures.grain.src)[0].nodeId,node.id);
  const extracted=extractBranchPreset(scene,[node.id],{name:'弧面分支'});
  assert.deepEqual(extracted.fxMaterials,scene.fxMaterials);
  assert.deepEqual(extracted.animations[0].fxKeys,clip.fxKeys);
  assert.deepEqual(extracted.textures.grain,scene.textures.grain);
  assert.deepEqual(extracted.textures.iris,scene.textures.iris);
  const [copyId]=duplicateBranches(scene,[node.id]);
  const copyLayer=scene.layers.find(l=>l.bone===copyId);
  const copyTrack=scene.animations[0].fxKeys['layer:'+copyLayer.id];
  assert.deepEqual(copyTrack,clip.fxKeys['layer:'+layer.id]);
  assert.notEqual(copyTrack,scene.animations[0].fxKeys['layer:'+layer.id]);
  deleteBranches(scene,[copyId]);
  assert.deepEqual(scene.animations[0].fxKeys,clip.fxKeys);
  const changed=applyEdit(scene,{type:'set_duration',animation:clip.id,duration:2});
  assert.equal(changed.animations[0].fxKeys['layer:'+layer.id].progress[1].time,1.5);
});

test('linked effects reject deeper nesting and editable copies of keyed materials atomically',()=>{
  const {scene,clip}=fixture(),parent=newAsset('effect','宿主',320,240,null,{rootKind:'group'}),target=parent.animations[0];
  target.name='连击';
  const id=addSceneResource(parent,scene,{id:'arc'}),before=structuredClone(parent);
  assert.throws(()=>insertEffect(parent,scene,{parent:'root',clipId:target.id,sourceClip:clip.id,x:30,y:40}),/连击.*横扫.*月牙弧面.*参数轨道/);
  assert.deepEqual(parent,before);
  instantiateScene(parent,id,{clipId:target.id,useClipTrack:true});
  assert.doesNotThrow(()=>assertGodotExportSupported(parent));
  const outer=newAsset('effect','外层',320,240,null,{rootKind:'group'});
  const empty=structuredClone(outer);
  assert.throws(()=>addSceneResource(outer,parent),/只?支持一层链接/);
  assert.deepEqual(outer,empty);
});

test('two linked arcs retain independent clocks, tint, texture and keys through folder reopen and native export',async t=>{
  const {scene:source,layer,clip}=fixture();
  source.fxMaterials.gold.mainTexture='iris';
  source.fxMaterials.gold.color='#ffffff';
  source.fxMaterials.gold.mainSpeedX=.4;
  clip.fxKeys['layer:'+layer.id].intensity=[{time:0,value:1},{time:1,value:3}];
  const scene=newAsset('effect','复用',620,300,null,{rootKind:'group'});
  scene.animations[0].duration=2;
  const leftSocket=addNode(scene,'group','root','左挂点','left',120,150);
  const rightSocket=addNode(scene,'group','root','右挂点','right',480,150);
  let project=createProject(source,{assetId:'source'});
  project=addPreset(project,scene,{assetId:'stage'});
  let draft=structuredClone(project.documents.stage.scene);
  const id=addSceneResource(draft,source,{id:'source_fade'});
  draft.sceneLibrary[id].projectAssetId='source';
  refreshSceneInstances(draft);
  const left=instantiateScene(draft,id,{parent:leftSocket.id,clipTrack:{start:.1,speed:.5}});
  const right=instantiateScene(draft,id,{parent:rightSocket.id,clipTrack:{start:.35,offset:.15,speed:1.5,mode:'independent'}});
  setSceneFxOverride(draft,left,'color','#00ffff');
  setSceneFxOverride(draft,left,'intensity',.5);
  setSceneFxOverride(draft,right,'color','#ff8888');
  setSceneFxOverride(draft,right,'intensity',2);
  project=saveDocument(updateDocument(project,'stage',{scene:draft}),'stage');
  const changed=structuredClone(project.documents.source.scene);
  changed.fxMaterials.gold.color='#eebbff';
  changed.textures.iris=texture('purple');
  project=saveDocument(updateDocument(project,'source',{scene:changed}),'source');
  assert.equal(project.documents.stage.dirty,false);

  const root=await realpath(await mkdtemp(join(tmpdir(),'kuro-child-fx-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await (await openFolderStore(root,{create:true})).save(folderDelta(project));
  draft=(await (await openFolderStore(root)).load()).project.assets.stage.scene;
  const rootClip=draft.animations[0];
  const derived=[left,right].map(id=>draft.layers.find(item=>item.instanceOwner===id));
  assert.deepEqual(derived.map(item=>item.fxInstance),[{color:'#00ffff',intensity:.5},{color:'#ff8888',intensity:2}]);
  const frame=samplePose(draft,rootClip,.6)[surfaceFrame].linked;
  compare(derived.map(item=>frame.get(item.id).fx.time),[.25,.525]);
  assert.equal(draft.animations[0].fxKeys,undefined);
  for(const item of derived){
    const material=draft.fxMaterials[item.fxMaterial.id];
    assert.equal(material.color,'#eebbff');
    assert.equal(draft.textures[material.mainTexture].src,changed.textures.iris.src);
  }
  assert.deepEqual(godotExportDiagnostics(draft),[]);
  const runtime=exportRuntime(draft);
  for(const [i,sub] of Object.values(runtime.subClips).entries())assert.ok(sub.fxKeys['layer:'+derived[i].id].intensity);
  const runtimeFile=await readFile(new URL('../runtime/godot/motion_player.gd',import.meta.url));
  await nativeCheck(t,{'motion_player.gd':runtimeFile,'motion.json':runtime},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 assert(p.play_animation(${JSON.stringify(rootClip.id)}) == OK)
 p.seek_time(0.6)
 var samples = []
 for id in ${JSON.stringify(derived.map(item=>item.id))}:
  var node = p._layer_nodes[id]
  var mat = node.material
  var tint = mat.get_shader_parameter("tint")
  samples.append({"intensity":mat.get_shader_parameter("intensity"),"tint":[tint.x,tint.y,tint.z],"geometry":mat.get_shader_parameter("geometry"),
   "uv":mat.get_shader_parameter("main_uv_transform").z,"texture":mat.get_shader_parameter("has_main"),"triangles":node.polygons.size()})
 print("RESULT ",JSON.stringify(samples))
 p.free()
 quit()
`,result=>compare(result,[
    {intensity:.75,tint:[0,187/255,1],geometry:1,uv:.1,texture:true,triangles:2*layer.fxArc.segments-2},
    {intensity:4.1,tint:[238/255,100/255,136/255],geometry:1,uv:.21,texture:true,triangles:2*layer.fxArc.segments-2}
  ]));
});

test('local static copy remaps shared material and source/override texture IDs without altering the source',()=>{
  const {scene,clip}=fixture(),parent=newAsset('effect','宿主',320,240,null,{rootKind:'group'});
  delete clip.fxKeys;
  const emitter=addNode(scene,'emitter','root','碎屑','sparks',10,20);
  emitter.fxMaterial={id:'gold',overrides:{mainTexture:'iris'}};
  parent.textures.fx_grain=texture('green');
  parent.fxMaterials={fx_gold:{name:'已有材质'}};
  const before=structuredClone(scene);
  insertEffect(parent,scene,{parent:'root',clipId:parent.animations[0].id,sourceClip:clip.id,x:30,y:40});
  assert.deepEqual(validateProject(parent),[]);
  const arc=parent.layers.find(l=>l.fxArc),sparks=parent.bones.find(n=>n.kind==='emitter');
  assert.equal(arc.fxMaterial.id,sparks.fxMaterial.id);
  assert.notEqual(arc.fxMaterial.id,'fx_gold');
  assert.equal(arc.fxMaterial.overrides.maskTexture,sparks.fxMaterial.overrides.mainTexture);
  const grain=parent.fxMaterials[arc.fxMaterial.id].noiseTexture;
  assert.notEqual(grain,'fx_grain');
  assert.equal(parent.textures[grain].src,scene.textures.grain.src);
  assert.deepEqual(scene,before);
});

test('runtime and Bank reject a missing material texture and identify bad FX parameter keys',async()=>{
  const {scene,clip,layer}=fixture();
  const data=exportRuntime(scene),bad=structuredClone(scene);
  delete bad.textures.grain;
  assert.throws(()=>exportRuntime(bad),/月牙弧面.*横扫.*金白.*noiseTexture.*grain/);
  assert.throws(()=>assertGodotExportSupported(bad),/无法导出.*noiseTexture.*grain/);
  delete data.textures.iris;
  await assert.rejects(buildMotionBank(data),/月牙弧面.*maskTexture.*iris/);
  clip.fxKeys['layer:'+layer.id].progress[0].curve=[2,0,1,1];
  assert.throws(()=>exportRuntime(scene),/横扫.*月牙弧面.*progress/);
});

test('a new FX binding rejects visible legacy base material even with neutral FX defaults',()=>{
  const {scene,layer,node,clip}=fixture();
  delete layer.fxArc;delete layer.fxMaterial;delete clip.fxKeys;
  layer.name='横切贴图';node.name='武器图片';
  scene.fxMaterials.gold={name:'中性材质'};
  layer.material=[1,.7,1,0,0,0];
  assert.deepEqual(validateProject(scene),[]);
  assert.deepEqual(exportRuntime(scene).layers[0].material,layer.material);

  layer.fxMaterial={id:'gold',overrides:{alpha:1,color:'#FFFFFF'}};
  const [issue]=godotExportDiagnostics(scene);
  assert.equal(issue.code,'invalid-fx-material-conflict');
  assert.equal(issue.nodeId,node.id);
  assert.equal(issue.layerId,layer.id);
  const message=/武器图片.*横切贴图.*基础材质.*所有动作.*清除旧图片材质.*解除引用/;
  assert.throws(()=>createProject(scene),message);
  assert.throws(()=>exportRuntime(scene),message);

  layer.material=[1,1,1,0,0,0];
  clip.materials={[layer.id]:[{time:0,values:[1,1,1,0,0,0],step:true}]};
  assert.deepEqual(validateProject(scene),[]);
  assert.deepEqual(exportRuntime(scene).animations[0].materials,clip.materials);
});

test('recording a non-neutral legacy key on an FX image rejects the named action atomically',async()=>{
  const {scene,layer,node,clip}=fixture();
  delete layer.fxArc;
  const p=createProject(scene,{assetId:'slash'}),change=structuredClone(clip);
  change.materials={[layer.id]:[{time:0,values:[1,1,1,0,0,0]},{time:.5,values:[1,1,1,.2,0,0]}]};
  const diagnostic=/月牙弧面.*动作「横扫」.*旧图片材质与特效材质.*参数键/;
  assert.throws(()=>updateDocument(p,'slash',{recordedAnimation:change}),diagnostic);
  assert.equal(p.documents.slash.scene.animations[0].materials,undefined);

  const runtime=exportRuntime(scene);
  runtime.animations[0].materials=change.materials;
  const [issue]=godotExportDiagnostics(runtime);
  assert.equal(issue.nodeId,node.id);
  assert.equal(issue.animationId,clip.id);
  await assert.rejects(buildMotionBank(runtime),diagnostic);
});

test('a procedural arc rejects a legacy image key even without a shared material reference',()=>{
  const {scene,layer,clip}=fixture();
  delete layer.fxMaterial;delete clip.fxKeys;
  clip.materials={[layer.id]:[{time:0,values:[1,.5,1,0,0,0]}]};
  assert.throws(()=>exportRuntime(scene),/月牙弧面.*动作「横扫」.*清除弧面图层的旧图片材质/);
  clip.materials[layer.id][0].values=[1,1,1,0,0,0];
  assert.deepEqual(validateProject(scene),[]);
});

test('folder save/reopen and Bank retain the FX layout, curves, and relocatable texture objects',async t=>{
  const {scene,layer,clip}=fixture();
  const root=await realpath(await mkdtemp(join(tmpdir(),'kuro-fx81-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store=await openFolderStore(root,{create:true}),project=createProject(scene,{assetId:'sweep'});
  await store.save(folderDelta(project));
  const file=await store.resolveItem({kind:'preset',id:'sweep'});
  const manifest=JSON.parse(await readFile(file,'utf8'));
  const diskTexture=await store.resolveItem({kind:'texture',sourceAssetId:'sweep',textureId:'grain'});
  assert.equal(manifest.data.textures.grain.src.$kuroImage,basename(diskTexture));
  assert.match(basename(diskTexture),/^[a-f0-9]{64}\.png$/);
  const reopened=(await (await openFolderStore(root)).load()).project.assets.sweep.scene;
  assert.deepEqual(reopened.fxMaterials,scene.fxMaterials);
  assert.deepEqual(reopened.layers.find(l=>l.id===layer.id).fxMaterial,layer.fxMaterial);
  assert.deepEqual(reopened.animations[0].fxKeys,clip.fxKeys);
  assert.deepEqual(reopened.textures.grain,scene.textures.grain);
  const bank=await buildMotionBank(exportRuntime(reopened)),decode=bytes=>JSON.parse(new TextDecoder().decode(bytes));
  assert.deepEqual(decode(bank.objects.get(bank.manifest.layout)).fxMaterials,scene.fxMaterials);
  assert.deepEqual(decode(bank.objects.get(bank.manifest.animations[0].hash)).fxKeys,clip.fxKeys);
  for(const id of ['iris','grain']){
    const hash=bank.manifest.textures.find(row=>row.id===id).hash;
    assert.ok(bankEntries(bank).some(entry=>entry.name===`motion_bank/objects/${hash}.kmo`));
    assert.equal(new TextDecoder().decode(bank.objects.get(hash)),scene.textures[id].src);
  }
});

test('project material links track saved source values and textures across scenes and reopen',async t=>{
  const source=fixture().scene;
  let project=createProject(source,{assetId:'source'});
  for(const name of ['a','b','copy']){
    const scene=newAsset('effect',name,320,240,null,{rootKind:'group'});
    const layer=addArc(scene).layer;
    const id=name==='copy'?copyMaterialSource(scene,source,'gold'):linkFxMaterial(scene,'source',source,'gold');
    layer.fxMaterial={id,overrides:name==='a'?{color:'#0088ff'}:name==='b'?{intensity:.6}:{}};
    project=addPreset(project,scene,{assetId:name,open:name==='a'});
  }
  const draft=structuredClone(project.documents.source.scene);
  draft.fxMaterials.gold.color='#ff6600';draft.textures.grain=texture('green');
  project=updateDocument(project,'source',{scene:draft});
  assert.equal(sampleFxMaterial(project.assets.b.scene,project.assets.b.scene.layers[0].fxMaterial).color,'#ffcc80');
  project=saveDocument(project,'source');
  const a=project.assets.a.scene,b=project.assets.b.scene,copy=project.assets.copy.scene;
  assert.equal(project.documents.a.dirty,false);
  assert.equal(sampleFxMaterial(a,a.layers[0].fxMaterial).color,'#0088ff');
  assert.equal(sampleFxMaterial(b,b.layers[0].fxMaterial).color,'#ff6600');
  assert.equal(sampleFxMaterial(b,b.layers[0].fxMaterial).intensity,.6);
  assert.equal(sampleFxMaterial(copy,copy.layers[0].fxMaterial).color,'#ffcc80');
  assert.equal(a.textures[a.fxMaterials[a.layers[0].fxMaterial.id].noiseTexture].src,draft.textures.grain.src);
  assert.deepEqual(projectAssetLocations(project,'source').map(row=>[row.assetId,row.materialId]).sort(),[['a','gold'],['b','gold']]);
  assert.ok(!materialItems(project,project.documents.a.scene).some(row=>row.active));
  delete project.documents.source;
  project.openTabIds=project.openTabIds.filter(id=>id!=='source');
  assert.throws(()=>removeProjectAsset(project,'source'),/仍在使用/);
  const runtime=exportRuntime(a);
  assert.equal(runtime.fxMaterialLinks,undefined);
  assert.equal(runtime.textures[runtime.fxMaterials[a.layers[0].fxMaterial.id].noiseTexture].src,draft.textures.grain.src);

  const root=await realpath(await mkdtemp(join(tmpdir(),'kuro-fxlinks-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await (await openFolderStore(root,{create:true})).save(folderDelta(project));
  const reopened=(await (await openFolderStore(root)).load()).project;
  assert.deepEqual(reopened.assets.b.scene.fxMaterialLinks,b.fxMaterialLinks);
  assert.equal(sampleFxMaterial(reopened.assets.b.scene,b.layers[0].fxMaterial).color,'#ff6600');
  assert.equal(reopened.documents.a.dirty,false);

  const missing=structuredClone(reopened);
  delete missing.assets.source;
  const orphan=refreshProjectReferences(missing).assets.a.scene;
  const issue=godotExportDiagnostics(orphan).find(row=>row.code==='invalid-fx-project-material');
  assert.deepEqual([issue.nodeId,issue.layerId,issue.materialId],[a.layers[0].bone,a.layers[0].id,'gold']);
  assert.throws(()=>exportRuntime(orphan),/缺少源 source \/ gold/);
});

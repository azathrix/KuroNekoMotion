import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset, addNode, addImageNode} from '../dist/asset-model.js';
import {addSceneResource, instantiateScene, openSceneResource, validateSceneCache} from '../dist/scene-model.js';
import {validateProject, samplePose, getLayerVertices} from '../dist/engine.js';
import {createProject, addPreset, openDocument, updateDocument, saveDocument, saveDocumentAs, closeDocument,
  reorderDocuments, createFolder, renameFolder, renameAsset, moveProjectItem, getAssetList, extractBranchPreset,
  instantiateProjectAsset, resolveProjectScene, validateProjectWorkspace, documentSignature} from '../dist/project-model.js';

const copy = value => structuredClone(value);
function scene(name) { return newAsset('generic', name, 400, 300, undefined, {rootKind:'group'}); }
function actor(name = 'Hero') {
  const value = scene(name), rig = addNode(value, 'bone', 'root', 'Chest', 'chest', 200, 150);
  const sprite = addImageNode(value, rig.id, {src:'data:image/png;base64,art', width:20, height:30, name:'Cloth'}, 210, 160);
  value.appearances.damaged = {name:'Damaged', texture:null};
  value.textures.damage = {src:'data:image/png;base64,damage', width:20, height:30};
  value.layers[0].textureOverrides = {damaged:'damage'};
  value.animations[0].tracks.chest = [{time:0, rotation:-20, easing:'bezier', curve:[.2,.1,.7,.9]}, {time:2, rotation:30}];
  return value;
}
const valid = value => assert.deepEqual(validateProjectWorkspace(value), []);

test('publishing a standalone edit preserves the installed document and isolates it from the saved asset',()=>{
  const original=createProject(actor(),{assetId:'hero'}),edit=copy(original.documents.hero.scene);
  edit.animations[0].tracks.chest[0].rotation=12;
  const draft=updateDocument(original,'hero',{scene:edit});
  edit.animations[0].tracks.chest[0].rotation=99;
  const saved=saveDocument(draft),doc=saved.documents.hero;
  assert.equal(doc.scene,draft.documents.hero.scene,'a save need not reinstall or decode the same scene');
  assert.equal(doc.scene.animations[0].tracks.chest[0].rotation,12);
  assert.notEqual(doc.scene.animations[0].tracks.chest,saved.assets.hero.scene.animations[0].tracks.chest);
  assert.equal(original.assets.hero.scene.animations[0].tracks.chest[0].rotation,-20);
  assert.equal(doc.dirty,false);valid(saved);
  const invalid=copy(saved);invalid.documents.hero.scene.animations[0].tracks.chest[0].rotation=77;
  assert.match(validateProjectWorkspace(invalid)[0],/修改状态/);
});

test('fingerprinting a linked scene is read-only, including alias IDs and property tracks',()=>{
  let p=addPreset(createProject(actor(),{assetId:'hero'}),scene('Room'),{assetId:'room'});
  p=instantiateProjectAsset(p,'room','hero',{x:35,y:55}).project;
  const doc=p.documents.room.scene,before=copy(doc);
  const freeze=x=>{if(!x||typeof x!=='object'||Object.isFrozen(x))return;Object.freeze(x);Object.values(x).forEach(freeze);};
  freeze(doc);assert.equal(documentSignature(doc),p.documents.room.signature);assert.deepEqual(doc,before);
  valid(p);
});

test('folder drops preserve resource IDs, imported file names, open links and descendant paths',()=>{
  let project=createProject(actor(),{assetId:'hero',path:'Actors/Original 2.atelier.json'});
  project=addPreset(project,scene('Room'),{assetId:'room',open:true,path:'Scenes/Room.atelier.json'});
  project=createFolder(project,'Shots/Interior');
  const folder=path=>Object.values(project.folders).find(f=>f.path===path).id;
  const {project:linked,instanceId}=instantiateProjectAsset(project,'room','hero',{x:43,y:85,appearance:'damaged'});
  const moved=moveProjectItem(linked,{projectId:project.id,id:'hero',kind:'preset'},folder('Shots/Interior'));
  const nested=moveProjectItem(moved,{projectId:project.id,id:folder('Shots'),kind:'folder'},folder('Scenes'));
  valid(nested);
  assert.equal(nested.assets.hero.path,'Scenes/Shots/Interior/Original 2.atelier.json');
  assert.equal(nested.folders[folder('Shots/Interior')].path,'Scenes/Shots/Interior');
  assert.equal(nested.assets.hero.revision,linked.assets.hero.revision);
  assert.equal(linked.assets.hero.path,'Actors/Original 2.atelier.json');
  assert.deepEqual(nested.documents,linked.documents);
  const inst=nested.documents.room.scene.bones.find(b=>b.id===instanceId);
  assert.deepEqual([inst.x,inst.y,inst.sceneInstance.appearance],[43,85,'damaged']);
});

test('moving resources rejects stale IDs, collisions, folder recursion and cross-project drops without mutation',()=>{
  let project=createProject(actor(),{assetId:'hero',path:'Actors/Hero.atelier.json'});
  project=addPreset(project,scene('Copy'),{assetId:'other',path:'Hero.atelier.json'});
  project=createFolder(project,'Actors/Child');
  const folder=path=>Object.values(project.folders).find(f=>f.path===path).id;
  const before=copy(project),source={projectId:project.id,id:'hero',kind:'preset'},dir={...source,kind:'folder',id:folder('Actors')};
  assert.throws(()=>moveProjectItem(project,source,'root'),/同名/);
  assert.throws(()=>moveProjectItem(project,source,'stale'),/不存在/);
  assert.throws(()=>moveProjectItem(project,source,dir.id),/已在/);
  assert.throws(()=>moveProjectItem(project,dir,folder('Actors/Child')),/子目录/);
  assert.throws(()=>moveProjectItem(project,dir,dir.id),/自身/);
  assert.throws(()=>moveProjectItem(project,{...dir,id:'root'},dir.id),/可移动/);
  assert.throws(()=>moveProjectItem(project,{...source,kind:'texture'},'root'),/贴图/);
  assert.throws(()=>moveProjectItem(project,{...source,projectId:'another'},'root'),/同一项目/);
  assert.deepEqual(project,before);
});

test('one project owns saved assets while tabs preserve independent drafts, view and undo context', () => {
  const original = actor(), initial = createProject(original, {id:'project', name:'Production', assetId:'hero', path:'Characters/Hero.atelier.json'});
  assert.notEqual(initial.assets.hero.scene, original);
  let project = addPreset(initial, scene('Room'), {assetId:'room', path:'Scenes/Room.atelier.json'});
  const draft = copy(project.documents.hero.scene); draft.layers[0].width = 47;
  project = updateDocument(project, 'hero', {scene:draft, view:{selected:'chest', time:.7, zoom:2}, history:{past:[{label:'Resize'}], future:[]}});
  project = openDocument(project, 'hero'); project = openDocument(project, 'room'); project = openDocument(project, 'hero');
  assert.equal(project.documents.hero.scene.layers[0].width, 47);
  assert.equal(project.assets.hero.scene.layers[0].width, 20);
  assert.equal(project.documents.hero.dirty, true);
  assert.deepEqual(project.documents.hero.view, {selected:'chest', time:.7, zoom:2});
  assert.equal(project.documents.hero.history.past[0].label, 'Resize');
  assert.throws(() => closeDocument(project, 'hero'), /未保存/);
  const saved = saveDocument(project, 'hero');
  assert.equal(saved.assets.hero.scene.layers[0].width, 47); assert.equal(saved.documents.hero.dirty, false);
  assert.equal(initial.assets.hero.scene.layers[0].width, 20, 'older project snapshots are not mutated');
  const reordered = reorderDocuments(saved, ['room','hero']); assert.deepEqual(reordered.openTabIds, ['room','hero']);
  assert.equal(closeDocument(reordered, 'hero').activeDocumentId, 'room'); valid(saved);
});

test('legacy embedded source definitions are adopted with exact cache IDs, including nested and unused sources', () => {
  const leaf = actor('Shared'), middle = scene('Middle'), top = scene('Top');
  addSceneResource(middle, leaf, {id:'leaf_exact'}); instantiateScene(middle, 'leaf_exact', {x:210,y:150});
  addSceneResource(top, middle, {id:'middle_exact'}); instantiateScene(top, 'middle_exact', {x:100,y:80});
  addSceneResource(top, scene('Unused'), {id:'unused_exact'});
  let project = createProject(top, {assetId:'top'});
  assert.equal(Object.keys(project.assets).length, 4);
  const topScene = project.documents.top.scene, keys = Object.keys(top.sceneLibrary);
  assert.deepEqual(Object.keys(topScene.sceneLibrary), keys);
  for (const id of keys) assert.ok(project.assets[topScene.sceneLibrary[id].projectAssetId]);
  const middleId = topScene.sceneLibrary.middle_exact.projectAssetId;
  assert.equal(project.assets[middleId].scene.sceneLibrary.leaf_exact.projectAssetId, topScene.sceneLibrary.leaf_exact.projectAssetId);
  project = updateDocument(project, 'top', {scene:topScene});
  assert.equal(Object.keys(project.assets).length, 4, 'capturing a document does not duplicate sources');
  assert.deepEqual(validateSceneCache(project.documents.top.scene), []); valid(project);
});

test('an old opened source becomes the active project asset without a duplicate of itself or source navigation state', () => {
  const top = scene('Top'); addSceneResource(top, actor('Hero'), {id:'hero_source'});
  const source = openSceneResource(top, 'hero_source'); source.editorSceneResource = 'hero_source';
  const project = createProject(source, {assetId:'hero'});
  assert.equal(project.documents.hero.scene.editorSceneResource, undefined);
  assert.equal(Object.keys(project.assets).length, 1);
  assert.deepEqual(Object.keys(project.documents.hero.scene.sceneLibrary || {}), []); valid(project);
});

test('saving a source updates saved and dirty documents, keeps alias IDs and instance placement/skin/root keys', () => {
  let project = createProject(scene('Room'), {assetId:'room'}); project = addPreset(project, actor(), {assetId:'hero'});
  let inserted = instantiateProjectAsset(project, 'room', 'hero', {x:130,y:210,scale:.8,appearance:'damaged'}); project = inserted.project;
  const first = inserted.instanceId, resource = inserted.resourceId;
  inserted = instantiateProjectAsset(project, 'room', 'hero', {x:310,y:190,scale:1.2}); project = inserted.project;
  const second = inserted.instanceId;
  assert.equal(inserted.resourceId, resource); assert.equal(Object.keys(project.documents.room.scene.sceneLibrary).length, 1);
  let room = copy(project.documents.room.scene);
  room.bones.find(node => node.id === first).setupTransform = {x:15, y:2, rotation:12, sx:1.1, sy:.9};
  room.animations[0].tracks[first] = [{time:0, rotation:4}, {time:2, rotation:18}];
  project = saveDocument(updateDocument(project, 'room', {scene:room}), 'room');
  room = copy(project.documents.room.scene); room.bones.find(node => node.id === second).name = 'Local unsaved name';
  project = updateDocument(project, 'room', {scene:room});
  const staleUndo = copy(room), before = copy(project), hero = copy(project.documents.hero.scene); hero.layers[0].width = 42;
  project = saveDocument(updateDocument(project, 'hero', {scene:hero}), 'hero');
  const current = project.documents.room.scene, root = current.bones.find(node => node.id === first);
  assert.equal(current.sceneLibrary[resource].projectAssetId, 'hero');
  assert.equal(current.sceneLibrary[resource].revision, project.assets.hero.revision);
  assert.equal(root.x, 130); assert.equal(root.y, 210); assert.equal(root.sceneInstance.appearance, 'damaged');
  assert.deepEqual(root.setupTransform, before.documents.room.scene.bones.find(node => node.id === first).setupTransform);
  assert.deepEqual(current.animations[0].tracks[first], room.animations[0].tracks[first]);
  assert.ok(current.layers.filter(layer => layer.instanceOwner === first).every(layer => layer.width === 42));
  assert.equal(current.bones.find(node => node.id === second).name, 'Local unsaved name');
  assert.equal(project.documents.room.dirty, true);
  assert.ok(project.assets.room.scene.layers.every(layer => layer.width === 42), 'saved dependency caches update too');
  assert.ok(resolveProjectScene(project, staleUndo).layers.every(layer => layer.width === 42), 'undo snapshots resolve against current saved source');
  project = saveDocument(project, 'room'); valid(project); assert.equal(project.documents.room.dirty, false);
});

test('source updates rebuild transitive caches without marking a clean parent dirty and without duplicate dependencies', () => {
  let project = createProject(actor('Leaf'), {assetId:'leaf'}); project = addPreset(project, scene('Middle'), {assetId:'middle'}); project = addPreset(project, scene('Top'), {assetId:'top'});
  project = instantiateProjectAsset(project, 'middle', 'leaf', {x:100,y:100}).project; project = saveDocument(project, 'middle');
  project = instantiateProjectAsset(project, 'top', 'middle', {x:200,y:160}).project; project = saveDocument(project, 'top');
  const ids = Object.keys(project.documents.top.scene.sceneLibrary), leaf = copy(project.documents.leaf.scene); leaf.layers[0].width = 63;
  project = saveDocument(updateDocument(project, 'leaf', {scene:leaf}), 'leaf');
  assert.deepEqual(Object.keys(project.documents.top.scene.sceneLibrary), ids);
  assert.ok(project.documents.top.scene.layers.some(layer => layer.width === 63));
  assert.equal(project.documents.middle.dirty, false); assert.equal(project.documents.top.dirty, false); valid(project);
});

test('invalid source edits and cyclic references are atomic and retain all drafts', () => {
  let project = createProject(scene('Room'), {assetId:'room'}); project = addPreset(project, actor(), {assetId:'hero'});
  project = instantiateProjectAsset(project, 'room', 'hero', {x:20,y:30,appearance:'damaged'}).project; project = saveDocument(project, 'room');
  const before = copy(project);
  assert.throws(() => instantiateProjectAsset(project, 'hero', 'room', {x:20,y:30}), /循环/);
  assert.deepEqual(project, before);
  const hero = copy(project.documents.hero.scene); delete hero.appearances.damaged; delete hero.layers[0].textureOverrides.damaged;
  project = updateDocument(project, 'hero', {scene:hero}); const draft = copy(project);
  assert.throws(() => saveDocument(project, 'hero'), /外观/); assert.deepEqual(project, draft);
});

test('save as and folder moves preserve stable asset IDs and instances keep their original source', () => {
  let project = createProject(actor(), {assetId:'hero', path:'Characters/Hero.atelier.json'});
  project = createFolder(project, 'Effects/Slashes');
  project = saveDocumentAs(project, 'hero', {assetId:'variant', name:'Hero Variant', path:'Characters/Hero Variant.atelier.json'});
  assert.notEqual(project.assets.hero.scene.id, project.assets.variant.scene.id);
  const folder = Object.values(project.folders).find(item => item.path === 'Characters');
  project = renameFolder(project, folder.id, 'Actors');
  assert.equal(project.assets.hero.path, 'Actors/Hero.atelier.json');
  project = renameAsset(project, 'variant', {name:'Hero Blue'});
  assert.equal(project.assets.variant.path, 'Actors/Hero Blue.atelier.json');
  assert.deepEqual(getAssetList(project, {folder:folder.id}).map(asset => asset.id).sort(), ['hero','variant']);
  assert.equal(getAssetList(project, {query:'Blue'})[0].id, 'variant'); valid(project);
  assert.throws(() => renameAsset(project, 'hero', {path:'../Outside.atelier.json'}), /路径/);
  assert.throws(() => renameAsset(project, 'hero', {path:project.assets.variant.path}), /已存在/);
});

test('branch extraction preserves animated world vertices, skin variants and only selected visuals', () => {
  const source = actor(), root = source.bones[0]; root.setupTransform = {x:11,y:8,rotation:17,sx:1.2,sy:.8};
  source.animations[0].tracks.root = [{time:0,x:5,rotation:-8},{time:2,x:18,rotation:25}];
  const unrelated = addImageNode(source, 'root', {src:'data:image/png;base64,background',width:5,height:5,name:'Other'},20,30);
  const selected = source.layers[0], before = copy(source);
  const extracted = extractBranchPreset(source, [selected.bone], {name:'Cloth preset',id:'cloth'});
  assert.deepEqual(source, before); assert.equal(extracted.layers.length, 1);
  assert.ok(!extracted.bones.some(node => node.id === unrelated.id));
  assert.ok(extracted.textures.damage); assert.equal(extracted.layers[0].textureOverrides.damaged, 'damage');
  for (const time of [0,.25,.9,1.4,2]) {
    const original = getLayerVertices(source, samplePose(source, 'idle', time), selected);
    const actual = getLayerVertices(extracted, samplePose(extracted, 'idle', time), extracted.layers[0]);
    for (let index = 0; index < original.length; index++) { assert.ok(Math.abs(original[index].x - actual[index].x) < 1e-8); assert.ok(Math.abs(original[index].y - actual[index].y) < 1e-8); }
  }
  assert.deepEqual(validateProject(extracted), []);
});

test('branch extraction refuses escaping skin weights and incomplete contact chains instead of silently dropping them', () => {
  const source = actor(), outside = addNode(source, 'bone', 'root', 'Outside', 'outside', 50,50), layer = source.layers[0];
  layer.skin = {cols:2,rows:2,weights:Array.from({length:9}, () => [{bone:outside.id,weight:1}])};
  assert.throws(() => extractBranchPreset(source, [layer.bone]), /分支外骨骼/);
  delete layer.skin;
  source.rig = {chains:{partial:{upper:'chest',lower:outside.id,end:layer.bone}}};
  assert.throws(() => extractBranchPreset(source, [layer.bone]), /完整骨骼链/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset, addImageNode} from '../dist/asset-model.js';
import {addSceneResource, instantiateScene} from '../dist/scene-model.js';
import {createProject, createDocument, activateDocument, addPreset, openDocument, updateDocument, saveDocument, saveDocumentAs,
  closeDocument, instantiateProjectAsset, getDocumentForAsset, normalizeProjectWorkspace, validateProjectWorkspace} from '../dist/project-model.js';
import {projectTabItems, projectAssetItems} from '../dist/project-ui.js';

const copy=value=>structuredClone(value);
const scene=name=>newAsset('generic',name,400,300,undefined,{rootKind:'node'});
function imageScene(name='Hero'){
  const result=scene(name);addImageNode(result,'root',{src:'data:image/png;base64,art',width:20,height:30,name:'Art'},100,100);return result;
}
const valid=project=>assert.deepEqual(validateProjectWorkspace(project),[]);
function v1(project){
  const result=copy(project);result.version=1;result.activeAssetId=result.activeDocumentId;delete result.activeDocumentId;
  for(const document of Object.values(result.documents))delete document.id;
  return result;
}

test('three editable scratch tabs create no asset or directory and use document IDs throughout',()=>{
  let project=createProject(undefined,{id:'production'});valid(project);
  for(const id of ['draft1','draft2','draft3'])project=createDocument(project,scene(id),{documentId:id,suggestedFolder:'Characters/New'});
  assert.deepEqual(Object.keys(project.assets),[]);assert.deepEqual(Object.keys(project.folders),['root']);
  assert.deepEqual(project.openTabIds,['draft1','draft2','draft3']);assert.equal(project.activeDocumentId,'draft3');
  for(const id of project.openTabIds){const doc=project.documents[id];assert.equal(doc.id,id);assert.equal(doc.assetId,null);assert.equal(doc.savedSignature,null);assert.equal(doc.dirty,true);}
  assert.deepEqual(projectAssetItems(project),[]);
  const tabs=projectTabItems(project);assert.equal(tabs.length,3);assert.ok(tabs.every(tab=>tab.unsaved&&tab.dirty&&!tab.path));
  project=activateDocument(project,'draft1');assert.equal(project.activeDocumentId,'draft1');valid(project);
});

test('first save requires a path, binds the existing document, and reopening the resource selects that exact tab',()=>{
  let project=createDocument(createProject(),imageScene(),{documentId:'draft'});
  project=updateDocument(project,'draft',{view:{time:.4,selected:'root'},history:{past:[{label:'Edit'}],future:[]}});
  const before=copy(project);assert.throws(()=>saveDocument(project,'draft'),/首次保存/);assert.deepEqual(project,before);
  project=saveDocument(project,'draft',{assetId:'hero',name:'Named Hero',path:'Characters/Hero.atelier.json'});
  assert.deepEqual(project.openTabIds,['draft']);assert.equal(project.activeDocumentId,'draft');
  assert.equal(project.documents.draft.id,'draft');assert.equal(project.documents.draft.assetId,'hero');assert.equal(project.documents.draft.dirty,false);
  assert.deepEqual(project.documents.draft.view,before.documents.draft.view);assert.deepEqual(project.documents.draft.history,before.documents.draft.history);
  assert.equal(project.assets.hero.name,'Named Hero');assert.equal(project.assets.hero.scene.name,'Named Hero');
  project=createDocument(project,scene('Other'),{documentId:'other'});
  project=openDocument(project,'hero');assert.equal(project.activeDocumentId,'draft');assert.deepEqual(project.openTabIds,['draft','other']);
  assert.equal(getDocumentForAsset(project,'hero').id,'draft');valid(project);
});

test('first Save As binds one document, path collisions are atomic, and discarding a fresh draft leaves no resource',()=>{
  let project=createProject(imageScene(),{assetId:'existing',path:'Characters/Hero.atelier.json'});
  project=createDocument(project,scene('Unsaved'),{documentId:'draft'});const before=copy(project);
  assert.throws(()=>saveDocumentAs(project,'draft',{assetId:'copy',path:'Characters/Hero.atelier.json'}),/已存在/);assert.deepEqual(project,before);
  assert.throws(()=>closeDocument(project,'draft'),/未保存/);
  const discarded=closeDocument(project,'draft',{discard:true});assert.deepEqual(discarded.assets,before.assets);assert.deepEqual(discarded.folders,before.folders);assert.equal(discarded.documents.draft,undefined);
  project=saveDocumentAs(project,'draft',{assetId:'copy',name:'Copy',path:'Copies/Copy.atelier.json'});
  assert.equal(project.activeDocumentId,'draft');assert.equal(project.documents.draft.assetId,'copy');assert.equal(project.openTabIds.length,2);assert.equal(project.documents.draft.dirty,false);valid(project);
});

test('a draft instantiates saved resources; source edits and resource metadata become visible only on save',()=>{
  let project=createProject(imageScene(),{assetId:'hero'});
  project=createDocument(project,scene('Draft room'),{documentId:'draft'});
  const inserted=instantiateProjectAsset(project,'draft','hero',{x:120,y:80});project=inserted.project;
  assert.equal(project.documents.draft.assetId,null);assert.deepEqual(Object.keys(project.assets),['hero']);
  const edited=copy(project.documents.hero.scene);edited.layers[0].width=77;addImageNode(edited,'root',{src:'data:image/png;base64,other',width:10,height:10,name:'Other'},10,10);
  project=updateDocument(project,'hero',{scene:edited});
  assert.equal(projectAssetItems(project).find(item=>item.id==='hero').nodeCount,2);
  assert.equal(project.documents.draft.scene.layers.find(layer=>layer.instanceOwner===inserted.instanceId).width,20);
  assert.equal(project.assets.hero.scene.layers[0].width,20);
  project=saveDocument(project,'hero');
  assert.equal(projectAssetItems(project).find(item=>item.id==='hero').nodeCount,3);
  assert.equal(project.documents.draft.scene.layers.find(layer=>layer.instanceOwner===inserted.instanceId).width,77);assert.equal(project.documents.draft.dirty,true);
  project=saveDocument(project,'draft',{assetId:'room',path:'Scenes/Room.atelier.json'});
  assert.equal(project.assets.room.scene.sceneLibrary[inserted.resourceId].projectAssetId,'hero');assert.equal(project.documents.draft.id,'draft');valid(project);
});

test('embedded imported sources stay inside the draft until its first explicit save',()=>{
  const room=scene('Imported room'),source=imageScene();addSceneResource(room,source,{id:'embedded'});instantiateScene(room,'embedded',{x:80,y:100});
  let project=createDocument(createProject(),room,{documentId:'draft'});
  project=updateDocument(project,'draft',{scene:copy(project.documents.draft.scene),view:{time:.2}});
  assert.deepEqual(Object.keys(project.assets),[]);assert.equal(project.documents.draft.scene.sceneLibrary.embedded.projectAssetId,undefined);valid(project);
  const before=copy(project);const discarded=closeDocument(project,'draft',{discard:true});assert.deepEqual(discarded.assets,{});assert.equal(Object.keys(discarded.documents).length,0);assert.deepEqual(project,before);
  project=saveDocument(project,'draft',{assetId:'room',path:'Scenes/Imported room.atelier.json'});
  assert.equal(Object.keys(project.assets).length,2);const sourceId=project.assets.room.scene.sceneLibrary.embedded.projectAssetId;
  assert.ok(project.assets[sourceId]);assert.equal(project.assets[sourceId].scene.layers[0].width,20);assert.equal(project.documents.draft.assetId,'room');valid(project);
});

test('v1 migration keeps saved edits and turns an unreferenced open untitled resource into a recoverable draft',()=>{
  let project=createProject(imageScene('Saved'),{assetId:'saved'});project=addPreset(project,imageScene('Untitled'),{assetId:'untitled',path:'Scratch/Untitled.atelier.json'});
  const savedEdit=copy(project.documents.saved.scene);savedEdit.layers[0].width=41;project=updateDocument(project,'saved',{scene:savedEdit,view:{time:.8}});
  const legacy=v1(project);legacy.assets.untitled.untitled=true;legacy.documents.untitled.dirty=true;
  const before=copy(legacy),migrated=normalizeProjectWorkspace(legacy);
  assert.deepEqual(legacy,before);assert.equal(migrated.version,2);assert.equal(migrated.activeDocumentId,'untitled');assert.equal(migrated.activeAssetId,undefined);
  assert.equal(migrated.assets.untitled,undefined);assert.equal(migrated.documents.untitled.assetId,null);assert.equal(migrated.documents.untitled.suggestedFolder,'Scratch');assert.equal(migrated.documents.untitled.dirty,true);
  assert.deepEqual(migrated.documents.untitled.scene,legacy.documents.untitled.scene);
  assert.equal(migrated.documents.saved.scene.layers[0].width,41);assert.equal(migrated.assets.saved.scene.layers[0].width,20);assert.deepEqual(migrated.documents.saved.view,{time:.8});assert.equal(migrated.documents.saved.dirty,true);
  assert.strictEqual(normalizeProjectWorkspace(migrated),migrated);valid(migrated);
});

test('migration retains referenced or closed legacy untitled resources so existing content cannot disappear',()=>{
  let project=createProject(imageScene('Referenced'),{assetId:'source'});project=addPreset(project,scene('Room'),{assetId:'room'});
  project=instantiateProjectAsset(project,'room','source',{x:50,y:50}).project;project=saveDocument(project,'room');
  project=addPreset(project,imageScene('Closed'),{assetId:'closed',open:false});
  const legacy=v1(project);legacy.assets.source.untitled=true;legacy.documents.source.dirty=true;legacy.assets.closed.untitled=true;
  const migrated=normalizeProjectWorkspace(legacy);assert.ok(migrated.assets.source);assert.ok(migrated.assets.closed);assert.equal(migrated.documents.source.assetId,'source');
  assert.equal(migrated.assets.source.untitled,undefined);assert.equal(migrated.assets.closed.untitled,undefined);assert.equal(migrated.assets.closed.scene.layers[0].width,20);valid(migrated);
});

test('migration refuses inconsistent legacy status and v2 validation catches duplicate resource bindings',()=>{
  const project=createProject(imageScene(),{assetId:'hero'}),legacy=v1(project);legacy.documents.hero.dirty=true;
  assert.throws(()=>normalizeProjectWorkspace(legacy),/修改状态不一致/);
  const duplicate=copy(project);duplicate.documents.other={...copy(duplicate.documents.hero),id:'other'};duplicate.openTabIds.push('other');
  assert.match(validateProjectWorkspace(duplicate)[0],/同一资源/);
});

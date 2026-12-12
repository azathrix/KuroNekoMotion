import test from 'node:test';
import assert from 'node:assert/strict';
import {projectTabItems,reorderProjectTabs,projectFolderTrail,projectFolderRows,projectAssetItems,projectFolderItems} from '../dist/project-ui.js';

const scene=(type='generic',nodes=1,animations=1)=>({
  bones:Array.from({length:nodes},(_,i)=>({id:'n'+i,parent:i?'n0':null,...(!i?{preset:{type}}:{})})),
  animations:Array.from({length:animations},(_,i)=>({id:'a'+i})),canvas:{width:640,height:480}
});
function fixture(){
  return {id:'production',name:'演出项目',folders:{
    root:{id:'root',path:'',name:'资源',parentId:null},
    actors:{id:'actors',path:'Characters',name:'角色',parentId:'root'},
    skins:{id:'skins',path:'Characters/Skins',name:'外观',parentId:'actors'},
    sibling:{id:'sibling',path:'Characters2',name:'其他角色',parentId:'root'},
    scenes:{id:'scenes',path:'Scenes',name:'场景',parentId:'root'}
  },assets:{
    hero:{id:'hero',kind:'preset',path:'Characters/Hero.atelier.json',name:'Hero',scene:scene('character',2,1)},
    cloth:{id:'cloth',kind:'preset',path:'Characters/Skins/Cloth.atelier.json',name:'Cloth',scene:scene('generic')},
    other:{id:'other',kind:'preset',path:'Characters2/Hero.atelier.json',name:'Hero Two',scene:scene('character')},
    room:{id:'room',kind:'preset',path:'Scenes/Room.atelier.json',name:'Room',scene:scene('scene')},
    spell:{id:'spell',kind:'preset',path:'Spell.atelier.json',name:'Spell',scene:scene('effect')}
  },documents:{hero:{assetId:'hero',scene:scene('character',4,3),dirty:true},room:{assetId:'room',scene:scene('scene'),dirty:false}},openTabIds:['hero','room'],activeAssetId:'hero'};
}

test('UI selectors render an unopened project without inventing folders or resources',()=>{
  assert.deepEqual(projectTabItems(null),[]);
  assert.deepEqual(projectFolderRows(null),[]);
  assert.deepEqual(projectFolderTrail(null,'root'),[]);
  assert.deepEqual(projectAssetItems(null),[]);
  assert.deepEqual(projectFolderItems(null,'root'),[]);
});

test('tabs follow document order and dirty state, use stable IDs, and omit missing assets',()=>{
  const project=fixture();project.openTabIds=['room','missing','hero'];
  const tabs=projectTabItems(project);
  assert.deepEqual(tabs.map(tab=>tab.id),['room','hero']);
  assert.deepEqual(tabs.map(tab=>tab.active),[false,true]);
  assert.deepEqual(tabs.map(tab=>tab.dirty),[false,true]);
  assert.equal(tabs[1].path,'Characters/Hero.atelier.json');
  project.documents.hero.scene.bones[0].preset.type='effect';
  assert.equal(projectTabItems(project)[1].type,'effect','unsaved root role is reflected');
});

test('drag reorder supports either edge without changing the original tab order',()=>{
  const ids=Object.freeze(['hero','room','spell','cloth']);
  assert.deepEqual(reorderProjectTabs(ids,'hero','spell'),['room','hero','spell','cloth']);
  assert.deepEqual(reorderProjectTabs(ids,'hero','spell',true),['room','spell','hero','cloth']);
  assert.deepEqual(reorderProjectTabs(ids,'cloth','hero'),['cloth','hero','room','spell']);
  assert.deepEqual(reorderProjectTabs(ids,'unknown','hero'),ids);
  assert.deepEqual(reorderProjectTabs(ids,'hero','hero'),ids);
  assert.deepEqual(ids,['hero','room','spell','cloth']);
});

test('folder tree uses declared hierarchy and expansion, while breadcrumbs keep every ancestor',()=>{
  const project=fixture();
  assert.deepEqual(projectFolderRows(project).map(row=>row.id),['root']);
  const rootOnly=projectFolderRows(project,new Set(['root']));
  assert.equal(rootOnly.length,4);
  assert.equal(rootOnly.some(row=>row.id==='skins'),false);
  assert.equal(rootOnly.find(row=>row.id==='actors').hasChildren,true);
  const expanded=projectFolderRows(project,new Set(['root','actors']));
  assert.equal(expanded.find(row=>row.id==='skins').depth,2);
  assert.deepEqual(projectFolderTrail(project,'skins').map(folder=>folder.id),['root','actors','skins']);
  assert.deepEqual(projectFolderTrail(project,'unknown'),[]);
});

test('directory listing shows direct contents and search traverses only that directory subtree',()=>{
  const project=fixture();
  assert.deepEqual(projectFolderItems(project,'actors').map(item=>item.id),['skins','hero']);
  const root=projectFolderItems(project,'root');
  assert.equal(root.filter(item=>item.kind==='folder').length,3);
  assert.deepEqual(root.filter(item=>item.kind!=='folder').map(item=>item.id),['spell']);
  assert.deepEqual(projectFolderItems(project,'actors',{query:'cloth'}).map(item=>item.id),['cloth']);
  assert.deepEqual(projectFolderItems(project,'actors',{query:'hero'}).map(item=>item.id),['hero'],'Characters2 is not part of Characters');
  assert.deepEqual(projectFolderItems(project,'skins',{query:'hero'}),[]);
});

test('current document counts and actual source texture descriptors coexist without fake assets',()=>{
  const project=fixture(),before=structuredClone(project),texture={id:'texture:hero:cloth',kind:'texture',name:'Cloth.png',path:'Characters/Cloth.png',src:'data:image/png;base64,real',width:128,height:256,sourceAssetId:'hero',textureId:'cloth'};
  const items=projectAssetItems(project,[texture]);
  assert.equal(items.length,6);
  const hero=items.find(item=>item.id==='hero'),image=items.find(item=>item.id===texture.id);
  assert.equal(hero.nodeCount,4);assert.equal(hero.animationCount,3);assert.equal(hero.projectAsset,true);
  assert.equal(image.folderId,'actors');assert.equal(image.sourceAssetId,'hero');assert.equal(image.textureId,'cloth');assert.equal(image.projectAsset,false);assert.equal(image.width,128);
  assert.deepEqual(projectFolderItems(project,'actors',{kind:'texture',extras:[texture]}).map(item=>item.id),['skins',texture.id]);
  assert.deepEqual(project,before,'navigation does not mutate scene or project data');
});

test('actual resource metadata can enrich an existing item without duplication or losing project ownership',()=>{
  const project=fixture(),items=projectAssetItems(project,[{id:'hero',kind:'preset',thumbnail:'data:image/png;base64,thumb'},null,{id:3,kind:'texture'}]);
  assert.equal(items.length,Object.keys(project.assets).length);
  const hero=items.find(item=>item.id==='hero');
  assert.equal(hero.projectAsset,true);assert.equal(hero.thumbnail,'data:image/png;base64,thumb');assert.equal(hero.name,'Hero');
  assert.equal(hero.nodeCount,4);assert.equal(hero.folderId,'actors');
});

test('list sorting is numeric, reversible, and keeps folders first for navigation',()=>{
  const project=fixture();project.assets.hero.name='Actor 10';
  project.assets.hero2={id:'hero2',kind:'preset',name:'Actor 2',path:'Characters/Actor2.atelier.json',scene:scene('character')};
  const asc=projectFolderItems(project,'actors'),desc=projectFolderItems(project,'actors',{direction:'descending'});
  assert.deepEqual(asc.map(item=>item.id),['skins','hero2','hero']);
  assert.deepEqual(desc.map(item=>item.id),['skins','hero','hero2']);
});

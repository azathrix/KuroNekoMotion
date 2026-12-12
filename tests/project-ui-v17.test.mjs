import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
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
  },documents:{hero:{id:'hero',assetId:'hero',scene:{...scene('character',4,3),name:'Hero'},dirty:true},room:{id:'room',assetId:'room',scene:{...scene('scene'),name:'Room'},dirty:false}},openTabIds:['hero','room'],activeDocumentId:'hero'};
}

test('UI selectors render an unopened project without inventing folders or resources',()=>{
  assert.deepEqual(projectTabItems(null),[]);
  assert.deepEqual(projectFolderRows(null),[]);
  assert.deepEqual(projectFolderTrail(null,'root'),[]);
  assert.deepEqual(projectAssetItems(null),[]);
  assert.deepEqual(projectFolderItems(null,'root'),[]);
});

test('tabs follow document order and dirty state, use stable IDs, and omit missing documents',()=>{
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

test('same-name tabs distinguish source folders from drafts and simplify again when the other tabs close',()=>{
  const project=fixture();
  project.documents.room.scene.name='Hero';project.assets.room.path='Hero.atelier.json';
  project.documents.draft={id:'draft',assetId:null,scene:{name:'Hero'},dirty:true};
  project.openTabIds.push('draft');
  const before=structuredClone(project);
  assert.deepEqual(projectTabItems(project).map(tab=>tab.qualifier),['Characters','根目录','草稿 1']);
  assert.deepEqual(project,before);
  project.openTabIds=['hero'];
  assert.equal(projectTabItems(project)[0].qualifier,undefined);
});

test('tabs show the shortest distinct folder suffix and retain the full source path',()=>{
  const project=fixture();
  project.documents.room.scene.name='Hero';
  project.assets.hero.path='Team/Red/Models/Hero.atelier.json';
  project.assets.room.path='Team/Blue/Art/Hero.atelier.json';
  assert.deepEqual(projectTabItems(project).map(tab=>tab.qualifier),['Models','Art']);
  project.assets.room.path='Team/Blue/Models/Hero.atelier.json';
  const tabs=projectTabItems(project);
  assert.deepEqual(tabs.map(tab=>tab.qualifier),['Red/Models','Blue/Models']);
  assert.equal(tabs[1].path,project.assets.room.path);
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

test('saved resource counts and actual source texture descriptors coexist without fake assets',()=>{
  const project=fixture(),before=structuredClone(project),texture={id:'texture:hero:cloth',kind:'texture',name:'Cloth.png',path:'Characters/Cloth.png',src:'data:image/png;base64,real',width:128,height:256,sourceAssetId:'hero',textureId:'cloth'};
  const items=projectAssetItems(project,[texture]);
  assert.equal(items.length,6);
  const hero=items.find(item=>item.id==='hero'),image=items.find(item=>item.id===texture.id);
  assert.equal(hero.nodeCount,2);assert.equal(hero.animationCount,1);assert.equal(hero.projectAsset,true);
  assert.equal(image.folderId,'actors');assert.equal(image.sourceAssetId,'hero');assert.equal(image.textureId,'cloth');assert.equal(image.projectAsset,false);assert.equal(image.width,128);
  assert.deepEqual(projectFolderItems(project,'actors',{kind:'texture',extras:[texture]}).map(item=>item.id),['skins',texture.id]);
  assert.deepEqual(project,before,'navigation does not mutate scene or project data');
});

test('actual resource metadata can enrich an existing item without duplication or losing project ownership',()=>{
  const project=fixture(),items=projectAssetItems(project,[{id:'hero',kind:'preset',thumbnail:'data:image/png;base64,thumb'},null,{id:3,kind:'texture'}]);
  assert.equal(items.length,Object.keys(project.assets).length);
  const hero=items.find(item=>item.id==='hero');
  assert.equal(hero.projectAsset,true);assert.equal(hero.thumbnail,'data:image/png;base64,thumb');assert.equal(hero.name,'Hero');
  assert.equal(hero.nodeCount,2);assert.equal(hero.folderId,'actors');
});

test('list sorting is numeric, reversible, and keeps folders first for navigation',()=>{
  const project=fixture();project.assets.hero.name='Actor 10';
  project.assets.hero2={id:'hero2',kind:'preset',name:'Actor 2',path:'Characters/Actor2.atelier.json',scene:scene('character')};
  const asc=projectFolderItems(project,'actors'),desc=projectFolderItems(project,'actors',{direction:'descending'});
  assert.deepEqual(asc.map(item=>item.id),['skins','hero2','hero']);
  assert.deepEqual(desc.map(item=>item.id),['skins','hero','hero2']);
});

test('resource placement menus accept unsaved documents without a misleading disabled tooltip',async()=>{
  const source=await readFile(new URL('../dist/project-ui.js',import.meta.url),'utf8');
  const start=source.indexOf('  function assetMenu('),end=source.indexOf('\n  function tabMenu(',start),placeable=source.match(/^const placeable=.*;$/m)?.[0];
  assert.ok(start>=0&&end>start&&placeable,'real project context menu observation boundary changed');
  const build=new Function('project','item','writeAllowed','hasScene','onInstantiate',`
    const api={onInstantiate},readProject=()=>project,writable=()=>writeAllowed,getActiveScene=()=>hasScene;
    const run=(callback,...args)=>callback(...args);let result;
    const menu=items=>{result=items;};
    ${placeable}
    ${source.slice(start,end)}
    assetMenu(item,{});return result.find(entry=>entry.label.includes('当前场景'));
  `);
  const project=fixture(),item=projectAssetItems(project).find(asset=>asset.id==='hero'),calls=[];
  project.documents.draft={id:'draft',assetId:null,scene:scene(),dirty:true};project.openTabIds.push('draft');project.activeDocumentId='draft';
  let entry=build(project,item,true,true,id=>calls.push(id));assert.equal(entry.disabled,false);assert.equal(entry.reason,'');entry.action();assert.deepEqual(calls,['hero']);
  project.activeDocumentId='hero';entry=build(project,item,true,true,()=>{});assert.equal(entry.disabled,true);assert.match(entry.reason,/不能引用自身/);
  project.activeDocumentId='draft';entry=build(project,item,false,true,()=>{});assert.equal(entry.disabled,true);assert.match(entry.reason,/暂不可编辑/);
  project.activeDocumentId=null;entry=build(project,item,true,true,()=>{});assert.equal(entry.disabled,true);assert.match(entry.reason,/新建或打开.*场景/);
});

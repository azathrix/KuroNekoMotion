import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addNode,addImageNode,nodeOf,selectedBranchRoots,reparentNodes,reparentNodeError,duplicateBranches,deleteBranches,setNodesLocked,reorderLayers} from '../dist/asset-model.js';
import {validateProject,getBoneWorld} from '../dist/engine.js';
import {addSceneResource,instantiateScene,validateSceneCache} from '../dist/scene-model.js';
import {assetDesk} from '../dist/asset-desk.js';

const png='data:image/png;base64,fixture';
const clone=structuredClone;
const valid=p=>assert.deepEqual(validateProject(p),[]);
const art=(p,id,parent='root',z)=>{
  const node=addImageNode(p,parent,{src:png,width:32,height:48,name:id},100,100),layer=p.layers.at(-1);
  if(z!==undefined)layer.z=z;
  return {node:node.id,layer:layer.id};
};
const unchanged=(p,operation,pattern)=>{const before=clone(p);assert.throws(operation,pattern);assert.deepEqual(p,before);};
function fixture(){
  const p=newAsset('character','Hierarchy test',400,500,png);
  addNode(p,'group','root','Body','body',200,250);
  addNode(p,'group','root','Wardrobe','wardrobe',180,200);
  const a=art(p,'A','body',1),b=art(p,'B','body',3),c=art(p,'C','root',5);
  addNode(p,'bone',a.node,'Tip','tip',110,140);
  p.animations[0].tracks[a.node]=[{time:0,x:4,rotation:8},{time:1,x:8,rotation:20}];
  p.animations[0].tracks[b.node]=[{time:0,y:7},{time:1,y:9}];
  p.animations.push({id:'hit',name:'Hit',duration:1,loop:false,events:[],tracks:{[a.node]:[{time:.3,rotation:30}]}});
  p.selectedBone=a.node;p.selectedLayer=a.layer;valid(p);return {p,a,b,c};
}
function layerOrder(p){return p.layers.filter(layer=>!layer.carrier).sort((a,b)=>a.z-b.z).map(layer=>layer.id);}
function attachScene(p){
  const source=newAsset('effect','Shared source',100,100,png);
  art(source,'Far','root',10);art(source,'Near','root',2); // Deliberately unsorted storage order.
  const resource=addSceneResource(p,source),root=instantiateScene(p,resource,{parent:'root',x:70,y:90});
  valid(p);return root;
}

test('tree selection collapses selected parent/children and reparent preserves bind geometry and all tracks',()=>{
  const {p,a,b}=fixture(),before=clone(p);
  assert.deepEqual(selectedBranchRoots(p,['tip',a.node,'body',b.node,'body']),['body']);
  assert.deepEqual(reparentNodes(p,[a.node,'tip',b.node],'wardrobe'),[a.node,b.node]);
  assert.equal(nodeOf(p,a.node).parent,'wardrobe');assert.equal(nodeOf(p,'tip').parent,a.node);assert.equal(nodeOf(p,b.node).parent,'wardrobe');
  assert.deepEqual(p.animations,before.animations);assert.deepEqual(p.layers,before.layers);
  for(const id of [a.node,b.node,'tip'])assert.deepEqual(getBoneWorld(p,{},id),getBoneWorld(before,{},id));
  valid(p);
});

test('batch reparent rejects cycles, a locked ancestor, locked descendants and readonly destinations atomically',()=>{
  const {p,a,b,c}=fixture();
  unchanged(p,()=>reparentNodes(p,[a.node,b.node],'tip'),/自己|子节点/);
  unchanged(p,()=>reparentNodes(p,['root',a.node],'wardrobe'),/根节点/);
  nodeOf(p,'body').locked=true;unchanged(p,()=>reparentNodes(p,[a.node,c.node],'wardrobe'),/锁定/);nodeOf(p,'body').locked=false;
  nodeOf(p,'tip').locked=true;unchanged(p,()=>reparentNodes(p,[a.node,b.node],'wardrobe'),/锁定/);nodeOf(p,'tip').locked=false;
  const instance=attachScene(p),child=p.bones.find(node=>node.instanceOwner===instance);
  assert.match(reparentNodeError(p,[a.node],child.id),/引用预设/);
  unchanged(p,()=>reparentNodes(p,[a.node],child.id),/引用预设/);
  unchanged(p,()=>reparentNodes(p,[a.node,instance],'wardrobe'),/引用预设/);
});

test('batch duplication remaps selected branches together, deduplicates descendants and preserves texture reuse',()=>{
  const {p,a,b}=fixture();
  p.layers.find(layer=>layer.id===a.layer).skin={cols:2,rows:2,weights:Array.from({length:9},()=>[{bone:a.node,weight:.4},{bone:b.node,weight:.6}])};
  const before=clone(p),textureCount=Object.keys(p.textures).length;
  const roots=duplicateBranches(p,[a.node,'tip',b.node]);
  assert.equal(roots.length,2);assert.equal(p.bones.length-before.bones.length,3);
  const aCopy=p.layers.find(layer=>layer.bone===roots[0]),bCopy=p.layers.find(layer=>layer.bone===roots[1]);
  assert.deepEqual(aCopy.skin.weights[0],[{bone:roots[0],weight:.4},{bone:roots[1],weight:.6}]);
  assert.equal(aCopy.texture,before.layers.find(layer=>layer.id===a.layer).texture);assert.equal(Object.keys(p.textures).length,textureCount);
  assert.ok(aCopy.z<bCopy.z);assert.ok(aCopy.z>Math.max(...before.layers.map(layer=>layer.z)));
  assert.deepEqual(p.animations[0].tracks[roots[0]],before.animations[0].tracks[a.node]);
  assert.deepEqual(p.animations[1].tracks[roots[0]],before.animations[1].tracks[a.node]);
  p.animations[0].tracks[roots[0]][0].rotation=99;assert.equal(p.animations[0].tracks[a.node][0].rotation,8);
  valid(p);
});

test('batch deletion allows references within the deleted selection but protects outside skin and constraints',()=>{
  const {p,a,b,c}=fixture();
  p.layers.find(layer=>layer.id===a.layer).skin={cols:2,rows:2,weights:Array.from({length:9},()=>[{bone:b.node,weight:1}])};
  unchanged(p,()=>deleteBranches(p,[b.node,c.node]),/蒙皮权重/);
  const parent=deleteBranches(p,[a.node,'tip',b.node]);assert.equal(parent,'body');
  assert.ok(!nodeOf(p,a.node));assert.ok(!nodeOf(p,'tip'));assert.ok(!nodeOf(p,b.node));assert.ok(nodeOf(p,c.node));
  for(const animation of p.animations){assert.ok(!(a.node in animation.tracks));assert.ok(!(b.node in animation.tracks));}
  valid(p);
  const constrained=fixture();constrained.p.rig={chains:{leg:{upper:constrained.a.node,lower:'tip',end:constrained.b.node}}};
  unchanged(constrained.p,()=>deleteBranches(constrained.p,[constrained.a.node,constrained.c.node]),/接地约束/);
});

test('one invalid member rejects a batch copy/delete/lock before changing any other selected node',()=>{
  const {p,a,b}=fixture();nodeOf(p,b.node).locked=true;
  unchanged(p,()=>duplicateBranches(p,[a.node,b.node]),/锁定/);
  unchanged(p,()=>deleteBranches(p,[a.node,b.node]),/锁定/);
  setNodesLocked(p,[a.node,b.node],false);assert.equal(nodeOf(p,a.node).locked,false);assert.equal(nodeOf(p,b.node).locked,false);
  setNodesLocked(p,[a.node,b.node],true);assert.equal(nodeOf(p,a.node).locked,true);assert.equal(nodeOf(p,b.node).locked,true);
  const instance=attachScene(p),child=p.bones.find(node=>node.instanceOwner===instance);
  unchanged(p,()=>setNodesLocked(p,[a.node,child.id],false),/引用预设/);valid(p);
});

test('deleting the last image branches leaves a valid empty preset and clears its selected attachment',()=>{
  const p=newAsset('generic','Empty after delete',400,300,png),a=art(p,'A'),b=art(p,'B');
  p.selectedBone=b.node;p.selectedLayer=b.layer;
  p.animations[0].tracks[a.node]=[{time:0,x:2}];p.animations[0].tracks[b.node]=[{time:0,rotation:5}];
  const textures=clone(p.textures),root=clone(nodeOf(p,'root'));
  assert.equal(deleteBranches(p,[a.node,b.node]),'root');
  assert.deepEqual(p.bones,[root]);assert.deepEqual(p.layers,[]);assert.deepEqual(p.textures,textures);
  assert.deepEqual(p.animations[0].tracks,{});assert.equal(p.selectedBone,'root');assert.equal(p.selectedLayer,null);
  valid(p);
});

test('adjacent layer moves and drag ordering keep FX values and all unselected layers unchanged',()=>{
  const {p,a,b,c}=fixture(),fx=addNode(p,'emitter','root','FX','fx',80,100);fx.emitter.z=2;
  const originalB=clone(p.layers.find(layer=>layer.id===b.layer)),originalC=clone(p.layers.find(layer=>layer.id===c.layer));
  reorderLayers(p,[a.layer],{direction:'forward'});assert.deepEqual(layerOrder(p),[b.layer,a.layer,c.layer]);
  assert.ok(p.layers.find(layer=>layer.id===a.layer).z>fx.emitter.z);
  assert.deepEqual(p.layers.find(layer=>layer.id===b.layer),originalB);assert.deepEqual(p.layers.find(layer=>layer.id===c.layer),originalC);assert.equal(nodeOf(p,'fx').emitter.z,2);
  reorderLayers(p,[a.layer],{direction:'backward'});assert.deepEqual(layerOrder(p),[a.layer,b.layer,c.layer]);
  reorderLayers(p,[a.layer,b.layer],{targetId:c.layer,side:'after'});assert.deepEqual(layerOrder(p),[c.layer,a.layer,b.layer]);
  reorderLayers(p,[a.layer,b.layer],{direction:'back'});assert.deepEqual(layerOrder(p),[a.layer,b.layer,c.layer]);
  reorderLayers(p,[a.layer,b.layer],{direction:'front'});assert.deepEqual(layerOrder(p),[c.layer,a.layer,b.layer]);
  assert.equal(nodeOf(p,'fx').emitter.z,2);valid(p);
});

test('reordering local layers preserves unsorted readonly scene cache values and storage order',()=>{
  const {p,a,b}=fixture(),instance=attachScene(p),inherited=clone(p.layers.filter(layer=>layer.instanceOwner===instance));
  const target=inherited[0].id;
  reorderLayers(p,[a.layer],{targetId:target,side:'after'});
  reorderLayers(p,[b.layer],{direction:'front'});
  assert.deepEqual(p.layers.filter(layer=>layer.instanceOwner===instance),inherited);
  assert.deepEqual(validateSceneCache(p),[]);valid(p);
  unchanged(p,()=>reorderLayers(p,[a.layer,target],{direction:'back'}),/引用预设/);
});

test('equal-depth layer ties can be rearranged without renumbering other layers or effects',()=>{
  const {p,a,b,c}=fixture();for(const layer of p.layers.filter(layer=>!layer.carrier))layer.z=4;
  const fx=addNode(p,'trail','root','Trail','trail',80,80);fx.trail.z=4;
  reorderLayers(p,[c.layer],{targetId:b.layer,side:'before'});
  assert.deepEqual(layerOrder(p),[a.layer,c.layer,b.layer]);
  assert.equal(p.layers.find(layer=>layer.id===a.layer).z,4);assert.equal(p.layers.find(layer=>layer.id===b.layer).z,4);assert.equal(nodeOf(p,'trail').trail.z,4);valid(p);
  nodeOf(p,a.node).locked=true;unchanged(p,()=>reorderLayers(p,[a.layer,c.layer],{direction:'front'}),/锁定/);
});

test('a multi-node context menu keeps the existing selection and dispatches one batch transaction',t=>{
  const {p,a,b}=fixture(),previous=globalThis.document;let selected=[a.node,b.node],menu,transactions=0;
  const state={selected:a.node,stage:'rig',selectedLayer:a.layer};
  globalThis.document={getElementById:()=>({querySelector:()=>null})};t.after(()=>globalThis.document=previous);
  const desk=assetDesk({project:()=>p,state,stop(){},refresh(){},toast(){},closeDialog(){},contextMenu:value=>menu=value,
    getSelectedIds:()=>selected,selectNodes:(ids,{primary})=>{selected=ids;state.selected=primary;},
    commit(label,fn){transactions++;fn(p);return true;}});
  desk.context(b.node,{x:10,y:10});
  assert.deepEqual(selected,[a.node,b.node]);assert.equal(state.selected,b.node);assert.equal(state.stage,'rig');
  menu.items.find(item=>item.label==='锁定所选节点').action();
  assert.equal(transactions,1);assert.equal(nodeOf(p,a.node).locked,true);assert.equal(nodeOf(p,b.node).locked,true);
});

test('real tree drag handlers reparent the selected group once and reject cyclic or stale drops',t=>{
  const {p,a,b}=fixture(),previous=globalThis.document,rows=new Map(),messages=[];let selected=[a.node,b.node],writes=0;
  const state={selected:a.node,stage:'rig',revision:0},list={html:'',setAttribute(){},querySelector:()=>null,
    set innerHTML(value){this.html=value;},
    querySelectorAll(selector){
      if(selector!=='[data-bone]')return [];
      return [...this.html.matchAll(/data-bone="([^"]+)"/g)].map(match=>{
        if(!rows.has(match[1]))rows.set(match[1],{dataset:{bone:match[1]},classList:{toggle(){}},title:'',contains(){return false;}});
        return rows.get(match[1]);
      });
    }};
  globalThis.document={getElementById:id=>id==='treeList'?list:{querySelector:()=>null}};t.after(()=>globalThis.document=previous);
  const desk=assetDesk({project:()=>p,state,stop(){},refresh(){},toast:message=>messages.push(message),
    getSelectedIds:()=>selected,selectNodes:(ids,{primary})=>{selected=ids;state.selected=primary;},
    commit(label,fn){fn(p);writes++;state.revision++;return true;}});
  desk.tree('');
  const event=()=>({target:{closest:()=>null},dataTransfer:{setData(){},effectAllowed:'',dropEffect:''},preventDefault(){},stopPropagation(){}});
  const original=rows.get('wardrobe'),target=rows.get('body');
  original.ondragstart(event());target.ondragover(event());target.ondragover(event());original.ondragend();
  assert.deepEqual(selected,[a.node,b.node],'cancelling a drag must preserve both the selection and the primary node');
  assert.equal(state.selected,a.node);assert.equal(writes,0);assert.equal(target.title,'');
  const start=event();rows.get(a.node).ondragstart(start);assert.equal(start.dataTransfer.effectAllowed,'copyMove');
  const drop=event();rows.get('wardrobe').ondragover(drop);assert.equal(drop.dataTransfer.dropEffect,'move');rows.get('wardrobe').ondrop(event());
  assert.equal(writes,1);assert.equal(nodeOf(p,a.node).parent,'wardrobe');assert.equal(nodeOf(p,b.node).parent,'wardrobe');
  assert.deepEqual(selected,[a.node,b.node]);assert.equal(state.stage,'rig');assert.ok(state.suppressTreeClickUntil>Date.now());
  const snapshot=clone(p);rows.get(a.node).ondragstart(event());const over=event();rows.get('tip').ondragover(over);
  assert.equal(over.dataTransfer.dropEffect,'none');rows.get('tip').ondrop(event());assert.equal(writes,1);assert.deepEqual(p,snapshot);
  rows.get(a.node).ondragstart(event());state.revision++;rows.get('body').ondrop(event());assert.equal(writes,1);assert.match(messages.at(-1),/工程已改变/);
});

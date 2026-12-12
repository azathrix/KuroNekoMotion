import test from 'node:test';
import assert from 'node:assert/strict';
import {setNodeSelection,syncNodeSelection,setLayerSelection,syncLayerSelection,clearLayerSelection,clickedSelection,createPosePreview} from '../dist/editor-interaction.js';

function fixture(){
  return {id:'layer_selection',bones:[{id:'root'},{id:'body',parent:'root'},{id:'hand',parent:'body'},{id:'reference',parent:'root',instanceOwner:'scene'}],layers:[
    {id:'carrier',bone:'root',carrier:true},
    {id:'torso',bone:'body'},
    {id:'sleeve',bone:'hand'},
    {id:'glove',bone:'hand'},
    {id:'shared',bone:'reference',instanceOwner:'scene'},
    {id:'orphan',bone:'missing'}
  ]};
}

test('layer selection keeps distinct images on one bone and projects only unique owners without changing document data',()=>{
  const p=fixture(),before=structuredClone(p),state={};
  setLayerSelection(p,state,['sleeve','glove','sleeve','missing','carrier','orphan'],{primary:'sleeve'});
  assert.deepEqual(state.selectedLayerIds,['sleeve','glove']);
  assert.equal(state.selectedLayer,'sleeve');
  assert.deepEqual(state.selectedIds,['hand']);assert.equal(state.selected,'hand');
  assert.equal(state.layerSelectionSource,'layers');
  for(let i=0;i<3;i++){
    assert.deepEqual(syncNodeSelection(structuredClone(p),state),['hand']);
    assert.deepEqual(syncLayerSelection(p,state),['sleeve','glove']);
  }
  assert.deepEqual(p,before);
});

test('Ctrl toggles exact layer IDs and Shift selects a visible layer range including layers that share an owner',()=>{
  const p=fixture(),state={},visible=['shared','glove','sleeve','torso'];
  setLayerSelection(p,state,['sleeve'],{primary:'sleeve'});
  setLayerSelection(p,state,clickedSelection(state.selectedLayerIds,'glove',{toggle:true}),{primary:'glove'});
  assert.deepEqual(state.selectedLayerIds,['sleeve','glove']);assert.deepEqual(state.selectedIds,['hand']);
  setLayerSelection(p,state,clickedSelection(state.selectedLayerIds,'sleeve',{toggle:true}),{primary:'sleeve'});
  assert.deepEqual(state.selectedLayerIds,['glove']);assert.equal(state.selectedLayer,'glove');assert.equal(state.selected,'hand');
  setLayerSelection(p,state,clickedSelection(state.selectedLayerIds,'torso',{range:true,anchor:'glove',visible}),{primary:'torso'});
  assert.deepEqual(state.selectedLayerIds,['glove','sleeve','torso']);assert.deepEqual(state.selectedIds,['hand','body']);assert.equal(state.selected,'body');
  setLayerSelection(p,state,clickedSelection(state.selectedLayerIds,'shared',{range:true,toggle:true,anchor:'glove',visible}),{primary:'shared'});
  assert.deepEqual(state.selectedLayerIds,['glove','sleeve','torso','shared']);assert.equal(state.selected,'reference');
});

test('changing a group primary synchronizes its main bone and leaves every other selected image selected',()=>{
  const p=fixture(),state={};
  setLayerSelection(p,state,['torso','sleeve','glove'],{primary:'torso'});
  setLayerSelection(p,state,state.selectedLayerIds,{primary:'glove'});
  assert.equal(state.selectedLayer,'glove');assert.equal(state.selected,'hand');assert.equal(state.selectionPrimary,'hand');
  assert.deepEqual(syncNodeSelection(p,state),['body','hand']);
  state.selectedLayer='torso';
  assert.deepEqual(syncLayerSelection(p,state),['torso','sleeve','glove']);
  assert.equal(state.selected,'body');assert.equal(state.selectedLayer,'torso');
});

test('explicit node selection rebuilds its owned layers while refresh preserves a precise layer selection',()=>{
  const p=fixture(),state={};
  setLayerSelection(p,state,['glove'],{primary:'glove'});
  assert.deepEqual(syncLayerSelection(p,state),['glove']);
  setNodeSelection(p,state,['hand'],{primary:'hand'});
  assert.equal(state.layerSelectionSource,'nodes');assert.deepEqual(state.selectedLayerIds,['sleeve','glove']);assert.equal(state.selectedLayer,'glove');
  setLayerSelection(p,state,['glove','torso'],{primary:'glove'});
  state.selected='body';
  assert.deepEqual(syncNodeSelection(p,state),['body']);assert.deepEqual(state.selectedLayerIds,['torso']);
  setNodeSelection(p,state,['body','root'],{primary:'root'});
  assert.deepEqual(state.selectedLayerIds,['torso']);assert.equal(state.selectedLayer,null,'primary node without a visible layer stays the primary');
});

test('clearing selection never picks a root or a same-owner sibling on refresh',()=>{
  const p=fixture(),state={};
  setLayerSelection(p,state,['glove'],{primary:'glove'});
  setLayerSelection(p,state,clickedSelection(state.selectedLayerIds,'glove',{toggle:true}),{primary:'glove'});
  assert.equal(state.selected,null);assert.equal(state.selectedLayer,null);
  assert.deepEqual(syncNodeSelection(p,state),[]);assert.deepEqual(syncLayerSelection(p,state),[]);
  setLayerSelection(p,state,['torso','glove'],{primary:'glove'});
  setNodeSelection(p,state,[]);
  assert.deepEqual(syncNodeSelection(p,state),[]);assert.deepEqual(syncLayerSelection(p,state),[]);
});

test('same-document undo filters removed layers and owners without selecting unchosen sibling layers',()=>{
  const p=fixture(),state={};
  setLayerSelection(p,state,['torso','sleeve','glove'],{primary:'glove'});state.layerSelectionAnchor='glove';
  const undo=structuredClone(p);undo.layers=undo.layers.filter(layer=>layer.id!=='glove');
  assert.deepEqual(syncLayerSelection(undo,state),['torso','sleeve']);
  assert.equal(state.selectedLayer,'sleeve');assert.equal(state.selected,'hand');assert.equal(state.layerSelectionAnchor,null);
  undo.bones=undo.bones.filter(node=>node.id!=='hand');
  assert.deepEqual(syncNodeSelection(undo,state),['body']);assert.deepEqual(state.selectedLayerIds,['torso']);assert.equal(state.selectedLayer,'torso');
  undo.layers=undo.layers.filter(layer=>layer.id!=='torso');
  assert.deepEqual(syncLayerSelection(undo,state),[]);assert.deepEqual(state.selectedIds,[]);assert.equal(state.selected,null);
});

test('document and source-resource changes discard old layer groups and anchors, and explicit replacement can clear layer state',()=>{
  for(const changed of [{id:'other'},{sceneLibraryId:'library'},{editorSceneResource:'source'}]){
    const p=fixture(),state={};
    setLayerSelection(p,state,['glove','torso'],{primary:'torso'});state.layerSelectionAnchor='glove';
    assert.deepEqual(syncLayerSelection({...p,...changed},state),['torso']);
    assert.equal(state.layerSelectionSource,'nodes');assert.equal(state.layerSelectionAnchor,null);assert.deepEqual(state.selectedIds,['body']);
  }
  const p=fixture(),state={};setLayerSelection(p,state,['sleeve','glove'],{primary:'glove'});
  clearLayerSelection(state);
  assert.deepEqual(state.selectedLayerIds,[]);assert.equal(state.selectedLayer,null);assert.equal(state.layerSelectionSource,null);
  setNodeSelection(structuredClone(p),state,['body'],{primary:'body'});
  assert.deepEqual(syncLayerSelection(p,state),['torso']);
});

test('external node group changes rebuild layers instead of preserving a stale explicit layer group',()=>{
  const p=fixture(),state={};setLayerSelection(p,state,['sleeve'],{primary:'sleeve'});
  state.selectedIds=['hand','body'];
  assert.deepEqual(syncLayerSelection(p,state),['torso','sleeve','glove']);assert.equal(state.layerSelectionSource,'nodes');
  assert.equal(state.selected,'hand');assert.equal(state.selectedLayer,'sleeve');
});

test('invalid pose values cannot modify either the pending buffer or its context, including at a new time',()=>{
  const project=fixture(),preview=createPosePreview(),at={project,revision:1,animationId:'idle',time:.5,stage:'animate'};
  preview.update(at,'hand',{x:3,y:4,rotation:7,sx:1,sy:1,opacity:.8,easing:'smooth'});
  const before=preview.capture();
  for(const values of [{x:NaN},{y:Infinity},{rotation:-Infinity},{sx:'1'},{sy:null},{opacity:undefined},{easing:'bad'},null,[],{unknown:2}]){
    for(const next of [at,{...at,time:.7},{...at,revision:2}]){
      assert.throws(()=>preview.update(next,'hand',values),/姿势/);
      assert.deepEqual(preview.capture(),before);assert.equal(preview.has(at),true);
    }
  }
  preview.update(at,'hand',{rotation:-30,opacity:0,easing:'linear'});
  assert.deepEqual(preview.entries(at),{hand:{x:3,y:4,rotation:-30,sx:1,sy:1,opacity:0,easing:'linear'}});
});

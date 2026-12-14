import test from 'node:test';
import assert from 'node:assert/strict';
import {timelineFixture} from './helpers/timeline-fixture.mjs';
import {timelineRows,trackPreferences,rangeKeys,boxKeys} from '../dist/timeline-tracks.js';
import {visibleTimelineNodes} from '../dist/timeline.js';
import {editTiming} from '../dist/timing.js';
import {applyEdit,validateProject} from '../dist/engine.js';
import {createProject,createDocument,addPreset,updateDocument,saveDocument,openDocument,closeDocument,renameAsset,removeProjectAsset,importProjectBundle,validateProjectWorkspace} from '../dist/project-model.js';

test('manual folding, ordered pins, search paths and temporary reveals share one hierarchy',()=>{
  const doc=timelineFixture(),prefs=trackPreferences({folded:['G01'],fixed:['T081','T007','T081']});
  const all=visibleTimelineNodes(doc),rows=timelineRows(doc,all,prefs);
  assert.equal(rows.filter(r=>!r.contextOnly).length,91);
  assert.deepEqual(rows.slice(0,2).map(r=>r.node.id),['T081','T007']);
  assert.equal(rows.filter(r=>r.node.id==='T081').length,1);
  assert.ok(rows.find(r=>r.node.id==='G01').closed);
  const matching=visibleTimelineNodes(doc,{query:'T003'});
  for(const result of [timelineRows(doc,matching,{...prefs,searching:true}),timelineRows(doc,[],{...prefs,revealId:'T003'})]){
    assert.deepEqual(result.map(r=>[r.node.id,r.contextOnly,r.closed]),[['root',true,false],['G01',true,false],['T003',false,false]]);
  }
  assert.deepEqual(timelineRows(doc,all,prefs),rows);
  assert.deepEqual(trackPreferences({fixed:'bad',folded:[null],keyed:1}),trackPreferences());
});

test('a 100-row sweep uses unmounted keys, reverses direction, and a conflict on only the final track rolls back all 100',()=>{
  const doc=timelineFixture(),dense=doc.animations[0];assert.deepEqual(validateProject(doc),[]);
  const lanes=Object.entries(dense.tracks).map(([boneId,keys])=>({boneId,keys}));
  const rows=lanes.map((lane,i)=>({lane,y:i*26,height:25}));
  function column(bottom){
    const result=[];
    boxKeys(rows,{left:590,right:610,width:1800,duration:6,top:1,bottom},({boneId},time)=>result.push({boneId,time}));
    return result;
  }
  const keys=column(2600);assert.equal(keys.length,100);
  assert.deepEqual(keys,rangeKeys(lanes,{start:2,end:2}));assert.deepEqual(column(260),keys.slice(0,10));
  assert.equal(rangeKeys(lanes).length,6000);
  const next=editTiming(doc,'dense',{type:'move',keys,delta:2/30});
  for(const track of Object.values(next.animations[0].tracks))assert.equal(track[20].time,2.066666666667);
  assert.deepEqual(next.animations[0].events,dense.events);assert.deepEqual(next.animations[1],doc.animations[1]);
  for(const {keys} of lanes.slice(0,-1))keys.splice(21,1);
  const original=structuredClone(doc);
  assert.throws(()=>editTiming(doc,'dense',{type:'move',keys,delta:.1}),/T100.*已有未选中/);
  assert.deepEqual(doc,original);
});

test('mixed selections distinguish same-ID lanes, image holds, locks, curve Y positions and stale ownership',()=>{
  const doc=timelineFixture(),mixed=doc.animations[1],id='T003';
  const lanes=[{boneId:id,keys:mixed.tracks[id],keyY:()=>.2},
    {boneId:id,layerId:id,keys:mixed.imageTracks[id]},
    {boneId:'T002',keys:mixed.tracks.T002,locked:true}];
  const rows=lanes.map((lane,i)=>({lane,y:[0,85,121][i],height:[85,36,26][i]}));
  const found=[];
  boxKeys(rows,{left:199,right:215,top:16,bottom:147,width:600,duration:6},(lane,time)=>found.push([lane.layerId,time]));
  assert.deepEqual(found,[[undefined,2],[id,2]]);
  boxKeys(rows,{left:230,right:290,top:0,bottom:147,width:600,duration:6},()=>assert.fail('long hold is not another key'));
  const keys=rangeKeys(lanes,{start:2,end:2});assert.equal(keys.length,2);
  const result=editTiming(doc,'mixed',{type:'move',keys,delta:-2/30}).animations[1];
  for(const type of ['tracks','imageTracks'])assert.deepEqual(result[type][id][0],{...mixed[type][id][0],time:1.933333333333});
  assert.throws(()=>editTiming(doc,'mixed',{type:'move',keys:[keys[0],{...keys[1],boneId:'T001'}],delta:.2}),/所属节点/);
  doc.layers.find(l=>l.id===id).locked=true;
  assert.throws(()=>editTiming(doc,'mixed',{type:'move',keys,delta:.2}),/锁定/);
  assert.equal(mixed.tracks[id][0].time,2);
});

test('curve edits hit an exact subframe even when another baked key is inside the edit tolerance',()=>{
  const doc=timelineFixture(),track=doc.animations[1].tracks.T003;
  track.splice(1,0,{...track[0],time:2.000004,rotation:17});
  const next=applyEdit(doc,{type:'set_key',animationId:'mixed',boneId:'T003',time:2.000004,rotation:42});
  assert.deepEqual(next.animations[1].tracks.T003,[track[0],{...track[1],rotation:42},track[2]]);
  const cut=applyEdit(next,{type:'delete_key',animationId:'mixed',boneId:'T003',time:2.000004});
  assert.deepEqual(cut.animations[1].tracks.T003,[track[0],track[2]]);
});

test('workspace views follow the first save and rename, stay isolated, survive tab closure and expire with the asset',()=>{
  const doc=timelineFixture(),grid={fps:30,keyed:true,folded:['G01'],fixed:['T007']};
  let p=createDocument(createProject(),doc,{documentId:'tab'});
  p=updateDocument(p,'tab',{view:{grid,selected:'T100'}});
  p=saveDocument(p,'tab',{assetId:'first',path:'one.atelier.json'});
  const published=structuredClone(p.assets.first.scene);
  p=closeDocument(p,'tab');
  assert.deepEqual(p.assets.first.scene,published);assert.deepEqual(p.session.closedTrackViews.first,grid);
  const imported=importProjectBundle(createProject(),p,'导入');
  const importedId=Object.keys(imported.assets)[0];
  assert.deepEqual(openDocument(imported,importedId).documents[importedId].view,{grid});
  p=renameAsset(p,'first',{name:'新名字'});
  p=addPreset(p,doc,{assetId:'second',name:'复用相同节点 ID'});
  assert.deepEqual(p.documents.second.view,{});
  p=openDocument(p,'first');assert.deepEqual(p.documents.first.view,{grid});assert.equal(p.documents.first.dirty,false);
  assert.deepEqual(validateProjectWorkspace(p),[]);
  const removed=removeProjectAsset(closeDocument(p,'first'),'first');
  assert.equal(removed.session.closedTrackViews.first,undefined);
  assert.deepEqual(p.documents.first.view.grid,grid);
});

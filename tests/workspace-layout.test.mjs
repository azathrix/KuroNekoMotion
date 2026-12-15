import test from 'node:test';
import assert from 'node:assert/strict';
import {workspacePanels,workspaceZones,defaultWorkspace,normalizeWorkspace,panelZone,moveWorkspacePanel,closeWorkspacePanel,showWorkspacePanel,resizeWorkspace,floatWorkspacePanel,moveFloatingPanel,raiseFloatingPanel,recoverFloatingPanels,constrainFloatingRect,resizeFloatingRect,normalizeNamedWorkspaceLayouts} from '../dist/workspace-layout.js';

const all=layout=>[...workspaceZones.flatMap(zone=>layout.zones[zone]),...Object.keys(layout.floating),...layout.hidden];
function intact(layout){
  assert.deepEqual(all(layout).sort(),Object.keys(workspacePanels).sort(),'each panel must remain reachable exactly once');
  for(const zone of workspaceZones)assert.ok(layout.active[zone]===null&&!layout.zones[zone].length||layout.zones[zone].includes(layout.active[zone]));
}

test('standard workspace shows both resources and animation; presets keep all windows reachable',()=>{
  const standard=defaultWorkspace();
  assert.equal(panelZone(standard,'resources'),'project');assert.equal(panelZone(standard,'animation'),'bottom');
  assert.equal(standard.active.project,'resources');assert.equal(standard.active.bottom,'animation');
  for(const preset of ['standard','animation','scene']){
    const layout=defaultWorkspace(preset);intact(layout);
    assert.deepEqual(normalizeWorkspace(JSON.parse(JSON.stringify(layout))),layout);
  }
  assert.deepEqual(defaultWorkspace('animation').zones.left,['hierarchy','resources']);
  assert.equal(defaultWorkspace('scene').active.bottom,'resources');
});

test('docking a panel into another tab group preserves the other window and selected tab across reload',()=>{
  const initial=defaultWorkspace(),before=structuredClone(initial);
  const docked=moveWorkspacePanel(initial,'resources','bottom',0);
  assert.deepEqual(initial,before,'layout edits cannot mutate previous preferences');
  assert.deepEqual(docked.zones.project,[]);assert.deepEqual(docked.zones.bottom,['resources','animation']);
  assert.equal(docked.active.bottom,'resources');intact(docked);
  const restored=normalizeWorkspace(JSON.parse(JSON.stringify(docked)));
  assert.deepEqual(restored,docked);
  const switched=showWorkspacePanel(restored,'animation');assert.equal(switched.active.bottom,'animation');
  assert.deepEqual(switched.zones.bottom,['resources','animation']);
});

test('closing the selected tab chooses another, reopening restores its last dock',()=>{
  let layout=moveWorkspacePanel(defaultWorkspace(),'resources','left');
  layout=closeWorkspacePanel(layout,'resources');
  assert.equal(layout.active.left,'hierarchy');assert.deepEqual(layout.hidden,['resources']);assert.equal(layout.lastZone.resources,'left');
  layout=showWorkspacePanel(normalizeWorkspace(JSON.parse(JSON.stringify(layout))),'resources');
  assert.equal(panelZone(layout,'resources'),'left');assert.equal(layout.active.left,'resources');assert.deepEqual(layout.hidden,[]);intact(layout);
  for(const id of Object.keys(workspacePanels))layout=closeWorkspacePanel(layout,id);
  intact(layout);assert.equal(layout.hidden.length,4);
  for(const id of Object.keys(workspacePanels))layout=showWorkspacePanel(layout,id);
  intact(layout);assert.deepEqual(layout.hidden,[]);
});

test('tab reorder removes the original occurrence and does not duplicate panels',()=>{
  let layout=defaultWorkspace('scene');
  layout=moveWorkspacePanel(layout,'animation','bottom',0);
  assert.deepEqual(layout.zones.bottom,['animation','resources']);assert.equal(layout.active.bottom,'animation');
  layout=moveWorkspacePanel(layout,'animation','bottom',1);
  assert.deepEqual(layout.zones.bottom,['resources','animation']);intact(layout);
  layout=moveWorkspacePanel(layout,'animation','right');layout=moveWorkspacePanel(layout,'animation','bottom');intact(layout);
});

test('corrupt preferences recover missing panels, drop duplicate IDs and constrain dimensions',()=>{
  const value={version:2,preset:'unknown',zones:{left:['hierarchy','hierarchy','animation','bogus'],right:['animation'],project:'resources'},active:{left:'bogus',bottom:'missing'},hidden:['resources','resources','unknown'],lastZone:{resources:'nowhere'},sizes:{left:-30,right:99999,bottom:NaN,project:Infinity}};
  const layout=normalizeWorkspace(value);intact(layout);
  assert.deepEqual(layout.zones.left,['hierarchy','animation']);assert.equal(layout.active.left,'hierarchy');
  assert.equal(panelZone(layout,'inspector'),'right');assert.equal(layout.lastZone.resources,'project');
  assert.deepEqual(layout.sizes,{left:180,right:580});assert.equal(layout.preset,'custom');
  for(const invalid of [null,[],42,'wrong',{version:1,left:220}])assert.deepEqual(normalizeWorkspace(invalid),defaultWorkspace());
});

test('sizes survive closing and reopening panels and reset with a preset',()=>{
  let layout=resizeWorkspace(defaultWorkspace(),'left',315.6);
  layout=resizeWorkspace(layout,'project',407);
  layout=showWorkspacePanel(closeWorkspacePanel(layout,'hierarchy'),'hierarchy');
  assert.equal(layout.sizes.left,316);assert.equal(layout.sizes.project,407);
  assert.deepEqual(resizeWorkspace(layout,'arbitrary',500),layout);
  assert.deepEqual(resizeWorkspace(layout,'right',NaN),layout);
  assert.deepEqual(defaultWorkspace('standard').sizes,{});
});

test('floating, close, restore and docking preserve one live copy and remember the former dock',()=>{
  const initial=defaultWorkspace(),before=structuredClone(initial),rect={x:420,y:90,width:380,height:480};
  let layout=floatWorkspacePanel(initial,'inspector',rect);intact(layout);
  assert.deepEqual(initial,before);assert.equal(panelZone(layout,'inspector'),null);assert.equal(layout.lastZone.inspector,'right');
  assert.deepEqual(layout.floating.inspector,rect);assert.deepEqual(layout.floatOrder,['inspector']);
  layout=closeWorkspacePanel(layout,'inspector');intact(layout);
  assert.deepEqual(layout.closedFloating,['inspector']);assert.equal(layout.floating.inspector,undefined);
  layout=showWorkspacePanel(normalizeWorkspace(JSON.parse(JSON.stringify(layout))),'inspector');intact(layout);
  assert.deepEqual(layout.floating.inspector,rect);assert.deepEqual(layout.hidden,[]);
  layout=moveWorkspacePanel(layout,'inspector','left');intact(layout);assert.equal(panelZone(layout,'inspector'),'left');
  assert.deepEqual(layout.floating,{});assert.deepEqual(layout.closedFloating,[]);
  layout=showWorkspacePanel(closeWorkspacePanel(layout,'inspector'),'inspector');assert.equal(panelZone(layout,'inspector'),'left');
});

test('floating order and geometry survive reload and malformed duplicate placements are repaired',()=>{
  let layout=floatWorkspacePanel(defaultWorkspace(),'hierarchy',{x:10,y:20,width:240,height:300});
  layout=floatWorkspacePanel(layout,'resources',{x:350,y:80,width:500,height:280});layout=raiseFloatingPanel(layout,'hierarchy');
  layout=moveFloatingPanel(layout,'hierarchy',{x:80,y:70,width:270,height:420});
  assert.deepEqual(layout.floatOrder,['resources','hierarchy']);assert.deepEqual(normalizeWorkspace(JSON.parse(JSON.stringify(layout))),layout);intact(layout);
  const broken={...layout,zones:{...layout.zones,left:['hierarchy','hierarchy']},floating:{...layout.floating,unknown:{x:0},inspector:'invalid'},floatOrder:['unknown','hierarchy','hierarchy','resources']};
  const repaired=normalizeWorkspace(broken);intact(repaired);assert.deepEqual(repaired.zones.left,[]);assert.deepEqual(repaired.floatOrder,['hierarchy','resources']);
});

test('viewport recovery keeps every visible and closed floating title and frame inside the work area',()=>{
  let layout=floatWorkspacePanel(defaultWorkspace(),'animation',{x:6000,y:-300,width:1800,height:900});
  layout=floatWorkspacePanel(layout,'inspector',{x:-500,y:7000,width:350,height:600});layout=closeWorkspacePanel(layout,'inspector');
  const recovered=recoverFloatingPanels(layout,{width:375,height:330});intact(recovered);
  for(const rect of [recovered.floating.animation,recovered.lastFloat.inspector]){
    assert.ok(rect.x>=8&&rect.y>=8);assert.ok(rect.x+rect.width<=367&&rect.y+rect.height<=322);
  }
  const reopened=showWorkspacePanel(recovered,'inspector');assert.deepEqual(reopened.floating.inspector,recovered.lastFloat.inspector);
  assert.deepEqual(layout.floating.animation,{x:6000,y:-300,width:1800,height:900},'recovery does not mutate the saved input');
});

test('edge resizing respects the opposite anchor, minimum size and the current screen bounds',()=>{
  const bounds={width:1000,height:700},start={x:300,y:200,width:340,height:300};
  const west=resizeFloatingRect('inspector',start,'w',500,0,bounds);assert.equal(west.width,220);assert.equal(west.x+west.width,640);
  const corner=resizeFloatingRect('inspector',start,'nw',-900,-900,bounds);assert.equal(corner.x,8);assert.equal(corner.y,8);assert.equal(corner.x+corner.width,640);assert.equal(corner.y+corner.height,500);
  const large=resizeFloatingRect('inspector',start,'se',900,900,bounds);assert.equal(large.x,300);assert.equal(large.y,200);assert.equal(large.x+large.width,992);assert.equal(large.y+large.height,692);
  assert.deepEqual(resizeFloatingRect('inspector',start,'invalid',10,10,bounds),start);
  assert.deepEqual(constrainFloatingRect('inspector',{x:Infinity,y:NaN,width:NaN,height:-1},bounds),{x:80,y:48,width:340,height:150});
});

test('named layout preferences ignore invalid rows and recover a partial layout without replacing old preferences',()=>{
  const animation=defaultWorkspace('animation');
  const catalog={version:1,layouts:[null,{name:' '},{name:'动画',layout:{version:1}},{name:' 动画 ',layout:animation,preview:{height:210,collapsed:false}},
    {name:'动画',layout:defaultWorkspace()},{name:'网格',layout:{version:2},preview:{height:'150',collapsed:false}}]};
  const normalized=normalizeNamedWorkspaceLayouts(catalog);
  assert.deepEqual(normalized[0],{name:'动画',layout:animation,preview:{height:210,collapsed:false}});
  assert.notEqual(normalized[0].layout,animation);
  assert.equal(normalized[1].name,'网格');
  assert.equal(normalized[1].preview,undefined);
  intact(normalized[1].layout);
  assert.deepEqual(normalizeNamedWorkspaceLayouts({version:2,layouts:catalog.layouts}),[]);
});

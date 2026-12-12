import test from 'node:test';
import assert from 'node:assert/strict';
import {workspacePanels,workspaceZones,registerWorkspacePanel,defaultWorkspace,normalizeWorkspace,panelZone,
  moveWorkspacePanel,floatWorkspacePanel,closeWorkspacePanel,showWorkspacePanel,moveFloatingPanel,
  recoverFloatingPanels} from '../dist/workspace-layout.js';

const ids=layout=>[...workspaceZones.flatMap(zone=>layout.zones[zone]),...Object.keys(layout.floating),...layout.hidden];
function reachable(layout){
  assert.deepEqual(ids(layout).sort(),Object.keys(workspacePanels).sort(),'every registered panel must occupy exactly one reachable location');
  for(const zone of workspaceZones){
    assert.ok(layout.zones[zone].length?layout.zones[zone].includes(layout.active[zone]):layout.active[zone]===null,`${zone} must have an active tab when occupied`);
  }
  assert.equal(new Set(layout.floatOrder).size,layout.floatOrder.length);
  assert.deepEqual([...layout.floatOrder].sort(),Object.keys(layout.floating).sort());
}

test('registered tools default to hidden, while explicitly visible tools join every workspace preset',()=>{
  let removeHidden,removeVisible;
  const before=Object.keys(workspacePanels);
  try{
    removeHidden=registerWorkspacePanel('v18-hidden',{element:'v18HiddenPanel',title:'隐藏工具',home:'bottom'});
    removeVisible=registerWorkspacePanel('v18-visible',{element:'v18VisiblePanel',title:'常用工具',home:'project',defaultVisible:true});
    assert.equal(workspacePanels['v18-hidden'].defaultVisible,false);assert.equal(workspacePanels['v18-hidden'].icon,'settings');
    for(const preset of ['standard','animation','scene']){
      const layout=defaultWorkspace(preset);
      assert.ok(layout.hidden.includes('v18-hidden'));assert.equal(panelZone(layout,'v18-hidden'),null);
      assert.equal(panelZone(layout,'v18-visible'),'project');assert.ok(!layout.hidden.includes('v18-visible'));
      reachable(layout);assert.deepEqual(normalizeWorkspace(JSON.parse(JSON.stringify(layout))),layout);
    }
  }finally{removeVisible?.();removeHidden?.();}
  assert.deepEqual(Object.keys(workspacePanels),before);
});

test('restoring an older saved layout keeps its docks and adds newly registered panels according to defaults',()=>{
  let old=moveWorkspacePanel(defaultWorkspace('scene'),'inspector','left');
  old=closeWorkspacePanel(old,'resources');
  const snapshot=structuredClone(old);let removeHidden,removeVisible;
  try{
    removeHidden=registerWorkspacePanel('v18-new-hidden',{element:'v18NewHidden',title:'曲线工具',home:'bottom'});
    removeVisible=registerWorkspacePanel('v18-new-visible',{element:'v18NewVisible',title:'控制器',home:'right',defaultVisible:true});
    const restored=normalizeWorkspace(JSON.parse(JSON.stringify(old)));
    assert.equal(panelZone(restored,'inspector'),'left');assert.equal(restored.active.left,'inspector');
    assert.ok(restored.hidden.includes('resources'));assert.ok(restored.hidden.includes('v18-new-hidden'));
    assert.equal(panelZone(restored,'v18-new-visible'),'right');assert.equal(restored.active.right,'v18-new-visible');
    reachable(restored);assert.deepEqual(old,snapshot);
    assert.deepEqual(normalizeWorkspace(null),defaultWorkspace());
    assert.deepEqual(normalizeWorkspace({version:1}),defaultWorkspace());
  }finally{removeVisible?.();removeHidden?.();}
});

test('new panels dock, float, close and restore through the existing generic workspace operations',()=>{
  const id='v18-motion-tool',remove=registerWorkspacePanel(id,{element:'v18MotionTool',title:'属性动画',home:'bottom',floatingSize:{width:620,height:340}});
  try{
    const original=defaultWorkspace(),snapshot=structuredClone(original);
    let layout=showWorkspacePanel(original,id);assert.equal(panelZone(layout,id),'bottom');assert.equal(layout.active.bottom,id);reachable(layout);
    assert.deepEqual(original,snapshot);
    layout=moveWorkspacePanel(layout,id,'right',0);assert.equal(layout.zones.right[0],id);assert.equal(layout.active.right,id);reachable(layout);
    layout=closeWorkspacePanel(layout,id);assert.ok(layout.hidden.includes(id));assert.equal(layout.lastZone[id],'right');reachable(layout);
    layout=showWorkspacePanel(normalizeWorkspace(JSON.parse(JSON.stringify(layout))),id);assert.equal(panelZone(layout,id),'right');reachable(layout);
    layout=floatWorkspacePanel(layout,id);assert.equal(panelZone(layout,id),null);assert.equal(layout.floating[id].width,620);assert.equal(layout.floating[id].height,340);reachable(layout);
    const rect={x:270,y:110,width:500,height:300};layout=moveFloatingPanel(layout,id,rect);assert.deepEqual(layout.floating[id],rect);
    layout=closeWorkspacePanel(layout,id);assert.ok(layout.closedFloating.includes(id));assert.ok(layout.hidden.includes(id));reachable(layout);
    layout=showWorkspacePanel(normalizeWorkspace(JSON.parse(JSON.stringify(layout))),id);assert.deepEqual(layout.floating[id],rect);reachable(layout);
    layout=moveWorkspacePanel(layout,id,'left',0);assert.equal(panelZone(layout,id),'left');assert.equal(layout.floating[id],undefined);assert.ok(!layout.closedFloating.includes(id));reachable(layout);
  }finally{remove();}
});

test('new floating panels recover inside a smaller workspace and preserve their closed-window position',()=>{
  const id='v18-floating',remove=registerWorkspacePanel(id,{element:'v18FloatingPanel',title:'权重工具',home:'right'});
  try{
    let layout=floatWorkspacePanel(defaultWorkspace(),id,{x:6000,y:-500,width:1600,height:900});
    layout=closeWorkspacePanel(layout,id);
    const recovered=recoverFloatingPanels(layout,{width:420,height:340}),rect=recovered.lastFloat[id];
    assert.ok(rect.x>=8&&rect.y>=8);assert.ok(rect.x+rect.width<=412&&rect.y+rect.height<=332);reachable(recovered);
    const opened=showWorkspacePanel(recovered,id);assert.deepEqual(opened.floating[id],rect);reachable(opened);
  }finally{remove();}
});

test('registry rejects duplicate IDs and elements without altering existing registrations',()=>{
  const id='v18-unique',descriptor={element:'v18UniquePanel',title:'插件工具',home:'left'},remove=registerWorkspacePanel(id,descriptor);
  try{
    const entry=workspacePanels[id],before=Object.keys(workspacePanels);
    assert.throws(()=>registerWorkspacePanel(id,{...descriptor,element:'otherElement'}),/已注册|无效/);
    assert.throws(()=>registerWorkspacePanel('v18-other',{...descriptor}),/只能注册一次/);
    assert.throws(()=>registerWorkspacePanel('hierarchy',{...descriptor,element:'thirdElement'}),/已注册|无效/);
    for(const invalid of ['',42,'Bad ID','__proto__'])assert.throws(()=>registerWorkspacePanel(invalid,{...descriptor,element:'unused'}));
    for(const invalid of [{},null,{element:'unused',title:'No dock',home:'missing'}])assert.throws(()=>registerWorkspacePanel('v18-invalid',invalid));
    assert.equal(workspacePanels[id],entry);assert.deepEqual(Object.keys(workspacePanels),before);
  }finally{remove();}
});

test('normalization removes duplicate placements and unregistering cleans stale saved layout state',()=>{
  const id='v18-cleanup',remove=registerWorkspacePanel(id,{element:'v18CleanupPanel',title:'临时插件',home:'bottom'});
  let layout;
  try{
    layout=floatWorkspacePanel(defaultWorkspace(),id,{x:20,y:40,width:300,height:240});
    layout.zones.left.push(id,id);layout.zones.bottom.push(id);layout.floatOrder.push(id,id);
    layout=normalizeWorkspace(layout);reachable(layout);assert.equal(ids(layout).filter(value=>value===id).length,1);
    layout=closeWorkspacePanel(layout,id);reachable(layout);assert.ok(layout.lastFloat[id]);
  }finally{remove();}
  const cleaned=normalizeWorkspace(layout);reachable(cleaned);
  assert.ok(!ids(cleaned).includes(id));assert.equal(cleaned.lastZone[id],undefined);assert.equal(cleaned.lastFloat[id],undefined);
  assert.ok(!cleaned.closedFloating.includes(id));assert.ok(!cleaned.floatOrder.includes(id));
});

test('unregister is idempotent and an obsolete disposer cannot remove a later replacement registration',()=>{
  const id='v18-reloaded',descriptor={element:'v18ReloadedPanel',title:'可重载工具',home:'bottom'};
  let removeFirst,removeSecond;
  try{
    removeFirst=registerWorkspacePanel(id,descriptor);const first=workspacePanels[id];
    removeFirst();assert.equal(workspacePanels[id],undefined);removeFirst();
    removeSecond=registerWorkspacePanel(id,{...descriptor,title:'重新加载的工具',defaultVisible:true});const second=workspacePanels[id];
    assert.notEqual(first,second);removeFirst();assert.equal(workspacePanels[id],second);
    const layout=defaultWorkspace();assert.equal(panelZone(layout,id),'bottom');reachable(layout);
  }finally{removeSecond?.();removeFirst?.();}
  assert.equal(workspacePanels[id],undefined);
});

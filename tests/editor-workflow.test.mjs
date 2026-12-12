import test from 'node:test';
import assert from 'node:assert/strict';
import {visibleTimelineNodes,timelineSourceScenes,createTimeline} from '../dist/timeline.js';
import {assetDesk,createNodeFoldState,nodeBranchActions} from '../dist/asset-desk.js';
import {orderedNodes,newPreset,addNode} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene,refreshSceneInstances,makeSceneLocal} from '../dist/scene-model.js';

function fixture(){
  return {format:'atelier-motion',version:2,id:'parent',sceneLibraryId:'library',renderMode:'layers',canvas:{width:100,height:100},
    bones:[
      {id:'root',name:'场景',kind:'group',preset:{type:'scene'},parent:null,x:0,y:0},
      {id:'local',name:'火光',kind:'emitter',parent:'root',x:0,y:0},
      {id:'locked',name:'锁定背景',kind:'sprite',parent:'root',locked:true,x:0,y:0},
      {id:'actor',name:'角色实例',kind:'group',parent:'root',x:0,y:0,sceneInstance:{resourceId:'hero',bindings:{}}},
      // Read-only ownership must remain protective even if an imported lock flag is absent.
      {id:'actor_head',name:'头部',kind:'sprite',parent:'actor',x:0,y:0,instanceOwner:'actor'},
      {id:'actor_hair',name:'发梢',kind:'sprite',parent:'actor_head',x:0,y:0,instanceOwner:'actor'},
      {id:'local_fx',name:'本地剑光',kind:'trail',parent:'actor',x:0,y:0},
      {id:'actor2',name:'角色实例二',kind:'group',parent:'root',x:0,y:0,sceneInstance:{resourceId:'hero',bindings:{}}}
    ],layers:[{id:'light',bone:'local'}],
    sceneLibrary:{hero:{name:'角色源预设',scene:{name:'角色'}}},
    animations:[{id:'idle',name:'待机',duration:2,loop:false,events:[],tracks:{root:[{time:0}],actor_head:[{time:0},{time:2}]}}]};
}
const ids=nodes=>nodes.map(n=>n.id);

test('timeline defaults hide derived tracks but keep editable instance roots and local attachments',()=>{
  const p=fixture(),before=structuredClone(p);
  assert.deepEqual(ids(visibleTimelineNodes(p)),['root','local','locked','actor','local_fx','actor2']);
  assert.deepEqual(ids(visibleTimelineNodes(p,{mode:'all'})),ids(p.bones));
  assert.deepEqual(ids(visibleTimelineNodes(p,{mode:'branch',selectedId:'actor'})),['actor','actor_head','actor_hair','local_fx']);
  assert.deepEqual(ids(visibleTimelineNodes(p,{mode:'branch',selectedId:'missing'})),[]);
  assert.deepEqual(ids(visibleTimelineNodes(p,{mode:'all',query:' 发梢 '})),['actor_hair']);
  assert.deepEqual(visibleTimelineNodes(p,{query:'发梢'}),[]);
  assert.deepEqual(p,before,'view filters must not rewrite clips, caches or render nodes');
  assert.deepEqual(timelineSourceScenes(p),[{id:'hero',name:'角色源预设'}]);
});

test('expanded nested instances show authored children without duplicate placement rows or tracks',()=>{
  const create=name=>newPreset('generic',name,512,512,undefined,{rootOrigin:{x:0,y:0}});
  const lamp=create('灯'),room=create('房间'),stage=create('舞台');
  addNode(lamp,'sprite','root','灯芯','glow',10,20);
  instantiateScene(room,addSceneResource(room,lamp),{useClipTrack:true});
  const outer=instantiateScene(stage,addSceneResource(stage,room),{useClipTrack:true});
  addNode(stage,'group',outer,'房间 · 实例','local',0,0);
  const doc=JSON.parse(JSON.stringify(stage));
  refreshSceneInstances(doc);
  const before=structuredClone(doc),path=orderedNodes(doc,'灯芯',new Set([outer]));
  assert.deepEqual(path.map(r=>[r.node.name,r.depth,r.contextOnly]),[['Node',0,true],['房间 · 实例',1,true],['灯 · 实例',2,true],['灯芯',3,false]]);
  assert.deepEqual(path.slice(1).map(r=>r.parentId),path.slice(0,-1).map(r=>r.node.id));
  assert.equal(orderedNodes(doc).length,5,'a real, identically named attachment remains visible');
  assert.deepEqual(ids(visibleTimelineNodes(doc,{mode:'branch',selectedId:outer})),[outer,'local',path[2].node.id,path[3].node.id]);
  assert.deepEqual(ids(visibleTimelineNodes(doc,{mode:'all',query:'灯 · 实例'})),[path[2].node.id]);
  assert.deepEqual(doc,before,'presentation must leave the compiled hierarchy and animation data intact');
  makeSceneLocal(doc,outer);
  assert.equal(orderedNodes(doc).length,doc.bones.length,'all editable transforms are available after conversion');
});

test('empty logical instances are leaves, while authored spatial roots remain inspectable',()=>{
  const parent=newPreset('scene','Room',400,300);
  for(const rootKind of ['node','group']){
    const src=newPreset('generic','Source '+rootKind,100,100,undefined,{rootKind,rootName:'真实根'});
    const rootId=instantiateScene(parent,addSceneResource(parent,src));
    const rows=orderedNodes(parent),row=rows.find(r=>r.node.id===rootId);
    assert.equal(row.folder,rootKind==='group');
    assert.deepEqual(rows.filter(r=>r.parentId===rootId).map(r=>r.node.name),rootKind==='group'?['真实根']:[]);
  }
});

test('reference trees start collapsed, search reveals the path, and explicit focus expands only ancestors',()=>{
  const p=fixture(),folds=createNodeFoldState(),set=folds.sync(p);
  assert.deepEqual([...set],['actor','actor2']);
  assert.ok(!orderedNodes(p,'',set).some(x=>x.node.id==='actor_head'));
  assert.deepEqual(orderedNodes(p,'发梢',set).map(x=>x.node.id),['root','actor','actor_head','actor_hair']);
  assert.ok(set.has('actor'),'search must not overwrite manual fold state');
  folds.reveal(p,'actor');assert.ok(set.has('actor'),'selecting the instance itself should keep it compact');
  folds.reveal(p,'actor_hair');assert.ok(!set.has('actor'));assert.ok(set.has('actor2'));
  assert.ok(orderedNodes(p,'',set).some(x=>x.node.id==='actor_hair'));
  folds.toggle('actor');assert.ok(set.has('actor'));folds.sync(structuredClone(p));assert.ok(set.has('actor'));
  const next=structuredClone(p);next.bones.push({id:'new_ref',parent:'root',sceneInstance:{resourceId:'hero'}});
  assert.ok(folds.sync(next).has('new_ref'));
  folds.reveal(p,'actor_head');
  const source={...p,editorSceneResource:'hero'};
  assert.ok(folds.sync(source).has('actor'),'same document id in a distinct source workspace gets fresh folds');
});

test('document views restore folded nodes and expanded instances without unfolding newly linked instances',()=>{
  const scene=fixture(),folds=createNodeFoldState();
  folds.sync(scene);folds.toggle('actor');folds.toggle('root');
  const saved=structuredClone(folds.capture());
  const other={...scene,id:'other'};
  folds.sync(other);folds.toggle('actor2');
  scene.bones.push({id:'added',parent:'root',sceneInstance:{resourceId:'hero'}});
  saved.folded.push('removed');
  assert.equal(folds.restore(scene,saved),true);
  assert.deepEqual([...folds.sync(scene)].sort(),['actor2','added','root']);
  assert.equal(folds.restore(scene,null),false);
  assert.deepEqual([...folds.sync(scene)].sort(),['actor','actor2','added']);
});

test('ordinary branch operations do not bypass reference ownership or node and layer locks',()=>{
  const p=fixture();
  assert.equal(nodeBranchActions(p,'local').canCopy,true);
  assert.equal(nodeBranchActions(p,'local').canDelete,true);
  for(const id of ['root','actor','actor_head','actor_hair','locked']){
    assert.equal(nodeBranchActions(p,id).canCopy,false,id);
    assert.equal(nodeBranchActions(p,id).canDelete,false,id);
  }
  assert.equal(nodeBranchActions(p,'actor_head').readonly,true);
  assert.equal(nodeBranchActions(p,'local_fx').canCopy,true,'a locally owned child stays editable');
  p.bones.push({id:'wrapper',parent:'root'});p.bones.find(b=>b.id==='actor').parent='wrapper';
  assert.equal(nodeBranchActions(p,'wrapper').canCopy,false,'containing a reference requires instance operations');
  assert.equal(nodeBranchActions(p,'wrapper').canDelete,false);
  p.layers[0].locked=true;assert.equal(nodeBranchActions(p,'local').canDelete,false);
});

// Minimal real-controller DOM surfaces: tests invoke the installed event
// handlers rather than reproducing the range, selection or menu logic.
function uiHarness(t){
  const elements=new Map(),events=new Map(),messages=[],sourceCalls=[],writes=[];
  const project=fixture();let modalHtml='',modalTitle='',closed=0,menu=null;
  function element(id=''){
    const classes=new Set();let html='';
    return {id,dataset:{},value:'',style:{},disabled:false,hidden:false,clientWidth:900,scrollTop:0,scrollLeft:0,
      get valueAsNumber(){return this.value===''?NaN:Number(this.value);},
      set valueAsNumber(value){this.value=String(value);},
      classList:{toggle(name,on){on?classes.add(name):classes.delete(name);},add(name){classes.add(name);}},
      setAttribute(){},insertBefore(){},focus(){},setSelectionRange(){},
      getBoundingClientRect(){return{left:10,top:10,right:240,bottom:42,width:230,height:32};},
      addEventListener(type,listener){this['on'+type]=listener;},
      get innerHTML(){return html;},set innerHTML(value){html=value;},
      querySelector(){return null;},
      querySelectorAll(selector){
        const attribute=selector.match(/^\[data-([a-z-]+)\]$/)?.[1];if(!attribute)return [];
        const expression=new RegExp(`data-${attribute}="([^"]+)"`,'g');
        const key=attribute.replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase());
        return [...html.matchAll(expression)].map(match=>{const item=control(attribute+':'+match[1]);item.dataset[key]=match[1];return item;});
      }
    };
  }
  const control=id=>{if(!elements.has(id))elements.set(id,element(id));return elements.get(id);};
  function modal(title,body,footer=''){
    modalTitle=title;modalHtml=body+footer;
    for(const match of modalHtml.matchAll(/<(?:input|button|select)\b[^>]*\bid="([^"]+)"[^>]*>/g)){
      const el=control(match[1]);el.disabled=/\bdisabled\b/.test(match[0]);
      const value=match[0].match(/\bvalue="([^"]*)"/);if(value)el.value=value[1];
    }
  }
  const previous={document:globalThis.document,window:globalThis.window};
  globalThis.document={getElementById:control,createElement:()=>element(),addEventListener:(event,listener)=>events.set(event,listener)};
  globalThis.window={addEventListener(){}};
  t.after(()=>{globalThis.document=previous.document;globalThis.window=previous.window;});
  const state={selected:'root',stage:'animate',timeline:'keys',revision:0,time:0,playing:false};
  let timeline;
  const refresh=()=>{timeline.prepare();timeline.render();};
  const api={state,project:()=>project,clip:()=>project.animations[0],seek:time=>state.time=time,refresh,
    updateTransport(){},edit(doc){writes.push(doc);},commit(label,fn){writes.push(label);fn(project);return true;},commands(){},
    toast:(message,error)=>messages.push({message,error}),modal,closeDialog:()=>closed++,rig(){},onDrag(){},insert(){writes.push('insert');},
    editSource:id=>sourceCalls.push(id)};
  timeline=createTimeline(api);refresh();
  const desk=assetDesk({...api,animation:api.clip,stop(){state.playing=false;},sceneAction:(action,id)=>sourceCalls.push({action,id}),contextMenu:value=>menu=value});
  return {project,state,timeline,desk,control,events,messages,sourceCalls,writes,refresh,
    html:()=>modalHtml,title:()=>modalTitle,closed:()=>closed,menu:()=>menu};
}

test('linked-scene range controls distinguish sync and independent clips and keep preview non-destructive',t=>{
  const ui=uiHarness(t),before=structuredClone(ui.project);
  ui.control('editRange').onclick();
  assert.match(ui.html(),/同步片段.*独立片段/);
  assert.match(ui.html(),/循环选区/);
  for(const id of ['rangeLen','rangeRate'])assert.equal(ui.control(id).disabled,false,id);
  const set=(id,value)=>{ui.control(id).value=String(value);ui.control(id).oninput();};
  set('rangeStart',.25);set('rangeEnd',1.5);
  assert.equal(ui.control('setSpan').disabled,false);
  assert.equal(ui.control('applySpan').disabled,true);
  ui.control('rangeLen').value='.5';ui.control('rangeLen').oninput();
  assert.equal(ui.control('applySpan').disabled,false);
  assert.equal(ui.writes.length,0,'previewing the new duration must not edit the scene');
  ui.control('setSpan').onclick();
  assert.deepEqual(ui.timeline.selection(),{boneIds:[],active:true,start:.25,end:1.5});
  assert.deepEqual(ui.timeline.playRange(),{start:.25,end:1.5},'setting a range automatically enables range looping');
  assert.equal(ui.state.playing,false,'range selection does not unexpectedly start playback');
  ui.control('trackView').value='all';ui.control('trackView').onchange({target:ui.control('trackView')});
  assert.deepEqual(ui.timeline.playRange(),{start:.25,end:1.5},'a display filter must preserve the time selection');
  assert.match(ui.control('timelineTracks').innerHTML,/引用子轨道只读/);
  assert.deepEqual(ui.project,before);
  ui.control('editRange').onclick();assert.equal(ui.control('rangeRate').disabled,false);
});

test('node menu routes a reference child to source editing and keeps ordinary copy/delete out',t=>{
  const ui=uiHarness(t);ui.desk.tree('头部');
  const menu=ui.control('treeList').querySelectorAll('[data-node-menu]').find(el=>el.dataset.nodeMenu==='actor_head');
  assert.ok(menu,'search should expose a discoverable action menu for a collapsed reference child');
  let stopped=false;menu.onclick({stopPropagation(){stopped=true;}});
  assert.equal(stopped,true);assert.match(ui.menu().label,/头部/);
  assert.equal(ui.menu().items.some(item=>/复制|删除|隐藏|锁定/.test(item.label)),false);
  ui.menu().items.find(item=>item.label==='编辑源预设').action();
  assert.deepEqual(ui.sourceCalls,[{action:'source',id:'actor_head'}]);
  assert.equal(ui.writes.length,0);
  ui.desk.tree('火光');
  ui.control('treeList').querySelectorAll('[data-node-menu]').find(el=>el.dataset.nodeMenu==='local').onclick({stopPropagation(){}});
  assert.equal(ui.menu().items.find(item=>item.label==='复制分支').disabled,false);
  assert.equal(ui.menu().items.find(item=>item.label==='删除分支…').disabled,false);
  ui.menu().items.find(item=>item.label==='锁定节点').action();assert.equal(ui.project.bones.find(b=>b.id==='local').locked,true);
});

test('picking a track keeps its branch visible, while selecting a node outside the timeline changes scope',t=>{
  const ui=uiHarness(t);ui.state.selected='actor';
  ui.control('trackView').value='branch';ui.control('trackView').onchange({target:ui.control('trackView')});
  const host=ui.control('timelineTracks'),track=host.querySelectorAll('[data-track]').find(el=>el.dataset.track==='actor_head');
  assert.ok(track);
  host.onclick({target:{closest(selector){return selector==='[data-track]'?track:null;}},detail:1});
  assert.equal(ui.state.selected,'actor_head');
  assert.match(host.innerHTML,/data-track="actor"/);assert.match(host.innerHTML,/data-track="local_fx"/);
  ui.state.selected='local';ui.refresh();
  assert.match(host.innerHTML,/data-track="local"/);assert.doesNotMatch(host.innerHTML,/data-track="actor_head"/);
});

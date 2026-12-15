import test from 'node:test';
import assert from 'node:assert/strict';
import {createTimeline} from '../dist/timeline.js';
import {applyEdit,samplePose} from '../dist/engine.js';
import {presetFixture} from './helpers/preset-fixture.mjs';

// Exercise the installed controller listeners and real edit commands. These
// small DOM surfaces supply geometry; they do not reimplement gesture logic.
function harness(t,options={}){
  let project=presetFixture({format:'atelier-motion',version:2,renderMode:'layers',id:'timeline-gestures',canvas:{width:64,height:64},
    textures:{t:{src:'test.png',width:12,height:12}},appearances:{normal:{texture:'t'}},
    bones:[{id:'root',name:'光环',kind:'sprite',parent:null,x:10,y:10,tipX:20,tipY:10},
      {id:'target',name:'第二轨道',kind:'group',parent:'root',x:0,y:0,tipX:10,tipY:0},
      {id:'locked',name:'锁定轨道',kind:'group',parent:'root',x:0,y:0,tipX:10,tipY:0,locked:true}],
    layers:[{id:'sprite',bone:'root',z:0,texture:'t',x:4,y:4,width:12,height:12,rect:{x:0,y:0,width:12,height:12}}],
    animations:[{id:'pulse',name:'光环动作',duration:2,loop:false,events:[{name:'hit',time:1}],
      tracks:{root:[{time:0,rotation:0,easing:'smooth'},{time:.5,rotation:30,easing:'smooth'},{time:2,rotation:0,easing:'smooth'}],locked:[{time:0,rotation:0}]}}]},'effect');
  const controls=new Map(),events=new Map(),windowEvents=new Map(),writes=[],seeks=[],menus=[],sources=[],messages=[],rigCalls=[];
  let keys=[],lanes=[],tracks=[],bands=[],edges=[],lines=[],head,ruler,eventLane,markers=[],activeDrag=null,timeline;
  let imageLanes=[],cells=[],pinPane=null;
  let modalTitle='',modalHtml='',closed=0;
  const state={playing:false,timeline:'keys',time:0,revision:0,selected:'root',stage:options.stage||'animate'};
  function element(id=''){
    let html='';const classes=new Set(),attributes=new Map();
    const listeners=new Map();
    return {id,dataset:{},style:{},value:'',isConnected:true,hidden:false,disabled:false,clientWidth:800,offsetWidth:160,scrollTop:0,scrollLeft:0,
      get valueAsNumber(){return this.value===''?NaN:Number(this.value);},
      options:id==='gridFps'?[{value:'24'},{value:'30'}]:[],
      classList:{toggle(name,on){on?classes.add(name):classes.delete(name);},contains:name=>classes.has(name),add:name=>classes.add(name),remove:name=>classes.delete(name)},
      addEventListener(type,fn){if(type==='compositionend')listeners.set(type,fn);else this['on'+type]=fn;},
      dispatchEvent(event){listeners.get(event.type)?.({...event,target:this});},
      setAttribute(name,value){attributes.set(name,value);},getAttribute:name=>attributes.get(name),
      insertBefore(){},focus(){globalThis.document.activeElement=this;},
      get innerHTML(){return html;},set innerHTML(value){html=value;if(id==='timelineTracks')parse(value);},
      querySelectorAll(selector){
        if(id!=='timelineTracks')return [];
        if(selector==='.t-key')return keys;
        if(selector==='[data-image-key]')return cells;
        if(selector==='[data-image-layer]')return imageLanes;
        if(selector==='.picked')return keys.filter(k=>k.classList.contains('picked'));
        if(selector==='.t-key:not(.frozen)')return keys.filter(k=>!k.classList.contains('frozen'));
        if(selector==='[data-track]')return tracks;
        if(selector==='[data-range-edge]')return edges;
        if(selector==='.t-band')return bands;
        if(selector==='.t-line,.t-playhead')return [...lines,head];
        return [];
      },
      querySelector(selector){
        if(selector==='.t-lane'||selector==='[data-ruler]')return ruler;
        if(selector==='.t-name')return element('name');
        if(selector==='.t-pins')return pinPane;
        return null;
      },
      getBoundingClientRect(){return {left:100,top:0,right:900,bottom:30,width:800,height:30};},
      closest(){return null;}
    };
  }
  const control=id=>{if(!controls.has(id))controls.set(id,element(id));return controls.get(id);};
  function lane(id){
    const el=element('lane:'+id);el.dataset=id==='ruler'?{}:id==='events'?{}:{bid:id};
    el.hasAttribute=name=>name==='data-ruler'&&id==='ruler';
    el.closest=selector=>selector==='.t-lane'||selector==='[data-bid]'&&el.dataset.bid?el:null;
    return el;
  }
  function child(parent,selector){
    const el=element(selector);el.closest=query=>query===selector?el:query==='.t-lane'||query==='[data-bid]'&&parent.dataset.bid?parent:null;return el;
  }
  function parse(html){
    pinPane=html.includes('class="t-pins"')?element('pinned'):null;
    imageLanes=[];cells=[];
    keys=[];tracks=[];lanes=[];bands=[];edges=[];lines=[];markers=[];
    ruler=lane('ruler');eventLane=lane('events');
    head=child(ruler,'[data-playhead]');head.style.left=state.time/2*100+'%';
    for(const match of html.matchAll(/data-range-edge="(start|end)"([^>]+)>/g)){
      const el=child(ruler,'[data-range-edge]');el.dataset.rangeEdge=match[1];el.hidden=/\bhidden\b/.test(match[2]);
      el.style.left=match[2].match(/left:([^%]+)%/)[1]+'%';edges.push(el);
    }
    for(const match of html.matchAll(/<div class="t-lane" data-bid="([^"]+)"(?: data-scale="([^"]+)")?>([\s\S]*?)(?=<div class="t-row|$)/g)){
      const el=lane(match[1]);el.dataset.scale=match[2];lanes.push(el);
      for(const found of match[3].matchAll(/<button class="t-key ([^"]*)" style="left:([^;]+);top:([^%]+)%" data-ki="(\d+)"/g)){
        const key=child(el,'[data-ki]');key.style={left:found[2],top:found[3]+'%'};key.dataset.ki=found[4];
        for(const name of found[1].split(' '))if(name)key.classList.add(name);keys.push(key);
      }
    }
    for(const match of html.matchAll(/data-track="([^"]+)"/g)){
      const button=element('track:'+match[1]);button.dataset.track=match[1];button.closest=s=>s==='[data-track]'?button:null;tracks.push(button);
    }
    for(const match of html.matchAll(/data-bid="([^"]+)" data-image-layer="([^"]+)">([\s\S]*?)(?=<div class="t-row|$)/g)){
      const el=lane(match[1]);el.dataset.imageLayer=match[2];imageLanes.push(el);
      for(const found of match[3].matchAll(/data-image-key="(\d+)" style="left:([^;]+);width:([^"]+)"/g)){
        const cell=child(el,'[data-image-key]');cell.dataset.imageKey=found[1];cell.style={left:found[2],width:found[3]};
        cell.edge={closest:s=>s==='[data-image-edge]'?cell.edge:cell.closest(s)};
        cells.push(cell);
      }
    }
    for(const match of html.matchAll(/<div class="t-band"([^>]+)>/g)){
      const band=element('band');band.hidden=/\bhidden\b/.test(match[1]);bands.push(band);
    }
    for(const match of html.matchAll(/data-marker="(\d+)"/g)){
      const el=child(eventLane,'[data-marker]');el.dataset.marker=match[1];markers.push(el);
    }
    for(let i=0;i<lanes.length+2;i++)lines.push(element('line'));
  }
  const previous={document:globalThis.document,window:globalThis.window};
  globalThis.document={getElementById:control,createElement:()=>element(),addEventListener:(name,fn)=>events.set(name,fn)};
  globalThis.window={addEventListener:(name,fn)=>windowEvents.set(name,fn)};
  t.after(()=>{globalThis.document=previous.document;globalThis.window=previous.window;});
  const refresh=()=>{timeline.prepare();timeline.render();};
  function install(next,label){project=next;state.revision++;writes.push(label);refresh();return true;}
  function modal(title,body,footer=''){
    modalTitle=title;modalHtml=body+footer;
    for(const match of modalHtml.matchAll(/<(?:input|button|select)\b[^>]*\bid="([^"]+)"[^>]*>/g)){
      const el=control(match[1]);el.disabled=/\bdisabled\b/.test(match[0]);
      const value=match[0].match(/\bvalue="([^"]*)"/);if(value)el.value=value[1];
    }
  }
  timeline=createTimeline({state,project:()=>project,clip:()=>project.animations[0],
    onImageSelect:options.onImageSelect,onImageDrop:options.onImageDrop,isImageDrag:options.isImageDrag,onViewChange:options.onViewChange,
    seek(time){if(options.previewOnSeek&&state.stage!=='animate')state.stage='preview';state.time=time;state.playing=false;seeks.push(time);timeline?.position();},refresh,updateTransport(){},
    edit:install,commit(label,fn){const next=structuredClone(project);fn(next);return install(next,label);},
    commands(edits,label){return install(applyEdit(project,{type:'batch',edits}),label);},
    insert(){return install(applyEdit(project,{type:'set_key',animationId:'pulse',boneId:state.selected,time:state.time,
      ...samplePose(project,'pulse',state.time)[state.selected]}),'记录当前姿势');},
    editable:()=>state.stage==='animate',onDrag:value=>activeDrag=value,toast:message=>messages.push(message),modal,closeDialog(){closed++;},rig:()=>rigCalls.push(true),editSource:id=>sources.push(id),contextMenu:menu=>menus.push(menu)});
  refresh();
  function event(target,x,extra={}){return {target,clientX:x,clientY:10,button:0,preventDefault(){},stopPropagation(){},...extra};}
  return {state,timeline,control,writes,seeks,menus,sources,messages,rigCalls,refresh,
    project:()=>project,html:()=>control('timelineTracks').innerHTML,
    load(next,grid){timeline.reset();timeline.restoreGrid(grid);project=next;state.revision++;refresh();},
    image:index=>cells[index],imageLane:()=>imageLanes[0],
    modal:()=>({title:modalTitle,html:modalHtml,closed}),
    ruler:()=>ruler,head:()=>head,edge:id=>edges.find(el=>el.dataset.rangeEdge===id),
    lane:id=>lanes.find(el=>el.dataset.bid===id),track:id=>tracks.find(el=>el.dataset.track===id),
    key:(id,index)=>keys.find(el=>el.closest('[data-bid]').dataset.bid===id&&+el.dataset.ki===index),
    marker:()=>markers[0],bands:()=>bands,drag:()=>activeDrag,
    down(target,x,extra){control('timelineTracks').onpointerdown(event(target,x,extra));},
    click(target,extra){control('timelineTracks').onclick(event(target,100,{detail:1,...extra}));},
    doubleClick(target,x){control('timelineTracks').ondblclick(event(target,x));},
    move:(x,y=10)=>events.get('pointermove')({clientX:x,clientY:y}),up:()=>events.get('pointerup')(),cancel:()=>events.get('pointercancel')(),
    menu(target,x){control('timelineTracks').oncontextmenu(event(target,x,{button:2}));return menus.at(-1);},
    action(label){const item=menus.at(-1).items.find(item=>item.label===label);assert.ok(item,`missing menu item ${label}`);assert.equal(!!item.disabled,false,`${label} should be enabled`);item.action();},
    disabled:label=>!!menus.at(-1).items.find(item=>item.label===label)?.disabled};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} ~= ${b}`);
function selectRange(ui){ui.down(ui.ruler(),300,{shiftKey:true});ui.move(700);ui.up();}

function pictures(t,options={}){
  const ui=harness(t,options);
  ui.project().animations[0].imageTracks={sprite:[{time:.25,texture:'t'},{time:.5,texture:'t',rect:{x:2,y:2,width:8,height:8}},{time:1.5,texture:'t'}]};
  ui.refresh();return ui;
}

test('pinned tracks are independent from selection, keyed filters and transient clip reveals',t=>{
  let saves=0;const ui=harness(t,{onViewChange:()=>saves++});
  const pin={dataset:{pinTrack:'target'},closest(s){return s==='[data-pin-track]'?this:null;}};
  ui.click(pin);assert.deepEqual(ui.timeline.selection().boneIds,[]);
  ui.control('trackKeyed').onclick();assert.equal(ui.track('target'),undefined);
  ui.timeline.reveal('target');assert.ok(ui.track('target'));assert.equal(ui.control('trackReturn').hidden,false);
  ui.control('trackReturn').onclick();assert.equal(ui.track('target'),undefined);
  ui.timeline.shortcut({key:'a',ctrlKey:true});assert.equal(ui.control('keyStats').textContent,'1 轨 · 3 键');
  ui.timeline.shortcut({key:'Escape'});assert.deepEqual(ui.timeline.captureGrid().fixed,['target']);
  ui.control('trackKeyed').onclick();assert.ok(ui.track('target'));
  assert.equal(saves,3);assert.deepEqual(ui.writes,[]);
});

test('shifted mixed curve selection snaps the grabbed key only, keeps subframes and can be edited vertically',t=>{
  const ui=pictures(t);ui.state.timeline='curves';
  const a=ui.project().animations[0];a.imageTracks.sprite[0].time=.25123;ui.refresh();
  ui.down(ui.image(0),201);ui.up();ui.down(ui.key('root',1),300,{ctrlKey:true});ui.up();
  ui.control('gridSnap').onclick();ui.down(ui.key('root',1),300);ui.move(334);ui.up();
  const changed=ui.project().animations[0];
  near(changed.tracks.root[1].time,.5+2/24);near(changed.imageTracks.sprite[0].time,.25123+2/24);
  assert.equal(ui.control('keyStats').textContent,'2 轨 · 2 键');assert.equal(ui.control('selEase').disabled,true);
  ui.down(ui.key('root',1),334);ui.move(334,17);ui.up();
  assert.notEqual(ui.project().animations[0].tracks.root[1].rotation,30);
  assert.deepEqual(ui.project().animations[0].imageTracks,changed.imageTracks);
  assert.equal(ui.control('keyStats').textContent,'2 轨 · 2 键');assert.equal(ui.writes.length,2);
});

test('move offsets recheck revision and permission, and canceled or out-of-bounds drags leave no edit',t=>{
  const ui=harness(t),before=structuredClone(ui.project());
  ui.menu(ui.key('root',1),300);const old=ui.menus.at(-1).items.find(i=>i.label==='移动所选关键帧…');
  old.action();assert.equal(ui.modal().title,'移动所选关键帧');
  ui.control('moveFrames').value='+2';ui.state.revision++;ui.control('applyMove').onclick();
  assert.match(ui.control('movePreview').textContent,/改变/);
  ui.control('cancelMove').onclick();ui.state.stage='preview';ui.state.revision++;
  ui.state.stage='animate';ui.control('selMove').onclick();ui.state.stage='preview';ui.control('applyMove').onclick();
  assert.match(ui.control('movePreview').textContent,/改变/);ui.control('cancelMove').onclick();
  ui.state.stage='animate';ui.down(ui.key('root',0),100);ui.move(200);ui.cancel();
  near(ui.state.time,.5);assert.ok(ui.key('root',1).classList.contains('picked'));
  ui.down(ui.key('root',1),300);ui.move(950);ui.up();
  assert.match(ui.messages.at(-1),/超出/);assert.deepEqual(ui.writes,[]);assert.deepEqual(ui.project(),before);
});
test('image cells select the right layer, move their shared divider and roll back cancelled drags',t=>{
  const picks=[],ui=pictures(t,{onImageSelect:(id,time)=>picks.push([id,time])});
  assert.match(ui.html(),/data-image-thumb="t"/);assert.match(ui.html(),/data-image-edge/);
  ui.down(ui.image(1),350);ui.up();
  assert.deepEqual(picks,[['sprite',.5]]);assert.equal(ui.state.selectedLayer,'sprite');
  assert.equal(ui.state.time,.5);assert.ok(ui.control('selEase').disabled);
  ui.down(ui.image(1).edge,300);ui.move(500);
  assert.equal(ui.image(0).style.width,'37.5%');assert.equal(ui.image(1).style.width,'25%');
  ui.cancel();assert.equal(ui.writes.length,0);assert.equal(ui.image(1).style.left,'25%');near(ui.state.time,.5);
  ui.down(ui.image(1).edge,300);ui.move(500);ui.up();
  assert.deepEqual(ui.writes,['调整图片停留时间']);
  assert.deepEqual(ui.project().animations[0].imageTracks.sprite.map(k=>k.time),[.25,1,1.5]);
  ui.down(ui.image(1).edge,500);ui.move(890);ui.up();
  assert.ok(ui.project().animations[0].imageTracks.sprite[1].time<1.5);
  assert.equal(picks.length,1,'drags do not open the image editor');
});

test('same-time image and pose keys remain distinct in multi-selection, paste and deletion',t=>{
  const ui=pictures(t),shortcut=(key,ctrlKey=true)=>ui.timeline.shortcut({key,ctrlKey});
  ui.down(ui.image(1),320);ui.up();
  ui.down(ui.key('root',1),300,{ctrlKey:true});ui.move(340);ui.up();
  const a=()=>ui.project().animations[0];
  near(a().imageTracks.sprite[1].time,.6);near(a().tracks.root[1].time,.6);
  shortcut('c');ui.down(ui.ruler(),500);ui.up();shortcut('v');
  assert.deepEqual(a().imageTracks.sprite[2].rect,{x:2,y:2,width:8,height:8});
  assert.equal(a().tracks.root[2].rotation,30);
  shortcut('Delete',false);assert.equal(a().tracks.root.length,3);assert.equal(a().imageTracks.sprite.length,3);
  ui.menu(ui.image(0),215);ui.action('复制关键帧');
  ui.menu(ui.image(1),540);ui.action('粘贴到此轨道');
  near(a().imageTracks.sprite[2].time,1.1);
  ui.click(ui.image(2),{detail:0});near(ui.state.time,1.1);
  ui.project().layers[0].locked=true;ui.refresh();ui.down(ui.image(1),350);ui.move(400);ui.up();
  near(a().imageTracks.sprite[1].time,.6);
});

test('timeline routes file and texture drops to the requested lane without consuming a preset drag',t=>{
  const drops=[],ui=pictures(t,{isImageDrag:e=>e.texture,onImageDrop:(layer,time,e,node)=>drops.push([layer,time,e.dataTransfer.files.length,node])});
  const drop=(target,types,texture=false,files=[])=>ui.control('timelineTracks').ondrop({target,type:'drop',texture,
    clientX:400,preventDefault(){},stopImmediatePropagation(){},dataTransfer:{types,files}});
  drop(ui.imageLane(),['Files'],false,[{},{}]);drop(ui.image(0),['application/x-atelier-project-asset'],true);
  drop(ui.lane('target'),['application/x-atelier-resource']);drop(ui.lane('target'),['application/x-atelier-project-asset']);
  drop(ui.lane('locked'),['Files'],false,[{}]);
  assert.deepEqual(drops,[['sprite',.75,2,'root'],['sprite',.75,0,'root'],[null,.75,0,'target']]);
});

test('track search waits for composed text, keeps the caret and does not edit the animation',t=>{
  const ui=harness(t),field=ui.control('trackSearch');
  field.setSelectionRange=(start,end)=>{field.selectionStart=start;field.selectionEnd=end;};
  field.value='guang';field.selectionStart=5;
  field.oninput({target:field,isComposing:true});
  assert.ok(ui.track('root')&&ui.track('target'));
  field.value='光';field.selectionStart=1;
  field.dispatchEvent({type:'compositionend'});
  assert.ok(ui.track('root'));assert.equal(ui.track('target'),undefined);
  assert.equal(document.activeElement,field);assert.equal(field.selectionEnd,1);
  assert.deepEqual(ui.writes,[]);
});

test('ordinary ruler drags continuously preview, stop playback and never create a time range',t=>{
  const ui=harness(t),before=structuredClone(ui.project());ui.state.playing=true;
  assert.equal(ui.control('timelineKeyActions').hidden,true,'empty key tools do not occupy toolbar space');
  ui.down(ui.ruler(),150);assert.equal(ui.state.playing,false);assert.equal(ui.drag().kind,'scrub');near(ui.state.time,.125);
  ui.move(151);near(ui.state.time,.1275,'sub-threshold movement still previews');
  ui.move(500);near(ui.state.time,1);ui.up();
  assert.equal(ui.timeline.selection().active,false);assert.equal(ui.timeline.playRange(),null);
  assert.equal(ui.control('clearSpan').disabled,true);assert.deepEqual(ui.project(),before);assert.equal(ui.writes.length,0);
});

test('Shift ruler selection enables range looping, with visible handles and a separate playback step',t=>{
  const ui=harness(t);selectRange(ui);
  assert.deepEqual(ui.timeline.playRange(),{start:.5,end:1.5});assert.equal(ui.state.playing,false);
  assert.equal(ui.control('spanLoop').getAttribute('aria-pressed'),'true');assert.equal(ui.control('clearSpan').disabled,false);
  assert.ok(ui.bands().every(band=>!band.hidden));assert.equal(ui.edge('start').hidden,false);assert.equal(ui.edge('end').hidden,false);
  ui.down(ui.ruler(),820);ui.move(860);ui.up();near(ui.state.time,1.9);
  assert.deepEqual(ui.timeline.playRange(),{start:.5,end:1.5},'ordinary scrubbing must preserve the existing range');
  ui.down(ui.head(),860,{shiftKey:true});assert.equal(ui.drag().kind,'scrub');ui.move(380);ui.up();near(ui.state.time,.7);
  assert.deepEqual(ui.timeline.playRange(),{start:.5,end:1.5},'the orange playhead always scrubs, including with Shift');
});

test('range edges resize, clamp to clip bounds, re-enable looping and roll back on cancellation',t=>{
  const ui=harness(t);selectRange(ui);ui.control('spanLoop').onclick();assert.equal(ui.timeline.playRange(),null);
  ui.down(ui.edge('start'),300);ui.move(400);ui.up();assert.deepEqual(ui.timeline.playRange(),{start:.75,end:1.5});
  ui.down(ui.edge('end'),700);ui.move(600);ui.up();assert.deepEqual(ui.timeline.playRange(),{start:.75,end:1.25});
  ui.control('spanLoop').onclick();ui.down(ui.edge('start'),400);ui.move(200);ui.cancel();
  assert.equal(ui.timeline.playRange(),null);assert.equal(ui.timeline.selection().start,.75);assert.equal(ui.timeline.selection().end,1.25);near(ui.state.time,1.25);
  ui.down(ui.edge('end'),600);ui.move(10000);ui.up();assert.deepEqual(ui.timeline.playRange(),{start:.75,end:2});
  ui.down(ui.edge('end'),900);ui.move(0);ui.up();const range=ui.timeline.playRange();
  assert.ok(range.end>range.start);near(range.start,.75);assert.ok(range.end-range.start<.0001);
  ui.control('clearSpan').onclick();assert.equal(ui.timeline.selection().active,false);assert.equal(ui.timeline.playRange(),null);
  assert.ok(ui.bands().every(band=>band.hidden));assert.equal(ui.writes.length,0,'preview ranges do not dirty authored clips');
});

test('right mouse down never starts a drag or writes keys, and ruler menu creates a bounded loop selection',t=>{
  const ui=harness(t);ui.state.playing=true;
  ui.down(ui.key('root',1),300,{button:2});assert.equal(ui.drag(),null);assert.equal(ui.state.playing,true);assert.equal(ui.writes.length,0);
  ui.menu(ui.ruler(),300);assert.equal(ui.state.playing,false);assert.equal(ui.disabled('清除选区'),true);
  assert.equal(ui.disabled('粘贴到此时间'),true);ui.action('将此处设为选区起点');assert.deepEqual(ui.timeline.playRange(),{start:.5,end:2});
  ui.menu(ui.ruler(),700);ui.action('将此处设为选区终点');assert.deepEqual(ui.timeline.playRange(),{start:.5,end:1.5});
  ui.menu(ui.ruler(),500);ui.action('关闭选区循环');assert.equal(ui.timeline.playRange(),null);
  ui.menu(ui.ruler(),500);ui.action('开启选区循环');assert.deepEqual(ui.timeline.playRange(),{start:.5,end:1.5});
  ui.menu(ui.ruler(),500);ui.action('清除选区');assert.equal(ui.timeline.selection().active,false);
  assert.equal(ui.writes.length,0);
});

test('key and track context menus perform real copy, retargeted paste, interpolation and deletion',t=>{
  const ui=harness(t);ui.menu(ui.key('root',1),300);assert.equal(ui.disabled('粘贴到此轨道'),true);
  assert.equal(ui.control('timelineKeyActions').hidden,false,'selecting keys reveals editing tools');
  ui.timeline.shortcut({key:'Escape'});assert.equal(ui.control('timelineKeyActions').hidden,true,'clearing an uncopied selection hides editing tools');
  ui.menu(ui.key('root',1),300);ui.action('复制关键帧');ui.timeline.shortcut({key:'Escape'});
  assert.equal(ui.control('timelineKeyActions').hidden,false,'clipboard contents keep paste discoverable without selected keys');
  ui.menu(ui.lane('target'),420);assert.equal(ui.disabled('粘贴到此轨道'),false);ui.action('粘贴到此轨道');
  const pasted=ui.project().animations[0].tracks.target[0];near(pasted.time,.8);assert.equal(pasted.rotation,30);
  ui.menu(ui.key('target',0),420);ui.action('插值 · 线性');assert.equal(ui.project().animations[0].tracks.target[0].easing,'linear');
  ui.menu(ui.key('target',0),420);ui.action('删除关键帧');assert.equal(ui.project().animations[0].tracks.target,undefined);
  ui.menu(ui.track('root'),420);ui.action('复制本轨道关键帧');
  ui.menu(ui.lane('target'),700);assert.equal(ui.disabled('粘贴到此轨道'),true,'out-of-range paste is disabled before dispatch');
  ui.menu(ui.lane('target'),100);ui.action('粘贴到此轨道');assert.equal(ui.project().animations[0].tracks.target.length,3);
  ui.menu(ui.track('target'),100);ui.action('删除本轨道关键帧');assert.equal(ui.project().animations[0].tracks.target,undefined);
});

test('hold and custom curve context actions change actual sampling in one apply transaction',async t=>{
  const ui=harness(t);ui.menu(ui.key('root',0),100);ui.action('插值 · 保持');
  assert.equal(ui.project().animations[0].tracks.root[0].easing,'step');
  assert.equal(samplePose(ui.project(),'pulse',.25).root.rotation,0);
  assert.equal(samplePose(ui.project(),'pulse',.5).root.rotation,30);
  ui.menu(ui.key('root',1),300);ui.action('自定义缓动…');
  assert.equal(ui.modal().title,'关键帧插值');assert.equal(ui.control('easeMode').value,'bezier');
  assert.equal(ui.control('easeControls').disabled,false);
  near(ui.control('easeValue0').valueAsNumber,1/3);near(ui.control('easeValue2').valueAsNumber,2/3);
  const before=ui.writes.length;
  for(const [i,value] of [.42,0,1,1].entries()){ui.control('easeValue'+i).value=String(value);ui.control('easeValue'+i).oninput();}
  assert.equal(ui.writes.length,before);await ui.control('easeApply').onclick();
  assert.equal(ui.writes.length,before+1);assert.equal(ui.modal().closed,1);
  assert.deepEqual(ui.project().animations[0].tracks.root[1].curve,[.42,0,1,1]);
  assert.equal(ui.project().animations[0].tracks.root[1].easing,'bezier');
  assert.ok(samplePose(ui.project(),'pulse',1.25).root.rotation>15,'ease-in retains more of the starting pose at halfway');
});

test('custom curve submission rejects a changed editing stage, revision or lock without writing keys',async t=>{
  const ui=harness(t);ui.menu(ui.key('root',1),300);ui.action('自定义缓动…');
  const before=structuredClone(ui.project());ui.state.stage='preview';await ui.control('easeApply').onclick();
  assert.equal(ui.writes.length,0);assert.equal(ui.control('easeError').hidden,false);assert.deepEqual(ui.project(),before);
  ui.state.stage='animate';ui.state.revision++;await ui.control('easeApply').onclick();assert.equal(ui.writes.length,0);
  ui.menu(ui.key('root',1),300);ui.action('自定义缓动…');ui.project().bones.find(n=>n.id==='root').locked=true;
  await ui.control('easeApply').onclick();assert.equal(ui.writes.length,0);
});

test('record action respects the clicked time and track; readonly sources keep mutations disabled',t=>{
  const ui=harness(t);ui.menu(ui.lane('target'),580);ui.action('记录当前姿势');
  assert.equal(ui.state.selected,'target');near(ui.project().animations[0].tracks.target[0].time,1.2);
  ui.menu(ui.track('locked'),100);
  for(const label of ['记录当前姿势','复制本轨道关键帧','删除本轨道关键帧','插值 · 线性','粘贴到此轨道'])assert.equal(ui.disabled(label),true,label);
  const p=ui.project();p.bones.find(b=>b.id==='target').instanceOwner='root';p.bones[0].sceneInstance={resourceId:'source'};
  ui.control('trackView').value='all';ui.control('trackView').onchange({target:ui.control('trackView')});
  ui.menu(ui.track('target'),100);assert.equal(ui.disabled('记录当前姿势'),true);ui.action('进入源场景编辑');assert.deepEqual(ui.sources,['source']);
});

test('event context menu edits the marker under the pointer without modifying transform tracks',t=>{
  const ui=harness(t),tracks=structuredClone(ui.project().animations[0].tracks);
  const menu=ui.menu(ui.marker(),300);assert.match(menu.label,/游戏事件 · hit · 1 s/);
  ui.action('在此处定位');near(ui.state.time,1);
  ui.menu(ui.marker(),300);ui.action('删除游戏事件');assert.deepEqual(ui.project().animations[0].events,[]);
  assert.deepEqual(ui.project().animations[0].tracks,tracks);
});

test('preview range dialog stays compact and usable in referenced scenes without retime controls or refusals',t=>{
  const ui=harness(t),p=ui.project();
  p.bones.find(b=>b.id==='target').sceneInstance={resourceId:'hero',bindings:{}};
  p.sceneLibrary={hero:{name:'角色源场景',scene:{name:'角色'}}};ui.refresh();
  const before=structuredClone(p);
  ui.control('selectSpan').onclick();
  assert.equal(ui.modal().title,'预览选区');
  assert.match(ui.modal().html,/id="rangeStart"/);assert.match(ui.modal().html,/id="rangeEnd"/);
  assert.doesNotMatch(ui.modal().html,/变速|暂不可用|rangeLen|rangeRate|applySpan|rangeSource/);
  const set=(id,value)=>{ui.control(id).value=String(value);ui.control(id).oninput();};
  set('rangeStart',.25);set('rangeEnd',1.25);assert.equal(ui.control('setSpan').disabled,false);
  ui.control('setSpan').onclick();assert.deepEqual(ui.timeline.playRange(),{start:.25,end:1.25});
  assert.equal(ui.state.playing,false);assert.equal(ui.state.time,.25);assert.equal(ui.modal().closed,1);
  ui.control('selectSpan').onclick();set('rangeEnd',.1);assert.equal(ui.control('setSpan').disabled,true);
  ui.control('setSpan').onclick();assert.deepEqual(ui.timeline.playRange(),{start:.25,end:1.25});
  ui.control('cancelSpan').onclick();assert.deepEqual(ui.timeline.playRange(),{start:.25,end:1.25});
  ui.control('selectSpan').onclick();assert.equal(ui.control('clearRangeDialog').disabled,false);ui.control('clearRangeDialog').onclick();
  assert.equal(ui.timeline.playRange(),null);assert.equal(ui.timeline.selection().active,false);
  assert.equal(ui.writes.length,0);assert.deepEqual(ui.project(),before,'preview operations never retime or dirty authored data');
  ui.control('editRange').onclick();assert.equal(ui.modal().title,'区间与变速');assert.match(ui.modal().html,/区间新时长/);
});

test('track and key selection never enter animation editing or discard a static tool context',t=>{
  const ui=harness(t,{stage:'assets'}),before=structuredClone(ui.project());
  for(const stage of ['assets','rig','preview','states']){
    ui.state.stage=stage;ui.state.tool='cut';ui.state.cut=[{x:2,y:3}];ui.state.inspectLayer=true;
    ui.click(ui.track('target'));
    assert.equal(ui.state.selected,'target');assert.equal(ui.state.stage,stage);
    assert.equal(ui.state.tool,'cut');assert.deepEqual(ui.state.cut,[{x:2,y:3}]);assert.equal(ui.state.inspectLayer,false);
    ui.down(ui.key('root',1),300);ui.move(600);ui.up();
    assert.equal(ui.state.selected,'root');assert.equal(ui.state.stage,stage);near(ui.state.time,.5);
    assert.equal(ui.drag(),null);assert.ok(ui.key('root',1).classList.contains('picked'));
    ui.click(ui.key('root',2),{detail:0});assert.equal(ui.state.stage,stage);near(ui.state.time,2);
    ui.menu(ui.track('target'),400);assert.equal(ui.state.stage,stage);
  }
  assert.deepEqual(ui.project(),before);assert.deepEqual(ui.writes,[]);
});

test('static timeline scrubbing, key selection, events and loop ranges work with the host preview transition',t=>{
  const ui=harness(t,{stage:'assets',previewOnSeek:true}),before=structuredClone(ui.project());
  ui.state.playing=true;ui.down(ui.ruler(),150);ui.move(700);ui.up();
  assert.equal(ui.state.stage,'preview');assert.equal(ui.state.playing,false);near(ui.state.time,1.5);
  ui.state.stage='rig';ui.down(ui.key('root',1),300);ui.up();
  assert.equal(ui.state.stage,'preview');near(ui.state.time,.5);assert.ok(ui.key('root',1).classList.contains('picked'));
  ui.click(ui.marker(),{detail:0});near(ui.state.time,1);assert.equal(ui.modal().title,'');
  selectRange(ui);assert.deepEqual(ui.timeline.playRange(),{start:.5,end:1.5});
  ui.down(ui.head(),400);ui.move(500);ui.up();near(ui.state.time,1);
  assert.equal(ui.state.stage,'preview');assert.deepEqual(ui.timeline.playRange(),{start:.5,end:1.5});
  assert.equal(ui.writes.length,0);assert.deepEqual(ui.project(),before);
});

test('preview key menus and toolbar allow copy but disable every mutation, including shortcuts and double-click',t=>{
  const ui=harness(t,{stage:'preview'}),before=structuredClone(ui.project());
  ui.menu(ui.key('root',1),300);
  for(const label of ['记录当前姿势','删除关键帧','插值 · 平滑','插值 · 线性','粘贴到此轨道']){
    assert.equal(ui.disabled(label),true,label);
    assert.equal(ui.menus.at(-1).items.find(item=>item.label===label).reason,'请先完成骨骼绑定或当前操作，再选择动作进行编辑。');
  }
  assert.equal(ui.disabled('复制关键帧'),false);ui.action('复制关键帧');
  assert.equal(ui.control('selCopy').disabled,false);
  for(const id of ['selDelete','selEase','selPaste'])assert.equal(ui.control(id).disabled,true,id);
  ui.timeline.shortcut({key:'Delete'});ui.timeline.shortcut({key:'v',ctrlKey:true});
  ui.control('selDelete').onclick();ui.control('selPaste').onclick();
  ui.control('selEase').onchange({target:{value:'linear'}});
  ui.doubleClick(ui.lane('target'),500);
  ui.menu(ui.ruler(),500);
  for(const label of ['记录所选节点的姿势','粘贴到此时间','添加游戏事件','添加动作阶段'])assert.equal(ui.disabled(label),true,label);
  assert.equal(ui.state.stage,'preview');assert.deepEqual(ui.project(),before);assert.deepEqual(ui.writes,[]);
  assert.ok(ui.messages.includes('请先完成骨骼绑定或当前操作，再选择动作进行编辑。'));
});

test('event context operations and retained menu callbacks recheck edit permission at submission time',t=>{
  const ui=harness(t),before=structuredClone(ui.project());
  ui.menu(ui.marker(),500);
  const staleDelete=ui.menus.at(-1).items.find(item=>item.label==='删除游戏事件').action;
  ui.menu(ui.lane('target'),500);
  const staleRecord=ui.menus.at(-1).items.find(item=>item.label==='记录当前姿势').action;
  ui.state.stage='preview';staleDelete();staleRecord();
  ui.menu(ui.marker(),500);assert.equal(ui.disabled('编辑游戏事件'),true);assert.equal(ui.disabled('删除游戏事件'),true);
  ui.down(ui.marker(),500);ui.move(700);ui.up();assert.equal(ui.drag(),null);near(ui.state.time,1);
  assert.equal(ui.state.stage,'preview');assert.deepEqual(ui.project(),before);assert.deepEqual(ui.writes,[]);
});

test('key, event, and curve drags cancel if editing ends before pointer-up, without writing their previews',t=>{
  const ui=harness(t),before=structuredClone(ui.project());
  ui.down(ui.key('root',1),300);ui.move(380);ui.state.stage='preview';ui.up();
  assert.equal(ui.drag(),null);assert.deepEqual(ui.project(),before);
  ui.state.stage='animate';ui.down(ui.marker(),500);ui.move(650);ui.state.stage='assets';ui.up();
  assert.equal(ui.drag(),null);assert.deepEqual(ui.project(),before);
  ui.state.stage='animate';ui.state.timeline='curves';ui.refresh();
  ui.down(ui.key('root',1),300);ui.move(300,30);assert.equal(ui.drag().kind,'key');
  ui.state.stage='preview';ui.up();assert.deepEqual(ui.project(),before);
  ui.state.stage='animate';ui.state.timeline='keys';ui.refresh();
  ui.down(ui.key('root',1),300);ui.state.stage='preview';ui.move(400);
  assert.equal(ui.drag(),null);ui.up();assert.deepEqual(ui.project(),before);assert.deepEqual(ui.writes,[]);
});

test('marker dialogs, retiming dialogs, and contact tools cannot save after leaving animation editing',t=>{
  const ui=harness(t),before=structuredClone(ui.project());
  ui.timeline.marker('events',0);ui.control('tagName').value='changed';
  ui.state.stage='preview';ui.control('saveTag').onclick();ui.control('delTag').onclick();
  assert.deepEqual(ui.project(),before);assert.equal(ui.modal().closed,0);
  ui.state.stage='animate';ui.control('editRange').onclick();
  ui.control('rangeLen').value='3';ui.control('rangeLen').oninput();assert.equal(ui.control('applySpan').disabled,false);
  ui.state.stage='preview';ui.control('applySpan').onclick();assert.deepEqual(ui.project(),before);
  ui.control('editRange').onclick();assert.equal(ui.control('rangeLen').disabled,true);assert.equal(ui.control('rangeRate').disabled,true);
  assert.equal(ui.control('applySpan').disabled,true);assert.equal(ui.control('setSpan').disabled,false);
  ui.control('setSpan').onclick();assert.deepEqual(ui.timeline.playRange(),{start:0,end:2});
  ui.refresh();assert.equal(ui.control('footEdit').disabled,true);ui.control('footEdit').onclick();assert.deepEqual(ui.rigCalls,[]);
  assert.deepEqual(ui.project(),before);assert.deepEqual(ui.writes,[]);
});

test('tab switches restore their own timeline viewport, while switching actions resets it',t=>{
  const ui=harness(t),host=ui.control('timelineTracks');
  const first=ui.project(),second={...structuredClone(first),id:'second-tab'};
  const viewport=()=>ui.timeline.captureGrid().viewport;
  ui.timeline.restoreGrid({fixed:['root'],fps:30});
  ui.refresh();
  ui.control('zoomMore').onclick();
  ui.control('zoomMore').onclick();
  host.scrollLeft=420;host.scrollTop=65;
  host.querySelector('.t-pins').scrollTop=20;
  const a=ui.timeline.captureGrid();
  assert.deepEqual(a.viewport,{clipId:'pulse',zoom:3,scrollTop:65,scrollLeft:420,pinScroll:20});

  ui.load(second,undefined);
  assert.deepEqual(viewport(),{clipId:'pulse',zoom:1,scrollTop:0,scrollLeft:0,pinScroll:0});
  ui.control('zoomMore').onclick();
  host.scrollLeft=95;host.scrollTop=35;
  const b=ui.timeline.captureGrid();
  ui.load(first,a);
  assert.deepEqual(viewport(),a.viewport);
  assert.equal(host.querySelector('.t-pins').scrollLeft,420);
  assert.equal(ui.control('zoomReset').textContent,'3×');
  ui.load(second,b);
  assert.deepEqual(viewport(),b.viewport);
  ui.load(first,a);
  first.animations.unshift({...first.animations[0],id:'different-action'});
  ui.refresh();
  assert.deepEqual(viewport(),{clipId:'different-action',zoom:1,scrollTop:0,scrollLeft:0,pinScroll:0});

  ui.load(first,a);
  assert.equal(viewport().zoom,1,'a saved viewport for another action is ignored');
  ui.load(first,{fps:30,fixed:['root'],viewport:{clipId:'different-action',zoom:99,scrollTop:-5,scrollLeft:NaN,pinScroll:'21'}});
  assert.deepEqual(viewport(),{clipId:'different-action',zoom:1,scrollTop:0,scrollLeft:0,pinScroll:0});
  assert.equal(ui.timeline.captureGrid().fps,30,'legacy grid preferences remain readable');
});

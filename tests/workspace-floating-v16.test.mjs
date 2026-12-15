import test from 'node:test';
import assert from 'node:assert/strict';
import {setupWorkspace} from '../dist/workspace.js';
import {closeContextMenu} from '../dist/context-menu.js';
import {defaultWorkspace,namedWorkspaceKey} from '../dist/workspace-layout.js';

// Exercise the installed controller handlers and real layout operations. This
// DOM supplies bounded geometry; it does not implement docking or gesture logic.
function harness(t,preferences,{stored=new Map(),...options}={}){
  const old=Object.fromEntries(['document','window','localStorage','requestAnimationFrame','cancelAnimationFrame'].map(k=>[k,globalThis[k]]));
  const screen={width:1200,height:720},writes=[],frames=new Map();let nextFrame=0,doc,win,app,grid;
  if(preferences)stored.set('atelier-motion.workspace.2',JSON.stringify(preferences));
  function events(target){
    target.listeners=new Map();target.addEventListener=(name,fn)=>{const list=target.listeners.get(name)||[];list.push(fn);target.listeners.set(name,list);};
    target.removeEventListener=(name,fn)=>target.listeners.set(name,(target.listeners.get(name)||[]).filter(item=>item!==fn));
    target.emit=(name,data={})=>{
      const event={target:data.target||target,currentTarget:target,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.stopped=true;this.immediate=true;},...data};
      for(const fn of [...(target.listeners.get(name)||[])]){fn(event);if(event.immediate)break;}
      if(!event.immediate)target['on'+name]?.(event);return event;
    };return target;
  }
  function matches(node,selector){
    return selector.split(',').some(raw=>{
      const s=raw.trim();if(!s)return false;
      if(s==='[hidden]')return node.hidden;
      if(s.startsWith('.'))return node.classList.contains(s.slice(1));
      if(s.startsWith('#'))return node.id===s.slice(1);
      const attr=s.match(/^(\w+)?\[([^=\]]+)(?:="([^"]*)")?\]$/);
      if(attr){const actual=attr[2].startsWith('data-')?node.dataset[attr[2].slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]:node.attributes.get(attr[2])??node[attr[2]];return (!attr[1]||node.tagName===attr[1].toUpperCase())&&(attr[3]===undefined?actual!==undefined:String(actual)===attr[3]);}
      return node.tagName===s.toUpperCase();
    });
  }
  const descendants=node=>node.children.flatMap(child=>[child,...descendants(child)]);
  const rect=(left,top,width,height)=>({left,top,right:left+width,bottom:top+height,width,height});
  function node(tag='div',id='',className=''){
    const el=events({tagName:tag.toUpperCase(),id,className,children:[],parentElement:null,dataset:{},attributes:new Map(),hidden:false,disabled:false,tabIndex:-1,value:'',captures:new Set()});let text='',html='';
    el.style={setProperty(key,value){this[key]=value;}};
    const names=()=>new Set(el.className.split(/\s+/).filter(Boolean));
    el.classList={contains:name=>names().has(name),add(...items){const set=names();for(const name of items)set.add(name);el.className=[...set].join(' ');},remove(...items){const set=names();for(const name of items)set.delete(name);el.className=[...set].join(' ');},toggle(name,on){const yes=on===undefined?!names().has(name):!!on;yes?this.add(name):this.remove(name);return yes;}};
    el.setAttribute=(name,value)=>el.attributes.set(name,String(value));el.getAttribute=name=>el.attributes.get(name);el.removeAttribute=name=>{el.attributes.delete(name);if(name.startsWith('data-'))delete el.dataset[name.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())];};
    el.remove=()=>{if(el.parentElement)el.parentElement.children=el.parentElement.children.filter(child=>child!==el);el.parentElement=null;};
    el.append=(...children)=>{for(const child of children){child.remove();el.children.push(child);child.parentElement=el;}};
    el.replaceChildren=(...children)=>{for(const child of [...el.children])child.remove();el.append(...children);};
    el.querySelectorAll=selector=>descendants(el).filter(child=>matches(child,selector));el.querySelector=selector=>el.querySelectorAll(selector)[0]||null;
    el.closest=selector=>{for(let item=el;item;item=item.parentElement)if(matches(item,selector))return item;return null;};
    el.contains=child=>child===el||descendants(el).includes(child);
    el.focus=()=>{doc.activeElement=el;for(let item=el;item;item=item.parentElement)item.emit('focusin',{target:el});};
    el.click=()=>el.emit('click');el.setPointerCapture=id=>el.captures.add(id);el.hasPointerCapture=id=>el.captures.has(id);el.releasePointerCapture=id=>{el.captures.delete(id);el.emit('lostpointercapture',{pointerId:id});};
    Object.defineProperties(el,{firstElementChild:{get:()=>el.children[0]||null},isConnected:{get:()=>!!doc?.body.contains(el)},textContent:{get:()=>text+el.children.map(child=>child.textContent).join(''),set:value=>{text=String(value);el.replaceChildren();}},innerHTML:{get:()=>html,set:value=>{html=String(value);el.replaceChildren();}},clientWidth:{get:()=>el.getBoundingClientRect().width},clientHeight:{get:()=>el.getBoundingClientRect().height}});
    el.getBoundingClientRect=()=>{
      const W=screen.width,H=screen.height,L=parseFloat(app?.style['--ws-left'])||0,R=parseFloat(app?.style['--ws-right'])||0,B=parseFloat(app?.style['--ws-bottom'])||0,P=parseFloat(app?.style['--ws-project'])||0;
      if(el===doc?.body||id==='app')return rect(0,0,W,H+110);
      if(el===grid)return rect(0,80,W,H);
      if(el.classList.contains('viewport-section')||id==='canvasWrap'||id==='stageCanvas')return rect(L+4,80,W-L-R-8,H-B-4);
      if(el.dataset.dockZone){const z=el.dataset.dockZone;return z==='left'?rect(0,80,L,H-B-4):z==='right'?rect(W-R,80,R,H-B-4):z==='project'?rect(0,80+H-B,P,B):rect(P+4,80+H-B,W-P-4,B);}
      if(el.dataset.dockGuide){const z=el.dataset.dockGuide;return z==='left'?rect(18,80+H*.35-36,105,74):z==='right'?rect(W-123,80+H*.35-36,105,74):z==='project'?rect(W*.25-52,80+H-104,105,74):rect(W*.75-53,80+H-104,105,74);}
      if(el.dataset.floatingPanel)return rect(parseFloat(el.style.left)||0,80+(parseFloat(el.style.top)||0),parseFloat(el.style.width)||300,parseFloat(el.style.height)||300);
      if(el.classList.contains('ws-tabs')||el.classList.contains('ws-tabstrip')){const r=el.closest('.ws-zone').getBoundingClientRect();return rect(r.left,r.top,r.width,28);}
      if(el.dataset.dockTab){const r=el.parentElement.getBoundingClientRect(),index=el.parentElement.children.indexOf(el);return rect(r.left+index*100,r.top,100,28);}
      if(el.classList.contains('ws-floating-title')){const r=el.closest('.ws-floating-window').getBoundingClientRect();return rect(r.left+5,r.top,r.width-104,28);}
      if(el.classList.contains('context-menu'))return rect(0,0,242,32*el.children.length);
      if(el.classList.contains('ws-toolbar-button'))return rect(W-150,50,120,28);
      if(el.parentElement)return el.parentElement.getBoundingClientRect();return rect(0,0,80,28);
    };return el;
  }
  doc=events({body:node('body')});win=events({get innerWidth(){return screen.width;},get innerHeight(){return screen.height+110;}});
  doc.createElement=tag=>node(tag);doc.getElementById=id=>[doc.body,...descendants(doc.body)].find(item=>item.id===id)||null;doc.activeElement=doc.body;
  app=node('main','app');grid=node('div','','editor-grid');const note=node('div','','workspace-note'),viewport=node('section','','viewport-section'),wrap=node('div','canvasWrap'),canvas=node('canvas','stageCanvas');
  wrap.append(canvas);viewport.append(wrap);grid.append(viewport);app.append(note,grid);doc.body.append(app,node('div','dialogRoot'));
  for(const id of ['leftPanel','rightPanel','projectPanel','timelinePanel'])grid.append(node('section',id));
  const input=node('input','inspectorValue');input.type='number';input.value='42';doc.getElementById('rightPanel').append(input);
  globalThis.document=doc;globalThis.window=win;globalThis.localStorage={getItem:key=>stored.get(key)||null,setItem(key,value){stored.set(key,value);writes.push(value);}};
  globalThis.requestAnimationFrame=fn=>{frames.set(++nextFrame,fn);return nextFrame;};globalThis.cancelAnimationFrame=id=>frames.delete(id);
  t.after(()=>{closeContextMenu();for(const [key,value] of Object.entries(old))globalThis[key]=value;});
  const workspace=setupWorkspace(options);
  const pointer=(x,y,extra={})=>({clientX:x,clientY:y,pointerId:1,button:0,isPrimary:true,...extra});
  return {workspace,screen,writes,input,document:doc,control:doc.getElementById,
    down(el,x,y){el.emit('pointerdown',pointer(x,y));},move:(x,y)=>win.emit('pointermove',pointer(x,y)),up:(x,y)=>win.emit('pointerup',pointer(x,y)),
    key:key=>doc.emit('keydown',{key,target:doc.activeElement,isComposing:false}),cancel:()=>win.emit('pointercancel',{pointerId:1}),
    resize(width,height){screen.width=width;screen.height=height;win.emit('resize');},
    persisted:()=>JSON.parse(stored.get('atelier-motion.workspace.2')),
    menu(label){const button=doc.body.querySelectorAll('.context-menu-item').find(item=>item.textContent===label);assert.ok(button,'missing menu item '+label);button.click();},
    grip:(id,edge)=>doc.getElementById('floatingPanel-'+id).querySelector('[data-float-edge="'+edge+'"]')};
}

test('switching or reopening a dock keeps the other tabs, focused fields and panel hosts in place',t=>{
  const ui=harness(t);
  ui.workspace.dockPanel('resources','left');
  ui.workspace.showPanel('hierarchy');
  const tree=ui.control('dockTab-hierarchy'),timeline=ui.control('dockTab-animation');
  const inspector=ui.control('dockTab-inspector'),host=ui.control('rightPanel').parentElement;
  const resources=ui.control('dockTab-resources');
  ui.input.focus();
  ui.workspace.showPanel('resources');
  assert.equal(ui.document.activeElement,ui.input);
  assert.equal(ui.control('dockTab-inspector'),inspector);
  assert.equal(ui.control('rightPanel').parentElement,host);
  assert.equal(ui.control('dockTab-animation'),timeline);
  assert.equal(tree.getAttribute('aria-selected'),'false');
  assert.equal(resources.getAttribute('aria-selected'),'true');
  assert.equal(ui.control('leftPanel').hidden,true);
  resources.emit('keydown',{key:'ArrowLeft'});
  assert.equal(ui.document.activeElement,tree);
  assert.equal(tree.getAttribute('aria-selected'),'true');
  assert.equal(ui.control('leftPanel').hidden,false);
  ui.workspace.showPanel('hierarchy');
  assert.equal(ui.control('dockTab-hierarchy'),tree);
});

test('a maximized dock follows keyboard selection and restores focus to the visible tab on Escape',t=>{
  const ui=harness(t),zone=ui.control('dockZone-left');
  ui.workspace.dockPanel('resources','left');
  ui.control('dockTab-resources').emit('dblclick');
  assert.equal(ui.document.activeElement,ui.control('dockTab-resources'));
  ui.document.activeElement.emit('keydown',{key:'ArrowLeft'});
  assert.ok(zone.classList.contains('is-maximized'));
  assert.equal(ui.control('leftPanel').hidden,false);
  assert.equal(ui.document.activeElement,ui.control('dockTab-hierarchy'));
  ui.key('Escape');
  assert.equal(ui.control('app').classList.contains('ws-maximized'),false);
  assert.equal(ui.document.activeElement,ui.control('dockTab-hierarchy'));
  assert.equal(ui.persisted().active.left,'hierarchy');
});

test('panel menus float the real panel, closing restores to its floating rectangle and the window menu is modal-safe',t=>{
  const ui=harness(t),panel=ui.control('rightPanel');
  assert.equal(ui.control('app').style['--ws-bottom'],'280px');
  ui.control('dockTab-inspector').emit('contextmenu',{clientX:1000,clientY:100});ui.menu('设为浮动窗口');
  const before=ui.workspace.getLayout().floating.inspector;assert.ok(before);assert.equal(panel.parentElement.parentElement.id,'floatingPanel-inspector');assert.equal(panel.hidden,false);
  assert.deepEqual(ui.persisted().floating.inspector,before);
  ui.control('floatingPanel-inspector').querySelector('[data-float-action="close"]').click();assert.equal(panel.hidden,true);
  ui.workspace.focusPanel('inspector');assert.deepEqual(ui.workspace.getLayout().floating.inspector,before);assert.equal(panel.hidden,false);
  const modal=ui.document.createElement('div');ui.control('dialogRoot').append(modal);
  ui.control('dockTab-hierarchy').emit('contextmenu',{clientX:30,clientY:90});assert.equal(ui.document.body.querySelector('.context-menu'),null);
});

test('dock tab gestures create a floating panel only on release, Escape rolls back and a floating title can dock again',t=>{
  const ui=harness(t),initial=ui.workspace.getLayout();
  ui.down(ui.control('dockTab-hierarchy'),50,94);ui.move(600,250);
  assert.deepEqual(ui.workspace.getLayout(),initial);ui.key('Escape');assert.deepEqual(ui.workspace.getLayout(),initial);
  ui.down(ui.control('dockTab-hierarchy'),50,94);ui.move(600,250);ui.up(600,250);
  assert.ok(ui.workspace.getLayout().floating.hierarchy);assert.equal(ui.control('leftPanel').parentElement.parentElement.id,'floatingPanel-hierarchy');
  const r=ui.control('floatingTitle-hierarchy').getBoundingClientRect();ui.down(ui.control('floatingTitle-hierarchy'),r.left+30,r.top+12);ui.move(1120,300);ui.up(1120,300);
  const docked=ui.workspace.getLayout();assert.equal(docked.floating.hierarchy,undefined);assert.ok(docked.zones.right.includes('hierarchy'));assert.equal(ui.control('leftPanel').parentElement.parentElement.dataset.dockZone,'right');
});

test('floating moves and corner resizes persist only at completion, and Escape or capture loss restores the original frame',t=>{
  const ui=harness(t);ui.workspace.floatPanel('inspector',{x:350,y:100,width:340,height:350});
  const original=ui.workspace.getLayout(),saved=ui.persisted(),title=ui.control('floatingTitle-inspector');
  ui.down(title,390,194);ui.move(450,224);assert.equal(ui.workspace.getLayout().floating.inspector.x,410);assert.deepEqual(ui.persisted(),saved);
  ui.key('Escape');assert.deepEqual(ui.workspace.getLayout(),original);assert.deepEqual(ui.persisted(),saved);
  ui.down(title,390,194);ui.move(450,224);ui.up(450,224);assert.equal(ui.persisted().floating.inspector.x,410);
  const moved=ui.workspace.getLayout(),handle=ui.grip('inspector','se');
  ui.down(handle,750,560);ui.move(830,600);assert.equal(ui.workspace.getLayout().floating.inspector.width,420);assert.deepEqual(ui.persisted(),moved);
  ui.key('Escape');assert.deepEqual(ui.workspace.getLayout(),moved);
  ui.down(handle,750,560);ui.move(830,600);handle.emit('lostpointercapture',{pointerId:1});assert.deepEqual(ui.workspace.getLayout(),moved);
  ui.down(handle,750,560);ui.move(830,600);ui.up(830,600);assert.equal(ui.persisted().floating.inspector.width,420);assert.equal(ui.persisted().floating.inspector.height,390);
});

test('bringing a window forward keeps inspector input focus, and resizing the browser makes all floating frames reachable',t=>{
  const ui=harness(t);ui.workspace.floatPanel('inspector',{x:800,y:350,width:340,height:350});ui.workspace.floatPanel('resources',{x:400,y:100,width:480,height:300});
  ui.input.focus();assert.equal(ui.document.activeElement,ui.input);assert.equal(ui.input.value,'42');assert.equal(ui.workspace.getLayout().floatOrder.at(-1),'inspector');
  assert.equal(ui.input.parentElement.id,'rightPanel','raising a window never recreates or replaces editor controls');
  ui.resize(390,340);
  for(const frame of Object.values(ui.workspace.getLayout().floating)){assert.ok(frame.x>=8&&frame.y>=8);assert.ok(frame.x+frame.width<=382&&frame.y+frame.height<=332);}
  assert.deepEqual(ui.persisted(),ui.workspace.getLayout());ui.workspace.dockPanel('inspector');assert.ok(ui.workspace.getLayout().zones.right.includes('inspector'));
});

test('the larger default lower area preserves saved dimensions until the user explicitly resets the layout',t=>{
  const preferences=defaultWorkspace();preferences.sizes.bottom=205;
  const ui=harness(t,preferences);assert.equal(ui.control('app').style['--ws-bottom'],'205px');assert.equal(ui.persisted().sizes.bottom,205);
  ui.workspace.setPreset('standard');assert.equal(ui.control('app').style['--ws-bottom'],'280px');assert.equal(ui.persisted().sizes.bottom,undefined);
});

test('named layouts preserve legacy preferences, active tabs, floating frames and preview settings after reopening',async t=>{
  const stored=new Map(),preferences=defaultWorkspace(),frames={inspector:{x:670,y:60,width:410,height:480},resources:{x:90,y:110,width:520,height:350}};
  preferences.sizes.bottom=247;
  let preview={height:235,collapsed:false};
  const options={stored,previewPreferences:{get:()=>({...preview}),set:value=>{preview=value;}}};
  await t.test('save two independent layouts',t=>{
    const ui=harness(t,preferences,options),{workspace}=ui;
    assert.equal(workspace.getLayout().sizes.bottom,247);
    workspace.dockPanel('animation','left');
    const animation=ui.persisted();
    workspace.saveNamedLayout(' 动画 ');
    assert.deepEqual(ui.persisted(),animation);
    workspace.floatPanel('inspector',frames.inspector);
    workspace.floatPanel('resources',frames.resources);
    preview={height:150,collapsed:true};
    workspace.saveNamedLayout('网格');
    assert.throws(()=>workspace.saveNamedLayout('动画'),/名称已存在/);
    assert.throws(()=>workspace.saveNamedLayout('  '),/有效的布局名称/);
    workspace.setPreset('scene');
    assert.equal(preview.height,150);
    assert.deepEqual(workspace.listNamedLayouts(),['动画','网格']);
  });
  await t.test('reopen and apply snapshots without rewriting them when constrained',t=>{
    const snapshot=stored.get(namedWorkspaceKey),ui=harness(t,null,options),{workspace}=ui;
    assert.deepEqual(workspace.listNamedLayouts(),['动画','网格']);
    assert.equal(workspace.getLayout().preset,'scene');
    workspace.applyNamedLayout('动画');
    assert.equal(workspace.getLayout().active.left,'animation');
    assert.equal(workspace.getLayout().sizes.bottom,247);
    assert.deepEqual(preview,{height:235,collapsed:false});
    workspace.applyNamedLayout('网格');
    assert.deepEqual(workspace.getLayout().floating,frames);
    assert.deepEqual(workspace.getLayout().floatOrder,['inspector','resources']);
    assert.deepEqual(preview,{height:150,collapsed:true});
    ui.resize(390,340);
    workspace.applyNamedLayout('网格');
    assert.ok(workspace.getLayout().floating.inspector.width<410);
    assert.equal(stored.get(namedWorkspaceKey),snapshot);
    ui.resize(1200,720);
    workspace.applyNamedLayout('网格');
    assert.deepEqual(workspace.getLayout().floating,frames);
  });
});

test('switching named layout cancels float and dock gestures and restores focus on the replacement tab',t=>{
  const preview={cancelled:0,cancel(){this.cancelled++;}},activated=[];
  const ui=harness(t,null,{previewPreferences:preview,onPanelActivated:id=>activated.push(id)}),{workspace}=ui;
  workspace.dockPanel('inspector','left');
  workspace.saveNamedLayout('动画');
  workspace.floatPanel('inspector',{x:350,y:100,width:340,height:350});
  const title=ui.control('floatingTitle-inspector');
  ui.down(title,390,194);ui.move(450,224);
  assert.equal(workspace.getLayout().floating.inspector.x,410);
  workspace.applyNamedLayout('动画');
  assert.equal(title.hasPointerCapture(1),false);
  ui.up(450,224);
  assert.deepEqual(workspace.getLayout().floating,{});
  assert.equal(workspace.getLayout().active.left,'inspector');
  assert.equal(ui.document.activeElement,ui.control('dockTab-inspector'));
  const tree=ui.control('dockTab-hierarchy');
  ui.down(tree,50,94);ui.move(600,250);
  assert.ok(ui.control('app').classList.contains('ws-docking'));
  workspace.applyNamedLayout('动画');
  assert.equal(tree.hasPointerCapture(1),false);
  ui.up(600,250);
  assert.equal(ui.control('app').classList.contains('ws-docking'),false);
  assert.equal(workspace.getLayout().active.left,'inspector');
  assert.deepEqual(activated,[]);
  assert.equal(preview.cancelled,3);
});

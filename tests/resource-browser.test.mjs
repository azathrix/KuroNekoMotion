import test from 'node:test';
import assert from 'node:assert/strict';
import {initResourceBrowser,sortResourceItems,RESOURCE_BROWSER_VIEW_KEY} from '../dist/resource-browser.js';
import {newAsset} from '../dist/asset-model.js';
import {addTextureResource,placeTextureResource,RESOURCE_MIME,decodeResourceDragMany} from '../dist/resource-model.js';

// The small DOM below supplies rendered cards and events to the real controller.
// Selection, keyboard scoping, callbacks and mutation guards are not reimplemented.
function harness({storedView,blockedStorage=false}={}){
  let project=newAsset('scene','Resource selection',400,300,'blank.png'), writable=true, browser;
  const ids=['Alpha','Beta','Gamma','Delta'].map(name=>addTextureResource(project,{name,src:name+'.png',width:80,height:40}));
  const refs=ids.map(id=>({kind:'texture',id})),single=[],batches=[],reimports=[],commits=[],errors=[],menus=[];
  const stored=new Map(storedView?[[RESOURCE_BROWSER_VIEW_KEY,storedView]]:[]);
  const doc={activeElement:null,defaultView:{get localStorage(){if(blockedStorage)throw Error('Storage disabled');return {getItem:key=>stored.get(key),setItem:(key,value)=>stored.set(key,value)};}}};
  function element(name,parent=null,dataset={}){
    let html='';const attributes=new Map(),classes=new Set(),listeners=new Map();
    const el={name,parent,dataset,ownerDocument:doc,listeners,hidden:false,disabled:false,clientWidth:300,offsetWidth:84,
      classList:{add:value=>classes.add(value),remove:value=>classes.delete(value),contains:value=>classes.has(value),toggle(value,on){on?classes.add(value):classes.delete(value);}},
      addEventListener:(type,fn)=>listeners.set(type,fn),setAttribute:(key,value)=>attributes.set(key,value),getAttribute:key=>attributes.get(key),removeAttribute:key=>attributes.delete(key),
      focus(){doc.activeElement=el;},scrollIntoView(){},getBoundingClientRect:()=>({left:10,right:60,top:10,bottom:40,width:50,height:30}),
      contains(target){for(let current=target;current;current=current.parent)if(current===el)return true;return false;},
      closest(selector){
        if(selector==='input,textarea')return name==='search'?el:null;
        for(const [key,query] of [['resourceKey','[data-resource-key]'],['rbFilter','[data-rb-filter]'],['rbView','[data-rb-view]'],['rbSort','[data-rb-sort]'],['rbAction','[data-rb-action]'],['rbUsage','[data-rb-usage]']])if(selector===query&&dataset[key]!==undefined)return el;
        return parent?.closest(selector)||null;
      },
      querySelectorAll:()=>[],querySelector:()=>null,
      get innerHTML(){return html;},set innerHTML(value){html=value;if(name==='list')parseCards(value);}
    };return el;
  }
  const container=element('container'),list=element('list',container),details=element('details',container),search=element('search',container),count=element('count',container),hint=element('hint',container),location=element('location',container);
  const detailsToggle=element('detailsToggle',container,{rbAction:'toggle-details'});
  const filters=['all','texture','scene','reference'].map(kind=>element('filter',container,{rbFilter:kind}));
  const views=['list','grid'].map(view=>element('view',container,{rbView:view}));
  const counters=['all','texture','scene','reference'].map(kind=>element('counter',container,{rbCount:kind}));
  let cards=[];
  function parseCards(html){
    cards=[...html.matchAll(/<(?:button type="button"|div) class="rb-item"[^>]*aria-selected="([^"]+)" data-resource-key="([^"]+)"/g)].map(match=>{
      const card=element('card',list,{resourceKey:match[2]});card.setAttribute('aria-selected',match[1]);return card;
    });
  }
  list.querySelectorAll=selector=>selector==='[data-resource-key]'?cards:[];
  list.querySelector=selector=>selector==='.rb-item'?cards[0]:null;
  container.querySelector=selector=>({'.rb-list':list,'.rb-inspector':details,'input[type=search]':search,'.rb-count':count,'.rb-hint':hint,'.rb-location':location,'[data-rb-action="toggle-details"]':detailsToggle})[selector]||null;
  container.querySelectorAll=selector=>selector==='[data-rb-count]'?counters:selector==='[data-rb-filter]'?filters:selector==='[data-rb-view]'?views:[];
  browser=initResourceBrowser({container,getProject:()=>project,canEdit:()=>writable,
    onPlace:(ref,placement)=>single.push({ref,placement}),onPlaceMany:(refs,placement)=>batches.push({refs,placement}),onReimport:ref=>reimports.push(ref),
    contextMenu:menu=>menus.push(menu),toast:(message,error)=>{if(error)errors.push(message);},
    commit(label,fn){const next=structuredClone(project);try{fn(next);project=next;commits.push(label);browser.render();return true;}catch(error){errors.push(error.message);return false;}}
  });
  const card=index=>cards.find(value=>value.dataset.resourceKey==='texture:'+ids[index]);
  function event(target,extra={}){return{target,prevented:false,stopped:false,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra};}
  const click=(index,extra)=>container.listeners.get('click')(event(card(index),extra));
  const key=(value,extra={},target=list)=>{const e=event(target,{key:value,...extra});container.listeners.get('keydown')(e);return e;};
  function menu(index){container.listeners.get('contextmenu')(event(card(index),{clientX:20,clientY:30}));return menus.at(-1);}
  return {browser,ids,refs,doc,list,details,detailsToggle,count,hint,location,stored,container,single,batches,reimports,commits,errors,card,click,key,menu,
    visibleIds:()=>cards.map(card=>card.dataset.resourceKey),
    sort(name){const button=element('sort',list,{rbSort:name});container.listeners.get('click')(event(button));return button;},
    view(name){container.listeners.get('click')(event(views.find(value=>value.dataset.rbView===name)));},
    filter(kind){container.listeners.get('click')(event(filters.find(value=>value.dataset.rbFilter===kind)));},
    setWritable(value){writable=value;browser.render();},
    project:()=>project,
    used(index){project=structuredClone(project);placeTextureResource(project,ids[index]);browser.render();},
    search(value){search.value=value;search.listeners.get('input')();},
    action(name){const button=element('action',details,{rbAction:name});container.listeners.get('click')(event(button));},
    drag(index){const store=new Map(),dataTransfer={types:[],setData(type,value){store.set(type,value);this.types.push(type);},getData:type=>store.get(type)};
      const e=event(card(index),{dataTransfer});list.listeners.get('dragstart')(e);return{event:e,transfer:dataTransfer};},
    replaceProject(value){project=value;browser.render();}
  };
}

test('resource clicks implement Ctrl toggling, anchored Shift ranges and filtered Ctrl A with visible feedback',()=>{
  const ui=harness();assert.equal(ui.details.hidden,true);
  ui.click(0);ui.click(2,{ctrlKey:true});assert.deepEqual(ui.browser.getSelections(),[ui.refs[0],ui.refs[2]]);
  assert.equal(ui.card(0).getAttribute('aria-selected'),'true');assert.equal(ui.card(1).getAttribute('aria-selected'),'false');
  assert.match(ui.details.innerHTML,/已选择 2 项资源/);assert.match(ui.count.textContent,/已选 2 项/);
  ui.click(0,{ctrlKey:true});assert.deepEqual(ui.browser.getSelections(),[ui.refs[2]]);
  ui.click(0);ui.click(2,{shiftKey:true});assert.deepEqual(ui.browser.getSelections(),ui.refs.slice(0,3));
  ui.key('ArrowRight',{shiftKey:true});assert.deepEqual(ui.browser.getSelections(),ui.refs);
  ui.key('ArrowLeft',{shiftKey:true});assert.deepEqual(ui.browser.getSelections(),ui.refs.slice(0,3),'shrinking a range uses the original anchor');
  ui.search('ta');const e=ui.key('a',{ctrlKey:true});assert.equal(e.prevented,true);assert.equal(e.stopped,true);
  assert.deepEqual(ui.browser.getSelections(),[ui.refs[1],ui.refs[3]],'select all is limited to the current search');
  ui.key('Escape');assert.deepEqual(ui.browser.getSelections(),[]);assert.equal(ui.details.hidden,true);
});

test('batch right click and Enter preserve the selected set and delegate placement once; drag includes the complete selection',()=>{
  const ui=harness();ui.click(0);ui.click(2,{ctrlKey:true});
  const menu=ui.menu(0);assert.match(menu.label,/2 项/);assert.deepEqual(ui.browser.getSelections(),[ui.refs[0],ui.refs[2]]);
  ui.key('Enter');assert.equal(ui.batches.length,1);assert.deepEqual(ui.batches[0].refs,[ui.refs[0],ui.refs[2]]);assert.equal(ui.single.length,0);
  const {event,transfer}=ui.drag(2);assert.equal(event.prevented,false);
  assert.deepEqual(decodeResourceDragMany(ui.project(),transfer.getData(RESOURCE_MIME)),[ui.refs[0],ui.refs[2]]);
  const drop={dataTransfer:transfer,preventDefault(){}};assert.equal(ui.browser.handleDrop(drop,{x:100,y:120}),true);
  assert.equal(ui.batches.length,2);assert.deepEqual(ui.batches[1].placement,{x:100,y:120});
  ui.click(1);ui.key('Enter');assert.deepEqual(ui.single[0].ref,ui.refs[1]);
  ui.menu(3);assert.deepEqual(ui.browser.getSelections(),[ui.refs[3]],'right-click outside the set chooses that resource');
});

test('mixed used selection blocks all deletion, while an unused batch is one commit; reimport is single-texture and respects access changes',()=>{
  const ui=harness();ui.used(1);ui.click(0);ui.click(1,{ctrlKey:true});
  const menu=ui.menu(0),remove=menu.items.find(item=>item.label?.includes('移除所选资源'));assert.equal(remove.disabled,true);assert.match(remove.reason,/整批/);
  const before=structuredClone(ui.project());ui.key('Delete');assert.deepEqual(ui.project(),before);assert.equal(ui.commits.length,0);assert.match(ui.errors.at(-1),/均未移除/);
  ui.click(0);ui.click(2,{ctrlKey:true});ui.action('remove');assert.equal(ui.commits.length,1);assert.equal(ui.project().textures[ui.ids[0]],undefined);assert.equal(ui.project().textures[ui.ids[2]],undefined);
  assert.ok(ui.project().textures[ui.ids[1]]);assert.deepEqual(ui.browser.getSelections(),[]);
  ui.click(1);let reimport=ui.menu(1).items.find(item=>item.label?.includes('重新导入'));assert.equal(reimport.disabled,false);reimport.action();assert.deepEqual(ui.reimports,[ui.refs[1]]);
  ui.setWritable(false);reimport=ui.menu(1).items.find(item=>item.label?.includes('重新导入'));assert.equal(reimport.disabled,true);
  ui.key('Enter');assert.equal(ui.single.length,0);ui.key('Delete');assert.equal(ui.commits.length,1);
});

test('dragged resources reject a changed document, and resource keyboard shortcuts do not leak into canvas editing',()=>{
  const ui=harness();ui.click(0);const {transfer}=ui.drag(0);
  ui.replaceProject(structuredClone(ui.project()));ui.browser.handleDrop({dataTransfer:transfer,preventDefault(){}},{x:1,y:2});
  assert.equal(ui.single.length,0);assert.match(ui.errors.at(-1),/工程在拖动时已改变/);
  for(const value of ['f','v','r','h','k','Delete','Backspace','F2','Enter','Escape'])assert.equal(ui.key(value).stopped,true,value);
});

test('resource column sorting uses actual dimensions and usages without changing the document order',()=>{
  const items=[
    {id:'ten',name:'Image 10',kind:'texture',width:10,height:100,usages:[{}]},
    {id:'two',name:'Image 2',kind:'texture',width:30,height:30,usages:[{},{},{}]},
    {id:'one',name:'Image 1',kind:'reference',usages:[]}
  ];
  const before=structuredClone(items),ids=values=>values.map(value=>value.id);
  assert.deepEqual(ids(sortResourceItems(items,'name')),['one','two','ten'],'names use numeric ordering');
  assert.deepEqual(ids(sortResourceItems(items,'size')),['two','ten','one'],'size is pixel area, not width text');
  assert.deepEqual(ids(sortResourceItems(items,'size','descending')),['ten','two','one'],'unknown dimensions remain last');
  assert.deepEqual(ids(sortResourceItems(items,'references','descending')),['two','ten','one']);
  assert.deepEqual(sortResourceItems(items),items,'the initial view preserves the original resource order');
  assert.notEqual(sortResourceItems(items),items);
  assert.deepEqual(items,before,'sorting never changes authoring data');
});

test('detailed view exposes current project and sortable columns while selection stays on the same resource',()=>{
  const ui=harness();
  assert.equal(ui.list.dataset.view,'list');assert.equal(ui.list.getAttribute('role'),'grid');
  assert.equal((ui.list.innerHTML.match(/role="columnheader"/g)||[]).length,4);
  assert.match(ui.location.innerHTML,/Resource selection/);assert.match(ui.location.innerHTML,/全部资源/);
  ui.click(2);const header=ui.sort('name');
  assert.deepEqual(ui.visibleIds(),[0,1,3,2].map(index=>'texture:'+ui.ids[index]));
  assert.deepEqual(ui.browser.getSelections(),[ui.refs[2]]);assert.equal(ui.card(2).getAttribute('aria-selected'),'true');
  assert.match(ui.list.innerHTML,/aria-sort="ascending"/);
  const key=ui.key('Enter',{},header);assert.equal(key.stopped,true);assert.equal(key.prevented,false);assert.equal(ui.single.length,0,'sort buttons do not place the selection');
  ui.sort('name');assert.deepEqual(ui.visibleIds(),[2,3,1,0].map(index=>'texture:'+ui.ids[index]));
  assert.match(ui.list.innerHTML,/aria-sort="descending"/);
  ui.search('ta');assert.deepEqual(ui.visibleIds(),[3,1].map(index=>'texture:'+ui.ids[index]));
  assert.match(ui.location.innerHTML,/搜索结果/);assert.equal(ui.commits.length,0);
});

test('view preferences survive refresh while disabled browser storage remains optional',()=>{
  const ui=harness({storedView:'grid'});
  assert.equal(ui.list.dataset.view,'grid');assert.equal(ui.list.getAttribute('role'),'listbox');
  assert.doesNotMatch(ui.list.innerHTML,/role="columnheader"/);
  ui.view('list');assert.equal(ui.stored.get(RESOURCE_BROWSER_VIEW_KEY),'list');
  ui.replaceProject(structuredClone(ui.project()));assert.equal(ui.list.dataset.view,'list');
  ui.view('grid');assert.equal(ui.stored.get(RESOURCE_BROWSER_VIEW_KEY),'grid');
  assert.equal(harness({storedView:ui.stored.get(RESOURCE_BROWSER_VIEW_KEY)}).list.dataset.view,'grid');
  const blocked=harness({storedView:'grid',blockedStorage:true});assert.equal(blocked.list.dataset.view,'list');
  assert.doesNotThrow(()=>blocked.view('grid'));assert.equal(blocked.list.dataset.view,'grid');
});

test('resource selection keeps the compact details drawer closed until explicitly opened',()=>{
  const ui=harness();assert.equal(ui.detailsToggle.disabled,true);
  ui.click(0);assert.equal(ui.detailsToggle.disabled,false);assert.equal(ui.details.classList.contains('is-expanded'),false);
  ui.action('toggle-details');assert.equal(ui.details.classList.contains('is-expanded'),true);assert.equal(ui.detailsToggle.getAttribute('aria-expanded'),'true');
  ui.click(1);assert.equal(ui.details.classList.contains('is-expanded'),true,'an intentional detail view stays open across selections');
  ui.action('toggle-details');assert.equal(ui.detailsToggle.getAttribute('aria-expanded'),'false');
  ui.key('Escape');assert.equal(ui.details.hidden,true);assert.equal(ui.detailsToggle.disabled,true);
});

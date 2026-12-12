import test from 'node:test';
import assert from 'node:assert/strict';
import {createInspectorPresentation} from '../dist/inspector-dcc.js';

// A small DOM harness exercises decoration against existing node identities,
// events, focus and mutation delivery; it does not snapshot generated markup.
function harness(){
  const observers=[],storageValues=new Map();
  const document={activeElement:null,defaultView:{}};
  const notify=(target,addedNodes=[],removedNodes=[])=>{
    for(const observer of observers)if(observer.active&&observer.root.contains(target))observer.records.push({type:'childList',target,addedNodes,removedNodes});
  };
  class TextNode{constructor(value){this.nodeType=3;this.textContent=value;this.parentElement=null;}}
  class Element{
    constructor(tag){this.tagName=tag.toUpperCase();this.nodeType=1;this.ownerDocument=document;this.parentElement=null;this.childNodes=[];this.dataset={};this.attributes=new Map();this.events=new Map();this.hidden=false;this.open=false;this.id='';this.value='';this.disabled=false;this.classes=new Set();
      this.classList={add:(...names)=>names.forEach(n=>this.classes.add(n)),remove:(...names)=>names.forEach(n=>this.classes.delete(n)),contains:name=>this.classes.has(name),toggle:(name,force)=>{const add=force??!this.classes.has(name);add?this.classes.add(name):this.classes.delete(name);return add;}};
    }
    get children(){return this.childNodes.filter(node=>node.nodeType===1);}
    get className(){return [...this.classes].join(' ');}set className(value){this.classes=new Set(value.split(/\s+/).filter(Boolean));}
    get textContent(){return this.childNodes.map(node=>node.textContent).join('');}
    set textContent(value){this.replaceChildren(new TextNode(String(value)));}
    setAttribute(name,value){this.attributes.set(name,String(value));}
    getAttribute(name){if(name==='id')return this.id||null;if(name==='class')return this.className;if(name.startsWith('data-'))return this.dataset[name.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]??null;return this.attributes.get(name)??null;}
    matches(selectors){return selectors.split(',').some(selector=>{
      let rest=selector.trim(),match=rest.match(/^[a-z][\w-]*/i);if(match){if(this.tagName!==match[0].toUpperCase())return false;rest=rest.slice(match[0].length);}
      while(rest){match=rest.match(/^([.#])([\w-]+)/);if(match){if(match[1]==='.'?!this.classes.has(match[2]):this.id!==match[2])return false;rest=rest.slice(match[0].length);continue;}
        match=rest.match(/^\[([^=\]]+)(?:=['"]?([^'"\]]+)['"]?)?\]/);if(match){const value=this.getAttribute(match[1]);if(value===null||match[2]!==undefined&&value!==match[2])return false;rest=rest.slice(match[0].length);continue;}
        throw Error('Unsupported test selector '+selector);
      }
      return true;
    });}
    querySelectorAll(selector){const result=[];for(const child of this.children){if(child.matches(selector))result.push(child);result.push(...child.querySelectorAll(selector));}return result;}
    querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
    closest(selector){let node=this;while(node){if(node.matches(selector))return node;node=node.parentElement;}return null;}
    contains(node){if(!node)return false;if(node===this)return true;return this.children.some(child=>child.contains(node));}
    insertBefore(node,before){if(typeof node==='string')node=new TextNode(node);node.remove?.();const at=before?this.childNodes.indexOf(before):-1;this.childNodes.splice(at<0?this.childNodes.length:at,0,node);node.parentElement=this;notify(this,[node]);}
    append(...nodes){for(const node of nodes)this.insertBefore(node,null);}
    prepend(...nodes){const before=this.childNodes[0];for(const node of nodes)this.insertBefore(node,before);}
    before(node){this.parentElement?.insertBefore(node,this);}
    remove(){const parent=this.parentElement;if(!parent)return;if(this.contains(document.activeElement))document.activeElement=null;parent.childNodes.splice(parent.childNodes.indexOf(this),1);this.parentElement=null;notify(parent,[],[this]);}
    replaceChildren(...nodes){const old=this.childNodes;for(const node of old){if(node.nodeType===1&&node.contains(document.activeElement))document.activeElement=null;node.parentElement=null;}this.childNodes=[];notify(this,[],old);this.append(...nodes);}
    addEventListener(type,fn,capture=false){const listeners=this.events.get(type)||[];listeners.push({fn,capture});this.events.set(type,listeners);}
    removeEventListener(type,fn,capture=false){this.events.set(type,(this.events.get(type)||[]).filter(item=>item.fn!==fn||item.capture!==capture));}
    dispatch(type){const event={type,target:this};this['on'+type]?.(event);let node=this;while(node){for(const {fn} of node.events.get(type)||[])fn(event);node=node.parentElement;}}
    focus(){document.activeElement=this;}
    click(){this.focus();this.dispatch('click');}
  }
  document.createElement=tag=>new Element(tag);
  document.defaultView.MutationObserver=class{
    constructor(callback){this.callback=callback;this.records=[];this.active=false;this.observations=0;observers.push(this);}
    observe(root){this.root=root;this.active=true;this.observations++;}
    disconnect(){this.active=false;this.records=[];}
    deliver(){const records=this.records;this.records=[];if(this.active&&records.length)this.callback(records);}
  };
  const storage={getItem:key=>storageValues.get(key)||null,setItem:(key,value)=>storageValues.set(key,value)};
  const element=(tag,classes='',label='')=>{const node=document.createElement(tag);node.className=classes;if(label)node.textContent=label;return node;};
  const root=element('div');root.id='rightContent';
  function section(title='当前姿势',fieldId='poseX',badge='0.00 s'){
    const group=element('section','panel-section'),heading=element('h3','section-title',title),caption=element('span','badge',badge),grid=element('div','property-grid'),label=element('label','field'),span=element('span','','位移 X'),input=element('input','input');
    input.id=fieldId;input.value='12.5';input.type='number';input.setAttribute('aria-label','位移 X');input.setAttribute('min','-1000');
    label.append(span,input);grid.append(label);heading.append(caption);group.append(heading,grid);return {group,heading,input,grid,label};
  }
  return {root,document,element,section,storage,storageValues,observers};
}

test('presentation keeps focused field identity, value, accessibility, constraints and original events',()=>{
  const h=harness(),item=h.section();let changes=0;item.input.addEventListener('change',()=>changes++);h.root.append(item.group);item.input.focus();
  const api=createInspectorPresentation({root:h.root,storage:h.storage});
  for(let i=0;i<3;i++)api.refresh();
  assert.equal(h.root.querySelector('#poseX'),item.input);assert.equal(h.document.activeElement,item.input);assert.equal(item.input.value,'12.5');
  assert.equal(item.input.getAttribute('aria-label'),'位移 X');assert.equal(item.input.getAttribute('min'),'-1000');
  item.input.dispatch('change');assert.equal(changes,1);assert.equal(item.heading.querySelectorAll('[data-dcc-toggle]').length,1);
  assert.equal(createInspectorPresentation({root:h.root}),api,'initialization is idempotent');api.destroy();
});

test('group collapse survives new inspector contents and changing time badges without hiding preceding tools',()=>{
  const h=harness(),item=h.section();const tools=h.element('div','tools');item.group.prepend(tools);h.root.append(item.group);
  const api=createInspectorPresentation({root:h.root,storage:h.storage}),button=item.heading.querySelector('button');button.click();
  assert.equal(item.group.dataset.dccCollapsed,'true');assert.equal(button.getAttribute('aria-expanded'),'false');assert.equal(item.grid.classList.contains('dcc-group-content'),true);assert.equal(tools.classList.contains('dcc-group-content'),false);
  const next=h.section('当前姿势','poseX','1.57 s');h.root.replaceChildren(next.group);api.refresh();
  assert.equal(next.group.dataset.dccCollapsed,'true');next.heading.querySelector('button').click();assert.equal(next.group.dataset.dccCollapsed,'false');
  api.destroy();const again=createInspectorPresentation({root:h.root,storage:h.storage});assert.equal(next.group.dataset.dccCollapsed,'false');again.destroy();
});

test('restoring a folded preference never collapses an already focused input',()=>{
  const h=harness(),first=h.section();h.root.append(first.group);const api=createInspectorPresentation({root:h.root,storage:h.storage});first.heading.querySelector('button').click();
  const next=h.section();h.root.replaceChildren(next.group);next.input.focus();api.refresh();
  assert.equal(next.group.dataset.dccCollapsed,'false');assert.equal(h.document.activeElement,next.input);
  const later=h.section();h.root.replaceChildren(later.group);api.refresh();assert.equal(later.group.dataset.dccCollapsed,'true');api.destroy();
});

test('existing particle details keep their own toggle handler and persist the chosen expansion',()=>{
  const h=harness();let toggles=0;
  const make=()=>{const section=h.element('section','panel-section fx-panel'),details=h.element('details','fx-details'),summary=h.element('summary','','运动'),input=h.element('input');input.id='fx-param-speed';details.dataset.fxSection='motion';details.open=true;details.append(summary,input);details.ontoggle=()=>toggles++;section.append(details);return {section,details,input};};
  const first=make();h.root.append(first.section);const api=createInspectorPresentation({root:h.root,storage:h.storage});first.details.open=false;first.details.dispatch('toggle');assert.equal(toggles,1);
  const next=make();h.root.replaceChildren(next.section);api.refresh();assert.equal(next.details.open,false);next.details.open=true;next.details.dispatch('toggle');assert.equal(toggles,2);api.refresh();assert.equal(next.details.open,true);api.destroy();
});

test('long plain explanations become reachable details while warnings, draft status and controls remain visible',()=>{
  const h=harness(),item=h.section();
  const note=h.element('p','help-text','位置相对父节点。初始变换应用到整个分支和全部动作，不写入关键帧。这里可以继续调整不同部件的位置和整体布局。');
  const warning=h.element('p','help-text recovery-inline','当前预设含共享实例，暂不支持整体变速。可进入源预设调整动作，或在时间轴选择范围循环预览。');
  const draft=h.element('p','help-text','这些修改用于试摆；当前试摆尚未记录，按 K 或记录姿势写入当前时间，切换动作之前请记录需要保留的变化。');
  const linked=h.element('p','help-text','当前预设中包含可以打开的帮助链接，点击以下链接查看绑定设置和其它说明，之后可以继续编辑。');linked.append(h.element('a','','帮助'));
  item.group.append(note,warning,draft,linked);h.root.append(item.group);item.input.focus();const api=createInspectorPresentation({root:h.root,storage:h.storage});
  assert.equal(note.parentElement.tagName,'DETAILS');assert.equal(note.parentElement.querySelector('summary').textContent,'说明');assert.equal(note.parentElement.classList.contains('dcc-group-content'),true);
  assert.equal(warning.parentElement,item.group);assert.equal(draft.parentElement,item.group);assert.equal(linked.parentElement,item.group);assert.equal(h.document.activeElement,item.input);
  api.destroy();assert.equal(note.parentElement,item.group);assert.equal(h.root.querySelectorAll('.dcc-help,.dcc-section-toggle').length,0);assert.equal(h.document.activeElement,item.input);
});

test('observer decorates replaced elements once, ignores live text, and stops after teardown',async()=>{
  const h=harness(),item=h.section();h.root.append(item.group);const api=createInspectorPresentation({root:h.root,storage:h.storage}),observer=h.observers[0];
  assert.equal(observer.records.length,0,'own decorations are not observed');const initial=observer.observations;
  item.heading.querySelector('.badge').textContent='2.00 s';observer.deliver();await Promise.resolve();assert.equal(observer.observations,initial,'playhead text does not schedule decoration');
  const next=h.section('动作设置','durationInput');h.root.replaceChildren(next.group);observer.deliver();await Promise.resolve();
  assert.equal(next.heading.querySelectorAll('button').length,1);assert.equal(observer.observations,initial+1);assert.equal(observer.records.length,0);
  api.destroy();assert.equal(observer.active,false);assert.equal(h.root.classList.contains('dcc-inspector'),false);assert.equal(next.group.dataset.dccCollapsed,undefined);
  const last=h.section();h.root.replaceChildren(last.group);observer.deliver();await Promise.resolve();assert.equal(last.heading.querySelector('button'),null);
});

test('unavailable preference storage cannot block fields or folding',()=>{
  const h=harness(),item=h.section();h.root.append(item.group);const storage={getItem(){throw Error('blocked');},setItem(){throw Error('full');}};
  const api=createInspectorPresentation({root:h.root,storage});item.heading.querySelector('button').click();assert.equal(item.group.dataset.dccCollapsed,'true');item.heading.querySelector('button').click();assert.equal(item.group.dataset.dccCollapsed,'false');api.destroy();
});

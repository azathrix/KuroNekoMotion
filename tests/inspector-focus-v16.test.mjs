import test from 'node:test';
import assert from 'node:assert/strict';
import {createInspectorFocus} from '../dist/inspector-focus.js';

const flush=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();};
function harness(){
  let context='project:node:layout',blocked=false;
  const events=new Map(),document={defaultView:{getComputedStyle:node=>({visibility:node.visible?'visible':'hidden'})},activeElement:null};
  document.addEventListener=(type,fn)=>{const items=events.get(type)||[];items.push(fn);events.set(type,items);};
  document.removeEventListener=(type,fn)=>events.set(type,(events.get(type)||[]).filter(item=>item!==fn));
  const emit=(type,target,values={})=>{const event={type,target,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},stopPropagation(){},...values};for(const fn of events.get(type)||[])fn(event);return event;};
  class Element{
    constructor(tag,id=''){this.nodeType=1;this.tagName=tag.toUpperCase();this.id=id;this.type=tag==='input'?'number':'';this.parentElement=null;this.children=[];this.ownerDocument=document;this.tabIndex=['input','select','textarea','button','summary','a'].includes(tag)?0:-1;this.disabled=false;this.visible=true;this.hidden=false;this.inert=false;this.value='';this.selectionStart=null;this.selectionEnd=null;this.selectionDirection='none';this.focusCalls=[];this.selectCalls=0;}
    matches(query){return query.split(',').some(raw=>{const selector=raw.trim();if(selector.startsWith('.'))return selector.slice(1)===this.className;if(selector==='[id]')return !!this.id;if(selector==='[tabindex]')return this.tabIndex>=0;if(selector==='a[href]')return this.tagName==='A';if(selector==='input[type="hidden"]')return this.tagName==='INPUT'&&this.type==='hidden';if(selector==='[hidden]')return this.hidden;if(selector==='[inert]')return this.inert;if(selector==='fieldset[disabled]')return this.tagName==='FIELDSET'&&this.disabled;return selector.toUpperCase()===this.tagName;});}
    querySelectorAll(query){const all=[];for(const child of this.children){if(child.matches(query))all.push(child);all.push(...child.querySelectorAll(query));}return all;}
    contains(node){return node===this||this.children.some(child=>child.contains(node));}
    closest(query){let node=this;while(node){if(node.matches(query))return node;node=node.parentElement;}return null;}
    append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node);}}
    replaceChildren(...nodes){if(this.contains(document.activeElement)&&document.activeElement!==this)document.activeElement=document.body;for(const child of this.children)child.parentElement=null;this.children=[];this.append(...nodes);}
    getClientRects(){let node=this;while(node){if(!node.visible||node.hidden)return [];node=node.parentElement;}return [{}];}
    focus(options){this.focusCalls.push(options);document.activeElement=this;emit('focusin',this);}
    setSelectionRange(start,end,direction){this.selectionStart=start;this.selectionEnd=end;this.selectionDirection=direction;}
    select(){this.selectCalls++;if(this.type!=='number'){this.selectionStart=0;this.selectionEnd=this.value.length;}}
  }
  document.body=new Element('body');document.documentElement=new Element('html');document.documentElement.append(document.body);document.activeElement=document.body;
  const root=new Element('div','rightContent'),toolbar=new Element('button','playBtn');document.body.append(root,toolbar);
  const field=(id,value='0',type='number')=>{const node=new Element('input',id);node.value=value;node.type=type;if(type!=='number')node.selectionStart=node.selectionEnd=0;return node;};
  const controller=createInspectorFocus({root,getContext:()=>context,isBlocked:()=>blocked});
  return {root,document,toolbar,field,Element,emit,controller,setContext:value=>context=value,setBlocked:value=>blocked=value,
    key(node,shiftKey=false){return emit('keydown',node,{key:'Tab',shiftKey});},
    getListeners:()=>[...events.values()].reduce((sum,list)=>sum+list.length,0)};
}

test('Tab after a committed numeric change focuses the next rebuilt value without writing values or seeking',async()=>{
  const h=harness(),x=h.field('nodeSceneX','512'),y=h.field('nodeSceneY','640');h.root.append(x,y);x.focus();x.value='513';h.key(x);
  const nextX=h.field('nodeSceneX','513'),nextY=h.field('nodeSceneY','640');
  const result=h.controller.preserve(()=>{h.root.replaceChildren(nextX,nextY);return 'committed';});
  await flush();assert.equal(result,'committed');assert.equal(h.document.activeElement,nextY);assert.equal(nextX.value,'513');assert.equal(nextY.value,'640');assert.deepEqual(nextY.focusCalls,[{preventScroll:true}]);h.controller.destroy();
});

test('Tab intent survives BODY during blur, and Shift Tab skips disabled or hidden controls',async()=>{
  const h=harness(),x=h.field('x'),disabled=h.field('disabled'),hidden=h.field('hidden'),y=h.field('y');disabled.disabled=true;hidden.hidden=true;h.root.append(x,disabled,hidden,y);y.focus();h.key(y,true);h.document.activeElement=h.document.body;
  const newX=h.field('x'),newY=h.field('y');h.controller.preserve(()=>h.root.replaceChildren(newX,newY));await flush();assert.equal(h.document.activeElement,newX);h.controller.destroy();
});

test('same text field refresh keeps selection direction and clamps it to the formatted value',async()=>{
  const h=harness(),name=h.field('animationName','abcdef','text');h.root.append(name);name.focus();name.setSelectionRange(2,6,'backward');
  const next=h.field('animationName','abcd','text');h.controller.preserve(()=>h.root.replaceChildren(next));await flush();
  assert.equal(h.document.activeElement,next);assert.deepEqual([next.selectionStart,next.selectionEnd,next.selectionDirection],[2,4,'backward']);assert.equal(next.value,'abcd');h.controller.destroy();
});

test('outside pointer and toolbar focus win both before a blur commit and after a scheduled restore',async()=>{
  for(const timing of ['before','after']){
    const h=harness(),x=h.field('x'),y=h.field('y');h.root.append(x,y);x.focus();h.key(x);
    if(timing==='before')h.emit('pointerdown',h.toolbar);
    h.controller.preserve(()=>h.root.replaceChildren(h.field('x'),h.field('y')));
    if(timing==='after')h.emit('pointerdown',h.toolbar);
    h.toolbar.focus();await flush();assert.equal(h.document.activeElement,h.toolbar);assert.equal(h.root.children.reduce((n,c)=>n+c.focusCalls.length,0),0);h.controller.destroy();
  }
});

test('selection or mode changes before rendering cannot re-focus an identically named field on another object',async()=>{
  const h=harness(),x=h.field('nodeSceneX');h.root.append(x);x.focus();h.setContext('project:another-node:animation');const next=h.field('nodeSceneX');h.controller.preserve(()=>h.root.replaceChildren(next));await flush();
  assert.equal(h.document.activeElement,h.document.body);assert.equal(next.focusCalls.length,0);h.controller.destroy();
});

test('changed context, modal ownership and explicit focus inside the inspector invalidate queued restoration',async()=>{
  for(const reason of ['context','modal','focus']){
    const h=harness(),x=h.field('x'),y=h.field('y');h.root.append(x,y);x.focus();h.key(x);const nextX=h.field('x'),nextY=h.field('y');h.controller.preserve(()=>h.root.replaceChildren(nextX,nextY));
    if(reason==='context')h.setContext('different document');if(reason==='modal')h.setBlocked(true);if(reason==='focus')nextX.focus();await flush();
    assert.equal(h.document.activeElement,reason==='focus'?nextX:h.document.body);assert.equal(nextY.focusCalls.length,0);h.controller.destroy();
  }
});

test('cross-panel or unidentified Tab destinations remain native and prevented Tab is not overridden',async()=>{
  for(const reason of ['boundary','unidentified','prevented']){
    const h=harness(),x=h.field('x'),y=h.field(reason==='unidentified'?'':'y');h.root.append(x,...reason==='boundary'?[]:[y]);x.focus();const event=h.key(x);if(reason==='prevented')event.defaultPrevented=true;
    h.controller.preserve(()=>h.root.replaceChildren(h.field('x'),h.field('y')));await flush();assert.equal(h.document.activeElement,h.document.body);h.controller.destroy();
  }
});

test('multiple synchronous renders carry the original field selection to only the last DOM',async()=>{
  const h=harness(),x=h.field('name','abcd','text');h.root.append(x);x.focus();x.setSelectionRange(1,3,'forward');
  const intermediate=h.field('name','abcd','text'),last=h.field('name','abcd','text');h.controller.preserve(()=>h.root.replaceChildren(intermediate));h.controller.preserve(()=>h.root.replaceChildren(last));await flush();
  assert.equal(h.document.activeElement,last);assert.equal(intermediate.focusCalls.length,0);assert.equal(last.focusCalls.length,1);assert.deepEqual([last.selectionStart,last.selectionEnd],[1,3]);h.controller.destroy();
});

test('a pointer on the already focused spinner permits same-field preservation without capturing another target',async()=>{
  const h=harness(),x=h.field('x','512');h.root.append(x);x.focus();h.emit('pointerdown',x);const next=h.field('x','513');h.controller.preserve(()=>h.root.replaceChildren(next));await flush();assert.equal(h.document.activeElement,next);assert.equal(next.value,'513');h.controller.destroy();
});

test('an application/native focus winner is left alone, and destruction cancels pending work and document listeners',async()=>{
  const h=harness(),x=h.field('x'),y=h.field('y');h.root.append(x,y);x.focus();h.key(x);const nextX=h.field('x'),nextY=h.field('y');h.controller.preserve(()=>h.root.replaceChildren(nextX,nextY));nextY.focus();await flush();assert.equal(nextY.focusCalls.length,1);
  nextX.focus();h.controller.preserve(()=>h.root.replaceChildren(h.field('x'),h.field('y')));h.controller.destroy();await flush();assert.equal(h.getListeners(),0);assert.equal(h.document.activeElement,h.document.body);
});

test('scroll follows the rendered document and selection even if the current context changed before rendering',()=>{
  const h=harness();
  const render=()=>h.controller.preserve(()=>{
    const area=new h.Element('div');area.className='inspector-properties-scroll';area.clientHeight=200;area.scrollTop=0;
    h.root.replaceChildren(area);return area;
  });
  const first=render();first.scrollTop=240;
  const rebuilt=render();assert.equal(rebuilt.scrollTop,240);
  h.setContext('another-tab');const second=render();assert.equal(second.scrollTop,0);second.scrollTop=30;
  h.setContext('project:node:layout');assert.equal(render().scrollTop,240);
  h.setContext('another-tab');assert.equal(render().scrollTop,30);h.controller.destroy();
});

test('Escape and a document switch discard local input without crossing contexts or firing change',()=>{
  const h=harness(),field=h.field('width','123');h.root.append(field);field.focus();
  const type=value=>{field.value=value;h.emit('input',field);};
  type('456');assert.equal(h.emit('keydown',field,{key:'Escape'}).defaultPrevented,true);
  assert.equal(h.document.activeElement,field);assert.equal(field.value,'123');
  type('175');h.emit('change',field);type('888');
  assert.equal(h.controller.discardEdit(),true);assert.equal(field.value,'175');
  type('999');h.setContext('another-tab');assert.equal(h.controller.discardEdit(),false);assert.equal(field.value,'999');
  h.controller.destroy();
});

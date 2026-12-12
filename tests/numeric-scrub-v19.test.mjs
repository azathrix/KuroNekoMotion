import test from 'node:test';
import assert from 'node:assert/strict';
import {createNumericScrubber,resolveNumericLabel} from '../dist/numeric-scrub.js';

class Events{
  constructor(){this.listeners=new Map();}
  addEventListener(type,fn){const entries=this.listeners.get(type)||[];entries.push(fn);this.listeners.set(type,entries);}
  removeEventListener(type,fn){this.listeners.set(type,(this.listeners.get(type)||[]).filter(x=>x!==fn));}
  emit(type,target,values={}){
    const event={type,target,button:0,buttons:type==='pointerup'?0:1,pointerId:7,isPrimary:true,clientX:0,shiftKey:false,defaultPrevented:false,
      preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.immediate=true;},...values};
    for(const listener of [...(this.listeners.get(type)||[])]){listener(event);if(event.immediate)break;}
    return event;
  }
  get listenerCount(){return [...this.listeners.values()].reduce((n,a)=>n+a.length,0);}
}
function fixture(options={}){
  const document=new Events(),window=new Events();document.defaultView=window;document.activeElement=null;
  class Element extends Events{
    constructor(tag,attrs={}){
      super();this.nodeType=1;this.tagName=tag.toUpperCase();this.parentElement=null;this.ownerDocument=document;this.children=[];
      this.attrs=new Map(Object.entries(attrs));this.id=attrs.id||'';this.type=attrs.type||'';this.value=attrs.value||'';this.disabled=false;this.readOnly=false;
      const classes=new Set((attrs.class||'').split(/\s+/).filter(Boolean));this.classList={add:v=>classes.add(v),remove:v=>classes.delete(v),contains:v=>classes.has(v)};
      this.captures=new Set();this.focusCount=0;this.nativeWrites=0;
    }
    getAttribute(name){return this.attrs.get(name)??null;}
    setAttribute(name,value){this.attrs.set(name,String(value));}
    removeAttribute(name){this.attrs.delete(name);}
    append(...children){for(const child of children){child.parentElement=this;this.children.push(child);}}
    remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(n=>n!==this);this.parentElement=null;}
    contains(node){return node===this||this.children.some(child=>child.contains(node));}
    matches(query){return query.split(',').some(raw=>{
      const selector=raw.trim();
      if(selector===':disabled')return this.disabled||!!this.closest('fieldset[disabled]');
      if(selector==='label.field')return this.tagName==='LABEL'&&this.classList.contains('field');
      const attr=/^(\w+)?\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(selector);
      if(attr)return (!attr[1]||this.tagName===attr[1].toUpperCase())&&(attr[3]===undefined?this.attrs.has(attr[2]):this.getAttribute(attr[2])===attr[3]);
      return selector.toUpperCase()===this.tagName;
    });}
    closest(query){let node=this;while(node){if(node.matches(query))return node;node=node.parentElement;}return null;}
    querySelector(query){for(const child of this.children){if(child.matches(query))return child;const match=child.querySelector(query);if(match)return match;}return null;}
    setPointerCapture(id){this.captures.add(id);}
    hasPointerCapture(id){return this.captures.has(id);}
    releasePointerCapture(id){this.captures.delete(id);}
    focus(){this.focusCount++;document.activeElement=this;}
    dispatchEvent(){this.nativeWrites++;}
  }
  document.documentElement=new Element('html');const root=new Element('div');document.documentElement.append(root);
  document.getElementById=id=>{const walk=node=>node.id===id?node:node.children.map(walk).find(Boolean);return walk(document.documentElement);};
  const field=(value='0',attrs={})=>{const wrapper=new Element('label',{class:'field'}),label=new Element('span'),input=new Element('input',{type:'number',value,id:'value-'+root.children.length,step:'1',...attrs});wrapper.append(label,input);root.append(wrapper);return {wrapper,label,input};};
  const events=[],errors=[];let identity=1;
  const controller=createNumericScrubber({root,
    begin:e=>{events.push(e);return {identity};},preview:e=>events.push(e),commit:e=>events.push(e),cancel:e=>events.push(e),
    isCurrent:e=>e.context.identity===identity,onError:e=>errors.push(e),...options});
  return {document,window,Element,root,field,events,errors,controller,setIdentity:n=>identity=n,
    down:(label,x=0,extras={})=>root.emit('pointerdown',label,{clientX:x,...extras}),
    move:(x,extras={})=>document.emit('pointermove',root,{clientX:x,...extras}),
    up:(x,extras={})=>document.emit('pointerup',root,{clientX:x,...extras}),
    click:target=>root.emit('click',target),key:key=>document.emit('keydown',document.activeElement,{key}),
    phases:()=>events.map(e=>e.reason),commits:()=>events.filter(e=>e.reason==='commit'),previews:()=>events.filter(e=>e.reason==='preview')};
}

test('a label click or sub-threshold movement focuses the input without changing values or committing',()=>{
  const h=fixture(),f=h.field('5.00');
  assert.equal(h.down(f.label).defaultPrevented,true);h.move(2.9);h.up(2.9);
  assert.deepEqual(h.phases(),['begin','click']);assert.equal(f.input.value,'5.00');assert.equal(h.document.activeElement,f.input);
  assert.equal(h.controller.active,false);assert.equal(h.document.listenerCount,0);assert.equal(h.click(f.label).defaultPrevented,true);
  h.controller.dispose();
});

test('many live updates create one release commit and never synthesize typing/change events',()=>{
  const h=fixture({pixelsPerStep:2}),f=h.field('10',{step:'.5'});
  h.down(f.label);h.move(4);h.move(10);h.move(14);h.up(14);h.up(14);
  assert.equal(f.input.value,'13.5');assert.deepEqual(h.previews().map(e=>e.value),[11,12.5,13.5]);
  assert.deepEqual(h.previews().map(e=>e.firstPreview),[true,false,false]);assert.equal(h.commits().length,1);
  assert.equal(h.commits()[0].delta,3.5);assert.equal(h.commits()[0].context.identity,1);assert.equal(f.input.nativeWrites,0);
  assert.equal(h.window.listenerCount,0);assert.equal(f.label.captures.size,0);h.controller.dispose();
});

test('step/min/max apply during preview, and dragging back from a limit responds immediately',()=>{
  const h=fixture({pixelsPerStep:1}),f=h.field('1',{min:'0',max:'2',step:'.25'});
  h.down(f.label);h.move(100);assert.equal(f.input.value,'2');h.move(99);assert.equal(f.input.value,'1.75');
  h.move(-100);assert.equal(f.input.value,'0');h.move(-99);assert.equal(f.input.value,'0.25');
  h.up(-99);assert.equal(h.commits().length,1);h.controller.dispose();
});

test('Shift changes sensitivity incrementally without jumping or producing fractional integer values',()=>{
  const h=fixture({pixelsPerStep:1}),f=h.field('0',{step:'.1'});
  h.down(f.label);h.move(10);h.move(20,{shiftKey:true});h.move(30);
  assert.deepEqual(h.previews().map(e=>e.value),[1,1.1,2.1]);h.up(30);h.controller.dispose();
  const slow=fixture(),i=slow.field('0');slow.down(i.label);slow.move(4,{shiftKey:true});assert.equal(i.input.value,'0');
  slow.move(40,{shiftKey:true});slow.up(40,{shiftKey:true});assert.equal(i.input.value,'1');slow.controller.dispose();
});

test('an authored-value override rebases preview values only when the drag actually changes a value',()=>{
  const seen=[],h=fixture({begin:e=>({identity:1,overrideStartValue:20}),preview:e=>{seen.push(e);e.input.value=e.value.toFixed(2);}}),f=h.field('150');
  h.down(f.label);assert.equal(f.input.value,'150');h.up(1);assert.equal(f.input.value,'150');assert.equal(seen.length,0);
  h.down(f.label);h.move(8);assert.equal(f.input.value,'22.00');h.up(8);
  assert.equal(seen[0].startValue,20);assert.equal(seen[0].displayValue,150);assert.equal(seen[0].delta,2);assert.equal(h.commits()[0].value,22);
  h.controller.dispose();
});

test('returning to the starting value closes the gesture without any history entry',()=>{
  const h=fixture(),f=h.field('1.00');h.down(f.label);h.move(12);h.move(0);h.up(0);
  assert.deepEqual(h.phases(),['begin','preview','preview','unchanged']);assert.equal(f.input.value,'1.00');assert.equal(h.commits().length,0);h.controller.dispose();
});

test('all interruption paths restore the original text, release capture and cancel only once',()=>{
  const interruptions={
    escape:h=>h.key('Escape'),pointercancel:h=>h.document.emit('pointercancel',h.root),blur:h=>h.window.emit('blur',h.window),
    'capture-lost':h=>h.document.emit('lostpointercapture',h.root),'lost-buttons':h=>h.move(8,{buttons:0}),
    'selection-change':h=>h.controller.cancel('selection-change'),dispose:h=>h.controller.dispose()
  };
  for(const [reason,interrupt] of Object.entries(interruptions)){
    const h=fixture(),f=h.field('2.00');h.down(f.label);h.move(8);assert.equal(h.controller.dragging,true);
    interrupt(h);h.up(8);assert.equal(f.input.value,'2.00',reason);assert.equal(h.events.at(-1).reason,reason);
    assert.equal(h.events.filter(e=>!['begin','preview'].includes(e.reason)).length,1);assert.equal(h.commits().length,0);
    assert.equal(h.controller.active,false);assert.equal(h.document.listenerCount,0);assert.equal(h.window.listenerCount,0);assert.equal(f.label.captures.size,0);
    assert.equal(h.document.documentElement.classList.contains('numeric-scrub-active'),false);h.controller.dispose();assert.equal(h.root.listenerCount,0);
  }
});

test('stale document/selection guards prevent old previews and commits from touching the new display',()=>{
  for(const finish of ['move','up']){
    const h=fixture(),f=h.field('5');h.down(f.label);h.move(8);h.setIdentity(2);f.input.value='999';h[finish](12);
    assert.equal(h.events.at(-1).reason,'stale');assert.equal(h.events.at(-1).current,false);assert.equal(f.input.value,'999');
    assert.equal(h.commits().length,0);assert.equal(h.controller.active,false);h.controller.dispose();
  }
});

test('disabled, readonly, disabled-fieldset and inert inputs never acquire capture',()=>{
  for(const kind of ['disabled','readonly','fieldset','inert']){
    const h=fixture(),f=h.field();if(kind==='disabled')f.input.disabled=true;if(kind==='readonly')f.input.readOnly=true;
    if(kind==='fieldset'){const fs=new h.Element('fieldset',{disabled:''});h.root.append(fs);f.wrapper.remove();fs.append(f.wrapper);}
    if(kind==='inert')f.wrapper.setAttribute('inert','');h.down(f.label);h.move(20);h.up(20);
    assert.equal(h.events.length,0,kind);assert.equal(f.label.captures.size,0);h.controller.dispose();
  }
});

test('disabled or removed fields mid-drag cancel instead of committing to a stale element',()=>{
  for(const kind of ['disabled','detached']){
    const h=fixture(),f=h.field('4');h.down(f.label);h.move(8);
    if(kind==='disabled')f.input.disabled=true;else f.wrapper.remove();h.up(10);
    assert.equal(h.events.at(-1).reason,kind);assert.equal(h.commits().length,0);h.controller.dispose();
  }
});

test('input editing, Tab, secondary pointers and ordinary nonnumeric labels remain native',()=>{
  const h=fixture(),f=h.field();
  assert.equal(h.down(f.input).defaultPrevented,false);assert.equal(h.key('Tab').defaultPrevented,false);
  for(const extras of [{button:2},{isPrimary:false},{metaKey:true},{ctrlKey:true},{altKey:true},{defaultPrevented:true}])h.down(f.label,0,extras);
  const text=h.field('hello',{type:'text'});h.down(text.label);f.input.value='';h.down(f.label);
  assert.equal(h.events.length,0);f.input.value='0';h.down(f.label);assert.equal(h.key('Tab').defaultPrevented,false);h.controller.cancel();h.controller.dispose();
});

test('unrelated pointers cannot move, finish or cancel another numeric gesture',()=>{
  const h=fixture(),f=h.field();h.down(f.label);h.move(100,{pointerId:8});h.up(100,{pointerId:8});h.document.emit('pointercancel',h.root,{pointerId:8});
  assert.equal(f.input.value,'0');assert.equal(h.controller.active,true);h.move(8);h.up(8);assert.equal(h.commits()[0].value,2);h.controller.dispose();
});

test('default delegation discovers dynamic FX fields and explicit labels without registering individual inputs',()=>{
  const h=fixture(),f=h.field('2');const nested=new h.Element('small');f.label.append(nested);
  assert.equal(resolveNumericLabel(nested,h.root).input,f.input);h.down(nested);h.move(8);h.up(8);assert.equal(f.input.value,'4');
  const name=new h.Element('span',{'data-number-for':f.input.id,'data-number-step':'.1','data-number-pixels':'1'});h.root.append(name);
  h.down(name);h.move(10);h.up(10);assert.equal(f.input.value,'5');assert.equal(h.commits().length,2);h.controller.dispose();
});

test('custom resolvers support property rows and respect root containment and rejection',()=>{
  let resolved;const h=fixture({resolve:()=>resolved}),f=h.field('1');const propertyLabel=new h.Element('span');h.root.append(propertyLabel);
  resolved={input:f.input,label:propertyLabel,step:.2,pixelsPerStep:1,min:0,max:10};h.down(propertyLabel);h.move(10);h.up(10);assert.equal(f.input.value,'3');
  resolved=false;h.down(propertyLabel);assert.equal(h.controller.active,false);
  const outside=new h.Element('input',{type:'number',value:'2'});h.document.documentElement.append(outside);resolved={input:outside,label:propertyLabel};h.down(propertyLabel);assert.equal(h.controller.active,false);h.controller.dispose();
});

test('callback rejection or failure cannot leave preview state, capture or listeners active',()=>{
  for(const stage of ['begin','preview','commit']){
    const h=fixture({[stage]:()=>{throw new Error(stage);}}),f=h.field('5.00');h.down(f.label);h.move(8);h.up(8);
    assert.equal(h.controller.active,false,stage);assert.equal(h.errors.length,1);assert.equal(f.input.value,'5.00');assert.equal(h.document.listenerCount,0);h.controller.dispose();
  }
  for(const stage of ['begin','preview','commit']){
    const h=fixture({[stage]:()=>false}),f=h.field('7');h.down(f.label);h.move(8);h.up(8);
    assert.equal(h.controller.active,false);assert.equal(f.input.value,'7');assert.equal(h.errors.length,0);h.controller.dispose();
  }
});

test('a host can cancel inside preview and a later direct input click is never swallowed',()=>{
  let h;h=fixture({preview:()=>h.controller.cancel('host-render')});const f=h.field('1');h.down(f.label);h.move(8);h.up(8);
  assert.equal(h.events.at(-1).reason,'host-render');assert.equal(h.commits().length,0);assert.equal(f.input.value,'1');h.controller.dispose();
  const next=fixture(),n=next.field();next.down(n.label);next.move(8);next.up(8);next.down(n.input);
  assert.equal(next.click(n.input).defaultPrevented,false);next.controller.dispose();
});

test('disposal restores the root marker and removes every installed listener',()=>{
  const h=fixture();assert.equal(h.root.getAttribute('data-numeric-scrub-root'),'');h.controller.dispose();h.controller.dispose();
  assert.equal(h.root.getAttribute('data-numeric-scrub-root'),null);assert.equal(h.root.listenerCount,0);assert.equal(h.document.listenerCount,0);
});

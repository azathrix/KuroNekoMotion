// Run: node --experimental-vm-modules --test tests/workflow.test.mjs
// No browser or external provider is contacted. The production workflow module
// runs unchanged in a VM with controlled DOM, decoder and HTTP boundaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {createLayeredProject} from '../dist/layered.js';
import {validateProject} from '../dist/engine.js';

if (!vm.SourceTextModule) throw new Error('Run with --experimental-vm-modules.');
const workflowSource = await readFile(new URL('../dist/workflow.js',import.meta.url),'utf8');

class Element {
  constructor(values={}) {Object.assign(this,{value:'',checked:false,disabled:false,textContent:'',listeners:new Map(),classList:{add(){}}},values);}
  addEventListener(type,listener) {const listeners=this.listeners.get(type)||[];listeners.push(listener);this.listeners.set(type,listeners);}
  async fire(type='click',event={}) {
    const payload={currentTarget:this,target:this,...event};
    if(this['on'+type])await this['on'+type](payload);
    for(const listener of this.listeners.get(type)||[])await listener(payload);
  }
}

function pixels(width,height,opaque=false) {
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const localX=x%(width/4),localY=y%(height/4);
    if(opaque||(localX>=10&&localX<54&&localY>=10&&localY<54)){
      const index=(y*width+x)*4;data[index]=160;data[index+1]=140;data[index+2]=120;data[index+3]=255;
    }
  }
  return data;
}

async function createHarness({outputs=['valid-normal','valid-light','valid-heavy'],holds=[],failValidation=null}={}) {
  const calls=[],applied=[],toasts=[],pending=new Map(),held=new Set(holds);
  const state={html:'',validationCalls:0};
  const doc={ids:new Map(),settings:null,querySelector(selector){return selector==='.modal'?new Element():null;},getElementById(id){return this.ids.get(id)||null;}};
  doc.createElement=tag=>{
    if(tag!=='canvas')return new Element({click(){}});
    const canvas={width:0,height:0,toDataURL(){return 'data:image/png;base64,normalized';}};
    let image=null;
    canvas.getContext=()=>({drawImage(value){image=value;},getImageData(){return{data:pixels(canvas.width,canvas.height,image?.label==='opaque')};}});
    return canvas;
  };
  function modal(_title,body,footer) {
    state.html=body+footer;doc.ids=new Map();
    for(const match of state.html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)){
      doc.ids.set(match[1],new Element({id:match[1],checked:/\bchecked\b/.test(match[0]),disabled:/\bdisabled\b/.test(match[0])}));
    }
    const fields=new Map();
    for(const match of state.html.matchAll(/<input\b[^>]*>/g)){
      const name=match[0].match(/\bname="([^"]+)"/)?.[1];if(!name)continue;
      fields.set(`[name="${name}"]`,new Element({value:match[0].match(/\bvalue="([^"]*)"/)?.[1]||'',checked:/\bchecked\b/.test(match[0])}));
    }
    fields.set('[data-save-image-settings]',new Element());fields.set('[data-image-setting-status]',new Element());
    doc.settings={querySelector:selector=>fields.get(selector)||null};
    doc.ids.set('dialogRoot',{querySelector:selector=>selector==='[data-image-settings]'?doc.settings:null});
    doc.ids.set('closeDialogBtn',new Element());
  }
  class MockImage {
    constructor(){this.width=256;this.height=256;this.naturalWidth=256;this.naturalHeight=256;}
    set src(value){
      this.label=value.slice(value.indexOf(',')+1);this._src=value;
      if(held.has(this.label)){held.delete(this.label);pending.set(this.label,this);return;}
      queueMicrotask(()=>this.label==='decode-error'?this.onerror?.():this.onload?.());
    }
    get src(){return this._src;}
  }
  class MockFileReader {
    async readAsDataURL(blob){this.result='data:image/png;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onload?.();}
  }
  async function fetchMock(url,options={}) {
    if(options.method==='POST') {
      const form=options.body;
      calls.push({url:String(url),headers:options.headers,form,signal:options.signal});
      const label=outputs[calls.length-1]||'valid-more';
      return{ok:true,status:200,headers:{get:()=> 'application/json'},text:async()=>JSON.stringify({data:[{b64_json:label}]})};
    }
    return{ok:true,status:200,blob:async()=>new Blob(['reference fixture'],{type:'image/png'})};
  }
  const context=vm.createContext({console,URL,Blob,FormData,DOMException,AbortController,setTimeout,clearTimeout,structuredClone,
    document:doc,Image:MockImage,FileReader:MockFileReader,fetch:fetchMock});
  const modules={
    './layered.js':new vm.SyntheticModule(['createLayeredProject'],function(){this.setExport('createLayeredProject',createLayeredProject);},{context}),
    './engine.js':new vm.SyntheticModule(['validateProject'],function(){this.setExport('validateProject',project=>{
      state.validationCalls++;if(failValidation?.(state.validationCalls,project))return['Injected project validation failure'];return validateProject(project);
    });},{context}),
    './icons.js':new vm.SyntheticModule(['icon'],function(){this.setExport('icon',()=>'<i></i>');},{context})
  };
  const module=new vm.SourceTextModule(workflowSource,{context,identifier:'workflow-under-test'});
  await module.link(specifier=>{assert.ok(modules[specifier],`Unexpected import ${specifier}`);return modules[specifier];});
  await module.evaluate();
  const controller=module.namespace.createWorkflowController({getProject:()=>({name:'Fixture character',asset:{src:'data:image/png;base64,reference'}}),
    replaceProject:async project=>applied.push(project),modal,closeModal(){},toast:(...args)=>toasts.push(args)});
  controller.open();
  async function configure({url='https://image-fixture.invalid/v1/',model='fixture-image-model',key='session-fixture-key',transparent=true}={}) {
    const host=doc.settings;
    host.querySelector('[name="image-api-url"]').value=url;
    host.querySelector('[name="image-api-model"]').value=model;
    host.querySelector('[name="image-api-key"]').value=key;
    host.querySelector('[name="image-transparent"]').checked=transparent;
    await host.querySelector('[data-save-image-settings]').fire();
  }
  const click=id=>{const target=doc.getElementById(id);assert.ok(target,`Missing button ${id}`);return target.fire();};
  const release=label=>{const image=pending.get(label);assert.ok(image,`No pending decode ${label}`);pending.delete(label);image.onload?.();};
  return{controller,configure,click,release,pending,calls,applied,toasts,state,doc};
}

async function until(predicate) {
  for(let i=0;i<100;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,1));}
  assert.fail('Expected async checkpoint was not reached.');
}
function assertNotComplete(harness) {
  assert.ok(!harness.state.html.includes('应用完整角色包'));
  assert.ok(!harness.state.html.includes('分层角色包已准备好'));
  const stages=[...harness.state.html.matchAll(/class="workflow-step ([^"]*)"/g)].map(match=>match[1]);
  assert.equal(stages.length,6);assert.notEqual(stages[5],'current');
}

for(const failure of ['opaque','decode-error'])test(`bad normal (${failure}) is discarded and requested again`,async()=>{
  const h=await createHarness({outputs:[failure,'valid-normal','valid-light','valid-heavy']});await h.configure();
  await h.click('startPipelineBtn');
  assert.equal(h.calls.length,1);assertNotComplete(h);assert.equal(h.doc.getElementById('applyPipelineBtn'),null);
  assert.ok(h.state.html.includes('未通过检查的图集已丢弃'));
  assert.ok(!h.state.html.includes('class="workflow-outputs"'));
  await h.click('startPipelineBtn');
  const normalRequests=h.calls.filter(call=>call.form.get('prompt').startsWith('Create a production 2D skeletal puppet'));
  assert.equal(normalRequests.length,2);assert.equal(h.calls.length,4);
  assert.ok(h.state.html.includes('应用完整角色包'));assert.equal(h.applied.length,0);
  await h.click('applyPipelineBtn');assert.equal(h.applied.length,1);assert.equal(h.applied[0].version,2);
});

test('cancel during normal image decoding cannot complete afterward',async()=>{
  const h=await createHarness({outputs:['hold-normal'],holds:['hold-normal']});await h.configure();
  const running=h.click('startPipelineBtn');await until(()=>h.pending.has('hold-normal'));
  await h.click('cancelPipelineBtn');h.release('hold-normal');await running;
  assert.equal(h.controller.isBusy(),false);assertNotComplete(h);
  assert.ok(h.state.html.includes('已取消请求'));assert.equal(h.doc.getElementById('applyPipelineBtn'),null);assert.equal(h.applied.length,0);
});

test('cancel during variant decoding retains only a validated partial candidate',async()=>{
  const h=await createHarness({outputs:['valid-normal','hold-light'],holds:['hold-light']});await h.configure();
  const running=h.click('startPipelineBtn');await until(()=>h.pending.has('hold-light'));
  await h.click('cancelPipelineBtn');h.release('hold-light');await running;
  assertNotComplete(h);assert.equal(h.calls.length,2);assert.equal(h.applied.length,0);
  assert.ok(h.state.html.includes('保留已完成部分'));assert.ok(h.state.validationCalls>=1);
  await h.click('applyPipelineBtn');assert.equal(h.applied.length,1);
  assert.deepEqual(Object.keys(h.applied[0].textures),['normal']);
});

test('final and partial validation failures cannot produce a complete or applicable candidate',async()=>{
  const h=await createHarness({failValidation:()=>true});await h.configure();await h.click('startPipelineBtn');
  assert.equal(h.calls.length,3);assert.ok(h.state.validationCalls>=2);assertNotComplete(h);
  assert.ok(h.state.html.includes('Injected project validation failure'));
  assert.equal(h.doc.getElementById('applyPipelineBtn'),null);assert.equal(h.applied.length,0);
});

test('final validation failure followed by valid partial never gets a complete label',async()=>{
  const h=await createHarness({failValidation:count=>count===1});await h.configure();await h.click('startPipelineBtn');
  assert.equal(h.state.validationCalls,2);assertNotComplete(h);
  assert.ok(h.state.html.includes('保留已完成部分'));assert.equal(h.applied.length,0);
});

test('multipart endpoint, image, model, prompt, transparency and key stay in their intended fields',async()=>{
  const h=await createHarness();await h.configure();
  assert.equal(h.doc.settings.querySelector('[name="image-api-key"]').value,'');
  assert.ok(!h.controller.settingsHTML().includes('session-fixture-key'));
  await h.click('startPipelineBtn');
  for(const call of h.calls){
    assert.equal(call.url,'https://image-fixture.invalid/v1/images/edits');
    assert.equal(call.headers.Authorization,'Bearer session-fixture-key');
    assert.ok(!Object.keys(call.headers).some(key=>key.toLowerCase()==='content-type'));
    assert.ok(call.form instanceof FormData);assert.ok(call.form.get('image') instanceof Blob);
    assert.equal(call.form.get('image').name,'reference.png');
    assert.equal(call.form.get('model'),'fixture-image-model');assert.equal(call.form.get('n'),'1');
    assert.equal(call.form.get('background'),'transparent');assert.ok(call.form.get('prompt').length>200);
    assert.ok(![...call.form.entries()].some(([key,value])=>/api.?key|authorization/i.test(key)||String(value).includes('session-fixture-key')));
    assert.ok(call.signal instanceof AbortSignal);
  }
  assert.ok(!h.state.html.includes('session-fixture-key'));
  await h.click('resetPipelineBtn');
  await h.configure({url:'https://second-fixture.invalid/custom/images/edits',key:'',transparent:false});
  const start=h.calls.length;await h.click('startPipelineBtn');
  for(const call of h.calls.slice(start)){
    assert.equal(call.url,'https://second-fixture.invalid/custom/images/edits');
    assert.equal(call.headers.Authorization,undefined);assert.equal(call.form.has('background'),false);
  }
});

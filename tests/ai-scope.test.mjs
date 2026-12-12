import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {validateAIEditProposal,createAIController,sampleVisualPhases} from '../dist/ai.js';
import {applyEdit} from '../dist/engine.js';

const demo=JSON.parse(await readFile(new URL('../dist/assets/layered/project.json',import.meta.url),'utf8'));
const id='heavy_attack';
const animation=p=>p.animations.find(a=>a.id===id);
const range=()=>({active:true,start:.58,end:.8,boneIds:['chest','head']});
const key=(boneId='chest',time=.74)=>({type:'set_key',animationId:id,boneId,time,rotation:12});
const proposal=(edits,selection=range())=>validateAIEditProposal(demo,id,'timeline','chest',{edits},160,selection);

test('selection permits both endpoints and multiple tracks, denies all outside edits and global operations',()=>{
  assert.equal(proposal([key('chest',.58),key('head',.8)]).length,2);
  for(const edit of [key('root'),key('chest',.579999),key('head',.800001),{type:'set_duration',animationId:id,duration:1.1},{type:'set_event',animationId:id,name:'hit',time:.74}]){
    assert.throws(()=>proposal([edit]),/不可编辑|关键帧时间|局部范围/);
  }
  const locked=demo.bones.find(b=>b.locked).id;
  const derived=animation(demo).derivedTracks[0];
  const choice={...range(),boneIds:[locked,derived]};
  assert.throws(()=>proposal([key(locked)],choice),/不可编辑/);
  assert.throws(()=>proposal([key(derived)],choice),/脚底约束/);
});

test('explicit empty-track choice falls back to current bone and invalid intervals never expand scope',()=>{
  const choice={...range(),boneIds:[]};
  assert.equal(proposal([key()],choice).length,1);
  assert.throws(()=>proposal([key('head')],choice),/不可编辑/);
  for (const bad of [{end:.1},{start:NaN},{start:-1},{end:4},{start:.8},{active:null}])
    assert.throws(()=>proposal([key()],{...choice,...bad}));
  assert.throws(()=>proposal([key('chest',.740001)],{...choice,start:.740001}),/选区关键帧时间/);
  assert.equal(proposal([key('head',1.38)],{...range(),active:false}).length,1);
});

test('visual input samples the actual selection through its last frame',()=>{
  const clip=demo.animations.find(a=>a.id==='attack_combo');
  const selected=sampleVisualPhases(clip,{active:true,start:.88,end:1.5});
  assert.equal(selected.length,4);
  assert.equal(selected[0].time,.88);
  assert.equal(selected.at(-1).time,1.5);
  assert.ok(selected.some(p=>p.time===1.10));
  assert.ok(selected.every(p=>p.time>=.88 && p.time<=1.5));
  assert.equal(sampleVisualPhases(clip).at(-1).time,clip.phases.at(-1).time);
});

// A light event surface drives the exported controller. Rendering runs separately in the editor.
function harness(t,source=demo,selection=range()){
  const sent=[],controls=new Map();
  const previous=globalThis.cancelAnimationFrame;
  globalThis.cancelAnimationFrame=()=>{};
  t.after(()=>{if(previous)globalThis.cancelAnimationFrame=previous;else delete globalThis.cancelAnimationFrame;});
  function control(selector){
    if(!controls.has(selector))controls.set(selector,{value:'',dataset:{},addEventListener(type,handler){this['on'+type]=handler;}});
    return controls.get(selector);
  }
  const settings={dataset:{},querySelector:control};
  const panel={matches:s=>s==='[data-ai-controller]',isConnected:false,
    querySelector(s){if(s==='[data-ai-preview]')return null;return s==='[data-ai-settings]'?settings:control(s);},
    querySelectorAll(s){const isScope=s==='[data-ai-scope]';
      return (isScope?['selected','animation','timeline']:['amplify','sway','settle']).map(k=>{
        const el=control(k);el.dataset[isScope?'aiScope':'aiRecipe']=k;return el;
      });
    }
  };
  const ai=createAIController({getProject:()=>source,getAnimationId:()=>id,getSelectedBone:()=>'chest',
    getTimelineSelection:()=>selection,applyEdits:edits=>{sent.push(edits);return true;}});
  ai.bind(panel);
  const click=name=>control(name).onclick({currentTarget:control(name)});
  click('timeline');
  return {ai,control,click,sent};
}

test('local amplitude keeps non-rounded times and original easing, with unchanged outside keys',async t=>{
  const source=applyEdit(demo,{type:'retime',animationId:id,duration:1.8});
  const selection={...range(),start:.7,end:.9};
  const {ai,click,sent}=harness(t,source,selection);
  click('amplify');
  assert.match(ai.renderHTML(),/min="0.7" max="0.9"/);
  await click('[data-ai-apply]');
  assert.equal(sent.length,1);
  const after=applyEdit(source,{type:'batch',edits:sent[0]});
  const a=animation(source),b=animation(after);
  for(const [boneId,keys] of Object.entries(a.tracks)){
    assert.equal(b.tracks[boneId].length,keys.length);
    keys.forEach((v,i)=>{
      const res=b.tracks[boneId][i];
      if(selection.boneIds.includes(boneId) && v.time>=selection.start && v.time<=selection.end){
        assert.equal(v.time,res.time);assert.equal(v.easing,res.easing);
        assert.equal(res.rotation,v.rotation*1.2);
      }else assert.deepEqual(v,res);
    });
  }
});

test('sway and settle respect the selected interval and reject a changed selection at commit',async t=>{
  const selection=range();
  const {ai,click,sent}=harness(t,demo,selection);
  for(const kind of ['sway','settle']){
    click(kind); selection.end=.95;
    await click('[data-ai-apply]');
    assert.match(ai.renderHTML(),/恢复原选区/);
    selection.end=.8;await click('[data-ai-apply]');
    assert.ok(sent.at(-1).every(e=>e.type==='set_key' && selection.boneIds.includes(e.boneId) && e.time>=selection.start && e.time<=selection.end));
  }
  assert.equal(sent.length,2);
});

test('model receives selected tracks and time bounds and cannot widen them through its response',async t=>{
  const selection={...range(),boneIds:['chest','head','sword',animation(demo).derivedTracks[0]]};
  const {ai,click,control,sent}=harness(t,demo,selection);
  control('[name="ai-base-url"]').value='https://mock.invalid/v1';
  control('[name="ai-model"]').value='fixture';
  click('[data-ai-save]');
  const prompt=control('[name="ai-prompt"]');prompt.value='只改选区';prompt.oninput();
  let body;
  t.mock.method(globalThis,'fetch',async(_url,opts)=>{
    body=JSON.parse(opts.body);
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({edits:[key('head',1.1)]})}}]}));
  });
  await click('[data-ai-generate]');
  const {context}=JSON.parse(body.messages[1].content);
  assert.equal(context.scope,'timeline');assert.deepEqual(context.editableInterval,{start:.58,end:.8});
  assert.deepEqual(context.editableBoneIds.sort(),['chest','head']);
  assert.match(ai.renderHTML(),/选区关键帧时间/);assert.doesNotMatch(ai.renderHTML(),/待确认的候选/);
  assert.equal(sent.length,0);
});

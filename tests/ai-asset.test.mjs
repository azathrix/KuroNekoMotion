import {presetFixture} from './helpers/preset-fixture.mjs';
// Run with node --test tests/ai-asset.test.mjs. Every model request is mocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createAIController, validateAIEditProposal} from '../dist/ai.js';
import {applyEdit, samplePose, validateProject} from '../dist/engine.js';

function fixture(presetType='scene', single=false) {
  const nodes=single ? [['root','group',null]] : [['root','group',null],['art','sprite','root'],['socket','anchor','art'],['branch','bone','root']];
  return presetFixture({
    format:'atelier-motion', version:2, renderMode:'layers', id:'ai_asset', name:'Asset',
    canvas:{width:200,height:200}, asset:{src:'data:image/png;base64,fixture',width:1,height:1},
    textures:{normal:{src:'data:image/png;base64,fixture',width:1,height:1}},
    bones:nodes.map(([id,kind,parent])=>({id,name:id,kind,parent,x:50,y:50,tipX:50,tipY:60,locked:false,visible:true})),
    layers:[{id:'art_layer',name:'Artwork',bone:single?'root':'art',texture:'normal',z:0,visible:true,
      rect:{x:0,y:0,width:1,height:1},x:0,y:0,width:100,height:100,rotation:0,opacity:.8}],
    appearances:{normal:{name:'Normal',texture:'normal'}}, appearance:'normal',
    animations:[{id:'idle',name:'Idle',duration:2,loop:false,events:[],tracks:Object.fromEntries(nodes.map(([id])=>[id,[
      {time:0,rotation:12,x:4,y:6,sx:.8,sy:1.2,opacity:.5,easing:'linear'},
      {time:2,rotation:24,x:8,y:10,sx:1.2,sy:.8,opacity:1,easing:'linear'}
    ]]))}], mesh:{vertices:[],triangles:[]}
  },presetType);
}
const key=(boneId='art',values={opacity:.25},time=1)=>({type:'set_key',animationId:'idle',boneId,time,...values});
const validate=(project,edits,scope='animation',selected='art',selection=null)=>
  validateAIEditProposal(project,'idle',scope,selected,{edits},160,selection);

test('all asset and node kinds accept sparse scale or opacity keys without mutating the source',()=>{
  for(const type of ['character','scene','effect','generic']){
    const project=fixture(type), snapshot=structuredClone(project);
    assert.deepEqual(validateProject(project),[]);
    for(const node of project.bones)for(const values of [{sx:.001},{sy:100},{opacity:0},{sx:100,sy:.001,opacity:1}]){
      const edit=key(node.id,values), accepted=validate(project,[edit],'selected',node.id);
      assert.deepEqual(accepted,[edit]);
      const before=samplePose(project,'idle',1)[node.id];
      const after=applyEdit(project,{type:'batch',edits:accepted});
      const pose=samplePose(after,'idle',1)[node.id];
      for(const channel of ['rotation','x','y','sx','sy','opacity'])
        assert.equal(pose[channel],values[channel]??before[channel],`${type}/${node.kind}/${channel}`);
      assert.deepEqual(validateProject(after),[]);
    }
    assert.deepEqual(project,snapshot);
  }
});

test('version 1 keeps its original channels and rejects scale and opacity',()=>{
  const project=fixture();project.version=1;project.renderMode='mesh';
  assert.deepEqual(validate(project,[key('art',{rotation:45,x:2,y:3})]),[key('art',{rotation:45,x:2,y:3})]);
  for(const values of [{sx:1},{sy:1},{opacity:1}])assert.throws(()=>validate(project,[key('art',values)]),/v2/);
});

test('new channels reject invalid numbers, empty keys and commands outside the parameter contract',()=>{
  const project=fixture();
  for(const channel of ['sx','sy','opacity']){
    const invalid=[null,undefined,'1',true,NaN,Infinity,-Infinity,{},[],-.001,100.001];
    if(channel!=='opacity')invalid.push(0,.0009);
    else invalid.push(1.001);
    for(const value of invalid)assert.throws(()=>validate(project,[key('art',{[channel]:value})]),undefined,`${channel}=${String(value)}`);
  }
  assert.throws(()=>validate(project,[key('art',{})]),/缺少/);
  for(const values of [{opacity:.5,force:true},{sx:1,particleCount:100},{sy:1,kind:'emitter'}])
    assert.throws(()=>validate(project,[key('art',values)]),/不允许/);
  assert.throws(()=>validate(project,[{type:'create_emitter',animationId:'idle'}]),/不允许/);
  assert.throws(()=>validate(project,[key(),key('art',{sx:2})]),/重复/);
});

test('new channels respect selection, interval, locked nodes and computed contact tracks',()=>{
  const project=fixture(), selection={active:true,start:.25,end:1,boneIds:['art','socket']};
  assert.equal(validate(project,[key('art',{sx:1.5},.25),key('socket',{opacity:0},1)],'timeline','art',selection).length,2);
  assert.throws(()=>validate(project,[key('root',{opacity:.5})],'selected','art'),/不可编辑/);
  assert.throws(()=>validate(project,[key('art',{sy:2},1.01)],'timeline','art',selection),/选区关键帧时间/);
  assert.throws(()=>validate(project,[key('root',{opacity:0},.5)],'timeline','art',selection),/不可编辑/);
  project.bones.find(node=>node.id==='socket').locked=true;
  assert.throws(()=>validate(project,[key('socket',{opacity:0})]),/不可编辑/);
  project.animations[0].derivedTracks=['branch'];
  assert.throws(()=>validate(project,[key('branch',{sx:2})]),/脚底约束/);
});

// Drive the exported controller through its normal UI handlers. The fake panel
// omits canvas rendering while preserving request, validation, preview and apply.
function harness(t,project,proposal){
  const controls=new Map(), sent=[], requests=[];
  const oldCancel=globalThis.cancelAnimationFrame;
  globalThis.cancelAnimationFrame=()=>{};
  t.after(()=>{if(oldCancel===undefined)delete globalThis.cancelAnimationFrame;else globalThis.cancelAnimationFrame=oldCancel;});
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    requests.push({url,body:JSON.parse(options.body)});
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(proposal)}}]}));
  });
  const control=selector=>{
    if(!controls.has(selector))controls.set(selector,{value:'',dataset:{},addEventListener(type,handler){this['on'+type]=handler;}});
    return controls.get(selector);
  };
  const settings={dataset:{},querySelector:control};
  const panel={matches:selector=>selector==='[data-ai-controller]',isConnected:false,
    querySelector(selector){return selector==='[data-ai-preview]'?null:selector==='[data-ai-settings]'?settings:control(selector);},
    querySelectorAll(selector){
      const scopes=selector==='[data-ai-scope]';
      return (scopes?['selected','animation','timeline']:['sway','amplify','settle']).map(name=>{
        const element=control(name);element.dataset[scopes?'aiScope':'aiRecipe']=name;return element;
      });
    }
  };
  const ai=createAIController({getProject:()=>project,getAnimationId:()=>'idle',getSelectedBone:()=>'root',
    getTimelineSelection:()=>({active:true,start:.25,end:1.25,boneIds:['root']}),
    applyEdits:edits=>{sent.push(edits);return true;}});
  ai.bind(panel);
  const click=selector=>control(selector).onclick({currentTarget:control(selector)});
  control('[name="ai-base-url"]').value='https://mock.invalid/v1';
  control('[name="ai-model"]').value='local-test';
  click('[data-ai-save]');
  const prompt=control('[name="ai-prompt"]');prompt.value='调整选中节点的缩放与透明度';prompt.oninput();
  return {ai,click,requests,sent};
}

for(const type of ['character','scene','effect','generic',undefined])test(`actual ${type??'default generic'} request carries asset context and accepts a single-node edit`,async t=>{
  const project=fixture(type??'generic',true);
  const snapshot=structuredClone(project), edit=key('root',{sx:1.5,sy:.75,opacity:0});
  const {ai,click,requests,sent}=harness(t,project,{summary:'缩放后淡出',edits:[edit]});
  await click('[data-ai-generate]');
  assert.equal(requests.length,1,'a one-node asset should not be blocked');
  assert.equal(requests[0].url,'https://mock.invalid/v1/chat/completions');
  const {context}=JSON.parse(requests[0].body.messages[1].content);
  assert.equal(context.presetType,type??'generic');assert.equal(context.version,2);
  assert.equal(context.bones[0].kind,'group');
  assert.equal(context.layers[0].opacity,.8);
  assert.deepEqual(context.keyChannels,['rotation','x','y','sx','sy','opacity']);
  assert.deepEqual(context.editableBoneIds,['root']);
  assert.deepEqual(context.tracks,project.animations[0].tracks);
  assert.match(requests[0].body.messages[0].content,/parameter tracks only/);
  assert.match(ai.renderHTML(),/待确认的候选/);
  assert.match(ai.renderHTML(),/水平缩放 1.5×/);assert.match(ai.renderHTML(),/垂直缩放 0.75×/);
  assert.match(ai.renderHTML(),/透明度 0%/);
  assert.equal(sent.length,0,'generation must wait for candidate confirmation');
  assert.deepEqual(project,snapshot);
  await click('[data-ai-apply]');
  assert.deepEqual(sent,[[edit]]);
});

test('changing asset type after a candidate is prepared prevents stale application',async t=>{
  const project=fixture('scene',true), {ai,click,sent}=harness(t,project,{edits:[key('root',{opacity:.2})]});
  await click('[data-ai-generate]');
  project.bones.find(node=>!node.parent).preset.type='effect';
  await click('[data-ai-apply]');
  assert.equal(sent.length,0);assert.match(ai.renderHTML(),/工程已在候选生成后发生变化/);
});

test('out-of-scope model response cannot apply new parameter channels',async t=>{
  const project=fixture('effect',true), {ai,click,sent,requests}=harness(t,project,{edits:[key('root',{opacity:0},1.5)]});
  click('timeline');await click('[data-ai-generate]');
  assert.equal(requests.length,1);assert.equal(sent.length,0);
  assert.match(ai.renderHTML(),/选区关键帧时间/);assert.doesNotMatch(ai.renderHTML(),/待确认的候选/);
});

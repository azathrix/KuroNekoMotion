// Network replies are mocked. These tests exercise the normal candidate path.
import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addNode,nodeOf} from '../dist/asset-model.js';
import {validateAIEditProposal,createAIController} from '../dist/ai.js';
import {applyEdit,validateProject} from '../dist/engine.js';
function fixture(){
  const p=newAsset('effect','Test effect',300,300,'data:image/png;base64,fixture');
  addNode(p,'emitter','root','火星','sparks',150,150);addNode(p,'trail','root','刀光','slash',150,70);
  p.animations[0]={id:'idle',name:'Strike',duration:2,loop:false,tracks:{},events:[],effects:{sparks:[{start:.2,end:.6}],slash:[{start:.3,end:.7}]}};
  p.animations.push({id:'other',name:'Other',duration:3,loop:true,tracks:{},events:[],effects:{sparks:[{start:0,end:3}]}});
  return p;
}
const param=(kind='emitter',id='sparks',values={rate:12})=>({type:'set_'+kind,animationId:'idle',boneId:id,values});
const window=(id='sparks',windows=[{start:.1,end:.5,cutoff:1}])=>({type:'set_effect_window',animationId:'idle',boneId:id,windows});
const accept=(p,edits,scope='selected',id='sparks',selection=null)=>validateAIEditProposal(p,'idle',scope,id,{edits},160,selection);
test('FX candidates patch shared settings and only the current clip windows, leaving work untouched until applied',()=>{
  const p=fixture(),before=structuredClone(p),edits=[param('emitter','sparks',{rate:60,burst:9,life:.4,color:'#ffaabb'}),window()];
  const accepted=accept(p,edits);assert.deepEqual(accepted,edits);assert.deepEqual(p,before);
  const after=applyEdit(p,{type:'batch',edits:accepted});
  assert.equal(nodeOf(after,'sparks').emitter.rate,60);assert.deepEqual(after.animations[0].effects.sparks,edits[1].windows);
  assert.deepEqual(after.animations[1],p.animations[1]);assert.deepEqual(validateProject(after),[]);
  assert.deepEqual(p,before);
  const trail=applyEdit(p,{type:'batch',edits:accept(p,[param('trail','slash',{width:30,endWidth:0,life:.18,samples:20,point:'tip'})],'selected','slash')});
  assert.equal(nodeOf(trail,'slash').trail.width,30);assert.equal(nodeOf(trail,'slash').trail.point,'tip');
});
test('empty windows turn off the current clip without changing other clips or node parameters',()=>{
  const p=fixture(),edit=window('sparks',[]),after=applyEdit(p,{type:'batch',edits:accept(p,[edit])});
  assert.deepEqual(after.animations[0].effects.sparks,[]);assert.deepEqual(after.bones,p.bones);assert.deepEqual(after.animations[1],p.animations[1]);
});
test('FX candidates enforce selected node, timeline boundaries, locks, node kind, current clip and strict command fields',()=>{
  const p=fixture(),before=structuredClone(p),selection={active:true,start:.1,end:.8,boneIds:['sparks']};
  for(const edit of [param('emitter','slash'),param('emitter','root'),param('trail','sparks'),{...param(),animationId:'other'},{...param(),force:true},param('emitter','sparks',{rate:12,code:'run'}),{...window(),overwrite:true}])assert.throws(()=>accept(p,[edit]));
  assert.throws(()=>accept(p,[param()],'timeline','sparks',selection),/局部范围/);
  assert.throws(()=>accept(p,[window()],'timeline','sparks',selection),/局部范围/);
  assert.throws(()=>accept(p,[param(),param()]),/重复/);
  assert.throws(()=>accept(p,[window(),window()]),/重复/);
  assert.deepEqual(p,before);
  nodeOf(p,'sparks').locked=true;assert.throws(()=>accept(p,[param()]),/未锁定|不可编辑/);
  nodeOf(p,'sparks').locked=false;p.animations[0].derivedTracks=['sparks'];assert.throws(()=>accept(p,[param()]),/不可编辑/);
});
test('FX parameters reject malformed types, invalid enumerations and values beyond renderer limits',()=>{
  const p=fixture(),before=structuredClone(p);
  const invalid=[{rate:241},{rate:-1},{seed:1.5},{burst:513},{life:0},{speed:5001},{speedRandom:1.1},{direction:361},{spread:361},{gravityX:10001},{radius:2001},{size:-1},{opacity:1.1},{color:'#fff'},{endColor:'red'},{blend:'multiply'},{space:'invalid'},{shape:'script'},{z:100001},{rate:'30'},{rate:undefined},{rate:NaN}];
  for(const values of invalid)assert.throws(()=>accept(p,[param('emitter','sparks',values)]),undefined,JSON.stringify(values));
  for(const values of [{samples:1},{samples:65},{samples:2.5},{life:5.1},{offsetX:100001},{point:'other'},{width:-1}])assert.throws(()=>accept(p,[param('trail','slash',values)],'selected','slash'));
  for(const values of [null,[],{},'bad'])assert.throws(()=>accept(p,[param('emitter','sparks',values)]));
  assert.deepEqual(p,before);
});
test('FX windows validate every boundary and support a zero-length burst; retiming commands use the updated duration',()=>{
  const p=fixture();
  assert.deepEqual(accept(p,[window('sparks',[{start:.5,end:.5}])]),[window('sparks',[{start:.5,end:.5}])]);
  for(const w of [null,{},[],{start:-.1,end:1},{start:1,end:.5},{start:1,end:2.1},{start:1,end:2,cutoff:1.5},{start:1,end:2,cutoff:2.1},{start:1,end:1,unknown:true},{start:'0',end:1},{start:0,end:NaN}])assert.throws(()=>accept(p,[window('sparks',[w])]));
  assert.throws(()=>accept(p,[window('sparks',Array.from({length:513},()=>({start:0,end:0})))]),/512/);
  const edits=[{type:'set_duration',animationId:'idle',duration:4},window('sparks',[{start:3,end:4}])];
  assert.deepEqual(accept(p,edits,'animation'),edits);
  nodeOf(p,'sparks').locked=true;assert.throws(()=>accept(p,[edits[0]],'animation'),/锁定轨道/);
});
function harness(t,p,proposal){
  const controls=new Map(),requests=[],sent=[];const old=globalThis.cancelAnimationFrame;globalThis.cancelAnimationFrame=()=>{};
  t.after(()=>{if(old===undefined)delete globalThis.cancelAnimationFrame;else globalThis.cancelAnimationFrame=old;});
  t.mock.method(globalThis,'fetch',async(url,options)=>{requests.push(JSON.parse(options.body));return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(proposal)}}]}));});
  const c=s=>{if(!controls.has(s))controls.set(s,{value:'',dataset:{},addEventListener(type,handler){this['on'+type]=handler;}});return controls.get(s);};
  const settings={dataset:{},querySelector:c},panel={matches:s=>s==='[data-ai-controller]',isConnected:false,querySelector:s=>s==='[data-ai-preview]'?null:s==='[data-ai-settings]'?settings:c(s),querySelectorAll:s=>(s==='[data-ai-scope]'?['selected','animation','timeline']:['sway','amplify','settle']).map(name=>{const e=c(name);e.dataset[s==='[data-ai-scope]'?'aiScope':'aiRecipe']=name;return e;})};
  const ai=createAIController({getProject:()=>p,getAnimationId:()=>'idle',getSelectedBone:()=>'sparks',getTimelineSelection:()=>({active:true,start:0,end:1,boneIds:['sparks']}),applyEdits:edits=>{sent.push(edits);return true;}});
  ai.bind(panel);const click=s=>c(s).onclick({currentTarget:c(s)});
  c('[name="ai-base-url"]').value='https://mock.invalid/v1';c('[name="ai-model"]').value='mock-model';click('[data-ai-save]');
  c('[name="ai-prompt"]').value='减少火星数量，让发射时段提前';c('[name="ai-prompt"]').oninput();return {ai,click,sent,requests};
}
test('actual mocked model flow includes configs/windows and reviews parameter diffs before apply',async t=>{
  const p=fixture(),before=structuredClone(p),edits=[param('emitter','sparks',{rate:12,color:'#aa8844'}),window()];
  const {ai,click,sent,requests}=harness(t,p,{summary:'调整共享粒子参数并提前当前发射',edits});
  await click('[data-ai-generate]');assert.equal(requests.length,1);
  const {context}=JSON.parse(requests[0].messages[1].content);
  assert.equal(context.bones.find(n=>n.id==='sparks').emitter.rate,30);assert.deepEqual(context.effectWindows,p.animations[0].effects);assert.equal(context.effectParameterScope,'shared-across-clips');
  assert.match(requests[0].messages[0].content,/set_effect_window/);assert.match(requests[0].messages[0].content,/ALL clips/);
  assert.match(ai.renderHTML(),/共享参数/);assert.match(ai.renderHTML(),/每秒发射 30 → 12/);assert.match(ai.renderHTML(),/尾迹截止 1 s/);assert.match(ai.renderHTML(),/所有动作共享/);
  assert.deepEqual(p,before);assert.equal(sent.length,0);
  await click('[data-ai-apply]');assert.deepEqual(sent,[edits]);
});
test('manual effect edits invalidate pending candidates',async t=>{
  const p=fixture(),{ai,click,sent}=harness(t,p,{edits:[param()]});
  await click('[data-ai-generate]');nodeOf(p,'sparks').emitter.speed=99;await click('[data-ai-apply]');
  assert.equal(sent.length,0);assert.match(ai.renderHTML(),/工程已在候选生成后发生变化/);
});

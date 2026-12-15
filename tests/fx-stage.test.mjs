import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {activeFxStageCues,fxStageMatrix,fxStageScenario,stageAnchor} from '../dist/fx-stage.js';
import {multiplyMatrices,transformPoint,exportRuntime,sampleEffects,samplePose} from '../dist/engine.js';
import {emitterDefaults,trailDefaults} from '../dist/fx.js';
import {newPreset} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene} from '../dist/scene-model.js';
import {presetFixture} from './helpers/preset-fixture.mjs';
import {nativeCheck,compare} from './helpers/godot-run.mjs';

const node=(id,kind,parent,x=0,y=0)=>({id,name:id,kind,parent,x,y,tipX:x+10,tipY:y});
const track=(time,x,y=0)=>({time,x,y,rotation:0,easing:'linear'});
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAANSURBVAiZY2BgYPgPAAEEAQB9ssjfAAAAAElFTkSuQmCC','base64');
const asset=presetFixture({
  format:'atelier-motion',version:2,renderMode:'layers',name:'Stage Test',
  canvas:{width:128,height:128},
  textures:{normal:{src:'pixel.png',width:1,height:1}},
  appearances:{normal:{texture:'normal'},blue:{texture:'normal'}},appearance:'normal',
  bones:[
    node('root','group',null),node('socket','anchor','root',10,6),
    {...node('spark','emitter','root'),emitter:{...emitterDefaults,rate:20,burst:4,life:.65,radius:5,gravityY:20,space:'asset'}},
    {...node('tail','trail','root'),trail:{...trailDefaults,life:.68}}
  ],
  layers:[{id:'carrier',bone:'root',visible:false,z:-10,texture:'normal',x:0,y:0,width:128,height:128,rect:{x:0,y:0,width:1,height:1}}],
  animations:[
    {id:'strike',name:'Strike',duration:1.8,loop:false,
      tracks:{socket:[track(0,0),track(1.8,25,4)],tail:[track(0,0),track(1.8,120,41)]},
      events:[{name:'contact',time:0},{name:'last',time:1}],effects:{spark:[{start:0,end:.8}],tail:[{start:0,end:.8}]}},
    {id:'block',name:'Block',duration:.28,loop:false,tracks:{},
      events:[{name:'contact',time:0}],effects:{spark:[{start:0,end:0}]}},
    {id:'clash',name:'Clash',duration:.52,loop:false,tracks:{},
      events:[{name:'contact',time:0}],effects:{spark:[{start:0,end:0}]}}
  ]
},'effect');

test('stage placement keeps a full reflected affine frame and applies a pivot-relative offset once',()=>{
  const role=structuredClone(asset);
  role.bones[0].setupTransform={x:25,y:-14,rotation:30,sx:2.5,sy:.6};
  role.bones[1].setupTransform={x:0,y:0,rotation:-26,sx:1.3,sy:.8};
  const reflect=[-1,0,0,1,300,25];
  const socketAt=t=>multiplyMatrices(reflect,stageAnchor(role,samplePose(role,'strike',t),'socket'));
  const placement={anchor:'socket',offset:{x:3,y:-7},contact:.22};
  const followed={...placement,mode:'follow'};
  const frozen={...placement,mode:'locked'};
  const detached={...placement,mode:'detach'};
  const crossing=fxStageMatrix(followed,.22,socketAt);
  const after=fxStageMatrix(followed,.83,socketAt);
  assert.deepEqual(crossing.slice(0,4),socketAt(.22).slice(0,4));
  assert.deepEqual({x:crossing[4],y:crossing[5]},transformPoint(socketAt(.22),placement.offset));
  assert.ok(crossing[0]*crossing[3]-crossing[1]*crossing[2]<0);
  assert.notDeepEqual(crossing,after);
  assert.deepEqual(fxStageMatrix(detached,.17,socketAt),fxStageMatrix(followed,.17,socketAt));
  assert.deepEqual(fxStageMatrix(detached,.83,socketAt),crossing);
  assert.deepEqual(fxStageMatrix(frozen,.83,socketAt),crossing);
  assert.deepEqual(fxStageMatrix({...frozen,frozen:crossing},.83,()=>assert.fail('captured lock sampled again')),crossing);
});

test('overlap, explicit clear, pre-start and armed locks are evaluated independently',()=>{
  const cues=[
    {start:.2,contact:.35,duration:.72,mode:'locked'},
    {start:.3,duration:.5,clear:.55,mode:'follow'},
    {start:.45,contact:null,duration:.72,mode:'locked'},
    {start:.5,duration:.8,clear:.41,mode:'fixed'},
  ];
  assert.deepEqual(activeFxStageCues(cues,.31),cues.slice(0,2));
  assert.deepEqual(activeFxStageCues(cues,.55),[cues[0]]);
  assert.deepEqual(activeFxStageCues(cues,1.2),[]);
  assert.deepEqual(activeFxStageCues(cues,.31),cues.slice(0,2));
});

test('seed, historical emission pose and stop cutoff survive arbitrary seek order',()=>{
  const original=structuredClone(asset),matrixAt=t=>[1,0,0,1,t*10,0];
  const opts={effectTransformAt:matrixAt,effectEmissionEnd:.18,effectSeed:318};
  const expected=sampleEffects(asset,'strike',.38,opts),early=sampleEffects(asset,'strike',.16,opts);
  assert.ok(expected.particles.length>0&&expected.ribbons.length>0);
  assert.deepEqual(expected.particles.map(p=>p.id),early.particles.map(p=>p.id));
  assert.ok(expected.particles.every(p=>p.age>=.18));
  assert.notDeepEqual(expected.particles,sampleEffects(asset,'strike',.38,{...opts,effectSeed:319}).particles);
  const unplaced=sampleEffects(asset,'strike',.38,{...opts,effectTransformAt:undefined});
  assert.ok(Math.abs(expected.particles.at(-1).x-unplaced.particles.at(-1).x-1.5)<1e-6);
  assert.ok(expected.ribbons[0].points.at(-1).x>unplaced.ribbons[0].points.at(-1).x);
  for(const time of [0,.2,1,1.5,.58,.01])sampleEffects(asset,'strike',time,opts);
  assert.deepEqual(sampleEffects(asset,'strike',.38,opts),expected);
  assert.deepEqual(asset,original);
});

test('event fixtures overlap, cancel pending hits after the third and share one clash contact',()=>{
  for(const count of [1,2,3,5,8]){
    const clip=fxStageScenario('combo'+count);
    assert.equal(clip.length,count);
    assert.equal(new Set(clip.map(({x,y})=>x+','+y)).size,count);
    if(count>=2)assert.ok(clip[1].time<clip[0].time+clip[0].span);
  }
  const interrupted=fxStageScenario('interrupt');
  assert.equal(interrupted.length,8);
  assert.equal(interrupted.filter(row=>row.time<(row.clear??Infinity)).length,3);
  const [block,counter]=fxStageScenario('counter');
  assert.equal(block.kind,'block');assert.equal(counter.kind,'counter');
  assert.ok(counter.time<block.time+block.span&&block.mirror);
  assert.deepEqual(fxStageScenario('clash').map(row=>row.kind),['clash']);
});

test('stopping a retimed nested clip cuts births on the presentation clock',()=>{
  const parent=newPreset('effect','Parent',128,128,null,{rootKind:'group'});
  const rootClip=parent.animations[0];
  rootClip.loop=false;
  const source=addSceneResource(parent,asset,{id:'nested_fx'});
  instantiateScene(parent,source,{parent:'root',clipId:rootClip.id,useClipTrack:true,clipTrack:{
    sourceClip:'strike',start:.2,duration:.9,speed:2,mode:'sync'
  }});
  // A scheduled stop in the future cannot truncate a faster child before that time.
  assert.deepEqual(sampleEffects(parent,rootClip.id,.46,{effectEmissionEnd:.47}),
    sampleEffects(parent,rootClip.id,.46));
  const bookend=sampleEffects(parent,rootClip.id,.319);
  const drained=sampleEffects(parent,rootClip.id,.48,{effectEmissionEnd:.32});
  const active=sampleEffects(parent,rootClip.id,.48);
  assert.equal(bookend.particles.length,9);
  assert.deepEqual(drained.particles.map(p=>p.id),bookend.particles.map(p=>p.id));
  assert.ok(active.particles.length>drained.particles.length);
  assert.ok(drained.ribbons.length>0&&drained.ribbons[0].points.at(-1).x<active.ribbons[0].points.at(-1).x);
});

test('Godot stage isolates independent clocks, follows or freezes anchors, drains and reuses instances, and replays T04/T05',async t=>{
  const root=new URL('../runtime/godot/',import.meta.url);
  const [player,stage,project,probe]=await Promise.all([
    ...['motion_player.gd','fx_stage.gd','project.godot'].map(name=>readFile(new URL(name,root))),
    readFile(new URL('tests/fx_stage_test.gd',root),'utf8')
  ]);
  const runtime=exportRuntime(asset);
  const files={'motion_player.gd':player,'fx_stage.gd':stage,'project.godot':project,'stage.motion.json':runtime,'pixel.png':image};
  await nativeCheck(t,files,probe,report=>{
    if(process.env.FX_STAGE_REPORT)console.log(JSON.stringify(report));
    assert.deepEqual(report.failures,[]);
    assert.equal(report.cases.length,8);
    for(const sample of report.cases){
      const expected=fxStageScenario(sample.name).filter(row=>row.time<(row.clear??Infinity));
      assert.equal(sample.contacts.length,expected.length,sample.name);
      for(let i=0;i<expected.length;i++)compare(sample.contacts[i],[expected[i].time,expected[i].x,expected[i].y],sample.name);
      assert.equal(sample.live,0,sample.name);
      assert.ok(sample.peak>=1&&sample.peak<=expected.length,sample.name);
      assert.ok(sample.mean_step_us>0&&sample.max_step_us>0,sample.name);
    }
    assert.equal(report.resetLive,0);
  });
});

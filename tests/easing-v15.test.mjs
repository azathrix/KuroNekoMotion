import test from 'node:test';
import assert from 'node:assert/strict';
import {EASING_TYPES,DEFAULT_CURVE,validCurve,evaluateEasing,sliceEasing} from '../dist/easing.js';
import {newAsset,addNode,insertEffect} from '../dist/asset-model.js';
import {applyEdit,samplePose,validateProject,exportRuntime} from '../dist/engine.js';
import {editTiming,mapTime} from '../dist/timing.js';
import {addSceneResource,instantiateScene,flattenScene,refreshSceneInstances,updateSceneResource} from '../dist/scene-model.js';
import {rebakeContacts,contactError} from '../dist/kinematics.js';

const near=(actual,expected,tolerance=1e-7)=>assert.ok(Math.abs(actual-expected)<=tolerance,`${actual} != ${expected}`);
const clip=p=>p.animations[0];
function fixture(easing='bezier',curve=[...DEFAULT_CURVE]){
  const p=newAsset('character','Easing fixture',200,200);
  addNode(p,'bone','root','Animated joint','joint',100,100);
  p.animations=[{id:'idle',name:'Action',duration:1,loop:false,events:[],tracks:{joint:[
    {time:0,x:0,y:10,rotation:10,sx:.5,sy:2,opacity:0,easing,...(easing==='bezier'?{curve}:{})},
    {time:1,x:100,y:-20,rotation:90,sx:2,sy:.5,opacity:1,easing:'linear'}
  ]}}];
  return p;
}
const refs=[{boneId:'joint',time:0}];

test('normalized easing retains existing modes and step switches only at the right endpoint',()=>{
  assert.deepEqual(EASING_TYPES,['linear','smooth','step','bezier']);
  for(const t of [0,.1,.5,.9,1]){
    assert.equal(evaluateEasing({},t),t);
    assert.equal(evaluateEasing({easing:'linear'},t),t);
    assert.equal(evaluateEasing({easing:'smooth'},t),t*t*(3-2*t));
    assert.equal(evaluateEasing({easing:'step'},t),t===1?1:0);
  }
  assert.equal(evaluateEasing({easing:'step'},1-Number.EPSILON),0);
  assert.equal(evaluateEasing({easing:'step'},2),1);
  assert.equal(evaluateEasing({easing:'smooth'},-1),0);
});

test('bezier timing inverts handle x instead of using elapsed time as the curve parameter',()=>{
  near(evaluateEasing({easing:'bezier',curve:[0,0,0,1]},.125),.5,1e-11);
  near(evaluateEasing({easing:'bezier',curve:[1,0,1,1]},.875),.5,1e-11);
  for(const curve of [[0,0,1,1],[1,1,0,0],[0,0,0,0],[1,1,1,1]]){
    for(const t of [.00001,.2,.5,.8,.99999])near(evaluateEasing({easing:'bezier',curve},t),t,1e-11);
    assert.equal(evaluateEasing({easing:'bezier',curve},0),0);
    assert.equal(evaluateEasing({easing:'bezier',curve},1),1);
  }
});

test('curve validation rejects absent, sparse, nonfinite, string and outside controls',()=>{
  for(const curve of [undefined,null,[],new Array(4),[0,0,1],[0,0,1,1,1],[0,'0',1,1],[0,NaN,1,1],[-.01,0,1,1],[0,0,1,1.01]]){
    assert.equal(validCurve(curve),false);
    assert.throws(()=>evaluateEasing({easing:'bezier',curve},.5),/bezier/);
  }
  assert.throws(()=>evaluateEasing({easing:'broken'},.5),/easing/);
  assert.throws(()=>evaluateEasing({},NaN),/time/);
});

test('all pose channels use the same authored timing, including angle wrap and exact held boundaries',()=>{
  const p=fixture('step');
  for(const t of [0,.25,.9,1-1e-12])assert.deepEqual(samplePose(p,'idle',t).joint,{rotation:10,x:0,y:10,sx:.5,sy:2,opacity:0});
  assert.deepEqual(samplePose(p,'idle',1).joint,{rotation:90,x:100,y:-20,sx:2,sy:.5,opacity:1});
  const b=fixture('bezier',[0,0,0,1]),pose=samplePose(b,'idle',.125).joint;
  for(const [name,value] of Object.entries({rotation:50,x:50,y:-5,sx:1.25,sy:1.25,opacity:.5}))near(pose[name],value,1e-9);
  clip(b).tracks.joint[0].rotation=170;clip(b).tracks.joint[1].rotation=-170;
  near(samplePose(b,'idle',.125).joint.rotation,180,1e-9);
});

test('a step track holds across an unkeyed looping seam and switches at exact keys',()=>{
  const p=fixture('step'),a=clip(p);a.loop=true;
  a.tracks.joint=[{time:.2,x:10,easing:'step'},{time:.7,x:20,easing:'step'}];
  for(const [time,value] of [[0,20],[.2-1e-10,20],[.2,10],[.7-1e-10,10],[.7,20],[1,20],[1.2+1e-10,10]])assert.equal(samplePose(p,'idle',time).joint.x,value);
});

test('set_key preserves bezier metadata on value-only edits, clears it when changing mode, and validates atomically',()=>{
  const p=fixture(),original=structuredClone(p);
  const next=applyEdit(p,{type:'set_key',animationId:'idle',boneId:'joint',time:0,rotation:35});
  assert.deepEqual(clip(next).tracks.joint[0].curve,DEFAULT_CURVE);
  assert.equal(clip(next).tracks.joint[0].rotation,35);
  const step=applyEdit(next,{type:'set_key',animationId:'idle',boneId:'joint',time:0,easing:'step'});
  assert.equal(clip(step).tracks.joint[0].curve,undefined);
  const values={type:'set_key',animationId:'idle',boneId:'joint',time:0,easing:'bezier'};
  assert.throws(()=>applyEdit(step,values),/curve/);
  assert.throws(()=>applyEdit(p,{...values,curve:[0,0,2,1]}),/curve/);
  assert.throws(()=>applyEdit(p,{...values,curve:null}),/curve/);
  assert.throws(()=>applyEdit(p,{...values,easing:''}),/easing/);
  assert.deepEqual(p,original);
  const added=applyEdit(p,{type:'set_key',animationId:'idle',boneId:'joint',time:.5,x:60});
  assert.equal(clip(added).tracks.joint[1].easing,'smooth');
});

test('project validation and runtime export keep valid curve data and reject irrelevant curve metadata',()=>{
  const p=fixture();assert.deepEqual(validateProject(p),[]);
  const data=exportRuntime(p);
  assert.deepEqual(data.animations[0].tracks.joint[0].curve,DEFAULT_CURVE);
  data.animations[0].tracks.joint[0].curve[0]=.9;
  assert.equal(clip(p).tracks.joint[0].curve[0],.25);
  const bad=fixture('linear');clip(bad).tracks.joint[0].curve=[0,0,1,1];
  assert.ok(validateProject(bad).some(x=>x.includes('curve')));
});

test('timeline paste, move and batch easing preserve independent curve arrays',()=>{
  const p=fixture('linear'),curve=[.42,0,1,1];
  const eased=editTiming(p,'idle',{type:'ease',keys:[...refs,{boneId:'joint',time:1}],easing:'bezier',curve});
  curve[0]=.1;
  assert.equal(clip(eased).tracks.joint[0].curve[0],.42);
  assert.notEqual(clip(eased).tracks.joint[0].curve,clip(eased).tracks.joint[1].curve);
  const copied={boneId:'joint',...structuredClone(clip(eased).tracks.joint[0]),time:.6};
  const pasted=editTiming(eased,'idle',{type:'paste',keys:[copied]});copied.curve[0]=.2;
  assert.equal(clip(pasted).tracks.joint[1].curve[0],.42);
  const moved=editTiming(pasted,'idle',{type:'move',keys:[{boneId:'joint',time:.6}],delta:.1});
  assert.deepEqual(clip(moved).tracks.joint[1].curve,[.42,0,1,1]);
  const held=editTiming(moved,'idle',{type:'ease',keys:refs,easing:'step'});
  assert.equal(clip(held).tracks.joint[0].curve,undefined);
});

test('invalid bulk/paste interpolation refuses the whole operation without changing the document',()=>{
  const p=fixture(),before=structuredClone(p);
  for(const curve of [undefined,[0,0,1,2],new Array(4)]){
    assert.throws(()=>editTiming(p,'idle',{type:'ease',keys:refs,easing:'bezier',curve}),/贝塞尔/);
    assert.throws(()=>editTiming(p,'idle',{type:'paste',keys:[{boneId:'joint',time:.5,easing:'bezier',curve}]}),/贝塞尔/);
  }
  assert.deepEqual(p,before);
});

test('exact restricted curves remain representable even when a partial control hull needs subdivision',()=>{
  for(const curve of [[.25,.1,.25,1],[1,1,0,0],[0,1,0,0],[1,0,1,1]]){
    const key={easing:'bezier',curve},pieces=sliceEasing(key,.13,.86);
    assert.equal(pieces[0].start,.13);assert.equal(pieces.at(-1).end,.86);
    for(const piece of pieces){
      assert.equal(validCurve(piece.curve),true);
      for(const u of [0,.1,.5,.9,1]){
        const t=piece.start+(piece.end-piece.start)*u;
        near(piece.from+(piece.to-piece.from)*evaluateEasing(piece,u),evaluateEasing(key,t),1e-9);
      }
    }
  }
});

test('partial retiming preserves step boundaries and custom curves across all animated channels',()=>{
  const cmd={type:'stretch',start:.13,end:.86,duration:1.3};
  for(const [mode,curve] of [['step'],['bezier',[.25,.1,.25,1]],['bezier',[1,1,0,0]],['bezier',[0,1,0,0]],['smooth']]){
    const p=fixture(mode,curve),before=structuredClone(p),next=editTiming(p,'idle',cmd);
    assert.deepEqual(validateProject(next),[]);
    for(const t of [0,.13,.86,1-1e-10,1,...Array.from({length:151},(_,i)=>i/151)]){
      const old=samplePose(p,'idle',t).joint,now=samplePose(next,'idle',mapTime(t,cmd.start,cmd.end,cmd.duration)).joint;
      for(const name of ['rotation','x','y','sx','sy','opacity'])near(now[name],old[name],1e-7);
    }
    assert.deepEqual(p,before);
  }
});

test('whole-clip retiming keeps authored curve metadata without extra keys',()=>{
  const p=fixture(),next=editTiming(p,'idle',{type:'stretch',start:0,end:1,duration:2});
  assert.equal(clip(next).tracks.joint.length,2);
  assert.deepEqual(clip(next).tracks.joint[0].curve,DEFAULT_CURVE);
  for(const t of [.1,.5,.9])near(samplePose(next,'idle',t*2).joint.x,samplePose(p,'idle',t).joint.x);
});

test('partial retiming preserves bezier interpolation through an unkeyed loop seam',()=>{
  const p=fixture(),a=clip(p);a.loop=true;
  a.tracks.joint[0].time=.2;a.tracks.joint[1].time=.7;
  a.tracks.joint[1].easing='bezier';a.tracks.joint[1].curve=[.7,.1,.9,.8];
  const cmd={type:'stretch',start:.08,end:.87,duration:1.3},next=editTiming(p,'idle',cmd);
  assert.deepEqual(validateProject(next),[]);
  for(let i=0;i<201;i++){
    const t=i/201,after=mapTime(t,cmd.start,cmd.end,cmd.duration);
    for(const channel of ['rotation','x','y','sx','sy','opacity'])near(samplePose(next,'idle',after).joint[channel],samplePose(p,'idle',t).joint[channel],1e-7);
  }
});

test('clipped preset insertion preserves the source bezier curve and keeps original assets untouched',()=>{
  const source=fixture('bezier',[0,1,0,0]),before=structuredClone(source);
  const target=newAsset('scene','Host',200,200);clip(target).duration=.8;clip(target).loop=false;
  const parent=insertEffect(target,source,{parent:'root',clipId:'idle',at:.1,x:100,y:100});
  const joint=target.bones.find(n=>n.name==='Animated joint');assert.ok(parent&&joint);
  assert.deepEqual(validateProject(target),[]);
  for(let i=0;i<101;i++){
    const t=.7*i/100;
    const from=samplePose(source,'idle',t).joint,to=samplePose(target,'idle',t+.1)[joint.id];
    for(const channel of ['rotation','x','y','sx','sy','opacity'])near(to[channel],from[channel],1e-7);
  }
  assert.deepEqual(source,before);
});

test('repeated step presets switch exactly on cycle boundaries without early guard transitions',()=>{
  const source=fixture('step');clip(source).loop=true;clip(source).tracks.joint[1].time=.5;clip(source).tracks.joint[1].easing='step';
  const target=newAsset('scene','Host',200,200);clip(target).duration=2.4;clip(target).loop=false;
  insertEffect(target,source,{parent:'root',clipId:'idle',at:.1,x:100,y:100,repeat:true});
  const joint=target.bones.find(n=>n.name==='Animated joint');
  for(const t of [0,.5-1e-8,.5,1-1e-8,1,1+1e-8,1.5,2-1e-8,2,2.2])near(samplePose(target,'idle',t+.1)[joint.id].x,samplePose(source,'idle',t).joint.x,1e-8);
});

test('scene reference compilation, refresh, flattening and source replacement preserve new interpolation',()=>{
  const source=fixture(),host=newAsset('scene','Host',200,200);clip(host).duration=.75;clip(host).loop=false;
  const resource=addSceneResource(host,source),instance=instantiateScene(host,resource,{parent:'root',clipId:'idle',sourceClip:'idle',x:100,y:100});
  const joint=host.bones.find(n=>n.instanceOwner===instance&&n.name==='Animated joint');
  assert.ok(joint);
  const refreshed=structuredClone(host);refreshSceneInstances(refreshed);
  for(const p of [host,refreshed,flattenScene(host)]){
    assert.deepEqual(validateProject(p),[]);
    for(const t of [0,.1,.2,.5,.749])near(samplePose(p,'idle',t)[joint.id].x,samplePose(source,'idle',t).joint.x,1e-7);
  }
  const updated=fixture('bezier',[.7,0,.8,1]);updateSceneResource(host,resource,updated);
  for(const t of [.1,.2,.5])near(samplePose(host,'idle',t)[joint.id].x,samplePose(updated,'idle',t).joint.x,1e-7);
});

test('foot-contact baking preserves held root jumps without smoothing or accumulating guard keys',()=>{
  const p=newAsset('character','Held contact',200,200,undefined,{rootKind:'group'});
  const upper=addNode(p,'bone','root','Upper','upper',20,20);upper.tipX=20;upper.tipY=70;
  const lower=addNode(p,'bone','upper','Lower','lower',20,70);lower.tipX=20;lower.tipY=120;
  addNode(p,'bone','lower','Foot','foot',20,120);
  p.rig={chains:{leg:{upper:'upper',lower:'lower',end:'foot',bendSign:1}}};
  p.animations=[{id:'idle',name:'Hold',duration:1,loop:false,events:[],tracks:{root:[{time:0,x:0,easing:'step'},{time:.5,x:8,easing:'step'},{time:1,x:0,easing:'linear'}]},contactConstraints:[{bone:'foot',start:0,end:1,target:{x:30,y:110},rotation:0}]}];
  const baked=rebakeContacts(p,'idle');
  assert.deepEqual(validateProject(baked),[]);
  assert.equal(clip(baked).tracks.upper.find(k=>k.time===.5-1e-7)?.easing,'step');
  for(const t of [.49,.4999,.5-1e-8,.5,.500001,.9999,1])for(const error of contactError(baked,'idle',t))assert.ok(error.position<1e-5,`${t}: ${error.position}`);
  const again=rebakeContacts(baked,'idle');
  assert.equal(clip(again).tracks.upper.length,clip(baked).tracks.upper.length);
  assert.deepEqual(clip(again).tracks.root,clip(p).tracks.root);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createPropertyActions,propertyCurvePoints,propertyEditorValue,propertyTimeAt} from '../dist/property-desk.js';
import {getPropertyTrack,sampleProperty} from '../dist/property-animation.js';

function harness(){
  const initial={bones:[{id:'root',kind:'group'},{id:'fx',parent:'root',kind:'emitter',emitter:{rate:12,opacity:1,size:8,speed:40}}],animations:[{id:'idle',name:'待机',duration:3,loop:false,tracks:{}}]};
  const state={project:structuredClone(initial),documentId:'asset-a',revision:1,animationId:'idle',selectedNodeId:'fx',time:0};
  const past=[],future=[],errors=[],seeks=[];let editable=true,refreshes=0;
  function commit(label,fn){
    const before=structuredClone(state.project),next=structuredClone(state.project);
    fn(next);state.project=next;
    past.push({before,after:structuredClone(state.project),label});future.length=0;state.revision++;return true;
  }
  const actions=createPropertyActions({getContext:()=>state,commit,seek:time=>{state.time=time;seeks.push(time);},refresh:()=>refreshes++,toast:message=>errors.push(message),canEdit:()=>editable});
  const track=(id='emitter.rate')=>getPropertyTrack(state.project.animations[0],'fx',id);
  function undo(){const entry=past.pop();future.push(entry);state.project=entry.before;state.revision++;}
  function redo(){const entry=future.pop();past.push(entry);state.project=entry.after;state.revision++;}
  return {state,past,future,errors,seeks,actions,track,undo,redo,setEditable:value=>{editable=value;},get refreshes(){return refreshes;}};
}

test('editing a sampled value creates one undoable property key and preserves the node base value',()=>{
  const h=harness();h.state.time=1;
  assert.equal(h.actions.upsert('emitter.rate',36),true);
  assert.equal(h.past.length,1);assert.equal(h.track().length,1);assert.equal(h.track()[0].time,1);assert.equal(h.track()[0].value,36);
  assert.equal(h.state.project.bones[1].emitter.rate,12);assert.equal(h.refreshes,1);
  h.undo();assert.deepEqual(h.track(),[]);h.redo();assert.equal(h.track()[0].value,36);
});

test('insert samples the actual curve and deletion restores the unanimated base when the last key is removed',()=>{
  const h=harness();h.actions.upsert('emitter.rate',0);h.state.time=2;h.actions.upsert('emitter.rate',40);
  h.state.time=1;assert.equal(h.actions.insert('emitter.rate'),true);assert.equal(h.track().find(k=>k.time===1).value,20);
  for(const time of [0,1,2])assert.equal(h.actions.remove('emitter.rate',time),true);
  assert.deepEqual(h.track(),[]);assert.equal(sampleProperty(h.state.project,h.state.project.animations[0],'fx','emitter.rate',1),12);
  const count=h.past.length;assert.equal(h.actions.remove('emitter.rate',1),false);assert.equal(h.past.length,count,'missing keys do not create empty undo entries');
});

test('stale input gestures cannot write into another document, node, animation or revision',()=>{
  for(const mutate of [
    h=>{h.state.documentId='asset-b';},
    h=>{h.state.project=structuredClone(h.state.project);},
    h=>{h.state.selectedNodeId='root';},
    h=>{h.state.animationId='attack';},
    h=>{h.state.revision++;}
  ]){
    const h=harness(),gesture=h.actions.capture();mutate(h);
    assert.equal(h.actions.upsert('emitter.rate',30,gesture),false);assert.equal(h.past.length,0);assert.deepEqual(h.track(),[]);assert.match(h.errors.at(-1),/已改变/);
  }
});

test('writing captures the visible time instead of silently following a later playhead',()=>{
  const h=harness();h.state.time=.25;const gesture=h.actions.capture();h.state.time=1.75;
  assert.equal(h.actions.upsert('emitter.rate',32,gesture),true);assert.equal(h.track()[0].time,.25);
});

test('locked and referenced instance nodes are read-only while their playhead can be previewed',()=>{
  for(const change of [node=>{node.locked=true;},node=>{node.instanceOwner='instance-a';}]){
    const h=harness();change(h.state.project.bones[1]);const before=structuredClone(h.state.project);
    assert.equal(h.actions.insert('emitter.rate'),false);assert.equal(h.past.length,0);assert.deepEqual(h.state.project,before);
    assert.equal(h.actions.seekTo(1.25),true);assert.deepEqual(h.seeks,[1.25]);
  }
  const h=harness();h.setEditable(false);assert.equal(h.actions.upsert('emitter.rate',10),false);assert.equal(h.actions.seekTo(.5),true);
});

test('key time/value/easing edits are one transaction, reject collisions and preserve Bezier controls',()=>{
  const h=harness();h.actions.upsert('emitter.rate',10);h.state.time=2;h.actions.upsert('emitter.rate',50);const count=h.past.length;
  assert.equal(h.actions.editKey('emitter.rate',0,{time:.5,value:20,easing:'bezier',curve:[.2,.1,.8,.9]}),true);
  assert.equal(h.past.length,count+1);assert.deepEqual(h.track()[0],{time:.5,value:20,easing:'bezier',curve:[.2,.1,.8,.9]});
  h.state.time=.5;h.actions.upsert('emitter.rate',25);assert.deepEqual(h.track()[0].curve,[.2,.1,.8,.9],'editing a value retains interpolation');
  const before=structuredClone(h.track()),prior=h.past.length;
  assert.equal(h.actions.editKey('emitter.rate',.5,{time:2}),false);assert.equal(h.past.length,prior);assert.deepEqual(h.track(),before);assert.match(h.errors.at(-1),/已有关键帧/);
  assert.equal(h.actions.editKey('emitter.rate',.5,{easing:'step'}),true);assert.equal(h.track()[0].curve,undefined);
});

test('invalid values and times roll back without creating history or malformed tracks',()=>{
  for(const [id,value] of [['emitter.rate',NaN],['emitter.rate',-1],['emitter.rate',100000],['emitter.opacity',2],['unknown',1]]){
    const h=harness(),before=structuredClone(h.state.project);
    assert.equal(h.actions.upsert(id,value),false);assert.deepEqual(h.state.project,before);assert.equal(h.past.length,0);assert.ok(h.errors.length);
  }
  const h=harness();h.actions.upsert('emitter.rate',20);const before=structuredClone(h.track()),count=h.past.length;
  for(const patch of [{time:4},{time:NaN},{easing:'cubic'},{easing:'bezier',curve:[0,-1,1,1]}]){
    assert.equal(h.actions.editKey('emitter.rate',0,patch),false);assert.deepEqual(h.track(),before);assert.equal(h.past.length,count);
  }
});

test('ruler dragging only seeks, clamps outside bounds and does not author time ranges or keys',()=>{
  const h=harness(),gesture=h.actions.capture(),before=structuredClone(h.state.project),rect={left:100,width:200};
  for(const x of [50,100,150,260,400])assert.equal(h.actions.seekTo(propertyTimeAt(x,rect,3),gesture),true);
  assert.deepEqual(h.seeks,[0,0,.75,2.4,3]);assert.equal(h.past.length,0);assert.deepEqual(h.state.project,before);
  h.state.documentId='asset-b';assert.equal(h.actions.seekTo(1,gesture),false);assert.equal(h.seeks.at(-1),3);
});

test('previous/next key navigation respects authored boundaries without changing document data',()=>{
  const h=harness();for(const time of [0,.5,2]){h.state.time=time;h.actions.upsert('emitter.rate',10+time);}
  h.state.time=.5;const before=structuredClone(h.state.project),count=h.past.length;
  assert.equal(h.actions.neighbor('emitter.rate',-1).time,0);assert.equal(h.actions.neighbor('emitter.rate',1).time,2);
  h.state.time=0;assert.equal(h.actions.neighbor('emitter.rate',-1),null);h.state.time=3;assert.equal(h.actions.neighbor('emitter.rate',1),null);
  assert.equal(h.past.length,count);assert.deepEqual(h.state.project,before);
});

test('curve previews retain step discontinuities and the authored last key on looping animations',()=>{
  const h=harness();h.state.project.animations[0].loop=true;
  h.actions.upsert('emitter.opacity',.2);h.actions.editKey('emitter.opacity',0,{easing:'step'});h.state.time=3;h.actions.upsert('emitter.opacity',.9);
  const points=propertyCurvePoints(h.state.project,h.state.project.animations[0],'fx','emitter.opacity',12);
  assert.deepEqual(points.filter(point=>point.time===3),[{time:3,value:.2},{time:3,value:.9}]);
  assert.ok(points.filter(point=>point.time<3).every(point=>point.value===.2));
  assert.equal(propertyEditorValue(h.state.project,h.state.project.animations[0],'fx','emitter.opacity',3),.9);
  assert.equal(h.actions.insert('emitter.opacity'),true);assert.equal(h.track('emitter.opacity').at(-1).value,.9,'recording an existing duration key must not replace it with wrapped time zero');
});

test('curve preview matches wrapped interpolation between the last and first authored keys',()=>{
  const h=harness();h.state.project.animations[0].loop=true;
  h.state.time=1;h.actions.upsert('emitter.rate',10);h.state.time=2;h.actions.upsert('emitter.rate',50);
  const animation=h.state.project.animations[0],points=propertyCurvePoints(h.state.project,animation,'fx','emitter.rate',12);
  assert.equal(points.find(point=>point.time===.25).value,sampleProperty(h.state.project,animation,'fx','emitter.rate',.25));
  assert.equal(points.find(point=>point.time===2.75).value,sampleProperty(h.state.project,animation,'fx','emitter.rate',2.75));
  assert.notEqual(points[0].value,10,'loop boundary interpolation must not be shown as a static first-key hold');
});

test('disposing the tool prevents retained callbacks from seeking or committing',()=>{
  const h=harness(),gesture=h.actions.capture();h.actions.dispose();
  assert.equal(h.actions.upsert('emitter.rate',30,gesture),false);assert.equal(h.actions.seekTo(1,gesture),false);assert.equal(h.past.length,0);assert.deepEqual(h.seeks,[]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {newAsset,addNode,addImageNode} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene} from '../dist/scene-model.js';
import {exportRuntime,samplePose,sampleEffects,getBoneWorld,getLayerCorners} from '../dist/engine.js';
import {createClipPlaybackRuntime} from '../dist/clip-track.js';
import {setNodeHidden} from '../dist/scene-guards.js';
import {sampleSparsePose,blendSparsePoses} from '../dist/animation-blend.js';
import {resolveImageLayer} from '../dist/image-tracks.js';
import {nativeCheck,compare} from './helpers/godot-run.mjs';

function asset(name,duration){
  const p=newAsset('generic',name,120,100,'',{rootKind:'group'});
  Object.assign(p.animations[0],{loop:false,duration,events:[]});return p;
}
function linked(nested=false){
  let src=asset('Glow',1);const a=src.animations[0];
  addImageNode(src,'root',{src:createCanvas(8,4).toDataURL('image/png'),width:8,height:4,name:'picture'},10,20,8);
  src.textures.other={src:createCanvas(4,4).toDataURL('image/png'),width:4,height:4};
  const sparks=addNode(src,'emitter','root','Spark','spark',12,4);
  Object.assign(sparks.emitter,{rate:6,life:.45,burst:1});
  a.effects={spark:[{start:0,end:.6}]};a.tracks.root=[{time:0,x:0},{time:1,x:30}];
  a.imageTracks={[src.layers[0].id]:[{time:.25,texture:'other',width:6,height:4,x:9}]};
  a.events=[{time:0,name:'on'},{time:.25,name:'pulse'},{time:.75,name:'pulse'},{time:1,name:'end'}];
  if(nested){
    const inner=asset('Inner',1.2);instantiateScene(inner,addSceneResource(inner,src),{x:22,y:23,clipTrack:{start:.1,loop:true,duration:1.1}});
    src=inner;
  }
  const p=asset('Pair',3),key=addSceneResource(p,src);
  p.animations.push({id:'stop',name:'Stop',duration:2,loop:false,events:[],tracks:{}});
  p.animations[0].tracks.root=[{time:0,y:0},{time:3,y:30}];
  instantiateScene(p,key,{x:23,y:18,scale:.8,clipTrack:{start:0,loop:true,duration:2.8,fadeIn:.1}});
  instantiateScene(p,key,{x:65,y:37,scale:1.1,clipTrack:{start:.1,offset:.05,speed:1.5,loop:true,duration:2.8,mode:'independent'}});
  return p;
}
test('independent transform fields keep their own time and easing in Godot and after a local stretch',async t=>{
  const {editTiming,mapTime}=await import('../dist/timing.js');
  const p=asset('Fields',2),a=p.animations[0];
  a.tracks.root=[{time:0,x:1,y:4,channels:['x','y'],fieldEasing:{y:{easing:'bezier',curve:[.2,.6,.7,.8]}}},
    {time:.45,x:40,channels:['x'],easing:'step'},{time:1,opacity:.4,channels:['opacity']},{time:2,x:50,y:100,channels:['x','y']}];
  const result=editTiming(p,a.id,{type:'stretch',start:.25,end:1.25,duration:.5});
  const samples=[0,.1,.25,.4,.6,1,1.25,1.7,2],times=samples.map(t=>mapTime(t,.25,1.25,.5));
  const values=samples.map((t,i)=>{const before=samplePose(p,a,t).root;compare(samplePose(result,a.id,times[i]).root,before);return [before.x,before.y,before.opacity];});
  await nativeCheck(t,{'movie.json':exportRuntime(result)},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://movie.json") == OK)
 assert(p.play_animation("idle") == OK)
 var report = []
 for time in ${JSON.stringify(times)}:
  var n = p._sample_node(p._tracks.root, time, 1.5, false)
  report.append([n.offset.x,n.offset.y,n.opacity])
 print('RESULT ',JSON.stringify(report))
 quit()`,actual=>compare(actual,values));
});
test('hiding a linked branch mutes only its child clocks, layers, particles and events in the editor and Godot',async t=>{
  const p=linked(true),a=p.animations[0],before=structuredClone(p);
  const [off,on]=p.bones.filter(n=>n.sceneInstance&&!n.instanceOwner).map(n=>n.id);
  const layer=p.layers.find(l=>l.instanceOwner===off),live=p.layers.find(l=>l.instanceOwner===on);
  setNodeHidden(p,off,true);
  const clock=createClipPlaybackRuntime(),events=clock.step(p,a,0,.46,.46);
  assert.ok(events.length&&events.every(e=>e.path[0].instanceId===on));
  const pose=samplePose(p,a,.46,{clipRuntime:clock}),fx=sampleEffects(p,a,.46,{clipRuntime:clock});
  assert.equal(getBoneWorld(p,pose,layer.bone),null);
  assert.deepEqual(getLayerCorners(p,pose,layer),[]);
  assert.equal(getLayerCorners(p,pose,live).length,4);
  assert.ok(fx.particles.length&&fx.particles.every(v=>p.bones.find(n=>n.id===v.node).instanceOwner===on));
  const out=exportRuntime(p);
  assert.deepEqual(out.animations[0].childTracks.map(c=>c.id),[on]);
  assert.equal(out.layers.find(l=>l.id===layer.id).visible,false);
  assert.ok(out.bones.find(n=>n.id===layer.bone).hidden);
  setNodeHidden(p,off,false);assert.deepEqual(p,before);
  assert.equal(exportRuntime(p).animations[0].childTracks.length,2);
  await nativeCheck(t,{'movie.json':out},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 var events = []
 p.child_event.connect(func(n,_a,_t,path): events.append([n,path[0].instanceId]))
 assert(p.load_asset("res://movie.json") == OK)
 assert(p.play_animation("idle") == OK)
 p._advance(.46,.46)
 var shown = []
 for id in p._layer_nodes:
  if p._layer_nodes[id].visible: shown.append(id)
 print("RESULT ",JSON.stringify([shown,events,p.get_effect_frame().particles.map(func(v): return v.node)]))
 p.free()
 quit()
`,results=>assert.deepEqual(results,[[live.id],events.map(e=>[e.name,on]),fx.particles.map(v=>v.node)]));
});

for(const nested of [false,true])test(`Godot matches two linked instances, wall time, atlas and event ownership at depth ${nested?2:1}`,async t=>{
  const p=linked(nested),a=p.animations[0],clock=createClipPlaybackRuntime(),before=structuredClone(p),out=exportRuntime(p);
  assert.deepEqual(p,before);assert.equal(out.animations[0].clipTracks,undefined);
  const steps=[[.2,.2],[.3,.15],[.55,.4],[.25,.2],[.35,.25]],events=[];let time=0;
  const frames=steps.map(([delta,wall])=>{
    const list=clock.step(p,a,time,time+delta,wall);
    for(const e of list)events.push([e.name,e.animationId,e.time,e.path.map(x=>[x.instanceId,x.segmentId,x.cycle])]);
    time+=delta;const pose=samplePose(p,a,time,{clipRuntime:clock}),fx=sampleEffects(p,a,time,{clipRuntime:clock});
    return {layers:p.layers.map(l=>[resolveImageLayer(p,l,pose).texture,getLayerCorners(p,pose,l).map(v=>[v.x,v.y])]),particles:fx.particles.map(v=>[v.node,v.x,v.y,v.age])};
  });
  const bad=structuredClone(out);bad.animations[0].childTracks[0].segments[0].clip='absent';
  await nativeCheck(t,{'movie.json':out,'bad.json':bad,'steps.json':steps},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 var events = []
 p.child_event.connect(func(n,a,t,path): events.append([n,a,t,path.map(func(s): return [s.instanceId,s.segmentId,s.cycle])]))
 assert(p.load_asset("res://movie.json") == OK)
 assert(p.play_animation("idle") == OK)
 var frames = []
 for pair in JSON.parse_string(FileAccess.get_file_as_string("res://steps.json")):
  p._advance(pair[0],pair[1])
  var layers = []
  for id in p.get_layer_corners():
   var points = []
   for v in p.get_layer_corners()[id]: points.append([v.x,v.y])
   layers.append([p.get_layer_texture_ids()[id],points])
  var fx = p.get_effect_frame().particles.map(func(v): return [v.node,v.x,v.y,v.age])
  frames.append({"layers":layers,"particles":fx})
 assert(p.load_asset("res://bad.json") != OK and p.get_clip_states().size() >= 2)
 var count = events.size()
 p.seek_time(0.34)
 assert(events.size() == count and p.get_effect_frame().particles.size() > 0)
 p.play_animation("stop",0,true)
 assert(p.get_effect_frame().particles.size() > 0)
 p._advance(0.9)
 assert(p.get_effect_frame().particles.is_empty() and events.size() == count)
 print("RESULT ",JSON.stringify({"events":events,"frames":frames},"",false,true))
 p.free()
 quit()
`,actual=>compare(actual,{events,frames}));
});

test('Godot freezes a sparse pose on interruption and a child callback invalidates pending events',async t=>{
  const p=asset('Blend',2),a=p.animations[0];a.tracks.root=[{time:0,x:20,y:10,rotation:170}];
  p.animations.push({id:'next',name:'Next',duration:1,tracks:{root:[{time:0,x:60,rotation:-170}]},loop:false,events:[]});
  const pose=blendSparsePoses(p,sampleSparsePose(p,'idle',.1),sampleSparsePose(p,'next',.25),.25).pose;
  const expected=getBoneWorld(p,pose,'root');
  await nativeCheck(t,{'blend.json':exportRuntime(p),'pair.json':exportRuntime(linked())},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://blend.json") == OK)
 p.play_animation("idle")
 p._advance(0.1)
 p.play_animation("next",1.0)
 p._advance(0.25)
 var v = p.get_anchor("root")
 assert(p.load_asset("res://pair.json") == OK)
 var events = []
 p.child_event.connect(func(n,_a,_t,_path):
  if n == "pulse":
   events.append(n)
   p.play_animation("stop"))
 p.play_animation("idle")
 p._advance(2.1)
 print("RESULT ",JSON.stringify([v.x,v.y,events,p.get_current_time()]))
 p.free()
 quit()
`,actual=>compare(actual,[expected.x,expected.y,['pulse'],0]));
});

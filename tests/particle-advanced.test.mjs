import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createCanvas} from '@napi-rs/canvas';
import {applyEdit,exportRuntime,renderCharacter,sampleEffects,validateProject} from '../dist/engine.js';
import {branchEditError,duplicateBranches} from '../dist/asset-model.js';
import {extractBranchPreset} from '../dist/project-model.js';
import {createEffectPlayback} from '../dist/fx.js';
import {nativeCheck,compare} from './helpers/godot-run.mjs';
import {presetFixture} from './helpers/preset-fixture.mjs';

const player=await readFile(new URL('../runtime/godot/motion_player.gd',import.meta.url));
const transparent='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
const node=(id,kind,parent)=>({id,kind,parent,x:0,y:0,tipX:0,tipY:0});
const life=()=>({mainX:{random:[.2,1],curve:[0,1]},mainY:{curve:[0,-1]},progress:{curve:[0,1]},
  color:{curve:[0,1]},intensity:{curve:[1,3]}});
function fixture(config={}){
  return presetFixture({format:'atelier-motion',version:2,renderMode:'layers',canvas:{width:64,height:64},
    textures:{blank:{src:transparent,width:1,height:1}},appearances:{normal:{texture:'blank'}},appearance:'normal',
    bones:[node('root','group',null),{...node('fx','emitter','root'),emitter:{rate:0,burst:2,life:1,seed:74,
      speed:10,speedRandom:0,direction:0,spread:0,gravityX:0,gravityY:0,radius:0,size:10,endSize:10,
      opacity:1,color:'#201060',endColor:'#201060',blend:'normal',...config}}],
    layers:[{id:'carrier',bone:'root',visible:false,z:-10,texture:'blank',x:0,y:0,width:64,height:64,rect:{x:0,y:0,width:1,height:1}}],
    animations:[{id:'move',duration:3,loop:false,tracks:{},effects:{fx:[{start:0,end:0}]}},
      {id:'idle',duration:3,loop:false,tracks:{}}]},'effect');
}

test('particle controls use lifetime, seed and a stable independent channel per particle and survive interruption',()=>{
  const project=fixture({particleLife:life()});
  assert.deepEqual(validateProject(project),[]);
  const clock=createEffectPlayback(),options={effectPlayback:clock,effectSeed:42};
  const before=sampleEffects(project,'move',.5,options).particles;
  assert.notEqual(before[0].controls.mainX,before[1].controls.mainX);
  assert.equal(before[0].controls.mainY,-.5);
  assert.equal(before[0].controls.intensity,2);
  assert.equal(before[0].controls.progress,.5);
  assert.ok(before[0].color[0]>.5 && before[0].color[0]<.6);
  const reloaded=JSON.parse(JSON.stringify(exportRuntime(project)));
  assert.deepEqual(sampleEffects(reloaded,'move',.5,{effectSeed:42}).particles,before);
  const differentlySeeded=sampleEffects(project,'move',.5,{effectSeed:43}).particles;
  assert.notEqual(differentlySeeded[0].controls.mainX,before[0].controls.mainX);
  assert.equal(differentlySeeded[0].x,before[0].x);
  clock.interrupt();clock.advance(.25);
  const tails=sampleEffects(project,'idle',.25,options).particles;
  assert.deepEqual(tails.sort((a,b)=>a.id.localeCompare(b.id)).map(p=>p.controls),sampleEffects(project,'move',.75,{effectSeed:42}).particles.map(p=>p.controls));
  project.bones[1].emitter.particleLife.mainY.curve=[0,5];
  assert.match(validateProject(project).join(' '),/逐粒子生命周期/);
});

test('Godot samples exported life controls with the same values as the WebUI',async t=>{
  const project=fixture({particleLife:life()}),motion=exportRuntime(project),bad=structuredClone(motion);
  bad.bones[1].emitter.particleLife.mainX.random=[.8,.2];
  const expected=[.8,.25,.5].map(time=>sampleEffects(project,'move',time,{effectSeed:42}).particles.map(({controls,color,x,y})=>({controls,color,x,y})));
  await nativeCheck(t,{'motion_player.gd':player,'motion.json':motion,'bad.json':bad},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 assert(p.load_asset("res://bad.json") != OK)
 assert(p.play_animation("move") == OK)
 var report: Array = []
 for time in [0.8, 0.25, 0.5]:
  p.sample_effect_time(time, INF, 42)
  report.append(p.get_effect_frame().particles)
 print("RESULT ", JSON.stringify(report))
 p.free()
 quit()
`,result=>compare(result,expected));
});
test('local, asset and world particles have separate transform ownership during rotation and movement',()=>{
  const matrixAt=time=>{
    const a=Math.PI*time/2,c=Math.cos(a),s=Math.sin(a);
    return [c,s,-s,c,time*20,time*-10];
  };
  const place=(p,time)=>{
    const [a,b,c,d,x,y]=matrixAt(time);
    return [a*p.x+c*p.y+x,b*p.x+d*p.y+y,a*p.a+c*p.b,b*p.a+d*p.b];
  };
  const project=fixture({space:'world'});
  project.animations[0].tracks.fx=[{time:0,x:0,y:0,rotation:0},{time:1,x:30,y:0,rotation:180}];
  const sample=(space,time)=>{
    project.bones[1].emitter.space=space;
    return sampleEffects(project,'move',time,{effectWorldTransformAt:matrixAt}).particles[0];
  };
  compare(place(sample('world',.5),.5),[5,0,1,0]);
  const asset=sample('asset',.5),local=sample('local',.5);
  compare([asset.x,asset.y],[5,0]);
  compare([local.x,local.y,local.a,local.b],[15,-5,0,-1]);
  const clock=createEffectPlayback(),options={effectWorldTransformAt:matrixAt,effectPlayback:clock};
  project.bones[1].emitter.space='world';
  sampleEffects(project,'move',.5,options);
  clock.interrupt();clock.advance(.25);
  compare(place(sampleEffects(project,'idle',.75,options).particles[0],.75),[7.5,0,1,0]);
});

test('Godot world particles retain their birth position and basis after host movement, rotation and stop',async t=>{
  const project=fixture({space:'world'}),motion=exportRuntime(project);
  await nativeCheck(t,{'motion_player.gd':player,'motion.json':motion},`
func _initialize():
 run.call_deferred()

func measure(p: Node2D) -> Array:
 var particle: Dictionary = p.get_effect_frame().particles[0]
 var location: Vector2 = p.to_global(Vector2(particle.x,particle.y))
 var axis: Vector2 = p.global_transform.basis_xform(Vector2(particle.a,particle.b))
 return [location.x,location.y,axis.x,axis.y]

func run():
 var host := Node2D.new()
 root.add_child(host)
 var p = Player.new()
 host.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 host.position = Vector2(3,4)
 assert(p.play_animation("move", 0, false, false) == OK)
 var report = [measure(p)]
 host.position = Vector2(33,44)
 host.rotation = PI * 0.5
 p._advance(0.5)
 report.append(measure(p))
 p.pause()
 host.position += Vector2(6,9)
 p._process(0.1)
 report.append(measure(p))
 assert(p.play_animation("idle", 0, true, false) == OK)
 p._advance(0.2)
 report.append(measure(p))
 print("RESULT ", JSON.stringify(report))
 host.free()
 quit()
`,result=>compare(result,[[3,4,1,0],[8,4,1,0],[8,4,1,0],[10,4,1,0]]));
});
const shard=()=>({vertices:[
  {x:-10,y:-5,u:0,v:0,u2:.9,v2:0},{x:10,y:-5,u:.1,v:0,u2:1,v2:0},{x:10,y:5,u:.1,v:1,u2:1,v2:1}
],triangles:[0,1,2]});

test('mesh particles use velocity orientation and can shade from UV2 independently of life controls',()=>{
  let project=fixture({direction:90,particleLife:{intensity:{curve:[1,2]}}});
  project=applyEdit(project,{type:'set_emitter',boneId:'fx',animationId:'move',values:{mesh:shard()}});
  project.fxMaterials={dual:{mainTexture:'blank',mainUV:'uv2',mainWrap:'clamp'}};
  project.bones[1].fxMaterial={id:'dual'};
  assert.deepEqual(validateProject(project),[]);
  const frame=sampleEffects(project,'move',.5),particle=frame.particles[0];
  compare([particle.a,particle.b,particle.controls.intensity],[0,1,1.5]);
  compare(particle.mesh.vertices.map(({x,y})=>[x,y]),[[-.5,-.25],[.5,-.25],[.5,.25]]);
  compare([frame.bounds.x,frame.bounds.y,frame.bounds.width,frame.bounds.height],[-2.5,0,5,10]);

  const atlas=createCanvas(2,1),tex=atlas.getContext('2d');
  tex.fillStyle='red';tex.fillRect(0,0,1,1);tex.fillStyle='lime';tex.fillRect(1,0,1,1);
  const read=uv=>{
    project.fxMaterials.dual.mainUV=uv;
    const ctx=createCanvas(40,40).getContext('2d');
    ctx.imageSmoothingEnabled=false;ctx.translate(20,20);
    renderCharacter(ctx,project,{},null,{animationId:'move',time:.5,textureImages:{blank:atlas}});
    return [...ctx.getImageData(20,26,1,1).data];
  };
  const second=read('uv2'),first=read('base');
  assert.ok(second[1]>0&&second[0]===0,second);
  assert.ok(first[0]>0&&first[1]===0,first);
  assert.deepEqual(sampleEffects(project,'move',1).particles,[]);
  assert.equal(sampleEffects(project,'move',.5).particles.length,2);
});

test('Godot accepts exported mesh particles with separate sampled controls, UVs and limits',async t=>{
  const project=fixture({mesh:shard(),direction:90,particleLife:life()});
  project.fxMaterials={dual:{mainUV:'uv2'}};
  project.bones[1].fxMaterial={id:'dual'};
  const motion=exportRuntime(project),bad=structuredClone(motion);
  bad.bones[1].emitter.mesh.triangles=[0,1,3];
  const {mesh,a,b,controls}=sampleEffects(project,'move',.5).particles[0];
  await nativeCheck(t,{'motion_player.gd':player,'motion.json':motion,'bad.json':bad},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 assert(p.load_asset("res://bad.json") != OK)
 assert(p.play_animation("move") == OK)
 p.seek_time(0.5)
 var first = p.get_effect_frame().particles[0]
 var shader: ShaderMaterial = p._effect_nodes.fx.material
 var report = {"mesh":first.mesh, "a":first.a, "b":first.b, "controls":first.controls,
  "use_mesh":shader.get_shader_parameter("has_particle_mesh"),"use_controls":shader.get_shader_parameter("has_particle_controls"),
  "uv2":shader.get_shader_parameter("main_uv_options").z}
 p.seek_time(1.0)
 report.expired = p.get_effect_frame().particles.is_empty()
 p.seek_time(0.5)
 report.replay = p.get_effect_frame().particles.size()
 print("RESULT ", JSON.stringify(report))
 p.free()
 quit()
`,result=>compare(result,{mesh:{vertices:mesh.vertices,triangles:mesh.triangles},a,b,controls,use_mesh:true,use_controls:true,uv2:2,expired:true,replay:2}));
});
function childFixture(){
  const p=fixture({subEmitter:{target:'child',count:3}});
  p.bones.push({...node('child','emitter','root'),emitter:{speed:6,speedRandom:.3,life:.2,spread:70,
    gravityY:0,radius:0,opacity:1,shape:'spark',size:4,endSize:4}});
  return p;
}

test('a child burst is reconstructed once from each natural death and obeys cutoff, clear, retiming and cycle validation',()=>{
  const p=childFixture(),clock=createEffectPlayback();
  assert.deepEqual(validateProject(p),[]);
  assert.equal(sampleEffects(p,'move',1-1e-6).particles.length,2);
  const atDeath=sampleEffects(p,'move',1).particles;
  assert.equal(atDeath.length,6);
  assert.ok(atDeath.every(v=>v.node==='child'&&v.age===0&&v.x===10&&v.y===0));
  assert.equal(new Set(atDeath.map(v=>v.id)).size,6);
  assert.deepEqual(sampleEffects(p,'move',1).particles,atDeath);
  assert.deepEqual(sampleEffects(p,'move',1.2).particles,[]);
  assert.deepEqual(sampleEffects(p,'move',1.1,{effectEmissionEnd:.01}).particles,sampleEffects(p,'move',1.1).particles);
  p.animations[0].effects.fx[0].cutoff=1;
  assert.deepEqual(sampleEffects(p,'move',1).particles,[]);
  delete p.animations[0].effects.fx[0].cutoff;
  sampleEffects(p,'move',.9,{effectPlayback:clock});clock.interrupt();clock.advance(.15);
  const tails=sampleEffects(p,'idle',.15,{effectPlayback:clock}).particles;
  assert.equal(tails.length,6);assert.ok(tails.every(v=>v.node==='child'&&v.age>.0499&&v.age<.0501));
  clock.clear();assert.equal(sampleEffects(p,'idle',.15,{effectPlayback:clock}).particles.length,0);
  p.bones[2].emitter.subEmitter={target:'fx',count:1};
  assert.match(validateProject(p).join(' '),/循环/);
});

test('Godot reproduces the same child positions on seek and survives interruption without a second burst',async t=>{
  const project=childFixture(),motion=exportRuntime(project),bad=structuredClone(motion);
  bad.bones[2].emitter.subEmitter={target:'fx',count:1};
  const simple=v=>v.map(({id,node,x,y,age,a,b})=>({id,node,x,y,age,a,b}));
  const expected=[.9,1,1.1,1.2,1.1].map(time=>simple(sampleEffects(project,'move',time).particles));
  await nativeCheck(t,{'motion_player.gd':player,'motion.json':motion,'bad.json':bad},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 assert(p.load_asset("res://bad.json") != OK)
 assert(p.play_animation("move", 0, false, false) == OK)
 var report: Dictionary = {"frames":[]}
 for time in [0.9,1.0,1.1,1.2,1.1]:
  p.seek_time(time)
  report.frames.append(p.get_effect_frame().particles)
 p.seek_time(0.9)
 assert(p.play_animation("idle", 0, true, false) == OK)
 p._advance(0.15)
 report.after_interrupt = p.get_effect_frame().particles.size()
 p.reset_effect_sample()
 p.seek_time(0.15)
 report.after_clear = p.get_effect_frame().particles.size()
 print("RESULT ", JSON.stringify(report))
 p.free()
 quit()
`,result=>compare(result,{frames:expected,after_interrupt:6,after_clear:0}));
});
test('branch operations keep internal sub-emitter links and flag a missing external dependency before mutation',()=>{
  const p=childFixture();
  assert.match(branchEditError(p,['child'],'delete'),/子发射器/);
  assert.throws(()=>extractBranchPreset(p,['fx'],{name:'单独父发射器'}),/子发射器/);
  const combined=extractBranchPreset(p,['fx','child'],{name:'父子发射器'});
  assert.equal(combined.bones.find(n=>n.id==='fx').emitter.subEmitter.target,'child');
  const [parent,child]=duplicateBranches(p,['fx','child']);
  assert.equal(p.bones.find(n=>n.id===parent).emitter.subEmitter.target,child);
  assert.equal(p.bones.find(n=>n.id==='fx').emitter.subEmitter.target,'child');
});
test('each particle owns a ribbon through stopping, expiry, a spaces change and replay',()=>{
  const p=fixture({direction:90,spread:120,particleTrail:{life:.3,width:5,samples:8}});
  assert.deepEqual(validateProject(p),[]);
  p.animations[0].tracks.fx=[{time:0,x:0,y:0,rotation:0},{time:1,x:20,y:4,rotation:60}];
  const collect=(time,options)=>sampleEffects(p,'move',time,options);
  const paused=collect(.8,{effectEmissionEnd:.001}),before=collect(.8);
  assert.deepEqual(paused,before);
  assert.equal(before.ribbons.length,2);
  const ends=before.ribbons.map(v=>v.points.at(-1));
  for(let i=0;i<2;i++){
    compare([ends[i].x,ends[i].y],[before.particles[i].x,before.particles[i].y]);
    assert.equal(before.ribbons[i].id,before.particles[i].id+'/trail');
  }
  assert.notDeepEqual(ends[0],ends[1]);
  assert.equal(collect(1.15).particles.length,0);
  assert.equal(collect(1.15).ribbons.length,2);
  assert.ok(collect(1.15).ribbons.every(r=>r.points.at(-1).width<before.ribbons[0].points.at(-1).width));
  assert.equal(collect(1.3).ribbons.length,0);
  p.bones[1].emitter.space='local';
  const local=collect(.8);
  assert.equal(local.ribbons.length,2);assert.notDeepEqual(local.ribbons.map(v=>v.points),before.ribbons.map(v=>v.points));
  const clock=createEffectPlayback();
  collect(.95,{effectPlayback:clock});clock.interrupt();clock.advance(.2);
  const retained=sampleEffects(p,'idle',.2,{effectPlayback:clock});
  assert.equal(retained.particles.length,0);assert.equal(retained.ribbons.length,2);
  clock.clear();assert.equal(sampleEffects(p,'idle',.2,{effectPlayback:clock}).ribbons.length,0);
  assert.deepEqual(collect(.8),local);
});

test('Godot and canvas reconstruct the same local trail samples, expiry and independent id',async t=>{
  const p=fixture({direction:90,spread:120,space:'local',particleTrail:{life:.3,width:5,samples:8}});
  p.animations[0].tracks.fx=[{time:0,x:0,y:0,rotation:0},{time:1,x:20,y:4,rotation:60}];
  const motion=exportRuntime(p),bad=structuredClone(motion);
  bad.bones[1].emitter.particleTrail.samples=80;
  const expected=[.8,1.15,1.3,.8].map(time=>{
    const frame=sampleEffects(p,'move',time);
    return {particles:frame.particles.length,ribbons:frame.ribbons.map(({id,points,quads})=>({id,points,quads}))};
  });
  await nativeCheck(t,{'motion_player.gd':player,'motion.json':motion,'bad.json':bad},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 assert(p.load_asset("res://bad.json") != OK)
 assert(p.play_animation("move", 0, false, false) == OK)
 var report: Dictionary = {"frames":[]}
 for time in [0.8,1.15,1.3,0.8]:
  p.seek_time(time)
  var frame: Dictionary = p.get_effect_frame()
  report.frames.append({"particles":frame.particles.size(),"ribbons":frame.ribbons})
 p.seek_time(0.95)
 assert(p.play_animation("idle", 0, true, false) == OK)
 p._advance(0.2)
 report.after_interrupt = p.get_effect_frame().ribbons.size()
 report.canvas = is_instance_valid(p._effect_nodes.fx.particle_trail_canvas)
 p.reset_effect_sample()
 p.seek_time(0.15)
 report.after_clear = p.get_effect_frame().ribbons.size()
 print("RESULT ", JSON.stringify(report))
 p.free()
 quit()
`,result=>compare(result,{frames:expected,after_interrupt:2,after_clear:0,canvas:true}));
});

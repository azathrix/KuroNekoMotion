import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {newAsset} from '../dist/asset-model.js';
import {exportRuntime,getBoneWorld,getLayerVertices,renderCharacter,sampleEffects,samplePose,validateProject} from '../dist/engine.js';
import {slashDemo} from '../dist/fx-presets.js';
import {fxStageBody,fxStageScenario} from '../dist/fx-stage.js';
import {addSceneResource,instantiateScene} from '../dist/scene-model.js';
import {nativeCheck} from './helpers/godot-run.mjs';

const read=file=>JSON.parse(readFileSync(new URL('../dist/assets/fx81/'+file+'.json',import.meta.url)));
const textureImagesFor=async scene=>Object.fromEntries(await Promise.all(Object.entries(scene.textures)
  .map(async([id,t])=>[id,await loadImage(t.src)])));

test('built-in crescent retains the original beats and the burst follows both swings',async t=>{
  const oldDocument=globalThis.document;
  globalThis.document={createElement:()=>createCanvas(1,1)};
  t.after(()=>{globalThis.document=oldDocument;});
  const scene=slashDemo(),textureImages=await textureImagesFor(scene);
  assert.equal(scene.id,'atelier_slash_v8');
  assert.deepEqual(validateProject(scene),[]);
  const halo=scene.bones.find(b=>b.name==='刀光 · 琥珀光晕');
  const flash=scene.bones.find(b=>b.name==='亮点 · 短促爆发');
  assert.equal(scene.selectedBone,halo.id);
  const ctx=createCanvas(800,800).getContext('2d');
  for(const [clip,duration,peaks] of [[scene.animations[0],1.8,[.49]],[scene.animations[1],2.6,[.47,1.25]]]){
    assert.equal(clip.duration,duration);
    assert.deepEqual(clip.events,peaks.map(time=>({time,name:'slash_peak'})));
    for(const window of clip.effects[flash.id]){
      const time=window.start,pose=samplePose(scene,clip,time),tip=getBoneWorld(scene,pose,'blade_tip');
      const sparks=sampleEffects(scene,clip,time).particles.filter(p=>p.node===flash.id);
      assert.ok(sparks.length>0);
      assert.ok(sparks.every(p=>Math.hypot(p.x-tip.x,p.y-tip.y)<9),'burst stays at the moving blade');
      ctx.clearRect(0,0,800,800);
      const result=renderCharacter(ctx,scene,pose,null,{animationId:clip.id,time,textureImages,fxSolo:new Set([halo.id])});
      assert.deepEqual(result.missingTextures,[]);
      assert.ok(ctx.getImageData(0,0,800,800).data.filter((v,i)=>i%4===3&&v>16).length>1_500);
    }
    const settled=sampleEffects(scene,clip,duration-.01);
    assert.deepEqual(settled.particles,[]);
    assert.deepEqual(settled.ribbons,[]);
  }
  const host=newAsset('effect','宿主',800,800,null,{rootKind:'group'});
  const resource=addSceneResource(host,scene,{id:'strike'});
  instantiateScene(host,resource,{clipId:host.animations[0].id,sourceClip:'slash',useClipTrack:true});
  const runtime=exportRuntime(host);
  const ribbons=runtime.bones.filter(b=>b.trail);
  assert.equal(ribbons.length,2);
  assert.ok(ribbons.every(b=>runtime.textures[b.trail.texture]?.src.startsWith('data:image/png')));
});

for(const action of ['sweep','heavy'])for(const variant of ['gold','azure']){
  const id=action+'-'+variant,scene=read(id),clip=scene.animations[0],time=clip.events[0].time;
  test(id+' retains its arc without particles, restores after backwards seek and ends cleanly',async()=>{
    assert.deepEqual(JSON.parse(JSON.stringify(exportRuntime(scene))),read(id+'.motion'));
    const textureImages=await textureImagesFor(scene);
    const ctx=createCanvas(1280,720).getContext('2d');
    function image(t,solo){
      ctx.clearRect(0,0,1280,720);
      const result=renderCharacter(ctx,scene,samplePose(scene,clip,t),null,{animationId:clip.id,time:t,textureImages,
        fxSolo:solo?new Set([solo]):null});
      assert.equal(result.missingTextures.length,0);
      return ctx.getImageData(0,0,1280,720).data;
    }
    const still=image(time,scene.layers[0].bone);
    assert.ok(still.filter((v,i)=>i%4===3&&v>16).length>3500);
    const full=image(time);
    assert.notDeepEqual(still,full);
    const pin=sampleEffects(scene,clip,time).particles.find(p=>p.node==='pin');
    assert.ok(Math.hypot(pin.x-640,pin.y-360)<1e-6);
    const pinPixels=image(time,'pin').filter((v,i)=>i%4===3&&v>100).length;
    assert.ok(pinPixels>30&&pinPixels<600,'contact flash has a compact bright core');
    const after=sampleEffects(scene,clip,time+8/60).particles;
    assert.ok(after.some(p=>p.node==='chip'&&Math.hypot(p.x-pin.x,p.y-pin.y)>30));
    assert.ok(after.some(p=>p.node==='fleck'));
    assert.ok(!image(clip.duration).some(Boolean));
    assert.deepEqual(image(time),full);
  });
  test(id+' matches Godot arc coordinates, event timing and births across a seek',async t=>{
    const times=[-1,0,2,8,18].map(f=>time+f/60);
    if(action==='sweep')times.push(.17); // Start of the second cue, after a backwards seek.
    await nativeCheck(t,{'asset.motion.json':read(id+'.motion')},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://asset.motion.json") == OK)
 assert(p.select_animation_silent("${action}") == OK)
 var result = []
 for t in ${JSON.stringify(times)}:
  p.seek_time(t)
  var vertices = []
  for point in p.get_layer_vertices()["${scene.layers[0].id}"]:
   vertices.append([point.x,point.y])
  result.append([p.get_effect_contact_time("${action}"),p.get_effect_frame().particles.size(),vertices])
 print("RESULT ",JSON.stringify(result))
 p.free()
 quit()
`,rows=>{
      assert.equal(rows.length,times.length);
      let err=0;
      const frames=[];
      for(const [index,t] of times.entries()){
        const [event,count,points]=rows[index],js=getLayerVertices(scene,samplePose(scene,action,t),scene.layers[0]);
        assert.ok(Math.abs(event-time)<1e-6);
        assert.equal(count,sampleEffects(scene,action,t).particles.length);
        assert.equal(points.length,js.length);
        const distances=js.map(({x,y},i)=>Math.hypot(points[i][0]-x,points[i][1]-y));
        err=Math.max(err,...distances);
        if(process.env.FX_STAGE_REPORT)frames.push({time:t,event,count,delta:Math.max(...distances),
          editor:js.map(({x,y})=>[x,y]),godot:points});
      }
      assert.ok(err<.002,'largest vertex delta '+err);
      t.diagnostic(id+' max pixel distance '+err);
      for(const frame of frames)t.diagnostic('CONTOUR '+JSON.stringify({id,...frame}));
    });
  });
}

// Exercise the actual shipped scene and four exported files without a display.
test('standalone Godot sample replays both palettes and retires overlapping strikes',async t=>{
  const files={};
  for(const name of ['demo.tscn','demo.gd','project.godot'])
    files[name]=readFileSync(new URL('../scripts/fx81-demo/'+name,import.meta.url));
  files['fx_stage.gd']=readFileSync(new URL('../dist/runtime/godot/fx_stage.gd',import.meta.url));
  for(const name of ['sweep-gold','sweep-azure','heavy-gold','heavy-azure'])
    files[name+'.motion.json']=read(name+'.motion');
  await nativeCheck(t,files,`
var events = []
var failures = []
func _initialize():
 call_deferred("probe")
func probe():
 var demo = load("res://demo.tscn").instantiate()
 root.add_child(demo)
 var stage = demo.stage
 stage.visual_contact.connect(func(_id, label, time, world): events.append([label,time,world.origin.x,world.origin.y]))
 stage.asset_failed.connect(func(path, why): failures.append([path,why]))
 var report = []
 for palette in ["gold","azure"]:
  demo.palette = palette
  for i in [0,1,2,3,4,5,6,7,8,4,4,4]:
   events.clear()
   demo.current = i
   demo.replay()
   var peak = 0
   var usec = 0
   for frame in 150:
    var before = Time.get_ticks_usec()
    stage.advance(1.0 / 60.0)
    usec += Time.get_ticks_usec() - before
    for instance in stage.get_instances().values():
     peak = maxi(peak,instance.effects.particles.size())
   report.append([palette,demo.CASES[i],events.duplicate(true),stage.peak_instances,stage.get_instances().size(),
    stage.get_child_count(),peak,usec])
 print("RESULT ",JSON.stringify([failures,report]))
 demo.free()
 quit()
`,([failures,rows])=>{
    assert.deepEqual(failures,[]);
    assert.equal(rows.length,24);
    const count={combo1:1,combo2:2,combo3:3,combo5:5,combo8:8,interrupt:3,counter:2,clash:1,heavy:0};
    for(const [palette,kind,events,peak,end,children,particles] of rows){
      assert.equal(events.length,count[kind],kind);
      assert.equal(end,0);
      assert.ok(peak>0&&particles>0,kind+' '+palette);
      assert.ok(children<=16);
      if(kind==='combo8')assert.equal(peak,4);
      if(kind==='interrupt')assert.equal(peak,3);
      if(kind==='heavy')continue; // Manual start has no synthetic hit callbacks.
      const expected=fxStageScenario(kind).filter(c=>c.time<(c.clear??Infinity));
      for(const [i,[label,time,x,y]] of events.entries()){
        const cue=expected[i];
        assert.equal(label,cue.kind);
        assert.ok(Math.abs(time-cue.time)<1e-6);
        assert.deepEqual([x,y],[1030+cue.x,650+cue.y]);
      }
    }
    for(const palette of ['gold','azure']){
      const repeats=rows.filter(row=>row[0]===palette&&row[1]==='combo8').slice(-3);
      assert.deepEqual(repeats[0].slice(0,7),repeats[2].slice(0,7));
    }
    if(process.env.FX_STAGE_REPORT)t.diagnostic('FX81 '+JSON.stringify(rows));
  });
});

test('stage comparison uses matched whole samples and isolates only the arc bodies',()=>{
  for(const kind of ['sweep','heavy']){
    const gold=read(kind+'-gold'),blue=read(kind+'-azure');
    const timing=scene=>scene.animations.map(({id,duration,events})=>({id,duration,events}));
    assert.deepEqual(timing(gold),timing(blue));
    const snapshot=structuredClone(gold),body=fxStageBody(gold);
    assert.deepEqual(body.layers.map(layer=>layer.name),gold.layers.filter(layer=>layer.name.endsWith(' · 主体')).map(layer=>layer.name));
    assert.deepEqual(gold,snapshot);
    const emitterColors=scene=>scene.bones.filter(node=>node.emitter).map(node=>node.emitter.color);
    assert.notDeepEqual(emitterColors(gold),emitterColors(blue));
  }
});

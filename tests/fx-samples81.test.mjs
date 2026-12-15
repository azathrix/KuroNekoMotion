import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {exportRuntime,getLayerVertices,renderCharacter,sampleEffects,samplePose} from '../dist/engine.js';
import {nativeCheck} from './helpers/godot-run.mjs';

const read=file=>JSON.parse(readFileSync(new URL('../dist/assets/fx81/'+file+'.json',import.meta.url)));
for(const action of ['sweep','heavy'])for(const variant of ['gold','azure']){
  const id=action+'-'+variant,scene=read(id),clip=scene.animations[0],time=clip.events[0].time;
  test(id+' retains its arc without particles, restores after backwards seek and ends cleanly',async()=>{
    assert.deepEqual(JSON.parse(JSON.stringify(exportRuntime(scene))),read(id+'.motion'));
    const textureImages=Object.fromEntries(await Promise.all(Object.entries(scene.textures).map(async([id,t])=>[id,await loadImage(t.src)])));
    const ctx=createCanvas(1280,720).getContext('2d');
    function image(t,body){
      ctx.clearRect(0,0,1280,720);
      const result=renderCharacter(ctx,scene,samplePose(scene,clip,t),null,{animationId:clip.id,time:t,textureImages,
        fxSolo:body?new Set([scene.layers[0].bone]):null});
      assert.equal(result.missingTextures.length,0);
      return ctx.getImageData(0,0,1280,720).data;
    }
    const still=image(time,true);
    assert.ok(still.filter((v,i)=>i%4===3&&v>16).length>3500);
    const full=image(time);
    assert.notDeepEqual(still,full);
    assert.ok(!image(clip.duration).some(Boolean));
    assert.deepEqual(image(time),full);
  });
  test(id+' matches Godot arc coordinates, event timing and births across a seek',async t=>{
    const times=[-1,0,2,8,18].map(f=>time+f/60);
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
      for(const [index,t] of times.entries()){
        const [event,count,points]=rows[index],js=getLayerVertices(scene,samplePose(scene,action,t),scene.layers[0]);
        assert.ok(Math.abs(event-time)<1e-6);
        assert.equal(count,sampleEffects(scene,action,t).particles.length);
        assert.equal(points.length,js.length);
        for(const [i,{x,y}] of js.entries())err=Math.max(err,Math.hypot(points[i][0]-x,points[i][1]-y));
      }
      assert.ok(err<.002,'largest vertex delta '+err);
      t.diagnostic(id+' max pixel distance '+err);
    });
  });
}

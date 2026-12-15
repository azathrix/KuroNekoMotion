import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset} from '../dist/asset-model.js';
import {getLayerVertices,exportRuntime,samplePose,validateProject} from '../dist/engine.js';
import {writeFxKey} from '../dist/fx-keys.js';
import {addArc} from '../dist/fx-arc.js';
import {sampleArcLayer} from '../dist/fx-render.js';
import {nativeCheck,compare} from './helpers/godot-run.mjs';

function scene(){
  const doc=newAsset('effect','测试',512,512,null,{rootKind:'group'});
  Object.assign(doc.animations[0],{loop:false,duration:1});
  return doc;
}
async function compareVertices(t,doc,layer){
  const clip=doc.animations[0],times=[0,.5,1,.2];
  assert.deepEqual(validateProject(doc),[]);
  const expected=times.map(time=>getLayerVertices(doc,samplePose(doc,clip.id,time),layer).map(({x,y})=>[x,y]));
  await nativeCheck(t,{'asset.motion.json':exportRuntime(doc)},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://asset.motion.json") == OK)
 assert(p.select_animation_silent("${clip.id}") == OK)
 var rows = []
 for t in ${JSON.stringify(times)}:
  p.seek_time(t)
  var points = []
  for v in p.get_layer_vertices()["${layer.id}"]:
   points.append([v.x,v.y])
  rows.append(points)
 print("RESULT ",JSON.stringify(rows))
 p.free()
 quit()
`,actual=>compare(actual,expected,'vertices',.002));
}
test('shape tracks animate about the fixed pivot in editor and Godot, including reverse seek',async t=>{
  const doc=scene(),{layer}=addArc(doc),clip=doc.animations[0],target='layer:'+layer.id;
  for(const [key,start,end] of [['radius',20,100],['angle',20,220],['direction',-20,90],['thickness',2,35]]){
    writeFxKey(clip,target,'arc.'+key,0,start);writeFxKey(clip,target,'arc.'+key,1,end);
  }
  const mid=sampleArcLayer(layer,clip,.5);
  assert.equal(mid.fxArc.radius,60);
  assert.equal(mid.x+60,layer.x+layer.width/2);
  assert.equal(mid.fxArc.angle,120);
  const bad=structuredClone(doc);
  bad.animations[0].fxKeys[target]['arc.radius'][0].value=-3;
  assert.throws(()=>exportRuntime(bad));
  await compareVertices(t,doc,layer);
});

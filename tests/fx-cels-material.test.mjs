import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {newPreset,addImageNode} from '../dist/asset-model.js';
import {addArc} from '../dist/fx-arc.js';
import {samplePose,renderCharacter,exportRuntime} from '../dist/engine.js';
import {writeFxKey} from '../dist/fx-keys.js';
import {imageAtlasCells,insertImageSequence,insertBlankExposure} from '../dist/image-desk.js';
import {nativeCheck,compare} from './helpers/godot-run.mjs';

function fixture(){
  const scene=newPreset('effect','Hand-drawn arc overlay',160,120,null,{rootKind:'group'});
  const arc=addArc(scene,{radius:32,thickness:9});
  const cells=createCanvas(64,32),ctx=cells.getContext('2d');
  ctx.fillStyle='#ff5222';ctx.fillRect(4,4,16,10);ctx.fillRect(9,14,5,8);
  ctx.fillStyle='#64beff';ctx.fillRect(34,5,24,6);ctx.fillRect(51,11,3,14);
  const node=addImageNode(scene,'root',{name:'Painted edge',src:cells.toDataURL(),width:64,height:32},80,60,1);
  const layer=scene.layers.at(-1);
  scene.fxMaterials={edge:{name:'Moving edge',mainSpeedX:.35,dissolve:'direction',alpha:.8}};
  layer.fxMaterial={id:'edge',overrides:{}};
  const action=scene.animations[0];Object.assign(action,{duration:1,loop:true});
  writeFxKey(action,'layer:'+layer.id,'progress',0,.1);
  writeFxKey(action,'layer:'+layer.id,'progress',1,.9);
  const options={nodeId:node.id,layerId:layer.id,animationId:action.id,time:0,interval:.5};
  const {next}=insertImageSequence(scene,{...options,images:imageAtlasCells(layer.texture,scene.textures[layer.texture],2,1,0,2),actualSize:true});
  return {scene:insertBlankExposure(next,{...options,time:.25,interval:.125}),layer,arc};
}

test('drawn edges overlay the arc, preserve continuous material time, and leave a true blank under explicit material input',async()=>{
  const {scene,layer,arc}=fixture(),action=scene.animations[0].id;
  const runtime=JSON.parse(JSON.stringify(exportRuntime(scene)));
  const textureImages=Object.fromEntries(await Promise.all(Object.entries(runtime.textures).map(async ([id,t])=>[id,await loadImage(t.src)])));
  const ctx=createCanvas(160,120).getContext('2d');
  function frame(time,project=runtime,fxSolo){
    ctx.clearRect(0,0,160,120);
    const pose=samplePose(project,action,time);
    assert.equal(renderCharacter(ctx,project,pose,null,{textureImages,animationId:action,time,fxSolo}).ready,true);
    return ctx.canvas.toBuffer('image/png');
  }
  const arcOnly=frame(.3,runtime,new Set([arc.node.id]));
  const before=frame(.2),after=frame(.4),changed=frame(.58);
  assert.notDeepEqual(before,arcOnly);
  assert.notDeepEqual(after,arcOnly);
  assert.notDeepEqual(before,after);
  assert.notDeepEqual(after,changed);
  assert.deepEqual(frame(.3),arcOnly);
  assert.deepEqual(frame(1.58),changed);
  assert.deepEqual(frame(.2),before);
  runtime.fxMaterials.edge.mainTexture=layer.texture;
  assert.notDeepEqual(frame(.4),arcOnly);
  assert.deepEqual(frame(.3),arcOnly);
});

test('Godot keeps UV and dissolve on the clip clock during blank keys and restores overlay order',async t=>{
  const {scene,layer,arc}=fixture(),runtime=exportRuntime(scene);
  runtime.fxMaterials.edge.mainTexture=layer.texture;
  const times=[.125,.3,.4,.58,1.58,.125];
  await nativeCheck(t,{'asset.motion.json':runtime},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://asset.motion.json") == OK)
 assert(p.select_animation_silent("${scene.animations[0].id}") == OK)
 var edge: Polygon2D = p._layer_nodes["${layer.id}"]
 var arc: Polygon2D = p._layer_nodes["${arc.layer.id}"]
 var result = []
 for time in ${JSON.stringify(times)}:
  p.seek_time(time)
  var uv: Vector4 = edge.material.get_shader_parameter("main_uv_transform")
  var dissolve: Vector3 = edge.material.get_shader_parameter("dissolve_settings")
  result.append([edge.visible, edge.get_index() > arc.get_index(), uv.z, dissolve.x])
 print("RESULT ",JSON.stringify(result))
 p.free()
 quit()
`,rows=>compare(rows,times.map(t=>{
    const time=t%1;
    return [time<.25||time>=.375,true,.35*time,.1+.8*time];
  })));
});

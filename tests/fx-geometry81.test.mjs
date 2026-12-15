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

import {addFxGeometry} from '../dist/fx-geometry-desk.js';
import {meshIssue,radialMesh,splitFace,removeVertex} from '../dist/fx-geometry.js';
test('ring and fan survive topology edits and export; degenerate faces identify the exact triangle',async t=>{
  const doc=scene(),{layer}=addFxGeometry(doc),m=layer.fxMesh;
  assert.equal(meshIssue(m),'');
  assert.equal(meshIssue(radialMesh(512,512,false)),'');
  splitFace(m,0);
  assert.equal(meshIssue(m),'');
  removeVertex(m,3);
  assert.equal(meshIssue(m),'');
  const invalid=structuredClone(doc);
  invalid.layers.at(-1).fxMesh.triangles[0]=m.triangles[1];
  assert.throws(()=>exportRuntime(invalid),/三角形 1/);
  await compareVertices(t,doc,layer);
});

import {updateUV2} from '../dist/fx-geometry.js';
test('UV2 projection and flips are independent and survive serialization and subdivision',()=>{
  const p=scene(),{layer}=addFxGeometry(p),m=layer.fxMesh;
  const before=m.vertices.map(v=>[v.u,v.v]);
  updateUV2(m,'copy');updateUV2(m,'flipU');
  assert.equal(m.vertices[0].u2,1-before[0][0]);
  updateUV2(m,'project');updateUV2(m,'flipV');
  assert.deepEqual(m.vertices.map(v=>[v.u,v.v]),before);
  splitFace(m,0);
  assert.equal(meshIssue(m),'');
  assert.deepEqual(JSON.parse(JSON.stringify(exportRuntime(p))).layers.at(-1).fxMesh,m);
});

import {createCanvas} from '@napi-rs/canvas';
import {fxShader,fxDefaults,drawFxMesh} from '../dist/fx-render.js';
import {meshGrid} from '../dist/fx-geometry.js';
test('mask UV2 stays fixed under UV1 scrolling, mirrored UV2 changes the masked half',async t=>{
  const p=scene(),{layer}=addFxGeometry(p),mesh=layer.fxMesh;
  updateUV2(mesh,'flipU');
  const mask=createCanvas(2,1),brush=mask.getContext('2d');
  brush.fillStyle='#fff';brush.fillRect(0,0,1,1);
  const ctx=createCanvas(100,100).getContext('2d');
  ctx.imageSmoothingEnabled=false;
  const draw=(time,maskUV)=>{
    ctx.clearRect(0,0,100,100);
    const shader=fxShader(ctx,{mask},{...fxDefaults,maskTexture:'mask',maskUV,mainSpeedX:2},time);
    drawFxMesh(ctx,meshGrid(mesh),mesh.vertices.map(v=>({x:v.x/layer.width*100,y:v.y/layer.height*100})),shader);
    return [10,90].map(x=>ctx.getImageData(x,50,1,1).data[3]);
  };
  assert.deepEqual(draw(0,'base'),[255,0]);
  assert.deepEqual(draw(.4,'uv2'),[0,255]);
  assert.deepEqual(draw(.7,'uv2'),[0,255]);
  p.fxMaterials={mapped:{name:'uv2',maskUV:'uv2'}};
  layer.fxMaterial={id:'mapped'};
  await compareVertices(t,p,layer);
});

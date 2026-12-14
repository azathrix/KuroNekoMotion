import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {newAsset,addNode} from '../dist/asset-model.js';
import {sampleEffects,samplePose,getLayerCorners,exportRuntime} from '../dist/engine.js';
import {resolveImageLayer} from '../dist/image-tracks.js';
import {propertyRegistry} from '../dist/property-registry.js';
import {godotExportDiagnostics} from '../dist/build-diagnostics.js';
import {nativeCheck,compare} from './helpers/godot-run.mjs';

test('Godot 4.7 matches discrete artwork, atlas UV, corners, opacity and all supported effect channels across a wrap',async t=>{
  const p=newAsset('effect','Sample',64,64,'',{rootKind:'group'}),a=p.animations[0];
  for(const id of ['sprite','emitter','trail'])addNode(p,id,'root',id,id,8,8);
  for(const width of [4,8,12])p.textures['t'+width]={src:createCanvas(width,4).toDataURL('image/png'),width,height:4};
  p.appearances.alt={name:'alt',texture:null};p.appearance='alt';
  p.layers=[{id:'face',bone:'sprite',name:'Face',texture:'t4',appearanceLinked:false,x:6,y:6,width:4,height:4,rotation:15,z:1,rect:{x:0,y:0,width:4,height:4}}];
  Object.assign(a,{duration:1,loop:true,tracks:{root:[{time:0,x:0,opacity:1},{time:1,x:40,opacity:.5}]},
    imageTracks:{face:[{time:.2,texture:'t8',x:8,y:-2,width:10,height:6,rect:{x:4,y:0,width:4,height:4}},{time:.6,texture:'t8',textureOverrides:{alt:'t12'}}]},
    effects:{emitter:[{start:0,end:.7}],trail:[{start:0,end:.8}]},propertyTracks:{emitter:{},trail:{}}});
  Object.assign(p.bones.find(n=>n.kind==='emitter').emitter,{texture:'t8',columns:2,spin:32,alphaCurve:[1,.8,0],sizeCurve:[0,.25,1]});
  Object.assign(p.bones.find(n=>n.kind==='trail').trail,{texture:'t4',tileLength:7,scroll:-.7});
  for(const d of propertyRegistry)a.propertyTracks[d.path[0]][d.id]=[
    {time:.1,value:d.default,easing:'bezier',curve:[.3,.2,.6,.9]},{time:.75,value:Math.min(d.max,d.default+.4),easing:'smooth'}];
  assert.deepEqual(godotExportDiagnostics(p),[]);
  const times=[0,.199,.2,.49,.6,.75,.97,1,1.21];
  const expected=times.map(time=>{
    const pose=samplePose(p,a,time),layer=resolveImageLayer(p,p.layers[0],pose),r=layer.rect,fx=sampleEffects(p,a,time);
    return {texture:layer.texture,uv:[[r.x,r.y],[r.x+r.width,r.y],[r.x+r.width,r.y+r.height],[r.x,r.y+r.height]],
      corners:getLayerCorners(p,pose,'face').map(v=>[v.x,v.y]),opacity:pose.root.opacity,particles:fx.particles,trail:fx.ribbons.map(r=>r.points)};
  });
  const runtime=exportRuntime(p),bad=structuredClone(runtime);bad.animations[0].imageTracks.face[0].texture='missing';
  await nativeCheck(t,{'sample.json':runtime,'bad.json':bad,'times.json':times},`
func vectors(points):
 var out = []
 for v in points: out.append([v.x, v.y])
 return out
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://sample.json") == OK)
 assert(p.play_animation("idle") == OK)
 var results = []
 for time in JSON.parse_string(FileAccess.get_file_as_string("res://times.json")):
  p.seek_time(time)
  var fx = p.get_effect_frame()
  var trail = fx.ribbons.map(func(r): return r.points)
  results.append({"texture":p.get_layer_texture_ids().face,"uv":vectors(p.get_layer_uvs().face),"opacity":p.get_layer_opacities().face,"corners":vectors(p.get_layer_corners().face),"particles":fx.particles,"trail":trail})
 assert(p.load_asset("res://bad.json") != OK and p.get_layer_texture_ids().face == "t8")
 print("RESULT ",JSON.stringify(results,"",false,true))
 p.free()
 quit()
`,results=>compare(results,expected));
});

test('Godot resolves clip appearances, layer swaps, keyed exposure and channel masks during a transition',async t=>{
  const p=newAsset('generic','Costume',80,80,'',{rootKind:'group'});
  for(const id of ['normal','alt','swap'])p.textures[id]={src:createCanvas(8,8).toDataURL('image/png'),width:8,height:8};
  p.appearances.alt={texture:'alt'};p.appearances.normal={texture:'normal'};
  p.layers=[{id:'body',bone:'root',x:0,y:0,width:8,height:8,texture:'normal',rect:{x:0,y:0,width:8,height:8},z:0}];
  p.animations=[{id:'start',duration:1,tracks:{root:[{time:0,x:10,y:12}]}},
    {id:'alt',duration:1,appearance:'alt',mask:{channels:['x']},tracks:{root:[{time:0,x:40,y:60}]},wardrobe:[{time:.7,layers:{body:{show:false}}}]},
    {id:'swap',duration:1,tracks:{},layerSwaps:{body:{texture:'swap'}}}];
  assert.deepEqual(godotExportDiagnostics(p),[]);
  await nativeCheck(t,{'asset.json':exportRuntime(p)},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset('res://asset.json') == OK)
 p.play_animation('start')
 p.play_animation('alt', 1)
 p._advance(.5)
 var q = p.get_layer_vertices().body[0]
 var report = [q.x,q.y,p.get_layer_texture_ids().body]
 p._advance(.25)
 report.append(p._layer_nodes.body.visible)
 p.play_animation('swap')
 report.append(p.get_layer_texture_ids().body)
 print('RESULT ',JSON.stringify(report))
 quit()`,actual=>compare(actual,[25,12,'alt',false,'swap']));
});

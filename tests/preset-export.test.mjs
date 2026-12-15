import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdtemp,mkdir,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {newAsset,addNode,addImageNode} from '../dist/asset-model.js';
import {gradientSkin} from '../dist/skin-weights.js';
import {validateProject,exportRuntime,samplePose,getLayerVertices,getBoneWorld,getLayerTextureId,sampleEffects} from '../dist/engine.js';
import {downloadProject,importProjectFile,exportGodot} from '../dist/io.js';
import {addSceneResource,instantiateScene,flattenScene} from '../dist/scene-model.js';
import {createLegacyProject} from './fixtures/legacy-project.mjs';

const require=createRequire(import.meta.url);
let graphics;try{graphics=require('@napi-rs/canvas');}catch(error){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}
const original=Object.fromEntries(['document','Image','fetch','setTimeout'].map(key=>[key,globalThis[key]]));
const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL,urls=new Map(),downloads=[];
let fetches=0;
before(()=>{
  globalThis.Image=graphics.Image;
  globalThis.document={baseURI:'https://preset.test/',body:{appendChild(){}},createElement(tag){
    if(tag==='canvas')return graphics.createCanvas(1,1);assert.equal(tag,'a');
    return {style:{},click(){downloads.push({name:this.download,blob:urls.get(this.href)});},remove(){}};
  }};
  URL.createObjectURL=blob=>{const key='blob:preset-'+urls.size;urls.set(key,blob);return key;};URL.revokeObjectURL=key=>urls.delete(key);
  globalThis.setTimeout=(fn,delay,...args)=>{const timer=original.setTimeout(fn,delay,...args);if(delay===60000)timer.unref();return timer;};
  globalThis.fetch=async input=>{
    fetches++;const url=new URL(input);assert.ok(url.href.startsWith(new URL('../dist/runtime/godot/',import.meta.url).href));
    return new Response(await readFile(url),{headers:{'Content-Type':url.pathname.endsWith('.json')?'application/json':'text/plain'}});
  };
});
after(()=>{
  for(const [key,value] of Object.entries(original))if(value===undefined)delete globalThis[key];else globalThis[key]=value;
  URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;
});
const types=['character','effect','scene','generic'];
function png(color){const c=graphics.createCanvas(8,8);if(color){const g=c.getContext('2d');g.fillStyle=color;g.fillRect(0,0,8,8);}return c.toDataURL('image/png');}
const jsonClone=value=>JSON.parse(JSON.stringify(value));
function fixture(type='generic'){
  const p=newAsset(type,'Mixed '+type,64,64,png(),{rootKind:'group'});
  addNode(p,'bone','root','Joint','joint',24,30);
  const sprite=addImageNode(p,'joint',{src:png('#dd4466'),width:8,height:8,name:'Art'},30,36,2),layer=p.layers.at(-1);
  layer.skin=gradientSkin(layer,2,2,'joint');layer.appearanceLinked=true;
  p.textures.damage={src:png('#5566cc'),width:8,height:8,name:'Damaged art'};
  p.appearances.damaged={name:'战损',texture:'damage'};
  addNode(p,'anchor',sprite.id,'Tip','tip',38,28);
  const emitter=addNode(p,'emitter','tip','Sparks','sparks',38,28);
  Object.assign(emitter.emitter,{rate:0,burst:3,life:.8,speed:16,speedRandom:0,spread:0,size:4,endSize:1});
  addNode(p,'trail','tip','Ribbon','ribbon',38,28);
  p.animations=[{id:'move',name:'Motion',duration:1,loop:false,tracks:{
    root:[{time:0,x:0,easing:'linear'},{time:1,x:12,easing:'linear'}],
    joint:[{time:0,rotation:0,easing:'linear'},{time:1,rotation:24,easing:'linear'}],
    [sprite.id]:[{time:0,y:0,easing:'linear'},{time:1,y:4,easing:'linear'}]
  },events:[{time:.4,name:'impact'}],effects:{sparks:[{start:.1,end:.1}],ribbon:[{start:.1,end:.8}]}}];
  p.selectedBone='joint';p.selectedLayer=layer.id;
  assert.deepEqual(validateProject(p),[]);return p;
}
function crc32(bytes){let n=0xffffffff;for(const b of bytes){n^=b;for(let k=0;k<8;k++)n=(n>>>1)^((n&1)?0xedb88320:0);}return(n^0xffffffff)>>>0;}
async function unzip(blob){
  const bytes=new Uint8Array(await blob.arrayBuffer()),v=new DataView(bytes.buffer),files=new Map();let offset=0;
  while(v.getUint32(offset,true)===0x04034b50){
    assert.equal(v.getUint16(offset+8,true),0);const size=v.getUint32(offset+18,true),length=v.getUint16(offset+26,true),extra=v.getUint16(offset+28,true),start=offset+30+length+extra;
    const name=new TextDecoder().decode(bytes.subarray(offset+30,offset+30+length)),data=bytes.slice(start,start+size);
    assert.equal(crc32(data),v.getUint32(offset+14,true),'ZIP CRC '+name);assert.ok(!files.has(name));files.set(name,data);offset=start+size;
  }
  assert.equal(v.getUint32(offset,true),0x02014b50);assert.equal(v.getUint32(bytes.length-22,true),0x06054b50);assert.equal(v.getUint16(bytes.length-12,true),files.size);return files;
}
const fileJSON=(files,name)=>JSON.parse(new TextDecoder().decode(files.get(name)));

for(const type of types)test(type+' uses the same mixed-content runtime, package filename and editable round trip',async()=>{
  const p=fixture(type),before=structuredClone(p),result=await exportGodot(p),files=await unzip(result.blob),runtime=fileJSON(files,'asset.motion.json');
  assert.deepEqual(p,before);assert.deepEqual(runtime,jsonClone(exportRuntime(flattenScene(p))));
  assert.equal(runtime.assetType,undefined);assert.equal(runtime.bones.find(n=>!n.parent).preset.type,type);
  assert.ok(!files.has('character.motion.json'));assert.equal(runtime.layers.length,1);assert.equal(runtime.layers[0].skin.weights.length,9);
  assert.deepEqual(new Set(runtime.bones.map(n=>n.kind)),new Set(['group','bone','sprite','anchor','emitter','trail']));
  const manifest=JSON.parse(await readFile(new URL('../dist/runtime/godot/files.json',import.meta.url)));
  assert.deepEqual(manifest.supportedFormatVersions,[2]);assert.ok(manifest.files.includes('fx_stage.gd'));assert.equal(manifest.files.length,9);assert.equal(files.size,10);
  for(const name of manifest.files)assert.deepEqual(Buffer.from(files.get(name)),await readFile(new URL('../dist/runtime/godot/'+name,import.meta.url)),name);
  const restored=await importProjectFile({text:async()=>JSON.stringify(runtime)});
  assert.equal(restored.bones.find(n=>!n.parent).preset.type,type);assert.deepEqual(restored.animations,p.animations);
  assert.deepEqual(restored.layers,p.layers);assert.deepEqual(restored.textures,p.textures);
  for(const t of [0,.5,1]){
    const a=samplePose(p,'move',t),b=samplePose(restored,'move',t);
    assert.deepEqual(getLayerVertices(restored,b,p.layers[0].id),getLayerVertices(p,a,p.layers[0]));
    assert.deepEqual(sampleEffects(restored,'move',t),sampleEffects(p,'move',t));
  }
});

test('blank and procedural presets export without image carrier layers or texture resources',async()=>{
  for(const type of types){
    const p=newAsset(type,'Blank '+type,64,64),runtime=exportRuntime(p);
    assert.deepEqual(runtime.layers,[]);assert.deepEqual(runtime.textures,{});assert.equal(runtime.bones.length,1);
    const exported=await exportGodot(p),restored=await importProjectFile({text:async()=>JSON.stringify(fileJSON(await unzip(exported.blob),'asset.motion.json'))});
    assert.deepEqual(restored.layers,[]);assert.deepEqual(restored.textures,{});
  }
  const procedural=newAsset('scene','Procedural scene',64,64);
  addNode(procedural,'emitter','root','Sparks','sparks',32,32);procedural.animations[0].effects={sparks:[{start:0,end:1}]};
  const out=fileJSON(await unzip((await exportGodot(procedural)).blob),'asset.motion.json');
  assert.deepEqual(out.layers,[]);assert.deepEqual(out.textures,{});assert.ok(sampleEffects(out,'idle',.5).particles.length>0);
});

test('the outer root controls a nested package purpose and flattened geometry keeps all capabilities',async()=>{
  const p=newAsset('scene','Outer scene',64,64),source=fixture('character');
  addSceneResource(p,source,{id:'actor'});instantiateScene(p,'actor',{x:32,y:32});
  const before=structuredClone(p),files=await unzip((await exportGodot(p)).blob),runtime=fileJSON(files,'asset.motion.json');
  assert.deepEqual(p,before);assert.equal(runtime.bones.find(n=>!n.parent).preset.type,'scene');assert.equal(runtime.bones.filter(n=>!n.parent).length,1);
  assert.ok(runtime.bones.some(n=>n.kind==='bone'));assert.ok(runtime.bones.some(n=>n.kind==='emitter'));assert.ok(runtime.bones.some(n=>n.kind==='trail'));
  assert.ok(runtime.layers.some(l=>l.skin));assert.equal(runtime.sceneLibrary,undefined);
  const key=runtime.animations[0].childTracks[0].segments[0].clip;
  assert.deepEqual(runtime.subClips[key].events,source.animations[0].events);
  delete runtime.animations[0].childTracks;delete runtime.subClips;
  assert.deepEqual(runtime,jsonClone(exportRuntime(flattenScene(p))));
});

test('old single-image documents and undeclared or invalid roots are rejected without mutation or partial downloads',async()=>{
  const cases=[createLegacyProject(png(),64,64)];
  for(const change of [p=>delete p.bones[0].preset,p=>p.bones[0].kind='invalid_kind',p=>p.bones[0].preset.type='missile',p=>p.assetType='character',p=>p.bones.push({...p.bones[0],id:'second_root'}),p=>p.animations=[]]){
    const p=fixture();change(p);cases.push(p);
  }
  for(const p of cases){
    const before=structuredClone(p),count=downloads.length,requests=fetches;
    assert.throws(()=>exportRuntime(p),/预设|version 2|assetType|preset/);
    await assert.rejects(importProjectFile({text:async()=>JSON.stringify(p)}),/预设|version 2|assetType|preset/);
    await assert.rejects(downloadProject(p),/预设|version 2|assetType|preset/);await assert.rejects(exportGodot(p),/预设|version 2|assetType|preset/);
    assert.deepEqual(p,before);assert.equal(downloads.length,count);assert.equal(fetches,requests);
  }
  const nested=fixture(),oldSource=newAsset('generic','Undeclared',64,64);delete oldSource.bones[0].preset;
  nested.sceneLibrary={unused:{scene:oldSource}};
  await assert.rejects(downloadProject(nested),/根节点|preset/,'unused sources must obey the same contract');
});

const nativeProbe=`extends SceneTree
var checks: int = 0
var failures: Array[String] = []
var loaded: Array[String] = []
func check(ok: bool, label: String) -> void:
 checks += 1
 if not ok:
  failures.append(label)
  push_error(label)
func _initialize() -> void:
 run.call_deferred()
func run() -> void:
 var expected = JSON.parse_string(FileAccess.get_file_as_string("res://expected.json"))
 var player = load("res://motion_player.gd").new()
 player.autoplay_animation = ""
 root.add_child(player)
 player.set_process(false)
 player.preset_loaded.connect(func(name): loaded.append(name))
 check(not player.has_method("get_asset_type") and not player.has_method("load_character"), "Removed legacy API aliases")
 var maximum: float = 0.0
 var vertices: int = 0
 for item in expected.presets:
  check(player.load_asset("res://" + item.type + ".motion.json") == OK, "Load " + item.type)
  check(player.get_preset_type() == item.type and player.get_render_mode() == "layers", "Purpose on root " + item.type)
  check(player.play_animation("move") == OK, "Play shared clip " + item.type)
  player.seek_time(0.5)
  var actual = player.get_layer_vertices()
  check(actual.size() == 1 and actual[item.layer].size() == 9, "Real skin grid " + item.type)
  for i in range(actual[item.layer].size()):
   var point = item.vertices[i]
   maximum = maxf(maximum, actual[item.layer][i].distance_to(Vector2(point.x, point.y)))
   vertices += 1
  check(player.get_anchor("tip").distance_to(Vector2(item.anchor.x, item.anchor.y)) < 0.001, "Anchor geometry " + item.type)
  var effect = player.get_effect_frame()
  check(effect.particles.size() == item.particles and effect.ribbons.size() == item.ribbons, "Procedural effects " + item.type)
  check(player.set_appearance("damaged") == OK, "Same appearance API " + item.type)
  check(player.get_layer_texture_ids()[item.layer] == "damage" and is_equal_approx(player.get_current_time(), 0.5), "Appearance preserves time " + item.type)
  var local_anchor: Vector2 = player.get_anchor("tip")
  var world_before: Vector2 = player.to_global(local_anchor)
  player.position += Vector2(100, 40)
  check(player.to_global(local_anchor).distance_to(world_before + Vector2(100, 40)) < 0.001, "Game controls external movement " + item.type)
  check(player.get_anchor("tip") == local_anchor and is_equal_approx(player.get_current_time(), 0.5), "External movement leaves authored state " + item.type)
  player.seek_time(0)
  var root_start: Vector2 = player.get_anchor("root")
  player.seek_time(1)
  check(player.get_anchor("root").distance_to(root_start + Vector2(12, 0)) < 0.001, "Root keys drive local hierarchy " + item.type)
 check(maximum < 0.001, "All native skin vertices match editor")
 check(loaded.size() == 4, "Public preset_loaded signal")
 for type in ["character", "effect", "scene", "generic"]:
  check(player.load_asset("res://blank_" + type + ".json") == OK, "Blank " + type)
  check(player.get_preset_type() == type and player.get_layer_vertices().is_empty(), "Blank has no carrier " + type)
 check(player.load_asset("res://procedural.json") == OK, "No-texture procedural preset")
 player.play_animation("idle")
 player.seek_time(0.5)
 check(not player.get_effect_frame().particles.is_empty() and player.get_layer_vertices().is_empty(), "Particles without texture layers")
 check(player.load_asset("res://generic.motion.json") == OK, "Reload valid before rejected loads")
 player.play_animation("move")
 player.seek_time(0.5)
 var before = player.get_layer_vertices()
 for invalid in expected.invalid:
  check(player.load_asset("res://" + invalid) == ERR_INVALID_DATA, "Reject old or invalid " + invalid)
  check(player.get_preset_type() == "generic" and is_equal_approx(player.get_current_time(), 0.5) and player.get_layer_vertices() == before, "Rejected load is atomic " + invalid)
 var result = {"passed":failures.is_empty(),"checks":checks,"failures":failures,"preset_types":4,"skin_vertices_compared":vertices,"max_vertex_error_px":maximum,"blank_types":4,"procedural_without_textures":true,"root_and_external_motion":true}
 var file = FileAccess.open("res://native-report.json", FileAccess.WRITE)
 file.store_string(JSON.stringify(result))
 file.close()
 print(JSON.stringify(result))
 player.queue_free()
 quit(0 if failures.is_empty() else 1)
`;

test('native Godot loads every purpose with identical APIs, skins and effects, blank presets, root motion and atomic rejection',async t=>{
  const godot=process.env.GODOT_BIN||'godot',version=spawnSync(godot,['--version'],{encoding:'utf8',timeout:10000});
  if(version.error?.code==='ENOENT'){t.skip('Godot is not installed');return;}
  assert.equal(version.status,0,version.error?.message||version.stderr);
  const directory=await mkdtemp(path.join(os.tmpdir(),'atelier-presets-'));
  try{
    const manifest=JSON.parse(await readFile(new URL('../dist/runtime/godot/files.json',import.meta.url)));
    for(const name of manifest.files){await mkdir(path.dirname(path.join(directory,name)),{recursive:true});await writeFile(path.join(directory,name),await readFile(new URL('../dist/runtime/godot/'+name,import.meta.url)));}
    const expected={presets:[],invalid:[]};
    const writeJSON=(name,data)=>writeFile(path.join(directory,name),JSON.stringify(data));
    for(const type of types){
      const p=fixture(type),pose=samplePose(p,'move',.5),effects=sampleEffects(p,'move',.5);
      await writeJSON(type+'.motion.json',exportRuntime(p));
      expected.presets.push({type,layer:p.layers[0].id,vertices:getLayerVertices(p,pose,p.layers[0]),anchor:getBoneWorld(p,pose,'tip'),particles:effects.particles.length,ribbons:effects.ribbons.length});
      await writeJSON('blank_'+type+'.json',exportRuntime(newAsset(type,'Blank '+type,64,64)));
    }
    const procedural=newAsset('generic','Procedural',64,64);
    addNode(procedural,'emitter','root','Sparks','sparks',32,32);procedural.animations[0].effects={sparks:[{start:0,end:1}]};
    await writeJSON('procedural.json',exportRuntime(procedural));
    const invalids=[p=>p.version=1,p=>delete p.bones[0].preset,p=>p.bones[0].kind='bone',p=>p.bones[0].preset.type='missile',p=>p.assetType='effect',p=>p.bones.push({...p.bones[0],id:'other_root'}),p=>p.animations=[]];
    for(const [index,change] of invalids.entries()){
      const p=exportRuntime(fixture());change(p);const name='invalid_'+index+'.json';await writeJSON(name,p);expected.invalid.push(name);
    }
    await writeJSON('expected.json',expected);await writeFile(path.join(directory,'check.gd'),nativeProbe);
    const run=spawnSync(godot,['--headless','--path',directory,'--script','res://check.gd'],{encoding:'utf8',timeout:30000});
    assert.equal(run.status,0,run.error?.message||run.stdout+'\n'+run.stderr);
    const report=JSON.parse(await readFile(path.join(directory,'native-report.json')));
    assert.equal(report.passed,true);assert.equal(report.skin_vertices_compared,36);assert.ok(report.max_vertex_error_px<.001);
    t.diagnostic('Godot '+version.stdout.trim()+' · '+report.checks+' native checks · '+report.skin_vertices_compared+' compared skin vertices · max error '+report.max_vertex_error_px+' px');
  }finally{await rm(directory,{recursive:true,force:true});}
});

const independentSkinProbe=`extends SceneTree
var checks: int = 0
var failures: Array[String] = []
func check(ok: bool, label: String) -> void:
 checks += 1
 if not ok:
  failures.append(label)
  push_error(label)
func _initialize() -> void:
 run.call_deferred()
func run() -> void:
 var data = JSON.parse_string(FileAccess.get_file_as_string("res://expected.json"))
 var player = load("res://motion_player.gd").new()
 player.autoplay_animation = ""
 root.add_child(player)
 player.set_process(false)
 check(player.load_asset("res://asset.motion.json") == OK, "Load two same-source character instances")
 var roots = player.get_preset_roots()
 check(roots.size() == 3, "Main scene plus two stable instance roots, no duplicate generated roots")
 var actual_roots = {}
 for value in roots: actual_roots[value.id] = value.type
 check(actual_roots == data.roots, "Discover independent roots by real exported IDs")
 check(player.get_preset_type() == "scene", "Main purpose remains scene")
 for id in [data.left, data.right]:
  check(player.get_preset_type(id) == "character", "Nested purpose")
  check(player.list_appearances(id) == PackedStringArray(["normal", "damaged"]), "Full nested catalog")
 check(player.list_appearances() == PackedStringArray(["normal", "night"]), "Main catalog remains independent")
 roots[1].type = "changed copy"
 check(player.get_preset_type(data.left) == "character", "Root inspection records are detached")
 check(player.play_animation("idle") == OK, "Play flattened scene")
 player.seek_time(0.5)
 player.pause()
 var geometry = player.get_layer_vertices()
 var effects = player.get_effect_frame()
 var max_error: float = 0.0
 var vertices: int = 0
 for id in data.vertices:
  check(geometry.has(id) and geometry[id].size() == data.vertices[id].size(), "Preserved geometry topology " + id)
  for i in range(geometry[id].size()):
   var point = data.vertices[id][i]
   max_error = maxf(max_error, geometry[id][i].distance_to(Vector2(point.x, point.y)))
   vertices += 1
 check(max_error < 0.001, "Both instances' skin and rigid geometry match editor")
 var image_color_checks: int = 0
 for step in data.steps:
  if step.change != null:
   check(player.set_appearance(step.change.appearance, step.change.root) == OK, "Change one preset skin")
  check(player.get_layer_texture_ids() == step.textures, "Only the requested appearance domain changes")
  check(player.get_current_appearance() == step.main and player.get_current_appearance(data.left) == step.left and player.get_current_appearance(data.right) == step.right, "Three independent appearance selections")
  check(is_equal_approx(player.get_current_time(), 0.5) and not player.is_playing(), "Skin change preserves time and pause")
  check(player.get_layer_vertices() == geometry and player.get_effect_frame() == effects, "Skin change preserves pose and particles")
  for id in step.textures:
   var color = player._layer_nodes[id].texture.get_image().get_pixel(0, 0)
   var expected = data.colors[step.textures[id]]
   check(absf(color.r-expected[0]) < 0.00001 and absf(color.g-expected[1]) < 0.00001 and absf(color.b-expected[2]) < 0.00001 and absf(color.a-expected[3]) < 0.00001, "Real decoded skin pixels " + id)
   image_color_checks += 1
 var before = player.get_layer_texture_ids()
 check(player.set_appearance("night", data.left) == ERR_DOES_NOT_EXIST, "Main-only appearance cannot leak into a child")
 check(player.set_appearance("normal", "missing") == ERR_DOES_NOT_EXIST, "Unknown preset root rejected")
 check(player.get_layer_texture_ids() == before and is_equal_approx(player.get_current_time(), 0.5), "Rejected skin change is atomic")
 check(player.list_appearances("missing").is_empty() and player.get_preset_type("missing").is_empty(), "Unknown scope getters are empty")
 for invalid in data.invalid:
  check(player.load_asset("res://" + invalid) == ERR_INVALID_DATA, "Malformed appearance owner rejected")
  check(player.get_layer_texture_ids() == before and is_equal_approx(player.get_current_time(), 0.5), "Malformed load preserves active nested skins")
 var report = {"passed":failures.is_empty(),"checks":checks,"failures":failures,"independent_character_instances":2,"skin_steps":data.steps.size(),"image_color_checks":image_color_checks,"vertices_compared":vertices,"max_vertex_error_px":max_error}
 var file = FileAccess.open("res://native-report.json", FileAccess.WRITE)
 file.store_string(JSON.stringify(report))
 file.close()
 print(JSON.stringify(report))
 player.queue_free()
 quit(0 if failures.is_empty() else 1)
`;

test('two references to one character preserve all skin sources and switch independently in native Godot',async t=>{
  const source=fixture('character');
  addImageNode(source,'joint',{src:png('#44cc66'),width:8,height:8,name:'Independent accessory'},34,42);
  source.textures.override={src:png('#eecc22'),width:8,height:8,name:'Accessory damage'};
  source.layers.at(-1).textureOverrides={damaged:'override'};
  const p=newAsset('scene','Two actors',128,64);
  addImageNode(p,'root',{src:png('#112233'),width:8,height:8,name:'Backdrop'},64,32);
  p.layers[0].appearanceLinked=true;p.textures.night={src:png('#334455'),width:8,height:8};p.appearances.night={name:'Night',texture:'night'};
  addSceneResource(p,source,{id:'actor'});
  const left=instantiateScene(p,'actor',{x:32,y:32,appearance:'damaged'}),right=instantiateScene(p,'actor',{x:96,y:32,appearance:'normal'});
  const before=structuredClone(p),files=await unzip((await exportGodot(p)).blob),runtime=fileJSON(files,'asset.motion.json');
  assert.deepEqual(p,before);assert.equal(runtime.bones.filter(n=>n.preset).length,3);
  const roots=Object.fromEntries(runtime.bones.filter(n=>n.preset).map(n=>[n.id,n.preset.type]));
  assert.deepEqual(roots,{root:'scene',[left]:'character',[right]:'character'});
  for(const id of [left,right]){
    const scoped=runtime.bones.find(n=>n.id===id),owned=runtime.layers.filter(l=>l.appearanceRoot===id);
    assert.deepEqual(Object.keys(scoped.preset.appearances),['normal','damaged']);assert.equal(owned.length,2);
    assert.ok(owned.some(l=>l.skin));assert.ok(owned.some(l=>l.textureOverrides?.damaged));
    for(const l of owned)assert.ok(runtime.textures[l.texture]);
  }
  assert.equal(runtime.bones.find(n=>n.id===left).preset.appearance,'damaged');
  assert.equal(runtime.bones.find(n=>n.id===right).preset.appearance,'normal');
  const imported=await importProjectFile({text:async()=>JSON.stringify(runtime)});
  assert.deepEqual(imported.layers,runtime.layers.map(l=>({...l,locked:false})));
  const expected={roots,left,right,steps:[],colors:{},invalid:[],vertices:Object.fromEntries(runtime.layers.map(l=>[l.id,getLayerVertices(runtime,samplePose(runtime,'idle',.5),l)]))};
  for(const [id,texture] of Object.entries(runtime.textures)){
    const image=await graphics.loadImage(texture.src),canvas=graphics.createCanvas(1,1),ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
    expected.colors[id]=[...ctx.getImageData(0,0,1,1).data].map(v=>v/255);
  }
  const editableRuntime=structuredClone(runtime);
  for(const change of [null,{root:left,appearance:'normal'},{root:left,appearance:'damaged'},{root:right,appearance:'damaged'},{root:'',appearance:'night'},{root:left,appearance:'normal'}]){
    if(change){if(change.root)editableRuntime.bones.find(n=>n.id===change.root).preset.appearance=change.appearance;else editableRuntime.appearance=change.appearance;}
    expected.steps.push({change,main:editableRuntime.appearance,left:editableRuntime.bones.find(n=>n.id===left).preset.appearance,right:editableRuntime.bones.find(n=>n.id===right).preset.appearance,
      textures:Object.fromEntries(editableRuntime.layers.map(l=>[l.id,getLayerTextureId(editableRuntime,l)]))});
  }
  const godot=process.env.GODOT_BIN||'godot',version=spawnSync(godot,['--version'],{encoding:'utf8',timeout:10000});
  if(version.error?.code==='ENOENT'){t.skip('Godot unavailable; editor export assertions completed');return;}
  assert.equal(version.status,0,version.stderr);const directory=await mkdtemp(path.join(os.tmpdir(),'atelier-preset-skins-'));
  try{
    for(const [name,bytes] of files){await mkdir(path.dirname(path.join(directory,name)),{recursive:true});await writeFile(path.join(directory,name),bytes);}
    for(const [index,change] of [data=>data.layers.find(l=>l.appearanceRoot===right).appearanceRoot=left,data=>data.bones.find(n=>n.id===left).preset.appearance='missing',data=>data.bones.find(n=>n.id===right).preset.appearances.damaged.texture='missing_texture'].entries()){
      const invalid=structuredClone(runtime);change(invalid);const name='invalid_'+index+'.json';expected.invalid.push(name);await writeFile(path.join(directory,name),JSON.stringify(invalid));
    }
    await writeFile(path.join(directory,'expected.json'),JSON.stringify(expected));await writeFile(path.join(directory,'check.gd'),independentSkinProbe);
    const run=spawnSync(godot,['--headless','--path',directory,'--script','res://check.gd'],{encoding:'utf8',timeout:30000});
    assert.equal(run.status,0,run.error?.message||run.stdout+'\n'+run.stderr);
    const report=JSON.parse(await readFile(path.join(directory,'native-report.json')));assert.equal(report.passed,true);assert.equal(report.vertices_compared,30);assert.equal(report.image_color_checks,30);
    t.diagnostic('Godot '+version.stdout.trim()+' · '+report.checks+' independent-skin checks · 6 skin states · 30 decoded texture-color checks · max geometry error '+report.max_vertex_error_px+' px');
  }finally{await rm(directory,{recursive:true,force:true});}
});

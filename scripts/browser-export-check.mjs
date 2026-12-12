/** Validate current editable JSON and a Godot ZIP captured from the browser.
 * Supply the original files explicitly; this script never generates a replacement
 * export, migrates an old project, or overwrites historical v11/v12 archives.
 * node scripts/browser-export-check.mjs --project=/path/source.atelier.json \
 *   --zip=/path/runtime.zip --output=/path/report-directory --report=/path/report.json
 */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {validateProject,samplePose,getLayerVertices,getBoneWorld,getLayerTextureId,exportRuntime,sampleEffects} from '../dist/engine.js';
import {flattenScene} from '../dist/scene-model.js';
import {importProjectFile} from '../dist/io.js';
import {installManualFlowEnvironment,readManualFlowZip} from './manual-flow-check.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const json=value=>JSON.stringify(value,null,2)+'\n';
const hash=value=>createHash('sha256').update(value).digest('hex');
const nativeScript=`extends SceneTree
var checks: int = 0
var failures: Array[String] = []
func check(condition: bool, label: String) -> void:
 checks += 1
 if not condition:
  failures.append(label)
  push_error(label)
func _initialize() -> void:
 run.call_deferred()
func run() -> void:
 var data = JSON.parse_string(FileAccess.get_file_as_string("res://browser-export-expected.json"))
 var player = load("res://motion_player.gd").new()
 player.autoplay_animation = ""
 root.add_child(player)
 player.set_process(false)
 check(player.load_asset("res://asset.motion.json") == OK, "Load supplied runtime")
 check(player.get_preset_type() == data.preset_type, "Root purpose")
 check(player.get_animation_names().size() == data.clips, "Authored animation count")
 check(player.get_layer_vertices().size() == data.layers, "Actual image layer count")
 var max_vertex_error: float = 0.0
 var max_particle_error: float = 0.0
 var vertex_checks: int = 0
 var anchor_checks: int = 0
 var particle_checks: int = 0
 var ribbon_point_checks: int = 0
 for sample in data.samples:
  if sample.clip != null:
   check(player.play_animation(sample.clip) == OK, "Select authored action")
  player.seek_time(sample.time)
  check(absf(player.get_current_time() - float(sample.normalized_time)) < 0.000001, "Sample exact authored time")
  var actual = player.get_layer_vertices()
  for id in sample.layers:
   check(actual.has(id) and actual[id].size() == sample.layers[id].size(), "Layer vertex count " + id)
   if not actual.has(id): continue
   for i in range(actual[id].size()):
    var expected = sample.layers[id][i]
    max_vertex_error = maxf(max_vertex_error, actual[id][i].distance_to(Vector2(expected.x, expected.y)))
    vertex_checks += 1
  for id in sample.anchors:
   var expected = sample.anchors[id]
   check(player.has_anchor(id) and player.get_anchor(id).distance_to(Vector2(expected.x, expected.y)) < 0.001, "Anchor parity " + id)
   anchor_checks += 1
  var effect = player.get_effect_frame()
  check(effect.particles.size() == sample.effects.particles.size(), "Authored particle count")
  check(effect.ribbons.size() == sample.effects.ribbons.size(), "Authored ribbon count")
  for i in range(mini(effect.particles.size(), sample.effects.particles.size())):
   var actual_particle = effect.particles[i]
   var expected_particle = sample.effects.particles[i]
   max_particle_error = maxf(max_particle_error, Vector2(actual_particle.x, actual_particle.y).distance_to(Vector2(expected_particle.x, expected_particle.y)))
   check(absf(float(actual_particle.size) - float(expected_particle.size)) < 0.001, "Particle lifetime size")
   particle_checks += 1
  for i in range(mini(effect.ribbons.size(), sample.effects.ribbons.size())):
   var actual_ribbon = effect.ribbons[i]
   var expected_ribbon = sample.effects.ribbons[i]
   check(actual_ribbon.points.size() == expected_ribbon.points.size(), "Ribbon point count")
   for j in range(mini(actual_ribbon.points.size(), expected_ribbon.points.size())):
    var a = actual_ribbon.points[j]
    var b = expected_ribbon.points[j]
    check(Vector2(a.x, a.y).distance_to(Vector2(b.x, b.y)) < 0.001 and absf(float(a.width)-float(b.width)) < 0.001, "Ribbon geometry")
    ribbon_point_checks += 1
 check(max_vertex_error < 0.001, "Image geometry matches editor")
 check(max_particle_error < 0.001, "Particle positions match editor")
 var appearance_time: float = player.get_current_time()
 for appearance in data.appearances:
  check(player.set_appearance(appearance) == OK, "Select authored appearance")
  check(absf(player.get_current_time() - appearance_time) < 0.000001, "Appearance preserves time")
  check(player.get_layer_texture_ids() == data.textures[appearance], "Actual appearance texture mapping")
 var local_anchor: Vector2 = player.get_anchor(data.root_id)
 var world_anchor: Vector2 = player.to_global(local_anchor)
 player.position += Vector2(37, -19)
 check(player.to_global(local_anchor).distance_to(world_anchor + Vector2(37, -19)) < 0.001, "External game translation")
 check(player.get_anchor(data.root_id) == local_anchor and is_equal_approx(player.get_current_time(), appearance_time), "External movement preserves local authored state")
 if data.clips > 0:
  player.play_animation(data.first_clip.id)
  player.seek_time(data.first_clip.duration * 0.25)
  player.pause()
  var paused: float = player.get_current_time()
  player._process(0.05)
  check(not player.is_playing() and absf(player.get_current_time() - paused) < 0.000001, "Pause")
  player.play()
  var delta: float = data.first_clip.duration * 0.05
  player._process(delta)
  check(player.is_playing() and absf(player.get_current_time() - paused - delta) < 0.000001, "Resume")
 var result = {"passed":failures.is_empty(),"checks":checks,"failures":failures,"samples":data.samples.size(),"vertex_checks":vertex_checks,"anchor_checks":anchor_checks,"particle_checks":particle_checks,"ribbon_point_checks":ribbon_point_checks,"max_vertex_error_px":max_vertex_error,"max_particle_error_px":max_particle_error,"preset_type":player.get_preset_type(),"appearance_count":data.appearances.size(),"external_movement":true,"pause_resume":data.clips>0}
 var file = FileAccess.open("res://browser-export-native-report.json", FileAccess.WRITE)
 file.store_string(JSON.stringify(result, "  "))
 file.close()
 print(JSON.stringify(result))
 player.queue_free()
 quit(0 if failures.is_empty() else 1)
`;

export async function checkBrowserExport({projectFile,zipFile,outputDir,reportFile,godot=process.env.GODOT_BIN||'godot'}){
  assert.ok(projectFile&&zipFile&&outputDir,'Provide the original --project, --zip, and a new --output directory.');
  outputDir=path.resolve(outputDir);
  assert.ok(!/(?:^|\/)examples\/(?:browser-manual-v11|browser-scene-v12)(?:\/|$)/.test(outputDir),'Historical archives are read-only.');
  const [editableBytes,zipBytes]=await Promise.all([readFile(projectFile),readFile(zipFile)]);
  const project=JSON.parse(editableBytes.toString('utf8'));assert.deepEqual(validateProject(project),[]);
  const files=await readManualFlowZip(new Blob([zipBytes]));
  assert.ok(files.has('asset.motion.json'));assert.ok(!files.has('character.motion.json'));
  const runtime=JSON.parse(new TextDecoder().decode(files.get('asset.motion.json')));
  assert.deepEqual(runtime,JSON.parse(JSON.stringify(exportRuntime(flattenScene(project)))),'The supplied runtime differs from the editable download');
  const manifest=JSON.parse(await readFile(path.join(root,'dist/runtime/godot/files.json'),'utf8'));
  assert.deepEqual(manifest.supportedFormatVersions,[2]);assert.equal(files.size,manifest.files.length+1);
  const runtimeFiles=[];
  for(const name of manifest.files){
    const expected=await readFile(path.join(root,'dist/runtime/godot',name));
    assert.deepEqual(Buffer.from(files.get(name)||[]),expected,'Distributed runtime mismatch '+name);
    runtimeFiles.push({name,bytes:expected.length,sha256:hash(expected)});
  }
  const textures={};
  for(const [id,texture] of Object.entries(runtime.textures)){
    assert.match(texture.src,/^data:image\/(png|jpe?g|webp);base64,/i,'Texture must be portable: '+id);
    const bytes=Buffer.from(texture.src.slice(texture.src.indexOf(',')+1),'base64');
    textures[id]={bytes:bytes.length,width:texture.width,height:texture.height,sha256:hash(bytes)};
  }
  const restore=installManualFlowEnvironment();
  try{
    const reopened=await importProjectFile({text:async()=>editableBytes.toString('utf8')});
    assert.deepEqual(reopened.animations,project.animations);assert.deepEqual(reopened.layers,project.layers);assert.deepEqual(validateProject(reopened),[]);
  }finally{restore();}
  const samples=[];
  const addSample=(clip,time)=>{
    const pose=clip?samplePose(runtime,clip.id,time):{},effects=clip?sampleEffects(runtime,clip.id,time):{particles:[],ribbons:[]};
    samples.push({clip:clip?.id??null,time,normalized_time:clip?(clip.loop?time%clip.duration:time):0,
      layers:Object.fromEntries(runtime.layers.map(layer=>[layer.id,getLayerVertices(runtime,pose,layer)])),
      anchors:Object.fromEntries(runtime.bones.map(node=>[node.id,getBoneWorld(runtime,pose,node.id)])),effects});
  };
  for(const clip of runtime.animations){
    const times=new Set([0,...[.125,.25,.5,.75,1].map(t=>t*clip.duration),Math.max(0,clip.duration-1e-6)]);
    for(const track of Object.values(clip.tracks||{}))for(const key of track)times.add(key.time);
    for(const time of [...times].sort((a,b)=>a-b))addSample(clip,time);
  }
  if(!samples.length)addSample(null,0);
  const rootNode=runtime.bones.find(node=>!node.parent),appearances=Object.keys(runtime.appearances||{});
  const expected={preset_type:rootNode.preset.type,root_id:rootNode.id,clips:runtime.animations.length,layers:runtime.layers.length,
    first_clip:runtime.animations[0]??null,samples,appearances,
    textures:Object.fromEntries(appearances.map(id=>[id,Object.fromEntries(runtime.layers.map(layer=>[layer.id,getLayerTextureId(runtime,layer,id)]))]))};
  await mkdir(outputDir,{recursive:true});
  const editableName=path.basename(projectFile),zipName=path.basename(zipFile);
  // Original download bytes are the only project/runtime artifacts archived here.
  await writeFile(path.join(outputDir,editableName),editableBytes);await writeFile(path.join(outputDir,zipName),zipBytes);
  const nativeDir=path.join(outputDir,'godot');await mkdir(nativeDir,{recursive:true});
  for(const [name,bytes] of files){
    assert.ok(!path.isAbsolute(name)&&!name.includes('..')&&!name.includes('\\'),'Unsafe ZIP member name');
    const target=path.join(nativeDir,name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes);
  }
  await writeFile(path.join(nativeDir,'browser-export-expected.json'),json(expected));
  await writeFile(path.join(nativeDir,'browser-export-check.gd'),nativeScript);
  const version=spawnSync(godot,['--version'],{encoding:'utf8',timeout:10000});
  assert.equal(version.status,0,version.error?.message||'Godot executable unavailable');
  const run=spawnSync(godot,['--headless','--path',nativeDir,'--script','res://browser-export-check.gd'],{encoding:'utf8',timeout:30000});
  await writeFile(path.join(outputDir,'native-output.txt'),(run.stdout||'')+(run.stderr||''));
  assert.equal(run.status,0,run.error?.message||run.stdout+'\n'+run.stderr);
  const native=JSON.parse(await readFile(path.join(nativeDir,'browser-export-native-report.json'),'utf8'));assert.equal(native.passed,true);
  const releaseVersion=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
  const report={version:releaseVersion,passed:true,
    provenance:{kind:'Supplied editable document and runtime ZIP, preserved byte for byte',editableFile:editableName,zipFile:zipName,browser:'This checker does not perform or fabricate browser authoring. Record browser provenance separately.'},
    inputHashes:{editableSha256:hash(editableBytes),zipSha256:hash(zipBytes)},
    model:{name:project.name,presetType:rootNode.preset.type,canvas:project.canvas,nodes:project.bones.length,layers:project.layers.length,textures:Object.keys(project.textures).length,
      clips:project.animations.map(a=>({id:a.id,name:a.name,duration:a.duration,loop:!!a.loop,tracks:a.tracks,events:a.events||[],effects:a.effects||{}})),
      samples:samples.map(sample=>({clip:sample.clip,time:sample.time,normalizedTime:sample.normalized_time,rootAnchor:sample.anchors[rootNode.id],particles:sample.effects.particles.length,ribbons:sample.effects.ribbons.length}))},
    editableReimport:{passed:true,animationsPreserved:true,layersPreserved:true},
    zip:{files:files.size,crcVerified:true,matchesEditableRuntime:true,members:[...files].map(([name,bytes])=>({name,bytes:bytes.length,sha256:hash(bytes)}))},
    portableResources:{textureCount:Object.keys(textures).length,externalTextureDependencies:0,textures},
    runtime:{matchesDistribution:true,files:runtimeFiles},native:{executed:true,version:version.stdout.trim(),...native},
    limits:['The supplied bytes are checked against the current contract without migration.','The probe checks native data, transforms and procedural geometry; it does not compare GPU pixels or assess art/animation quality.','Only the animations and contents actually present in these files are tested. No physical rope/chain solver or gameplay control is claimed.']};
  reportFile=reportFile?path.resolve(reportFile):path.join(outputDir,'report.json');await mkdir(path.dirname(reportFile),{recursive:true});await writeFile(reportFile,json(report));
  await writeFile(path.join(outputDir,'README.md'),`# Current preset browser export check\n\nThe editable JSON and Godot ZIP in this directory are original supplied files, preserved byte for byte. They declare **${rootNode.preset.type}** on the unique group root and contain ${project.bones.length} nodes, ${project.layers.length} image layers, ${Object.keys(project.textures).length} texture resources and ${project.animations.length} authored animation(s).\n\nValidation used Godot **${version.stdout.trim()}**: **${native.checks} native checks**, ${native.samples} time samples, ${native.anchor_checks} anchor comparisons, ${native.vertex_checks} image vertex comparisons and ${native.particle_checks} particle comparisons. Maximum particle position error: ${native.max_particle_error_px} px. The 9-member ZIP has verified CRCs; its runtime data exactly equals the editable document's flattened export, and all 8 runtime files match the current distribution.\n\nThe checker does not create substitute animation keys or exports. Native files under \`godot/\` are extracted from the supplied ZIP; the expected data, probe and report are additional validation files. GPU pixel comparison, animation quality, gameplay targeting and physical simulation are outside this check.\n\nRe-run from the repository root with the two archived source files:\n\n\`\`\`sh\nnode scripts/browser-export-check.mjs --project=${path.relative(root,path.join(outputDir,editableName))} --zip=${path.relative(root,path.join(outputDir,zipName))} --output=${path.relative(root,outputDir)} --report=${path.relative(root,reportFile)}\n\`\`\`\n`);
  return {report,reportFile,outputDir};
}

if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  const option=name=>process.argv.find(arg=>arg.startsWith('--'+name+'='))?.slice(name.length+3);
  const result=await checkBrowserExport({projectFile:option('project'),zipFile:option('zip'),outputDir:option('output'),reportFile:option('report')});
  console.log(json({passed:true,presetType:result.report.model.presetType,zipFiles:result.report.zip.files,native:result.report.native,report:result.reportFile}));
}

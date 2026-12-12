/**
 * Reproducible authoring-to-runtime acceptance fixture.
 * The input art is newly drawn geometric test data, not user artwork or a
 * bundled, already-animated example. UI gestures are verified separately.
 */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createSourceLayerProject,splitLayerByPolygon} from '../dist/source-layers.js';
import {quickRigRows,planQuickRig} from '../dist/quick-rig.js';
import {gradientSkin} from '../dist/skin-weights.js';
import {validateProject,renderCharacter,samplePose,getLayerVertices,getBoneWorld,getLayerTextureId} from '../dist/engine.js';
import {downloadProject,importProjectFile,exportGodot} from '../dist/io.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const require=createRequire(import.meta.url);
let graphics;
try {graphics=require('@napi-rs/canvas');}
catch(error) {
  if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;
  graphics=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'@napi-rs/canvas'));
}
const W=320,H=480;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const rect=(x,y,w,h)=>[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];
const specs=[
  {id:'head',name:'头部',box:[120,60,82,84],pivot:[160,140],tip:[160,78],parent:'body'},
  {id:'body',name:'胸腔',box:[118,147,84,138],pivot:[160,277],tip:[160,154],parent:'root'},
  {id:'arm_l',name:'左上臂',box:[82,155,37,108],pivot:[102,166],tip:[102,250],parent:'body'},
  {id:'arm_r',name:'右上臂',box:[204,155,35,108],pivot:[221,166],tip:[221,250],parent:'body'},
  {id:'hem',name:'衣摆',box:[93,289,134,83],pivot:[160,296],tip:[160,360],parent:'root'},
  {id:'leg_l',name:'左小腿',box:[122,373,36,86],pivot:[140,380],tip:[140,450],parent:'root'},
  {id:'leg_r',name:'右小腿',box:[166,373,35,86],pivot:[184,380],tip:[184,450],parent:'root'},
  {id:'sword',name:'长剑',box:[240,96,51,267],pivot:[263,342],tip:[263,105],parent:'arm_r'}
];

export function installManualFlowEnvironment(){
  const original={document:globalThis.document,Image:globalThis.Image,fetch:globalThis.fetch,
    create:URL.createObjectURL,revoke:URL.revokeObjectURL,setTimeout:globalThis.setTimeout};
  const urls=new Map();
  globalThis.Image=graphics.Image;
  globalThis.document={baseURI:'https://manual-flow.test/',body:{appendChild(){}},createElement(tag){
    if(tag==='canvas')return graphics.createCanvas(1,1);
    assert.equal(tag,'a');return {style:{},click(){},remove(){}};
  }};
  URL.createObjectURL=blob=>{const key='blob:manual-flow-'+urls.size;urls.set(key,blob);return key;};
  URL.revokeObjectURL=key=>urls.delete(key);
  globalThis.setTimeout=(fn,delay,...args)=>{const timer=original.setTimeout(fn,delay,...args);if(delay===60000)timer.unref();return timer;};
  globalThis.fetch=async input=>{
    const url=new URL(input),allowed=new URL('../dist/runtime/godot/',import.meta.url);
    assert.ok(url.href.startsWith(allowed.href),'Unexpected network fetch '+url.href);
    const bytes=await readFile(url);
    return new Response(bytes,{headers:{'Content-Type':url.pathname.endsWith('.json')?'application/json':'text/plain'}});
  };
  return ()=>{
    for(const key of ['document','Image','fetch'])if(original[key]===undefined)delete globalThis[key];else globalThis[key]=original[key];
    URL.createObjectURL=original.create;URL.revokeObjectURL=original.revoke;globalThis.setTimeout=original.setTimeout;
  };
}

/** All three images are independently drawn from geometric specifications. */
export function drawManualFlowArt(damage=0){
  const c=graphics.createCanvas(W,H),g=c.getContext('2d');
  const shape=(points,fill,stroke='#c4b798')=>{
    g.beginPath();points.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();
    g.fillStyle=fill;g.fill();g.lineWidth=3;g.strokeStyle=stroke;g.stroke();
  };
  g.fillStyle='#e6dac2';g.beginPath();g.ellipse(160,105,30,33,0,0,Math.PI*2);g.fill();
  shape([[133,91],[140,77],[180,77],[190,91],[184,101],[136,101]],'#3a4557');
  g.fillStyle='#202935';g.fillRect(140,111,40,6);
  shape([[126,153],[194,153],[196,265],[181,278],[139,278],[124,265]],'#4a526f');
  shape([[149,175],[171,175],[178,207],[160,227],[142,207]],'#b79c63');
  for(const x of [90,210]){
    shape([[x,166],[x+22,166],[x+22,247],[x+15,254],[x,247]],'#4a526f');
    g.fillStyle='#c7af77';g.fillRect(x+2,227,18,10);
  }
  shape([[115,296],[205,296],[219,363],[101,363]],'#51425f');
  g.strokeStyle='#bda371';g.lineWidth=4;g.beginPath();g.moveTo(160,299);g.lineTo(160,358);g.stroke();
  for(const x of [130,173]){
    shape([[x,380],[x+21,380],[x+21,448],[x-3,448],[x-3,435]],'#323d4e');
  }
  shape([[263,103],[269,118],[269,309],[257,309],[257,118]],'#b2c3c8');
  shape([[244,314],[282,314],[282,321],[244,321]],'#bc9f63');
  shape([[258,325],[268,325],[268,350],[258,350]],'#413648');
  if(damage){
    g.strokeStyle='#171e2b';g.lineWidth=damage===1?4:7;g.beginPath();g.moveTo(139,168);g.lineTo(164,192);g.lineTo(151,216);g.lineTo(178,250);g.stroke();
    g.globalCompositeOperation='destination-out';
    shape([[199,331],[211,342],[199,362],[185,363]],'#fff','#fff');
    if(damage===2){
      shape([[173,151],[198,151],[198,183],[184,190],[176,174]],'#fff','#fff');
      shape([[101,346],[130,352],[145,365],[98,366]],'#fff','#fff');
      g.fillRect(210,199,11,20);
    }
    g.globalCompositeOperation='source-over';
  }
  return c;
}

export async function manualFlowImages(project){
  return Object.fromEntries(await Promise.all(Object.entries(project.textures).map(async([id,t])=>[id,await graphics.loadImage(t.src)])));
}
function render(project,images,{appearance='normal',clip=null,time=0}={}){
  const canvas=graphics.createCanvas(W,H),g=canvas.getContext('2d');
  renderCharacter(g,project,clip?samplePose(project,clip,time):{},null,{textureImages:images,appearance,drawBones:false,fallback:false});
  return canvas;
}
function pixelDifference(a,b){
  const x=a.getContext('2d').getImageData(0,0,W,H).data,y=b.getContext('2d').getImageData(0,0,W,H).data;
  let pixels=0,maxAlpha=0,maxPremultiplied=0;
  for(let i=0;i<x.length;i+=4){let differs=false;maxAlpha=Math.max(maxAlpha,Math.abs(x[i+3]-y[i+3]));
    for(let k=0;k<3;k++){const delta=Math.abs(x[i+k]*x[i+3]-y[i+k]*y[i+3])/255;maxPremultiplied=Math.max(maxPremultiplied,delta);if(delta)differs=true;}
    if(differs||x[i+3]!==y[i+3])pixels++;
  }
  return {pixels,maxAlpha,maxPremultiplied};
}
function alphaSum(canvas){const rgba=canvas.getContext('2d').getImageData(0,0,W,H).data;let sum=0;for(let i=3;i<rgba.length;i+=4)sum+=rgba[i];return sum;}
const key=(time,rotation=0,x=0,y=0)=>({time,rotation,x,y,sx:1,sy:1,opacity:1,easing:'smooth'});

export async function buildManualFlowFixture(){
  const restore=installManualFlowEnvironment();
  try{
    const art={normal:drawManualFlowArt(0),light:drawManualFlowArt(1),heavy:drawManualFlowArt(2)};
    let project=createSourceLayerProject({src:art.normal.toDataURL('image/png'),width:W,height:H,name:'工坊守卫 · 新图制作验收'});
    project.id='manual_flow_current';project.bones.find(node=>!node.parent).preset.type='character';
    for(const id of ['light','heavy']){project.textures[id]={src:art[id].toDataURL('image/png'),width:W,height:H,name:id==='light'?'轻损原图':'重损原图'};project.appearances[id]={name:id==='light'?'轻度战损':'重度战损',texture:id};}
    project.layers[0].appearanceLinked=true;
    const stages={source:structuredClone(project)};
    let remaining='source';const partIds={};
    for(const spec of specs){
      const result=await splitLayerByPolygon(project,remaining,rect(...spec.box),await manualFlowImages(project),{name:spec.name,newBone:false});
      project=result.project;remaining=result.remainderLayerId;partIds[spec.id]=result.selectedLayerId;
    }
    assert.equal(remaining,null,'Every visible source pixel must have a part.');
    const images=await manualFlowImages(project),preservation={};
    for(const appearance of Object.keys(art)){
      preservation[appearance]=pixelDifference(art[appearance],render(project,images,{appearance}));
      assert.equal(preservation[appearance].pixels,0,'Split changed source pixels in '+appearance);
    }
    stages.split=structuredClone(project);
    const rows=quickRigRows(project,images),boneIds={};
    for(const spec of specs){const row=rows.find(r=>r.layerId===partIds[spec.id]);row.checked=true;boneIds[spec.id]=row.id;}
    for(const spec of specs){const row=rows.find(r=>r.layerId===partIds[spec.id]);row.draft={x:spec.pivot[0],y:spec.pivot[1],tipX:spec.tip[0],tipY:spec.tip[1],parent:boneIds[spec.parent]||spec.parent};}
    Object.assign(project,planQuickRig(project,rows));
    project.bones[0].name='整体根节点';
    const cloth=project.layers.find(l=>l.id===partIds.hem);
    cloth.skin=gradientSkin(cloth,4,4,'root','down',.16,.88);
    stages.bound=structuredClone(project);
    const track=(id,keys)=>[boneIds[id],keys];
    project.animations=[
      {id:'idle',name:'待机',duration:2,loop:true,events:[],tracks:Object.fromEntries([
        track('body',[key(0,-.5),key(1,.8,0,-2),key(2,-.5)]),
        track('head',[key(0,.7),key(1.1,-.5),key(2,.7)]),
        track('hem',[key(0,-1.4),key(1.15,1.5),key(2,-1.4)])])},
      {id:'attack_01',name:'普攻一 · 横斩',duration:.8,loop:false,events:[{time:.28,name:'hit_01'},{time:.6,name:'combo_open'}],tracks:Object.fromEntries([
        track('body',[key(0),key(.17,-5,-3),key(.28,8,6),key(.55,3,2),key(.8)]),
        track('arm_r',[key(0),key(.17,-25),key(.28,65),key(.55,20),key(.8)]),
        track('sword',[key(0),key(.17,-8),key(.28,25),key(.55,8),key(.8)]),
        track('hem',[key(0),key(.24,-5),key(.43,5),key(.8)])])},
      {id:'attack_02',name:'普攻二 · 回斩',duration:.95,loop:false,events:[{time:.34,name:'hit_02'},{time:.72,name:'recovery'}],tracks:Object.fromEntries([
        track('body',[key(0),key(.19,6,3),key(.34,-8,-6),key(.68,-2,-2),key(.95)]),
        track('arm_r',[key(0),key(.19,40),key(.34,-50),key(.68,-14),key(.95)]),
        track('sword',[key(0),key(.19,20),key(.34,-20),key(.68,-5),key(.95)]),
        track('hem',[key(0),key(.3,4),key(.51,-5),key(.95)])])},
      {id:'hit',name:'受击',duration:.65,loop:false,events:[{time:.11,name:'hurt_peak'}],tracks:Object.fromEntries([
        track('body',[key(0),key(.11,-10,-7),key(.3,-4,-3),key(.48,1,1),key(.65)]),
        track('head',[key(0),key(.16,8),key(.38,-3),key(.65)]),
        track('hem',[key(0),key(.2,7),key(.45,-3),key(.65)])])}
    ];
    project.creation.motionStatus='authored';project.selectedBone=boneIds.body;project.selectedLayer=partIds.body;
    assert.deepEqual(validateProject(project),[]);
    const alpha=Object.fromEntries(Object.entries(art).map(([id,c])=>[id,alphaSum(c)]));
    assert.ok(alpha.normal>alpha.light&&alpha.light>alpha.heavy,'Damage variants must contain real missing pixels.');
    return {project,stages,art,partIds,boneIds,preservation,alpha};
  }finally{restore();}
}

function crc32(data){let n=0xffffffff;for(const b of data){n^=b;for(let k=0;k<8;k++)n=(n>>>1)^((n&1)?0xedb88320:0);}return(n^0xffffffff)>>>0;}
export async function readManualFlowZip(blob){
  const bytes=new Uint8Array(await blob.arrayBuffer()),v=new DataView(bytes.buffer),files=new Map();let offset=0;
  while(v.getUint32(offset,true)===0x04034b50){
    assert.equal(v.getUint16(offset+8,true),0);const size=v.getUint32(offset+18,true),nameLength=v.getUint16(offset+26,true),extra=v.getUint16(offset+28,true),start=offset+30+nameLength+extra;
    const name=new TextDecoder().decode(bytes.subarray(offset+30,offset+30+nameLength)),data=bytes.slice(start,start+size);
    assert.ok(!files.has(name));assert.equal(crc32(data),v.getUint32(offset+14,true),'ZIP CRC mismatch '+name);files.set(name,data);offset=start+size;
  }
  assert.equal(v.getUint32(offset,true),0x02014b50);assert.equal(v.getUint32(bytes.length-22,true),0x06054b50);assert.equal(v.getUint16(bytes.length-12,true),files.size);
  return files;
}

export async function roundTripManualFlow(fixture){
  const restore=installManualFlowEnvironment();
  try{
    const {project}=fixture,before=JSON.stringify(project),editable=await downloadProject(project);
    const restored=await importProjectFile({text:()=>editable.blob.text()});
    assert.deepEqual(validateProject(restored),[]);assert.deepEqual(restored.animations,project.animations);
    const godot=await exportGodot(restored),files=await readManualFlowZip(godot.blob);
    const runtime=JSON.parse(new TextDecoder().decode(files.get('asset.motion.json')));
    assert.equal(runtime.format,'atelier-motion-runtime');assert.equal(runtime.animations.length,4);
    const importedRuntime=await importProjectFile({text:async()=>JSON.stringify(runtime)});
    assert.deepEqual(validateProject(importedRuntime),[]);
    const samples=[];let vertexComparisons=0;
    for(const clip of project.animations)for(const time of [0,clip.duration*.19,clip.duration*.49,clip.duration*.81,clip.duration]){
      const p=samplePose(project,clip.id,time),q=samplePose(restored,clip.id,time),r=samplePose(importedRuntime,clip.id,time);
      assert.deepEqual(q,p);assert.deepEqual(r,p);
      const layers=Object.fromEntries(project.layers.map(layer=>[layer.id,getLayerVertices(project,p,layer)]));
      for(const layer of project.layers){assert.deepEqual(getLayerVertices(restored,q,layer.id),layers[layer.id]);vertexComparisons+=layers[layer.id].length;}
      samples.push({clip:clip.id,time,layers,anchors:Object.fromEntries(project.bones.map(b=>[b.id,getBoneWorld(project,p,b.id)]))});
    }
    const expectedTextures=Object.fromEntries(['normal','light','heavy'].map(id=>[id,Object.fromEntries(project.layers.map(l=>[l.id,getLayerTextureId(project,l,id)]))]));
    assert.notDeepEqual(expectedTextures.normal,expectedTextures.light);assert.notDeepEqual(expectedTextures.light,expectedTextures.heavy);
    const sprite=await readFile(new URL('../dist/runtime/godot/motion_player.gd',import.meta.url));
    assert.deepEqual(Buffer.from(files.get('motion_player.gd')),sprite,'Runtime bytes differ from the distributed player.');
    assert.ok(Object.values(runtime.textures).every(t=>t.src.startsWith('data:image/png;base64,')));
    assert.equal(JSON.stringify(project),before,'Round trip mutated the source project.');
    return {editable,godot,files,runtime,samples,expectedTextures,vertexComparisons};
  }finally{restore();}
}

const nativeScript=`extends SceneTree
var checks: int = 0
var failures: Array[String] = []
var events: Array[String] = []
var finished: Array[String] = []
func check(condition: bool, label: String) -> void:
 checks += 1
 if not condition:
  failures.append(label)
  push_error(label)
func _initialize() -> void:
 run.call_deferred()
func run() -> void:
 var data = JSON.parse_string(FileAccess.get_file_as_string("res://manual-flow-expected.json"))
 var player = load("res://motion_player.gd").new()
 player.autoplay_animation = ""
 root.add_child(player)
 player.set_process(false)
 player.animation_event.connect(func(event_name, _clip, _time): events.append(event_name))
 player.animation_finished.connect(func(clip): finished.append(clip))
 check(player.load_asset("res://asset.motion.json") == OK, "Load exported runtime")
 check(player.get_animation_names().size() == 4, "Four independent authored actions")
 var max_vertex_error: float = 0.0
 var vertex_checks: int = 0
 var anchor_checks: int = 0
 for sample in data.samples:
  check(player.play_animation(sample.clip) == OK, "Play " + sample.clip)
  player.seek_time(sample.time)
  var actual = player.get_layer_vertices()
  for id in sample.layers:
   check(actual.has(id) and actual[id].size() == sample.layers[id].size(), "Layer vertex count " + id)
   if not actual.has(id): continue
   for i in range(actual[id].size()):
    var expected = sample.layers[id][i]
    var distance: float = actual[id][i].distance_to(Vector2(expected.x, expected.y))
    max_vertex_error = maxf(max_vertex_error, distance)
    vertex_checks += 1
  for id in sample.anchors:
   check(player.has_anchor(id), "Known node anchor " + id)
   var expected = sample.anchors[id]
   check(player.get_anchor(id).distance_to(Vector2(expected.x, expected.y)) < 0.001, "Anchor parity " + id)
   anchor_checks += 1
 check(max_vertex_error < 0.001, "JavaScript/Godot vertex parity")
 player.play_animation("attack_01")
 player.seek_time(0.21)
 for appearance in ["normal", "light", "heavy"]:
  check(player.set_appearance(appearance) == OK, "Set " + appearance)
  check(absf(player.get_current_time() - 0.21) < 0.000001, "Appearance preserves playback time")
  check(player.get_layer_texture_ids() == data.textures[appearance], "Actual texture IDs " + appearance)
 player.set_appearance("normal")
 events.clear()
 player.play_animation("attack_01")
 player._process(0.3)
 check(events == ["hit_01"], "First attack event")
 player._process(0.6)
 check(events == ["hit_01", "combo_open"], "First attack event order")
 check(finished.has("普攻一 · 横斩"), "First attack finished")
 events.clear()
 player.play_animation("attack_02")
 player._process(0.4)
 check(events == ["hit_02"], "Second attack event")
 player.play_animation("hit")
 player.seek_time(0.2)
 player.pause()
 var paused: float = player.get_current_time()
 player._process(0.2)
 check(absf(player.get_current_time() - paused) < 0.000001, "Pause preserves time")
 player.play()
 player._process(0.1)
 check(player.get_current_time() > paused, "Resume advances time")
 var local_anchor: Vector2 = player.get_anchor(data.body)
 player.position = Vector2(100, 50)
 check(player.get_anchor(data.body).distance_to(local_anchor) < 0.000001, "World movement preserves authored local geometry")
 check(player.to_global(local_anchor).distance_to(local_anchor + Vector2(100,50)) < 0.001, "Game controls world transform")
 var result = {"passed": failures.is_empty(), "checks": checks, "failures": failures, "samples": data.samples.size(), "vertex_checks": vertex_checks, "anchor_checks": anchor_checks, "max_vertex_error_px": max_vertex_error}
 var file = FileAccess.open("res://manual-flow-native-report.json", FileAccess.WRITE)
 file.store_string(JSON.stringify(result, "  "))
 file.close()
 print(JSON.stringify(result))
 player.queue_free()
 quit(0 if failures.is_empty() else 1)
`;

export async function runManualFlowCheck({outputDir=path.join(root,'examples/manual-flow-v13'),godot=process.env.GODOT_BIN||'godot',native=true}={}){
  const fixture=await buildManualFlowFixture(),roundtrip=await roundTripManualFlow(fixture);
  await mkdir(outputDir,{recursive:true});
  const saveJSON=(name,value)=>writeFile(path.join(outputDir,name),JSON.stringify(value,null,2)+'\n');
  for(const [id,canvas] of Object.entries(fixture.art))await writeFile(path.join(outputDir,`${id}.png`),canvas.toBuffer('image/png'));
  for(const [id,p] of Object.entries(fixture.stages))await saveJSON(`${id}.atelier.json`,p);
  await writeFile(path.join(outputDir,'manual-flow.atelier.json'),Buffer.from(await roundtrip.editable.blob.arrayBuffer()));
  await writeFile(path.join(outputDir,'manual-flow-godot.zip'),Buffer.from(await roundtrip.godot.blob.arrayBuffer()));
  const nativeDir=path.join(outputDir,'godot');await mkdir(nativeDir,{recursive:true});
  for(const [name,bytes] of roundtrip.files){await mkdir(path.dirname(path.join(nativeDir,name)),{recursive:true});await writeFile(path.join(nativeDir,name),bytes);}
  await writeFile(path.join(nativeDir,'manual-flow-check.gd'),nativeScript);
  await writeFile(path.join(nativeDir,'manual-flow-expected.json'),JSON.stringify({samples:roundtrip.samples,textures:roundtrip.expectedTextures,body:fixture.boneIds.body}));
  const restore=installManualFlowEnvironment();
  try{
    const images=await manualFlowImages(fixture.project);
    await writeFile(path.join(outputDir,'preview-normal.png'),render(fixture.project,images,{clip:'idle',time:1}).toBuffer('image/png'));
    await writeFile(path.join(outputDir,'preview-heavy.png'),render(fixture.project,images,{clip:'hit',time:.11,appearance:'heavy'}).toBuffer('image/png'));
  }finally{restore();}
  let nativeReport={executed:false};
  if(native){
    const proc=spawnSync(godot,['--headless','--path',nativeDir,'--script','res://manual-flow-check.gd'],{encoding:'utf8',timeout:60000});
    await writeFile(path.join(outputDir,'native-output.txt'),(proc.stdout||'')+(proc.stderr||''));
    if(proc.error||proc.status!==0)throw Error('Godot acceptance failed: '+(proc.error?.message||proc.stdout+'\n'+proc.stderr));
    nativeReport={executed:true,...JSON.parse(await readFile(path.join(nativeDir,'manual-flow-native-report.json'),'utf8'))};
  }
  const report={version:'0.13.0',fixture:'New geometric guard artwork, created for technical acceptance; not a bundled animation or user art.',
    methods:{authoring:'Production source splitting, quick-rig plan, gradient skin and hand-authored keyframes.',portability:'Production editable JSON download/import and actual Godot ZIP export with CRC checks.',browser:'Not exercised by this script. Native UI interactions must be recorded separately.'},
    passed:true,sourceSize:[W,H],visibleLayers:fixture.project.layers.filter(l=>l.visible!==false).length,nodes:fixture.project.bones.length,clips:fixture.project.animations.map(a=>a.id),appearances:Object.keys(fixture.art),
    sourcePixelPreservation:fixture.preservation,damageAlphaSum:fixture.alpha,editableSamples:roundtrip.samples.length,roundTripVertexComparisons:roundtrip.vertexComparisons,
    portableTextureCount:Object.keys(roundtrip.runtime.textures).length,zipFiles:roundtrip.files.size,runtimePlayerSha256:hash(roundtrip.files.get('motion_player.gd')),native:nativeReport,
    limits:['Geometric fixture only: no anatomy, art direction, seam quality or professional animation judgement.','Scripted production-module calls do not prove the discoverability or speed of browser editing.','No change to runtime format or player implementation.']};
  await saveJSON('report.json',report);return {report,outputDir};
}

if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  const args=process.argv.slice(2),dir=args.find(a=>!a.startsWith('--'));
  const result=await runManualFlowCheck({...(dir?{outputDir:path.resolve(dir)}:{}),native:!args.includes('--skip-native')});
  console.log(JSON.stringify(result.report,null,2));
}

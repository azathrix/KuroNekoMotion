// Rebuild the self-contained game-side sample and validate it in real Godot.
// No browser mocks or source rewriting are involved in the native checks.
import {readFile,writeFile,mkdir,copyFile,access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {newAsset,addNode,addImageNode} from '../dist/asset-model.js';
import {gradientSkin} from '../dist/skin-weights.js';
import {exportRuntime,validateProject,samplePose,getBoneWorld,getLayerVertices,sampleEffects} from '../dist/engine.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const template=path.join(root,'examples/game-consumer-v14');
const outputArgument=process.argv.find(value=>value.startsWith('--output='))?.slice('--output='.length);
const target=path.resolve(outputArgument||template);
const json=async(name,value)=>writeFile(path.join(target,name),JSON.stringify(value,null,2)+'\n');
await mkdir(target,{recursive:true});
// Preserve the previous release's evidence. A new output uses the same game
// integration source and regenerates its assets/player/expectations separately.
if(target!==template){
  const exists=async name=>{try{await access(path.join(target,name));return true;}catch(error){if(error.code==='ENOENT')return false;throw error;}};
  // The source download may include only the current example. Once the target
  // contains its game code, regeneration has no dependency on an older bundle.
  for(const name of ['project.godot','game_scene.tscn','game_consumer.gd','consumer_check.gd'])
    if(!await exists(name))await copyFile(path.join(template,name),path.join(target,name));
  if(!await exists('README.md')){
    const targetName=path.relative(root,target).split(path.sep).join('/');
    const readme=(await readFile(path.join(template,'README.md'),'utf8'))
      .replaceAll('examples/game-consumer-v14',targetName)
      .replace('node scripts/check-game-consumer-v14.mjs\n','node scripts/check-game-consumer-v14.mjs --output='+targetName+'\n');
    await writeFile(path.join(target,'README.md'),readme);
  }
}

const hero=JSON.parse(await readFile(path.join(root,'dist/assets/layered/project.json'),'utf8'));
hero.id='game_consumer_character_v14';hero.name='Game consumer · character';
delete hero.asset;
delete hero.appearances.light;
for(const layer of hero.layers)delete layer.textureOverrides?.light;
const used=new Set([...Object.values(hero.appearances).map(v=>v.texture),...hero.layers.flatMap(l=>[l.texture,...Object.values(l.textureOverrides||{})])].filter(Boolean));
for(const [id,texture] of Object.entries(hero.textures)){
  if(!used.has(id)){delete hero.textures[id];continue;}
  if(!texture.src.startsWith('data:'))texture.src='data:image/png;base64,'+(await readFile(path.join(root,'dist',texture.src))).toString('base64');
}
hero.bones.find(n=>!n.parent).setupTransform={x:12,y:-6,rotation:.75,sx:1.02,sy:.98};
const sword=hero.bones.find(n=>n.id==='sword');
addNode(hero,'anchor','sword','Weapon tip','weapon_tip',sword.tipX,sword.tipY);
addNode(hero,'anchor','chest','Hit target','target_point',545,495);

const projectile=newAsset('effect','Game consumer · flying light',128,128,undefined,{rootKind:'group'});
projectile.id='game_consumer_projectile_v14';
Object.assign(projectile.bones[0],{x:0,y:0,tipX:20,tipY:0,setupTransform:{x:2,y:-3,rotation:11,sx:1.1,sy:.9}});
const core=addNode(projectile,'emitter','root','Light core','core',0,0);
Object.assign(core.emitter,{space:'local',rate:48,burst:8,life:.22,speed:16,direction:180,spread:80,radius:2,size:26,endSize:5,color:'#fff0ce',endColor:'#d99e5a',opacity:.85,gravityY:0});
const sparks=addNode(projectile,'emitter','root','Local sparks','sparks',0,0);
Object.assign(sparks.emitter,{space:'local',rate:38,burst:0,life:.28,speed:82,direction:180,spread:60,radius:3,size:7,endSize:0,color:'#f6b778',endColor:'#a45c67',gravityY:0,shape:'spark'});
sparks.setupTransform={x:-5,y:0,rotation:-6,sx:1.2,sy:.8};
projectile.animations=[{id:'flight',name:'Flight',duration:10,loop:true,tracks:{root:[{time:0,rotation:-4},{time:.5,rotation:4,easing:'smooth'},{time:1,rotation:-4}]},events:[],effects:{core:[{start:0,end:10}],sparks:[{start:0,end:10}]}}];

const impact=newAsset('effect','Game consumer · impact burst',192,192,undefined,{rootKind:'group'});
impact.id='game_consumer_impact_v14';
Object.assign(impact.bones[0],{x:0,y:0,tipX:0,tipY:24,setupTransform:{x:6,y:-4,rotation:-9,sx:1.12,sy:.85}});
const flash=addNode(impact,'emitter','root','Impact flash','flash',0,0);
Object.assign(flash.emitter,{rate:0,burst:8,life:.24,speed:35,spread:360,direction:0,gravityY:0,radius:2,size:70,endSize:0,opacity:.75,color:'#fff1dc',endColor:'#f4aa73',space:'asset'});
const burst=addNode(impact,'emitter','root','Impact sparks','burst',0,0);
Object.assign(burst.emitter,{rate:0,burst:32,life:.6,speed:170,speedRandom:.45,spread:360,direction:0,gravityY:200,radius:2,size:9,endSize:0,shape:'spark',color:'#ffe8c6',endColor:'#e06c5d'});
impact.animations=[{id:'burst',name:'Burst',duration:.8,loop:false,tracks:{},events:[],effects:{flash:[{start:0,end:0}],burst:[{start:0,end:0}]}}];

// A tiny real texture fixture isolates skin ownership across two branches.
// The top row follows an outside bone, the bottom row the sprite owner, and
// middle vertices blend both. Every branch has a different initial transform.
const skinPlacement=newAsset('generic','Cross-branch skin placement check',240,240,undefined,{rootKind:'group'});
skinPlacement.id='game_consumer_skin_placement_probe_v14';
skinPlacement.bones[0].setupTransform={x:17,y:-9,rotation:8,sx:1.15,sy:.86};
const outside=addNode(skinPlacement,'bone','root','Outside influence','outside',30,50);
outside.setupTransform={x:-8,y:14,rotation:-18,sx:.85,sy:1.2};
const group=addNode(skinPlacement,'group','root','Attachment container','container',130,110);
group.setupTransform={x:24,y:11,rotation:23,sx:1.35,sy:.72};
const sprite=addImageNode(skinPlacement,'container',{...hero.textures.grip_hand,name:'Existing grip texture'},130,110,.8);
sprite.setupTransform={x:5,y:-7,rotation:-13,sx:.75,sy:1.25};
skinPlacement.layers[0].skin=gradientSkin(skinPlacement.layers[0],2,2,'outside');
skinPlacement.animations=[{id:'move',name:'Move',duration:1,loop:false,events:[],tracks:{root:[{time:0,rotation:-5},{time:1,rotation:16}],outside:[{time:0,x:3,rotation:14},{time:1,x:22,y:-10,rotation:-31,sx:1.2,sy:.9}],container:[{time:0,x:0,rotation:0},{time:1,x:10,y:7,rotation:19,sx:.9,sy:1.1}],[sprite.id]:[{time:0,rotation:-7},{time:1,rotation:11,y:3}]}}];

for(const [name,preset] of [['character',hero],['projectile',projectile],['impact',impact],['skin_placement',skinPlacement]]){
  const errors=validateProject(preset);if(errors.length)throw Error(name+': '+errors.join('\n'));
  await json(name+'.motion.json',exportRuntime(preset));
}
await copyFile(path.join(root,'runtime/godot/motion_player.gd'),path.join(target,'motion_player.gd'));

// Numeric expectations come from the editor's production sampler, not duplicated
// Godot transform code. Include the real character skin, nested setup and effects.
const expected=[];
for(const [name,preset,clip,times] of [['character',hero,'attack_01',[0,.17,.34,.61,.92]],['projectile',projectile,'flight',[0,.1,.45,.8]],['impact',impact,'burst',[0,.12,.38,.79]],['skin_placement',skinPlacement,'move',[0,.23,.54,.89,1]]]){
  for(const time of times){
    const pose=samplePose(preset,clip,time);
    expected.push({asset:name,clip,time,anchors:Object.fromEntries(preset.bones.map(n=>[n.id,getBoneWorld(preset,pose,n.id)])),layers:Object.fromEntries(preset.layers.map(l=>[l.id,getLayerVertices(preset,pose,l)])),effects:sampleEffects(preset,clip,time)});
  }
}
await json('expected.json',expected);
const manifest={format:'atelier-motion-game-consumer',version:1,assets:['character.motion.json','projectile.motion.json','impact.motion.json'],validation_assets:['skin_placement.motion.json'],runtime_sha256:createHash('sha256').update(await readFile(path.join(target,'motion_player.gd'))).digest('hex'),states:['normal','heavy'],character_actions:['idle','attack_01','hit'],capabilities:['independent_players','mid_animation_skin_switch','world_anchor','game_owned_projectile_motion','game_owned_impact','pause','destroy','pool_reuse','setup_transform']};
await json('manifest.json',manifest);
if(process.argv.includes('--prepare')){console.log('Prepared '+target);process.exit(0);}
const godot=process.env.GODOT_BIN||'godot';
const version=spawnSync(godot,['--version'],{encoding:'utf8'});
if(version.error||version.status!==0)throw Error('Godot not available. Set GODOT_BIN to a Godot 4 executable.');
const result=spawnSync(godot,['--headless','--path',target,'--script','consumer_check.gd'],{encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024,env:{...process.env,GODOT_SILENCE_ROOT_WARNING:'1'}});
await writeFile(path.join(target,'native-output.txt'),result.stdout+result.stderr);
process.stdout.write(result.stdout);process.stderr.write(result.stderr);
if(result.error)throw result.error;
if(result.status!==0)throw Error('Native game-consumer check failed: '+result.status);
if(/SCRIPT ERROR|^ERROR:/m.test(result.stdout+result.stderr))throw Error('Godot logged a script/runtime error.');
const report=JSON.parse(await readFile(path.join(target,'report.json'),'utf8'));
report.godot_version=version.stdout.trim();report.runtime_sha256=manifest.runtime_sha256;
report.version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
await json('report.json',report);
if(report.failures.length)throw Error('Native check reported failures.');
console.log('Godot '+report.godot_version+'; '+report.checks+' checks passed; max geometry error '+report.max_geometry_error+' px.');

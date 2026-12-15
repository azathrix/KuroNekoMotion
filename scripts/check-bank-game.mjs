// Assemble a standalone game and test the exported Windows binary without
// an editor, a visible window, or a loose copy of the source Bank.
import {spawnSync} from 'node:child_process';
import {readFile,writeFile,mkdir,mkdtemp,stat} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {exportRuntime} from '../dist/engine.js';
import {editableSurface,splitFace,writeDeform} from '../dist/mesh-editor.js';
import {bankProjectEntries,buildMotionBank,bankEntries,bankHash} from '../dist/motion-bank.js';
import {makeZip} from '../dist/io.js';
import {previewBank,archiveBank} from '../desktop/electron/folder-bank.mjs';

const base=fileURLToPath(new URL('../dist/',import.meta.url));
const root=await mkdtemp(join(process.env.KURO_TEST_DIR||tmpdir(),'kuro-game-'));
const project=join(root,'Project'),build=join(root,'Windows');
const godot=process.env.GODOT_EXPORT_BIN||process.env.GODOT_BIN||'godot';
const runtime=path=>readFile(join(base,'runtime/godot',path),'utf8');
console.log('Game verification folder',root);
async function sample(name){
  const data=JSON.parse(await readFile(join(base,'assets',name,'project.json')));
  for(const texture of Object.values(data.textures))if(!texture.src.startsWith('data:')){
    texture.src='data:image/png;base64,'+(await readFile(join(base,texture.src))).toString('base64');
  }
  return data;
}
const character=await sample('layered'),stage=await sample('night');
const body=character.layers.find(l=>l.id==='torso');
body.surface=editableSurface(character,body.id);
splitFace(body.surface,{x:.6,y:.4});
const idle=character.animations.find(a=>a.id==='idle');
for(const [time,amount] of [[0,0],[idle.duration/2,-4],[idle.duration,0]])writeDeform(idle,body.id,time,[0,0,0,0,0,0,0,0,0,amount]);
character.animations.find(a=>a.id==='cast').materials={torso:[0,.92,1.25].map((time,i)=>({time,values:[1,1,1,0,i===1?.35:0,0]}))};
const scenes=[{id:'selene',path:'Actors/Selene',runtime:exportRuntime(character)},{id:'chapel',path:'Places/Chapel',runtime:exportRuntime(stage)}];
const collection={format:'kuro-motion-collection',entry:'selene',id:'kuro-stage',scenes};
const entries=await bankProjectEntries(collection,runtime);
async function alternate(name){
  const actor=scenes[0];
  const animations=actor.runtime.animations.map(clip=>clip.id==='idle'?{...clip,name}:clip);
  return bankEntries(await buildMotionBank({...collection,scenes:[{...actor,runtime:{...actor.runtime,animations}},scenes[1]]}));
}
const included=new Set(entries.map(e=>e.name));
for(const item of await alternate('Previous')){
  if(item.name==='motion_bank/bank.json')item.name='motion_bank/previous.json';
  if(!included.has(item.name))entries.push(item);
}
const settings=entries.find(item=>item.name==='project.godot');
settings.data=settings.data.replace('res://preview.tscn','res://stage.tscn').replace('KuroNeko Motion Bank','KuroNeko Stage')
  .replace(/viewport_width=\d+/,'viewport_width=1600').replace(/viewport_height=\d+/,'viewport_height=900')
  .replace(/window_width_override=\d+/,'window_width_override=1280').replace(/window_height_override=\d+/,'window_height_override=720');
entries.push({name:'stage.tscn',data:'[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://stage.gd" id="1"]\n\n[node name="Stage" type="Node2D"]\nscript = ExtResource("1")\n'});
for(const name of ['stage.gd','export_presets.cfg'])entries.push({name,data:await readFile(new URL('./bank-game/'+name,import.meta.url))});
for(const {name,data} of entries){const path=join(project,name);await mkdir(dirname(path),{recursive:true});await writeFile(path,data);}
await mkdir(build);
await writeFile(join(root,'Project.zip'),new Uint8Array(await (await makeZip(entries)).arrayBuffer()));
const exe=join(build,'KuroStage.exe');
function run(command,args,label,cwd){
  const log=join(root,label+'.log');
  const result=spawnSync(command,['--headless','--log-file',log,...args],{cwd,encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:10*1024*1024});
  if(result.error)throw result.error;
  return {log,result};
}
async function check(command,args,label,cwd=project){
  const {log,result}=run(command,args,label,cwd);
  const text=[result.stdout,result.stderr,await readFile(log,'utf8').catch(()=>'')].join('\n');
  if(result.status!==0||/SCRIPT ERROR|Parse Error|ERROR:/.test(text))throw Error(label+' '+result.status+'\n'+(text.split(/\r?\n/).filter(x=>/ERROR:|Parse Error|res:\/\/.*:\d+\)/.test(x)).slice(0,18).join('\n')||text.slice(-1400)));
}
async function measure(exported){
  const id=exported?'exported':'local',report=join(root,id+'.json');
  await check(exported?exe:godot,['--quit-after','1200','--','--verify-game',report],id,exported?build:project);
  const metrics=JSON.parse(await readFile(report));
  assert.equal(metrics.exported,exported);assert.deepEqual(metrics.errors,[]);
  assert.equal(metrics.steps,600);assert.equal(metrics.events.length,3);
  console.log('PASS',id,metrics.godot,metrics.actors,'actors',metrics.steps,'steps, median / P95 ms',metrics.median_ms,metrics.p95_ms,'nodes',metrics.nodes_before,metrics.nodes_loaded,metrics.nodes_after);
}
await check(godot,['--import'],'import');
await measure(false);
if(!process.argv.includes('--local')){
  const bank=join(project,'motion_bank','bank.json');
  const retired=Buffer.from('Unused before cleanup'),retiredName=(await bankHash(retired))+'.kmo';
  await writeFile(join(project,'motion_bank','objects',retiredName),retired);
  const plan=await previewBank(bank);
  assert.equal(plan.unusedCount,1);
  assert.equal((await archiveBank(bank,plan.digest)).moved,1);
  assert.equal((await previewBank(bank)).unusedCount,0);
  const orphan=Buffer.from('Unused KuroStage fixture');
  const orphanName=(await bankHash(orphan))+'.kmo';
  await writeFile(join(project,'motion_bank','objects',orphanName),orphan);
  // A local standalone engine executable can supply the Windows template.
  // Keep machine-specific paths out of both the source archive and project.
  const template=process.env.KURO_GAME_TEMPLATE,presets=join(project,'export_presets.cfg');
  const settings=await readFile(presets,'utf8');
  if(template){
    const path=JSON.stringify(resolve(template).replaceAll('\\','/'));
    await writeFile(presets,settings+'\ncustom_template/release='+path+'\ncustom_template/debug='+path+'\n');
  }
  try{await check(godot,['--export-release','Windows',exe],'release');}
  finally{if(template)await writeFile(presets,settings);}
  assert.ok((await stat(join(build,'KuroStage.pck'))).size>8000000);
  const pack=await readFile(join(build,'KuroStage.pck'));
  assert.ok(!pack.includes(orphanName)&&!pack.includes(retiredName)&&!pack.includes('.kuro-bank-recovery'));
  await measure(true);
  const patch=join(root,'External');
  await mkdir(join(patch,'motion_bank','objects'),{recursive:true});
  for(const {name,data} of await alternate('External'))await writeFile(join(patch,name),data);
  const output=join(root,'controls.json');
  await check(exe,['--quit-after','3000','--','--verify-controls',join(patch,'motion_bank','bank.json'),output],'controls',build);
  const report=JSON.parse(await readFile(output));
  assert.ok(report.exported&&report.controls&&report.external_reload);assert.deepEqual(report.errors,[]);
  console.log('PASS exported input, transformed hand effect, cleanup, scene switch, external update, PCK rollback, orphan and archive exclusion');
}

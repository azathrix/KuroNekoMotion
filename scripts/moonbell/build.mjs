// Run from the repository root. A freshly exported editor asset can also be
// split into the same four playable files without rebuilding the original art.
import {readFileSync,writeFileSync,copyFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createProject,validateProjectWorkspace} from '../../dist/project-model.js';
import {exportRuntime,validateProject} from '../../dist/engine.js';
import {assertGodotExportSupported} from '../../dist/build-diagnostics.js';
import {flattenScene} from '../../dist/scene-model.js';
import {splitMoonbell,templateFiles} from '../../dist/moonbell.js';
import {paint} from './paint.mjs';
import {score} from './score.mjs';

const folder='dist/assets/moonbell',example='examples/moonbell';
const write=(path,obj)=>writeFileSync(path,JSON.stringify(obj));
const target=process.argv[2];
const fromFile=target?JSON.parse(readFileSync(target,'utf8')):null;
const scene=fromFile?{...fromFile,format:'atelier-motion'}:score(paint(`${folder}/magic.webp`));
const errors=validateProject(scene);
if(errors.length)throw Error(errors.join('\n'));
assertGodotExportSupported(scene);
const portable=structuredClone(scene);
for(const [key,t] of Object.entries(portable.textures)){
  if(t.src.startsWith('data:image/'))continue;
  if(fromFile||t.src!==`assets/moonbell/${key}.webp`)throw Error('Use the self-contained JSON from the editor export.');
  t.src='data:image/webp;base64,'+readFileSync('dist/'+t.src).toString('base64');
}
const runtime=exportRuntime(flattenScene(portable));
const split=splitMoonbell(runtime);
if(!fromFile){
  write(`${folder}/project.json`,scene);
  write(`${folder}/duel.json`,Object.fromEntries(templateFiles.map(name=>[name,readFileSync(join(example,name),'utf8').replaceAll('\r\n','\n')])));
  mkdirSync('release',{recursive:true});
  write('release/Moonbell.atelier.json',portable);
  const workspace=createProject(portable,{name:scene.name,id:'moonbell_sample',assetId:'moonbell_showcase',path:scene.name+'.atelier.json'});
  const issues=validateProjectWorkspace(workspace);
  if(issues.length)throw Error(issues.join('\n'));
  write('release/Moonbell.atelier-project.json',workspace);
}
const out=resolve(fromFile?process.argv[3]||'release/moonbell-edited':example);
mkdirSync(out,{recursive:true});
copyFileSync('runtime/godot/motion_player.gd',join(out,'motion_player.gd'));
if(fromFile&&out!==resolve(example)){
  for(const name of templateFiles)copyFileSync(join(example,name),join(out,name));
}
for(const [id,part] of Object.entries(split))write(join(out,id+'.motion.json'),part);
console.log(`${scene.name} · ${scene.bones.length} nodes · ${scene.layers.length} layers · ${scene.animations.length} clips → ${out}`);

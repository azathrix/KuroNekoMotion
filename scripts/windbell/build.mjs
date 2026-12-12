// node scripts/windbell/build.mjs [an edited self-contained scene.json] [output]
import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createProject,validateProjectWorkspace} from '../../dist/project-model.js';
import {validateProject,exportRuntime} from '../../dist/engine.js';
import {assertGodotExportSupported} from '../../dist/build-diagnostics.js';
import {flattenScene} from '../../dist/scene-model.js';
import {splitWindbell,templateFiles} from '../../dist/windbell.js';
import {paint} from './wind.mjs';
import {rig} from './rig.mjs';
import {animate} from './motion.mjs';

const dir='dist/assets/windbell',example='examples/windbell';
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const write=(path,doc)=>writeFileSync(path,JSON.stringify(doc));
const [source,output]=process.argv.slice(2);
const out=resolve(output||(source?'release/windbell-edited':example));
const scene=source?read(source):animate(rig(read('release/Windbell/art/atlas.json'),paint(`${dir}/wind.webp`)));
scene.format='atelier-motion';
if(scene.id!=='windbell'||!scene.bones.some(b=>b.id==='terrace'))throw Error('请选择保留云台节点的风铃场景。');
const errors=validateProject(scene);
if(errors.length)throw Error(errors.join('\n'));
assertGodotExportSupported(scene);
const portable=structuredClone(scene);
for(const [id,t] of Object.entries(portable.textures)){
  if(t.src.startsWith('data:image/'))continue;
  if(source||t.src!==`assets/windbell/${id}.webp`)throw Error('请使用包含贴图的场景 JSON。');
  t.src='data:image/webp;base64,'+readFileSync('dist/'+t.src).toString('base64');
}
const split=splitWindbell(exportRuntime(flattenScene(portable)));
if(!source){
  write(`${dir}/project.json`,scene);
  write(`${dir}/demo.json`,Object.fromEntries(templateFiles.map(name=>[name,readFileSync(join(example,name),'utf8').replaceAll('\r\n','\n')])));
  const workspace=createProject(portable,{name:scene.name,id:'windbell_sample',assetId:'windbell_mio',path:scene.name+'.atelier.json'});
  const issues=validateProjectWorkspace(workspace);
  if(issues.length)throw Error(issues.join('\n'));
  write('release/Windbell.atelier-project.json',workspace);
  write('release/Windbell.atelier.json',portable);
}
mkdirSync(out,{recursive:true});
copyFileSync('runtime/godot/motion_player.gd',join(out,'motion_player.gd'));
if(out!==resolve(example))for(const file of templateFiles){
  copyFileSync(join(example,file),join(out,file));
}
for(const [id,data] of Object.entries(split))write(join(out,id+'.motion.json'),data);
console.log(`${scene.name} · ${scene.bones.filter(b=>b.kind==='bone').length} bones · ${scene.layers.length} layers · ${scene.layers.filter(l=>l.skin).length} skins · ${scene.animations.length} clips`);

// Command line update for a self-contained scene exported by the editor.
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {loadImage} from '@napi-rs/canvas';
import {refreshSceneInstances} from '../dist/scene-model.js';
import {exportRuntime,validateProject} from '../dist/engine.js';
import {assertGodotExportSupported} from '../dist/build-diagnostics.js';
import {writeMotionBank,previewBank,archiveBank,restoreBank} from '../desktop/electron/folder-bank.mjs';

const [input,folder,token]=process.argv.slice(2);
if(!input||!folder)throw Error('用法  node scripts/build-bank.mjs <场景 JSON | --preview | --archive | --restore> 项目/motion_bank [预览指纹或恢复批次 ID]');
async function prepare(){
  const project=JSON.parse(await readFile(input,'utf8'));
  const errors=validateProject(project);if(errors.length)throw Error(errors.join('\n'));
  assertGodotExportSupported(project);
  if(project.sceneLibrary)refreshSceneInstances(project);
  const data=exportRuntime(project);
  for(const src of new Set(Object.values(data.textures).map(t=>t.src))){
    if(!/^data:image\/(png|webp|jpe?g);base64,/i.test(src))throw Error('请从编辑器导出含内嵌图像的可编辑场景。');
    await loadImage(Buffer.from(src.split(',')[1],'base64'));
  }
  return data;
}
const file=resolve(folder,'bank.json');
let result;
if(input==='--preview')result=await previewBank(file);
else if(input==='--archive')result=await archiveBank(file,token);
else if(input==='--restore')result=await restoreBank(file,token);
else result=await writeMotionBank(file,prepare,{create:true});
console.log(JSON.stringify(result));

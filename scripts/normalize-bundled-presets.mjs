// One-time development fixture update, never a user import or recovery path.
// node scripts/normalize-bundled-presets.mjs          verifies without writing
// node scripts/normalize-bundled-presets.mjs --write verifies and updates JSON
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {normalizeBundledPreset,presetRoot,typeOf} from '../dist/asset-model.js';
import {getLayerVertices,samplePose} from '../dist/engine.js';

const write=process.argv.includes('--write');
if(process.argv.slice(2).some(arg=>arg!=='--write'))throw Error('Usage: node scripts/normalize-bundled-presets.mjs [--write]');
const fixtures=[['layered','character'],['night','scene']];
for(const [folder,type] of fixtures){
  const path=fileURLToPath(new URL('../dist/assets/'+folder+'/project.json',import.meta.url));
  const source=JSON.parse(await readFile(path,'utf8')),next=normalizeBundledPreset(source,type);
  assert.deepEqual(next.animations,source.animations,'fixture normalization must not invent or alter animation');
  assert.deepEqual(next.layers,source.layers,'fixture normalization must not change image attachments or skins');
  assert.deepEqual(next.textures,source.textures,'fixture normalization must not rewrite pixels');
  assert.deepEqual(next.mesh,source.mesh,'fixture normalization must not rewrite mesh data');
  let comparisons=0;
  for(const clip of source.animations){
    for(const time of [0,clip.duration*.17,clip.duration*.43,clip.duration*.79,clip.duration]){
      const beforePose=samplePose(source,clip.id,time),afterPose=samplePose(next,clip.id,time);
      for(const layer of source.layers){
        const before=getLayerVertices(source,beforePose,layer),after=getLayerVertices(next,afterPose,layer);
        assert.equal(after.length,before.length);
        before.forEach((point,index)=>{
          assert.ok(Math.abs(point.x-after[index].x)<1e-7&&Math.abs(point.y-after[index].y)<1e-7,
            `${folder}/${clip.id}/${time}/${layer.id}/${index}: rendered vertex changed`);
          comparisons++;
        });
      }
    }
  }
  if(write)await writeFile(path,JSON.stringify(next,null,2)+'\n');
  console.log(`${write?'Updated':'Verified'} ${folder}: ${presetRoot(next).id} / ${typeOf(next)}, ${comparisons} unchanged rendered vertices`);
}

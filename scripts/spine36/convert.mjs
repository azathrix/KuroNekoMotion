// reference-*.jsonl files are deliberately not inputs to this conversion.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,basename,dirname} from 'node:path';
import {bakeSpine} from '../../dist/spine-bake.js';

const args=process.argv.slice(2),study=args.includes('--study');
const [dir,pages,out,first,markerFile]=args.filter(arg=>arg!=='--study');
if(!out)throw Error('convert.mjs samples-directory atlas-directory output.atelier.json [first-clip] [markers.json]');
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const src=read(join(dir,'source.json')),markers=markerFile?read(markerFile):{};
const name=basename(out).replace(/\.atelier\.json$/i,'');
function textureFor(page){
  if(!page||basename(page)!==page||/[\\/:]/.test(page))throw Error('Use adjacent PNG pages');
  const buf=readFileSync(join(pages,page));
  if(buf.toString('ascii',1,4)!=='PNG')throw Error('PNG required');
  return {name:page,width:buf.readUInt32BE(16),height:buf.readUInt32BE(20),src:'data:image/png;base64,'+buf.toString('base64')};
}
function framesFor(idx){
  const rows=tag=>readFileSync(join(dir,`${tag}-${idx}.jsonl`),'utf8').split(/\r?\n/).filter(Boolean).map(l=>JSON.parse(l));
  return {source:rows('clip'),edges:new Map(rows('edges').map(({k,frame})=>[k,frame])),refine:rows('refine').sort((a,b)=>a.time-b.time)};
}
const project=bakeSpine(src,{name,study,first,markers,textureFor,framesFor});
mkdirSync(dirname(out),{recursive:true});
const json=JSON.stringify(project);
writeFileSync(out,json);
console.log(name,src.bones.length,'bones',src.slots.length,'slots',project.layers.length,'attachments',project.animations.length,'clips',json.length,'bytes');
for(const clip of project.animations)console.log(clip.name,Object.values(clip.tracks).flat().length,'keys',Object.keys(clip.meshMotion.deform).length,'deforms');

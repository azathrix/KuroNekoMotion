import {readFileSync,writeFileSync} from 'node:fs';
import {samplePose,getLayerVertices} from '../dist/engine.js';
const project=JSON.parse(readFileSync('asset.motion.json'));
const layers=project.layers.filter(l=>l.skin);
if (!layers.length) throw Error("No skins!");
const samples=project.animations.flatMap(a=>[0,0.11,0.27,0.5,0.61,0.82,1].map(t=>{
  let time=t*a.duration, pose=samplePose(project,a.id,time);
  return {id:a.id,time,layers:Object.fromEntries(layers.map(l=>[l.id,getLayerVertices(project,pose,l)]))};
}));
console.log(layers.map(l=>[l.id,l.skin.cols,l.skin.rows]));
writeFileSync('parity.json',JSON.stringify(samples));

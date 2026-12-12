import {readFileSync,writeFileSync} from 'node:fs';
import {samplePose,getLayerVertices,getBoneWorld,nodeOpacity} from '../dist/engine.js';
const p=JSON.parse(readFileSync('asset.motion.json'));
const output={type:p.bones.find(node=>!node.parent).preset.type,clipIds:p.animations.map(a=>a.id),clipNames:p.animations.map(a=>a.name??a.id),nodes:p.bones.length,layers:p.layers.length,
  anchors:p.bones.filter(b=>b.kind==='anchor').map(b=>b.id),samples:[]};
for(const a of p.animations){
  const times=new Set([0,a.duration,Math.max(0,a.duration-1e-6),...[.06,.15,.22,.3,.5,.65,.85,.93].map(t=>t*a.duration)]);
  for(const track of Object.values(a.tracks||{}))for(const k of track)times.add(k.time);
  const keys=[...times].sort((a,b)=>a-b);
  for(let i=1;i<keys.length;i++)times.add((keys[i-1]+keys[i])/2);
  for(const time of [...times].sort((a,b)=>a-b)){
    const pose=samplePose(p,a,time);
    output.samples.push({id:a.id,time,layers:Object.fromEntries(p.layers.map(l=>[l.id,getLayerVertices(p,pose,l)])),
      alpha:Object.fromEntries(p.layers.map(l=>[l.id,nodeOpacity(p,pose,l.bone)*(l.opacity??1)])),
      anchors:Object.fromEntries(p.bones.map(b=>[b.id,getBoneWorld(p,pose,b.id)]))});
  }
}
writeFileSync('parity.json',JSON.stringify(output));
console.log(JSON.stringify({asset:p.name,type:output.type,clips:output.clipIds,nodes:output.nodes,layers:output.layers,anchors:output.anchors,
  samples:output.samples.length,samplesPerClip:Object.fromEntries(output.clipIds.map(id=>[id,output.samples.filter(s=>s.id===id).length]))}));

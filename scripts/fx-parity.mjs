import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {sampleEffects} from '../dist/engine.js';
// Default invocation matches asset-parity.mjs: run inside an exported package.
const input=process.argv[2]|| 'asset.motion.json';
const output=process.argv[3]||'fx-parity.json';
const project=JSON.parse(readFileSync(input,'utf8'));
const samples=[];
for(const clip of project.animations){
  const times=new Set([-.01,0,.000001,clip.duration-1e-6,clip.duration,clip.duration+.01]);
  for(const u of [.04,.1,.15,.22,.33,.5,.67,.82,.93])times.add(clip.duration*u);
  for(const keys of Object.values(clip.tracks||{}))for(const key of keys){
    times.add(key.time);times.add(Math.max(0,key.time-1e-6));times.add(Math.min(clip.duration,key.time+1e-6));
  }
  for(const [id,windows] of Object.entries(clip.effects||{})){
    const node=project.bones.find(n=>n.id===id),life=node?.[node.kind]?.life||.22;
    for(const w of windows)for(const t of [w.start,w.end,w.cutoff??clip.duration,w.end+life,w.start+life,w.end+life*.5]){
      if(t>clip.duration)continue;
      times.add(t);times.add(Math.max(0,t-1e-6));times.add(Math.min(clip.duration,t+1e-6));
    }
  }
  const ordered=[...times].sort((a,b)=>a-b);
  for(let i=1;i<ordered.length;i++)if(ordered[i]-ordered[i-1]>.002)times.add((ordered[i]+ordered[i-1])/2);
  for(const time of [...times].sort((a,b)=>a-b))samples.push({id:clip.id,time,frame:sampleEffects(project,clip,time)});
}
writeFileSync(output,JSON.stringify({name:project.name,samples}));
console.log(JSON.stringify({output:resolve(output),clips:project.animations.length,samples:samples.length,
  particles:samples.reduce((n,s)=>n+s.frame.particles.length,0),ribbon_points:samples.reduce((n,s)=>n+s.frame.ribbons.reduce((k,r)=>k+r.points.length,0),0)}));

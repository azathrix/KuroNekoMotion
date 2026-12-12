// Run from any directory with the optional --frames /absolute/scratch/path.
// Exports through the production IO and renderer, rather than constructing ZIPs separately.
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const require=createRequire(import.meta.url);
let gfx;try{gfx=require('@napi-rs/canvas');}catch(error){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;gfx=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}
const root=fileURLToPath(new URL('../',import.meta.url)),dist=resolve(root,'dist'),out=resolve(root,'examples');
await mkdir(out,{recursive:true});
globalThis.Image=gfx.Image;
globalThis.document={baseURI:'https://atelier.local/',body:{appendChild(){}},createElement(tag){if(tag==='canvas')return gfx.createCanvas(1,1);return{style:{},click(){},remove(){}};}};
globalThis.fetch=async input=>{const url=new URL(input);if(url.protocol!=='file:'||!url.pathname.startsWith(dist+'/runtime/godot/'))throw Error('Unexpected export fetch '+url.href);return new Response(await readFile(url));};
const timeout=globalThis.setTimeout;
globalThis.setTimeout=(fn,ms,...args)=>{const timer=timeout(fn,ms,...args);if(ms===60000)timer.unref();return timer;};
const {slashDemo,withAtmosphere,withSwordFx}=await import('../dist/fx-presets.js');
const {exportGodot,downloadProject}=await import('../dist/io.js');
const {validateProject,renderCharacter,samplePose,sampleEffects,collectBounds}=await import('../dist/engine.js');
async function portable(p){
  for(const item of [p.asset,...Object.values(p.textures||{}),...Object.values(p.appearances||{})]){
    if(!item?.src||item.src.startsWith('data:'))continue;
    if(/^[a-z]+:/i.test(item.src))throw Error('Expected a local bundled image');
    const bytes=await readFile(resolve(dist,item.src));item.src='data:image/png;base64,'+bytes.toString('base64');
  }
  return p;
}
const slash=slashDemo(),scene=withAtmosphere(await portable(JSON.parse(await readFile(resolve(dist,'assets/night/project.json'))))),
  role=withSwordFx(await portable(JSON.parse(await readFile(resolve(dist,'assets/layered/project.json')))));
for(const [name,p] of [['slash',slash],['moonchapel-fx',scene],['selene-fx',role]]){
  const errors=validateProject(p);if(errors.length)throw Error(errors.join('\n'));
  const editable=await downloadProject(p),native=await exportGodot(p);
  await writeFile(resolve(out,name+'-v8.atelier.json'),Buffer.from(await editable.blob.arrayBuffer()));
  await writeFile(resolve(out,name+'-godot-v8.zip'),Buffer.from(await native.blob.arrayBuffer()));
  console.log(JSON.stringify({name,nodes:p.bones.length,clips:p.animations.length,effects:p.bones.filter(b=>b.kind==='emitter'||b.kind==='trail').length,projectBytes:editable.blob.size,godotBytes:native.blob.size}));
}
const i=process.argv.indexOf('--frames');
if(i>=0){
  const dir=resolve(process.argv[i+1]);await mkdir(dir,{recursive:true});
  async function frames(p,clipId,count,width,height,prefix){
    const a=p.animations.find(a=>a.id===clipId),textures=Object.fromEntries(await Promise.all(Object.entries(p.textures).map(async([id,t])=>[id,await gfx.loadImage(t.src)])));
    let bounds;
    if(p===slash){
      const points=[];for(let j=0;j<90;j++){const b=sampleEffects(p,a,j*a.duration/90).bounds;if(b)points.push({x:b.minX,y:b.minY},{x:b.maxX,y:b.maxY});}
      bounds=collectBounds(points,null,40);
    }else bounds={minX:0,minY:0,maxX:p.canvas.width,maxY:p.canvas.height,width:p.canvas.width,height:p.canvas.height};
    const scale=Math.min(width/bounds.width,height/bounds.height),x=width/2-(bounds.minX+bounds.maxX)*scale/2,y=height/2-(bounds.minY+bounds.maxY)*scale/2;
    const canvas=gfx.createCanvas(width,height),g=canvas.getContext('2d');
    for(let j=0;j<count;j++){
      const time=(j/30)%a.duration;g.setTransform(1,0,0,1,0,0);g.fillStyle='#1c1e24';g.fillRect(0,0,width,height);
      g.save();g.translate(x,y);g.scale(scale,scale);renderCharacter(g,p,samplePose(p,a,time),null,{textureImages:textures,animationId:a.id,time});g.restore();
      await writeFile(resolve(dir,prefix+'-'+String(j).padStart(4,'0')+'.png'),canvas.toBuffer('image/png'));
    }
  }
  await frames(slash,'double_slash',156,720,720,'slash');
  await frames(scene,'idle',240,1280,720,'scene');
  console.log('Rendered 396 frames with the production Canvas renderer.');
}

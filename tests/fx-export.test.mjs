import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {exportFrame,exportSpriteSheet,exportGodot,downloadProject,importProjectFile,exportLayers,exportSequence} from '../dist/io.js';
import {newAsset,addNode,addImageNode} from '../dist/asset-model.js';
import {validateProject,sampleEffects} from '../dist/engine.js';
const require=createRequire(import.meta.url);
let canvasAPI;try{canvasAPI=require('@napi-rs/canvas');}catch(e){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw e;canvasAPI=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}
const old={document:globalThis.document,Image:globalThis.Image,fetch:globalThis.fetch,create:URL.createObjectURL,revoke:URL.revokeObjectURL,setTimeout:globalThis.setTimeout};
const urls=new Map(),downloads=[],served=new Map();
before(()=>{
  globalThis.Image=canvasAPI.Image;
  globalThis.document={baseURI:'https://editor.test/',body:{appendChild(){}},createElement(tag){if(tag==='canvas')return canvasAPI.createCanvas(1,1);assert.equal(tag,'a');return {style:{},click(){downloads.push({name:this.download,blob:urls.get(this.href)});},remove(){}};}};
  URL.createObjectURL=blob=>{const key='blob:fx-export-'+urls.size;urls.set(key,blob);return key;};URL.revokeObjectURL=key=>urls.delete(key);
  globalThis.setTimeout=(fn,delay,...args)=>{const timer=old.setTimeout(fn,delay,...args);if(delay===60000)timer.unref();return timer;};
  globalThis.fetch=async input=>{
    const url=new URL(input),root=new URL('../dist/runtime/godot/',import.meta.url);
    assert.ok(url.href.startsWith(root.href),'unexpected network or image fetch '+url.href);
    const data=await readFile(url);served.set(url.pathname.split('/').at(-1),data);
    return new Response(data,{headers:{'Content-Type':url.pathname.endsWith('.json')?'application/json':'text/plain'}});
  };
});
after(()=>{
  for(const k of ['document','Image','fetch'])if(old[k]===undefined)delete globalThis[k];else globalThis[k]=old[k];
  URL.createObjectURL=old.create;URL.revokeObjectURL=old.revoke;globalThis.setTimeout=old.setTimeout;
});
function fixture(){
  const empty=canvasAPI.createCanvas(1,1).toDataURL('image/png'),p=newAsset('effect','粒子导出',64,64,empty);
  const em=addNode(p,'emitter','root','Spark','spark',16,24),trail=addNode(p,'trail','root','Ribbon','ribbon',10,48);
  em.emitter={...em.emitter,rate:0,burst:1,life:1.1,speed:40,speedRandom:0,direction:0,spread:0,gravityX:0,gravityY:0,radius:0,size:8,endSize:8,opacity:1,color:'#ff4444',endColor:'#ff4444',shape:'circle',blend:'normal'};
  trail.trail={...trail.trail,life:.2,width:6,endWidth:0,color:'#4488ff',endColor:'#4488ff',blend:'normal',opacity:1};
  p.animations[0]={id:'strike',name:'Strike',duration:1,loop:false,tracks:{ribbon:[{time:0,x:0,easing:'linear'},{time:1,x:40,easing:'linear'}]},events:[{time:.25,name:'impact'}],effects:{spark:[{start:.2,end:.2}],ribbon:[{start:.2,end:.6}]}};
  assert.deepEqual(validateProject(p),[]);return p;
}
async function pixels(blobOrBytes){
  const data=blobOrBytes instanceof Blob?Buffer.from(await blobOrBytes.arrayBuffer()):Buffer.from(blobOrBytes);
  const im=await canvasAPI.loadImage(data),c=canvasAPI.createCanvas(im.width,im.height),g=c.getContext('2d');g.drawImage(im,0,0);return {width:im.width,height:im.height,data:g.getImageData(0,0,im.width,im.height).data};
}
function colored(image,rect={x:0,y:0,w:image.width,h:image.height}){
  let alpha=0,red=0,blue=0,rx=0;
  for(let y=rect.y;y<rect.y+rect.h;y++)for(let x=rect.x;x<rect.x+rect.w;x++){
    const i=(y*image.width+x)*4,a=image.data[i+3];alpha+=a;
    if(a&&image.data[i]>image.data[i+2]*1.3){red++;rx+=x-rect.x;}
    if(a&&image.data[i+2]>image.data[i]*1.3)blue++;
  }
  return {alpha,red,blue,redX:red?rx/red:0};
}
async function unzip(blob){
  const bytes=new Uint8Array(await blob.arrayBuffer()),v=new DataView(bytes.buffer),files=new Map();let offset=0;
  while(v.getUint32(offset,true)===0x04034b50){
    assert.equal(v.getUint16(offset+8,true),0);const size=v.getUint32(offset+18,true),length=v.getUint16(offset+26,true),extra=v.getUint16(offset+28,true),start=offset+30+length+extra;
    const name=new TextDecoder().decode(bytes.subarray(offset+30,offset+30+length));assert.ok(!files.has(name));files.set(name,bytes.slice(start,start+size));offset=start+size;
  }
  assert.equal(v.getUint32(offset,true),0x02014b50);assert.equal(v.getUint32(bytes.length-22,true),0x06054b50);return files;
}
const json=(files,name)=>JSON.parse(new TextDecoder().decode(files.get(name)));

test('PNG sequence preserves canvas position, timing and event ownership across range cuts, cancellation and loop seam',async()=>{
  const p=fixture(),clip=p.animations[0];clip.loop=true;
  clip.events.push({time:.55,name:'cut'},{time:1,name:'finish'});
  const files=await unzip((await exportSequence(p,clip.id,20,{range:{start:.2,end:.55}})).blob),m=json(files,'sequence.json');
  assert.equal(m.count,7);assert.equal(m.events.length,1);assert.equal(m.events[0].frame,1);assert.equal(m.frames.at(-1).time,.5);
  const first=await pixels(files.get(m.frames[0].file)),last=await pixels(files.get(m.frames.at(-1).file));
  assert.equal(first.width,64);assert.equal(first.height,64);assert.equal(first.data[3],0);
  assert.ok(Math.abs(colored(last).redX-colored(first).redX-12)<1);
  const full=await exportSequence(p,clip.id,60);
  assert.equal(full.metadata.count,60);assert.equal(full.metadata.sheets.length,2);assert.ok(full.metadata.frames.at(-1).time<1);
  assert.deepEqual(full.metadata.events.map(e=>e.frame),[15,33,59]);
  const controller=new AbortController(),n=downloads.length;
  await assert.rejects(exportSequence(p,clip.id,24,{signal:controller.signal,progress:()=>controller.abort()}),{name:'AbortError'});
  assert.equal(downloads.length,n);
});

test('frame export renders real particle and ribbon pixels at requested time, with deterministic backwards seek and empty cutoffs',async()=>{
  const p=fixture(),original=structuredClone(p);
  const before=await exportFrame(p,'strike',.1),early=await exportFrame(p,'strike',.25),later=await exportFrame(p,'strike',.5),again=await exportFrame(p,'strike',.25),end=await exportFrame(p,'strike',1);
  const [b,e,l,r,last]=await Promise.all([before,early,later,again,end].map(v=>pixels(v.blob)));
  assert.equal(b.width,64);assert.equal(b.height,64);assert.equal(colored(b).alpha,0);
  assert.ok(colored(e).red>5);assert.ok(colored(l).red>5);assert.ok(colored(l).blue>5,'ribbon missing from frame export');
  assert.ok(colored(l).redX>colored(e).redX+5,'particle time did not advance');
  assert.deepEqual(e.data,r.data,'scrubbing backward changed seeded exported pixels');assert.equal(colored(last).alpha,0);
  assert.match(early.filename,/0_25\.png$/);assert.equal(downloads.at(-1).blob,end.blob);assert.deepEqual(p,original);
});
test('looped frame exports use the same phase instead of accumulating random state',async()=>{
  const p=fixture();p.animations[0].loop=true;
  const a=await exportFrame(p,'strike',.25),b=await exportFrame(p,'strike',1.25);
  assert.deepEqual((await pixels(a.blob)).data,(await pixels(b.blob)).data);
});
test('exported frames honor the selected action artwork and preserve the authored loop end',async()=>{
  const p=newAsset('generic','换图',64,64),clip=p.animations[0];
  const square=color=>{
    const canvas=canvasAPI.createCanvas(12,12),ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,12,12);
    return {src:canvas.toDataURL('image/png'),width:12,height:12,name:color};
  };
  const actor=addImageNode(p,'root',square('red'),32,32),layer=p.layers[0];
  p.textures.blue=square('blue');clip.layerSwaps={[layer.id]:{texture:'blue'}};
  clip.tracks[actor.id]=[{time:0,sx:1},{time:clip.duration,sx:.25}];
  const start=colored(await pixels((await exportFrame(p,clip.id,0)).blob));
  const end=colored(await pixels((await exportFrame(p,clip.id,clip.duration)).blob));
  assert(start.blue>0);assert.equal(start.red,0);assert(end.blue>0&&end.blue<start.blue/2);
  assert(clip.loop);assert.notEqual(layer.texture,'blue');
});
test('custom sprite sheet rates keep a single loop boundary and preserve real event times after capping',async()=>{
  const p=fixture(),clip=p.animations[0];clip.loop=true;clip.duration=4.8;
  const out=await exportSpriteSheet(p,clip.id,60),meta=json(await unzip(out.blob),'spritesheet.json');
  assert.equal(meta.requestedFps,60);assert.equal(meta.fps,20);assert.equal(meta.frameCount,96);assert.equal(meta.frames.length,96);
  assert(meta.capped);const last=meta.frames.at(-1);assert.equal(last.time,4.75);assert.equal(last.duration+last.time,clip.duration);
  assert.equal(meta.events[0].frame,5);assert.equal(meta.events[0].time,.25);
  await assert.rejects(exportSpriteSheet(p,clip.id,0),/帧率/);
});
test('spritesheet ZIP contains time-sampled FX pixels, stable sheet transforms, metadata and end transparency',async()=>{
  const p=fixture(),original=structuredClone(p),out=await exportSpriteSheet(p,'strike'),files=await unzip(out.blob),meta=json(files,'spritesheet.json'),sheet=await pixels(files.get('spritesheet.png'));
  assert.deepEqual(meta,JSON.parse(JSON.stringify(out.metadata)));assert.equal(meta.frameCount,25);assert.equal(meta.animation.duration,1);assert.equal(meta.frames.at(-1).time,1);
  assert.equal(sheet.width,meta.size.width);assert.equal(sheet.height,meta.size.height);assert.equal(meta.frames.length,25);assert.equal(meta.events[0].frame,6);
  assert.equal(colored(sheet,meta.frames[4].frame).alpha,0);assert.ok(colored(sheet,meta.frames[6].frame).red>5);
  assert.ok(colored(sheet,meta.frames[12].frame).red>5);assert.ok(colored(sheet,meta.frames[12].frame).blue>5);
  assert.equal(colored(sheet,meta.frames.at(-1).frame).alpha,0);
  const early=colored(sheet,meta.frames[6].frame),late=colored(sheet,meta.frames[12].frame);
  assert.ok(late.redX>early.redX+20,'sheet export lost motion or fitted each frame independently');
  assert.deepEqual(p,original);
});
test('export framing includes effects extending beyond the source canvas',async()=>{
  const p=fixture();p.bones.find(n=>n.id==='spark').x=130;
  const out=await exportSpriteSheet(p,'strike'),files=await unzip(out.blob),sheet=await pixels(files.get('spritesheet.png'));
  assert.ok(out.metadata.sourceBounds.maxX>130);assert.ok(colored(sheet,out.metadata.frames[6].frame).red>2,'out-of-canvas particle was clipped');
});
test('editable JSON and layers ZIP preserve configs and windows and reimport to identical effect samples',async()=>{
  const p=fixture(),original=structuredClone(p),out=await downloadProject(p),parsed=JSON.parse(await out.blob.text());
  assert.deepEqual(parsed.bones,p.bones);assert.deepEqual(parsed.animations[0].effects,p.animations[0].effects);
  const restored=await importProjectFile({text:()=>out.blob.text()});assert.deepEqual(sampleEffects(restored,'strike',.5),sampleEffects(p,'strike',.5));
  const parts=await exportLayers(p),files=await unzip(parts.blob),rig=json(files,'rig.atelier.json');
  assert.equal(parts.manifest.layerCount,0,'procedural FX should remain editable data rather than fake PNG parts');
  assert.deepEqual(rig.bones,p.bones);assert.deepEqual(rig.animations,p.animations);assert.deepEqual(validateProject(rig),[]);assert.deepEqual(p,original);
});
test('Godot ZIP contains exact distributed runtime bytes and portable FX asset data that reimports losslessly',async()=>{
  const p=fixture(),before=structuredClone(p),out=await exportGodot(p),files=await unzip(out.blob),runtime=json(files,'asset.motion.json');
  assert.equal(runtime.format,'atelier-motion-runtime');assert.equal(runtime.version,2);assert.equal(runtime.bones.find(node=>!node.parent).preset.type,'effect');assert.equal(runtime.assetType,undefined);
  for(const node of runtime.bones.filter(n=>n.kind==='emitter'||n.kind==='trail'))assert.deepEqual(node[node.kind],p.bones.find(n=>n.id===node.id)[node.kind]);
  assert.deepEqual(runtime.animations[0].effects,p.animations[0].effects);
  for(const [name,data] of served)if(name!=='files.json')assert.deepEqual(Buffer.from(files.get(name)),data,'runtime file changed in ZIP '+name);
  assert.match(new TextDecoder().decode(files.get('motion_player.gd')),/AtelierMotionPlayer/);
  assert.ok(Object.values(runtime.textures).every(t=>t.src.startsWith('data:image/png;base64,')));
  const restored=await importProjectFile({text:async()=>JSON.stringify(runtime)});
  assert.deepEqual(validateProject(restored),[]);assert.deepEqual(sampleEffects(restored,'strike',.5),sampleEffects(p,'strike',.5));assert.deepEqual(p,before);
});

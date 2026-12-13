import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {importSpineFiles} from '../dist/spine-files.js';
import {readProjectDrop,spineEntries} from '../dist/spine-import.js';
import {computeBoneMatrices,getLayerVertices,renderCharacter,samplePose,validateProject} from '../dist/engine.js';
import {layerUV} from '../dist/skin-tools.js';
import {editTiming} from '../dist/timing.js';
import {createProject,validateProjectWorkspace} from '../dist/project-model.js';

// A tiny authored fixture. The first texel block is white and the second blue.
const canvas=createCanvas(16,8),ink=canvas.getContext('2d');
ink.fillStyle='white';ink.fillRect(0,0,8,8);ink.fillStyle='blue';ink.fillRect(8,0,8,8);
const image=canvas.toBuffer('image/png');
const atlas=`sheet.png
size: 16,8
format: RGBA8888
filter: Linear,Linear
repeat: none
tile
  rotate: false
  xy: 0,0
  size: 8,8
  orig: 8,8
  offset: 0,0
  index: -1
turn
  rotate: true
  xy: 8,0
  size: 8,8
  orig: 8,8
  offset: 0,0
  index: -1`;
const entry=(name,data)=>({file:new File([data],name)});
const companion=[entry('draft.atlas.txt',atlas),entry('sheet.png',image)];
const load=data=>importSpineFiles([entry('draft.json',JSON.stringify(data)),...companion]);
const simple=()=>({skeleton:{spine:'3.6.39'},bones:[{name:'root'}],slots:[{name:'slot',bone:'root',attachment:'tile'}],
  skins:{default:{slot:{tile:{width:8,height:8}}}},animations:{pose:{}}});
function binary(){
  const bytes=[],str=s=>bytes.push(Buffer.byteLength(s)+1,...Buffer.from(s));
  function floats(...values){for(const x of values){const b=Buffer.alloc(4);b.writeFloatBE(x);bytes.push(...b);}}
  const white=()=>bytes.push(255,255,255,255);
  str('hash');str('3.6.39');floats(8,8);bytes.push(0,1);
  str('root');floats(0,0,0,1,1,0,0,0);bytes.push(0,1);
  str('main');bytes.push(0);white();white();str('tile');bytes.push(0);
  bytes.push(0,0,0,1,0,2); // constraints, default skin, slot 0
  for(const name of ['tile','turn']){str(name);bytes.push(0,0,0);floats(0,0,0,1,1,8,8);white();}
  bytes.push(0,1);str('Cue');bytes.push(0);floats(0);str('note');
  bytes.push(1);str('旋转');bytes.push(1,0,1,0,1);floats(.25);str('turn');
  bytes.push(1,0,1,1,2);floats(0,0,0);bytes.push(0);floats(.5,10,0);
  bytes.push(0,0,0,0,0,1);floats(.25);bytes.push(0,3);floats(.75);bytes.push(0);
  return Uint8Array.from(bytes);
}

test('binary folder import ignores duplicate downloads and loose art, preserves turns, signed cues and editable motion',async()=>{
  const bytes=binary();
  const data=[entry('draft(1).skel',bytes),entry('draft.skel',bytes),entry('draft.spine','unrelated'),entry('tile.png','loose'),...companion];
  const p=await importSpineFiles(data);
  assert.deepEqual(validateProjectWorkspace(createProject(p)),[]);
  const [clip]=p.animations;
  assert.equal(clip.name,'旋转');assert.equal(clip.duration,.5);
  assert.deepEqual(clip.events,[{name:'Cue',time:.25,intValue:-2,floatValue:.75,stringValue:'note'}]);
  assert.equal(Object.keys(p.textures).length,1);assert.equal(p.sourceRig.file,'draft.skel');
  assert.match(p.sourceRig.sha256,/^[0-9a-f]{64}$/);
  assert.equal(samplePose(p,clip,.25).root.x,5);
  assert.deepEqual(clip.meshMotion.order,[{time:0,ids:['part_0']},{time:.25,ids:['part_1']}]);
  assert.deepEqual(p.layers[1].surface.uv,[{x:1,y:0},{x:1,y:1},{x:0,y:1},{x:0,y:0}]);
  const q=await importSpineFiles(data);assert.notEqual(p.id,q.id);
});

test('invalid exports and incomplete atlases stop before producing a scene',async()=>{
  await assert.rejects(importSpineFiles([entry('raw.spine','')]),/源工程/);
  await assert.rejects(importSpineFiles([entry('draft.skel',binary().slice(0,-1)),...companion]),/不完整/);
  await assert.rejects(importSpineFiles([entry('draft.skel',binary())]),/draft\.atlas/);
  await assert.rejects(importSpineFiles([entry('draft.skel',binary()),companion[0]]),/sheet\.png/);
  await assert.rejects(importSpineFiles([entry('draft.skel',binary()),companion[0],entry('sheet.png','wrong')]),/PNG/);
  const p=simple();p.skeleton.spine='4.2.00';await assert.rejects(load(p),/4\.2\.00/);
  const q=simple();q.skins.default.slot.tile.path='unknown';await assert.rejects(load(q),/unknown/);
});

test('multiple directory batches retain relative paths, matching the chosen rig to its own atlas page',async()=>{
  const item=(path,value)=>({isFile:true,name:path.split('/').at(-1),fullPath:path,file:done=>done(new File([value],path.split('/').at(-1)))});
  const batches=[[item('/first/draft.skel',binary()),item('/first/draft.atlas',atlas),item('/first/sheet.png',image)],
    [item('/other/draft.skel',binary()),item('/other/draft.atlas',atlas),item('/other/sheet.png','broken')],[]];
  const dir={isDirectory:true,createReader:()=>({readEntries:done=>done(batches.shift())})};
  const files=await readProjectDrop({items:[{webkitGetAsEntry:()=>dir}],files:[]});
  assert.equal(files.length,6);
  const entries=spineEntries(files);
  assert.deepEqual(entries.map(e=>e.path),['first/draft.skel','first/draft.atlas','first/sheet.png','other/draft.skel','other/draft.atlas','other/sheet.png']);
  const result=await importSpineFiles(entries,{choose:(label,items)=>{assert.equal(label,'骨架');return items.indexOf('first/draft.skel');}});
  assert.equal(result.layers.length,2);
});

test('missing packed page can be recovered only from a complete set of matching region PNGs',async()=>{
  const tile=createCanvas(8,8).toBuffer('image/png'),skel=entry('draft.skel',binary());
  const files=[skel,companion[0],entry('tile.png',tile)];
  await assert.rejects(importSpineFiles(files),/sheet.png/);
  const p=await importSpineFiles([...files,entry('turn.png',tile)]);
  assert.deepEqual(p.sourceRig.loosePages,['sheet.png']);assert.equal(Object.keys(p.textures).length,2);
  assert.deepEqual(p.layers[1].rect,{x:0,y:0,width:8,height:8});
});

test('JSON skins overlay defaults while preserving a weighted mesh and per-influence offsets',async()=>{
  const p=simple();p.bones.push({name:'tip',parent:'root',x:8});
  const mesh={type:'mesh',path:'tile',uvs:[0,0,1,0,0,1],triangles:[0,1,2],hull:3,
    vertices:[2,0,0,0,.5,1,-8,0,.5, 1,1,0,0,1, 1,0,0,8,1]};
  p.skins.sun={slot:{tile:mesh}};p.skins.rain={slot:{tile:{path:'turn',width:8,height:8}}};
  p.skins={sun:p.skins.sun,rain:p.skins.rain,default:p.skins.default};
  p.animations.pose={bones:{tip:{translate:[{}, {time:1,x:4}]}},deform:{sun:{slot:{tile:[{},{time:1,offset:2,vertices:[2,0]}]}}}};
  const scene=await importSpineFiles([entry('draft.json',JSON.stringify(p)),...companion],{choose:(label,items)=>items.indexOf('sun')});
  const [ox]=scene.sourceRig.origin;
  const pt=getLayerVertices(scene,samplePose(scene,'pose',1),scene.layers[0]);
  assert.equal(scene.sourceRig.skin,'sun');assert.equal(scene.name,'draft · sun');
  assert.equal(scene.appearances.normal.name,'sun');
  assert.ok(Math.abs(pt[0].x-ox-3)<.001);assert.ok(Math.abs(pt[1].x-ox-12)<.001);
});

test('animated clipping and two-color tint follow draw order, picking and partial retiming',async()=>{
  const p=simple();p.slots.unshift({name:'mask',attachment:'half',bone:'root'});
  p.skins.default.mask={half:{type:'clipping',end:'slot',vertexCount:4,vertices:[-4,-4,0,-4,0,4,-4,4]}};
  p.animations.pose={slots:{slot:{twoColor:[{light:'ff0000ff',dark:'000000'},{time:1,light:'00ff00ff',dark:'000000'}]}},
    deform:{default:{mask:{half:[{},{time:1,offset:2,vertices:[4,0,4,0]}]}}}};
  const scene=await load(p),[x,y]=scene.sourceRig.origin;
  const next=editTiming(scene,'pose',{type:'stretch',start:.2,end:.8,duration:1.2});
  const pose=samplePose(next,'pose',.8),g=createCanvas(10,10).getContext('2d');g.translate(5-x,5-y);
  renderCharacter(g,next,pose,null,{textureImages:{atlas_0:canvas}});
  const pixel=xx=>[...g.getImageData(xx,5,1,1).data];
  // Both midpoints are 127.5 before quantization to a canvas byte.
  const [red,green,blue,alpha]=pixel(4);
  assert.ok(Math.abs(red-127.5)<=.5&&Math.abs(green-127.5)<=.5);
  assert.deepEqual([blue,alpha],[0,255]);assert.equal(pixel(8)[3],0);
  assert.ok(layerUV(next,pose,next.layers[0],{x:x+1,y}));assert.equal(layerUV(next,pose,next.layers[0],{x:x+3,y}),null);
  next.animations[0].meshMotion.order[0].ranges[0].to=2;assert.ok(validateProject(next).length);
});

test('two-joint IK preserves an off-axis elbow, with the tip reaching the animated target',async()=>{
  const p=simple();p.bones.push({name:'upper',parent:'root',length:10},{name:'lower',parent:'upper',x:10,y:3,length:7},{name:'goal',parent:'root',x:12,y:5});
  p.slots[0].bone='lower';p.ik=[{name:'reach',target:'goal',bones:['upper','lower']}];
  p.animations.pose={bones:{goal:{translate:[{}, {time:1,x:-6,y:4}]}}};
  const scene=await load(p);
  for(const t of [0,.5,1]){
    const m=computeBoneMatrices(scene,samplePose(scene,'pose',t)).lower,b=scene.bones.find(item=>item.id==='lower');
    const x=m[0]*b.tipX+m[2]*b.tipY+m[4],y=m[1]*b.tipX+m[3]*b.tipY+m[5];
    assert.ok(Math.hypot(x-1360-12+t*6,y-1950+5+t*4)<.1);
  }
});

test('path positions, extreme scale and non-inherited axes survive serialization',async()=>{
  const p=simple();p.bones.push({name:'follow',parent:'root',length:5},{name:'glow',parent:'root'},{name:'hat',parent:'glow',transform:'noScale'});
  p.slots.unshift({name:'rail',bone:'root',attachment:'line'});p.slots[1].bone='follow';
  p.skins.default.rail={line:{type:'path',vertexCount:6,vertices:[-5,0,0,0,10,0,20,0,30,0,35,0]}};
  p.path=[{name:'path',target:'rail',bones:['follow']}];
  p.animations.pose={paths:{path:{position:[{},{time:1,position:1}]}},bones:{glow:{scale:[{},{time:1,x:1000,y:1000}]}}};
  const scene=JSON.parse(JSON.stringify(await load(p)));assert.deepEqual(validateProject(scene),[]);
  const matrices=computeBoneMatrices(scene,samplePose(scene,'pose',.5));
  assert.ok(Math.abs(matrices.follow[4]-15)<.01);assert.ok(Math.abs(matrices.glow[0]-500.5)<.01);
  assert.ok(Math.abs(matrices.hat[0]-1)<.01);
});

test('equivalent binary and JSON exports produce the same scene data, including event defaults',async()=>{
  const p=simple();p.slots[0].name='main';
  p.skins.default={main:{tile:{width:8,height:8},turn:{width:8,height:8}}};
  p.events={Cue:{string:'note'}};
  p.animations={'旋转':{slots:{main:{attachment:[{time:.25,name:'turn'}]}},
    bones:{root:{translate:[{},{time:.5,x:10}]}},events:[{name:'Cue',time:.25,int:-2,float:.75}]}};
  const scene=await load(p),other=await importSpineFiles([entry('draft.skel',binary()),...companion]);
  for(const key of ['bones','layers','animations','textures'])assert.deepEqual(scene[key],other[key]);
});

test('a rotated crop on a second atlas page retains the original lower-left offset',async()=>{
  const p=simple();p.skins.default.slot.tile={path:'trimmed',width:12,height:16};
  const second=`\n\nsub/extra.png\nsize: 16,8\ntrimmed\n  rotate: true\n  xy: 2,1\n  size: 6,8\n  orig: 12,16\n  offset: 1,5`;
  const entries=[entry('draft.json',JSON.stringify(p)),entry('draft.atlas',atlas+second),companion[1],{...entry('extra.png',image),path:'sub/extra.png'}];
  const scene=await importSpineFiles(entries),layer=scene.layers[0],[x,y]=scene.sourceRig.origin;
  assert.deepEqual(layer.rect,{x:2,y:1,width:8,height:6});
  assert.equal(scene.textures[layer.texture].name,'sub/extra.png');
  assert.deepEqual(getLayerVertices(scene,{},layer).map(v=>[Math.round(v.x-x),Math.round(v.y-y)]),[[1,3],[-5,3],[-5,-5],[1,-5]]);
});

test('tiny negative residuals keep deform indices intact and invalid weights still fail import',async()=>{
  const p=simple();p.bones.push({name:'edge',parent:'root'});
  const mesh={type:'mesh',uvs:[0,0,1,0,0,1],triangles:[0,1,2],hull:3,
    vertices:[2,0,3,0,-.00003,1,0,0,1.00003, 1,0,8,0,1.00259, 1,0,0,8,1]};
  p.skins.default.slot.tile=mesh;
  p.animations.pose={deform:{default:{slot:{tile:[{},{time:1,offset:2,vertices:[5,0,2,0]}]}}}};
  const scene=await load(p),layer=scene.layers[0];
  assert.equal(scene.sourceRig.normalizedVertices,2);
  assert.deepEqual(layer.surface.weights[0].map(w=>w.weight),[0,1]);
  const points=getLayerVertices(scene,samplePose(scene,'pose',1),layer);
  for(const [i,expected] of [5,10,0].entries())assert.ok(Math.abs(points[i].x-scene.sourceRig.origin[0]-expected)<.001);
  mesh.vertices[4]=-.2;await assert.rejects(load(p),/权重/);
  mesh.vertices[4]=0;mesh.vertices[8]=.2;await assert.rejects(load(p),/权重/);
});

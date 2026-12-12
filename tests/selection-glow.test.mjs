import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {createSelectionGlow,selectionGeometry,drawSelectionOverlay} from '../dist/selection-overlay.js';
import {renderCharacter} from '../dist/engine.js';
import {createLegacyProject} from './fixtures/legacy-project.mjs';

const require=createRequire(import.meta.url);
let graphics;
try{graphics=require('@napi-rs/canvas');}catch(error){
  if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;
  graphics=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'@napi-rs/canvas'));
}
const createCanvas=(w,h)=>graphics.createCanvas(w,h);
const alpha=(canvas,x,y)=>canvas.getContext('2d').getImageData(x,y,1,1).data[3];
const total=canvas=>{const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let sum=0;for(let i=3;i<pixels.length;i+=4)sum+=pixels[i];return sum;};
function centroid(canvas,minY=0){
  const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let sum=0,x=0,y=0;
  for(let row=minY;row<canvas.height;row++)for(let col=0;col<canvas.width;col++){const a=pixels[(row*canvas.width+col)*4+3];sum+=a;x+=col*a;y+=row*a;}
  return{x:x/sum,y:y/sum};
}
function fixture(){
  const normal=createCanvas(30,90),g=normal.getContext('2d');
  g.fillStyle='#e8e0c3';g.fillRect(12,5,6,75);g.fillRect(7,20,16,4);
  const heavy=createCanvas(30,90),h=heavy.getContext('2d');h.drawImage(normal,0,0);h.clearRect(12,40,6,10);
  const project={version:2,renderMode:'layers',canvas:{width:120,height:120},appearance:'normal',
    appearances:{normal:{texture:'normal'},heavy:{texture:'heavy'}},textures:{normal:{width:30,height:90},heavy:{width:30,height:90}},
    bones:[{id:'root',kind:'group',preset:{type:'generic'},parent:null,x:0,y:0,tipX:0,tipY:0},{id:'blade',kind:'bone',parent:'root',x:35,y:20,tipX:35,tipY:85},{id:'other',kind:'bone',parent:'root',x:85,y:20,tipX:85,tipY:85}],
    layers:[{id:'blade_pic',bone:'blade',x:20,y:10,width:30,height:90,rect:{x:0,y:0,width:30,height:90},texture:'normal',z:0}],animations:[]};
  return{project,textureImages:{normal,heavy}};
}
function render(fixture,patch={},glow=createSelectionGlow({createCanvas})){
  const canvas=createCanvas(120,120),g=canvas.getContext('2d');
  const result=glow.draw(g,{...fixture,selectedIds:['blade'],pose:{},effects:false,revision:1,...patch});
  return{canvas,result,glow};
}

test('selection halo follows visible image alpha and leaves both texture interiors and crop rectangles unpainted',()=>{
  const data=fixture(),{canvas}=render(data);
  assert.ok(alpha(canvas,30,55)>10,'the narrow sword edge must have a visible exterior rim');
  assert.equal(alpha(canvas,35,55),0,'opaque artwork must never receive a colored selection fill');
  assert.equal(alpha(canvas,20,10),0,'transparent atlas crop corners must not form a rectangular outline');
  assert.equal(alpha(canvas,2,2),0,'unrelated background stays transparent');
  assert.ok(total(canvas)>0);
});

test('glow uses the current appearance alpha and invalidates a cached normal skin',()=>{
  const data=fixture(),glow=createSelectionGlow({createCanvas});
  const normal=render(data,{},glow);assert.equal(alpha(normal.canvas,35,55),0);
  data.project.appearance='heavy';
  const heavy=render(data,{},glow);
  assert.equal(heavy.result.cacheHit,false);
  assert.ok(alpha(heavy.canvas,35,50)>8,'the real cut-out in the damaged texture gains a narrow alpha edge');
  assert.ok(alpha(heavy.canvas,35,55)<8,'a thin outline must not flood the middle of a transparent cut-out');
});

test('glow follows posed images, and a steady frame reuses its bounded raster',()=>{
  const data=fixture(),glow=createSelectionGlow({createCanvas}),still=render(data,{},glow);
  const cached=render(data,{},glow);assert.equal(cached.result.cacheHit,true);assert.equal(total(cached.canvas),total(still.canvas));
  const moved=render(data,{pose:{blade:{x:22,y:8}}},glow);assert.equal(moved.result.cacheHit,false);
  assert.ok(Math.abs(centroid(moved.canvas).x-centroid(still.canvas).x-22)<.25);
  assert.ok(Math.abs(centroid(moved.canvas).y-centroid(still.canvas).y-8)<.25);
});

test('a weighted layer halo follows deformed vertices instead of its undeformed crop',()=>{
  const data=fixture();data.project.bones.push({id:'tip',kind:'bone',parent:'blade',x:35,y:85,tipX:35,tipY:95});
  data.project.layers[0].skin={cols:1,rows:1,weights:[[{bone:'blade',weight:1}],[{bone:'blade',weight:1}],[{bone:'tip',weight:1}],[{bone:'tip',weight:1}]]};
  const rest=render(data),bent=render(data,{pose:{tip:{x:24}}});
  assert.ok(centroid(bent.canvas,75).x-centroid(rest.canvas,75).x>16,'the outline follows the skinned lower edge');
  const actual=createCanvas(120,120);renderCharacter(actual.getContext('2d'),data.project,{tip:{x:24}},null,{textureImages:data.textureImages,effects:false});
  const ink=actual.getContext('2d').getImageData(0,0,120,120).data,halo=bent.canvas.getContext('2d').getImageData(0,0,120,120).data;
  for(let i=3;i<ink.length;i+=4)if(ink[i]===255)assert.equal(halo[i],0,'glow cannot cover an opaque deformed pixel');
});

test('multi-selection forms separate image contours and exact layer selection distinguishes images on the same bone',()=>{
  const data=fixture();data.project.layers.push({...data.project.layers[0],id:'second_pic',bone:'blade',x:70,z:1});
  const one=render(data,{layerIds:['blade_pic']});
  assert.ok(alpha(one.canvas,30,55)>10);assert.equal(alpha(one.canvas,80,55),0);
  const both=render(data,{layerIds:['blade_pic','second_pic']});
  assert.ok(alpha(both.canvas,30,55)>10);assert.ok(alpha(both.canvas,80,55)>10);
  assert.equal(alpha(both.canvas,60,55),0,'two objects must not produce one bounding rectangle');
  assert.deepEqual(both.result.selectedLayers,['blade_pic','second_pic']);
});

test('opaque layers in front fully occlude the selected material in the glow mask',()=>{
  const data=fixture(),cover=createCanvas(120,120);cover.getContext('2d').fillRect(0,0,120,120);
  data.textureImages.cover=cover;data.project.textures.cover={width:120,height:120};
  data.project.layers.push({id:'cover',bone:'other',x:0,y:0,width:120,height:120,rect:{x:0,y:0,width:120,height:120},texture:'cover',appearanceLinked:false,z:1});
  const {canvas}=render(data);assert.equal(total(canvas),0,'hidden selection must not shine through an opaque front layer');
});

test('retired single-image data produces no glow and cannot reuse a previous preset selection',()=>{
  const glow=createSelectionGlow({createCanvas});
  const valid=render(fixture(),{},glow);assert.ok(total(valid.canvas)>0);
  const rejected=render({project:createLegacyProject('',120,120)},{selectedIds:['root']},glow);
  assert.equal(rejected.result.drawn,false);assert.equal(rejected.result.cacheHit,false);
  assert.equal(total(rejected.canvas),0,'invalid input cannot draw either old mesh geometry or a cached outline');
});

test('viewport buffers cap memory and honor uncached in-progress edits',()=>{
  const data=fixture(),allocated=[],glow=createSelectionGlow({createCanvas:(w,h)=>{const surface=createCanvas(w,h);allocated.push(surface);return surface;}}),calls=[];
  const target={canvas:{width:6000,height:4000},getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0}),save(){},restore(){},setTransform(){},drawImage(...args){calls.push(args);}};
  const result=glow.draw(target,{...data,pose:{},selectedIds:['blade'],effects:false,revision:1});
  assert.ok(result.width<=2048&&result.height<=2048);assert.ok(result.width*result.height<=2097152);assert.equal(calls.length,1);
  assert.ok(allocated.every(surface=>surface.width*surface.height<=2097152),'all raster surfaces stay within the memory budget');
  assert.ok(allocated[2].width*allocated[2].height<result.width*result.height/10,'the blur itself uses a small selection region');
  target.canvas.width=3000;target.canvas.height=2000;
  const resized=glow.draw(target,{...data,pose:{},selectedIds:['blade'],effects:false,revision:1});
  assert.equal(resized.cacheHit,false,'same buffer dimensions at a new viewport scale cannot reuse old pixels');
  const before=render(data,{},glow);data.project.layers[0].x+=11;
  const active=render(data,{cache:false},glow);assert.equal(active.result.cacheHit,false);assert.ok(centroid(active.canvas).x>centroid(before.canvas).x+10);
});

test('manipulation overlay draws no influence polygons, hides bone segments outside bone tools, and labels only the primary node',()=>{
  const data=fixture(),geometry=selectionGeometry(data.project,{},'blade'),calls=[];
  const context=new Proxy({measureText:text=>({width:text.length*6})},{get:(target,key)=>target[key]||((...args)=>calls.push([key,...args]))});
  drawSelectionOverlay(context,geometry,{zoom:1});
  assert.equal(calls.some(([type])=>type==='lineTo'||type==='fillRect'||type==='fillText'),false);
  assert.ok(calls.some(([type,x,y])=>type==='arc'&&x===35&&y===20),'a small pivot remains available for direct manipulation');
  calls.length=0;drawSelectionOverlay(context,geometry,{zoom:1,stage:'rig',primary:false});
  assert.ok(calls.some(([type])=>type==='lineTo'));assert.equal(calls.some(([type])=>type==='fillText'),false);
  calls.length=0;drawSelectionOverlay(context,geometry,{zoom:1,stage:'rig',primary:true});
  assert.ok(calls.some(([type])=>type==='fillText'));
});

test('particle-only selection uses emitter guides without a halo allocation or a particle sample',()=>{
  const data=fixture();data.project.layers=[];data.project.bones=[{id:'fx',kind:'emitter',parent:null,x:60,y:60,tipX:1000,tipY:1000,emitter:{radius:20,direction:-90,spread:40}}];
  let allocations=0;
  const glow=createSelectionGlow({createCanvas:()=>{allocations++;throw new Error('Particle selection cannot allocate an alpha mask');}});
  const canvas=createCanvas(120,120),result=glow.draw(canvas.getContext('2d'),{...data,selectedIds:['fx'],get fxFrame(){throw new Error('Particle selection cannot sample the live effect');}});
  assert.equal(result.drawn,false);assert.equal(allocations,0);assert.equal(total(canvas),0);
  const geometry=selectionGeometry(data.project,{},'fx');
  assert.equal(geometry.bounds.minX,40);assert.equal(geometry.bounds.maxX,80);
  assert.equal(geometry.bounds.minY,40);assert.equal(geometry.bounds.maxY,80,'legacy bone tips cannot enlarge an emitter selection');
  drawSelectionOverlay(canvas.getContext('2d'),geometry,{showOrigin:false});
  assert.ok(total(canvas)>0,'emitter range, direction and spread remain visible with the transform center owned by Gizmo');
  assert.equal(alpha(canvas,10,100),0,'guides only describe the emitter, not live particle positions');
});

test('selected particles do not acquire individual orange rims alongside selected image nodes',()=>{
  const data=fixture();data.project.bones.push({id:'fx',kind:'emitter',parent:'root',x:100,y:85,tipX:100,tipY:85,emitter:{radius:0}});
  const frame={particles:[{node:'fx',x:100,y:85,a:1,b:0,c:0,d:1,size:16,color:[1,.5,0,1],shape:'circle',blend:'add',z:100}],ribbons:[]};
  const result=render(data,{selectedIds:['blade','fx'],effects:true,fxFrame:frame});
  assert.ok(alpha(result.canvas,30,55)>10,'the selected image keeps its contour');
  assert.equal(alpha(result.canvas,108,85),0,'a live particle edge must not gain a second outline');
  assert.deepEqual(result.result.selectedLayers,['blade_pic']);
});

test('root role alone cannot change descendant highlighting; root and child emitters have identical selection semantics',()=>{
  const rootData=fixture();rootData.project.bones[0].kind='emitter';rootData.project.bones[0].emitter={radius:5};
  const rootSelection=render(rootData,{selectedIds:['root']});
  assert.equal(rootSelection.result.drawn,false,'an emitter must not implicitly select all its children just because it is the root');
  const nestedData=fixture();nestedData.project.bones[0]={...rootData.project.bones[0],parent:'container'};
  nestedData.project.bones.unshift({id:'container',kind:'node',parent:null});
  const childSelection=render(nestedData,{selectedIds:['root']});
  assert.equal(childSelection.result.drawn,rootSelection.result.drawn);
  assert.deepEqual(childSelection.result.selectedLayers,rootSelection.result.selectedLayers);
});

test('selection overlay does not duplicate the dedicated rotation ring or scale handles',()=>{
  const data=fixture(),geometry=selectionGeometry(data.project,{},'blade'),calls=[];
  const context=new Proxy({measureText:text=>({width:text.length*6})},{get:(target,key)=>target[key]||((...args)=>calls.push([key,...args]))});
  for(const tool of ['move','rotate','scale']){
    calls.length=0;drawSelectionOverlay(context,geometry,{tool,showOrigin:false});
    assert.equal(calls.some(([type])=>['arc','lineTo','fillRect','strokeRect'].includes(type)),false,'primary transform handles belong to transform-gizmo.js');
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {EDGE_PADDING as P, nearestEdge, extendEdge, repairEdges} from '../dist/edge-repair.js';
import {createSourceLayerProject,splitLayerByPolygon} from '../dist/source-layers.js';
import {addNode} from '../dist/asset-model.js';
import {getLayerMatrix,transformPoint,getLayerTextureId,validateProject,exportRuntime} from '../dist/engine.js';

const require=createRequire(import.meta.url);
let lib;
try{lib=require('@napi-rs/canvas');}catch(e){
  if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw e;
  lib=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'@napi-rs/canvas'));
}
globalThis.document={createElement:()=>lib.createCanvas(1,1)};
function artwork(color){
  const canvas=lib.createCanvas(18,12),g=canvas.getContext('2d');
  g.fillStyle=color;g.fillRect(2,2,10,8);
  g.fillStyle='#ff00ff';g.fillRect(12,0,6,12);
  return {width:18,height:12,src:canvas.toDataURL()};
}
function fixture(){
  const base=artwork('#c80000'),p=createSourceLayerProject({...base,presetType:'character'});
  p.textures.light=artwork('#00b400');p.textures.heavy=artwork('#000091');
  p.appearances.light.texture='light';p.appearances.heavy.texture='heavy';
  Object.assign(p.layers[0],{appearanceLinked:true,rect:{x:2,y:2,width:10,height:8},rotation:35,width:20,height:24});
  p.layers.push({...structuredClone(p.layers[0]),id:'other'});
  return p;
}
async function images(p){
  return Object.fromEntries(await Promise.all(Object.entries(p.textures).map(async([id,t])=>[id,await lib.loadImage(t.src)])));
}
function paint(l,x,y){
  const w=l.rect.width+2*P,mask=new Uint8Array(w*(l.rect.height+2*P));
  mask[(P+y)*w+P+x]=1;return mask;
}
async function pixel(p,skin,x,y,l=p.layers[0]){
  const im=await lib.loadImage(p.textures[getLayerTextureId(p,l,skin)].src),canvas=lib.createCanvas(im.width,im.height),ctx=canvas.getContext('2d');
  ctx.drawImage(im,0,0);return [...ctx.getImageData(l.rect.x+x,l.rect.y+y,1,1).data];
}

test('nearest opacity seeds match exhaustive Euclidean distances, including empty rows',()=>{
  const width=39,height=18,data=new Uint8ClampedArray(width*height*4),seeds=[1,6,64,207,310,512,677];
  for(const i of seeds)data[i*4+3]=255;
  const map=nearestEdge({data,width,height});
  for(let i=0;i<width*height;i++){
    const d=s=>((i%width)-(s%width))**2+(Math.floor(i/width)-Math.floor(s/width))**2;
    assert.equal(d(map[i]),Math.min(...seeds.map(d)));
  }
  assert.ok(nearestEdge({width,height,data:data.fill(0)}).every(i=>i===-1));
});
test('brush only changes selected clear pixels within reach and keeps antialiased edges intact',()=>{
  const data=new Uint8ClampedArray(28);data.set([8,4,6,255,3,9,3,17],4);
  const original=data.slice();
  const patch=extendEdge({width:7,height:1,data},new Uint8Array([0,1,1,1,0,1,1]),3);
  assert.equal(patch.count,1);assert.deepEqual(data,original);
  original.set([8,4,6,255],12);assert.deepEqual(patch.pixels,original);
});
test('three appearances use their own crops and added padding keeps rotation and scale fixed',async()=>{
  const p=fixture(),before=structuredClone(p);
  const out=repairEdges(p,'source',await images(p),{mask:paint(p.layers[0],11,3),reach:3});
  assert.deepEqual(p,before);assert.deepEqual(out.layers[1],p.layers[1]);assert.deepEqual(out.animations,p.animations);
  assert.deepEqual(validateProject(out),[]);assert.equal(exportRuntime(out).layers[0].rect.width,14);
  const colors=await Promise.all(['normal','light','heavy'].map(s=>pixel(out,s,13,3)));
  assert.deepEqual(colors,[[200,0,0,255],[0,180,0,255],[0,0,145,255]]);
  const pose={root:{rotation:22,x:5,y:8}};
  const a=transformPoint(getLayerMatrix(p,pose,'source'),{x:3,y:7});
  const b=transformPoint(getLayerMatrix(out,pose,'source'),{x:7,y:7});
  assert.ok(Math.hypot(a.x-b.x,a.y-b.y)<1e-6);
});
test('repairing only one appearance leaves shared appearance textures visually unchanged',async()=>{
  const p=fixture();p.layers[0].appearanceLinked=false;
  const out=repairEdges(p,'source',await images(p),{mask:paint(p.layers[0],10,4),reach:3,all:false,appearance:'light'});
  const colors=await Promise.all(['normal','light','heavy'].map(s=>pixel(out,s,11,4)));
  assert.deepEqual(colors.map(c=>c[3]),[0,255,0]);
  assert.deepEqual(await pixel(out,'heavy',3,2),[200,0,0,255]);
});

test('nested preset repairs use owner variants and keep independent appearance sources',async()=>{
  const p=fixture(),owner=addNode(p,'group','root','Clothing','clothing',9,6);
  owner.preset={type:'generic',appearance:'night',appearances:{day:{name:'Day',texture:'normal'},night:{name:'Night',texture:'light'}}};
  p.bones.find(node=>node.id==='source_image').parent=owner.id;
  for(const layer of p.layers)layer.appearanceRoot=owner.id;
  const before=structuredClone(p),loaded=await images(p);
  const sample=async(project,id,x,y)=>{
    const view=structuredClone(project);view.bones.find(node=>node.id===owner.id).preset.appearance=id;
    return pixel(view,'heavy',x,y);
  };
  const all=repairEdges(p,'source',loaded,{mask:paint(p.layers[0],11,3),reach:3});
  assert.equal(all.layers[0].appearanceRoot,owner.id);assert.deepEqual(Object.keys(all.layers[0].textureOverrides),['day','night']);
  assert.deepEqual(await sample(all,'day',13,3),[200,0,0,255]);assert.deepEqual(await sample(all,'night',13,3),[0,180,0,255]);
  const selected=repairEdges(p,'source',loaded,{mask:paint(p.layers[0],10,4),reach:3,all:false});
  assert.equal((await sample(selected,'day',11,4))[3],0);assert.deepEqual(await sample(selected,'night',11,4),[0,180,0,255]);
  const other=repairEdges(p,'source',loaded,{mask:paint(p.layers[0],10,4),reach:3,all:false,appearance:'day'});
  assert.deepEqual(await sample(other,'day',11,4),[200,0,0,255]);assert.equal((await sample(other,'night',11,4))[3],0);
  assert.deepEqual(all.layers[1],p.layers[1]);assert.deepEqual(p,before);
  for(const result of [all,selected,other]){
    assert.deepEqual(result.bones,p.bones);assert.deepEqual(result.appearances,p.appearances);assert.deepEqual(validateProject(result),[]);
  }
});
test('repairing the remainder of a cut keeps both original and foreground intact',async()=>{
  const p=createSourceLayerProject(artwork('#c80000'));
  const split=await splitLayerByPolygon(p,'source',[{x:4,y:4},{x:8,y:4},{x:8,y:8},{x:4,y:8}],await images(p));
  const l=split.project.layers.find(l=>l.id===split.remainderLayerId),x=4-l.x,y=5-l.y;
  assert.equal((await pixel(split.project,'normal',x,y,l))[3],0);
  const out=repairEdges(split.project,l.id,await images(split.project),{mask:paint(l,x,y),reach:3});
  assert.deepEqual(await pixel(out,'normal',x,y,out.layers.find(k=>k.id===l.id)),[200,0,0,255]);
  for(const other of split.project.layers.filter(k=>k.id!==l.id))assert.deepEqual(out.layers.find(k=>k.id===other.id),other);
});
test('invalid masks, missing textures, empty repairs and locked layers fail safely',async()=>{
  const p=fixture(),ims=await images(p),mask=paint(p.layers[0],10,4);
  assert.throws(()=>repairEdges(p,'source',ims,{mask:new Uint8Array(1),reach:5}),/无效/);
  assert.throws(()=>repairEdges(p,'source',{}, {mask,reach:4}),/载入/);
  assert.throws(()=>repairEdges(p,'source',ims,{mask:paint(p.layers[0],2,2),reach:5}),/透明像素/);
  p.layers[0].locked=true;
  assert.throws(()=>repairEdges(p,'source',ims,{mask,reach:5}),/解锁/);
});

import {gradientSkin} from '../dist/skin-weights.js';
test('padded repair preserves original skinned attachment and reprojects its gradient',async()=>{
  const p=fixture(),l=p.layers[0];
  const {preset,...root}=p.bones[0];p.bones.push({...root,id:'strand',name:'发丝',kind:'bone',parent:'root'});
  l.bone='strand';l.skin=gradientSkin(l,6,3,'root','right');
  const out=repairEdges(p,'source',await images(p),{mask:paint(l,11,3),reach:3});
  assert.deepEqual(validateProject(out),[]);
  const s=out.layers[0].skin;assert.notDeepEqual(s,l.skin);
  assert.deepEqual(s.weights[0],l.skin.weights[0]);
  assert.deepEqual(s.weights.at(-1),l.skin.weights.at(-1));
  assert.deepEqual(s.weights[3],l.skin.weights[3]);
});

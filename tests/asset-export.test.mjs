import test, {before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {exportLayers} from '../dist/io.js';
import {newAsset,addImageNode} from '../dist/asset-model.js';
import {validateProject} from '../dist/engine.js';

const require=createRequire(import.meta.url);
let graphics;
try {graphics=require('@napi-rs/canvas');}
catch(error) {
  if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) throw error;
  graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');
}
const previous={document:globalThis.document,Image:globalThis.Image,
  createObjectURL:URL.createObjectURL,revokeObjectURL:URL.revokeObjectURL,setTimeout:globalThis.setTimeout};
const downloads=[],urls=new Map();
before(()=>{
  globalThis.Image=graphics.Image;
  globalThis.document={baseURI:'https://atelier.test/',body:{appendChild(){}},createElement(tag){
    if (tag==='canvas') return graphics.createCanvas(1,1);
    assert.equal(tag,'a');
    return {style:{},click(){downloads.push({filename:this.download,blob:urls.get(this.href)});},remove(){}};
  }};
  URL.createObjectURL=blob=>{const url='blob:export-test-'+urls.size;urls.set(url,blob);return url;};
  URL.revokeObjectURL=url=>urls.delete(url);
  globalThis.setTimeout=(fn,delay,...args)=>{
    const timer=previous.setTimeout(fn,delay,...args);
    if (delay===60000) timer.unref();
    return timer;
  };
});
after(()=>{
  for (const key of ['document','Image']) {
    if (previous[key]===undefined) delete globalThis[key];else globalThis[key]=previous[key];
  }
  URL.createObjectURL=previous.createObjectURL;URL.revokeObjectURL=previous.revokeObjectURL;
  globalThis.setTimeout=previous.setTimeout;
});

function png(color=null,width=12,height=10) {
  const canvas=graphics.createCanvas(width,height),g=canvas.getContext('2d');
  if (color) {
    g.fillStyle=color;g.fillRect(0,0,width,height);
    g.clearRect(6,5,1,1);
  }
  return canvas.toDataURL('image/png');
}
function fixture() {
  const p=newAsset('character','Layer export',64,64,png(null,1,1));
  const n=addImageNode(p,'root',{src:png('#cc2233'),width:12,height:10,name:'Artwork'},30,30);
  const l=p.layers.at(-1);
  l.appearanceLinked=true;l.rect={x:4,y:2,width:5,height:6};
  l.width=30;l.height=36;l.rotation=17;l.opacity=.7;
  p.appearances.normal.texture=l.texture;
  p.selectedBone=n.id;p.selectedLayer=l.id;
  return p;
}
function appearance(p,id,color,name='Same display name') {
  const texture='color_'+Object.keys(p.textures).length;
  p.textures[texture]={src:png(color),width:12,height:10};
  Object.defineProperty(p.appearances,id,{value:{name,texture},enumerable:true,writable:true,configurable:true});
  return texture;
}

// Decode the exported bytes, including their real stored ZIP directory. No
// archive or manifest is constructed by the test harness.
async function unzip(blob) {
  assert.equal(blob.type,'application/zip');
  const bytes=new Uint8Array(await blob.arrayBuffer()),view=new DataView(bytes.buffer),files=new Map();
  let offset=0;
  while (view.getUint32(offset,true)===0x04034b50) {
    assert.equal(view.getUint16(offset+8,true),0,'expected a stored ZIP entry');
    assert.ok(view.getUint16(offset+6,true)&0x0800,'filenames must retain UTF-8 identifiers');
    const size=view.getUint32(offset+18,true),nameLength=view.getUint16(offset+26,true),extraLength=view.getUint16(offset+28,true);
    const name=new TextDecoder().decode(bytes.subarray(offset+30,offset+30+nameLength));
    assert.equal(files.has(name),false,'duplicate ZIP member '+name);
    const start=offset+30+nameLength+extraLength;
    files.set(name,bytes.slice(start,start+size));offset=start+size;
  }
  assert.equal(view.getUint32(offset,true),0x02014b50);
  const end=bytes.length-22;assert.equal(view.getUint32(end,true),0x06054b50);
  assert.equal(view.getUint16(end+10,true),files.size);
  assert.equal(view.getUint32(end+16,true),offset);
  return files;
}
const json=(files,name)=>JSON.parse(new TextDecoder().decode(files.get(name)));
async function exported(p) {
  assert.deepEqual(validateProject(p),[]);
  const original=structuredClone(p),count=downloads.length,result=await exportLayers(p);
  assert.deepEqual(p,original,'export mutated the editable project');
  assert.equal(downloads.length,count+1);assert.equal(downloads.at(-1).blob,result.blob);
  assert.equal(downloads.at(-1).filename,result.filename);
  const files=await unzip(result.blob),manifest=json(files,'manifest.json'),rig=json(files,'rig.atelier.json');
  assert.deepEqual(manifest,JSON.parse(JSON.stringify(result.manifest)));
  assert.equal(manifest.layerCount,manifest.layers.length);
  for (const layer of manifest.layers) {
    assert.deepEqual(Object.keys(layer.assets),manifest.states);
    for (const asset of Object.values(layer.assets)) assert.ok(files.has(asset.file),'missing PNG '+asset.file);
  }
  assert.deepEqual(validateProject(rig),[]);
  return {result,files,manifest,rig};
}
async function pixels(bytes) {
  const image=await graphics.loadImage(Buffer.from(bytes)),canvas=graphics.createCanvas(image.width,image.height),g=canvas.getContext('2d');
  g.drawImage(image,0,0);
  return {width:image.width,height:image.height,data:g.getImageData(0,0,image.width,image.height).data};
}
function assertCrop(image,color) {
  assert.equal(image.width,5);assert.equal(image.height,6);
  for (let y=0;y<6;y++) for (let x=0;x<5;x++) {
    const i=(y*5+x)*4,expected=x===2&&y===3?[0,0,0,0]:[...color,255];
    assert.deepEqual([...image.data.slice(i,i+4)],expected,`incorrect atlas crop at ${x},${y}`);
  }
}

test('a normal-only project exports actual art once without invented damage states or carrier PNGs',async()=>{
  const p=fixture(),{files,manifest,rig}=await exported(p);
  assert.deepEqual(manifest.states,['normal']);assert.equal(manifest.layerCount,1);
  assert.deepEqual([...files.keys()],['layers/normal/000-sprite.png','rig.atelier.json','manifest.json']);
  assert.equal(manifest.layers[0].id,'sprite');
  assert.deepEqual(manifest.layers[0].placement,{x:24,y:25,width:30,height:36,rotation:17,opacity:.7});
  assert.deepEqual(manifest.layers[0].sourceRect,{x:4,y:2,width:5,height:6});
  assert.equal(rig.layers.length,1);assert.ok(rig.layers.every(l=>!l.carrier),'canonical presets must not invent compatibility layers');
  assert.ok(![...files.keys()].some(name=>/canvas_base|\/light\/|\/heavy\//.test(name)));
  assertCrop(await pixels(files.get(manifest.layers[0].assets.normal.file)),[204,34,51]);
});

test('custom appearance IDs export their selected textures and explicit layer overrides with exact RGBA crops',async()=>{
  const p=fixture(),moon=appearance(p,'moon_glow','#2255dd'),broken=appearance(p,'brokenArmor_2','#ddaa11');
  p.textures.override={src:png('#22bb77'),width:12,height:10};
  p.layers[0].textureOverrides={brokenArmor_2:'override'};
  p.appearance='moon_glow';
  const {files,manifest}=await exported(p),layer=manifest.layers[0];
  assert.deepEqual(manifest.states,['normal','moon_glow','brokenArmor_2']);
  assert.equal(layer.assets.moon_glow.texture,moon);assert.equal(layer.assets.brokenArmor_2.texture,'override');
  assert.notEqual(layer.assets.brokenArmor_2.texture,broken);
  assert.equal(layer.assets.moon_glow.file,'layers/moon_glow/000-sprite.png');
  assert.equal(layer.assets.brokenArmor_2.file,'layers/brokenArmor_2/000-sprite.png');
  assert.equal([...files.keys()].filter(name=>name.endsWith('.png')).length,3);
  assertCrop(await pixels(files.get(layer.assets.normal.file)),[204,34,51]);
  assertCrop(await pixels(files.get(layer.assets.moon_glow.file)),[34,85,221]);
  assertCrop(await pixels(files.get(layer.assets.brokenArmor_2.file)),[34,187,119]);
});

test('normal, light and heavy retain existing paths, hidden authored layers and unlinked textures',async()=>{
  const p=fixture();appearance(p,'light','#33aa66');appearance(p,'heavy','#6633aa');
  addImageNode(p,'root',{src:png('#cc2233'),width:12,height:10,name:'Artwork'},0,0);
  p.layers[1].visible=false;p.layers[1].id='../same/name';
  const {files,manifest}=await exported(p);
  assert.deepEqual(manifest.states,['normal','light','heavy']);assert.equal(manifest.layerCount,2);
  for (const state of manifest.states) {
    assert.equal(manifest.layers[0].assets[state].file,`layers/${state}/000-sprite.png`);
    assert.equal(manifest.layers[1].assets[state].file,`layers/${state}/001-same-name.png`);
  }
  const hidden=manifest.layers[1];assert.equal(hidden.visible,false);assert.equal(hidden.appearanceLinked,false);
  assert.deepEqual(files.get(hidden.assets.normal.file),files.get(hidden.assets.light.file));
  assert.deepEqual(files.get(hidden.assets.normal.file),files.get(hidden.assets.heavy.file));
  assert.equal([...files.keys()].filter(name=>name.endsWith('.png')).length,6);
});

test('unsafe, normalized and case-colliding appearance IDs get stable unique directories while manifest IDs remain exact',async()=>{
  const p=fixture();p.name='../../export\\layers';
  const ids=['../../normal','night/blue','night\\blue','night-blue','Ｎｏｒｍａｌ','.',
    '..','__proto__','constructor','rainy','a'.repeat(80)+'x','a'.repeat(80)+'y'];
  for (const id of ids) appearance(p,id,'#2255dd');
  const first=await exported(p),layer=first.manifest.layers[0],paths=Object.values(layer.assets).map(a=>a.file);
  assert.deepEqual(first.manifest.states,['normal',...ids]);
  assert.equal(new Set(paths.map(name=>name.normalize('NFKC').toLowerCase())).size,paths.length);
  assert.equal(layer.assets.rainy.file,'layers/rainy/000-sprite.png');
  assert.ok(Object.hasOwn(layer.assets,'__proto__'));
  for (const path of paths) {
    const parts=path.split('/');assert.equal(parts.length,3);assert.equal(parts[0],'layers');
    assert.ok(parts.every(part=>part&&part!=='.'&&part!=='..'));
    assert.doesNotMatch(path,/[\\:\x00-\x1f]/);
  }
  assert.doesNotMatch(first.result.filename,/[\\/]/);
  const reversed=structuredClone(p);
  reversed.appearances=Object.fromEntries(Object.entries(reversed.appearances).reverse());
  const second=await exported(reversed),other=second.manifest.layers[0];
  for (const id of ['normal',...ids]) assert.equal(other.assets[id].file,layer.assets[id].file,'directory changed when appearance order changed');
});

test('an empty preset produces a valid editable rig and an empty PNG manifest',async()=>{
  const p=newAsset('effect','Empty effect',64,64,png(null,1,1)),{files,manifest}=await exported(p);
  assert.deepEqual(manifest.states,['normal']);assert.equal(manifest.layerCount,0);assert.deepEqual(manifest.layers,[]);
  assert.deepEqual([...files.keys()],['rig.atelier.json','manifest.json']);
});

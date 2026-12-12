import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {getLayerVertices,getLayerTriangles,getLayerOutline,getLayerCorners,collectBounds,
  renderCharacter,applyEdit,validateProject,exportRuntime} from '../dist/engine.js';
import {presetFixture} from './helpers/preset-fixture.mjs';

const require=createRequire(import.meta.url);
let gfx;
try { gfx=require('@napi-rs/canvas'); }
catch (e) {
  if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) throw e;
  gfx=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');
}
const weight=(bone,weight=1)=>({bone,weight});
function demo(){
  return presetFixture({format:'atelier-motion',version:2,renderMode:'layers',canvas:{width:64,height:64},
    animations:[{id:'idle',name:'Static',duration:1,loop:true,tracks:{},events:[]}],bones:[{id:'root',x:0,y:0,tipX:0,tipY:10},{id:'tip',parent:'root',x:24,y:24,tipX:36,tipY:36}],
    textures:{base:{width:80,height:80,src:'main.png'},heavy:{width:80,height:80,src:'alt.png'}},
    appearances:{normal:{texture:'base'},heavy:{texture:'heavy'}},
    layers:[{id:'cloth',bone:'root',texture:'base',x:8,y:8,width:32,height:32,z:0,
      rect:{x:16,y:24,width:32,height:32},
      skin:{cols:2,rows:2,weights:Array.from({length:9},(_,i)=>i<3?[weight('root')]:i<6?
        [weight('tip',.5),weight('root',.5)]:[weight('tip')])}}]});
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7, a+' != '+b);

test('layer grids use row-major UVs, TL-BR splits, and deformed perimeter vertices',()=>{
  const p=demo(),l=p.layers[0], pose={root:{x:4,y:-2},tip:{x:8}};
  assert.deepEqual(getLayerTriangles(l.skin),[[0,1,4],[0,4,3],[1,2,5],[1,5,4],[3,4,7],[3,7,6],[4,5,8],[4,8,7]]);
  const v=getLayerVertices(p,pose,'cloth');
  assert.deepEqual(v,[{x:12,y:6},{x:28,y:6},{x:44,y:6},{x:16,y:22},{x:32,y:22},{x:48,y:22},{x:20,y:38},{x:36,y:38},{x:52,y:38}]);
  assert.deepEqual(getLayerOutline(p,pose,l),[0,1,2,5,8,7,6,3].map(i=>v[i]));
  assert.deepEqual(getLayerCorners(p,pose,l),[0,2,8,6].map(i=>v[i]));
  delete l.skin;
  assert.deepEqual(getLayerVertices(p,pose,l),getLayerCorners(p,pose,l));
  assert.deepEqual(getLayerVertices(p,pose,'missing'),[]);
});
test('static rotation precedes world transforms and bounds include interior points',()=>{
  const p=demo(),l=p.layers[0];
  l.rotation=90;
  const v=getLayerVertices(p,{root:{x:2},tip:{rotation:90}},l);
  near(v[0].x,42);near(v[0].y,8);
  near(v[5].x,18);near(v[5].y,32);
  near(v[8].x,10);near(v[8].y,8);
  l.skin.weights=l.skin.weights.map((_,i)=>[weight(i===4?'tip':'root')]);
  const bounds=collectBounds(p,{tip:{x:70,y:-50}},3);
  near(bounds.maxX,97);near(bounds.minY,-29);
});
test('validation checks skin shape, density, influence limits, normalization and existing IDs',()=>{
  const p=demo(),l=p.layers[0],valid=l.skin;
  assert.deepEqual(validateProject(p),[]);
  const malformed=[null,{},42,{...valid,cols:1},{...valid,rows:2.5},{...valid,cols:17},{...valid,weights:valid.weights.slice(1)}];
  for(const value of [[weight('missing')],[weight('tip',0),weight('root')],[weight('tip',NaN)],[weight('root',.5),weight('root',.5)],
      [weight('tip',.9)],[weight('tip',1.00001)],[weight('root',-.3)],[null],null,[]]){
    malformed.push({...valid,weights:[value,...valid.weights.slice(1)]});
  }
  for(const skin of malformed){
    l.skin=skin;
    assert.match(validateProject(p).join(' '),/skin/);
    assert.throws(()=>exportRuntime(p),/skin/);
  }
});
test('non-destructive skin edits, runtime export and reassignment to an existing influence',()=>{
  const p=demo(), skin=p.layers[0].skin;
  const update=(source,patch)=>applyEdit(source,{type:'update_layer',id:'cloth',patch});
  const a=update(p,{bone:'tip'});
  for (const list of a.layers[0].skin.weights) assert.deepEqual(list,[weight('tip')]);
  const b=update(a,{skin:null});
  assert.equal('skin' in b.layers[0],false);
  const c=update(b,{skin,bone:'root'});
  const runtime=exportRuntime(c);
  assert.deepEqual(runtime.layers[0].skin,skin);
  assert.notEqual(runtime.layers[0].skin,skin);
  assert.equal(p.layers[0].bone,'root');
});

async function atlas(color){
  const c=gfx.createCanvas(80,80),g=c.getContext('2d');
  g.fillStyle='blue';g.fillRect(0,0,80,80);g.clearRect(16,24,32,32);
  g.fillStyle=color;g.fillRect(16,24,32,32);
  return gfx.loadImage(c.toDataURL());
}
test('skinned atlas respects appearance, translucent texels and global opacity without seams or neighbors',async()=>{
  const p=demo(),c=gfx.createCanvas(128,128),g=c.getContext('2d');
  const textureImages={base:await atlas('red'),heavy:await atlas('rgba(0,255,0,0.5)')};
  p.layers[0].opacity=.5;
  g.translate(2,4);g.scale(2,2);
  const before=g.getTransform();
  const result=renderCharacter(g,p,{tip:{x:8}},null,{textureImages,appearance:'heavy'});
  assert.equal(result.layersDrawn,1);assert.equal(result.trianglesDrawn,8);
  assert.equal(result.bounds.maxX,48);
  assert.deepEqual(g.getTransform(),before);
  const pixels=g.getImageData(0,0,128,128).data;
  for(let y=20;y<84;y++)for(let x=0;x<128;x++){
    const i=(y*128+x)*4;
    const u=x+.5-18-(y+.5-20)*.25;
    if(u<0||u>=64)assert.equal(pixels[i+3],0);
    else {
      assert.equal(pixels[i],0);assert.equal(pixels[i+1],255);assert.equal(pixels[i+2],0);
      assert.ok(Math.abs(pixels[i+3]-64)<=1);
    }
  }
});
test('bind-pose skinned layers and unskinned layers preserve identical pixels',async()=>{
  const p=demo(),c=gfx.createCanvas(55,64),g=c.getContext('2d');
  const textureImages={base:await atlas('rgba(125,56,89,.7)')};
  p.layers[0].rotation=12;
  const render=()=>{
    g.clearRect(0,0,55,64);
    renderCharacter(g,p,{},null,{textureImages});
    return g.getImageData(0,0,55,64).data;
  };
  const withSkin=render();
  delete p.layers[0].skin;
  assert.deepEqual(render(),withSkin);
});

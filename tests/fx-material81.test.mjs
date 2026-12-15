import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset} from '../dist/asset-model.js';
import {exportRuntime} from '../dist/engine.js';
import {addArc} from '../dist/fx-arc.js';
import {createMaterial,bindMaterial,writeBatchMaterialOverrides} from '../dist/fx-material-desk.js';
import {fxShader,sampleFxMaterial} from '../dist/fx-render.js';
import {createCanvas} from '@napi-rs/canvas';

test('shared material follows source, copies and instance overrides remain independent',()=>{
  const p=newAsset('effect','双实例',600,400,null,{rootKind:'group'});
  const a=addArc(p).layer,b=addArc(p).layer,id=createMaterial(p,'金白');
  for(const item of [a,b])bindMaterial(p,'layer',item.id,id);
  a.fxMaterial.overrides.color='#0088ff';
  p.fxMaterials[id].color='#ffbb66';
  const copy=createMaterial(p,'备份',id);
  p.fxMaterials[id].color='#fff5cd';
  const out=exportRuntime(p);
  assert.equal(sampleFxMaterial(out,out.layers[0].fxMaterial).color,'#0088ff');
  assert.equal(sampleFxMaterial(out,out.layers[1].fxMaterial).color,'#fff5cd');
  assert.equal(out.fxMaterials[copy].color,'#ffbb66');
  assert.throws(()=>createMaterial(p,'备份'));
  a.locked=true;
  assert.throws(()=>bindMaterial(p,'layer',a.id,copy));
});

test('batch material edits and resets affect only selected instance channels',()=>{
  const p=newAsset('effect','卡框流光',600,400,null,{rootKind:'group'});
  const id=createMaterial(p,'流光');
  p.fxMaterials[id].intensity=2;
  const [a,b,c]=Array.from({length:3},()=>addArc(p).layer);
  for(const item of [a,b,c])bindMaterial(p,'layer',item.id,id);
  a.fxMaterial.overrides.alpha=.4;
  c.fxMaterial.overrides.color='#7fcdef';
  const ids=[a.bone,b.bone];
  const source=structuredClone(p.fxMaterials);
  writeBatchMaterialOverrides(p,'node',ids,'color','#cecbff');
  writeBatchMaterialOverrides(p,'layer',[a.id,b.id],'intensity',.8);
  assert.deepEqual(a.fxMaterial.overrides,{alpha:.4,color:'#cecbff',intensity:.8});
  assert.deepEqual(b.fxMaterial.overrides,{color:'#cecbff',intensity:.8});
  assert.deepEqual(c.fxMaterial.overrides,{color:'#7fcdef'});
  assert.deepEqual(p.fxMaterials,source);
  b.locked=true;
  assert.throws(()=>writeBatchMaterialOverrides(p,'node',ids,null),/只读或已锁定/);
  assert.equal(a.fxMaterial.overrides.intensity,.8);
  b.locked=false;
  writeBatchMaterialOverrides(p,'node',ids,null);
  assert.deepEqual(a.fxMaterial.overrides,{alpha:.4});
  assert.deepEqual(b.fxMaterial.overrides,{});
  p.fxMaterials[id].intensity=5;
  assert.equal(sampleFxMaterial(p,a.fxMaterial).intensity,5);
  assert.equal(sampleFxMaterial(p,b.fxMaterial).intensity,5);
  assert.equal(sampleFxMaterial(p,c.fxMaterial).color,'#7fcdef');
});

test('gradient positions remap grayscale and multiply source alpha without changing the disabled pass',()=>{
  const image=createCanvas(3,1),ctx=image.getContext('2d');
  const pixels=ctx.createImageData(3,1);
  pixels.data.set([0,0,0,128,128,128,128,255,255,255,255,255]);
  ctx.putImageData(pixels,0,0);
  const scene={fxMaterials:{tone:{gradientEnabled:true,gradientStops:[
    {position:0,color:'#ff0000',alpha:.5},{position:128/255,color:'#00ff00',alpha:.5},{position:1,color:'#0000ff',alpha:1}
  ]}}};
  const draw=overrides=>{
    const params=sampleFxMaterial(scene,{id:'tone',overrides});
    const shade=fxShader(ctx,{gray:image},params,0,{texture:'gray'});
    const actual=new Uint8ClampedArray(12);
    for(let i=0;i<3;i++)shade(actual,i*4,(i+.5)/3,.5,(i+.5)/3);
    return [...actual];
  };
  assert.deepEqual(draw(),[255,0,0,64,0,255,0,128,0,0,255,255]);
  assert.deepEqual(draw({gradientEnabled:false}),[...pixels.data]);
  assert.deepEqual(draw({gradientStops:[{position:0,color:'#000000',alpha:0}]}),draw());
});

test('an independently moving detail texture respects the common fixed mask',()=>{
  const image=color=>{
    const surface=createCanvas(2,1),ctx=surface.getContext('2d');
    ctx.fillStyle=color[0];ctx.fillRect(0,0,1,1);
    ctx.fillStyle=color[1];ctx.fillRect(1,0,1,1);
    return surface;
  };
  const images={main:image(['#ff0000','#ff0000']),detail:image(['#0000ff','#00ff00']),mask:image(['#ffffff','#000000'])};
  const ctx=images.main.getContext('2d');
  ctx.imageSmoothingEnabled=false;
  const tone={mainTexture:'main',maskTexture:'mask',maskClock:'fixed',maskSpeedX:99,
    detailTexture:'detail',detailEnabled:true,detailSpeedX:.5};
  const sample=(time,u,overrides)=>{
    const params=sampleFxMaterial({fxMaterials:{tone}},{id:'tone',overrides});
    const shade=fxShader(ctx,images,params,time);
    const rgba=new Uint8ClampedArray(4);
    shade(rgba,0,u,.5,u);
    return [...rgba];
  };
  assert.deepEqual(sample(0,.25),[0,0,255,255]);
  assert.deepEqual(sample(1,.25),[0,255,0,255]);
  assert.equal(sample(0,.75)[3],0);
  assert.equal(sample(1,.75)[3],0);
  assert.deepEqual(sample(1,.25,{detailEnabled:false}),[255,0,0,255]);
  assert.deepEqual(sample(1,.25,{detailAlpha:0}),[255,0,0,255]);
});

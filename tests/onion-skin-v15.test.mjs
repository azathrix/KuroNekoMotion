import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {onionSampleTimes,createOnionSkin} from '../dist/onion-skin.js';
import {createPosePreview} from '../dist/editor-interaction.js';

globalThis.OffscreenCanvas=class{constructor(w,h){return createCanvas(w,h);}};
test('adjacent-key onion sampling follows one side through the loop seam, without duplicate endpoints',()=>{
  const opts={time:.1,duration:1,count:2,keys:[0,.1,.33,.82,1],direction:'before'};
  assert.deepEqual(onionSampleTimes({...opts,loop:true}).map(s=>s.time),[.82,0]);
  assert.deepEqual(onionSampleTimes(opts).map(s=>s.time),[0]);
  assert.deepEqual(onionSampleTimes({...opts,direction:'after'}).map(s=>s.time),[.82,.33]);
});
test('onion samples skip non-loop bounds and duplicate loop poses at short durations',()=>{
  assert.deepEqual(onionSampleTimes({time:0,duration:1,fps:10,frames:2}),[{time:.2,side:1,distance:1}]);
  assert.deepEqual(onionSampleTimes({time:1,duration:1,fps:10,frames:2}),[{time:.8,side:-1,distance:1}]);
  const loop=onionSampleTimes({time:0,duration:1,fps:10,frames:2,loop:true});
  assert.equal(loop.length,2);assert.ok(Math.abs(loop[0].time-.8)<1e-8);assert.ok(Math.abs(loop[1].time-.2)<1e-8);
  assert.deepEqual(onionSampleTimes({time:0,duration:.1,fps:10,frames:1,loop:true,count:2}),[]);
  assert.deepEqual(onionSampleTimes({time:NaN,duration:1}),[]);
});
test('onion count is bounded, uses the selected frame rate and renders distant poses first',()=>{
  const result=onionSampleTimes({time:.5,duration:1,fps:20,frames:2,count:50});
  assert.deepEqual(result.map(v=>v.distance),[2,2,1,1]);
  assert.ok(Math.abs(result[0].time-.3)<1e-8);
  assert.ok(Math.abs(result[3].time-.6)<1e-8);
});
function fixture(){
  const image=createCanvas(10,10),paint=image.getContext('2d');paint.fillStyle='#fff';paint.fillRect(0,0,10,10);
  const project={format:'atelier-motion',version:2,renderMode:'layers',appearance:'normal',appearances:{normal:{}},canvas:{width:100,height:60},textures:{normal:{width:10,height:10,src:'test'}},
    bones:[{id:'root',parent:null,kind:'group',x:0,y:0,tipX:0,tipY:10,preset:{type:'character'}}],
    layers:[{id:'image',bone:'root',texture:'normal',appearanceLinked:false,x:0,y:20,width:10,height:10,rect:{x:0,y:0,width:10,height:10},z:0}],
    animations:[{id:'move',duration:1,loop:false,tracks:{root:[{time:0,x:10,y:0,rotation:0,easing:'linear'},{time:1,x:70,y:0,rotation:0,easing:'linear'}]}}]};
  return{project,textureImages:{normal:image}};
}
test('branch onion ignores sibling times and artwork and invalidates the image on a selection change',()=>{
  const {project,textureImages}=fixture(),renderer=createOnionSkin(),ctx=createCanvas(100,60).getContext('2d');
  for(const [id,x,time] of [['a',5,.2],['b',35,.4]]){
    project.bones.push({id,parent:'root',kind:'group',x:0,y:0,tipX:0,tipY:10});
    project.layers.push({...project.layers[0],id,bone:id,x});
    project.animations[0].tracks[id]=[{time,x:0,y:0,rotation:0}];
  }
  const args={project,textureImages,animationId:'move',time:.5,direction:'before',mode:'keys',branch:true};
  const a=renderer.draw(ctx,{...args,selected:'a'});
  assert.equal(a.samples[0].time,.2);
  assert.ok(ctx.getImageData(30,24,1,1).data[3]>0);
  assert.equal(ctx.getImageData(60,24,1,1).data[3],0);
  ctx.clearRect(0,0,100,60);
  const b=renderer.draw(ctx,{...args,selected:'b'});
  assert.equal(b.samples[0].time,.4);assert.equal(b.cacheHit,false);
  assert.ok(ctx.getImageData(72,24,1,1).data[3]>0);
});
test('actual onion renderer tints recorded past and future poses without writing animation data',()=>{
  const canvas=createCanvas(100,60),ctx=canvas.getContext('2d'),renderer=createOnionSkin(),{project,textureImages}=fixture(),before=structuredClone(project);
  const options={project,textureImages,animationId:'move',time:.5,fps:10,frames:2,opacity:.4,revision:1};
  const first=renderer.draw(ctx,options),pixel=x=>[...ctx.getImageData(x,25,1,1).data];
  assert.equal(first.drawn,true);assert.equal(first.cacheHit,false);
  const previous=pixel(31),next=pixel(55);assert.ok(previous[2]>previous[0]&&previous[3]>0,'past is blue');assert.ok(next[0]>next[2]&&next[3]>0,'future is pink');
  assert.equal(pixel(44)[3],0,'renderer does not include current pose');
  ctx.clearRect(0,0,100,60);assert.equal(renderer.draw(ctx,options).cacheHit,true);
  assert.equal(renderer.draw(ctx,{...options,revision:2}).cacheHit,false);
  assert.deepEqual(project,before);
});
test('onion cache respects camera transforms and bounds backing surfaces',()=>{
  const canvas=createCanvas(3000,2000),ctx=canvas.getContext('2d'),renderer=createOnionSkin(),input={...fixture(),animationId:'move',time:.5,fps:10,frames:2};
  const first=renderer.draw(ctx,input);assert.ok(first.width<=1400&&first.height<=1400&&first.width*first.height<=1_400_000);
  ctx.translate(20,30);assert.equal(renderer.draw(ctx,input).cacheHit,false);
  renderer.clear();assert.equal(renderer.draw(ctx,input).cacheHit,false);
});
test('curve trial is isolated, survives pose edits and is removed on choosing hold interpolation',()=>{
  const {project}=fixture(),preview=createPosePreview(),context={project,revision:1,animationId:'move',time:.5,stage:'animate'},curve=[.2,.1,.8,.9],before=structuredClone(project);
  preview.update(context,'root',{x:10,easing:'bezier',curve});curve[0]=.99;
  preview.update(context,'root',{x:20});assert.deepEqual(preview.entries(context).root.curve,[.2,.1,.8,.9]);
  const valid=preview.entries(context);assert.throws(()=>preview.update(context,'root',{curve:[NaN,0,1,1]}));assert.deepEqual(preview.entries(context),valid);
  preview.update(context,'root',{easing:'step'});assert.equal(preview.entries(context).root.easing,'step');assert.equal('curve' in preview.entries(context).root,false);
  assert.deepEqual(project,before);preview.clear();assert.equal(!!preview.has(context),false);
});

test('bone-only ghosts use ancestor keys while drawing only the requested branch',()=>{
  const {project,textureImages}=fixture(),skin=createOnionSkin(),ctx=createCanvas(100,60).getContext('2d');
  project.bones.push({id:'arm',parent:'root',kind:'bone',x:12,y:21,tipX:22,tipY:31});
  const args={project,textureImages,animationId:'move',time:.5,direction:'before',mode:'keys',branch:true,selected:'arm'};
  const pixels=()=>ctx.getImageData(0,0,100,60).data.some(v=>v!==0);
  skin.draw(ctx,args);assert(!pixels());
  const result=skin.draw(ctx,{...args,skeleton:true});
  assert.deepEqual(result.samples.map(s=>s.time),[0]);assert(!result.cacheHit);assert(pixels());
  assert(skin.draw(ctx,{...args,skeleton:true}).cacheHit);
});

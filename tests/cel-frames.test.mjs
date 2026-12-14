import test from 'node:test';
import assert from 'node:assert/strict';
import {canAppend,clipInfo,examine,toScene} from '../dist/cel-frames.js';
import {readRecipe} from '../dist/cel-recipe.js';
import {validateProject} from '../dist/engine.js';

const info=(changes={})=>clipInfo({width:1280,height:672,foot:[370,600],action:'attack',name:'攻击',
  first:5,last:7,contact:6,loop:false,fps:30,frames:120,...changes});
const images=(width=1280,height=672)=>[0,1,2].map(n=>({name:n+'.png',width,height,src:'data:image/png;base64,'+n+'ABC'}));

test('原像素入轨，裁段相对事件与时间轴保持真实帧率',()=>{
  const {next,layerId}=toScene(info(),images(),'演出');
  assert.deepEqual(validateProject(next),[]);
  assert.ok(canAppend(next));
  assert.deepEqual(next.canvas,{width:1280,height:672});
  assert.equal(next.bones.find(n=>n.id==='foot').y,600);
  const [clip]=next.animations;
  assert.equal(clip.duration,.1);
  assert.deepEqual(clip.events,[{name:'hit_frame',time:1/30}]);
  assert.deepEqual(clip.imageTracks[layerId].map(k=>[k.x,k.y,k.width,k.height,k.time]),[0,.033333333,.066666667].map(t=>[0,0,1280,672,t]));
});

test('跨画幅追加动作时按固定脚底对齐，不修改旧动作或原对象',()=>{
  const {next:scene}=toScene(info(),images(),'演出');
  const before=structuredClone(scene);
  const {next,layerId}=toScene(info({width:640,height:640,foot:[320,565],contact:null}),images(640,640),'',scene);
  assert.deepEqual(scene,before);assert.deepEqual(next.animations[0],before.animations[0]);
  assert.deepEqual(validateProject(next),[]);
  assert.equal(next.animations.length,2);
  const second=next.animations[1];
  assert.notEqual(second.id,next.animations[0].id);
  assert.deepEqual(second.events,[]);
  for(const key of second.imageTracks[layerId])assert.deepEqual([key.x,key.y,key.width,key.height],[50,35,640,640]);
});

test('拒绝越界、缺帧、错误尺寸与非工坊预设',()=>{
  assert.throws(()=>info({contact:4}),/接触/);
  assert.throws(()=>info({last:120}),/起止/);
  assert.throws(()=>info({foot:[370,673]}),/脚底/);
  assert.throws(()=>info({fps:0}),/帧率/);
  assert.throws(()=>toScene(info(),images().slice(1),'角色'),/帧数/);
  assert.throws(()=>toScene(info(),images(639),'角色'),/尺寸/);
  assert.throws(()=>toScene(info(),images(),'角色',{}),/工坊/);
});

test('色键计算只影响底色，保留已有透明度，识别空帧及触边',()=>{
  const pixels=new Uint8ClampedArray(8*8*4);
  for(let p=0;p<pixels.length;p+=4)pixels.set([23,181,140,255],p);
  pixels.set([245,96,24,180],108);
  const meta=examine(pixels,8,8,{key:true});
  assert.deepEqual(meta,{box:[3,3,3,3],touch:false,center:[3,3]});
  assert.equal(pixels[3],0);assert.equal(pixels[111],180);
  pixels[3]=255;assert.equal(examine(pixels,8,8).touch,true);
  pixels.fill(0);assert.equal(examine(pixels,8,8).box,null);
});

test('配方只取本地参数及图名，拒绝越界路径和循环参考',()=>{
  const recipe={config:[1152,736,396,654,90,355527],graph:{
    5:{class_type:'LoadImage',inputs:{image:'first.png'}},
    7:{class_type:'MiniMaxH3ImageToVideo',inputs:{width:1152,height:736,length:90,prompt:'test',first_frame:['5',0],last_frame:['5',0]}},
    9:{inputs:{conditioning:['21',0]}},12:{inputs:{noise_seed:355527}},
    20:{class_type:'LoadImage',inputs:{image:'f18.png'}},
    21:{class_type:'MiniMaxH3AddGuide',inputs:{frame_idx:18,image:['20',0],positive:['7',0]}},
    29:{class_type:'Other',inputs:{}}
  }};
  const result=readRecipe(recipe);
  assert.deepEqual(result.guides,[{at:18,name:'f18.png'}]);assert.ok(!('graph' in result));
  recipe.graph[20].inputs.image='../f18.png';assert.throws(()=>readRecipe(recipe),/配方/);
  recipe.graph[20].inputs.image='f18.png';recipe.graph[21].inputs.positive=['21',0];assert.throws(()=>readRecipe(recipe),/配方/);
});

test('选段排除原片区间，保留源帧顺序和重排后的接触点',()=>{
  const clip=info({first:5,last:12,contact:11,omit:'F6，8–9,9'});
  assert.deepEqual(clip.sourceFrames,[5,7,10,11,12]);
  assert.equal(clip.contact,3);assert.equal(clip.frameCount,5);
  assert.throws(()=>info({omit:'6'}),/已排除/);
  assert.throws(()=>info({omit:'5-7'}),/至少一帧/);
  assert.throws(()=>info({omit:'2-6'}),/选段内/);
  assert.throws(()=>info({omit:'6 -'}),/排除帧/);
});
test('修帧和批量停留以原片帧号定位，图片键和接触标记使用同一个累积帧数',()=>{
  const data=info({last:8,omit:'7',holds:'5-6=3,8=2',replacements:[6,7],contact:8});
  assert.deepEqual(data.replacements,[6]);assert.deepEqual(data.starts,[0,3,6]);assert.equal(data.contactFrame,6);
  const {next,layerId}=toScene(data,images(),'试验'),a=next.animations[0];
  assert.deepEqual(a.imageTracks[layerId].map(k=>k.time),[0,.1,.2]);assert.equal(a.duration,8/30);assert.equal(a.events[0].time,.2);
  assert.throws(()=>info({holds:'3=2'}),/范围/);assert.throws(()=>info({holds:'5=0'}),/停留/);
});

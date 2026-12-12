import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {getGizmo,hitGizmo,drawGizmo,gizmoGesture} from '../dist/transform-gizmo.js';
import {getBoneWorld} from '../dist/engine.js';

const close=(actual,expected,epsilon=1e-8)=>assert.ok(Math.abs(actual-expected)<=epsilon,`${actual} != ${expected}`);
const world={x:100,y:100,matrix:[1,0,0,1,0,0]};
const at=(g,dx,dy)=>({x:g.origin.x+dx/g.zoom,y:g.origin.y+dy/g.zoom});

test('W axis and center hit targets stay the same CSS size from close-up to overview',()=>{
  for(const zoom of [.1,.5,1,2,8]){
    const gizmo=getGizmo({tool:'move',world,zoom});
    close((gizmo.axes.x.end.x-world.x)*zoom,64);
    close((gizmo.axes.y.end.y-world.y)*zoom,64);
    assert.equal(hitGizmo(gizmo,at(gizmo,0,0)),'xy');
    assert.equal(hitGizmo(gizmo,at(gizmo,6,6)),'xy');
    assert.equal(hitGizmo(gizmo,at(gizmo,32,5)),'x');
    assert.equal(hitGizmo(gizmo,at(gizmo,4,32)),'y');
    assert.equal(hitGizmo(gizmo,at(gizmo,22,22)),null);
    assert.equal(hitGizmo(gizmo,at(gizmo,80,0)),null);
  }
});

test('world translation is axis constrained, supports fine/snap, and does not mutate its inputs',()=>{
  const gizmo=getGizmo({tool:'move',world}),start=Object.freeze({x:5,y:8}),end=Object.freeze({x:29,y:42});
  assert.deepEqual(gizmoGesture(gizmo,'x',start,end),{dx:24,dy:0,rotation:0,sx:1,sy:1});
  assert.deepEqual(gizmoGesture(gizmo,'y',start,end,{snap:true}),{dx:0,dy:30,rotation:0,sx:1,sy:1});
  const fine=gizmoGesture(gizmo,'xy',start,end,{fine:true});close(fine.dx,2.4);close(fine.dy,3.4);
  const constrained=gizmoGesture(gizmo,'xy',start,end,{constrain:true});assert.equal(constrained.dx,0);assert.equal(constrained.dy,34);
});

test('R follows the actual local axes including rotated, non-uniform and reflected ancestry',()=>{
  const gizmo=getGizmo({tool:'scale',world:{...world,matrix:[0,3,-2,0,0,0]},zoom:2});
  assert.equal(hitGizmo(gizmo,at(gizmo,0,64)),'x');
  assert.equal(hitGizmo(gizmo,at(gizmo,-64,0)),'y');
  close(gizmo.axes.x.x,0);close(gizmo.axes.x.y,1);close(gizmo.axes.y.x,-1);close(gizmo.axes.y.y,0);
  const x=gizmoGesture(gizmo,'x',gizmo.axes.x.end,{x:gizmo.axes.x.end.x,y:gizmo.axes.x.end.y+16});
  close(x.sx,1.5);close(x.sy,1);
  const y=gizmoGesture(gizmo,'y',gizmo.axes.y.end,{x:gizmo.axes.y.end.x-32,y:gizmo.axes.y.end.y});
  close(y.sx,1);close(y.sy,2);
  const center=gizmoGesture(gizmo,'xy',gizmo.origin,at(gizmo,40,-40));close(center.sx,Math.exp(.5));close(center.sy,center.sx);
  const reflection=getGizmo({tool:'scale',world:{...world,matrix:[-2,0,0,4,0,0]}});assert.equal(hitGizmo(reflection,at(reflection,-64,0)),'x');
});

test('scale snapping is bounded and a perpendicular axis drag cannot accidentally resize an object',()=>{
  const gizmo=getGizmo({tool:'scale',world});
  assert.equal(gizmoGesture(gizmo,'x',world,{x:world.x,y:world.y+80}).sx,1);
  close(gizmoGesture(gizmo,'x',world,{x:world.x+16,y:world.y},{snap:true}).sx,1.3);
  assert.equal(gizmoGesture(gizmo,'x',world,{x:world.x-1000,y:world.y}).sx,.001);
  assert.equal(gizmoGesture(gizmo,'xy',world,{x:1e6,y:-1e6}).sx,100);
});

test('E is a ring, rotates across the angle seam continuously, and accepts host local-angle correction',()=>{
  const gizmo=getGizmo({tool:'rotate',world,zoom:2});
  assert.equal(hitGizmo(gizmo,world),null);
  assert.equal(hitGizmo(gizmo,at(gizmo,48,0)),'rotate');
  assert.equal(hitGizmo(gizmo,at(gizmo,0,-52)),'rotate');
  assert.equal(hitGizmo(gizmo,at(gizmo,65,0)),null);
  const start=at(gizmo,48,0);
  let previousRotation=0;
  for(const degrees of [45,90,135,179,181,225,270,315,359,361,405,450,495,540,585,630,675,719,721]){
    const angle=degrees*Math.PI/180,current=at(gizmo,48*Math.cos(angle),48*Math.sin(angle));
    const result=gizmoGesture(gizmo,'rotate',start,current,{previousRotation});
    close(result.rotation,degrees);previousRotation=result.rotation;
  }
  close(gizmoGesture(gizmo,'rotate',start,at(gizmo,0,48),{angle:47,snap:true}).rotation,45);
  close(gizmoGesture(gizmo,'rotate',start,at(gizmo,0,48),{angle:47,fine:true}).rotation,4.7);
  close(gizmoGesture(gizmo,'rotate',start,at(gizmo,0,48),{angle:-358,previousRotation:359}).rotation,362);
  close(gizmoGesture(gizmo,'rotate',start,at(gizmo,0,48),{angle:-340}).rotation,20);
});

test('root and child of the same spatial type yield identical handles, and logical Node yields none',()=>{
  const root={id:'subject',kind:'group',parent:null,x:25,y:40,tipX:25,tipY:50};
  const base={version:2,renderMode:'layers',layers:[],bones:[root]};
  const nested={...base,bones:[{id:'container',kind:'node',parent:null},{...root,parent:'container'}]};
  for(const tool of ['move','rotate','scale'])assert.deepEqual(getGizmo({tool,world:getBoneWorld(base,{},'subject')}),getGizmo({tool,world:getBoneWorld(nested,{},'subject')}));
  assert.equal(getGizmo({world:getBoneWorld(nested,{},'container')}),null);
  assert.equal(getGizmo({world,locked:true}),null);
  assert.equal(getGizmo({world,tool:'select'}),null);
  assert.equal(getGizmo({world,zoom:0}),null);
  assert.equal(getGizmo({world:{x:NaN,y:0}}),null);
  assert.equal(getGizmo({tool:'scale',world:{...world,matrix:[0,0,0,0,0,0]}}),null);
});

test('drawGizmo renders usable handles at fixed screen size and restores the host canvas state',()=>{
  const require=createRequire(import.meta.url);
  let graphics;
  try{graphics=require('@napi-rs/canvas');}catch(error){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;graphics=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'@napi-rs/canvas'));}
  for(const tool of ['move','rotate','scale'])for(const zoom of [.25,1,4]){
    const canvas=graphics.createCanvas(240,240),ctx=canvas.getContext('2d');
    ctx.translate(100,100);ctx.scale(zoom,zoom);ctx.globalAlpha=.4;ctx.strokeStyle='#ab2288';
    const before=ctx.getTransform(),gizmo=getGizmo({tool,world:{x:0,y:0,matrix:[1,0,0,1,0,0]},zoom});
    drawGizmo(ctx,gizmo,{hover:tool==='rotate'?'rotate':'x'});
    assert.equal(ctx.globalAlpha,.4);
    const after=ctx.getTransform();for(const key of ['a','b','c','d','e','f'])close(after[key],before[key]);
    const alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
    assert.ok(alpha(tool==='rotate'?148:132,100)>0,'the axis/ring must be visible at the same screen position');
    assert.equal(alpha(190,190),0,'drawing stays around the selected pivot');
    // This canvas implementation's strokeStyle getter is stale after restore;
    // verify the restored paint state through its actual raster output instead.
    ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.lineWidth=4;ctx.strokeRect(200,200,15,15);
    assert.deepEqual([...ctx.getImageData(200,205,1,1).data],[171,34,136,255]);
  }
});

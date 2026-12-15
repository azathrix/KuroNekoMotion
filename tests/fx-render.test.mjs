import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas} from '@napi-rs/canvas';
import {arcDefaults,arcMesh} from '../dist/fx-render.js';
import {collectBounds,getLayerCorners,getLayerOutline,renderCharacter} from '../dist/engine.js';

function arcProject(fields={}){
  const fxArc={...arcDefaults,...fields},width=2*fxArc.radius;
  const layer={id:'arc',bone:'root',x:12,y:16,width,height:width,fxArc,texture:'blank',rect:{x:0,y:0,width:1,height:1}};
  return {version:2,renderMode:'layers',canvas:{width:320,height:320},layers:[layer],bones:[{id:'root',kind:'group',x:0,y:0}]};
}

test('arc tips collapse, curvature stays on the same side and length UV follows tile and reverse',()=>{
  const arc={...arcDefaults,bias:.85,thickness:180,cx:10,cy:20,tile:32,reverse:true};
  const mesh=arcMesh(arc),r=arc.radius;
  assert.equal(mesh.points.length,2*(arc.segments+1));
  assert.deepEqual(mesh.points[0],mesh.points[1]);
  assert.deepEqual(mesh.points.at(-1),mesh.points.at(-2));
  assert.equal(mesh.uv[0].x,0);
  assert.equal(mesh.uv[0].y,0);
  assert.ok(Math.abs(mesh.uv[0].lengthX-r*arc.angle*Math.PI/180/32)<1e-10);
  assert.deepEqual(mesh.uv.at(-1),{x:1,y:1,lengthX:0});
  const areas=mesh.triangles.map(([i,j,k])=>{
    const [a,b,c]=[mesh.points[i],mesh.points[j],mesh.points[k]];
    return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  });
  assert.ok(areas.every(a=>a<0));
  assert.equal(arcMesh(arc),mesh);
  arc.thickness=16;
  assert.notEqual(arcMesh(arc),mesh);
  arc.cx+=30;
  assert.deepEqual(arcMesh(arc).points,arcMesh({...arc,cx:0,cy:0}).points);
});

test('ordinary canvas render draws a texture-free arc with fading inner edge and real bounds',()=>{
  const project=arcProject({radius:100,thickness:52,bias:0,angle:140,color:'#e89040'});
  const c=createCanvas(240,240),ctx=c.getContext('2d');
  const result=renderCharacter(ctx,project);
  assert.equal(result.ready,true);
  assert.deepEqual(result.missingTextures,[]);
  assert.equal(result.layersDrawn,1);
  const alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
  assert.ok(alpha(112,18)>220);
  assert.ok(alpha(112,46)>50&&alpha(112,46)<150);
  assert.ok(alpha(112,65)<20);
  assert.equal(alpha(112,83),0);
  assert.equal(getLayerCorners(project,{},'arc').length,4);
  assert.equal(getLayerOutline(project,{},'arc').length,128);
  const bounds=collectBounds(project);
  assert.equal(bounds.minY,16);
  assert.ok(bounds.height<project.layers[0].height);
  const mid=ctx.getImageData(91,39,42,1).data;
  assert.ok([...mid].filter((_,i)=>i%4===3).every(a=>a>90));
});

test('arc checker, outline and wire debug are selected by layer and do not mutate geometry',()=>{
  const project=arcProject({radius:100,thickness:52,bias:0});
  const ctx=createCanvas(240,240).getContext('2d'),alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
  const draw=mode=>{
    ctx.clearRect(0,0,240,240);
    return renderCharacter(ctx,project,{},null,{fxDebug:{layerId:'arc',mode}}).bounds;
  };
  const bounds=draw('uv');
  assert.equal(alpha(111,43),255);
  assert.notEqual(ctx.getImageData(111,43,1,1).data[0],ctx.getImageData(111,29,1,1).data[0]);
  assert.deepEqual(draw('outline'),bounds);
  assert.equal(alpha(111,43),0);
  assert.ok(alpha(111,16)>0);
  assert.deepEqual(draw('wire'),bounds);
  assert.ok(alpha(111,43)>0);
});

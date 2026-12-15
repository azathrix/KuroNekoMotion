import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas} from '@napi-rs/canvas';
import {arcDefaults,arcMesh,fxDefaults,sampleFxMaterial} from '../dist/fx-render.js';
import {collectBounds,getLayerCorners,getLayerOutline,renderCharacter,sampleEffects,samplePose} from '../dist/engine.js';
import {createEffectPlayback,emitterDefaults,trailDefaults} from '../dist/fx.js';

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

const pixel=(ctx,x,y)=>[...ctx.getImageData(x,y,1,1).data];
function bands(colors){
  const image=createCanvas(colors.length*2,2),ctx=image.getContext('2d');
  for(const [i,color] of colors.entries()){
    ctx.fillStyle=color;ctx.fillRect(i*2,0,2,2);
  }
  return image;
}

function spriteProject(params={}){
  const project=arcProject(),[layer]=project.layers;
  delete layer.fxArc;
  Object.assign(layer,{x:0,y:0,width:64,height:32,texture:'atlas',rect:{x:0,y:0,width:4,height:2},fxMaterial:{id:'m'}});
  project.textures={atlas:{src:'atlas.png',width:8,height:2}};
  project.fxMaterials={m:{name:'共用',...params}};
  project.animations=[{id:'clip',duration:2,loop:false}];
  return project;
}

test('parameter keys sample per target with shared easing and first-key hold',()=>{
  const project=spriteProject({color:'#ff0000',alpha:.7}),overrides={color:'#00ff00'};
  const clip={fxKeys:{'layer:arc':{
    progress:[{time:.2,value:.1,easing:'step'},{time:.6,value:.8}],
    mainX:[{time:.2,value:0,easing:'bezier',curve:[.25,.1,.25,1]},{time:1.2,value:1}],
    alpha:[{time:.2,value:.2,easing:'smooth'},{time:1.2,value:1}],
    color:[{time:.2,value:'#00ff00'},{time:1.2,value:'#0000ff'}]
  }}};
  const ref={id:'m',overrides},before=structuredClone(project);
  assert.equal(sampleFxMaterial(project,ref,clip,'layer:arc',0).color,'#00ff00');
  assert.equal(sampleFxMaterial(project,ref,clip,'layer:arc',.59).progress,.1);
  const middle=sampleFxMaterial(project,ref,clip,'layer:arc',.7);
  assert.match(middle.color,/^#00(?:7f|80)(?:7f|80)$/);
  assert.ok(Math.abs(middle.alpha-.6)<1e-9);
  assert.ok(middle.mainX>.8&&middle.mainX<.81);
  assert.equal(middle.progress,.8);
  assert.equal(sampleFxMaterial(project,{id:'m'},clip,'layer:other',.7).color,'#ff0000');
  assert.equal(sampleFxMaterial(project,null,null,'').color,fxDefaults.color);
  assert.deepEqual(project,before);
});

test('main scroll and image-track frames sample inside the selected crop with fixed mask',()=>{
  const atlas=bands(['red','#00ff00','blue','#ffff00']);
  const mask=bands(['black','white']);
  const project=spriteProject({mainSpeedX:1,maskTexture:'mask',maskClock:'fixed',maskSpeedX:1,maskWrap:'clamp'});
  const [clip]=project.animations;
  clip.imageTracks={arc:[{time:1,texture:'atlas',rect:{x:4,y:0,width:4,height:2}}]};
  const ctx=createCanvas(64,32).getContext('2d');
  const render=time=>{
    ctx.clearRect(0,0,64,32);
    return renderCharacter(ctx,project,samplePose(project,clip,time),null,{textureImages:{atlas,mask},smoothing:false});
  };
  assert.equal(render(0).ready,true);
  assert.deepEqual(pixel(ctx,48,16),[0,255,0,255]);
  assert.equal(pixel(ctx,24,16)[3],0);
  render(.5);
  assert.deepEqual(pixel(ctx,48,16),[255,0,0,255]);
  assert.equal(pixel(ctx,24,16)[3],0);
  render(1);
  assert.deepEqual(pixel(ctx,48,16),[255,255,0,255]);
  project.fxMaterials.m.mainWrap='clamp';
  render(1.5);
  assert.deepEqual(pixel(ctx,63,16),[255,255,0,255]);
  project.fxMaterials.m.mainChannel='b';
  render(1);
  assert.equal(pixel(ctx,63,16)[3],0);
});

test('dissolve, noise displacement, alpha, intensity and blend affect pixels independently',()=>{
  const atlas=bands(['#800000','#008000','blue','yellow']),noise=bands(['white']);
  const project=spriteProject({dissolve:'direction',progress:.5,edgeColor:'#ffffff',edgeWidth:.06,softness:.07});
  const params=project.fxMaterials.m,ctx=createCanvas(64,32).getContext('2d');
  const render=(time=0,background)=>{
    ctx.clearRect(0,0,64,32);
    if(background){ctx.fillStyle=background;ctx.fillRect(0,0,64,32);}
    return renderCharacter(ctx,project,{},null,{animationId:'clip',time,textureImages:{atlas,noise},smoothing:false});
  };
  render();
  assert.equal(pixel(ctx,8,16)[3],0);
  assert.ok(pixel(ctx,32,16)[0]>160&&pixel(ctx,32,16)[3]>120);
  assert.deepEqual(pixel(ctx,48,16),[0,128,0,255]);
  params.progress=1;render();assert.equal(pixel(ctx,48,16)[3],0);
  Object.assign(params,{progress:0,distort:1,noiseTexture:'noise'});render();
  assert.deepEqual(pixel(ctx,8,16),[0,128,0,255]);
  Object.assign(params,{distort:0,alpha:.5,intensity:2,blend:'premul'});render();
  const premul=pixel(ctx,8,16);
  assert.ok(premul[0]>250&&premul[3]>=127&&premul[3]<=128);
  params.blend='normal';render();assert.deepEqual(pixel(ctx,8,16),premul);
  render(0,'#10a020');const normal=pixel(ctx,8,16);
  params.blend='add';render(0,'#10a020');
  assert.ok(pixel(ctx,8,16)[1]>normal[1]);
});

test('one material colors an arc, an atlas particle and a fading textured trail',()=>{
  const project=arcProject({radius:20,thickness:8});
  project.layers[0].fxMaterial={id:'m'};
  project.fxMaterials={m:{color:'#80ff80'}};
  const attachment=(id,kind,x,y,config)=>({id,kind,parent:'root',x,y,tipX:x,tipY:y,[kind]:config,fxMaterial:{id:'m'}});
  project.bones.push(attachment('spark','emitter',68,50,{...emitterDefaults,texture:'atlas',columns:2,fps:2,burst:1,rate:0,life:1.4,
    radius:0,speed:0,gravityY:0,size:16,endSize:16,alphaCurve:[1,1],color:'#ff80ff',endColor:'#ff80ff'}));
  project.bones.push(attachment('trail','trail',10,70,{...trailDefaults,texture:'white',life:.5,width:14,endWidth:14,samples:16,
    tileLength:10,scroll:.2,color:'#ffffff',endColor:'#ffffff'}));
  const clip={id:'clip',duration:2,loop:false,tracks:{root:[{time:0,x:0},{time:2,x:80}]},
    effects:{spark:[{start:0,end:.5}],trail:[{start:0,end:.6}]}};
  project.animations=[clip];
  const atlas=bands(['red','blue']),white=bands(['white']),ctx=createCanvas(140,100).getContext('2d');
  const clock=createEffectPlayback();
  const render=(time,options={})=>{
    ctx.clearRect(0,0,140,100);
    const fxFrame=sampleEffects(project,clip,time,options);
    const result=renderCharacter(ctx,project,samplePose(project,clip,time),null,{fxFrame,textureImages:{atlas,white},...options});
    return {fxFrame,result};
  };
  assert.equal(render(.25).result.ready,true);
  assert.ok(pixel(ctx,68,50)[0]>110);assert.equal(pixel(ctx,68,50)[2],0);
  const {fxFrame}=render(.62,{effectPlayback:clock});
  assert.equal(fxFrame.particles[0].frame,1);
  assert.equal(pixel(ctx,68,50)[0],0);assert.ok(pixel(ctx,68,50)[2]>110);
  assert.equal(pixel(ctx,67,50)[0],0,'bilinear filtering cannot bleed red from the adjoining cell');
  const green=pixel(ctx,30,70);
  assert.ok(green[1]>green[0]&&green[3]>0);
  assert.equal(fxFrame.ribbons[0].points[0].baseU,0);
  assert.equal(fxFrame.ribbons[0].points.at(-1).baseU,1);
  assert.deepEqual(render(.62).fxFrame,fxFrame);
  const solo=render(.62,{fxSolo:new Set(['spark'])});
  assert.deepEqual([solo.result.layersDrawn,solo.result.particlesDrawn,solo.result.ribbonsDrawn],[0,1,0]);
  assert.equal(pixel(ctx,30,70)[3],0);
  clock.stop();clock.advance(.08);
  const retired=render(0,{effectPlayback:clock}).fxFrame;
  assert.equal(retired.ribbons.length,1);
  assert.equal(retired.ribbons[0].fx.time,.7);
  assert.ok(pixel(ctx,30,70)[3]<green[3]);
});

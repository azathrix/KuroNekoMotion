import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {validateProject,samplePose,getBoneWorld,computeBoneMatrices,nodeOpacity,collectBounds,
        getLayerMatrix,getLayerVertices,transformPoint,renderCharacter,applyEdit,exportRuntime} from '../dist/engine.js';
import {editTiming,mapTime} from '../dist/timing.js';
import {solveTwoBoneDetailed,rebakeContacts,contactError} from '../dist/kinematics.js';
import {gradientSkin} from '../dist/skin-weights.js';
import {presetFixture} from './helpers/preset-fixture.mjs';
const require=createRequire(import.meta.url);
let graphics;
try{graphics=require('@napi-rs/canvas');}
catch(e){
  if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw e;
  graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');
}

const near=(x,y,tol=1e-7)=>assert.ok(Math.abs(x-y)<tol, x+' ~= '+y);
const node=(id,kind,parent,x,y)=>({id,kind,parent,x,y,tipX:x+4,tipY:y});
const sample=(p,time)=>samplePose(p,'idle',time);
const doc=()=>presetFixture({
  format:'atelier-motion',version:2,renderMode:'layers',assetType:'scene',canvas:{width:64,height:64},
  textures:{t:{src:'local.png',width:12,height:12}},appearances:{normal:{texture:'t'}},
  bones:[node('root','group',null,20,20),node('panel','sprite','root',24,24),node('socket','anchor','panel',26,24)],
  layers:[{id:'art',bone:'panel',z:0,texture:'t',opacity:.5,x:18,y:18,width:12,height:12,rect:{x:0,y:0,width:12,height:12}}],
  animations:[{id:'idle',duration:1,loop:false,tracks:{
    root:[{time:0},{time:1,sx:2,sy:.5,opacity:.5,rotation:90,x:4,y:6}],
    panel:[{time:0,opacity:.5},{time:1,opacity:.5,x:1,sx:.5,sy:2}]
  }}]
},'scene');
test('V2 nested anisotropic scale, rotation, translation and parent opacity share the same pivot',()=>{
  const p=doc(),pose=sample(p,1),world=getBoneWorld(p,pose,'socket');
  assert.deepEqual(validateProject(p),[]);
  near(world.x,22);near(world.y,38);
  near(nodeOpacity(p,pose,'socket'),.25);
  const m=getLayerMatrix(p,pose,'art'),center=transformPoint(m,{x:6,y:6});
  near(center.x,22);near(center.y,36);
  const bounds=collectBounds(p,pose);
  near(bounds.minX,16);near(bounds.maxX,28);near(bounds.minY,30);near(bounds.maxY,42);
  const corners=getLayerVertices(p,pose,'art');near(corners[2].x,16);near(corners[2].y,42);
  assert.deepEqual(exportRuntime(p).animations,p.animations);
});
test('sparse preset tracks keep neutral missing channels, smooth and wrapped interpolation work',()=>{
  const p=doc(),t=p.animations[0].tracks.root;
  assert.deepEqual(sample(p,.5).socket,{rotation:0,x:0,y:0});
  near(sample(p,.5).root.sx,1.5);near(sample(p,.5).root.sy,.75);near(sample(p,.5).root.opacity,.75);
  t[0].easing='smooth';near(sample(p,.25).root.sx,1.15625);
  p.animations[0].loop=true;t[0].time=.2;t[1].time=.8;
  near(sample(p,.9).root.sx,1.75);near(sample(p,-.1).root.opacity,.625);
});
test('rigid and skinned sprites multiply owner and group alpha, invisible frames remain exportable',()=>{
  const p=doc(),sprite=graphics.createCanvas(12,12),target=graphics.createCanvas(64,64);
  sprite.getContext('2d').fillRect(0,0,12,12);
  const ctx=target.getContext('2d');
  const paint=pose=>{ctx.clearRect(0,0,64,64);return renderCharacter(ctx,p,pose,null,{textureImages:{t:sprite}});};
  for(const useMesh of [false,true]){
    if(useMesh)p.layers[0].skin=gradientSkin(p.layers[0],4,4,'root');
    const pose=sample(p,1),result=paint(pose);
    assert.equal(result.ready,true);assert.equal(result.layersDrawn,1);
    near(ctx.getImageData(22,36,1,1).data[3],32,1.1);
    if(useMesh)assert.equal(result.trianglesDrawn,32);
    pose.root.opacity=0;
    const empty=paint(pose);assert.equal(empty.layersDrawn,0);assert.equal(empty.ready,true);
    assert.equal(ctx.getImageData(22,36,1,1).data[3],0);
    assert.equal(collectBounds(p,pose).width,64);
  }
});
test('key patch, insertion, timeline clipboard and move retain authored channels',()=>{
  const p=doc(),change={type:'set_key',animationId:'idle',boneId:'root'};
  const patched=applyEdit(p,{...change,time:1,opacity:.25});
  assert.deepEqual(patched.animations[0].tracks.root[1],{...p.animations[0].tracks.root[1],opacity:.25,easing:'smooth'});
  const next=applyEdit(p,{...change,time:.5,rotation:21});
  near(sample(next,.5).root.sy,.75);near(sample(next,.5).root.sx,1.5);near(sample(next,.5).root.opacity,.75);
  const copied=editTiming(next,'idle',{type:'paste',keys:[{boneId:'panel',...next.animations[0].tracks.root[1]}]});
  const pasted=editTiming(copied,'idle',{type:'move',delta:.1,keys:[{boneId:'panel',time:.5}]});
  assert.deepEqual(sample(pasted,.6).panel,sample(next,.5).root);
  assert.equal(p.animations[0].tracks.root.length,2);
});
test('retiming isolated fades and scales adds guards even with zero translation and rotation',()=>{
  const p=doc(),cmd={type:'stretch',start:.15,end:.6,duration:.9};
  p.animations[0].tracks.root=[{time:0,opacity:0,easing:'smooth'},{time:1,opacity:1}];
  p.animations[0].tracks.panel=[{time:0,sx:1,sy:1},{time:1,sx:3,sy:.1}];
  const next=editTiming(p,'idle',cmd);
  for(let i=0;i<=80;i++){
    const t=i/80,a=sample(p,t),b=sample(next,mapTime(t,cmd.start,cmd.end,cmd.duration));
    near(a.root.opacity,b.root.opacity,.0011);near(a.panel.sx,b.panel.sx);near(a.panel.sy,b.panel.sy);
  }
});
test('invalid types, unsupported node kinds, nonfinite or out of bounds keys fail validation',()=>{
  const p=doc();
  for(const type of ['character','scene','effect','generic'])assert.deepEqual(validateProject(presetFixture(p,type)),[]);
  for(const type of ['other',undefined,null])assert.ok(validateProject({...p,bones:p.bones.map(n=>n.parent?n:{...n,preset:{type}})}).length);
  assert.ok(validateProject({...p,assetType:'scene'}).length,'the removed top-level classification must not bypass the root contract');
  const invalid=structuredClone(p);invalid.bones[0].kind='invalid';assert.ok(validateProject(invalid).length);
  for(const [channel,values] of [['sx',[null,NaN,0,-1,.0009,101]],['sy',['1',-1,Infinity]],['opacity',[1.5,-1,Infinity]]]){
    for(const value of values)assert.throws(()=>applyEdit(p,{type:'set_key',animationId:'idle',boneId:'panel',time:0,[channel]:value}));
  }
  assert.deepEqual(validateProject(applyEdit(p,{type:'set_key',animationId:'idle',boneId:'root',time:1,sx:.001,sy:100,opacity:0})),[]);
});
test('scaled IK and contact rebakes retain scale, translation and opacity across the chain',()=>{
  const p=doc();p.bones.push(node('toe','bone','socket',30,24));
  const pose={root:{x:4,y:3,sx:1.7,sy:.6,rotation:25},panel:{x:1,sx:.8,sy:1.3,opacity:.6},socket:{sx:1.2,sy:1.5,opacity:.3,x:1},toe:{sx:.9,opacity:.7}};
  const target=getBoneWorld(p,{...pose,panel:{...pose.panel,rotation:15},socket:{...pose.socket,rotation:-75}},'toe');
  const solved=solveTwoBoneDetailed(p,pose,'panel','socket',target,1,'toe');
  near(solved.error,0);
  const reached=transformPoint(computeBoneMatrices(p,solved.pose).toe,p.bones.at(-1));
  near(reached.x,target.x);near(reached.y,target.y);
  p.rig={chains:{leg:{upper:'panel',lower:'socket',end:'toe'}}};
  const a=p.animations[0];a.tracks=Object.fromEntries(Object.entries(pose).map(([k,v])=>[k,[{time:0,...v}]]));
  a.contactConstraints=[{start:0,end:1,bone:'toe',target,rotation:32,bendSign:1}];
  const out=rebakeContacts(p,'idle');
  const state=sample(out,.25);
  for(const id of Object.keys(pose))for(const channel of ['opacity','sx','sy','x','y']) near(state[id][channel]??0,pose[id][channel]??0);
  const error=contactError(out,'idle',.25)[0];near(error.position,0);near(error.rotation,0);
});

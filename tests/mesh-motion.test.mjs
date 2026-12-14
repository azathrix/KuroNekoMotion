import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createCanvas} from '@napi-rs/canvas';
import {getLayerVertices,collectBounds,renderCharacter,samplePose,validateProject,exportRuntime} from '../dist/engine.js';
import {nativeCheck,compare} from './helpers/godot-run.mjs';
import {layerDepth} from '../dist/mesh-motion.js';
import {layerUV} from '../dist/skin-tools.js';
import {editTiming} from '../dist/timing.js';
import {setNodeLocalTransform} from '../dist/node-transform.js';
import {assertGodotExportSupported} from '../dist/build-diagnostics.js';
import {visibleTimelineNodes} from '../dist/timeline.js';
import {createProject,documentSignature,updateDocument,validateProjectWorkspace} from '../dist/project-model.js';

// Original tiny two-color fixture. No external runtime, reference data or atlas.
function scene(){
  const node=(id,parent,kind='bone')=>({id,name:id,parent,kind,x:0,y:0,tipX:10,tipY:0});
  const part=(id,bone,active,rectX)=>({id,name:id,bone,visible:true,z:0,x:0,y:0,width:12,height:12,
    texture:'atlas',rect:{x:rectX,y:0,width:8,height:8},
    surface:{version:1,active,hull:3,bind:[0,0,12,12],triangles:[[0,1,2]],
      uv:[{x:1,y:0},{x:1,y:1},{x:0,y:0}],weights:[[0,0],[12,0],[0,12]].map(([x,y])=>[
        {bone:'root',x,y,weight:.75},{bone:'joint',x,y,weight:.25}])}});
  return {format:'atelier-motion',version:2,renderMode:'layers',canvas:{width:32,height:32},
    bones:[{...node('root',null,'group'),preset:{type:'character'}},node('joint','root'),node('slot','root','sprite'),node('other','root','sprite')],
    textures:{atlas:{width:16,height:8,src:'fixture.png'}},layers:[part('a','slot',true,0),part('b','slot',false,8),part('back','other',false,0)],
    animations:[{id:'move',duration:1,tracks:{joint:[{time:0,x:0},{time:1,x:8}]},meshMotion:{version:1,
      order:[{time:0,ids:['a']},{time:.5,ids:['back','b']},{time:.75,ids:['b','back']}],basis:{},
      deform:{a:[{time:0,values:Array(12).fill(0)},{time:1,values:[0,0,8,0,...Array(8).fill(0)]}]}}}]};
}

test('alternating recordings on independent mesh clips match the full fingerprint after a JSON round trip',()=>{
  const source=scene();source.name='切换动作';source.id='clips';
  source.animations.push({...structuredClone(source.animations[0]),id:'other'});
  source.textures.atlas.src='data:image/png;base64,'+'abcdef'.repeat(400);
  let p=createProject(source,{assetId:'actor'});
  const start=p.documents.actor.signature;
  for(const [index,x] of [[1,12],[0,24],[1,8],[0,8]]){
    const clip=structuredClone(p.documents.actor.scene.animations[index]);
    clip.tracks.joint[1].x=x;
    p=updateDocument(p,'actor',{recordedAnimation:clip});
    const doc=p.documents.actor;
    clip.tracks.joint[1].x=999;
    assert.equal(doc.scene.animations[index].tracks.joint[1].x,x);
    assert.equal(doc.signature,documentSignature(JSON.parse(JSON.stringify(doc.scene))));
    assert.deepEqual(validateProjectWorkspace(p),[]);
  }
  assert.equal(p.documents.actor.signature,start);
  assert.equal(p.documents.actor.dirty,false);
  const bad=structuredClone(p.documents.actor.scene.animations[0]);
  for(const [key,value] of Object.entries({x:NaN,y:Infinity,rotation:null,sx:0,sy:101,opacity:1.1})){
    bad.tracks.joint[1][key]=value;
    assert.throws(()=>updateDocument(p,'actor',{recordedAnimation:bad}),new RegExp('Invalid '+key));
    delete bad.tracks.joint[1][key];
  }
});

test('editing a preceding clip invalidates the cached signature of every following clip',()=>{
  const source=scene();source.name='场景 A';source.id='recording';
  const original=source.animations[0];
  for(const id of ['middle','last'])source.animations.push({...structuredClone(original),id,name:id});
  let p=createProject(source,{assetId:'actor'});
  const start=p.documents.actor.signature;
  for(const [index,x] of [[2,12],[2,17],[1,16],[0,10],[1,8],[2,8],[0,8]]){
    const clip=structuredClone(p.documents.actor.scene.animations[index]);
    clip.tracks.joint[1].x=x;
    p=updateDocument(p,'actor',{recordedAnimation:clip});
    const doc=p.documents.actor;
    assert.equal(doc.signature,documentSignature(doc.scene));
    assert.equal(doc.dirty,doc.signature!==start);
  }
  assert.equal(p.documents.actor.signature,start);
});

test('indexed slot exposures follow the exact change instant, including reversed draw order and UV picking',()=>{
  const p=scene();assert.deepEqual(validateProject(p),[]);
  const atlas=createCanvas(16,8),ink=atlas.getContext('2d'),g=createCanvas(32,32).getContext('2d');
  ink.fillStyle='red';ink.fillRect(0,0,8,8);ink.fillStyle='blue';ink.fillRect(8,0,8,8);
  function draw(t){
    g.clearRect(0,0,32,32);
    const result=renderCharacter(g,p,samplePose(p,'move',t),null,{textureImages:{atlas}});
    return [result.layersDrawn,...g.getImageData(4,3,1,1).data];
  }
  assert.deepEqual(draw(.49999),[1,255,0,0,255]);
  assert.deepEqual(draw(.5),[2,0,0,255,255]);
  assert.deepEqual(draw(.75),[2,255,0,0,255]);
  assert.deepEqual(layerUV(p,{},p.layers[0],{x:3,y:6}),{u:.5,v:.25});
  assert.equal(layerUV(p,{},p.layers[0],{x:10,y:10}),null);
});

test('per-influence deform, animated bone and independent slot edits all contribute once',()=>{
  const p=scene(),at=t=>getLayerVertices(p,samplePose(p,'move',t),'a');
  assert.deepEqual(at(.25),[{x:1,y:0},{x:12.5,y:0},{x:.5,y:12}]);
  setNodeLocalTransform(p,'slot',{x:5,y:3});
  assert.deepEqual(at(.25)[0],{x:6,y:3});
  setNodeLocalTransform(p,'root',{x:4});
  assert.deepEqual(at(.25)[0],{x:10,y:3});
  assert.equal(collectBounds(p,samplePose(p,'move',.25)).minX,9.5);
  assert.doesNotThrow(()=>assertGodotExportSupported(p));
  assert.throws(()=>assertGodotExportSupported({...scene(),sceneLibrary:{nested:{scene:p}}}),/嵌套场景/);
});

test('Godot indexed attachments agree on deforms, reflected bases, draw order, clipping, tint, alpha and UVs through backwards seeks',async t=>{
  const p=scene(),a=p.animations[0],m=a.meshMotion;
  p.textures.atlas.src=createCanvas(16,8).toDataURL('image/png');
  setNodeLocalTransform(p,'slot',{x:2,y:4});
  p.bones[1].rigidParent=true;
  a.tracks.root=[{time:0,sx:1.4,sy:.65,rotation:15,opacity:.7}];
  m.basis.joint=[{time:0,values:[0,1,1,1]},{time:.25,values:[.3,-1,1.5,1]}];
  m.tint={slot:[{time:0,values:[1,.5,1,.2,0,0]}]};
  m.masks=[{bone:'joint',keys:[{time:0,values:[0,0,5,0,0,10]}]}];
  m.order[0].ranges=[{mask:0,from:0,to:1}];
  a.materials={a:[{time:0,values:[1,1,1,0,0,0]},{time:1,values:[1,1,1,0,1,0]}]};
  const times=[0,.125,.25,.49999,.5,.75,.23];
  const frames=times.map(time=>{
    const pose=samplePose(p,a,time),layers=p.layers.filter(l=>layerDepth(l,pose)!=null).sort((x,y)=>layerDepth(x,pose)-layerDepth(y,pose));
    return {order:layers.map(l=>l.id),points:layers.flatMap(l=>getLayerVertices(p,pose,l.id).map(v=>[v.x,v.y])),alpha:.7,flash:time,mask:time<.5?3:0,green:.5};
  });
  const doc=exportRuntime(p),bad=structuredClone(doc),broken=structuredClone(doc);
  bad.layers[0].surface.triangles[0][1]=9;broken.animations[0].meshMotion.deform.a[0].values.pop();
  await nativeCheck(t,{'mesh.json':doc,'bad.json':bad,'broken.json':broken},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset('res://mesh.json')==OK)
 p.play_animation('move')
 var frames = []
 for time in ${JSON.stringify(times)}:
  p.seek_time(time)
  var order = []
  var points = []
  for child in p.get_children():
   if child.visible:
    order.append(p._layer_nodes.find_key(child))
    for v in child.polygon:
     points.append([v.x,v.y])
  var mat = p._layer_nodes.a.material
  frames.append({'order':order,'points':points,'alpha':p.get_layer_opacities().a,'flash':mat.get_shader_parameter('effects').y,'mask':mat.get_shader_parameter('mask_size'),'green':mat.get_shader_parameter('light_tint').y})
 var uv = p.get_layer_uvs().b[0]
 assert(p.load_asset('res://bad.json') != OK and p.load_asset('res://broken.json') != OK)
 print('RESULT ',JSON.stringify([frames,uv.x,uv.y,p.get_current_time()],"",false,true))
 quit()`,result=>compare(result,[frames,16,0,.23]));
});

test('partial retime preserves interpolated deformation and stepped reflection across cut edges',()=>{
  const p=scene();p.animations[0].meshMotion.basis.joint=[{time:0,values:[0,1]},{time:.5,values:[.25,-1]}];
  const q=editTiming(p,'move',{type:'stretch',start:.1,end:.4,duration:.6});
  for(const [before,after] of [[.05,.05],[.25,.4],[.41,.71],[.51,.81]]){
    const old=getLayerVertices(p,samplePose(p,'move',before),'a');
    const next=getLayerVertices(q,samplePose(q,'move',after),'a');
    assert.ok(old.every((v,i)=>Math.hypot(v.x-next[i].x,v.y-next[i].y)<1e-7));
  }
  assert.equal(q.animations[0].meshMotion.order[1].time,.8);
});

test('reject invalid topology, missing influences, double exposure and inconsistent deform widths',()=>{
  for(const mutate of [p=>p.layers[0].surface.triangles[0][2]=4,p=>p.layers[0].surface.weights[0][0].bone='missing',
    p=>p.animations[0].meshMotion.order[0].ids.push('b'),p=>p.animations[0].meshMotion.deform.a[0].values.pop(),
    p=>p.animations[0].meshMotion.version=2]){
    const p=scene();mutate(p);assert.match(validateProject(p).join('\n'),/三角网格|变形轨道/);
  }
});

test('fractional event boundary changes transform, reflection and attachment together',()=>{
  const p=scene(),clip=p.animations[0],at=23/30;
  clip.tracks.joint=[{time:0,x:0},{time:at-.00002,x:8,easing:'step'},{time:at,x:40},{time:1,x:44}];
  clip.meshMotion.order=[{time:0,ids:['a']},{time:at,ids:['b']}];
  clip.meshMotion.basis.joint=[{time:0,values:[0,1]},{time:at,values:[0,-1]}];
  assert.ok(samplePose(p,clip,at-.00001).joint.x===8);
  for(const t of [2.3/3,at]){
    const pose=samplePose(p,clip,t);
    assert.equal(pose.joint.x,40);
    assert.deepEqual(getLayerVertices(p,pose,'b')[2],{x:10,y:6});
  }
});

test('costume isolation covers bounds, active tracks, additive lighting and render override',()=>{
  const p=scene(),clip=p.animations[0];
  p.appearances={normal:{name:'A'},alt:{name:'B'},lit:{name:'B + light'}};
  p.appearance='normal';p.layers[0].appearanceIds=['normal'];p.layers[2].appearanceIds=['alt','lit'];
  p.layers[2].x=16;p.layers[1].appearanceIds=['lit'];p.layers[1].x=16;p.layers[1].surface.additive=true;
  p.bones[3].appearanceIds=['alt','lit'];
  p.bones.push({...p.bones[3],id:'glow',appearanceIds:['lit']});p.layers[1].bone='glow';
  clip.meshMotion.order=[{time:0,ids:['a','back']},{time:.5,ids:['a','back','b']}];
  assert.deepEqual(validateProject(p),[]);
  const atlas=createCanvas(16,8),ink=atlas.getContext('2d'),ctx=createCanvas(36,32).getContext('2d');
  ink.fillStyle='red';ink.fillRect(0,0,8,8);ink.fillStyle='blue';ink.fillRect(8,0,8,8);
  const pose=samplePose(p,clip,.6);
  assert.equal(visibleTimelineNodes(p).some(b=>b.id==='other'),false);
  assert.ok(collectBounds(p,pose).maxX<16);
  function draw(appearance){
    ctx.clearRect(0,0,36,32);renderCharacter(ctx,p,pose,null,{appearance,textureImages:{atlas}});
    return [...ctx.getImageData(20,3,1,1).data];
  }
  assert.deepEqual(draw('normal'),[0,0,0,0]);assert.deepEqual(draw('alt'),[255,0,0,255]);
  assert.deepEqual(draw('lit'),[255,0,255,255]);assert.equal(ctx.globalCompositeOperation,'source-over');
  p.appearance='alt';assert.ok(collectBounds(p,pose).minX>=16);
  assert.ok(visibleTimelineNodes(p).some(b=>b.id==='other'));
  p.layers[1].appearanceIds=['missing'];assert.match(validateProject(p).join(' '),/外观引用/);
});

test('a mirrored parent can cross zero width without losing the child offset or reversing the next pose',t=>{
  const dir=mkdtempSync(join(tmpdir(),'atelier-mirror-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=name=>join(dir,name);
  const frame=(scale,offset)=>({matrices:[[scale,0,0,1,0,0],[scale,0,0,1,scale*offset,0]],order:[0],colors:{},deforms:{}});
  const sample={version:'3.6.39',fps:60,bind:frame(1,10),bones:[{name:'root',parent:null,length:4},{name:'child',parent:0,length:2}],
    slots:[{name:'sleeve',bone:1,blend:'Normal'}],clips:[{name:'turn',duration:1/30,events:[]}],
    parts:[{slot:0,name:'cuff',page:'art.png',color:[1,1,1,1],mesh:false,hull:4,rect:{x:0,y:0,width:8,height:8},
      vertices:[0,0,8,0,8,8,0,8],uv:[0,1,1,1,1,0,0,0],triangles:[0,1,2,0,2,3]}]};
  writeFileSync(file('source.json'),JSON.stringify(sample));
  writeFileSync(file('art.png'),createCanvas(8,8).toBuffer('image/png'));
  for(const tag of ['edges','refine'])writeFileSync(file(tag+'-0.jsonl'),'');
  writeFileSync(file('clip-0.jsonl'),[frame(1,12),frame(0,12),frame(-1,14)].map(x=>JSON.stringify(x)).join('\n'));
  const output=file('mirror.atelier.json');
  execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/spine36/convert.mjs',import.meta.url)),dir,dir,output,'--study']);
  const p=JSON.parse(readFileSync(output,'utf8'));
  const at=time=>getLayerVertices(p,samplePose(p,'turn',time),'part_0')[0].x-p.sourceRig.origin[0];
  assert.ok(Math.abs(at(0)-12)<1e-6);
  assert.ok(Math.abs(at(1/60))<.02);
  assert.ok(Math.abs(at(1/30)+14)<1e-6);
  assert.equal(samplePose(p,'turn',1/60).child.x,2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {newAsset,addNode,nodeOf} from '../dist/asset-model.js';
import {renderCharacter,samplePose,getLayerVertices,computeBoneMatrices,validateProject,exportRuntime,getLayerTextureId} from '../dist/engine.js';
import {layerDepth,layerMask,surfaceFrame,materialFrame} from '../dist/mesh-motion.js';
import {addSceneResource,instantiateScene,makeSceneLocal,refreshSceneInstances} from '../dist/scene-model.js';
import {createProject,addPreset,instantiateProjectAsset,saveDocument,normalizeProjectWorkspace} from '../dist/project-model.js';
import {assertGodotExportSupported} from '../dist/build-diagnostics.js';
import {nativeCheck,compare} from './helpers/godot-run.mjs';
import {resolveImageLayer} from '../dist/image-tracks.js';
import {sampleSparsePose} from '../dist/animation-blend.js';
import {createClipPlaybackRuntime,addClipTrackSegment} from '../dist/clip-track.js';

const make=name=>newAsset('generic',name,32,32,null,{rootKind:'group'});
function source(){
  const s=make('Sleeve'),a=s.animations[0];
  s.textures.ink={src:createCanvas(8,8).toDataURL('image/png'),width:8,height:8};
  s.appearances.blue={name:'Blue',texture:null};
  addNode(s,'bone','root','Wrist','wrist',0,0);
  for(const id of ['cuff','ribbon']){
    addNode(s,'sprite','root',id,id,0,0);
    s.layers.push({id,bone:id,texture:'ink',visible:true,z:0,x:0,y:0,width:8,height:8,rect:{x:0,y:0,width:8,height:8},
      surface:{version:1,active:true,bind:[0,0,8,8],hull:3,uv:[{x:0,y:0},{x:1,y:0},{x:0,y:1}],triangles:[[0,1,2]],
        weights:[[0,0],[8,0],[0,8]].map(([x,y])=>[{bone:'wrist',weight:1,x,y}])}});
  }
  a.duration=1;a.loop=true;
  a.tracks.wrist=[{time:0,x:0},{time:1,x:8}];
  a.meshMotion={version:1,order:[{time:0,ids:['cuff','ribbon'],ranges:[{mask:0,from:0,to:1}]},{time:.5,ids:['ribbon','cuff']}],
    masks:[{bone:'wrist',keys:[{time:0,values:[0,0,8,0,0,8]}]}],
    basis:{wrist:[{time:0,values:[0,1,1,1]},{time:.5,values:[.1,-1,1.3,.85]}]},
    tint:{cuff:[{time:0,values:[1,.5,1,0,0,0]}]},
    deform:{cuff:[{time:0,values:[0,0,0,0,0,0]},{time:1,values:[4,0,0,0,0,0]}]}};
  return s;
}
function pair(s=source()){
  let work=addPreset(createProject(make('Parent'),{assetId:'host'}),s,{assetId:'cloth'});
  const ids=[];
  for(const [x,appearance,offset] of [[16,'normal',0],[64,'blue',.5]]){
    const result=instantiateProjectAsset(work,'host','cloth',{x,y:16,appearance,clipTrack:{offset,loop:true}});
    ids.push(result.instanceId);work=result.project;
  }
  return {work:saveDocument(work,'host'),ids};
}
test('two mesh links own independent clocks, depth bands, deforms and clipping after source edit and reopen',()=>{
  const {work,ids}=pair(),before=work.documents.host.scene;
  const changed=structuredClone(work.documents.cloth.scene);
  changed.animations[0].meshMotion.deform.cuff[1].values[0]=12;
  const next=normalizeProjectWorkspace(JSON.parse(JSON.stringify(saveDocument(work,'cloth',{scene:changed}))));
  const p=next.documents.host.scene;
  for(const scene of [before,p]){
    assert.deepEqual(validateProject(scene),[]);
    assert.deepEqual(scene.animations[0].tracks,{});
    const pose=samplePose(scene,'idle',.25),matrices=computeBoneMatrices(scene,pose);
    const layers=scene.layers.filter(l=>l.surface).sort((a,b)=>layerDepth(a,pose)-layerDepth(b,pose));
    const maps=ids.map(id=>nodeOf(scene,id).sceneInstance.cache.images.layerMap);
    assert.deepEqual(layers.map(l=>l.id),[maps[0].cuff,maps[0].ribbon,maps[1].ribbon,maps[1].cuff]);
    assert.equal(layerMask(layers[0],pose,matrices).length,3);
    assert.equal(layerMask(layers[3],pose,matrices),null);
    assert.ok(Math.abs(getLayerVertices(scene,pose,layers[0].id)[0].x-(scene===before?3.15:5.45))<1e-8);
    assert.deepEqual(maps.map(m=>pose[surfaceFrame].deform.get(m.cuff)[0]),scene===before?[1,3]:[3,9]);
    assert.deepEqual(ids.map(id=>nodeOf(scene,id).sceneInstance.appearance),['normal','blue']);
  }
  assert.throws(()=>makeSceneLocal(p,ids[0]),/无法无损/);
  const host=make('Top'),snapshot=structuredClone(host);
  assert.throws(()=>{const id=addSceneResource(host,p);instantiateScene(host,id,{useClipTrack:true});},/仅支持一层/);
  assert.deepEqual(host,snapshot);
});


test('Godot evaluates two mapped meshes, mirrored basis, nonuniform scale, seams, UVs, clipping and order at child times',async t=>{
  const s=source();
  s.animations[0].tracks.root=[{time:0,sx:1.35,sy:.7,rotation:16}];
  const {work}=pair(s),p=work.documents.host.scene;
  assert.doesNotThrow(()=>assertGodotExportSupported(p));
  const times=[0,.25,.49999,.5,.8,.99999,1,1.25,.125];
  const expected=times.map(time=>{
    const pose=samplePose(p,'idle',time),matrices=computeBoneMatrices(p,pose);
    const layers=p.layers.filter(l=>l.surface&&layerDepth(l,pose)!=null).sort((a,b)=>layerDepth(a,pose)-layerDepth(b,pose));
    return layers.map(l=>({id:l.id,uv:l.surface.uv.map(v=>[v.x*8,v.y*8]),
      points:getLayerVertices(p,pose,l.id).map(v=>[v.x,v.y]),
      green:pose[surfaceFrame].tint.get(l.bone)?.[1]??1,
      mask:layerMask(l,pose,matrices)?.length??0}));
  });
  const crossed=structuredClone(p),refs=crossed.bones.filter(n=>n.sceneInstance);
  refs[0].sceneInstance.cache.images.layerMap.cuff=refs[1].sceneInstance.cache.images.layerMap.cuff;
  assert.throws(()=>assertGodotExportSupported(crossed),/cuff.*重新同步实例/);
  assert.throws(()=>exportRuntime(crossed),/重新同步实例.*cuff/);
  const doc=exportRuntime(p),bad=structuredClone(doc);
  bad.animations[0].childTracks[0].scope.depths.foreign=2;
  await nativeCheck(t,{'pair.json':doc,'foreign.json':bad},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://pair.json")==OK)
 p.play_animation("idle")
 var frames = []
 for time in ${JSON.stringify(times)}:
  p.seek_time(time)
  var rows = []
  for child in p.get_children():
   if child.visible:
    var id = p._layer_nodes.find_key(child)
    var uv = []
    var points = []
    for v in p.get_layer_uvs()[id]:
     uv.append([v.x,v.y])
    for v in child.polygon:
     points.append([v.x,v.y])
    var mat = child.material
    rows.append({"id":id,"points":points,"uv":uv,"green":mat.get_shader_parameter("light_tint").y if mat else 1,"mask":mat.get_shader_parameter("mask_size") if mat else 0})
  frames.append(rows)
 assert(p.load_asset("res://foreign.json")!=OK)
 print("RESULT ",JSON.stringify(frames,"",false,true))
 quit()`,result=>compare(result,expected));
});


function costumes(){
  const s=source(),a=s.animations[0];
  s.textures.azure=structuredClone(s.textures.ink);
  s.textures.silk=structuredClone(s.textures.ink);
  s.appearances.blue.texture='azure';
  s.animations.push({...structuredClone(a),id:'rest',name:'Rest',events:[{name:'rested',time:.1}]});
  a.appearance='blue';
  a.mask={boneIds:['wrist'],channels:['x']};
  a.layerSwaps={ribbon:{texture:'silk'}};
  a.wardrobe=[{time:.25,appearance:'normal',layers:{ribbon:{show:false}}}];
  a.materials={cuff:[{time:0,values:[1,1,1,0,0,0]},{time:1,values:[1,1,1,0,1,0]}]};
  a.events=[{name:'wind',time:.125},{name:'late',time:.4}];
  const p=make('Duo');
  p.animations.push({...structuredClone(p.animations[0]),id:'stop',name:'Stop'});
  const resourceId=addSceneResource(p,s);
  const ids=['independent','sync'].map((mode,i)=>instantiateScene(p,resourceId,{x:16+48*i,y:16,
    appearance:i?'normal':undefined,clipTrack:{sourceClip:'idle',mode,loop:true}}));
  for(const id of ids)addClipTrackSegment(p,'stop',id,{sourceClip:'rest',loop:true});
  refreshSceneInstances(p);
  const maps=ids.map(id=>nodeOf(p,id).sceneInstance.cache);
  return {p,ids,maps};
}

test('child override lifetime, mask and events stay local while a sync sibling is paused',async t=>{
  const {p,ids,maps}=costumes();
  assert.deepEqual(validateProject(p),[]);
  assert.doesNotThrow(()=>assertGodotExportSupported(p));
  const events=[],runtime=createClipPlaybackRuntime({onEvent:e=>events.push([e.name,e.path[0].instanceId])});
  function frame(id,time){
    const sample=sampleSparsePose(p,id,time,{clipRuntime:runtime});
    const pose=sample.pose;
    return maps.map(({images,nodeMap})=>{
      if(id==='idle'){
        assert.deepEqual([...sample.authored[nodeMap.wrist]],['x']);
        assert.equal(sample.authored[nodeMap.cuff],undefined);
      }
      const {cuff,ribbon}=images.layerMap;
      const texture=layer=>getLayerTextureId(p,resolveImageLayer(p,p.layers.find(l=>l.id===layer),pose));
      return [texture(cuff),texture(ribbon),layerDepth(p.layers.find(l=>l.id===ribbon),pose)!==null,pose[materialFrame]?.get(cuff)?.[4]??0];
    });
  }
  const start=frame('idle',0);
  assert.deepEqual(start.map(row=>row[0]),[maps[0].images.textureMap.azure,maps[1].images.textureMap.ink]);
  assert.deepEqual(start.map(row=>row[1]),maps.map(m=>m.images.textureMap.silk));
  runtime.step(p,p.animations[0],0,0,.3);
  const changed=frame('idle',0);
  assert.deepEqual(changed[0],[maps[0].images.textureMap.ink,maps[0].images.textureMap.silk,false,.3]);
  assert.deepEqual(changed[1],start[1]);
  assert.deepEqual(events,[['wind',ids[0]]]);
  runtime.step(p,p.animations[1],0,.15,.15);
  const stop=frame('stop',.15);
  assert.deepEqual(stop,maps.map(m=>[m.images.textureMap.ink,m.images.textureMap.ink,true,0]));
  assert.deepEqual(events,[['wind',ids[0]],...ids.map(id=>['rested',id])]);
  runtime.seek();
  frame('idle',.5);
  assert.equal(events.length,3);
  const doc=exportRuntime(p);
  for(const [index,track] of doc.animations[0].childTracks.entries()){
    const clip=doc.subClips[track.segments[0].clip];
    assert.deepEqual(clip.blendMask,{bones:[maps[index].nodeMap.wrist],channels:['x']});
  }
  await nativeCheck(t,{'duo.json':doc},`
func sample(p):
 var rows = []
 var textures = p.get_layer_texture_ids()
 for pair in ${JSON.stringify(maps.map(m=>[m.images.layerMap.cuff,m.images.layerMap.ribbon]))}:
  rows.append([textures[pair[0]],textures[pair[1]],p._layer_nodes[pair[1]].visible,p._layer_nodes[pair[0]].material.get_shader_parameter("effects").y])
 return rows

func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://duo.json")==OK)
 var events = []
 p.child_event.connect(func(name,_clip,_time,path): events.append([name,path[0].instanceId]))
 p.play_animation("idle")
 var start = sample(p)
 p._advance(0,.3)
 var changed = sample(p)
 var times = []
 for id in ${JSON.stringify(ids)}:
  times.append(p.get_clip_states()[id].time)
 p.play_animation("stop",.2)
 var before_midpoint = sample(p)
 p._advance(.15)
 var stop = sample(p)
 p.play_animation("idle",.4)
 var interrupted = sample(p)
 p.seek_time(.5)
 print("RESULT ", JSON.stringify([start,changed,times,before_midpoint,stop,interrupted,events],"",false,true))
 quit()`,result=>compare(result,[start,changed,[.3,0],changed,stop,stop,events]));
});

test('ordinary image links restore appearance, forced visibility and materials at the next segment or end',()=>{
  const s=source(),a=s.animations[0];
  for(const l of s.layers)delete l.surface;
  delete a.meshMotion;
  s.layers[1].visible=false;
  s.textures.azure=structuredClone(s.textures.ink);
  s.appearances.blue.texture='azure';
  s.animations.push({...structuredClone(a),id:'rest',name:'Rest'});
  a.appearance='blue';
  a.layerSwaps={ribbon:{visible:true}};
  a.materials={ribbon:[{time:0,values:[1,1,.5,0,1,0]}]};
  const p=make('Switcher'),resourceId=addSceneResource(p,s);
  const id=instantiateScene(p,resourceId,{clipTrack:{sourceClip:'idle',loop:true}});
  addClipTrackSegment(p,'idle',id,{sourceClip:'rest',start:.4,duration:.3,stopMode:'hide'});
  refreshSceneInstances(p);
  const {images}=nodeOf(p,id).sceneInstance.cache;
  const ribbon=p.layers.find(l=>l.id===images.layerMap.ribbon);
  const frame=time=>{
    const pose=samplePose(p,'idle',time),view=resolveImageLayer(p,ribbon,pose);
    return [getLayerTextureId(p,view),view.visible,pose[materialFrame]?.get(ribbon.id)?.[4]];
  };
  assert.deepEqual(frame(.399),[images.textureMap.azure,true,1]);
  for(const time of [.4,.7])assert.deepEqual(frame(time),[images.textureMap.ink,false,undefined]);
  assert.equal(ribbon.visible,false);
  assert.doesNotThrow(()=>assertGodotExportSupported(p));
  const doc=exportRuntime(p);
  assert.equal(Object.values(doc.subClips).find(c=>c.id==='idle').layerSwaps[ribbon.id].visible,true);
});

test('temporary isolation takes precedence over linked attachment visibility',()=>{
  const p=pair().work.documents.host.scene,pose=samplePose(p,'idle',.1);
  const textureImages=Object.fromEntries(Object.keys(p.textures).map(k=>[k,createCanvas(8,8)]));
  const draw=layers=>renderCharacter(createCanvas(100,100).getContext('2d'),{...p,layers},pose,null,{textureImages}).layersDrawn;
  assert.equal(draw(p.layers),4);
  assert.equal(draw(p.layers.map((l,i)=>i?{...l,visible:false,opacity:0}:l)),1);
});

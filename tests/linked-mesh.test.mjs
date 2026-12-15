import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {newAsset,addNode,nodeOf} from '../dist/asset-model.js';
import {samplePose,getLayerVertices,computeBoneMatrices,validateProject} from '../dist/engine.js';
import {layerDepth,layerMask,surfaceFrame} from '../dist/mesh-motion.js';
import {addSceneResource,instantiateScene,makeSceneLocal} from '../dist/scene-model.js';
import {createProject,addPreset,instantiateProjectAsset,saveDocument,normalizeProjectWorkspace} from '../dist/project-model.js';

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

import {exportRuntime} from '../dist/engine.js';
import {assertGodotExportSupported} from '../dist/build-diagnostics.js';
import {nativeCheck,compare} from './helpers/godot-run.mjs';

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

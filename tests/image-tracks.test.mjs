import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {newAsset,addNode,duplicateBranches,deleteBranches,duplicateBranch,deleteBranch} from '../dist/asset-model.js';
import {samplePose,validateProject,applyEdit,renderCharacter,exportRuntime,collectBounds,getLayerCorners} from '../dist/engine.js';
import {layerUV} from '../dist/skin-tools.js';
import {sampleSparsePose,buildTransitionRenderPlan,blendSparsePoses,applyAdditivePose} from '../dist/animation-blend.js';
import {getImageTrack,sampleImageKey,upsertImageKey,removeImageKey,resolveImageLayer} from '../dist/image-tracks.js';
import {insertImageSequence,insertBlankExposure,imageAtlasCells,detachImage,editImageField} from '../dist/image-desk.js';
import {findResource,listResources,removeUnusedResource} from '../dist/resource-model.js';
import {editTiming} from '../dist/timing.js';
import {assertGodotExportSupported,godotExportDiagnostics} from '../dist/build-diagnostics.js';
import {exportGodot} from '../dist/io.js';
import {openFolderStore} from '../desktop/electron/folder-store.mjs';
import {folderDelta} from '../dist/folder-project.js';
import {addSceneResource,instantiateScene,refreshSceneInstances,makeSceneLocal,deleteSceneInstance} from '../dist/scene-model.js';
import {createProject,addPreset,instantiateProjectAsset,saveDocument,importProjectBundle,validateProjectWorkspace,
  authoredProjectScene,extractBranchPreset,projectTextureLocations} from '../dist/project-model.js';

const valid=p=>assert.deepEqual(validateProject(p),[]);
const clip=p=>p.animations[0];
const view=(p,t,l=p.layers[0])=>resolveImageLayer(p,l,samplePose(p,'idle',t));
function scene(name='Scene',duration=3){
  const p=newAsset('generic',name,64,64,'',{rootKind:'group'});
  Object.assign(clip(p),{duration,loop:false});
  return p;
}

test('empty Node2D receives an attachment and sorted picture keys without a new node or retiming other tracks',()=>{
  const original=scene('Empty',1);
  clip(original).tracks.root=[{time:0,x:10},{time:.8,x:30}];
  const picture=(name,width=8)=>({name,src:'png-'+name,width,height:4});
  const options={nodeId:'root',animationId:'idle',time:0,interval:.125};
  const attachment=insertImageSequence(original,{...options,attachment:true,images:[picture('idle')]});
  const {next:attached,layerId}=attachment;
  valid(attached);assert.equal(original.layers.length,0);assert.equal(attached.layers[0].bone,'root');
  assert.equal(attached.bones.length,1);assert.equal(clip(attached).imageTracks,undefined);
  const result=insertImageSequence(attached,{...options,layerId,time:.75,actualSize:true,
    images:[picture('walk10',12),picture('walk1'),picture('walk2',10)]});
  const {next,ids}=result;
  valid(next);assert.equal(clip(next).duration,1.125);
  assert.deepEqual(clip(next).tracks.root,clip(original).tracks.root);
  assert.deepEqual(ids.map(id=>next.textures[id].name),['walk1','walk2','walk10']);
  assert.deepEqual(getImageTrack(clip(next),layerId).map(k=>[k.time,k.width,k.x]),[[.75,8,0],[.875,10,-1],[1,12,-2]]);
  assert.equal(clip(attached).duration,1);assert.equal(clip(attached).imageTracks,undefined);
  assert.equal(view(next,.6).texture,attachment.ids[0]);assert.equal(view(next,.9).texture,ids[1]);
  const replaced=insertImageSequence(next,{...options,layerId,time:.875,images:[picture('walk10',12)]});
  valid(replaced.next);assert.equal(replaced.ids[0],ids[2]);assert.equal(getImageTrack(clip(replaced.next),layerId).length,3);
});

test('detach protects picture keys in any animation, layer swaps and split sources while preserving the node and texture',()=>{
  const p=fixture(),detach=()=>detachImage(p,'face','picture');
  for(const key of getImageTrack(clip(p),'picture'))removeImageKey(clip(p),'picture',key.time);
  const clip2={id:'wave',name:'Wave',duration:1,tracks:{},events:[]};
  p.animations.push(clip2);upsertImageKey(clip2,'picture',{time:0,texture:'atlas'});
  assert.throws(detach,/Wave.*图片关键帧/);
  removeImageKey(clip2,'picture',0);clip2.layerSwaps={picture:{visible:false}};
  assert.throws(detach,/部件切换/);delete clip2.layerSwaps;
  p.layers.push({...p.layers[0],id:'copy',sourceSplit:{sourceLayerId:'picture'}});
  assert.throws(detach,/拆层部件/);p.layers.pop();
  const bones=structuredClone(p.bones),textures=structuredClone(p.textures);
  p.selectedLayer='picture';detach();valid(p);
  assert.deepEqual(p.bones,bones);assert.deepEqual(p.textures,textures);
  assert.equal(p.layers.length,0);assert.equal(p.selectedLayer,null);
});

test('sequence import has no partial changes on a bad image, locked layer, read-only instance or overlong sequence',()=>{
  const p=fixture(),options={nodeId:'face',layerId:'picture',animationId:'idle',time:.25,interval:.125,images:[{id:'other'}]};
  const before=structuredClone(p);
  assert.throws(()=>insertImageSequence(p,{...options,images:[{name:'new',src:'image',width:10,height:20},{id:'missing'}]}),/纹理/);
  assert.throws(()=>insertImageSequence(p,{...options,interval:120}),/120 秒/);
  assert.deepEqual(p,before);
  p.layers[0].locked=true;assert.throws(()=>insertImageSequence(p,options),/锁定/);
  p.layers[0].locked=false;p.layers[0].instanceOwner='instance';assert.throws(()=>insertImageSequence(p,options),/引用预设/);
});
function fixture(){
  const p=scene('Flash',1);
  addNode(p,'sprite','root','Face','face',8,8);
  p.textures={base:{width:4,height:4,src:'base'},atlas:{width:8,height:4,src:'atlas'},other:{width:12,height:6,src:'other'}};
  p.appearances.alt={name:'Variant',texture:null};
  p.layers.push({id:'picture',name:'Face',bone:'face',texture:'base',appearanceLinked:false,x:6,y:6,width:4,height:4,z:1,
    rect:{x:0,y:0,width:4,height:4}});
  upsertImageKey(clip(p),'picture',{time:.6,texture:'atlas',textureOverrides:{alt:'other'}});
  upsertImageKey(clip(p),'picture',{time:.2,texture:'atlas',rect:{x:4,y:0,width:4,height:4},x:8,y:-2,width:10,height:6,textureOverrides:{alt:'other'}});
  valid(p);return p;
}

test('image fields preserve held crops and appearances, updating the current key only while recording',()=>{
  const p=fixture(),a=clip(p),options={nodeId:'face',layerId:'picture',time:.4,animationId:a.id};
  const keys=structuredClone(a.imageTracks.picture);
  editImageField(p,options,key=>{key.x=-3;key.width=9;});
  assert.deepEqual(a.imageTracks.picture,keys);assert.equal(view(p,0).x,3);assert.equal(view(p,0).width,9);
  const base=structuredClone(p.layers[0]);options.recording=true;
  editImageField(p,options,key=>{key.width=11;});
  editImageField(p,options,key=>{key.y=4;});
  assert.deepEqual(a.imageTracks.picture,[keys[0],{...keys[0],time:.4,width:11,y:4},keys[1]]);
  assert.deepEqual(p.layers[0],base);assert.equal(view(p,.4).x,11);assert.equal(view(p,.4).y,10);
  p.appearance='alt';assert.equal(view(p,.4).texture,'other');valid(p);
});

test('hidden image layers are excluded from picking and transition samples',()=>{
  const p=fixture(),a=clip(p);a.tracks.face=[{time:0,x:4}];
  const start=sampleSparsePose(p,a,.3);assert.ok(start.pose.face);
  assert.ok(layerUV(p,{},p.layers[0],{x:7,y:7}));p.bones[0].hidden=true;
  const sample=sampleSparsePose(p,a,.3);
  assert.equal(sample.authored.face,undefined);assert.equal(layerUV(p,{},p.layers[0],{x:7,y:7}),null);
  assert.equal(blendSparsePoses(p,start,sample,.5).pose.face,undefined);
  assert.equal(applyAdditivePose(p,sample,start).pose.face,undefined);
});

test('picture keys replace whole records, keep the base before the first key and never interpolate',()=>{
  const p=fixture(),a=clip(p),original=structuredClone(p);
  assert.deepEqual(getImageTrack(a,'missing'),[]);
  assert.equal(sampleImageKey(a,'picture',.19),null);
  assert.equal(view(p,.19),p.layers[0]);
  assert.deepEqual(getImageTrack(a,'picture').map(k=>k.time),[.2,.6]);
  assert.equal(sampleImageKey(a,'picture',.6-1e-12).time,.6);
  assert.equal(view(p,.599).x,14);
  assert.equal(view(p,.6).x,6);
  assert.deepEqual(view(p,.8).rect,{x:0,y:0,width:8,height:4});
  assert.deepEqual(p,original);
  p.appearance='alt';a.loop=true;
  assert.deepEqual(view(p,1.8).rect,{x:0,y:0,width:12,height:6});
  assert.equal(view(p,1.1).texture,'base');
  const key={time:.2,texture:'other',textureOverrides:{alt:'base'}};
  upsertImageKey(a,'picture',key);key.textureOverrides.alt='atlas';
  assert.equal(view(p,.2).texture,'base');
  assert.equal(getImageTrack(a,'picture').length,2);
  assert.equal(removeImageKey(a,'picture',.5),false);
  assert.equal(removeImageKey(a,'picture',.2),true);
  assert.equal(removeImageKey(a,'picture',.6),true);
  assert.equal('imageTracks' in a,false);valid(p);
});

test('canvas pixels, full images, alternate crops, extents, selection and hit tests use the same key',()=>{
  const p=fixture(),pose=samplePose(p,'idle',.3),l=p.layers[0];
  const textureImages={};
  for(const [id,meta] of Object.entries(p.textures)){
    const ctx=(textureImages[id]=createCanvas(meta.width,meta.height)).getContext('2d');
    ctx.fillStyle='#ffff00';ctx.fillRect(0,0,meta.width,meta.height);
    ctx.fillStyle=id==='atlas'?'#ff0000':'#0000ff';ctx.fillRect(4,0,4,4);
  }
  const ctx=createCanvas(64,64).getContext('2d');
  const pixel=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data);
  assert.equal(renderCharacter(ctx,p,pose,null,{textureImages}).ready,true);
  assert.deepEqual(pixel(19,7),[255,0,0,255]);assert.deepEqual(pixel(7,7),[0,0,0,0]);
  renderCharacter(ctx,p,pose,null,{textureImages,appearance:'alt'});
  assert.deepEqual(pixel(19,7),[0,0,255,255]);
  assert.deepEqual(collectBounds(p,pose),{x:14,y:4,minX:14,minY:4,maxX:24,maxY:10,width:10,height:6});
  assert.deepEqual(getLayerCorners(p,pose,l)[0],{x:14,y:4});
  assert.deepEqual(layerUV(p,pose,l,{x:19,y:7}),{u:.5,v:.5});
  assert.equal(layerUV(p,pose,l,{x:7,y:7}),null);
});

test('invalid image references, meshes, times, overrides and crop extents fail validation and block edits',async()=>{
  for(const patch of [{time:NaN},{time:.6},{time:-1},{time:2},{x:Infinity},{width:0},{height:-1},{texture:'absent'},
    {rect:{x:0,y:0,width:9,height:4}},{textureOverrides:{alt:'base'}},{textureOverrides:{missing:'base'}},{textureOverrides:{alt:'absent'}}]){
    const p=fixture();Object.assign(clip(p).imageTracks.picture[0],patch);
    assert.ok(validateProject(p).some(error=>error.includes('图片')),JSON.stringify(patch));
  }
  for(const key of ['skin','surface','carrier']){
    const p=fixture();p.layers[0][key]=true;
    assert.ok(validateProject(p).some(error=>error.includes('普通图片')));
  }
  const p=fixture(),before=structuredClone(p);
  assert.throws(()=>applyEdit(p,{type:'set_image_key',animationId:'idle',layerId:'picture',key:{time:0,texture:'missing'}}),/纹理/);
  assert.deepEqual(p,before);
  assert.doesNotThrow(()=>assertGodotExportSupported(p));
  const skinned=fixture();skinned.layers[0].skin={};
  await assert.rejects(exportGodot(skinned),/图片关键帧/);
  const invalid=fixture();clip(invalid).imageTracks.missing=clip(invalid).imageTracks.picture;
  assert.throws(()=>addSceneResource(scene(),invalid),/普通图片图层/);
  const stripped=applyEdit(p,{type:'delete_image_key',animationId:'idle',layerId:'picture',time:.2});
  assert.equal(view(stripped,.3).texture,'base');
});

test('retiming keeps the stepped boundaries and rejects edits to locked image tracks',()=>{
  const p=fixture();
  const slow=applyEdit(p,{type:'set_duration',animationId:'idle',duration:2});
  assert.deepEqual(clip(slow).imageTracks.picture.map(k=>k.time),[.4,1.2]);
  const segment=editTiming(p,'idle',{type:'stretch',start:.1,end:.4,duration:.6});
  assert.deepEqual(clip(segment).imageTracks.picture.map(k=>k.time),[.3,.9]);
  p.layers[0].locked=true;
  assert.throws(()=>editTiming(p,'idle',{type:'stretch',start:.1,end:.4,duration:.6}),/锁定/);
  assert.throws(()=>applyEdit(p,{type:'set_duration',animationId:'idle',duration:2}),/锁定/);
});

test('image-only textures are protected, located at key times and retained in a saved branch',()=>{
  const p=fixture(),resource={kind:'texture',id:'other'};
  assert.equal(findResource(p,resource).canRemove,false);
  assert.deepEqual(listResources(p,{kind:'texture'}).find(r=>r.id==='other'),findResource(p,resource));
  assert.throws(()=>removeUnusedResource(p,resource),/使用/);
  const project=createProject(p,{assetId:'art'});
  assert.deepEqual(projectTextureLocations(project,'other').map(r=>[r.layerId,r.clipId,r.time]),[['picture','idle',.2],['picture','idle',.6]]);
  const saved=extractBranchPreset(p,['face']);valid(saved);
  assert.deepEqual(saved.textures,p.textures);
  for(const multiple of [false,true]){
    const id=multiple?duplicateBranches(p,['face'])[0]:duplicateBranch(p,'face');
    const layer=p.layers.find(l=>l.bone===id);
    assert.deepEqual(clip(p).imageTracks[layer.id],clip(p).imageTracks.picture);
    assert.notEqual(clip(p).imageTracks[layer.id][0].rect,clip(p).imageTracks.picture[0].rect);
    if(multiple)deleteBranches(p,[id]);else deleteBranch(p,id);
    assert.deepEqual(Object.keys(clip(p).imageTracks),['picture']);valid(p);
  }
  deleteBranches(p,['face']);assert.equal(clip(p).imageTracks,undefined);
  assert.equal(findResource(p,resource).canRemove,true);
});

test('mixed image and pose moves, paste and delete are atomic and protect unselected keys',()=>{
  const p=fixture(),layerId='picture';
  clip(p).tracks.face=[{time:.2,x:4,y:2,rotation:0}];
  const keys=[{boneId:'face',time:.2},{layerId,kind:'image',time:.2}];
  const before=structuredClone(p);
  assert.throws(()=>editTiming(p,'idle',{type:'move',keys,delta:.4}),/已有/);
  assert.throws(()=>editTiming(p,'idle',{type:'ease',keys,easing:'smooth'}),/不支持/);
  assert.deepEqual(before,p);
  const moved=editTiming(p,'idle',{type:'move',keys,delta:.1});
  assert.equal(clip(moved).tracks.face[0].time,.3);
  assert.equal(clip(moved).imageTracks.picture[0].time,.3);
  const pasted=editTiming(moved,'idle',{type:'paste',keys:[{layerId,...clip(moved).imageTracks.picture[0],time:.6}]});
  assert.deepEqual(clip(pasted).imageTracks.picture[1].rect,clip(p).imageTracks.picture[0].rect);
  const deleted=editTiming(pasted,'idle',{type:'delete',keys:[{layerId,time:.3},{layerId,time:.6}]});
  assert.equal(clip(deleted).imageTracks,undefined);
  assert.equal(clip(deleted).tracks.face.length,1);
});

test('linked clips remap each texture and layer through nested instances with independent appearances',()=>{
  const p=scene(),src=fixture(),id=addSceneResource(p,src);
  instantiateScene(p,id,{at:.1,useClipTrack:true,appearance:'alt'});
  instantiateScene(p,id,{at:.5,useClipTrack:true});
  valid(p);assert.equal(clip(p).imageTracks,undefined);
  const textures=(p,t)=>p.layers.map(l=>p.textures[view(p,t,l).texture].src);
  assert.deepEqual(textures(p,.4),['other','base']);
  assert.deepEqual(textures(p,.8),['other','atlas']);
  const outer=scene('Parent');
  instantiateScene(outer,addSceneResource(outer,p),{at:.3,useClipTrack:true});
  assert.deepEqual(textures(outer,1.1),['other','atlas']);
  assert.ok(!godotExportDiagnostics(outer).some(d=>d.code==='unsupported-image-track'));
  const stretched=editTiming(outer,'idle',{type:'stretch',start:0,end:1.5,duration:3});
  assert.deepEqual(textures(stretched,2.2),['other','atlas']);
});

test('fixed bindings reset image holds at cycle boundaries, survive refresh and detach without a source link',()=>{
  const p=scene(),id=addSceneResource(p,fixture());
  const root=instantiateScene(p,id,{at:.2,appearance:'alt',repeat:true});
  const texture=t=>p.textures[view(p,t).texture].src;
  assert.equal(texture(.5),'other');assert.equal(texture(1.21),'base');assert.equal(texture(1.5),'other');
  assert.equal(clip(authoredProjectScene(p)).imageTracks,undefined);
  refreshSceneInstances(p);assert.equal(texture(1.5),'other');
  const other=structuredClone(p);deleteSceneInstance(other,root);assert.equal(clip(other).imageTracks,undefined);valid(other);
  makeSceneLocal(p,root);assert.equal(texture(1.5),'other');valid(p);
});

test('backup import remaps project IDs and refreshes image references on subsequent source saves',()=>{
  let workspace=createProject(scene(),{assetId:'host'});
  workspace=addPreset(workspace,fixture(),{assetId:'source'});
  workspace=saveDocument(instantiateProjectAsset(workspace,'host','source',{appearance:'alt'}).project,'host');
  workspace=importProjectBundle(workspace,JSON.parse(JSON.stringify(workspace)),'Imported');
  assert.deepEqual(validateProjectWorkspace(workspace),[]);
  const imported=name=>Object.values(workspace.documents).find(d=>d.assetId!==name&&d.scene.name===workspace.assets[name].name);
  const src=imported('source'),host=imported('host'),edited=structuredClone(src.scene);
  assert.equal(host.scene.textures[view(host.scene,.3).texture].src,'other');
  clip(edited).imageTracks.picture[0].textureOverrides.alt='atlas';
  workspace=saveDocument(workspace,src.id,{scene:edited});
  const updated=workspace.documents[host.id].scene;
  assert.equal(updated.textures[view(updated,.3).texture].src,'atlas');
  assert.deepEqual(validateProjectWorkspace(workspace),[]);
  assert.equal(workspace.documents.host.scene.textures[view(workspace.documents.host.scene,.3).texture].src,'other');
});

test('transitions choose stepped image states and keep source and target distinct when crossfading',()=>{
  const p=fixture(),from=sampleSparsePose(p,'idle',.3),to=sampleSparsePose(p,'idle',.1);
  const selected=pass=>resolveImageLayer(pass.project,pass.project.layers[0],pass.pose).texture;
  assert.equal(selected(buildTransitionRenderPlan(p,from,p,to,.4).passes[0]),'atlas');
  assert.equal(selected(buildTransitionRenderPlan(p,from,p,to,.5).passes[0]),'base');
  const fade=buildTransitionRenderPlan(p,from,p,to,.6,{attachmentMode:'crossfade'});
  assert.deepEqual(fade.passes.slice(1).map(selected),['atlas','base']);
  assert.equal(selected({project:p,...blendSparsePoses(p,from,to,.95)}),'atlas');
  assert.equal(selected({project:p,...applyAdditivePose(p,from,to)}),'atlas');
});

test('desktop folder saves the image keys in the action and reopens their shared textures',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'kuro-image-track-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const p=fixture();clip(p).name='Blink';
  for(const texture of Object.values(p.textures))texture.src=createCanvas(texture.width,texture.height).toDataURL('image/png');
  const store=await openFolderStore(dir,{create:true});
  await store.save(folderDelta(createProject(p,{assetId:'art'})));
  const file=await store.resolveItem({kind:'animation',sourceAssetId:'art',id:'idle'});
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')).imageTracks,clip(p).imageTracks);
  const reopened=(await (await openFolderStore(dir)).load()).project.documents.art.scene;
  valid(reopened);assert.deepEqual(reopened.textures,p.textures);
  assert.deepEqual(view(reopened,.2).rect,clip(p).imageTracks.picture[0].rect);
});

test('an atlas exposure can be lengthened, blanked for one frame and exported with its original crop restored',async()=>{
  const p=fixture(),options={nodeId:'face',layerId:'picture',animationId:'idle',time:0,interval:.2};
  clip(p).imageTracks={};
  const atlas=p.textures.atlas,cells=imageAtlasCells('atlas',atlas,2,1,0,2);
  assert.throws(()=>imageAtlasCells('atlas',atlas,3,1,0,2),/整像素/);
  const {next:sequence}=insertImageSequence(p,{...options,images:cells});
  const held=editTiming(sequence,'idle',{type:'move',keys:[{boneId:'face',layerId:'picture',time:.2}],delta:.2});
  const result=insertBlankExposure(held,{...options,time:.25,interval:.05});
  valid(result);
  const frames=getImageTrack(clip(result),'picture');
  assert.deepEqual(frames.map(key=>key.time),[0,.25,.3,.4]);
  assert.deepEqual(frames.map(key=>key.rect?.x),[0,undefined,0,4]);
  assert.equal(frames[1].empty,true);
  const runtime=exportRuntime(result);
  assert.deepEqual(runtime.animations[0].imageTracks.picture,frames);
  const source=createCanvas(8,4),sourceCtx=source.getContext('2d');
  sourceCtx.fillStyle='#ff0000';sourceCtx.fillRect(0,0,4,4);
  sourceCtx.fillStyle='#0000ff';sourceCtx.fillRect(4,0,4,4);
  const blank=await loadImage(result.textures[frames[1].texture].src);
  const textureImages={atlas:source,[frames[1].texture]:blank};
  const ctx=createCanvas(64,64).getContext('2d');
  const pixel=time=>{
    ctx.clearRect(0,0,64,64);
    const pose=samplePose(runtime,'idle',time);
    assert.equal(renderCharacter(ctx,runtime,pose,null,{textureImages}).ready,true);
    return [...ctx.getImageData(7,7,1,1).data];
  };
  assert.deepEqual([.1,.26,.31,.5,.26].map(pixel),[[255,0,0,255],[0,0,0,0],[255,0,0,255],[0,0,255,255],[0,0,0,0]]);
});

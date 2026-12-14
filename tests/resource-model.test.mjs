import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {newAsset, nodeOf} from '../dist/asset-model.js';
import {addSceneResource, instantiateScene, openSceneResource, validateSceneCache} from '../dist/scene-model.js';
import {validateProject, exportRuntime, samplePose} from '../dist/engine.js';
import {importProjectFile} from '../dist/io.js';
import {listResources, findResource, resourceUsage, addTextureResource, placeTextureResource,
  renameResource, removeUnusedResource, removeUnusedResources, replaceTextureResource,
   encodeResourceDrag, decodeResourceDrag, encodeResourceDragMany, decodeResourceDragMany,textureAudit,textureReplacementPlan} from '../dist/resource-model.js';

const transparent='data:image/png;base64,transparent', pixels='data:image/png;base64,art';
const asset=()=>newAsset('scene','Test scene',400,300,transparent);
const descriptor=(kind,id)=>({kind,id});
const valid=project=>assert.deepEqual(validateProject(project),[]);
const unchanged=(project,fn,pattern)=>{const before=structuredClone(project);assert.throws(fn,pattern);assert.deepEqual(project,before);};
const addImage=(project,name='Blade',src=pixels)=>addTextureResource(project,{src,width:80,height:40,name});
test('texture audit counts references and rejects ambiguous and mismatched replacements as a batch',()=>{
  const p=asset(),id=addImage(p,'左手');placeTextureResource(p,id,{parent:'root'});
  p.textures.extra={...p.textures[id],name:'右手'};
  const first=textureAudit(p).find(t=>t.id===id);
  assert.deepEqual(first.duplicates,['右手']);assert.equal(first.usages.length,1);
  const images=['右手.png','左手.PNG'].map(name=>({name,width:80,height:40,src:'data:image/png;base64,x'}));
  assert.deepEqual(textureReplacementPlan(p,images).map(m=>m.item.id),['extra',id]);
  unchanged(p,()=>textureReplacementPlan(p,[images[0],{...images[1],width:10}]),/需要 80/);
  unchanged(p,()=>textureReplacementPlan(p,[images[1],images[1]]),/重复/);
  p.textures.extra.name='左手';unchanged(p,()=>textureReplacementPlan(p,[images[1]]),/多个/);
});
function sceneFixture() {
  const source=asset(),texture=addImage(source);
  placeTextureResource(source,texture,{parent:'root',x:120,y:90});
  source.name='Shared weapon';
  const project=asset(),scene=addSceneResource(project,source,{id:'weapon'});
  const instance=instantiateScene(project,scene,{x:230,y:150});
  valid(project);return {project,source,scene,instance};
}

test('texture placement follows the logical scene origin, a selected parent or an explicit drop point',()=>{
  const p=newAsset('generic','Light',1024,1024,transparent,{rootKind:'node',rootOrigin:{x:0,y:0}});
  const texture=addImage(p),first=placeTextureResource(p,texture),second=placeTextureResource(p,texture,{x:65,y:42});
  const third=placeTextureResource(p,texture,{parent:second});
  assert.deepEqual([first,second,third].map(id=>{const {x,y}=nodeOf(p,id);return [x,y];}),[[0,0],[65,42],[65,42]]);
  valid(p);
});

test('Project resources expose existing maps, all references and searchable categories without transparent carriers or instance caches',()=>{
  const {project,scene}=sceneFixture(),texture=addImage(project,'Moonlight 刀光');
  project.references=Array.from({length:5},(_,index)=>({name:`Design ${index}`,src:`data:image/png;base64,ref${index}`}));
  const items=listResources(project);
  assert.equal(items.length,7);
  assert.deepEqual(items.filter(item=>item.kind==='texture').map(item=>item.id),[texture]);
  assert.equal(items.find(item=>item.id===scene&&item.kind==='scene').category,'场景');
  assert.equal(listResources(project,{kind:'reference'}).length,5);
  assert.equal(listResources(project,{query:'moonLIGHT'})[0].id,texture);
  assert.equal(listResources(project,{query:'刀光'})[0].id,texture);
  assert.equal(listResources(project,{kind:'scene',query:'刀光'}).length,0);
  const derived=Object.keys(project.textures).find(id=>project.textures[id].instanceOwner);
  assert.equal(findResource(project,descriptor('texture',derived)),null);
  assert.equal(findResource(project,descriptor('texture','normal')),null);
  valid(project);
});

test('importing identical pixels reuses one local texture and repeated placements keep that texture ID',()=>{
  const project=asset(),id=addImage(project),count=Object.keys(project.textures).length;
  assert.equal(addImage(project,'Different filename'),id);
  assert.equal(project.textures[id].name,'Blade');
  const first=placeTextureResource(project,id,{parent:'root',x:70,y:80,scale:2});
  const second=placeTextureResource(project,id,{parent:'root',x:270,y:80,scale:.5});
  assert.notEqual(first,second);assert.equal(Object.keys(project.textures).length,count);
  const left=project.layers.find(layer=>layer.bone===first),right=project.layers.find(layer=>layer.bone===second);
  assert.equal(left.texture,id);assert.equal(right.texture,id);
  assert.deepEqual([left.x,left.y,left.width,left.height],[-10,40,160,80]);
  assert.deepEqual([right.x,right.y,right.width,right.height],[250,70,40,20]);
  assert.equal(resourceUsage(project,descriptor('texture',id)).length,2);
  assert.equal(right.appearanceLinked,false);valid(project);
});

test('a generated instance texture is never reused as a local resource that could disappear during a rebuild',()=>{
  const {project}=sceneFixture();
  const inherited=Object.keys(project.textures).find(id=>project.textures[id].src===pixels);
  assert.ok(project.textures[inherited].instanceOwner);
  const local=addImage(project);
  assert.notEqual(local,inherited);assert.equal(project.textures[local].instanceOwner,undefined);
  assert.equal(addImage(project),local);
  unchanged(project,()=>placeTextureResource(project,inherited),/只读缓存/);
  const child=project.bones.find(node=>node.instanceOwner);
  unchanged(project,()=>placeTextureResource(project,local,{parent:child.id}),/引用预设/);
  unchanged(project,()=>placeTextureResource(project,local,{scale:0}),/缩放/);
  valid(project);
});

test('removal protects base textures, appearance textures and per-layer overrides before any mutation',()=>{
  const project=asset(),base=addImage(project),override=addImage(project,'Damaged','data:image/png;base64,damage');
  const sprite=placeTextureResource(project,base);
  project.appearances.damaged={name:'战损',texture:override};
  const layer=project.layers.find(layer=>layer.bone===sprite);layer.textureOverrides={damaged:override};
  const usages=resourceUsage(project,descriptor('texture',override));
  assert.ok(usages.some(use=>use.kind==='appearance'&&use.id==='damaged'));
  assert.ok(usages.some(use=>use.kind==='layer'&&use.nodeId===sprite));
  for(const id of [base,override])unchanged(project,()=>removeUnusedResource(project,descriptor('texture',id)),/仍被/);
  const unused=addImage(project,'Loose','data:image/png;base64,loose');
  assert.equal(removeUnusedResource(project,descriptor('texture',unused)),true);
  assert.equal(project.textures[unused],undefined);valid(project);
});

test('resource names round-trip without renaming nodes or changing their texture references',()=>{
  const project=asset(),id=addImage(project),sprite=placeTextureResource(project,id);
  const before=project.layers.find(layer=>layer.bone===sprite).texture;
  renameResource(project,descriptor('texture',id),'Silver Blade');
  const reopened=JSON.parse(JSON.stringify(project));
  assert.equal(findResource(reopened,descriptor('texture',id)).name,'Silver Blade');
  assert.equal(nodeOf(reopened,sprite).name,'Blade');
  assert.equal(reopened.layers.find(layer=>layer.bone===sprite).texture,before);
  for(const invalid of ['', ' \n ', 'line\nbreak','x'.repeat(121)])unchanged(project,()=>renameResource(project,descriptor('texture',id),invalid),/名称/);
  assert.equal(renameResource(project,descriptor('texture',id),'Silver Blade'),false);valid(reopened);
});

test('scene renaming refreshes all cached instances atomically and keeps existing placements and animation',()=>{
  const {project,scene,instance}=sceneFixture();
  project.animations[0].tracks[instance]=[{time:0,x:7,rotation:12},{time:1,x:10,rotation:30}];
  const pose=samplePose(project,'idle',.5)[instance],original=nodeOf(project,instance).name;
  renameResource(project,descriptor('scene',scene),'Reusable weapon');
  assert.equal(project.sceneLibrary[scene].name,'Reusable weapon');
  assert.equal(project.sceneLibrary[scene].scene.name,'Reusable weapon');
  assert.equal(project.sceneLibrary[scene].revision,2);
  assert.equal(nodeOf(project,instance).name,original);
  assert.deepEqual(samplePose(project,'idle',.5)[instance],pose);
  assert.equal(openSceneResource(project,scene).name,'Reusable weapon');
  assert.deepEqual(validateSceneCache(project),[]);valid(project);
});

test('unused source deletion refreshes unrelated instances and blocks nested references and the open source',()=>{
  const {project,scene,instance}=sceneFixture();
  const unused=addSceneResource(project,asset(),{id:'unused'});
  removeUnusedResource(project,descriptor('scene',unused));
  assert.equal(project.sceneLibrary[unused],undefined);
  assert.equal(nodeOf(project,instance).sceneInstance.resourceId,scene);
  assert.deepEqual(validateSceneCache(project),[]);valid(project);
  unchanged(project,()=>removeUnusedResource(project,descriptor('scene',scene)),/仍被/);

  const outer=asset(),child=addSceneResource(outer,asset(),{id:'child'});
  instantiateScene(outer,child);
  const root=asset(),outerId=addSceneResource(root,outer,{id:'outer'});
  assert.ok(resourceUsage(root,descriptor('scene',child)).some(use=>use.kind==='source'&&use.sourceId===outerId));
  unchanged(root,()=>removeUnusedResource(root,descriptor('scene',child)),/仍被/);
  const opened=openSceneResource(root,outerId);opened.editorSceneResource=outerId;
  unchanged(opened,()=>removeUnusedResource(opened,descriptor('scene',outerId)),/仍被/);
  valid(root);
});

test('preview art never becomes a phantom texture and explicit references remain independently editable',()=>{
  const project=asset();project.asset={src:pixels,width:80,height:40};
  project.references=[{name:'Outfit',src:'ref.png'},{name:'Pose',src:'pose.png'}];
  const items=listResources(project);
  assert.equal(items.length,2);assert.ok(items.every(item=>item.kind==='reference'));
  assert.equal(findResource(project,descriptor('texture','$asset')),null);
  unchanged(project,()=>placeTextureResource(project,'$asset'),/不存在|已移除/);
  renameResource(project,descriptor('reference','0'),'Costume');
  assert.equal(project.references[0].name,'Costume');
  removeUnusedResource(project,descriptor('reference','0'));
  assert.equal(project.references[0].name,'Pose');
  assert.deepEqual(project.layers,[]);assert.deepEqual(project.textures,{});valid(project);
});

test('resource drag payload carries only an existing reference and rejects stale or foreign documents',()=>{
  const project=asset(),id=addImage(project),resource=descriptor('texture',id),encoded=encodeResourceDrag(project,resource);
  assert.ok(!encoded.includes(pixels));assert.ok(encoded.length<500);
  assert.deepEqual(decodeResourceDrag(project,encoded),resource);
  assert.throws(()=>decodeResourceDrag(asset(),encoded),/当前工程/);
  assert.throws(()=>decodeResourceDrag(project,'not json'),/无法读取/);
  delete project.textures[id];assert.throws(()=>decodeResourceDrag(project,encoded),/已不存在/);
});

test('resource model operations remain compatible with real image decoding, project import and Godot data export',async()=>{
  const require=createRequire(import.meta.url);
  let graphics;try{graphics=require('@napi-rs/canvas');}catch(error){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}
  const oldImage=globalThis.Image;globalThis.Image=graphics.Image;
  try {
    const blank=graphics.createCanvas(1,1).toDataURL('image/png'),image=graphics.createCanvas(80,40);
    const context=image.getContext('2d');context.fillStyle='#fc8';context.fillRect(0,0,80,40);
    const project=newAsset('scene','Resource round trip',400,300,blank);
    const id=addTextureResource(project,{src:image.toDataURL('image/png'),width:80,height:40,name:'Shared blade'});
    const first=placeTextureResource(project,id,{x:80,y:100}),second=placeTextureResource(project,id,{x:250,y:100});
    renameResource(project,descriptor('texture',id),'战损刀刃');
    const loaded=await importProjectFile({text:async()=>JSON.stringify(project)});
    assert.equal(listResources(loaded).length,1);
    assert.equal(loaded.textures[id].name,'战损刀刃');
    assert.equal(loaded.layers.find(layer=>layer.bone===first).texture,id);
    assert.equal(loaded.layers.find(layer=>layer.bone===second).texture,id);
    const runtime=exportRuntime(loaded);
    assert.equal(runtime.textures[id].src,loaded.textures[id].src);assert.equal(runtime.layers.length,2);valid(loaded);
  } finally {if(oldImage===undefined)delete globalThis.Image;else globalThis.Image=oldImage;}
});

test('the browser module imports with no DOM or editor session',async()=>{
  assert.equal(globalThis.document,undefined);
  const module=await import('../dist/resource-browser.js');
  assert.equal(typeof module.initResourceBrowser,'function');
});

test('batch resource removal is all-or-nothing, deduplicates IDs and removes reference offsets in descending order',()=>{
  const project=asset(),used=addImage(project),loose=addImage(project,'Loose','loose.png');
  placeTextureResource(project,used);
  project.references=Array.from({length:5},(_,index)=>({src:`ref-${index}.png`,name:`Ref ${index}`}));
  const selection=[descriptor('reference','1'),descriptor('texture',loose),descriptor('reference','3'),descriptor('reference','1')];
  unchanged(project,()=>removeUnusedResources(project,[...selection,descriptor('texture',used)]),/均未移除/);
  unchanged(project,()=>removeUnusedResources(project,[...selection,descriptor('texture','missing')]),/已不存在/);
  assert.equal(removeUnusedResources(project,selection),3);
  assert.deepEqual(project.references.map(item=>item.name),['Ref 0','Ref 2','Ref 4']);
  assert.equal(project.textures[loose],undefined);assert.ok(project.textures[used]);valid(project);
});

test('batch source removal refreshes retained instances once and does not ignore nested dependencies',()=>{
  const {project,instance}=sceneFixture();
  const first=addSceneResource(project,asset(),{id:'one'}),second=addSceneResource(project,asset(),{id:'two'});
  assert.equal(removeUnusedResources(project,[descriptor('scene',first),descriptor('scene',second)]),2);
  assert.ok(nodeOf(project,instance));assert.deepEqual(validateSceneCache(project),[]);valid(project);
  const outer=asset(),child=addSceneResource(outer,asset(),{id:'child'});instantiateScene(outer,child);
  const outerId=addSceneResource(project,outer,{id:'outer'});
  unchanged(project,()=>removeUnusedResources(project,[descriptor('scene',outerId),descriptor('scene',child)]),/均未移除/);
});

test('same-size texture reimport preserves IDs, every usage, animation and geometry; invalid pixels cannot partially change the resource',()=>{
  const project=asset(),id=addImage(project),sprite=placeTextureResource(project,id);
  const layer=project.layers.find(value=>value.bone===sprite);
  project.appearances.damage={name:'Damaged',texture:id};layer.textureOverrides={damage:id};
  project.animations[0].tracks[sprite]=[{time:0,rotation:0,x:4},{time:1,rotation:30,x:9}];
  const before=structuredClone(project),uses=resourceUsage(project,descriptor('texture',id));
  for(const image of [{src:'new.png',width:81,height:40},{src:'new.png',width:80,height:41},{src:'',width:80,height:40},{src:'new.png',width:80.5,height:40}]) {
    unchanged(project,()=>replaceTextureResource(project,id,image),/像素|尺寸|内容/);
  }
  assert.equal(replaceTextureResource(project,id,{src:pixels,width:80,height:40}),false);
  assert.equal(replaceTextureResource(project,id,{src:'new.png',width:80,height:40,name:'Should not rename'}),true);
  assert.deepEqual(project.textures[id],{...before.textures[id],src:'new.png'});
  assert.deepEqual(resourceUsage(project,descriptor('texture',id)),uses);
  assert.deepEqual(project.layers,before.layers);assert.deepEqual(project.animations,before.animations);assert.deepEqual(project.bones,before.bones);valid(project);
  const legacy={version:1,renderMode:'mesh',asset:{src:pixels,width:80,height:40},references:[]};
  unchanged(legacy,()=>replaceTextureResource(legacy,'$asset',{src:'new.png',width:80,height:40}),/只读/);
  const {project:referenced}=sceneFixture(),cache=Object.keys(referenced.textures).find(key=>referenced.textures[key].instanceOwner);
  unchanged(referenced,()=>replaceTextureResource(referenced,cache,{src:'new.png',width:80,height:40}),/只读缓存/);
});

test('batch drag references preserve order without image bytes and reject foreign, stale or over-limit selections',()=>{
  const project=asset(),first=addImage(project),second=addImage(project,'Second','second.png');
  const selected=[descriptor('texture',first),descriptor('texture',second)],encoded=encodeResourceDragMany(project,[...selected,selected[0]]);
  assert.deepEqual(decodeResourceDragMany(project,encoded),selected);assert.ok(!encoded.includes(pixels));
  assert.deepEqual(decodeResourceDragMany(project,encodeResourceDrag(project,selected[0])),[selected[0]]);
  assert.deepEqual(decodeResourceDrag(project,encodeResourceDragMany(project,[selected[0]])),selected[0]);
  assert.throws(()=>decodeResourceDragMany(asset(),encoded),/当前工程/);
  delete project.textures[second];assert.throws(()=>decodeResourceDragMany(project,encoded),/已不存在/);
  assert.throws(()=>decodeResourceDragMany(project,JSON.stringify({version:2,document:JSON.parse(encoded).document,resources:Array(41).fill(selected[0])})),/1 到 40/);
});

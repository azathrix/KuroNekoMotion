import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,readFile,writeFile,rm,readdir,access,mkdir,stat,symlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {openFolderStore} from '../desktop/electron/folder-store.mjs';
import {hash,openFiles,checkPath} from '../desktop/electron/folder-files.mjs';
import {folderSession,folderDelta,applyFolderDelta} from '../dist/folder-project.js';
import {newAsset,addNode,addImageNode} from '../dist/asset-model.js';
import {createProject,addPreset,openDocument,createDocument,saveDocument,updateDocument,createFolder,
  renameAsset,renameFolder,moveProjectItem,instantiateProjectAsset,documentSignature,validateProjectWorkspace,importProjectBundle} from '../dist/project-model.js';

const makeScene=name=>newAsset('generic',name,300,300,undefined,{rootKind:'group'});
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
function actor(name='Hero'){
  const p=makeScene(name);
  addNode(p,'bone','root','Chest','chest',150,125);
  addImageNode(p,'chest',{src:image,width:1,height:1,name:'纹理'},153,128);
  p.appearances.alt={name:'备用',texture:null};
  const clip=p.animations[0];clip.name='Idle';clip.tracks.chest=[{time:0,rotation:15},{time:1,rotation:28}];
  p.animations.push({...structuredClone(clip),id:'run',name:'Run'});
  return p;
}
async function temp(t){
  // The store resolves paths. Windows CI may give tmpdir() an 8.3 alias.
  const root=await realpath(await mkdtemp(path.join(tmpdir(),'kuro-test-')));
  t.after(()=>rm(root,{recursive:true,force:true}));return root;
}
const read=async file=>JSON.parse(await readFile(file,'utf8'));
const reopen=async dir=>(await (await openFolderStore(dir)).load()).project;
function rotate(p,angle){
  const clip=structuredClone(p.documents.hero.scene.animations[0]);clip.tracks.chest[0].rotation=angle;
  return updateDocument(p,'hero',{recordedAnimation:clip});
}
const angle=s=>s.animations[0].tracks.chest[0].rotation;
const diskClip='Assets/Hero/Animations/Idle.anim';

test('a missing texture can be relocated by content without changing scene files',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  const p=createProject(actor(),{assetId:'hero'});
  await store.save(folderDelta(p));
  const scene=path.join(dir,'Assets/Hero/Hero.scene'),before=await readFile(scene);
  const name=(await readdir(path.join(dir,'Textures')))[0],file=path.join(dir,'Textures',name);
  const bytes=await readFile(file);await rm(file);
  for(const bad of [null,Buffer.from('wrong')]){
    const broken=await openFolderStore(dir,{findTexture:()=>bad});
    await assert.rejects(broken.load(),/找不到工程资源|原贴图内容不同/);
    await assert.rejects(access(file));
  }
  const fixed=await openFolderStore(dir,{findTexture:item=>{assert.equal(item.name,name);return bytes;}});
  await fixed.load();await reopen(dir);
  assert.deepEqual(await readFile(file),bytes);assert.deepEqual(await readFile(scene),before);
});

test('importing a backup of the current folder keeps both sets of links, dirty tabs and saved files independent',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  let p=addPreset(createProject(actor(),{assetId:'hero'}),makeScene('Room'),{assetId:'room'});
  p=instantiateProjectAsset(p,'room','hero',{x:22,y:70}).project;
  p=rotate(saveDocument(p,'room'),31);
  p=createDocument(p,makeScene('Unpublished'),{documentId:'draft',suggestedFolder:'Props'});
  await store.save(folderDelta(p));
  const next=importProjectBundle(p,p,'Copy');
  assert.deepEqual(validateProjectWorkspace(next),[]);
  assert.deepEqual(p.openTabIds,['hero','room','draft']);
  const [hero,room,draft]=next.openTabIds.slice(3);
  assert.equal(next.activeDocumentId,draft);
  assert.equal(next.documents[draft].suggestedFolder,'Copy/Props');
  const id=next.documents[hero].assetId;
  assert.notEqual(id,'hero');
  assert.equal(Object.values(next.documents[room].scene.sceneLibrary)[0].projectAssetId,id);
  assert.equal(Object.values(p.documents.room.scene.sceneLibrary)[0].projectAssetId,'hero');
  const saved=saveDocument(next,hero);
  await store.save(folderDelta(saved,p));
  const again=await reopen(dir);
  assert.equal(again.id,p.id);assert.equal(again.openTabIds.length,6);
  assert.equal(angle(again.assets.hero.scene),15);assert.equal(angle(again.assets[id].scene),31);
  assert(again.documents.hero.dirty);assert(!again.documents[hero].dirty);assert(again.documents[draft].dirty);
  assert.throws(()=>importProjectBundle(p,{...p,activeDocumentId:'missing'},'Broken'),/当前文档/);
});

test('folder recovery overlays one action and publishing changes only that action, with real binary texture paths',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  const scene=actor(),initial=createProject(scene,{assetId:'hero'});
  await store.save(folderDelta(initial));
  const file=await store.resolveItem({kind:'preset',id:'hero'});
  assert.equal(file,path.join(dir,'Assets/Hero/Hero.scene'));
  assert.equal(await store.resolveItem({kind:'animation',sourceAssetId:'hero',id:'idle'}),path.join(dir,diskClip));
  const textureId=scene.layers[0].texture;
  const texture=await store.resolveItem({kind:'texture',sourceAssetId:'hero',textureId});
  assert.deepEqual(await readFile(texture),Buffer.from(image.split(',')[1],'base64'));
  assert.equal((await read(file)).data.textures[textureId].src.$kuroImage,path.basename(texture));
  assert.deepEqual((await readdir(path.join(dir,'Assets/Hero/Skins'))).sort(),['备用.skin','默认外观.skin']);
  const edit=rotate(initial,42),packet=folderDelta(edit,initial);
  assert.equal(packet.documents.hero.scene.header,null);assert.equal(packet.documents.hero.scene.clips[1],null);
  const changed=await store.save(structuredClone(packet));
  assert.equal(changed.length,2);assert(changed.some(f=>/^\.kuro\/recovery\/.+\/Animations\/Idle.anim$/.test(f)));
  const restored=await reopen(dir);
  assert.equal(angle(restored.assets.hero.scene),15);assert.equal(angle(restored.documents.hero.scene),42);
  assert.equal(restored.documents.hero.dirty,true);
  const saved=saveDocument(edit,'hero');
  const published=await store.save(folderDelta(saved,edit));
  assert.deepEqual(published.filter(f=>!f.startsWith('.kuro/')),[diskClip]);
  assert.deepEqual(await store.save(folderDelta(saved,saved)),[]);
  assert.equal((await reopen(dir)).documents.hero.dirty,false);
  assert.equal((await read(path.join(dir,diskClip))).tracks.chest[0].rotation,42);
  await rm(path.join(dir,'.kuro'),{recursive:true});
  assert.equal(angle((await reopen(dir)).documents.hero.scene),42,'published resources work without machine-local state');
});

test('unbound imported drafts and private images survive recovery without leaking into the asset library',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  let p=createDocument(createProject(),actor(),{documentId:'draft',suggestedFolder:'角色'});
  await store.save(folderDelta(p));
  assert.deepEqual(await readdir(path.join(dir,'Assets')),[]);
  assert.equal((await readdir(path.join(dir,'.kuro/recovery/Textures'))).length,1);
  const recovered=await reopen(dir),doc=recovered.documents.draft;
  assert.equal(doc.assetId,null);assert.equal(doc.dirty,true);assert.equal(doc.suggestedFolder,'角色');
  assert.equal(Object.values(doc.scene.textures)[0].src,image);
  const saved=saveDocument(p,'draft',{assetId:'hero',path:'角色/Hero.atelier.json'});
  await store.save(folderDelta(saved,p));
  assert.equal((await readdir(path.join(dir,'Textures'))).length,1);
  assert.equal((await reopen(dir)).documents.draft.assetId,'hero');
});

test('two linked instances rebuild from one source, keeping transforms, appearance and a dirty parent',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  let p=addPreset(createProject(actor(),{assetId:'hero'}),makeScene('Room'),{assetId:'room'});
  for(const [x,scale,appearance] of [[43,.8,'alt'],[214,1.2,'normal']])p=instantiateProjectAsset(p,'room','hero',{x,y:75,scale,appearance}).project;
  p=saveDocument(p,'room');await store.save(folderDelta(p));
  const rig=await read(path.join(dir,'Assets/Room/Skeleton.rig'));
  assert(!rig.bones.some(b=>b.instanceOwner||b.sceneInstance?.cache));
  const placement=s=>s.bones.filter(b=>b.sceneInstance&&!b.instanceOwner).map(b=>[b.id,b.x,b.y,b.sceneInstance.appearance,b.sceneInstance.scale]);
  const room=structuredClone(p.documents.room.scene);room.bones[0].name='Draft';
  const draft=updateDocument(p,'room',{scene:room});await store.save(folderDelta(draft,p));
  const nextStore=await openFolderStore(dir),q=(await nextStore.load()).project;
  const hero=structuredClone(q.documents.hero.scene);hero.bones[1].name='Updated';
  const next=saveDocument(updateDocument(q,'hero',{scene:hero}),'hero');
  const writes=await nextStore.save(folderDelta(next,q));
  assert.deepEqual(writes.filter(f=>f.startsWith('Assets/')),['Assets/Hero/Skeleton.rig']);
  const again=await reopen(dir);assert.deepEqual(validateProjectWorkspace(again),[]);
  assert.deepEqual(placement(again.assets.room.scene),placement(p.assets.room.scene));
  assert.equal(again.documents.room.scene.bones.filter(b=>b.name==='Updated').length,2);
  assert.equal(again.documents.room.scene.bones[0].name,'Draft');assert(again.documents.room.dirty);
  assert.equal(documentSignature(again.assets.room.scene),documentSignature(p.assets.room.scene));
});

test('a closed scene defers its animation files, then hydrates for editing and retains its ID across moves and renames',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  const p=addPreset(createProject(makeScene('Room'),{assetId:'room'}),actor(),{assetId:'hero',open:false});
  await store.save(folderDelta(p));
  const clip=path.join(dir,diskClip),bytes=await readFile(clip);await rm(clip);
  const next=await openFolderStore(dir),loaded=await next.load();
  assert.deepEqual(loaded.deferred,['hero']);
  await assert.rejects(next.hydrate('hero'),/找不到工程资源/);
  await writeFile(clip,bytes);assert.equal(await next.resolveItem({kind:'animation',sourceAssetId:'hero',id:'idle'}),clip);
  const source=await next.hydrate('hero');assert.equal(angle(source),15);
  const hydrated=next.project;
  let moved=createFolder(openDocument(hydrated,'hero'),'角色');
  const folder=Object.values(moved.folders).find(f=>f.path==='角色');
  moved=moveProjectItem(moved,{kind:'preset',projectId:moved.id,id:'hero'},folder.id);
  moved=renameAsset(moved,'hero',{name:'小猫'});await next.save(folderDelta(moved,hydrated));
  await assert.rejects(access(clip),{code:'ENOENT'});
  const userFile=path.join(dir,'Assets/角色/notes.txt');await writeFile(userFile,'preserve');
  const renamed=renameFolder(moved,folder.id,'新目录');await next.save(folderDelta(renamed,moved));
  assert.equal(await next.resolveItem({kind:'folder',id:folder.id}),path.join(dir,'Assets/新目录'));
  assert.equal(await next.resolveItem({kind:'preset',id:'hero'}),path.join(dir,'Assets/新目录/小猫/小猫.scene'));
  assert.equal(await readFile(userFile,'utf8'),'preserve');
  assert.equal(angle((await reopen(dir)).documents.hero.scene),15);
});

test('a conflicting external edit rejects publication and recovery without erasing either version',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  const p=createProject(actor(),{assetId:'hero'}),draft=rotate(p,69);
  await store.save(folderDelta(p));await store.save(folderDelta(draft,p));
  const file=path.join(dir,diskClip),original=await readFile(file),external=JSON.parse(original);
  external.tracks.chest[0].rotation=99;await writeFile(file,JSON.stringify(external));
  const saved=saveDocument(draft,'hero');
  await assert.rejects(store.save(folderDelta(saved,draft)),/外部修改/);
  await assert.rejects(reopen(dir),/外部被修改/);
  assert.equal((await read(file)).tracks.chest[0].rotation,99);
  await writeFile(file,original);assert.equal(angle((await reopen(dir)).documents.hero.scene),69);
  await store.save(folderDelta(saved,draft));assert.equal(angle((await reopen(dir)).assets.hero.scene),69);
});

test('an interrupted multi-file publication rolls back changed, deleted and newly created files on reopen',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  await store.save(folderDelta(createProject(actor(),{assetId:'hero'})));
  const id=randomUUID(),stage=path.join(dir,'.kuro/txn-'+id),items=[];await mkdir(stage);
  for(const [name,data] of [[diskClip,'changed'],['Assets/Hero/Skeleton.rig',null],['Assets/Hero/Animations/New.anim','new']]){
    const filename=path.join(dir,name),old=await readFile(filename).catch(()=>null);
    if(old)await writeFile(path.join(stage,items.length+'.old'),old);
    if(data)await writeFile(filename,data);else await rm(filename);
    items.push({name,before:old&&hash(old),after:data&&hash(data)});
  }
  await writeFile(path.join(dir,'.kuro/pending.json'),JSON.stringify({id,items}));
  assert.equal(angle((await reopen(dir)).assets.hero.scene),15);
  await assert.rejects(stat(path.join(dir,'.kuro/pending.json')),{code:'ENOENT'});
  await assert.rejects(stat(path.join(dir,items.at(-1).name)),{code:'ENOENT'});
});

test('a failed IPC save never becomes the base for the next edit',async()=>{
  const p=createProject(actor(),{assetId:'hero'});let attempts=0,decoded;
  const session=folderSession({async save(_,packet){if(!attempts++)throw Error('disk full');decoded=applyFolderDelta(packet,p);}}, {project:p});
  const first=rotate(p,55);await assert.rejects(session.write(first),/disk full/);
  await session.write(updateDocument(first,'hero',{view:{time:.25}}));
  assert.equal(angle(decoded.documents.hero.scene),55);assert.equal(decoded.documents.hero.view.time,.25);
});

test('managed paths refuse traversal, junctions, reserved names, ambiguous directories and nonempty destinations',async t=>{
  for(const invalid of ['../out','C:/outside','sub/..','sub\\file','Assets/CON.json','a/aux','a/dir.','a/.git/index'])assert.throws(()=>checkPath(invalid));
  const dir=await temp(t),outside=await temp(t);
  await symlink(outside,path.join(dir,'Assets'),'junction');
  await assert.rejects(openFolderStore(dir,{create:true}),/已有文件/);
  const disk=await openFiles(dir);await assert.rejects(disk.locate('Assets/x/y.scene',{make:true}),/链接/);
  assert.deepEqual(await readdir(outside),[]);
  const store=await openFolderStore(outside,{create:true});
  const ambiguous=createFolder(createProject(actor(),{assetId:'hero'}),'hero');
  await assert.rejects(store.save(folderDelta(ambiguous)),/名称冲突/);
});

test('deferred texture ownership survives an unrelated save and hydrates unchanged',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  const p=addPreset(createProject(makeScene('Room'),{assetId:'room'}),actor(),{assetId:'hero',open:false});
  await store.save(folderDelta(p));
  const next=await openFolderStore(dir,{deferTextures:true}),{project}=await next.load();
  assert.deepEqual(project.assets.hero.scene.textures,{});
  await next.save(folderDelta(createFolder(project,'Test'),project));
  const scene=await next.hydrate('hero');
  assert.equal(documentSignature(scene),documentSignature(p.assets.hero.scene));
});

import {scanImages} from '../desktop/electron/folder-repair.mjs';
test('batch repair indexes closed scenes and never commits a partial or canceled set',async t=>{
  const dir=await temp(t),pool=await temp(t),store=await openFolderStore(dir,{create:true});
  const scene=makeScene('Closed');
  const blobs=Array.from({length:20},(_,i)=>Buffer.from('texture-'+i));
  for(const bytes of blobs)addImageNode(scene,'root',{src:'data:image/png;base64,'+bytes.toString('base64'),width:1,height:1,name:'图片'},0,0);
  const p=addPreset(createProject(makeScene('Open')) ,scene,{open:false,assetId:'closed'});
  await store.save(folderDelta(p));
  for(const [i,bytes] of blobs.entries()){
    await rm(path.join(dir,'Textures',hash(bytes)+'.png'));
    if(i)await writeFile(path.join(pool,i+'.webp'),bytes);
  }
  await writeFile(path.join(pool,hash(blobs[0])+'.png'),'wrong');
  const attempt=async repairTextures=>(await openFolderStore(dir,{deferTextures:true,repairTextures})).load();
  await assert.rejects(attempt(rows=>{assert.equal(rows.length,20);assert.deepEqual(rows[0].owners,['Closed']);}),/取消/);
  const match=()=>scanImages(pool,new Set(blobs.map(hash)));
  await assert.rejects(attempt(match),/仍缺少/);
  assert.equal((await readdir(path.join(dir,'Textures'))).length,0);
  await writeFile(path.join(pool,'renamed.png'),blobs[0]);await attempt(match);
  const again=await openFolderStore(dir);
  await again.load();
  assert.equal(documentSignature(await again.hydrate('closed')),documentSignature(p.assets.closed.scene));
});

test('only conflicting draft fragments are archived, canceled archiving changes no files',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  const p=createProject(actor(),{assetId:'hero'}),draft=rotate(p,69);
  await store.save(folderDelta(p));await store.save(folderDelta(draft,p));
  const file=path.join(dir,diskClip),external=await read(file);
  external.tracks.chest[0].rotation=99;await writeFile(file,JSON.stringify(external));
  const editor=path.join(dir,'.kuro/editor/workspace.json'),before=await readFile(editor);
  const cancel=await openFolderStore(dir,{archiveConflicts:()=>false});
  await assert.rejects(cancel.load(),/取消/);assert.deepEqual(await readFile(editor),before);
  let backup;
  const next=await openFolderStore(dir,{archiveConflicts:b=>{backup=structuredClone(b);return true;}});
  const {project}=await next.load();
  assert.equal(backup.conflicts[0].required,draft.documents.hero.savedSignature);
  assert.equal(backup.conflicts[0].parts[0].value.tracks.chest[0].rotation,69);
  assert.equal(angle(project.documents.hero.scene),99);
  await next.save(folderDelta(project,project));
  assert.equal(angle((await reopen(dir)).documents.hero.scene),99);
});

test('removal of the only dirty asset opens a fully hydrated surviving scene after archiving',async t=>{
  const dir=await temp(t),store=await openFolderStore(dir,{create:true});
  const p=addPreset(createProject(actor(),{assetId:'hero'}),actor('Other'),{assetId:'other',open:false});
  await store.save(folderDelta(p));await store.save(folderDelta(rotate(p,69),p));
  const file=path.join(dir,'project.kuro'),meta=await read(file);
  delete meta.assets.hero;await writeFile(file,JSON.stringify(meta));
  const next=await openFolderStore(dir,{deferTextures:true,archiveConflicts:()=>true});
  const {project}=await next.load();
  const active=project.documents[project.activeDocumentId];
  assert.equal(active.assetId,'other');
  assert.equal(documentSignature(active.scene),documentSignature(p.assets.other.scene));
});

test('draft-only and published images share a single repair preview and stay in their own directories',async t=>{
  const dir=await temp(t),pool=await temp(t),store=await openFolderStore(dir,{create:true});
  const p=createProject(actor(),{assetId:'hero'}),scene=structuredClone(p.documents.hero.scene);
  const extra=Buffer.from('draft-only');
  addImageNode(scene,'root',{src:'data:image/png;base64,'+extra.toString('base64'),width:1,height:1,name:'new'},0,0);
  const draft=updateDocument(p,'hero',{scene});
  await store.save(folderDelta(p));await store.save(folderDelta(draft,p));
  const files=[];
  for(const sub of ['Textures','.kuro/recovery/Textures']){
    const folder=path.join(dir,sub);
    for(const name of await readdir(folder)){
      const file=path.join(folder,name);
      await writeFile(path.join(pool,name),await readFile(file));
      await rm(file);files.push(file);
    }
  }
  assert.equal(files.length,2);
  const load=async repairTextures=>(await openFolderStore(dir,{repairTextures,findTexture:()=>assert.fail('unexpected single repair')})).load();
  await assert.rejects(load(rows=>{assert.equal(rows.length,2);}),/取消/);
  for(const file of files)await assert.rejects(access(file),{code:'ENOENT'});
  const {project}=await load(rows=>scanImages(pool,new Set(rows.map(r=>r.name.slice(0,64)))));
  for(const file of files)await access(file);
  assert.equal(documentSignature(project.documents.hero.scene),documentSignature(draft.documents.hero.scene));
});

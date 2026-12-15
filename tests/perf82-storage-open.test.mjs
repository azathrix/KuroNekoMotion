import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {openFolderStore} from '../desktop/electron/folder-store.mjs';
import {folderDelta} from '../dist/folder-project.js';
import {newAsset} from '../dist/asset-model.js';
import {createProject,addPreset,activateDocument,instantiateProjectAsset,saveDocument,updateDocument} from '../dist/project-model.js';
import {createProjectController} from '../dist/project-controller.js';
import {actionMatches} from '../dist/action-search.js';

function scene(name,angle=0){
  const value=newAsset('generic',name,100,100,undefined,{rootKind:'group'});
  value.animations[0].name='Idle';
  value.animations[0].tracks.root=[{time:0,rotation:angle}];
  return value;
}
const angle=value=>value.animations[0].tracks?.root?.[0].rotation;
const idleFile=id=>'Assets/'+id+'/Animations/Idle.anim';
async function fixture(t,project){
  const root=await mkdtemp(path.join(os.tmpdir(),'kuro-deferred-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store=await openFolderStore(root,{create:true});
  await store.save(folderDelta(project));
  return {file:name=>path.join(root,name),open:()=>openFolderStore(root,{deferTextures:true})};
}
function controller(store){
  let current,view,history,backup;
  const errors=[],hydrations=[];
  const api=createProjectController({
    folders:{
      async open(){return {token:'t',...structuredClone(await store.load())};},
      async hydrate(token,id,details){hydrations.push(id);return structuredClone(await store.hydrate(id,{details}));},
      save:(token,packet)=>store.save(structuredClone(packet)),
      close:async()=>{}
    },
    async activateScene(scene,document){current=scene;view=document.view;history=document.history;},
    async download(blob){backup=JSON.parse(await blob.text());},
    getScene:()=>current,captureView:()=>view,captureHistory:()=>history,
    getRevision:()=>0,
    toast:(message,error)=>{if(error)errors.push(message);}
  });
  return {api,errors,hydrations,scene:()=>current,backup:()=>backup};
}

test('opening a two-tab folder defers the clean inactive action, then installs its complete document',async t=>{
  let p=addPreset(createProject(scene('First',11),{assetId:'first'}),scene('Second',29),{assetId:'second'});
  p=activateDocument(updateDocument(p,'second',{view:{time:.75}}),'first');
  const f=await fixture(t,p);
  const file=f.file(idleFile('Second'));
  await rename(file,file+'.hidden');
  const c=controller(await f.open());
  assert.equal(await c.api.openFolder(),true);
  assert.equal(angle(c.scene()),11);
  assert.deepEqual(c.api.getProject().openTabIds,['first','second']);
  assert.equal(await c.api.open('second'),false);
  assert.match(c.errors[0],/找不到工程资源 · Assets\/Second\/Animations\/Idle.anim/);
  assert.equal(c.api.getActiveDocumentId(),'first');
  assert.equal(angle(c.scene()),11);

  await rename(file+'.hidden',file);
  assert.equal(await c.api.open('second'),true);
  assert.equal(angle(c.scene()),29);
  assert.equal(c.api.getDocument().view.time,.75);
  assert.equal(c.api.getDocument().dirty,false);
  assert.equal(await c.api.open('first'),true);
  assert.equal(angle(c.scene()),11);
  assert.deepEqual(c.hydrations,['second','second']);
  assert.equal(await c.api.backup(),true);
  assert.equal(angle(c.backup().documents.second.scene),29);
});

test('closing the active tab hydrates its replacement and backup loads unopened actions',async t=>{
  let p=addPreset(createProject(scene('First',11),{assetId:'first'}),scene('Second',29),{assetId:'second'});
  p=activateDocument(addPreset(p,scene('Closed',63),{assetId:'closed',open:false}),'first');
  const f=await fixture(t,p),c=controller(await f.open());
  assert.equal(await c.api.openFolder(),true);
  const external=f.file(idleFile('Second')),clip=JSON.parse(await readFile(external,'utf8'));
  clip.tracks.root[0].rotation=82;
  await writeFile(external,JSON.stringify(clip));
  assert.equal(await c.api.close(),true);
  assert.equal(c.api.getActiveDocumentId(),'second');
  assert.equal(angle(c.scene()),82);
  assert.equal(await c.api.backup(),true);
  assert.equal(angle(c.backup().assets.closed.scene),63);
  assert.deepEqual(c.hydrations,['second','closed']);
});

test('cross-tab actions load only the open scenes and retain saved events and the active draft',async t=>{
  const second=scene('Second',29);
  second.animations[0].events.push({name:'second-hit',time:.25});
  let p=addPreset(createProject(scene('First',11),{assetId:'first'}),second,{assetId:'second'});
  p=addPreset(p,scene('Closed',63),{assetId:'closed',open:false});
  const clip=structuredClone(p.documents.first.scene.animations[0]);
  clip.tracks.root[0].rotation=17;
  p=activateDocument(updateDocument(p,'first',{recordedAnimation:clip}),'first');
  const f=await fixture(t,p),c=controller(await f.open());
  await rename(f.file(idleFile('Closed')),f.file(idleFile('Closed')+'.hidden'));
  assert.equal(await c.api.openFolder(),true);
  assert.equal(c.api.isAssetLoaded('second'),false);
  assert.equal(await c.api.loadOpenTabs(),true);
  assert.deepEqual(c.hydrations,['second']);
  assert.equal(c.api.isAssetLoaded('second'),true);
  assert.equal(c.api.isAssetLoaded('closed'),false);
  const [hit]=actionMatches(c.api.getProject(),c.scene(),'second-hit',true);
  assert.equal(hit.documentId,'second');
  assert.equal(hit.time,.25);
  assert.equal(c.api.getActiveDocumentId(),'first');
  assert.equal(c.api.getDocument().dirty,true);
  assert.equal(angle(c.scene()),17);
});

test('the directory loader still eagerly restores dirty tabs and linked action sources',async t=>{
  let p=createProject(scene('Active',11),{assetId:'active'});
  p=addPreset(p,scene('Linked',29),{assetId:'linked'});
  p=addPreset(p,scene('Draft',63),{assetId:'draft'});
  p=saveDocument(instantiateProjectAsset(p,'active','linked').project,'active');
  const clip=structuredClone(p.documents.draft.scene.animations[0]);
  clip.tracks.root[0].rotation=83;
  p=activateDocument(updateDocument(p,'draft',{recordedAnimation:clip}),'active');
  const f=await fixture(t,p);
  const loaded=await (await f.open()).load();
  assert.deepEqual(loaded.deferred,[]);
  assert.equal(angle(loaded.project.documents.linked.scene),29);
  assert.equal(angle(loaded.project.documents.draft.scene),83);
  assert.equal(loaded.project.documents.draft.dirty,true);
});

test('warm clip transport never masks modified or missing files',async t=>{
  for(const action of ['same','edited','missing']){
    const p=activateDocument(addPreset(createProject(scene('First',11),{assetId:'first'}),scene('Second',29),{assetId:'second'}),'first');
    const f=await fixture(t,p),store=await f.open();
    await store.load();
    const clips=await store.warmClips('second');
    assert.equal(clips[0].tracks.root[0].rotation,29);
    const file=f.file(idleFile('Second'));
    if(action==='edited'){
      const clip=JSON.parse(await readFile(file,'utf8'));
      clip.tracks.root[0].rotation=42;
      await writeFile(file,JSON.stringify(clip));
    }
    if(action==='missing'){
      await rename(file,file+'.hidden');
      await assert.rejects(store.hydrate('second',{details:true,hasClips:true}),/Idle/);
      continue;
    }
    const result=await store.hydrate('second',{details:true,hasClips:true});
    assert.equal(!!result.reuseClips,action==='same');
    if(action==='edited')assert.equal(angle(result.scene),42);
    else assert.equal(result.scene.animations,null);
  }
});

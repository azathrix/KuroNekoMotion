import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {openFolderStore} from '../desktop/electron/folder-store.mjs';
import {folderDelta} from '../dist/folder-project.js';
import {newAsset} from '../dist/asset-model.js';
import {createProject,addPreset,activateDocument} from '../dist/project-model.js';
import {createProjectController} from '../dist/project-controller.js';

function scene(name){
  const value=newAsset('generic',name,100,100,undefined,{rootKind:'group'});
  value.animations[0].name='Idle';
  value.animations[0].tracks.root=[{time:0,rotation:5}];
  return value;
}
const angle=value=>value.animations[0].tracks.root[0].rotation;
async function fixture(t){
  const root=await mkdtemp(path.join(os.tmpdir(),'kuro-recovery-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const seed=await openFolderStore(root,{create:true});
  const project=activateDocument(addPreset(createProject(scene('First'),{assetId:'first'}),scene('Second'),{assetId:'second'}),'first');
  await seed.save(structuredClone(folderDelta(project)));
  const store=await openFolderStore(root),saves=[],failures=[];
  let current,revision=0,view,history,beforeSave;
  const api=createProjectController({
    folders:{
      async open(){return {token:'t',...structuredClone(await store.load())};},
      async hydrate(token,id){return structuredClone(await store.hydrate(id));},
      async save(token,packet){
        await beforeSave?.();
        const changed=await store.save(structuredClone(packet));
        saves.push({changed,active:store.project.activeDocumentId,angle:angle(store.project.documents.first.scene)});
        return changed;
      },
      close:async()=>{}
    },
    async activateScene(value,document){current=value;view=document.view;history=document.history;revision++;},
    getScene:()=>current,captureView:()=>view,captureHistory:()=>history,getRevision:()=>revision,
    onFailure:error=>failures.push(error.message),toast(){}
  });
  await api.openFolder();await api.loadAll();saves.length=0;
  return {api,saves,failures,root,intercept:fn=>{beforeSave=fn;},edit(rotation){
    current=structuredClone(current);current.animations[0].tracks.root[0].rotation=rotation;revision++;
    api.capture({recordedAnimation:current.animations[0].id});
  }};
}

test('consecutive recovery writes during a slow save retain the newest draft before switching and publication',async t=>{
  const app=await fixture(t);
  const began=Promise.withResolvers(),resume=Promise.withResolvers();
  app.intercept(async()=>{
    app.intercept(null);began.resolve();await resume.promise;
  });
  app.edit(11);
  const initial=app.api.persistDraft();
  await began.promise;
  app.edit(15);const middle=app.api.persistDraft();
  app.edit(21);const latest=app.api.persistDraft();
  const switched=app.api.open('second');
  resume.resolve();
  assert.deepEqual(await Promise.all([initial,middle,latest,switched]),[true,true,true,true]);
  assert.deepEqual(app.saves.map(({active,angle})=>[active,angle]),[['first',11],['first',21],['second',21]]);
  assert.deepEqual(app.saves.at(-1).changed,['.kuro/editor/workspace.json']);

  const reopened=await (await openFolderStore(app.root)).load();
  assert.equal(angle(reopened.project.assets.first.scene),5);
  assert.equal(angle(reopened.project.documents.first.scene),21);
  assert.equal(reopened.project.documents.first.dirty,true);
  assert.equal(await app.api.open('first'),true);
  assert.equal(await app.api.save(),true);
  assert.equal(app.api.status().dirty,false);
  assert.deepEqual(app.saves.at(-1).changed.filter(file=>file.startsWith('Assets/')),['Assets/First/Animations/Idle.anim']);
});

test('a conflicting write preserves the previous recovery copy and keeps the new draft pending for retry',async t=>{
  const app=await fixture(t);
  app.edit(11);await app.api.persistDraft();
  const recovery=path.join(app.root,app.saves.at(-1).changed.find(file=>file.endsWith('/Idle.anim')));
  const prior=await readFile(recovery);
  await writeFile(recovery,Buffer.concat([prior,Buffer.from('\n')]));
  app.edit(21);
  await assert.rejects(app.api.persistDraft(),error=>error.persistenceFailure&&/外部修改/.test(error.message));
  assert.equal(await app.api.save(),false);
  assert.equal(app.api.status().dirty,true);
  assert.equal(angle(app.api.getDocument().scene),21);
  assert.match(app.failures[0],/外部修改/);
  const reopened=await (await openFolderStore(app.root)).load();
  assert.equal(angle(reopened.project.assets.first.scene),5);
  assert.equal(angle(reopened.project.documents.first.scene),11);
  await writeFile(recovery,prior);
  assert.equal(await app.api.persistDraft(),true);
  assert.equal(angle((await (await openFolderStore(app.root)).load()).project.documents.first.scene),21);
});

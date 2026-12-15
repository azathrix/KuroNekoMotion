import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {openFolderStore} from '../desktop/electron/folder-store.mjs';
import {folderDelta} from '../dist/folder-project.js';
import {newAsset} from '../dist/asset-model.js';
import {createProject,addPreset,activateDocument,updateDocument,saveDocument} from '../dist/project-model.js';

function outfit(name,count){
  const scene=newAsset('generic',name,100,100,undefined,{rootKind:'group'});
  const [base]=scene.animations;
  scene.animations=Array.from({length:count},(_,i)=>({
    ...structuredClone(base),id:'action-'+i,name:'Action '+i,
    tracks:{root:Array.from({length:150},(_,frame)=>({time:frame/150,rotation:frame}))}
  }));
  return scene;
}

test('incremental publication changes one of 33 actions and reports save stages and bytes',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'kuro-incremental-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let project=addPreset(createProject(outfit('First',17),{assetId:'first'}),outfit('Second',16),{assetId:'second'});
  project=activateDocument(project,'first');
  const seed=await openFolderStore(root,{create:true});
  await seed.save(structuredClone(folderDelta(project)));
  const paths=(await readdir(path.join(root,'Assets'),{recursive:true})).filter(f=>f.endsWith('.anim'));
  const readActions=()=>Promise.all(paths.map(f=>readFile(path.join(root,'Assets',f))));
  const before=await readActions();
  assert.equal(before.length,33);

  const store=await openFolderStore(root),loaded=await store.load();
  assert.deepEqual(loaded.deferred,['second']);
  const base=loaded.project,clip=structuredClone(base.documents.first.scene.animations[2]);
  clip.tracks.root[0].rotation=21;
  const draft=updateDocument(base,'first',{recordedAnimation:clip});
  const invalid=structuredClone(folderDelta(draft,base));
  invalid.documents.first.scene.clips[2].tracks.root[0].rotation=77;
  await assert.rejects(store.save(invalid),/文档修改状态不一致/);
  assert.equal(store.saveStats,null);
  await store.save(structuredClone(folderDelta(draft,base)));
  const workingCopy=store.saveStats;
  const jsonClipBytes=Buffer.byteLength(JSON.stringify(clip,null,2)+'\n');
  assert.ok(workingCopy.serializedBytes<jsonClipBytes*2);

  const saved=saveDocument(draft,'first'),publishedCopies=new WeakMap([[saved.assets.first.scene,draft.documents.first.scene]]);
  const packet=structuredClone(folderDelta(saved,draft,publishedCopies));
  const files=await store.save(packet);
  const after=await readActions();
  const differences=paths.filter((_,i)=>!before[i].equals(after[i])).map(f=>f.replaceAll('\\','/'));
  assert.deepEqual(differences,['First/Animations/Action 2.anim']);
  assert.deepEqual(files.filter(f=>f.startsWith('Assets/')),['Assets/First/Animations/Action 2.anim']);
  assert.deepEqual(JSON.parse(after[paths.findIndex(f=>f.replaceAll('\\','/')===differences[0])]),clip);
  const stats=store.saveStats;
  assert.ok(['validationMs','serializationMs','writeMs','serializedBytes','writtenBytes'].every(key=>Number.isFinite(stats[key])&&stats[key]>=0));
  assert.equal(stats.changedFiles,files.length);
  assert.ok(stats.writtenBytes>=jsonClipBytes);
  assert.ok(stats.serializedBytes<jsonClipBytes,'reuses the already serialized draft action');
  assert.deepEqual(await store.save(structuredClone(folderDelta(saved,saved))),[]);
  assert.equal(store.saveStats.writtenBytes,0);
  assert.equal((await store.hydrate('second')).animations.length,16);
});

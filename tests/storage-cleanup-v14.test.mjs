import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {newPreset,addImageNode} from '../dist/asset-model.js';
import {addSceneResource,openSceneResource} from '../dist/scene-model.js';
import {
  saveProject,loadSavedProject,checkpointProject,listRecoveryProjects,loadRecoveryProject,
  saveSourceDraft,deleteSourceDraft,prepareWorkspace,importWorkspaceFile
} from '../dist/io.js';

const require=createRequire(import.meta.url);
let graphics;
try{graphics=require('@napi-rs/canvas');}
catch(error){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw error;graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}
const original=Object.fromEntries(['indexedDB','IDBKeyRange','document','Image'].map(key=>[key,globalThis[key]]));
const records=new Map();

// The actual IO module runs against request-driven, serialized transactions.
// Each transaction reads its own preceding writes; cursor callbacks may add
// requests, and an aborted transaction rolls back both cleanup and saves.
const database={
  objectStoreNames:{contains:name=>name==='projects'},close(){},pending:[],active:null,nextFailure:null,events:[],
  transaction(name,mode){
    assert.equal(name,'projects');
    const jobs=[],tx={error:null},fault=mode==='readwrite'?this.nextFailure:null,counts={};
    if(mode==='readwrite')this.nextFailure=null;
    let working,aborted=false,done=false;
    const finish=()=>{
      if(done)return;done=true;
      if(aborted)tx.onabort?.();
      else{if(mode==='readwrite'){records.clear();for(const [key,value]of working)records.set(key,value);}tx.oncomplete?.();}
      this.active=null;this.start();
    };
    const step=()=>{
      if(done)return;
      if(aborted||!jobs.length){finish();return;}
      const {type,run,request}=jobs.shift();counts[type]=(counts[type]||0)+1;
      if(fault?.type===type&&counts[type]===(fault.nth||1)){
        request.error={name:'QuotaExceededError',message:'injected '+type+' failure'};
        const event={target:request,defaultPrevented:false,stopped:false,
          preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;}};
        request.onerror?.(event);if(!event.stopped)tx.onerror?.(event);
        if(!event.defaultPrevented){tx.error=request.error;aborted=true;}
      }else{
        request.result=run();request.onsuccess?.({target:request});
      }
      setImmediate(step);
    };
    const enqueue=(type,run,request={})=>{
      if(done||aborted)throw Error('Transaction inactive');
      jobs.push({type,run,request});return request;
    };
    tx.abort=()=>{aborted=true;};
    tx.objectStore=()=>({
      put(value){
        assert.equal(mode,'readwrite');const copy=structuredClone(value);
        return enqueue('put',()=>{database.events.push(['put',copy.id]);working.set(copy.id,copy);return copy.id;});
      },
      delete(id){
        assert.equal(mode,'readwrite');return enqueue('delete',()=>{database.events.push(['delete',id]);working.delete(id);});
      },
      get(id){return enqueue('get',()=>working.has(id)?structuredClone(working.get(id)):undefined);},
      getAll(range){return enqueue('getAll',()=>[...working.values()].filter(value=>!range||value.id>=range.lower&&value.id<=range.upper).map(value=>structuredClone(value)));},
      openCursor(){
        const request={},keys=()=>[...working.keys()].sort();let list,index=0;
        const next=()=>enqueue('cursor',()=>{
          list??=keys();if(index>=list.length)return null;
          const key=list[index++];return{key,get value(){return structuredClone(working.get(key));},continue(){next();}};
        },request);
        next();return request;
      }
    });
    this.pending.push(()=>{working=new Map([...records].map(([key,value])=>[key,structuredClone(value)]));setImmediate(step);});
    this.start();return tx;
  },
  start(){if(this.active||!this.pending.length)return;this.active=this.pending.shift();this.active();}
};

before(()=>{
  globalThis.indexedDB={open(){const request={result:database};queueMicrotask(()=>request.onsuccess?.());return request;}};
  globalThis.IDBKeyRange={bound:(lower,upper)=>({lower,upper})};
  globalThis.document={baseURI:'https://storage-audit.test/',createElement:tag=>{assert.equal(tag,'canvas');return graphics.createCanvas(1,1);}};
  globalThis.Image=graphics.Image;
});
beforeEach(async()=>{
  while(database.active||database.pending.length)await new Promise(resolve=>setImmediate(resolve));
  records.clear();database.nextFailure=null;database.events=[];
});
after(()=>{for(const [key,value]of Object.entries(original))if(value===undefined)delete globalThis[key];else globalThis[key]=value;});

function image(seed){
  const canvas=graphics.createCanvas(2,2),ctx=canvas.getContext('2d');
  ctx.fillStyle=`rgb(${seed%255},${seed*7%255},${seed*17%255})`;ctx.fillRect(0,0,2,2);return canvas.toDataURL('image/png');
}
function asset(seed=1,name='Storage audit'){
  const project=newPreset('generic',name,64,64);
  addImageNode(project,'root',{src:image(seed),width:2,height:2,name:'Image'},32,32);return project;
}
function replaceImage(project,seed){for(const texture of Object.values(project.textures))texture.src=image(seed);return project;}
const assets=()=>[...records.values()].filter(record=>record.id.startsWith('asset:sha256:'));
const imageRecord=source=>assets().find(record=>record.src===source);
const snapshot=()=>structuredClone([...records.entries()]);
function sourceFixture(seed=20){
  const parent=newPreset('scene','Parent',128,128),source=asset(seed,'Source');
  addSceneResource(parent,source,{id:'source'});
  const current=openSceneResource(parent,'source');current.editorSceneResource='source';
  const options={libraryId:parent.sceneLibraryId,resourceId:'source',baseRevision:1,baseSignature:'test-base'};
  return {parent,current,options};
}

test('replacing a texture reclaims only the image that no stored document references',async()=>{
  const project=asset(1);await saveProject(project,{navigation:[]});const first=imageRecord(image(1)).id;
  replaceImage(project,2);await saveProject(project,{navigation:[]});
  assert.equal(assets().length,1);assert.equal(records.has(first),false);
  assert.equal(Object.values((await loadSavedProject()).textures)[0].src,image(2));
  const deletion=database.events.findIndex(([op,id])=>op==='delete'&&id===first);
  const replacement=database.events.findIndex(([op,id],index)=>index>deletion&&op==='put'&&id.startsWith('asset:sha256:'));
  assert.ok(deletion>=0&&replacement>deletion,'unused space should be released before new image writes');
});

test('removing the final image also reclaims its shared storage',async()=>{
  const project=asset(3);await saveProject(project,{navigation:[]});
  project.layers=[];project.textures={};await saveProject(project,{navigation:[]});
  assert.equal(assets().length,0);assert.deepEqual((await loadSavedProject()).layers,[]);
});

test('other recent projects and recovery snapshots keep their own images',async()=>{
  const project=asset(4),other=asset(5,'Other');
  await saveProject(project,{navigation:[]});const old=await checkpointProject(project);
  replaceImage(project,6);await saveProject(project,{navigation:[]});await saveProject(other,{navigation:[]});
  assert.equal(assets().length,3);
  assert.equal(Object.values((await loadRecoveryProject(old.id)).project.textures)[0].src,image(4));
  assert.ok(imageRecord(image(6)));assert.ok(imageRecord(image(5)));
});

test('navigation parents and source drafts protect images, and deleting a draft releases unreferenced images',async()=>{
  const {parent,current,options}=sourceFixture(7);const unrelated=asset(8);
  await saveProject(unrelated,{navigation:[]});await saveSourceDraft(current,options);
  assert.ok(imageRecord(image(7)));assert.equal(assets().length,2);
  await deleteSourceDraft(options);assert.equal(assets().length,1);assert.equal(imageRecord(image(7)),undefined);
  const child=newPreset('generic','Empty child',32,32);addSceneResource(parent,child,{id:'child'});
  const opened=openSceneResource(parent,'child');opened.editorSceneResource='child';
  const navigation=[{parent,resourceId:'child',libraryId:parent.sceneLibraryId,sourceId:opened.id,
    animation:'idle',time:0,selected:'root',baseRevision:1,baseSignature:'test-parent',sourceDirty:false}];
  await saveProject(opened,{navigation});
  assert.ok(imageRecord(image(7)),'the parent return path owns the source image');
});

test('raw recovery records preserve references inside encoded records and serialized recovery text',async()=>{
  const project=asset(9);await saveProject(project,{navigation:[]});const old=imageRecord(image(9));
  const reference=old.id.replace('asset:','atelier-image:');
  records.set('recovery:raw',{id:'recovery:raw',project:{damaged:true},
    rawEncodedRecord:{id:'current',imageStorage:'sha256-v1',project:{texture:reference}},
    rawText:JSON.stringify({image:reference})});
  replaceImage(project,10);await saveProject(project,{navigation:[]});
  assert.equal(assets().length,2);assert.ok(records.has(old.id));
});

test('unknown encodings, unrecognized records and opaque damaged records conservatively skip cleanup',async()=>{
  const blockers=[
    {id:'future:document',payload:'future format'},
    {id:'recovery:unknown',project:{},imageStorage:'future-v2'},
    {id:'recovery:truncated',project:{src:'atelier-image:sha256:truncated'}},
    {id:'recovery:opaque',project:{bytes:new Uint8Array([1,2,3])}},
    {id:'recovery:nested',project:{},rawCurrent:{imageStorage:'future-v3'}}
  ];
  for(const blocker of blockers){
    records.clear();const project=asset(11);await saveProject(project,{navigation:[]});
    records.set(blocker.id,structuredClone(blocker));replaceImage(project,12);await saveProject(project,{navigation:[]});
    assert.equal(assets().length,2,blocker.id);assert.ok(records.has(blocker.id));
  }
});

test('pruning old recovery records releases their images without losing the remaining twenty versions',async()=>{
  const project=asset(30);
  for(let index=0;index<23;index++){
    replaceImage(project,30+index);await saveProject(project,{navigation:[]});await checkpointProject(project,{label:'Version '+index});
  }
  const versions=await listRecoveryProjects();assert.equal(versions.length,20);assert.equal(assets().length,20);
  for(let index=30;index<33;index++)assert.equal(imageRecord(image(index)),undefined);
  for(const version of versions){const restored=await loadRecoveryProject(version.id);assert.ok(Object.values(restored.project.textures)[0].src.startsWith('data:image/png;'));}
});

test('a failed main write rolls cleanup back with the project, then a retry can reclaim the same images',async()=>{
  const project=asset(60);await saveProject(project,{navigation:[]});const previous=snapshot();
  replaceImage(project,61);database.nextFailure={type:'put',nth:2};
  await assert.rejects(saveProject(project,{navigation:[]}),/injected put failure/);
  assert.deepEqual(snapshot(),previous);assert.equal(Object.values((await loadSavedProject()).textures)[0].src,image(60));
  await saveProject(project,{navigation:[]});assert.equal(assets().length,1);assert.ok(imageRecord(image(61)));
});

test('a cleanup cursor or deletion failure retains the orphan and still saves the project',async()=>{
  for(const type of ['cursor','delete']){
    records.clear();const project=asset(70);await saveProject(project,{navigation:[]});
    replaceImage(project,71);database.nextFailure={type,nth:1};await saveProject(project,{navigation:[]});
    assert.equal(Object.values((await loadSavedProject()).textures)[0].src,image(71));assert.equal(assets().length,2);
    await saveProject(project,{navigation:[]});assert.equal(assets().length,1);
  }
});

test('queued saves collect against transaction-current records, preserving the final captured project',async()=>{
  const first=asset(80),second=replaceImage(structuredClone(first),81),last=replaceImage(structuredClone(first),82);
  await Promise.all([saveProject(first,{navigation:[]}),saveProject(second,{navigation:[]}),saveProject(last,{navigation:[]})]);
  assert.equal(assets().length,1);assert.equal(Object.values((await loadSavedProject()).textures)[0].src,image(82));
});

test('manual snapshots stay self-contained after their former shared images are reclaimed',async()=>{
  const project=asset(90);await saveProject(project,{navigation:[]});
  const manual={workspaceVersion:1,...await prepareWorkspace(project,[])};
  replaceImage(project,91);await saveProject(project,{navigation:[]});
  assert.equal(imageRecord(image(90)),undefined);
  const recovered=await importWorkspaceFile({text:async()=>JSON.stringify({...manual,format:'atelier-motion-recovery',version:1})});
  assert.equal(Object.values(recovered.project.textures)[0].src,image(90));
});

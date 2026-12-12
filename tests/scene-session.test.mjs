import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addImageNode,nodeOf} from '../dist/asset-model.js';
import {validateProject} from '../dist/engine.js';
import {addSceneResource,instantiateScene,openSceneResource,updateSceneResource,refreshSceneInstances} from '../dist/scene-model.js';
import {createSceneDesk} from '../dist/scene-desk.js';
import {sceneEditSignature,sourceEditStatus,validateSourceDraft} from '../dist/scene-session.js';

const copy=structuredClone,empty='data:image/png;base64,fixture';
function fixture(){
  const parent=newAsset('scene','Cathedral',400,300,empty),source=newAsset('effect','Blade',100,160,empty);
  addImageNode(source,'root',{src:empty,width:80,height:120,name:'Blade art'},50,80);
  const rid=addSceneResource(parent,source,{id:'blade'});
  instantiateScene(parent,rid,{x:120,y:150});instantiateScene(parent,rid,{x:280,y:150});
  return {parent,source,rid};
}
function nav(parent,rid){const source=openSceneResource(parent,rid);return {parent:copy(parent),resourceId:rid,sourceId:source.id,libraryId:parent.sceneLibraryId,selected:'root',animation:'idle',time:.25,baseRevision:parent.sceneLibrary[rid].revision,baseSignature:sceneEditSignature(source)};}
const width=p=>p.layers.find(l=>l.name==='Blade art').width;
const setWidth=(p,value)=>{p.layers.find(l=>l.name==='Blade art').width=value;};
const draftKey=({libraryId,resourceId})=>JSON.stringify([libraryId,resourceId]);
function savedDraft(parent,rid,value=81){const project=openSceneResource(parent,rid);project.editorSceneResource=rid;setWidth(project,value);return {project,libraryId:parent.sceneLibraryId,resourceId:rid,baseRevision:parent.sceneLibrary[rid].revision,baseSignature:sceneEditSignature(openSceneResource(parent,rid)),savedAt:'2026-12-10T08:00:00.000Z'};}
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}

// Only the DOM and host persistence boundary are replaced. Every source/draft
// decision, modal handler, scene update and navigation object is production code.
function harness(initial,{draftRecords=new Map(),loadDraft=null,allowInstanceEdits=false}={}){
  let current=initial,modalHost=null,dialogTitle='',token=0,desk,failSwitch=false,failDraft=false;
  const elements=new Map(),messages=[],transitions=[],draftWrites=[],draftDeletes=[];
  class Element{
    constructor(tag='div',id=null){this.tagName=tag.toUpperCase();this.id=id;this.isConnected=true;this.children=[];this.disabled=false;this.classList={add(){},toggle(){}};if(id)elements.set(id,this);}
    set innerHTML(value){
      this.children.forEach(child=>child.disconnect());this.children=[];this.html=value;
      for(const match of value.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g)){
        const child=new Element(match[1],match[2]);child.disabled=/\sdisabled\b/.test(match[0]);this.children.push(child);
      }
    }
    get innerHTML(){return this.html||'';}
    querySelector(selector){if(selector==='.modal')return modalHost?.isConnected?modalHost:null;return selector.startsWith('#')?elements.get(selector.slice(1))||null:null;}
    querySelectorAll(selector){return selector==='button'?this.children.filter(child=>child.tagName==='BUTTON'):[];}
    disconnect(){this.isConnected=false;this.children.forEach(child=>child.disconnect());if(this.id&&elements.get(this.id)===this)elements.delete(this.id);}
  }
  new Element('div','dialogRoot');new Element('div','sceneContext');
  globalThis.document={getElementById:id=>elements.get(id)||null};
  const state={revision:0,dirty:false,savePending:false,saveError:null,selected:'root',animation:'idle',time:.25};
  const parentHistory={past:[{label:'Parent edit',project:copy(initial)}],future:[{label:'Parent redo',project:copy(initial)}]};
  let journal=parentHistory;
  const closeDialog=()=>{modalHost?.disconnect();modalHost=null;dialogTitle='';};
  const api={project:()=>current,state,animation:()=>current.animations.find(a=>a.id===state.animation)||current.animations[0],
    modal(title,body,footer=''){closeDialog();dialogTitle=title;modalHost=new Element();modalHost.innerHTML=body+footer;},closeDialog,
    commit(){throw Error('Unrelated document mutation');},refresh:()=>desk.renderContext(),toast:(text,error=false)=>messages.push({text,error}),
    focus:id=>{state.selected=id;},fit(){},stop(){},captureContext:()=>({project:current,revision:state.revision}),captureHistory:()=>journal,
    async recordNew(next,labelOrContext,host,label){
      if(!allowInstanceEdits)throw Error('Unrelated project load');
      assert.equal(labelOrContext.project,current);assert.equal(labelOrContext.revision,state.revision);assert.equal(host.isConnected,true);
      assert.deepEqual(validateProject(next),[]);transitions.push({next:copy(next),label});current=next;state.revision++;state.dirty=true;state.stage='assets';state.time=0;return true;
    },beginProjectLoad:()=>({project:current,revision:state.revision,token:++token}),
    async replaceProject(next,label,operation){
      if(failSwitch){failSwitch=false;throw Error('Workspace persistence failed');}
      assert.equal(operation.project,current);assert.equal(operation.revision,state.revision);assert.equal(operation.sceneNavigation,true);
      const navigation=operation.nextNavigation;
      const context=navigation.at(-1);
      // Mirror the IO boundary's documented contract: a clean source entry may
      // never overwrite a retained draft. IO atomicity has separate tests.
      if(context&&context.sourceDirty!==false&&next.editorSceneResource===context.resourceId){
        draftRecords.set(draftKey(context),{project:copy(next),libraryId:context.libraryId,resourceId:context.resourceId,baseRevision:context.baseRevision,baseSignature:context.baseSignature,savedAt:'2026-12-10T08:01:00.000Z'});
      }
      transitions.push({next:copy(next),label,operation});current=next;state.revision++;state.dirty=false;journal=operation.sceneHistory;
    },sceneDraftStorage:{
      async load(options){return loadDraft?loadDraft(options):copy(draftRecords.get(draftKey(options))||null);},
      async save(project,options){if(failDraft){failDraft=false;throw Error('Draft persistence failed');}const record={project:copy(project),...options,savedAt:'2026-12-10T08:02:00.000Z'};draftWrites.push(record);draftRecords.set(draftKey(options),record);return record;},
      async remove(options){draftDeletes.push(options);draftRecords.delete(draftKey(options));}
    }};
  desk=createSceneDesk(api);
  return {desk,state,transitions,messages,parentHistory,draftRecords,draftWrites,draftDeletes,
    get project(){return current;},get title(){return dialogTitle;},get dialog(){return modalHost;},get banner(){return elements.get('sceneContext').innerHTML;},
    element:id=>elements.get(id),click:async id=>{const element=elements.get(id);assert.ok(element,`Missing ${id}`);assert.equal(element.disabled,false,`${id} disabled`);await element.onclick();},
    edit(fn){current=copy(current);fn(current);state.revision++;state.dirty=true;desk.renderContext();},
    saved(){state.dirty=false;desk.renderContext();},failNextSwitch:()=>{failSwitch=true;},failNextDraft:()=>{failDraft=true;},
    switchExternally(next){current=next;state.revision++;desk.restoreNavigation([]);}
  };
}

test('source dirty status ignores view state and default/cache normalization, but detects actual artwork and animation edits',()=>{
  const {parent,rid}=fixture(),context=nav(parent,rid),applied=openSceneResource(parent,rid),source=copy(applied);source.editorSceneResource=rid;
  source.selectedBone='root';source.selectedLayer=source.layers[0].id;delete source.parts;delete source.references;
  for(const n of source.bones){if(n.locked===false)delete n.locked;if(n.visible===true)delete n.visible;}
  for(const l of source.layers){if(l.locked===false)delete l.locked;if(l.visible===true)delete l.visible;}
  source.animations[0].effects={};
  assert.equal(sourceEditStatus(source,context,applied).dirty,false);
  setWidth(source,81);assert.equal(sourceEditStatus(source,context,applied).dirty,true);
  setWidth(source,80);assert.equal(sourceEditStatus(source,context,applied).dirty,false);
  source.animations[0].tracks.root=[{time:.1,rotation:25}];assert.equal(sourceEditStatus(source,context,applied).dirty,true);
  const sparse=copy(applied);delete sparse.appearances;delete sparse.appearance;
  const normalized=copy(sparse);normalized.appearances={normal:{name:'常态'}};normalized.appearance='normal';
  assert.equal(sceneEditSignature(sparse),sceneEditSignature(normalized),'adding implicit appearance defaults on save must not create source edits');
  const cached=copy(parent),before=sceneEditSignature(cached);refreshSceneInstances(cached);assert.equal(sceneEditSignature(cached),before);
  cached.bones.find(n=>n.instanceOwner).x+=40;assert.equal(sceneEditSignature(cached),before,'derived render data is not editable source content');
  cached.sceneLibrary[rid].scene.layers[0].width=90;assert.notEqual(sceneEditSignature(cached),before,'dependency edits must be dirty');
});

test('an untouched source returns directly with parent history and no revision bump or draft removal',async()=>{
  const {parent,rid}=fixture(),editor=harness(parent);await editor.desk.openSource(rid);
  assert.equal(editor.desk.status().dirty,false);assert.equal(editor.transitions[0].operation.sceneHistory.past.length,0);
  assert.match(editor.banner,/与已应用版本一致/);await editor.click('sc-return');
  assert.equal(editor.title,'');assert.equal(editor.project.sceneLibrary[rid].revision,1);assert.equal(editor.project.id,parent.id);
  assert.equal(editor.transitions.at(-1).operation.sceneHistory,editor.parentHistory);assert.equal(editor.transitions.at(-1).operation.applySceneBefore,undefined);
  assert.equal(editor.draftDeletes.length,0);assert.deepEqual(editor.desk.captureNavigation(),[]);
});

test('80 → 81 remains unapplied after browser save, survives keep/reopen, and applies to both instances as one parent edit',async()=>{
  const {parent,rid}=fixture(),editor=harness(parent);await editor.desk.openSource(rid);
  editor.edit(p=>setWidth(p,81));editor.saved();assert.equal(editor.desk.status().dirty,true);assert.match(editor.banner,/草稿已保存 · 尚未应用/);
  await editor.click('sc-return');assert.match(editor.title,/未应用/);assert.equal(editor.project.editorSceneResource,rid);
  assert.ok(editor.element('sc-leave-apply'));assert.ok(editor.element('sc-leave-stay'));assert.ok(editor.element('sc-leave-discard'));
  await editor.click('sc-leave-keep');assert.equal(editor.project.id,parent.id);assert.equal(editor.project.sceneLibrary[rid].scene.layers[0].width,80);
  assert.equal(editor.draftWrites.length,1);assert.equal(width(editor.draftWrites[0].project),81);
  await editor.desk.openSource(rid);assert.match(editor.title,/草稿/);assert.equal(editor.project.id,parent.id);
  await editor.click('sc-recover-draft');assert.equal(width(editor.project),81);assert.equal(editor.desk.status().dirty,true);
  await editor.click('sc-apply-source');assert.equal(editor.project.id,parent.id);assert.equal(editor.project.sceneLibrary[rid].revision,2);
  const art=editor.project.layers.filter(l=>l.instanceOwner&&l.name==='Blade art');assert.equal(art.length,2);assert.ok(art.every(l=>l.width===81));
  const operation=editor.transitions.at(-1).operation;assert.equal(operation.sceneHistory,editor.parentHistory);assert.equal(operation.applySceneBefore.id,parent.id);
  assert.equal(operation.applySceneBefore.sceneLibrary[rid].scene.layers[0].width,80);assert.equal(editor.draftDeletes.length,1);assert.deepEqual(editor.desk.captureNavigation(),[]);
});

test('discard requires a second explicit choice; continuing keeps the draft and edited document',async()=>{
  const {parent,rid}=fixture(),editor=harness(parent);await editor.desk.openSource(rid);editor.edit(p=>setWidth(p,81));
  await editor.click('sc-return');await editor.click('sc-leave-discard');assert.match(editor.title,/确认放弃/);assert.equal(width(editor.project),81);assert.equal(editor.draftDeletes.length,0);
  await editor.click('sc-discard-cancel');assert.equal(width(editor.project),81);assert.equal(editor.title,'');
  await editor.click('sc-return');await editor.click('sc-leave-discard');await editor.click('sc-discard-confirm');
  assert.equal(editor.project.id,parent.id);assert.equal(editor.project.sceneLibrary[rid].scene.layers[0].width,80);assert.equal(editor.draftDeletes.length,1);
});

test('failed draft or workspace writes leave the source and return path available for retry',async()=>{
  const {parent,rid}=fixture(),editor=harness(parent);await editor.desk.openSource(rid);editor.edit(p=>setWidth(p,81));await editor.click('sc-return');
  editor.failNextDraft();await editor.click('sc-leave-keep');assert.equal(width(editor.project),81);assert.equal(editor.desk.captureNavigation().length,1);assert.ok(editor.dialog.isConnected);
  assert.match(editor.messages.at(-1).text,/Draft persistence failed/);
  editor.failNextSwitch();await editor.click('sc-leave-keep');assert.equal(width(editor.project),81);assert.equal(editor.desk.captureNavigation().length,1);assert.equal(editor.draftRecords.size,1);
  assert.match(editor.messages.at(-1).text,/Workspace persistence failed/);await editor.click('sc-leave-keep');assert.equal(editor.project.id,parent.id);
});

test('a failed apply leaves revisions and the saved draft intact',async()=>{
  const {parent,rid}=fixture(),record=savedDraft(parent,rid),draftRecords=new Map([[draftKey(record),record]]),editor=harness(parent,{draftRecords});
  await editor.desk.openSource(rid);await editor.click('sc-recover-draft');editor.failNextSwitch();await editor.click('sc-apply-source');
  assert.equal(editor.project.editorSceneResource,rid);assert.equal(editor.desk.captureNavigation()[0].parent.sceneLibrary[rid].revision,1);
  assert.equal(editor.draftDeletes.length,0);assert.equal(draftRecords.size,1);assert.equal(editor.desk.status().dirty,true);
});

test('opening the applied version preserves a retained draft, including unchanged return',async()=>{
  const {parent,rid}=fixture(),record=savedDraft(parent,rid),draftRecords=new Map([[draftKey(record),record]]),editor=harness(parent,{draftRecords});
  await editor.desk.openSource(rid);await editor.click('sc-open-applied');assert.equal(width(editor.project),80);assert.equal(editor.desk.status().dirty,false);
  assert.equal(editor.desk.captureNavigation()[0].sourceDirty,false);assert.equal(width(draftRecords.get(draftKey(record)).project),81);
  await editor.click('sc-return');assert.equal(editor.draftDeletes.length,0);await editor.desk.openSource(rid);assert.match(editor.title,/草稿/);
});

test('portable draft images compare equal to the original image URLs after restoring content to the applied values',async()=>{
  const oldFetch=globalThis.fetch,oldReader=globalThis.FileReader;
  globalThis.fetch=async()=>new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'image/png'}});
  globalThis.FileReader=class{readAsDataURL(blob){blob.arrayBuffer().then(bytes=>{this.result=`data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;this.onload?.();});}};
  try{
    const {parent,source,rid}=fixture(),texture=source.layers[0].texture;source.textures[texture].src='assets/retained_blade.png';updateSceneResource(parent,rid,source);
    const record=savedDraft(parent,rid),portable=JSON.parse(JSON.stringify(record).replaceAll('assets/retained_blade.png','data:image/png;base64,AQID'));
    const editor=harness(parent,{draftRecords:new Map([[draftKey(portable),portable]])});globalThis.document.baseURI='https://source.test/editor/';
    await editor.desk.openSource(rid);assert.match(editor.title,/草稿/);await editor.click('sc-recover-draft');assert.equal(editor.desk.status().dirty,true);
    editor.edit(p=>setWidth(p,80));assert.equal(editor.desk.status().dirty,false,'image embedding alone must not leave an unapplied marker');
    await editor.click('sc-return');assert.equal(editor.project.id,parent.id);
    setWidth(portable.project,80);editor.draftRecords.set(draftKey(portable),portable);
    await editor.desk.openSource(rid);assert.equal(editor.title,'','a saved but unchanged portable draft opens directly');assert.equal(editor.desk.status().dirty,false);
  }finally{globalThis.fetch=oldFetch;if(oldReader===undefined)delete globalThis.FileReader;else globalThis.FileReader=oldReader;}
});

test('refresh restores unapplied status from the applied parent instead of mistaking autosave for application',async()=>{
  const {parent,rid}=fixture(),before=harness(parent);await before.desk.openSource(rid);before.edit(p=>setWidth(p,81));before.saved();
  const saved=copy(before.project),navigation=copy(before.desk.captureNavigation()),editor=harness(saved);
  editor.desk.restoreNavigation(navigation);assert.equal(editor.desk.status().dirty,true);assert.match(editor.banner,/草稿已保存 · 尚未应用/);
  await editor.click('sc-return');assert.match(editor.title,/未应用/);assert.equal(width(editor.project),81);
  editor.edit(p=>setWidth(p,80));assert.equal(editor.desk.status().dirty,false,'editing back to the applied values becomes clean');
  editor.state.saveError='Quota exceeded';editor.edit(p=>setWidth(p,82));assert.match(editor.banner,/草稿保存失败/);assert.doesNotMatch(editor.banner,/草稿已保存/);
});

test('a changed source revision is visible on restore and needs explicit conflict approval before application',async()=>{
  const {parent,source,rid}=fixture(),record=savedDraft(parent,rid),draftRecords=new Map([[draftKey(record),record]]);
  setWidth(source,90);updateSceneResource(parent,rid,source);const editor=harness(parent,{draftRecords});
  await editor.desk.openSource(rid);assert.match(editor.dialog.innerHTML,/版本 2/);assert.match(editor.dialog.innerHTML,/版本 1/);
  await editor.click('sc-recover-draft');assert.equal(width(editor.project),81);assert.equal(editor.desk.status().conflict,true);
  await editor.click('sc-apply-source');assert.match(editor.title,/版本已变化/);assert.equal(editor.project.editorSceneResource,rid);
  await editor.click('sc-conflict-cancel');assert.equal(editor.project.editorSceneResource,rid);
  await editor.click('sc-apply-source');await editor.click('sc-conflict-apply');assert.equal(editor.project.sceneLibrary[rid].revision,3);assert.equal(editor.project.sceneLibrary[rid].scene.layers[0].width,81);
});

test('a replaced source file offers the old draft explicitly without breaking source identity or navigation',async()=>{
  const {parent,rid}=fixture(),record=savedDraft(parent,rid),draftRecords=new Map([[draftKey(record),record]]),replacement=fixture().source;
  setWidth(replacement,95);updateSceneResource(parent,rid,replacement);assert.notEqual(record.project.id,parent.sceneLibrary[rid].scene.id);
  const editor=harness(parent,{draftRecords});await editor.desk.openSource(rid);assert.match(editor.dialog.innerHTML,/源文件也已替换/);
  await editor.click('sc-recover-draft');assert.equal(editor.project.id,replacement.id);assert.equal(width(editor.project),81);
  assert.equal(editor.desk.captureNavigation()[0].sourceId,replacement.id);assert.equal(editor.desk.status().conflict,true);
});

test('changing only a shared dependency still requires explicit approval before an older source draft can replace it',async()=>{
  const {parent:branch,source:leaf,rid:leafRid}=fixture(),parent=newAsset('scene','Outer',800,600,empty),rid=addSceneResource(parent,branch,{id:'branch'});
  const first=harness(parent);await first.desk.openSource(rid);first.edit(p=>{p.bones[0].x+=1;});await first.click('sc-return');await first.click('sc-leave-keep');
  const latest=copy(first.project);setWidth(leaf,95);updateSceneResource(latest,leafRid,leaf);
  assert.equal(latest.sceneLibrary[rid].revision,1,'the containing source itself did not receive a revision bump');
  const editor=harness(latest,{draftRecords:first.draftRecords});await editor.desk.openSource(rid);assert.match(editor.dialog.innerHTML,/内容或引用依赖已更新/);
  await editor.click('sc-recover-draft');assert.equal(editor.desk.status().revisionConflict,false);assert.equal(editor.desk.status().contentConflict,true);
  await editor.click('sc-apply-source');assert.match(editor.title,/依赖或内容已变化/);assert.equal(editor.desk.captureNavigation()[0].parent.sceneLibrary[leafRid].scene.layers[0].width,95);
  await editor.click('sc-conflict-apply');assert.equal(editor.project.sceneLibrary[leafRid].scene.layers[0].width,80,'the older dependency is only installed after explicit approval');
});

test('nested source application keeps the ancestor navigation dirty and its history identity',async()=>{
  const {parent:branch,rid}=fixture(),outer=newAsset('scene','Outer',800,600,empty),outerRid=addSceneResource(outer,branch,{id:'branch'});
  const editor=harness(outer);await editor.desk.openSource(outerRid);const outerContext=editor.desk.captureNavigation()[0];
  await editor.desk.openSource(rid);editor.edit(p=>setWidth(p,82));await editor.click('sc-apply-source');
  assert.equal(editor.project.editorSceneResource,outerRid);assert.equal(editor.desk.captureNavigation()[0],outerContext);
  assert.equal(editor.desk.status().dirty,true);assert.equal(editor.transitions.at(-1).operation.nextNavigation[0].sourceDirty,true);
  await editor.click('sc-return');assert.match(editor.title,/未应用/);
});

test('a delayed draft lookup cannot reopen a source after an external project switch',async()=>{
  const {parent,rid}=fixture(),gate=deferred(),editor=harness(parent,{loadDraft:()=>gate.promise}),opening=editor.desk.openSource(rid);
  const other=newAsset('scene','Other',300,200,empty);editor.switchExternally(other);gate.resolve(null);await opening;
  assert.equal(editor.project,other);assert.equal(editor.transitions.length,0);assert.deepEqual(editor.desk.captureNavigation(),[]);assert.match(editor.messages.at(-1).text,/工程已改变/);
});

test('draft metadata from another library or a malformed base revision is rejected',()=>{
  const {parent,rid}=fixture(),record=savedDraft(parent,rid);
  assert.throws(()=>validateSourceDraft({...record,libraryId:'other'},parent,rid),/不匹配/);
  assert.throws(()=>validateSourceDraft({...record,baseRevision:0},parent,rid),/版本无效/);
  const wrong=copy(record);wrong.project.id='wrong';assert.throws(()=>validateSourceDraft(wrong,parent,rid),/不匹配/);
});

test('source edit signatures ignore compiled appearance catalogs but detect authored instance overrides',()=>{
  const {parent}=fixture(),before=sceneEditSignature(parent),id=parent.bones.find(n=>n.sceneInstance).id;
  const rebuilt=copy(parent);nodeOf(rebuilt,id).preset.appearances.normal.name='Rebuilt display label';
  nodeOf(rebuilt,id).preset.appearances.extra={name:'Derived catalog entry'};
  assert.equal(sceneEditSignature(rebuilt),before,'derived domains cannot turn a clean source into an unapplied edit');
  nodeOf(rebuilt,id).sceneInstance.appearance='normal';
  assert.notEqual(sceneEditSignature(rebuilt),before,'an explicit choice is an authoring edit even when its current texture is unchanged');
});

test('instance settings and creation handlers select an independent skin while the inspector shows its current name',async()=>{
  const {parent,source,rid}=fixture();source.textures.damage={src:empty,width:80,height:120,name:'Damage'};
  source.appearances.damage={name:'战损',texture:'damage'};source.layers[0].appearanceLinked=true;updateSceneResource(parent,rid,source);
  const roots=parent.bones.filter(n=>n.sceneInstance).map(n=>n.id),editor=harness(parent,{allowInstanceEdits:true});
  editor.state.time=0;editor.state.stage='assets';
  const set=(id,values)=>Object.assign(editor.element('sc-'+id),values);
  const binding=()=>{set('clip',{value:'idle'});set('at',{valueAsNumber:0});set('repeat',{checked:true});};
  editor.desk.instanceDialog(rid,roots[0]);
  assert.match(editor.dialog.innerHTML,/id="sc-appearance"/);assert.match(editor.dialog.innerHTML,/跟随源预设/);assert.match(editor.dialog.innerHTML,/value="damage"/);
  set('appearance',{value:'damage'});set('enable',{checked:true});binding();await editor.click('sc-ok');
  assert.equal(editor.state.time,0,'editing an existing instance appearance must preserve the opened playhead');
  assert.equal(editor.state.stage,'assets','an edit from the static view stays in the static view');
  assert.equal(nodeOf(editor.project,roots[0]).sceneInstance.appearance,'damage');assert.equal(nodeOf(editor.project,roots[0]).preset.appearance,'damage');
  assert.equal(nodeOf(editor.project,roots[1]).preset.appearance,'normal');
  const panel=editor.desk.panelHTML(nodeOf(editor.project,roots[0]));assert.match(panel,/外观 战损/);assert.doesNotMatch(panel,/<select/);
  editor.state.time=.37;editor.state.stage='preview';editor.desk.instanceDialog(rid,roots[0]);assert.match(editor.dialog.innerHTML,/<option value="damage" selected>/);
  set('appearance',{value:''});set('enable',{checked:true});binding();await editor.click('sc-ok');
  assert.equal(editor.state.time,.37,'restoring the source appearance must also preserve the opened playhead');
  assert.equal(editor.state.stage,'preview','switching an instance appearance must not leave animation preview');
  assert.equal(nodeOf(editor.project,roots[0]).sceneInstance.appearance,undefined);assert.equal(nodeOf(editor.project,roots[0]).preset.appearance,'normal');
  editor.desk.instanceDialog(rid);set('appearance',{value:'damage'});set('parent',{value:'root'});set('x',{valueAsNumber:200});set('y',{valueAsNumber:140});set('scale',{valueAsNumber:100});binding();
  await editor.click('sc-ok');
  assert.equal(editor.state.time,.52,'a newly created instance still jumps to its initial preview time');
  assert.equal(editor.state.stage,'assets','creating an instance uses the normal authoring entry');
  const created=editor.project.bones.find(n=>n.sceneInstance&&!roots.includes(n.id));assert.ok(created);assert.equal(created.preset.appearance,'damage');assert.equal(created.sceneInstance.appearance,'damage');
  assert.equal(editor.messages.length,0);assert.deepEqual(validateProject(editor.project),[]);
});

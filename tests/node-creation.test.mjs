import test from 'node:test';
import assert from 'node:assert/strict';
import {assetDesk} from '../dist/asset-desk.js';
import {newAsset,addNode,addEmptyImageNode,nodeTypeCatalog,findNodeTypes,nodeCreationSupport,typeOf} from '../dist/asset-model.js';
import {validateProject} from '../dist/engine.js';

const EMPTY='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const scene=()=>newAsset('scene','Scene',800,600,EMPTY);

// These controls exercise the real creator's handlers and document changes.
// Rendering itself is covered by the existing Canvas and browser checks.
function creator(t,initial,{stage='scene',selected='root',time=.4,hooks={}}={}){
  const original=globalThis.document,controls=new Map(),messages=[],commits=[];
  let project=initial,html='',title='',closed=0,sceneRequests=0;
  const state={selected,stage,time,tree:'bones',animation:initial.animations[0].id};
  function element(id,attrs=''){
    const flags=new Set(),el={id,value:attrs.match(/\bvalue="([^"]*)"/)?.[1]||'',hidden:/\bhidden\b/.test(attrs),disabled:/\bdisabled\b/.test(attrs),dataset:{},style:{},tabIndex:0,textContent:'',className:'',
      classList:{add(...names){names.forEach(n=>flags.add(n));},toggle(name,on){if(on===undefined)on=!flags.has(name);on?flags.add(name):flags.delete(name);},contains:name=>flags.has(name)},
      get valueAsNumber(){return this.value===''?NaN:Number(this.value);},
      setAttribute(name,value){this[name]=value;},focus(){controls.focused=id;},closest(){return modalElement;},
      querySelector(){return null;},querySelectorAll(selector){return selector==='[data-node-kind]'?this.children||[]:[];},
      async click(){if(!this.disabled)return this.onclick?.({target:this,preventDefault(){}});},
      set innerHTML(value){this.html=value;this.children=[];for(const match of value.matchAll(/<button\b([^>]*\bid="([^"]+)"[^>]*)>/g)){
        const child=element(match[2],match[1]);child.dataset.nodeKind=match[1].match(/data-node-kind="([^"]+)"/)?.[1];this.children.push(child);controls.set(child.id,child);
      }},get innerHTML(){return this.html||'';}};
    return el;
  }
  const modalElement=element('modal');
  globalThis.document={getElementById:id=>controls.get(id)||null,createElement:tag=>tag==='canvas'?{getContext:()=>({translate(){}}),toDataURL:()=>EMPTY}:element('created')};
  t.after(()=>{globalThis.document=original;});
  const api={project:()=>project,state,stop(){},toast:(message,error)=>messages.push({message,error}),refresh(){},closeDialog(){closed++;},
    captureContext:()=>({project}),animation:()=>project.animations.find(a=>a.id===state.animation),
    creationDialog(){sceneRequests++;},
    modal(name,body,footer){title=name;html=body+footer;controls.clear();
      for(const match of html.matchAll(/<[a-z][\w-]*\b([^>]*\bid="([^"]+)"[^>]*)>/g))controls.set(match[2],element(match[2],match[1]));
      for(const match of html.matchAll(/<select\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)){
        const opts=[...match[2].matchAll(/<option\b([^>]*)>/g)],chosen=opts.find(m=>/\bselected\b/.test(m[1]))||opts[0];
        controls.get(match[1]).value=chosen?.[1].match(/value="([^"]*)"/)?.[1]||'';
      }
      controls.set('treeList',element('treeList'));controls.set('timelineTracks',element('timelineTracks'));
    },
    commit(label,fn){const next=structuredClone(project);fn(next);assert.deepEqual(validateProject(next),[]);project=next;commits.push(label);return true;},
    async recordNew(next,context,host,label){assert.equal(context.project,project);assert.deepEqual(validateProject(next),[]);project=next;commits.push(label);closed++;return true;},
    fileData:async file=>'data:image/png;base64,'+file.name,loadImage:async()=>({naturalWidth:80,naturalHeight:50}),...hooks};
  const desk=assetDesk(api);
  return {desk,state,controls,messages,commits,get project(){return project;},get html(){return html;},get title(){return title;},get closed(){return closed;},get sceneRequests(){return sceneRequests;}};
}

test('node catalog offers Node plus the same spatial types for every asset purpose',()=>{
  assert.deepEqual(nodeTypeCatalog.map(t=>t.kind),['node','group','sprite','bone','anchor','emitter','trail']);
  assert.deepEqual(findNodeTypes('sprite2d').map(t=>t.kind),['sprite']);
  assert.equal(findNodeTypes('图片')[0].kind,'sprite');
  assert.deepEqual(findNodeTypes('NODE2D').map(t=>t.kind),['group']);
  assert.deepEqual(findNodeTypes('刀光').map(t=>t.kind),['trail']);
  assert.deepEqual(findNodeTypes('不存在的节点'),[]);
  for(const purpose of ['character','scene','effect','generic']){
    const p=newAsset(purpose,'',400,300,EMPTY);
    assert.equal(p.bones[0].kind,'node');
    for(const type of nodeTypeCatalog)assert.equal(nodeCreationSupport(p,type.kind,'root').allowed,true);
  }
});

test('creator defaults to Node without spatial inputs and keeps the selected parent and context',async t=>{
  const p=scene();addNode(p,'anchor','root','武器挂点','weapon',210,140);
  const h=creator(t,p,{stage:'rig',selected:'weapon'});h.desk.nodeDialog();
  assert.equal(h.title,'添加节点');assert.equal(h.controls.get('an-kind').value,'node');
  assert.equal(h.controls.focused,'an-typeSearch');
  assert.equal(h.controls.get('an-typeList').children.length,7);
  assert.ok(h.html.indexOf('an-label')>h.html.indexOf('an-typeList'));
  assert.deepEqual([...h.html.matchAll(/<input\b[^>]* id="([^"]+)"/g)].map(match=>match[1]),['an-typeSearch','an-kind','an-label']);
  assert.doesNotMatch(h.html,/<select|<details|高级设置|位置 X|贴图|节点 ID/);
  h.controls.get('an-label').value='武器分组';await h.controls.get('an-ok').click();
  const n=h.project.bones.at(-1);assert.equal(n.kind,'node');assert.equal(n.name,'武器分组');assert.equal(n.parent,'weapon');
  assert.equal(Object.hasOwn(n,'x'),false);assert.equal(Object.hasOwn(n,'y'),false);assert.equal(h.state.selected,n.id);assert.equal(h.state.stage,'rig');
  assert.equal(h.closed,1);assert.equal(h.messages.length,0);
});

test('ordinary desk focus preserves the active workspace while explicit animation entry remains possible',t=>{
  const p=scene();addNode(p,'anchor','root','武器挂点','weapon',210,140);
  const h=creator(t,p,{stage:'assets'});h.desk.nodeDialog();
  h.desk.focus('weapon');assert.equal(h.state.stage,'assets');assert.equal(h.state.selected,'weapon');
  h.state.stage='preview';h.desk.focus('root');assert.equal(h.state.stage,'preview');
  h.desk.focus('weapon','animate');assert.equal(h.state.stage,'animate');
});

test('Node2D starts at a spatial parent position and defaults its name from the type',async t=>{
  const p=scene();addNode(p,'group','root','前景','foreground',120,75);
  const h=creator(t,p,{selected:'foreground'});h.desk.nodeDialog();
  await h.controls.get('an-type-group').click();
  assert.match(h.controls.get('an-typeClass').title,/Node/);
  await h.controls.get('an-ok').click();
  const node=h.project.bones.at(-1);assert.equal(node.kind,'group');assert.equal(node.name,'Node2D');assert.equal(node.parent,'foreground');assert.equal(node.x,120);assert.equal(node.y,75);
});

test('without a selection, creation through the name field uses the actual scene root',async t=>{
  const p=scene();addNode(p,'anchor','root','Marker','marker',250,300);p.bones.reverse();
  const h=creator(t,p,{selected:null});h.desk.nodeDialog('group');
  const name=h.controls.get('an-label');name.value='灯';
  name.onkeydown({key:'Enter',isComposing:true,preventDefault(){}});
  assert.equal(h.commits.length,0);
  name.onkeydown({key:'Enter',preventDefault(){}});
  const node=h.project.bones.at(-1);
  assert.deepEqual([node.name,node.parent,node.x,node.y],['灯','root',0,0]);
});

test('new-preset and save-branch commands delegate to the project host without exporting or mutating',async t=>{
  const created=[],saved=[],menus=[],p=scene(),before=structuredClone(p);
  const h=creator(t,p,{hooks:{onNewPreset:value=>created.push(value),onSaveBranch:id=>saved.push(id),contextMenu:menu=>menus.push(menu)}});
  h.desk.hub();assert.deepEqual(created,[{type:'generic',rootKind:'node'}]);assert.equal(h.title,'');
  h.desk.nodeDialog();h.desk.context('root',{x:10,y:10});
  const save=menus[0].items.find(item=>item.label==='保存为场景…');assert.ok(save);await save.action();
  assert.deepEqual(saved,['root']);assert.deepEqual(h.project,before);assert.deepEqual(h.commits,[]);
});

test('choosing particle or trail creates the requested node and a visible effect span in the current clip',async t=>{
  for(const kind of ['emitter','trail'])await t.test(kind,async t=>{
    const p=scene(),h=creator(t,p,{stage:'scene',time:.4});h.desk.nodeDialog();
    await h.controls.get('an-type-'+kind).click();assert.equal(h.controls.get('an-kind').value,kind);
    await h.controls.get('an-ok').click();const n=h.project.bones.at(-1);
    assert.equal(n.kind,kind);assert.ok(n[kind]);assert.equal(n.parent,'root');
    assert.deepEqual(h.project.animations[0].effects[n.id],[{start:.4,end:6}]);
    assert.equal(h.state.stage,'scene');assert.equal(h.messages.length,0);
  });
});

test('Sprite2D can be created before choosing an image, with an editable attachment and loaded texture transaction',async t=>{
  const h=creator(t,scene(),{stage:'scene'});h.desk.nodeDialog('sprite');
  h.controls.get('an-label').value='待指定贴图';
  await h.controls.get('an-ok').click();
  const n=h.project.bones.at(-1),layer=h.project.layers.at(-1),texture=h.project.textures[layer.texture];
  assert.equal(n.kind,'sprite');assert.equal(n.id,'sprite');assert.equal(n.name,'待指定贴图');assert.equal(layer.bone,n.id);
  assert.equal(layer.width,64);assert.equal(layer.height,64);assert.equal(layer.rect.width,1);assert.equal(texture.src,EMPTY);
  assert.equal(texture.placeholder,true);
  assert.equal(h.state.selectedLayer,layer.id);assert.equal(h.state.stage,'scene');assert.equal(h.closed,1);
  assert.deepEqual(h.messages,[]);assert.deepEqual(validateProject(h.project),[]);
});

test('image imports create one node per file at the selected parent without changing tool context',async t=>{
  const p=scene();addNode(p,'group','root','前景','foreground',600,200);
  const h=creator(t,p,{stage:'rig',selected:'foreground'});h.desk.nodeDialog();
  await h.desk.addImages([{name:'weapon.png'},{name:'spark.webp'}],'foreground',600,200,h.controls.get('treeList'));
  assert.deepEqual(h.project.bones.slice(-2).map(n=>[n.name,n.kind,n.parent,n.x,n.y]),[['weapon','sprite','foreground',600,200],['spark','sprite','foreground',600,200]]);
  assert.equal(h.state.stage,'rig');assert.equal(h.messages.length,0);
});

test('obsolete formats are refused without a partial editor or a migration entry point',t=>{
  const p={...scene(),version:1,renderMode:'mesh'},before=structuredClone(p),h=creator(t,p);
  for(const {kind} of nodeTypeCatalog){
    h.desk.nodeDialog(kind);assert.equal(nodeCreationSupport(p,kind,'root').allowed,false);
  }
  assert.equal(h.title,'');assert.equal(h.controls.size,0);assert.equal(h.commits.length,0);assert.equal(h.sceneRequests,0);
  assert.ok(h.messages.every(item=>item.error&&/当前格式预设/.test(item.message)));assert.deepEqual(h.project,before);
});

test('a mixed preset keeps its declared root purpose while bones, particles and images are freely combined',async t=>{
  const p=newAsset('generic','Mixed preset',500,400,EMPTY),h=creator(t,p);
  for(const kind of ['bone','emitter','sprite','trail']){
    h.desk.nodeDialog(kind);assert.equal(h.controls.get('an-ok').disabled,false);await h.controls.get('an-ok').click();
    assert.equal(typeOf(h.project),'generic');
  }
  assert.doesNotMatch(h.html,/兼容|迁移|旧版|an-newScene/);
  assert.deepEqual(h.project.bones.map(n=>n.kind),['node','bone','emitter','sprite','trail']);
  assert.deepEqual(validateProject(h.project),[]);
});

test('preset root settings change the export purpose without changing the content or active tool',async t=>{
  const p=scene(),h=creator(t,p,{stage:'assets'}),layers=structuredClone(p.layers),animations=structuredClone(p.animations);
  h.desk.details();assert.equal(h.title,'节点设置');assert.equal(h.controls.get('an-purpose').value,'scene');
  h.controls.get('an-purpose').value='effect';await h.controls.get('an-ok').click();
  assert.equal(typeOf(h.project),'effect');assert.equal(h.project.bones[0].kind,'node');assert.equal(h.project.bones[0].name,'Node');
  assert.deepEqual(h.project.layers,layers);assert.deepEqual(h.project.animations,animations);assert.equal(h.state.stage,'assets');
});

test('creator does not silently change a read-only selected parent and blocks locked ancestors',async t=>{
  const p=scene();addNode(p,'group','root','实例','instance',400,300);
  const child=addNode(p,'anchor','instance','源场景挂点','inherited',400,300);child.instanceOwner='instance';
  const h=creator(t,p,{selected:'inherited'});h.desk.nodeDialog();
  assert.equal(h.controls.get('an-ok').disabled,true);
  assert.match(h.controls.get('an-unavailableText').textContent,/只读内容/);
  await h.controls.get('an-ok').click();assert.equal(h.commits.length,0);
  h.state.selected='instance';h.desk.nodeDialog();assert.equal(h.controls.get('an-ok').disabled,false);
  p.bones[0].locked=true;
  h.desk.nodeDialog('group');assert.equal(h.controls.get('an-ok').disabled,true);
  assert.match(h.controls.get('an-unavailableText').textContent,/上级已锁定/);
});

test('search and keyboard navigation choose node types without creating until Enter',async t=>{
  const h=creator(t,scene());h.desk.nodeDialog();
  const noMatch=h.controls.get('an-typeSearch');noMatch.value='不存在';noMatch.oninput();
  assert.equal(h.controls.get('an-ok').disabled,true);
  const search=h.controls.get('an-typeSearch');search.value='Bone2D';search.oninput();
  assert.equal(h.controls.get('an-kind').value,'bone');assert.equal(h.controls.get('an-typeList').children.length,1);
  assert.equal(h.project.bones.length,1);
  search.onkeydown({key:'ArrowDown',preventDefault(){}});assert.equal(h.controls.focused,'an-type-bone');
  search.value='';search.oninput();h.controls.get('an-type-bone').onkeydown({key:'ArrowDown',preventDefault(){}});
  assert.equal(h.controls.get('an-kind').value,'anchor');assert.equal(h.controls.focused,'an-type-anchor');
  assert.equal(h.project.bones.length,1);
  await h.controls.get('an-ok').click();assert.equal(h.project.bones.at(-1).kind,'anchor');
});

test('empty image creation validates type, parent and values before adding any resource',()=>{
  for(const invalid of [p=>addEmptyImageNode(p,'missing','','',10,10,EMPTY),p=>addEmptyImageNode(p,'root','','',NaN,10,EMPTY),p=>addEmptyImageNode(p,'root','','',10,10,'')]){
    const p=scene(),before=structuredClone(p);assert.throws(()=>invalid(p));assert.deepEqual(p,before);
  }
  const obsolete={...scene(),version:1,renderMode:'mesh'},before=structuredClone(obsolete);
  assert.throws(()=>addEmptyImageNode(obsolete,'root','','',10,10,EMPTY),/当前文档不是有效的预设/);assert.deepEqual(obsolete,before);
});

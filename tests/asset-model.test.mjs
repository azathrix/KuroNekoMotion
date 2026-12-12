import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {assetNames,nodeNames,nodeIcons,typeOf,presetRoot,nodeOf,fresh,subtree,orderedNodes,
  newAsset,addNode,addImageNode,changeParent,deleteBranch,deleteBranches,duplicateBranch,duplicateBranches,insertEffect} from '../dist/asset-model.js';
import {validateProject,samplePose,getBoneWorld,getLayerVertices,nodeOpacity,getLayerTextureId,renderCharacter} from '../dist/engine.js';
import {sealEffect,emberEffect,transparent} from '../dist/sigil.js';

const EMPTY='transparent.png';
const near=(a,b,tol=1e-7)=>assert.ok(Math.abs(a-b)<tol, `${a} != ${b}`);
const valid=p=>assert.deepEqual(validateProject(p),[]);
const snapshot=p=>structuredClone(p);
function unchanged(p,run,pattern) {
  const before=snapshot(p);
  assert.throws(run,pattern);
  assert.deepEqual(p,before,'rejected operation changed the document');
}
const scene=()=>newAsset('scene','Test scene',800,600,EMPTY,{rootKind:'group'});
function branch() {
  const p=scene();
  addNode(p,'group','root','Left','left',170,240);
  addNode(p,'group','left','Nested','nested',170,240);
  addNode(p,'anchor','nested','Socket','socket',190,250);
  const art=addImageNode(p,'nested',{src:'art.png',width:80,height:40,name:'Artwork'},170,240);
  addNode(p,'group','root','Right','right',630,240);
  p.animations.push({id:'other',duration:2,loop:false,tracks:{},events:[]});
  for (const a of p.animations) {
    a.tracks.nested=[{time:0,rotation:12,sx:1.4,sy:.6,opacity:.8},{time:1,rotation:30,x:5,y:9}];
    a.tracks[art.id]=[{time:0,x:4,y:3,rotation:2}];
    a.tracks.right=[{time:0,x:9}];
  }
  const layer=p.layers.at(-1);
  layer.skin={cols:2,rows:2,weights:Array.from({length:9},()=>[{bone:'nested',weight:.4},{bone:art.id,weight:.6}])};
  p.selectedBone=art.id;p.selectedLayer=layer.id;
  valid(p);
  return {p,art,layer};
}
function effect() {
  const p=newAsset('effect','Source effect',200,160,EMPTY,{rootKind:'group'});
  addNode(p,'group','root','Effect rig','rig',100,80);
  const art=addImageNode(p,'rig',{src:'effect.png',width:40,height:40,name:'Spark'},110,90);
  addNode(p,'anchor',art.id,'Spark tip','tip',110,70);
  p.layers.at(-1).skin={cols:2,rows:2,weights:Array.from({length:9},()=>[{bone:'rig',weight:.25},{bone:art.id,weight:.75}])};
  const second=addImageNode(p,'root',{src:'effect.png',width:40,height:40,name:'Halo'},100,80);
  delete p.textures[p.layers.at(-1).texture];
  p.layers.at(-1).texture=p.layers[0].texture;
  p.animations=[
    {id:'burst',duration:1,loop:false,tracks:{
      root:[{time:0,x:0},{time:1,x:10}],
      rig:[{time:0,rotation:0,opacity:.6},{time:1,rotation:30,opacity:1}],
      [art.id]:[{time:0,x:0,y:0,sx:1,sy:1,opacity:1,easing:'linear'},
        {time:1,x:8,y:-10,sx:2,sy:.5,opacity:.4}],
      [second.id]:[{time:0,opacity:.2},{time:1,opacity:.8}]
    },events:[{time:.4,name:'light_peak'}]},
    {id:'orbit',duration:1,loop:true,tracks:{
      rig:[{time:0,rotation:0,easing:'linear'},{time:1,rotation:120}],
      [art.id]:[{time:0,x:0,sx:1,easing:'linear'},{time:1,x:10,sx:2}]
    },events:[]}
  ];
  valid(p);return p;
}
function destination({loop=false,duration=4}={}) {
  const p=scene();
  addNode(p,'anchor','root','Mount','mount',300,200);
  p.animations[0]={id:'idle',name:'Target',duration,loop,tracks:{root:[{time:0,x:7}]},events:[{time:.2,name:'existing'}]};
  p.animations.push({id:'other',name:'Other',duration:2,loop:true,tracks:{root:[{time:0,y:9}]},events:[]});
  return p;
}
const options=extra=>({parent:'mount',clipId:'idle',sourceClip:'burst',at:.5,x:300,y:200,scale:.75,...extra});
function copiedNodes(p,fx,wrapper) {
  const ids=subtree(p,wrapper);
  return new Map(fx.bones.map(n=>[n.id,p.bones.find(b=>b.id!==wrapper&&ids.has(b.id)&&b.name===n.name).id]));
}

test('node vocabulary is complete and preset purpose comes only from its root declaration',()=>{
  assert.deepEqual(Object.keys(assetNames),['character','scene','effect','generic']);
  assert.deepEqual(Object.keys(nodeNames),['node','group','bone','sprite','anchor','emitter','trail']);
  assert.deepEqual(Object.keys(nodeIcons),Object.keys(nodeNames));
  assert.equal(typeOf({}),'generic');
  assert.equal(typeOf({assetType:'scene'}),'generic');
  const p=scene();assert.equal(nodeOf(p,'root'),p.bones[0]);assert.equal(nodeOf(p,'missing'),undefined);
});

test('fresh IDs sanitize input, protect object keys and avoid every occupied suffix',()=>{
  assert.equal(fresh([{id:'spark'},{id:'spark_2'},{id:'spark_4'}],'spark'),'spark_3');
  assert.equal(fresh(['spark','spark_2'],'spark'),'spark_3');
  assert.equal(fresh([],'  particles / fire  '),'particles___fire');
  assert.equal(fresh([],''),'item');
  for (const raw of ['123','__proto__','constructor','toString','粒子']) {
    const id=fresh([],raw);
    assert.match(id,/^[A-Za-z][A-Za-z0-9_]*$/);
    assert.equal(id in Object.prototype,false);
  }
  assert.equal(fresh([],'a'.repeat(120)).length,60);
});

test('empty presets have only a declared editable root, with no synthetic image or texture resources',()=>{
  const seen=new Set();
  for (const type of Object.keys(assetNames)) {
    const p=newAsset(type,'  ',1,8192,EMPTY);
    valid(p);assert.equal(presetRoot(p).preset.type,type);assert.equal(Object.hasOwn(p,'assetType'),false);assert.equal(p.name,'未命名'+assetNames[type]+'预设');
    assert.equal(p.version,2);assert.equal(p.renderMode,'layers');
    assert.equal(p.bones.length,1);assert.equal(p.bones[0].kind,'node');assert.equal(p.bones[0].parent,null);
    assert.equal(Object.hasOwn(p.bones[0],'x'),false);assert.equal(Object.hasOwn(p.bones[0],'y'),false);
    assert.deepEqual(p.layers,[]);assert.deepEqual(p.textures,{});assert.equal(p.appearances.normal.texture,null);
    assert.deepEqual(p.animations[0].tracks,{});assert.deepEqual(p.animations[0].events,[]);
    assert.equal(p.animations[0].duration,type==='scene'?6:2);
    assert.ok(!seen.has(p.id));seen.add(p.id);
  }
  assert.equal(newAsset('scene','  A scene  ',100,200,EMPTY).name,'A scene');
});

test('newAsset rejects invalid types and noninteger, nonfinite, empty or oversized dimensions',()=>{
  for (const type of ['other','__proto__','constructor',null]) assert.throws(()=>newAsset(type,'Test',10,10,EMPTY));
  for (const value of [0,-1,1.5,8193,NaN,Infinity,'40',null]) {
    assert.throws(()=>newAsset('scene','Test',value,20,EMPTY));
    assert.throws(()=>newAsset('scene','Test',20,value,EMPTY));
  }
});

test('addNode supplies editable typed nodes with unique IDs, names, pivot and tip positions',()=>{
  const p=scene();
  for (const kind of Object.keys(nodeNames)) {
    const n=addNode(p,kind,'root','  ','',21,35);
    assert.equal(n.kind,kind);assert.equal(n.parent,'root');assert.equal(n.name,({node:'Node',group:'Node2D',bone:'Bone2D',sprite:'Sprite2D',anchor:'Marker2D',emitter:'Particles2D',trail:'Trail2D'})[kind]);
    if(kind==='node')assert.equal(Object.hasOwn(n,'x'),false);
    else{assert.equal(n.x,21);assert.equal(n.y,35);assert.equal(n.tipX,21);near(n.tipY,77);}
    assert.equal(n.locked,false);assert.equal(n.visible,true);
  }
  const a=addNode(p,'group','root','  Named group  ','my_group',-10,70);
  assert.equal(a.name,'Named group');assert.equal(a.id,'my_group');
  assert.equal(addNode(p,'group','root','Second','',0,0).id,'group_2');
  valid(p);
});

test('addNode rejects malformed parents, kinds, IDs and coordinates without partial changes',()=>{
  const p=scene();
  for (const [kind,parent,name,id,x,y] of [
    ['camera','root','x','',1,2],['group','missing','x','',1,2],
    ['group','root','x','root',1,2],['group','root','x','1bad',1,2],
    ['group','root','x','a b',1,2],['group','root','x','constructor',1,2],
    ['group','root','x',' bad',1,2],['group','root','x','',NaN,2],
    ['group','root','x','',1,Infinity]
  ]) unchanged(p,()=>addNode(p,kind,parent,name,id,x,y));
});

test('image nodes center and fit imported pixels, preserve explicit scale and isolate appearance',()=>{
  const p=scene(),image={name:'Wide image',src:'wide.png',width:1600,height:400};
  const first=addImageNode(p,'root',image,400,300),l=p.layers.at(-1);
  assert.equal(first.kind,'sprite');assert.equal(l.bone,first.id);
  assert.equal(l.width,800);assert.equal(l.height,200);assert.equal(l.x,0);assert.equal(l.y,200);
  assert.equal(l.z,1);assert.equal(l.appearanceLinked,false);
  assert.deepEqual(l.rect,{x:0,y:0,width:1600,height:400});
  assert.deepEqual(p.textures[l.texture],image);
  const second=addImageNode(p,first.id,image,20,30,.25),b=p.layers.at(-1);
  assert.notEqual(second.id,first.id);assert.notEqual(b.texture,l.texture);assert.equal(b.z,2);
  assert.equal(b.width,400);assert.equal(b.height,100);assert.equal(b.x,-180);assert.equal(b.y,-20);
  valid(p);
});

test('image import rejects invalid pixel dimensions and scale before creating any node',()=>{
  const p=scene(),base={name:'Image',src:'image.png',width:40,height:30};
  for (const patch of [{width:0},{width:NaN},{height:-1},{height:Infinity},{src:''}]) {
    unchanged(p,()=>addImageNode(p,'root',{...base,...patch},20,30));
  }
  for (const scale of [0,-1,NaN,Infinity,'1']) unchanged(p,()=>addImageNode(p,'root',base,20,30,scale));
});

test('subtree and orderedNodes respect parents independently of storage order and support ancestor search',()=>{
  const {p,art}=branch();
  p.bones=[nodeOf(p,'socket'),nodeOf(p,'right'),nodeOf(p,'nested'),nodeOf(p,'root'),art,nodeOf(p,'left')];
  assert.deepEqual([...subtree(p,'left')].sort(),['left','nested','socket',art.id].sort());
  assert.deepEqual([...subtree(p,'right')],['right']);
  const rows=orderedNodes(p);
  assert.deepEqual(rows.map(r=>r.node.id),['root','right','left','nested','socket',art.id]);
  assert.deepEqual(rows.map(r=>r.depth),[0,1,1,2,3,3]);
  assert.equal(rows[0].folder,true);assert.equal(rows[1].folder,false);
  const closed=orderedNodes(p,'',new Set(['left']));
  assert.deepEqual(closed.map(r=>r.node.id),['root','right','left']);assert.equal(closed.at(-1).closed,true);
  const found=orderedNodes(p,'  SOCKet  ',new Set(['root','left','nested']));
  assert.deepEqual(found.map(r=>r.node.id),['root','left','nested','socket']);
  assert.deepEqual(found.filter(r=>!r.contextOnly).map(r=>r.node.id),['socket']);
  assert.deepEqual(orderedNodes(p,'left',new Set(),node=>node.id==='socket'),[],'a text match on the parent cannot satisfy a type filter on its child');
  assert.deepEqual(orderedNodes(p,'',new Set(['left']),node=>node.id==='socket').map(r=>r.node.id),['root','left','nested','socket']);
  assert.ok(found.every(r=>r.closed===false));assert.deepEqual(orderedNodes(p,'no match'),[]);
});

test('reparent changes only the link, preserving bind geometry, keys and layers',()=>{
  const {p}=branch(),before=snapshot(p);
  changeParent(p,'nested','right');
  before.bones.find(n=>n.id==='nested').parent='right';
  assert.deepEqual(p,before);valid(p);
  assert.ok(subtree(p,'right').has('socket'));assert.deepEqual([...subtree(p,'left')],['left']);
});

test('reparent rejects roots, locked nodes, missing destinations and cycles without mutation',()=>{
  const {p}=branch();
  for (const [id,parent] of [['root','left'],['absent','left'],['left','absent'],['left','left'],['left','socket']]) {
    unchanged(p,()=>changeParent(p,id,parent));
  }
  nodeOf(p,'nested').locked=true;unchanged(p,()=>changeParent(p,'nested','right'));
});

test('branch duplication preserves hierarchy, copies every clip and skin, remaps weights and orders new art above originals',()=>{
  const {p,layer,art}=branch(),before=snapshot(p);
  layer.skin.weights[0]=[{bone:'root',weight:.3},{bone:art.id,weight:.7}];
  const root=duplicateBranch(p,'left'),ids=subtree(p,root);
  assert.equal(root,'left_copy');assert.equal(nodeOf(p,root).parent,'root');
  assert.equal(nodeOf(p,'nested_copy').parent,root);assert.equal(nodeOf(p,'socket_copy').parent,'nested_copy');
  assert.equal(nodeOf(p,art.id+'_copy').parent,'nested_copy');
  assert.equal(nodeOf(p,root).name,'Left 副本');
  assert.equal(ids.size,4);assert.equal(p.bones.length,before.bones.length+4);
  const clone=p.layers.find(l=>l.bone===art.id+'_copy');
  assert.equal(clone.texture,layer.texture);assert.equal(clone.z,layer.z+1);
  assert.deepEqual(clone.skin.weights[0],[{bone:'root',weight:.3},{bone:art.id+'_copy',weight:.7}]);
  assert.deepEqual(clone.skin.weights[1],[{bone:'nested_copy',weight:.4},{bone:art.id+'_copy',weight:.6}]);
  for (const a of p.animations) {
    assert.deepEqual(a.tracks.nested_copy,a.tracks.nested);assert.notEqual(a.tracks.nested_copy,a.tracks.nested);
    a.tracks.nested_copy[0].rotation=123;assert.equal(a.tracks.nested[0].rotation,12);
  }
  clone.rect.width=30;assert.equal(layer.rect.width,80);
  clone.skin.weights[0][0].weight=.5;assert.equal(layer.skin.weights[0][0].weight,.3);
  clone.skin.weights[0][0].weight=.3;
  assert.equal(duplicateBranch(p,'left'),'left_copy_2');
  valid(p);
});

test('duplication guards protect roots, unknown branches and locked descendants',()=>{
  const {p}=branch();
  unchanged(p,()=>duplicateBranch(p,'root'));unchanged(p,()=>duplicateBranch(p,'missing'));
  nodeOf(p,'socket').locked=true;unchanged(p,()=>duplicateBranch(p,'left'));
});

test('typed node subtrees can be duplicated and deleted while preserving kinds, editable skins and baked keys',()=>{
  const {p,art}=branch(),originalIds=subtree(p,'left');
  const originalTracks=p.animations.map(a=>snapshot(a.tracks));
  valid(p);
  const copied=duplicateBranch(p,'left');
  assert.equal(copied,'left_copy');
  for (const id of originalIds) {
    const n=nodeOf(p,id+'_copy');
    assert.ok(n);assert.equal(n.kind,nodeOf(p,id).kind);
    assert.equal(n.parent,id==='left'?'root':nodeOf(p,id).parent+'_copy');
    p.animations.forEach((a,i)=>{
      if (originalTracks[i][id]) {
        assert.deepEqual(a.tracks[id+'_copy'],originalTracks[i][id]);
        assert.notEqual(a.tracks[id+'_copy'],a.tracks[id]);
      }
    });
  }
  const copiedArt=p.layers.find(l=>l.bone===art.id+'_copy');
  assert.ok(copiedArt.skin.weights.every(row=>row.every(w=>w.bone==='nested_copy'||w.bone===art.id+'_copy')));
  assert.equal(deleteBranch(p,'left'),'root');
  assert.ok([...originalIds].every(id=>!nodeOf(p,id)));
  assert.ok([...originalIds].every(id=>nodeOf(p,id+'_copy')));
  for (const a of p.animations) assert.ok([...originalIds].every(id=>!Object.hasOwn(a.tracks,id)));
  valid(p);
});

test('copying constrained bones keeps original IK and contacts intact and gives the copy independent baked animation',()=>{
  const {p,art}=branch(),originalIds=subtree(p,'left');
  for (const id of originalIds) nodeOf(p,id).kind='bone';
  p.rig={chains:{leg:{upper:'nested',lower:art.id,end:'socket'}}};
  p.animations[0].contactConstraints=[{bone:'socket',start:0,end:1,target:{x:190,y:250},rotation:0,bendSign:1}];
  const rig=snapshot(p.rig),contacts=snapshot(p.animations[0].contactConstraints);
  const originalWorld=[0,.3,.9].map(time=>Object.fromEntries([...originalIds].map(id=>[id,getBoneWorld(p,samplePose(p,'idle',time),id)])));
  const copied=duplicateBranch(p,'left');
  assert.deepEqual(p.rig,rig);assert.deepEqual(p.animations[0].contactConstraints,contacts);
  [0,.3,.9].forEach((time,i)=>{
    for (const id of originalIds) assert.deepEqual(getBoneWorld(p,samplePose(p,'idle',time),id),originalWorld[i][id]);
  });
  p.animations[0].tracks.nested_copy[0].rotation=80;
  assert.equal(p.animations[0].tracks.nested[0].rotation,12);
  unchanged(p,()=>deleteBranch(p,'left'),/接地/);
  assert.equal(deleteBranch(p,copied),'root','copied bones incorrectly inherited the original constraints');
  assert.deepEqual(p.rig,rig);assert.deepEqual(p.animations[0].contactConstraints,contacts);
  valid(p);
});

test('duplicate and delete operate on valid imported clips with omitted track maps',()=>{
  const {p}=branch();
  delete p.animations[1].tracks;
  valid(p);
  const duplicate=duplicateBranch(p,'left');
  assert.equal(duplicate,'left_copy');valid(p);
  assert.equal(deleteBranch(p,duplicate),'root');valid(p);
  assert.ok(nodeOf(p,'left'));assert.equal(nodeOf(p,'left_copy'),undefined);
  assert.equal(p.animations[1].tracks,undefined,'a still clip acquired authored animation');
});

test('delete removes the whole subtree and its tracks, retaining outside edits and selecting the parent',()=>{
  const {p,layer}=branch(),texture=layer.texture;
  const parent=deleteBranch(p,'left');
  assert.equal(parent,'root');assert.equal(p.selectedBone,'root');assert.equal(p.selectedLayer,null);
  assert.deepEqual(p.bones.map(n=>n.id),['root','right']);assert.deepEqual(p.layers,[]);
  for (const a of p.animations) assert.deepEqual(a.tracks,{right:[{time:0,x:9}]});
  assert.ok(p.textures[texture],'shared image resources must remain available');valid(p);
});

test('delete refuses roots and locked content, but may remove the final image attachment',()=>{
  const {p,layer}=branch();
  unchanged(p,()=>deleteBranch(p,'root'));unchanged(p,()=>deleteBranch(p,'missing'));
  nodeOf(p,'socket').locked=true;unchanged(p,()=>deleteBranch(p,'left'));
  nodeOf(p,'socket').locked=false;layer.locked=true;unchanged(p,()=>deleteBranch(p,'left'));
  layer.locked=false;deleteBranch(p,'left');assert.deepEqual(p.layers,[]);valid(p);
});

test('delete refuses branches used by contact constraints, rig chains or outside skin weights',()=>{
  const {p}=branch();
  p.animations[0].contactConstraints=[{bone:'socket',start:0,end:1}];
  unchanged(p,()=>deleteBranch(p,'left'),/接地/);delete p.animations[0].contactConstraints;
  p.rig={chains:{chain:{upper:'right',lower:'nested',end:'socket'}}};
  unchanged(p,()=>deleteBranch(p,'left'),/接地/);delete p.rig;
  addImageNode(p,'right',{src:'outside.png',width:20,height:20,name:'Outside'},0,0);
  p.layers.at(-1).skin={cols:2,rows:2,weights:Array.from({length:9},()=>[{bone:'socket',weight:1}])};
  unchanged(p,()=>deleteBranch(p,'left'),/蒙皮/);
});

test('effect insertion makes a detached editable copy, preserves geometry and remaps every hierarchy and skin reference',()=>{
  const p=destination(),fx=effect(),original=snapshot(fx),targetBefore=snapshot(p);
  const wrapper=insertEffect(p,fx,options()),ids=copiedNodes(p,fx,wrapper);
  assert.equal(nodeOf(p,wrapper).parent,'mount');assert.equal(nodeOf(p,wrapper).kind,'group');
  assert.equal(nodeOf(p,wrapper).x,100);assert.equal(nodeOf(p,wrapper).y,80);
  assert.equal(p.bones.length,targetBefore.bones.length+fx.bones.length+1);
  assert.equal(p.layers.length,targetBefore.layers.length+fx.layers.filter(l=>!l.carrier).length);
  for (const original of fx.bones) {
    const n=nodeOf(p,ids.get(original.id));
    assert.equal(n.parent,ids.get(original.parent)||wrapper);
    assert.equal(n.kind,original.kind);assert.equal(n.x,original.x);assert.equal(n.y,original.y);
    assert.equal(n.tipX,original.tipX);assert.equal(n.tipY,original.tipY);
  }
  const importedIds=new Set(ids.values()),copied=p.layers.filter(l=>importedIds.has(l.bone));
  assert.equal(copied.length,2);assert.ok(copied.every(l=>l.z>0&&l.appearanceLinked===false));
  assert.equal(copied[0].texture,copied[1].texture,'a shared source texture should be embedded only once');
  assert.deepEqual(copied[0].skin.weights[0],[{bone:ids.get('rig'),weight:.25},{bone:ids.get(fx.layers[0].bone),weight:.75}]);
  assert.deepEqual(p.animations[0].events,targetBefore.animations[0].events,'source visual events must not become game triggers');
  assert.deepEqual(p.animations[1].tracks.root,targetBefore.animations[1].tracks.root);
  valid(p);assert.deepEqual(fx,original);
  copied[0].skin.weights[0][0].weight=.5;copied[0].rect.width=30;
  p.textures[copied[0].texture].src='edited.png';
  p.animations[0].tracks[ids.get('rig')][1].rotation=77;
  assert.deepEqual(fx,original,'editing an embedded effect changed its source');
});

test('embedded effects appear only in the requested clip and time window while local motion and placement remain exact',()=>{
  const p=destination(),fx=effect(),wrapper=insertEffect(p,fx,options()),ids=copiedNodes(p,fx,wrapper);
  for (const t of [0,.2,.499,1.5,2,4]) near(nodeOpacity(p,samplePose(p,'idle',t),wrapper),0);
  for (const t of [.5,.6,1,1.49]) near(nodeOpacity(p,samplePose(p,'idle',t),wrapper),1);
  for (const t of [0,.5,1.9]) near(nodeOpacity(p,samplePose(p,'other',t),ids.get('tip')),0);
  for (const t of [.1,.3,.7]) {
    const local=samplePose(fx,'burst',t),embedded=samplePose(p,'idle',t+.5);
    for (const [from,to] of ids) for (const [channel,value] of Object.entries(local[from])) near(embedded[to][channel],value);
    const source=getBoneWorld(fx,local,'tip'),placed=getBoneWorld(p,embedded,ids.get('tip'));
    near(placed.x,300+(source.x-100)*.75+7);
    near(placed.y,200+(source.y-80)*.75);
  }
  const a=p.animations.find(a=>a.id==='other');
  assert.deepEqual(Object.keys(a.tracks).sort(),['root',wrapper].sort());
});

test('inserted presets retain all appearance choices and switch independently from their parent and siblings',()=>{
  const p=destination(),fx=effect();
  const make=(src)=>({src,width:40,height:40});
  fx.textures.blue=make('blue.png');fx.textures.red=make('red.png');fx.textures.unused=make('unused.png');
  fx.appearances.normal.texture=fx.layers[0].texture;
  fx.appearances.blue={name:'Blue',texture:'blue'};fx.appearance='blue';
  fx.layers[0].appearanceLinked=true;fx.layers[0].textureOverrides={blue:'red'};
  fx.layers[1].appearanceLinked=true;
  fx.layers[1].appearanceRoot=presetRoot(fx).id;
  valid(fx);const original=snapshot(fx);
  const wrapper=insertEffect(p,fx,options()),ids=copiedNodes(p,fx,wrapper),root=nodeOf(p,wrapper);
  const sibling=insertEffect(p,fx,options({at:2})),siblingIds=copiedNodes(p,fx,sibling);
  assert.equal(root.preset.type,'effect');assert.equal(root.preset.appearance,'blue');
  assert.deepEqual(Object.keys(root.preset.appearances),['normal','blue']);
  assert.equal(nodeOf(p,ids.get(presetRoot(fx).id)).preset,undefined,'the source root should not acquire a second skin domain');
  assert.equal(Object.keys(p.textures).length,Object.keys(fx.textures).length*2,'unselected and unused textures must remain editable');
  for (const source of fx.layers.filter(l=>!l.carrier)) {
    const inserted=p.layers.find(l=>l.bone===ids.get(source.bone));
    const expected=fx.textures[getLayerTextureId(fx,source)].src;
    assert.equal(p.textures[inserted.texture].src,fx.textures[source.texture].src,'base pixels must not be replaced with the current variant');
    assert.equal(inserted.appearanceLinked,true);assert.equal(inserted.appearanceRoot,wrapper);
    for (const appearance of ['normal','missing']) assert.equal(p.textures[getLayerTextureId(p,inserted,appearance)].src,expected);
  }
  const image=p.layers.find(l=>l.bone===ids.get(fx.layers[0].bone)),other=p.layers.find(l=>l.bone===siblingIds.get(fx.layers[0].bone));
  assert.equal(p.textures[image.textureOverrides.blue].src,'red.png');
  root.preset.appearance='normal';
  assert.equal(p.textures[getLayerTextureId(p,image)].src,'effect.png');
  assert.equal(p.textures[getLayerTextureId(p,other)].src,'red.png');
  p.appearances.blue={name:'Parent blue',texture:root.preset.appearances.blue.texture};p.appearance='blue';
  assert.equal(p.textures[getLayerTextureId(p,image)].src,'effect.png');
  assert.equal(nodeOf(p,sibling).preset.appearance,'blue');
  valid(p);assert.deepEqual(fx,original);
});

test('embedding nested preset skins remaps every domain and catalog without changing source geometry',()=>{
  const p=destination(),fx=effect(),nested=addNode(fx,'group','rig','Nested jewel','nested_preset',110,80);
  const gem=addImageNode(fx,nested.id,{src:'gem_base.png',width:40,height:40,name:'Jewel'},110,80),gemLayer=fx.layers.at(-1);
  fx.textures.gem_blue={src:'gem_blue.png',width:40,height:40};
  fx.textures.gem_override={src:'gem_override.png',width:40,height:40};
  nested.preset={type:'generic',appearance:'blue',appearances:{normal:{name:'Plain',texture:gemLayer.texture},blue:{name:'Blue',texture:'gem_blue'}},label:'Jewel assembly'};
  gemLayer.appearanceRoot=nested.id;gemLayer.appearanceLinked=true;gemLayer.textureOverrides={blue:'gem_override'};
  fx.animations[0].tracks[nested.id]=[{time:0,rotation:4},{time:1,rotation:14}];
  const original=snapshot(fx);valid(fx);
  const wrapper=insertEffect(p,fx,options()),ids=copiedNodes(p,fx,wrapper),copiedRoot=nodeOf(p,ids.get(nested.id));
  const copiedLayer=p.layers.find(layer=>layer.bone===ids.get(gem.id));
  assert.equal(copiedLayer.appearanceRoot,copiedRoot.id);assert.equal(copiedRoot.preset.type,'generic');
  assert.equal(copiedRoot.preset.label,'Jewel assembly');assert.equal(copiedRoot.preset.appearance,'blue');
  assert.notEqual(copiedRoot.preset,nested.preset);assert.notEqual(copiedRoot.preset.appearances,nested.preset.appearances);
  assert.equal(p.textures[copiedRoot.preset.appearances.blue.texture].src,'gem_blue.png');
  assert.equal(p.textures[copiedLayer.textureOverrides.blue].src,'gem_override.png');
  assert.equal(p.textures[getLayerTextureId(p,copiedLayer)].src,'gem_override.png');
  copiedRoot.preset.appearance='normal';
  assert.equal(p.textures[getLayerTextureId(p,copiedLayer)].src,'gem_base.png');
  assert.equal(nested.preset.appearance,'blue');
  for(const time of [.1,.3,.7])for(const sourceLayer of fx.layers){
    const placedLayer=p.layers.find(layer=>layer.bone===ids.get(sourceLayer.bone));
    const sourcePoints=getLayerVertices(fx,samplePose(fx,'burst',time),sourceLayer);
    const placedPoints=getLayerVertices(p,samplePose(p,'idle',time+.5),placedLayer);
    sourcePoints.forEach((point,i)=>{near(placedPoints[i].x,300+(point.x-100)*.75+7);near(placedPoints[i].y,200+(point.y-80)*.75);});
  }
  valid(p);assert.deepEqual(fx,original);
});

test('single and batch duplication keep copied preset skin domains independent after their original is deleted',()=>{
  for(const batch of [false,true]){
    const p=destination(),fx=effect(),nested=addNode(fx,'group','rig','Nested','nested_preset',110,80);
    const art=addImageNode(fx,nested.id,{src:'inner.png',width:40,height:40,name:'Inner'},110,80),layer=fx.layers.at(-1);
    fx.textures.alternate={src:'alternate.png',width:40,height:40};
    nested.preset={type:'generic',appearance:'alternate',appearances:{normal:{name:'Normal',texture:layer.texture},alternate:{name:'Alternate',texture:'alternate'}}};
    layer.appearanceRoot=nested.id;layer.appearanceLinked=true;
    const wrapper=insertEffect(p,fx,options()),originalIds=subtree(p,wrapper),ids=copiedNodes(p,fx,wrapper);
    const copied=batch?duplicateBranches(p,[wrapper,ids.get(nested.id)])[0]:duplicateBranch(p,wrapper),copiedIds=subtree(p,copied);
    const image=p.layers.find(l=>copiedIds.has(l.bone)&&l.name==='Inner 副本'),owner=nodeOf(p,image.appearanceRoot);
    assert.ok(copiedIds.has(owner.id));assert.ok(!originalIds.has(owner.id));
    for(const imported of p.layers.filter(l=>copiedIds.has(l.bone)))assert.ok(copiedIds.has(imported.appearanceRoot));
    owner.preset.appearance='normal';
    assert.equal(p.textures[getLayerTextureId(p,image)].src,'inner.png');
    assert.equal(nodeOf(p,ids.get(nested.id)).preset.appearance,'alternate');
    assert.equal(p.textures[getLayerTextureId(p,p.layers.find(l=>l.bone===ids.get(art.id)))].src,'alternate.png');
    if(batch)deleteBranches(p,[wrapper]);else deleteBranch(p,wrapper);
    assert.ok([...originalIds].every(id=>!nodeOf(p,id)));
    assert.equal(p.textures[getLayerTextureId(p,image)].src,'inner.png');valid(p);
  }
});

test('copying only a child retains its outside appearance owner and deletion never leaves dangling skin sources',()=>{
  const p=destination(),fx=effect(),wrapper=insertEffect(p,fx,options()),ids=copiedNodes(p,fx,wrapper);
  const original=p.layers.find(layer=>layer.bone===ids.get(fx.layers[0].bone));
  const copied=duplicateBranch(p,original.bone),copyLayer=p.layers.find(layer=>layer.bone===copied);
  assert.equal(copyLayer.appearanceRoot,wrapper);valid(p);
  const outside=addImageNode(p,'root',{src:'outside.png',width:40,height:40,name:'Outside'},0,0),outsideLayer=p.layers.at(-1);
  outsideLayer.appearanceRoot=wrapper;
  unchanged(p,()=>deleteBranch(p,wrapper),/外观/);unchanged(p,()=>deleteBranches(p,[wrapper]),/外观/);
  delete outsideLayer.appearanceRoot;
  unchanged(p,()=>deleteBranch(p,'root'),/根节点/);unchanged(p,()=>deleteBranches(p,['root']),/根节点/);
  assert.equal(nodeOf(p,outside.id).parent,'root');valid(p);
});

test('a repeating source preserves authored rotation and pose throughout each cycle, including its truncated last cycle',()=>{
  for (const targetLoop of [false,true]) {
    const p=destination({loop:targetLoop,duration:3.2}),fx=effect();
    const wrapper=insertEffect(p,fx,options({sourceClip:'orbit',at:.4,repeat:true})),ids=copiedNodes(p,fx,wrapper);
    for (const elapsed of [.1,.3,.75,.999,1.05,1.45,1.85,2.05,2.5,2.799]) {
      const expected=samplePose(fx,'orbit',elapsed),actual=samplePose(p,'idle',elapsed+.4);
      for (const [from,to] of ids) {
        near(actual[to].x,expected[from].x,.002);
        near(actual[to].sx??1,expected[from].sx??1,.002);
        // Continuous rotation may accumulate full turns without changing its appearance.
        near(Math.sin(actual[to].rotation*Math.PI/180),Math.sin(expected[from].rotation*Math.PI/180),.002);
        near(Math.cos(actual[to].rotation*Math.PI/180),Math.cos(expected[from].rotation*Math.PI/180),.002);
      }
      near(nodeOpacity(p,actual,wrapper),1);
    }
    valid(p);
  }
});

test('a single inserted cycle preserves the final authored rotation of a looping source',()=>{
  const p=destination(),fx=effect();
  const wrapper=insertEffect(p,fx,options({sourceClip:'orbit',repeat:false})),ids=copiedNodes(p,fx,wrapper);
  for (const t of [.1,.5,.9,.999]) {
    const actual=samplePose(p,'idle',t+.5),expected=samplePose(fx,'orbit',t);
    near(actual[ids.get('rig')].rotation,expected.rig.rotation,.01);
  }
  near(nodeOpacity(p,samplePose(p,'idle',1.5),wrapper),0);
  valid(p);
});

test('nonrepeating source is clipped to destination duration and a later insertion receives wholly unique references',()=>{
  const p=destination({loop:true,duration:1}),fx=effect();
  const first=insertEffect(p,fx,options({at:.75})),ids=copiedNodes(p,fx,first);
  const second=insertEffect(p,fx,options({at:0,x:100,y:100}));
  assert.notEqual(first,second);
  const all=subtree(p,first),other=subtree(p,second);assert.ok([...all].every(id=>!other.has(id)));
  for (const a of p.animations) for (const keys of Object.values(a.tracks)) {
    assert.ok(keys.every(k=>k.time>=0&&k.time<=a.duration));
    assert.ok(keys.every((k,i)=>i===0||k.time>keys[i-1].time));
  }
  near(samplePose(p,'idle',.9)[ids.get('rig')].rotation,4.5);
  near(nodeOpacity(p,samplePose(p,'idle',0),first),0);
  valid(p);
});

test('clipping a smooth span preserves its source easing rather than speeding it up to the new endpoint',()=>{
  const p=destination({duration:.83}),fx=effect();
  fx.animations[0].tracks.rig=[
    {time:0,x:-20,y:0,rotation:-30,sx:.4,sy:2,opacity:1,easing:'smooth'},
    {time:1,x:100,y:70,rotation:110,sx:3,sy:.5,opacity:.2}
  ];
  const wrapper=insertEffect(p,fx,options({at:.2})),ids=copiedNodes(p,fx,wrapper);
  for (let i=0;i<=60;i++) {
    const time=.63*i/60,a=samplePose(fx,'burst',time).rig,b=samplePose(p,'idle',time+.2)[ids.get('rig')];
    near(a.x,b.x,.15);near(a.y,b.y,.15);near(a.rotation,b.rotation,.05);
    near(a.sx,b.sx,.001);near(a.sy,b.sy,.001);near(a.opacity,b.opacity,.001);
  }
  valid(p);
});

test('looping smooth interpolation across an unkeyed cycle boundary survives insertion and repeating',()=>{
  const p=destination({duration:2.7}),fx=effect();
  fx.animations[1].tracks.rig=[
    {time:.2,x:2,y:10,rotation:50,sx:1,sy:.8,opacity:.8,easing:'smooth'},
    {time:.8,x:20,y:-5,rotation:-20,sx:1.2,sy:1.1,opacity:.1,easing:'smooth'}
  ];
  const wrapper=insertEffect(p,fx,options({at:.1,sourceClip:'orbit',repeat:true})),ids=copiedNodes(p,fx,wrapper);
  for (let i=0;i<=129;i++) {
    const time=i*.02,a=samplePose(fx,'orbit',time).rig,b=samplePose(p,'idle',time+.1)[ids.get('rig')];
    near(a.x,b.x,.15);near(a.y,b.y,.15);near(a.rotation,b.rotation,.05);
    near(a.sx,b.sx,.001);near(a.sy,b.sy,.001);near(a.opacity,b.opacity,.001);
  }
  valid(p);
});

test('effect insertion accepts valid sparse clip records and default source selection without partial copies',()=>{
  const p=destination(),fx=effect();
  delete p.animations[1].tracks;
  delete fx.bones[1].name;
  fx.animations[0].tracks={};
  delete fx.appearance;delete fx.appearances;
  valid(fx);
  const wrapper=insertEffect(p,fx,options({sourceClip:'missing'}));
  assert.ok(nodeOf(p,wrapper));
  assert.deepEqual(Object.keys(p.animations[1].tracks),[wrapper]);
  near(nodeOpacity(p,samplePose(p,'other',.4),wrapper),0);
  valid(p);
});

test('effect insertion validates source, destination, time and scale before making changes',()=>{
  const p=destination(),fx=effect();
  for (const change of [{renderMode:'mesh'},{version:9}]) {
    unchanged(p,()=>insertEffect(p,{...fx,...change},options()));
  }
  unchanged(p,()=>insertEffect(p,null,options()));
  for (const override of [
    {clipId:'missing'},{parent:'missing'},{at:-1},{at:4},{at:NaN},{at:Infinity},{at:'1'},
    {scale:0},{scale:.0001},{scale:101},{scale:NaN},{scale:Infinity},
    {x:NaN},{x:Infinity},{y:undefined},{y:'100'}
  ]) unchanged(p,()=>insertEffect(p,fx,options(override)));
  const short=effect();short.animations[0].duration=.001;short.animations[0].tracks={};short.animations[0].events=[];
  unchanged(p,()=>insertEffect(p,short,options({repeat:true})),/周期/);
  const once=insertEffect(p,short,options({repeat:false}));valid(p);
  assert.equal(nodeOpacity(p,samplePose(p,'idle',.5005),once),1);
  assert.equal(nodeOpacity(p,samplePose(p,'idle',.6),once),0);
});

test('procedural sigil and ember assets contain real transparent PNGs, render visibly and remain editable after embedding',async()=>{
  const require=createRequire(import.meta.url);let graphics;
  try {graphics=require('@napi-rs/canvas');}
  catch(error) {
    if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) throw error;
    graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');
  }
  const saved=globalThis.document;
  globalThis.document={createElement(tag){assert.equal(tag,'canvas');return graphics.createCanvas(1,1);}};
  try {
    const blank=await graphics.loadImage(transparent()),canvas=graphics.createCanvas(1,1),context=canvas.getContext('2d');
    context.drawImage(blank,0,0);assert.equal(context.getImageData(0,0,1,1).data[3],0);
    const seal=sealEffect(),embers=emberEffect({count:7,seed:16});
    for (const fx of [seal,embers]) {
      valid(fx);assert.equal(typeOf(fx),'effect');
      assert.ok(fx.bones.some(n=>n.kind==='sprite'));
      const images=Object.fromEntries(await Promise.all(Object.entries(fx.textures).map(async([id,t])=>{
        assert.match(t.src,/^data:image\/png;base64,/);
        const img=await graphics.loadImage(t.src);assert.equal(img.width,t.width);assert.equal(img.height,t.height);return [id,img];
      })));
      const view=graphics.createCanvas(fx.canvas.width,fx.canvas.height),g=view.getContext('2d');
      const result=renderCharacter(g,fx,samplePose(fx,fx.animations[0].id,.8),null,{textureImages:images});
      assert.equal(result.ready,true);assert.ok(result.layersDrawn>0);
      const bytes=g.getImageData(0,0,view.width,view.height).data;
      let visible=0,transparentPixels=0;
      for (let i=3;i<bytes.length;i+=4) {if(bytes[i])visible++;else transparentPixels++;}
      assert.ok(visible>100);assert.ok(transparentPixels>100);
      const p=destination({duration:10}),root=insertEffect(p,fx,options({sourceClip:fx.animations[0].id,repeat:true}));
      assert.equal(subtree(p,root).size,fx.bones.length+1);valid(p);
    }
    assert.deepEqual(emberEffect({count:7,seed:16}).animations,embers.animations,'seeded particle movement changed');
    assert.equal(embers.layers.filter(l=>!l.carrier).length,7);
    assert.equal(new Set(embers.layers.filter(l=>!l.carrier).map(l=>l.texture)).size,1);
    for (const args of [{count:0},{count:33},{count:1.5},{duration:0},{duration:NaN},{duration:13},{color:'red'}]) {
      assert.throws(()=>emberEffect(args));
    }
  } finally {
    if (saved===undefined) delete globalThis.document;else globalThis.document=saved;
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {godotExportDiagnostics,assertGodotExportSupported} from '../dist/build-diagnostics.js';
import {exportGodot} from '../dist/io.js';
import {emitterDefaults,trailDefaults} from '../dist/fx.js';

function preset(name='Fire',id='fire'){
  return{format:'atelier-motion',version:2,renderMode:'layers',id,name,canvas:{width:64,height:64},textures:{},layers:[],
    appearances:{normal:{name:'Normal'}},appearance:'normal',bones:[
      {id:'root',name:'Root',kind:'group',parent:null,preset:{type:'effect'},x:0,y:0,tipX:0,tipY:1},
      {id:'emitter',name:'Sparks',kind:'emitter',parent:'root',x:0,y:0,tipX:0,tipY:1,emitter:{...emitterDefaults}},
      {id:'trail',name:'Slash',kind:'trail',parent:'root',x:0,y:0,tipX:0,tipY:1,trail:{...trailDefaults}}
    ],animations:[{id:'idle',name:'Ignite',duration:2,loop:false,tracks:{},events:[],effects:{emitter:[{start:0,end:2}]}}]};
}
function animate(project,id='emitter.life'){
  project.animations[0].propertyTracks={emitter:{[id]:[{time:0,value:1,easing:'linear'},{time:2,value:10,easing:'smooth'}]}};
  return project;
}

test('Godot capability diagnostics identify each unsupported direct property track without changing the document',()=>{
  const project=animate(preset());
  project.animations[0].propertyTracks.trail={'trail.width':[{time:0,value:42}],'trail.life':[{time:0,value:1}]};
  const before=structuredClone(project),diagnostics=godotExportDiagnostics(project);
  assert.deepEqual(diagnostics.map(({code,path,animationId,nodeId,propertyId})=>({code,path,animationId,nodeId,propertyId})),[
    {code:'unsupported-property-animation',path:'Fire',animationId:'idle',nodeId:'emitter',propertyId:'emitter.life'},
    {code:'unsupported-property-animation',path:'Fire',animationId:'idle',nodeId:'trail',propertyId:'trail.life'}
  ]);
  assert.match(diagnostics[0].message,/Fire.*Ignite.*Sparks.*emitter\.life/);
  assert.throws(()=>assertGodotExportSupported(project),/Godot.*属性动画.*Fire.*Ignite.*Sparks.*emitter\.life/);
  assert.deepEqual(project,before);
});

test('Godot diagnostics traverse multiple nested preset libraries with the source asset path',()=>{
  const leaf=animate(preset('Embers','embers'),'emitter.life'),branch=preset('Sword','sword'),parent=preset('Character','hero');
  branch.sceneLibrary={embers:{name:'Blade sparks',scene:leaf}};
  parent.sceneLibrary={sword:{name:'Equipped sword',scene:branch}};
  const before=structuredClone(parent),diagnostics=godotExportDiagnostics(parent);
  assert.equal(diagnostics.length,1);
  assert.equal(diagnostics[0].path,'Character / Equipped sword / Blade sparks');
  assert.equal(diagnostics[0].propertyId,'emitter.life');
  assert.throws(()=>assertGodotExportSupported(parent),/Equipped sword.*Blade sparks.*emitter\.life/);
  assert.deepEqual(parent,before);
});

test('Godot diagnostics tolerate shared references and cycles without repeating or looping',()=>{
  const parent=preset('Root'),child=animate(preset('Child'));
  parent.sceneLibrary={first:{name:'First',scene:child},second:{name:'Second',scene:child}};
  child.sceneLibrary={back:{name:'Back reference',scene:parent}};
  const diagnostics=godotExportDiagnostics(parent);
  assert.equal(diagnostics.length,1);assert.equal(diagnostics[0].path,'Root / First');
  assert.equal(parent.sceneLibrary.first.scene,child);assert.equal(child.sceneLibrary.back.scene,parent);
});

test('static particle settings, ordinary pose tracks and empty property containers remain exportable',()=>{
  const project=preset();
  project.animations[0].tracks.emitter=[{time:0,x:0,opacity:.3},{time:2,x:20,opacity:1}];
  project.animations[0].propertyTracks={emitter:{'emitter.rate':[]},trail:{}};
  project.sceneLibrary={static:{name:'Static child',scene:preset('Static child')}};
  assert.deepEqual(godotExportDiagnostics(project),[]);
  assert.doesNotThrow(()=>assertGodotExportSupported(project));
  for(const value of [undefined,null,{},preset()]){
    assert.deepEqual(godotExportDiagnostics(value),[]);assert.doesNotThrow(()=>assertGodotExportSupported(value));
  }
});

test('diagnostic paths keep stable IDs when display names are absent',()=>{
  const project=animate(preset(),'emitter.rate');delete project.name;delete project.animations[0].name;
  project.bones=project.bones.filter(node=>node.id!=='emitter');
  const diagnostic=godotExportDiagnostics(project)[0];
  assert.equal(diagnostic.animationId,'idle');assert.equal(diagnostic.nodeId,'emitter');
  assert.match(diagnostic.message,/预设.*idle.*emitter.*emitter\.rate/);
});

test('Godot package and Bank identify unsupported functional roots before downloading',async()=>{
  const p=preset();p.bones[0].kind='anchor';
  for(const options of [{},{bank:'project'},{bank:'update'}])await assert.rejects(exportGodot(p,options),/Fire.*Root.*anchor.*Node2D/);
});

test('public Godot export blocks direct and nested unsupported tracks before image preparation or download',async()=>{
  const direct=animate(preset()),nested=preset('Parent');nested.sceneLibrary={leaf:{name:'Nested effect',scene:animate(preset('Nested'))}};
  // No browser globals, image loader or mocked ZIP output are installed: these
  // unsupported documents must stop at the capability gate before those steps.
  for(const project of [direct,nested]){
    const before=structuredClone(project);
    await assert.rejects(exportGodot(project),/Godot.*属性动画.*emitter\.life/);
    assert.deepEqual(project,before);
  }
});

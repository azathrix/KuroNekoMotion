import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {readMotion,editMotion} from '../dist/motion-commands.js';
import {createMotionSession} from '../dist/motion-session.js';
import {makeSkin} from '../dist/skin-weights.js';
import {validateProject} from '../dist/engine.js';
import server from '../scripts/kuro-mcp.cjs';

const options={fps:10,time:.5,selected:['joint']};
const edit=(project,method,params)=>{
  server.validateTool(method,params);
  return editMotion(project,'walk',method,params,options);
};
const read=(project,method,params={},extra={})=>{
  server.validateTool(method,params);
  return readMotion(project,'walk',method,params,{...options,...extra});
};
function scene(){
  const node=(id,kind,parent)=>({id,name:id,kind,parent,x:0,y:0,tipX:4,tipY:0});
  return {format:'atelier-motion',version:2,renderMode:'layers',id:'cat',name:'猫',canvas:{width:24,height:12},
    textures:{red:{width:8,height:8,src:'private-red.png'},blue:{width:8,height:8,src:'private-blue.png'}},
    bones:[{...node('root','group',null),preset:{type:'character'}},node('joint','bone','root'),node('slot','sprite','joint')],
    layers:[{id:'art',bone:'slot',x:0,y:0,width:8,height:8,texture:'red',z:1,rect:{x:0,y:0,width:8,height:8}}],
    animations:[{id:'walk',duration:1,loop:true,tracks:{joint:[{time:0,x:0},{time:1,x:8}]}}]};
}

function sessionHarness(){
  let doc=scene(),time=options.time,receive,locked=false;
  const history=[],ranges=[];
  const session=createMotionSession({onRequest:fn=>{receive=fn;},setEnabled:async value=>value},{
    scene:()=>doc,replace:(next,t)=>{doc=next;time=t;},context:()=>({clip:doc.animations[0],options:{...options,time}}),
    seek:(start,end)=>{time=start;ranges.push([start,end]);},lock:value=>{locked=value;},
    status(){},refresh(){},record:(label,before,t)=>history.push({label,before,t})
  });
  return {session,history,ranges,get doc(){return doc;},get locked(){return locked;},send:(method,params)=>receive({method,params})};
}

test('MCP session retains original document for autosave, records once, and cancels safely',async()=>{
  const h=sessionHarness(),original=h.doc;
  await assert.rejects(h.send('get_project'),/未开启/);
  await h.session.command.run();
  await h.send('begin_transaction',{label:'调整关节'});
  assert.equal(h.locked,true);
  await h.send('set_key',{nodeId:'joint',frame:3,property:'rotation',value:15});
  await h.send('set_pose',{nodeId:'joint',values:{x:3}});
  await assert.rejects(h.send('set_key',{nodeId:'joint',frame:13,property:'x',value:10}));
  await assert.rejects(h.send('undo'),/回滚/);
  assert.equal(h.session.original,original);
  assert.deepEqual(original,scene());
  assert.equal((await h.send('get_pose')).pose.joint.rotation,15);
  assert.equal(h.history.length,0);
  await h.send('commit_transaction');
  assert.equal(h.locked,false);
  assert.equal(h.session.original,undefined);
  assert.deepEqual(h.history,[{label:'MCP · 调整关节',before:original,t:.5}]);
  const saved=h.doc;
  await h.send('begin_transaction');
  await h.send('set_attachment',{layerId:'art',frame:4,texture:'blue'});
  assert.notEqual(h.doc,saved);
  await h.session.cancel();
  assert.equal(h.doc,saved);
  assert.equal(h.locked,false);
  assert.equal(h.history.length,1);
  await assert.rejects(h.send('get_project'),/未开启/);
});

test('MCP playback uses the editor frame rate and rejects out-of-range requests before seeking',async()=>{
  const h=sessionHarness();
  await h.session.command.run();
  await h.send('play_range',{start:2,end:9});
  await h.send('seek',{frame:10});
  for(const [start,end] of [[2,2],[5,4],[1,11],[-1,1],[0,.5]])await assert.rejects(h.send('play_range',{start,end}));
  assert.deepEqual(h.ranges,[[.2,.9],[1,null]]);
  assert.equal(h.history.length,0);
});

test('MCP reads physical pose, endpoints and node/layer metadata without exposing texture sources',()=>{
  const p=scene();
  assert.deepEqual(validateProject(p),[]);
  const meta=read(p,'get_project');
  assert.equal(meta.frame,5);
  assert.equal(meta.animations[0].lastFrame,10);
  assert.equal(JSON.stringify(meta).includes('private-'),false);
  const tree=read(p,'get_hierarchy');
  assert.equal(tree.nodes[1].keyCount,2);
  assert.equal(tree.layers[0].bone,'slot');
  const middle=read(p,'get_pose');
  assert.equal(middle.pose.joint.x,4);
  assert.equal(middle.world.slot.x,4);
  assert.equal(read(p,'get_pose',{frame:10}).world.slot.x,8);
  const result=read(p,'get_pose',{nodeId:'joint'});
  assert.deepEqual(Object.keys(result.pose),['joint']);
  result.keys[0].x=999;
  assert.equal(p.animations[0].tracks.joint[0].x,0);
  assert.throws(()=>read(p,'get_pose',{frame:11}));
  assert.throws(()=>read(p,'get_pose',{nodeId:'missing'}));
});

test('MCP pose batches validate atomically, preserve unedited channels and reject locked nodes',()=>{
  const p=scene(),before=structuredClone(p);
  const poses=[{nodeId:'root',values:{rotation:30}},{nodeId:'joint',values:{y:7,opacity:.4}}];
  const next=edit(p,'set_pose',{poses});
  assert.equal(next.animations[0].tracks.root[0].time,.5);
  assert.equal(next.animations[0].tracks.joint[1].x,4);
  assert.equal(next.animations[0].tracks.joint[1].y,7);
  const updated=edit(next,'set_pose',{nodeId:'joint',values:{sx:2},frame:5});
  assert.equal(updated.animations[0].tracks.joint[1].opacity,.4);
  assert.equal(updated.animations[0].tracks.joint[1].sx,2);
  assert.throws(()=>edit(p,'set_pose',{poses:[...poses,poses[0]]}));
  assert.throws(()=>edit(p,'set_pose',{poses:[poses[0],{nodeId:'joint',values:{opacity:3}}]}));
  assert.throws(()=>edit(p,'set_pose',{poses:[{nodeId:'joint',values:{parent:'root'}}]}));
  assert.throws(()=>edit(p,'set_pose',{nodeId:'joint',values:{},frame:1}));
  assert.deepEqual(p,before);
  p.bones[1].locked=true;
  assert.throws(()=>edit(p,'set_pose',{poses}),/锁定/);
  assert.equal(p.animations[0].tracks.root,undefined);
  p.bones[1].locked=false;
  p.animations[0].contactConstraints=[{bone:'joint',start:0,end:1}];
  assert.throws(()=>edit(p,'set_pose',{poses}),/接地约束/);
});

test('MCP keyed values preserve interpolations and curve edits cannot create keys',()=>{
  const p=scene(),at={nodeId:'joint',frame:0};
  const linear=edit(p,'set_key',{...at,property:'y',value:4});
  assert.equal(read(linear,'get_pose',{frame:2}).pose.joint.x,read(p,'get_pose',{frame:2}).pose.joint.x);
  const points=[.2,.3,.7,1];
  const curved=edit(p,'set_curve',{...at,curve:'bezier',points});
  const changed=edit(curved,'set_key',{...at,property:'rotation',value:27});
  assert.deepEqual(changed.animations[0].tracks.joint[0].curve,points);
  const stepped=edit(changed,'set_curve',{...at,curve:'step'});
  assert.equal(stepped.animations[0].tracks.joint[0].curve,undefined);
  assert.equal(read(edit(p,'set_key',{...at,property:'opacity',value:0}),'get_pose',{frame:0}).layers[0].visible,false);
  assert.equal(read(stepped,'get_pose').pose.joint.rotation,27);
  assert.throws(()=>edit(p,'set_curve',{...at,frame:1,curve:'linear'}));
  assert.throws(()=>edit(p,'set_curve',{...at,curve:'bezier'}));
  assert.throws(()=>edit(p,'set_curve',{...at,curve:'bezier',points:[0,1,2,3]}));
  assert.throws(()=>edit(p,'set_key',{...at,property:'x',value:Infinity}));
  assert.throws(()=>edit(p,'set_key',{...at,property:'x',value:2,frame:11}));
});

test('MCP single-channel inserts preserve other channels across curves and loop seams',()=>{
  for(const easing of ['linear','smooth','step','bezier']){
    for(const frame of [0,3,9]){
      const p=scene(),start={time:.2,x:1,rotation:170,easing},end={time:.8,x:8,rotation:-170,easing};
      if(easing==='bezier')start.curve=end.curve=[.2,.1,.8,.9];
      p.animations[0].tracks.joint=[start,end];
      const next=edit(p,'set_key',{nodeId:'joint',frame,property:'y',value:6});
      assert.equal(next.animations[0].tracks.joint.length,3);
      assert.equal(read(next,'get_pose',{frame}).pose.joint.y,6);
      for(let i=0;i<10;i++){
        const original=read(p,'get_pose',{frame:i}),updated=read(next,'get_pose',{frame:i});
        assert.ok(Math.abs(original.pose.joint.x-updated.pose.joint.x)<1e-7,easing+' at '+i);
        const direction=joint=>[joint.tipX-joint.x,joint.tipY-joint.y];
        const a=direction(original.world.joint),b=direction(updated.world.joint);
        assert.ok(Math.hypot(a[0]-b[0],a[1]-b[1])<1e-7);
      }
    }
  }
});

test('MCP image keys use layer IDs, replace entire records and honour layer and owner guards',()=>{
  const p=scene(),key={layerId:'art',frame:5,texture:'blue'};
  const next=edit(p,'set_attachment',{...key,x:2,width:3,rect:{x:1,y:0,width:3,height:6}});
  assert.equal(read(next,'get_pose',{frame:4}).layers[0].texture,'red');
  assert.equal(read(next,'get_pose',{frame:5}).layers[0].texture,'blue');
  assert.equal(read(next,'get_pose',{frame:5}).layers[0].x,2);
  const reset=edit(next,'set_attachment',key);
  assert.equal(read(reset,'get_pose',{layerId:'art'}).layers[0].imageKeys.length,1);
  assert.equal(read(reset,'get_pose').layers[0].rect.width,8);
  assert.equal(p.animations[0].imageTracks,undefined);
  assert.throws(()=>edit(p,'set_attachment',{...key,texture:'other'}));
  assert.throws(()=>edit(p,'set_attachment',{...key,rect:{x:0,y:0,width:10,height:8}}));
  p.bones[2].locked=true;
  assert.throws(()=>edit(p,'set_attachment',key));
  p.bones[2].locked=false;p.layers[0].instanceOwner='linked';
  assert.throws(()=>edit(p,'set_attachment',key),/引用/);
});

test('MCP skin weights are normalized by the caller, never silently corrected or applied to other vertices',()=>{
  const p=scene(),layer=p.layers[0];
  layer.skin=makeSkin(layer,2,2);
  const args={layerId:'art',vertex:3,weights:[{bone:'root',weight:.75},{bone:'joint',weight:.25}]};
  const next=edit(p,'set_weight',args);
  assert.deepEqual(read(next,'get_pose',{layerId:'art'}).layers[0].weights[3],args.weights);
  assert.deepEqual(next.layers[0].skin.weights[2],[{bone:'slot',weight:1}]);
  assert.deepEqual(p.layers[0].skin.weights[3],[{bone:'slot',weight:1}]);
  for(const weights of [[{bone:'missing',weight:1}],[{bone:'root',weight:.5}],[{bone:'joint',weight:.5},{bone:'joint',weight:.5}]])
    assert.throws(()=>edit(p,'set_weight',{...args,weights}));
  assert.throws(()=>edit(p,'set_weight',{...args,vertex:9}));
  assert.throws(()=>edit(p,'set_deform',{layerId:'art',vertex:0,x:1,y:2,frame:1}),/surface/);
  layer.locked=true;
  assert.throws(()=>edit(p,'set_weight',args));
});

test('MCP surface keys retain interpolated offsets of untouched influences and survive JSON round trips',()=>{
  const p=scene();
  p.layers[0].surface={version:1,active:true,bind:[0,0,8,8],hull:3,
    uv:[{x:0,y:0},{x:1,y:0},{x:0,y:1}],triangles:[[0,1,2]],
    weights:[[0,0],[8,0],[0,8]].map(([x,y])=>[{bone:'joint',x,y,weight:.5},{bone:'root',x,y,weight:.5}])};
  const args={layerId:'art',vertex:0,x:0,y:0};
  const start=edit(p,'set_deform',{...args,frame:0});
  const end=edit(start,'set_deform',{...args,frame:10,x:8});
  const mid=edit(end,'set_deform',{...args,frame:5,vertex:1,y:6,influence:1});
  const result=JSON.parse(JSON.stringify(mid));
  assert.deepEqual(validateProject(result),[]);
  assert.deepEqual(read(result,'get_pose',{layerId:'art'}).layers[0].deform,[4,0,4,0,0,0,0,6,0,0,0,0]);
  assert.equal(read(result,'get_pose',{layerId:'art'}).layers[0].vertices[1].y,3);
  assert.equal(end.animations[0].meshMotion.deform.art.length,2);
  assert.equal(p.animations[0].meshMotion,undefined);
  assert.throws(()=>edit(p,'set_deform',{...args,frame:0,influence:2}));
});

test('MCP PNG capture preserves motion, stepped artwork and loop endpoint without moving the playhead',async t=>{
  const old=globalThis.document;
  globalThis.document={createElement:()=>createCanvas(1,1)};
  t.after(()=>{if(old===undefined)delete globalThis.document;else globalThis.document=old;});
  const textureImages={};
  for(const color of ['red','blue']){
    const context=createCanvas(8,8).getContext('2d');
    context.fillStyle=color;context.fillRect(0,0,8,8);textureImages[color]=context.canvas;
  }
  const p=edit(scene(),'set_attachment',{layerId:'art',frame:10,texture:'blue'}),before=structuredClone(p);
  const sheet=read(p,'capture_sheet',{start:0,end:10,step:10,columns:2,size:64},{textureImages});
  assert.deepEqual(sheet.frames,[0,10]);
  const image=await loadImage(Buffer.from(sheet.image.split(',')[1],'base64'));
  assert.equal(image.width,128);assert.equal(image.height,64);
  const g=createCanvas(128,64).getContext('2d');g.drawImage(image,0,0);
  const pixel=x=>[...g.getImageData(x,32,1,1).data];
  assert.deepEqual(pixel(12),[255,0,0,255]);
  assert.equal(pixel(48)[3],0);
  assert.equal(pixel(64+12)[3],0);
  assert.deepEqual(pixel(64+48),[0,0,255,255]);
  assert.deepEqual(read(p,'capture_frame',{size:64},{textureImages}).times,[.5]);
  assert.throws(()=>read(p,'capture_frame',{frame:0}),/纹理/);
  assert.throws(()=>read(p,'capture_sheet',{start:0,end:10,columns:0}));
  assert.throws(()=>read(p,'capture_sheet',{start:5,end:3}));
  assert.throws(()=>read(p,'capture_sheet',{start:0,end:10,size:1024}));
  assert.deepEqual(p,before);
});

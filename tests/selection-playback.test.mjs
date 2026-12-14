import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {selectionGeometry,drawSelectionOverlay} from '../dist/selection-overlay.js';
import {samplePose,getLayerVertices,computeBoneMatrices} from '../dist/engine.js';
import {imageFrame} from '../dist/image-tracks.js';
import {surfaceFrame} from '../dist/mesh-motion.js';
import {transformSelection} from '../dist/editor-interaction.js';
import {setNodeHidden} from '../dist/scene-guards.js';
import {createLegacyProject} from './fixtures/legacy-project.mjs';
import {playbackStart,advancePlayback,createPreviewPlayback} from '../dist/playback.js';
import {contextMenuPosition} from '../dist/context-menu.js';

const skeleton=()=>({version:2,renderMode:'layers',canvas:{width:100,height:100},bones:[
  {id:'root',name:'根',kind:'group',preset:{type:'generic'},parent:null,x:0,y:0,tipX:0,tipY:10},
  {id:'skirt',name:'衣摆',kind:'bone',parent:'root',x:20,y:20,tipX:20,tipY:70}
],layers:[{id:'skirt_pic',bone:'skirt',x:10,y:20,width:30,height:60}]});

test('selection geometry does not expose the retired single-image mesh path',()=>{
  const project=createLegacyProject('',100,100);
  assert.equal(selectionGeometry(project,{},'root'),null);
  assert.equal(selectionGeometry(project,{},'sword'),null);
});

test('selected bones remain visible when their ordinary control visibility is off',()=>{
  const project=skeleton();project.bones[1].visible=false;
  const geometry=selectionGeometry(project,{},'skirt');
  assert.equal(geometry.node.id,'skirt');assert.equal(geometry.outlines.length,1);
  const calls=[];
  const context=new Proxy({measureText:text=>({width:text.length*10})},{get:(target,key)=>target[key]||((...args)=>calls.push([key,...args]))});
  drawSelectionOverlay(context,geometry,{zoom:.5,showBones:true});
  assert.ok(calls.some(([type,x,y])=>type==='arc'&&x===20&&y===20),'selected pivot must be drawn');
  assert.ok(calls.some(([type,text])=>type==='fillText'&&text==='衣摆'));
});

test('branch hiding crosses nonspatial parents without losing local flags or sampling hidden keys',()=>{
  const p=skeleton(),anim={duration:1,tracks:{skirt:[{time:0,x:9}]},imageTracks:{skirt_pic:[{time:0,texture:'a'}]}};
  p.bones[1].parent='folder';p.bones.push({id:'folder',kind:'node',parent:'root'});p.bones.reverse();
  setNodeHidden(p,'root',true);
  const pose=samplePose(p,anim),alpha={};computeBoneMatrices(p,pose,alpha);
  assert.equal(alpha.skirt,0);assert.equal(pose.skirt,undefined);assert.equal(pose[imageFrame],undefined);
  assert.equal(selectionGeometry(p,pose,'skirt'),null);assert.deepEqual(getLayerVertices(p,pose,'skirt_pic'),[]);
  setNodeHidden(p,'skirt',true);setNodeHidden(p,'root',false);
  assert.equal(selectionGeometry(p,{},'skirt'),null);setNodeHidden(p,'skirt',false);
  assert.equal(samplePose(p,anim).skirt.x,9);assert.equal(selectionGeometry(p,{},'skirt').outlines.length,1);
});

test('hidden slots skip bone tint and basis, layer deformation, clipping and canvas transform handles',()=>{
  const p=skeleton(),keys=[{time:0,values:[1,0,0,1,1,1]}];
  const motion={basis:{skirt:keys},tint:{skirt:keys},deform:{skirt_pic:keys},masks:[{bone:'skirt',keys}],
    order:[{time:0,ids:['skirt_pic'],ranges:[{from:0,to:1,mask:0}]}]};
  const frame=()=>samplePose(p,{duration:1,tracks:{},meshMotion:motion})[surfaceFrame];
  const shown=frame();setNodeHidden(p,'skirt',true);const hidden=frame();
  for(const key of ['basis','tint','deform','masks']){assert.equal(shown[key].size,1);assert.equal(hidden[key].size,0);}
  assert.deepEqual(transformSelection(p,['skirt'],'skirt'),{roots:[],primary:null});
});

test('layer outlines follow the selected node and its pose, rather than a stale previously selected layer',()=>{
  const project={...skeleton(),renderMode:'layers',layers:[
    {id:'skirt_pic',bone:'skirt',x:10,y:20,width:30,height:60},
    {id:'background',bone:'root',x:0,y:0,width:100,height:100}
  ]};
  const selected=selectionGeometry(project,{skirt:{x:10}},'skirt','background');
  assert.deepEqual(selected.outlines.map(l=>l.id),['skirt_pic']);
  assert.equal(selected.outlines[0].points[0].x,20);
  assert.equal(selectionGeometry(project,{},'root').outlines.length,2,'groups frame their descendants');
});

test('selection loop starts inside its range and survives many wraps regardless of clip loop',()=>{
  const range={start:.25,end:.6};
  assert.equal(playbackStart(2,3,range),.25);
  assert.equal(playbackStart(.6,3,range),.25);
  assert.equal(playbackStart(.4,3,range),.4);
  let time=2;
  for(let frame=0;frame<3000;frame++){
    const next=advancePlayback(time,frame%2?1/24:4,{duration:3,loop:false,range});
    assert.equal(next.playing,true);assert.ok(next.time>=range.start&&next.time<range.end,`${next.time}`);time=next.time;
  }
  assert.deepEqual(advancePlayback(2.9,.2,{duration:3,loop:false}),{time:3,playing:false});
  assert.ok(advancePlayback(2.9,.2,{duration:3,loop:true}).time<.11);
});

test('actual app playback tick enforces selected bounds after seeking outside the range',async()=>{
  const source=await readFile(new URL('../dist/app.js',import.meta.url),'utf8');
  const start=source.indexOf('function tick(now)'),end=source.indexOf('async function init()',start);
  const make=new Function('preview',`let lastFrame=0,lastDraw=0,lastTimeline=0;const state={time:2,playing:true,speed:1,loop:false};
    const project={animations:[{id:'range',duration:3,events:[{time:.35,name:'inside'},{time:1,name:'outside'}]}]};
    const animation=()=>project.animations[0],timeline={playRange:()=>({start:.25,end:.6})};
    const draw=()=>{},updateTimelinePosition=()=>{},renderRight=()=>{},requestAnimationFrame=()=>{};
    ${source.slice(start,end)};return {tick,state};`);
  const events=[],app=make(createPreviewPlayback({onEvent:event=>events.push(event.name)}));
  for(let frame=0;frame<200;frame++){app.tick(frame*40);assert.ok(app.state.time>=.25&&app.state.time<.6);}
  assert.deepEqual(events,Array(23).fill('inside'));
});

test('context menus fit both lower and right viewport boundaries',()=>{
  assert.deepEqual(contextMenuPosition(1000,700,250,350,1024,768),{x:766,y:410});
  assert.deepEqual(contextMenuPosition(-20,-30,100,100,1024,768),{x:8,y:8});
});

test('actual canvas drag keyboard scope blocks playback, undo, deletion, seeking and saving until release',async()=>{
  const source=await readFile(new URL('../dist/app.js',import.meta.url),'utf8');
  const start=source.indexOf("document.addEventListener('keydown',e=>{"),end=source.indexOf("$('canvasWrap').addEventListener('dragover'",start);
  const make=new Function(`let handler,cancelled=0,saved=0;const workspaceBusy=null,writer={writable:true},recoveryIssue=null,projectController=null,numericScrubber=null,motion=null;
    let drag={kind:'pose'};const document={addEventListener:(type,fn)=>handler=fn},isContextMenuOpen=()=>false;
    const $=id=>id==='dialogRoot'?{firstElementChild:null}:{click(){saved++;}};
    const cancelCanvasDrag=()=>{cancelled++;drag=null;};
    ${source.slice(start,end)};return{press:handler,cancelled:()=>cancelled,saved:()=>saved};`);
  const app=make();let prevented=0;
  for(const [key,ctrlKey] of [[' ',false],['ArrowRight',false],['Delete',false],['z',true],['s',true],['w',false],['e',false],['r',false]]){
    assert.doesNotThrow(()=>app.press({key,ctrlKey,code:key===' '?'Space':key,target:{tagName:'CANVAS'},preventDefault(){prevented++;}}));
  }
  assert.equal(prevented,8);assert.equal(app.saved(),0);assert.equal(app.cancelled(),0);
  app.press({key:'Escape',target:{tagName:'CANVAS'},preventDefault(){}});assert.equal(app.cancelled(),1);
});

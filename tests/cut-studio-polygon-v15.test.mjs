import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {openCutStudio} from '../dist/cut-studio.js';
import {createSourceLayerProject} from '../dist/source-layers.js';
import {validateProject} from '../dist/engine.js';
const require=createRequire(import.meta.url);
let graphics;
try{graphics=require('@napi-rs/canvas');}catch(e){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw e;graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}

async function harness(t){
  const original=Object.fromEntries(['document','devicePixelRatio','ResizeObserver','MutationObserver','requestAnimationFrame','cancelAnimationFrame'].map(k=>[k,globalThis[k]]));
  t.after(()=>{for(const [key,value] of Object.entries(original))globalThis[key]=value;});
  const controls=new Map(),listeners=new Map(),frames=[],applied=[];let html='',closed=0,stamp=0;
  function element(id='',canvas=false){
    const el=canvas?graphics.createCanvas(256,262):{};
    Object.assign(el,{id,tagName:canvas?'CANVAS':'DIV',value:'',checked:false,disabled:false,hidden:false,isConnected:true,style:{},textContent:'',clientWidth:368,clientHeight:374,
      classList:{add(){},toggle(){}},setAttribute(){},focus(){},setPointerCapture(){},getBoundingClientRect:()=>({left:100,top:50}),
      closest:()=>dialog,addEventListener:(name,fn)=>listeners.set(id+':'+name,fn)});
    return el;
  }
  const dialog=element('modal'),outside=element('outside');dialog.parentElement=outside;
  const control=id=>{if(!controls.has(id))controls.set(id,element(id,['mc-stage','mc-part','mc-rest'].includes(id)));return controls.get(id);};
  globalThis.document={getElementById:control,createElement:tag=>{assert.equal(tag,'canvas');return graphics.createCanvas(1,1);}};
  globalThis.devicePixelRatio=1;globalThis.ResizeObserver=globalThis.MutationObserver=class{observe(){}disconnect(){}};
  globalThis.requestAnimationFrame=fn=>{frames.push(fn);return frames.length;};globalThis.cancelAnimationFrame=()=>{};
  const image=graphics.createCanvas(32,32),g=image.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,32,32);
  const project=createSourceLayerProject({src:image.toDataURL('image/png'),width:32,height:32,name:'轮廓测试'});
  const textureImages={normal:await graphics.loadImage(project.textures.normal.src)};
  openCutStudio({project,layerId:'source',textureImages,modal(title,body,footer){
    html=body+footer;
    for(const match of html.matchAll(/\bid="([^"]+)"[^>]*>/g)){
      const el=control(match[1]),value=match[0].match(/\bvalue="([^"]*)"/);if(value)el.value=value[1];
      el.checked=/\bchecked\b/.test(match[0]);el.disabled=/\bdisabled\b/.test(match[0]);
    }
    control('mc-parent').value='source_image';control('mc-overlay').checked=true;control('mc-bone').checked=true;
  },closeDialog(){closed++;},toast(){},ai:{hasConnection:()=>false},apply:async(result,again)=>applied.push({result,again})});
  const stage=control('mc-stage');
  function event(x,y,extra={}){return {clientX:124+x*10,clientY:77+y*10,pointerId:1,button:0,timeStamp:stamp+=20,preventDefault(){},stopPropagation(){},...extra};}
  function key(value,extra={}){const e={key:value,target:stage,prevented:false,stopped:false,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra};listeners.get('modal:keydown')(e);return e;}
  return {control,stage,applied,project,html:()=>html,closed:()=>closed,key,
    point(x,y,extra){stage.onpointerdown(event(x,y,extra));stage.onpointerup(event(x,y,extra));},
    move(x,y){stage.onpointermove(event(x,y));while(frames.length)frames.shift()();},
    double(x,y){this.point(x,y);this.point(x,y);stage.ondblclick(event(x,y));},
    down(x,y,extra){stage.onpointerdown(event(x,y,extra));},up(x,y){stage.onpointerup(event(x,y));},
    rect(x0,y0,x1,y1){for(const [x,y] of [[x0,y0],[x1,y0],[x1,y1],[x0,y1]])this.point(x,y);this.key('Enter');},
    count(){return Number(control('mc-hint').textContent.match(/([\d,]+) 个有效像素/)?.[1].replaceAll(',','')||0);}};
}

test('polygon clicks stay draft-only, Enter commits one mask undo, and saved layers contain the selected pixels',async t=>{
  const ui=await harness(t);ui.control('mc-polygon').onclick();
  ui.point(2,2);ui.point(12,2);ui.point(12,10);ui.point(2,10);
  assert.match(ui.control('mc-polycount').textContent,/4 点/);assert.equal(ui.control('mc-apply').disabled,true);
  assert.equal(ui.control('mc-area').textContent,'尚未选择');assert.equal(ui.applied.length,0);
  ui.key('Enter');assert.equal(ui.count(),80);assert.equal(ui.control('mc-polybar').hidden,true);assert.equal(ui.control('mc-apply').disabled,false);
  ui.control('mc-undo').onclick();assert.equal(ui.control('mc-area').textContent,'尚未选择');assert.equal(ui.control('mc-undo').disabled,true);
  ui.control('mc-redo').onclick();assert.equal(ui.count(),80);
  ui.control('mc-name').value='裙摆';await ui.control('mc-next').onclick();assert.equal(ui.applied.length,1);assert.equal(ui.applied[0].again,true);
  const {result}=ui.applied[0],layer=result.project.layers.find(l=>l.id===result.selectedLayerId);
  assert.deepEqual(validateProject(result.project),[]);assert.equal(layer.name,'裙摆');
  const crop=await graphics.loadImage(result.project.textures[layer.texture].src),canvas=graphics.createCanvas(crop.width,crop.height),g=canvas.getContext('2d');g.drawImage(crop,0,0);
  const rgba=g.getImageData(0,0,crop.width,crop.height).data;
  assert.equal(Array.from({length:rgba.length/4},(_,i)=>rgba[i*4+3]).filter(Boolean).length,80);
  assert.equal(ui.project.layers.length,1,'the source document is unchanged until the host accepts the result');
});

test('double-click finishing, replacement, addition and subtraction use the existing mask operations',async t=>{
  const ui=await harness(t);ui.key('p');ui.point(2,2);ui.point(12,2);ui.point(12,12);ui.double(2,12);
  assert.equal(ui.count(),100);assert.equal(ui.control('mc-polybar').hidden,true);
  ui.control('mc-add').onclick();ui.rect(12,2,20,12);assert.equal(ui.count(),180);
  ui.control('mc-sub').onclick();ui.rect(6,2,10,12);assert.equal(ui.count(),140);
  ui.control('mc-undo').onclick();assert.equal(ui.count(),180);ui.control('mc-undo').onclick();assert.equal(ui.count(),100);
  ui.control('mc-replace').onclick();ui.rect(20,20,24,24);assert.equal(ui.count(),16);
});

test('Escape cancels only an unfinished contour, Backspace retracts a vertex and tool changes leave no path or extra undo',async t=>{
  const ui=await harness(t);ui.key('p');ui.rect(2,2,12,12);ui.control('mc-add').onclick();
  ui.point(20,20);ui.point(25,20);ui.point(25,25);ui.key('Backspace');assert.match(ui.control('mc-polycount').textContent,/2 点/);
  const escaped=ui.key('Escape',{target:{tagName:'INPUT'}});assert.equal(escaped.stopped,true);assert.equal(escaped.prevented,true);
  assert.equal(ui.closed(),0);assert.equal(ui.control('mc-polybar').hidden,true);assert.equal(ui.control('mc-apply').disabled,false);
  ui.point(18,18);ui.point(27,18);ui.control('mc-lasso').onclick();assert.equal(ui.control('mc-polybar').hidden,true);
  ui.control('mc-polygon').onclick();ui.point(25,25);assert.match(ui.control('mc-polycount').textContent,/1 点/);ui.key('Escape');
  ui.control('mc-undo').onclick();assert.equal(ui.control('mc-area').textContent,'尚未选择');assert.equal(ui.control('mc-undo').disabled,true);
});

test('closing on the start point does not reopen a phantom path on a double-click, while freehand lasso remains usable',async t=>{
  const ui=await harness(t);ui.key('p');ui.point(2,2);ui.point(12,2);ui.point(12,12);ui.point(2,12);ui.double(2,2);
  assert.equal(ui.count(),100);assert.equal(ui.control('mc-polybar').hidden,true);
  ui.control('mc-lasso').onclick();ui.down(20,20);ui.move(24,20);ui.move(24,24);ui.up(20,24);
  assert.equal(ui.count(),16);ui.control('mc-undo').onclick();assert.equal(ui.count(),100);
});

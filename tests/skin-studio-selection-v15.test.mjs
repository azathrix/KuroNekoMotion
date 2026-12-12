import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {openSkinStudio} from '../dist/skin-studio.js';
import {validateProject} from '../dist/engine.js';
import {presetFixture} from './helpers/preset-fixture.mjs';
const require=createRequire(import.meta.url);
let graphics;
try{graphics=require('@napi-rs/canvas');}catch(e){if(!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES)throw e;graphics=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}

test('batch skinning preserves the selected skirt, brush context and viewport, so the next density edit reaches that skirt',t=>{
  const originals=Object.fromEntries(['document','devicePixelRatio','ResizeObserver','MutationObserver','requestAnimationFrame','cancelAnimationFrame'].map(k=>[k,globalThis[k]]));
  t.after(()=>{for(const [key,value] of Object.entries(originals))globalThis[key]=value;});
  const texture=graphics.createCanvas(1,1);texture.getContext('2d').fillRect(0,0,1,1);
  const source=presetFixture({format:'atelier-motion',version:2,renderMode:'layers',id:'skin-selection',canvas:{width:120,height:180},appearance:'normal',
    textures:{normal:{src:texture.toDataURL('image/png'),width:1,height:1}},appearances:{normal:{name:'默认',texture:'normal'}},
    bones:[{id:'root',name:'根节点',kind:'group',parent:null,x:60,y:20,tipX:60,tipY:40},
      {id:'hair',name:'头发骨骼',kind:'bone',parent:'root',x:20,y:20,tipX:20,tipY:80},
      {id:'skirt',name:'衣摆骨骼',kind:'bone',parent:'root',x:60,y:70,tipX:60,tipY:130}],
    layers:[{id:'hair_layer',name:'左侧长发与头纱',bone:'hair',x:10,y:20,width:24,height:60,z:0,texture:'normal',rect:{x:0,y:0,width:1,height:1}},
      {id:'skirt_layer',name:'左衣摆',bone:'skirt',x:40,y:70,width:40,height:60,z:1,texture:'normal',rect:{x:0,y:0,width:1,height:1}}],
    animations:[{id:'idle',name:'待机',duration:2,loop:true,tracks:{},events:[]}]},'character');
  const controls=new Map(),mapImages=[],commits=[],ready=[];let result,closed=0;
  function element(id='',canvas=false){
    const el=canvas?graphics.createCanvas(420,420):{},attributes=new Map();let value='',html='';
    Object.assign(el,{id,tagName:canvas?'CANVAS':'DIV',style:{},isConnected:true,hidden:false,disabled:false,textContent:'',options:[],
      classList:{add(){}},setAttribute:(name,val)=>attributes.set(name,String(val)),getAttribute:name=>attributes.get(name),
      getBoundingClientRect:()=>({left:0,top:0,width:420,height:420}),closest:()=>root,setPointerCapture(){},addEventListener(){}});
    Object.defineProperties(el,{
      value:{get:()=>value,set:next=>{value=String(next);}},valueAsNumber:{get:()=>value===''?NaN:Number(value)},
      selectedOptions:{get:()=>el.options.filter(o=>o.value===value)},
      innerHTML:{get:()=>html,set:next=>{html=next;el.options=[...next.matchAll(/<option value="([^"]*)"[^>]*>(.*?)<\/option>/g)].map(m=>({value:m[1],textContent:m[2]}));if(el.options.length&&!el.options.some(o=>o.value===value))value=el.options[0].value;}}
    });
    if(id==='sk-map'){
      const ctx=el.getContext('2d'),draw=ctx.drawImage;
      ctx.drawImage=function(...args){mapImages.push(args.slice(1));return draw.apply(this,args);};
    }
    return el;
  }
  const root=element('modal');root.parentElement=element('outside');
  const control=id=>{if(!controls.has(id))controls.set(id,element(id,id==='sk-map'||id==='sk-result'));return controls.get(id);};
  globalThis.document={getElementById:control,createElement:()=>graphics.createCanvas(1,1)};
  globalThis.devicePixelRatio=1;globalThis.ResizeObserver=globalThis.MutationObserver=class{observe(){}disconnect(){}};
  globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=()=>{};
  openSkinStudio({project:source,textureImages:{normal:texture},layerId:'skirt_layer',animationId:'idle',time:0,
    modal(title,body,footer){
      for(const match of (body+footer).matchAll(/<[\w-]+\b[^>]*\bid="([^"]+)"[^>]*>/g)){
        const el=control(match[1]),value=match[0].match(/\bvalue="([^"]*)"/);if(value)el.value=value[1];
      }
      for(const match of body.matchAll(/<select\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g))control(match[1]).innerHTML=match[2];
    },closeDialog(){closed++;},toast(){},onReady:id=>ready.push(id),
    commit(label,change){result=structuredClone(source);change(result);assert.deepEqual(validateProject(result),[]);commits.push(label);return true;}});
  assert.equal(control('sk-layers').value,'skirt_layer');
  control('sk-bone').value='root';control('sk-bone').onchange();control('sk-erase').onclick();
  for(const [key,value] of [['radius',33],['power',64],['start',23],['end',81]]){control('sk-'+key).value=value;control('sk-'+key).oninput();}
  control('sk-axis').value='left';
  const map=control('sk-map'),event=(x,y,extra={})=>({clientX:x,clientY:y,pointerId:1,button:2,preventDefault(){},...extra});
  map.onwheel(event(200,200,{deltaY:-250}));map.onpointerdown(event(200,200));map.onpointermove(event(230,185));map.onpointerup(event(230,185,{type:'pointerup'}));
  const viewport=mapImages.at(-1).slice(),zoom=control('sk-scale').textContent;
  control('sk-batch').onclick();
  assert.equal(control('sk-layers').value,'skirt_layer');assert.equal(control('sk-moving').textContent,'衣摆骨骼');
  assert.equal(control('sk-bone').value,'root');assert.equal(control('sk-erase').getAttribute('aria-pressed'),'true');
  assert.equal(control('sk-radius').value,'33');assert.equal(control('sk-power').value,'64');
  assert.equal(control('sk-axis').value,'left');assert.equal(control('sk-start').value,'23');assert.equal(control('sk-end').value,'81');
  assert.equal(control('sk-scale').textContent,zoom);assert.deepEqual(mapImages.at(-1),viewport);
  assert.equal(commits.length,0);assert.match(control('sk-status').textContent,/2 个图层待应用/);
  control('sk-rows').value=10;control('sk-rows').onchange();control('sk-save').onclick();
  assert.equal(result.layers.find(l=>l.id==='skirt_layer').skin.rows,10);
  assert.equal(result.layers.find(l=>l.id==='hair_layer').skin.rows,8,'batch defaults on the first candidate were not overwritten by the next manual edit');
  assert.equal(commits.length,1);assert.equal(closed,1);assert.deepEqual(ready,['skirt_layer']);
});

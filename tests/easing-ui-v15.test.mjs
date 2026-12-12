import test from 'node:test';
import assert from 'node:assert/strict';
import {openEasingEditor,easingPreviewPoints} from '../dist/easing-ui.js';
import {curveTrackPoints} from '../dist/timeline.js';
import {samplePose} from '../dist/engine.js';
import {presetFixture} from './helpers/preset-fixture.mjs';

function fixture(keys,loop=false){return presetFixture({format:'atelier-motion',version:2,renderMode:'layers',id:'easing-curve-view',canvas:{width:32,height:32},textures:{},layers:[],appearances:{normal:{name:'默认'}},bones:[{id:'root',name:'Root',kind:'group',parent:null,x:0,y:0,tipX:0,tipY:10}],animations:[{id:'action',duration:1,loop,events:[],tracks:{root:keys}}]},'generic');}
function harness(t,options={}){
  const controls=new Map(),writes=[],messages=[];let closed=0,opened=0,allowed=true;
  function control(id){
    if(!controls.has(id)){
      const attributes=new Map();
      controls.set(id,{id,value:'',style:{},isConnected:true,disabled:false,hidden:false,textContent:'',
        get valueAsNumber(){return this.value===''?NaN:Number(this.value);},
        setAttribute:(name,value)=>attributes.set(name,value),getAttribute:name=>attributes.get(name),
        closest:()=>({classList:{add(){}}}),focus(){},setPointerCapture(){},releasePointerCapture(){},
        getBoundingClientRect:()=>({left:100,top:50,width:200,height:200})});
    }
    return controls.get(id);
  }
  const oldDocument=globalThis.document;
  globalThis.document={getElementById:control};t.after(()=>globalThis.document=oldDocument);
  function modal(title,body,footer){
    opened++;
    for(const m of (body+footer).matchAll(/\bid="([^"]+)"[^>]*(?:>)/g)){
      const el=control(m[1]),value=m[0].match(/\bvalue="([^"]*)"/);if(value)el.value=value[1];
    }
  }
  const result=openEasingEditor({easing:'bezier',curve:[.25,.1,.25,1],modal,closeModal(){closed++;control('easeEditor').isConnected=false;},toast:(...value)=>messages.push(value),canEdit:()=>allowed,
    onApply:values=>{writes.push(values);return options.accept??true;},...options});
  return {control,writes,messages,result,opened:()=>opened,closed:()=>closed,allow(value){allowed=value;},
    mode(value){control('easeMode').value=value;control('easeMode').onchange({target:control('easeMode')});},
    input(index,value){control('easeValue'+index).value=String(value);control('easeValue'+index).oninput();},
    down(index){control('easeHandle'+index).onpointerdown({button:0,pointerId:1,preventDefault(){}});},
    move(index,x,y){control('easeHandle'+index).onpointermove({pointerId:1,clientX:x,clientY:y});},
    up(index){control('easeHandle'+index).onpointerup({pointerId:1});},
    key(index,key,shiftKey=false){control('easeHandle'+index).onkeydown({key,shiftKey,preventDefault(){},stopPropagation(){}});}
  };
}

test('curve preview agrees with actual pose sampling, and hold boundaries are vertical at non-grid times',()=>{
  const keys=[{time:0,x:0,easing:'bezier',curve:[.42,0,.58,1]},{time:1,x:100}];
  const project=fixture(keys),a=project.animations[0],points=easingPreviewPoints('bezier',keys[0].curve,80);
  for(const [time,progress] of points)assert.ok(Math.abs(samplePose(project,a,time).root.x/100-progress)<1e-9);
  assert.deepEqual(easingPreviewPoints('step'),[[0,0],[1,0],[1,1]]);
  a.tracks.root=[{time:0,x:10,easing:'step'},{time:.413,x:80,easing:'linear'},{time:1,x:100}];
  const sampled=curveTrackPoints(project,a,'root','x');
  assert.deepEqual(sampled.filter(p=>p.time===.413),[{time:.413,value:10},{time:.413,value:80}]);
  assert.ok(sampled.filter(p=>p.time<.413).every(p=>p.value===10));
});

test('looping curve graph meets a duration key before the cycle wraps',()=>{
  const project=fixture([{time:0,x:0,easing:'step'},{time:1,x:100}],true);
  const points=curveTrackPoints(project,project.animations[0],'root','x');
  assert.deepEqual(points.filter(p=>p.time===1),[{time:1,value:0},{time:1,value:100}]);
  assert.equal(samplePose(project,'action',1).root.x,0,'the graph does not change runtime wrap behavior');
});

test('dragged handles remain draft-only, use plot coordinates and commit a copied curve exactly once',async t=>{
  const ui=harness(t);ui.down(0);ui.move(0,180,110);ui.up(0);
  assert.equal(ui.control('easeValue0').value,'0.4');assert.equal(ui.control('easeValue1').value,'0.7');
  assert.equal(ui.writes.length,0);await ui.control('easeApply').onclick();
  assert.deepEqual(ui.writes,[{easing:'bezier',curve:[.4,.7,.25,1]}]);assert.equal(ui.closed(),1);
});

test('pointer cancellation restores both controls and keyboard nudges use bounded normalized units',t=>{
  const ui=harness(t);ui.down(1);ui.move(1,1000,-500);ui.control('easeHandle1').onpointercancel();
  assert.equal(ui.control('easeValue2').value,'0.25');assert.equal(ui.control('easeValue3').value,'1');
  ui.key(0,'ArrowRight');ui.key(0,'ArrowDown',true);
  assert.equal(ui.control('easeValue0').value,'0.26');assert.equal(ui.control('easeValue1').value,'0');
  ui.key(0,'ArrowDown');assert.equal(ui.control('easeValue1').value,'0');
  ui.control('easeCancel').onclick();assert.equal(ui.writes.length,0);assert.equal(ui.closed(),1);
});

test('invalid numeric edits cannot submit, and choosing a preset clears invalid state',async t=>{
  const ui=harness(t);ui.input(0,'');assert.equal(ui.control('easeApply').disabled,true);
  await ui.control('easeApply').onclick();assert.equal(ui.writes.length,0);
  ui.control('easePreset_ease_out').onclick();assert.equal(ui.control('easeValue0').getAttribute('aria-invalid'),'false');
  await ui.control('easeApply').onclick();assert.deepEqual(ui.writes,[{easing:'bezier',curve:[0,0,.58,1]}]);
});

test('hold mode has no hidden curve payload and disables its inapplicable controls',async t=>{
  const ui=harness(t);ui.mode('step');assert.equal(ui.control('easeControls').disabled,true);
  assert.equal(ui.control('easeHandle0').hidden,true);assert.equal(ui.control('easeCurve').getAttribute('points'),'0,100 100,100 100,0');
  await ui.control('easeApply').onclick();assert.deepEqual(ui.writes,[{easing:'step'}]);
});

test('edit permission is checked on open, drag and submit; failed apply keeps the draft visible',async t=>{
  const ui=harness(t,{accept:false});await ui.control('easeApply').onclick();assert.equal(ui.closed(),0);
  ui.allow(false);await ui.control('easeApply').onclick();assert.equal(ui.writes.length,1);assert.equal(ui.control('easeError').hidden,false);
  ui.down(0);ui.move(0,250,50);assert.equal(ui.control('easeValue0').value,'0.25');
});

test('readonly requests do not open an editor or call an apply callback',t=>{
  const ui=harness(t,{canEdit:()=>false});assert.equal(ui.result,false);assert.equal(ui.opened(),0);assert.equal(ui.writes.length,0);assert.equal(ui.messages.length,1);
});

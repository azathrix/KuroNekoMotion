import test from 'node:test';
import assert from 'node:assert/strict';
import {createTimeline,curveValue,curveDomain,formatCurveValue,dragCurveValue} from '../dist/timeline.js';
import {tangentSegments,tangentMode,setTangentMode,dragTangent} from '../dist/timeline-curves.js';
import {comparisonOffsets,shiftedComparisonValue} from '../dist/curve-comparison.js';
import {evaluateEasing,validCurve} from '../dist/easing.js';
import {applyEdit} from '../dist/engine.js';
import {presetFixture} from './helpers/preset-fixture.mjs';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} ~= ${b}`);
test('curve defaults preserve neutral scale and opacity, including an explicit zero alpha',()=>{
  for(const channel of ['sx','sy','opacity']){
    assert.equal(curveValue({},channel),1);
    assert.equal(curveValue(undefined,channel),1);
    assert.equal(curveValue({[channel]:NaN},channel),1);
  }
  assert.equal(curveValue({opacity:0},'opacity'),0);
  for(const channel of ['rotation','x','y'])assert.equal(curveValue({},channel),0);
});
test('small fractional curves auto-fit while old angular and translation domains retain their ranges',()=>{
  for(const channel of ['sx','sy','opacity']){
    const {mid,scale}=curveDomain([.99,1],channel);
    near(mid,.995);near(scale,.0135);
    assert.ok(.01/scale*100>70);
    assert.ok(curveDomain([1,1],channel).scale>0);
    assert.ok(Number.isFinite(curveDomain([],channel).scale));
  }
  assert.equal(curveDomain([0,1],'rotation').scale,10);
  assert.equal(curveDomain([0,1],'x').scale,20);
  assert.equal(curveDomain([0,1],'y').scale,20);
  near(curveDomain([.001,100],'sx').scale,99.999*1.35);
});
test('curve labels use multiplication and percent units with enough fractional precision',()=>{
  assert.equal(formatCurveValue(.001,'sx'),'0.001×');
  assert.equal(formatCurveValue(1.25,'sy'),'1.25×');
  assert.equal(formatCurveValue(.125,'opacity'),'12.5%');
  assert.equal(formatCurveValue(0,'opacity'),'0%');
  assert.equal(formatCurveValue(undefined,'opacity'),'100%');
  assert.equal(formatCurveValue(21.124,'rotation'),'21.12°');
  assert.equal(formatCurveValue(-3.126,'x'),'-3.13 px');
});
test('curve dragging clamps fractional channels and preserves existing translation and rotation behavior',()=>{
  assert.equal(dragCurveValue({},'opacity',80,1,100),.2);
  assert.equal(dragCurveValue({opacity:0},'opacity',20,1,100),0);
  assert.equal(dragCurveValue({},'opacity',-100,1,100),1);
  for(const channel of ['sx','sy']){
    assert.equal(dragCurveValue({},channel,1000,1,100),.001);
    assert.equal(dragCurveValue({},channel,-10000,1,100),100);
    assert.equal(dragCurveValue({},channel,10,.01,100),.999);
  }
  assert.equal(dragCurveValue({rotation:10},'rotation',40,10,100),6);
  assert.equal(dragCurveValue({x:12},'x',40,20,100),4);
  assert.equal(dragCurveValue({},'y',40,20,100),-8);
});

// Exercise real timeline listeners. These lightweight elements only provide the DOM
// surfaces the controller uses, so no browser or duplicated gesture logic is needed.
function harness(t){
  let project=presetFixture({format:'atelier-motion',version:2,renderMode:'layers',id:'curves',canvas:{width:64,height:64},
    textures:{t:{src:'test.png',width:12,height:12}},appearances:{normal:{texture:'t'}},
    bones:[{id:'root',name:'光环',kind:'sprite',parent:null,x:10,y:10,tipX:20,tipY:10}],
    layers:[{id:'sprite',bone:'root',z:0,texture:'t',x:4,y:4,width:12,height:12,rect:{x:0,y:0,width:12,height:12}}],
    animations:[{id:'pulse',duration:1,loop:false,events:[],tracks:{root:[{time:0},{time:1}]}}]},'effect');
  const elements=new Map(),events=new Map(),writes=[],optionNodes=['sx','sy','opacity'].map(value=>({value,disabled:false}));
  let keys=[],lanes=[],toolbar='';
  function element(id=''){
    let html='';const classes=new Set();
    return {id,dataset:{},style:{},value:'',clientWidth:800,scrollTop:0,scrollLeft:0,
      classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);},contains:name=>classes.has(name)},
      addEventListener(type,fn){this['on'+type]=fn;},setAttribute(){},insertBefore(){},
      get innerHTML(){return html;},set innerHTML(value){html=value;if(!id)toolbar=value;if(id==='timelineTracks')parse(value);},
      querySelectorAll(selector){
        if(id==='channel')return optionNodes;
        if(selector==='.picked')return keys.filter(k=>k.classList.contains('picked'));
        if(selector==='.t-key')return keys;
        return [];
      },
      getBoundingClientRect(){return {left:0,top:0,right:800,bottom:100,width:800,height:100};}
    };
  }
  const control=id=>{if(!elements.has(id))elements.set(id,element(id));return elements.get(id);};
  function parse(html){
    keys=[];lanes=[];
    for(const match of html.matchAll(/<div class="t-lane" data-bid="([^"]+)"(?: data-scale="([^"]+)")?>([\s\S]*?)<\/div><\/div>/g)){
      const lane=element('lane');lane.dataset={bid:match[1],scale:match[2]};lane.hasAttribute=()=>false;lanes.push(lane);
      for(const found of match[3].matchAll(/<button class="t-key ([^"]*)" style="left:([^;]+);top:([^%]+)%" data-ki="(\d+)"/g)){
        const key=element('key');key.style={left:found[2],top:found[3]+'%'};key.dataset.ki=found[4];
        for(const c of found[1].split(' '))if(c)key.classList.toggle(c,true);
        key.closest=s=>s==='.t-lane'||s==='[data-bid]'?lane:s==='[data-ki]'?key:null;
        keys.push(key);
      }
    }
  }
  const oldDocument=globalThis.document,oldWindow=globalThis.window;
  globalThis.document={getElementById:control,createElement:()=>element(),addEventListener:(type,fn)=>events.set(type,fn)};
  globalThis.window={addEventListener(){}};
  t.after(()=>{globalThis.document=oldDocument;globalThis.window=oldWindow;});
  const state={playing:false,timeline:'curves',time:0,revision:0,selected:'root',stage:'animate'};
  let timeline;
  const refresh=()=>{timeline.prepare();timeline.render();};
  timeline=createTimeline({state,project:()=>project,clip:()=>project.animations[0],seek:time=>{state.time=time;},refresh,
    updateTransport(){},edit(){},commit(){},commands(edits){writes.push(edits);project=applyEdit(project,{type:'batch',edits});},
    toast(){},modal(){},closeDialog(){},rig(){},onDrag(){},insert(){}});
  refresh();
  return {state,timeline,control,writes,getProject:()=>project,toolbar:()=>toolbar,
    choose(value){control('channel').value=value;control('channel').onchange({target:control('channel')});},
    start(){const key=keys[0];assert.ok(key);control('timelineTracks').onpointerdown({target:key,button:0,clientX:0,clientY:50,preventDefault(){}});return key;},
    move(dy,dx=0){events.get('pointermove')({clientX:dx,clientY:50+dy});},
    finish(){events.get('pointerup')();},options:optionNodes,
    html:()=>control('timelineTracks').innerHTML,lanes:()=>lanes};
}

test('timeline exposes all curve channels, renders a neutral scale at 1× and edits opacity through pointer gestures',t=>{
  const ui=harness(t);
  for(const channel of ['sx','sy','opacity'])assert.ok(ui.toolbar().includes(`value="${channel}"`));
  ui.choose('sx');assert.match(ui.html(),/1×/);
  // The spatial preset parent is displayed before its animated child.
  assert.ok(+ui.lanes().find(lane=>lane.dataset.bid==='root').dataset.scale<1);
  ui.choose('opacity');assert.match(ui.html(),/100%/);
  ui.start();ui.move(25);
  assert.equal(ui.control('keyStats').textContent,'75%');
  ui.finish();
  assert.equal(ui.writes[0][0].opacity,.75);
  assert.equal(ui.getProject().animations[0].tracks.root[0].opacity,.75);
  assert.equal(ui.getProject().animations[0].tracks.root[0].rotation,0);
  assert.equal(ui.getProject().animations[0].tracks.root[0].easing,'linear');
});
test('drag bounds keep key previews aligned with the clamped value and permit fully transparent keys',t=>{
  const ui=harness(t);ui.choose('opacity');const key=ui.start();
  ui.move(-500);assert.equal(ui.control('keyStats').textContent,'100%');assert.equal(key.style.top,'50%');
  ui.move(500);assert.equal(ui.control('keyStats').textContent,'0%');ui.finish();
  assert.equal(ui.writes[0][0].opacity,0);
  assert.match(ui.html(),/0%/);
  ui.choose('sx');ui.start();ui.move(1000);ui.finish();
  assert.equal(ui.writes[1][0].sx,.001);
});
test('changing channel during an active gesture cancels it and preserves the newly selected channel',t=>{
  const ui=harness(t);ui.choose('sx');ui.start();ui.move(25);ui.choose('opacity');ui.finish();
  assert.equal(ui.writes.length,0);assert.equal(ui.control('channel').value,'opacity');
  assert.match(ui.html(),/100%/);
});
test('retired single-image documents cannot be written through timeline gestures',t=>{
  const ui=harness(t);const project=ui.getProject();project.renderMode='mesh';project.version=1;project.mesh={vertices:[],triangles:[]};
  const before=structuredClone(project);
  ui.choose('sx');assert.equal(ui.control('channel').value,'rotation');
  assert.ok(ui.options.every(option=>option.disabled));
  ui.choose('x');ui.start();ui.move(25);assert.throws(()=>ui.finish(),/只支持当前预设格式|旧工程/);
  assert.equal(ui.writes[0][0].x,-5);
  assert.deepEqual(ui.getProject(),before,'a rejected write must retain the original document');
});


const scalar=k=>k.value;
test('aligned Bezier tangents share a physical derivative across unequal time and value intervals',()=>{
  const keys=[{time:0,value:0},{time:.4,value:2},{time:1,value:8}];
  const base=tangentSegments(keys,1,scalar);
  const aligned=setTangentMode(base,'aligned');
  assert.equal(tangentMode(aligned),'aligned');
  const estimate=({from,to,a,b,curve},edge)=>{
    const dt=1e-6,mode={easing:'bezier',curve},u=dt/(to.time-from.time);
    return (b-a)*(edge==='out'?evaluateEasing(mode,u):1-evaluateEasing(mode,1-u))/dt;
  };
  assert.ok(Math.abs(estimate(aligned[0],'in')-estimate(aligned[1],'out'))<.001);
  const dragged=dragTangent(aligned,'in',.075,-.2,'aligned');
  assert.notDeepEqual(dragged.map(s=>s.curve),aligned.map(s=>s.curve));
  assert.equal(tangentMode(dragged),'aligned');
  assert.ok(dragged.every(s=>validCurve(s.curve)));
  const broken=dragTangent(aligned,'out',.05,-1,'broken');
  assert.deepEqual(broken[0],aligned[0]);
  assert.notDeepEqual(broken[1].curve,aligned[1].curve);
  assert.equal(tangentMode(broken),'broken');
  assert.ok(keys.every(k=>!k.curve));
});

test('horizontal tangents preserve the opposite handles and skip holds and angle seams',()=>{
  const keys=[{time:0,value:0,easing:'bezier',curve:[.4,.3,1,1]},{time:.6,value:50},{time:1,value:40}];
  const base=tangentSegments(keys,1,scalar);
  const flat=setTangentMode(base,'flat');
  assert.equal(tangentMode(flat),'flat');
  assert.deepEqual(flat[0].curve.slice(0,2),[.4,.3]);
  assert.deepEqual(flat[1].curve.slice(2),[2/3,2/3]);
  assert.equal(dragTangent(flat,'in',-.3,10,'flat')[0].curve[3],1);
  assert.equal(tangentMode(setTangentMode(base,'aligned')),'flat','an extremum cannot share a nonzero slope');
  assert.deepEqual(tangentSegments([{...keys[0],easing:'step'},...keys.slice(1)],1,scalar).map(s=>s.side),['out']);
  assert.deepEqual(tangentSegments([{time:0,value:175},{time:1,value:-175}],0,scalar,'rotation'),[]);
});


test('a mixed curve selection bounds common value offsets per axis without shrinking spacing',()=>{
  const opacity={unit:'%',field:'opacity'};
  const scale={unit:'×',field:'sx'};
  const rate={unit:'个/秒',field:'emitter.rate',property:true,bounds:[0,240]};
  const records=[
    {c:opacity,key:{opacity:.2}},{c:opacity,key:{opacity:.8}},
    {c:scale,key:{sx:.01}},{c:scale,key:{sx:1}},
    {c:rate,key:{value:30}},{c:rate,key:{value:237}}
  ];
  const offsets=comparisonOffsets(records,unit=>unit==='×'?-.5:10);
  near(offsets.get('%'),.2);
  near(offsets.get('×'),-.009);
  near(offsets.get('个/秒'),3);
  const values=records.map(({c,key})=>shiftedComparisonValue(c,key,offsets.get(c.unit)));
  near(values[1]-values[0],.6);
  near(values[3]-values[2],.99);
  near(values[5]-values[4],207);
  assert.equal(values[1],1);
  assert.equal(values[2],.001);
  assert.equal(values[5],240);
});

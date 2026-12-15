import test from 'node:test';
import assert from 'node:assert/strict';
import {createFxDesk} from '../dist/fx-desk.js';
import {fxPresets,attachFx} from '../dist/fx-presets.js';
import {newAsset} from '../dist/asset-model.js';
import {validateProject,sampleEffects} from '../dist/engine.js';

// Real controller callbacks, edit transactions and particle sampler, with only
// the small DOM surface replaced. No second particle or creation implementation.
function harness(t){
  let project=newAsset('effect','通用特效',640,360),closed=0,body='',footer='';
  const state={selected:'root',time:0,revision:0,right:'properties'},controls=new Map(),messages=[],writes=[];
  let typeButtons=[],sections=[];
  function element(id=''){
    const attributes=new Map(),classes=new Set();
    return {id,value:'',type:'',dataset:{},isConnected:true,hidden:false,disabled:false,innerHTML:'',textContent:'',scrollTop:0,
      get valueAsNumber(){return this.value===''?NaN:Number(this.value);},
      setAttribute:(name,value)=>attributes.set(name,value),getAttribute:name=>attributes.get(name),
      classList:{add:name=>classes.add(name),toggle(name,value){value?classes.add(name):classes.delete(name);},contains:name=>classes.has(name)},
      closest:()=>host,
      querySelectorAll(selector){
        if(selector==='[data-fx-kind]')return typeButtons;
        if(selector==='[data-fx-section]')return sections;
        if(selector==='[id^="fx-param-"]')return [...controls.values()].filter(v=>v.id.startsWith('fx-param-'));
        return [];
      }};
  }
  const host=element('modal'),control=id=>{if(!controls.has(id))controls.set(id,element(id));return controls.get(id);};
  function parse(html){
    for(const match of html.matchAll(/\bid="([^"]+)"[^>]*>/g)){
      const el=control(match[1]),value=match[0].match(/\bvalue="([^"]*)"/),type=match[0].match(/\btype="([^"]*)"/);
      if(value)el.value=value[1];if(type)el.type=type[1];
    }
    for(const match of html.matchAll(/<select\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)){
      control(match[1]).innerHTML=match[2];
      control(match[1]).value=(match[2].match(/value="([^"]+)" selected/)||match[2].match(/value="([^"]+)"/)||[])[1]||'';
    }
    typeButtons=[...html.matchAll(/data-fx-kind="([^"]+)"/g)].map(m=>{const el=element();el.dataset.fxKind=m[1];return el;});
    sections=[...html.matchAll(/data-fx-section="([^"]+)"/g)].map(m=>{const el=element();el.dataset.fxSection=m[1];return el;});
  }
  const oldDocument=globalThis.document;
  globalThis.document={getElementById:control};t.after(()=>globalThis.document=oldDocument);
  const desk=createFxDesk({project:()=>project,state,animation:()=>project.animations[0],
    commit(label,fn){
      const next=structuredClone(project);
      try{fn(next);const errors=validateProject(next);if(errors.length)throw Error(errors[0]);project=next;state.revision++;writes.push(label);return true;}
      catch(e){messages.push(e.message);return false;}
    },refresh(){},modal(title,html,buttons){host.isConnected=true;body=html;footer=buttons;parse(body+footer);},
    closeDialog(){closed++;host.isConnected=false;},toast:message=>messages.push(message),stop(){},focus:id=>state.selected=id,fit(){},openLegacy(){},beginProjectLoad(){},replaceProject(){}});
  return {desk,state,control,host,writes,messages,project:()=>project,closed:()=>closed,body:()=>body,
    chooseKind(kind){typeButtons.find(el=>el.dataset.fxKind===kind).onclick();},
    chooseTemplate(value){control('fxTemplate').value=value;control('fxTemplate').onchange();},
    change(id,value){control(id).value=String(value);control(id).onchange();},
    panel(id){const node=project.bones.find(n=>n.id===id),a=project.animations[0];const html=desk.panelHTML(node,a);parse(html);desk.bindPanel(host,node,a);return html;}};
}

test('generic templates create the same emitter and trail contracts without image resources',()=>{
  const p=newAsset('effect','空白特效',320,240,undefined,{rootKind:'group'}),a=p.animations[0],before=structuredClone(fxPresets);
  const emitter=attachFx(p,a.id,'emitter','root',160,120);
  a.effects={[emitter.id]:[{start:0,end:2}]};
  assert.deepEqual(validateProject(p),[]);assert.equal(emitter.kind,'emitter');
  assert.equal(emitter.emitter.shape,'circle');assert.equal(emitter.emitter.color,'#ffffff');
  assert.equal(emitter.emitter.space,'asset');assert.equal(Object.keys(p.textures).length,0);
  const frame=sampleEffects(p,a.id,.2);assert.equal(frame.particles.length,5);
  assert.ok(frame.particles.every(v=>v.size===8&&v.color.slice(0,3).every(c=>c===1)));
  const trail=attachFx(p,a.id,'trail','root',210,120);
  a.effects[trail.id]=[{start:0,end:2}];a.tracks.root=[{time:0,rotation:0},{time:1,rotation:90}];
  assert.deepEqual(validateProject(p),[]);assert.equal(trail.kind,'trail');
  assert.equal(sampleEffects(p,a.id,.2).ribbons.length,1);
  emitter.emitter.color='#ff0000';trail.trail.width=80;
  assert.deepEqual(fxPresets,before,'editing an instance never changes a template');
});

test('add dialog starts with generic emitter; templates are optional and filtered by node kind',t=>{
  const ui=harness(t);ui.desk.addDialog();
  assert.equal(ui.project().bones[0].kind,'node');
  assert.equal(ui.control('fxX').valueAsNumber,320);assert.equal(ui.control('fxY').valueAsNumber,180);
  assert.equal(ui.control('fxTemplate').value,'emitter');assert.match(ui.control('fxTemplate').innerHTML,/通用参数/);
  assert.match(ui.control('fxTemplate').innerHTML,/value="spark"/);assert.doesNotMatch(ui.control('fxTemplate').innerHTML,/value="slash"/);
  assert.equal(ui.writes.length,0);ui.chooseKind('trail');
  assert.equal(ui.control('fxTemplate').value,'trail');assert.match(ui.control('fxTemplate').innerHTML,/value="slash"/);
  assert.doesNotMatch(ui.control('fxTemplate').innerHTML,/value="ember"/);
  ui.control('fxCancel').onclick();assert.equal(ui.closed(),1);assert.equal(ui.writes.length,0);
});

test('creation records one undoable node plus its current action window and it actually emits',t=>{
  const ui=harness(t);ui.state.time=.4;ui.desk.addDialog();
  ui.change('fxEnd',1.2);ui.control('fxCreate').onclick();
  assert.equal(ui.writes.length,1);assert.equal(ui.closed(),1);
  const node=ui.project().bones.find(n=>n.id===ui.state.selected),a=ui.project().animations[0];
  assert.equal(node.kind,'emitter');assert.deepEqual(a.effects[node.id],[{start:.4,end:1.2}]);
  assert.equal(sampleEffects(ui.project(),a.id,.399).particles.length,0);
  assert.ok(sampleEffects(ui.project(),a.id,.6).particles.length>0);
});

test('optional styles preserve a manually placed emitter, and a generic trail follows authored movement',t=>{
  const ui=harness(t);ui.desk.addDialog();ui.change('fxX',271);ui.change('fxY',117);ui.change('fxEnd',1.3);
  ui.chooseTemplate('spark');assert.equal(ui.control('fxX').value,'271');assert.equal(ui.control('fxEnd').value,'1.3');
  ui.chooseKind('trail');assert.equal(ui.control('fxTemplate').value,'trail');assert.equal(ui.control('fxX').value,'271');
  ui.control('fxCreate').onclick();const a=ui.project().animations[0],node=ui.project().bones.at(-1);
  assert.equal(node.kind,'trail');assert.equal(node.x,271);assert.equal(node.y,117);
  a.tracks[node.id]=[{time:0,x:0},{time:1,x:90}];
  assert.deepEqual(validateProject(ui.project()),[]);
  assert.ok(sampleEffects(ui.project(),a.id,.5).ribbons.length>0);
});

test('locked parents and expired creation dialogs cannot write even through retained callbacks',t=>{
  const ui=harness(t);ui.project().bones[0].locked=true;ui.desk.addDialog();
  assert.equal(ui.control('fxCreate').disabled,true);assert.equal(ui.control('fxCreateError').hidden,false);
  ui.control('fxCreate').onclick();assert.equal(ui.writes.length,0);
  ui.project().bones[0].locked=false;ui.desk.addDialog();ui.state.revision++;ui.control('fxCreate').onclick();
  assert.equal(ui.writes.length,0);assert.match(ui.messages.at(-1),/已改变/);
  ui.desk.addDialog();ui.control('fxCancel').onclick();ui.control('fxCreate').onclick();assert.equal(ui.writes.length,0);
});

test('inherited effects show their values without offering local timing or key authoring',t=>{
  const ui=harness(t),p=ui.project(),clip=p.animations[0];
  const desk=createFxDesk({onAnimateProperty(){assert.fail('read-only effects cannot create tracks');}});
  for(const kind of ['emitter','trail']){
    const source=attachFx(p,clip.id,kind,'root',160,120);
    const local=desk.panelHTML(source,clip);
    assert.match(local,/data-fx-animate/);assert.match(local,/fxAddWindow/);
    const inherited={...source,instanceOwner:'owner',locked:false};
    const html=desk.panelHTML(inherited,clip);
    assert.match(html,/<fieldset disabled>/);assert.match(html,/fx-param-life/);
    assert.doesNotMatch(html,/fxAddWindow|fxOpenProperties|data-fx-animate|尚未启用/);
    desk.bindPanel(ui.host,inherited,clip);
    assert.equal(ui.control('fx-param-life').onchange,undefined);
  }
});

test('parameter modules edit the real emitter, distinguish the two supported spaces and reject invalid transactions',t=>{
  const ui=harness(t);ui.desk.addDialog();ui.control('fxCreate').onclick();const id=ui.state.selected,html=ui.panel(id);
  for(const section of ['basic','emission','motion','appearance','atlas'])assert.match(html,new RegExp('data-fx-section="'+section+'"'));
  assert.match(html,/class="fx-schedule".*发射时段/s);
  assert.doesNotMatch(html,/fx-note|fx-module-note|动作时段/);
  assert.match(ui.control('fx-param-space').innerHTML,/预设空间 · 脱离发射点/);
  assert.match(ui.control('fx-param-space').innerHTML,/节点空间 · 跟随挂点/);assert.doesNotMatch(ui.control('fx-param-space').innerHTML,/value="world"/);
  ui.change('fx-param-rate',45);ui.change('fx-param-space','local');
  let node=ui.project().bones.find(n=>n.id===id);assert.equal(node.emitter.rate,45);assert.equal(node.emitter.space,'local');
  const previous=structuredClone(ui.project()),count=ui.writes.length;ui.change('fx-param-life',-1);
  assert.deepEqual(ui.project(),previous);assert.equal(ui.writes.length,count);assert.ok(ui.messages.length>0);
});

test('recording routes only registered trail fields to the current property track',t=>{
  const ui=harness(t);
  ui.desk.addDialog('trail');ui.control('fxCreate').onclick();
  const id=ui.state.selected;
  const baseWidth=ui.project().bones.find(n=>n.id===id).trail.width;
  Object.assign(ui.state,{autoKey:true,stage:'animate',time:.5});
  const html=ui.panel(id);
  assert.match(html,/data-fx-record="trail.width"[^>]*id="fx-param-width"/);
  assert.doesNotMatch(html,/data-fx-record="trail.(life|samples)"/);
  assert.equal(ui.control('fx-param-life').step,'any');
  ui.change('fx-param-life',.345);
  ui.change('fx-param-samples',36);
  ui.change('fx-param-width',52.5);
  const p=ui.project(),node=p.bones.find(n=>n.id===id),clip=p.animations[0];
  assert.equal(node.trail.life,.345);
  assert.equal(node.trail.samples,36);
  assert.equal(node.trail.width,baseWidth);
  assert.deepEqual(clip.propertyTracks[id],{'trail.width':[{time:.5,value:52.5}]});
});

test('sampling interval fields sort changed starts and preserve optional cutoffs',t=>{
  const ui=harness(t);
  ui.desk.addDialog('trail');ui.control('fxCreate').onclick();
  const id=ui.state.selected;
  ui.project().animations[0].effects[id]=[{start:.1,end:.8,cutoff:.91},{start:.2,end:.4}];
  const html=ui.panel(id);
  assert.match(html,/class="fx-schedule".*拖尾采样时段/s);
  assert.match(html,/id="fx-cutoff-0"/);
  assert.doesNotMatch(html,/id="fx-cutoff-1"/);
  ui.change('fx-start-0',.345);
  assert.deepEqual(ui.project().animations[0].effects[id],[{start:.2,end:.4},{start:.345,end:.8,cutoff:.91}]);
  ui.panel(id);
  ui.change('fx-end-1',.95);
  assert.equal(ui.project().animations[0].effects[id][1].end,.8);
  assert.match(ui.messages.at(-1),/开始 ≤ 停止 ≤ 截断/);
});

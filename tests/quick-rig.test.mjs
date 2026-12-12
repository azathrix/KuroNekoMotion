import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSourceLayerProject} from '../dist/source-layers.js';
import {getLayerCorners,validateProject} from '../dist/engine.js';
import {inferRigRole,rigAxis,quickRigRows,planQuickRig,suggestRig} from '../dist/quick-rig.js';
import {addImageNode,addNode} from '../dist/asset-model.js';

function fixture(){
  const p=createSourceLayerProject({src:'test.png',width:200,height:400});
  const source=p.layers[0];
  for(const [name,x,y,width,height] of [['Torso',70,40,60,90],['右上臂',130,50,20,60],['Forearm_R',130,102,20,70],['右手',130,162,20,30],['帽子',70,4,60,20]]){
    const id='part_'+p.layers.length,bone=id+'_joint';
    p.layers.push({...source,x,y,width,height,id,name,bone,rect:{x,y,width,height}});
    p.bones.push({id:bone,kind:'bone',x,y,tipX:x+1,tipY:y+1,name:name+' · 关节待校准',parent:'root'});
  }
  source.visible=false;
  return p;
}
const joint=(p,part)=>p.bones.find(b=>b.id==='part_'+part+'_joint');
test('common CJK and English labels work without guessing the side of a limb',()=>{
  for(const [n,k] of [['前臂','custom'],['LeftUpperArm','arm_l'],['右前臂与手','fore_r'],['左上臂','arm_l'],['right shin','shin_r'],['left_hand.png','hand_l'],['Foot.R','foot_r'],['头纱','hair'],['头部','head']])assert.equal(inferRigRole(n),k);
});
test('visible axis follows a padded diagonal rather than the crop boundary',()=>{
  const pts=Array.from({length:70},(_,i)=>({x:10+i,y:30+i}));
  const axis=rigAxis({x:0,y:0,width:300,height:300},'arm_r',pts);
  assert.ok(axis.x<20&&axis.tipX>65);
  assert.equal(axis.tipY-axis.y,axis.tipX-axis.x);
});
test('infer a complete parent chain, preserve geometry and avoid mutating source data',()=>{
  const p=fixture(),unchanged=structuredClone(p),rows=quickRigRows(p);
  assert.equal(rows.length,5);
  const plan=planQuickRig(p,rows),next={...p,...plan};
  assert.equal(rows.filter(r=>r.checked).length,4);
  assert.equal(joint(plan,2).parent,joint(plan,1).id);
  assert.equal(joint(plan,3).parent,joint(plan,2).id);
  assert.equal(joint(plan,4).parent,joint(plan,3).id);
  assert.equal(joint(plan,3).x,joint(plan,2).tipX);
  assert.equal(joint(plan,3).y,joint(plan,2).tipY);
  assert.deepEqual(p,unchanged);
  assert.deepEqual(joint(next,5),joint(p,5));
  assert.deepEqual(next.bones.find(b=>b.id==='source_image'),p.bones.find(b=>b.id==='source_image'));
  for(const l of p.layers)assert.deepEqual(getLayerCorners(next,{},l.id),getLayerCorners(p,{},l.id));
  assert.deepEqual(validateProject(next),[]);
  assert.ok(quickRigRows(next).every(r=>!r.checked));
});
test('shared root stays unchanged and a single imported part gets its own bone',()=>{
  const p=fixture();
  p.layers[2].bone='root';p.layers[3].bone='root';
  const rows=quickRigRows(p);
  for(const r of rows)r.checked=r.layerId==='part_2';
  const plan=planQuickRig(p,suggestRig(rows));
  assert.equal(plan.bones.length,p.bones.length+1);
  assert.deepEqual(plan.bones[0],p.bones[0]);
  assert.notEqual(plan.layers[2].bone,'root');
  assert.equal(plan.layers[3].bone,'root');
});
test('source Node2D and Sprite2D stay typed nodes; binding adds a real bone only after an image is separated',()=>{
  const p=createSourceLayerProject({src:'test.png',width:200,height:400});
  const initial=quickRigRows(p)[0];
  assert.equal(initial.existing,false);assert.equal(initial.reason,'请先拆层');
  p.layers[0].name='头部';
  addImageNode(p,'root',{src:'backdrop.png',name:'背景',width:50,height:80},150,300);
  const before=structuredClone(p),rows=quickRigRows(p),head=rows.find(r=>r.layerId==='source');
  assert.equal(head.existing,false);assert.equal(head.checked,true);assert.equal(head.baseParent,'source_image');
  const plan=planQuickRig(p,rows),next={...p,...plan},bone=next.bones.find(n=>n.id===head.id);
  assert.equal(bone.kind,'bone');assert.equal(bone.parent,'source_image');
  assert.equal(next.layers[0].bone,bone.id);assert.deepEqual(next.bones.slice(0,p.bones.length),p.bones);
  assert.deepEqual(next.animations,p.animations);assert.deepEqual(p,before);
  for(const l of p.layers)assert.deepEqual(getLayerCorners(next,{},l.id),getLayerCorners(p,{},l.id));
  assert.deepEqual(validateProject(next),[]);
});
test('a Sprite2D with authored motion is not repurposed or silently detached during automatic binding',()=>{
  const p=createSourceLayerProject({src:'test.png',width:200,height:400});p.layers[0].name='头部';
  addImageNode(p,'root',{src:'body.png',name:'躯干',width:50,height:80},150,300);
  p.animations[0].tracks.source_image=[{time:0,rotation:4},{time:1,rotation:7}];
  const before=structuredClone(p),rows=quickRigRows(p),source=rows.find(r=>r.layerId==='source');
  assert.equal(source.reason,'已有动作或约束');assert.equal(source.checked,false);
  source.checked=true;assert.throws(()=>planQuickRig(p,rows),/锁定或不可用/);assert.deepEqual(p,before);
});
test('detect numeric, missing parent and cycle errors before touching an existing bone',()=>{
  const p=fixture(),rows=quickRigRows(p);
  rows[0].draft.parent=rows[3].id;
  assert.throws(()=>planQuickRig(p,rows),/循环/);
  rows[0].draft.parent='none';assert.throws(()=>planQuickRig(p,rows),/父骨骼/);
  rows[0].draft.x=NaN;assert.throws(()=>planQuickRig(p,rows),/坐标/);
});
test('protect the bundled example and animated ancestors, allow unrelated custom parts',()=>{
  const demo=JSON.parse(readFileSync(new URL('../dist/assets/layered/project.json',import.meta.url)));
  assert.ok(quickRigRows(demo).every(r=>r.reason&&!r.checked));
  const p=fixture();
  p.animations[0].tracks[joint(p,2).id]=[{time:0,rotation:4}];
  joint(p,2).parent=joint(p,1).id;p.layers[3].locked=true;
  const rows=quickRigRows(p);
  assert.ok(rows.slice(0,3).every(r=>r.reason&&!r.checked));
  assert.ok(rows[3].checked);
  const result=planQuickRig(p,rows);
  assert.deepEqual(result.bones.slice(0,5),p.bones.slice(0,5));
  rows[0].checked=true;assert.throws(()=>planQuickRig(p,rows));
});

test('source joints already positioned by hand remain opt-in and keep their coordinates',()=>{
  const p=fixture(),arm=joint(p,2);
  arm.name='右上臂';arm.x=133.125;
  const rows=quickRigRows(p),row=rows[1];
  assert.ok(!row.checked);
  assert.equal(row.draft.x,133.125);
  row.checked=true;
  assert.equal(joint(planQuickRig(p,suggestRig(rows)),2).x,133.125);
});

test('automatic parent suggestions and new bones stay inside each independent preset skin domain',()=>{
  const p=createSourceLayerProject({src:'test.png',width:200,height:400});p.layers[0].visible=false;
  for(const id of ['first','second']){
    const root=addNode(p,'group','root',id,id,100,200);
    root.preset={type:'generic',appearance:'normal',appearances:{normal:{name:'Default',texture:null}}};
    for(const [name,x,y] of [['躯干',90,100],['右前臂',120,170]]){
      addImageNode(p,root.id,{src:'part.png',width:20,height:50,name},x,y);
      p.layers.at(-1).appearanceRoot=root.id;
    }
  }
  const before=structuredClone(p),rows=quickRigRows(p),plan=planQuickRig(p,rows),next={...p,...plan};
  for(const id of ['first','second']){
    const body=rows.find(row=>row.appearanceRoot===id&&row.role==='body'),arm=rows.find(row=>row.appearanceRoot===id&&row.role==='fore_r');
    assert.equal(arm.draft.parent,body.id);assert.equal(plan.bones.find(node=>node.id===arm.id).parent,body.id);
    assert.equal(plan.layers.find(layer=>layer.id===arm.layerId).appearanceRoot,id);
    for(const row of [body,arm])assert.equal(plan.layers.find(layer=>layer.id===row.layerId).bone,row.id);
  }
  assert.deepEqual(validateProject(next),[]);assert.deepEqual(p,before);
  rows.find(row=>row.appearanceRoot==='second'&&row.role==='fore_r').draft.parent=rows.find(row=>row.appearanceRoot==='first'&&row.role==='body').id;
  assert.throws(()=>planQuickRig(p,rows),/Appearance root must contain its image/);assert.deepEqual(p,before);
});
test('real crop alpha is used to locate the joint, excluding transparent padding',async ()=>{
  const {createRequire}=await import('node:module');
  const require=createRequire(import.meta.url);
  let gfx;
  try{gfx=require('@napi-rs/canvas');}catch{gfx=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/@napi-rs/canvas');}
  const p=fixture(),c=gfx.createCanvas(200,400);
  c.getContext('2d').fillRect(131,52,4,46);
  const old=globalThis.document;
  globalThis.document={createElement:()=>gfx.createCanvas(1,1)};
  try{
    const row=quickRigRows(p,{normal:c})[1];
    assert.ok(row.geometry.pixels);
    assert.ok(Math.abs(row.draft.x-133)<1);
    assert.ok(Math.abs(row.draft.tipX-133)<1);
  }finally{
    if(old)globalThis.document=old;else delete globalThis.document;
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {samplePose,applyEdit} from '../dist/engine.js';
import {rebakeContacts} from '../dist/kinematics.js';
import {getSceneBindPose} from '../dist/scene-model.js';
import {canEditPose,createPosePreview,syncNodeSelection} from '../dist/editor-interaction.js';
import {isSpatialNode} from '../dist/asset-model.js';
import {sampleEditorPose} from '../dist/node-transform.js';

const source=fs.readFileSync(new URL('../dist/app.js',import.meta.url),'utf8');
const demo=JSON.parse(fs.readFileSync(new URL('../dist/assets/layered/project.json',import.meta.url)));
function excerpt(start,end){const first=source.indexOf(start),last=source.indexOf(end,first);assert.ok(first>=0&&last>first,`Property edit boundary changed: ${start}`);return source.slice(first,last);}
const propertyCode=[
  excerpt('const poseContext=','\nfunction hasAutomaticContact('),
  excerpt('function requirePoseEdit(','\nfunction discardPosePreview('),
  excerpt('function ensureAnimationContext(){','\nfunction seek('),
  excerpt('function setKey(','function applyBatchTransform('),
  excerpt('function deleteKey(','function renderTimeline()')
].join('\n');
const propertyPanel=new Function('project','state','animation','bone','samplePose','editCommands','hasAutomaticContact','toast','createPosePreview','syncNodeSelection','canEditPose','getSceneBindPose','isSpatialNode','sampleEditorPose',
  'const posePreview=createPosePreview(),canEdit=()=>true,updateTransport=()=>{};\n'+propertyCode+'\nreturn {setKey,deleteKey}');

test('editing a retimed impact changes one existing key and deleting it leaves both neighbors intact',()=>{
  const id='heavy_attack',boneId='chest',find=p=>p.animations.find(a=>a.id===id);
  const initial=find(demo),duration=1.8,state={time:.74*duration/initial.duration,revision:0,stage:'animate',selected:boneId,playing:false};
  let p=rebakeContacts(applyEdit(demo,{type:'retime',animationId:id,duration}),id);
  const panel=()=>propertyPanel(p,state,()=>find(p),()=>p.bones.find(b=>b.id===boneId),samplePose,
    edits=>{p=rebakeContacts(applyEdit(p,{type:'batch',edits}),id);state.revision++;return true;},()=>false,assert.fail,createPosePreview,syncNodeSelection,canEditPose,getSceneBindPose,isSpatialNode,sampleEditorPose);
  const before=find(p).tracks[boneId];
  assert.equal(before.length,11);
  panel().setKey({rotation:11});
  const after=find(p).tracks[boneId];
  assert.equal(after.length,before.length);
  assert.equal(after.filter(k=>Math.abs(state.time-k.time)<1e-5&&k.rotation===11).length,1);
  assert.ok(!after.some(k=>k.time===.822));
  panel().deleteKey();
  assert.deepEqual(find(p).tracks[boneId],before.filter(k=>Math.abs(k.time-state.time)>1e-5));
});

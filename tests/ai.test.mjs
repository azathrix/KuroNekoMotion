import {presetFixture} from './helpers/preset-fixture.mjs';
// Run: node --test tests/ai.test.mjs
// Pure Node validation/kinematics checks. No browser, credentials, or model requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { validateAIEditProposal } from '../dist/ai.js';
import { requiresContactBake } from '../dist/timing.js';
import { applyEdit, validateProject } from '../dist/engine.js';
import { rebakeContacts, contactError } from '../dist/kinematics.js';

const clone = value => structuredClone(value);
function fixture() {
  const bone = (id, parent, x, y, tipX, tipY) => ({ id, name: id, parent, x, y, tipX, tipY, locked: false, visible: true });
  return presetFixture({
    format: 'atelier-motion', version: 2, renderMode: 'layers', id: 'ai_fixture', name: 'AI contract fixture',
    canvas: { width: 200, height: 200 },
    asset: { src: 'data:image/png;base64,fixture', width: 1, height: 1 },
    textures: { normal: { src: 'data:image/png;base64,fixture', width: 1, height: 1 } },
    bones: [bone('root', null, 100, 60, 100, 40), bone('thigh', 'root', 100, 80, 120, 120),
      bone('shin', 'thigh', 120, 120, 100, 160), bone('foot', 'shin', 100, 160, 120, 160),
      bone('hand', 'root', 140, 80, 160, 80)],
    layers: [{ id: 'body', name: 'body', bone: 'root', z: 0, visible: true, texture: 'normal',
      rect: { x: 0, y: 0, width: 1, height: 1 }, x: 0, y: 0, width: 200, height: 200, rotation: 0, opacity: 1 }],
    appearances: { normal: { name: 'normal', texture: 'normal' } }, appearance: 'normal',
    rig: { bakeFps: 60, chains: { leg: { upper: 'thigh', lower: 'shin', end: 'foot', bendSign: -1 } } },
    animations: [{ id: 'move', name: 'Move', duration: 1, loop: false,
      tracks: Object.fromEntries(['root', 'thigh', 'shin', 'foot', 'hand'].map(id => [id,
        [{ time: 0, rotation: 0, x: 0, y: 0, easing: 'smooth' }, { time: 1, rotation: 0, x: 0, y: 0, easing: 'smooth' }]])),
      events: [{ time: .25, name: 'hit' }], phases: [{ name: 'anticipation', time: .2 }, { name: 'strike', time: .5 }, { name: 'recovery', time: .85 }],
      contactConstraintsEnabled: true, contactConstraints: [{ bone: 'foot', start: 0, end: 1, target: { x: 100, y: 160 }, rotation: 0 }] }],
    mesh: { vertices: [], triangles: [] }
  },'character');
}
const key = (boneId = 'root', time = .5, values = { x: 5 }) => ({ type: 'set_key', animationId: 'move', boneId, time, ...values });
const validate = (project, edits, scope = 'animation', boneId = 'root') => validateAIEditProposal(project, 'move', scope, boneId, { edits });

test('model limit accepts exactly 160 commands and rejects 161', () => {
  const project = fixture();
  const commands = Array.from({ length: 161 }, (_, index) => key('root', index / 160, { rotation: 0 }));
  assert.equal(validate(project, commands.slice(0, 160)).length, 160);
  assert.throws(() => validate(project, commands), /1–160/);
  assert.throws(() => validate(project, []), /1–160/);
  assert.equal(validateAIEditProposal(project, 'move', 'animation', 'root', { edits: commands }, 20000).length, 161,
    'explicit local-command allowance should not change the default model limit');
});

test('locked bones and selected scope cannot be escaped by model commands', () => {
  const project = fixture(); project.bones.find(bone => bone.id === 'hand').locked = true;
  assert.throws(() => validate(project, [key('hand')]), /不可编辑/);
  assert.throws(() => validate(project, [key('hand')], 'selected', 'hand'), /未锁定/);
  assert.throws(() => validate(project, [key('hand')], 'selected', 'root'), /不可编辑/);
  assert.throws(() => validate(project, [{ type: 'set_duration', animationId: 'move', duration: 2 }], 'selected'), /局部范围/);
  assert.throws(() => validate(project, [{ ...key(), animationId: 'different' }]), /范围之外/);
  assert.throws(() => validate(project, [{ ...key(), force: true }]), /不允许/);
});

test('active foot-contact chains reject direct edits to thigh, shin, and foot', () => {
  const project = fixture();
  for (const bone of ['thigh', 'shin', 'foot']) {
    assert.throws(() => validate(project, [key(bone)]), /脚底约束/);
    assert.throws(() => validate(project, [key(bone)], 'selected', bone), /脚底约束/);
  }
  assert.equal(validate(project, [key('root')]).length, 1);
  project.animations[0].contactConstraintsEnabled = false;
  assert.equal(validate(project, [key('foot')], 'selected', 'foot').length, 1);
  project.bones.find(bone => bone.id === 'foot').locked = true;
  assert.throws(() => validate(project, [key('foot')]), /不可编辑/);
});

test('retiming rescales keys, events, phases, and contact windows together', () => {
  const project = fixture(), before = JSON.stringify(project);
  project.animations[0].contactConstraints[0].start = .2;
  project.animations[0].contactConstraints[0].end = .8;
  const snapshot = JSON.stringify(project);
  const edits = validate(project, [{ type: 'set_duration', animationId: 'move', duration: 2 }, key('root', 1.4, { x: 4 })]);
  const after = applyEdit(project, { type: 'batch', edits }), animation = after.animations[0];
  assert.equal(animation.duration, 2);
  assert.equal(animation.tracks.hand.at(-1).time, 2);
  assert.equal(animation.events[0].time, .5);
  assert.deepEqual(animation.phases.map(phase => phase.time), [.4, 1, 1.7]);
  assert.equal(animation.contactConstraints[0].start, .4);
  assert.equal(animation.contactConstraints[0].end, 1.6);
  assert.ok(animation.tracks.root.some(key => key.time === 1.4));
  assert.equal(JSON.stringify(project), snapshot, 'retime mutated the source project');
  assert.notEqual(snapshot, before);
  assert.throws(() => validate(project, [key(), { type: 'set_duration', animationId: 'move', duration: 2 }]), /首条/);
  assert.throws(() => validate(project, [{ type: 'set_duration', animationId: 'move', duration: .4 }, key('root', .6)]), /关键帧时间/);
});

test('retime cannot move authored tracks on a locked foot', () => {
  const project = fixture(); project.bones.find(bone => bone.id === 'foot').locked = true;
  assert.throws(() => validate(project, [{ type: 'set_duration', animationId: 'move', duration: 2 }]), /锁定轨道/);
  const original = clone(project.animations[0].tracks.foot);
  const after = rebakeContacts(project, 'move');
  assert.deepEqual(after.animations[0].tracks.foot, original, 'baker overwrote a locked foot track');
});

test('root edits rebake a reachable planted foot rather than allowing visible drift', () => {
  const project = fixture();
  const edits = validate(project, [key('root', .35, { x: 5, y: 2 }), key('root', .72, { x: -6, y: -2 })]);
  const edited = applyEdit(project, { type: 'batch', edits });
  const before = JSON.stringify(edited), after = rebakeContacts(edited, 'move');
  assert.equal(JSON.stringify(edited), before, 'rebake mutated its input');
  assert.ok(after.animations[0].contactBake.samples >= 61);
  for (const time of [0, .113, .35, .417, .72, .783, 1]) {
    const [error] = contactError(after, 'move', time);
    assert.ok(error.position < .02, `foot drift at ${time}: ${error.position}`);
    assert.ok(error.rotation < .001, `foot rotation at ${time}: ${error.rotation}`);
  }
});

test('unreachable root movement is rejected rather than accepting a broken contact', () => {
  const project = fixture();
  const edited = applyEdit(project, { type: 'batch', edits: validate(project, [key('root', .5, { x: 70 })]) });
  assert.throws(() => rebakeContacts(edited, 'move'), /可达范围/);
});

test('strict contacts reject root motion that would move a locked foot chain', () => {
  const project = fixture(); project.bones.find(bone => bone.id === 'foot').locked = true;
  assert.doesNotThrow(() => rebakeContacts(project, 'move'), 'an unchanged correctly planted locked chain should remain usable');
  const rootEdit = applyEdit(project, { type: 'batch', edits: validate(project, [key('root', .5, { x: 5 })]) });
  assert.throws(() => rebakeContacts(rootEdit, 'move'), /锁定|locked|接地|脚底/);
  const handEdit = applyEdit(project, { type: 'batch', edits: validate(project, [key('hand', .5, { rotation: 20 })]) });
  assert.doesNotThrow(() => rebakeContacts(handEdit, 'move'), 'an unrelated hand edit should not be blocked by foot locks');
  assert.deepEqual(rebakeContacts(handEdit, 'move').animations[0].tracks.foot, project.animations[0].tracks.foot);
});

// Observe the real private preparation/application entry points in memory. Production
// files are unchanged; no duplicate implementation of either pipeline is used here.
async function privateEntryPoints() {
  const aiURL = new URL('../dist/ai.js', import.meta.url), appURL = new URL('../dist/app.js', import.meta.url);
  let aiSource = await fs.readFile(aiURL, 'utf8');
  const marker = 'return {settingsHTML,bindSettings,renderHTML,bind,hasConnection,locatePart};';
  assert.ok(aiSource.includes(marker), 'AI controller return API changed; update test observation hook');
  aiSource = aiSource.replace(marker, 'return {settingsHTML,bindSettings,renderHTML,bind,hasConnection,locatePart,__accept:acceptProposal,__candidate:()=>state.candidate};');
  aiSource = aiSource.replace(/from (['"])(\.\/[^'"]+)\1/g, (_match, quote, relative) => `from ${quote}${new URL(relative, aiURL).href}${quote}`);
  const instrumented = await import('data:text/javascript;base64,' + Buffer.from(aiSource).toString('base64'));
  const appSource = await fs.readFile(appURL, 'utf8');
  const start = appSource.indexOf('function editCommands('), end = appSource.indexOf('\nconst ai=', start);
  assert.ok(start >= 0 && end > start, 'Application edit entry point changed; update test observation hook');
  const actualApply = appSource.slice(start, end);
  const application = new Function('initial', 'applyEdit', 'rebakeContacts', 'requiresContactBake', `
    let project=structuredClone(initial); const clone=structuredClone; const records=[],messages=[],canEdit=()=>true;
    const record=(label,before)=>records.push({label,before}); const toast=(text,error=false)=>messages.push({text,error});
    ${actualApply}
    return {apply:editCommands,project:()=>project,records,messages};
  `);
  return { controller: instrumented.createAIController, application: initial => application(initial, applyEdit, rebakeContacts, requiresContactBake) };
}

test('actual AI candidate and actual application produce identical rebaked tracks', async () => {
  const project = fixture();
  assert.deepEqual(validateProject(project), []);
  const hooks = await privateEntryPoints();
  const controller = hooks.controller({ getProject: () => project, getAnimationId: () => 'move', getSelectedBone: () => 'root', applyEdits: () => {} });
  const proposal = { summary: '改变重心，保留接地', edits: [
    { type: 'set_duration', animationId: 'move', duration: 2 },
    key('root', .7, { x: 5, y: 2 }), key('root', 1.45, { x: -6, y: -2 })
  ] };
  const snapshot = JSON.stringify(project);
  controller.__accept(project, 'move', 'animation', 'root', proposal, 'AI');
  const candidate = controller.__candidate(), application = hooks.application(project);
  assert.ok(candidate.after.animations[0].contactBake, 'preview skipped foot rebaking');
  assert.equal(application.apply(candidate.edits, '应用 AI 候选'), true);
  assert.deepEqual(application.project(), candidate.after, 'preview and committed character differ');
  assert.equal(application.records.length, 1);
  assert.equal(JSON.stringify(project), snapshot);
});

test('failed contact rebake commits neither a candidate nor an applied project', async () => {
  const project = fixture(), hooks = await privateEntryPoints();
  const controller = hooks.controller({ getProject: () => project, getAnimationId: () => 'move', getSelectedBone: () => 'root', applyEdits: () => {} });
  const proposal = { edits: [key('root', .5, { x: 70 })] };
  assert.throws(() => controller.__accept(project, 'move', 'animation', 'root', proposal, 'AI'), /可达范围/);
  assert.equal(controller.__candidate(), null);
  const application = hooks.application(project);
  assert.equal(application.apply(validate(project, proposal.edits)), false);
  assert.deepEqual(application.project(), project);
  assert.equal(application.records.length, 0);
  assert.ok(application.messages.some(message => message.error));
});

test('a locked-foot conflict is rejected by both actual preview and application', async () => {
  const project = fixture(); project.bones.find(bone => bone.id === 'foot').locked = true;
  const hooks = await privateEntryPoints();
  const controller = hooks.controller({ getProject: () => project, getAnimationId: () => 'move', getSelectedBone: () => 'root', applyEdits: () => {} });
  const proposal = { edits: [key('root', .5, { x: 5 })] };
  assert.throws(() => controller.__accept(project, 'move', 'animation', 'root', proposal, 'AI'), /锁定|locked|接地|脚底/);
  assert.equal(controller.__candidate(), null);
  const application = hooks.application(project);
  assert.equal(application.apply(validate(project, proposal.edits)), false);
  assert.deepEqual(application.project(), project);
  assert.equal(application.records.length, 0);
});

test('source-only projects without contact metadata stay safe no-ops during rebake', () => {
  const project = fixture(); delete project.rig;
  delete project.animations[0].contactConstraints;
  const after = rebakeContacts(project, 'move');
  assert.deepEqual(after, project); assert.notEqual(after, project);
});

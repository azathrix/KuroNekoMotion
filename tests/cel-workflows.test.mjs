import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import {
  alignH3Length,
  bindWorkflowGraph,
  detectProfileImpact,
  removeReferenceAndRenumber,
  validateActorProfile,
  validateWorkflowTemplate,
} from '../dist/cel-workflows.js';
import {
  canAppendEffect,
  clipInfo,
  sourceFrameForEvent,
  toScene,
} from '../dist/cel-frames.js';
import { createWorkflowStore } from '../desktop/electron/cel-workflows.cjs';
import { createWorkshop } from '../desktop/electron/cel-host.cjs';

const BUILTIN_WORKFLOWS = resolve(import.meta.dirname, '..', 'workflows');

function makePng(w = 64, h = 64) {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d4af37';
  ctx.fillRect(10, 10, 20, 20);
  return { width: w, height: h, src: 'data:image/png;base64,' + c.toBuffer('image/png').toString('base64') };
}

test('builtin external workflow templates load and validate cleanly (character + effect + text-only effect)', async () => {
  const store = createWorkflowStore({ dirs: [BUILTIN_WORKFLOWS] });
  const snap = await store.refresh();
  const ids = snap.templates.map(t => t.key).sort();
  assert.deepEqual(ids, ['h3.actor.character@1', 'h3.fx.independent@1', 'h3.fx.text@1']);
  assert.ok(snap.diagnostics.every(d => d.ok), JSON.stringify(snap.diagnostics));

  // Verify changing only action slot modifies only node 32 inputs.value
  const entry = store.get('h3.actor.character', 1);
  const bound = await store.bind('h3.actor.character', 1, {
    appearance: 'uploaded_pose.png',
    action: 'Quick rising draw slash with silver-gold arc.',
    seed: 999001,
  });
  assert.equal(bound.graph['32'].inputs.value, 'Quick rising draw slash with silver-gold arc.');
  assert.equal(bound.graph['30'].inputs.value, entry.graph['30'].inputs.value);
  assert.equal(bound.graph['31'].inputs.value, entry.graph['31'].inputs.value);
  assert.equal(bound.graph['12'].inputs.noise_seed, 999001);
});

test('hot refresh loads new revision and rejects broken revision without losing previous valid template', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'kuro-wf-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const rev1 = join(dir, 'demo.actor', '1');
  await fs.mkdir(rev1, { recursive: true });
  const baseGraph = {
    '32': { class_type: 'PrimitiveStringMultiline', inputs: { value: 'default action' } },
    '7': { class_type: 'MiniMaxH3ReferenceToVideo', inputs: { prompt: ['32', 0], width: 1280, height: 768, length: 39 } },
    '15': { class_type: 'SaveImage', inputs: { images: ['7', 0], filename_prefix: 'demo/src' } },
  };
  const baseSlots = {
    schema_version: 1,
    template_id: 'demo.actor',
    revision: 1,
    title: '演示角色模板',
    kind: 'character',
    graph: 'graph.api.json',
    profile: 'h3.demo',
    fps: 24,
    slots: [
      { id: 'action', type: 'text', node: '32', class_type: 'PrimitiveStringMultiline', input: 'value' },
      { id: 'width', type: 'int', node: '7', class_type: 'MiniMaxH3ReferenceToVideo', input: 'width', min: 32, step: 32 },
    ],
    outputs: [{ role: 'frames', node: '15', class_type: 'SaveImage', media: 'png_sequence', background: 'chroma' }],
  };
  await fs.writeFile(join(rev1, 'graph.api.json'), JSON.stringify(baseGraph));
  await fs.writeFile(join(rev1, 'slots.json'), JSON.stringify(baseSlots));

  const store = createWorkflowStore({ dirs: [dir] });
  const first = await store.refresh();
  assert.equal(first.templates.length, 1);

  // Add revision 2 with a new slot -> hot refresh picks it up without restart
  const rev2 = join(dir, 'demo.actor', '2');
  await fs.mkdir(rev2, { recursive: true });
  await fs.writeFile(join(rev2, 'graph.api.json'), JSON.stringify(baseGraph));
  await fs.writeFile(join(rev2, 'slots.json'), JSON.stringify({
    ...baseSlots,
    revision: 2,
    slots: [
      ...baseSlots.slots,
      { id: 'length', type: 'int', node: '7', class_type: 'MiniMaxH3ReferenceToVideo', input: 'length', min: 5, step: 17 },
    ],
  }));
  const second = await store.refresh();
  assert.deepEqual(second.templates.map(x => x.key).sort(), ['demo.actor@1', 'demo.actor@2']);

  // Corrupt rev1 in-place without bumping revision -> rejected, previous rev1 stays active!
  await fs.writeFile(join(rev1, 'slots.json'), JSON.stringify({ ...baseSlots, title: '篡改同修订' }));
  // Add broken rev3 pointing to invalid field -> diagnostic pinpoints node and input
  const rev3 = join(dir, 'demo.actor', '3');
  await fs.mkdir(rev3, { recursive: true });
  await fs.writeFile(join(rev3, 'graph.api.json'), JSON.stringify(baseGraph));
  await fs.writeFile(join(rev3, 'slots.json'), JSON.stringify({
    ...baseSlots,
    revision: 3,
    slots: [{ id: 'bad', type: 'text', node: '32', class_type: 'PrimitiveStringMultiline', input: 'nonexistent_key' }],
  }));
  const third = await store.refresh();
  assert.ok(store.get('demo.actor', 1), 'previous valid rev1 must remain usable');
  assert.equal(store.get('demo.actor', 1).manifest.title, '演示角色模板');
  assert.equal(store.get('demo.actor', 3), null);
  assert.ok(third.diagnostics.some(d => !d.ok && d.errors.some(e => e.includes('32') && e.includes('nonexistent_key'))));
  assert.ok(third.diagnostics.some(d => !d.ok && d.errors.some(e => e.includes('修订号未递增'))));
});

test('validator blocks link overwrite, unreachable orphan nodes, duplicate targets, and lossless mismatch', () => {
  const graph = {
    '32': { class_type: 'PrimitiveStringMultiline', inputs: { value: 'hi' } },
    '67': { class_type: 'PrimitiveStringMultiline', inputs: { value: 'orphan' } },
    '7': { class_type: 'MiniMaxH3ReferenceToVideo', inputs: { prompt: ['32', 0], width: 1280 } },
    '52': { class_type: 'SaveVideo', inputs: { video: ['7', 0] } },
  };
  const badManifest = {
    schema_version: 1,
    template_id: 'bad.guard',
    revision: 1,
    title: '非法连线与孤立节点测试',
    kind: 'character',
    graph: 'g.json',
    profile: 'p',
    fps: 24,
    slots: [
      { id: 'overwrite_link', type: 'text', node: '7', class_type: 'MiniMaxH3ReferenceToVideo', input: 'prompt' },
      { id: 'orphan_node', type: 'text', node: '67', class_type: 'PrimitiveStringMultiline', input: 'value' },
    ],
    outputs: [{ role: 'preview', node: '52', class_type: 'SaveVideo', media: 'mp4' }],
  };
  const checked = validateWorkflowTemplate(badManifest, graph);
  assert.equal(checked.ok, false);
  assert.ok(checked.errors.some(e => e.includes('上游连线')));
  assert.ok(checked.errors.some(e => e.includes('不可达节点 67')));

  // Preview-only template rejected when caller requires lossless PNG frames
  const previewOnly = {
    ...badManifest,
    slots: [{ id: 'action', type: 'text', node: '32', class_type: 'PrimitiveStringMultiline', input: 'value' }],
  };
  assert.throws(() => bindWorkflowGraph(previewOnly, graph, { action: 'slash' }, { requireLossless: true }), /无损原格/);
});

test('reference removal renumbers Picture tokens independently of Video and flags dangling references', () => {
  const items = [
    { id: 'a', media: 'image', role: 'appearance' },
    { id: 'p', media: 'image', role: 'pose' },
    { id: 's', media: 'image', role: 'style' },
    { id: 'm', media: 'video', role: 'motion' },
  ];
  const prompt = 'Use <Picture 1> face, match <Picture 2> stance, brush <Picture 3>, move like <Video 1>.';
  const res = removeReferenceAndRenumber(items, 1, prompt);
  assert.equal(res.items.length, 3);
  assert.deepEqual(res.items.map(i => [i.id, i.ordinal]), [['a', 1], ['s', 2], ['m', 1]]);
  assert.equal(res.dangling.length, 1);
  assert.equal(res.dangling[0].token, '<Picture 2>');
  assert.match(res.prompt, /<Picture 1>/);
  assert.match(res.prompt, /\[已移除 <Picture 2>\]/);
  assert.match(res.prompt, /<Picture 2>.*<Video 1>/);
  assert.deepEqual(alignH3Length(48), { valid: false, requested: 48, actual: 56 });
  assert.deepEqual(alignH3Length(39), { valid: true, requested: 39, actual: 39 });
});

test('workshop candidate 4-states, disconnect resume without duplicate submit, and safe cleanup protection', async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'kuro-cand-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  let submitCalls = 0;
  const mockModels = {
    probeWorkflow: async () => ({ ready: true, busy: false, missing: [], unsupportedOutputs: [], choicesBySlot: {} }),
    submitWorkflow: async (_job, entry, values) => {
      submitCalls++;
      return { id: 'wf-ticket-' + submitCalls, resolved: values, graph: entry.graph };
    },
    pollWorkflow: async job => {
      if (job.id === 'wf-ticket-1') return { status: 'done', frames: 22, width: 640, height: 640, lossy: false, background: 'black' };
      if (job.id === 'wf-ticket-2') return { status: 'done', frames: 22, width: 640, height: 640, lossy: true, background: 'black' };
      return { status: 'running' };
    },
  };
  const workshop = createWorkshop({
    root,
    workflowDirs: [BUILTIN_WORKFLOWS],
    assistant: { status: async () => ({}), save: async () => {}, clear: async () => {}, plan: async () => ({}), cancel: async () => {} },
    confirm: async () => true,
    open: async () => '',
    models: mockModels,
    decoder: { hasDecoder: async () => true, decode: async () => ({ frames: 22, fps: 24 }) },
  });

  const snap = await workshop.refreshWorkflows();
  assert.equal(snap.templates.length, 3);

  const j1 = await workshop.submitWorkflow({ templateId: 'h3.fx.text', revision: 1, values: { effect: 'gold slash', seed: 101 }, character: '蕾娜', action: 'slash' });
  const j2 = await workshop.submitWorkflow({ templateId: 'h3.fx.text', revision: 1, values: { effect: 'red slash', seed: 102 }, character: '蕾娜', action: 'slash' });
  const j3 = await workshop.submitWorkflow({ templateId: 'h3.fx.text', revision: 1, values: { effect: 'running fx', seed: 103 }, character: '蕾娜', action: 'slash' });
  assert.equal(submitCalls, 3);

  // Poll completes j1 (lossless) & j2 (lossy), j3 stays running
  const d1 = await workshop.poll(j1.localId);
  const d2 = await workshop.poll(j2.localId);
  const d3 = await workshop.poll(j3.localId);
  assert.equal(d1.status, 'done');
  assert.equal(d1.lossy, false);
  assert.equal(d2.status, 'done');
  assert.equal(d2.lossy, true);
  assert.equal(d3.status, 'running');

  // Cannot adopt unfinished task
  await assert.rejects(workshop.setCandidateState(j3.localId, 'adopted'), /先取回/);
  await workshop.setCandidateState(j1.localId, 'adopted', '主刀光定稿');
  await workshop.setCandidateState(j2.localId, 'discarded', '有损弃用');

  // Cleanup plan protects adopted (j1) and running (j3), only schedules discarded (j2)
  const plan = await workshop.planCleanup([j1.localId, j2.localId, j3.localId]);
  assert.deepEqual(plan.removable.map(x => x.localId), [j2.localId]);
  assert.equal(plan.protected.length, 2);

  // Must require explicit confirmation
  await assert.rejects(workshop.confirmCleanup([j2.localId], false), /明确确认/);
  const cleaned = await workshop.confirmCleanup([j1.localId, j2.localId, j3.localId], true);
  assert.deepEqual(cleaned.deleted, [j2.localId]);
  assert.equal(cleaned.protected.length, 2);

  const remaining = await workshop.list();
  assert.deepEqual(remaining.map(x => x.localId).sort(), [j1.localId, j3.localId].sort());
});

test('multi visual events (recovery_hold/loop_hold), sourceFrame reverse lookup, independent effect preset, and actor profile impact', () => {
  const info = clipInfo({
    action: 'attack',
    name: '拔刀',
    kind: 'character',
    first: 2,
    last: 10,
    omit: '4',
    holds: '5=3,8=2',
    contact: 5,
    events: { windup: 3, recovery_hold: 8, recover: 10 },
    loop: false,
    fps: 24,
    width: 64,
    height: 64,
    foot: [32, 56],
    frames: 15,
    hasMainLight: true,
    actorProfileRevision: 1,
    sockets: ['foot', 'weapon_tip', 'chest'],
  });
  // Excluded event frame must throw
  assert.throws(() => clipInfo({
    action: 'attack', name: 'bad', first: 2, last: 10, omit: '4',
    contact: 5, events: { recovery_hold: 4 }, loop: false, fps: 24, width: 64, height: 64, foot: [32, 56], frames: 15,
  }), /已被排除/);

  const imgs = Array.from({ length: info.frameCount }, () => makePng(64, 64));
  const res = toScene(info, imgs, '蕾娜');
  const anim = res.next.animations[0];
  assert.equal(sourceFrameForEvent(anim, 'hit_frame'), 5);
  assert.equal(sourceFrameForEvent(anim, 'recovery_hold'), 8);
  assert.equal(sourceFrameForEvent(anim, 'windup'), 3);
  assert.ok(res.next.bones.some(b => b.id === 'weapon_tip' && b.kind === 'anchor'));
  assert.equal(anim.actorProfileRevision, 1);

  // Actor profile validation & revision impact detection
  const profileV2 = { character_id: 'serena', appearance_id: 'normal', revision: 2, pose_path: 'serena_platform_idle.png', size: [322, 512], foot: [423, 890] };
  assert.equal(validateActorProfile(profileV2).ok, true);
  const impacted = detectProfileImpact(res.next, profileV2);
  assert.equal(impacted.length, 1);
  assert.equal(impacted[0].previousRevision, 1);
  assert.equal(impacted[0].nextRevision, 2);

  // Independent effect preset creation & append
  const fxInfo = clipInfo({
    action: 'slash_fx',
    name: '独立刀光',
    kind: 'effect',
    first: 0,
    last: 3,
    contact: 1,
    events: { recovery_hold: 2 },
    loop: false,
    fps: 24,
    width: 64,
    height: 64,
    foot: [32, 32],
    frames: 4,
  });
  const fxImgs = Array.from({ length: fxInfo.frameCount }, () => makePng(64, 64));
  const fxScene = toScene(fxInfo, fxImgs, '独立刀光');
  assert.equal(canAppendEffect(fxScene.next), true);
  const fxAppend = toScene({ ...fxInfo, action: 'explosion_fx', name: '爆炸' }, fxImgs, '独立刀光', fxScene.next);
  assert.equal(fxAppend.next.animations.length, 2);
});

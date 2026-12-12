import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset, addNode, addImageNode} from '../dist/asset-model.js';
import {getLayerVertices, validateProject} from '../dist/engine.js';
import {gradientSkin} from '../dist/skin-weights.js';
import {foldedCount} from '../dist/skin-tools.js';
import {
  sampleSparsePose, checkTransitionCompatibility, blendSparsePoses,
  applyAdditivePose, evaluateInertialPose, buildTransitionRenderPlan,
  resolveBoneMask
} from '../dist/animation-blend.js';
import {createTransitionDesk} from '../dist/specialist-desks.js';
import {createToolSessionStore} from '../dist/tool-session-store.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==';
const near = (a, b, msg = '', eps = 1e-5) => assert.ok(Math.abs(a - b) <= eps, `${msg ? msg + ': ' : ''}expected ${a} ≈ ${b}`);

function createHeroTransitionRig() {
  const hero = newAsset('character', 'Heroine', 512, 512, PNG, {rootKind: 'group', rootName: 'Heroine', rootOrigin: {x: 256, y: 256}});
  addNode(hero, 'node', 'root', 'LogicalMeta', 'meta_node');
  const pelvis = addNode(hero, 'bone', 'root', 'Pelvis', 'pelvis', 256, 256);
  pelvis.tipX = 256; pelvis.tipY = 220;
  const chest = addNode(hero, 'bone', 'pelvis', 'Chest', 'chest', 256, 220);
  chest.tipX = 256; chest.tipY = 170;
  const head = addNode(hero, 'bone', 'chest', 'Head', 'head', 256, 170);
  head.tipX = 256; head.tipY = 135;
  const armR = addNode(hero, 'bone', 'chest', 'ArmR', 'arm_r', 275, 180);
  armR.tipX = 325; armR.tipY = 180;
  const thighL = addNode(hero, 'bone', 'pelvis', 'ThighL', 'thigh_l', 244, 256);
  thighL.tipX = 244; thighL.tipY = 320;

  // Separate skirt control bones & incompatible skirt mesh topologies for Idle vs Attack!
  const skirtBoneIdle = addNode(hero, 'bone', 'pelvis', 'SkirtIdleBone', 'skirt_idle_bone', 256, 256);
  skirtBoneIdle.tipX = 256; skirtBoneIdle.tipY = 350;
  const skirtBoneAttack = addNode(hero, 'bone', 'pelvis', 'SkirtAttackBone', 'skirt_atk_bone', 256, 256);
  skirtBoneAttack.tipX = 310; skirtBoneAttack.tipY = 340;

  // Shared torso layer
  addImageNode(hero, 'chest', {src: PNG, width: 64, height: 80, name: 'Torso'}, 224, 170);

  // Two distinct skirt attachments with different dimensions & mesh topologies (4x6 vs 8x8)!
  addImageNode(hero, 'skirt_idle_bone', {src: PNG, width: 70, height: 110, name: 'SkirtFolded'}, 221, 256);
  addImageNode(hero, 'skirt_atk_bone', {src: PNG, width: 150, height: 105, name: 'SkirtFlared'}, 181, 256);

  const torsoLayer = hero.layers.find(l => l.name === 'Torso');
  const skirtIdleLayer = hero.layers.find(l => l.name === 'SkirtFolded');
  const skirtAtkLayer = hero.layers.find(l => l.name === 'SkirtFlared');
  skirtIdleLayer.skin = gradientSkin(skirtIdleLayer, 4, 6, 'pelvis', 'down', 0.15, 0.9);
  skirtAtkLayer.skin = gradientSkin(skirtAtkLayer, 8, 8, 'pelvis', 'right', 0.1, 0.85);
  // Default: SkirtFolded visible, SkirtFlared hidden
  skirtAtkLayer.visible = false;

  hero.animations = [
    {
      id: 'idle',
      name: '待机',
      duration: 1.0,
      loop: true,
      tracks: {
        pelvis: [{time: 0, rotation: 0, x: 0, y: 2}],
        chest: [{time: 0, rotation: -3, x: 0, y: 0}],
        thigh_l: [{time: 0, rotation: 14, x: 5, y: 0}],
        skirt_idle_bone: [{time: 0, rotation: 6, x: 0, y: 0}]
      },
      layerSwaps: {
        [skirtIdleLayer.id]: {visible: true},
        [skirtAtkLayer.id]: {visible: false}
      },
      events: []
    },
    {
      id: 'attack',
      name: '挥砍（换裙摆）',
      duration: 0.8,
      loop: false,
      tracks: {
        // Notice: `thigh_l` is NOT authored in `attack`!
        chest: [{time: 0, rotation: 18, x: 12, y: 0}, {time: 0.8, rotation: 24, x: 16, y: 0}],
        arm_r: [{time: 0, rotation: -65, x: 0, y: 0}, {time: 0.8, rotation: 75, x: 0, y: 0}],
        skirt_atk_bone: [{time: 0, rotation: -22, x: 8, y: -4}, {time: 0.8, rotation: 15, x: 4, y: 0}]
      },
      layerSwaps: {
        [skirtIdleLayer.id]: {visible: false},
        [skirtAtkLayer.id]: {visible: true}
      },
      events: []
    },
    {
      id: 'breathing',
      name: '呼吸叠加（稀疏）',
      duration: 2.0,
      loop: true,
      tracks: {
        // SPARSE: ONLY `rotation` on chest, ONLY `y` on head — no x, sx, sy, opacity!
        chest: [{time: 0, rotation: 0}, {time: 1.0, rotation: 6}, {time: 2.0, rotation: 0}],
        head: [{time: 0, y: 0}, {time: 1.0, y: -4}, {time: 2.0, y: 0}]
      },
      events: []
    }
  ];

  return {hero, torsoLayer, skirtIdleLayer, skirtAtkLayer};
}

test('v23 authored-property tracking & sparse blending never overwrite unaffected lower-body slots with fabricated defaults', () => {
  const {hero} = createHeroTransitionRig();
  assert.deepEqual(validateProject(hero), []);

  const sIdle = sampleSparsePose(hero, 'idle', 0);
  const sAttack = sampleSparsePose(hero, 'attack', 0);

  // `thigh_l` is authored in `idle`, NOT authored in `attack`
  assert.equal(Boolean(sIdle.authored.thigh_l?.has('rotation')), true);
  assert.equal(sAttack.authored.thigh_l, undefined, 'unkeyed lower-body bone must not claim authored channels');

  // Sparse blend at 50% (smoothstep(0.5) === 0.5):
  // - `thigh_l` keeps `idle` values (14°, x: 5) instead of blending toward fabricated 0!
  // - `chest` blends smoothly between -3° and +18° -> +7.5°!
  // - `arm_r` (only authored in `attack` at -65°) blends from rest 0° -> -32.5°!
  const blended = blendSparsePoses(hero, sIdle, sAttack, 0.5, {unauthoredPolicy: 'preserve'});
  near(blended.pose.thigh_l.rotation, 14);
  near(blended.pose.thigh_l.x, 5);
  near(blended.pose.chest.rotation, 7.5);
  near(blended.pose.arm_r.rotation, -32.5);
});

test('v23 acceptance: Idle -> Attack with different skirt art & mesh topology produces zero malformed meshes in discrete and dual-crossfade modes', () => {
  const {hero, torsoLayer, skirtIdleLayer, skirtAtkLayer} = createHeroTransitionRig();
  const sIdle = sampleSparsePose(hero, 'idle', 0);
  const sAttack = sampleSparsePose(hero, 'attack', 0.4);

  // Compatibility checker detects the skirt attachment visibility swap
  const compat = checkTransitionCompatibility(hero, 'idle', hero, 'attack');
  assert.equal(compat.swappedAttachments.length, 2);
  assert.ok(compat.warnings.some(w => w.includes('SkirtFolded') && w.includes('SkirtFlared')));

  // 1. Discrete attachment swap mode (`swapThreshold: 0.5`)
  const planEarly = buildTransitionRenderPlan(hero, sIdle, hero, sAttack, 0.25, {
    mode: 'crossfade', attachmentMode: 'discrete', swapThreshold: 0.5
  });
  assert.equal(planEarly.passes.length, 1);
  const earlyIdleSkirt = planEarly.passes[0].project.layers.find(l => l.id === skirtIdleLayer.id);
  const earlyAtkSkirt = planEarly.passes[0].project.layers.find(l => l.id === skirtAtkLayer.id);
  assert.equal(earlyIdleSkirt.visible !== false, true, 'before threshold: idle skirt visible');
  assert.equal(earlyAtkSkirt.visible, false, 'before threshold: attack skirt hidden');
  assert.equal(foldedCount(earlyIdleSkirt.skin, getLayerVertices(planEarly.passes[0].project, planEarly.passes[0].pose, earlyIdleSkirt)), 0, 'zero folded triangles on idle skirt');

  const planLate = buildTransitionRenderPlan(hero, sIdle, hero, sAttack, 0.75, {
    mode: 'crossfade', attachmentMode: 'discrete', swapThreshold: 0.5
  });
  const lateIdleSkirt = planLate.passes[0].project.layers.find(l => l.id === skirtIdleLayer.id);
  const lateAtkSkirt = planLate.passes[0].project.layers.find(l => l.id === skirtAtkLayer.id);
  assert.equal(lateIdleSkirt.visible, false, 'after threshold: idle skirt hidden');
  assert.equal(lateAtkSkirt.visible, true, 'after threshold: attack skirt visible');
  assert.equal(foldedCount(lateAtkSkirt.skin, getLayerVertices(planLate.passes[0].project, planLate.passes[0].pose, lateAtkSkirt)), 0, 'zero folded triangles on attack skirt');

  // 2. Controlled Dual-Image Crossfade mode (`attachmentMode: 'crossfade'`) at 50%
  const planDual = buildTransitionRenderPlan(hero, sIdle, hero, sAttack, 0.5, {
    mode: 'crossfade', attachmentMode: 'crossfade'
  });
  assert.equal(planDual.passes.length, 3, 'shared body pass + outgoing attachment pass + incoming attachment pass');
  const [sharedPass, outPass, inPass] = planDual.passes;

  // Shared Torso renders ONCE in sharedPass at full opacity, and is hidden in outPass & inPass (no double-alpha ghosting!)
  assert.equal(sharedPass.project.layers.find(l => l.id === torsoLayer.id).visible !== false, true);
  assert.equal(outPass.project.layers.find(l => l.id === torsoLayer.id).visible, false);
  assert.equal(inPass.project.layers.find(l => l.id === torsoLayer.id).visible, false);

  // Outgoing idle skirt fades at 0.5 opacity on its valid 4x6 mesh; incoming attack skirt fades at 0.5 opacity on its valid 8x8 mesh!
  const outSkirt = outPass.project.layers.find(l => l.id === skirtIdleLayer.id);
  const inSkirt = inPass.project.layers.find(l => l.id === skirtAtkLayer.id);
  assert.equal(outSkirt.visible !== false, true);
  near(outSkirt.opacity, 0.5);
  assert.equal(inSkirt.visible, true);
  near(inSkirt.opacity, 0.5);
  assert.equal(foldedCount(outSkirt.skin, getLayerVertices(outPass.project, outPass.pose, outSkirt)), 0, 'outgoing crossfade mesh valid');
  assert.equal(foldedCount(inSkirt.skin, getLayerVertices(inPass.project, inPass.pose, inSkirt)), 0, 'incoming crossfade mesh valid');

  // 3. Direct switch (`mode: 'direct'`) cuts straight to target clip without state machine
  const planDirect = buildTransitionRenderPlan(hero, sIdle, hero, sAttack, 0.1, {mode: 'direct'});
  assert.equal(planDirect.passes.length, 1);
  assert.equal(planDirect.passes[0].project.layers.find(l => l.id === skirtAtkLayer.id).visible, true);
});

test('v23 acceptance: optional additive breathing & branch masks never alter unintended channels', () => {
  const {hero} = createHeroTransitionRig();
  const baseSample = sampleSparsePose(hero, 'idle', 0);
  // Give baseSample explicit non-default channels on chest & head to prove additive leaves them untouched!
  baseSample.pose.chest = {rotation: -3, x: 11.5, y: -7.25, sx: 1.15, sy: 0.92, opacity: 0.85};
  baseSample.pose.head = {rotation: 9.5, x: -4.2, y: 3.0, sx: 1.05, sy: 1.05, opacity: 1};

  const breathPeak = sampleSparsePose(hero, 'breathing', 1.0); // chest.rotation = +6, head.y = -4
  const breathRef = sampleSparsePose(hero, 'breathing', 0.0);  // chest.rotation = 0, head.y = 0

  // Verify sparse authored map on `breathing`: ONLY chest:rotation and head:y!
  assert.deepEqual([...breathPeak.authored.chest], ['rotation']);
  assert.deepEqual([...breathPeak.authored.head], ['y']);

  const added = applyAdditivePose(hero, baseSample, breathPeak, {weight: 1.0, referenceSample: breathRef});

  // Intended channels updated:
  near(added.pose.chest.rotation, -3 + 6);
  near(added.pose.head.y, 3.0 - 4.0);

  // Unintended channels on chest, head, and thigh_l are 100% BIT-FOR-BIT UNTOUCHED!
  assert.equal(added.pose.chest.x, 11.5);
  assert.equal(added.pose.chest.y, -7.25);
  assert.equal(added.pose.chest.sx, 1.15);
  assert.equal(added.pose.chest.sy, 0.92);
  assert.equal(added.pose.chest.opacity, 0.85);
  assert.equal(added.pose.head.rotation, 9.5);
  assert.equal(added.pose.head.x, -4.2);
  assert.equal(added.pose.head.sx, 1.05);
  assert.deepEqual(added.pose.thigh_l, baseSample.pose.thigh_l);

  // Branch mask starting at `head` restricts additive strictly to `head`, leaving `chest.rotation` untouched too!
  const headOnly = applyAdditivePose(hero, baseSample, breathPeak, {
    weight: 1.0,
    referenceSample: breathRef,
    mask: {rootBoneId: 'head'}
  });
  assert.equal(headOnly.pose.chest.rotation, -3, 'masked-out chest untouched');
  near(headOnly.pose.head.y, -1.0, 'masked-in head updated');

  // Mask warning when non-spatial `Node` is explicitly passed in `boneIds`
  const maskCheck = resolveBoneMask(hero, {boneIds: ['meta_node', 'chest']});
  assert.equal(maskCheck.bones.has('meta_node'), false);
  assert.equal(maskCheck.bones.has('chest'), true);
  assert.equal(maskCheck.warnings.length, 1);

  // Inertial continuity starts at snapshot pose (progress=0) and settles at target pose (progress=1)
  const snap = {chest: {rotation: -15, x: -10, y: 4}};
  const target = sampleSparsePose(hero, 'attack', 0);
  const inert0 = evaluateInertialPose(hero, snap, target, 0);
  near(inert0.pose.chest.rotation, -15);
  near(inert0.pose.chest.x, -10);
  const inert1 = evaluateInertialPose(hero, snap, target, 1);
  near(inert1.pose.chest.rotation, 18);
  near(inert1.pose.chest.x, 12);

  // Dockable Transition Desk renders compatibility warnings cleanly without throwing
  const store = createToolSessionStore();
  const host = {classList: {add() {}}, innerHTML: '', contains: () => false, querySelector: () => null, querySelectorAll: () => []};
  createTransitionDesk({
    host,
    sessionStore: store,
    getContext: () => ({documentId: 'doc_1', project: hero, revision: 1, animationId: 'idle', selection: {nodeId: 'root'}}),
    commit: () => true
  });
  assert.match(host.innerHTML, /过渡与叠加/);
  assert.match(host.innerHTML, /SkirtFolded/);
});

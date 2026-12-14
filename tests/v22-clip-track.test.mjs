import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset, addNode, addImageNode} from '../dist/asset-model.js';
import {samplePose, sampleEffects, getBoneWorld, getLayerVertices, validateProject} from '../dist/engine.js';
import {
  addSceneResource, instantiateScene, updateSceneResource, refreshSceneInstances,
  relinkSceneInstance, duplicateSceneInstance, deleteSceneInstance, makeSceneLocal
} from '../dist/scene-model.js';
import {
  createProject, addPreset, openDocument, updateDocument, saveDocument,
  instantiateProjectAsset, validateProjectWorkspace
} from '../dist/project-model.js';
import {
  addClipTrackSegment, updateClipTrackSegment, removeClipTrackSegment,
  upgradeBindingToClipTrack, createClipPlaybackRuntime
} from '../dist/clip-track.js';
import {godotExportDiagnostics} from '../dist/build-diagnostics.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==';
const near = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) <= eps, `expected ${a} ≈ ${b}`);

function createGoldSlashScene() {
  const slash = newAsset('effect', 'gold_slash', 512, 512, PNG, {rootKind: 'group', rootName: 'gold_slash', rootOrigin: {x: 256, y: 256}});
  const blade = addNode(slash, 'bone', 'root', 'BladeArc', 'blade_arc', 256, 256);
  blade.tipX = 336; blade.tipY = 256;
  addImageNode(slash, 'blade_arc', {src: PNG, width: 80, height: 24, name: 'SlashSprite'}, 256, 244);
  const trail = addNode(slash, 'trail', 'blade_arc', 'GoldRibbon', 'gold_ribbon', 336, 256);
  trail.trail = {...trail.trail, width: 36, endWidth: 0, life: 0.2, samples: 12};

  slash.animations = [{
    id: 'slash_small',
    name: '轻斩',
    duration: 0.6,
    loop: false,
    tracks: {
      blade_arc: [
        {time: 0, rotation: -30, x: 0, y: 0, easing: 'linear'},
        {time: 0.6, rotation: 60, x: 20, y: 0, easing: 'linear'}
      ]
    },
    effects: {
      gold_ribbon: [{start: 0, end: 0.6}]
    },
    events: []
  }];
  return slash;
}

function createSparksScene() {
  const sparks = newAsset('effect', 'sparks', 512, 512, PNG, {rootKind: 'group', rootName: 'sparks', rootOrigin: {x: 256, y: 256}});
  const emitter = addNode(sparks, 'emitter', 'root', 'SparkEmitter', 'spark_emitter', 256, 256);
  emitter.emitter = {...emitter.emitter, rate: 45, burst: 6, life: 0.4, speed: 120};
  sparks.animations = [{
    id: 'burst',
    name: '火星迸发',
    duration: 0.5,
    loop: false,
    tracks: {},
    effects: {
      spark_emitter: [{start: 0, end: 0.4}]
    },
    events: []
  }];
  return sparks;
}

function createHeroScene() {
  const hero = newAsset('character', 'Hero', 512, 512, PNG, {rootKind: 'group', rootName: 'Hero', rootOrigin: {x: 256, y: 256}});
  const arm = addNode(hero, 'bone', 'root', 'ArmR', 'arm_r', 256, 256);
  arm.tipX = 310; arm.tipY = 256;
  hero.animations = [{
    id: 'attack',
    name: '挥砍攻击',
    duration: 1.4,
    loop: false,
    tracks: {
      arm_r: [
        {time: 0, rotation: -20, x: 0, y: 0, easing: 'linear'},
        {time: 0.7, rotation: 50, x: 10, y: 0, easing: 'linear'},
        {time: 1.4, rotation: 0, x: 0, y: 0, easing: 'linear'}
      ]
    },
    events: []
  }];
  return hero;
}

test('v22 acceptance: Hero attack references gold_slash:slash_small & sparks without baking keys; editing slash in its own document updates Hero deterministically', () => {
  // Set up multi-document project with Hero, gold_slash, and sparks
  let workspace = createProject(createHeroScene(), {assetId: 'hero_asset', name: 'ActionRPG'});
  workspace = addPreset(workspace, createGoldSlashScene(), {assetId: 'slash_asset', path: '特效/gold_slash.atelier.json', open: false});
  workspace = addPreset(workspace, createSparksScene(), {assetId: 'sparks_asset', path: '特效/sparks.atelier.json', open: false});

  const heroDocId = workspace.activeDocumentId;
  const slashAdded = instantiateProjectAsset(workspace, heroDocId, 'slash_asset', {parent: 'arm_r', x: 310, y: 256, useClipTrack: false});
  workspace = slashAdded.project;
  const slashInstId = slashAdded.instanceId;

  const sparksAdded = instantiateProjectAsset(workspace, heroDocId, 'sparks_asset', {parent: 'arm_r', x: 320, y: 256, useClipTrack: false});
  workspace = sparksAdded.project;
  const sparksInstId = sparksAdded.instanceId;

  // Author Clip tracks on Hero's `attack` animation (upgrading/replacing baked bindings!)
  let heroScene = structuredClone(workspace.documents[heroDocId].scene);
  const slashSegId = addClipTrackSegment(heroScene, 'attack', slashInstId, {
    sourceClip: 'slash_small',
    start: 0.2,
    offset: 0.06,
    duration: 0.45,
    speed: 1.2,
    loop: false,
    fadeIn: 0.05,
    fadeOut: 0.05,
    stopMode: 'hide',
    mode: 'sync'
  }, {rebuildFn: refreshSceneInstances});

  addClipTrackSegment(heroScene, 'attack', sparksInstId, {
    sourceClip: 'burst',
    start: 0.25,
    offset: 0,
    duration: 0.5,
    speed: 1.0,
    loop: false,
    mode: 'sync'
  }, {rebuildFn: refreshSceneInstances});

  assert.ok(slashSegId);
  assert.deepEqual(validateProject(heroScene), []);
  workspace = updateDocument(workspace, heroDocId, {scene: heroScene});
  workspace = saveDocument(workspace, heroDocId);
  assert.deepEqual(validateProjectWorkspace(workspace), []);

  // CRITICAL: Hero's `attack.tracks` has ZERO baked child keys! Only `arm_r` exists!
  const heroSaved = workspace.documents[heroDocId].scene;
  assert.deepEqual(Object.keys(heroSaved.animations[0].tracks), ['arm_r'], 'parent attack tracks must contain zero baked child keys');
  assert.equal(heroSaved.animations[0].effects, undefined, 'parent attack effects must contain zero copied child windows');
  const attackTracksSnapshot = structuredClone(heroSaved.animations[0].tracks);

  // Before start (t = 0.1s): child slash & sparks are hidden, zero particles/ribbons
  const poseBefore = samplePose(heroSaved, 'attack', 0.1);
  const slashPlacementId = heroSaved.bones.find(b => b.id === slashInstId).sceneInstance.cache.placementId;
  assert.equal(poseBefore[slashPlacementId].opacity, 0);
  const fxBefore = sampleEffects(heroSaved, 'attack', 0.1);
  assert.equal(fxBefore.particles.length, 0);
  assert.equal(fxBefore.ribbons.length, 0);

  // Active scrub (t = 0.4s): slash is at childTime = 0.06 + (0.4 - 0.2)*1.2 = 0.30s (mid-arc: rotation 15°)
  const poseAt04First = samplePose(heroSaved, 'attack', 0.4);
  const fxAt04First = sampleEffects(heroSaved, 'attack', 0.4);
  const slashLayer = heroSaved.layers.find(l => l.instanceOwner === slashInstId);
  const vertsBeforeEdit = getLayerVertices(heroSaved, poseAt04First, slashLayer);
  assert.ok(fxAt04First.particles.length > 0, 'sparks particles emit during active Clip segment');
  assert.ok(fxAt04First.ribbons.length > 0, 'gold_slash ribbon trail renders during active Clip segment');

  // Scrub forward to 1.1s (after finish) and scrub backward to 0.4s -> 100% deterministic reproduction!
  const fxAfterEnd = sampleEffects(heroSaved, 'attack', 1.1);
  assert.equal(fxAfterEnd.particles.length, 0);
  assert.deepEqual(samplePose(heroSaved, 'attack', 0.4), poseAt04First, 'scrubbing reproduces identical pose');
  assert.deepEqual(sampleEffects(heroSaved, 'attack', 0.4), fxAt04First, 'scrubbing reproduces identical particles and trails');

  // Now open `gold_slash` in its OWN document, edit `slash_small` keys & trail width, and save!
  workspace = openDocument(workspace, 'slash_asset');
  const slashDocId = workspace.activeDocumentId;
  const editedSlash = structuredClone(workspace.documents[slashDocId].scene);
  editedSlash.animations[0].tracks.blade_arc[1].rotation = 130; // was 60° -> now 130° (diff 160° < 180°)!
  editedSlash.bones.find(b => b.id === 'gold_ribbon').trail.width = 92; // was 36 -> now 92!
  // Also rename the child clip's display name to verify stable ID link + reconciled name
  editedSlash.animations[0].name = '黄金重斩';
  workspace = updateDocument(workspace, slashDocId, {scene: editedSlash});
  workspace = saveDocument(workspace, slashDocId);
  assert.deepEqual(validateProjectWorkspace(workspace), []);

  // Inspect Hero after gold_slash was saved:
  const heroUpdated = workspace.documents[heroDocId].scene;
  // 1. Hero's attack.tracks was NEVER touched!
  assert.deepEqual(heroUpdated.animations[0].tracks, attackTracksSnapshot, 'editing child clip does not touch parent attack keys');
  // 2. Reconciled clip display name updated while stable sourceClip ID stayed intact
  assert.equal(heroUpdated.animations[0].clipTracks[slashInstId][0].sourceClip, 'slash_small');
  assert.equal(heroUpdated.animations[0].clipTracks[slashInstId][0].sourceClipName, '黄金重斩');
  // 3. Scrubbing Hero at t = 0.4s immediately produces the updated 130° blade trajectory!
  const poseAt04Updated = samplePose(heroUpdated, 'attack', 0.4);
  const vertsAfterEdit = getLayerVertices(heroUpdated, poseAt04Updated, heroUpdated.layers.find(l => l.instanceOwner === slashInstId));
  assert.notDeepEqual(vertsAfterEdit, vertsBeforeEdit, 'child clip edit propagated live to parent scrub');
  const derivedBladeId = heroUpdated.bones.find(b => b.id === slashInstId).sceneInstance.cache.nodeMap.blade_arc;
  // At childTime = 0.30s (50% of 0.6s), linear interpolation between -30° and +130° is +50° (was +15°)!
  near(poseAt04Updated[derivedBladeId].rotation, 50);
});

test('v22 Clip timing controls: offset, speed, loop, repetitions, fadeIn/fadeOut, stopMode hold vs hide', () => {
  const parent = createHeroScene();
  const resId = addSceneResource(parent, createGoldSlashScene(), {id: 'slash_res'});
  const instId = instantiateScene(parent, resId, {
    parent: 'root',
    clipId: 'attack',
    useClipTrack: true,
    clipTrack: {
      sourceClip: 'slash_small', // duration 0.6s: -30° -> +60°
      start: 0.1,
      offset: 0.3,   // starts halfway through child clip (+15°)
      duration: 1.0,
      speed: 2.0,    // 2x speed -> 0.6s child cycle takes 0.3s parent time
      loop: true,
      repetitions: 2, // stops after 2 full cycles (2 * 0.6s child = 0.6s parent time -> ends at t = 0.7s)
      fadeIn: 0.1,
      fadeOut: 0.2,
      stopMode: 'hold',
      mode: 'sync'
    }
  });
  assert.deepEqual(validateProject(parent), []);
  const cache = parent.bones.find(b => b.id === instId).sceneInstance.cache;
  const bladeId = cache.nodeMap.blade_arc;
  const placeId = cache.placementId;

  // At t = 0.15s (elapsed = 0.05s, halfway through 0.1s fadeIn): alpha = 0.5
  // childTime = (0.3 + 0.05 * 2.0) % 0.6 = 0.4s -> -30 + (0.4/0.6)*90 = +30°
  const p1 = samplePose(parent, 'attack', 0.15);
  near(p1[placeId].opacity, 0.5);
  near(p1[bladeId].rotation, 30);

  // At t = 0.3s (elapsed = 0.2s): raw = 0.3 + 0.4 = 0.7s -> wraps to 0.1s -> -30 + (0.1/0.6)*90 = -15°
  const p2 = samplePose(parent, 'attack', 0.3);
  near(p2[placeId].opacity, 1);
  near(p2[bladeId].rotation, -15);

  // At t = 0.8s (elapsed = 0.7s > 2 cycles = 0.6s parent time): stopMode === 'hold' keeps visible!
  const pHold = samplePose(parent, 'attack', 0.8);
  assert.ok(pHold[placeId].opacity > 0, 'hold mode keeps pose visible after repetitions complete');

  // Switch stopMode to 'hide' -> invisible once 2 repetitions finish!
  const segId = parent.animations[0].clipTracks[instId][0].id;
  updateClipTrackSegment(parent, 'attack', instId, segId, {stopMode: 'hide'});
  const pHide = samplePose(parent, 'attack', 0.8);
  near(pHide[placeId].opacity, 0);
});

test('v22 per-instance independent runtime clock isolates two instances sharing one source without mutating source', () => {
  const parent = createHeroScene();
  const slashSource = createGoldSlashScene();
  const resId = addSceneResource(parent, slashSource, {id: 'shared_slash'});
  const sourceSnapshot = structuredClone(parent.sceneLibrary[resId]);

  const instEarly = instantiateScene(parent, resId, {
    parent: 'root', x: 120, y: 200, clipId: 'attack', useClipTrack: true,
    clipTrack: {sourceClip: 'slash_small', start: 0.1, duration: 0.6, speed: 1, mode: 'independent'}
  });
  const instLate = instantiateScene(parent, resId, {
    parent: 'root', x: 360, y: 200, clipId: 'attack', useClipTrack: true,
    clipTrack: {sourceClip: 'slash_small', start: 0.4, duration: 0.6, speed: 1, mode: 'independent'}
  });

  const runtime = createClipPlaybackRuntime();
  const attack = parent.animations[0];

  // Advance parent from 0 -> 0.15s with realDt = 0.15s: instEarly triggers, instLate has not triggered yet
  runtime.step(parent, attack, 0, 0.15, 0.15);
  assert.ok(runtime.getInstanceState(instEarly));
  assert.equal(runtime.getInstanceState(instLate), null);

  // Now simulate parent running at 0.2x slow-mo (parent advances 0.15 -> 0.19s), while real wall-clock dt is 0.20s!
  // Because instEarly is 'independent', its own clock advances by full realDt (0.05 + 0.20 = 0.25s), NOT 0.04s!
  runtime.step(parent, attack, 0.15, 0.19, 0.20);
  near(runtime.getInstanceState(instEarly).localElapsed, 0.25);

  const poseLive = samplePose(parent, 'attack', 0.19, {clipRuntime: runtime});
  const earlyBlade = parent.bones.find(b => b.id === instEarly).sceneInstance.cache.nodeMap.blade_arc;
  const latePlace = parent.bones.find(b => b.id === instLate).sceneInstance.cache.placementId;
  // At localElapsed = 0.25s on 0.6s clip (-30° -> +60°): -30 + (0.25/0.6)*90 = +7.5°
  near(poseLive[earlyBlade].rotation, 7.5);
  near(poseLive[latePlace].opacity, 0, 1e-6);

  // Manual seek clears live runtime clocks so scrubbing at 0.19s is 100% deterministic (0.19 - 0.10 = 0.09s -> -16.5°)
  runtime.seek();
  const poseScrub = samplePose(parent, 'attack', 0.19, {clipRuntime: runtime});
  near(poseScrub[earlyBlade].rotation, -16.5);

  // Shared source definition was never mutated
  assert.deepEqual(parent.sceneLibrary[resId], sourceSnapshot);
});

test('v22 relink, upgrade, duplicate, localize, delete and Godot capability diagnostics remain valid and honest', () => {
  const parent = createHeroScene();
  const slashId = addSceneResource(parent, createGoldSlashScene(), {id: 'slash_a'});
  const altSlash = createGoldSlashScene();
  altSlash.name = 'crimson_slash';
  altSlash.animations[0].id = 'crimson_arc';
  altSlash.animations[0].name = '轻斩'; // matches by sourceClipName on relink!
  const altId = addSceneResource(parent, altSlash, {id: 'slash_b'});

  // Start with legacy binding, then upgrade to Clip track
  const inst = instantiateScene(parent, slashId, {parent: 'root', clipId: 'attack', sourceClip: 'slash_small', at: 0.15});
  upgradeBindingToClipTrack(parent, 'attack', inst, {rebuildFn: refreshSceneInstances});
  assert.equal(parent.bones.find(b => b.id === inst).sceneInstance.bindings.attack, undefined);
  assert.equal(parent.animations[0].clipTracks[inst].length, 1);

  assert.equal(godotExportDiagnostics(parent).some(d => d.code === 'unsupported-clip-track'), false);
  const broken=structuredClone(parent);delete broken.bones.find(b=>b.id===inst).sceneInstance;
  assert.equal(godotExportDiagnostics(broken).some(d=>d.code==='unsupported-clip-track'),true);

  // Relink instance to `slash_b` -> reconciles clip by matching name ('轻斩' -> 'crimson_arc')
  relinkSceneInstance(parent, inst, altId);
  assert.equal(parent.animations[0].clipTracks[inst][0].sourceClip, 'crimson_arc');
  assert.deepEqual(validateProject(parent), []);

  // Duplicate instance -> copies clipTracks cleanly
  const copyId = duplicateSceneInstance(parent, inst);
  assert.equal(parent.animations[0].clipTracks[copyId].length, 1);
  assert.deepEqual(validateProject(parent), []);

  // Delete duplicate & localize original -> cleans clipTracks completely
  deleteSceneInstance(parent, copyId);
  assert.equal(parent.animations[0].clipTracks[copyId], undefined);
  makeSceneLocal(parent, inst);
  assert.equal(parent.animations[0].clipTracks, undefined);
  assert.deepEqual(validateProject(parent), []);
});

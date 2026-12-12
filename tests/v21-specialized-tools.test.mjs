import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset, addNode, addImageNode} from '../dist/asset-model.js';
import {createProject, addPreset, renameAsset} from '../dist/project-model.js';
import {isBoneControllerNode, listSkinInfluenceNodes, listRigParentNodes, initialSkin} from '../dist/skin-tools.js';
import {createToolSessionStore} from '../dist/tool-session-store.js';
import {createSkeletonDesk, createSkinDesk, createImageCutDesk, createParticlesDesk} from '../dist/specialist-desks.js';
import {createAIController} from '../dist/ai.js';
import {assetDesk} from '../dist/asset-desk.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==';

function createRichScene(name = 'Hero', {withMockInstanceChild = true} = {}) {
  const scene = newAsset('character', name, 512, 512, PNG, {rootKind: 'group', rootName: name, rootOrigin: {x: 0, y: 0}});
  addNode(scene, 'node', 'root', 'LogicGroup', 'logic');
  addNode(scene, 'bone', 'root', 'Spine', 'spine', 0, 0);
  addNode(scene, 'bone', 'spine', 'CapeBone', 'cape_bone', 0, 40);
  addImageNode(scene, 'cape_bone', {src: PNG, width: 80, height: 120, name: 'Cape'}, 0, 40);
  addImageNode(scene, 'spine', {src: PNG, width: 60, height: 60, name: 'Helmet'}, 0, -30);
  addNode(scene, 'anchor', 'spine', 'HandSocket', 'hand_socket', 20, 10);
  addNode(scene, 'emitter', 'spine', 'Sparks', 'sparks', 0, 0);
  addNode(scene, 'trail', 'spine', 'SlashTrail', 'slash_trail', 0, 0);
  if (withMockInstanceChild) {
    // Simulated read-only linked instance child bone for filter unit checks
    scene.bones.push({id: 'inst_bone', name: 'LinkedBone', kind: 'bone', parent: 'root', instanceOwner: 'inst_root', x: 0, y: 0, tipX: 0, tipY: 20});
  }
  return scene;
}

function createFakeHost() {
  const listeners = new Map();
  let canvasEl = null;
  const host = {
    tabIndex: 0,
    classList: {add() {}},
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(val) {
      this._html = val;
      if (val.includes('data-skn-canvas') || val.includes('data-cut-canvas')) {
        canvasEl = {
          width: 300,
          height: 200,
          clientWidth: 300,
          clientHeight: 200,
          getBoundingClientRect: () => ({left: 0, top: 0, width: 300, height: 200}),
          setPointerCapture() {},
          getContext: () => ({
            setTransform() {}, clearRect() {}, fillRect() {}, strokeRect() {}, drawImage() {},
            beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, stroke() {}, fill() {}, arc() {},
            save() {}, restore() {}, translate() {}, scale() {}, putImageData() {},
            createImageData: (w, h) => ({width: w, height: h, data: new Uint8ClampedArray(w * h * 4)}),
            getImageData: (x, y, w, h) => ({width: w, height: h, data: new Uint8ClampedArray(w * h * 4)}),
            createLinearGradient: () => ({addColorStop() {}})
          })
        };
      } else {
        canvasEl = null;
      }
    },
    contains: () => false,
    addEventListener(type, fn) { listeners.set(type, fn); },
    dispatchKey(key, extra = {}) {
      let prevented = false;
      listeners.get('keydown')?.({key, preventDefault() { prevented = true; }, stopPropagation() {}, target: {tagName: 'DIV'}, ...extra});
      return prevented;
    },
    querySelector(sel) {
      if ((sel === '[data-skn-canvas]' || sel === '[data-cut-canvas]') && canvasEl) return canvasEl;
      return null;
    },
    querySelectorAll() { return []; },
    getCanvas() { return canvasEl; }
  };
  return host;
}

test('v21 bone picker strictly lists bones and compatible controllers, excluding particles, trails, arbitrary sprites and linked children', () => {
  const scene = createRichScene();
  const capeLayer = scene.layers.find(l => l.name === 'Cape');
  const helmetSpriteNode = scene.layers.find(l => l.name === 'Helmet').bone;
  // Add an unrelated standalone Sprite2D node
  const propSprite = addImageNode(scene, 'root', {src: PNG, width: 32, height: 32, name: 'RockProp'}, 100, 100);

  const influences = listSkinInfluenceNodes(scene, capeLayer);
  const ids = influences.map(n => n.id);

  // Includes Bone2D nodes and Node2D root controller
  assert.ok(ids.includes('spine'));
  assert.ok(ids.includes('cape_bone'));
  assert.ok(ids.includes('root'));

  // Excludes non-spatial Node, Particles2D, Trail2D, Marker2D, read-only linked bone, and unrelated Sprite2D
  assert.equal(ids.includes('logic'), false, 'non-spatial Node excluded');
  assert.equal(ids.includes('sparks'), false, 'Particles2D excluded');
  assert.equal(ids.includes('slash_trail'), false, 'Trail2D excluded');
  assert.equal(ids.includes('hand_socket'), false, 'Marker2D excluded');
  assert.equal(ids.includes('inst_bone'), false, 'read-only instance child bone excluded');
  assert.equal(ids.includes(propSprite.id), false, 'arbitrary unrelated Sprite2D excluded');
  assert.equal(ids.includes(helmetSpriteNode), false, 'sibling Helmet Sprite2D excluded from Cape bone picker');

  // If a layer itself is owned by a Sprite2D node, its own owner stays included for baseline weights
  const propLayer = scene.layers.find(l => l.bone === propSprite.id);
  const propInfluences = listSkinInfluenceNodes(scene, propLayer).map(n => n.id);
  assert.equal(propInfluences.includes(propSprite.id), true, 'layer own host node is allowed');
  assert.equal(propInfluences.includes('sparks'), false);

  // Rig parent candidates exclude emitters, trails, arbitrary sprites and blocked subtrees
  const rigParents = listRigParentNodes(scene, {excludeIds: new Set(['cape_bone'])}).map(n => n.id);
  assert.ok(rigParents.includes('root'));
  assert.ok(rigParents.includes('logic'));
  assert.ok(rigParents.includes('spine'));
  assert.equal(rigParents.includes('cape_bone'), false);
  assert.equal(rigParents.includes('sparks'), false);
  assert.equal(rigParents.includes('slash_trail'), false);
  assert.equal(rigParents.includes(propSprite.id), false);
  assert.equal(isBoneControllerNode(scene.bones.find(n => n.id === 'sparks')), false);
});

test('v21 canceled weight brush stroke leaves zero change while completed stroke stages draft, prompts on close, and persists across tab switches', () => {
  const docAScene = createRichScene('HeroA');
  const capeA = docAScene.layers.find(l => l.name === 'Cape');
  capeA.skin = initialSkin(docAScene, capeA);
  const originalWeights = structuredClone(capeA.skin);

  const docBScene = createRichScene('HeroB');

  const store = createToolSessionStore();
  let activeDocId = 'doc_A';
  let activeScene = docAScene;
  let selectedNodeId = 'spine';
  let selectedLayerId = capeA.id;
  let revision = 1;
  const commits = [];

  const host = createFakeHost();
  const skinDesk = createSkinDesk({
    host,
    sessionStore: store,
    getContext: () => ({
      documentId: activeDocId,
      project: activeScene,
      revision,
      stage: 'assets',
      mesh: true,
      tool: 'move',
      selection: {nodeId: selectedNodeId, layerId: selectedLayerId}
    }),
    selectLayer: id => { selectedLayerId = id; },
    selectNode: id => { selectedNodeId = id; },
    importSprite: () => {},
    createBone: () => {},
    toggleWireframe: () => {},
    toggleWeightBrush: () => {},
    commit: (label, fn) => { commits.push(label); fn(activeScene); revision++; return true; }
  });

  // Shared selection convention: selecting 'spine' bone syncs active influence bone in Skin Desk
  const sessionA = store.getSession('doc_A', 'skin');
  assert.equal(sessionA.boneId, 'spine');
  assert.equal(sessionA.layerId, capeA.id);
  // Bone dropdown HTML contains Spine & CapeBone, never Sparks or SlashTrail
  assert.match(host.innerHTML, /Spine \(Bone2D\)/);
  assert.doesNotMatch(host.innerHTML, /Sparks/);
  assert.doesNotMatch(host.innerHTML, /SlashTrail/);

  // 1. Start a brush stroke on the weight canvas, drag, then press Escape -> ZERO change!
  const canvas = host.getCanvas();
  assert.ok(canvas, 'weight map canvas rendered');
  canvas.onpointerdown({button: 0, pointerId: 1, clientX: 150, clientY: 100, preventDefault() {}});
  canvas.onpointermove({pointerId: 1, clientX: 155, clientY: 110});
  assert.equal(host.dispatchKey('Escape'), true, 'Escape cancels active brush stroke');
  canvas.onpointerup({type: 'pointerup', pointerId: 1, clientX: 155, clientY: 110});

  assert.equal(sessionA.drafts.size, 0, 'canceled stroke creates no draft');
  assert.equal(sessionA.undo.length, 0, 'canceled stroke pushes no undo entry');
  assert.equal(store.hasPendingDraft({documentId: 'doc_A', panelId: 'skin'}), false);
  assert.deepEqual(capeA.skin, originalWeights, 'committed layer skin untouched');

  // Also verify pointercancel aborts cleanly
  canvas.onpointerdown({button: 0, pointerId: 2, clientX: 150, clientY: 100, preventDefault() {}});
  canvas.onpointercancel({type: 'pointercancel', pointerId: 2});
  assert.equal(sessionA.drafts.size, 0);

  // 2. Complete a real brush stroke -> creates pending draft for doc_A
  sessionA.power = 75;
  sessionA.zoom = 1.8;
  canvas.onpointerdown({button: 0, pointerId: 3, clientX: 150, clientY: 100, preventDefault() {}});
  canvas.onpointermove({pointerId: 3, clientX: 160, clientY: 115});
  canvas.onpointerup({type: 'pointerup', pointerId: 3, clientX: 160, clientY: 115});

  assert.equal(sessionA.drafts.size, 1, 'completed stroke stages draft');
  assert.equal(sessionA.undo.length, 1);
  assert.equal(store.hasPendingDraft({documentId: 'doc_A', panelId: 'skin'}), true);
  assert.match(store.describePendingDraft({documentId: 'doc_A'}).summary, /蒙皮/);
  // Committed project skin is still untouched until Apply!
  assert.deepEqual(capeA.skin, originalWeights);

  // 3. Switch to doc_B and back to doc_A -> tool state & unapplied draft survive intact!
  activeDocId = 'doc_B';
  activeScene = docBScene;
  selectedNodeId = 'cape_bone';
  selectedLayerId = docBScene.layers[0].id;
  skinDesk.render();
  assert.equal(store.hasPendingDraft({documentId: 'doc_B', panelId: 'skin'}), false);
  assert.equal(store.getSession('doc_B', 'skin').zoom, 1);

  // Return to doc_A
  activeDocId = 'doc_A';
  activeScene = docAScene;
  selectedNodeId = 'spine';
  selectedLayerId = capeA.id;
  skinDesk.render();
  assert.equal(store.getSession('doc_A', 'skin').zoom, 1.8, 'zoom restored after document switch');
  assert.equal(store.getSession('doc_A', 'skin').power, 75, 'brush power restored after document switch');
  assert.equal(store.hasPendingDraft({documentId: 'doc_A', panelId: 'skin'}), true, 'pending draft preserved across document switch');

  // 4. Apply draft -> commits 1 atomic undoable edit to doc_A and clears pending draft
  assert.equal(skinDesk.applyDraft(), true);
  assert.equal(commits.length, 1);
  assert.notDeepEqual(capeA.skin, originalWeights, 'weights updated in document after explicit apply');
  assert.equal(store.hasPendingDraft({documentId: 'doc_A', panelId: 'skin'}), false);
});

test('v21 dockable Cut/Repair & Particles desks open cleanly, AI Chat and AI Settings are separate, and scene rename syncs root label', () => {
  const scene = createRichScene('Knight');
  const store = createToolSessionStore();
  const ctx = () => ({
    documentId: 'doc_knight',
    project: scene,
    revision: 1,
    animationId: scene.animations[0].id,
    selection: {nodeId: 'sparks', layerId: scene.layers[0].id}
  });

  // Cut Desk renders both Cut and Edge Repair sub-modes with strictly filtered parent bone picker
  const cutHost = createFakeHost();
  const cutDesk = createImageCutDesk({
    host: cutHost, getContext: ctx, sessionStore: store,
    selectLayer: () => {}, importSprite: () => {},
    applyCutSplit: async () => true, applyEdgeRepairResult: async () => true
  });
  assert.match(cutHost.innerHTML, /部件拆层/);
  assert.match(cutHost.innerHTML, /边缘补绘/);
  assert.match(cutHost.innerHTML, /Spine \(Bone2D\)/);
  assert.doesNotMatch(cutHost.innerHTML, /Sparks \(Particles2D\)/, 'Cut parent bone picker excludes particles');
  cutDesk.setSubMode('repair');
  assert.match(cutHost.innerHTML, /应用边缘补绘/);

  // Particles Desk lists Particles2D and Trail2D nodes
  const fxHost = createFakeHost();
  createParticlesDesk({
    host: fxHost, getContext: ctx, sessionStore: store,
    fxDesk: {panelHTML: b => `<div class="mock-fx">${b.name}</div>`, bindPanel() {}},
    selectNode: () => {}, addFxDialog: () => {}
  });
  assert.match(fxHost.innerHTML, /Sparks/);
  assert.match(fxHost.innerHTML, /SlashTrail/);
  assert.match(fxHost.innerHTML, /mock-fx/);

  // AI Chat without inline settings routes connection button to separate AI Settings window
  let openedSettings = 0;
  const ai = createAIController({
    getProject: () => scene,
    getAnimationId: () => scene.animations[0].id,
    getSelectedBone: () => 'spine',
    applyEdits: () => true,
    onOpenSettings: () => { openedSettings++; }
  });
  const chatHtml = ai.renderHTML({includeInlineSettings: false});
  assert.doesNotMatch(chatHtml, /data-ai-connection-details/, 'AI Chat window does not embed inline connection settings');
  assert.match(chatHtml, /AI 设置…/);
  assert.match(ai.settingsHTML(), /data-ai-settings/, 'AI Settings has its own standalone form');
  assert.equal(openedSettings, 0);

  // Scene tree node-type filter reveals matching nodes and their ancestor chain
  const treeEl = {setAttribute() {}, innerHTML: '', querySelectorAll: () => [], querySelector: () => null};
  const prevDoc = globalThis.document;
  globalThis.document = {getElementById: id => id === 'treeList' ? treeEl : {querySelector: () => null}};
  try {
    const desk = assetDesk({
      project: () => scene, state: {selected: 'root', stage: 'assets', revision: 1},
      stop() {}, refresh() {}, toast() {}, closeDialog() {}, modal() {}, commit: () => true,
      getSelectedIds: () => ['root']
    });
    desk.tree('', 'fx');
    assert.match(treeEl.innerHTML, /data-bone="root"/, 'ancestor root kept visible');
    assert.match(treeEl.innerHTML, /data-bone="spine"/, 'ancestor spine kept visible');
    assert.match(treeEl.innerHTML, /data-bone="sparks"/, 'Particles2D visible under fx filter');
    assert.match(treeEl.innerHTML, /data-bone="slash_trail"/, 'Trail2D visible under fx filter');
    assert.doesNotMatch(treeEl.innerHTML, /data-bone="hand_socket"/, 'non-FX Marker2D filtered out');
  } finally {
    globalThis.document = prevDoc;
  }

  // Renaming scene asset syncs default matching root node name while keeping internal IDs unchanged
  const validKnight = createRichScene('Knight', {withMockInstanceChild: false});
  const validPaladin = createRichScene('Paladin', {withMockInstanceChild: false});
  let project = createProject(validKnight, {assetId: 'knight_asset', name: 'Project'});
  project = addPreset(project, validPaladin, {assetId: 'paladin_asset', path: '角色/Paladin.atelier.json', open: true});
  assert.equal(project.assets.paladin_asset.scene.bones[0].name, 'Paladin');
  assert.equal(project.assets.paladin_asset.scene.bones[0].id, 'root');
  project = renameAsset(project, 'paladin_asset', {name: 'Valkyrie'});
  assert.equal(project.assets.paladin_asset.name, 'Valkyrie');
  assert.equal(project.assets.paladin_asset.scene.name, 'Valkyrie');
  assert.equal(project.assets.paladin_asset.scene.bones[0].name, 'Valkyrie', 'root label stays aligned with renamed scene');
  assert.equal(project.assets.paladin_asset.scene.bones[0].id, 'root', 'internal root ID stays internal');
});

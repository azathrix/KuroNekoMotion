import test, {before, after, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
  newAsset, addNode, addImageNode, nodeOf, presetRoot, typeOf,
  previewNodeTypeChange, changeNodeType, VALID_NODE_KINDS, nodeClassName, findNodeTypes
} from '../dist/asset-model.js';
import {validateProject, exportRuntime, samplePose, getLayerVertices} from '../dist/engine.js';
import {
  createProject, addPreset, instantiateProjectAsset, validateProjectWorkspace, extractAndReplaceBranch
} from '../dist/project-model.js';
import {createProjectController} from '../dist/project-controller.js';
import {loadProjectWorkspace} from '../dist/project-store.js';
import {assetDesk, renderNodeTypeTreeHTML} from '../dist/asset-desk.js';
import {createSkeletonDesk, createSkinDesk} from '../dist/specialist-desks.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==';
const copy = value => structuredClone(value);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);

const records = new Map();
const oldIndexedDB = globalThis.indexedDB, oldDocument = globalThis.document;
let elements = new Map();
const decode = text => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const database = {
  objectStoreNames: {contains: () => true},
  close() {},
  transaction(name, mode) {
    assert.equal(name, 'workspaces');
    const staged = [], tx = {error: null};
    let pending = 0, scheduled = false;
    function complete() {
      if (mode !== 'readwrite' || scheduled || pending) return;
      scheduled = true;
      queueMicrotask(() => {
        if (pending) { scheduled = false; return; }
        for (const [op, val] of staged) if (op === 'put') records.set(val.id, copy(val)); else records.delete(val);
        tx.oncomplete?.();
      });
    }
    tx.abort = () => {};
    tx.objectStore = () => ({
      put(val) { staged.push(['put', copy(val)]); complete(); return {}; },
      delete(id) { staged.push(['delete', id]); complete(); return {}; },
      get(id) { const req = {}; pending++; queueMicrotask(() => { req.result = records.has(id) ? copy(records.get(id)) : undefined; req.onsuccess?.(); pending--; complete(); }); return req; },
      getAll() { const req = {}; queueMicrotask(() => { req.result = [...records.values()].map(copy); req.onsuccess?.(); }); return req; }
    });
    return tx;
  }
};

before(() => {
  globalThis.indexedDB = {open() { const req = {result: database}; queueMicrotask(() => req.onsuccess?.()); return req; }};
  globalThis.document = {getElementById: id => elements.get(id) || null};
});
beforeEach(() => { records.clear(); elements.clear(); });
after(() => {
  if (oldIndexedDB === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = oldIndexedDB;
  if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument;
});

function createLampScene() {
  const scene = newAsset('scene', 'Workshop', 600, 400, PNG, {rootKind: 'node'});
  const lamp = addNode(scene, 'group', 'root', 'Lamp', 'lamp', 240, 180);
  lamp.setupTransform = {x: 35, y: -15, rotation: 12, sx: 1.1, sy: 0.95};
  addImageNode(scene, 'lamp', {src: PNG, width: 24, height: 36, name: 'Shade'}, 240, 160);
  scene.appearances.warm = {name: '暖光', texture: null};
  scene.textures.warm_tex = {src: PNG, width: 24, height: 36, name: 'WarmShade'};
  scene.layers[0].textureOverrides = {warm: 'warm_tex'};
  return scene;
}

function controllerHarness() {
  let current = null, revision = 0, view = {}, history = {past: [], future: []}, selected = ['root'];
  const toasts = [], focusedAssets = [];
  const modal = (title, body, footer) => {
    elements = new Map();
    const html = body + footer;
    for (const tag of html.matchAll(/<(?:input|button|select|div)\b[^>]*>/g)) {
      const id = /\bid="([^"]*)"/.exec(tag[0])?.[1];
      if (!id) continue;
      elements.set(id, {
        id,
        value: decode(/\bvalue="([^"]*)"/.exec(tag[0])?.[1] || ''),
        checked: /\bchecked\b/.test(tag[0]),
        disabled: /\bdisabled\b/.test(tag[0]),
        onclick: null, onkeydown: null, onchange: null,
        select() {}, focus() {},
        setAttribute(key, value) { this[key] = value; },
        removeAttribute(key) { delete this[key]; },
        querySelectorAll() { return []; }
      });
    }
    const selMatch = /<select\b[^>]*id="newPresetType"[^>]*>([\s\S]*?)<\/select>/.exec(html);
    if (selMatch && elements.has('newPresetType')) {
      const selectedOpt = /<option\b[^>]*value="([^"]*)"[^>]*selected/.exec(selMatch[1]);
      elements.get('newPresetType').value = selectedOpt?.[1] || 'generic';
    }
  };
  const api = {
    getScene: () => current,
    getRevision: () => revision,
    captureView: () => copy(view),
    captureHistory: () => copy(history),
    getAnimation: () => current.animations[0],
    getSelectedNode: () => selected[0] || current.bones[0].id,
    getSelectedIds: () => [...selected],
    canEdit: () => true,
    stop() {}, onBusy() {}, renderStatus() {},
    modal,
    closeDialog: () => { elements.clear(); },
    toast: (message, error = false) => toasts.push({message, error}),
    prepareScene: async value => copy(value),
    newPreset: (name, rootKind, opts = {}) => newAsset(opts.type || 'generic', name, opts.width || 600, opts.height || 400, PNG, {rootKind, rootName: opts.rootName, rootOrigin: opts.rootOrigin}),
    download() {},
    async activateScene(value, document, options = {}) {
      current = copy(value); revision++;
      if (!options.preserveView) view = {stage: 'assets', time: 0, animation: value.animations[0].id, ...copy(document.view)};
      history = copy(document.history);
      selected = [view.selected || current.bones[0].id];
    },
    async installSceneChange(value, label, id) {
      history.past.push({label, project: copy(current)});
      history.future = [];
      current = copy(value); revision++;
      selected = [id]; view.selected = id;
    }
  };
  const controller = createProjectController(api);
  controller.attachUI({render() {}, focusAsset: id => focusedAssets.push(id)});
  async function idle() {
    for (let i = 0; i < 100; i++) { if (!controller.busy) return; await new Promise(r => setImmediate(r)); }
    assert.fail('controller did not settle');
  }
  function undo() {
    const entry = history.past.pop();
    assert.ok(entry, 'expected undo entry');
    history.future.push({label: entry.label, project: copy(current)});
    current = controller.normalizeScene(copy(entry.project));
    revision++;
    controller.capture();
  }
  function redo() {
    const entry = history.future.pop();
    assert.ok(entry, 'expected redo entry');
    history.past.push({label: entry.label, project: copy(current)});
    current = controller.normalizeScene(copy(entry.project));
    revision++;
    controller.capture();
  }
  function edit(fn, label = 'Edit') {
    history.past.push({label, project: copy(current)});
    history.future = [];
    current = copy(current);
    fn(current);
    revision++;
  }
  return {
    controller, toasts, focusedAssets, idle, undo, redo, edit,
    scene: () => current,
    select: ids => { selected = [...ids]; },
    history: () => copy(history)
  };
}

test('v20 new presets accept Node, Node2D and every valid functional node class as root', () => {
  for (const rootKind of VALID_NODE_KINDS) {
    const preset = newAsset('generic', 'Root ' + rootKind, 320, 240, PNG, {rootKind});
    const root = presetRoot(preset);
    assert.equal(root.kind, rootKind);
    assert.equal(root.name, nodeClassName(rootKind));
    assert.deepEqual(validateProject(preset), []);
    const exported = exportRuntime(preset);
    assert.equal(exported.bones[0].kind, rootKind);
  }
  assert.throws(() => newAsset('generic', 'Bad', 320, 240, PNG, {rootKind: 'camera'}), /有效的预设根节点类型/);

  // Functional root presets can also be instantiated as linked instances inside a host scene
  const emitterPreset = newAsset('effect', 'Spark Root', 200, 200, PNG, {rootKind: 'emitter'});
  emitterPreset.animations[0].effects = {root: [{start: 0, end: 1}]};
  let project = createProject(newAsset('scene', 'Stage', 400, 300, PNG, {rootKind: 'group'}), {assetId: 'stage'});
  project = addPreset(project, emitterPreset, {assetId: 'spark', open: false});
  const inserted = instantiateProjectAsset(project, 'stage', 'spark', {parent: 'root', x: 180, y: 120});
  assert.deepEqual(validateProjectWorkspace(inserted.project), []);
  const stageScene = inserted.project.documents.stage.scene;
  assert.ok(stageScene.bones.some(n => n.instanceOwner === inserted.instanceId && n.kind === 'emitter'));
});

test('new scene keeps the chosen type and dialog through IME confirmation and a duplicate name', async () => {
  const app = controllerHarness();
  await app.controller.initialize(createLampScene(), {draft: false});
  await app.controller.newPreset({name:'流光',rootKind:'group',untitled:false});
  const count = app.controller.getAssetList().length;
  app.controller.newPresetDialog({rootKind:'emitter'});
  const name = elements.get('newPresetName'), error = elements.get('newPresetError');
  name.value = '流光';
  name.onkeydown({key:'Enter',isComposing:true});
  assert.ok(!error.textContent);
  elements.get('newPresetAccept').onclick();
  assert.match(error.textContent, /流光/);
  assert.equal(name['aria-invalid'], 'true');
  assert.equal(name.value, '流光');
  assert.equal(app.controller.getAssetList().length, count);
  name.value = '流光粒子';
  name.oninput();
  assert.equal(error.textContent, '');
  assert.equal(name['aria-invalid'], undefined);
  name.onkeydown({key:'Enter',preventDefault(){}});
  await app.idle();
  assert.equal(app.controller.getAssetList().length, count+1);
  assert.equal(app.scene().bones[0].kind, 'emitter');
  assert.equal(app.scene().name, '流光粒子');
});

test('v20 newPresetDialog creates a scene in target resource folder with (0,0) root origin, matching root name, no canvas size/folder/purpose inputs, and cancel does nothing', async () => {
  const app = controllerHarness();
  await app.controller.initialize(createLampScene(), {draft: false});
  const beforeAssets = Object.keys(app.controller.getProject().assets).length;
  const beforeTabs = app.controller.getProject().openTabIds.length;

  // Open dialog and cancel
  app.controller.newPresetDialog();
  assert.ok(elements.has('newPresetRootKind'));
  assert.equal(elements.has('newPresetType'), false, 'purpose selector should be removed from UI');
  assert.equal(elements.has('newPresetFolder'), false, 'folder input should be removed from newPresetDialog');
  assert.equal(elements.has('newPresetWidth'), false, 'canvas width input should be removed from newPresetDialog');
  assert.equal(elements.has('newPresetHeight'), false, 'canvas height input should be removed from newPresetDialog');
  elements.get('newPresetCancel').onclick();
  await app.idle();
  assert.equal(app.controller.getProject().openTabIds.length, beforeTabs);
  assert.equal(Object.keys(app.controller.getProject().assets).length, beforeAssets);

  // Create target folder via newFolder (which uses includeFolder: false)
  app.controller.newFolder('root');
  assert.equal(elements.has('projectAssetFolder'), false, 'newFolder should not ask for parent directory');
  elements.get('projectAssetName').value = '特效';
  elements.get('projectAssetAccept').onclick();
  await app.idle();
  const fxFolder = Object.values(app.controller.getProject().folders).find(f => f.path === '特效');
  assert.ok(fxFolder);

  // Open dialog on target folder and create a Particles2D-rooted scene directly in that folder
  app.controller.newPresetDialog({folderId: fxFolder.id});
  elements.get('newPresetName').value = 'Fireball';
  elements.get('newPresetRootKind').value = 'emitter';
  elements.get('newPresetAccept').onclick();
  await app.idle();

  assert.equal(app.controller.getProject().openTabIds.length, beforeTabs + 1);
  assert.equal(Object.keys(app.controller.getProject().assets).length, beforeAssets + 1, 'new scene appears immediately in resources');
  assert.equal(app.scene().bones[0].kind, 'emitter');
  assert.equal(app.scene().bones[0].name, 'Fireball', 'root node name matches scene name');
  assert.equal(app.scene().bones[0].x, 0);
  assert.equal(app.scene().bones[0].y, 0);
  const createdAsset = app.controller.getProject().assets[app.controller.getActiveAssetId()];
  assert.equal(createdAsset.path, '特效/Fireball.atelier.json');
  assert.deepEqual(validateProjectWorkspace(app.controller.getProject()), []);
});

test('v20 node class conversion previews incompatibilities, rejects unconfirmed destructive edits and enforces blockers', () => {
  const scene = newAsset('generic', 'Convert test', 400, 300, PNG, {rootKind: 'node'});
  const group = addNode(scene, 'group', 'root', 'Holder', 'holder', 150, 120);
  group.setupTransform = {x: 10, y: 5, rotation: 20, sx: 1, sy: 1};
  scene.animations[0].tracks.holder = [{time: 0, rotation: 15}, {time: 1, rotation: 30}];
  const sprite = addImageNode(scene, 'holder', {src: PNG, width: 20, height: 20, name: 'Icon'}, 160, 130);
  addNode(scene, 'emitter', 'root', 'Sparks', 'sparks', 200, 150);
  scene.animations[0].effects = {sparks: [{start: 0, end: 1}]};
  scene.animations[0].propertyTracks = {sparks: {'emitter.rate': [{time: 0, value: 20}]}};

  // 1. Non-destructive root conversion: Node -> Node2D
  const rootPreview = previewNodeTypeChange(scene, 'root', 'group');
  assert.equal(rootPreview.allowed, true);
  assert.equal(rootPreview.destructive, false);
  changeNodeType(scene, 'root', 'group');
  assert.equal(presetRoot(scene).kind, 'group');
  assert.equal(presetRoot(scene).name, 'Node2D');
  assert.equal(typeOf(scene), 'generic');
  assert.deepEqual(validateProject(scene), []);

  // 2. Non-destructive spatial -> spatial conversion preserves setupTransform, tracks and layers
  const spatialPreview = previewNodeTypeChange(scene, 'holder', 'bone');
  assert.equal(spatialPreview.allowed, true);
  assert.equal(spatialPreview.destructive, false);
  changeNodeType(scene, 'holder', 'bone');
  assert.equal(nodeOf(scene, 'holder').kind, 'bone');
  assert.deepEqual(nodeOf(scene, 'holder').setupTransform, {x: 10, y: 5, rotation: 20, sx: 1, sy: 1});
  assert.equal(scene.animations[0].tracks.holder.length, 2);

  // 3. Hard blocker: Sprite2D with image attachment cannot convert to non-spatial Node
  const spriteToNode = previewNodeTypeChange(scene, sprite.id, 'node');
  assert.equal(spriteToNode.allowed, false);
  assert.match(spriteToNode.blockers[0], /图片附件/);
  const beforeBlocked = copy(scene);
  assert.throws(() => changeNodeType(scene, sprite.id, 'node', {allowDestructive: true}), /图片附件/);
  assert.deepEqual(scene, beforeBlocked);

  // 4. Destructive conversion: holder (with setupTransform & pose keys) -> Node
  const holderToNode = previewNodeTypeChange(scene, 'holder', 'node');
  assert.equal(holderToNode.allowed, true);
  assert.equal(holderToNode.destructive, true);
  assert.ok(holderToNode.removed.some(line => /初始二维变换/.test(line)));
  assert.ok(holderToNode.removed.some(line => /姿势关键帧/.test(line)));
  const beforeDestructive = copy(scene);
  assert.throws(() => changeNodeType(scene, 'holder', 'node'), /不兼容/);
  assert.deepEqual(scene, beforeDestructive);
  changeNodeType(scene, 'holder', 'node', {allowDestructive: true});
  assert.equal(nodeOf(scene, 'holder').kind, 'node');
  assert.equal(Object.hasOwn(nodeOf(scene, 'holder'), 'x'), false);
  assert.equal(scene.animations[0].tracks.holder, undefined);
  assert.deepEqual(validateProject(scene), []);

  // 5. Destructive conversion: Particles2D -> Node2D removes emitter config, windows and property tracks
  const fxToGroup = previewNodeTypeChange(scene, 'sparks', 'group');
  assert.equal(fxToGroup.allowed, true);
  assert.equal(fxToGroup.destructive, true);
  assert.ok(fxToGroup.removed.some(line => /粒子发射器/.test(line)));
  assert.ok(fxToGroup.removed.some(line => /发射时段/.test(line)));
  assert.ok(fxToGroup.removed.some(line => /属性动画/.test(line)));
  assert.throws(() => changeNodeType(scene, 'sparks', 'group'), /不兼容/);
  changeNodeType(scene, 'sparks', 'group', {allowDestructive: true});
  assert.equal(nodeOf(scene, 'sparks').kind, 'group');
  assert.equal(nodeOf(scene, 'sparks').emitter, undefined);
  assert.equal(scene.animations[0].effects.sparks, undefined);
  assert.equal(scene.animations[0].propertyTracks.sparks, undefined);
  assert.deepEqual(validateProject(scene), []);
});

test('v20 root and normal nodes share unified tree HTML, draggable, context menu and arrow cursor CSS', async () => {
  const scene = createLampScene();
  const listEl = {
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    innerHTML: '',
    querySelectorAll() { return []; },
    querySelector() { return null; }
  };
  const oldDoc = globalThis.document;
  globalThis.document = {getElementById: id => id === 'treeList' ? listEl : {querySelector() { return null; }}};
  let lastMenu = null;
  const savedCalls = [];
  const state = {selected: 'root', stage: 'assets', revision: 1};
  try {
    const desk = assetDesk({
      project: () => scene, state, stop() {}, refresh() {}, toast() {}, closeDialog() {},
      modal() {}, commit(l, fn) { fn(scene); return true; },
      getSelectedIds: () => [state.selected],
      selectNodes: (ids, {primary}) => { state.selected = primary; },
      onSaveBranch: id => savedCalls.push(id),
      contextMenu: menu => { lastMenu = menu; }
    });
    desk.tree('');
    assert.doesNotMatch(listEl.innerHTML, /an-preset-root/);
    assert.doesNotMatch(listEl.innerHTML, /an-root-type/);
    assert.match(listEl.innerHTML, /data-bone="root" draggable="true"/);
    assert.match(listEl.innerHTML, /data-bone="lamp" draggable="true"/);

    desk.context('root', {x: 10, y: 10});
    const rootLabels = lastMenu.items.filter(i => !i.separator).map(i => i.label);
    desk.context('lamp', {x: 10, y: 10});
    const childLabels = lastMenu.items.filter(i => !i.separator).map(i => i.label);
    assert.deepEqual(rootLabels, childLabels);
    assert.ok(rootLabels.includes('更改类型…'));
    assert.ok(rootLabels.includes('保存为场景…'));
    assert.ok(!rootLabels.some(l => l.includes('保存分支为预设')));
    await lastMenu.items.find(i => i.label === '保存为场景…').action();
    assert.deepEqual(savedCalls, ['lamp']);
  } finally {
    globalThis.document = oldDoc;
  }

  const [deskCss, stylesCss, interactCss, projectCss] = await Promise.all([
    readFile(new URL('../dist/asset-desk.css', import.meta.url), 'utf8'),
    readFile(new URL('../dist/styles.css', import.meta.url), 'utf8'),
    readFile(new URL('../dist/editor-interaction.css', import.meta.url), 'utf8'),
    readFile(new URL('../dist/project-ui.css', import.meta.url), 'utf8')
  ]);
  assert.doesNotMatch(deskCss, /\.an-row\[draggable=true\]\{cursor:grab\}/);
  assert.doesNotMatch(deskCss, /\.an-preset-root\{/);
  assert.doesNotMatch(stylesCss, /\.tree-row\{[^}]*cursor:pointer/);
  assert.doesNotMatch(interactCss, /\.layer-row\[draggable=true\]\{cursor:grab\}/);
  assert.doesNotMatch(projectCss, /\.pu-file-row\[draggable=true\]\{cursor:grab\}/);
});

test('save branch uses the current folder for context commands and honors an explicit root drop over the draft suggestion', async () => {
  const app = controllerHarness();
  await app.controller.initialize(createLampScene(), {draft:false});
  await app.controller.newPreset({name:'分镜',rootKind:'group',folderId:'草稿目录'});
  app.controller.attachUI({render(){},getFolder:()=> '特效'});
  app.controller.saveBranch({ids:['root']});
  assert.equal(elements.get('projectAssetFolder').value, '特效');
  elements.get('projectAssetCancel').onclick();
  app.controller.saveBranch({ids:['root'],folderId:'root'});
  assert.equal(elements.get('projectAssetFolder').value, '');
  elements.get('projectAssetCancel').onclick();
  assert.equal(app.controller.getActiveAssetId(), null);
});

test('extracting and replacing a logical or spatial branch from a zero-origin scene preserves every image vertex',()=>{
  for(const kind of ['group','node']){
    const room=newAsset('generic','Room',1024,1024,PNG,{rootKind:'group',rootOrigin:{x:0,y:0}});
    const branch=addNode(room,kind,'root','Lamp','lamp',30,40);
    const light=addImageNode(room,branch.id,{src:PNG,width:24,height:36,name:'Glow'},45,65);
    room.animations[0].tracks[light.id]=[{time:0,x:3},{time:1,x:17}];
    const project=createProject(room),id=project.activeDocumentId;
    const result=extractAndReplaceBranch(project,id,[branch.id],{name:'Extracted',replace:true});
    const replaced=result.project.documents[id].scene;
    for(const t of [0,.5,1]){
      const vertices=doc=>getLayerVertices(doc,samplePose(doc,'idle',t),doc.layers[0]);
      assert.deepEqual(vertices(replaced),vertices(room));
    }
    assert.deepEqual(validateProjectWorkspace(result.project),[]);
  }
});

test('v20 dragging root or child to resources creates reusable preset without overwriting, supports replace + undo/redo', async () => {
  const app = controllerHarness();
  await app.controller.initialize(createLampScene(), {draft: false});
  const workshopDocId = app.controller.getActiveDocumentId();
  const workshopAssetId = app.controller.getActiveAssetId();
  const originalVerts = getLayerVertices(app.scene(), samplePose(app.scene(), 'idle', 0), app.scene().layers[0]);

  // 1. Root drag -> cancel does not create a file
  app.select(['root']);
  app.controller.saveBranch({ids: ['root'], folderId: 'root'});
  assert.equal(elements.has('projectAssetReplace'), false, 'root cannot be replaced by linked instance');
  elements.get('projectAssetCancel').onclick();
  await app.idle();
  assert.equal(Object.keys(app.controller.getProject().assets).length, 1);

  // 2. Root drag -> duplicate path refused without silently overwriting source
  const existingPath = app.controller.getProject().assets[workshopAssetId].path;
  const existingFolder = existingPath.split('/').slice(0, -1).join('/');
  const existingName = app.controller.getProject().assets[workshopAssetId].name;
  app.controller.saveBranch({ids: ['root'], folderId: 'root'});
  elements.get('projectAssetName').value = existingName;
  elements.get('projectAssetFolder').value = existingFolder;
  elements.get('projectAssetAccept').onclick();
  await app.idle();
  assert.equal(Object.keys(app.controller.getProject().assets).length, 1);
  assert.ok(app.toasts.some(t => t.error && /已存在/.test(t.message)));

  // 3. Root drag -> new name creates an independent preset copy without mutating source
  elements.get('projectAssetName').value = 'Workshop Copy';
  elements.get('projectAssetFolder').value = '场景';
  elements.get('projectAssetAccept').onclick();
  await app.idle();
  const copyAsset = Object.values(app.controller.getProject().assets).find(a => a.name === 'Workshop Copy');
  assert.ok(copyAsset);
  assert.equal(copyAsset.path, '场景/Workshop Copy.atelier.json');
  assert.equal(app.controller.getActiveDocumentId(), workshopDocId);

  // 4. Child drag (`Lamp`) with replace=true creates centered standalone preset and replaces branch pixel-identically
  app.select(['lamp']);
  app.controller.saveBranch({ids: ['lamp'], folderId: 'root'});
  assert.equal(elements.has('projectAssetReplace'), true);
  assert.equal(elements.get('projectAssetReplace').disabled, false);
  elements.get('projectAssetName').value = 'Lamp';
  elements.get('projectAssetFolder').value = '道具';
  elements.get('projectAssetReplace').checked = true;
  elements.get('projectAssetAccept').onclick();
  await app.idle();

  const lampAsset = Object.values(app.controller.getProject().assets).find(a => a.name === 'Lamp');
  assert.ok(lampAsset);
  assert.equal(lampAsset.path, '道具/Lamp.atelier.json');
  assert.equal(presetRoot(lampAsset.scene).kind, 'group');
  assert.equal(presetRoot(lampAsset.scene).x, 300);
  assert.equal(presetRoot(lampAsset.scene).y, 200);
  assert.equal(presetRoot(lampAsset.scene).setupTransform, undefined);

  const instNode = app.scene().bones.find(n => n.sceneInstance && !n.instanceOwner);
  assert.ok(instNode);
  assert.equal(instNode.name, 'Lamp');
  assert.equal(app.scene().bones.some(n => n.id === 'lamp'), false);
  const replacedVerts = getLayerVertices(app.scene(), samplePose(app.scene(), 'idle', 0), app.scene().layers.find(l => l.instanceOwner === instNode.id));
  for (let i = 0; i < originalVerts.length; i++) {
    near(replacedVerts[i].x, originalVerts[i].x);
    near(replacedVerts[i].y, originalVerts[i].y);
  }
  assert.deepEqual(validateProjectWorkspace(app.controller.getProject()), []);

  // 5. Undo restores original local branch; Redo restores linked instance
  app.undo();
  assert.equal(app.scene().bones.some(n => n.id === 'lamp'), true);
  assert.equal(app.scene().bones.some(n => n.sceneInstance), false);
  app.redo();
  assert.equal(app.scene().bones.some(n => n.id === 'lamp'), false);
  assert.equal(app.scene().bones.some(n => n.sceneInstance && !n.instanceOwner), true);
});

test('v20 acceptance flow: extract Lamp -> instantiate twice in new unsaved scratch scene -> edit source -> save -> overrides survive -> reload & repeat', async () => {
  const app = controllerHarness();
  await app.controller.initialize(createLampScene(), {draft: true});

  // Step 1: Drag Lamp group to resources (keep original branch)
  app.select(['lamp']);
  app.controller.saveBranch({ids: ['lamp'], folderId: 'root'});
  elements.get('projectAssetName').value = 'Lamp';
  elements.get('projectAssetFolder').value = '道具';
  elements.get('projectAssetReplace').checked = false;
  elements.get('projectAssetAccept').onclick();
  await app.idle();
  const lampAssetId = Object.values(app.controller.getProject().assets).find(a => a.name === 'Lamp').id;

  // Step 2: Create a new UNSAVED scratch scene (assetId === null!)
  const roomDocId = await app.controller.newPreset({rootKind: 'group', name: '未命名场景'});
  assert.ok(roomDocId);
  assert.equal(app.controller.getProject().documents[roomDocId].assetId, null);
  assert.equal(app.controller.getProject().documents[roomDocId].dirty, true);

  // Step 3: Instantiate Lamp twice with distinct transform & appearance overrides
  const instA = await app.controller.instantiate(lampAssetId, {parent: 'root', x: 140, y: 180, appearance: 'warm', scale: 0.9});
  const instB = await app.controller.instantiate(lampAssetId, {parent: 'root', x: 420, y: 210, scale: 1.25});
  assert.ok(instA && instB && instA !== instB);
  app.edit(doc => {
    doc.bones.find(n => n.id === instA).setupTransform = {x: 12, y: -8, rotation: 15, sx: 1, sy: 1};
    doc.bones.find(n => n.id === instB).setupTransform = {x: -20, y: 14, rotation: -10, sx: 1.2, sy: 1.2};
  }, 'Position instances');
  app.controller.capture();

  // Step 4: Open Lamp source, edit it, and save
  await app.controller.openAsset(lampAssetId);
  const lampDocId = app.controller.getActiveDocumentId();
  app.edit(doc => {
    doc.layers[0].width = 48;
    addNode(doc, 'anchor', presetRoot(doc).id, 'BulbSocket', 'bulb_socket', 300, 175);
  }, 'Update Lamp art and add socket');
  assert.equal(await app.controller.save(lampDocId), true);

  // Step 5: Return to UNSAVED room scene -> both instances updated AND kept all overrides!
  await app.controller.openDocument(roomDocId);
  const roomScene = app.scene();
  for (const instId of [instA, instB]) {
    const instLayers = roomScene.layers.filter(l => l.instanceOwner === instId);
    assert.equal(instLayers.length, 1);
    assert.equal(instLayers[0].width, 48, 'source width edit propagated to both instances');
    assert.ok(roomScene.bones.some(n => n.instanceOwner === instId && n.name === 'BulbSocket'), 'new source child propagated');
  }
  const nodeA = roomScene.bones.find(n => n.id === instA);
  const nodeB = roomScene.bones.find(n => n.id === instB);
  assert.equal(nodeA.sceneInstance.appearance, 'warm');
  assert.deepEqual(nodeA.setupTransform, {x: 12, y: -8, rotation: 15, sx: 1, sy: 1});
  assert.equal(nodeB.sceneInstance.appearance, undefined);
  assert.deepEqual(nodeB.setupTransform, {x: -20, y: 14, rotation: -10, sx: 1.2, sy: 1.2});

  // Step 6: Save new scene, close Lamp tab, reload from IndexedDB, edit Lamp again, verify propagation repeats!
  assert.equal(await app.controller.save(roomDocId), false);
  elements.get('projectAssetName').value = 'Living Room';
  elements.get('projectAssetFolder').value = '场景';
  elements.get('projectAssetAccept').onclick();
  await app.idle();
  const roomAssetId = app.controller.getProject().documents[roomDocId].assetId;
  assert.ok(roomAssetId);
  assert.equal(app.controller.getProject().assets[roomAssetId].path, '场景/Living Room.atelier.json');
  assert.equal(app.controller.status().dirty, false);

  assert.equal(await app.controller.close(lampDocId), true);
  await app.controller.persistDraft();
  const stored = await loadProjectWorkspace();
  assert.deepEqual(validateProjectWorkspace(stored), []);

  const reloaded = controllerHarness();
  assert.equal(await reloaded.controller.initialize(() => { throw Error('Should restore saved project'); }), true);
  assert.equal(reloaded.controller.getActiveDocumentId(), roomDocId);

  // Repeat edit on Lamp after reload
  await reloaded.controller.openAsset(lampAssetId);
  reloaded.edit(doc => { doc.layers[0].height = 72; }, 'Second Lamp edit after reload');
  assert.equal(await reloaded.controller.save(reloaded.controller.getActiveDocumentId()), true);
  await reloaded.controller.openDocument(roomDocId);
  for (const instId of [instA, instB]) {
    assert.equal(reloaded.scene().layers.find(l => l.instanceOwner === instId).height, 72);
  }
  assert.deepEqual(reloaded.scene().bones.find(n => n.id === instA).setupTransform, {x: 12, y: -8, rotation: 15, sx: 1, sy: 1});
  assert.equal(reloaded.scene().bones.find(n => n.id === instA).sceneInstance.appearance, 'warm');
  assert.deepEqual(validateProjectWorkspace(reloaded.controller.getProject()), []);
});

test('v20 cyclic references are rejected immediately even across unsaved dirty documents', () => {
  let project = createProject(newAsset('scene', 'A', 400, 300, PNG, {rootKind: 'group'}), {assetId: 'a'});
  project = addPreset(project, newAsset('scene', 'B', 400, 300, PNG, {rootKind: 'group'}), {assetId: 'b'});
  // Instantiate B into A, leaving A UNSAVED (dirty draft only!)
  project = instantiateProjectAsset(project, 'a', 'b', {parent: 'root', x: 100, y: 100}).project;
  assert.equal(project.documents.a.dirty, true);
  // Attempting to instantiate A into B must fail immediately with cycle error without mutating project
  const before = copy(project);
  assert.throws(() => instantiateProjectAsset(project, 'b', 'a', {parent: 'root', x: 100, y: 100}), /循环/);
  assert.deepEqual(project, before);
  // Direct self instantiation is also rejected
  assert.throws(() => instantiateProjectAsset(project, 'a', 'a', {parent: 'root', x: 100, y: 100}), /自身/);
  assert.deepEqual(project, before);
});

test('v20 searchable node inheritance tree and always-openable skeleton/skin desks sync with selection', () => {
  const allVisible = findNodeTypes('', new Set());
  assert.equal(allVisible.length, 7);
  const treeHtml = renderNodeTypeTreeHTML(allVisible, {folded: new Set(), query: ''});
  assert.match(treeHtml, /data-node-kind="node"/);
  assert.match(treeHtml, /data-node-kind="group"/);
  assert.match(treeHtml, /data-node-kind="sprite"/);

  const foldedNode2D = findNodeTypes('', new Set(['group']));
  assert.equal(foldedNode2D.length, 2, 'collapsing Node2D hides its 2D children');
  const filtered = findNodeTypes('bone', new Set(['group']));
  assert.equal(filtered.some(t => t.kind === 'bone'), true, 'search finds Bone2D even when collapsed');

  const makeHost = () => ({
    classList: {add() {}},
    innerHTML: '',
    contains: () => false,
    querySelectorAll: () => [],
    querySelector: () => null
  });

  const scene = newAsset('generic', 'Hero', 512, 512, PNG, {rootKind: 'group', rootOrigin: {x: 0, y: 0}});
  let selectedNodeId = 'root', selectedLayerId = null, revision = 1;
  const ctx = () => ({
    documentId: 'doc_1', project: scene, revision, stage: 'assets', mesh: false, tool: 'move', brushRadius: 95,
    selection: {nodeId: selectedNodeId, layerId: selectedLayerId}
  });

  const skHost = makeHost(), sknHost = makeHost();
  const skDesk = createSkeletonDesk({
    host: skHost, getContext: ctx, selectNode: () => {}, createBone: () => {},
    setBindMode: () => {}, commit: () => true, openQuickRig: () => {}, openMotionSeeds: () => {}, openContacts: () => {}
  });
  const sknDesk = createSkinDesk({
    host: sknHost, getContext: ctx, selectLayer: () => {}, importSprite: () => {}, createBone: () => {},
    toggleWireframe: () => {}, toggleWeightBrush: () => {}, setBrushRadius: () => {}, commit: () => true, openSkinStudio: () => {}
  });

  // Empty scene: both desks render helpful empty states without throwing or refusing to open
  assert.match(skHost.innerHTML, /当前场景还没有骨骼/);
  assert.match(sknHost.innerHTML, /当前场景还没有图片贴图/);

  // Add a Bone2D and select it -> Skeleton desk switches to Bone2D coordinate editor
  const bone = addNode(scene, 'bone', 'root', 'Arm', 'arm', 10, 20);
  selectedNodeId = bone.id; revision++;
  skDesk.render();
  assert.match(skHost.innerHTML, /Arm/);
  assert.match(skHost.innerHTML, /data-sk-coord="tipX"/);

  // Add a Sprite2D and select it -> Skin desk switches to Sprite2D mesh controls
  const sprite = addImageNode(scene, 'arm', {src: PNG, width: 64, height: 64, name: 'Cape'}, 10, 20);
  selectedNodeId = sprite.id; selectedLayerId = scene.layers[0].id; revision++;
  sknDesk.render();
  assert.match(sknHost.innerHTML, /Cape/);
  assert.match(sknHost.innerHTML, /启用柔性网格/);
});

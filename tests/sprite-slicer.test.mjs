import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  DEFAULT_PIVOT,
  sliceGrid,
  sliceAutomatic,
  batchSetPivot,
  batchRenameSprites,
  exportSpritesManifest,
  parseSpritesManifest,
} from '../dist/sprite-slicer.js';
import { imageFrame, resolveImageLayer } from '../dist/image-tracks.js';
import { openFolderStore } from '../desktop/electron/folder-store.mjs';
import { createProject, createFolder } from '../dist/project-model.js';
import { folderDelta } from '../dist/folder-project.js';
import { newAsset, addNode, addImageNode } from '../dist/asset-model.js';

function makeAlphaBuffer(W, H, rects) {
  const buf = new Uint8Array(W * H * 4);
  for (const r of rects) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        buf[(y * W + x) * 4 + 3] = 255;
      }
    }
  }
  return buf;
}

test('Sprite Slicer: grid slicing (count & size) with offset, padding, skip-empty and default center pivot', () => {
  // 100x50 sheet with 2 non-empty cells and 1 empty cell, non-exact width with padding
  const rgba = makeAlphaBuffer(100, 50, [
    { x: 4, y: 4, w: 20, h: 20 },
    { x: 64, y: 4, w: 20, h: 20 },
  ]);
  const bySize = sliceGrid({
    width: 100, height: 50, mode: 'cell-size',
    cellWidth: 28, cellHeight: 30, offsetX: 2, offsetY: 2, paddingX: 2, paddingY: 0,
    skipEmpty: true, alphaData: rgba, prefix: 'slash',
  });
  assert.equal(bySize.length, 2);
  assert.deepEqual(bySize[0].pivot, DEFAULT_PIVOT);
  assert.equal(bySize[0].name, 'slash_00');
  assert.equal(bySize[1].name, 'slash_01');
  assert.equal(bySize[1].rect.x, 62);

  const byCount = sliceGrid({ width: 96, height: 64, mode: 'cell-count', columns: 3, rows: 2, skipEmpty: false, prefix: 'grid' });
  assert.equal(byCount.length, 6);
  assert.equal(byCount[0].rect.width, 32);
  assert.equal(byCount[0].rect.height, 32);
  assert.deepEqual(byCount[5].pivot, { x: 0.5, y: 0.5 });
});

test('Sprite Slicer: automatic alpha-island slicing with fragment merge, reading-order sort, and batch pivot/rename', () => {
  // Two characters: left char has a small detached ribbon 3px away (merged), right char is 30px away (separate)
  const rgba = makeAlphaBuffer(120, 60, [
    { x: 5, y: 10, w: 20, h: 30 },
    { x: 28, y: 14, w: 4, h: 6 }, // 3px gap -> merges with left char when mergeDistance=5
    { x: 70, y: 8, w: 24, h: 36 },
  ]);
  const sprites = sliceAutomatic({
    width: 120, height: 60, alphaData: rgba, mergeDistance: 5, minWidth: 4, minHeight: 4, prefix: 'hero',
  });
  assert.equal(sprites.length, 2);
  assert.equal(sprites[0].rect.x, 5);
  assert.equal(sprites[0].rect.width, 27); // merged 5..31
  assert.equal(sprites[1].rect.x, 70);
  assert.deepEqual(sprites[0].pivot, { x: 0.5, y: 0.5 });

  // Batch pivot all & selective
  const footAll = batchSetPivot(sprites, { x: 0.5, y: 1.0 });
  assert.deepEqual(footAll.map(s => s.pivot), [{ x: 0.5, y: 1 }, { x: 0.5, y: 1 }]);
  const onlySecond = batchSetPivot(sprites, { x: 0.25, y: 0.75 }, new Set([sprites[1].id]));
  assert.deepEqual(onlySecond[0].pivot, { x: 0.5, y: 0.5 });
  assert.deepEqual(onlySecond[1].pivot, { x: 0.25, y: 0.75 });

  // Batch rename & manifest roundtrip
  const renamed = batchRenameSprites(footAll, 'serena_a', 1, 2);
  assert.deepEqual(renamed.map(s => s.name), ['serena_a_01', 'serena_a_02']);
  const manifest = exportSpritesManifest('serena_sheet.png', 120, 60, renamed);
  const parsed = parseSpritesManifest(manifest);
  assert.deepEqual(parsed.map(s => s.name), ['serena_a_01', 'serena_a_02']);
});

test('Sprite ID linkage: editing slice rect/pivot dynamically updates resolved image frame', () => {
  const tex = {
    name: 'sheet.png', width: 200, height: 100, src: 'data:image/png;base64,AA==',
    sprites: [{ id: 'spr_0', name: 'f0', rect: { x: 10, y: 10, width: 40, height: 60 }, pivot: { x: 0.5, y: 0.5 } }],
  };
  const project = { textures: { t1: tex }, bones: [], appearances: {} };
  const layer = { id: 'l1', bone: 'b1', texture: 't1', x: 0, y: 0, width: 100, height: 100, rect: { x: 0, y: 0, width: 200, height: 100 } };
  const pose = { [imageFrame]: new Map([['l1', { time: 0, texture: 't1', spriteId: 'spr_0' }]]) };

  const first = resolveImageLayer(project, layer, pose, 'normal');
  assert.deepEqual(first.rect, { x: 10, y: 10, width: 40, height: 60 });
  assert.equal(first.x, 30); // 100*0.5 - 40*0.5
  assert.equal(first.y, 20); // 100*0.5 - 60*0.5

  // Mutate slice in Sprite Editor (change pivot to bottom-center and widen rect)
  tex.sprites[0].rect = { x: 20, y: 5, width: 50, height: 80 };
  tex.sprites[0].pivot = { x: 0.5, y: 1.0 };
  const updated = resolveImageLayer(project, layer, pose, 'normal');
  assert.deepEqual(updated.rect, { x: 20, y: 5, width: 50, height: 80 });
  assert.equal(updated.x, 25); // 100*0.5 - 50*0.5
  assert.equal(updated.y, 20); // 100*1.0 - 80*1.0
});

test('Structured folder layout stores asset Sheets (+ .sprites.json) and Frames inside each asset directory and loads cleanly', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'kuro-structured-')));
  try {
    const png1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const png2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const scene = newAsset('character', 'serena', 640, 640, undefined, { rootKind: 'group' });
    addNode(scene, 'bone', 'root', 'Body', 'body', 320, 320);
    addImageNode(scene, 'body', { src: png1, width: 1, height: 1, name: 'serena_slash' }, 320, 320);
    const sheetTexId = Object.keys(scene.textures)[0];
    scene.textures[sheetTexId].sprites = [{ id: 'spr_0', name: 'slash_00', rect: { x: 0, y: 0, width: 1, height: 1 }, pivot: { x: 0.5, y: 0.5 } }];
    scene.textures.frame1 = { name: 'idle_00', src: png2, width: 1, height: 1, folder: 'Frames' };

    let ws = createProject(scene, { name: 'TestProj', assetId: 'serena', path: 'Characters/serena.atelier.json' });
    ws.textureLayout = 'structured';

    const store = await openFolderStore(dir, { create: true });
    await store.save(folderDelta(ws));

    // Verify structured directories on disk!
    const sheetFiles = await fs.readdir(path.join(dir, 'Assets', 'Characters', 'serena', 'Sheets'));
    const frameFiles = await fs.readdir(path.join(dir, 'Assets', 'Characters', 'serena', 'Frames'));
    assert.ok(sheetFiles.some(f => f.endsWith('.png')), `expected png in Sheets: ${sheetFiles}`);
    assert.ok(sheetFiles.some(f => f.endsWith('.sprites.json')), `expected .sprites.json in Sheets: ${sheetFiles}`);
    assert.ok(frameFiles.some(f => f.endsWith('.png')), `expected png in Frames: ${frameFiles}`);

    // Reopen cleanly from disk!
    const reloaded = await (await openFolderStore(dir, { deferTextures: false })).load();
    assert.equal(reloaded.project.textureLayout, 'structured');
    assert.equal(reloaded.project.assets.serena.scene.textures[sheetTexId].sprites.length, 1);
    assert.equal(reloaded.project.assets.serena.scene.textures[sheetTexId].src, png1);
    assert.equal(reloaded.project.assets.serena.scene.textures.frame1.src, png2);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

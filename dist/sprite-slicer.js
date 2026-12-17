// Pure Sprite Sheet slicing, Pivot batch operations, and Sprite-ID frame resolution.
// Zero DOM dependencies so it runs in both browser UI and Node tests.

export const DEFAULT_PIVOT = Object.freeze({ x: 0.5, y: 0.5 });

export const PIVOT_PRESETS = Object.freeze({
  center: { x: 0.5, y: 0.5, label: '居中 (0.5, 0.5)' },
  'bottom-center': { x: 0.5, y: 1.0, label: '底中 / 脚底 (0.5, 1.0)' },
  'top-center': { x: 0.5, y: 0.0, label: '顶中 (0.5, 0.0)' },
  'top-left': { x: 0.0, y: 0.0, label: '左上 (0, 0)' },
  'bottom-left': { x: 0.0, y: 1.0, label: '左下 (0, 1)' },
  'bottom-right': { x: 1.0, y: 1.0, label: '右下 (1, 1)' },
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round4 = v => Math.round(v * 10000) / 10000;

export function cleanPivot(pivot) {
  const x = Number(pivot?.x);
  const y = Number(pivot?.y);
  return {
    x: Number.isFinite(x) ? round4(clamp(x, -2, 3)) : DEFAULT_PIVOT.x,
    y: Number.isFinite(y) ? round4(clamp(y, -2, 3)) : DEFAULT_PIVOT.y,
  };
}

export function normalizeSprite(raw, texWidth, texHeight, index = 0, prefix = 'sprite') {
  const maxW = Math.max(1, Math.round(Number(texWidth) || 1));
  const maxH = Math.max(1, Math.round(Number(texHeight) || 1));
  const rx = clamp(Math.floor(Number(raw?.rect?.x ?? raw?.x ?? 0)), 0, maxW - 1);
  const ry = clamp(Math.floor(Number(raw?.rect?.y ?? raw?.y ?? 0)), 0, maxH - 1);
  const rw = clamp(Math.round(Number(raw?.rect?.width ?? raw?.width ?? maxW)), 1, maxW - rx);
  const rh = clamp(Math.round(Number(raw?.rect?.height ?? raw?.height ?? maxH)), 1, maxH - ry);
  const id = String(raw?.id || `spr_${String(index).padStart(3, '0')}`).trim();
  const name = String(raw?.name || `${prefix}_${String(index).padStart(2, '0')}`).trim();
  return {
    id,
    name,
    rect: { x: rx, y: ry, width: rw, height: rh },
    pivot: cleanPivot(raw?.pivot ?? DEFAULT_PIVOT),
  };
}

function isRectEmpty(alphaData, texWidth, rect, threshold) {
  if (!alphaData) return false;
  const stride = alphaData.length === texWidth * Math.round(alphaData.length / texWidth) ? 1 : 4;
  const isRGBA = alphaData.length >= texWidth * (rect.y + rect.height) * 4;
  const step = isRGBA ? 4 : stride;
  const offset = isRGBA ? 3 : 0;
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    const rowBase = y * texWidth;
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      if (alphaData[(rowBase + x) * step + offset] >= threshold) return false;
    }
  }
  return true;
}

export function extractAlphaChannel(rgba, width, height) {
  const len = width * height;
  if (rgba.length === len) return rgba;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = rgba[i * 4 + 3];
  return out;
}

/**
 * Grid batch slicing supporting both Cell Count and Cell Size, with arbitrary Offset & Padding.
 */
export function sliceGrid({
  width,
  height,
  mode = 'cell-count',
  columns = 1,
  rows = 1,
  cellWidth = 64,
  cellHeight = 64,
  offsetX = 0,
  offsetY = 0,
  paddingX = 0,
  paddingY = 0,
  skipEmpty = true,
  alphaData = null,
  alphaThreshold = 8,
  prefix = 'sprite',
  startIndex = 0,
  pivot = DEFAULT_PIVOT,
} = {}) {
  const W = Math.floor(Number(width));
  const H = Math.floor(Number(height));
  if (!Number.isFinite(W) || !Number.isFinite(H) || W < 1 || H < 1) {
    throw Error('纹理尺寸无效。');
  }
  const ox = Math.max(0, Math.floor(Number(offsetX) || 0));
  const oy = Math.max(0, Math.floor(Number(offsetY) || 0));
  const px = Math.max(0, Math.floor(Number(paddingX) || 0));
  const py = Math.max(0, Math.floor(Number(paddingY) || 0));
  const piv = cleanPivot(pivot);
  let cw, ch, cols, rws;
  if (mode === 'cell-size') {
    cw = Math.max(1, Math.floor(Number(cellWidth) || 0));
    ch = Math.max(1, Math.floor(Number(cellHeight) || 0));
    cols = Math.max(0, Math.floor((W - ox + px) / (cw + px)));
    rws = Math.max(0, Math.floor((H - oy + py) / (ch + py)));
  } else {
    cols = Math.max(1, Math.floor(Number(columns) || 1));
    rws = Math.max(1, Math.floor(Number(rows) || 1));
    cw = Math.max(1, Math.floor((W - ox - px * (cols - 1)) / cols));
    ch = Math.max(1, Math.floor((H - oy - py * (rws - 1)) / rws));
  }
  const sprites = [];
  let seq = Math.max(0, Math.floor(Number(startIndex) || 0));
  for (let r = 0; r < rws; r++) {
    const y = oy + r * (ch + py);
    if (y + ch > H) break;
    for (let c = 0; c < cols; c++) {
      const x = ox + c * (cw + px);
      if (x + cw > W) break;
      const rect = { x, y, width: cw, height: ch };
      if (skipEmpty && alphaData && isRectEmpty(alphaData, W, rect, alphaThreshold)) continue;
      const num = String(seq).padStart(2, '0');
      sprites.push({
        id: `spr_${seq}`,
        name: `${prefix}_${num}`,
        rect,
        pivot: { ...piv },
      });
      seq++;
      if (sprites.length >= 1200) return sprites;
    }
  }
  return sprites;
}

/**
 * Automatic Unity-style Alpha-island batch slicing with proximity fragment merging.
 */
export function sliceAutomatic({
  width,
  height,
  alphaData,
  alphaThreshold = 12,
  minWidth = 4,
  minHeight = 4,
  padding = 0,
  mergeDistance = 6,
  prefix = 'sprite',
  startIndex = 0,
  pivot = DEFAULT_PIVOT,
} = {}) {
  const W = Math.floor(Number(width));
  const H = Math.floor(Number(height));
  if (!Number.isFinite(W) || !Number.isFinite(H) || W < 1 || H < 1 || !alphaData) {
    throw Error('自动切分需要有效的透明通道图像数据。');
  }
  const alpha = extractAlphaChannel(alphaData, W, H);
  const visited = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  const boxes = [];

  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const idx = row + x;
      if (visited[idx] || alpha[idx] < alphaThreshold) continue;
      let sp = 0;
      stack[sp++] = idx;
      visited[idx] = 1;
      let minX = x, maxX = x, minY = y, maxY = y;
      while (sp > 0) {
        const cur = stack[--sp];
        const cy = (cur / W) | 0;
        const cx = cur - cy * W;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        // 8-connectivity so diagonal strokes stay one piece
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= H) continue;
          const nrow = ny * W;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= W) continue;
            const nidx = nrow + nx;
            if (!visited[nidx] && alpha[nidx] >= alphaThreshold) {
              visited[nidx] = 1;
              stack[sp++] = nidx;
            }
          }
        }
      }
      boxes.push({ minX, minY, maxX, maxY });
    }
  }

  // Merge fragments within mergeDistance px (keeps detached ribbons/weapons in same frame)
  const gap = Math.max(0, Math.floor(Number(mergeDistance) || 0));
  let merged = boxes;
  if (gap > 0 && merged.length > 1) {
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < merged.length; i++) {
        const a = merged[i];
        if (!a) continue;
        for (let j = i + 1; j < merged.length; j++) {
          const b = merged[j];
          if (!b) continue;
          const overlapX = a.minX - gap <= b.maxX && b.minX - gap <= a.maxX;
          const overlapY = a.minY - gap <= b.maxY && b.minY - gap <= a.maxY;
          if (overlapX && overlapY) {
            a.minX = Math.min(a.minX, b.minX);
            a.minY = Math.min(a.minY, b.minY);
            a.maxX = Math.max(a.maxX, b.maxX);
            a.maxY = Math.max(a.maxY, b.maxY);
            merged[j] = null;
            changed = true;
          }
        }
      }
      merged = merged.filter(Boolean);
    }
  }

  const pad = Math.max(0, Math.floor(Number(padding) || 0));
  const minW = Math.max(1, Math.floor(Number(minWidth) || 1));
  const minH = Math.max(1, Math.floor(Number(minHeight) || 1));
  const rects = [];
  for (const b of merged) {
    const rw = b.maxX - b.minX + 1;
    const rh = b.maxY - b.minY + 1;
    if (rw < minW || rh < minH) continue;
    const x = Math.max(0, b.minX - pad);
    const y = Math.max(0, b.minY - pad);
    const right = Math.min(W, b.maxX + 1 + pad);
    const bottom = Math.min(H, b.maxY + 1 + pad);
    rects.push({ x, y, width: right - x, height: bottom - y });
  }

  // Reading order sort: group overlapping rows top-to-bottom, then left-to-right
  rects.sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const r of rects) {
    const row = rows.find(band => r.y < band.maxY - Math.min(r.height, band.avgH) * 0.25);
    if (row) {
      row.items.push(r);
      row.maxY = Math.max(row.maxY, r.y + r.height);
      row.avgH = (row.avgH + r.height) * 0.5;
    } else {
      rows.push({ items: [r], maxY: r.y + r.height, avgH: r.height });
    }
  }
  const ordered = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    ordered.push(...row.items);
  }

  const piv = cleanPivot(pivot);
  let seq = Math.max(0, Math.floor(Number(startIndex) || 0));
  return ordered.slice(0, 1200).map(rect => {
    const num = String(seq).padStart(2, '0');
    const sprite = { id: `spr_${seq}`, name: `${prefix}_${num}`, rect, pivot: { ...piv } };
    seq++;
    return sprite;
  });
}

export function batchSetPivot(sprites, pivot, selectedIds = null) {
  const piv = cleanPivot(pivot);
  const filter = selectedIds && selectedIds.size ? selectedIds : null;
  return (sprites || []).map(spr => {
    if (filter && !filter.has(spr.id)) return { ...spr, rect: { ...spr.rect }, pivot: { ...spr.pivot } };
    return { ...spr, rect: { ...spr.rect }, pivot: { ...piv } };
  });
}

export function batchRenameSprites(sprites, prefix = 'sprite', startIndex = 0, padDigits = 2, selectedIds = null) {
  const filter = selectedIds && selectedIds.size ? selectedIds : null;
  let seq = Math.max(0, Math.floor(Number(startIndex) || 0));
  return (sprites || []).map(spr => {
    if (filter && !filter.has(spr.id)) return { ...spr, rect: { ...spr.rect }, pivot: { ...spr.pivot } };
    const name = `${prefix}_${String(seq).padStart(padDigits, '0')}`;
    seq++;
    return { ...spr, name, rect: { ...spr.rect }, pivot: { ...spr.pivot } };
  });
}

export function findSprite(texture, spriteId) {
  if (!texture || !spriteId || !Array.isArray(texture.sprites)) return null;
  return texture.sprites.find(s => s.id === spriteId) || null;
}

/**
 * Compute layer-relative x/y so a sprite's pivot sits at the layer's base pivot (default center of base layer).
 */
export function spriteKeyGeometry(sprite, baseLayer, actualSize = true) {
  const w = actualSize ? sprite.rect.width : baseLayer.width;
  const h = actualSize ? sprite.rect.height : baseLayer.height;
  const piv = cleanPivot(sprite.pivot);
  // Base layer origin relative to its node: center of base layer is (baseLayer.width/2, baseLayer.height/2)
  // Align sprite's pivot (piv.x * w, piv.y * h) to base layer's anchor center (or foot if pivot.y === 1)
  const anchorX = baseLayer.width * 0.5;
  const anchorY = baseLayer.height * piv.y;
  return {
    rect: { ...sprite.rect },
    width: w,
    height: h,
    x: round4(anchorX - w * piv.x),
    y: round4(anchorY - h * piv.y),
  };
}

export function exportSpritesManifest(textureName, width, height, sprites) {
  return {
    format: 'kuro-sprites',
    version: 1,
    texture: String(textureName || ''),
    width: Math.round(Number(width) || 0),
    height: Math.round(Number(height) || 0),
    defaultPivot: { ...DEFAULT_PIVOT },
    sprites: (sprites || []).map((s, i) => normalizeSprite(s, width, height, i)),
  };
}

export function parseSpritesManifest(raw, fallbackWidth = 0, fallbackHeight = 0) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sprites)) {
    throw Error('无效的 Sprite 切片清单格式。');
  }
  const w = raw.width || fallbackWidth;
  const h = raw.height || fallbackHeight;
  return raw.sprites.map((s, i) => normalizeSprite(s, w, h, i));
}

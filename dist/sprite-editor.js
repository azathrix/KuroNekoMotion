// Unity-style visual Sprite Sheet Editor modal:
// Automatic alpha-island slicing, Grid slicing (Count/Size + Offset/Padding),
// Manual box creation/editing, default Center Pivot + Batch Pivot tools, and Pivot-aligned flipbook preview.

import {
  DEFAULT_PIVOT,
  PIVOT_PRESETS,
  sliceGrid,
  sliceAutomatic,
  batchSetPivot,
  batchRenameSprites,
  normalizeSprite,
} from './sprite-slicer.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function ensureStylesheet() {
  if (document.getElementById('spriteEditorCss')) return;
  const link = document.createElement('link');
  link.id = 'spriteEditorCss';
  link.rel = 'stylesheet';
  link.href = './sprite-editor.css';
  document.head.append(link);
}

export function openSpriteEditor({
  textureId,
  texture,
  image,
  modal,
  closeDialog,
  onApply,
  onInsertSequence,
  toast = () => {},
}) {
  if (!texture || !image) throw Error('请先选择已加载的图集纹理。');
  ensureStylesheet();
  const W = texture.width || image.naturalWidth;
  const H = texture.height || image.naturalHeight;
  let sprites = (Array.isArray(texture.sprites) ? texture.sprites : []).map((s, i) => normalizeSprite(s, W, H, i, texture.name || 'sprite'));
  const selected = new Set(sprites[0] ? [sprites[0].id] : []);
  let zoom = Math.min(1, 680 / Math.max(W, 1), 520 / Math.max(H, 1));
  if (zoom < 0.25) zoom = 0.25;

  // Read RGBA pixels once for automatic slicing and skip-empty detection
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = W;
  sampleCanvas.height = H;
  const sctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(image, 0, 0, W, H);
  const rgba = sctx.getImageData(0, 0, W, H).data;

  const html = `<div id="spriteEditorModal">
    <div class="se-stage-col">
      <div class="se-toolbar">
        <div class="row" style="gap:6px;align-items:center">
          <strong>${esc(texture.name || textureId)}</strong>
          <small class="muted">${W} × ${H} px</small>
          <span class="badge" id="seCountBadge">${sprites.length} 切片</span>
        </div>
        <div class="row" style="gap:6px;align-items:center">
          <button type="button" class="btn ghost small" id="seZoomOut">−</button>
          <small id="seZoomLabel">${Math.round(zoom * 100)}%</small>
          <button type="button" class="btn ghost small" id="seZoomIn">＋</button>
          <button type="button" class="btn ghost small" id="seZoomFit">适配</button>
          <button type="button" class="btn secondary small" id="seSelectAll">全选</button>
          <button type="button" class="btn ghost small" id="seClearAll">清空切片</button>
        </div>
      </div>
      <div class="se-canvas-wrap"><canvas id="seCanvas"></canvas></div>
      <div class="se-footer">
        <small class="muted">画布拖动空白处可手动画框；点击选中切片（Shift 多选）；拖动橙色十字调整 Pivot。</small>
        <div class="row" style="gap:6px">
          <label style="display:flex;align-items:center;gap:4px;font-size:12px">每帧停留<input type="number" id="seHold" value="1" min="1" max="24" style="width:48px">拍</label>
          <button type="button" class="btn secondary small" id="seInsertBtn">保存并插入时间轴</button>
          <button type="button" class="btn primary small" id="seSaveBtn">保存切片</button>
        </div>
      </div>
    </div>
    <aside class="se-side">
      <fieldset>
        <legend>批量切分 Sprite</legend>
        <label class="se-field">切分模式
          <select id="seMode">
            <option value="automatic">自动按透明块切分 (Automatic)</option>
            <option value="cell-count">网格 · 按行列数 (Grid by Count)</option>
            <option value="cell-size">网格 · 按单格像素 (Grid by Size)</option>
          </select>
        </label>
        <div id="seAutoOpts" class="se-grid2">
          <label class="se-field">合并碎片距离(px)<input type="number" id="seMerge" value="8" min="0" max="128"></label>
          <label class="se-field">边缘留白(px)<input type="number" id="seAutoPad" value="0" min="0" max="32"></label>
          <label class="se-field">最小宽/高(px)<input type="number" id="seMinSize" value="6" min="1" max="512"></label>
          <label class="se-field">透明阈值<input type="number" id="seAlpha" value="12" min="1" max="255"></label>
        </div>
        <div id="seGridOpts" hidden>
          <div class="se-grid2">
            <label class="se-field"><span id="seGridALabel">列数</span><input type="number" id="seGridA" value="4" min="1" max="2048"></label>
            <label class="se-field"><span id="seGridBLabel">行数</span><input type="number" id="seGridB" value="2" min="1" max="2048"></label>
            <label class="se-field">起始偏移 X<input type="number" id="seOffX" value="0" min="0"></label>
            <label class="se-field">起始偏移 Y<input type="number" id="seOffY" value="0" min="0"></label>
            <label class="se-field">格子间距 X<input type="number" id="sePadX" value="0" min="0"></label>
            <label class="se-field">格子间距 Y<input type="number" id="sePadY" value="0" min="0"></label>
          </div>
          <label style="display:flex;align-items:center;gap:6px;font-size:11.5px;margin-top:4px"><input type="checkbox" id="seSkipEmpty" checked>跳过空白透明格</label>
        </div>
        <div class="se-grid2">
          <label class="se-field">命名前缀<input type="text" id="sePrefix" value="${esc((texture.name || 'sprite').replace(/\.[^.]+$/, ''))}"></label>
          <label class="se-field">初始 Pivot
            <select id="seSlicePivot">${Object.entries(PIVOT_PRESETS).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join('')}</select>
          </label>
        </div>
        <button type="button" class="btn primary small" id="seRunSlice">执行批量切分</button>
      </fieldset>

      <fieldset>
        <legend>批量设置 Pivot 与重命名</legend>
        <div class="se-grid2">
          <label class="se-field">Pivot X (0–1)<input type="number" id="seBatchPx" step="0.05" value="0.5"></label>
          <label class="se-field">Pivot Y (0–1)<input type="number" id="seBatchPy" step="0.05" value="0.5"></label>
        </div>
        <div class="row" style="gap:4px;flex-wrap:wrap">
          <button type="button" class="btn ghost small" data-pivot-preset="center">居中</button>
          <button type="button" class="btn ghost small" data-pivot-preset="bottom-center">底中/脚底</button>
          <button type="button" class="btn secondary small" id="seApplyPivotSel">应用到选中</button>
          <button type="button" class="btn secondary small" id="seApplyPivotAll">应用到全部</button>
          <button type="button" class="btn ghost small" id="seBatchRename">批量序号重命名</button>
        </div>
      </fieldset>

      <fieldset>
        <legend>切片列表与精调</legend>
        <div class="se-list" id="seList"></div>
        <div id="seEditOne" hidden>
          <label class="se-field">名称<input type="text" id="seOneName"></label>
          <div class="se-grid2">
            <label class="se-field">X<input type="number" id="seOneX" min="0"></label>
            <label class="se-field">Y<input type="number" id="seOneY" min="0"></label>
            <label class="se-field">宽<input type="number" id="seOneW" min="1"></label>
            <label class="se-field">高<input type="number" id="seOneH" min="1"></label>
            <label class="se-field">Pivot X<input type="number" id="seOnePx" step="0.02"></label>
            <label class="se-field">Pivot Y<input type="number" id="seOnePy" step="0.02"></label>
          </div>
          <button type="button" class="btn ghost small" id="seDeleteOne" style="margin-top:4px">删除当前切片</button>
        </div>
      </fieldset>

      <fieldset class="se-preview-box">
        <legend>按 Pivot 对齐连播预览</legend>
        <canvas id="seAnimPreview" width="180" height="140"></canvas>
        <div class="row" style="gap:6px;align-items:center">
          <button type="button" class="btn secondary small" id="sePreviewToggle">播放预览</button>
          <label style="display:flex;align-items:center;gap:4px;font-size:11.5px"><input type="checkbox" id="seOnion" checked>叠影</label>
          <small id="sePreviewFrame" class="muted">—</small>
        </div>
      </fieldset>
    </aside>
  </div>`;

  modal('Sprite 切片编辑器', html);
  const root = document.getElementById('spriteEditorModal');
  if (!root) return;
  const el = id => root.querySelector('#' + id);
  const canvas = el('seCanvas');
  const ctx = canvas.getContext('2d');
  const pCanvas = el('seAnimPreview');
  const pCtx = pCanvas.getContext('2d');

  let drag = null;
  let playing = false;
  let previewIdx = 0;
  let previewTimer = null;

  function activeSprite() {
    const firstId = [...selected][0];
    return sprites.find(s => s.id === firstId) || null;
  }

  function drawCanvas() {
    canvas.width = Math.max(1, Math.round(W * zoom));
    canvas.height = Math.max(1, Math.round(H * zoom));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = zoom < 2;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

    for (const s of sprites) {
      const isSel = selected.has(s.id);
      const x = s.rect.x * zoom, y = s.rect.y * zoom, w = s.rect.width * zoom, h = s.rect.height * zoom;
      ctx.strokeStyle = isSel ? '#f6b36b' : '#4ade80';
      ctx.lineWidth = isSel ? 2 : 1;
      ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), Math.max(1, h - 1));
      if (isSel) {
        ctx.fillStyle = 'rgba(246, 179, 107, 0.14)';
        ctx.fillRect(x, y, w, h);
      }
      // Pivot crosshair
      const px = (s.rect.x + s.rect.width * s.pivot.x) * zoom;
      const py = (s.rect.y + s.rect.height * s.pivot.y) * zoom;
      ctx.strokeStyle = isSel ? '#ff8b3d' : '#facc15';
      ctx.lineWidth = isSel ? 2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(px - 6, py); ctx.lineTo(px + 6, py);
      ctx.moveTo(px, py - 6); ctx.lineTo(px, py + 6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, 3.2, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (drag?.mode === 'create' && drag.rect) {
      const r = drag.rect;
      ctx.strokeStyle = '#38bdf8';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(r.x * zoom, r.y * zoom, r.width * zoom, r.height * zoom);
      ctx.setLineDash([]);
    }
    el('seZoomLabel').textContent = Math.round(zoom * 100) + '%';
    el('seCountBadge').textContent = `${sprites.length} 切片`;
  }

  function drawPreview() {
    pCtx.clearRect(0, 0, pCanvas.width, pCanvas.height);
    const list = sprites;
    if (!list.length) { el('sePreviewFrame').textContent = '无切片'; return; }
    const idx = previewIdx % list.length;
    const spr = list[idx];
    const maxDim = Math.max(1, ...list.map(s => Math.max(s.rect.width, s.rect.height)));
    const scale = Math.min((pCanvas.width - 24) / maxDim, (pCanvas.height - 24) / maxDim, 1.5);
    const cx = pCanvas.width * 0.5;
    const cy = pCanvas.height * (spr.pivot.y > 0.75 ? 0.85 : 0.55);

    // Crosshair reference
    pCtx.strokeStyle = 'rgba(255,140,60,0.45)';
    pCtx.beginPath();
    pCtx.moveTo(cx - 12, cy); pCtx.lineTo(cx + 12, cy);
    pCtx.moveTo(cx, cy - 12); pCtx.lineTo(cx, cy + 12);
    pCtx.stroke();

    if (el('seOnion').checked && list.length > 1) {
      const prev = list[(idx - 1 + list.length) % list.length];
      pCtx.save();
      pCtx.globalAlpha = 0.28;
      const pw = prev.rect.width * scale, ph = prev.rect.height * scale;
      pCtx.drawImage(image, prev.rect.x, prev.rect.y, prev.rect.width, prev.rect.height, cx - pw * prev.pivot.x, cy - ph * prev.pivot.y, pw, ph);
      pCtx.restore();
    }
    const dw = spr.rect.width * scale, dh = spr.rect.height * scale;
    pCtx.drawImage(image, spr.rect.x, spr.rect.y, spr.rect.width, spr.rect.height, cx - dw * spr.pivot.x, cy - dh * spr.pivot.y, dw, dh);
    el('sePreviewFrame').textContent = `${idx + 1}/${list.length} · ${spr.name}`;
  }

  function renderList() {
    const listEl = el('seList');
    listEl.replaceChildren();
    for (const s of sprites) {
      const btn = document.createElement('button');
      btn.type = 'button';
      if (selected.has(s.id)) btn.className = 'active';
      btn.innerHTML = `<span>${esc(s.name)}</span><small class="muted">${s.rect.width}×${s.rect.height} · (${s.pivot.x},${s.pivot.y})</small>`;
      btn.onclick = e => {
        if (!e.shiftKey) selected.clear();
        if (e.shiftKey && selected.has(s.id)) selected.delete(s.id);
        else selected.add(s.id);
        syncUI();
      };
      listEl.append(btn);
    }
    const one = activeSprite();
    el('seEditOne').hidden = !one;
    if (one) {
      el('seOneName').value = one.name;
      el('seOneX').value = one.rect.x;
      el('seOneY').value = one.rect.y;
      el('seOneW').value = one.rect.width;
      el('seOneH').value = one.rect.height;
      el('seOnePx').value = one.pivot.x;
      el('seOnePy').value = one.pivot.y;
    }
  }

  function syncUI() {
    renderList();
    drawCanvas();
    drawPreview();
  }

  // Canvas pointer interactions (select, drag pivot, create new slice box)
  const pt = e => {
    const r = canvas.getBoundingClientRect();
    return { x: Math.max(0, Math.min(W, (e.clientX - r.left) / zoom)), y: Math.max(0, Math.min(H, (e.clientY - r.top) / zoom)) };
  };
  canvas.onpointerdown = e => {
    if (e.button !== 0) return;
    const p = pt(e);
    // 1. Check pivot hit on active sprite
    const cur = activeSprite();
    if (cur) {
      const px = cur.rect.x + cur.rect.width * cur.pivot.x;
      const py = cur.rect.y + cur.rect.height * cur.pivot.y;
      if (Math.hypot(p.x - px, p.y - py) * zoom <= 10) {
        drag = { mode: 'pivot', sprite: cur };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
    // 2. Check slice hit
    const hit = sprites.find(s => p.x >= s.rect.x && p.x <= s.rect.x + s.rect.width && p.y >= s.rect.y && p.y <= s.rect.y + s.rect.height);
    if (hit) {
      if (!e.shiftKey) selected.clear();
      selected.add(hit.id);
      drag = { mode: 'move', sprite: hit, dx: p.x - hit.rect.x, dy: p.y - hit.rect.y };
      canvas.setPointerCapture(e.pointerId);
      syncUI();
      return;
    }
    // 3. Draw new box
    drag = { mode: 'create', start: p, rect: { x: Math.floor(p.x), y: Math.floor(p.y), width: 1, height: 1 } };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = e => {
    if (!drag) return;
    const p = pt(e);
    if (drag.mode === 'pivot') {
      const s = drag.sprite;
      s.pivot = {
        x: Math.round(((p.x - s.rect.x) / Math.max(1, s.rect.width)) * 1000) / 1000,
        y: Math.round(((p.y - s.rect.y) / Math.max(1, s.rect.height)) * 1000) / 1000,
      };
      syncUI();
    } else if (drag.mode === 'move') {
      const s = drag.sprite;
      s.rect.x = Math.max(0, Math.min(W - s.rect.width, Math.round(p.x - drag.dx)));
      s.rect.y = Math.max(0, Math.min(H - s.rect.height, Math.round(p.y - drag.dy)));
      syncUI();
    } else if (drag.mode === 'create') {
      const x1 = Math.floor(Math.min(drag.start.x, p.x));
      const y1 = Math.floor(Math.min(drag.start.y, p.y));
      const x2 = Math.ceil(Math.max(drag.start.x, p.x));
      const y2 = Math.ceil(Math.max(drag.start.y, p.y));
      drag.rect = { x: x1, y: y1, width: Math.max(1, x2 - x1), height: Math.max(1, y2 - y1) };
      drawCanvas();
    }
  };
  canvas.onpointerup = () => {
    if (drag?.mode === 'create' && drag.rect.width >= 4 && drag.rect.height >= 4) {
      const id = `spr_${Date.now().toString(36)}_${sprites.length}`;
      const prefix = el('sePrefix').value.trim() || 'sprite';
      const created = normalizeSprite({ id, name: `${prefix}_${String(sprites.length).padStart(2, '0')}`, rect: drag.rect, pivot: DEFAULT_PIVOT }, W, H, sprites.length, prefix);
      sprites.push(created);
      selected.clear();
      selected.add(created.id);
      syncUI();
    }
    drag = null;
  };

  // Mode toggle & batch slice
  el('seMode').onchange = () => {
    const mode = el('seMode').value;
    el('seAutoOpts').hidden = mode !== 'automatic';
    el('seGridOpts').hidden = mode === 'automatic';
    el('seGridALabel').textContent = mode === 'cell-size' ? '单格宽(px)' : '列数';
    el('seGridBLabel').textContent = mode === 'cell-size' ? '单格高(px)' : '行数';
    if (mode === 'cell-size' && Number(el('seGridA').value) < 16) {
      el('seGridA').value = 128; el('seGridB').value = 128;
    }
  };
  el('seRunSlice').onclick = () => {
    try {
      const mode = el('seMode').value;
      const prefix = el('sePrefix').value.trim() || 'sprite';
      const pivot = PIVOT_PRESETS[el('seSlicePivot').value] || DEFAULT_PIVOT;
      if (mode === 'automatic') {
        sprites = sliceAutomatic({
          width: W, height: H, alphaData: rgba,
          alphaThreshold: Number(el('seAlpha').value) || 12,
          minWidth: Number(el('seMinSize').value) || 6,
          minHeight: Number(el('seMinSize').value) || 6,
          padding: Number(el('seAutoPad').value) || 0,
          mergeDistance: Number(el('seMerge').value) || 0,
          prefix, pivot,
        });
      } else {
        sprites = sliceGrid({
          width: W, height: H, mode,
          columns: Number(el('seGridA').value) || 1,
          rows: Number(el('seGridB').value) || 1,
          cellWidth: Number(el('seGridA').value) || 64,
          cellHeight: Number(el('seGridB').value) || 64,
          offsetX: Number(el('seOffX').value) || 0,
          offsetY: Number(el('seOffY').value) || 0,
          paddingX: Number(el('sePadX').value) || 0,
          paddingY: Number(el('sePadY').value) || 0,
          skipEmpty: el('seSkipEmpty').checked,
          alphaData: rgba, prefix, pivot,
        });
      }
      selected.clear();
      if (sprites[0]) selected.add(sprites[0].id);
      previewIdx = 0;
      syncUI();
      toast(`批量切分完成：共 ${sprites.length} 个 Sprite`);
    } catch (err) { toast(err.message || '切分失败', true); }
  };

  // Batch pivot & rename
  for (const btn of root.querySelectorAll('[data-pivot-preset]')) {
    btn.onclick = () => {
      const p = PIVOT_PRESETS[btn.dataset.pivotPreset];
      if (!p) return;
      el('seBatchPx').value = p.x; el('seBatchPy').value = p.y;
    };
  }
  el('seApplyPivotSel').onclick = () => {
    sprites = batchSetPivot(sprites, { x: Number(el('seBatchPx').value), y: Number(el('seBatchPy').value) }, selected);
    syncUI(); toast('已更新选中切片 Pivot');
  };
  el('seApplyPivotAll').onclick = () => {
    sprites = batchSetPivot(sprites, { x: Number(el('seBatchPx').value), y: Number(el('seBatchPy').value) });
    syncUI(); toast('已批量更新全部切片 Pivot');
  };
  el('seBatchRename').onclick = () => {
    const prefix = el('sePrefix').value.trim() || 'sprite';
    sprites = batchRenameSprites(sprites, prefix, 0, 2);
    syncUI(); toast('已批量按序号重命名切片');
  };

  // Single slice fields
  for (const fid of ['seOneName', 'seOneX', 'seOneY', 'seOneW', 'seOneH', 'seOnePx', 'seOnePy']) {
    el(fid).onchange = () => {
      const cur = activeSprite();
      if (!cur) return;
      const updated = normalizeSprite({
        id: cur.id,
        name: el('seOneName').value,
        rect: { x: Number(el('seOneX').value), y: Number(el('seOneY').value), width: Number(el('seOneW').value), height: Number(el('seOneH').value) },
        pivot: { x: Number(el('seOnePx').value), y: Number(el('seOnePy').value) },
      }, W, H);
      Object.assign(cur, updated);
      syncUI();
    };
  }
  el('seDeleteOne').onclick = () => {
    sprites = sprites.filter(s => !selected.has(s.id));
    selected.clear();
    if (sprites[0]) selected.add(sprites[0].id);
    syncUI();
  };

  // Zoom & selection helpers
  el('seZoomIn').onclick = () => { zoom = Math.min(4, zoom * 1.25); drawCanvas(); };
  el('seZoomOut').onclick = () => { zoom = Math.max(0.15, zoom / 1.25); drawCanvas(); };
  el('seZoomFit').onclick = () => { zoom = Math.max(0.15, Math.min(1.5, 680 / Math.max(W, 1), 520 / Math.max(H, 1))); drawCanvas(); };
  el('seSelectAll').onclick = () => { sprites.forEach(s => selected.add(s.id)); syncUI(); };
  el('seClearAll').onclick = () => { sprites = []; selected.clear(); syncUI(); };

  // Flipbook preview
  function stopPreview() {
    playing = false;
    if (previewTimer) { clearInterval(previewTimer); previewTimer = null; }
    if (el('sePreviewToggle')) el('sePreviewToggle').textContent = '播放预览';
  }
  el('sePreviewToggle').onclick = () => {
    if (playing) { stopPreview(); return; }
    if (!sprites.length) return;
    playing = true;
    el('sePreviewToggle').textContent = '暂停预览';
    previewTimer = setInterval(() => {
      if (!root.isConnected) { stopPreview(); return; }
      previewIdx = (previewIdx + 1) % Math.max(1, sprites.length);
      drawPreview();
    }, 100);
  };
  el('seOnion').onchange = drawPreview;

  el('seSaveBtn').onclick = async () => {
    stopPreview();
    await onApply(sprites);
    closeDialog();
  };
  el('seInsertBtn').onclick = async () => {
    if (!sprites.length) { toast('请先切分至少 1 个 Sprite。', true); return; }
    stopPreview();
    const hold = Math.max(1, Math.floor(Number(el('seHold').value) || 1));
    await onApply(sprites);
    if (onInsertSequence) await onInsertSequence(sprites, hold);
    closeDialog();
  };

  syncUI();
}

// Pure validation, reference renumbering, and graph binding for external ComfyUI workflows.
// Implements docs contract: 黑猫 ComfyUI 工作流参数规范 v1.

export const SUPPORTED_SCHEMA_VERSION = 1;
export const WORKFLOW_KINDS = new Set(['character', 'effect']);
export const SLOT_TYPES = new Set(['text', 'image', 'video', 'int', 'float', 'seed', 'bool', 'enum', 'model']);
export const IMAGE_ROLES = new Set(['first_frame', 'last_frame', 'appearance', 'pose', 'style', 'motion']);
export const OUTPUT_ROLES = new Set(['preview', 'frames']);
export const OUTPUT_MEDIA = new Set(['mp4', 'png_sequence']);
export const OUTPUT_BACKGROUNDS = new Set(['black', 'chroma', 'alpha']);

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;

export function isLinkValue(value) {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && Number.isInteger(value[1]) && value[1] >= 0;
}

export function isSafeRelativePath(rel) {
  if (typeof rel !== 'string' || !rel.trim()) return false;
  if (rel.startsWith('/') || rel.startsWith('\\') || /^[A-Za-z]:/.test(rel) || rel.includes('\0')) return false;
  const parts = rel.replace(/\\/g, '/').split('/');
  return parts.every(p => p && p !== '.' && p !== '..');
}

export function alignH3Length(requested) {
  const n = Math.round(Number(requested));
  if (!Number.isFinite(n) || n < 5) return { valid: false, requested: n, actual: 5 };
  const rem = (n - 5) % 17;
  const actual = rem === 0 ? n : n + (17 - rem);
  return { valid: rem === 0, requested: n, actual };
}

export function computeReachableNodes(graph, outputNodes) {
  const visited = new Set();
  const stack = [...outputNodes];
  while (stack.length) {
    const id = stack.pop();
    if (visited.has(id)) continue;
    const node = graph[id];
    if (!node || typeof node !== 'object') continue;
    visited.add(id);
    const inputs = node.inputs;
    if (!inputs || typeof inputs !== 'object') continue;
    for (const val of Object.values(inputs)) {
      if (isLinkValue(val)) stack.push(val[0]);
    }
  }
  return visited;
}

export function hasCycle(graph, reachable) {
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  for (const start of reachable) {
    if (state.get(start)) continue;
    const stack = [[start, null]];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const id = top[0];
      if (top[1] === null) {
        state.set(id, 1);
        const inputs = graph[id]?.inputs || {};
        const deps = [];
        for (const val of Object.values(inputs)) {
          if (isLinkValue(val) && graph[val[0]]) deps.push(val[0]);
        }
        top[1] = { deps, index: 0 };
      }
      const frame = top[1];
      if (frame.index < frame.deps.length) {
        const next = frame.deps[frame.index++];
        const st = state.get(next) || 0;
        if (st === 1) return `${id} -> ${next}`;
        if (st === 0) stack.push([next, null]);
      } else {
        state.set(id, 2);
        stack.pop();
      }
    }
  }
  return null;
}

export function validateWorkflowTemplate(manifest, graph, { origin = '' } = {}) {
  const errors = [];
  const prefix = origin ? `[${origin}] ` : '';
  const err = msg => errors.push(prefix + msg);

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    err('参数槽清单必须是 JSON 对象。');
    return { ok: false, errors };
  }
  if (manifest.schema_version !== SUPPORTED_SCHEMA_VERSION) {
    err(`不支持的 schema_version: ${manifest.schema_version}（仅支持 ${SUPPORTED_SCHEMA_VERSION}）。`);
    return { ok: false, errors };
  }
  if (typeof manifest.template_id !== 'string' || !SAFE_ID.test(manifest.template_id)) {
    err('template_id 须为有效稳定标识。');
  }
  if (!Number.isInteger(manifest.revision) || manifest.revision < 1) {
    err('revision 须为正整数。');
  }
  if (typeof manifest.title !== 'string' || !manifest.title.trim()) {
    err('缺少模板显示名 title。');
  }
  if (!WORKFLOW_KINDS.has(manifest.kind)) {
    err(`kind 须为 character 或 effect，当前为 ${manifest.kind}。`);
  }
  if (!isSafeRelativePath(manifest.graph)) {
    err('graph 须为清单目录内的合法相对路径。');
  }
  if (typeof manifest.profile !== 'string' || !manifest.profile.trim()) {
    err('缺少生成方案标识 profile。');
  }
  if (!Number.isFinite(manifest.fps) || manifest.fps < 1 || manifest.fps > 120) {
    err('fps 须为 1 至 120 的有限数值。');
  }
  if (!graph || typeof graph !== 'object' || Array.isArray(graph)) {
    err('API 工作流图必须是按节点 ID 索引的 JSON 对象（不能使用桌面 workflow 字段）。');
    return { ok: false, errors };
  }
  if (Array.isArray(graph.nodes) && Array.isArray(graph.links)) {
    err('检测到桌面画布格式 workflow JSON，请导出 ComfyUI API 格式节点图。');
    return { ok: false, errors };
  }

  // Validate outputs
  if (!Array.isArray(manifest.outputs) || manifest.outputs.length === 0) {
    err('outputs 至少需要声明一项输出。');
  }
  const outputNodeIds = [];
  if (Array.isArray(manifest.outputs)) {
    for (const [idx, out] of manifest.outputs.entries()) {
      if (!out || typeof out !== 'object') {
        err(`outputs[${idx}] 须为对象。`);
        continue;
      }
      if (!OUTPUT_ROLES.has(out.role)) err(`outputs[${idx}].role 须为 preview 或 frames。`);
      if (!OUTPUT_MEDIA.has(out.media)) err(`outputs[${idx}].media 须为 mp4 或 png_sequence。`);
      if (out.background !== undefined && !OUTPUT_BACKGROUNDS.has(out.background)) {
        err(`outputs[${idx}].background 须为 black / chroma / alpha。`);
      }
      const nid = String(out.node ?? '');
      const node = graph[nid];
      if (!node || typeof node !== 'object') {
        err(`outputs[${idx}] 引用了不存在的节点 ${nid}。`);
      } else if (node.class_type !== out.class_type) {
        err(`outputs[${idx}] 节点 ${nid} 类型不匹配：清单为 ${out.class_type}，图中为 ${node.class_type}。`);
      } else {
        outputNodeIds.push(nid);
      }
    }
  }

  const reachable = computeReachableNodes(graph, outputNodeIds);
  const cycle = hasCycle(graph, reachable);
  if (cycle) err(`工作流图存在循环连接：${cycle}。`);

  // Validate slots
  if (!Array.isArray(manifest.slots)) {
    err('slots 须为数组。');
    return { ok: errors.length === 0, errors };
  }

  const seenIds = new Set();
  const seenTargets = new Set();
  for (const [idx, slot] of manifest.slots.entries()) {
    if (!slot || typeof slot !== 'object') {
      err(`slots[${idx}] 须为对象。`);
      continue;
    }
    const sid = slot.id;
    if (typeof sid !== 'string' || !SAFE_ID.test(sid)) {
      err(`slots[${idx}].id 无效。`);
      continue;
    }
    if (seenIds.has(sid)) err(`重复的槽 ID：${sid}。`);
    seenIds.add(sid);

    if (!SLOT_TYPES.has(slot.type)) {
      err(`槽 ${sid} 的 type 不受支持：${slot.type}。`);
    }
    if ((slot.type === 'image' || slot.type === 'video') && slot.role !== undefined && !IMAGE_ROLES.has(slot.role)) {
      err(`槽 ${sid} 的 role 不受支持：${slot.role}。`);
    }
    if (slot.type === 'enum' && (!Array.isArray(slot.choices) || slot.choices.length === 0)) {
      err(`枚举槽 ${sid} 缺少 choices 选项列表。`);
    }
    if ((slot.type === 'int' || slot.type === 'float') && slot.min !== undefined && slot.max !== undefined && slot.min > slot.max) {
      err(`数值槽 ${sid} 的 min 大于 max。`);
    }

    const nid = String(slot.node ?? '');
    const inputKey = slot.input;
    if (typeof inputKey !== 'string' || !inputKey) {
      err(`槽 ${sid} 缺少 input 字段名。`);
      continue;
    }
    const node = graph[nid];
    if (!node || typeof node !== 'object') {
      err(`槽 ${sid} 引用了不存在的节点 ${nid}。`);
      continue;
    }
    if (node.class_type !== slot.class_type) {
      err(`槽 ${sid} 节点 ${nid} 类型不匹配：清单声明 ${slot.class_type}，图中为 ${node.class_type}。`);
      continue;
    }
    if (!reachable.has(nid)) {
      err(`槽 ${sid} 指向未连接到声明输出的不可达节点 ${nid}。`);
      continue;
    }
    const inputs = node.inputs || {};
    if (!Object.prototype.hasOwnProperty.call(inputs, inputKey)) {
      err(`槽 ${sid} 节点 ${nid} (${node.class_type}) 中不存在输入键 "${inputKey}"。`);
      continue;
    }
    if (isLinkValue(inputs[inputKey])) {
      err(`槽 ${sid} 目标 ${nid}.${inputKey} 为上游连线，禁止普通槽覆盖连线。`);
      continue;
    }
    const targetKey = `${nid}::${inputKey}`;
    if (seenTargets.has(targetKey)) {
      err(`槽 ${sid} 与其他槽重复写入同一目标 ${nid}.${inputKey}。`);
      continue;
    }
    seenTargets.add(targetKey);
  }

  return { ok: errors.length === 0, errors, reachableNodes: [...reachable] };
}

export function validateSlotValue(slot, value, { choicesOverride } = {}) {
  const label = slot.label || slot.id;
  if (value === undefined || value === null || value === '') {
    if (slot.required) return { ok: false, error: `必填槽 ${label} (${slot.id}) 缺少有效值。` };
    return { ok: true, useDefault: true };
  }
  switch (slot.type) {
    case 'text':
      if (typeof value !== 'string') return { ok: false, error: `文本槽 ${label} 须为字符串。` };
      if (slot.required && !value.trim()) return { ok: false, error: `必填文本槽 ${label} 不能为空。` };
      return { ok: true, value };
    case 'image':
    case 'video':
      if (typeof value !== 'string' || !value.trim()) {
        return { ok: false, error: `素材槽 ${label} 须提供有效文件标识。` };
      }
      if (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/')) {
        return { ok: false, error: `素材槽 ${label} 不允许直接传递本机绝对路径。` };
      }
      return { ok: true, value };
    case 'int': {
      if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
        return { ok: false, error: `整数槽 ${label} 须为有限整数。` };
      }
      if (slot.min !== undefined && value < slot.min) return { ok: false, error: `${label} 不能小于 ${slot.min}。` };
      if (slot.max !== undefined && value > slot.max) return { ok: false, error: `${label} 不能大于 ${slot.max}。` };
      if (slot.step !== undefined && slot.step > 0) {
        const base = slot.min !== undefined ? slot.min : 0;
        if ((value - base) % slot.step !== 0) {
          return { ok: false, error: `${label} 须满足步长 ${slot.step}（起点 ${base}）。` };
        }
      }
      return { ok: true, value };
    }
    case 'float': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return { ok: false, error: `浮点槽 ${label} 须为有限数值。` };
      }
      if (slot.min !== undefined && value < slot.min) return { ok: false, error: `${label} 不能小于 ${slot.min}。` };
      if (slot.max !== undefined && value > slot.max) return { ok: false, error: `${label} 不能大于 ${slot.max}。` };
      return { ok: true, value };
    }
    case 'seed': {
      if (typeof value === 'bigint') {
        if (value < 0n) return { ok: false, error: `种子槽 ${label} 不能为负。` };
        if (value <= BigInt(Number.MAX_SAFE_INTEGER)) return { ok: true, value: Number(value) };
        return { ok: false, error: `种子槽 ${label} 超出 JSON 安全整数范围。` };
      }
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        return { ok: false, error: `种子槽 ${label} 须为非负安全整数。` };
      }
      return { ok: true, value };
    }
    case 'bool':
      if (typeof value !== 'boolean') return { ok: false, error: `布尔槽 ${label} 须为布尔值，不能使用字符串。` };
      return { ok: true, value };
    case 'enum':
    case 'model': {
      const allowed = Array.isArray(choicesOverride)
        ? (Array.isArray(slot.choices) ? slot.choices.filter(c => choicesOverride.includes(c)) : choicesOverride)
        : slot.choices;
      if (Array.isArray(allowed) && !allowed.includes(value)) {
        return { ok: false, error: `选项槽 ${label} 不接受 "${value}"（可用：${allowed.join('、') || '无'}）。` };
      }
      return { ok: true, value };
    }
    default:
      return { ok: false, error: `未知槽类型 ${slot.type}。` };
  }
}

export function bindWorkflowGraph(manifest, baseGraph, values = {}, options = {}) {
  const checked = validateWorkflowTemplate(manifest, baseGraph);
  if (!checked.ok) {
    throw Object.assign(Error(checked.errors.join(' ')), { publicMessage: checked.errors[0], errors: checked.errors });
  }
  const graph = structuredClone(baseGraph);
  const resolved = {};
  const warnings = [];
  const choicesBySlot = options.choicesBySlot || {};

  for (const slot of manifest.slots) {
    const raw = Object.prototype.hasOwnProperty.call(values, slot.id) ? values[slot.id] : undefined;
    const nodeInputs = graph[String(slot.node)].inputs;
    const currentDefault = nodeInputs[slot.input];
    if (raw === undefined) {
      if (slot.required && (currentDefault === undefined || currentDefault === null || currentDefault === '')) {
        const msg = `必填槽 ${slot.label || slot.id} (${slot.id}) 缺少有效值。`;
        throw Object.assign(Error(msg), { publicMessage: msg });
      }
      resolved[slot.id] = currentDefault;
      continue;
    }
    const res = validateSlotValue(slot, raw, { choicesOverride: choicesBySlot[slot.id] });
    if (!res.ok) {
      throw Object.assign(Error(res.error), { publicMessage: res.error });
    }
    if (!res.useDefault) {
      nodeInputs[slot.input] = res.value;
      resolved[slot.id] = res.value;
    } else {
      resolved[slot.id] = currentDefault;
    }
  }

  // Optional lossless check: reject when caller requires lossless frames but template only declares preview mp4
  if (options.requireLossless) {
    const hasFrames = manifest.outputs.some(o => o.role === 'frames' && o.media === 'png_sequence');
    if (!hasFrames) {
      const msg = `模板 ${manifest.template_id}@${manifest.revision} 未声明无损原格输出（frames/png_sequence），仅有损视频预览。`;
      throw Object.assign(Error(msg), { publicMessage: msg });
    }
  }

  return { graph, resolved, warnings };
}

/**
 * Remove one reference item (image or video) and renumber <Picture N> / <Video N> tokens safely.
 * Keeps Picture and Video numbering independent and flags dangling references to the removed index.
 */
export function removeReferenceAndRenumber(items, removeIndex, promptText = '') {
  if (!Array.isArray(items) || removeIndex < 0 || removeIndex >= items.length) {
    throw Error('无效的参考项序号。');
  }
  const removed = items[removeIndex];
  const isVideo = removed.media === 'video';
  const tokenName = isVideo ? 'Video' : 'Picture';

  // Compute 1-based ordinal among same-media items before removal
  let ordinal = 0;
  for (let i = 0; i <= removeIndex; i++) {
    if ((items[i].media === 'video') === isVideo) ordinal++;
  }
  const nextItems = items.filter((_, i) => i !== removeIndex);

  const dangling = [];
  const pattern = new RegExp(`<${tokenName}\\s+(\\d+)>`, 'g');
  const nextPrompt = promptText.replace(pattern, (match, digits) => {
    const n = Number(digits);
    if (n === ordinal) {
      dangling.push({ token: match, role: removed.role || '', index: ordinal });
      return `[已移除 ${match}]`;
    }
    if (n > ordinal) return `<${tokenName} ${n - 1}>`;
    return match;
  });

  // Reassign sequential display ordinals per media family
  let picNo = 0;
  let vidNo = 0;
  const renumbered = nextItems.map(item => ({
    ...item,
    ordinal: item.media === 'video' ? ++vidNo : ++picNo,
  }));

  return { items: renumbered, prompt: nextPrompt, dangling, removedOrdinal: ordinal };
}

export function validateActorProfile(profile) {
  const errors = [];
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    return { ok: false, errors: ['角色制作档案须为 JSON 对象。'] };
  }
  for (const key of ['character_id', 'appearance_id', 'pose_path']) {
    if (typeof profile[key] !== 'string' || !profile[key].trim()) {
      errors.push(`角色档案缺少必填字段 ${key}。`);
    }
  }
  if (!Number.isInteger(profile.revision) || profile.revision < 1) {
    errors.push('角色档案 revision 须为正整数。');
  }
  if (!Array.isArray(profile.size) || profile.size.length !== 2 || !profile.size.every(n => Number.isInteger(n) && n > 0)) {
    errors.push('角色档案 size 须为 [width, height] 正整数。');
  }
  if (!Array.isArray(profile.foot) || profile.foot.length !== 2 || !profile.foot.every(n => Number.isFinite(n))) {
    errors.push('角色档案 foot 须为 [x, y] 坐标。');
  }
  return { ok: errors.length === 0, errors };
}

export function detectProfileImpact(scene, nextProfile) {
  const affected = [];
  if (!scene || !Array.isArray(scene.animations)) return affected;
  for (const anim of scene.animations) {
    const rev = anim.actorProfileRevision ?? null;
    if (rev !== null && rev !== nextProfile.revision) {
      affected.push({ id: anim.id, name: anim.name || anim.id, previousRevision: rev, nextRevision: nextProfile.revision });
    }
  }
  return affected;
}

// Optional animation transitions, sparse authored-property blending, attachment
// swap compatibility & dual-image crossfade, branch masks, and additive motion (v0.23).
// Deliberately avoids mandatory state-machine graphs: clips switch directly by
// default and opt into sparse transitions or additive overlays only when requested.

import {samplePose, computeBoneMatrices, renderCharacter, getLayerTextureId} from './engine.js';
import {imageFrame} from './image-tracks.js';
import {surfaceFrame,wardrobeFrame,materialFrame} from './mesh-motion.js';
const visualFrames=[surfaceFrame,wardrobeFrame,materialFrame];
import {isSpatialNode,hiddenNodeIds} from './scene-guards.js';
import {playbackTracks} from './clip-track.js';

const EPS = 1e-8;
const POSE_CHANNELS = Object.freeze(['rotation', 'x', 'y', 'sx', 'sy', 'opacity']);
const NEUTRAL_POSE = Object.freeze({rotation: 0, x: 0, y: 0, sx: 1, sy: 1, opacity: 1});

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const mod = (n, m) => { const r = n % m; return r < 0 ? r + m : r; };
const shortArc = (a, b) => mod(b - a + 180, 360) - 180;
const smoothstep = u => { const t = clamp(u, 0, 1); return t * t * (3 - 2 * t); };
const isObj = v => Boolean(v && typeof v === 'object' && !Array.isArray(v));

export const TRANSITION_MODES = Object.freeze(['direct', 'crossfade', 'inertial']);
export const ATTACHMENT_SWAP_MODES = Object.freeze(['discrete', 'crossfade']);

/**
 * Build a Set of spatial bone IDs allowed by an optional mask specification.
 * Supports `{ rootBoneId, boneIds, excludeBoneIds, channels }`.
 * Non-spatial `Node` entries cannot carry pose transforms and are excluded.
 */
export function resolveBoneMask(project, mask = null) {
  if (!mask) return null;
  const bones = project?.bones || [];
  const byId = new Map(bones.map(b => [b.id, b]));
  const warnings = [];
  let allowed = null;

  if (typeof mask.rootBoneId === 'string' && mask.rootBoneId) {
    const root = byId.get(mask.rootBoneId);
    if (!root) {
      warnings.push(`遮罩起始节点不存在：${mask.rootBoneId}`);
      allowed = new Set();
    } else {
      const branch = new Set([root.id]);
      let added = true;
      while (added) {
        added = false;
        for (const n of bones) {
          if (branch.has(n.parent) && !branch.has(n.id)) {
            branch.add(n.id);
            added = true;
          }
        }
      }
      allowed = new Set([...branch].filter(id => isSpatialNode(byId.get(id))));
    }
  }

  if (Array.isArray(mask.boneIds)) {
    const explicit = new Set();
    for (const id of mask.boneIds) {
      const n = byId.get(id);
      if (!n) warnings.push(`遮罩包含不存在的节点：${id}`);
      else if (!isSpatialNode(n)) warnings.push(`基础 Node「${n.name || id}」不包含二维变换，已从遮罩跳过`);
      else if (!allowed || allowed.has(id)) explicit.add(id);
    }
    allowed = explicit;
  }

  if (!allowed) {
    allowed = new Set(bones.filter(isSpatialNode).map(b => b.id));
  }

  if (Array.isArray(mask.excludeBoneIds)) {
    for (const id of mask.excludeBoneIds) allowed.delete(id);
  }

  const channels = Array.isArray(mask.channels) && mask.channels.length
    ? new Set(mask.channels.filter(ch => POSE_CHANNELS.includes(ch)))
    : null;

  return {bones: allowed, channels, warnings};
}

/**
 * Determine which pose channels (`rotation`, `x`, `y`, `sx`, `sy`, `opacity`)
 * were explicitly authored on each bone in `animation`.
 * Unkeyed bones and unauthored channels on sparse keys are NOT marked authored,
 * preventing fabricated `0` or `1` defaults from overwriting unaffected slots.
 */
export function getAuthoredChannelsMap(project, animation, mask = null) {
  const map = Object.create(null);
  if (!project || !animation) return map;
  const resolvedMask = mask ? resolveBoneMask(project, mask) : null;

  const hidden = hiddenNodeIds(project);
  for (const [boneId, keys] of Object.entries(animation.tracks || {})) {
    if (hidden.has(boneId) || !Array.isArray(keys) || !keys.length) continue;
    if (resolvedMask && !resolvedMask.bones.has(boneId)) continue;
    const bone = project.bones?.find(b => b.id === boneId);
    if (!isSpatialNode(bone)) continue;

    const channels = new Set();
    for (const k of keys) {
      if (!isObj(k)) continue;
      for (const ch of POSE_CHANNELS) {
        if ((!k.channels||k.channels.includes(ch)) && Object.hasOwn(k, ch) && typeof k[ch] === 'number' && Number.isFinite(k[ch])) {
          if (!resolvedMask?.channels || resolvedMask.channels.has(ch)) {
            channels.add(ch);
          }
        }
      }
    }
    if (channels.size > 0) {
      map[boneId] = channels;
    }
  }

  // Child instances driven by `clipTracks` own their derived placement & child nodes while active
  for(const [id,track] of Object.entries(animation.ikTargets||{}))if(!hidden.has(id))for(const bone of [id,track.upper]){
    if(!resolvedMask||resolvedMask.bones.has(bone)&&(!resolvedMask.channels||resolvedMask.channels.has('rotation')))(map[bone]??=new Set()).add('rotation');
  }
  const tracks = playbackTracks(project, animation);
  if (tracks) {
    for (const instanceId of Object.keys(tracks)) {
      for (const node of project.bones || []) {
        if (node.instanceOwner === instanceId && isSpatialNode(node) && !hidden.has(node.id)) {
          if (!resolvedMask || resolvedMask.bones.has(node.id)) {
            map[node.id] = new Set(resolvedMask?.channels||POSE_CHANNELS);
          }
        }
      }
    }
  }

  return map;
}

/**
 * Sample an animation clip while retaining the exact per-bone Set of authored properties
 * and any per-clip appearance / attachment overrides.
 */
export function sampleSparsePose(project, animationId, time = 0, options = null) {
  const animation = typeof animationId === 'object'
    ? animationId
    : project?.animations?.find(a => a.id === animationId);
  const pose = samplePose(project, animation || animationId, time, options);
  const authored = getAuthoredChannelsMap(project, animation, options?.mask || animation?.mask || null);
  for(const [id,channels] of pose[surfaceFrame]?.blendMasks||[]){
    if(!channels||!authored[id])continue;
    for(const channel of authored[id])if(!channels.has(channel))authored[id].delete(channel);
    if(!authored[id].size)delete authored[id];
  }
  const appearance = pose[wardrobeFrame]?.appearance || options?.appearance || animation?.appearance || project?.appearance || 'normal';
  const layerSwaps = options?.layerSwaps || animation?.layerSwaps || null;
  return {
    animationId: animation?.id || String(animationId || ''),
    time,
    pose,
    authored,
    appearance,
    layerSwaps
  };
}

/** Resolve a layer's effective visibility & texture ID under a clip's appearance & layerSwaps. */
export function resolveLayerVisualState(project, layer, {appearance = null, layerSwaps = null} = {}) {
  const effAppearance = appearance || project?.appearance || 'normal';
  const swap = layerSwaps?.[layer.id];
  const visible = swap?.visible !== undefined ? Boolean(swap.visible) : layer.visible !== false;
  const textureId = (typeof swap?.texture === 'string' && project?.textures?.[swap.texture])
    ? swap.texture
    : getLayerTextureId(project, layer, effAppearance);
  return {visible, textureId, appearance: effAppearance};
}

function skinTopologyKey(layer) {
  if (!layer?.skin) return 'rigid';
  const {cols, rows, weights} = layer.skin;
  const bones = new Set();
  for (const v of weights || []) for (const w of v || []) if (w.weight > 1e-4) bones.add(w.bone);
  return `grid:${cols}x${rows}|bones:${[...bones].sort().join(',')}`;
}

/**
 * Inspect compatibility between two clips (or two scene states) before/during transition.
 * Reports swapped textures/attachments, visibility swaps, mesh topology mismatches,
 * skeleton differences, and mask/additive validity warnings.
 */
export function checkTransitionCompatibility(projectFrom, clipFromId, projectTo = projectFrom, clipToId = clipFromId, {
  fromAppearance = null,
  toAppearance = null,
  fromLayerSwaps = null,
  toLayerSwaps = null,
  mask = null,
  additive = false
} = {}) {
  const clipFrom = typeof clipFromId === 'object' ? clipFromId : projectFrom?.animations?.find(a => a.id === clipFromId);
  const clipTo = typeof clipToId === 'object' ? clipToId : projectTo?.animations?.find(a => a.id === clipToId);
  const warnings = [];
  const swappedAttachments = [];
  const incompatibleMeshes = [];
  const missingBones = [];

  const bonesFrom = new Map((projectFrom?.bones || []).map(b => [b.id, b]));
  const bonesTo = new Map((projectTo?.bones || []).map(b => [b.id, b]));

  for (const [id, bTo] of bonesTo) {
    if (bTo.instanceOwner) continue;
    const bFrom = bonesFrom.get(id);
    if (!bFrom) {
      missingBones.push({boneId: id, name: bTo.name || id, reason: '起始骨架缺少该节点'});
    } else if (isSpatialNode(bFrom) !== isSpatialNode(bTo)) {
      missingBones.push({boneId: id, name: bTo.name || id, reason: '节点空间类型不一致（Node 与 Node2D 不能混合）'});
    }
  }
  if (missingBones.length) {
    warnings.push(`检测到 ${missingBones.length} 个不兼容骨骼节点，仅混合双方共有的二维节点。`);
  }

  const appA = fromAppearance || clipFrom?.appearance || projectFrom?.appearance || 'normal';
  const appB = toAppearance || clipTo?.appearance || projectTo?.appearance || 'normal';
  const swapsA = fromLayerSwaps || clipFrom?.layerSwaps || null;
  const swapsB = toLayerSwaps || clipTo?.layerSwaps || null;

  const layersFrom = new Map((projectFrom?.layers || []).filter(l => !l.carrier).map(l => [l.id, l]));
  const layersTo = new Map((projectTo?.layers || []).filter(l => !l.carrier).map(l => [l.id, l]));
  const allLayerIds = new Set([...layersFrom.keys(), ...layersTo.keys()]);

  for (const layerId of allLayerIds) {
    const lA = layersFrom.get(layerId);
    const lB = layersTo.get(layerId);
    if (!lA || !lB) {
      const present = lB || lA;
      swappedAttachments.push({
        layerId,
        layerName: present.name || layerId,
        kind: 'presence',
        fromVisible: Boolean(lA && lA.visible !== false),
        toVisible: Boolean(lB && lB.visible !== false),
        fromTexture: lA ? getLayerTextureId(projectFrom, lA, appA) : null,
        toTexture: lB ? getLayerTextureId(projectTo, lB, appB) : null
      });
      continue;
    }

    const visA = resolveLayerVisualState(projectFrom, lA, {appearance: appA, layerSwaps: swapsA});
    const visB = resolveLayerVisualState(projectTo, lB, {appearance: appB, layerSwaps: swapsB});
    const topoA = skinTopologyKey(lA);
    const topoB = skinTopologyKey(lB);

    if (topoA !== topoB) {
      incompatibleMeshes.push({
        layerId,
        layerName: lB.name || layerId,
        fromTopology: topoA,
        toTopology: topoB
      });
    }

    if (visA.visible !== visB.visible || visA.textureId !== visB.textureId || topoA !== topoB) {
      swappedAttachments.push({
        layerId,
        layerName: lB.name || layerId,
        kind: topoA !== topoB ? 'topology' : visA.visible !== visB.visible ? 'visibility' : 'texture',
        fromVisible: visA.visible,
        toVisible: visB.visible,
        fromTexture: visA.textureId,
        toTexture: visB.textureId
      });
    }
  }

  if (incompatibleMeshes.length) {
    warnings.push(`网格拓扑不同（${incompatibleMeshes.map(m => m.layerName).join('、')}）：禁止插值顶点，将使用离散切换或双图交叉淡入。`);
  }
  if (swappedAttachments.length) {
    warnings.push(`部件贴图或显隐切换（${swappedAttachments.map(s => s.layerName).join('、')}）：已隔离贴图切换，不进行异图变形插值。`);
  }

  if (mask) {
    const resolved = resolveBoneMask(projectTo, mask);
    warnings.push(...resolved.warnings);
    if (resolved.bones.size === 0) {
      warnings.push('遮罩未匹配任何可变换的二维节点，叠加将不会产生效果。');
    }
  }

  if (additive) {
    if (swappedAttachments.length) {
      warnings.push('叠加动作（Additive）仅用于骨骼变换增量，不会应用贴图或换皮切换。');
    }
    const authTo = getAuthoredChannelsMap(projectTo, clipTo, mask);
    if (!Object.keys(authTo).length) {
      warnings.push('所选叠加动作没有可叠加的二维关键帧轨道。');
    }
  }

  return {
    compatible: missingBones.length === 0 && incompatibleMeshes.length === 0,
    canBlendSkeleton: true,
    swappedAttachments,
    incompatibleMeshes,
    missingBones,
    warnings
  };
}

/**
 * Blend two sparse pose samples `sampleA` and `sampleB` with factor `weight` in [0, 1].
 *
 * - Only blends compatible spatial bones.
 * - `unauthoredPolicy`:
 *   - `'preserve'` (default for masked/partial clips): if `sampleB` does NOT author `(bone, ch)`,
 *     `sampleA`'s value is preserved untouched (never overwritten by fabricated defaults!).
 *   - `'settle-rest'` (optional for full-body switches): channels authored in `sampleA` but left
 *     at rest in `sampleB` smoothly settle toward rest neutral over `weight`.
 */
export function blendSparsePoses(project, sampleA, sampleB, weight, {
  mask = null,
  easing = 'smooth',
  unauthoredPolicy = 'preserve'
} = {}) {
  const rawW = clamp(Number.isFinite(weight) ? weight : 0, 0, 1);
  const w = easing === 'linear' ? rawW : smoothstep(rawW);
  const resolvedMask = mask ? resolveBoneMask(project, mask) : null;
  const outPose = Object.create(null);
  const outAuthored = Object.create(null);

  const hidden = hiddenNodeIds(project);
  for (const bone of project?.bones || []) {
    if (!isSpatialNode(bone) || hidden.has(bone.id)) continue;
    const id = bone.id;
    const pA = sampleA?.pose?.[id] || {rotation: 0, x: 0, y: 0};
    const pB = sampleB?.pose?.[id] || {rotation: 0, x: 0, y: 0};
    const authA = sampleA?.authored?.[id];
    const authB = sampleB?.authored?.[id];

    if (resolvedMask && !resolvedMask.bones.has(id)) {
      outPose[id] = {...pA};
      if (authA?.size) outAuthored[id] = new Set(authA);
      continue;
    }

    const blended = {rotation: pA.rotation ?? 0, x: pA.x ?? 0, y: pA.y ?? 0};
    if (pA.sx !== undefined) blended.sx = pA.sx;
    if (pA.sy !== undefined) blended.sy = pA.sy;
    if (pA.opacity !== undefined) blended.opacity = pA.opacity;
    const mergedAuth = new Set(authA || []);

    for (const ch of POSE_CHANNELS) {
      if (resolvedMask?.channels && !resolvedMask.channels.has(ch)) continue;
      const hasA = Boolean(authA?.has(ch));
      const hasB = Boolean(authB?.has(ch));
      if (!hasA && !hasB) continue;

      const neutral = NEUTRAL_POSE[ch];
      const valA = pA[ch] ?? neutral;
      const valB = pB[ch] ?? neutral;

      if (hasA && hasB) {
        blended[ch] = ch === 'rotation'
          ? valA + shortArc(valA, valB) * w
          : valA + (valB - valA) * w;
        mergedAuth.add(ch);
      } else if (!hasA && hasB) {
        // Channel newly introduced by target clip: blend smoothly from neutral rest to valB
        blended[ch] = ch === 'rotation'
          ? shortArc(0, valB) * w
          : neutral + (valB - neutral) * w;
        mergedAuth.add(ch);
      } else if (hasA && !hasB) {
        if (unauthoredPolicy === 'settle-rest') {
          blended[ch] = ch === 'rotation'
            ? valA + shortArc(valA, 0) * w
            : valA + (neutral - valA) * w;
        } else {
          // 'preserve': never overwrite an authored channel with a fabricated default!
          blended[ch] = valA;
        }
        mergedAuth.add(ch);
      }
    }

    outPose[id] = blended;
    if (mergedAuth.size > 0) outAuthored[id] = mergedAuth;
  }

  // A sparse overlay leaves the underlying pictures in place unless it has
  // explicitly keyed a replacement for a layer within the active bone mask.
  if(sampleA?.pose?.[imageFrame])outPose[imageFrame]=sampleA.pose[imageFrame];
  for(const symbol of visualFrames)if(sampleA?.pose?.[symbol])outPose[symbol]=sampleA.pose[symbol];
  if(w>=.5&&sampleB?.pose?.[imageFrame]){
    const frames=new Map(outPose[imageFrame]);
    for(const [id,key] of sampleB.pose[imageFrame]){
      if(!resolvedMask||resolvedMask.bones.has(project.layers.find(l=>l.id===id)?.bone))frames.set(id,key);
    }
    if(frames.size)outPose[imageFrame]=frames;
  }
  return {pose: outPose, authored: outAuthored, weight: w};
}

/**
 * Apply an additive sparse animation sample onto `baseSample`.
 * Strictly modifies ONLY `(bone, channel)` pairs explicitly authored in `additiveSample`
 * (and permitted by `mask` when supplied). Unauthored channels are 100% untouched.
 */
export function applyAdditivePose(project, baseSample, additiveSample, {
  weight = 1,
  mask = null,
  referenceSample = null
} = {}) {
  const w = clamp(Number.isFinite(weight) ? weight : 1, 0, 5);
  const resolvedMask = mask ? resolveBoneMask(project, mask) : null;
  const outPose = Object.create(null);
  const outAuthored = Object.create(null);

  const hidden = hiddenNodeIds(project);
  for (const bone of project?.bones || []) {
    if (!isSpatialNode(bone) || hidden.has(bone.id)) continue;
    const id = bone.id;
    const base = baseSample?.pose?.[id] || {rotation: 0, x: 0, y: 0};
    const next = {...base};
    const mergedAuth = new Set(baseSample?.authored?.[id] || []);
    const addAuth = additiveSample?.authored?.[id];

    if (w > EPS && addAuth?.size && (!resolvedMask || resolvedMask.bones.has(id))) {
      const add = additiveSample.pose?.[id] || {};
      const ref = referenceSample?.pose?.[id] || NEUTRAL_POSE;

      for (const ch of addAuth) {
        if (resolvedMask?.channels && !resolvedMask.channels.has(ch)) continue;
        mergedAuth.add(ch);
        if (ch === 'rotation') {
          const delta = shortArc(ref.rotation ?? 0, add.rotation ?? 0);
          next.rotation = (base.rotation ?? 0) + delta * w;
        } else if (ch === 'x' || ch === 'y') {
          const delta = (add[ch] ?? 0) - (ref[ch] ?? 0);
          next[ch] = (base[ch] ?? 0) + delta * w;
        } else if (ch === 'sx' || ch === 'sy') {
          const baseScale = base[ch] ?? 1;
          const refScale = Math.max(0.001, ref[ch] ?? 1);
          const addScale = Math.max(0.001, add[ch] ?? 1);
          next[ch] = clamp(baseScale * Math.pow(addScale / refScale, w), 0.001, 100);
        } else if (ch === 'opacity') {
          const baseOp = base.opacity ?? 1;
          const deltaOp = (add.opacity ?? 1) - (ref.opacity ?? 1);
          next.opacity = clamp(baseOp + deltaOp * w, 0, 1);
        }
      }
    }

    outPose[id] = next;
    if (mergedAuth.size > 0) outAuthored[id] = mergedAuth;
  }

  if(baseSample?.pose?.[imageFrame])outPose[imageFrame]=baseSample.pose[imageFrame];
  for(const symbol of visualFrames)if(baseSample?.pose?.[symbol])outPose[symbol]=baseSample.pose[symbol];
  return {pose: outPose, authored: outAuthored};
}

/**
 * Inertial continuity transition: captures the pose delta at the moment of switching
 * to `targetSample` and smoothly decays that delta to zero without needing a state graph
 * or continuing to evaluate the outgoing clip.
 */
export function evaluateInertialPose(project, snapshotPose, targetSample, progress) {
  const decay = 1 - smoothstep(clamp(progress, 0, 1));
  if (decay <= EPS) return {pose: structuredClone(targetSample.pose), authored: targetSample.authored};
  const outPose = Object.create(null);

  const hidden = hiddenNodeIds(project);
  for (const bone of project?.bones || []) {
    if (!isSpatialNode(bone) || hidden.has(bone.id)) continue;
    const id = bone.id;
    const snap = snapshotPose?.[id] || NEUTRAL_POSE;
    const dst = targetSample?.pose?.[id] || {rotation: 0, x: 0, y: 0};
    const next = {
      rotation: (dst.rotation ?? 0) + shortArc(dst.rotation ?? 0, snap.rotation ?? 0) * decay,
      x: (dst.x ?? 0) + ((snap.x ?? 0) - (dst.x ?? 0)) * decay,
      y: (dst.y ?? 0) + ((snap.y ?? 0) - (dst.y ?? 0)) * decay
    };
    for (const ch of ['sx', 'sy', 'opacity']) {
      if (snap[ch] !== undefined || dst[ch] !== undefined) {
        const sVal = snap[ch] ?? 1, dVal = dst[ch] ?? 1;
        next[ch] = dVal + (sVal - dVal) * decay;
      }
    }
    outPose[id] = next;
  }
  return {pose: outPose, authored: targetSample.authored};
}

/**
 * Materialize concrete per-layer render descriptors for a transition frame.
 * Guarantees swapped attachments or incompatible meshes NEVER interpolate vertices
 * or textures across unrelated art:
 * - `'discrete'`: switches attachment cleanly at `swapThreshold` (default 0.5).
 * - `'crossfade'`: shared layers render once on the blended skeleton; swapped layers
 *   each evaluate with their own valid pose/mesh and dual-image crossfade `(1 - w)` / `w`.
 */
export function buildTransitionRenderPlan(projectFrom, sampleFrom, projectTo, sampleTo, rawWeight, options = {}) {
  const plan = transitionPasses(projectFrom, sampleFrom, projectTo, sampleTo, rawWeight, options);
  // Attachment choice never transfers event or emitter ownership back to the
  // outgoing clip. Sample every birth/path point on the final skeleton at
  // that instant, even just after a blend has completed.
  plan.effectAnimationId = sampleTo.animationId;
  plan.effectTime = sampleTo.time;
  plan.effectPoseAt = time => {
    if (Math.abs(time - sampleTo.time) < EPS) return plan.blendedPose;
    const progress = options.duration > 0 ? time / options.duration : rawWeight;
    const target = sampleSparsePose(projectTo, sampleTo.animationId, time, {clipRuntime:options.clipRuntime,appearance:sampleTo.appearance});
    if (progress >= 1 || options.mode === 'direct') return target.pose;
    if (options.attachmentMode === 'discrete' && plan.compatibility.incompatibleMeshes.length) {
      return transitionPasses(projectFrom,sampleFrom,projectTo,target,progress,options).blendedPose;
    }
    return options.mode === 'inertial' && options.inertialSnapshot
      ? evaluateInertialPose(projectTo,options.inertialSnapshot,target,progress).pose
      : blendSparsePoses(projectTo,sampleFrom,target,progress,options).pose;
  };
  return plan;
}

function transitionPasses(projectFrom, sampleFrom, projectTo, sampleTo, rawWeight, {
  mode = 'crossfade',
  attachmentMode = 'discrete',
  swapThreshold = 0.5,
  mask = null,
  unauthoredPolicy = 'preserve',
  inertialSnapshot = null
} = {}) {
  const progress = clamp(Number.isFinite(rawWeight) ? rawWeight : 0, 0, 1);

  if (mode === 'direct' || progress >= 1 - EPS) {
    const projectApplied = applyLayerSwapsToProject(projectTo, sampleTo.appearance, sampleTo.layerSwaps);
    return {
      passes: [{project: projectApplied, pose: sampleTo.pose, opacity: 1, animationId: sampleTo.animationId, time: sampleTo.time}],
      blendedPose: sampleTo.pose,
      compatibility: checkTransitionCompatibility(projectFrom, sampleFrom.animationId, projectTo, sampleTo.animationId, {
        fromAppearance: sampleFrom.appearance, toAppearance: sampleTo.appearance,
        fromLayerSwaps: sampleFrom.layerSwaps, toLayerSwaps: sampleTo.layerSwaps, mask
      })
    };
  }

  const compat = checkTransitionCompatibility(projectFrom, sampleFrom.animationId, projectTo, sampleTo.animationId, {
    fromAppearance: sampleFrom.appearance, toAppearance: sampleTo.appearance,
    fromLayerSwaps: sampleFrom.layerSwaps, toLayerSwaps: sampleTo.layerSwaps, mask
  });

  const blended = mode === 'inertial' && inertialSnapshot
    ? evaluateInertialPose(projectTo, inertialSnapshot, sampleTo, progress)
    : blendSparsePoses(projectTo, sampleFrom, sampleTo, progress, {mask, unauthoredPolicy});

  const w = smoothstep(progress);
  const swappedIds = new Set(compat.swappedAttachments.map(s => s.layerId));
  const visuals=progress>=clamp(swapThreshold,0,1)?sampleTo.pose:sampleFrom.pose;
  for(const symbol of visualFrames){if(visuals[symbol])blended.pose[symbol]=visuals[symbol];else delete blended.pose[symbol];}
  const fromImages=sampleFrom.pose[imageFrame],toImages=sampleTo.pose[imageFrame];
  if(fromImages||toImages){
    for(const id of fromImages?.keys()||[])swappedIds.add(id);
    for(const id of toImages?.keys()||[])swappedIds.add(id);
    const chosen=progress>=clamp(swapThreshold,0,1)?toImages:fromImages;
    if(chosen)blended.pose[imageFrame]=chosen;else delete blended.pose[imageFrame];
  }

  // Fast path: no attachment or mesh topology differences -> single clean render pass!
  if (swappedIds.size === 0) {
    const projectApplied = applyLayerSwapsToProject(projectTo, sampleTo.appearance, sampleTo.layerSwaps);
    return {
      passes: [{project: projectApplied, pose: blended.pose, opacity: 1, animationId: sampleTo.animationId, time: sampleTo.time}],
      blendedPose: blended.pose,
      compatibility: compat
    };
  }

  // Discrete swap mode: pick From attachments before threshold, To attachments after threshold,
  // using each incompatible mesh's own valid pose if its topology differs!
  const incompatibleIds = new Set(compat.incompatibleMeshes.map(m => m.layerId));
  if (attachmentMode === 'discrete') {
    const useTo = progress >= clamp(swapThreshold, 0, 1);
    const chosenProj = useTo
      ? applyLayerSwapsToProject(projectTo, sampleTo.appearance, sampleTo.layerSwaps)
      : applyLayerSwapsToProject(projectFrom, sampleFrom.appearance, sampleFrom.layerSwaps);

    // If an active layer has incompatible mesh topology, ensure its Exclusive influence bones use its own valid pose
    const safePose = {...blended.pose};
    if (incompatibleIds.size > 0) {
      const ownSample = useTo ? sampleTo : sampleFrom;
      for (const layer of chosenProj.layers || []) {
        if (!incompatibleIds.has(layer.id) || layer.visible === false) continue;
        safePose[layer.bone] = ownSample.pose[layer.bone] || safePose[layer.bone];
        for (const v of layer.skin?.weights || []) {
          for (const inf of v || []) {
            if (inf.weight > 1e-4 && ownSample.pose[inf.bone]) {
              safePose[inf.bone] = ownSample.pose[inf.bone];
            }
          }
        }
      }
    }

    return {
      passes: [{
        project: chosenProj,
        pose: safePose,
        opacity: 1,
        animationId: useTo ? sampleTo.animationId : sampleFrom.animationId,
        time: useTo ? sampleTo.time : sampleFrom.time
      }],
      blendedPose: safePose,
      compatibility: compat
    };
  }

  // Controlled two-image crossfade mode ('crossfade'):
  // 1. Shared compatible layers render ONCE on `blended.pose` (no double-alpha ghosting on body!).
  // 2. Outgoing swapped layers render with `opacity * (1 - w)` on their own valid From project/pose!
  // 3. Incoming swapped layers render with `opacity * w` on their own valid To project/pose!
  const projFromApplied = applyLayerSwapsToProject(projectFrom, sampleFrom.appearance, sampleFrom.layerSwaps);
  const projToApplied = applyLayerSwapsToProject(projectTo, sampleTo.appearance, sampleTo.layerSwaps);

  const sharedProj = {
    ...projToApplied,
    layers: (projToApplied.layers || []).map(l => swappedIds.has(l.id) ? {...l, visible: false, opacity: 0} : l)
  };
  const outgoingSwappedProj = {
    ...projFromApplied,
    layers: (projFromApplied.layers || []).map(l => !swappedIds.has(l.id) ? {...l, visible: false, opacity: 0} : {...l, opacity: (l.opacity ?? 1) * (1 - w)})
  };
  const incomingSwappedProj = {
    ...projToApplied,
    layers: (projToApplied.layers || []).map(l => !swappedIds.has(l.id) ? {...l, visible: false, opacity: 0} : {...l, opacity: (l.opacity ?? 1) * w})
  };

  // Pose for outgoing/incoming incompatible meshes uses their own valid weights/bones, while compatible bones follow blended skeleton
  const poseFromSwapped = {...blended.pose};
  const poseToSwapped = {...blended.pose};
  if(fromImages||toImages){
    poseFromSwapped[imageFrame]=fromImages;
    poseToSwapped[imageFrame]=toImages;
  }
  for (const layer of outgoingSwappedProj.layers || []) {
    if (!swappedIds.has(layer.id)) continue;
    if (incompatibleIds.has(layer.id) || !(projectTo.bones || []).some(b => b.id === layer.bone)) {
      if (sampleFrom.pose[layer.bone]) poseFromSwapped[layer.bone] = sampleFrom.pose[layer.bone];
      for (const v of layer.skin?.weights || []) for (const inf of v || []) {
        if (inf.weight > 1e-4 && sampleFrom.pose[inf.bone]) poseFromSwapped[inf.bone] = sampleFrom.pose[inf.bone];
      }
    }
  }
  for (const layer of incomingSwappedProj.layers || []) {
    if (!swappedIds.has(layer.id)) continue;
    if (incompatibleIds.has(layer.id) || !(projectFrom.bones || []).some(b => b.id === layer.bone)) {
      if (sampleTo.pose[layer.bone]) poseToSwapped[layer.bone] = sampleTo.pose[layer.bone];
      for (const v of layer.skin?.weights || []) for (const inf of v || []) {
        if (inf.weight > 1e-4 && sampleTo.pose[inf.bone]) poseToSwapped[inf.bone] = sampleTo.pose[inf.bone];
      }
    }
  }

  return {
    passes: [
      {project: sharedProj, pose: blended.pose, opacity: 1, animationId: sampleTo.animationId, time: sampleTo.time, effects: true},
      {project: outgoingSwappedProj, pose: poseFromSwapped, opacity: 1, effects: false},
      {project: incomingSwappedProj, pose: poseToSwapped, opacity: 1, effects: false}
    ],
    blendedPose: blended.pose,
    compatibility: compat
  };
}

export function applyLayerSwapsToProject(project, appearance = null, layerSwaps = null) {
  if (!project) return project;
  const effApp = appearance && project.appearances?.[appearance] ? appearance : (project.appearance || 'normal');
  if (!layerSwaps && effApp === project.appearance) return project;
  return {
    ...project,
    appearance: effApp,
    layers: (project.layers || []).map(l => {
      const swap = layerSwaps?.[l.id];
      if (!swap) return l;
      const next = {...l};
      if (swap.visible !== undefined) next.visible = Boolean(swap.visible);
      if (typeof swap.texture === 'string' && project.textures?.[swap.texture]) {
        next.texture = swap.texture;
        next.appearanceLinked = false;
      }
      return next;
    })
  };
}

/** Render a multi-pass transition plan onto a Canvas2D context without mesh or double-alpha artifacts. */
export function renderTransitionPlan(ctx, plan, image, renderOpts = {}) {
  let lastResult = null;
  for (let i = 0; i < plan.passes.length; i++) {
    const pass = plan.passes[i];
    const res = renderCharacter(ctx, pass.project, pass.pose, image, {
      ...renderOpts,
      appearance: pass.project.appearance,
      opacity: (renderOpts.opacity ?? 1) * (pass.opacity ?? 1),
      animationId: pass.effects === false ? undefined : plan.effectAnimationId ?? pass.animationId,
      time: plan.effectTime ?? pass.time,
      effectPoseAt: plan.effectPoseAt ?? renderOpts.effectPoseAt,
      effects: pass.effects === false ? false : renderOpts.effects,
      drawBones: i === plan.passes.length - 1 ? renderOpts.drawBones : false
    });
    if (!lastResult) lastResult = res;
  }
  return lastResult;
}

/** Validate optional per-animation v0.23 metadata (`appearance`, `layerSwaps`, `mask`). */
export function validateAnimationTransitionMetadata(project) {
  const errors = [];
  if (!project || !Array.isArray(project.animations)) return errors;
  const layerIds = new Set((project.layers || []).map(l => l.id));
  const boneIds = new Set((project.bones || []).map(b => b.id));

  for (const anim of project.animations) {
    if (!anim) continue;
    if (anim.appearance !== undefined) {
      if (typeof anim.appearance !== 'string' || !project.appearances?.[anim.appearance]) {
        errors.push(`动作「${anim.name || anim.id}」引用了不存在的外观：${String(anim.appearance)}。`);
      }
    }
    if (anim.layerSwaps !== undefined) {
      if (!isObj(anim.layerSwaps)) {
        errors.push(`动作「${anim.name || anim.id}」的 layerSwaps 结构无效。`);
      } else {
        for (const [lid, swap] of Object.entries(anim.layerSwaps)) {
          if (!layerIds.has(lid)) errors.push(`动作「${anim.name || anim.id}」的部件切换引用了不存在的图层：${lid}。`);
          if (!isObj(swap) || Object.keys(swap).some(k => !['visible', 'texture'].includes(k))) {
            errors.push(`动作「${anim.name || anim.id}」的部件切换字段无效：${lid}。`);
          } else {
            if (swap.visible !== undefined && typeof swap.visible !== 'boolean') {
              errors.push(`动作「${anim.name || anim.id}」的图层显隐必须是布尔值：${lid}。`);
            }
            if (swap.texture !== undefined && (typeof swap.texture !== 'string' || !project.textures?.[swap.texture])) {
              errors.push(`动作「${anim.name || anim.id}」切换了不存在的贴图：${String(swap.texture)}。`);
            }
          }
        }
      }
    }
    if (anim.mask !== undefined) {
      if (!isObj(anim.mask)) {
        errors.push(`动作「${anim.name || anim.id}」的遮罩结构无效。`);
      } else if (anim.mask.rootBoneId !== undefined && !boneIds.has(anim.mask.rootBoneId)) {
        errors.push(`动作「${anim.name || anim.id}」的遮罩根节点不存在：${String(anim.mask.rootBoneId)}。`);
      }
    }
  }
  return errors;
}

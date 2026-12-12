// Reusable sub-scene Clip tracks (v0.22).
// Parent animations store lightweight linked references to child animations
// (`animation.clipTracks[instanceNodeId] = [...]`) instead of copying baked
// child keyframes into parent tracks. Edits to a child scene's clip propagate
// immediately while each runtime instance keeps isolated playback clock state.

import {isSpatialNode} from './scene-guards.js';

const EPS = 1e-9;
const MAX_SEGMENTS_PER_TRACK = 128;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const isObj = v => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const clone = v => structuredClone(v);

export const CLIP_STOP_MODES = Object.freeze(['hide', 'hold']);
export const CLIP_PLAYBACK_MODES = Object.freeze(['sync', 'independent']);

/** Resolve a child scene animation by stable clip ID, with name fallback after external reimports. */
export function resolveSourceClip(sourceScene, segment) {
  const clips = sourceScene?.animations;
  if (!Array.isArray(clips) || !clips.length || !segment) return null;
  if (typeof segment.sourceClip === 'string' && segment.sourceClip) {
    const byId = clips.find(c => c.id === segment.sourceClip);
    if (byId) return byId;
  }
  if (typeof segment.sourceClipName === 'string' && segment.sourceClipName) {
    const byName = clips.find(c => c.name === segment.sourceClipName);
    if (byName) return byName;
  }
  return null;
}

function freshSegmentId(existing = []) {
  const used = new Set(existing.map(s => s?.id).filter(Boolean));
  let idx = existing.length + 1;
  while (used.has('clip_' + idx)) idx++;
  return 'clip_' + idx;
}

/** Normalize and validate one Clip segment record against optional source & parent bounds. */
export function normalizeClipSegment(raw, {sourceScene = null, parentDuration = Infinity, existing = []} = {}) {
  if (!isObj(raw)) throw Error('Clip 轨道片段数据无效。');
  const childClip = sourceScene
    ? (resolveSourceClip(sourceScene, raw) || (!raw.sourceClip ? sourceScene.animations?.[0] : null))
    : null;
  if (sourceScene && !childClip) {
    throw Error(`源场景中找不到动作「${String(raw.sourceClipName || raw.sourceClip || '')}」。`);
  }
  const sourceClip = childClip ? childClip.id : String(raw.sourceClip || '').trim();
  if (!sourceClip) throw Error('请选择要引用的子场景动作。');

  const start = raw.start === undefined ? 0 : Number(raw.start);
  if (!Number.isFinite(start) || start < 0 || start >= parentDuration - EPS) {
    throw Error('Clip 起始时间必须大于等于 0 且在父动作结束之前。');
  }

  const speed = raw.speed === undefined ? 1 : Number(raw.speed);
  if (!Number.isFinite(speed) || speed < 0.05 || speed > 20) {
    throw Error('Clip 播放倍速需在 0.05× 到 20× 之间。');
  }

  const offset = raw.offset === undefined ? 0 : Number(raw.offset);
  const childDuration = childClip ? Math.max(EPS, Number(childClip.duration) || 1) : Infinity;
  if (!Number.isFinite(offset) || offset < 0 || (Number.isFinite(childDuration) && offset >= childDuration - EPS && childDuration > EPS)) {
    throw Error('Clip 内部起始偏移必须在子动作时长范围内。');
  }

  const defaultSpan = Number.isFinite(childDuration)
    ? Math.max(0.02, (childDuration - offset) / speed)
    : 1;
  const duration = raw.duration === undefined ? Math.min(defaultSpan, Math.max(0.02, parentDuration - start)) : Number(raw.duration);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 300) {
    throw Error('Clip 持续时长必须是大于 0 的有效秒数。');
  }

  const loop = raw.loop === undefined ? Boolean(childClip?.loop) : Boolean(raw.loop);
  const repetitions = raw.repetitions === undefined || raw.repetitions === null || raw.repetitions === ''
    ? 0 : Number(raw.repetitions);
  if (!Number.isInteger(repetitions) || repetitions < 0 || repetitions > 500) {
    throw Error('Clip 循环次数须为 0（不限）到 500 之间的整数。');
  }

  const fadeIn = raw.fadeIn === undefined ? 0 : Number(raw.fadeIn);
  const fadeOut = raw.fadeOut === undefined ? 0 : Number(raw.fadeOut);
  if (!Number.isFinite(fadeIn) || fadeIn < 0 || !Number.isFinite(fadeOut) || fadeOut < 0 || fadeIn + fadeOut > duration + 1e-6) {
    throw Error('Clip 淡入与淡出时长不能为负数，且总和不能超过片段持续时长。');
  }

  const stopMode = raw.stopMode === undefined ? 'hide' : String(raw.stopMode);
  if (!CLIP_STOP_MODES.includes(stopMode)) throw Error('Clip 结束模式无效。');

  const mode = raw.mode === undefined ? 'sync' : String(raw.mode);
  if (!CLIP_PLAYBACK_MODES.includes(mode)) throw Error('Clip 播放时钟模式无效。');

  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : freshSegmentId(existing);
  const result = {
    id,
    sourceClip,
    start: +start.toFixed(6),
    offset: +offset.toFixed(6),
    duration: +duration.toFixed(6),
    speed: +speed.toFixed(6),
    loop,
    repetitions,
    fadeIn: +fadeIn.toFixed(6),
    fadeOut: +fadeOut.toFixed(6),
    stopMode,
    mode
  };
  const clipName = childClip?.name || (typeof raw.sourceClipName === 'string' ? raw.sourceClipName.trim() : '');
  if (clipName) result.sourceClipName = clipName;
  return result;
}

/** Validate all `animation.clipTracks` across a project without mutating it. */
export function validateClipTracks(project) {
  const errors = [];
  if (!project || !Array.isArray(project.animations)) return errors;
  const instances = new Map(
    (project.bones || [])
      .filter(n => n?.sceneInstance && !n.instanceOwner)
      .map(n => [n.id, n])
  );
  const allowedKeys = new Set([
    'id', 'sourceClip', 'sourceClipName', 'start', 'offset', 'duration',
    'speed', 'loop', 'repetitions', 'fadeIn', 'fadeOut', 'stopMode', 'mode'
  ]);

  for (const anim of project.animations) {
    if (!anim || anim.clipTracks === undefined) continue;
    if (!isObj(anim.clipTracks)) {
      errors.push(`动作「${anim.name || anim.id}」的 clipTracks 结构无效。`);
      continue;
    }
    const parentDuration = Number(anim.duration) || 0;
    for (const [instanceId, segments] of Object.entries(anim.clipTracks)) {
      const root = instances.get(instanceId);
      if (!root) {
        errors.push(`Clip 轨道引用了不存在或非子场景实例的节点：${anim.id}/${instanceId}。`);
        continue;
      }
      if (!Array.isArray(segments) || segments.length > MAX_SEGMENTS_PER_TRACK) {
        errors.push(`实例「${root.name || instanceId}」的 Clip 轨道片段列表无效或超出上限。`);
        continue;
      }
      const sourceScene = project.sceneLibrary?.[root.sceneInstance.resourceId]?.scene || null;
      const seenIds = new Set();
      for (const seg of segments) {
        if (!isObj(seg) || Object.keys(seg).some(k => !allowedKeys.has(k))) {
          errors.push(`实例「${root.name || instanceId}」包含未知的 Clip 片段字段。`);
          continue;
        }
        if (typeof seg.id !== 'string' || !seg.id || seenIds.has(seg.id)) {
          errors.push(`实例「${root.name || instanceId}」的 Clip 片段缺少唯一 ID。`);
          continue;
        }
        seenIds.add(seg.id);
        try {
          normalizeClipSegment(seg, {sourceScene, parentDuration});
        } catch (err) {
          errors.push(`${anim.name || anim.id} / ${root.name || instanceId}：${err.message}`);
        }
      }
    }
  }
  return errors;
}

export function getClipTrackSegments(animation, instanceId) {
  const list = animation?.clipTracks?.[instanceId];
  return Array.isArray(list) ? list : [];
}

/** Reconcile sourceClip / sourceClipName after a child scene is edited, renamed, or relinked. */
export function reconcileClipTracksWithLibrary(project) {
  if (!project?.animations || !project?.sceneLibrary) return project;
  for (const root of project.bones || []) {
    if (!root?.sceneInstance || root.instanceOwner) continue;
    const sourceScene = project.sceneLibrary?.[root.sceneInstance.resourceId]?.scene;
    if (!sourceScene?.animations?.length) continue;
    for (const anim of project.animations) {
      const list = anim?.clipTracks?.[root.id];
      if (!Array.isArray(list)) continue;
      for (const seg of list) {
        const resolved = resolveSourceClip(sourceScene, seg);
        if (resolved) {
          seg.sourceClip = resolved.id;
          seg.sourceClipName = resolved.name || resolved.id;
          if (seg.offset >= resolved.duration && resolved.duration > EPS) {
            seg.offset = 0;
          }
        }
      }
    }
  }
  return project;
}

/**
 * Evaluate one Clip segment at `elapsed` seconds since segment start.
 * Pure & stateless: never mutates segment or childClip.
 */
export function evaluateClipSegmentElapsed(segment, childClip, elapsed) {
  if (!segment || !childClip || elapsed < -EPS) {
    return {active: false, visible: false, childTime: 0, alpha: 0, cycle: 0, finished: false};
  }
  const e = Math.max(0, elapsed);
  const D = Math.max(EPS, Number(childClip.duration) || 1);
  const speed = Number.isFinite(segment.speed) ? segment.speed : 1;
  const offset = clamp(Number(segment.offset) || 0, 0, Math.max(0, D - EPS));
  const withinWindow = e < segment.duration - EPS;

  if (!withinWindow) {
    if (segment.stopMode === 'hold') {
      const endRaw = offset + segment.duration * speed;
      const heldTime = segment.loop ? (endRaw % D) : Math.min(D, endRaw);
      return {active: false, visible: true, childTime: heldTime, alpha: 1, cycle: 0, finished: true};
    }
    return {active: false, visible: false, childTime: 0, alpha: 0, cycle: 0, finished: true};
  }

  const progressed = e * speed;
  const raw = offset + progressed;
  let childTime = 0;
  let cycle = 0;
  let finished = false;

  if (!segment.loop) {
    if (raw >= D - EPS) {
      if (segment.stopMode === 'hold') {
        childTime = D;
        finished = true;
      } else {
        return {active: false, visible: false, childTime: D, alpha: 0, cycle: 0, finished: true};
      }
    } else {
      childTime = raw;
    }
  } else {
    const completedCycles = Math.floor(progressed / D);
    const maxReps = Number.isInteger(segment.repetitions) && segment.repetitions > 0 ? segment.repetitions : Infinity;
    if (completedCycles >= maxReps) {
      if (segment.stopMode === 'hold') {
        const endRaw = offset + maxReps * D;
        childTime = endRaw % D || D;
        cycle = maxReps - 1;
        finished = true;
      } else {
        return {active: false, visible: false, childTime: D, alpha: 0, cycle: maxReps, finished: true};
      }
    } else {
      cycle = Math.floor(raw / D);
      childTime = raw % D;
    }
  }

  let alpha = 1;
  if (segment.fadeIn > EPS && e < segment.fadeIn) {
    alpha *= clamp(e / segment.fadeIn, 0, 1);
  }
  const remaining = segment.duration - e;
  if (segment.fadeOut > EPS && remaining < segment.fadeOut) {
    alpha *= clamp(remaining / segment.fadeOut, 0, 1);
  }

  return {
    active: !finished,
    visible: alpha > EPS,
    childTime,
    alpha,
    cycle,
    finished
  };
}

/**
 * Per-instance runtime playback clock state.
 * Shared source assets are never mutated; each instance ID gets its own clock
 * so two instances of the same effect can trigger at different times or run
 * independently of the parent timeline.
 */
export function createClipPlaybackRuntime() {
  const states = new Map(); // instanceId -> { segmentId, localElapsed, active, seedSalt }
  let saltCounter = 1;

  function reset() {
    states.clear();
  }

  function seek() {
    // Manual timeline scrubbing clears live independent clocks so scrubbing
    // always reproduces deterministic frames at any requested time.
    states.clear();
  }

  function getInstanceState(instanceId) {
    return states.get(instanceId) || null;
  }

  function step(project, animation, prevTime, nextTime, realDt) {
    if (!project || !animation?.clipTracks || !(realDt >= 0)) return;
    const wrapped = nextTime < prevTime - EPS;

    for (const [instanceId, segments] of Object.entries(animation.clipTracks)) {
      if (!Array.isArray(segments) || !segments.length) continue;
      const indSegments = segments.filter(s => s.mode === 'independent').sort((a, b) => a.start - b.start);
      if (!indSegments.length) {
        states.delete(instanceId);
        continue;
      }

      // Did playhead cross any independent segment trigger in (prevTime, nextTime]?
      let triggered = null;
      for (const seg of indSegments) {
        const crossedNormal = !wrapped && prevTime < seg.start - EPS && nextTime >= seg.start - EPS;
        const crossedAtZero = prevTime <= EPS && seg.start <= EPS && !states.has(instanceId);
        const crossedWrap = wrapped && (prevTime < seg.start - EPS || nextTime >= seg.start - EPS);
        if (crossedNormal || crossedAtZero || crossedWrap) {
          triggered = seg;
        }
      }

      const current = states.get(instanceId);
      if (triggered && (!current || current.segmentId !== triggered.id || wrapped)) {
        const overshoot = wrapped
          ? (nextTime >= triggered.start ? nextTime - triggered.start : 0)
          : Math.max(0, nextTime - triggered.start);
        states.set(instanceId, {
          segmentId: triggered.id,
          localElapsed: overshoot,
          active: true,
          seedSalt: saltCounter++
        });
      } else if (current?.active) {
        current.localElapsed += realDt;
      }
    }
  }

  return {
    reset,
    seek,
    step,
    getInstanceState
  };
}

/** Resolve which segment and elapsed time applies to `instanceId` at `parentTime`. */
export function resolveInstanceClipState(segments, sourceScene, parentTime, {instanceId = '', runtime = null} = {}) {
  if (!Array.isArray(segments) || !segments.length || !sourceScene) return null;
  const sorted = [...segments].sort((a, b) => a.start - b.start);

  // Check active independent runtime clock first if live playback is ticking
  const rtState = runtime?.getInstanceState?.(instanceId);
  if (rtState) {
    const seg = sorted.find(s => s.id === rtState.segmentId && s.mode === 'independent');
    if (seg) {
      const childClip = resolveSourceClip(sourceScene, seg);
      if (childClip) {
        const evalState = evaluateClipSegmentElapsed(seg, childClip, rtState.localElapsed);
        if (evalState.visible) {
          return {segment: seg, childClip, elapsed: rtState.localElapsed, independentLive: true, ...evalState};
        }
      }
    }
  }

  // Deterministic evaluation at parentTime (used by 'sync' mode and timeline scrubbing)
  let activeMatch = null;
  let holdMatch = null;
  for (const seg of sorted) {
    if (parentTime >= seg.start - EPS && parentTime < seg.start + seg.duration - EPS) {
      activeMatch = seg;
    } else if (parentTime >= seg.start + seg.duration - EPS && seg.stopMode === 'hold') {
      holdMatch = seg;
    }
  }

  const chosen = activeMatch || holdMatch;
  if (!chosen) return {visible: false, active: false, childTime: 0, alpha: 0};
  const childClip = resolveSourceClip(sourceScene, chosen);
  if (!childClip) return {visible: false, active: false, childTime: 0, alpha: 0};

  const elapsed = Math.max(0, parentTime - chosen.start);
  const evalState = evaluateClipSegmentElapsed(chosen, childClip, elapsed);
  return {segment: chosen, childClip, elapsed, independentLive: false, ...evalState};
}

// Cache expanded structural sub-scenes by object identity so nested Clip tracks
// sample without re-cloning on every animation frame.
const compiledSourceCache = new WeakMap();
function getCompiledSourceForSampling(sourceScene, sharedLibrary, buildSubScene) {
  let byLib = compiledSourceCache.get(sourceScene);
  const libKey = sharedLibrary || sourceScene;
  if (!byLib) {
    byLib = new WeakMap();
    compiledSourceCache.set(sourceScene, byLib);
  }
  if (byLib.has(libKey)) return byLib.get(libKey);
  const built = buildSubScene ? buildSubScene(sourceScene, sharedLibrary) : sourceScene;
  byLib.set(libKey, built);
  return built;
}

let subSceneCompiler = null;
export function registerSubSceneCompiler(fn) {
  subSceneCompiler = fn;
}

function resolveInstanceMapping(project, root, compiledSource) {
  const cache = root.sceneInstance?.cache;
  if (cache?.placementId && isObj(cache?.nodeMap)) {
    return {placementId: cache.placementId, nodeMap: cache.nodeMap};
  }
  // Fallback reconstruction if a project was constructed in-memory without cache metadata
  const owned = (project.bones || []).filter(n => n.instanceOwner === root.id);
  const placement = owned.find(n => n.parent === root.id);
  if (!placement) return null;
  const nodeMap = Object.create(null);
  const srcRoot = (compiledSource.bones || []).find(n => !n.parent);
  if (srcRoot?.kind === 'node') {
    nodeMap[srcRoot.id] = placement.id;
  }
  const remainingOwned = owned.filter(n => n.id !== placement.id);
  const srcCandidates = (compiledSource.bones || []).filter(n => !(srcRoot?.kind === 'node' && n.id === srcRoot.id));
  srcCandidates.forEach((srcNode, idx) => {
    const match = remainingOwned[idx] || remainingOwned.find(o => o.name === srcNode.name && o.kind === srcNode.kind);
    if (match) nodeMap[srcNode.id] = match.id;
  });
  return {placementId: placement.id, nodeMap};
}

/**
 * Overlay poses for all child instances driven by `animation.clipTracks` at `parentTime`.
 * Zero baked keyframes are required in `animation.tracks`.
 */
export function applyClipTracksToPose(project, animation, parentTime, basePose, {samplePoseFn, runtime = null} = {}) {
  if (!animation?.clipTracks || !project?.bones || !samplePoseFn) return basePose;
  for (const [instanceId, segments] of Object.entries(animation.clipTracks)) {
    const root = project.bones.find(n => n.id === instanceId && n.sceneInstance && !n.instanceOwner);
    if (!root) continue;
    const rawSource = project.sceneLibrary?.[root.sceneInstance.resourceId]?.scene;
    if (!rawSource) continue;
    const compiledSource = getCompiledSourceForSampling(rawSource, project.sceneLibrary, subSceneCompiler);
    const mapping = resolveInstanceMapping(project, root, compiledSource);
    if (!mapping) continue;
    const placement = project.bones.find(n => n.id === mapping.placementId);
    if (!placement) continue;

    const scale = root.sceneInstance.scale ?? 1;
    const placeBase = {
      x: root.x - placement.x,
      y: root.y - placement.y,
      rotation: 0,
      sx: scale,
      sy: scale
    };

    const resolved = resolveInstanceClipState(segments, compiledSource, parentTime, {instanceId, runtime});
    if (!resolved || !resolved.visible) {
      basePose[placement.id] = {...placeBase, opacity: 0};
      continue;
    }

    basePose[placement.id] = {...placeBase, opacity: resolved.alpha};
    const childPose = samplePoseFn(compiledSource, resolved.childClip.id, resolved.childTime, {runtime: null});
    const srcRoot = (compiledSource.bones || []).find(n => !n.parent);
    for (const [srcId, poseVal] of Object.entries(childPose)) {
      if (srcRoot?.kind === 'node' && srcId === srcRoot.id) continue;
      const derivedId = mapping.nodeMap[srcId];
      if (derivedId && derivedId !== placement.id) {
        basePose[derivedId] = poseVal;
      }
    }
  }
  return basePose;
}

/**
 * Evaluate stateless particles & ribbon trails inside child instances driven by `animation.clipTracks`.
 * Uses the real combined parent + child world transform history without baking windows into parent.
 */
export function evaluateClipTrackEffects(project, animation, parentTime, {
  samplePoseFn, computeBoneMatricesFn, evaluateEffectsFn, runtime = null
} = {}) {
  const combined = {particles: [], ribbons: [], bounds: null, truncated: false};
  if (!animation?.clipTracks || !project?.bones || !samplePoseFn || !computeBoneMatricesFn || !evaluateEffectsFn) {
    return combined;
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const includeBounds = b => {
    if (!b) return;
    minX = Math.min(minX, b.minX ?? b.x);
    minY = Math.min(minY, b.minY ?? b.y);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  };

  function collectForInstance(targetProject, targetAnim, instanceId, segments, atParentTime, evaluateParentAt) {
    const root = targetProject.bones.find(n => n.id === instanceId && n.sceneInstance && !n.instanceOwner);
    if (!root) return;
    const rawSource = targetProject.sceneLibrary?.[root.sceneInstance.resourceId]?.scene;
    if (!rawSource) return;
    const compiledSource = getCompiledSourceForSampling(rawSource, targetProject.sceneLibrary, subSceneCompiler);
    const mapping = resolveInstanceMapping(targetProject, root, compiledSource);
    if (!mapping) return;

    const resolved = resolveInstanceClipState(segments, compiledSource, atParentTime, {instanceId, runtime});
    if (!resolved || !resolved.visible) return;

    const {segment, childClip, childTime, elapsed} = resolved;
    const speed = segment.speed || 1;
    const offset = segment.offset || 0;
    const D = Math.max(EPS, Number(childClip.duration) || 1);

    // Build ephemeral mapped effects & propertyTracks for derived effect nodes in targetProject
    const mappedEffects = Object.create(null);
    const mappedProps = Object.create(null);
    let hasAnyFx = false;

    for (const [srcNodeId, windows] of Object.entries(childClip.effects || {})) {
      const derivedId = mapping.nodeMap[srcNodeId];
      if (!derivedId || !Array.isArray(windows) || !windows.length) continue;
      // If segment finished and is holding pose, stop spawning new particles after end
      mappedEffects[derivedId] = windows;
      hasAnyFx = true;
    }
    for (const [srcNodeId, propMap] of Object.entries(childClip.propertyTracks || {})) {
      const derivedId = mapping.nodeMap[srcNodeId];
      if (derivedId && isObj(propMap)) mappedProps[derivedId] = propMap;
    }

    if (hasAnyFx) {
      const virtualAnim = {
        id: childClip.id,
        duration: D,
        loop: Boolean(childClip.loop),
        effects: mappedEffects,
        ...(Object.keys(mappedProps).length ? {propertyTracks: mappedProps} : {})
      };

      // Map any historical child time `cTime` (e.g. particle birth or trail sample) back to parent time
      const currentCycleStartElapsed = segment.loop
        ? Math.max(0, elapsed - ((childTime - offset + D) % D) / speed)
        : 0;
      const parentTimeForChildTime = cTime => {
        if (resolved.independentLive) {
          const deltaChild = childTime - cTime;
          return clamp(atParentTime - deltaChild / speed, 0, targetAnim.duration);
        }
        const localEl = segment.loop
          ? currentCycleStartElapsed + Math.max(0, cTime - 0) / speed
          : Math.max(0, (cTime - offset) / speed);
        return clamp(segment.start + localEl, 0, targetAnim.duration);
      };

      const fxFrame = evaluateEffectsFn(targetProject, virtualAnim, childTime, cTime => {
        const pTime = Math.abs(cTime - childTime) < 1e-7 ? atParentTime : parentTimeForChildTime(cTime);
        return evaluateParentAt(pTime, cTime);
      });

      if (fxFrame.particles.length) combined.particles.push(...fxFrame.particles);
      if (fxFrame.ribbons.length) combined.ribbons.push(...fxFrame.ribbons);
      if (fxFrame.truncated) combined.truncated = true;
      includeBounds(fxFrame.bounds);
    }

    // Recursively evaluate nested Clip tracks inside compiledSource if childClip itself has clipTracks!
    if (childClip.clipTracks) {
      for (const [nestedInstId, nestedSegs] of Object.entries(childClip.clipTracks)) {
        // Nested child effects map through compiledSource's derived nodes -> targetProject's derived nodes
        const nestedRoot = compiledSource.bones.find(n => n.id === nestedInstId && n.sceneInstance);
        if (!nestedRoot) continue;
        const nestedSource = compiledSource.sceneLibrary?.[nestedRoot.sceneInstance.resourceId]?.scene;
        if (!nestedSource) continue;
        const nestedCompiled = getCompiledSourceForSampling(nestedSource, compiledSource.sceneLibrary, subSceneCompiler);
        const nestedMapping = resolveInstanceMapping(compiledSource, nestedRoot, nestedCompiled);
        if (!nestedMapping) continue;
        // Compose nodeMap: nestedSourceNode -> compiledSourceNode -> targetProjectNode
        const composedMap = Object.create(null);
        for (const [leafId, midId] of Object.entries(nestedMapping.nodeMap)) {
          if (mapping.nodeMap[midId]) composedMap[leafId] = mapping.nodeMap[midId];
        }
        const proxyRoot = {
          ...nestedRoot,
          id: mapping.nodeMap[nestedInstId] || nestedInstId,
          sceneInstance: {
            ...nestedRoot.sceneInstance,
            cache: {placementId: mapping.nodeMap[nestedMapping.placementId], nodeMap: composedMap}
          }
        };
        const proxyProject = {
          ...targetProject,
          bones: [...targetProject.bones, proxyRoot],
          sceneLibrary: {...targetProject.sceneLibrary, ...compiledSource.sceneLibrary}
        };
        collectForInstance(proxyProject, childClip, proxyRoot.id, nestedSegs, childTime, pTime => {
          const outerParentTime = clamp(segment.start + Math.max(0, (pTime - offset) / speed), 0, targetAnim.duration);
          return evaluateParentAt(outerParentTime);
        });
      }
    }
  }

  const matrixCache = new Map();
  const evaluateParentAt = pTime => {
    const key = +pTime.toFixed(6);
    if (matrixCache.has(key)) return matrixCache.get(key);
    const pose = samplePoseFn(project, animation, pTime, {clipRuntime: runtime});
    const opacity = Object.create(null);
    const matrices = computeBoneMatricesFn(project, pose, opacity);
    const entry = {matrices, opacity};
    matrixCache.set(key, entry);
    return entry;
  };

  for (const [instanceId, segments] of Object.entries(animation.clipTracks)) {
    collectForInstance(project, animation, instanceId, segments, parentTime, evaluateParentAt);
  }

  if (Number.isFinite(minX)) {
    combined.bounds = {minX, minY, maxX, maxY, x: minX, y: minY, width: maxX - minX, height: maxY - minY};
  }
  return combined;
}

/** Authoring helpers: add, update, remove, duplicate, relink, or upgrade Clip track segments. */
function requireEditableClipTrackTarget(project, animationId, instanceId) {
  const anim = (project.animations || []).find(a => a.id === animationId);
  if (!anim) throw Error('找不到目标动作：' + animationId);
  const root = (project.bones || []).find(n => n.id === instanceId && n.sceneInstance && !n.instanceOwner);
  if (!root) throw Error('请选择一个可编辑的子场景引用实例。');
  if (root.locked) throw Error('请先解锁该子场景实例。');
  const sourceScene = project.sceneLibrary?.[root.sceneInstance.resourceId]?.scene;
  if (!sourceScene) throw Error('找不到子场景实例引用的源场景。');
  return {anim, root, sourceScene};
}

export function addClipTrackSegment(project, animationId, instanceId, options = {}, {rebuildFn = null} = {}) {
  const next = clone(project);
  const {anim, root, sourceScene} = requireEditableClipTrackTarget(next, animationId, instanceId);
  const existing = [...getClipTrackSegments(anim, instanceId)];
  if (existing.length >= MAX_SEGMENTS_PER_TRACK) throw Error('单个子场景轨道最多添加 128 个动作片段。');
  const segment = normalizeClipSegment(options, {sourceScene, parentDuration: anim.duration, existing});
  existing.push(segment);
  existing.sort((a, b) => a.start - b.start);
  (anim.clipTracks ??= {})[instanceId] = existing;
  // Remove legacy baked binding on this clip so zero child keys are copied into parent tracks
  const hadLegacyBinding = Boolean(root.sceneInstance.bindings?.[animationId]);
  if (hadLegacyBinding) delete root.sceneInstance.bindings[animationId];
  if (rebuildFn) rebuildFn(next);
  for (const k of Object.keys(project)) delete project[k];
  Object.assign(project, next);
  return segment.id;
}

export function updateClipTrackSegment(project, animationId, instanceId, segmentId, patch = {}) {
  const next = clone(project);
  const {anim, sourceScene} = requireEditableClipTrackTarget(next, animationId, instanceId);
  const list = [...getClipTrackSegments(anim, instanceId)];
  const idx = list.findIndex(s => s.id === segmentId);
  if (idx < 0) throw Error('找不到要修改的 Clip 片段。');
  const merged = {...list[idx], ...patch, id: list[idx].id};
  // If sourceClip changed and duration wasn't explicitly patched, keep existing duration unless invalid
  if (patch.sourceClip && patch.sourceClip !== list[idx].sourceClip && patch.duration === undefined) {
    delete merged.sourceClipName;
    const newClip = resolveSourceClip(sourceScene, {sourceClip: patch.sourceClip});
    if (newClip && patch.autoFitDuration) {
      delete merged.duration;
    }
  }
  list[idx] = normalizeClipSegment(merged, {sourceScene, parentDuration: anim.duration, existing: list});
  list.sort((a, b) => a.start - b.start);
  anim.clipTracks[instanceId] = list;
  for (const k of Object.keys(project)) delete project[k];
  Object.assign(project, next);
  return list.find(s => s.id === segmentId);
}

export function removeClipTrackSegment(project, animationId, instanceId, segmentId, {rebuildFn = null} = {}) {
  const next = clone(project);
  const {anim} = requireEditableClipTrackTarget(next, animationId, instanceId);
  const list = getClipTrackSegments(anim, instanceId).filter(s => s.id !== segmentId);
  if (!anim.clipTracks) return false;
  if (list.length) {
    anim.clipTracks[instanceId] = list;
  } else {
    delete anim.clipTracks[instanceId];
    if (!Object.keys(anim.clipTracks).length) delete anim.clipTracks;
    if (rebuildFn) rebuildFn(next);
  }
  for (const k of Object.keys(project)) delete project[k];
  Object.assign(project, next);
  return true;
}

export function upgradeBindingToClipTrack(project, animationId, instanceId, {rebuildFn = null} = {}) {
  const root = (project.bones || []).find(n => n.id === instanceId && n.sceneInstance && !n.instanceOwner);
  const binding = root?.sceneInstance?.bindings?.[animationId];
  const anim = (project.animations || []).find(a => a.id === animationId);
  const sourceScene = project.sceneLibrary?.[root?.sceneInstance?.resourceId]?.scene;
  const childClip = sourceScene?.animations?.find(c => c.id === binding?.sourceClip) || sourceScene?.animations?.[0];
  if (!anim || !root || !childClip) throw Error('无法转换子场景动作轨道。');
  const start = binding?.at ?? 0;
  const repeat = Boolean(binding?.repeat);
  const duration = repeat ? Math.max(0.05, anim.duration - start) : Math.min(childClip.duration, Math.max(0.05, anim.duration - start));
  return addClipTrackSegment(project, animationId, instanceId, {
    sourceClip: childClip.id,
    start,
    offset: 0,
    duration,
    speed: 1,
    loop: repeat,
    repetitions: 0,
    mode: 'sync'
  }, {rebuildFn});
}

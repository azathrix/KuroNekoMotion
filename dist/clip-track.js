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

// A resource dropped into a scene initially has a fixed binding. Its ordinary
// keys and schedules already exist in the cache, but nested linked tracks and
// source events do not. Traverse those through a transient sync segment.
export function playbackTracks(project, animation, includeEvents = false) {
  const library = project?.sceneLibrary;
  let tracks = animation?.clipTracks;
  if (!library || !animation) return tracks;
  function needsPlayback(source, clipId, depth) {
    const clip = source?.animations?.find(a => a.id === clipId);
    if (!clip || depth > 8) return false;
    if (clip.clipTracks || (includeEvents && clip.events?.length)) return true;
    return source.bones.some(node => {
      const ref = node.sceneInstance, binding = ref?.bindings?.[clip.id];
      return binding && needsPlayback(library[ref.resourceId]?.scene, binding.sourceClip, depth + 1);
    });
  }
  for (const node of project.bones || []) {
    const ref = node.sceneInstance, binding = ref?.bindings?.[animation.id];
    if (!binding || node.instanceOwner || tracks?.[node.id]) continue;
    if (!needsPlayback(library[ref.resourceId]?.scene, binding.sourceClip, 1)) continue;
    if (tracks === animation.clipTracks) tracks = {...tracks};
    const start = binding.at || 0;
    tracks[node.id] = [{id:'binding', fixed:true, mode:'sync', sourceClip:binding.sourceClip,
      start, duration:animation.duration - start, speed:1, loop:binding.repeat, stopMode:'hide'}];
  }
  return tracks;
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
  const limit = segmentLimit(segment, childClip);
  const finished = e >= limit - EPS;
  const raw = offset + (finished ? limit : e) * speed;
  // At an exact boundary a held pose belongs to the cycle that ended.
  // A continuing loop instead owns the first frame of the next cycle.
  const cycle = segment.loop ? Math.max(0, Math.floor((raw + (finished ? -EPS : EPS)) / D)) : 0;
  const childTime = clamp(raw - cycle * D, 0, D);
  if (finished && segment.stopMode !== 'hold') {
    return {active:false, visible:false, childTime, alpha:0, cycle, finished:true};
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
function clockScope() {
  const states = new Map();
  return {
    states,
    child: id => states.get(id)?.scope || null,
    getInstanceState(id, time) {
      const state = states.get(id);
      if (!state?.independent) return null;
      if (time === undefined || time >= state.parentTime - EPS) return state;
      if (time < state.history[0].parentTime - EPS) return null;
      return {...state, localElapsed: clockAt(state, time, 'parentTime', 'localElapsed')};
    }
  };
}

// Keep just the changes in playback rate. Historical particle births and
// ribbon points need both directions of this mapping after a speed change.
function clockAt(state, time, from, to) {
  const points = state.history;
  for (let i = points.length - 1; i > 0; i--) {
    const a = points[i - 1], b = points[i];
    if (time >= a[from] - EPS && b[from] > a[from]) {
      return a[to] + (time - a[from]) * (b[to] - a[to]) / (b[from] - a[from]);
    }
  }
  return points[0][to] + time - points[0][from];
}

function recordClock(state, parentTime, localElapsed) {
  const points = state.history, a = points.at(-2), b = points.at(-1);
  if (a && Math.abs((b.parentTime - a.parentTime) * (localElapsed - b.localElapsed) -
      (b.localElapsed - a.localElapsed) * (parentTime - b.parentTime)) < 1e-12) points.pop();
  points.push({parentTime, localElapsed});
  state.parentTime = parentTime;
  state.localElapsed = localElapsed;
}

function segmentLimit(seg, clip) {
  const span = seg.loop ? (seg.repetitions || Infinity) * clip.duration : clip.duration - (seg.offset || 0);
  return Math.min(seg.duration, span / (seg.speed || 1));
}

export function createClipPlaybackRuntime({onEvent, ownerId = 'preview'} = {}) {
  const root = clockScope();
  let scene, clip, cursor, generation = 0, cycle = 0, serial = 0, seeking = false;
  function reset() {
    generation++;
    scene = clip = cursor = undefined;
    cycle = 0;
    seeking = false;
    root.states.clear();
  }
  function seek() { reset(); seeking = true; }
  function matches(project, animation, time) {
    return project === scene && animation === clip && Math.abs(cursor - time) <= EPS;
  }

  // Intervals are open on the left. Only a fresh play or loop owns the
  // starting marker. A seek seeds clocks silently at its destination.
  function step(project, animation, prevTime, nextTime, realDt, {distance, range} = {}) {
    if (!project || !animation || ![prevTime,nextTime,realDt].every(Number.isFinite) || realDt < 0) return [];
    if (scene && (scene !== project || clip !== animation)) reset();
    if (cursor !== undefined && !matches(project, animation, prevTime)) return [];
    const start = range?.start ?? 0, end = range?.end ?? animation.duration;
    const span = end - start;
    if (!(span > EPS)) return [];
    const delta = Number.isFinite(distance) ? distance : nextTime - prevTime + (nextTime < prevTime - EPS ? span : 0);
    if (delta === 0 && realDt === 0) return [];
    const fresh = cursor === undefined && (!seeking || range != null) && Math.abs(prevTime - start) <= EPS;
    scene = project; clip = animation; cursor = nextTime; seeking = false;
    const run = generation, pending = [];
    let budget = 16384;

    function visit(scope, source, anim, from, to, wallFrom, wallTo, enter, path, ending) {
      if (--budget < 0) return;
      const wallAt = t => to > from ? wallFrom + (wallTo - wallFrom) * clamp((t - from) / (to - from), 0, 1) : wallFrom;
      for (const [index,event] of (anim.events || []).entries()) {
        if (event.time > to + EPS || (enter ? event.time < from - EPS : event.time <= from + EPS)) continue;
        pending.push({at:wallAt(event.time), detail:{ownerId, run, cycle, path, animationId:anim.id, index, name:event.name, time:event.time}});
      }
      for (const [id, segments] of Object.entries(playbackTracks(source,anim,true) || {})) {
        const child = instanceSource(source, id);
        if (!child || !segments.length) continue;
        const sorted = [...segments].sort((a,b) => a.start - b.start);
        // A new block takes ownership even if the previous clock was slower
        // or its final pose was held. No events from an obscured block.
        for (let i = 0; i < sorted.length; i++) {
          const seg = sorted[i], next = sorted[i+1]?.start ?? Infinity;
          if (seg.start > to + EPS || next <= from + EPS || next <= seg.start + EPS) continue;
          const target = resolveSourceClip(child, seg);
          if (!target) continue;
          const a = Math.max(from, seg.start), b = Math.min(to, next);
          const wa = wallAt(a), wb = b===to ? wallTo : wallAt(b);
          let state = scope.states.get(id);
          const initial = state?.segmentId !== seg.id;
          if (initial) {
            const elapsed = Math.max(0, a - seg.start);
            state = {segmentId:seg.id, independent:seg.mode === 'independent', scope:clockScope(),
              parentTime:a, localElapsed:elapsed, history:[{parentTime:a, localElapsed:elapsed}], seedSalt:++serial};
            scope.states.set(id, state);
          }
          const before = state.localElapsed, limit = segmentLimit(seg,target);
          const after = before + Math.max(0, state.independent ? wb - wa : b - a);
          recordClock(state,b,after);
          state.active = after < limit - EPS;
          if (before >= limit - EPS) continue;
          const speed = seg.speed || 1, offset = seg.offset || 0, d = target.duration;
          const first = offset + before * speed, last = offset + Math.min(after,limit) * speed;
          const interrupted = ending || next <= to + EPS || !state.active;
          const wall = t => after > before ? wa + (wb - wa) * (t - first) / ((after - before) * speed) : wa;
          let localCycle = Math.floor((first + EPS) / d), pos = first;
          let entering = initial && (enter || seg.start > from + EPS) && before < EPS;
          while (budget > 0) {
            const boundary = (localCycle + 1) * d, stop = Math.min(last,boundary);
            const route = [...path, {instanceId:id, segmentId:seg.id, cycle:localCycle}];
            const final = stop >= last - EPS;
            visit(state.scope,child,target,Math.max(0,pos-localCycle*d),stop-localCycle*d,wall(pos),wall(stop),entering,route,!final || interrupted);
            if (!seg.loop || last < boundary - EPS || (final && interrupted)) break;
            localCycle++; pos = boundary; entering = true;
            state.scope.states.clear();
          }
        }
      }
    }

    const wraps = Math.max(0, Math.round((prevTime + delta - nextTime) / span));
    let from = prevTime, elapsed = 0;
    for (let i = 0; i <= wraps && budget > 0; i++) {
      if (i) { root.states.clear(); cycle++; from = start; }
      const to = i === wraps ? nextTime : end;
      const wall = i === wraps ? realDt : elapsed + realDt * (to - from) / delta;
      visit(root,project,animation,from,to,elapsed,wall,fresh || i > 0,[],i < wraps || to >= end - EPS);
      elapsed = wall;
    }
    const delivered = [];
    for (const {detail} of pending.sort((a,b) => a.at - b.at)) {
      if (generation !== run) break; // interrupted or replayed by a listener
      delivered.push(detail);
      onEvent?.(detail);
    }
    return delivered;
  }
  return {reset,seek,step,matches,child:root.child,getInstanceState:root.getInstanceState};
}

/** Resolve which segment and elapsed time applies to `instanceId` at `parentTime`. */
export function resolveInstanceClipState(segments, sourceScene, parentTime, {instanceId = '', runtime = null} = {}) {
  if (!Array.isArray(segments) || !segments.length || !sourceScene) return null;
  const sorted = [...segments].sort((a, b) => a.start - b.start);

  // Check active independent runtime clock first if live playback is ticking
  const rtState = runtime?.getInstanceState?.(instanceId, parentTime);
  if (rtState) {
    const seg = sorted.find(s => s.id === rtState.segmentId && s.mode === 'independent');
    if (seg) {
      const childClip = resolveSourceClip(sourceScene, seg);
      if (childClip) {
        const evalState = evaluateClipSegmentElapsed(seg, childClip, rtState.localElapsed);
        return {segment: seg, childClip, elapsed: rtState.localElapsed, independentLive: true, ...evalState};
      }
    }
  }

  // Deterministic evaluation at parentTime (used by 'sync' mode and timeline scrubbing)
  const chosen = sorted.findLast(seg => parentTime >= seg.start - EPS);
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
function instanceSource(project, id) {
  const root = project.bones?.find(n => n.id === id && n.sceneInstance && !n.instanceOwner);
  const raw = project.sceneLibrary?.[root?.sceneInstance.resourceId]?.scene;
  return raw && getCompiledSourceForSampling(raw, project.sceneLibrary, subSceneCompiler);
}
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
  const tracks = playbackTracks(project, animation);
  if (!tracks || !project?.bones || !samplePoseFn) return basePose;
  for (const [instanceId, segments] of Object.entries(tracks)) {
    const root = project.bones.find(n => n.id === instanceId && n.sceneInstance && !n.instanceOwner);
    if (!root) continue;
    const compiledSource = instanceSource(project, instanceId);
    if (!compiledSource) continue;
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

    if (!resolved.segment.fixed) basePose[placement.id] = {...placeBase, opacity: resolved.alpha};
    const child = resolved.childClip;
    const sample = child.loop && resolved.childTime === child.duration ? {...child,loop:false} : child;
    const childPose = samplePoseFn(compiledSource, sample, resolved.childTime, {clipRuntime: runtime?.child(instanceId)});
    const srcRoot = (compiledSource.bones || []).find(n => !n.parent);
    const nested = resolved.segment.fixed ? new Set(compiledSource.bones.filter(n=>n.instanceOwner).map(n=>n.id)) : null;
    for (const [srcId, poseVal] of Object.entries(childPose)) {
      if (nested && !nested.has(srcId)) continue;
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
  evaluateAt, evaluateEffectsFn, runtime = null, playback = null
} = {}) {
  const frames = [];
  function collect(source, anim, time, scope, mapNode, parentAt, path, timing) {
    for (const [instanceId, segments] of Object.entries(playbackTracks(source,anim) || {})) {
      const child = instanceSource(source, instanceId);
      if (!child) continue;
      const root = source.bones.find(n => n.id === instanceId);
      const mapping = resolveInstanceMapping(source, root, child);
      const resolved = resolveInstanceClipState(segments, child, time, {instanceId, runtime:scope});
      if (!mapping || !resolved?.visible || !resolved.active) continue;
      const {segment, childClip, childTime, elapsed} = resolved;
      const clock = scope?.getInstanceState(instanceId, time);
      const childAt = t => {
        const local = Math.max(0, elapsed - (childTime - t) / (segment.speed || 1));
        const parent = clock ? clockAt(clock, local, 'localElapsed', 'parentTime') : segment.start + local;
        return parentAt(clamp(parent, segment.start, time));
      };
      // Compose through the actual instance mappings, including repeated
      // source IDs at different depths, all the way to the outer canvas.
      const mapped = id => mapNode(mapping.nodeMap[id]);
      const owner = [...path, segment.id];
      const independent = segment.mode === 'independent';
      const childTiming = {owner:JSON.stringify(owner),independent:independent || timing.independent,
        rate:(independent ? 1 : timing.rate) * (segment.speed || 1)};
      if (childClip.effects && !segment.fixed) {
        const effects = Object.create(null), propertyTracks = Object.create(null);
        for (const [id, windows] of Object.entries(childClip.effects)) {
          const node = mapped(id);
          if (!node) continue;
          effects[node] = windows;
          if (childClip.propertyTracks?.[id]) propertyTracks[node] = childClip.propertyTracks[id];
        }
        frames.push(evaluateEffectsFn(project, {...childClip,effects,propertyTracks}, childTime, childAt, playback, childTiming));
      }
      if (childClip.clipTracks || child.sceneLibrary) collect(child, childClip, childTime, scope?.child(instanceId), mapped, childAt, owner, childTiming);
    }
  }
  collect(project,animation,parentTime,runtime,id=>id,evaluateAt,[],{independent:false,rate:1});
  return frames;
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

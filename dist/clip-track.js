// Reusable sub-scene Clip tracks (v0.22).
// Parent animations store lightweight linked references to child animations
// (`animation.clipTracks[instanceNodeId] = [...]`) instead of copying baked
// child keyframes into parent tracks. Edits to a child scene's clip propagate
// immediately while each runtime instance keeps isolated playback clock state.

import {isSpatialNode,hiddenNodeIds} from './scene-guards.js';
import {resolveBoneMask} from './animation-blend.js';
import {needsLayerScope,surfaceFrame,layerDepth,wardrobeFrame,materialFrame} from './mesh-motion.js';
import {imageFrame,remapImageKey} from './image-tracks.js';
import {hasLinkedFx} from './fx-render.js';

const EPS = 1e-9;
const MAX_SEGMENTS_PER_TRACK = 128;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const isObj = v => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const clone = v => structuredClone(v);

export const CLIP_STOP_MODES = Object.freeze(['hide', 'hold']);
export const CLIP_PLAYBACK_MODES = Object.freeze(['sync', 'independent']);

export function defaultSourceClip(scene,parent){
  const clips=scene.animations,byName=clips.filter(a=>a.name===parent?.name);
  return clips.find(a=>a.id===parent?.id)||(byName.length===1?byName[0]:clips[0]);
}

/** Resolve a child scene animation by stable clip ID, with name fallback after external reimports. */
export function resolveSourceClip(sourceScene, segment) {
  const clips = sourceScene?.animations;
  if (!Array.isArray(clips) || !clips.length || !segment) return null;
  if (typeof segment.sourceClip === 'string' && segment.sourceClip) {
    const byId = clips.find(c => c.id === segment.sourceClip);
    if (byId) return byId;
  }
  if (typeof segment.sourceClipName === 'string' && segment.sourceClipName) {
    const byName = clips.filter(c => c.name === segment.sourceClipName);
    if (byName.length === 1) return byName[0];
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
    start, offset, duration, speed,
    loop,
    repetitions,
    fadeIn, fadeOut,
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

// A drag is a preview until pointerup. Always measure against the original
// reference, including when crossing a loop boundary and dragging back.
export function clipDragPatch(seg,child,parentDuration,{edge,stretch=false,delta,fps=0}){
  const snap=t=>fps?Math.round(t*fps)/fps:t;
  const end=seg.start+seg.duration,min=Math.min(.01,seg.duration);
  if(!edge&&!stretch)return {start:clamp(snap(seg.start+delta),0,parentDuration-min)};
  const left=edge==='start';
  if(stretch){
    const extent=left?end-snap(seg.start+delta):snap(end+delta)-seg.start;
    const sourceSpan=seg.duration*seg.speed;
    const duration=clamp(extent,Math.max(min,sourceSpan/20,left?end-parentDuration+min:0),Math.min(left?end:300,300,sourceSpan/.05));
    const ratio=duration/seg.duration;
    return {start:left?end-duration:seg.start,duration,speed:clamp(sourceSpan/duration,.05,20),fadeIn:seg.fadeIn*ratio,fadeOut:seg.fadeOut*ratio};
  }
  if(!left)return {duration:clamp(snap(Math.min(end,parentDuration)+delta)-seg.start,Math.max(min,seg.fadeIn+seg.fadeOut),300)};
  const first=seg.loop?0:seg.start-seg.offset/seg.speed;
  const limit=seg.loop?end:Math.min(end,seg.start+(child.duration-seg.offset)/seg.speed);
  const start=clamp(snap(seg.start+delta),Math.max(0,end-300,first),Math.min(parentDuration-min,limit-min,end-seg.fadeIn-seg.fadeOut));
  const raw=seg.offset+(start-seg.start)*seg.speed;
  const offset=seg.loop?raw-Math.floor(raw/child.duration)*child.duration:Math.max(0,raw);
  return {start,offset:offset>=child.duration-5e-7?0:offset,duration:end-start};
}

// Older scenes may have a fixed binding. Its ordinary
// keys and schedules already exist in the cache, but nested linked tracks and
// source events do not. Traverse those through a transient sync segment.
export function playbackTracks(project, animation, includeEvents = false) {
  const library = project?.sceneLibrary;
  let tracks = animation?.clipTracks;
  if (!animation) return tracks;
  const hidden=hiddenNodeIds(project);
  if(tracks&&hidden.size)tracks=Object.fromEntries(Object.entries(tracks).filter(([id])=>!hidden.has(id)));
  if(!library)return tracks;
  function needsPlayback(source, clipId, depth) {
    const clip = source?.animations?.find(a => a.id === clipId);
    if (!clip || depth > 8) return false;
    if (clip.clipTracks || needsLayerScope(source,clip) || (includeEvents && clip.events?.length)) return true;
    return source.bones.some(node => {
      const ref = node.sceneInstance, binding = ref?.bindings?.[clip.id];
      return binding && needsPlayback(library[ref.resourceId]?.scene, binding.sourceClip, depth + 1);
    });
  }
  for (const node of project.bones || []) {
    const ref = node.sceneInstance, binding = ref?.bindings?.[animation.id];
    if (!binding || node.instanceOwner || tracks?.[node.id] || hidden.has(node.id)) continue;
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
          if (seg.offset >= resolved.duration - EPS) throw Error(`「${project.name}」中实例「${root.name}」的 Clip 偏移超出源动作「${resolved.name||resolved.id}」，请先调整偏移。`);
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

function bindingSegment(binding,sourceScene,anim){
  const child=resolveSourceClip(sourceScene,binding);
  if(!child)throw Error('找不到引用动作，请先重新关联场景。');
  const duration=Math.min(anim.duration-binding.at,binding.repeat?Infinity:child.duration);
  return normalizeClipSegment({sourceClip:child.id,start:binding.at,duration,loop:binding.repeat},{sourceScene,parentDuration:anim.duration});
}

// Two adjoining sync pieces can describe one continuous source interval.
// The left piece delivers its endpoint. Continue the nested clocks there too.
// At a loop wrap the right piece owns the new frame at zero.
export function continuousCut(left,right,clip){
  if(!left||!right||left.mode!=='sync'||right.mode!=='sync'||left.sourceClip!==right.sourceClip||!right.offset)return false;
  const span=segmentLimit(left,clip);
  if(Math.abs(left.start+span-right.start)>EPS)return false;
  const raw=left.offset+span*left.speed;
  return Math.abs((left.loop?raw%clip.duration:raw)-right.offset)<=EPS;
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
          const continued=initial&&state&&state.segmentId===sorted[i-1]?.id&&continuousCut(sorted[i-1],seg,target);
          if (initial) {
            const elapsed = Math.max(0, a - seg.start);
            state = {segmentId:seg.id, independent:seg.mode === 'independent', scope:continued?state.scope:clockScope(),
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
          const interrupted = (ending && b>=to-EPS) || ((next <= to + EPS || !state.active)&&!continuousCut(seg,sorted[i+1],target));
          const wall = t => after > before ? wa + (wb - wa) * (t - first) / ((after - before) * speed) : wa;
          let localCycle = Math.floor((first + EPS) / d), pos = first;
          let entering = initial && !continued && (enter || seg.start > from + EPS) && before < EPS;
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

let subSceneCompiler = null, rebuildScene = null;
export function instanceSource(project, id) {
  const root = project.bones?.find(n => n.id === id && n.sceneInstance && !n.instanceOwner);
  const raw = project.sceneLibrary?.[root?.sceneInstance.resourceId]?.scene;
  return raw && getCompiledSourceForSampling(raw, project.sceneLibrary, subSceneCompiler);
}

// Scalar inspection uses the same clock and mapping as the rendered child.
// A nested definition may itself contain a different instance of this asset.
export function linkedPropertyTarget(project,animation,node,time){
  for(let depth=0;node?.instanceOwner&&depth<8;depth++){
    const id=node.instanceOwner,segments=playbackTracks(project,animation)?.[id];
    if(!segments?.length)break;
    const root=project.bones.find(n=>n.id===id),source=instanceSource(project,id);
    const sample=resolveInstanceClipState(segments,source,time);
    if(!sample?.visible)break;
    const localId=Object.entries(root.sceneInstance.cache?.nodeMap||{}).find(([,value])=>value===node.id)?.[0];
    const local=source.bones.find(n=>n.id===localId);
    if(!local)break;
    project=source;node=local;time=sample.childTime;
    animation=sample.childClip.loop&&time===sample.childClip.duration?{...sample.childClip,loop:false}:sample.childClip;
  }
  return {node,animation,time};
}
export function registerSubSceneCompiler(fn,rebuild) {
  subSceneCompiler = fn;rebuildScene=rebuild;
}

// Called on the caller's private edit copy. The source hash includes duration
// and loop, so these edits must recompile derived output before validation.
export function rebuildTimedInstances(project){
  if(!project.bones?.some(n=>n.sceneInstance&&!n.instanceOwner))return;
  if(!rebuildScene)throw Error('请在场景编辑器中更新引用动作。');
  rebuildScene(project);
}

export function retimeClipTracks(project,anim,remap,{start=0,end=anim.duration}={}){
  const length=remap(anim.duration);
  for(const node of project.bones){
    if(node.instanceOwner){
      // Fixed binding keys are generated and locked. Rebuild them after editing
      // the parent instead of stretching the disposable cache as authored keys.
      for(const group of [anim.tracks,anim.effects,anim.propertyTracks])if(group)delete group[node.id];
      continue;
    }
    const ref=node.sceneInstance;if(!ref)continue;
    const sourceScene=project.sceneLibrary?.[ref.resourceId]?.scene;
    const binding=ref.bindings[anim.id];
    let segments=getClipTrackSegments(anim,node.id);
    if(!segments.length&&binding){
      const segment=bindingSegment(binding,sourceScene,anim);
      if(segment.start+segment.duration<=start+EPS)continue;
      segments=[segment];
      delete ref.bindings[anim.id];
    }
    if(!segments.length)continue;
    const result=[],ids=[...segments],ordered=[...segments].sort((a,b)=>a.start-b.start);
    for(const [index,seg] of ordered.entries()){
      const from=seg.start,to=from+seg.duration,trigger=remap(from);
      if(to<=start+EPS&&!binding){result.push(seg);continue;}
      if(node.locked&&(binding||trigger!==from||(seg.mode!=='independent'&&remap(to)!==to)))throw Error(`请先解锁实例「${node.name}」再变速。`);
      if(seg.mode==='independent'){
        result.push({...seg,start:trigger});continue;
      }
      const child=resolveSourceClip(sourceScene,seg);
      if(!child)throw Error(`实例「${node.name}」找不到源动作。`);
      const finish=from+segmentLimit(seg,child);
      // A constant-speed Clip needs a separate reference for each slope. The
      // offset at each cut keeps the source time continuous without baking keys.
      const until=Math.min(finish,anim.duration,ordered[index+1]?.start??Infinity);
      const cuts=[from,...[start,end].filter(t=>t>from+EPS&&t<until-EPS),to];
      for(let i=1;i<cuts.length;i++){
        const a=cuts[i-1],b=cuts[i],first=i===1,last=i===cuts.length-1;
        const duration=remap(b)-remap(a),activeEnd=Math.min(b,until);
        const factor=activeEnd>a+EPS?(remap(activeEnd)-remap(a))/(activeEnd-a):1;
        const raw=(seg.offset||0)+(a-from)*seg.speed;
        const offset=seg.loop?Math.max(0,raw-Math.floor((raw+EPS)/child.duration)*child.duration):raw;
        const id=first?seg.id:freshSegmentId(ids);
        const finiteLoop=seg.loop&&seg.repetitions>0&&cuts.length>2;
        const span=finiteLoop?Math.min(duration,(finish-a)*factor):duration;
        const fadeIn=first?remap(from+(seg.fadeIn||0))-trigger:0;
        const fadeOut=last?remap(to)-remap(to-(seg.fadeOut||0)):0;
        if(fadeIn+fadeOut>span+EPS)throw Error(`变速边界穿过「${node.name}」的淡入淡出，请调整区间或淡化时长。`);
        const piece={...seg,id,start:remap(a),duration:span,offset,speed:seg.speed/factor,
          fadeIn,fadeOut,repetitions:finiteLoop?0:seg.repetitions,stopMode:last?seg.stopMode:'hide'};
        // Preserve calculated speeds so markers exactly on cuts stay aligned.
        const normalized=normalizeClipSegment(piece,{sourceScene,parentDuration:length});
        if(!first)ids.push(piece);
        result.push(normalized);
      }
    }
    if(result.length>MAX_SEGMENTS_PER_TRACK)throw Error('变速分段后超过单轨 128 个片段，请缩小变速区间。');
    (anim.clipTracks??={})[node.id]=result.sort((a,b)=>a.start-b.start);
  }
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

function mergeLinkedVisuals(source,root,mapping,child,childPose,basePose,images,time){
  const frame=childPose[surfaceFrame];
  if(!frame&&!needsLayerScope(source,child))return;
  const parent=basePose[surfaceFrame]??={basis:new Map(),deform:new Map(),tint:new Map(),masks:new Map()};
  const nodes=mapping.nodeMap,layers=images.layerMap;
  for(const field of ['basis','tint'])for(const [id,value] of frame?.[field]||[])parent[field].set(nodes[id],value);
  for(const [id,value] of frame?.deform||[])parent.deform.set(layers[id],value);
  for(const [id,mask] of frame?.masks||[])parent.masks.set(layers[id],{...mask,bone:nodes[mask.bone]});
  for(const [id,values] of childPose[materialFrame]||[])(basePose[materialFrame]??=new Map()).set(layers[id],values);
  if(child.mask){
    const mask=resolveBoneMask(source,child.mask),allowed=parent.blendMasks??=new Map();
    for(const [id,mapped] of Object.entries(nodes))if(mapped!==mapping.placementId){
      allowed.set(mapped,mask.bones.has(id)?mask.channels:new Set());
    }
  }
  // Keep this instance inside its own depth band. A child's slot order must
  // neither suppress parent slots nor reorder another copy of the same mesh.
  const costume=childPose[wardrobeFrame];
  const appearance=root.sceneInstance.appearance||costume?.appearance||child.appearance||source.appearance||'normal';
  const linked=parent.linked??=new Map(),ordered=[];
  for(const layer of source.layers){
    const id=layers[layer.id];
    if(!id)continue;
    const swap=child.layerSwaps?.[layer.id],visible=swap?.visible??(layer.visible!==false);
    const depth=visible?layerDepth(layer,childPose,appearance,true):null;
    const texture=swap?.texture&&images.textureMap[swap.texture];
    const keys=child.fxKeys?.['layer:'+layer.id];
    const fx=layer.fxArc||layer.fxMesh||layer.fxMaterial||keys?{time,keys}:null;
    linked.set(id,{ordered:!!frame?.order,depth:null,appearance,texture,visible,...(fx?{fx}:{})});
    if(depth!==null)ordered.push({id,depth});
  }
  ordered.sort((a,b)=>a.depth-b.depth);
  ordered.forEach(({id},i)=>{linked.get(id).depth=root.sceneInstance.z+(i+1)/(ordered.length+1);});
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
    const images=root.sceneInstance.cache?.images;
    if(images)mergeLinkedVisuals(compiledSource,root,mapping,child,childPose,basePose,images,resolved.childTime);
    if(images&&childPose[imageFrame])for(const [id,key] of childPose[imageFrame]){
      const derived=images.layerMap[id];
      if(derived)(basePose[imageFrame]??=new Map()).set(derived,remapImageKey(key,images.textureMap));
    }
    const srcRoot = (compiledSource.bones || []).find(n => !n.parent);
    const nested = resolved.segment.fixed && !child.meshMotion ? new Set(compiledSource.bones.filter(n=>n.instanceOwner).map(n=>n.id)) : null;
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
  evaluateAt, evaluateEffectsFn, runtime = null, playback = null, emissionEnd = Infinity
} = {}) {
  const frames = [];
  function collect(source, anim, time, scope, mapNode, rootTimeAt, path, timing) {
    for (const [instanceId, segments] of Object.entries(playbackTracks(source,anim) || {})) {
      const child = instanceSource(source, instanceId);
      if (!child) continue;
      const root = source.bones.find(n => n.id === instanceId);
      const mapping = resolveInstanceMapping(source, root, child);
      const resolved = resolveInstanceClipState(segments, child, time, {instanceId, runtime:scope});
      if (!mapping || !resolved?.visible || !resolved.active) continue;
      const {segment, childClip, childTime, elapsed} = resolved;
      const clock = scope?.getInstanceState(instanceId, time);
      // A speed cut changes the slope of the time mapping. Earlier births and
      // trail samples still belong to this run and need the previous slope.
      const ordered=segments.length>1?[...segments].sort((a,b)=>a.start-b.start):segments;
      const current=ordered.indexOf(segment);
      let first=current;
      while(first>0&&continuousCut(ordered[first-1],ordered[first],childClip))first--;
      const childToRoot = t => {
        let index=current,piece=segment,remaining=childTime-t-elapsed*(piece.speed||1);
        while(remaining>EPS&&index>first){
          piece=ordered[--index];remaining-=piece.duration*piece.speed;
        }
        const local=Math.max(0,-remaining/(piece.speed||1));
        const parent=clock?clockAt(clock,local,'localElapsed','parentTime'):piece.start+local;
        return rootTimeAt(clamp(parent,piece.start,time));
      };
      // Compose through the actual instance mappings, including repeated
      // source IDs at different depths, all the way to the outer canvas.
      const mapped = id => mapNode(mapping.nodeMap[id]);
      const owner = [...path, ordered[first].id];
      const independent = segment.mode === 'independent';
      const childTiming = {emissionEnd:Infinity,owner:JSON.stringify(owner),independent:independent || timing.independent,
        rate:(independent ? 1 : timing.rate) * (segment.speed || 1)};
      if (childClip.effects && (!segment.fixed||hasLinkedFx(child))) {
        // Emission stops on the presentation clock. Invert the existing
        // history mapping so retimed and nested births retain their own times.
        if (emissionEnd<=parentTime+EPS) {
          let low=0,high=childTime;
          if(childToRoot(low)>=emissionEnd-EPS)high=0;
          else for(let i=0;i<40;i++){
            const middle=(low+high)/2;
            if(childToRoot(middle)<emissionEnd-EPS)low=middle;else high=middle;
          }
          childTiming.emissionEnd=high;
        }
        const effects = Object.create(null), propertyTracks = Object.create(null), fxKeys = Object.create(null);
        for (const [id, windows] of Object.entries(childClip.effects)) {
          const node = mapped(id);
          if (!node) continue;
          effects[node] = windows;
          if (childClip.propertyTracks?.[id]) propertyTracks[node] = childClip.propertyTracks[id];
          if (childClip.fxKeys?.['node:'+id]) fxKeys['node:'+node] = childClip.fxKeys['node:'+id];
        }
        frames.push(evaluateEffectsFn(project, {...childClip,effects,propertyTracks,fxKeys}, childTime,
          t=>evaluateAt(childToRoot(t)), playback, childTiming));
      }
      if (childClip.clipTracks || child.sceneLibrary) collect(child, childClip, childTime, scope?.child(instanceId), mapped, childToRoot, owner, childTiming);
    }
  }
  collect(project,animation,parentTime,runtime,id=>id,t=>t,[],{independent:false,rate:1});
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

function checkSegmentStart(list,start,except=null){
  if(list.some(s=>s!==except&&Math.abs(s.start-start)<=EPS))throw Error('此处已有 Clip 起点，请选择其他时间。');
}

export function addClipTrackSegment(project, animationId, instanceId, options = {}, {rebuildFn = null, preserveBinding = false} = {}) {
  const next = clone(project);
  const {anim, root, sourceScene} = requireEditableClipTrackTarget(next, animationId, instanceId);
  const existing = [...getClipTrackSegments(anim, instanceId)];
  const binding=root.sceneInstance.bindings?.[animationId];
  if(preserveBinding&&binding&&!existing.length)existing.push(bindingSegment(binding,sourceScene,anim));
  if (existing.length >= MAX_SEGMENTS_PER_TRACK) throw Error('单个子场景轨道最多添加 128 个动作片段。');
  const segment = normalizeClipSegment(options, {sourceScene, parentDuration: anim.duration, existing});
  checkSegmentStart(existing,segment.start);
  if(existing.some(s=>s.id===segment.id))throw Error('同一轨道的 Clip 片段 ID 必须唯一。');
  existing.push(segment);
  existing.sort((a, b) => a.start - b.start);
  (anim.clipTracks ??= {})[instanceId] = existing;
  // Remove legacy baked binding on this clip so zero child keys are copied into parent tracks
  if (binding) delete root.sceneInstance.bindings[animationId];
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
  const segment=normalizeClipSegment(merged, {sourceScene, parentDuration: anim.duration, existing: list});
  if(segment.start!==list[idx].start)checkSegmentStart(list,segment.start,list[idx]);
  list[idx]=segment;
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
  const {root,anim,sourceScene}=requireEditableClipTrackTarget(project,animationId,instanceId);
  const binding = root?.sceneInstance?.bindings?.[animationId];
  if(!binding)throw Error('当前动作没有可转换的固定绑定。');
  return addClipTrackSegment(project,animationId,instanceId,bindingSegment(binding,sourceScene,anim),{rebuildFn});
}

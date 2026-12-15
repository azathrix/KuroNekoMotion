# Particle and ribbon contract

## Live editor playback

Each editor canvas owns a `createPreviewPlayback()` transport. The render options supplied by that transport carry the Clip clocks and live effects for this canvas. `samplePose` and `sampleEffects` without these options remain deterministic at authored time. No live data is written to a preset.

- A forward step visits the interval `(previous, current]`. A fresh start or loop also owns its first marker. The ending marker of a cycle precedes the starting marker of the next one. Same-name markers retain their own array indices. A replacement action cancels pending callbacks from the previous run, even when a listener initiates the switch. Pause retains the clocks. Seeking clears them and emits nothing.
- `#stageCanvas` and `#scene-canvas` dispatch `atelier:animation-event` locally. Listen on the corresponding canvas. Event detail contains `ownerId`, `run`, root `cycle`, `path`, `animationId`, `index`, `name`, and local `time` in seconds. Each entry in `path` contains `instanceId`, `segmentId` and the child `cycle`. The editor previews markers only. Gameplay responses belong to the consumer.
- Synchronized blocks advance with parent time. Independent blocks start when their parent crosses the trigger and then advance in real seconds, scaled by their own speed. A later block takes over the instance. A held block retains its ending pose and stops producing effects. Fixed bindings can contain linked descendants without duplicating cached schedules.
- A speed change can split a synchronized Clip into adjacent references. When two pieces of the same instance and source action meet at the same nonzero source time, the first delivers the marker at that time. The second continues the nested clocks. Particle births and ribbon points before the cut use the earlier piece's mapping to parent time. At a loop wrap, the new piece owns the marker at source time zero. Finite loops retain their endpoint. See [timeline editing](TIMING.md) for an example.
- Live interruption freezes the last rendered path and the emitter basis of surviving particles. The outgoing particles continue moving under their sampled velocity and gravity. Points and particles age on their original clock, bounded by lifetime and authored explicit cutoff. Incoming paths start separately. Transition history uses final blended poses at the sample times, including samples taken before a blend completed.
- `createEffectPlayback().stop()` ends emission and retains the surviving samples. `advance()` ages them. `interrupt()` also enables the incoming action. `clear()` releases active and retired samples immediately. Seeking, changing documents, looping the preview and closing the preview discard live history. Static seeks and exports continue using the authored windows below.

This contract applies inside a canonical layered version 2 preset with an explicit group root and root.preset.type. Legacy documents are not migrated. See [the preset model](PRESET_MODEL.md) for the document contract. Godot remains a consumer. A particle or ribbon is one node in the existing hierarchy, with the same transform and opacity tracks as any other node. The editor never controls gameplay targets, collision, damage, or movement of the asset instance in the game.

## Nodes and schedules

`kind: "emitter"` stores an `emitter` configuration. `kind: "trail"` stores a `trail` configuration. Configuration is shared by all clips. A clip enables the node through `animation.effects[nodeId]`, an array of `{start, end, cutoff?}` windows in seconds. Empty or missing arrays disable it. Windows are sorted by start. Overlap is allowed. `0 <= start <= end <= cutoff <= duration`; omitted cutoff means the clip duration. Emission ends at `end`, existing particles and ribbons fade afterward. `cutoff` hides the whole window, and lets a copied source clip restart cleanly. At `time === cutoff` it is hidden. A zero-length window may still emit an initial burst. Each window restarts the same seeded stream; the window index does not change its random values.

Looping clips reset at the boundary. There is no prewarm. This gives seek, reverse scrubbing, export and repeated playback the same result without frame-rate-dependent state. Non-looping clips are transparent at their exact final cutoff.

## Authoring modules and templates

The creation UI first selects a generic particle emitter or ribbon node. Optional templates initialize numeric values and the supported enum/color fields; they do not create new runtime node types or restrict subsequent editing. Ember, spark and mist templates all use `kind: "emitter"`; slash uses `kind: "trail"`. The generic emitter template in `fx-presets.js` deliberately starts with white circular particles and ordinary alpha blending. It is an authoring choice layered over the runtime defaults below, not a change to those defaults.

| Inspector module | Emitter fields | Ribbon fields |
| --- | --- | --- |
| Basic / 基础 | `life`, `seed`, `space` | `life`, `samples` |
| Emission / 发射 | `rate`, `burst`, `radius` | Not applicable |
| Motion / 运动, 跟随位置 | `speed`, `speedRandom`, `direction`, `spread`, `gravityX`, `gravityY` | `point`, `offsetX`, `offsetY` |
| Lifetime appearance / 生命周期外观 | `size`, `endSize`, `color`, `endColor`, `opacity` | `width`, `endWidth`, `color`, `endColor`, `opacity` |
| Texture / 贴图 | `texture`, `columns`, `rows`, `fps`, `spin`, `sizeCurve`, `alphaCurve` | `texture`, `tileLength`, `scroll` |
| Rendering / 渲染 | `shape`, `blend`, `z` | `blend`, `z` |
| Action schedule / 动作时段 | `animation.effects[nodeId]` | `animation.effects[nodeId]` |

The inspector groups settings by purpose. Clips share node defaults. Registered numeric parameters can also have property tracks. Windows belong to a single clip. Node position, rotation, scale and opacity use transform keys.

## Defaults

```js
emitterDefaults = {
  seed: 51, rate: 30, burst: 0, life: 1.2,
  speed: 80, speedRandom: .35, direction: -90, spread: 40,
  gravityX: 0, gravityY: -10, radius: 10,
  size: 10, endSize: 0, opacity: .9,
  color: '#ffc778', endColor: '#ee6e42', blend: 'add',
  shape: 'glow', space: 'asset', z: 20
};
trailDefaults = {
  life: .22, width: 42, endWidth: 0, samples: 24, opacity: .8,
  color: '#ffdf9b', endColor: '#b96dff', blend: 'add',
  point: 'pivot', offsetX: 0, offsetY: 0, z: 19
};
```

Units are asset pixels, seconds, and clockwise degrees with +X to the right and +Y downward. Colors are six-digit CSS hex. `size` is the particle diameter. `width` is the full ribbon width. `blend` is `add` or `normal`. Untextured particles use `glow` (柔光), `circle` (圆点), or `spark` (菱形). A nonempty `texture` references a scene image. Atlas frames run in row-major order with 1–64 columns and rows. Zero fps spans one lifetime. Positive fps loops. `spin` adds degrees per second. Size progress and alpha curves use 2–32 evenly spaced samples in [0,1].

Particles in `local` space use their emitter's current matrix. Particles in `asset` space use its matrix at birth. These matrices transform gravity and velocity inside the instance's coordinates. Particles in `world` space additionally retain the host transform at birth. The Web sampler accepts an optional `effectWorldTransformAt(seconds)` affine transform history, projecting samples back into the current asset coordinates. Godot tracks host transforms during normal playback and keeps up to 4,096 samples. A hard seek starts a new history in the current host space. The joint stage already supplies a trajectory in current instance coordinates through its sampled placement callback.

Per-particle controls sample a stable random multiplier at birth, then evaluate their own normalized age curves. Child bursts derive their identity and seed from the parent particle and its death. They inherit its death origin and basis plus the target's base motion settings. Sub-emitter links are restricted to the same authored owner, 3 levels, 16 children per burst and 512 child samples per frame. A hard cutoff removes pending child bursts. Particle trails sample each particle's independent history and fade over their retention time. Trails share the 4,096-point effect budget and observe a 256-point limit per emitter. Mesh particles share a 16,384-triangle frame budget.

A ribbon follows its own node pivot, or tip when `point` is `tip`, plus `offsetX/Y` in bind coordinates. Attach it to a weapon by parenting it beneath that weapon and placing its bind pivot at the blade tip. This preserves ordinary hierarchy transforms and avoids a second hidden attachment system. Ribbon geometry follows historical poses from the authored clip. It cannot infer a missile's future path or the game instance's previous world positions.

## Sampling

`sampleEffects(project, animationIdOrObject, time)` is exported from `engine.js`. It returns `{time, particles, ribbons, bounds, truncated}`. `bounds` is null when empty, otherwise `{x,y,width,height,minX,minY,maxX,maxY}` in asset coordinates.

Current and historical pose samples use the same `linear`, `smooth`, `step` and `bezier` transform-key rules as image and skeletal playback. A key's `curve: [x1,y1,x2,y2]` controls its outgoing segment and applies to all of its transform channels. Each control value must be finite and in `[0,1]`. The browser and Godot invert the cubic X coordinate with 40 fixed bisection iterations before evaluating Y. Step holds the left pose until the exact right-key boundary. These rules affect attachment poses, particle births and ribbon history, not the lifetime size/color formulas below. See [TIMING.md](TIMING.md).

Each particle has `{node,id,age,x,y,a,b,c,d,size,color,shape,blend,z}`. `color` is normalized `[r,g,b,a]`. The linear basis `a,b,c,d` includes the sampled node scale and rotation. Only sparks add the direction of their instantaneous velocity. Position is already in asset coordinates.

Each ribbon has `{node,id,blend,z,points,quads}`. A point has `{x,y,width,color}`. A quad has `{points:[{x,y} × 4],colors:[rgba × 4]}`. Points run from oldest to newest. Repeated samples at the same position are omitted. Quads never bridge between separate windows. The rendering order interleaves each node's z with image layers; effects come after an image at equal z.

At constant positive rate, continuous birth `n >= 0` occurs at `start + n/rate`, strictly before `end`. Animated rates use the inverse integral of the sampled rate curve. The Godot export stores per-window birth times in `rateSchedule`. Burst particle `n` occurs at `start` with random index `n + 1048576`. Continuous indices start at zero. Alive means `0 <= age < life`. The current inherited node opacity multiplies all its visible particles and ribbon points, so a parent fade hides its effects exactly once.

Clock comparisons use a 1e-9-second tolerance at start, birth, lifetime, and cutoff boundaries. This removes floating-point differences introduced by inserting a copied schedule at an offset. An age slightly below zero within that tolerance becomes zero; a lifetime or cutoff within that tolerance has ended. Samples one microsecond before or after a boundary remain distinct. An explicitly null cutoff is invalid; omit the field to use the clip duration.

Random function, with every multiplication using low 32 bits and unsigned shifts:

```js
h = (seed ^ imul(index + 1, 0x45d9f3b) ^ imul(channel + 1, 0x27d4eb2d)) >>> 0;
h = imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
h = imul(h ^ (h >>> 15), 0x5bd1e995) >>> 0;
h = (h ^ (h >>> 16)) >>> 0;
random = h / 4294967296;
```

Channels 0 and 1 set the birth disk angle and radius as `2π*r0` and `radius*sqrt(r1)`. Channel 2 sets direction `direction + (r2-.5)*spread`. Channel 3 sets speed `speed*(1-speedRandom + 2*speedRandom*r3)`. Position in bind coordinates adds initial disk offset, `velocity*age + .5*gravity*age²` to the emitter pivot. Size linearly interpolates start to end size. RGB linearly interpolates start to end color. Alpha is `opacity*(1-age/life)²*currentInheritedOpacity`.

For each trail window, sample evenly between `max(start,time-life)` and `min(end,time)`, including both ends, with the configured sample count. Alpha follows the same squared fade. Width linearly interpolates from width at age zero to endWidth at age life, multiplied by `sqrt(abs(det(historicalMatrix)))`. The normal of the segment connecting the previous and next distinct point gives the cross-section. A zero tangent is omitted, never replaced with a random direction.

## Rendering

Particle circle uses radius `size/2`. Spark is the diamond `(-size/2,0), (0,-size*.12), (size/2,0), (0,size*.12)` in the transformed velocity-aligned basis. Glow uses a radial gradient with normalized radius stops `(0, 1), (.2, .82), (.55, .26), (1, 0)` multiplying its RGBA alpha. Native uses a cached 128 × 128 radial texture generated from those stops. It is geometric parity rather than a claim of identical browser and Godot rasterization.

Plain ribbon quads interpolate point colors along the segment. Textured quads use arc length divided by `tileLength`, or total path length for zero. Signed `scroll` advances the U coordinate in cycles per second, including while an interrupted ribbon is fading.

`renderCharacter` accepts `opts.animationId` and `opts.time` to include effects. Without an animation ID it renders the bind artwork only. `opts.effects === false` disables effects. `opts.fxFrame` can supply an already sampled frame. Its return value includes `effects`, effective combined bounds and actual effect counts.

## Limits

Maximum 64 effect nodes, 512 windows per node, 512 live particles per node, 4096 particles per frame, 256 ribbon points per node and 4096 ribbon points per frame. Samples per ribbon are 2–64. A deterministic budget keeps the newest particles in each window and stops in hierarchy/window order; `truncated` reports a reached rendering cap. Overlapping windows share the node budget.

The budgets charge attempted samples, including zero-sized particle births and trail points that collapse because their node is stationary. These invisible samples still require calculations. This prevents large overlapping schedules from bypassing the limit while generating no visible geometry.

Numeric validation is strict. Emitter rate 0–240, burst integer 0–512, seed integer 0–2147483647, life .01–10, speed 0–5000, speedRandom 0–1, direction -360–360, spread 0–360, gravity -10000–10000, radius 0–2000, size/endSize 0–2000, opacity 0–1, z -100000–100000. Trail life .01–5, width/endWidth 0–2000, samples integer 2–64, offsets -100000–100000, opacity/color/blend/z as above.

`applyEdit` supports `set_emitter` and `set_trail` with `{boneId,animationId,values}` (shared node configuration), and `set_effect_window` with `{boneId,animationId,windows}` (current clip only). Patches allow only the fields listed in defaults. Locked nodes are protected. These operations are validated atomically, as are ordinary animation commands.

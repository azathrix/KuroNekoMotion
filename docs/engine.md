# Atelier Motion engine contract

> 历史结构说明（0.12 及以前）。0.13 的有效格式、根用途、独立换皮与操作入口以 [预设模型](PRESET_MODEL.md)、[使用指南](USER_GUIDE.md) 和 [Godot 接入](GODOT_RUNTIME.md) 为准；以下旧格式或旧界面描述不代表当前兼容能力。

`dist/engine.js` is an independent ES module without third-party dependencies or
AI/network calls. Version 1 supports a single skinned image. **Version 2 supports
real separate image layers**. `dist/layered.js` assembles the supplied atlas;
`dist/assets/layered/project.json` is the default assembled editable document.

## Version 2: layered documents

The source format remains `atelier-motion`. Runtime export changes only the
format to `atelier-motion-runtime`, retaining source `version:1` or `version:2`.
`validateProject` validates source documents. Version 2 requires
`renderMode:'layers'`, a `textures` map, and a nonempty `layers` array:

```js
textures: {
  normal: {src:'assets/layered/atlas_normal.png', width:1254, height:1254},
  light:  {src:'assets/layered/atlas_light.png', width:1254, height:1254},
  heavy:  {src:'assets/layered/atlas_heavy.png', width:1254, height:1254}
},
appearances: {
  normal:{name:'常态', texture:'normal'},
  light:{name:'轻度战损', texture:'light'},
  heavy:{name:'重度战损', texture:'heavy'}
},
layers: [{
  id:'head', name:'脸与前发', bone:'head', z:48,
  visible:true, locked:false, texture:'normal', appearanceLinked:true,
  rect:{x:72, y:23, width:198, height:284},
  x:425, y:65, width:206, height:295, rotation:0, opacity:1
}]
```

These example coordinates describe the schema; the project file contains the
actual assembly. `rect` uses atlas metadata pixels. `x/y/width/height` is the part's
global bind drawing rectangle. Static `rotation` is in degrees around its center.
The layer maps its local rectangle `(0,0)..(w,h)` to world coordinates using:

```
boneMatrix * translate(x + w/2, y + h/2)
           * rotate(layer.rotation) * translate(-w/2, -h/2)
```

Bone transforms and animation sampling are unchanged from V1 below. The shared
layer helpers prevent rendering, selection and hit-testing from using different
matrix conventions:

| New helper | Result |
| --- | --- |
| `getLayerMatrix(project,pose,layerOrId)` | Local-rectangle-to-world affine matrix, or `null` |
| `getLayerCorners(project,pose,layerOrId)` | Four transformed rectangle corners, or `[]` |
| `getLayerTextureId(project,layer,appearance?)` | Texture ID selected with the rules below |

Texture priority is a layer's `textureOverrides[appearanceId]`, then the selected
appearance's `texture`, then the layer's own `texture`, then ID `normal`.
`appearanceLinked:false` skips the global appearance texture; use it for an
independently imported PNG. Template atlas layers explicitly set this flag true.
Independent layers may still configure their own per-appearance overrides.

`renderCharacter` takes `options.textureImages`, an ID-to-loaded-image map, in
layer mode. Its legacy `image` argument is ignored. **No source illustration or
mannequin is painted underneath missing layers.** `asset.src` can remain a
reference illustration without becoming a visual fallback. Missing texture IDs
are returned in `missingTextures`, and missing parts are not drawn.

Layers render by ascending `z`, with array order breaking ties. `visible:false`
and `opacity:0` skip actual artwork. In contrast, a bone's `visible` flag still
controls only editor gizmos. V2 uses rigid parts, not the legacy triangle mesh.
`collectBounds` unions the transformed corners of visible, nonzero-opacity
layers; `padding` works as before.

Atlas coordinates scale from metadata to actual loaded image size:
`sourceX = rect.x / texture.width * loadedImageWidth` (and likewise for Y/size).
All supplied atlases match their metadata dimensions, making this 1:1. The
default project uses each part's three-state alpha-box union as a common rect,
keeping UVs and sockets stable when appearance changes.

V2 rendering returns the existing `ready`, `vertices`, `matrices`, `bounds`,
`appearance`, and `appearanceAvailable`, plus `layersDrawn`, `layerMatrices`, and
`missingTextures`. `trianglesDrawn` is 0. The common opacity, smoothing,
wireframe and optional bone-overlay options remain available.

## Version 2 edits and demo helper

The immutable command layer adds:

```js
applyEdit(project,{type:'update_layer',layerId:'head',
  values:{x:430,y:70,rotation:3,opacity:1}});
applyEdit(project,{type:'reorder_layer',layerId:'head',z:50});
applyEdit(project,{type:'reorder_layer',layerId:'head',index:0});
applyEdit(project,{type:'set_layer_texture',layerId:'sword',
  texture:'custom_weapon',appearanceLinked:false});
applyEdit(project,{type:'set_layer_texture',layerId:'sword',
  texture:'damaged_weapon',appearance:'heavy'});
```

`update_layer` accepts name, bone, z, visibility, lock, texture, drawing rectangle,
static rotation, opacity, appearance linkage, overrides and a partial `rect`
update. Reorder `index` counts from back to front. Other layers' z values are
preserved. Commands honor the target layer's lock unless explicitly forced; an
unlock command uses `values:{locked:false}`. Bind-bone edits in V2 do not rebuild
a legacy mesh or move the independently authored layer rectangles.

```js
import {createLayeredProject} from './layered.js';
const project=createLayeredProject({
  textures, rects:metadata.parts, name:'SELENE · 分层角色',
  sourceSrc:'assets/hero.png'
});
```

`rects` accepts an ID-to-rect map, metadata parts array, or complete metadata
object. Entries may contain `alpha_bbox`, `cell`, and
`suggested_anchors_in_cell`. Defaults target the supplied 4×4 atlas; this helper
is an assembly template, not a universal pose estimator for arbitrary atlases.

The demo has **16 image layers and 16 bones**. Its fixed atlas order is head, back
hair, torso, pelvis, left upper arm, left forearm, right upper arm, right forearm,
left thigh, left shin, right thigh, right shin, left skirt, right skirt, veil,
sword. Forearms include hands and shins include shoes. The sword attaches at the
left forearm's grip socket; the rig does not invent additional separately
animated hand artwork. Layer position, scale, static rotation, order and bone
attachment remain editable.

Nine authored clips are included: `idle`, `attack_01`, `attack_02`, `attack_03`,
`attack_combo`, `heavy_attack`, `cast`, `hit`, and `injured_idle`. The combo is
actual concatenated key tracks and timed events. The injured idle is an editable
fatigued lean/breathing loop. Appearance and animation selection are independent.

V2 tests cover layer/bone matrix composition, four-corner bounds, z and opacity,
texture priority and independent PNGs, metadata/image UV scaling, absence of
mother-image fallback, layer locks/reordering, V2 export and finite sampling of
all nine clips. The Godot agent's cross-runtime fixture compared seven times and
112 corners with a maximum difference of about 0.00013 canvas pixels.

The separate-part renderer removes the single-image dependency, but still uses
rigid cutout animation. It does not synthesize new camera angles, automatically
repair every joint, or supply cloth physics or inverse kinematics.

## Legacy V1 details

The following sections describe the retained `createDemoProject` single-image
demo (18 bones, seven clips) and its mesh-specific APIs. The shared sampler,
bone matrix and command conventions apply to both versions.

## Coordinates and evaluation

The canvas has a top-left origin, with positive Y pointing down. Bone `x`, `y`,
`tipX`, `tipY` are **global bind coordinates**, not offsets relative to a parent.
Animation keys are local **deltas**: `rotation` in degrees, `x` and `y` in canvas
pixels. Positive angles turn clockwise. A bone's deformation matrix is:

```
parentMatrix * translate(bindX + dx, bindY + dy)
             * rotate(deltaDegrees) * translate(-bindX, -bindY)
```

Matrices use Canvas2D's `[a,b,c,d,e,f]` convention. Rest-pose matrices are identity.
Vertex skinning sums transformed bind positions and normalizes the valid positive
weights. A vertex without valid weights stays at its bind position.

Keys interpolate rotation using the shortest signed arc. `smooth` on the **left**
key applies smoothstep (`u*u*(3-2*u)`); `linear` interpolates directly. Missing tracks
are identity. Non-looping clips clamp time and hold their first/last keys. Looping
clips use positive modulo and interpolate from the last key to the first across
the seam if keys do not explicitly cover both boundaries.

UVs are normalized to the **canvas**, not the image's intrinsic pixel size:
`texturePosition = vertexPosition / canvasSize * textureSize`. Appearance images
must share the same framing but may have a different pixel resolution.

## Public functions

| Function | Result |
| --- | --- |
| `createDemoProject(src = '', width = 1024, height = 1536)` | New format/version 1 document; supplied dimensions also set the canvas |
| `samplePose(project, animationIdOrObject, seconds)` | `{boneId: {rotation, x, y}}` for every bone |
| `computeBoneMatrices(project, pose = {})` | Object mapping bone IDs to affine arrays |
| `getBoneWorld(project, pose, boneId)` | `{id,x,y,tipX,tipY,rotation,matrix}` or `null`; rotation is the segment's world angle |
| `buildMesh(project, {columns = 18, rows = 28} = {})` | New `{vertices,triangles}`; does not mutate the project |
| `deformVertices(project, pose = {}, matrices = null)` | New array of posed `{x,y}` points |
| `collectBounds(projectOrPoints, pose = null, padding = 0)` | `{x,y,width,height,minX,minY,maxX,maxY}` |
| `renderCharacter(ctx, project, pose, image, options)` | Render information described below |
| `applyEdit(project, edit)` | Deep-cloned, edited, validated document; throws if invalid |
| `validateProject(project)` | Array of readable validation errors; empty array means valid |
| `exportRuntime(project)` | Validated runtime document (`format: 'atelier-motion-runtime'`, version 1), with editor selection/lock/visibility metadata removed |
| `multiplyMatrices(a,b)` / `transformPoint(matrix,point)` | Math helpers using the same runtime convention |

## Rendering

The caller controls clearing, viewport transforms and canvas sizing. The engine
skins each mesh vertex, maps source image triangles through affine transforms and
clips each triangle. An optional cached alpha occupancy mask skips empty regions.
If no texture has loaded, it draws a restrained articulated mannequin. It never
pretends that a flattened image contains separate, reconstructed body parts.

Options:

- `appearance`: override the document appearance ID.
- `appearanceImages`: `{appearanceId: loadedImage}`. Absent entries use the base
  image. A null appearance source is an unconfigured slot, not generated damage.
- `opacity`, `smoothing`, `alphaCull`, `seam`, `fallback`.
- `wireframe`, `wireColor`, `wireWidth`.
- `drawBones` (default false), `selectedBone`, `boneWidth`, `hiddenBones` (ID array),
  `showHiddenBones` (default false). `bone.visible` controls editor gizmos only.

Return value:

```js
{ready, trianglesDrawn, vertices, matrices, bounds,
 appearance, appearanceAvailable}
```

The base image and appearance textures are loaded by the UI. The renderer does not
load URLs, add fake damage effects, or paint a second sword over the image.

## Immutable edits

Edits use `type` (or `op`). `boneId` identifies a bone and `animationId` identifies
a clip. The command layer returns a new document, so the UI can retain prior
documents for undo/redo. A batch is validated only after all of its operations.

```js
applyEdit(project, {type:'set_key', animationId:'attack_01',
  boneId:'forearm_l', time:0.4, rotation:-30});
applyEdit(project, {type:'update_bone', boneId:'chest',
  values:{x:546, y:538}, rebuildMesh:true});
applyEdit(project, {type:'retime', animationId:'attack_01', duration:1.4});
applyEdit(project, {type:'batch', edits:[/* edit objects */]});
```

Supported operations: `update_bone`/`set_bone`, `set_key`/`set_bone_key`,
`delete_key`, `retime`/`set_duration`, `set_appearance`, `set_appearance_asset`,
`set_asset`, `rename_animation`, `set_loop`, `set_event`, `select_bone`,
`rebuild_mesh`, and `batch`. `set_key` preserves channels that were not specified.
`retime` scales keys and semantic events together unless `scaleKeys:false`.
Bind edits normally recompute mesh weights; pass `rebuildMesh:false` to preserve
hand-painted weights. Bone/key edits honor `locked` unless `force:true`.

## Demo and actual limits

The rig aligns with `dist/assets/hero.metadata.json`. Screen-side `_l` and `_r`
names describe the image, not anatomical left/right. The sword is a rigid child
of `hand_l`; the mesh region covering its long blade is entirely sword-weighted.
The initial idle is deliberately subtle. Attack, heavy, cast and hit clips contain
different editable key curves and timed gameplay events.

A single image has no paint behind occluded limbs and no independent layer draw
order. Large motions therefore reveal the limits of whole-image mesh deformation.
This engine does not reconstruct hidden surfaces, infer reliable anatomical
weights for arbitrary uploads, or provide production-ready attack animation from
one image. Automatic weights are a starting point for manual correction.

## Verification performed

Node syntax checking and deterministic math checks cover rest-pose identity,
parent/child rotation composition, local translations, weight normalization,
unweighted vertices, shortest-arc angles, loop seams, immutable edits, event
retiming, hierarchy-cycle rejection, exported document validation, finite samples
for every clip, and rigid sword weighting.

Cross-runtime fixture: root bind `(10,20)`, child bind `(20,20)`, each rotated +90°.
Bind vertex `(30,20)` becomes `(0,30)` with child weight 1 and `(5,35)` with equal
root/child weights. This fixture is shared with the Godot runtime agent.


## Editor revision motion-r3

The runtime schema remains version 2. The editor additionally stores rig chains, groundY, foot targets, animation phases, contactConstraints, contactConstraintsEnabled and derivedTracks. Retiming rescales phase times and contact-window boundaries along with keys and events.

kinematics.js provides two-bone planar IK and rebakeContacts. Leg and foot results are ordinary FK keys; Godot does not execute the editor solver. A constrained foot can only be edited directly after disabling its contact constraints. Root/body edits and AI candidates rebake the same contacts.

source-layers.js creates an original-size document with one source layer, one root and a static idle. splitLayerByPolygon partitions RGBA pixels into selected and remainder attachments, hides the original, retains all state mappings, and optionally creates a child bone. Existing static transforms and opacity are rasterized in bind coordinates before splitting. This is pixel partitioning, not semantic anatomy recognition or hidden-surface generation.

The historical 16-part template above describes the source atlas. Revised demo attachment counts can be larger when shoes or a hand are separated. Read actual bones and layers; never assume a fixed count in the runtime.

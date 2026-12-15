/* Atelier Motion — deterministic, dependency-free 2D preset runtime.
 * Bind coordinates are global canvas coordinates. Rotations are local deltas,
 * in degrees, with positive angles clockwise on the canvas.
 */

import { remapSkin } from './skin-weights.js';
import {copyScene} from './scene-copy.js';
import {applyTargets,bakeTargets,checkTargets} from './kinematics.js';
import {sampleMaterials,materialFrame} from './mesh-motion.js';
import {compileRuntimeClips} from './runtime-clips.js';
import {evaluateEffects,drawEffect,validateEffects,emitterDefaults,trailDefaults} from './fx.js';
import {meshGrid} from './fx-geometry.js';
import {sampleArcLayer,arcMesh,drawFxArc,drawFxMesh,fxComposite,fxQuad as quad,fxShader,sampleFxMaterial} from './fx-render.js';
import {fxDataDiagnostics,fxMaterialLinkDiagnostics,nestedFxDiagnostics} from './fx-diagnostics.js';
import {assertEditableNode,assertEditableLayer,assertCanRetime,assertCanChangeLoop,hasLockedTiming,isSceneInstance,validateSceneStructure,isSpatialNode,VALID_NODE_KINDS,hiddenNodeIds} from './scene-guards.js';
import {validateSceneCache} from './scene-cache.js';
import {EASING_TYPES,validCurve,evaluateEasing} from './easing.js';
import {validatePropertyAnimations,compileRateSchedule} from './property-animation.js';
import {getLayerAppearance,imageFrame,resolveImageLayer,sampleImageTracks,validateImageTracks,upsertImageKey,removeImageKey} from './image-tracks.js';
export {getLayerAppearance} from './image-tracks.js';
import {validateClipTracks,applyClipTracksToPose,evaluateClipTrackEffects,retimeClipTracks,rebuildTimedInstances} from './clip-track.js';
import {validateAnimationTransitionMetadata,resolveBoneMask} from './animation-blend.js';
import {surfaceFrame,sampleMeshMotion,surfaceVertices,layerDepth,validateMeshMotion,retimeMeshMotion,inAppearance,rigidParent,layerMask,wardrobeFrame,costumeAt} from './mesh-motion.js';

const DEG = Math.PI / 180;
const EPS = 1e-8;
const identity = () => [1, 0, 0, 1, 0, 0];
const finite = (n, fallback = 0) => Number.isFinite(Number(n)) ? Number(n) : fallback;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const clone = value => typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value));
// Avoid adding the duration to an already positive time. That extra addition
// can round an exact emission boundary down and lose its first burst/particle.
const mod = (n, m) => { const r=n%m;return r<0?r+m:r; };
const shortArc = (a, b) => mod(b - a + 180, 360) - 180;

export function multiplyMatrices(a, b) {
  return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
}

export function transformPoint(matrix, point) {
  return { x: matrix[0] * point.x + matrix[2] * point.y + matrix[4],
    y: matrix[1] * point.x + matrix[3] * point.y + matrix[5] };
}

/** Invert a finite 2D affine matrix. Used by editor placement and skin spaces. */
export function inverseMatrix(matrix) {
  const [a,b,c,d,x,y]=matrix,det=a*d-b*c;
  if(!matrix.every(Number.isFinite)||!Number.isFinite(det)||det===0)
    throw Error('节点变换不可逆，请检查缩放。');
  return [d/det,-b/det,-c/det,a/det,(c*y-d*x)/det,(b*x-a*y)/det];
}

function pivotMatrix(node,value={},basis=null) {
  const rad=finite(value.rotation)*DEG,c=Math.cos(rad),s=Math.sin(rad);
  const x=finite(node.x),y=finite(node.y),sx=(value.sx??1)*(basis?.[2]??1),sy=(value.sy??1)*(basis?.[1]??1)*(basis?.[3]??1);
  const shear=basis?.[0]??0,b=c*shear-s*sy,d=s*shear+c*sy;
  return [c*sx,s*sx,b,d,x+finite(value.x)-c*sx*x-b*y,y+finite(value.y)-s*sx*x-d*y];
}

/** Persistent setup is independent of animation keys and editor-only placement. */
export function getSetupMatrix(node) { return isSpatialNode(node)?pivotMatrix(node,node?.setupTransform):identity(); }

const skinMatrixContexts=new WeakMap();

// Version 2 node channels are optional. Keep old authored poses sparse, so
// editing a purely rigid clip never adds channels or implicit identity keys.
const nodeChannels = ['sx','sy','opacity'];
export const poseFields=['x','y','rotation',...nodeChannels];
export function keyedFields(point){return point.channels??poseFields.filter(field=>Object.hasOwn(point,field));}
// Older whole-pose keys also supply neutral values between authored keys.
// A field key contributes only to its own curves, even when the key stores
// a snapshot of other values for use in earlier editors.
function splitFields(keys){
  if(!keys.some(key=>key.channels))return null;
  return poseFields.map(field=>[field,keys.filter(k=>!k.channels||k.channels.includes(field)).map(k=>k.fieldEasing?.[field]?{...k,...k.fieldEasing[field]}:k)]);
}
function sampleFields(split,time,duration,loop,mesh){
  const pose={rotation:0,x:0,y:0};
  for(const [field,points] of split){
    if(!points.length)continue;
    const value=sampleSortedTrack(points,time,duration,loop,mesh)[field];
    if(value!==undefined)pose[field]=value;
  }
  return pose;
}
function sampleTrack(keys, time, duration, loop, ordered=false) {
  if (!keys?.length) return { rotation: 0, x: 0, y: 0 };
  const sorted = ordered ? keys : [...keys].sort((a, b) => a.time - b.time);
  const split=splitFields(sorted);
  if(split)return sampleFields(split,time,duration,loop,ordered);
  return sampleSortedTrack(sorted, time, duration, loop, ordered);
}
function sampleSortedTrack(sorted, time, duration, loop, meshMotion) {
  const value = k => {
    const v = { rotation: finite(k.rotation), x: finite(k.x), y: finite(k.y) };
    for (const property of nodeChannels) if (k[property] !== undefined) v[property] = k[property];
    return v;
  };
  if (sorted.length === 1) return value(sorted[0]);
  let left = sorted[0], right = sorted[sorted.length - 1], t = time;
  // Use the same boundary as attachment and draw-order sampling. For example
  // 2.3 / 3 and 23 / 30 can round to opposite sides of the same stepped key.
  const searchTime=meshMotion?t+1e-9:t;
  if (searchTime < sorted[0].time) {
    if (!loop) return value(sorted[0]);
    left = { ...sorted[sorted.length - 1], time: sorted[sorted.length - 1].time - duration };
    right = sorted[0];
  } else if (searchTime >= sorted[sorted.length - 1].time) {
    if (!loop || t <= sorted[sorted.length - 1].time) return value(sorted[sorted.length - 1]);
    left = sorted[sorted.length - 1];
    right = { ...sorted[0], time: sorted[0].time + duration };
  } else {
    let lo=0,hi=sorted.length-1;
    while(hi-lo>1){
      const mid=(lo+hi)>>>1;
      if(sorted[mid].time<=searchTime)lo=mid;else hi=mid;
    }
    left=sorted[lo];right=sorted[hi];
  }
  const span = right.time - left.time;
  let u = span > EPS ? clamp((t - left.time) / span, 0, 1) : 0;
  u = evaluateEasing(left,u);
  const a = value(left), b = value(right);
  const result = { rotation: a.rotation + shortArc(a.rotation, b.rotation) * u,
    x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
  for (const property of nodeChannels) {
    if (a[property] === undefined && b[property] === undefined) continue;
    const from = a[property] ?? 1, to = b[property] ?? 1;
    result[property] = from + (to-from) * u;
  }
  return result;
}

// A curve needs just one local transform. A linked clip can replace the
// sampled transform, so keep the full pose evaluator in that case.
export function createTrackSampler(project, animation, id) {
  if(animation.ikTargets)return time=>samplePose(project,animation,time)[id];
  if (Object.keys(animation.clipTracks || {}).length || Object.keys(project.sceneLibrary || {}).length) return time => samplePose(project, animation, time)[id];
  const keys = [...(animation.tracks?.[id] || [])].sort((a,b) => a.time-b.time);
  if (!keys.length) return () => ({rotation:0, x:0, y:0});
  const duration = Math.max(EPS, finite(animation.duration, 1));
  const split=splitFields(keys);
  return time => (split?sampleFields:sampleSortedTrack)(split||keys, animation.loop ? mod(finite(time), duration) : clamp(finite(time), 0, duration),
    duration, animation.loop, animation.meshMotion);
}

const fxPose=Symbol('effect material time');
function resolveFxLayer(project,layer,pose,appearance){
  const resolved=resolveImageLayer(project,layer,pose,appearance);
  const sample=pose?.[fxPose];
  const child=pose?.[surfaceFrame]?.linked?.get(layer.id)?.fx;
  if(resolved.fxArc&&child)return sampleArcLayer(resolved,{fxKeys:{['layer:'+layer.id]:child.keys}},child.time);
  return resolved.fxArc&&sample?sampleArcLayer(resolved,sample.animation,sample.time):resolved;
}
export function samplePose(project, animationId, time = 0, options = null) {
  const animation = typeof animationId === 'object' ? animationId : project.animations?.find(a => a.id === animationId);
  const duration = Math.max(EPS, finite(animation?.duration, 1));
  const t = animation?.loop ? mod(finite(time), duration) : clamp(finite(time), 0, duration);
  // Imported mesh clips have dense, time-ordered tracks, checked at load.
  const hidden=hiddenNodeIds(project);
  const hiddenLayers=hidden.size&&(animation?.meshMotion||animation?.imageTracks)?new Set((project.layers||[]).filter(l=>hidden.has(l.bone)).map(l=>l.id)):null;
  const basePose = Object.fromEntries((project.bones || []).filter(b=>isSpatialNode(b)&&!hidden.has(b.id)).map(b => [b.id,
    sampleTrack(animation?.tracks?.[b.id], t, duration, Boolean(animation?.loop),Boolean(animation?.meshMotion))]));
  const costume=costumeAt(animation,t);
  if(costume)basePose[wardrobeFrame]=costume;
  if(animation?.meshMotion)basePose[surfaceFrame]=sampleMeshMotion(animation.meshMotion,t,hidden,hiddenLayers,costume);
  if(animation?.imageTracks)sampleImageTracks(animation,t,basePose,hiddenLayers);
  if(animation&&(project.fxMaterials||animation.fxKeys))basePose[fxPose]={animation,time:t};
  sampleMaterials(project,animation,t,basePose);
  if (animation?.clipTracks || project.sceneLibrary) {
    applyClipTracksToPose(project, animation, t, basePose, {
      samplePoseFn: samplePose,
      runtime: options?.clipRuntime || null
    });
  }
  if(animation?.ikTargets)applyTargets(project,animation,t,basePose,hidden);
  return basePose;
}

// Optional output map keeps alpha propagation in the same topological pass
// as the transforms. A skinned sprite inherits alpha from its owning node,
// irrespective of the mix of bones influencing individual vertices.
export function computeBoneMatrices(project, pose = {}, opacity = null) {
  return computeMatrices(project,pose,opacity);
}

// External skin influences still need a neutral matrix when their branch is off.
const hiddenMatrix=Object.freeze([1,0,0,1,0,0]);
export const isHiddenTransform=(matrices,id)=>matrices[id]===hiddenMatrix;
function computeMatrices(project,pose,opacity=null,skipSetup=null) {
  const matrices = Object.create(null);
  const bones = new Map((project.bones || []).map(b => [b.id, b]));
  const frame=pose[surfaceFrame];
  if(frame)matrices[surfaceFrame]=frame;
  const visiting = new Set();
  function solve(id) {
    if (matrices[id]) return matrices[id];
    const bone = bones.get(id);
    if (!bone) return identity();
    if (visiting.has(id)) throw new Error(`Bone hierarchy cycle at ${id}`);
    visiting.add(id);
    // Still visit the logical parent to detect malformed hierarchy cycles.
    const parent=bone.parent?solve(bone.parent):identity();
    if(bone.hidden||parent===hiddenMatrix){
      matrices[id]=hiddenMatrix;if(opacity)opacity[id]=0;
      visiting.delete(id);return hiddenMatrix;
    }
    if(!isSpatialNode(bone)){
      matrices[id]=identity();if(opacity)opacity[id]=1;
      visiting.delete(id);return matrices[id];
    }
    const p = pose[id] || {};
    let local=pivotMatrix(bone,p,frame?.basis.get(id));
    if(bone.setupTransform&&!skipSetup?.has(id))local=multiplyMatrices(getSetupMatrix(bone),local);
    matrices[id] = multiplyMatrices(bone.rigidParent?rigidParent(parent,bone):parent, local);
    if (opacity) opacity[id] = (bone.parent ? opacity[bone.parent] ?? 1 : 1) * (p.opacity ?? 1);
    visiting.delete(id);
    return matrices[id];
  }
  for (const bone of project.bones || []) solve(bone.id);
  if(!skipSetup&&project.bones?.some(node=>node.setupTransform))
    skinMatrixContexts.set(matrices,{project,pose,bones,owners:new Map(),paths:new Map()});
  return matrices;
}

// A skinned image belongs to its scene branch even when some weights refer to
// bones outside that branch. Apply the owner's setup path exactly once around
// the weighted deformation. For wholly internal weights this is algebraically
// identical to the ordinary matrices. Animation channels remain unchanged.
function skinMatricesForOwner(matrices,ownerId) {
  const context=skinMatrixContexts.get(matrices);
  if(!context)return matrices;
  if(context.owners.has(ownerId))return context.owners.get(ownerId);
  const skip=new Set();let cursor=context.bones.get(ownerId),placedId;
  while(isSpatialNode(cursor)){if(cursor.setupTransform){placedId??=cursor.id;skip.add(cursor.id);}cursor=context.bones.get(cursor.parent);}
  if(!skip.size){context.owners.set(ownerId,matrices);return matrices;}
  const key=[...skip].sort().join('\u0000');
  if(context.paths.has(key)){const result=context.paths.get(key);context.owners.set(ownerId,result);return result;}
  const unplaced=computeMatrices(context.project,context.pose,null,skip);
  // Descendants below the last placed ancestor share one correction, even
  // when they have distinct animation tracks. Reuse it for the whole branch.
  const correction=multiplyMatrices(matrices[placedId],inverseMatrix(unplaced[placedId]));
  const result=Object.fromEntries(Object.entries(unplaced).map(([id,matrix])=>[id,multiplyMatrices(correction,matrix)]));
  context.paths.set(key,result);context.owners.set(ownerId,result);return result;
}

export function nodeOpacity(project, pose, id) {
  const opacity = Object.create(null);
  computeBoneMatrices(project, pose || {}, opacity);
  return opacity[id] ?? 1;
}

// Effects are evaluated from authored time, never from elapsed browser frames.
// A missing animation produces an empty frame so bind-pose tools stay clean.
// One effect frame may request hundreds of past socket poses. A plain
// transform hierarchy only needs emitter/trail ancestors. Keep IK, linked
// clocks, mesh bases and external pose providers on the general evaluator.
function effectHierarchy(project,animation,duration){
  const nodes=new Map(project.bones.map(b=>[b.id,b])),required=new Set();
  for(const id of Object.keys(animation.effects||{})){
    for(let node=nodes.get(id);node&&!required.has(node.id);node=nodes.get(node.parent))required.add(node.id);
  }
  const bones=project.bones.filter(b=>required.has(b.id)),subset={bones};
  const tracks=[];
  for(const node of bones){
    const keys=animation.tracks?.[node.id];
    if(!keys?.length||!isSpatialNode(node))continue;
    const sorted=[...keys].sort((a,b)=>a.time-b.time);
    tracks.push({id:node.id,sorted,split:splitFields(sorted)});
  }
  const loop=!!animation.loop;
  return at=>{
    const pose=Object.create(null),opacity=Object.create(null);
    const t=loop?mod(finite(at),duration):clamp(finite(at),0,duration);
    for(const {id,sorted,split} of tracks)pose[id]=split?
      sampleFields(split,t,duration,loop,false):sampleSortedTrack(sorted,t,duration,loop,false);
    return {matrices:computeBoneMatrices(subset,pose,opacity),opacity};
  };
}

export function sampleEffects(project,animationId,time=0,options=null){
  const animation=typeof animationId==='object'?animationId:project.animations?.find(a=>a.id===animationId);
  const duration=Math.max(EPS,finite(animation?.duration,1));
  const t=animation?.loop?mod(finite(time),duration):clamp(finite(time),0,duration);
  const playback=options?.effectPlayback,poses=new Map(),budget={points:0,particles:0,hidden:hiddenNodeIds(project),
    emissionEnd:options?.effectEmissionEnd,seed:options?.effectSeed};
  // An optional host trajectory is expressed in the outside canvas. Keep
  // effect samples in the same current asset coordinates as the other layers.
  const worldAt=options?.effectWorldTransformAt,currentWorld=worldAt?.(t);
  const determinant=currentWorld?currentWorld[0]*currentWorld[3]-currentWorld[1]*currentWorld[2]:0;
  const fromWorld=Math.abs(determinant)>1e-9?inverseMatrix(currentWorld):null;
  const projectWorld=fromWorld?matrix=>multiplyMatrices(fromWorld,matrix):null;
  if(playback?.stopped)return playback.finish({time:t,particles:[],ribbons:[],bounds:null,truncated:false},budget.hidden,projectWorld);
  const simple=animation?.effects&&!animation.clipTracks&&!project.sceneLibrary&&!animation.ikTargets&&
    !animation.meshMotion&&!options?.effectPoseAt;
  let hierarchy;
  const evaluateAt=at=>{
    if(!poses.has(at)){
      let opacity,matrices;
      if(simple){
        hierarchy??=effectHierarchy(project,animation,duration);
        ({opacity,matrices}=hierarchy(at));
      }else{
        const pose=options?.effectPoseAt?.(at)??samplePose(project,animation,at,options);
        opacity=Object.create(null);matrices=computeBoneMatrices(project,pose,opacity);
      }
      const transform=options?.effectTransformAt?.(at);
      if(transform)for(const id of Object.keys(matrices))if(matrices[id]!==hiddenMatrix)matrices[id]=multiplyMatrices(transform,matrices[id]);
      poses.set(at,{matrices,opacity,world:fromWorld?worldAt(at):null});
    }
    return poses.get(at);
  };
  budget.projectWorld=projectWorld;
  budget.toWorld=multiplyMatrices;
  const evaluateEffectsFn=(...args)=>evaluateEffects(...args,budget);
  const frame=evaluateEffectsFn(project,animation,t,evaluateAt,playback,null);
  if(animation?.clipTracks||project.sceneLibrary){
    const children=evaluateClipTrackEffects(project,animation,t,{evaluateAt,evaluateEffectsFn,playback,runtime:options?.clipRuntime,
      emissionEnd:options?.effectEmissionEnd});
    for(const child of children){
      frame.particles.push(...child.particles);frame.ribbons.push(...child.ribbons);
      frame.truncated||=child.truncated;
      const a=frame.bounds,b=child.bounds;
      if(!b)continue;
      if(!a){frame.bounds=b;continue;}
      const minX=Math.min(a.minX,b.minX),minY=Math.min(a.minY,b.minY),maxX=Math.max(a.maxX,b.maxX),maxY=Math.max(a.maxY,b.maxY);
      frame.bounds={minX,minY,maxX,maxY,x:minX,y:minY,width:maxX-minX,height:maxY-minY};
    }
  }
  return playback?playback.finish(frame,budget.hidden,projectWorld):frame;
}

export function getBoneWorld(project, pose, id, matrices = null) {
  const bone = project.bones?.find(b => b.id === id);
  if (!isSpatialNode(bone)) return null;
  const matrix = (matrices ?? computeBoneMatrices(project, pose))[id];
  if(matrix===hiddenMatrix)return null;
  const start = transformPoint(matrix, bone);
  const tip = transformPoint(matrix, { x: bone.tipX, y: bone.tipY });
  return { id, ...start, tipX: tip.x, tipY: tip.y,
    rotation: Math.atan2(tip.y - start.y, tip.x - start.x) / DEG, matrix };
}

export function getLayerTextureId(project, layer, appearance = project.appearance || 'normal') {
  const context=getLayerAppearance(project,layer,appearance),catalog=context.catalog;appearance=context.id;
  return layer.textureOverrides?.[appearance] ||
    (layer.appearanceLinked !== false ? catalog?.[appearance]?.texture : null) || layer.texture || 'normal';
}

function layerMatrix(layer, boneMatrix) {
  const angle = finite(layer.rotation) * DEG, c = Math.cos(angle), s = Math.sin(angle);
  const halfW = layer.width / 2, halfH = layer.height / 2;
  return multiplyMatrices(boneMatrix || identity(), [c, s, -s, c,
    layer.x + halfW - c * halfW + s * halfH, layer.y + halfH - s * halfW - c * halfH]);
}

export function getLayerMatrix(project, pose = {}, layerOrId, matrices = null) {
  const layer = typeof layerOrId === 'string' ? project.layers?.find(item => item.id === layerOrId) : layerOrId;
  if (!layer) return null;
  return layerMatrix(resolveFxLayer(project,layer,pose), (matrices ?? computeBoneMatrices(project, pose || {}))[layer.bone]);
}

// Layer skins use a normalized, row-major grid. Geometry follows edits to the
// layer rectangle, its static rotation and the artwork atlas independently.
const gridCache = new Map();
function gridFor({cols,rows}) {
  const code = cols * 32 + rows;
  if (gridCache.has(code)) return gridCache.get(code);
  const uv = [], triangles = [], outline = [], stride = cols+1, bottom = rows*stride;
  for (let row=0; row<=rows; row++) for (let col=0; col<=cols; col++) {
    uv.push({x:col/cols, y:row/rows});
    if (row===rows || col===cols) continue;
    const i = row*stride+col;
    triangles.push(Object.freeze([i,i+1,i+stride+1]), Object.freeze([i,i+stride+1,i+stride]));
  }
  for (let col=0; col<cols; col++) outline.push(col);
  for (let row=0; row<rows; row++) outline.push(row*stride+cols);
  for (let col=cols; col>0; col--) outline.push(bottom+col);
  for (let row=rows; row>0; row--) outline.push(row*stride);
  const grid = {uv,triangles:Object.freeze(triangles),outline,corners:[0,cols,bottom+cols,bottom]};
  gridCache.set(code,grid);
  return grid;
}

export function getLayerTriangles(skin) {
  return gridFor(skin).triangles;
}

function layerVertices(layer, matrices, project, corners=false) {
  const {width,height,skin} = layer;
  if(layer.surface){
    const slot=project.bones.find(b=>b.id===layer.bone);
    const owner=matrices[slot.id],parent=matrices[slot.parent];
    const delta=owner.every((v,i)=>v===parent[i])?null:multiplyMatrices(owner,inverseMatrix(parent));
    return surfaceVertices(layer,matrices,matrices[surfaceFrame],delta);
  }
  if (!skin) {
    const matrix = layerMatrix(layer,matrices[layer.bone]);
    if(layer.fxMesh&&!corners)return layer.fxMesh.vertices.map(p=>transformPoint(matrix,p));
    if(layer.fxArc&&!corners)return arcMesh(layer.fxArc).points.map(p=>transformPoint(matrix,p));
    return [{x:0,y:0},{x:width,y:0},{x:width,y:height},{x:0,y:height}].map(p => transformPoint(matrix,p));
  }
  matrices=skinMatricesForOwner(matrices,layer.bone);
  const bind = layerMatrix(layer);
  return gridFor(skin).uv.map((uv,i) => {
    const point = transformPoint(bind,{x:uv.x*width,y:uv.y*height});
    let x=0, y=0;
    for (const {bone,weight} of skin.weights[i]) {
      const world = transformPoint(matrices[bone],point);
      x += world.x*weight;
      y += world.y*weight;
    }
    return {x,y};
  });
}

function selectVertices(project,pose,layerOrId,subset,matrices) {
  const layer = typeof layerOrId === 'string' ? project.layers?.find(item => item.id === layerOrId) : layerOrId;
  if (!layer) return [];
  matrices??=computeBoneMatrices(project,pose||{});
  if(matrices[layer.bone]===hiddenMatrix)return [];
  const resolved=resolveFxLayer(project,layer,pose);
  const vertices = layerVertices(resolved,matrices,project,subset==='corners');
  if(layer.surface&&subset)return vertices.slice(0,layer.surface.hull);
  if(resolved.fxArc&&subset==='outline')return arcMesh(resolved.fxArc).outline.map(i=>vertices[i]);
  return layer.skin && subset ? gridFor(layer.skin)[subset].map(i=>vertices[i]) : vertices;
}

// Batch callers can share the matrices computed for this exact pose.
export function getLayerVertices(project, pose = {}, layerOrId, matrices = null) {
  return selectVertices(project,pose,layerOrId,null,matrices);
}

export function getLayerCorners(project, pose = {}, layerOrId) {
  return selectVertices(project,pose,layerOrId,'corners');
}

export function getLayerOutline(project, pose = {}, layerOrId, matrices = null) {
  return selectVertices(project,pose,layerOrId,'outline',matrices);
}

export function collectBounds(project, pose = null, padding = 0) {
  let points;
  if (Array.isArray(project)) points = project;
  else if (project.renderMode === 'layers') {
    const opacity = Object.create(null), matrices = computeBoneMatrices(project, pose || {}, opacity);
    points = (project.layers || []).filter(layer => (pose?.[surfaceFrame]?.linked?.get(layer.id)?.visible??layer.visible !== false) && layerDepth(layer,pose,project.appearance)!==null && finite(layer.opacity,1) * (opacity[layer.bone] ?? 1) > 0)
      .flatMap(layer => layerVertices(resolveFxLayer(project,layer,pose),matrices,project));
  } else throw new Error('只支持当前格式的预设。');
  if (!points.length) {
    const width = project.canvas?.width || 1, height = project.canvas?.height || 1;
    return { x: 0, y: 0, width, height, minX: 0, minY: 0, maxX: width, maxY: height };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  minX -= padding; minY -= padding; maxX += padding; maxY += padding;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY, minX, minY, maxX, maxY };
}

function drawTriangle(ctx, image, source, dest, width, height, canvas, seam = .32) {
  const [a, b, c] = source, [p, q, r] = dest;
  const sx1 = b.x - a.x, sy1 = b.y - a.y, sx2 = c.x - a.x, sy2 = c.y - a.y;
  const det = sx1 * sy2 - sx2 * sy1;
  if (Math.abs(det) < EPS) return false;
  const dx1 = q.x - p.x, dy1 = q.y - p.y, dx2 = r.x - p.x, dy2 = r.y - p.y;
  const m0 = (dx1 * sy2 - dx2 * sy1) / det, m2 = (dx2 * sx1 - dx1 * sx2) / det;
  const m1 = (dy1 * sy2 - dy2 * sy1) / det, m3 = (dy2 * sx1 - dy1 * sx2) / det;
  const tx = p.x - m0 * a.x - m2 * a.y, ty = p.y - m1 * a.x - m3 * a.y;
  if (![m0, m1, m2, m3, tx, ty].every(Number.isFinite)) return false;
  const cx = (p.x + q.x + r.x) / 3, cy = (p.y + q.y + r.y) / 3;
  const expanded = dest.map(v => { const d = Math.hypot(v.x - cx, v.y - cy) || 1; return { x: v.x + (v.x - cx) / d * seam, y: v.y + (v.y - cy) / d * seam }; });
  ctx.save();
  ctx.beginPath(); ctx.moveTo(expanded[0].x, expanded[0].y); ctx.lineTo(expanded[1].x, expanded[1].y); ctx.lineTo(expanded[2].x, expanded[2].y); ctx.closePath(); ctx.clip();
  ctx.transform(m0, m1, m2, m3, tx, ty);
  // The source crop must cover the expanded clip as well as the original triangle.
  // Sampling the original PNG preserves its alpha at the character silhouette.
  const bleed = Math.max(1, seam * 3);
  const minX = Math.max(0, Math.min(a.x, b.x, c.x) - bleed), minY = Math.max(0, Math.min(a.y, b.y, c.y) - bleed);
  const maxX = Math.min(canvas.width, Math.max(a.x, b.x, c.x) + bleed), maxY = Math.min(canvas.height, Math.max(a.y, b.y, c.y) + bleed);
  ctx.drawImage(image, minX / canvas.width * width, minY / canvas.height * height,
    (maxX - minX) / canvas.width * width, (maxY - minY) / canvas.height * height,
    minX, minY, maxX - minX, maxY - minY);
  ctx.restore();
  return true;
}

function drawBoneOverlay(ctx, project, matrices, opts) {
  if (!opts.drawBones) return;
  const hidden = new Set(opts.hiddenBones || []), selected = opts.selectedBone || project.selectedBone;
  ctx.save(); ctx.lineWidth = opts.boneWidth || project.canvas.width * .002; ctx.lineCap = 'round';
  for (const bone of project.bones) {
    if (!isSpatialNode(bone) || matrices[bone.id]===hiddenMatrix || !inAppearance(bone,opts.appearance||project.appearance) || hidden.has(bone.id) || (bone.visible === false && !opts.showHiddenBones)) continue;
    const a = transformPoint(matrices[bone.id], bone), b = transformPoint(matrices[bone.id], { x: bone.tipX, y: bone.tipY });
    ctx.strokeStyle = bone.id === selected ? '#dbcbff' : 'rgba(170,149,223,.65)'; ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.beginPath(); ctx.arc(a.x, a.y, project.canvas.width * (bone.id === selected ? .006 : .004), 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

// Drawing each triangle with a separate antialiased Canvas2D clip leaves
// hairline cracks, or dark seams when translucent edges overlap. Rasterize
// into a shared tile in device pixels and composite each layer exactly once.
const skinImages = new WeakMap();
let skinTile;
function makeSurface(ctx,w,h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w,h);
  if (typeof document === 'undefined') return new ctx.canvas.constructor(w,h);
  const surface = document.createElement('canvas');
  surface.width=w; surface.height=h;
  return surface;
}
function skinPixels(ctx,image,x,y,w,h) {
  const key = [x,y,w,h].join(',');
  let cache = skinImages.get(image);
  if (!cache) skinImages.set(image,cache = new Map());
  if (cache.has(key)) return cache.get(key);
  const width=Math.max(1,Math.round(w)), height=Math.max(1,Math.round(h));
  const crop=makeSurface(ctx,width,height);
  const c=crop.getContext('2d',{willReadFrequently:true});
  c.drawImage(image,x,y,w,h,0,0,width,height);
  let data=null;
  try { data=c.getImageData(0,0,width,height).data; }
  catch (_) { /* Cross-origin readback blocked. Fallback uses the isolated crop. */ }
  const result={width,height,data,crop:data?null:crop};
  if (cache.size>=32) cache.delete(cache.keys().next().value);
  if (typeof image.getContext !== 'function') cache.set(key,result);
  return result;
}

function samplePixel(data,width,height,u,v,smooth,out,i) {
  const fx=clamp(u*width-.5,0,width-1), fy=clamp(v*height-.5,0,height-1);
  if (!smooth) {
    const a=(Math.round(fy)*width+Math.round(fx))*4;
    out[i]=data[a]; out[i+1]=data[a+1]; out[i+2]=data[a+2]; out[i+3]=data[a+3];
    return;
  }
  const x=fx|0, y=fy|0, dx=fx-x, dy=fy-y;
  const a=(y*width+x)*4, b=x+1<width?a+4:a, c=y+1<height?a+width*4:a, d=c+(b-a);
  // Interpolate premultiplied color to avoid fringes at transparent edges.
  const wa=(1-dx)*(1-dy)*data[a+3], wb=dx*(1-dy)*data[b+3];
  const wc=(1-dx)*dy*data[c+3], wd=dx*dy*data[d+3];
  const alpha=wa+wb+wc+wd;
  out[i+3]=alpha;
  if (alpha<=0) return;
  const inv=1/alpha;
  for (let ch=0;ch<3;ch++) out[i+ch]=(wa*data[a+ch]+wb*data[b+ch]+wc*data[c+ch]+wd*data[d+ch])*inv;
}

function drawSkin(ctx,grid,vertices,pixels,tint=null,material=null) {
  const {uv,triangles}=grid;
  const {width,height,data}=pixels;
  const m=ctx.getTransform();
  if (!data) {
    const source=uv.map(p=>({x:p.x*width,y:p.y*height}));
    const seam=1.65/Math.max(.01, Math.min(Math.hypot(m.a,m.b),Math.hypot(m.c,m.d)));
    for (const tri of triangles) drawTriangle(ctx,pixels.crop,tri.map(i=>source[i]),tri.map(i=>vertices[i]),width,height,pixels,seam);
    return;
  }
  const points=vertices.map(p=>({x:m.a*p.x+m.c*p.y+m.e,y:m.b*p.x+m.d*p.y+m.f}));
  const bounds=collectBounds(points);
  const left=Math.max(0,Math.floor(bounds.x)), top=Math.max(0,Math.floor(bounds.y));
  const w=Math.min(ctx.canvas.width,Math.ceil(bounds.maxX))-left;
  const h=Math.min(ctx.canvas.height,Math.ceil(bounds.maxY))-top;
  if (w<=0 || h<=0) return;
  const tw=Math.ceil(w/64)*64, th=Math.ceil(h/64)*64;
  if (!skinTile || skinTile.surface.width<tw || skinTile.surface.height<th || skinTile.surface.width*skinTile.surface.height>Math.max(4194304,tw*th*16)) {
    const growW=Math.max(tw,skinTile?.surface.width||0), growH=Math.max(th,skinTile?.surface.height||0);
    const reuse=growW*growH<=Math.max(4194304,tw*th*2);
    const surface=makeSurface(ctx,reuse?growW:tw,reuse?growH:th), g=surface.getContext('2d');
    skinTile={surface,g,frame:g.createImageData(surface.width,surface.height)};
  }
  const {surface,g,frame}=skinTile, stride=surface.width, out=frame.data, smooth=ctx.imageSmoothingEnabled;
  out.fill(0,0,stride*h*4);
  for (const [i,j,k] of triangles) {
    const p=points[i], q=points[j], r=points[k];
    const dx=q.x-p.x, dy=q.y-p.y, ex=r.x-p.x, ey=r.y-p.y, det=dx*ey-dy*ex;
    if (Math.abs(det)<EPS) continue;
    const minX=Math.max(left,Math.ceil(Math.min(p.x,q.x,r.x)-.5-EPS));
    const maxX=Math.min(left+w-1,Math.floor(Math.max(p.x,q.x,r.x)-.5+EPS));
    const minY=Math.max(top,Math.ceil(Math.min(p.y,q.y,r.y)-.5-EPS));
    const maxY=Math.min(top+h-1,Math.floor(Math.max(p.y,q.y,r.y)-.5+EPS));
    const a=uv[i], b=uv[j], c=uv[k], db=ey/det, dc=-dy/det;
    for (let y=minY;y<=maxY;y++) {
      let beta=(minX+.5-p.x)*db-(y+.5-p.y)*ex/det;
      let gamma=(minX+.5-p.x)*dc+(y+.5-p.y)*dx/det;
      let offset=((y-top)*stride+minX-left)*4;
      for (let x=minX;x<=maxX;x++,beta+=db,gamma+=dc,offset+=4) {
        if (beta<-EPS || gamma<-EPS || beta+gamma>1+EPS) continue;
        samplePixel(data,width,height,a.x+(b.x-a.x)*beta+(c.x-a.x)*gamma,
          a.y+(b.y-a.y)*beta+(c.y-a.y)*gamma,smooth,out,offset);
        if(tint)for(let ch=0;ch<3;ch++){
          const value=out[offset+ch];
          out[offset+ch]=value*tint[ch]+(255-value)*tint[ch+3];
        }
        if(material){
          const [red,green,blue,gray,flash,dissolve]=material;
          const lum=out[offset]*.2126+out[offset+1]*.7152+out[offset+2]*.0722;
          for(let ch=0;ch<3;ch++)out[offset+ch]=((1-gray)*out[offset+ch]+gray*lum)*(ch===0?red:ch===1?green:blue)*(1-flash)+255*flash;
          if(dissolve>0){
            const u=Math.floor((a.x+(b.x-a.x)*beta+(c.x-a.x)*gamma)*128),v=Math.floor((a.y+(b.y-a.y)*beta+(c.y-a.y)*gamma)*128);
            if(((u*37+v*73+u*v*17)%251+251)%251<dissolve*251)out[offset+3]=0;
          }
        }
      }
    }
  }
  g.putImageData(frame,0,0,0,0,w,h);
  ctx.setTransform(1,0,0,1,0,0);
  ctx.drawImage(surface,0,0,w,h,left,top,w,h);
}

// Undeformed regions, including rotated atlas crops, need only one affine
// draw. Keep arbitrary triangles on the shared rasterizer for seamless edges.
function drawRegion(ctx,image,grid,points,sx,sy,sw,sh){
  if(!grid?.region||points.length!==4)return false;
  const corners=[];
  for(const [i,{x,y}] of grid.uv.entries()){
    if(Math.abs(x-Math.round(x))>.0001||Math.abs(y-Math.round(y))>.0001)return false;
    corners[Math.round(x)+2*Math.round(y)]=points[i];
  }
  const [p,q,r,s]=corners;
  if(!p||!q||!r||!s||Math.hypot(p.x+s.x-r.x-q.x,p.y+s.y-r.y-q.y)>.001)return false;
  ctx.transform((q.x-p.x)/sw,(q.y-p.y)/sw,(r.x-p.x)/sh,(r.y-p.y)/sh,p.x,p.y);
  ctx.drawImage(image,sx,sy,sw,sh,0,0,sw,sh);
  return true;
}

function renderLayers(ctx, project, pose, opts) {
  const opacity = Object.create(null), matrices = computeBoneMatrices(project, pose, opacity), layerMatrices = Object.create(null);
  const appearance = pose?.[wardrobeFrame]?.appearance || opts.appearance || project.appearance || 'normal';
  const solo=opts.fxSolo;
  // A blank exposure hides the whole layer, even if its shader supplies color
  // and alpha from another texture. Material time still follows the clip.
  const images=pose[imageFrame];
  const layers = (project.layers || []).filter(l=>!images?.get(l.id)?.empty&&(!solo||solo.has(l.bone))&&(pose?.[surfaceFrame]?.linked?.get(l.id)?.visible??l.visible!==false)&&matrices[l.bone]!==hiddenMatrix).map((layer,index) => ({layer:resolveFxLayer(project,layer,pose,appearance),index,z:layerDepth(layer,pose,appearance),
      alpha:clamp(finite(layer.opacity,1) * (opacity[layer.bone] ?? 1),0,1)}))
    .filter(({alpha,z}) => z!==null && alpha > 0)
    .sort((a,b) => finite(a.z) - finite(b.z) || a.index - b.index);
  const vertices = [], missingTextures = new Set();
  const clip=opts.animationId===undefined?pose[fxPose]?.animation:typeof opts.animationId==='object'?opts.animationId:project.animations?.find(a=>a.id===opts.animationId);
  const time=opts.time===undefined?pose[fxPose]?.time??0:clip?.loop?mod(finite(opts.time),clip.duration):clip?clamp(finite(opts.time),0,clip.duration):finite(opts.time);
  const effects=opts.effects===false?null:opts.fxFrame||(opts.animationId!==undefined?sampleEffects(project,opts.animationId,opts.time??0,opts):null);
  const order=new Map(project.bones.map((n,i)=>[n.id,i]));
  const effectItems=effects?[...effects.particles,...effects.ribbons].filter(item=>!solo||solo.has(item.node)).sort((a,b)=>a.z-b.z||(order.get(a.node)??0)-(order.get(b.node)??0)):[];
  let effectIndex=0;
  let layersDrawn=0,trianglesDrawn=0,particlesDrawn=0,ribbonsDrawn=0;
  const effectShaders=new Map();
  const drawItem=item=>{
    const triangles=drawEffect(ctx,item,opts.textureImages,effectShaders,missingTextures);
    opts.fxUsage?.(item.node,Number(!item.quads),triangles,Number(Boolean(item.fx)&&triangles>0),false);
    if(item.quads)ribbonsDrawn++;else particlesDrawn++;
  };
  ctx.save(); ctx.globalAlpha *= clamp(finite(opts.opacity,1),0,1); ctx.imageSmoothingEnabled = opts.smoothing !== false;
  for (const {layer,alpha,z} of layers) {
    while(effectIndex<effectItems.length&&effectItems[effectIndex].z<z)drawItem(effectItems[effectIndex++]);
    const matrix = layerMatrix(layer,matrices[layer.bone]); layerMatrices[layer.id] = matrix;
    const points = layerVertices(layer,matrices,project);
    vertices.push(...points);
    const target='layer:'+layer.id;
    const childFx=pose?.[surfaceFrame]?.linked?.get(layer.id)?.fx;
    const fxTime=childFx?.time??time;
    const fxClip=childFx?{fxKeys:{[target]:childFx.keys}}:clip;
    const fx=layer.fxMesh||layer.fxMaterial||layer.fxInstance||(!layer.fxArc&&fxClip?.fxKeys?.[target])?
      sampleFxMaterial(project,layer.fxMaterial??{overrides:{color:layer.fxArc?.color}},fxClip,target,fxTime,layer.fxInstance):null;
    if(layer.fxArc){
      const mesh=arcMesh(layer.fxArc),mode=opts.fxDebug?.layerId===layer.id?opts.fxDebug.mode:null;
      ctx.save();ctx.globalAlpha*=alpha;
      if(fx&&ctx.globalCompositeOperation==='source-over')ctx.globalCompositeOperation=fxComposite(fx.blend);
      const shader=fx&&!mode?fxShader(ctx,opts.textureImages,fx,fxTime,{arc:true,missing:missingTextures}):null;
      const triangles=!fx||mode||shader?drawFxArc(ctx,layer.fxArc,mesh,points,mode,shader):0;
      opts.fxUsage?.(layer.id,0,triangles,Number(Boolean(shader)&&triangles>0),true);
      ctx.restore();layersDrawn++;trianglesDrawn+=mesh.triangles.length;
      continue;
    }
    const textureId = getLayerTextureId(project,layer,appearance), texture = project.textures?.[textureId], image = opts.textureImages?.[textureId];
    if (!fx?.mainTexture&&(!texture || !image || !(image.naturalWidth || image.width) || image.complete === false)) { missingTextures.add(textureId); continue; }
    const width = image?.naturalWidth || image?.width, height = image?.naturalHeight || image?.height;
    const scaleX = width / texture?.width, scaleY = height / texture?.height, rect = layer.rect;
    const sx=rect.x*scaleX, sy=rect.y*scaleY, sw=rect.width*scaleX, sh=rect.height*scaleY;
    ctx.save(); ctx.globalAlpha *= alpha;
    const mask=layerMask(layer,pose,matrices);
    if(mask){
      ctx.beginPath();for(const p of mask)ctx.lineTo(p.x,p.y);
      ctx.closePath();ctx.clip('evenodd');
    }
    if(ctx.globalCompositeOperation==='source-over'){
      if(fx)ctx.globalCompositeOperation=fxComposite(fx.blend);
      else if(layer.surface?.additive)ctx.globalCompositeOperation='lighter';
      else if(layer.surface?.blend)ctx.globalCompositeOperation=layer.surface.blend;
    }
    const material=pose[materialFrame]?.get(layer.id)??layer.material;
    const grid = (layer.fxMesh&&meshGrid(layer.fxMesh)) || layer.surface || (layer.skin && gridFor(layer.skin)) || ((material||fx)&&quad);
    // Preserve exact source pixels in bind pose, including during layer splits.
    let submitted;
    if(fx){
      const shade=fxShader(ctx,opts.textureImages,fx,fxTime,{texture:textureId,rect:[sx,sy,sw,sh],missing:missingTextures});
      submitted=shade?drawFxMesh(ctx,grid,points,shade):0;
      trianglesDrawn+=grid.triangles.length;
    }else if (!grid || !material&&!layer.surface&&points.every((p,i)=>{
      const uv=grid.uv[i], bind=transformPoint(matrix,{x:uv.x*layer.width,y:uv.y*layer.height});
      return Math.abs(p.x-bind.x)<EPS && Math.abs(p.y-bind.y)<EPS;
    })) {
      ctx.transform(...matrix);
      ctx.drawImage(image,sx,sy,sw,sh,0,0,layer.width,layer.height);
      submitted=2;
    } else {
      let tint=pose[surfaceFrame]?.tint?.get(layer.bone);
      if(grid.tint)tint=(tint||[1,1,1,0,0,0]).map((v,i)=>v*grid.tint[i%3]);
      if(material||tint||!drawRegion(ctx,image,grid,points,sx,sy,sw,sh))drawSkin(ctx,grid,points,skinPixels(ctx,image,sx,sy,sw,sh),tint,material);
      trianglesDrawn+=grid.triangles.length;
      submitted=grid.triangles.length;
    }
    opts.fxUsage?.(layer.id,0,submitted,Number(Boolean(fx)&&submitted>0),true);
    ctx.restore(); layersDrawn++;
    if (opts.wireframe) {
      ctx.save();ctx.strokeStyle=opts.wireColor || 'rgba(172,146,255,.4)';ctx.lineWidth=opts.wireWidth || .8;
      ctx.beginPath();
      for (const face of grid ? grid.triangles : [[0,1,2,3]]) {
        const first=points[face[0]];
        ctx.moveTo(first.x,first.y);
        for (let k=1;k<face.length;k++) ctx.lineTo(points[face[k]].x,points[face[k]].y);
        ctx.closePath();
      }
      ctx.stroke();ctx.restore();
    }
  }
  while(effectIndex<effectItems.length)drawItem(effectItems[effectIndex++]);
  ctx.restore(); drawBoneOverlay(ctx,project,matrices,opts);
  const boundsPoints=effects?.bounds?[...vertices,{x:effects.bounds.minX,y:effects.bounds.minY},{x:effects.bounds.maxX,y:effects.bounds.maxY}]:vertices;
  // A fully faded frame is valid and must export as transparent pixels.
  return {ready:(layersDrawn>0 || !layers.length) && missingTextures.size===0,layersDrawn,trianglesDrawn,vertices,matrices,layerMatrices,
    bounds:boundsPoints.length?collectBounds(boundsPoints):collectBounds(project,pose),appearance,effects,
    particlesDrawn,ribbonsDrawn,
    appearanceAvailable:layers.every(({layer}) => Boolean(layer.fxArc||project.textures?.[getLayerTextureId(project,layer,appearance)]?.src)),
    missingTextures:[...missingTextures]};
}

export function renderCharacter(ctx, project, pose = {}, image = null, opts = {}) {
  if(project?.version!==2 || project.renderMode!=='layers')throw new Error('只支持当前格式的预设；旧单图格式不能渲染。');
  return renderLayers(ctx,project,pose,opts);
}

// Adjacent baked keys can be closer than the edit tolerance. Prefer the
// exact authored time and modify only one key, including on deletion.
function poseKeyIndex(keys,time){
  const index=keys.findIndex(item=>item.time===time);
  return index>=0?index:keys.findIndex(item=>Math.abs(item.time-time)<1e-5);
}

export function applyEdit(project, edit) {
  if (!edit || typeof edit !== 'object') throw new Error('An edit object is required.');
  const out = copyScene(project);
  let rebuildTiming=false;
  function perform(e) {
    const type = e.type || e.op;
    if (type === 'batch') { for (const item of e.edits || e.operations || []) perform(item); return; }
    const boneId = e.boneId || e.bone || e.id;
    const animationId = e.animationId || e.animation;
    const bone = out.bones.find(b => b.id === boneId);
    const animation = out.animations.find(a => a.id === animationId);
    const requireAnimation = () => { if (!animation) throw new Error(`Unknown animation: ${animationId}`); return animation; };
    switch (type) {
      case 'update_bone': case 'set_bone': {
        if (!bone) throw new Error(`Unknown bone: ${boneId}`);
        assertEditableNode(out,bone);
        if (bone.locked && !e.force && (e.values || e.patch || e.changes)?.locked !== false) throw new Error(`Bone is locked: ${boneId}`);
        const patch = e.values || e.patch || e.changes || {};
        if(!bone.parent && ((Object.hasOwn(patch,'parent') && patch.parent!==null) || (Object.hasOwn(patch,'kind') && !VALID_NODE_KINDS.includes(patch.kind))))
          throw new Error('预设根节点必须保持无父级且为有效节点类型。');
        if(patch.kind!==undefined&&patch.kind!==bone.kind&&(patch.kind==='node'||bone.kind==='node'))
          throw new Error('Node 与 Node2D 的空间语义不同，请新建所需类型并调整父子层级。');
        if(!isSpatialNode(bone)&&['x','y','tipX','tipY','rotation','sx','sy','opacity','setupTransform'].some(key=>Object.hasOwn(patch,key)))
          throw new Error('Node 不包含变换，请选择 Node2D 或其派生节点。');
        if(patch.parent)assertEditableNode(out,patch.parent);
        if(isSceneInstance(bone)&&patch.kind!==undefined&&patch.kind!=='group')throw new Error('引用场景的根节点必须保留为分组。');
        for (const key of ['name', 'kind', 'parent', 'x', 'y', 'tipX', 'tipY', 'locked', 'visible','hidden']) if (key in patch) bone[key] = patch[key];
        break;
      }
      case 'set_key': case 'set_bone_key': {
        requireAnimation(); if (!bone) throw new Error(`Unknown bone: ${boneId}`);
        assertEditableNode(out,bone);
        if(!isSpatialNode(bone))throw new Error('Node 不接受姿势关键帧，请选择 Node2D 或其派生节点。');
        if (bone.locked && !e.force) throw new Error(`Bone is locked: ${boneId}`);
        const k = e.key || e.values || e;
        const time = clamp(finite(k.time ?? e.time), 0, animation.duration);
        const keys = animation.tracks[boneId] || (animation.tracks[boneId] = []);
        const index = poseKeyIndex(keys,time);
        if (k.channels!==undefined) {
          const fields=k.channels;
          if(!Array.isArray(fields)||!fields.length||new Set(fields).size!==fields.length||
             fields.some(field=>!poseFields.includes(field)||!Number.isFinite(k[field])))
            throw Error('请选择有效的变换通道和数值。');
          const values=Object.fromEntries(fields.map(field=>[field,k[field]]));
          if(index>=0){
            // Old whole-pose keys still supply their original neutral samples.
            const at=keys[index],same=keys.filter(key=>key.time===at.time);
            for(const field of fields){
              const key=same.find(k=>k.channels?.includes(field))??at;
              key[field]=values[field];
              if(key.channels&&!key.channels.includes(field))key.channels=[...key.channels,field];
            }
          }else{
            keys.push({time,...values,channels:[...fields],easing:'smooth'});
            keys.sort((a,b)=>a.time-b.time);
          }
          break;
        }
        const old = index >= 0 ? keys[index] : sampleTrack(keys, time, animation.duration, animation.loop);
        const next = { time, rotation: finite(k.rotation, old.rotation), x: finite(k.x, old.x), y: finite(k.y, old.y), easing: k.easing!==undefined?k.easing:old.easing??'smooth' };
        if(next.easing==='bezier'){const curve=Object.hasOwn(k,'curve')?k.curve:old.curve;if(curve!==undefined)next.curve=clone(curve);}
        else if(k.curve!==undefined&&k.easing===undefined)throw new Error('贝塞尔控制点需要使用贝塞尔插值。');
        for (const property of nodeChannels) {
          if (k[property] !== undefined) next[property] = k[property];
          else if (old[property] !== undefined) next[property] = old[property];
        }
        if(old.channels)next.channels=[...new Set([...old.channels,...poseFields.filter(field=>k[field]!==undefined)])];
        if(old.fieldEasing&&(!k.easing||k.easing===old.easing))next.fieldEasing=old.fieldEasing;
        if (index >= 0) keys[index] = next; else keys.push(next);
        keys.sort((a, b) => a.time - b.time); break;
      }
      case 'set_emitter': case 'set_trail': {
        requireAnimation();
        const kind=type==='set_emitter'?'emitter':'trail',defaults=kind==='emitter'?emitterDefaults:trailDefaults;
        if(!bone||bone.kind!==kind)throw new Error(`Expected ${kind} node: ${boneId}`);
        assertEditableNode(out,bone);
        if(bone.locked&&!e.force)throw new Error(`Node is locked: ${boneId}`);
        const patch=e.values;
        if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!Object.hasOwn(defaults,k)&&!(kind==='emitter'&&['particleLife','mesh','subEmitter','particleTrail'].includes(k))))throw new Error(`Invalid ${kind} patch.`);
        bone[kind]={...bone[kind],...clone(patch)};break;
      }
      case 'set_effect_window': {
        requireAnimation();
        if(!bone||!['emitter','trail'].includes(bone.kind))throw new Error(`Expected effect node: ${boneId}`);
        assertEditableNode(out,bone);
        if(bone.locked&&!e.force)throw new Error(`Node is locked: ${boneId}`);
        if(!Array.isArray(e.windows))throw new Error('Effect windows must be an array.');
        (animation.effects??={})[boneId]=clone(e.windows);break;
      }
      case 'set_image_key': case 'delete_image_key': {
        requireAnimation();
        const layer=typeof e.layerId==='string'&&assertEditableLayer(out,e.layerId);
        if(!layer||layer.locked||out.bones.find(b=>b.id===layer.bone)?.locked)throw Error('请选择未锁定的图片图层。');
        if(type==='set_image_key')upsertImageKey(animation,layer.id,e.key);
        else removeImageKey(animation,layer.id,e.time);
        break;
      }
      case 'delete_key': {
        requireAnimation(); const time = finite(e.time);
        assertEditableNode(out,bone);
        const keys=animation.tracks[boneId]||[],index=poseKeyIndex(keys,time);
        if(index>=0)keys.splice(index,1);
        break;
      }
      case 'retime': case 'set_duration': {
        requireAnimation(); const old = animation.duration, duration = clamp(finite(e.duration, old * finite(e.factor, 1)), .05, 120);
        if(duration!==old){
          assertCanRetime(out);
          if(e.scaleKeys!==false&&hasLockedTiming(out,animation))throw Error('动作包含锁定轨道，请先解锁再变速。');
          if(out.bones.some(isSceneInstance)){
            if(validateSceneCache(out).length&&!rebuildTiming)throw Error('引用缓存已改变，请先重新同步。');
            rebuildTiming=true;
          }
        }
        const factor = duration / old;
        if (e.scaleKeys !== false) {
          if(duration!==old&&rebuildTiming)retimeClipTracks(out,animation,t=>t*factor);
          retimeMeshMotion(animation,t=>t*factor);
          for (const keys of Object.values(animation.tracks)) for (const key of keys) key.time *= factor;
          for(const target of Object.values(animation.ikTargets||{}))for(const key of target.keys)key.time*=factor;
          for (const keys of Object.values(animation.imageTracks||{})) for (const key of keys) key.time *= factor;
          for(const lanes of Object.values(animation.fxKeys||{}))for(const keys of Object.values(lanes))for(const key of keys)key.time*=factor;
          for (const properties of Object.values(animation.propertyTracks||{})) for (const keys of Object.values(properties)) for (const key of keys) key.time *= factor;
          for (const event of animation.events || []) event.time *= factor;
          for (const phase of animation.phases || []) phase.time *= factor;
          for (const contact of animation.contactConstraints || []) { contact.start *= factor; contact.end *= factor; }
          for (const windows of Object.values(animation.effects||{})) for (const window of windows) {
            window.start*=factor;window.end*=factor;if(window.cutoff!==undefined)window.cutoff*=factor;
          }
        }
        animation.duration = duration; break;
      }
      case 'set_appearance': out.appearance = e.appearance || e.value || 'normal'; break;
      case 'set_appearance_asset': {
        const id = e.appearance || e.id; if (!out.appearances[id]) throw new Error(`Unknown appearance: ${id}`);
        out.appearances[id].src = e.src || null; break;
      }
      case 'set_asset': out.asset = { ...out.asset, ...(e.asset || e.values || { src: e.src }) }; break;
      case 'rename_animation': requireAnimation(); animation.name = String(e.name || animation.name); break;
      case 'set_loop': {
        requireAnimation();
        if(animation.loop!==Boolean(e.loop)){
          assertCanChangeLoop(out);
          if(out.bones.some(isSceneInstance)){
            if(!rebuildTiming&&validateSceneCache(out).length)throw Error('引用缓存已改变，请先重新同步。');
            rebuildTiming=true;
          }
          animation.loop=Boolean(e.loop);
        }
        break;
      }
      case 'set_event': {
        requireAnimation(); const event = { time: clamp(finite(e.time), 0, animation.duration), name: String(e.name || 'event') };
        const index = (animation.events || []).findIndex(item => item.name === event.name && Math.abs(item.time - (e.oldTime ?? event.time)) < 1e-5);
        if (!animation.events) animation.events = [];
        if (index >= 0) animation.events[index] = event; else animation.events.push(event);
        animation.events.sort((a, b) => a.time - b.time); break;
      }
      case 'select_bone': out.selectedBone = boneId; break;
      case 'rebuild_mesh': throw new Error('请在图片附件上编辑蒙皮，整体图片网格命令已移除。');
      case 'update_layer': case 'reorder_layer': case 'set_layer_texture': {
        const layerId = e.layerId || e.layer || e.id, layer = out.layers?.find(item => item.id === layerId);
        if (!layer) throw new Error(`Unknown layer: ${layerId}`);
        assertEditableLayer(out,layer);
        const patch = e.values || e.patch || e.changes || {};
        if(patch.bone)assertEditableNode(out,patch.bone);
        if (layer.locked && !e.force && !(type === 'update_layer' && patch.locked === false)) throw new Error(`Layer is locked: ${layerId}`);
        if (type === 'update_layer') {
          if (layer.skin && !('skin' in patch) && patch.bone && layer.bone !== patch.bone) {
            layer.skin=remapSkin(layer.skin,layer.bone,patch.bone);
          }
          for (const key of ['name','bone','z','visible','locked','texture','x','y','width','height','rotation','opacity','appearanceLinked','textureOverrides']) if (key in patch) layer[key] = clone(patch[key]);
          if ('skin' in patch) {
            if (patch.skin === null) delete layer.skin;
            else layer.skin = clone(patch.skin);
          }
          if (patch.rect) layer.rect = {...layer.rect,...clone(patch.rect)};
        } else if (type === 'reorder_layer') {
          if (Number.isFinite(e.z)) layer.z = e.z;
          else {
            if (!Number.isInteger(e.index)) throw new Error('Layer reordering requires a numeric z or integer index.');
            const others = out.layers.filter(item => item !== layer).sort((a,b) => a.z-b.z);
            const index = clamp(e.index,0,others.length), before = others[index-1], after = others[index];
            layer.z = before && after ? (before.z+after.z)/2 : before ? before.z+1 : after ? after.z-1 : 0;
            others.splice(index,0,layer); out.layers = others;
          }
        } else {
          if (!out.textures?.[e.texture]) throw new Error(`Unknown texture: ${e.texture}`);
          if (e.appearance) layer.textureOverrides = {...layer.textureOverrides,[e.appearance]:e.texture};
          else layer.texture = e.texture;
          if (typeof e.appearanceLinked === 'boolean') layer.appearanceLinked = e.appearanceLinked;
        }
        break;
      }
      default: throw new Error(`Unsupported edit: ${type}`);
    }
  }
  perform(edit);
  if(rebuildTiming)rebuildTimedInstances(out);
  const errors = validateProject(out);
  if (errors.length) throw new Error(errors.slice(0, 4).join('\n'));
  return out;
}

function validSkin(skin,ids) {
  if (!skin || typeof skin !== 'object' || Array.isArray(skin)) return false;
  const {cols,rows,weights} = skin;
  if (![cols,rows].every(n => Number.isInteger(n) && n>=2 && n<=16)) return false;
  if (!Array.isArray(weights) || weights.length !== (cols+1)*(rows+1)) return false;
  for (const influences of weights) {
    if (!Array.isArray(influences) || influences.length<1 || influences.length>4) return false;
    const seen = new Set();
    let sum=0;
    for (const influence of influences) {
      if (!influence || typeof influence !== 'object' || Array.isArray(influence)) return false;
      const {bone,weight} = influence;
      if (typeof bone !== 'string' || !ids.has(bone) || seen.has(bone)) return false;
      if (!Number.isFinite(weight) || weight<=0 || weight>1) return false;
      seen.add(bone);
      sum+=weight;
    }
    if (Math.abs(sum-1)>0.0001) return false;
  }
  return true;
}

const invalidChannel = (value, min, max) => value !== undefined &&
  (!Number.isFinite(value) || value < min || value > max);

export function validateProject(project) {
  const errors = [];
  if (!project || typeof project !== 'object' || Array.isArray(project)) return ['Project must be an object.'];
  if (Object.hasOwn(project,'assetType')) errors.push('预设用途必须由根节点 preset.type 声明，顶层 assetType 已移除。');
  if (project.format !== 'atelier-motion') errors.push('Unsupported project format.');
  if (project.version !== 2 || project.renderMode !== 'layers') errors.push('只支持当前预设格式 version 2 / layers，旧工程不再兼容。');
  if (!Number.isFinite(project.canvas?.width) || !Number.isFinite(project.canvas?.height) || project.canvas.width <= 0 || project.canvas.height <= 0) errors.push('Canvas dimensions must be positive finite numbers.');
  if (!Array.isArray(project.bones) || !project.bones.length) return [...errors, '预设需要一个根节点。'];
  const roots=project.bones.filter(node=>node&&!node.parent);
  if(roots.length!==1) errors.push('预设必须有且仅有一个根节点。');
  else if(!VALID_NODE_KINDS.includes(roots[0].kind)||!['character','effect','scene','generic'].includes(roots[0].preset?.type))
    errors.push('预设根必须是有效的节点类型，并由 preset.type 声明用途。');
  const nodes = new Map();
  for (const bone of project.bones) {
    if (!bone || typeof bone !== 'object') { errors.push('Invalid bone record.'); continue; }
    if (!VALID_NODE_KINDS.includes(bone.kind)) errors.push(`Invalid node kind: ${bone.id}`);
    if(bone.hidden!==undefined&&typeof bone.hidden!=='boolean')errors.push(`节点隐藏状态无效：${bone.id}`);
    if(bone.preset!==undefined&&(!VALID_NODE_KINDS.includes(bone.kind)||!['character','effect','scene','generic'].includes(bone.preset?.type))) errors.push(`Invalid preset declaration: ${bone.id}`);
    if(bone.preset?.placementOrigin!==undefined&&(bone.parent||bone.preset.placementOrigin!=='zero'))errors.push(`无法识别「${bone.name||bone.id}」的场景放置原点。请使用支持该原点的编辑器打开。`);
    if(bone.kind==='node'&&['x','y','tipX','tipY','rotation','sx','sy','opacity','setupTransform','editorPlacement','emitter','trail','skin','mesh'].some(key=>Object.hasOwn(bone,key)))
      errors.push(`Node ${bone.id} cannot contain spatial, mesh or effect fields.`);
    if(bone.setupTransform!==undefined){
      const setup=bone.setupTransform;
      if(!setup||typeof setup!=='object'||Array.isArray(setup)||
        Object.keys(setup).some(key=>!['x','y','rotation','sx','sy'].includes(key))||
        ['x','y','rotation'].some(key=>setup[key]!==undefined&&!Number.isFinite(setup[key]))||
        ['sx','sy'].some(key=>setup[key]!==undefined&&(!Number.isFinite(setup[key])||setup[key]<.001||setup[key]>100)))
        errors.push(`Invalid setup transform: ${bone.id}`);
    }
    if(bone.editorPlacement!==undefined){
      const placement=bone.editorPlacement;
      if(bone.kind!=='group'||!placement||typeof placement!=='object'||Array.isArray(placement)||
        ['x','y','rotation'].some(key=>!Number.isFinite(placement[key]))||
        ['sx','sy'].some(key=>!Number.isFinite(placement[key])||placement[key]<.001||placement[key]>100)||
        !Number.isFinite(placement.opacity)||placement.opacity<0||placement.opacity>1)errors.push(`Invalid editor placement: ${bone.id}`);
    }
    if (!bone.id || nodes.has(bone.id)) errors.push(`Duplicate or missing bone id: ${bone.id}`);
    nodes.set(bone.id,bone);
    if(bone.kind!=='node')for (const key of ['x', 'y', 'tipX', 'tipY']) if (!Number.isFinite(bone[key])) errors.push(`Invalid ${key} for ${bone.id}.`);
  }
  for (const bone of project.bones) if (bone?.parent && !nodes.has(bone.parent)) errors.push(`Missing parent ${bone.parent} for ${bone.id}.`);
  try { computeBoneMatrices(project, {}); } catch (error) { errors.push(error.message); }
  const animIds = new Set();
  if (!Array.isArray(project.animations)||!project.animations.length) errors.push('预设至少需要一个动作；静态预设可使用不含关键帧的空动作。');
  for (const animation of Array.isArray(project.animations) ? project.animations : []) {
    if (!animation || typeof animation !== 'object') { errors.push('Invalid animation record.'); continue; }
    if (!animation.id || animIds.has(animation.id)) errors.push(`Duplicate animation: ${animation.id}`);
    animIds.add(animation.id);
    if(animation.ikTargets!==undefined)errors.push(...checkTargets(project,animation,nodes));
    if (!Number.isFinite(animation.duration) || animation.duration <= 0) errors.push(`Invalid duration: ${animation.id}`);
    for (const [id, keys] of Object.entries(animation.tracks || {})) {
      if (!nodes.has(id)) errors.push(`Animation ${animation.id} references missing bone ${id}.`);
      else if(!isSpatialNode(nodes.get(id)))errors.push(`Node ${id} cannot have a pose track: ${animation.id}.`);
      if (!Array.isArray(keys)) { errors.push(`Invalid track: ${animation.id}/${id}`); continue; }
      let previous = -Infinity;
      for (const key of keys) {
        if (!key || typeof key !== 'object') { errors.push(`Invalid key: ${animation.id}/${id}`); continue; }
        if (!Number.isFinite(key.time) || key.time < 0 || key.time > animation.duration + EPS || key.time < previous) errors.push(`Invalid key time: ${animation.id}/${id}`);
        // Dense clips have tens of thousands of keys. Keep the same bounds
        // without allocating property and limit arrays for each one.
        if (key.rotation !== undefined && !Number.isFinite(key.rotation)) errors.push(`Invalid rotation: ${animation.id}/${id}`);
        if (key.x !== undefined && !Number.isFinite(key.x)) errors.push(`Invalid x: ${animation.id}/${id}`);
        if (key.y !== undefined && !Number.isFinite(key.y)) errors.push(`Invalid y: ${animation.id}/${id}`);
        if (invalidChannel(key.sx,.001,100)) errors.push(`Invalid sx: ${animation.id}/${id}`);
        if (invalidChannel(key.sy,.001,100)) errors.push(`Invalid sy: ${animation.id}/${id}`);
        if (invalidChannel(key.opacity,0,1)) errors.push(`Invalid opacity: ${animation.id}/${id}`);
        if(key.channels!==undefined&&(!Array.isArray(key.channels)||!key.channels.length||new Set(key.channels).size!==key.channels.length||key.channels.some(field=>!poseFields.includes(field)||!Number.isFinite(key[field]))))errors.push(`Invalid keyed channels: ${animation.id}/${id}`);
        if(key.fieldEasing!==undefined&&(!Array.isArray(key.channels)||!key.fieldEasing||typeof key.fieldEasing!=='object'||Array.isArray(key.fieldEasing)||Object.entries(key.fieldEasing).some(([f,v])=>!key.channels.includes(f)||!EASING_TYPES.includes(v?.easing)||Object.keys(v).some(k=>k!=='easing'&&k!=='curve')||(v.easing==='bezier'?!validCurve(v.curve):v.curve!==undefined))))errors.push(`Invalid field easing: ${id}`);
        if (key.easing !== undefined && !EASING_TYPES.includes(key.easing)) errors.push(`Invalid easing: ${animation.id}/${id}`);
        if ((key.easing==='bezier'&&!validCurve(key.curve))||(key.easing!=='bezier'&&key.curve!==undefined)) errors.push(`Invalid bezier curve: ${animation.id}/${id}`);
        previous = key.time;
      }
    }
    if (animation.events !== undefined && !Array.isArray(animation.events)) errors.push(`Invalid events: ${animation.id}`);
    for (const event of Array.isArray(animation.events) ? animation.events : []) if (!event || !Number.isFinite(event.time) || event.time < 0 || event.time > animation.duration + EPS) errors.push(`Invalid event time: ${animation.id}`);
  }
  if (project.renderMode === 'layers') {
    const textures = project.textures;
    if (!textures || typeof textures !== 'object' || Array.isArray(textures)) errors.push('Layered projects need a textures map.');
    for (const [id,texture] of Object.entries(textures || {})) {
      if (!texture || typeof texture.src !== 'string' || !texture.src || !Number.isFinite(texture.width) || !Number.isFinite(texture.height) || texture.width <= 0 || texture.height <= 0) errors.push(`Invalid texture: ${id}.`);
    }
    for(const node of project.bones){
      if(!node?.preset||!node.parent&&!node.preset.appearances&&!node.preset.appearance)continue;
      const catalog=node.preset.appearances;
      if(!catalog||typeof catalog!=='object'||Array.isArray(catalog)||!Object.keys(catalog).length){errors.push(`Invalid preset appearances: ${node.id}`);continue;}
      if(typeof node.preset.appearance!=='string'||!Object.hasOwn(catalog,node.preset.appearance))errors.push(`Missing selected preset appearance: ${node.id}`);
      for(const [id,value]of Object.entries(catalog)){
        if(!value||typeof value!=='object'||Array.isArray(value)||value.texture&&!textures?.[value.texture])errors.push(`Invalid preset appearance texture: ${node.id}/${id}`);
      }
    }
    if (!Array.isArray(project.layers)) errors.push('预设需要 layers 数组，可以为空。');
    const layerIds = new Set(),spatialIds=new Set(project.bones.filter(isSpatialNode).map(node=>node.id));
    for (const layer of Array.isArray(project.layers) ? project.layers : []) {
      if (!layer || typeof layer !== 'object') { errors.push('Invalid layer record.'); continue; }
      if (typeof layer.id !== 'string' || !layer.id || layerIds.has(layer.id)) errors.push(`Duplicate or missing layer id: ${layer.id}.`);
      layerIds.add(layer.id);
      if ('skin' in layer && !validSkin(layer.skin,spatialIds)) errors.push('Invalid skin grid or vertex weights: '+layer.id+'.');
      if (!nodes.has(layer.bone)) errors.push(`Missing bone ${layer.bone} for layer ${layer.id}.`);
      else if(!spatialIds.has(layer.bone))errors.push(`Node ${layer.bone} cannot own an image or mesh attachment: ${layer.id}.`);
      for (const key of ['x','y','width','height','z']) if (!Number.isFinite(layer[key])) errors.push(`Invalid ${key} for layer ${layer.id}.`);
      if (layer.width <= 0 || layer.height <= 0) errors.push(`Invalid layer dimensions: ${layer.id}.`);
      if (layer.rotation !== undefined && !Number.isFinite(layer.rotation)) errors.push(`Invalid layer rotation: ${layer.id}.`);
      if (layer.opacity !== undefined && (!Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1)) errors.push(`Invalid layer opacity: ${layer.id}.`);
      if (layer.appearanceLinked !== undefined && typeof layer.appearanceLinked !== 'boolean') errors.push(`Invalid appearance linkage: ${layer.id}.`);
      const appearanceOwner=layer.appearanceRoot?nodes.get(layer.appearanceRoot):null;
      if(layer.appearanceRoot!==undefined){
        if(typeof layer.appearanceRoot!=='string'||!appearanceOwner?.preset||!VALID_NODE_KINDS.includes(appearanceOwner.kind)||appearanceOwner.parent&&!appearanceOwner.preset.appearances)errors.push(`Invalid appearance root: ${layer.id}.`);
        const seen=new Set();let cursor=nodes.get(layer.bone);
        while(cursor&&!seen.has(cursor.id)){seen.add(cursor.id);cursor=nodes.get(cursor.parent);}
        if(!seen.has(layer.appearanceRoot))errors.push(`Appearance root must contain its image: ${layer.id}.`);
      }
      const rect = layer.rect;
      if (!rect || ['x','y','width','height'].some(key => !Number.isFinite(rect[key])) || rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0) errors.push(`Invalid texture rectangle: ${layer.id}.`);
      if (!textures?.[layer.texture]) errors.push(`Missing base texture ${layer.texture} for layer ${layer.id}.`);
      if (layer.textureOverrides !== undefined && (!layer.textureOverrides || typeof layer.textureOverrides !== 'object' || Array.isArray(layer.textureOverrides))) errors.push(`Invalid texture overrides: ${layer.id}.`);
      const referenced = new Set([layer.texture,...Object.values(layer.textureOverrides || {})]);
      const appearanceCatalog=appearanceOwner?.parent?appearanceOwner.preset?.appearances:project.appearances;
      if (layer.appearanceLinked !== false) for (const appearance of Object.values(appearanceCatalog || {})) if (appearance?.texture) referenced.add(appearance.texture);
      for (const textureId of referenced) {
        const texture = textures?.[textureId];
        if (!texture) errors.push(`Missing texture ${textureId} for layer ${layer.id}.`);
        else if (rect && (rect.x+rect.width > texture.width+EPS || rect.y+rect.height > texture.height+EPS)) errors.push(`Texture rectangle exceeds ${textureId}: ${layer.id}.`);
      }
    }
    for (const [id,appearance] of Object.entries(project.appearances || {})) if (appearance?.texture && !textures?.[appearance.texture]) errors.push(`Appearance ${id} has a missing texture.`);
  }
  if(project.mesh?.vertices?.length||project.mesh?.triangles?.length)errors.push('整体图片网格已移除，请将蒙皮保存在具体图片附件上。');
  if (project.appearance && !project.appearances?.[project.appearance]) errors.push('Selected appearance is missing.');
  errors.push(...validateEffects(project));
  errors.push(...fxDataDiagnostics(project).map(diagnostic=>diagnostic.message));
  errors.push(...validatePropertyAnimations(project));
  errors.push(...validateImageTracks(project));
  errors.push(...validateClipTracks(project));
  errors.push(...validateAnimationTransitionMetadata(project));
  errors.push(...validateMeshMotion(project));
  errors.push(...validateSceneStructure(project));
  errors.push(...validateSceneCache(project));
  return [...new Set(errors)];
}

export function exportRuntime(project) {
  if(project?.version!==2||project.renderMode!=='layers')throw new Error('只支持统一预设的 version 2 / layers 运行包，旧单图工程不能导出。');
  const roots=Array.isArray(project.bones)?project.bones.filter(node=>!node?.parent):[];
  if(roots.length!==1||!VALID_NODE_KINDS.includes(roots[0].kind)||!['character','effect','scene','generic'].includes(roots[0].preset?.type))
    throw new Error('导出需要唯一的有效根节点与有效的 root.preset.type 用途声明。');
  const unsupported=[...fxMaterialLinkDiagnostics(project),...nestedFxDiagnostics(project)];
  if(unsupported.length)throw Error(unsupported[0].message);
  const errors = validateProject(project);
  if (errors.length) throw new Error(errors.join('\n'));
  const out = clone(project);
  out.format = 'atelier-motion-runtime';
  out.animations=out.animations.map(clip=>bakeTargets(project,clip));
  if(project.sceneLibrary)compileRuntimeClips(project,out);
  // Bake visibility into the runtime's existing layer flags and schedules, too.
  const hidden=hiddenNodeIds(project);
  if(hidden.size){
    const muted=new Set();
    for(const node of out.bones)if(hidden.has(node.id))node.hidden=true;
    for(const layer of out.layers)if(hidden.has(layer.bone)){layer.visible=false;muted.add(layer.id);}
    for(const clip of [...out.animations,...Object.values(out.subClips||{})]){
      for(const field of ['tracks','propertyTracks','effects'])for(const id of Object.keys(clip[field]||{}))if(hidden.has(id))delete clip[field][id];
      for(const id of Object.keys(clip.imageTracks||{}))if(muted.has(id))delete clip.imageTracks[id];
      for(const id of Object.keys(clip.fxKeys||{}))if(id.startsWith('layer:')?muted.has(id.slice(6)):hidden.has(id.slice(5)))delete clip.fxKeys[id];
    }
  }
  for(const clip of [...out.animations,...Object.values(out.subClips||{})]){
    compileRateSchedule(clip);
    if(clip.mask){const mask=resolveBoneMask(project,clip.mask);clip.blendMask={bones:[...mask.bones],channels:[...(mask.channels||poseFields)]};}
  }
  delete out.editorSceneResource;
  delete out.assetType;
  delete out.selectedBone;
  delete out.selectedLayer;
  delete out.sceneLibrary;
  delete out.sceneLibraryId;
  delete out.fxMaterialLinks;
  delete out.fxMaterialOwners;
  out.bones = out.bones.map(({ locked, visible, instanceOwner, sceneInstance, sceneSourceLocked, editorPlacement, ...bone }) => bone);
  delete out.bones.find(node=>!node.parent).preset.placementOrigin;
  if (out.layers) out.layers = out.layers.map(({locked,instanceOwner,sceneSourceLocked,...layer}) => layer);
  if (out.textures) out.textures=Object.fromEntries(Object.entries(out.textures).map(([id,{instanceOwner,fxLinkTexture,...texture}])=>[id,texture]));
  return out;
}

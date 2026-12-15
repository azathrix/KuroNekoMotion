// Immutable, content-addressed parts. Logical IDs stay stable when their
// contents change. Only the small entry point is replaced during an update.
import {fxDataDiagnostics} from './fx-diagnostics.js';

const utf8=new TextEncoder();
const format='kuro-motion-bank';
const sorted=object=>Object.keys(object).sort();
const identifier=id=>typeof id==='string'&&id.length>0;
const encode=value=>utf8.encode(JSON.stringify(value,(key,v)=>{
  if(typeof v==='number'&&!Number.isFinite(v))throw Error(`Bank 数值无效 · ${key}`);
  return v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(sorted(v).map(k=>[k,v[k]])):v;
}));
export const objectName=hash=>`objects/${hash}.kmo`;
export const validHash=hash=>typeof hash==='string'&&/^[0-9a-f]{64}$/.test(hash);
export const validPointer=pointer=>pointer?.format===format&&[1,2].includes(pointer.version)&&identifier(pointer.asset)&&validHash(pointer.revision);

export async function bankHash(data){
  const digest=await crypto.subtle.digest('SHA-256',data);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}

// A v2 catalogue references ordinary v1 manifests. Project asset IDs remain
// distinct even when two documents were created from the same source scene.
async function buildCollection({id,scenes,entry}){
  if(!identifier(id)||!Array.isArray(scenes)||!scenes.length)throw Error('Bank 需要已保存的项目场景。');
  const ids=new Set(scenes.map(s=>s.id));
  if(ids.size!==scenes.length||!ids.has(entry)||![...ids].every(identifier))throw Error('Bank 场景 ID 重复或入口不存在。');
  const objects=new Map(),manifest={format,version:2,asset:id,entry,scenes:[]};
  for(const item of [...scenes].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)){
    if(item.runtime?.format!=='atelier-motion-runtime')throw Error(`Bank 场景数据无效 · ${item.id}`);
    const dependencies=[...new Set(item.dependencies||[])].sort();
    for(const key of dependencies)if(!ids.has(key)||key===item.id)throw Error(`Bank 场景依赖无效 · ${item.id} / ${key}`);
    const bank=await buildMotionBank(item.runtime);
    for(const [key,data] of bank.objects)if(!objects.has(key))objects.set(key,data);
    manifest.scenes.push({id:item.id,name:item.runtime.name||item.id,path:item.path||item.id,dependencies,source:bank.pointer.asset,revision:bank.pointer.revision});
  }
  const remaining=new Map(manifest.scenes.map(scene=>[scene.id,scene.dependencies]));
  while(remaining.size){
    const start=remaining.size;
    for(const [id,deps] of remaining)if(deps.every(d=>!remaining.has(d)))remaining.delete(id);
    if(remaining.size===start)throw Error('Bank 场景依赖存在循环。');
  }
  const data=encode(manifest),revision=await bankHash(data);
  objects.set(revision,data);
  return {pointer:{format,version:2,asset:id,revision},manifest,objects};
}

export async function buildMotionBank(runtime){
  if(runtime?.format==='kuro-motion-collection')return buildCollection(runtime);
  if(runtime?.format!=='atelier-motion-runtime'||runtime.version!==2||runtime.renderMode!=='layers'||!Array.isArray(runtime.animations)||!runtime.animations.length||!identifier(runtime.id))throw Error('Bank 需要带稳定场景 ID 的 v2 运行数据。');
  const fxIssue=fxDataDiagnostics(runtime)[0];
  if(fxIssue)throw Error('无法打包战斗特效 · '+fxIssue.message);
  const {animations,subClips={},textures,...layout}=runtime,objects=new Map(),bySource=new Map();
  if(new Set(animations.map(clip=>clip.id)).size!==animations.length)throw Error('Bank 中存在重复的动作 ID。');
  async function store(bytes){
    const hash=await bankHash(bytes);if(!objects.has(hash))objects.set(hash,bytes);return hash;
  }
  const manifest={format,version:1,asset:runtime.id,animations:[],subClips:[],textures:[]};
  const metadata=[];
  for(const id of sorted(textures)){
    const {src,...meta}=textures[id];
    if(!identifier(id)||!/^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(src))throw Error(`Bank 需要内嵌图片 · ${id}`);
    if(!bySource.has(src))bySource.set(src,await store(utf8.encode(src)));
    manifest.textures.push({id,hash:bySource.get(src)});metadata.push([id,meta]);
  }
  layout.textures=Object.fromEntries(metadata);
  // Older examples also carry redundant editor-only copies of the atlas.
  delete layout.asset;
  const palette=entries=>Object.fromEntries(Object.entries(entries).map(([id,{src,...meta}])=>[id,meta]));
  layout.appearances=palette(layout.appearances||{});
  layout.bones=layout.bones.map(node=>node.preset?.appearances?
    {...node,preset:{...node.preset,appearances:palette(node.preset.appearances)}}:node);
  manifest.layout=await store(encode(layout));
  async function action(id,clip){
    if(!identifier(id)||!identifier(clip.id)||!Number.isFinite(clip.duration)||clip.duration<=0)throw Error(`Bank 动作无效 · ${id}`);
    for(const event of clip.events||[])if(typeof event.name!=='string'||!Number.isFinite(event.time)||event.time<0||event.time>clip.duration+1e-9)throw Error(`Bank 动作事件无效 · ${id}`);
    const images=new Set(),children=new Set();
    for(const swap of Object.values(clip.layerSwaps||{}))if(swap.texture)images.add(swap.texture);
    for(const keys of Object.values(clip.imageTracks||{}))for(const key of keys){
      images.add(key.texture);for(const value of Object.values(key.textureOverrides||{}))images.add(value);
    }
    for(const track of clip.childTracks||[]){
      let start=-1;
      for(const seg of track.segments){
        if(!Object.hasOwn(subClips,seg.clip)||subClips[seg.clip].id!==seg.sourceClip)throw Error(`子动作缺失 · ${id} / ${seg.clip}`);
        if(seg.start<=start||seg.start<0||seg.start>=clip.duration)throw Error(`子动作起点无效 · ${id} / ${seg.id}`);
        start=seg.start;children.add(seg.clip);
      }
    }
    for(const key of images)if(!Object.hasOwn(textures,key))throw Error(`换图纹理缺失 · ${id} / ${key}`);
    return {id,hash:await store(encode(clip)),textures:[...images].sort(),children:[...children].sort()};
  }
  for(const clip of animations)manifest.animations.push(await action(clip.id,clip));
  for(const key of sorted(subClips))manifest.subClips.push(await action(key,subClips[key]));
  const pointer={format,version:1,asset:runtime.id,revision:await store(encode(manifest))};
  return {pointer,manifest,objects};
}

export function bankEntries({pointer,objects}){
  return [{name:'motion_bank/bank.json',data:encode(pointer)},
    ...Array.from(objects,([hash,data])=>({name:'motion_bank/'+objectName(hash),data}))];
}

export const addonFiles=['bank_player.gd','plugin.gd','plugin.cfg','README.md'];
export async function bankProjectEntries(runtime,read){
  const entries=bankEntries(await buildMotionBank(runtime)),folder='addons/kuro_motion/';
  if(runtime.format==='kuro-motion-collection')runtime=runtime.scenes.find(s=>s.id===runtime.entry).runtime;
  for(const file of addonFiles){
    const data=await read('bank/'+file);
    entries.push({name:folder+file,data:file==='bank_player.gd'?data.replace('extends "../motion_player.gd"','extends "motion_player.gd"'):data});
  }
  // The plugin keeps its base player private so a game can also use a normal
  // standalone player with the same global Godot class name.
  const script=await read('motion_player.gd');
  entries.push({name:folder+'motion_player.gd',data:script.replace(/^class_name AtelierMotionPlayer/m,'@tool')});
  const {width,height}=runtime.canvas,scale=Math.min(1,1200/width,800/height);
  entries.push({name:'project.godot',data:`config_version=5
[application]
config/name="KuroNeko Motion Bank"
config/features=PackedStringArray("4.7", "GL Compatibility")
run/main_scene="res://preview.tscn"
[display]
window/size/viewport_width=${Math.ceil(width)}
window/size/viewport_height=${Math.ceil(height)}
window/size/window_width_override=${Math.ceil(width*scale)}
window/size/window_height_override=${Math.ceil(height*scale)}
window/stretch/mode="canvas_items"
[editor_plugins]
enabled=PackedStringArray("res://addons/kuro_motion/plugin.cfg")
[rendering]
renderer/rendering_method="gl_compatibility"
`},{name:'preview.tscn',data:`[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://addons/kuro_motion/bank_player.gd" id="1_bank"]

[node name="KuroBankPlayer" type="Node2D"]
script = ExtResource("1_bank")
autoplay_animation = ${JSON.stringify(runtime.animations[0].id)}
`});
  return entries;
}

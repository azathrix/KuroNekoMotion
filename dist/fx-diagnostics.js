import {meshIssue} from './fx-geometry.js';
import {arcChannels} from './fx-render.js';
import {EASING_TYPES,validCurve} from './easing.js';
import {fxDefaults,hasLinkedFx,validGradientStops} from './fx-render.js';
import {neutralMaterial} from './mesh-motion.js';

const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const own=(value,key)=>Object.hasOwn(value||{},key);
const hex=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
export const fxTextureFields=Object.freeze(['mainTexture','maskTexture','noiseTexture','detailTexture']);
const choices={blend:['normal','add','premul'],mainChannel:['rgba','r','g','b','a'],maskChannel:['r','a'],
  dissolve:['off','direction','noise'],detailBlend:['over','add'],affect:['main','mask','both']};
const modeChoices={UV:['base','length','uv2'],Clock:['fixed','local'],Wrap:['repeat','clamp']};
const unitFields=new Set(['alpha','progress','maskStrength','detailAlpha']);
const positiveFields=new Set(['intensity','softness','maskSoftness','edgeWidth','edgeIntensity']);
const colorFields=new Set(['color','edgeColor']);
const arcNumbers=['radius','thickness','angle','direction','cx','cy','bias','tail','tip','tile'];
const scopedTarget=(kind,item)=>kind+':'+item.id;
const named=item=>item?.name||item?.id;
const fxNodes=project=>Array.isArray(project?.bones)?project.bones.filter(record):[];
const fxLayers=project=>Array.isArray(project?.layers)?project.layers.filter(record):[];
const fxClips=project=>Array.isArray(project?.animations)?project.animations.filter(record):[];

export function forEachFxTexture(project,visit){
  function fields(value,location){
    for(const field of fxTextureFields)if(typeof value?.[field]==='string'&&value[field])visit(value[field],field,location);
  }
  for(const [id,value] of Object.entries(project.fxMaterials||{}))fields(value,{kind:'material',id,name:value?.name||id});
  for(const [kind,items] of [['node',fxNodes(project)],['layer',fxLayers(project)]])for(const item of items){
    if(item.fxMaterial)fields(item.fxMaterial.overrides,{kind,id:item.id,nodeId:item.bone??item.id,name:named(item)});
  }
}

export function remapFxTextures(params,textures){
  const result={...params};
  for(const field of fxTextureFields)if(result[field])result[field]=textures.get(result[field]);
  return result;
}

// Prune key groups only when their owning layer or effect node is removed.
export function retainFxKeys(animations,bones,layers){
  if(!animations.some(clip=>clip.fxKeys))return;
  const ids=new Set([...layers.map(l=>scopedTarget('layer',l)),...bones.map(n=>scopedTarget('node',n))]);
  for(const clip of animations)if(clip.fxKeys){
    const entries=Object.entries(clip.fxKeys).filter(([id])=>ids.has(id));
    if(entries.length)clip.fxKeys=Object.fromEntries(entries);
    else delete clip.fxKeys;
  }
}

function valueIssue(name,value,textures){
  if(name==='gradientStops')return validGradientStops(value)?'':'需要 2 到 8 个有序色标，颜色、位置和透明度必须有效';
  if(!own(fxDefaults,name)||typeof value!==typeof fxDefaults[name])return '未知参数或类型无效';
  if(fxTextureFields.includes(name))return value&&!own(textures,value)?'缺少纹理「'+value+'」':'';
  if(colorFields.has(name))return hex(value)?'':'颜色需要是 #RRGGBB';
  const allowed=choices[name]||modeChoices[name.replace(/^(main|mask|noise|detail)/,'')];
  if(allowed&&!allowed.includes(value))return '不支持的取值「'+value+'」';
  if(typeof value==='number'&&(!Number.isFinite(value)||unitFields.has(name)&&(value<0||value>1)||positiveFields.has(name)&&value<0))return '数值超出范围';
  return '';
}

const usesImageMaterial=values=>Array.isArray(values)&&values.length===neutralMaterial.length&&
  neutralMaterial.some((value,i)=>Number.isFinite(values[i])&&values[i]!==value);

function checkMaterialConflicts(layers,nodes,clips,add){
  const keyed=new Map();
  for(const clip of clips)for(const [id,keys] of Object.entries(clip.materials||{})){
    if(!Array.isArray(keys)||!keys.some(key=>usesImageMaterial(key?.values)))continue;
    if(!keyed.has(id))keyed.set(id,[]);
    keyed.get(id).push(clip);
  }
  const nodeNames=new Map(nodes.map(node=>[node.id,named(node)]));
  for(const layer of layers){
    const hasBase=usesImageMaterial(layer.material);
    const actions=keyed.get(layer.id);
    if(!hasBase&&!actions)continue;
    const target=scopedTarget('layer',layer),usesFx=layer.fxMaterial!==undefined||layer.fxMesh!==undefined||layer.fxArc!==undefined;
    const name=nodeNames.get(layer.bone)||layer.bone,label=name===named(layer)?name:`${name} / ${named(layer)}`;
    const at={nodeId:layer.bone,layerId:layer.id};
    const resolution=layer.fxArc?'请清除弧面图层的旧图片材质和非中性材质键。':
      '请清除旧图片材质和非中性材质键，或移除特效材质的参数键后解除引用。';
    const report=(scope,location)=>add('invalid-fx-material-conflict',location,
      `${label} · ${scope} · 旧图片材质与特效材质不能在同一图层共用。${resolution}`);
    // Binding any FX material selects its renderer, including a source that
    // only contains defaults. A procedural arc selects that renderer itself.
    if(hasBase&&usesFx){report('基础材质（所有动作）',at);continue;}
    for(const clip of hasBase?clips:actions)if(usesFx||own(clip.fxKeys,target))
      report(`动作「${named(clip)}」`,{...at,animationId:clip.id});
  }
}

// Shared by editable saves and runtime export. Library assets are validated
// against their own texture maps, even when their IDs match a parent ID.
export function fxDataDiagnostics(project,path=project.name||'预设'){
  const results=[],textures=project.textures,library=project.fxMaterials;
  const layers=fxLayers(project),nodes=fxNodes(project),clips=fxClips(project),targets=new Map();
  const materialUsers=new Map();
  const add=(code,at,message)=>results.push({code,path,...at,message:`${path} / ${message}`});
  if(library!==undefined&&!record(library))add('invalid-fx-material',{},'特效材质库格式无效');
  function inspect(kind,item){
    const label=named(item),at={nodeId:item.bone??item.id,...(kind==='layer'?{layerId:item.id}:{})};
    if(item.fxMesh!==undefined){
      const issue=kind!=='layer'||item.fxArc||item.skin||item.surface||item.carrier?'特效网格不能与其他几何共用图层':meshIssue(item.fxMesh);
      if(issue)add('invalid-fx-geometry',at,label+' · '+issue);
    }
    if(item.fxArc!==undefined){
      const a=item.fxArc;
      if(kind!=='layer'||item.skin||item.surface||item.carrier||!record(a))add('unsupported-fx-target',at,`${label} · 月牙弧面需要普通图片图层`);
      else if(!arcNumbers.every(key=>Number.isFinite(a[key]))||a.radius<=0||a.thickness<=0||a.angle<=0||a.angle>360||Math.abs(a.bias)>1||a.tail<=0||a.tip<=0||a.tile<0||
        !Number.isInteger(a.segments)||a.segments<3||a.segments>512||typeof a.reverse!=='boolean'||!hex(a.color)||
        Math.abs(item.width-a.radius*2)>1e-5||Math.abs(item.height-a.radius*2)>1e-5)
        add('invalid-fx-arc',at,`${label} · 弧面形状或半径与图层尺寸无效`);
    }
    const instance=item.fxInstance;
    if(instance!==undefined&&(!record(instance)||!(item.fxMaterial||item.fxArc||item.fxMesh)||
      Object.entries(instance).some(([key,value])=>!['color','intensity'].includes(key)||valueIssue(key,value,textures)||(key==='intensity'&&value>16))))
      add('invalid-fx-instance',at,`${label} · 实例颜色或强度无效`);
    if(item.fxArc)targets.set(scopedTarget(kind,item),{...at,label});
    if(item.fxMaterial===undefined)return;
    const ref=item.fxMaterial;
    if(kind==='node'?!['emitter','trail'].includes(item.kind):item.skin||item.surface||item.carrier){
      add('unsupported-fx-target',at,`${label} · 特效材质仅支持普通图片、弧面、拖尾和粒子`);return;
    }
    if(!record(ref)||typeof ref.id!=='string'||!own(library,ref.id)||!record(library[ref.id])||ref.overrides!==undefined&&!record(ref.overrides)){
      add('invalid-fx-reference',at,`${label} · 缺少特效材质「${ref?.id??''}」或实例覆盖格式无效`);return;
    }
    const target=scopedTarget(kind,item);
    targets.set(target,{...at,label});
    if(!materialUsers.has(ref.id))materialUsers.set(ref.id,[]);
    materialUsers.get(ref.id).push(target);
    for(const [field,value] of Object.entries(ref.overrides||{})){
      const issue=valueIssue(field,value,textures);
      if(issue)add('invalid-fx-override',at,`${label} · 材质覆盖 ${field} · ${issue}`);
    }
  }
  for(const layer of layers)inspect('layer',layer);
  for(const node of nodes)inspect('node',node);
  if(library!==undefined||layers.some(layer=>layer.fxMaterial!==undefined||layer.fxMesh!==undefined||layer.fxArc!==undefined)||clips.some(clip=>clip.fxKeys!==undefined))
    checkMaterialConflicts(layers,nodes,clips,add);
  for(const [id,value] of Object.entries(library||{})){
    if(!id||!record(value)||value.name!==undefined&&typeof value.name!=='string'){
      add('invalid-fx-material',{materialId:id},`特效材质「${id}」格式无效`);continue;
    }
    const {name,...fields}=value;
    for(const [field,v] of Object.entries(fields)){
      const issue=valueIssue(field,v,textures);
      if(!issue)continue;
      const users=materialUsers.get(id)||[];
      const location=targets.get(users[0]);
      const clip=clips.find(a=>users.some(target=>own(a.fxKeys,target)));
      const {label,...at}=location||{};
      add('invalid-fx-material',{...at,materialId:id,...(clip?{animationId:clip.id}:{})},
        [label,named(clip),`材质「${name||id}」`,field,issue].filter(Boolean).join(' · '));
    }
  }
  for(const clip of clips){
    const at={animationId:clip.id};
    if(clip.fxKeys!==undefined&&!record(clip.fxKeys)){add('invalid-fx-keys',at,`${named(clip)} · 参数轨道格式无效`);continue;}
    for(const [target,lanes] of Object.entries(clip.fxKeys||{})){
      const {label,...location}=targets.get(target)||{label:target};
      const where=`${named(clip)} · ${label}`;
      if(!targets.has(target)||!record(lanes)){
        add('invalid-fx-keys',{...at,...location},`${where} · 材质参数轨道需要有效的材质引用，解除材质前请先删除参数键`);continue;
      }
      for(const [field,lane] of Object.entries(lanes)){
        const layer=layers.find(l=>'layer:'+l.id===target);
        const shape=own(arcChannels,field)?arcChannels[field]:null;
        const invalid=shape?!layer?.fxArc:layer&&!layer.fxMaterial||!own(fxDefaults,field)||(typeof fxDefaults[field]!=='number'&&!colorFields.has(field));
        if(invalid||!Array.isArray(lane)||!lane.length){
          add('invalid-fx-keys',{...at,...location},`${where} · 参数轨道 ${field} 无效`);continue;
        }
        let last=-Infinity;
        for(const key of lane){
          const ease=key?.easing??'linear';
          if(!record(key)||!Number.isFinite(key.time)||key.time<0||key.time>clip.duration+1e-9||key.time<=last||(shape?(!Number.isFinite(key.value)||key.value<shape[1]||key.value>shape[2]):valueIssue(field,key.value,textures))||
            !EASING_TYPES.includes(ease)||(ease==='bezier'?!validCurve(key.curve):key.curve!==undefined)){
            add('invalid-fx-keys',{...at,...location},`${where} · ${field} 的关键帧时间、取值或缓动无效`);break;
          }
          last=key.time;
        }
      }
    }
    for(const layer of layers)if((layer.fxArc||layer.fxMesh)&&own(clip.imageTracks,layer.id))
      add('unsupported-fx-target',{...at,nodeId:layer.bone,layerId:layer.id},`${named(clip)} · ${named(layer)} · 弧面或特效网格使用程序几何，无法使用图片帧切换`);
  }
  return results;
}

export function fxCopyIssue(scene,clip,{linked=false}={}){
  if(linked)return null;
  const clips=[clip].filter(Boolean);
  for(const action of clips){
    const target=Object.keys(action.fxKeys||{})[0];
    if(!target)continue;
    const items=target.startsWith('layer:')?fxLayers(scene):fxNodes(scene);
    const item=items.find(row=>row.id===target.slice(target.indexOf(':')+1));
    return {animationId:action.id,nodeId:item?.bone??item?.id,message:`${named(action)} · ${named(item)||target} · 材质参数轨道需要独立播放`};
  }
  return null;
}

export function fxMaterialLinkDiagnostics(scene,path=scene.name||'预设'){
  return [...fxNodes(scene),...fxLayers(scene)].flatMap(item=>{
    const link=scene.fxMaterialLinks?.[item.fxMaterial?.id];
    if(!link?.missing||item.instanceOwner)return [];
    return [{code:'invalid-fx-project-material',path,nodeId:item.bone??item.id,...(item.bone?{layerId:item.id}:{}),
      materialId:link.materialId,message:`${path} / ${named(item)} · 材质链接缺少源 ${link.sourceAssetId} / ${link.materialId}`}];
  });
}

export function nestedFxDiagnostics(project){
  const results=[];
  function walk(scene,library,path,seen,depth=0){
    for(const node of fxNodes(scene)){
      const resource=node.sceneInstance?.resourceId;
      if(!resource||node.instanceOwner)continue;
      const entry=own(library,resource)?library[resource]:null,source=entry?.scene;
      if(!source||seen.has(source))continue;
      const childPath=`${path} / ${named(node)} / ${entry.name||source.name||resource}`;
      results.push(...fxMaterialLinkDiagnostics(source,childPath));
      if(depth&&hasLinkedFx(source)){
        results.push({code:'unsupported-nested-fx',path:childPath,nodeId:node.id,
          message:`${childPath} / 弧面和特效材质仅支持一层链接子场景`});
      }
      walk(source,source.sceneLibrary||library,childPath,new Set([...seen,source]),depth+1);
    }
  }
  walk(project,project.sceneLibrary||{},project.name||'预设',new Set([project]));
  return results;
}

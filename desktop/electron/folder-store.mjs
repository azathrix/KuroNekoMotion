import {repairTextures} from './folder-repair.mjs';
import path from 'node:path';
import {access,readFile} from 'node:fs/promises';
import {openFiles,fileData,hash,checkPath} from './folder-files.mjs';
import {applyFolderDelta,folderResourceName,folderScenePath} from '../../dist/folder-project.js';
import {authoredProjectScene,documentSignature,installHydratedAsset,validateProjectWorkspace,refreshProjectReferences,openDocument,PROJECT_FORMAT,PROJECT_VERSION} from '../../dist/project-model.js';

const manifest='project.kuro', workspace='.kuro/editor/workspace.json';
const imageURL=/^data:image\/(png|jpe?g|webp);base64,([a-zA-Z0-9+/=]+)$/i;
const textureName=/^[a-f0-9]{64}\.(?:png|jpg|webp)$/;
const draftRoot=id=>'.kuro/recovery/'+hash(id).slice(0,24);
const resourceRoot=folder=>'Assets'+(folder?'/'+checkPath(folder):'');
const check=(condition,message)=>{if (!condition) throw Error(message);};
const scenePath=asset=>folderScenePath(checkPath(asset.path));
function names(items,dir,ext) {
  const used=new Set();
  return items.map(({id,name})=>{
    const base=folderResourceName(name||id);
    let label=base,i=2;
    while (used.has(label.toLowerCase())) label=base+' ('+(i++)+')';
    used.add(label.toLowerCase());
    return {id,file:`${dir}/${label}.${ext}`};
  });
}
const partPath=(scene,name)=>name==='scene'?scene:path.posix.dirname(scene)+'/'+name;

function createCodec() {
  const scenes=new WeakMap(), clips=new WeakMap(), meshes=new WeakMap(), rigs=new WeakMap(), appearanceFiles=new WeakMap();
  const descriptors=new WeakMap(),images=new Map();
  let serializedBytes=0;
  function encodeText(text) {
    const result=fileData(text+'\n');
    serializedBytes+=result.data.length;
    return result;
  }
  function encode(value) {
    const textures=new Map();
    const json=JSON.stringify(value,(key,item)=>{
      if (typeof item==='number' && !Number.isFinite(item)) throw Error('资源包含无效数值 · '+key);
      if (typeof item!=='string') return item;
      if (key==='src' && /^(?:blob:|file:)/i.test(item)) throw Error('请先将临时图片嵌入项目。');
      if (!item.startsWith('data:image/')) return item;
      let image=images.get(item);
      if (!image) {
        const match=imageURL.exec(item);
        check(match,'请使用 PNG、JPEG 或 WebP 贴图。');
        const data=fileData(Buffer.from(match[2],'base64'));
        serializedBytes+=data.data.length;
        const ext=match[1].toLowerCase().replace('jpeg','jpg');
        image={name:data.hash+'.'+ext,data,type:match[1]};
        if (images.size>=64) images.delete(images.keys().next().value);
        images.set(item,image);
      }
      textures.set(image.name,image.data);
      return {$kuroImage:image.name,type:image.type};
    },2);
    return {...encodeText(json),textures};
  }
  function cached(cache,key,value,extra) {
    if (!cache.has(key) || cache.get(key).extra!==extra) cache.set(key,{extra,file:encode(value)});
    return cache.get(key).file;
  }
  function split(scene) {
    if (scenes.has(scene)) return scenes.get(scene);
    const {bones,rig,layers,mesh,animations,appearances,...data}=authoredProjectScene(scene);
    const parts=new Map();
    const actions=names(animations,'Animations','anim');
    const states=Object.entries(appearances || {});
    const skins=names(states.map(([id,skin])=>({id,name:skin.name})),'Skins','skin');
    const descriptor={format:'kuro-scene',version:1,data,rig:'Skeleton.rig',mesh:'Body.mesh',actions,...(appearances?{skins}:{})};
    const previous=descriptors.get(bones);
    const sameFiles=(a,b)=>a?.length===b?.length&&(!a||a.every((item,i)=>item.id===b[i].id&&item.file===b[i].file));
    const keys=Object.keys(data);
    const reusable=previous&&keys.length===previous.keys&&keys.every(key=>Object.hasOwn(previous.data,key)&&Object.is(data[key],previous.data[key]))&&
      sameFiles(previous.actions,actions)&&sameFiles(previous.skins,descriptor.skins);
    const header=reusable?previous.header:encode(descriptor);
    if(!reusable)descriptors.set(bones,{data,keys:keys.length,actions,skins:descriptor.skins,header});
    parts.set('scene',header);
    parts.set(descriptor.rig,cached(rigs,bones,{bones,rig},rig));
    parts.set(descriptor.mesh,cached(meshes,layers,{layers,mesh},mesh));
    actions.forEach(({file},i)=>parts.set(file,cached(clips,animations[i],animations[i])));
    skins.forEach(({file},i)=>{const skin=states[i][1];parts.set(file,cached(appearanceFiles,skin,skin));});
    scenes.set(scene,parts);
    return parts;
  }
  return {split,encode,warmAction:clip=>cached(clips,clip,clip),
    encodeManifest:value=>encodeText(JSON.stringify(value,null,2)),get serializedBytes(){return serializedBytes;}};
}

function createOwnedSignatureCache() {
  const layouts=new WeakMap();
  const budget=16*1024*1024;
  let retained=0;
  return scene=>{
    if(Object.keys(scene.sceneLibrary||{}).length)return documentSignature(scene);
    // Only detached, immutable folder snapshots enter this cache. Authorship
    // filtering depends on both node and layer identity.
    if(!layouts.has(scene.bones))layouts.set(scene.bones,new WeakMap());
    const layers=layouts.get(scene.bones);
    if(!layers.has(scene.layers))layers.set(scene.layers,new WeakMap());
    const clips=layers.get(scene.layers);
    return documentSignature(scene,{
      get:clip=>clips.get(clip),
      set(clip,entry){
        const bytes=entry.text.length*2;
        if(retained+bytes<=budget){clips.set(clip,entry);retained+=bytes;}
      }
    });
  };
}

// Project metadata is stable during key edits. Keep volatile revisions and
// tab state out of version control. A draft overlays only its changed files.
function layout(project,codec,deferred) {
  const files=new Map(),directories=new Set(['Assets']),paths=new Map(),partsByAsset=new Map();
  const assets={},documents={},revisions={},owners=new Set(),roots=new Set();
  const structured=project.textureLayout==='structured';
  const textureOwners=new Map();
  const textureRoles=new Map();
  const texturePaths={};
  function reserve(dir){
    const key=dir.toLowerCase();
    check(!roots.has(key),'场景与目录名称冲突 · '+dir);roots.add(key);
  }
  function put(name,part,draft=false,assetDir='',sceneObj=null) {
    const key=name.toLowerCase();
    check(!owners.has(key),'工程文件名冲突 · '+name);owners.add(key);
    files.set(name,part);
    for (const [image,value] of part?.textures || []) {
      let dest='Textures/'+image;
      if (structured && !draft) {
        const ownersSet=textureOwners.get(image);
        const isShared=!assetDir || (ownersSet && ownersSet.size>1);
        if (isShared) {
          dest='SharedTextures/'+image;
        } else {
          const role=textureRoles.get(image)||'Textures';
          dest=`${assetDir}/${role}/${image}`;
        }
        texturePaths[image]=dest;
      }
      if (!files.has(dest)) files.set(draft?'.kuro/recovery/'+dest:dest,value);
    }
  }
  for (const folder of Object.values(project.folders)) {
    const dir=resourceRoot(folder.path);
    reserve(dir);
    directories.add(dir);paths.set('folder:'+folder.id,dir);
  }
  const encodedAssets=[];
  for (const [id,{scene,revision,...record}] of Object.entries(project.assets)) {
    const file=scenePath(record),lazy=deferred.get(id);
    const assetDir=path.posix.dirname(file);
    reserve(assetDir);
    check(!lazy || (lazy.scene===scene && lazy.file===file),'移动或修改前请先加载场景 · '+record.name);
    const parts=lazy?.parts || codec.split(scene);
    if (structured) {
      // Classify each texture by ownership & role (Sheets vs Frames vs Textures)
      const frameTexIds=new Set();
      for (const clip of scene?.animations || []) {
        for (const keys of Object.values(clip?.imageTracks || {})) {
          for (const k of keys || []) if (k?.texture) frameTexIds.add(k.texture);
        }
      }
      const sheetHashes=new Set(), frameHashes=new Set();
      for (const [tid, tex] of Object.entries(scene?.textures || {})) {
        const src=tex?.src;
        if (typeof src==='string' && src.startsWith('data:image/')) {
          const m=imageURL.exec(src);
          if (m) {
            const h=hash(Buffer.from(m[2],'base64'))+'.'+m[1].toLowerCase().replace('jpeg','jpg');
            if (Array.isArray(tex.sprites) && tex.sprites.length) sheetHashes.add(h);
            else if (frameTexIds.has(tid) || tex.folder==='Frames') frameHashes.add(h);
          }
        }
      }
      for (const [,part] of parts) {
        for (const [image] of part?.textures || []) {
          if (!textureOwners.has(image)) textureOwners.set(image, new Set());
          textureOwners.get(image).add(assetDir);
          if (sheetHashes.has(image)) textureRoles.set(image, 'Sheets');
          else if (frameHashes.has(image) && textureRoles.get(image)!=='Sheets') textureRoles.set(image, 'Frames');
        }
      }
    }
    encodedAssets.push({id,scene,revision,record,file,assetDir,parts});
  }
  for (const {id,scene,revision,record,file,assetDir,parts} of encodedAssets) {
    for (const [name,part] of parts) put(partPath(file,name),part,false,assetDir,scene);
    // Emit readable .sprites.json sidecars for sliced Sprite Sheets under structured layout
    if (structured) {
      for (const [tid, tex] of Object.entries(scene?.textures || {})) {
        if (!Array.isArray(tex?.sprites) || !tex.sprites.length) continue;
        const safe=folderResourceName(tex.name || tid);
        const sidecar=`${assetDir}/Sheets/${safe}.sprites.json`;
        if (!owners.has(sidecar.toLowerCase())) {
          put(sidecar, codec.encodeManifest({format:'kuro-sprites',version:1,texture:tex.name||tid,width:tex.width,height:tex.height,sprites:tex.sprites}));
        }
      }
    }
    partsByAsset.set(id,parts);paths.set('asset:'+id,file);
    revisions[id]=revision;assets[id]={...record,file};
  }
  for (const [id,{scene,history,signature,savedSignature,...doc}] of Object.entries(project.documents)) {
    const overrides=[];
    if (doc.dirty) {
      const base=partsByAsset.get(doc.assetId);
      for (const [name,part] of codec.split(scene)) {
        if (base?.get(name)?.hash===part.hash) continue;
        overrides.push(name);put(partPath(draftRoot(id)+'/Draft.scene',name),part,true);
      }
    }
    documents[id]={...doc,...(doc.dirty?{overrides,base:savedSignature}:{})};
  }
  const projectHeader={format:'kuro-project',version:1,workspaceVersion:project.version,id:project.id,name:project.name,folders:project.folders,assets};
  if (structured) {
    projectHeader.textureLayout='structured';
    if (Object.keys(texturePaths).length) projectHeader.texturePaths=texturePaths;
  }
  put(manifest,codec.encodeManifest(projectHeader));
  put(workspace,codec.encode({version:1,project:project.id,revisions,documents,openTabIds:project.openTabIds,
    activeDocumentId:project.activeDocumentId,session:project.session}),true);
  return {files,directories,paths,texturePaths};
}

export async function openFolderStore(directory,options={}) {
  const disk=await openFiles(directory,options),codec=createCodec(),verified=new WeakMap(),deferred=new Map();
  const signature=createOwnedSignatureCache();
  let current=null,committed={files:new Map()},writing=false,saveStats=null;
  let manifestTexturePaths={};
  const textures=new Map();
  const prefetchedActions=new Map();
  // Reuse the already decoded base files of a dirty tab during this load only.
  // Hydration later must still go to disk and detect external edits.
  let loading;
  function parseJson(text,file) {
    const references=[];
    let value;
    try {
      value=JSON.parse(text,!text.includes('$kuroImage')?undefined:function(key,item){
        if (item && typeof item==='object' && Object.hasOwn(item,'$kuroImage')) references.push([this,key,item]);
        return item;
      });
    } catch { throw Error('无法解析工程文件 · '+file); }
    return {value,references};
  }
  async function json(file,{draft=false,optional=false,index=false,bytes}={}) {
    if (loading?.has(file)) return loading.get(file);
    bytes??=await disk.read(file,optional);
    if (!bytes) return null;
    const text=bytes.toString('utf8'),prefetched=prefetchedActions.get(file);
    prefetchedActions.delete(file);
    const {value,references}=prefetched?.text===text?prefetched:parseJson(text,file);
    if(index)return {value,references};
    return expand(file,value,references,draft);
  }
  async function prefetchActions(item) {
    // Keep one nearby tab warm. Foreground loading still checks paths and
    // compares the current bytes, so changed or missing files are reported
    // only when they are needed.
    let budget=8*1024*1024;
    const warm=()=>deferred.get(item.id)===item&&!item.hydrating;
    const actions=[];
    for(const {id,file} of item.descriptor.actions){
      if(!budget||!warm())return;
      const name=partPath(item.file,file);
      try{
        const bytes=await readFile(await disk.locate(name));
        if(!warm())return;
        if(bytes.byteLength>budget)return;
        const text=bytes.toString('utf8');
        const parsed=parseJson(text,name);
        prefetchedActions.set(name,{text,...parsed});budget-=bytes.byteLength;
        if(parsed.value?.id!==id||parsed.references.length)return;
        codec.warmAction(parsed.value);
        actions.push(parsed.value);
      }catch{return;}
      await new Promise(resolve=>setImmediate(resolve));
    }
    if(warm()&&actions.length){
      try{
        const scene={...item.scene,animations:actions};
        // Other parts were read with the outline. A foreground hydration must
        // still verify the disk hashes and the identity of every cached action.
        item.prepared={actions,signature:signature(scene)};
      }catch{ /* Foreground loading reports invalid scene data. */ }
    }
  }
  async function expand(file,value,references,draft=false){
    const assetDir=file.includes('/')?path.posix.dirname(file):'';
    for (const [owner,key,{$kuroImage:name,type}] of references) {
      check(textureName.test(name) && /^(png|jpe?g|webp)$/i.test(type),'贴图引用无效 · '+file);
      if (!textures.has(name)) {
        const candidates=[];
        const mapped=manifestTexturePaths[name]?checkPath(manifestTexturePaths[name]):null;
        if (mapped) candidates.push(mapped);
        if (draft) candidates.push('.kuro/recovery/Textures/'+name);
        candidates.push('Textures/'+name,'SharedTextures/'+name);
        if (assetDir && assetDir.startsWith('Assets/')) {
          const baseDir=assetDir.replace(/\/(?:Animations|Skins)$/,'');
          candidates.push(`${baseDir}/Sheets/${name}`,`${baseDir}/Frames/${name}`,`${baseDir}/Textures/${name}`);
        }
        const defaultTarget=mapped||(draft?'.kuro/recovery/Textures/'+name:'Textures/'+name);
        let fileName=defaultTarget, data=null;
        const seen=new Set();
        for (const cand of candidates) {
          if (seen.has(cand)) continue;
          seen.add(cand);
          data=await disk.read(cand,true);
          if (data) { fileName=cand; break; }
        }
        if (!data&&options.findTexture){
          data=await options.findTexture({name,source:file});
          if(data){
            check(hash(data)===name.slice(0,64),'所选文件与原贴图内容不同 · '+name);
            await disk.commit(new Map(),new Map([[defaultTarget,fileData(data)]]),new Set());
          }
        }
        check(data,'找不到工程资源 · '+fileName);
        check(hash(data)===name.slice(0,64),'贴图校验失败 · '+name);
        textures.set(name,data.toString('base64'));
      }
      owner[key]='data:image/'+type+';base64,'+textures.get(name);
    }
    loading?.set(file,value);
    return value;
  }
  async function readScene(file,descriptor,{draftFile,overrides=[],lazy=false}={}) {
    const part=key=>overrides.includes(key)?{name:partPath(draftFile,key),draft:true}:{name:partPath(file,key),draft:false};
    const read=key=>{const {name,draft}=part(key);return json(name,{draft});};
    check(descriptor?.format==='kuro-scene' && descriptor.version===1 && descriptor.rig==='Skeleton.rig' && descriptor.mesh==='Body.mesh' && Array.isArray(descriptor.actions),'不支持的场景文件 · '+(draftFile||file));
    const scene={...descriptor.data,...await read(descriptor.rig),...await read(descriptor.mesh)};
    const actions=[];
    for (const entry of descriptor.actions) check(/^Animations\/[^/]+\.anim$/.test(checkPath(entry.file)),'动作路径无效。');
    if(lazy){
      for(const entry of descriptor.actions)actions.push({id:entry.id,name:entry.id});
    }else{
      for(let start=0;start<descriptor.actions.length;start+=4){
        const batch=descriptor.actions.slice(start,start+4);
        const files=await Promise.all(batch.map(async entry=>{
          const {name,draft}=part(entry.file);
          const bytes=loading?.has(name)?undefined:await disk.read(name);
          return {name,draft,bytes};
        }));
        // Expand textures in file order to avoid overlapping repair prompts.
        for(const [index,{name,draft,bytes}] of files.entries()){
          const clip=await json(name,{draft,bytes}),entry=batch[index];
          check(clip?.id===entry.id,'动作 ID 与场景不符 · '+entry.file);
          actions.push(clip);
        }
      }
    }
    scene.animations=actions;
    if (descriptor.skins) {
      const skins=[];
      for (const {id,file:skin} of descriptor.skins) {
        check(/^Skins\/[^/]+\.skin$/.test(checkPath(skin)),'外观路径无效。');
        skins.push([id,await read(skin)]);
      }
      scene.appearances=Object.fromEntries(skins);
    }
    return scene;
  }
  function validate(project,preparedScene,preparedSignature) {
    const errors=validateProjectWorkspace(project,verified,
      scene=>scene===preparedScene&&preparedSignature!==undefined?preparedSignature:signature(scene));
    if (errors.length) throw Error('文件夹工程校验失败 · '+errors[0]);
  }
  async function load() {
    loading=new Map();
    try {return await readWorkspace();}
    finally {loading=null;textures.clear();}
  }
  async function readWorkspace() {
    const meta=await json(manifest);
    check(meta?.format==='kuro-project' && meta.version===1 && meta.workspaceVersion===PROJECT_VERSION,'不支持的 project.kuro 版本。');
    manifestTexturePaths=(meta.texturePaths && typeof meta.texturePaths==='object')?meta.texturePaths:{};
    const sessionHeader=await json(workspace,{optional:true,index:true}),editor=sessionHeader?.value;
    check(!editor || (editor.version===1 && editor.project===meta.id),'本地恢复记录与工程不匹配，请检查 .kuro 目录。');
    const indexed=new Map(),headers=new Map(),required=new Set(),drafts=new Map();
    for(const id of Object.keys(editor?.session?.covers||{}))required.add(id);
    function references(descriptor) {
      for (const entry of Object.values(descriptor?.data?.sceneLibrary||{})) if (entry.projectAssetId) required.add(entry.projectAssetId);
      for (const link of Object.values(descriptor?.data?.fxMaterialLinks||{})) if (link.sourceAssetId) required.add(link.sourceAssetId);
    }
    // Read the active document's textures first without changing asset order.
    const active=editor?.documents?.[editor.activeDocumentId]?.assetId;
    if(active)required.add(active);
    const order=Object.keys(meta.assets);
    const prioritized=order.toSorted((a,b)=>Number(b===active)-Number(a===active));
    for (const id of prioritized) {
      const item=meta.assets[id];
      check(item.id===id && item.file===scenePath(item),'场景路径与工程索引不符 · '+item.name);
      const header=await json(item.file,{index:true}),descriptor=header.value;
      indexed.set(id,header.references);
      headers.set(id,descriptor);references(descriptor);
      if (Object.keys(descriptor?.data?.sceneLibrary || {}).length||descriptor?.data?.fxMaterialLinks) required.add(id);
    }
    for (const [id,doc] of Object.entries(editor?.documents || {})) {
      if (doc.dirty&&doc.assetId) required.add(doc.assetId);
      if (doc.dirty && doc.overrides?.includes('scene')) {
        const header=await json(draftRoot(id)+'/Draft.scene',{index:true});
        drafts.set(id,header);references(header.value);
      }
    }
    if(options.repairTextures){
      const privateRefs=[...drafts.values()].map(h=>[h.value.data.name+' · 草稿',h.references]);
      if(sessionHeader)privateRefs.push(['本地恢复',sessionHeader.references]);
      await repairTextures(disk,headers,indexed,options.repairTextures,privateRefs);
    }
    if(sessionHeader)await expand(workspace,editor,sessionHeader.references,true);
    for(const [id,h] of drafts)drafts.set(id,await expand(draftRoot(id)+'/Draft.scene',h.value,h.references,true));
    const firstSurviving=editor?.openTabIds?.find(id=>{
      const asset=editor.documents[id]?.assetId;
      return asset===null||headers.has(asset);
    });
    if(!firstSurviving&&headers.size)required.add(headers.keys().next().value);
    if(active&&!headers.has(active)&&firstSurviving)required.add(editor.documents[firstSurviving].assetId);
    let project={format:PROJECT_FORMAT,version:PROJECT_VERSION,id:meta.id,name:meta.name,folders:meta.folders,
      ...(meta.textureLayout?{textureLayout:meta.textureLayout}:{}),
      assets:{},documents:{},session:editor?.session||{},openTabIds:editor?.openTabIds||[],activeDocumentId:editor?.activeDocumentId??null};
    for (const id of order)project.assets[id]=null;
    const openAssets=new Set((editor?.openTabIds||[]).map(id=>editor.documents[id]?.assetId));
    for (const [id,descriptor] of headers) {
      const {file,...item}=meta.assets[id],lazy=!required.has(id);
      check(!['__proto__','constructor','prototype'].includes(id),'场景 ID 无效。');
      const refs=indexed.get(id),defer=lazy&&!openAssets.has(id)&&options.deferTextures&&refs.length>0;
      if(!defer)await expand(file,descriptor,refs);
      const scene=await readScene(file,descriptor,{lazy});
      if(defer){
        // Keep the serialized descriptor and its texture ownership on disk.
        // The renderer only receives the outline until the scene is requested.
        scene.textures={};delete scene.asset;
      }
      project.assets[id]={...item,revision:editor?.revisions?.[id]??1,scene};
      if (lazy) {
        // Standalone assets supply the tree and texture index before their
        // animation files are needed. Open tabs retain their texture metadata.
        const parts=new Map(codec.split({...scene,animations:[]}));
        const header=codec.encode(descriptor);
        if(defer)for(const [,,{$kuroImage:name}] of refs){
          check(textureName.test(name),'贴图路径无效。');
          header.textures.set(name,{hash:name.slice(0,64)});
        }
        parts.set('scene',header);
        for (const clip of descriptor.actions) parts.set(clip.file,null);
        deferred.set(id,{id,scene,file,descriptor,parts});verified.set(scene,{});
      }
    }
    const conflicts=[];
    for(const [id,record] of Object.entries(editor?.documents||{})){
      if(!record.dirty||record.assetId===null)continue;
      const asset=project.assets[record.assetId],actual=asset?documentSignature(asset.scene):null;
      if(actual===record.base&&asset)continue;
      const name=asset?.name||record.assetId;
      check(options.archiveConflicts,`「${name}」在外部被修改，已保留 .kuro/recovery 中的草稿。请恢复原场景版本 ${record.base} 后重新打开。`);
      check(Array.isArray(record.overrides),'增量文件列表无效。');
      const parts=[];
      for(const part of record.overrides){
        check(part==='scene'||part==='Skeleton.rig'||part==='Body.mesh'||/^(Animations|Skins)\/[^/]+\.(anim|skin)$/.test(part),'增量路径无效。');
        const file=partPath(draftRoot(id)+'/Draft.scene',part);
        parts.push({file,value:await json(file,{draft:true})});
      }
      conflicts.push({id,name,assetId:record.assetId,required:record.base,actual,parts});
    }
    if(conflicts.length){
      const accepted=await options.archiveConflicts({format:'kuro-draft-fragments',version:1,project:meta.id,conflicts});
      check(accepted,'已取消打开。保留原增量草稿，未合并外部修改。');
      // The independently archived fragments have no verified common base.
      // Start clean for these tabs only. Other dirty tabs still recover normally.
      for(const {id,assetId} of conflicts){
        const record=editor.documents[id];
        if(project.assets[assetId]){record.dirty=false;delete record.overrides;delete record.base;}
        else{
          delete editor.documents[id];project.openTabIds=project.openTabIds.filter(k=>k!==id);
          if(project.activeDocumentId===id)project.activeDocumentId=project.openTabIds[0]??null;
        }
      }
    }
    for (const [id,{overrides,base,...doc}] of Object.entries(editor?.documents||{})) {
      check(!['__proto__','constructor','prototype'].includes(id),'文档 ID 无效。');
      const asset=project.assets[doc.assetId];
      if (doc.dirty) {
        check(Array.isArray(overrides) && (asset || doc.assetId===null && overrides.includes('scene')),'草稿缺少对应的场景。');
        // A recovery file contains only changed parts. Never mix those parts
        // with a newer published scene after a checkout or an external edit.
        if (asset) {
          const signature=documentSignature(asset.scene);
          check(signature===base,`「${asset.name}」在外部被修改，已保留 .kuro/recovery 中的草稿。请恢复原场景版本后重新打开。`);
        }
      }
      const scene=doc.dirty?await readScene(meta.assets[doc.assetId]?.file,drafts.get(id)||headers.get(doc.assetId),{
        draftFile:draftRoot(id)+'/Draft.scene',overrides}):asset?.scene;
      check(scene,'恢复记录引用了不存在的场景。');
      project.documents[id]={...doc,scene,history:{past:[],future:[]}};
    }
    project=refreshProjectReferences(project);
    if (!project.openTabIds.length && headers.size) project=openDocument(project,headers.keys().next().value);
    validate(project);
    current=project;committed=layout(project,codec,deferred);
    if (!editor||conflicts.length) committed.files.delete(workspace);
    const activeIndex=project.openTabIds.indexOf(project.activeDocumentId);
    const nearby=[project.openTabIds[activeIndex+1],project.openTabIds[activeIndex-1]]
      .map(id=>deferred.get(project.documents[id]?.assetId)).find(Boolean);
    if(nearby)nearby.warming=new Promise(resolve=>setImmediate(resolve)).then(()=>prefetchActions(nearby));
    return {project,deferred:[...deferred.keys()]};
  }
  async function warmClips(id){
    const item=deferred.get(id);
    if(!item?.warming)return null;
    await item.warming;
    return item.prepared?.actions??null;
  }
  async function hydrate(id,{details=false,hasClips=false}={}) {
    const item=deferred.get(id);
    if(!item){
      const scene=current.assets[id].scene;
      return details?{scene,signature:verified.get(scene)?.signature}:scene;
    }
    item.hydrating=true;
    try{
      const scene=await readScene(item.file,await json(item.file));
      const warm=item.prepared?.actions;
      const prepared=warm&&warm.length===scene.animations.length&&warm.every((clip,i)=>clip===scene.animations[i]);
      const value=prepared?item.prepared.signature:signature(scene);
      const project=installHydratedAsset(current,id,scene,value);
      validate(project,scene,value);
      deferred.delete(id);
      let next;
      try{next=layout(project,codec,deferred);}
      catch(error){deferred.set(id,item);throw error;}
      current=project;committed=next;
      // Only omit data already transferred to this session. Identity proves
      // that every action file matched the exact bytes read in the foreground.
      if(details&&hasClips&&prepared)return {scene:{...scene,animations:null},signature:value,reuseClips:true};
      return details?{scene,signature:value}:scene;
    }finally{
      item.hydrating=false;
      textures.clear();
    }
  }
  async function save(packet) {
    check(!writing,'请等待上一次工程写入完成。');writing=true;
    try {
      const validateStart=performance.now();
      const project=applyFolderDelta(packet,current);
      check(!current || project.id===current.id,'写入目标与当前工程不匹配。');
      validate(project);
      const serializeStart=performance.now(),bytesBefore=codec.serializedBytes;
      const next=layout(project,codec,deferred);
      const writeStart=performance.now(),serializedBytes=codec.serializedBytes-bytesBefore;
      const changed=await disk.commit(committed.files,next.files,next.directories,committed.directories);
      saveStats={validationMs:serializeStart-validateStart,serializationMs:writeStart-serializeStart,
        writeMs:performance.now()-writeStart,serializedBytes,
        writtenBytes:changed.reduce((bytes,name)=>bytes+(next.files.get(name)?.data?.length||0),0),changedFiles:changed.length};
      current=project;committed=next;
      return changed;
    } finally {writing=false;}
  }
  async function resolveItem(item) {
    if (!item) return disk.root;
    let file;
    if (item.kind==='folder') file=committed.paths.get('folder:'+item.id);
    if (item.kind==='preset') file=committed.paths.get('asset:'+item.id);
    if (item.kind==='texture') {
      const src=current.assets[item.sourceAssetId]?.scene.textures?.[item.textureId]?.src;
      if (src) {
        const imgName=codec.encode({src}).textures.keys().next().value;
        file=committed.texturePaths?.[imgName] || ('Textures/'+imgName);
      }
    }
    if (item.kind==='animation') {
      const scene=current.assets[item.sourceAssetId]?.scene;
      const clip=scene && (deferred.get(item.sourceAssetId)?.descriptor.actions || names(scene.animations,'Animations','anim')).find(c=>c.id===item.id);
      if (clip) file=partPath(committed.paths.get('asset:'+item.sourceAssetId),clip.file);
    }
    check(file && (item.kind==='folder' || committed.files.has(file)),'这个资源还没有独立文件，请先保存场景。');
    const target=await disk.locate(file,{folder:item.kind==='folder'});
    await access(target);return target;
  }
  return {root:disk.root,load,hydrate,warmClips,save,resolveItem,get project(){return current;},get saveStats(){return saveStats;}};
}

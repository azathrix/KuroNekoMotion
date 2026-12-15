import {installHydratedAsset} from './project-model.js';

// Resource browsers and the desktop codec use the same project-relative names.
// The portable workspace keeps its original virtual paths and stable IDs.
export const reservedFolderPart = /^(?:(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)|\.(?:git|svn|hg)$)/i;
export function folderResourceName(value) {
  const name=String(value).normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim().slice(0,84).replace(/[. ]+$/,'') || 'Resource';
  return reservedFolderPart.test(name)?'_'+name:name;
}
export function folderScenePath(relative) {
  const parts=relative.split('/'),name=folderResourceName(parts.pop().replace(/\.atelier\.json$/i,''));
  return ['Assets',...parts,name,name+'.scene'].join('/');
}

// Controller snapshots are immutable. Reference the last acknowledged records
// across IPC, so a single recorded key transfers only its owning animation.
function sameHeader(scene, base) {
  return base && Object.keys(scene).length === Object.keys(base).length &&
    Object.keys(scene).every(key => key === 'animations' || Object.hasOwn(base,key) && scene[key] === base[key]);
}

export function folderDelta(project, previous, publishedCopies) {
  const sources = new Map(), headers = new Map();
  for (const table of ['assets','documents']) {
    for (const [id,{scene}] of Object.entries(previous?.[table] || {})) {
      sources.set(scene,[table,id]);
      headers.set(scene.bones,[table,id]);
    }
  }
  function encode(input) {
    const scene = publishedCopies?.get(input) || input;
    const ref = sources.get(scene) || headers.get(scene.bones);
    const base = ref && previous[ref[0]][ref[1]].scene;
    if (scene === base) return {ref};
    const {animations,...header} = scene;
    return {ref, header:sameHeader(scene,base) ? null : header,
      clips:animations.map((clip,i) => clip === base?.animations[i] ? null : clip)};
  }
  const records = (table, drafts) => Object.fromEntries(Object.entries(table).map(([id,item]) =>
    [id,{...item, scene:drafts && !item.dirty ? null : encode(item.scene)}]));
  return {...project,assets:records(project.assets,false),documents:records(project.documents,true)};
}

export function applyFolderDelta(packet, previous) {
  function decode({ref,header,clips}) {
    let base;
    if (ref) {
      const [table,id] = ref;
      if (!['assets','documents'].includes(table) || !Object.hasOwn(previous?.[table] || {},id)) throw Error('文件夹工程的保存基准已改变，请重新打开。');
      base = previous[table][id].scene;
    }
    if (!clips) return base;
    return {...(header || base), animations:clips.map((clip,i) => clip ?? base?.animations[i])};
  }
  const assets = Object.fromEntries(Object.entries(packet.assets).map(([id,item]) => [id,{...item,scene:decode(item.scene)}]));
  const documents = Object.fromEntries(Object.entries(packet.documents).map(([id,item]) => [id,{
    ...item,history:{past:[],future:[]},scene:item.dirty ? decode(item.scene) : assets[item.assetId]?.scene
  }]));
  return {...packet,assets,documents};
}

export function folderSession(host, opened, publishedCopies) {
  const {token,key,path} = opened;
  const deferred=new Set(opened.deferred);
  let previous = opened.project;
  let staged=null,closed=false;
  if(opened.prefetchClips&&previous&&deferred.size){
    const tabs=previous.openTabIds,index=tabs.indexOf(previous.activeDocumentId);
    const id=[tabs[index+1],tabs[index-1]].map(tab=>previous.documents[tab]?.assetId).find(asset=>deferred.has(asset));
    if(id)void host.hydrate(token,id,'warm').then(animations=>{
      if(!closed&&animations&&deferred.has(id))staged={id,animations};
    },()=>{}); // Foreground hydration still reads and reports any disk error.
  }
  return {
    key, path, deferred,
    async hydrate(id,{details=false}={}) {
      const warm=staged?.id===id?staged:null;
      const reply=await host.hydrate(token,id,true,!!warm);
      if(staged?.id===id)staged=null;
      const scene=reply?.reuseClips?{...reply.scene,animations:warm.animations}:reply?.scene??reply;
      const signature=reply?.signature;
      previous=installHydratedAsset(previous,id,scene,signature);
      deferred.delete(id);
      return details?{scene,signature}:scene;
    },
    async write(project) {
      const packet = folderDelta(project,previous,publishedCopies);
      await host.save(token,packet);
      previous = project;
    },
    close() { closed=true;staged=null;void host.close(token).catch(()=>{}); },
    reveal(item) { return host.reveal(token,item); },
    itemPath(item) { return host.path(token,item); }
  };
}

import {bindResourcePicker,textureChoices} from './resource-picker.js';
import {icon} from './icons.js';
import {addTextureResource,resourceUsage} from './resource-model.js';
import {fxTextureFields,remapFxTextures} from './fx-diagnostics.js';
import {copyScene} from './scene-copy.js';

// Publication changes only editor visibility. References keep their IDs, so
// overrides, animation channels and the runtime asset do not need migration.
export const embedded=(scene,id)=>!!id&&scene.fxEmbedded?.[id]===true;
export function markEmbedded(scene,id){
  (scene.fxEmbedded??={})[id]=true;
  return id;
}
export function publishResource(scene,kind,id,name){
  const table=kind==='material'?scene.fxMaterials:scene.textures;
  name=name.trim();
  if(!embedded(scene,id)||!Object.hasOwn(table,id))throw Error('内嵌资源已改变，请重新选择。');
  if(!name||name.length>80||/[\\/]/.test(name))throw Error('请输入 1 到 80 个字的名称，不能包含路径分隔符。');
  if(Object.entries(table).some(([k,v])=>k!==id&&!embedded(scene,k)&&v.name===name))throw Error('当前场景已有同名资源。');
  table[id].name=name;
  delete scene.fxEmbedded[id];
  if(!Object.keys(scene.fxEmbedded).length)delete scene.fxEmbedded;
}
export function releaseEmbedded(scene){
  if(!scene.fxEmbedded)return;
  for(const id of Object.keys(scene.fxEmbedded)){
    if(!embedded(scene,id)||!Object.hasOwn(scene.fxMaterials||{},id))continue;
    if(!resourceUsage(scene,{kind:'material',id}).length){
      delete scene.fxMaterials[id];delete scene.fxEmbedded[id];
    }
  }
  for(const id of Object.keys(scene.fxEmbedded)){
    if(!embedded(scene,id)||!Object.hasOwn(scene.textures||{},id))continue;
    if(!resourceUsage(scene,{kind:'texture',id}).length){
      delete scene.textures[id];delete scene.fxEmbedded[id];
    }
  }
  if(!Object.keys(scene.fxEmbedded).length)delete scene.fxEmbedded;
}
export function addEmbeddedTexture(scene,image){
  const id='fxtex_'+crypto.randomUUID().replaceAll('-','');
  const {name,width,height,src}=image;
  scene.textures[id]={name,width,height,src};
  return markEmbedded(scene,id);
}
export function materialItems(workspace,current){
  if(!workspace)return [];
  const doc=workspace.documents[workspace.activeDocumentId],items=[];
  function collect(scene,asset,active){
    if(!scene)return;
    const folder=asset?asset.path.split('/').slice(0,-1).join('/'):doc?.suggestedFolder;
    for(const [materialId,material] of Object.entries(scene.fxMaterials||{})){
      if(embedded(scene,materialId)||scene.fxMaterialLinks?.[materialId]||scene.fxMaterialOwners?.[materialId])continue;
      const owner=asset?.id||doc?.id,name=material.name||materialId;
      items.push({id:'material:'+owner+':'+materialId,name,kind:'material',materialId,sourceAssetId:asset?.id,
        sourceDocumentId:active?doc?.id:undefined,active,color:material.color||'#ffffff',ownerName:scene.name,
        path:[folder,name].filter(Boolean).join('/'),draft:active&&!!doc?.dirty});
    }
  }
  if(doc)collect(current,workspace.assets[doc.assetId],true);
  for(const asset of Object.values(workspace.assets))if(asset.id!==doc?.assetId)collect(asset.scene,asset,false);
  return items;
}
export function copyMaterialSource(scene,source,id,{allowLinked=false}={}){
  const material=source?.fxMaterials?.[id];
  if(!material||embedded(source,id)||!allowLinked&&source.fxMaterialLinks?.[id])throw Error('找不到共享材质。');
  const textures=new Map();
  for(const field of fxTextureFields){
    const key=material[field];
    if(!key||textures.has(key))continue;
    const image=source.textures[key];
    if(!image?.src)throw Error('材质缺少贴图 '+key);
    textures.set(key,embedded(source,key)?addEmbeddedTexture(scene,image):addTextureResource(scene,image));
  }
  const library=scene.fxMaterials??={},newId='mat_'+crypto.randomUUID().replaceAll('-','');
  let name=material.name||id,index=1;
  while(Object.values(library).some(m=>m.name===name))name=(material.name||id).slice(0,69)+' '+(++index);
  library[newId]={...remapFxTextures(material,textures),name};
  return newId;
}

// Uniform field shell for node materials, renderer textures and material maps.
export function resourceField(api,select,{kind,id,create,choose,clear,save,extra=[],locked=false}){
  const scene=api.project(),local=embedded(scene,id),material=kind==='material';
  const label=material?'材质':'纹理',item=(material?scene.fxMaterials:scene.textures)?.[id];
  const box=document.createElement('div');
  box.className='fx-resource-field';box.dataset.resourceKind=kind;
  if(local)box.dataset.embedded='true';
  select.replaceWith(box);
  const thumb=document.createElement('span');thumb.className='fx-ref-thumb';
  if(material&&item)thumb.style.setProperty('--swatch',item.color||'#ffffff');
  else if(item?.src){const image=document.createElement('img');image.src=item.src;image.alt='';thumb.append(image);}
  else thumb.innerHTML=icon(material?'layers':'image',14);
  const add=document.createElement('button');
  add.className='fx-ref-add';add.type='button';add.innerHTML=icon('plus',14);
  if(material)add.dataset.fxmAdd='';
  add.title='新建内嵌'+label;add.setAttribute('aria-label',add.title);
  box.append(thumb,select,add);
  const blocked=()=>locked||!box.isConnected||!api.canEdit()||select.matches(':disabled');
  bindResourcePicker(select,{kind,host:box,stop:api.stop,
    items:()=>material?api.materials().map(item=>item.active?{...item,id:item.materialId}:item):textureChoices(scene,api.textures()),
    choose:item=>{if(!blocked())choose(item.id);}});
  add.disabled=locked||select.disabled;
  add.onclick=()=>{if(!blocked())create(add);};
  select.title=(local?'内嵌'+label+' · 右键保存到资源库':item?.name||'选择或拖入'+label)+' · ＋ 新建内嵌'+label;
  select.onchange=()=>{if(!blocked())choose(select.value);};
  function context(x,y){
    const options=[{label:'新建内嵌'+label,action:()=>create(add)},...extra];
    if(item&&local)options.push({label:'保存到资源库…',action:save});
    if(item)options.push({label:'清除引用',action:clear});
    api.menu({label:label+'引用',x,y,items:options});
  }
  box.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();if(!blocked())context(e.clientX,e.clientY);};
  select.onkeydown=e=>{
    if(!blocked()&&(e.key==='ContextMenu'||e.key==='F10'&&e.shiftKey)){
      e.preventDefault();e.stopPropagation();const r=box.getBoundingClientRect();context(r.left,r.bottom);
    }
  };
  box.ondragover=e=>{
    const asset=api.drag();
    if(!asset)return;
    e.preventDefault();e.stopPropagation();
    const ok=!blocked()&&asset.kind===kind;
    e.dataTransfer.dropEffect=ok?'copy':'none';box.classList.toggle('accept',ok);
  };
  box.ondragleave=e=>{if(!box.contains(e.relatedTarget))box.classList.remove('accept');};
  box.ondrop=e=>{
    e.preventDefault();e.stopPropagation();box.classList.remove('accept');
    const asset=api.drag();
    if(!blocked()&&asset?.kind===kind)choose(asset.id,asset);
  };
}

export function saveDialog(api,kind,id){
  const scene=api.project(),material=kind==='material';
  api.stop();
  const context=api.captureContext(),entry=(material?scene.fxMaterials:scene.textures)[id];
  api.modal('保存到资源库','<form id="fxm-form"><label class="field"><span>资源名称</span><input id="fxm-name" class="input" maxlength="80" required></label></form>',
    '<button class="btn primary" type="submit" form="fxm-form">保存到资源库</button>');
  const form=document.getElementById('fxm-form'),input=form.querySelector('input');
  input.value=entry.name;input.focus();input.select();
  form.onsubmit=e=>{
    e.preventDefault();
    if(!api.contextIsCurrent(context))return api.toast('当前场景已改变。',true);
    if(api.commit('保存到资源库',next=>publishResource(next,kind,id,input.value))){
      api.closeDialog();api.reveal(kind,id);
    }
  };
}

export function textureField(api,select,apply,locked){
  const scene=api.project(),id=select.value;
  for(const option of [...select.options]){
    if(!embedded(scene,option.value))continue;
    if(option.value!==id)option.remove();else option.textContent='内嵌 · '+option.textContent;
  }
  const sources=api.textures(),known=new Set([...select.options].map(o=>scene.textures[o.value]?.src));
  for(const item of sources)if(!known.has(item.src))select.add(new Option('项目 · '+item.name,item.id));
  const assign=(next,key)=>{apply(next,key);releaseEmbedded(next);};
  function choose(key){
    const source=sources.find(item=>item.id===key);
    if(source){
      const next=copyScene(scene);
      const entry=Object.entries(scene.textures).find(([k,t])=>!embedded(scene,k)&&!t.instanceOwner&&!t.fxLinkTexture&&t.src===source.src);
      assign(next,entry?.[0]??addTextureResource(next,source));
      return api.install(next,'引用项目纹理',api.captureContext()).catch(error=>{api.toast(error.message,true);api.refresh();});
    }
    if(!api.commit('引用纹理',next=>assign(next,key)))api.refresh();
  }
  function create(){
    api.stop();
    const context=api.captureContext(),input=document.createElement('input');
    input.type='file';input.accept='image/png,image/webp,image/jpeg';
    input.onchange=async()=>{
      const file=input.files[0];if(!file)return;
      try{
        const src=await api.fileData(file),image=await api.loadImage(src);
        if(!api.contextIsCurrent(context))throw Error('当前场景已改变。');
        const next=copyScene(scene);
        assign(next,addEmbeddedTexture(next,{src,width:image.naturalWidth,height:image.naturalHeight,name:file.name}));
        await api.install(next,'新建内嵌纹理',context);
      }catch(error){api.toast(error.message,true);}
    };
    input.click();
  }
  resourceField(api,select,{kind:'texture',id,create,choose,clear:()=>choose(''),locked,
    save:()=>saveDialog(api,'texture',id)});
}

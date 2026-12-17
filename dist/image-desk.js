import {bindResourcePicker,textureChoices} from './resource-picker.js';
import {fresh,isSpatialNode} from './asset-model.js';
import {applyEdit,getLayerTextureId} from './engine.js';
import {assertEditableLayer,assertEditableNode,isSceneInstance} from './scene-guards.js';
import {copyScene} from './scene-copy.js';
import {getImageTrack,getLayerAppearance,sampleImageKey,upsertImageKey,paintImageCrop,imageFrame,resolveImageLayer} from './image-tracks.js';
import {openSpriteEditor} from './sprite-editor.js';
import {spriteKeyGeometry} from './sprite-slicer.js';
import {applyLayerSwapsToProject} from './animation-blend.js';
import {costumeAt,wardrobeFrame} from './mesh-motion.js';
import {embedded,addEmbeddedTexture,releaseEmbedded} from './fx-resource-field.js';
import {icon} from './icons.js';
import {addTextureResource,decodeResourceDragMany,RESOURCE_MIME} from './resource-model.js';

const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
const ordinary=layer=>!layer.carrier&&!layer.skin&&!layer.surface;
const full=t=>({x:0,y:0,width:t.width,height:t.height});
const blankName='透明空帧';
const blankImage='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';

const round=v=>Math.round(v*1e9)/1e9;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const option=(id,name)=>`<option value="${esc(id)}">${esc(name)}</option>`;
const numberField=(id,name,min='')=>`<label class="field"><span>${name}</span><input type="number" id="${id}" class="input" step="any" ${min===''?'':'min="'+min+'"'}></label>`;
const anchors=['左上','上中','右上','左中','中心','右中','左下','下中','右下'];
const previewPreferenceKey='atelier-motion-image-preview';
const defaultPreviewHeight=180,minPreviewHeight=48,maxPreviewHeight=600;
const previewHeight=value=>Number.isFinite(value)?Math.max(minPreviewHeight,Math.min(maxPreviewHeight,Math.round(value))):defaultPreviewHeight;

function target(doc,nodeId,layerId){
  const node=assertEditableNode(doc,nodeId);
  if(!isSpatialNode(node)||node.locked||isSceneInstance(node))throw Error('请选择可编辑的 Node2D 或图片节点。');
  if(!layerId)return {node};
  const layer=assertEditableLayer(doc,layerId);
  if(!layer||layer.bone!==nodeId||!ordinary(layer)||layer.locked)throw Error('请选择未锁定的普通图片附件。');
  return {node,layer};
}

// Removing an attachment leaves the node, its transforms and all texture
// resources untouched. Never discard animation data on behalf of the user.
export function detachImage(doc,nodeId,layerId){
  const {layer}=target(doc,nodeId,layerId);
  if(!layer)throw Error('请选择要解除的图片附件。');
  for(const clip of doc.animations){
    const name=clip.name||clip.id;
    if(getImageTrack(clip,layerId).length)throw Error(`动作「${name}」仍有图片关键帧，请先删除这些键。`);
    if(clip.fxKeys?.['layer:'+layerId])throw Error(`动作「${name}」仍有材质参数关键帧，请先删除这些键。`);
    if(Object.hasOwn(clip.layerSwaps||{},layerId))throw Error(`动作「${name}」仍引用此附件，请先取消该动作的部件切换。`);
  }
  if(doc.layers.some(item=>item.sourceSplit?.sourceLayerId===layerId))throw Error('此附件仍是拆层部件的原图，无法解除。');
  for(const clip of doc.animations)if(clip.imageTracks?.[layerId]){
    delete clip.imageTracks[layerId];
    if(!Object.keys(clip.imageTracks).length)delete clip.imageTracks;
  }
  doc.layers.splice(doc.layers.indexOf(layer),1);
  if(doc.selectedLayer===layerId)doc.selectedLayer=doc.layers.find(l=>l.bone===nodeId&&!l.carrier)?.id||null;
}

function baseKey(doc,layer){
  const key={texture:layer.texture},rect=layer.rect;
  for(const id of Object.keys(getLayerAppearance(doc,layer).catalog)){
    const texture=getLayerTextureId(doc,layer,id);
    if(texture!==layer.texture)(key.textureOverrides??={})[id]=texture;
  }
  if(rect.x||rect.y||[layer.texture,...Object.values(key.textureOverrides||{})].some(id=>{
    const t=doc.textures[id];return rect.width!==t.width||rect.height!==t.height;
  }))key.rect={...rect};
  return key;
}

export function resolveInspectorImage(doc,layer,{action,time,preview=false,displayed}={}){
  const drawn=preview&&displayed;
  const renderDoc=drawn?.renderProject||(preview&&!drawn&&action&&(action.appearance||action.layerSwaps)?applyLayerSwapsToProject(doc,action.appearance,action.layerSwaps):doc);
  const item=renderDoc===doc?layer:renderDoc.layers.find(current=>current.id===layer.id)||layer;
  const key=preview?(drawn?drawn.pose[imageFrame]?.get(layer.id):sampleImageKey(action,layer.id,time)):null;
  const pose=drawn?.pose||(key?{[imageFrame]:new Map([[layer.id,key]])}:null);
  const appearance=pose?.[wardrobeFrame]?.appearance||(!drawn&&preview&&costumeAt(action,time)?.appearance)||renderDoc.appearance;
  const frame=resolveImageLayer(renderDoc,item,pose,appearance);
  const textureId=getLayerTextureId(renderDoc,frame,appearance),texture=renderDoc.textures[textureId];
  return {frame,key,textureId,texture,context:getLayerAppearance(renderDoc,frame,appearance)};
}

// Keep key offsets relative to the base attachment in storage. The inspector
// always displays the same coordinates relative to the node, in both modes.
export function editImageField(doc,{nodeId,layerId,animationId,time,recording},change){
  const {node,layer}=target(doc,nodeId,layerId),clip=doc.animations.find(a=>a.id===animationId);
  const frame=recording&&sampleImageKey(clip,layerId,time);
  const key=frame?structuredClone(frame):recording?baseKey(doc,layer):{
    texture:layer.texture,rect:{...layer.rect},textureOverrides:{...layer.textureOverrides}
  };
  const original=key.texture;
  change(key,layer,node);
  if(key.texture!==original||key.textureOverrides&&Object.keys(key.textureOverrides).length)delete key.empty;
  const texture=doc.textures[key.texture];
  if(!texture||texture.placeholder)throw Error('请先为节点指定图片。');
  if(doc.textures[original]?.placeholder){
    const scale=Math.min(1,doc.canvas.width/texture.width,doc.canvas.height/texture.height);
    key.width=texture.width*scale;key.height=texture.height*scale;
    key.x=node.x-layer.x-key.width/2;key.y=node.y-layer.y-key.height/2;
  }
  if(recording)return upsertImageKey(clip,layerId,{...key,time});
  if(key.texture!==layer.texture)layer.appearanceLinked=false;
  layer.texture=key.texture;layer.rect=key.rect||full(texture);
  if(key.textureOverrides&&Object.keys(key.textureOverrides).length)layer.textureOverrides=key.textureOverrides;
  else delete layer.textureOverrides;
  layer.x+=key.x??0;layer.y+=key.y??0;
  layer.width=key.width??layer.width;layer.height=key.height??layer.height;
}

export function insertBlankExposure(project,{nodeId,layerId,animationId,time,interval}){
  const next=copyScene(project),{layer}=target(next,nodeId,layerId);
  const clip=next.animations.find(action=>action.id===animationId);
  if(!layer||!clip||!Number.isFinite(time)||!Number.isFinite(interval)||time<0||time>=clip.duration||interval<=0)
    throw Error('请在图片轨的动作终点前插入透明空帧。');
  const old=sampleImageKey(clip,layerId,time);
  if(old?.empty)return null;
  const restore=round(time+interval);
  const nextKey=getImageTrack(clip,layerId).find(key=>key.time>time+1e-7);
  if(restore<clip.duration&&(!nextKey||nextKey.time>restore+1e-7)){
    upsertImageKey(clip,layerId,{...(old??baseKey(next,layer)),time:restore});
  }
  const texture=Object.keys(next.fxEmbedded||{}).find(id=>next.textures[id]?.src===blankImage)??
    addEmbeddedTexture(next,{name:blankName,src:blankImage,width:1,height:1});
  upsertImageKey(clip,layerId,{time,texture,empty:true});
  return next;
}

export function imageAtlasCells(id,texture,columns,rows,start,count){
  if(!texture?.src||![columns,rows,start,count].every(Number.isSafeInteger)||columns<1||rows<1||
    texture.width%columns||texture.height%rows||start<0||count<1||count>1200||start+count>columns*rows)
    throw Error('请用整像素划分图集，选择有效的起始格和 1 至 1200 张图片。');
  const width=texture.width/columns,height=texture.height/rows;
  return Array.from({length:count},(_,i)=>{
    const index=start+i;
    return {id,name:String(index),rect:{x:index%columns*width,y:Math.floor(index/columns)*height,width,height}};
  });
}

// A sequence is a single undo step, including its new textures and any
// duration extension. Extend without stretching unrelated authored keys.
export function insertImageSequence(project,{nodeId,layerId,animationId,time,interval,images,attachment=false,actualSize=false}){
  target(project,nodeId,layerId);
  const clip=project.animations.find(a=>a.id===animationId);
  if(!clip||!Number.isFinite(time)||time<0||time>clip.duration||!Number.isFinite(interval)||interval<=0)throw Error('请选择有效的动作时间和每张停留帧数。');
  if(!images.length||attachment&&images.length!==1)throw Error('请选择要添加的图片。');
  const end=attachment?0:round(time+images.length*interval);
  if(end>120&&end>clip.duration)throw Error('序列超出 120 秒，请减少停留帧数或拆分动作。');
  const next=end>clip.duration+1e-9?applyEdit(project,{type:'set_duration',animationId,duration:end,scaleKeys:false}):copyScene(project);
  const animation=next.animations.find(a=>a.id===animationId);
  let {node,layer}=target(next,nodeId,layerId);
  const ordered=[...images].sort((a,b)=>collator.compare(a.name,b.name));
  const ids=ordered.map(image=>{
    const id=image.embedded?addEmbeddedTexture(next,image):image.src?addTextureResource(next,image):image.id,t=next.textures[id];
    if(!t?.src||t.instanceOwner||t.placeholder)throw Error('请使用当前项目中可编辑的图片纹理。');
    return id;
  });
  if(!layer){
    const t=next.textures[ids[0]],rect=ordered[0].rect??full(t);
    const scale=Math.min(1,next.canvas.width/rect.width,next.canvas.height/rect.height);
    const width=rect.width*scale,height=rect.height*scale;
    layer={id:fresh(next.layers,node.id+'_image'),name:t.name||node.name,bone:node.id,texture:ids[0],
      z:Math.max(0,...next.layers.map(l=>l.z),...next.bones.map(n=>n.emitter?.z??n.trail?.z??0))+1,
      appearanceLinked:false,visible:true,locked:false,opacity:1,rotation:0,
      x:node.x-width/2,y:node.y-height/2,width,height,rect:{...rect}};
    next.layers.push(layer);
  }
  if(!attachment){
    const placeholder=next.textures[layer.texture].placeholder;
    const keys=ids.map((texture,index)=>{
      const key={time:index?round(time+index*interval):time,texture};
      const t=next.textures[texture],rect=ordered[index].rect;
      if(ordered[index].spriteId)key.spriteId=ordered[index].spriteId;
      if(rect){
        if(rect.x<0||rect.y<0||rect.width<=0||rect.height<=0||rect.x+rect.width>t.width||rect.y+rect.height>t.height)
          throw Error('图集裁区超出纹理范围。');
        key.rect={...rect};
      }
      if(ordered[index].pivot){
        const geom=spriteKeyGeometry({rect:rect??full(t),pivot:ordered[index].pivot},layer,actualSize||placeholder);
        key.width=geom.width;key.height=geom.height;key.x=geom.x;key.y=geom.y;
      }else if(actualSize||placeholder){
        const {width,height}=rect??t;
        const scale=actualSize?1:Math.min(1,next.canvas.width/width,next.canvas.height/height);
        key.width=width*scale;key.height=height*scale;
        key.x=(layer.width-key.width)/2;key.y=(layer.height-key.height)/2;
      }
      return key;
    });
    // Merge once to avoid repeatedly cloning and sorting a long sequence.
    const existing=getImageTrack(animation,layer.id);
    let cursor=0;
    const retained=existing.filter(k=>{
      while(cursor<keys.length&&keys[cursor].time<k.time-1e-7)cursor++;
      return cursor>=keys.length||Math.abs(keys[cursor].time-k.time)>1e-7;
    });
    (animation.imageTracks??={})[layer.id]=[...retained,...keys].sort((a,b)=>a.time-b.time);
  }
  return {next,layerId:layer.id,ids};
}

export function createImageDesk({project,animation,state,step,canEdit,commit,stop,seek,ensureAnimationContext,refresh,bindNumeric,prepareEdit,displayedFrame,
  captureContext,contextIsCurrent,imageFile,fileData,loadImage,install,selectNodes,showInspector,getProjectTexture,projectTextures,droppedAssetId,toast,getTextureImage,menu,saveTexture,modal,closeDialog}){
  let hold=1,actualSize=false,panel=null;
  const view=document.defaultView;
  let previewPreferences={height:defaultPreviewHeight,collapsed:false},resize=null;
  try{
    const saved=JSON.parse(view.localStorage.getItem(previewPreferenceKey));
    previewPreferences={height:previewHeight(saved?.height),collapsed:saved?.collapsed===true};
  }catch(_){/* Inspector preferences remain available for the session. */}

  function renderPreviewPreferences(preview,height=previewPreferences.height){
    const collapsed=previewPreferences.collapsed,toggle=preview.querySelector('#imagePreviewToggle'),grip=preview.querySelector('.image-preview-resize');
    preview.style.setProperty('--image-preview-height',`${height}px`);
    preview.querySelector('#imagePreviewBody').hidden=grip.hidden=collapsed;
    toggle.setAttribute('aria-expanded',String(!collapsed));
    grip.setAttribute('aria-valuenow',String(height));
  }
  function setPreviewPreferences(preferences){
    cancelPreviewResize();
    previewPreferences={height:previewHeight(preferences?.height),collapsed:preferences?.collapsed===true};
    try{view.localStorage.setItem(previewPreferenceKey,JSON.stringify(previewPreferences));}catch(_){/* Storage is optional. */}
    if(panel?.preview?.isConnected)renderPreviewPreferences(panel.preview);
  }
  function onResizeEscape(event){
    if(event.key==='Escape'&&resize){event.preventDefault();event.stopImmediatePropagation();cancelPreviewResize();}
  }
  function finishPreviewResize(commitHeight=false){
    if(!resize)return;
    const {grip,preview,id,start,height}=resize;
    resize=null;
    document.removeEventListener('keydown',onResizeEscape,true);
    view.removeEventListener('blur',cancelPreviewResize);
    if(grip.hasPointerCapture(id))grip.releasePointerCapture(id);
    if(commitHeight&&height!==start&&preview.isConnected)setPreviewPreferences({...previewPreferences,height});
    else renderPreviewPreferences(preview);
  }
  function cancelPreviewResize(){finishPreviewResize();}
  function bindPreview(preview){
    const grip=preview.querySelector('.image-preview-resize'),canvas=preview.querySelector('canvas');
    const visibleHeight=()=>Math.round(canvas.getBoundingClientRect().height);
    preview.querySelector('#imagePreviewToggle').onclick=()=>setPreviewPreferences({...previewPreferences,collapsed:!previewPreferences.collapsed});
    grip.onpointerdown=event=>{
      if(event.button!==0||!event.isPrimary||resize)return;
      event.preventDefault();
      const start=visibleHeight();
      resize={grip,preview,id:event.pointerId,y:event.clientY,start,height:start};
      grip.focus({preventScroll:true});grip.setPointerCapture(event.pointerId);
      document.addEventListener('keydown',onResizeEscape,true);
      view.addEventListener('blur',cancelPreviewResize);
    };
    grip.onpointermove=event=>{
      if(resize?.id!==event.pointerId||resize.grip!==grip)return;
      renderPreviewPreferences(preview,previewHeight(resize.start+resize.y-event.clientY));
      resize.height=visibleHeight();
    };
    for(const type of ['pointerup','pointercancel','lostpointercapture'])grip.addEventListener(type,event=>{
      if(resize?.id===event.pointerId&&resize.grip===grip)finishPreviewResize(type==='pointerup');
    });
    grip.onkeydown=event=>{
      if(!['ArrowUp','ArrowDown'].includes(event.key)||event.altKey||event.ctrlKey||event.metaKey)return;
      event.preventDefault();event.stopPropagation();
      const start=visibleHeight();
      renderPreviewPreferences(preview,previewHeight(start+(event.key==='ArrowUp'?12:-12)));
      const height=visibleHeight();
      if(height!==start)setPreviewPreferences({...previewPreferences,height});else renderPreviewPreferences(preview);
    };
    renderPreviewPreferences(preview);
  }
  function tick(){
    if(panel?.root.isConnected)panel.update();
    else{cancelPreviewResize();panel=null;}
  }
  function select(layerId,time){
    const layer=project().layers.find(l=>l.id===layerId);
    if(!layer||layer.instanceOwner)return;
    const changed=state.right!=='properties'||state.selected!==layer.bone||state.selectedLayer!==layerId||state.inspectLayer;
    state.right='properties';state.selected=layer.bone;state.selectedIds=[layer.bone];state.selectedLayer=layerId;state.inspectLayer=false;
    if(Math.abs(state.time-time)>1e-8||state.stage==='assets')seek(time);
    if(changed||!panel?.root.isConnected||panel.layerId!==layerId)refresh();
    showInspector();
    const root=panel?.root;
    if(root?.isConnected&&root.dataset.dccCollapsed==='true')root.querySelector('[data-dcc-toggle]')?.click();
    root?.scrollIntoView({block:'nearest'});
  }
  async function readFiles(files){
    const images=[];
    for(const source of files){
      const file=imageFile(source),src=await fileData(file),im=await loadImage(src);
      images.push({name:file.name.replace(/\.[^.]+$/,''),src,width:im.naturalWidth,height:im.naturalHeight});
    }
    return images;
  }
  function request(nodeId,layerId,time,attachment=false){
    if(!canEdit())throw Error('当前工作区正在保存或只读，请稍后再修改。');
    target(project(),nodeId,layerId);
    stop();
    const context=captureContext(),animationId=animation().id,interval=step()*hold;
    return async input=>{
      const images=await input;
      if(!contextIsCurrent(context)||animation().id!==animationId)throw Error('工程或动作已改变，请重新导入图片。');
      const result=insertImageSequence(project(),{nodeId,layerId,animationId,time,interval,images,attachment,actualSize});
      const label=attachment?'添加图片附件':images.length===1?'插入图片关键帧':'导入图片序列';
      await install(result.next,label,context,null,result.ids.filter(id=>!embedded(result.next,id)),{animationId,onInstall:()=>{
        selectNodes([nodeId],{layerId:result.layerId,refresh:false});
        if(!attachment){ensureAnimationContext();state.time=time;}
      }});
      if(!attachment)select(result.layerId,time);
      toast(attachment?'已将图片挂到当前节点':`已写入 ${images.length} 张图片 · ${animation().name}`);
    };
  }
  function droppedImages(transfer,event){
    const doc=project(),files=[...(transfer.files||[])];
    if(files.length)return readFiles(files);
    const data=transfer.getData(RESOURCE_MIME);
    if(data)return decodeResourceDragMany(doc,data).map(r=>{
      if(r.kind!=='texture')throw Error('图片轨仅接受图片纹理。');
      return {id:r.id,name:doc.textures[r.id].name};
    });
    const asset=getProjectTexture(droppedAssetId(event));
    if(!asset?.src)throw Error('图片资源已不存在，请重新选择。');
    return [asset];
  }
  async function drop(layerId,time,event,nodeId){
    const doc=project();
    nodeId??=doc.layers.find(l=>l.id===layerId)?.bone;
    if(!layerId){
      const layers=doc.layers.filter(l=>l.bone===nodeId&&ordinary(l)&&!l.instanceOwner);
      layerId=(layers.find(l=>l.id===state.selectedLayer)||layers[0])?.id;
    }
    return request(nodeId,layerId,time)(droppedImages(event.dataTransfer,event));
  }
  function pick(nodeId,layerId,attachment){
    try{
      const add=request(nodeId,layerId,state.time,attachment),input=document.createElement('input');
      input.type='file';input.accept='image/png,image/jpeg,image/webp';input.multiple=!attachment;
      input.onchange=()=>{if(input.files.length)add(readFiles([...input.files])).catch(error=>toast(error.message,true));};
      input.click();
    }catch(error){toast(error.message,true);}
  }

  async function blank(layerId,time){
    try{
      if(!canEdit())throw Error('当前工作区正在保存或只读，请稍后再修改。');
      stop();
      const doc=project(),context=captureContext(),animationId=animation().id,nodeId=doc.layers.find(layer=>layer.id===layerId)?.bone;
      const next=insertBlankExposure(doc,{nodeId,layerId,animationId,time,interval:step()});
      if(!next)return;
      await install(next,'插入透明空帧',context,null,[],{animationId,onInstall:()=>{
        ensureAnimationContext();state.time=time;
      }});
      select(layerId,time);
    }catch(error){toast(error.message,true);}
  }

  function atlas(nodeId,layerId,textureId){
    try{
      const add=request(nodeId,layerId,state.time),doc=project();
      const textures=Object.entries(doc.textures).filter(([,texture])=>texture.src&&!texture.placeholder&&!texture.instanceOwner);
      if(!textures.length)throw Error('请先导入图集纹理。');
      modal('导入图集序列',`<label class="field">图集<select class="input" id="imageAtlasTexture">${textures.map(([id,t])=>option(id,t.name||id)).join('')}</select></label>
        ${numberField('imageAtlasColumns','列数',1)}${numberField('imageAtlasRows','行数',1)}
        ${numberField('imageAtlasStart','起始格（从 0 开始）',0)}${numberField('imageAtlasCount','图片数量',1)}`,
        '<button class="btn primary" id="imageAtlasApply" type="button">导入</button>');
      const get=id=>document.getElementById('imageAtlas'+id);
      if(textures.some(([id])=>id===textureId))get('Texture').value=textureId;
      const values=[['Columns',1],['Rows',1],['Start',0],['Count',1]];
      for(const [field,value] of values){get(field).value=value;get(field).step=1;}
      get('Apply').onclick=()=>{
        try{
          const id=get('Texture').value,args=values.map(([field])=>get(field).valueAsNumber);
          const cells=imageAtlasCells(id,doc.textures[id],...args);
          closeDialog();add(cells).catch(error=>toast(error.message,true));
        }catch(error){toast(error.message,true);}
      };
    }catch(error){toast(error.message,true);}
  }

  function mount(host,node,layers,{attachment=false,hidden=false}={}){
    cancelPreviewResize();
    if(state.stage==='rig')return;
    const doc=project(),usable=layers.filter(ordinary);
    const layer=usable.find(l=>l.id===state.selectedLayer)||usable[0];
    const existing=layers.find(l=>l.id===state.selectedLayer)||layers[0];
    const previewOnly=existing&&(node.instanceOwner||isSceneInstance(node)||!layer||!ordinary(existing)&&state.selectedLayer===existing.id);
    if(!previewOnly&&(node.instanceOwner||isSceneInstance(node)||!layer&&(attachment||node.kind!=='group'&&node.kind!=='sprite')))return;
    const preview=document.createElement('section');
    preview.className='panel-section image-preview';preview.dataset.dccStatic='';
    preview.innerHTML=`<div class="image-preview-resize" role="separator" aria-orientation="horizontal" aria-label="调整当前图片高度" aria-valuemin="${minPreviewHeight}" aria-valuemax="${maxPreviewHeight}" aria-controls="imagePreviewBody" tabindex="0"></div>
      <h3 class="section-title dcc-section-heading"><button id="imagePreviewToggle" class="dcc-section-toggle" type="button" aria-controls="imagePreviewBody" aria-label="当前图片"></button><label for="imagePreviewToggle">当前图片</label><small id="imageFrameTime"></small></h3>
      <div id="imagePreviewBody"><canvas width="640" height="420" aria-label="当前图片帧"></canvas><div class="image-preview-meta"><span id="imageFrameName"></span><small id="imageFrameSize"></small></div></div>`;
    bindPreview(preview);
    const inPreview=()=>!hidden&&state.stage!=='assets'&&state.stage!=='rig';
    const sample=item=>{
      const live=project(),layer=live===doc?item:live.layers.find(l=>l.id===item.id)||item;
      return resolveInspectorImage(live,layer,{action:animation(),time:state.time,preview:inPreview(),displayed:displayedFrame?.()});
    };
    const canvas=preview.querySelector('canvas'),frameName=preview.querySelector('#imageFrameName');
    const frameSize=preview.querySelector('#imageFrameSize'),frameTime=preview.querySelector('#imageFrameTime');
    const setText=(element,value)=>{if(element.textContent!==value)element.textContent=value;};
    let lastImage,lastTexture,lastPaint;
    const paint=({frame,key,textureId,texture},item,thumbnail)=>{
      preview.hidden=!texture||!!texture.placeholder;
      const linked=!!item.instanceOwner;
      const time=key?`${key.time.toFixed(3)} s`:'';
      setText(frameTime,linked?(time?`引用 · ${time}`:'引用'):time?`${time} · ${getImageTrack(animation(),item.id).length} 键`:'');
      const name=preview.hidden?'未指定图片':texture.name||textureId;
      const image=getTextureImage(textureId),rect=frame.rect;
      const signature=JSON.stringify([textureId,image?.complete,rect.x,rect.y,rect.width,rect.height,frame.width,frame.height,frame.x,frame.y]);
      const changed=lastImage!==image||lastTexture!==texture||lastPaint!==signature;
      if(!changed)return {name,changed};
      lastImage=image;lastTexture=texture;lastPaint=signature;
      setText(frameName,name);frameName.title=name;
      const size=`${round(frame.width)} × ${round(frame.height)} px`,crop=`${round(rect.width)} × ${round(rect.height)}`;
      setText(frameSize,preview.hidden?'':frame.width===rect.width&&frame.height===rect.height?size:`${size} · 裁区 ${crop}`);
      frameSize.title=`裁区 ${round(rect.x)}, ${round(rect.y)} · ${crop} px`;
      paintImageCrop(canvas,image,texture,rect);
      if(thumbnail)paintImageCrop(thumbnail,image,texture,rect);
      return {name,changed};
    };
    if(previewOnly){
      host.append(preview);
      const update=()=>paint(sample(existing),existing);
      panel={root:preview,preview,update};update();return;
    }
    const root=document.createElement('section');
    root.className='panel-section image-desk';root.dataset.dccKey='image-desk';
    const textures=Object.entries(doc.textures).filter(([id,t])=>!doc.fxEmbedded?.[id]&&!t.instanceOwner&&!t.placeholder);
    const options=textures.map(([id,t])=>option(id,t.name||id)).join('');
    const placeholder=layer&&doc.textures[layer.texture]?.placeholder;
    const title=node.kind==='sprite'?'Sprite2D':'图片附件';
    const disabled=!!(node.locked||layer?.locked||!canEdit()||hidden&&state.autoKey);
    root.innerHTML=`<h3 class="section-title">${title}<span class="badge" id="imageKeyStatus"></span></h3>
      <fieldset ${disabled?'disabled':''}>
      ${usable.length>1?`<label class="field"><span>当前附件</span><select class="input" id="imageKeyLayer">${usable.map(l=>option(l.id,l.name)).join('')}</select></label>`: ''}
      <div class="field image-object-row"><span>图片</span><div class="image-object" title="可拖入一张图片或项目纹理">
      ${layer&&!attachment?`<button type="button" data-open-attachment="${esc(layer.id)}" aria-label="编辑图片附件" title="编辑图片附件"><canvas width="48" height="48"></canvas></button>`:'<canvas width="48" height="48"></canvas>'}
      <select class="input" aria-label="图片资源" id="${layer?'imageKeyTexture':'imageAttachTexture'}">${!layer||placeholder?option('','未指定 (Texture2D)'):''}${options}</select>
      <button id="imageBrowse" type="button" aria-label="从文件选择图片" title="从文件选择图片">${icon('folder',14)}</button>
      <button id="imageLocal" type="button" aria-label="新建内嵌纹理" title="新建内嵌纹理">${icon('plus',14)}</button></div></div>
      ${layer?`<div class="field" id="imageOverrideField"><span></span><div class="fx-resource-field"><select class="input" aria-label="外观纹理" id="imageKeyOverride">${option('','跟随图片')}${options}</select><button type="button" class="fx-ref-add" id="imageOverrideLocal" aria-label="新建内嵌外观纹理" title="新建内嵌纹理">${icon('plus',14)}</button></div></div>
      <div class="image-key-pair image-metrics">${numberField('imageKeyX','偏移 X')}${numberField('imageKeyY','偏移 Y')}${numberField('imageKeyWidth','宽度',.001)}${numberField('imageKeyHeight','高度',.001)}</div>
      <label class="field"><span>锚点</span><select class="input" id="imageKeyAnchor">${option('','自定义')}${anchors.map((name,i)=>option(i,name)).join('')}</select></label>
      <details class="image-key-geometry"><summary>裁区与尺寸</summary>
      <div class="image-key-pair">${numberField('imageCropX','裁区 X',0)}${numberField('imageCropY','裁区 Y',0)}${numberField('imageCropWidth','裁区宽',1)}${numberField('imageCropHeight','裁区高',1)}</div>
      <div class="image-key-pair"><button class="btn secondary small" id="imageKeyFull">使用整图</button><button class="btn secondary small" id="imageKeyOriginal">原像素大小</button></div>
      </details>`:''}
      <details class="image-import"><summary>图片序列与附件</summary>
      <div class="image-import-options"><label class="field"><span>每张停留</span><input type="number" min="1" step="1" id="imageHoldFrames" class="input" value="${hold}"><span>帧</span></label><label><input type="checkbox" id="imageImportOriginal" ${actualSize?'checked':''}>原尺寸</label></div>
      <button class="btn secondary small" id="imageSequence">${layer?'导入图片序列':'导入序列'}</button>
      <button class="btn secondary small" id="imageAtlas">导入图集序列…</button>
      <button class="btn primary small" id="imageSpriteEditor">Sprite 切片编辑器…</button>
      <small class="image-key-hint" id="imageImportHint"></small>
      <div class="image-key-pair">${!attachment?'<button class="btn secondary small" id="imageAttach">添加附件</button>':''}${layer?'<button class="btn ghost small" id="imageDetach" title="仅解除该图片，保留节点和纹理资源，可撤销">解除附件</button>':''}</div></details></fieldset>`;
    if(attachment)host.firstElementChild.after(root);
    else host.querySelector('.node-transform-section').before(root);
    if(layer)host.append(preview);
    const el=id=>root.querySelector('#'+id);
    const report=error=>{toast(error.message,true);refresh();};
    const object=root.querySelector('.image-object');
    const primary=el(layer?'imageKeyTexture':'imageAttachTexture'),override=el('imageKeyOverride');
    function localOptions(select,value){
      const current=select.querySelector('[data-embedded]');
      if(current?.value===value)return;
      current?.remove();
      if(embedded(doc,value)){
        const entry=new Option('内嵌 · '+doc.textures[value].name,value);
        entry.dataset.embedded='';select.add(entry);
      }
    }
    function fieldActions(host,select,button,isOverride=false){
      const create=()=>{
        stop();
        const input=document.createElement('input');
        input.type='file';input.accept='image/png,image/jpeg,image/webp';
        const context=captureContext(),at=state.time,clip=animation().id;
        input.onchange=()=>{
          if(!input.files.length)return;
          if(!contextIsCurrent(context)||at!==state.time||animation().id!==clip)return toast('当前画面已改变，请重新选择。',true);
          assign(readFiles([...input.files]),true,isOverride).catch(report);
        };
        input.click();
      };
      button.onclick=create;
      bindResourcePicker(select,{kind:'texture',host,stop,items:()=>textureChoices(doc,projectTextures()),
        choose:item=>{
          if(disabled||!canEdit())return;
          if(Object.hasOwn(doc.textures,item.id)){
            select.value=item.id;select.dispatchEvent(new Event('change',{bubbles:true}));
          }else assign([item],false,isOverride).catch(report);
        }});
      host.oncontextmenu=e=>{
        if(disabled)return;
        e.preventDefault();e.stopPropagation();
        const id=select.value,items=[{label:'新建内嵌纹理',action:create}];
        if(embedded(doc,id))items.push({label:'保存到资源库…',action:()=>saveTexture(id)});
        menu({x:e.clientX,y:e.clientY,label:'纹理引用',items});
      };
      if(isOverride&&!disabled){
        host.ondragover=e=>{e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';host.classList.add('accept');};
        host.ondragleave=()=>host.classList.remove('accept');
        host.ondrop=e=>{
          e.preventDefault();e.stopPropagation();host.classList.remove('accept');
          try{assign(droppedImages(e.dataTransfer,e),false,true).catch(report);}catch(error){report(error);}
        };
      }
    }
    fieldActions(object,primary,el('imageLocal'));
    if(override)fieldActions(override.parentElement,override,el('imageOverrideLocal'),true);
    async function assign(input,local=false,isOverride=false){
      stop();
      const context=captureContext(),options=writeOptions(),images=await input;
      if(images.length!==1)throw Error('图片字段一次接收一张图片。多张图片请拖入时间轴。');
      if(!contextIsCurrent(context)||options.animationId!==animation().id)throw Error('工程或动作已改变，请重新选择图片。');
      if(!layer)return request(node.id,null,options.time,!options.recording)(local?[{...images[0],embedded:true}]:images);
      const next=copyScene(project()),item=images[0],texture=local?addEmbeddedTexture(next,item):item.src?addTextureResource(next,item):item.id;
      editImageField(next,options,isOverride?key=>{(key.textureOverrides??={})[variant().id]=texture;}:replace(texture));
      releaseEmbedded(next);
      await install(next,local?'新建内嵌纹理':'指定图片',context,null,local?[]:[texture],{animationId:options.animationId,onInstall:prepareEdit});
    }
    if(!disabled){
      object.ondragover=e=>{e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';object.classList.add('drag-over');};
      object.ondragleave=()=>object.classList.remove('drag-over');
      object.ondrop=e=>{
        e.preventDefault();e.stopPropagation();object.classList.remove('drag-over');
        try{assign(droppedImages(e.dataTransfer,e)).catch(report);}catch(error){report(error);}
      };
    }
    el('imageBrowse').onclick=()=>{
      stop();const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp';
      input.onchange=()=>{if(input.files.length)assign(readFiles([...input.files])).catch(report);};input.click();
    };
    if(el('imageAttach'))el('imageAttach').onclick=()=>pick(node.id,null,true);
    if(el('imageAttachTexture'))el('imageAttachTexture').onchange=e=>{
      const id=e.target.value;if(!id)return;
      assign([{id}]).catch(report);
    };
    el('imageSequence').onclick=()=>pick(node.id,layer?.id,false);
    el('imageAtlas').onclick=()=>atlas(node.id,layer?.id,layer?.texture);
    el('imageSpriteEditor').onclick=()=>{
      const tid=layer?.texture||Object.keys(doc.textures).find(k=>doc.textures[k]?.src&&!doc.textures[k]?.placeholder);
      const tex=tid&&project().textures[tid];
      const img=tid&&getTextureImage(tid);
      if(!tex||!img){toast('请先为节点指定或导入一张图集纹理。',true);return;}
      openSpriteEditor({
        textureId:tid,texture:tex,image:img,modal,closeDialog,toast,
        onApply:async sprites=>{
          commit(`更新 Sprite 切片（${sprites.length} 张）`,next=>{
            if(next.textures[tid]){
              next.textures[tid]={...next.textures[tid],sprites:structuredClone(sprites),folder:sprites.length?'Sheets':next.textures[tid].folder};
            }
          });
          refresh();
          toast(`已保存 ${sprites.length} 个 Sprite 切片`);
        },
        onInsertSequence:async (sprites,holdFrames)=>{
          const prevHold=hold;hold=holdFrames;
          try{
            const cells=sprites.map(s=>({id:tid,name:s.name,spriteId:s.id,rect:{...s.rect},pivot:{...s.pivot}}));
            await request(node.id,layer?.id,state.time,false)(Promise.resolve(cells));
          }finally{hold=prevHold;}
        }
      });
    };
    function hint(){
      el('imageImportHint').textContent=hidden&&state.autoKey?'显示节点后可录制。':disabled?'节点或图层已锁定，或工作区只读。':`按文件名自然排序 · ${Math.round(1/step())} FPS · 每张 ${+(hold*step()).toFixed(3)} 秒`;
    }
    el('imageHoldFrames').onchange=e=>{
      const value=e.target.valueAsNumber;
      if(Number.isSafeInteger(value)&&value>=1)hold=value;
      else{e.target.value=hold;toast('停留帧数应为正整数。',true);}
      hint();
    };
    el('imageImportOriginal').onchange=e=>actualSize=e.target.checked;
    hint();
    if(!layer){
      panel={root,update:()=>{},hint};el('imageKeyStatus').textContent='未添加';return;
    }
    el('imageDetach').onclick=()=>{
      stop();
      if(commit('解除图片附件',next=>detachImage(next,node.id,layer.id))){
        selectNodes([node.id]);toast('已解除「'+layer.name+'」，保留节点和纹理，可撤销。');
      }
    };
    if(el('imageKeyLayer')){
      el('imageKeyLayer').value=layer.id;
      el('imageKeyLayer').onchange=e=>{state.selectedLayer=e.target.value;refresh();};
    }
    root.addEventListener('focusin',()=>{if(state.playing)stop();});
    const variant=()=>sample(layer).context;
    const current=()=>inPreview()?sampleImageKey(animation(),layer.id,state.time):null;
    function writeOptions(){return {nodeId:node.id,layerId:layer?.id,animationId:animation().id,time:state.time,recording:state.autoKey};}
    function write(label,change){
      prepareEdit();
      if(!commit(label,next=>{editImageField(next,writeOptions(),change);releaseEmbedded(next);}))refresh();
    }
    function replace(texture){return key=>{
      key.texture=texture;delete key.rect;
      if(key.textureOverrides){
        delete key.textureOverrides[variant().id];
        if(!Object.keys(key.textureOverrides).length)delete key.textureOverrides;
      }
    };}
    el('imageKeyTexture').onchange=e=>{if(e.target.value)write('指定图片',replace(e.target.value));};
    el('imageKeyOverride').onchange=e=>write('更改帧外观',key=>{
      const id=variant().id;
      if(e.target.value)(key.textureOverrides??={})[id]=e.target.value;
      else if(key.textureOverrides){delete key.textureOverrides[id];if(!Object.keys(key.textureOverrides).length)delete key.textureOverrides;}
    });
    const textureFor=key=>project().textures[key.textureOverrides?.[variant().id]||key.texture];
    const rectFor=key=>key.rect||full(textureFor(key));
    const fields={X:'x',Y:'y',Width:'width',Height:'height'};
    const local=(item,field)=>item[field]-node[field];
    for(const [suffix,field] of Object.entries(fields)){
      const offset=field==='x'||field==='y';
      bindNumeric(el('imageKey'+suffix),{label:'调整图片位置与尺寸',prepare:prepareEdit,step:.1,pixelsPerStep:.2,
        // A keyed reset follows the base attachment. A new attachment defaults
        // to centered offsets and the original crop size.
        defaultValue:()=>state.autoKey?(offset?local(layer,field):layer[field]):
          offset?-layer[field==='x'?'width':'height']/2:layer.rect[field],
        scrubStart:()=>state.autoKey?undefined:offset?local(layer,field):layer[field],
        apply:(next,value)=>editImageField(next,writeOptions(),(key,item)=>{key[field]=offset?value-local(item,field):value;})});
      let originalRect;
      bindNumeric(el('imageCrop'+suffix),{label:'调整图片裁区',step:1,pixelsPerStep:1,
        scrubStart:()=>state.autoKey?undefined:layer.rect[field],
        prepare:()=>{prepareEdit();originalRect={...rectFor(current()||baseKey(project(),layer))};},
        apply:(next,value)=>editImageField(next,writeOptions(),key=>{
          const t=textureFor(key),rect={...originalRect,[field]:value};
          if(field==='x')rect.width=Math.min(rect.width,t.width-rect.x);
          if(field==='y')rect.height=Math.min(rect.height,t.height-rect.y);
          key.rect=rect;
        })});
    }
    el('imageKeyFull').onclick=()=>write('使用整图',key=>{delete key.rect;});
    el('imageKeyOriginal').onclick=()=>write('恢复帧原尺寸',key=>{
      const rect=rectFor(key);key.width=rect.width;key.height=rect.height;
    });
    el('imageKeyAnchor').onchange=e=>{
      if(e.target.value==='')return;
      const index=Number(e.target.value);
      write('对齐帧锚点',key=>{
        key.x=node.x-layer.x-(key.width??layer.width)*(index%3)/2;
        key.y=node.y-layer.y-(key.height??layer.height)*Math.floor(index/3)/2;
      });
    };
    const thumbnail=object.querySelector('canvas'),fieldLabel=el('imageOverrideField').querySelector('span'),status=el('imageKeyStatus');
    let lastKey,lastAppearance,lastOverrides;
    const setValue=(input,value)=>{
      const text=String(value);
      if(input!==document.activeElement&&input.value!==text)input.value=text;
    };
    const update=()=>{
      const result=sample(layer),{frame,key,texture:t,context}=result,rect=frame.rect;
      const exact=key&&Math.abs(key.time-state.time)<=1e-7;
      setText(status,hidden?'已隐藏':state.autoKey?(exact?'◆ 已录制':'录制'):exact?'已打键':key?'保持':'基础图');
      const {name,changed}=paint(result,layer,thumbnail);
      const overrides=key?.textureOverrides||(!key&&layer.textureOverrides)||null;
      if(!changed&&key===lastKey&&context.id===lastAppearance&&overrides===lastOverrides)return;
      lastKey=key;lastAppearance=context.id;lastOverrides=overrides;
      object.title=name+' · 可拖入图片或纹理';
      localOptions(primary,key?.texture||frame.texture);
      localOptions(override,overrides?.[context.id]);
      setValue(el('imageKeyTexture'),!t||t.placeholder?'':key?.texture||frame.texture);
      el('imageOverrideField').hidden=Object.keys(context.catalog).length<2&&!overrides;
      setText(fieldLabel,context.catalog[context.id]?.name||context.id);
      setValue(el('imageKeyOverride'),overrides?.[context.id]||'');
      const limits={x:t?.width-1,y:t?.height-1,width:t?.width-rect.x,height:t?.height-rect.y};
      for(const [suffix,field] of Object.entries(fields)){
        const offset=field==='x'||field==='y',crop=el('imageCrop'+suffix),metric=el('imageKey'+suffix);
        setValue(metric,round(offset?local(frame,field):frame[field]));
        setValue(crop,round(rect[field]));
        crop.max=t?String(limits[field]):'';
        crop.disabled=metric.disabled=!t||!!t.placeholder;
      }
      const anchor=anchors.findIndex((_,i)=>Math.abs(node.x-frame.x-frame.width*(i%3)/2)<1e-6&&
        Math.abs(node.y-frame.y-frame.height*Math.floor(i/3)/2)<1e-6);
      setValue(el('imageKeyAnchor'),anchor<0?'':anchor);
      for(const id of ['imageKeyFull','imageKeyOriginal','imageKeyAnchor'])el(id).disabled=!t||!!t.placeholder;
    };
    panel={root,preview,layerId:layer.id,update,hint};update();
  }
  document.getElementById('gridFps')?.addEventListener('change',()=>panel?.hint?.());
  return {mount,drop,select,blank,tick,getPreviewPreferences:()=>({...previewPreferences}),setPreviewPreferences,cancelPreviewResize};
}

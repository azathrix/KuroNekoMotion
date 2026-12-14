import {fresh,isSpatialNode} from './asset-model.js';
import {applyEdit,getLayerTextureId} from './engine.js';
import {assertEditableLayer,assertEditableNode,isSceneInstance} from './scene-guards.js';
import {copyScene} from './scene-copy.js';
import {getImageTrack,getLayerAppearance,sampleImageKey,upsertImageKey,removeImageKey} from './image-tracks.js';
import {addTextureResource,decodeResourceDragMany,RESOURCE_MIME} from './resource-model.js';

const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
const ordinary=layer=>!layer.carrier&&!layer.skin&&!layer.surface;
const full=t=>({x:0,y:0,width:t.width,height:t.height});
const round=v=>Math.round(v*1e9)/1e9;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const option=(id,name)=>`<option value="${esc(id)}">${esc(name)}</option>`;
const numberField=(id,name,min='')=>`<label class="field"><span>${name}</span><input type="number" id="${id}" class="input" step="any" ${min===''?'':'min="'+min+'"'}></label>`;
const anchors=['左上','上中','右上','左中','中心','右中','左下','下中','右下'];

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
  const key={texture:layer.texture},rect=layer.rect,t=doc.textures[layer.texture];
  if(rect.x||rect.y||rect.width!==t.width||rect.height!==t.height)key.rect={...rect};
  for(const id of Object.keys(getLayerAppearance(doc,layer).catalog)){
    const texture=getLayerTextureId(doc,layer,id);
    if(texture!==layer.texture)(key.textureOverrides??={})[id]=texture;
  }
  return key;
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
  const ids=[...images].sort((a,b)=>collator.compare(a.name,b.name)).map(image=>{
    const id=image.src?addTextureResource(next,image):image.id,t=next.textures[id];
    if(!t?.src||t.instanceOwner||t.placeholder)throw Error('请使用当前项目中可编辑的图片纹理。');
    return id;
  });
  if(!layer){
    const t=next.textures[ids[0]],scale=Math.min(1,next.canvas.width/t.width,next.canvas.height/t.height);
    const width=t.width*scale,height=t.height*scale;
    layer={id:fresh(next.layers,node.id+'_image'),name:t.name||node.name,bone:node.id,texture:ids[0],
      z:Math.max(0,...next.layers.map(l=>l.z),...next.bones.map(n=>n.emitter?.z??n.trail?.z??0))+1,
      appearanceLinked:false,visible:true,locked:false,opacity:1,rotation:0,
      x:node.x-width/2,y:node.y-height/2,width,height,rect:full(t)};
    next.layers.push(layer);
  }
  if(!attachment){
    const placeholder=next.textures[layer.texture].placeholder;
    const keys=ids.map((texture,index)=>{
      const key={time:index?round(time+index*interval):time,texture};
      const t=next.textures[texture];
      if(actualSize||placeholder){
        const scale=actualSize?1:Math.min(1,next.canvas.width/t.width,next.canvas.height/t.height);
        key.width=t.width*scale;key.height=t.height*scale;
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

export function createImageDesk({project,animation,state,step,canEdit,commit,stop,seek,ensureAnimationContext,refresh,
  captureContext,contextIsCurrent,imageFile,fileData,loadImage,install,selectNodes,showInspector,getProjectTexture,droppedAssetId,toast,getTextureImage}){
  let hold=1,actualSize=false,panel=null;
  function tick(){
    if(panel?.root.isConnected)panel.update();
    else panel=null;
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
      await install(result.next,label,context,null,result.ids,{animationId,onInstall:()=>{
        selectNodes([nodeId],{layerId:result.layerId,refresh:false});
        if(!attachment){ensureAnimationContext();state.time=time;}
      }});
      if(!attachment)select(result.layerId,time);
      toast(attachment?'已将图片挂到当前节点':`已写入 ${images.length} 张图片 · ${animation().name}`);
    };
  }
  async function drop(layerId,time,event,nodeId){
    const doc=project(),transfer=event.dataTransfer;
    nodeId??=doc.layers.find(l=>l.id===layerId)?.bone;
    if(!layerId){
      const layers=doc.layers.filter(l=>l.bone===nodeId&&ordinary(l)&&!l.instanceOwner);
      layerId=(layers.find(l=>l.id===state.selectedLayer)||layers[0])?.id;
    }
    const add=request(nodeId,layerId,time),files=[...(transfer.files||[])];
    if(files.length)return add(readFiles(files));
    const data=transfer.getData(RESOURCE_MIME);
    if(data)return add(decodeResourceDragMany(doc,data).map(r=>{
      if(r.kind!=='texture')throw Error('图片轨仅接受图片纹理。');
      return {id:r.id,name:doc.textures[r.id].name};
    }));
    const asset=getProjectTexture(droppedAssetId(event));
    if(!asset?.src)throw Error('图片资源已不存在，请重新选择。');
    return add([asset]);
  }
  function pick(nodeId,layerId,attachment){
    try{
      const add=request(nodeId,layerId,state.time,attachment),input=document.createElement('input');
      input.type='file';input.accept='image/png,image/jpeg,image/webp';input.multiple=!attachment;
      input.onchange=()=>{if(input.files.length)add(readFiles([...input.files])).catch(error=>toast(error.message,true));};
      input.click();
    }catch(error){toast(error.message,true);}
  }

  function mount(host,node,layers,{attachment=false}={}){
    if(node.instanceOwner||isSceneInstance(node)||state.stage==='rig')return;
    const doc=project(),usable=layers.filter(l=>ordinary(l)&&!l.instanceOwner);
    const layer=usable.find(l=>l.id===state.selectedLayer)||usable[0];
    if(!layer&&(attachment||node.kind!=='group'&&node.kind!=='sprite'))return;
    const root=document.createElement('section');
    root.className='panel-section image-desk';root.dataset.dccKey='image-desk';
    const textures=Object.entries(doc.textures).filter(([,t])=>!t.instanceOwner&&!t.placeholder);
    const options=textures.map(([id,t])=>option(id,t.name||id)).join('');
    const placeholder=layer&&doc.textures[layer.texture]?.placeholder;
    const title=layer?'图片关键帧':'图片附件';
    const disabled=!!(node.locked||layer?.locked||!canEdit());
    root.innerHTML=`<h3 class="section-title">${title}<span class="badge" id="imageKeyStatus"></span></h3>
      <fieldset ${disabled?'disabled':''}>
      ${!layer?'<p class="help-text">直接挂到此节点，或从时间轴拖入图片序列。</p>':''}
      ${usable.length>1?`<label class="field"><span>当前附件</span><select class="input" id="imageKeyLayer">${usable.map(l=>option(l.id,l.name)).join('')}</select></label>`: ''}
      ${layer?`<div class="image-key-preview"><canvas width="96" height="96" aria-label="当前图片帧"></canvas><div><strong id="imageFrameName"></strong><small id="imageFrameTime"></small></div></div>
      <div class="image-key-pair"><button type="button" class="btn primary small" id="imageKeySet">打图片键</button><button type="button" class="btn secondary small" id="imageKeyRemove">删除此键</button></div>
      <label class="field"><span>帧贴图</span><select class="input" id="imageKeyTexture">${placeholder?option('','请选择贴图'):''}${options}</select></label>
      <label class="field" id="imageOverrideField"><span></span><select class="input" id="imageKeyOverride">${option('','跟随帧贴图')}${options}</select></label>
      <details class="image-key-geometry"><summary>裁区、偏移与锚点</summary>
      <div class="image-key-pair">${numberField('imageCropX','裁区 X',0)}${numberField('imageCropY','裁区 Y',0)}${numberField('imageCropWidth','裁区宽',1)}${numberField('imageCropHeight','裁区高',1)}</div>
      <div class="image-key-pair"><button class="btn secondary small" id="imageKeyFull">使用整图</button><button class="btn secondary small" id="imageKeyOriginal">原像素大小</button></div>
      <div class="image-key-pair">${numberField('imageKeyX','偏移 X')}${numberField('imageKeyY','偏移 Y')}${numberField('imageKeyWidth','显示宽',.001)}${numberField('imageKeyHeight','显示高',.001)}</div>
      <label class="field"><span>锚点</span><select class="input" id="imageKeyAnchor">${option('','自定义偏移')}${anchors.map((name,i)=>option(i,name+' 对齐节点')).join('')}</select></label>
      <p class="help-text">修改会在播放头位置打键，偏移相对基础图片左上角。</p></details>`:''}
      ${!layer&&textures.length?`<label class="field"><span>已有纹理</span><select class="input" id="imageAttachTexture">${option('','选择并添加附件')}${options}</select></label>`:''}
      <div class="image-import-options"><label class="field"><span>每张停留</span><input type="number" min="1" step="1" id="imageHoldFrames" class="input" value="${hold}"><span>帧</span></label><label><input type="checkbox" id="imageImportOriginal" ${actualSize?'checked':''}>原尺寸</label></div>
      <button class="btn secondary small" id="imageSequence">${layer?'导入图片序列':'导入序列'}</button>
      <small class="image-key-hint" id="imageImportHint"></small>
      <div class="image-key-pair">${!attachment?'<button class="btn secondary small" id="imageAttach">添加图片附件</button>':''}${layer?'<button class="btn ghost small" id="imageDetach" title="仅解除该图片，保留节点和纹理资源，可撤销">解除图片附件</button>':''}</div></fieldset>`;
    if(attachment)host.firstElementChild.after(root);else host.append(root);
    const el=id=>root.querySelector('#'+id);
    const report=error=>{toast(error.message,true);refresh();};
    if(el('imageAttach'))el('imageAttach').onclick=()=>pick(node.id,null,true);
    if(el('imageAttachTexture'))el('imageAttachTexture').onchange=e=>{
      const id=e.target.value;if(!id)return;
      try{request(node.id,null,state.time,true)([{id}]).catch(report);}catch(error){report(error);}
    };
    el('imageSequence').onclick=()=>pick(node.id,layer?.id,false);
    function hint(){
      el('imageImportHint').textContent=disabled?'节点或图层已锁定，或工作区只读。':`按文件名自然排序 · ${Math.round(1/step())} FPS · 每张 ${+(hold*step()).toFixed(3)} 秒`;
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
    const variant=()=>getLayerAppearance(project(),layer,animation().appearance||project().appearance);
    const current=()=>sampleImageKey(animation(),layer.id,state.time);
    const keyAtCursor=()=>structuredClone(current()||baseKey(project(),layer));
    function write(label,change,remove=false){
      stop();
      const time=state.time,id=animation().id;
      const key=keyAtCursor();key.time=time;
      try{
        change?.(key);
        if(!remove&&doc.textures[key.texture]?.placeholder)throw Error('请先指定帧贴图，或导入图片序列。');
        ensureAnimationContext();
        if(!commit(label,next=>{
          target(next,node.id,layer.id);
          const clip=next.animations.find(a=>a.id===id);
          if(remove)removeImageKey(clip,layer.id,time);
          else upsertImageKey(clip,layer.id,key);
        }))refresh();
      }catch(error){report(error);}
    }
    el('imageKeySet').onclick=()=>write('写入图片关键帧');
    el('imageKeyRemove').onclick=()=>write('删除图片关键帧',null,true);
    el('imageKeyTexture').onchange=e=>write('更改帧贴图',key=>{key.texture=e.target.value;delete key.rect;});
    el('imageKeyOverride').onchange=e=>write('更改帧外观',key=>{
      const id=variant().id;
      if(e.target.value)(key.textureOverrides??={})[id]=e.target.value;
      else if(key.textureOverrides){delete key.textureOverrides[id];if(!Object.keys(key.textureOverrides).length)delete key.textureOverrides;}
    });
    const textureFor=key=>doc.textures[key.textureOverrides?.[variant().id]||key.texture];
    const rectFor=key=>key.rect||full(textureFor(key));
    const fields={X:'x',Y:'y',Width:'width',Height:'height'};
    for(const [suffix,field] of Object.entries(fields)){
      el('imageKey'+suffix).onchange=e=>write('调整帧位置与尺寸',key=>{key[field]=e.target.valueAsNumber;});
      el('imageCrop'+suffix).onchange=e=>write('调整帧裁区',key=>{
        const t=textureFor(key),rect=rectFor(key);rect[field]=e.target.valueAsNumber;
        if(field==='x')rect.width=Math.min(rect.width,t.width-rect.x);
        if(field==='y')rect.height=Math.min(rect.height,t.height-rect.y);
        key.rect=rect;
      });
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
    let lastTime,lastFrame,lastAnimation;
    const update=()=>{
      // A key can move away from a stationary playhead on an edit or undo.
      const action=animation();
      if(lastTime===state.time&&lastAnimation===action)return;
      lastTime=state.time;lastAnimation=action;
      const frame=current(),exact=frame&&Math.abs(frame.time-state.time)<=1e-7;
      el('imageKeyStatus').textContent=exact?'已打键':frame?'保持':'基础图';
      el('imageFrameTime').textContent=state.time.toFixed(3)+' s · '+getImageTrack(animation(),layer.id).length+' 个键';
      el('imageKeySet').textContent=exact?'更新图片键':'打图片键';
      el('imageKeyRemove').disabled=!exact;
      if(frame===lastFrame)return;
      lastFrame=frame;
      const key=frame||baseKey(doc,layer),context=variant(),t=textureFor(key),rect=rectFor(key);
      el('imageFrameName').textContent=t.name||key.texture;
      el('imageKeyTexture').value=t.placeholder?'':key.texture;
      el('imageOverrideField').hidden=Object.keys(context.catalog).length<2&&!key.textureOverrides;
      el('imageOverrideField').querySelector('span').textContent=context.catalog[context.id]?.name||context.id;
      el('imageKeyOverride').value=key.textureOverrides?.[context.id]||'';
      for(const [suffix,field] of Object.entries(fields)){
        el('imageKey'+suffix).value=round(key[field]??(['x','y'].includes(field)?0:layer[field]));
        el('imageCrop'+suffix).value=round(rect[field]);
      }
      const anchor=anchors.findIndex((_,i)=>Math.abs(node.x-layer.x-(key.x??0)-(key.width??layer.width)*(i%3)/2)<1e-6&&
        Math.abs(node.y-layer.y-(key.y??0)-(key.height??layer.height)*Math.floor(i/3)/2)<1e-6);
      el('imageKeyAnchor').value=anchor<0?'':String(anchor);
      const canvas=root.querySelector('canvas'),ctx=canvas.getContext('2d'),image=getTextureImage(key.textureOverrides?.[context.id]||key.texture);
      ctx.clearRect(0,0,canvas.width,canvas.height);
      if(image){
        const scale=Math.min(canvas.width/rect.width,canvas.height/rect.height);
        ctx.drawImage(image,rect.x,rect.y,rect.width,rect.height,(canvas.width-rect.width*scale)/2,(canvas.height-rect.height*scale)/2,rect.width*scale,rect.height*scale);
      }
    };
    panel={root,layerId:layer.id,update,hint};update();
  }
  document.getElementById('gridFps')?.addEventListener('change',()=>panel?.hint());
  return {mount,drop,select,tick};
}

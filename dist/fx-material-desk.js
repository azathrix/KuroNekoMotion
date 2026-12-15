import {bindResourcePicker} from './resource-picker.js';
import {icon} from './icons.js';
import {copyScene} from './scene-copy.js';
import {embedded,markEmbedded,releaseEmbedded,copyMaterialSource,resourceField,textureField,saveDialog} from './fx-resource-field.js';
import {linkFxMaterial,pruneFxMaterialLinks} from './fx-material-links.js';
import {keyPanel} from './fx-keys.js';
import {fxDefaults,gradientLimit,sampleFxMaterial,validGradientStops} from './fx-render.js';

export function createMaterial(scene,name,copyId){
  const label=name.trim();
  if(!label||label.length>80)throw Error('请输入 1 到 80 个字的材质名称。');
  const library=scene.fxMaterials??={};
  if(Object.values(library).some(item=>item.name===label))throw Error('已有同名材质，请另取名称。');
  if(copyId&&!Object.hasOwn(library,copyId))throw Error('原材质已不存在。');
  const id='mat_'+crypto.randomUUID().replaceAll('-','');
  library[id]={...structuredClone(library[copyId]),name:label};
  return id;
}

export function targetOf(doc,kind,id){
  const layer=kind==='layer',item=(layer?doc.layers:doc.bones).find(entry=>entry.id===id);
  const owner=layer?doc.bones.find(node=>node.id===item?.bone):item;
  if(!item||!owner||item.locked||owner.locked||item.instanceOwner||owner.instanceOwner)
    throw Error('此节点只读或已锁定。');
  return item;
}
export function bindMaterial(scene,kind,id,materialId){
  const item=targetOf(scene,kind,id);
  if(materialId&&!Object.hasOwn(scene.fxMaterials||{},materialId))throw Error('找不到特效材质。');
  if(materialId)item.fxMaterial={id:materialId,overrides:{}};
  else delete item.fxMaterial;
}
const batchFields=[['color','颜色'],['intensity','强度']];
function batchTargets(scene,kind,ids){
  if(kind==='layer')return scene.layers.filter(item=>ids.includes(item.id)&&item.fxMaterial);
  const nodes=scene.bones.filter(node=>ids.includes(node.id));
  return nodes.filter(node=>node.fxMaterial).concat(scene.layers.filter(layer=>ids.includes(layer.bone)&&layer.fxMaterial));
}

export function writeBatchMaterialOverrides(scene,kind,ids,field,value){
  if(field!==null&&!(field==='color'?typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value):
    field==='intensity'&&Number.isFinite(value)&&value>=0&&value<=16))throw Error('请输入有效的材质颜色或强度。');
  const targets=batchTargets(scene,kind,ids);
  if(new Set(ids).size<2||!targets.length)throw Error('请选择含特效材质的多个对象。');
  for(const item of targets)targetOf(scene,scene.layers.includes(item)?'layer':'node',item.id);
  for(const {fxMaterial} of targets){
    if(field)(fxMaterial.overrides??={})[field]=value;
    else for(const [key] of batchFields)delete fxMaterial.overrides?.[key];
  }
}

export const groups=[
  ['颜色',[
    ["color","颜色"],
    ["alpha","透明度",0,1],
    ["intensity","强度",0,16],
    ["blend","混合",[["normal","普通透明"],["add","加法"],["premul","预乘透明"]]]
  ]],
  ['主纹理',[
    ["mainTexture","贴图"],
    ["mainChannel","采样",[["rgba","原图"],["r","红 / 灰度"],["a","Alpha"],["g","绿"],["b","蓝"]]],
    ["mainUV","坐标",[["length","沿弧长"],["base","基础 UV"],["uv2","第二套 UV"]]],
    ["mainClock","时钟",[["local","本地时间"],["fixed","固定"]]],
    ["mainScaleX","缩放 U"],
    ["mainScaleY","缩放 V"],
    ["mainX","偏移 U"],
    ["mainY","偏移 V"],
    ["mainRotation","旋转 °"],
    ["mainSpeedX","流速 U"],
    ["mainSpeedY","流速 V"],
    ["mainWrap","边界",[["repeat","重复"],["clamp","钳制"]]]
  ]],
  ['附加纹理',[
    ["detailEnabled","启用"],
    ["detailTexture","贴图"],
    ["detailBlend","组合",[["over","覆盖"],["add","加法"]]],
    ["detailAlpha","透明度",0,1],
    ["detailUV","坐标",[["length","沿弧长"],["base","基础 UV"],["uv2","第二套 UV"]]],
    ["detailClock","时钟",[["local","本地时间"],["fixed","固定"]]],
    ["detailScaleX","缩放 U"],
    ["detailScaleY","缩放 V"],
    ["detailX","偏移 U"],
    ["detailY","偏移 V"],
    ["detailRotation","旋转 °"],
    ["detailSpeedX","流速 U"],
    ["detailSpeedY","流速 V"],
    ["detailWrap","边界",[["repeat","重复"],["clamp","钳制"]]]
  ]],
  ['遮罩',[
    ["maskTexture","遮罩图"],
    ["maskChannel","通道",[["r","红 / 灰度"],["a","Alpha"]]],
    ["maskInvert","反相"],
    ["maskStrength","强度",0,1],
    ["maskSoftness","软边",0,0.5],
    ["maskUV","坐标",[["length","沿弧长"],["base","基础 UV"],["uv2","第二套 UV"]]],
    ["maskClock","时钟",[["local","本地时间"],["fixed","固定"]]],
    ["maskScaleX","缩放 U"],
    ["maskScaleY","缩放 V"],
    ["maskX","偏移 U"],
    ["maskY","偏移 V"],
    ["maskRotation","旋转 °"],
    ["maskSpeedX","流速 U"],
    ["maskSpeedY","流速 V"],
    ["maskWrap","边界",[["repeat","重复"],["clamp","钳制"]]]
  ]],
  ['溶解',[
    ["dissolve","方式",[["off","关闭"],["direction","沿 U 方向"],["noise","噪声"]]],
    ["progress","进度",0,1],
    ["softness","软硬度",0,1],
    ["edgeWidth","边宽",0,1],
    ["edgeColor","边缘色"],
    ["edgeIntensity","边强度",0,16]
  ]],
  ['噪声',[
    ["noiseTexture","噪声图"],
    ["noiseUV","坐标",[["length","沿弧长"],["base","基础 UV"],["uv2","第二套 UV"]]],
    ["noiseClock","时钟",[["local","本地时间"],["fixed","固定"]]],
    ["noiseScaleX","缩放 U"],
    ["noiseScaleY","缩放 V"],
    ["noiseX","偏移 U"],
    ["noiseY","偏移 V"],
    ["noiseRotation","旋转 °"],
    ["noiseSpeedX","流速 U"],
    ["noiseSpeedY","流速 V"],
    ["noiseWrap","边界",[["repeat","重复"],["clamp","钳制"]]]
  ]],
  ['扭曲',[
    ["distort","强度",0,8],
    ["dirX","方向 X",-8,8],
    ["dirY","方向 Y",-8,8],
    ["affect","影响",[["main","主图"],["mask","遮罩"],["both","两者"]]]
  ]]
];
function control(esc,key,label,choices,params,doc){
  const value=params[key],id='fxm-'+key,type=typeof fxDefaults[key];
  let field;
  if(key.endsWith('Texture'))choices=[['','默认'],...Object.entries(doc.textures).filter(([,v])=>!v.placeholder&&!v.instanceOwner&&!v.fxLinkTexture).map(([id,v])=>[id,v.name||id])];
  if(Array.isArray(choices))field='<select class="input" id="'+id+'">'+choices.map(([v,title])=>'<option value="'+esc(v)+'" '+(value===v?'selected':'')+'>'+esc(title)+'</option>').join('')+'</select>';
  else if(type==='boolean')field='<input type="checkbox" id="'+id+'" '+(value?'checked':'')+'>';
  else if(type==='number')field='<input class="input" type="number" step="any" id="'+id+'" value="'+Number(value.toFixed(5))+'">';
  else field='<input class="input" type="color" id="'+id+'" value="'+esc(value)+'">';
  return '<label class="field"><span>'+label+'</span>'+field+'</label>';
}
const defaultGradient=[{position:0,color:'#000000',alpha:1},{position:1,color:'#ffffff',alpha:1}];
function mountGradient(host,params,write,opened){
  const stops=params.gradientStops.length?params.gradientStops:defaultGradient;
  const box=document.createElement('details');
  box.className='fxm-group';
  box.open=opened.has('渐变映射');
  box.innerHTML='<summary>渐变映射</summary><label class="field"><span>启用</span><input type="checkbox" data-fxm-gradient '+(params.gradientEnabled?'checked':'')+'></label>';
  box.ontoggle=()=>{if(box.isConnected)box.open?opened.add('渐变映射'):opened.delete('渐变映射');};
  const toggle=box.querySelector('[data-fxm-gradient]');
  toggle.onchange=()=>write(toggle.checked,params.gradientStops.length?undefined:stops);
  if(params.gradientEnabled){
    stops.forEach(({position,color,alpha},index)=>{
      const stop=document.createElement('div');
      stop.className='fxm-gradient-stop';
      stop.innerHTML='<label>位置 <input class="input" aria-label="色标位置" type="number" min="0" max="1" step="any" value="'+position+'"></label>'+
        '<label>颜色 <input class="input" aria-label="色标颜色" type="color" value="'+color+'"></label>'+
        '<label>透明度 <input class="input" aria-label="色标透明度" type="number" min="0" max="1" step="any" value="'+alpha+'"></label>'+
        '<button type="button" class="btn secondary small" aria-label="删除色标" '+(stops.length<=2?'disabled':'')+'>−</button>';
      const [at,shade,opacity]=stop.querySelectorAll('input');
      stop.onchange=()=>write(undefined,stops.map((item,i)=>i===index?
        {position:at.valueAsNumber,color:shade.value,alpha:opacity.valueAsNumber}:item).sort((a,b)=>a.position-b.position));
      stop.querySelector('button').onclick=()=>write(undefined,stops.filter((_,i)=>i!==index));
      box.append(stop);
    });
    const add=document.createElement('button');
    add.className='btn secondary small';
    add.type='button';add.textContent='添加色标';add.disabled=stops.length>=gradientLimit;
    add.onclick=()=>{
      let index=1;
      for(let i=2;i<stops.length;i++)if(stops[i].position-stops[i-1].position>stops[index].position-stops[index-1].position)index=i;
      const newStop={...stops[index-1],position:(stops[index-1].position+stops[index].position)/2};
      write(undefined,[...stops.slice(0,index),newStop,...stops.slice(index)]);
    };
    box.append(add);
  }
  host.append(box);
}

export function createMaterialDesk(api){
  const {esc,commit,modal,closeDialog,toast}=api;
  let panels=[],editingSource=null,opened=new Set(),receivers=[];
  const choices=doc=>Object.entries(doc.fxMaterials||{}).filter(([id])=>!embedded(doc,id)&&!doc.fxMaterialLinks?.[id]&&!doc.fxMaterialOwners?.[id]).map(([id,m])=>'<option value="'+esc(id)+'">'+esc(m.name)+'</option>').join('');
  function library(target=null,copyId=''){
    api.stop();
    const doc=api.project(),context=api.captureContext();
    const initial=copyId?doc.fxMaterials[copyId].name+' 副本':'特效材质 '+(Object.keys(doc.fxMaterials||{}).length+1);
    modal('特效材质 · '+esc(doc.name),'<form id="fxm-form" class="stack"><label class="field"><span>复制自</span><select id="fxm-copy" class="input"><option value="">空白材质</option>'+choices(doc)+'</select></label>'+
      '<label class="field"><span>新名称</span><input class="input" id="fxm-name" maxlength="80" required value="'+esc(initial)+'"></label></form>',
      '<button class="btn primary" type="submit" form="fxm-form">'+(target?'创建并引用':'新建材质')+'</button>');
    const form=document.getElementById('fxm-form'),copy=form.querySelector('#fxm-copy');
    copy.value=copyId;
    bindResourcePicker(copy,{kind:'material',items:()=>api.materials().filter(item=>item.active).map(item=>({...item,id:item.materialId}))});
    form.onsubmit=e=>{
      e.preventDefault();if(!api.contextIsCurrent(context))return toast('当前场景已切换',true);
      if(commit('新建特效材质',next=>{
        const id=createMaterial(next,form.querySelector('#fxm-name').value,copy.value);
        if(target)bindMaterial(next,...target,id);
      }))closeDialog();
    };
  }
  function mount(body,node,layers,locked){
    panels=[];receivers=[];
    const targets=layers.filter(l=>l.fxArc||!l.skin&&!l.surface&&!l.instanceOwner).map(l=>['layer',l]);
    const doc=api.project(),transform=body.querySelector('.node-transform-section');
    if(node.kind==='trail'||node.kind==='emitter'){
      targets.push(['node',node]);
      const texture=body.querySelector('#fx-param-texture');
      if(texture)textureField(api,texture,(next,key)=>{
        const owner=targetOf(next,'node',node.id);
        owner[node.kind]={...owner[node.kind],texture:key};
      },locked);
    }
    const resources=targets.length?api.materials():[];
    for(const [kind,item] of targets){
      const ref=item.fxMaterial,m=doc.fxMaterials?.[ref?.id],local=embedded(doc,ref?.id);
      const link=doc.fxMaterialLinks?.[ref?.id];
      const recording=!!api.state.autoKey,source=!recording&&!local&&!link&&!!m&&editingSource===ref.id;
      let keys;
      const section=document.createElement('section');
      const block=!!(locked||item.locked||item.instanceOwner||!api.canEdit());
      const title='特效材质'+(targets.length>1?' · '+esc(item.name):'');
      section.className='panel-section fx-material-slot';
      section.innerHTML='<fieldset '+(block?'disabled':'')+'><div class="field"><span title="'+title+'">'+title+'</span>'+
        '<select class="input" data-fxm-ref aria-label="引用特效材质"><option value="">无</option>'+
        (local||link?'<option value="'+esc(ref.id)+'">'+(local?'内嵌 · ':link.missing?'缺失链接 · ':'链接 · ')+esc(m?.name||link?.materialId)+'</option>':'')+choices(doc)+'</select></div></fieldset>';
      body.insertBefore(section,transform);
      const $=s=>section.querySelector(s),host=$('fieldset'),select=$('[data-fxm-ref]');
      const others=resources.filter(r=>!r.active);
      if(others.length){
        const group=document.createElement('optgroup');group.label='其他场景';
        for(const resource of others)group.append(new Option(resource.ownerName+' / '+resource.name,resource.id));
        select.append(group);
      }
      select.value=ref?.id||'';
      function assign(next,id,overrides){
        bindMaterial(next,kind,item.id,id);
        if(id&&overrides)targetOf(next,kind,item.id).fxMaterial.overrides=overrides;
        pruneFxMaterialLinks(next);
        releaseEmbedded(next);
      }
      async function choose(value,drag){
        editingSource=null;
        const asset=resources.find(r=>r.id===value);
        if(asset&&!asset.active){
          const context=api.captureContext();
          api.stop();
          modal('引用项目材质','<form id="fxm-link-form" class="stack"><p>'+esc(asset.ownerName+' / '+asset.name)+'</p>'+
            '<label class="field"><span>引用方式</span><select id="fxm-link-mode" class="input">'+
            '<option value="link">链接到共享源</option><option value="copy">创建独立副本</option></select></label></form>',
            '<button type="submit" form="fxm-link-form" class="btn primary">引用</button>');
          document.getElementById('fxm-link-form').onsubmit=async event=>{
            event.preventDefault();
            const linked=document.getElementById('fxm-link-mode').value==='link';
            closeDialog();
            try{
              const from=await api.loadAsset(asset.sourceAssetId);
              if(!api.contextIsCurrent(context))throw Error('当前场景已切换。');
              const next=copyScene(doc);
              const id=linked?linkFxMaterial(next,asset.sourceAssetId,from,asset.materialId):copyMaterialSource(next,from,asset.materialId);
              if(linked&&link?.sourceAssetId===asset.sourceAssetId&&link.materialId===asset.materialId)return;
              assign(next,id,link&&linked?targetOf(next,kind,item.id).fxMaterial?.overrides:null);
              await api.install(next,linked?'链接项目材质':'复制项目材质',context);
            }catch(error){api.toast(error.message,true);api.refresh();}
          };
          // The field displays the original reference while the choice is pending.
          select.value=ref?.id||'';
          return;
        }
        if(drag&&!asset)return;
        const id=asset?.materialId??value;
        if(id!==ref?.id&&!commit('引用特效材质',next=>assign(next,id)))api.refresh();
      }
      function create(copy=false){
        editingSource=null;
        const label=copy?'创建内嵌副本':'新建内嵌材质';
        const apply=next=>{
          const id=copy&&link?copyMaterialSource(next,next,ref.id,{allowLinked:true}):'mat_'+crypto.randomUUID().replaceAll('-','');
          const initial=copy?{...(next.fxMaterials?.[id]??m),...ref.overrides}:item.fxArc?{color:item.fxArc.color}:{};
          (next.fxMaterials??={})[id]={...initial,name:copy?m.name.slice(0,76)+' 副本':'新材质'};
          assign(next,markEmbedded(next,id));
        };
        if(copy&&link){
          const context=api.captureContext(),next=copyScene(doc);
          try{apply(next);void api.install(next,label,context).catch(error=>api.toast(error.message,true));}
          catch(error){api.toast(error.message,true);api.refresh();}
        }else if(!commit(label,apply))api.refresh();
      }
      if(!block)receivers.push({select,choose});
      resourceField(api,select,{kind:'material',id:ref?.id,locked:block,choose,create:()=>create(),clear:()=>choose(''),
        save:()=>saveDialog(api,'material',ref.id),extra:m?[
          {label:'创建内嵌副本',action:()=>create(true)},
          ...(!local?[{label:'在资源库中定位',action:()=>api.reveal('material',link?.materialId??ref.id,link?.sourceAssetId)}]:[])
        ]:[]});
      if(link){
        const asset=api.workspace()?.assets[link.sourceAssetId];
        const note=document.createElement('p');note.className='help-text';
        note.textContent=(link.missing?'缺少材质源 · ':'链接源 · ')+(asset?.path||link.sourceAssetId)+' / '+(m?.name||link.materialId);
        host.append(note);
      }
      if(!m)continue;
      const params=sampleFxMaterial(doc,source?{id:ref.id}:ref,null,'',0);
      if(!local){
        host.insertAdjacentHTML('beforeend','<div class="field fxm-scope"><span>编辑范围</span><div><select class="input" data-fxm-mode aria-label="编辑范围"><option value="instance">实例覆盖</option><option value="shared">共享源</option></select><button type="button" data-fxm-reset title="清除实例覆盖，恢复共享参数" aria-label="清除覆盖">'+icon('undo',14)+'</button></div></div>');
        const mode=$('[data-fxm-mode]');
        mode.disabled=recording||!!link;
        if(link)mode.options[1].remove();
        if(recording)mode.options[0].textContent='录制 · 实例';
        mode.value=source?'shared':'instance';
        mode.onchange=()=>{editingSource=mode.value==='shared'?ref.id:null;api.refresh();};
        $('[data-fxm-reset]').disabled=source||!Object.keys(ref.overrides||{}).length;
        $('[data-fxm-reset]').onclick=()=>commit('清除实例材质覆盖',p=>{
          targetOf(p,kind,item.id).fxMaterial.overrides={};releaseEmbedded(p);
        });
      }
      const write=(next,key,value)=>{
        const link=targetOf(next,kind,item.id).fxMaterial;
        (source||local?next.fxMaterials[link.id]:(link.overrides??={}))[key]=value;
      };
      for(const [name,fields] of groups){
        const html=fields.map(([key,label,choices])=>control(esc,key,label,choices,params,doc)).join('');
        const box=document.createElement('details');box.className='fxm-group';
        box.innerHTML='<summary>'+name+'</summary><div class="property-grid">'+html+'</div>';
        box.open=name==='颜色'||opened.has(name);
        box.ontoggle=()=>{if(box.isConnected)box.open?opened.add(name):opened.delete(name);};
        host.append(box);
        for(const [key,label,min,max] of fields){
          const input=box.querySelector('#fxm-'+key);
          if(!source&&Object.hasOwn(ref.overrides||{},key))input.style.borderLeft='2px solid var(--accent)';
          const canKey=Number.isFinite(fxDefaults[key])||['color','edgeColor'].includes(key);
          if(key.endsWith('Texture')){
            textureField(api,input,(next,id)=>write(next,key,id),block);
            continue;
          }
          if(recording&&canKey)input.disabled=api.hidden(node.id);
          input.title=label+' · '+(recording&&canKey?'录制关键帧':source?'编辑共享源':local?'内嵌材质':'实例基础值');
          input.onchange=()=>{
            const value=input.type==='checkbox'?input.checked:input.type==='number'?input.valueAsNumber:input.value;
            if(typeof value==='number'&&(!Number.isFinite(value)||value<(min??-8192)||value>(max??8192))){
              toast(label+' 超出允许范围',true);input.value=params[key];return;
            }
            if(recording&&canKey)return keys.edit(key,value);
            if(!commit(source?'修改共享特效材质':'修改材质实例',next=>write(next,key,value)))api.refresh();
          };
          if(input.type==='number')input.onkeydown=e=>{
            if(e.key==='Escape')input.value=params[key];
            if(['Escape','Enter'].includes(e.key)){e.preventDefault();e.stopPropagation();input.blur();}
          };
        }
      }
      mountGradient(host,params,(enabled,stops)=>{
        if(stops&&!validGradientStops(stops)){toast('请输入不同的色标位置和有效透明度。',true);api.refresh();return;}
        if(!commit(source?'修改共享渐变':'修改材质渐变',next=>{
          if(enabled!==undefined)write(next,'gradientEnabled',enabled);
          if(stops)write(next,'gradientStops',structuredClone(stops));
        }))api.refresh();
      },opened);
      if(!source){
        keys=keyPanel(api,host,item,kind+':'+item.id,groups,block||api.hidden(node.id));
        panels.push(keys);
      }
    }
  }
  function mountBatch(body,kind,ids){
    const scene=api.project(),targets=batchTargets(scene,kind,ids);
    if(!targets.length)return;
    const context=api.captureContext();
    const selected=kind==='layer'?api.selectedLayers:api.selectedNodes;
    const isCurrent=()=>{
      const currentIds=selected();
      return api.contextIsCurrent(context)&&currentIds.length===ids.length&&ids.every(id=>currentIds.includes(id));
    };
    let disabled=!api.canEdit()||!!api.state.autoKey;
    for(const item of targets){
      try{targetOf(scene,scene.layers.includes(item)?'layer':'node',item.id);}
      catch{disabled=true;break;}
    }
    const section=document.createElement('section');
    section.className='panel-section';
    const values=targets.map(item=>sampleFxMaterial(scene,item.fxMaterial));
    const reset=targets.some(({fxMaterial})=>batchFields.some(([key])=>Object.hasOwn(fxMaterial.overrides||{},key)));
    section.innerHTML='<fieldset '+(disabled?'disabled':'')+'><h3 class="section-title">特效材质 · 实例覆盖</h3>'+
      '<div class="property-grid">'+batchFields.map(([key,label])=>{
        const mixed=values.some(params=>params[key]!==values[0][key]);
        return '<label class="field"><span>'+label+(mixed?' · 混合值':'')+'</span>'+
          '<input class="input" data-fxm-batch="'+key+'" '+(key==='color'?(mixed?'type="text" maxlength="7"':'type="color"'):'type="number" step="any" min="0" max="16"')+
          ' value="'+(mixed?'':values[0][key])+'" '+(mixed?'placeholder="混合值"':'')+'></label>';
      }).join('')+'</div><button type="button" class="btn secondary" data-fxm-batch-reset '+(!reset?'disabled':'')+'>清除颜色与强度覆盖</button>'+
      (api.state.autoKey?'<p class="help-text">关闭录制后可批量修改材质覆盖。</p>':'')+'</fieldset>';
    body.append(section);
    function apply(label,key,value){
      if(!isCurrent()||!api.canEdit()||api.state.autoKey)return;
      if(!commit(label,next=>writeBatchMaterialOverrides(next,kind,ids,key,value)))api.refresh();
    }
    for(const input of section.querySelectorAll('[data-fxm-batch]')){
      input.onchange=()=>apply('批量修改材质覆盖',input.dataset.fxmBatch,input.type==='number'?input.valueAsNumber:input.value);
      input.onkeydown=event=>{
        if(!['Enter','Escape'].includes(event.key))return;
        event.preventDefault();event.stopPropagation();
        if(event.key==='Escape')input.value=input.defaultValue;
        input.blur();
      };
    }
    section.querySelector('[data-fxm-batch-reset]').onclick=()=>apply('批量清除材质覆盖',null);
  }
  function assignSelected(item){
    const live=receivers.filter(r=>r.select.isConnected);
    if(live.length!==1)return api.toast('请将材质拖到目标节点的特效材质字段。');
    live[0].choose(item.id,item);
  }
  return {mount,mountBatch,library,assignSelected,tick:()=>{for(const panel of panels)panel.tick();}};
}

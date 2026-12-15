import {hasLinkedFx} from './fx-render.js';
import {icon} from './icons.js';
import {getNodeSetupTransform,setNodeSetupTransform} from './scene-authoring.js';
import {nodeOf,newAsset,sceneOrigin} from './asset-model.js';
import {transparent} from './sigil.js';
import {importProjectFile,loadSceneNavigation,saveSourceDraft,loadSourceDraft,deleteSourceDraft,prepareWorkspace} from './io.js';
import {addSceneResource,instantiateScene,updateSceneResource,setSceneBinding,setSceneAppearance,setSceneFxOverride,localClipLosses,makeSceneLocal,deleteSceneInstance,duplicateSceneInstance,openSceneResource,refreshSceneInstances} from './scene-model.js';
import {sceneEditSignature,isActiveSource,sourceEditStatus,validateSourceDraft} from './scene-session.js';
import {getClipTrackSegments,resolveSourceClip,removeClipTrackSegment,upgradeBindingToClipTrack,defaultSourceClip} from './clip-track.js';
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const option=(id,label,current)=>`<option value="${esc(id)}" ${id===current?'selected':''}>${esc(label)}</option>`;
const num=(id,label,value)=>`<label class="field"><span>${label}</span><input id="sc-${id}" aria-label="${label}" class="input" type="number" step="any" value="${Number(value.toFixed(4))}"></label>`;
const pick=(id,label,items,current)=>`<label class="field"><span>${label}</span><select class="input" id="sc-${id}" aria-label="${label}">${items.map(([k,v])=>option(k,v,current)).join('')}</select></label>`;
const btn=(id,label,ic='link')=>`<button id="sc-${id}" class="btn secondary small">${icon(ic,15)}${label}</button>`;
const field=id=>$('sc-'+id);
// The wrapper is positioned at insertion. The source's root transform lives
// inside it, so applying that transform again would double the source offset.
export function instanceOverrides(scene,id){
  const root=nodeOf(scene,id),ref=root.sceneInstance,source=scene.sceneLibrary[ref.resourceId].scene;
  const values=getNodeSetupTransform(scene,id),defaults={x:root.x,y:root.y,rotation:0,sx:1,sy:1};
  const rows=[];
  for(const [key,label] of Object.entries({x:'位移 X',y:'位移 Y',rotation:'旋转',sx:'缩放 X',sy:'缩放 Y'})){
    const base=defaults[key],value=values[key];
    if(Math.abs(value-base)>1e-9)rows.push({key,label,base,value});
  }
  if(ref.appearance)rows.push({key:'appearance',label:'外观',value:ref.appearance,base:source.appearance||'normal'});
  return rows;
}
export function resetInstanceOverride(scene,id,key){
  const field=instanceOverrides(scene,id).find(x=>x.key===key);
  if(!field)throw Error('此项已还原。');
  if(key==='appearance')setSceneAppearance(scene,id,null);
  else setNodeSetupTransform(scene,id,{[key]:field.base});
}
export function createSceneDesk(api){
  const {project,state,animation,modal,closeDialog,commit,refresh,toast,focus,fit,stop,captureContext,captureHistory,recordNew,beginProjectLoad,replaceProject}=api;
  const stack=[],journals=new WeakMap();
  const drafts=api.sceneDraftStorage||{save:saveSourceDraft,load:loadSourceDraft,remove:deleteSourceDraft};
  const applied=new WeakMap(),appliedSignatures=new WeakMap();let statusCache=null,navigationBusy=false,sourceRequest=0;
  const activeContext=c=>isActiveSource(project(),c);
  const library=()=>project().sceneLibrary||{};
  const instances=(id,p=project())=>p.bones.filter(b=>b.sceneInstance?.resourceId===id);
  const owner=b=>b?.instanceOwner?nodeOf(project(),b.instanceOwner):b?.sceneInstance?b:null;
  function show(title,body,save,action='应用'){
    stop();modal(title,body,save?'<button class="btn ghost" id="sc-cancel">取消</button><button class="btn primary" id="sc-ok">'+action+'</button>':'');
    const host=$('dialogRoot').querySelector('.modal');host.classList.add('sc-modal');
    if(save){field('cancel').onclick=closeDialog;field('ok').onclick=async()=>{const button=field('ok');button.disabled=true;try{await save(host);}catch(e){toast(e.message,true);}finally{button.disabled=false;}};}
    return host;
  }
  async function loadChange(next,label,context,host,id,time,stage){
    if(await recordNew(next,context,host,label)){if(Number.isFinite(time))state.time=time;if(stage)state.stage=stage;focus(id||next.bones[0].id);return true;}return false;
  }
  function tree(query=''){
    const q=query.trim().toLowerCase(),p=project(),items=Object.entries(library()).filter(([id,r])=>(id+' '+r.name).toLowerCase().includes(q));
    $('treeList').innerHTML='<div class="sc-resource-head"><p>预设是可复用的节点树。</p><button class="btn secondary small full" id="sc-add-resource">'+icon('plus',14)+'加入预设资源</button></div>'+items.map(([id,r])=>`<div class="sc-resource"><button data-sc-instantiate="${esc(id)}"><span class="sc-resource-icon">${icon('scene',21)}</span><span><strong>${esc(r.name||r.scene.name)}</strong><small>版本 ${r.revision} · ${instances(id,p).length} 个实例</small></span></button><div><button class="icon-btn" data-sc-open="${esc(id)}" title="编辑源预设" aria-label="编辑源预设 ${esc(r.name)}">${icon('settings',14)}</button></div></div>`).join('')+(items.length?'':'<div class="sc-resource-empty">导入或新建预设即可实例化。</div>');
    $('sc-add-resource').onclick=chooser;
    $('treeList').querySelectorAll('[data-sc-instantiate]').forEach(el=>el.onclick=()=>instanceDialog(el.dataset.scInstantiate));
    $('treeList').querySelectorAll('[data-sc-open]').forEach(el=>el.onclick=()=>openSource(el.dataset.scOpen));
  }
  function chooser(){
    const resources=Object.entries(library());
    const host=show('预设资源',`<div class="sc-intro"><span class="eyebrow">PRESETS & NODES</span><h3>一份源预设，多个实例。</h3><p>实例保留自己的位置与动作绑定。修改源预设后，所有引用它的实例一起更新。</p></div>
      <div class="sc-choices">${resources.map(([id,r])=>`<button class="sc-choice" data-sc-use="${esc(id)}">${icon('scene',24)}<span><strong>${esc(r.name)}</strong><small>${r.scene.bones.filter(b=>!b.instanceOwner).length} 个源节点 · ${instances(id).length} 个实例</small></span><span class="badge">引用</span></button>`).join('')||'<p class="sc-empty">当前预设还没有引用资源。</p>'}</div>
      <div class="sc-tools">${btn('import','导入预设文件','upload')+btn('blank','新建源预设','plus')}</div><input id="sc-file" type="file" accept=".json" hidden><p class="help-text">支持已有 .atelier.json 文件。</p>`);
    host.querySelectorAll('[data-sc-use]').forEach(el=>el.onclick=()=>instanceDialog(el.dataset.scUse));
    field('import').onclick=()=>field('file').click();
    field('file').onchange=async e=>{
      const f=e.target.files[0];if(!f)return;const context=captureContext();
      try{const source=await importProjectFile(f);if(!host.isConnected)return;const next=structuredClone(project());
        const id=addSceneResource(next,source);if(await loadChange(next,'导入源预设',context,host)){instanceDialog(id);}
      }catch(error){toast(error.message,true);}
    };
    field('blank').onclick=async()=>{
      let id;if(commit('新建源预设',p=>id=addSceneResource(p,newAsset('generic','未命名子预设',800,800,transparent()))))await openSource(id);
    };
  }
  function instanceDialog(resourceId,instanceId=null){
    const p=project(),r=library()[resourceId];if(!r){toast('源预设不存在。',true);return;}
    const initialContext=captureContext(),initialTime=state.time,initialStage=state.stage;
    const a=animation(),b=instanceId?nodeOf(p,instanceId):null,prev=b?.sceneInstance?.bindings?.[a.id];
    const current=nodeOf(p,state.selected)||p.bones[0],parent=b?.parent||(current.instanceOwner?current.instanceOwner:current.id),base=nodeOf(p,parent)||p.bones[0];
    const initial=defaultSourceClip(r.scene,a),origin=sceneOrigin(p),sourceLabel=r.projectAssetId?'源场景':'源预设';
    const clip=prev?.sourceClip||initial?.id,at=prev?.at??(state.time>=a.duration?0:state.time),repeat=prev?.repeat??!!initial?.loop;
    const catalog=r.scene.appearances||{normal:{name:'常态'}},sourceAppearance=r.scene.appearance||'normal';
    const appearanceChoices=[['','跟随'+sourceLabel+' · '+(catalog[sourceAppearance]?.name||sourceAppearance)],...Object.entries(catalog).map(([id,value])=>[id,value.name||id])];
    if(b&&!prev){
      show('实例外观',pick('appearance','外观',appearanceChoices,b.sceneInstance.appearance??'')+
        '<p class="help-text">在时间轴或检查器中编辑此实例的 Clip 片段。</p>',async host=>{
        const next=structuredClone(p);
        setSceneAppearance(next,b.id,field('appearance').value||null);
        await loadChange(next,'修改实例外观',initialContext,host,b.id,initialTime,initialStage);
      },'应用设置');return;
    }
    const host=show(b?'实例设置':'实例化子场景',`<div class="sc-instance-source">${icon('link',23)}<span><strong>${esc(r.name)}</strong><small>源版本 ${r.revision} · 当前动作 ${esc(a.name)}</small></span></div>
      ${b?'':pick('parent','父节点',p.bones.filter(n=>!n.instanceOwner).map(n=>[n.id,n.name]),parent)}
      ${pick('appearance','外观',appearanceChoices,b?.sceneInstance.appearance??'')}
      ${pick('clip','来源动作',r.scene.animations.map(c=>[c.id,c.name]),clip)}
      <div class="property-grid">${num('at','开始时间 s',at)}${b?'':num('scale','初始缩放 %',Math.min(1,p.canvas.width/r.scene.canvas.width,p.canvas.height/r.scene.canvas.height)*100)}${b?'':num('x','轴心 X',base.x??origin.x)+num('y','轴心 Y',base.y??origin.y)}</div>
      <label class="sc-tick"><input id="sc-repeat" type="checkbox" ${repeat?'checked':''}> 重复到当前动作结束</label>
      ${b?'<label class="sc-tick"><input id="sc-enable" type="checkbox" '+(prev?'checked':'')+'> 在当前动作启用此实例</label>':''}
      <p class="help-text">外观只作用于这个实例。可在当前场景的时间轴上编排动作、移动或淡出实例。要修改共享节点，请打开${sourceLabel}。</p>` ,async host=>{
        const next=structuredClone(p),context=initialContext;let id=instanceId;
        if(b){
          const instance=nodeOf(next,b.id).sceneInstance;
          if(field('appearance').value)instance.appearance=field('appearance').value;else delete instance.appearance;
          setSceneBinding(next,b.id,a.id,field('enable').checked?{sourceClip:field('clip').value,at:field('at').valueAsNumber,repeat:field('repeat').checked}:null);
        }else id=instantiateScene(next,resourceId,{useClipTrack:true,parent:field('parent').value,clipId:a.id,sourceClip:field('clip').value,at:field('at').valueAsNumber,repeat:field('repeat').checked,x:field('x').valueAsNumber,y:field('y').valueAsNumber,scale:field('scale').valueAsNumber/100,appearance:field('appearance').value||undefined});
        await loadChange(next,b?'修改实例设置':'实例化预设',context,host,id,b?initialTime:Math.min(a.duration,field('at').valueAsNumber+.52),b?initialStage:undefined);
      },b?'应用设置':'创建实例');
    if(!b)field('parent').onchange=()=>{const n=nodeOf(p,field('parent').value);field('x').value=n.x??origin.x;field('y').value=n.y??origin.y;};
  }
  function panelHTML(b){
    const root=owner(b);if(!root)return '';
    const r=library()[root.sceneInstance.resourceId];
    if(!r)return '';
    const sourceLabel=r.projectAssetId?'源场景':'源预设';
    const projectAsset=r.projectAssetId?api.getProjectAsset?.(r.projectAssetId):null;
    const path=esc(projectAsset?.path||'');
    const sourceLink=`<button type="button" id="sc-open-source" class="sc-source-link" title="编辑${sourceLabel} · ${path||esc(r.name)}">${icon('scene',16)}<span class="sc-source-name">${esc(r.name)}</span><small>编辑${sourceLabel}</small></button>`;
    if(b.instanceOwner)return `<section class="panel-section sc-inherited-note">${sourceLink}<p>修改${sourceLabel}会更新所有引用实例。</p><button id="sc-select-owner" class="btn ghost small" title="选择 ${esc(root.name)}">${icon('link',14)}选择实例根节点</button></section>`;
    const a=animation(),binding=b.sceneInstance.bindings?.[a.id],sourceClip=r.scene.animations.find(c=>c.id===binding?.sourceClip);
    const fx=hasLinkedFx(r.scene),fxOverride=b.sceneInstance.fxOverride;
    const fxSection=fx?`<div class="sc-clip-section"><fieldset ${b.locked?'disabled':''}>
      <legend>特效实例覆盖</legend>
      <label class="field"><span>乘色</span><input id="sc-fx-color" class="input" type="color" value="${esc(fxOverride?.color??'#ffffff')}"></label>
      ${num('fx-intensity','强度倍率',fxOverride?.intensity??1)}
      <button type="button" class="btn secondary small" id="sc-fx-clear" ${fxOverride?'':'disabled'}>还原特效覆盖</button>
    </fieldset></div>`:'';
    const clipSegments=getClipTrackSegments(a,b.id);
    const appearance=b.preset?.appearance||b.sceneInstance.appearance||r.scene.appearance||'normal',appearanceName=b.preset?.appearances?.[appearance]?.name||r.scene.appearances?.[appearance]?.name||appearance;
    const overrides=[];
    const resetRows=instanceOverrides(project(),b.id).map(({key,label,value,base})=>{
      const show=v=>esc(typeof v==='number'?+v.toFixed(4):r.scene.appearances?.[v]?.name||v);
      return `<div class="sc-reset"><span>${label} ${show(value)} → ${show(base)}</span><button class="btn ghost small" data-sc-reset="${key}" aria-label="还原${label}">还原</button></div>`;
    }).join('');
    if(project().animations?.some(anim=>anim.tracks?.[b.id]?.length))overrides.push('根动画覆盖');
    const overrideChips=overrides.map(label=>`<span class="sc-override-chip">${esc(label)}</span>`).join('');
    const clipRows=clipSegments.map(seg=>{
      const cClip=resolveSourceClip(r.scene,seg);
      const cName=cClip?.name||seg.sourceClipName||seg.sourceClip;
      return `<div class="sc-clip-row">
        <button type="button" class="sc-clip-edit" data-sc-clip-edit="${esc(seg.id)}" title="${esc(cName)} · 编辑偏移、时长、倍速、循环与同步模式">
          <strong>${esc(cName)}</strong>
          <small>${+seg.start.toFixed(3)}s 起 · ${+seg.duration.toFixed(3)}s · ${+seg.speed.toFixed(3)}×${seg.offset?` · 偏移 ${+seg.offset.toFixed(3)}s`:''}${seg.loop?' · 循环':''} · ${seg.mode==='independent'?'独立时钟':'同步'}</small>
        </button>
        <button type="button" class="icon-btn" data-sc-clip-del="${esc(seg.id)}" title="删除此 Clip 片段" aria-label="删除 Clip 片段">${icon('x',13)}</button>
      </div>`;
    }).join('');
    const clipBlock=`<div class="sc-clip-section">
      <div class="sc-clip-head"><span title="当前动作 · ${esc(a.name)}">Clip 轨道 · ${esc(a.name)}</span><button type="button" class="btn secondary small" id="sc-add-clip">${icon('plus',13)}添加片段</button></div>
      ${clipSegments.length?`<div class="sc-clip-list">${clipRows}</div>`
        :binding?`<p class="help-text">当前使用固定绑定：${esc(sourceClip?.name||binding.sourceClip)} · ${binding.at} s 开始。<button type="button" class="btn ghost small" id="sc-upgrade-clip" style="margin-top:4px">升级为灵活 Clip 轨道（支持偏移/倍速/独立时钟）</button></p>`
        :'<p class="help-text">当前父动作尚未编排此子场景的 Clip 片段。</p>'}
    </div>`;
    return `<section class="panel-section sc-instance-panel">
      <div class="sc-panel-heading">${icon('link',16)}<h3>引用实例</h3><span class="badge">版本 ${r.revision}</span></div>
      ${sourceLink}
      ${path?`<p class="sc-source-path" title="${path}">${path}</p>`:''}
      ${overrideChips?`<div class="sc-override-list">${overrideChips}</div>`:''}
      ${resetRows?`<details open><summary>实例覆盖 · 当前值 → 初始值</summary>${resetRows}</details>`:''}
      <div class="sc-appearance-row"><span title="${b.sceneInstance.appearance?'实例外观':'跟随'+sourceLabel} · ${esc(appearanceName)}">${appearanceName==='默认外观'?'':'外观 '}${esc(appearanceName)}</span>${btn('binding',binding?'设置外观与动作':'设置外观','image')}</div>
      ${clipBlock}
      ${fxSection}
      <div class="sc-instance-buttons">${(api.openProjectSource?'':btn('replace-source','从文件更新源预设','upload'))+btn('duplicate','复制实例','copy')+(fx?'':btn('local','转为本地','layers'))}<button type="button" id="sc-delete" class="icon-btn" title="删除实例" aria-label="删除实例">${icon('trash',14)}</button></div>
      <p class="help-text">当前场景有 ${instances(b.sceneInstance.resourceId).length} 个实例共享${sourceLabel}。${r.projectAssetId?'保存源场景后，引用自动更新并保留实例覆盖。':''}转为本地后可单独编辑子节点。</p></section>`;
  }
  function bindPanel(host,b){
    const root=owner(b);if(!root)return;
    const id=root.id,rid=root.sceneInstance.resourceId;
    host.querySelector('#sc-select-owner')?.addEventListener('click',()=>focus(id));
    host.querySelector('#sc-open-source')?.addEventListener('click',()=>openSource(rid));
    if(b.instanceOwner)return;
    for(const button of host.querySelectorAll('[data-sc-reset]'))button.onclick=async()=>{
      try{
        stop();const key=button.dataset.scReset;
        if(key==='appearance'){
          const next=structuredClone(project());resetInstanceOverride(next,id,key);
          await api.installChange(next,'还原实例外观',captureContext(),id);
        }else commit('还原实例变换',p=>resetInstanceOverride(p,id,key));
      }catch(error){toast(error.message,true);}
    };
    host.querySelector('#sc-add-clip')?.addEventListener('click',()=>api.openClipDialog?.(id,null));
    host.querySelector('#sc-upgrade-clip')?.addEventListener('click',()=>{
      if(commit('升级为子场景 Clip 轨道',p=>upgradeBindingToClipTrack(p,animation().id,id,{rebuildFn:refreshSceneInstances})))refresh();
    });
    host.querySelectorAll?.('[data-sc-clip-edit]')?.forEach(el=>{
      el.onclick=()=>api.openClipDialog?.(id,el.dataset.scClipEdit);
    });
    host.querySelectorAll?.('[data-sc-clip-del]')?.forEach(el=>{
      el.onclick=()=>{if(commit('删除子场景 Clip 片段',p=>removeClipTrackSegment(p,animation().id,id,el.dataset.scClipDel,{rebuildFn:refreshSceneInstances})))refresh();};
    });
    field('binding').onclick=()=>instanceDialog(rid,id);
    if(field('replace-source'))field('replace-source').onclick=()=>replaceSource(rid);
    field('duplicate').onclick=async()=>{
      const op={...beginProjectLoad(),host},next=structuredClone(project()),clip=animation().id,time=state.time;
      try{const nid=duplicateSceneInstance(next,id);if(api.openProjectSource){if(!await recordNew(next,op,host,'复制预设实例'))return;}else await replaceProject(next,'复制预设实例',op);state.animation=clip;state.time=time;focus(nid);}
      catch(error){toast(error.message,true);}
    };
    function updateFx(key,value){
      stop();
      if(!commit(value===null?'还原实例特效':'修改实例特效',p=>setSceneFxOverride(p,id,key,value)))refresh();
    }
    field('fx-color')?.addEventListener('change',e=>updateFx('color',e.target.value));
    field('fx-intensity')?.addEventListener('change',e=>updateFx('intensity',e.target.valueAsNumber));
    field('fx-clear')?.addEventListener('click',()=>updateFx(null,null));
    field('local')?.addEventListener('click',()=>{
      const convert=()=>{if(commit('预设实例转为本地节点',p=>makeSceneLocal(p,id))){closeDialog();focus(id);toast('引用已解除，节点现在可独立编辑。');}};
      const affected=localClipLosses(project(),id);
      if(!affected.length)return convert();
      show('转为本地节点',`<p>解除关联后，以下动作中的子场景事件、嵌套 Clip 或自定义片段编排将无法保留。</p><p class="help-text">${affected.map(esc).join('、')}</p>`,convert,'解除关联');
    });
    field('delete').onclick=()=>{const parent=root.parent;if(commit('删除预设实例',p=>deleteSceneInstance(p,id)))focus(parent);};
  }
  function replaceSource(rid){
    const r=library()[rid];const host=show('更新源预设',`<p class="help-text">用修改后的预设文件更新「${esc(r.name)}」。${instances(rid).length} 个实例会一起重建，实例根节点的位置与姿势保留。</p><label class="field"><span>选择 .atelier.json 文件</span><input id="sc-update-file" type="file" accept=".json"></label>` ,async host=>{
      const f=field('update-file').files[0];if(!f)throw Error('请选择预设文件。');
      const context=captureContext(),p=project(),source=await importProjectFile(f);if(!host.isConnected)return;
      const next=structuredClone(p);updateSceneResource(next,rid,source);
      await loadChange(next,'更新共享源预设',context,host,state.selected,state.time);
    },'更新所有实例');
  }
  function status(){
    const context=stack.at(-1),current=project();
    if(!activeContext(context))return {active:false,dirty:false,sourceName:''};
    if(statusCache?.context===context&&statusCache.project===current&&statusCache.revision===state.revision)return statusCache.value;
    let baseline=applied.get(context);
    if(!baseline){baseline=openSceneResource(context.parent,context.resourceId);applied.set(context,baseline);}
    const value=sourceEditStatus(current,context,baseline,appliedSignatures.get(context));
    statusCache={context,project:current,revision:state.revision,value};return value;
  }
  function captureNavigation(){
    if(!activeContext(stack.at(-1)))return [];
    stack.at(-1).sourceDirty=status().dirty;
    return stack.slice();
  }
  function restoreNavigation(value=[]){
    sourceRequest++;stack.splice(0,stack.length,...value);statusCache=null;
    if(!activeContext(stack.at(-1)))stack.length=0;
    renderContext();
  }
  function currentRequest(origin,request){
    if(request!==sourceRequest||project()!==origin.project||state.revision!==origin.revision)
      throw Error('当前工程已改变，请重新打开源预设。');
  }
  function sourceMetadata(context){return {libraryId:context.libraryId,resourceId:context.resourceId,
    baseRevision:context.baseRevision||context.parent.sceneLibrary[context.resourceId].revision,
    baseSignature:context.baseSignature||appliedSignatures.get(context)||sceneEditSignature(applied.get(context)||openSceneResource(context.parent,context.resourceId))};}
  async function enterSource(rid,source,origin,request,draft=null,host=null,comparison=null){
    currentRequest(origin,request);if(host&&!host.isConnected)return;
    if(navigationBusy)return;
    const parent=structuredClone(project()),baseline=draft&&comparison?comparison:openSceneResource(parent,rid),currentSignature=sceneEditSignature(comparison||baseline);
    source.editorSceneResource=rid;
    const context={parent,resourceId:rid,sourceId:source.id,libraryId:source.sceneLibraryId,selected:state.selected,animation:animation().id,time:state.time,
      baseRevision:draft?.baseRevision||parent.sceneLibrary[rid].revision,baseSignature:draft?.baseSignature||currentSignature,
      sourceDirty:sceneEditSignature(source)!==sceneEditSignature(baseline)};
    applied.set(context,baseline);appliedSignatures.set(context,currentSignature);journals.set(context,captureHistory());
    const nextNavigation=[...captureNavigation(),context];
    const op={...beginProjectLoad(),sceneNavigation:true,nextNavigation,sceneHistory:{past:[],future:[]},...(host?{host}:{})};
    navigationBusy=true;
    try{
      await replaceProject(source,draft?'恢复源预设草稿':'进入源预设',op);
      stack.splice(0,stack.length,...nextNavigation);statusCache=null;
      if(!host||host.isConnected)closeDialog();refresh();fit();
      if(draft)toast('草稿已恢复，应用后才会更新引用实例。');
    }finally{navigationBusy=false;renderContext();}
  }
  async function openSource(rid){
    if(api.openProjectSource)return api.openProjectSource(rid);
    if(navigationBusy){toast('正在保存场景切换，请稍候。');return;}
    if(stack.length&&!activeContext(stack.at(-1)))stack.length=0;
    if(stack.length>=8){toast('源预设编辑层级已到上限，请先返回上一级。',true);return;}
    stop();const origin=captureContext(),request=++sourceRequest;
    try{
      const source=openSceneResource(project(),rid),host=$('dialogRoot').querySelector('.modal');source.editorSceneResource=rid;
      const draft=await drafts.load({libraryId:source.sceneLibraryId,resourceId:rid});
      // Drafts embed their images. A portable baseline prevents URL-only false
      // edits and detects changed dependencies even if this resource's revision
      // did not change while the user was away.
      const comparison=(await prepareWorkspace(source)).project;
      currentRequest(origin,request);if(host&&!host.isConnected)return;
      if(!draft||sceneEditSignature(draft.project)===sceneEditSignature(comparison)){
        await enterSource(rid,source,origin,request,null,host,comparison);return;
      }
      const check=validateSourceDraft(draft,project(),rid,sceneEditSignature(comparison));
      const when=draft.savedAt?new Date(draft.savedAt).toLocaleString('zh-CN',{hour12:false}):'上次编辑';
      const dialog=show('发现未应用的源预设草稿',`<div class="sc-leave-intro"><span class="eyebrow">源预设草稿</span><h3>${esc(source.name)}</h3><p>上次草稿保存于 ${esc(when)}，尚未应用到父场景。</p></div>
        ${check.conflict?`<div class="sc-conflict-note" role="status">${check.revisionConflict?`源预设已更新到版本 ${check.currentRevision}，草稿基于版本 ${check.baseRevision}。`:'源预设的内容或引用依赖已更新。'}${check.identityChanged?'源文件也已替换，恢复的是替换前的内容。':''}恢复后可先检查；应用时会再次确认覆盖当前已应用内容。</div>`:''}
        <div class="sc-leave-options"><button id="sc-recover-draft" class="btn primary">恢复草稿并继续编辑</button><button id="sc-open-applied" class="btn secondary">打开已应用版本</button><button id="sc-stay" class="btn ghost">取消</button></div><p class="help-text">打开已应用版本会保留这份草稿，不会自动覆盖或删除。</p>`);
      field('stay').onclick=closeDialog;
      field('recover-draft').onclick=()=>action(dialog,()=>{
        const restored=structuredClone(draft.project);
        if(source.id===undefined)delete restored.id;else restored.id=source.id;
        return enterSource(rid,restored,origin,request,draft,dialog,comparison);
      });
      field('open-applied').onclick=()=>action(dialog,()=>enterSource(rid,source,origin,request,null,dialog,comparison));
    }catch(error){toast(error.message,true);}
  }
  async function action(host,fn){
    if(!host?.isConnected)return;
    const buttons=[...host.querySelectorAll('button')];buttons.forEach(button=>button.disabled=true);
    try{await fn();}catch(error){toast(error.message,true);}
    finally{if(host.isConnected)buttons.forEach(button=>button.disabled=false);}
  }
  function renderContext(){
    const bar=$('sceneContext');if(!bar)return;
    const current=status();bar.hidden=!current.active;if(!current.active)return;
    const label=current.dirty?(state.saveError?'未应用修改 · 草稿保存失败':state.savePending?'未应用修改 · 正在保存草稿':state.dirty?'未应用修改 · 等待自动保存':'草稿已保存 · 尚未应用'):'与已应用版本一致';
    bar.classList.toggle('sc-dirty',current.dirty);
    bar.innerHTML=`<div class="sc-context-info"><span>${icon('scene',14)}源预设 <strong>${esc(current.sourceName)}</strong></span><small>${label}${current.conflict?' · 已应用内容已更新':''}</small></div>
      <button id="sc-return" class="btn ghost small" ${navigationBusy?'disabled':''}>返回父场景</button><button id="sc-apply-source" class="btn secondary small" ${!current.dirty||navigationBusy?'disabled':''}>应用并返回</button>`;
    $('sc-return').onclick=requestReturn;$('sc-apply-source').onclick=()=>requestApply();
  }
  function requestReturn(){
    if(navigationBusy)return;
    const current=status();if(!current.active)return;
    if(!current.dirty)return leaveSource('unchanged').catch(error=>toast(error.message,true));
    const dialog=show('如何处理未应用的修改？',`<div class="sc-leave-intro"><h3>${esc(current.sourceName)}</h3><p>草稿保存只保护本次编辑；父场景里的引用仍使用已应用版本。</p></div>
      <div class="sc-leave-options"><button id="sc-leave-apply" class="btn primary">应用修改并返回</button><button id="sc-leave-keep" class="btn secondary">保留草稿并返回</button><button id="sc-leave-stay" class="btn ghost">继续编辑</button><button id="sc-leave-discard" class="btn ghost sc-danger">放弃未应用修改…</button></div>`);
    field('leave-stay').onclick=closeDialog;
    field('leave-apply').onclick=()=>requestApply(dialog);
    field('leave-keep').onclick=()=>action(dialog,()=>leaveSource('keep',dialog));
    field('leave-discard').onclick=()=>{
      const confirm=show('确认放弃这次源预设修改？',`<p class="sc-discard-note">这次未应用的修改不会更新引用实例，当前源预设草稿也会移除。父场景保留已应用版本。</p><div class="sc-leave-options"><button id="sc-discard-cancel" class="btn secondary">继续编辑</button><button id="sc-discard-confirm" class="btn ghost sc-danger">放弃修改并返回</button></div>`);
      field('discard-cancel').onclick=closeDialog;field('discard-confirm').onclick=()=>action(confirm,()=>leaveSource('discard',confirm));
    };
  }
  function requestApply(host=null){
    if(navigationBusy)return;
    const current=status();if(!current.active||!current.dirty)return;
    if(current.conflict){
      const dialog=show(current.revisionConflict?'源预设版本已变化':'源预设依赖或内容已变化',`<div class="sc-conflict-note">${current.revisionConflict?`草稿基于版本 ${current.baseRevision}，父场景当前使用版本 ${current.currentRevision}。`:'源预设或其引用依赖已发生变化，这份草稿仍保留较早的内容。'}</div><p>应用会用正在编辑的草稿更新当前源预设及它使用的依赖，并同步引用实例。请确认你已检查这些变化。应用后可在父场景撤销。</p><div class="sc-leave-options"><button id="sc-conflict-cancel" class="btn secondary">继续检查草稿</button><button id="sc-conflict-apply" class="btn primary">确认用草稿更新源预设</button></div>`);
      field('conflict-cancel').onclick=closeDialog;field('conflict-apply').onclick=()=>action(dialog,()=>leaveSource('apply',dialog));
    }else if(host?.isConnected)return action(host,()=>leaveSource('apply',host));
    else return leaveSource('apply').catch(error=>toast(error.message,true));
  }
  async function leaveSource(mode,host=null){
    const context=stack.at(-1);if(!activeContext(context)||navigationBusy)return;
    const origin=captureContext();stop();navigationBusy=true;renderContext();
    try{
      if(mode==='keep')await drafts.save(project(),sourceMetadata(context));
      if(project()!==origin.project||state.revision!==origin.revision)throw Error('源预设已改变，请重新选择返回方式。');
      if(host&&!host.isConnected)return;
      const next=structuredClone(context.parent),apply=mode==='apply';if(apply)updateSceneResource(next,context.resourceId,project());
      const nextNavigation=stack.slice(0,-1);
      const ancestor=nextNavigation.at(-1);
      if(isActiveSource(next,ancestor))ancestor.sourceDirty=sourceEditStatus(next,ancestor,applied.get(ancestor)||openSceneResource(ancestor.parent,ancestor.resourceId)).dirty;
      const op={...beginProjectLoad(),sceneNavigation:true,nextNavigation,sceneHistory:journals.get(context)||{past:[],future:[]},...(apply?{applySceneBefore:context.parent}:{}),...(host?{host}:{})};
      await replaceProject(next,apply?'更新源预设并返回':'返回父场景',op);
      stack.splice(0,stack.length,...nextNavigation);statusCache=null;
      if(!host||host.isConnected)closeDialog();state.animation=context.animation;state.time=context.time;focus(context.selected);fit();
      if(mode==='apply'||mode==='discard'){
        try{await drafts.remove(sourceMetadata(context));}catch(error){toast('场景已返回，旧草稿清理失败；工程库仍可查看恢复记录。',true);}
      }
      toast(apply?'源预设已更新，引用实例已同步。':mode==='keep'?'源草稿已保留，下次进入可继续；引用实例尚未更新。':mode==='discard'?'已放弃未应用修改，父场景保持原版本。':'已返回父场景。');
    }finally{navigationBusy=false;renderContext();}
  }
  async function restoreContext(){
    try{
      const navigation=await loadSceneNavigation();
      if(project().editorSceneResource&&!isActiveSource(project(),navigation.at(-1)))throw new Error('源预设缺少匹配的父场景路径');
      restoreNavigation(navigation);
    }
    catch(error){throw new Error(`源预设返回路径读取失败：${error.message||'保存的路径无效'}。请先恢复工作区。`,{cause:error});}
  }
  return {chooser,tree,panelHTML,bindPanel,renderContext,instanceDialog,openSource,owner,restoreContext,restoreNavigation,captureNavigation,status};
}

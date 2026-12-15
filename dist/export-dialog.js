import {icon} from './icons.js';
import {downloadProject,exportFrame,exportSpriteSheet,exportLayers,exportGodot,spriteSheetLayout,exportSequence,sequenceLayout} from './io.js';
import {godotExportDiagnostics,godotFeatureLabel} from './build-diagnostics.js';
import {moonbellPackage} from './moonbell.js';
import {windbellPackage} from './windbell.js';

const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=id=>document.getElementById(id);
const seconds=t=>`${+t.toFixed(3)} s`;

export function showExportDialog({scene,workspace,clip,time,range,hasDraft,blending,modal,closeDialog,toast,initial='project'}){
  const assets=Object.values(workspace?.assets||{});
  let running;
  const interval=()=>range?.active&&chosen.id===clip.id&&$('sequenceRange').value==='selection'?range:null;
  const diagnostics=godotExportDiagnostics(scene);
  const unsupported=[...new Set(diagnostics.map(godotFeatureLabel))].join('、');
  const desktop=!!globalThis.atelierHost?.saveOutput;
  const layerCount=scene.layers.filter(layer=>!layer.carrier).length;
  const formats=[
    {id:'project',glyph:'scene',name:'可编辑场景',ext:'JSON',description:'包含当前场景的全部动作、贴图和引用的子场景。',save:()=>downloadProject(scene)},
    {id:'frame',glyph:'image',name:'单帧图片',ext:'PNG',description:'按画布尺寸输出透明图片，自动适配画面中的可见内容。',save:()=>exportFrame(scene,chosen.id,frameTime())},
    {id:'sequence',glyph:'image',name:'透明 PNG 序列',ext:'ZIP',description:'保留画布原尺寸和位置，画布外的部分会裁切。附带接触表、采样时刻和动作事件。',save:()=>exportSequence(scene,chosen.id,+fps.value,{range:interval(),signal:running.signal,progress:(i,n)=>{confirm.textContent=`正在导出 ${i} / ${n}`;}})},
    {id:'spritesheet',glyph:'grid',name:'动作精灵图',ext:'ZIP',description:'输出一张透明 PNG 图集和一份包含帧位置、时间与事件的 JSON。',save:()=>exportSpriteSheet(scene,chosen.id,+fps.value)},
    {id:'layers',glyph:'layers',name:'分层素材',ext:'ZIP',description:'按外观整理各部件的原始 PNG，附带场景和素材清单。',disabled:!layerCount,save:()=>exportLayers(scene)},
    {id:'godot',glyph:'bone',name:'Godot 运行包',ext:'ZIP',description:'包含当前场景的运行数据、播放器和可打开的 Godot 演示工程。',disabled:!!unsupported,save:()=>exportGodot(scene)},
    {id:'bank',glyph:'scene',name:'Godot Bank',ext:'ZIP',description:'首次导出后解压，用 Godot 4.7 打开 project.godot。包含场景、热更新播放器和插件。',disabled:!!unsupported&&!assets.length&&!globalThis.atelierHost?.maintainBank,save:()=>exportGodot(scene,{bank:$('bankMode').value,workspace:$('bankScope').value==='all'?workspace:null})}
  ];
  if(['moonbell','windbell'].includes(scene.id))formats.push({id:scene.id,glyph:'play',name:'Godot 交互示例',ext:'ZIP',description:'包含角色、场景和演示控制脚本。',disabled:!!unsupported,save:()=>exportGodot(scene,{packageRuntime:scene.id==='moonbell'?moonbellPackage:windbellPackage})});
  let chosen=clip,format=formats.find(f=>f.id===initial&&!f.disabled)||formats[0];
  modal('导出场景',`<div class="ex-source">${icon('scene',18)}<strong title="${esc(scene.name)}">${esc(scene.name)}</strong><span id="exportContext"></span></div>
    <div class="ex-layout">
      <div class="ex-formats" role="group" aria-label="导出格式">${formats.map(f=>`<button type="button" data-export="${f.id}" ${f.disabled?'disabled':''}>${icon(f.glyph,17)}${f.name}<small>${f.ext}</small></button>`).join('')}
        ${unsupported?`<details class="ex-unsupported"><summary>Godot 暂不支持${esc(unsupported)} · ${diagnostics.length} 项</summary>${diagnostics.map(d=>`<p style="overflow-wrap:anywhere">${esc(d.message)}</p>`).join('')}</details>`:''}
      </div>
      <div class="ex-options"><h3 id="exportTitle"></h3><p id="exportDesc" style="overflow-wrap:anywhere"></p>
        <label class="ex-field" hidden>场景范围<select class="input" id="bankScope"><option value="one" ${unsupported?'disabled':''}>当前场景 · v1</option><option value="all" ${assets.length?'':'disabled'}>项目内已保存场景 · v2（${assets.length}）</option></select></label>
        <label class="ex-field" hidden>输出方式<select class="input" id="bankMode"><option value="project">新建工程 ZIP</option><option value="update">增量更新已有 Bank</option>${globalThis.atelierHost?.maintainBank?'<option value="preview">预览与整理 Bank 对象</option><option value="restore">恢复 Bank 对象</option>':''}</select></label>
        <label class="ex-field">动作<select class="input" id="exportClip">${scene.animations.map((a,i)=>`<option value="${i}" ${a.id===clip.id?'selected':''}>${esc(a.name||a.id)}</option>`).join('')}</select></label>
        <label class="ex-field">时间（秒）<input class="input" id="exportTime" type="number" min="0" step="any" required></label>
        <label class="ex-field" hidden>导出区间<select class="input" id="sequenceRange"><option value="all">整个动作</option><option value="selection" ${range?.active?'selected':''}>时间轴选区</option></select></label>
        <label class="ex-field">帧率<select class="input" id="exportFps">${[12,15,24,25,30,48,60].map(n=>`<option value="${n}" ${n===24?'selected':''}>${n} fps</option>`).join('')}</select></label>
        <dl id="exportSummary"></dl><div id="bankInventory" style="overflow:auto;max-height:28vh;overflow-wrap:anywhere;font:12px/1.7 var(--mono)"></div>
        ${hasDraft?'<p class="ex-warn">试摆尚未记录。要导出试摆姿势，请先在画布按 K 记录。</p>':''}
        <p id="exportError" role="alert" hidden></p>
      </div>
    </div>`,
    `<button class="btn ghost" id="exportCancel">取消</button><button class="btn primary" id="exportConfirm">${icon('download',16)}${desktop?'导出到…':'导出'}</button>`);
  const confirm=$('exportConfirm'),box=confirm.closest('.modal'),options=box.querySelector('.ex-layout');
  const action=$('exportClip'),position=$('exportTime'),fps=$('exportFps'),error=$('exportError');
  const frameTime=()=>position.valueAsNumber;
  box.classList.add('ex-dialog');
  function selectAction(){
    chosen=scene.animations[+action.value];position.max=chosen.duration;
    position.value=chosen.id===clip.id?time:0;
    refresh();
  }
  const exportLabel=confirm.innerHTML;
  let preview;
  const maintenance=()=>format.id==='bank'&&['preview','restore'].includes($('bankMode').value);
  function reportObjects(){
    const rows=preview.objects.toSorted((a,b)=>Number(!!a.keep.length)-Number(!!b.keep.length));
    $('exportDesc').textContent=preview.path;
    $('exportSummary').innerHTML=`<dt>Bank v${preview.version}</dt><dd>${rows.length} 个对象 · ${preview.totalBytes.toLocaleString()} B</dd>
      <dt>未引用</dt><dd>${preview.unusedCount} 项 · ${preview.unusedBytes.toLocaleString()} B</dd>`;
    $('bankInventory').innerHTML=rows.map(({hash,bytes,keep})=>`<details>
      <summary>${keep.length?'保留':'未引用'} · ${hash.slice(0,12)}… · ${bytes.toLocaleString()} B</summary>
      <code>${hash}.kmo</code><br>${keep.length?keep.map(esc).join('<br>'):'当前和上一版均未引用'}
      </details>`).join('');
    confirm.textContent=preview.unusedCount?'移入恢复目录':'重新预览';
  }
  function refresh(){
    preview=null;$('bankInventory').replaceChildren();
    if(format.id==='bank'&&unsupported&&!assets.length&&!maintenance())$('bankMode').value='preview';
    confirm.innerHTML=exportLabel;
    const frame=format.id==='frame',sheet=format.id==='spritesheet',sequence=format.id==='sequence';
    for(const button of box.querySelectorAll('[data-export]'))button.setAttribute('aria-pressed',String(button.dataset.export===format.id));
    $('exportTitle').textContent=format.name;
    $('exportDesc').textContent=format.description+(blending&&(frame||sheet||sequence)?'仅导出所选动作，不含临时过渡或叠加。':'');
    action.parentNode.hidden=!(frame||sheet||sequence);position.parentNode.hidden=!frame;fps.parentNode.hidden=!(sheet||sequence);
    $('sequenceRange').parentNode.hidden=!sequence||!range?.active||chosen.id!==clip.id;
    $('bankMode').parentNode.hidden=format.id!=='bank'||!globalThis.atelierHost?.updateBank;
    $('bankScope').parentNode.hidden=format.id!=='bank'||maintenance();
    const collection=format.id==='bank'&&$('bankScope').value==='all';
    if(format.id==='bank'&&$('bankMode').value==='update')$('exportDesc').textContent='选择此场景上次导出的 motion_bank/bank.json。只写变更的内容，并保留上一次可用的入口。';
    if(collection)$('exportDesc').textContent='按项目资源 ID 打包已保存的场景，草稿不参与。当前场景优先作为入口。'+($('bankMode').value==='update'?'请选择同一个项目的 v2 入口。':'播放器可切换场景，共用同一份贴图。');
    confirm.disabled=frame&&!position.validity.valid;
    error.hidden=!confirm.disabled;error.textContent=confirm.disabled?`请输入 0 到 ${chosen.duration} 之间的时间。`:'';
    const source=frame||sheet||sequence?chosen:clip;
    const at=frame?frameTime():time;
    $('exportContext').textContent=`${source.name||source.id} · ${sheet||sequence||confirm.disabled?'':seconds(at)+' / '}${seconds(source.duration)}`;
    const {width,height}=scene.canvas;
    let summary=[['范围',`${scene.animations.length} 个动作 · ${layerCount} 个图层`],['画布',`${width} × ${height} px`]];
    if(frame)summary=[['范围',`0 – ${seconds(chosen.duration)}`],['图片',`${width} × ${height} px`]];
    if(sequence){
      try{const {start,end,count,pages}=sequenceLayout(chosen,+fps.value,interval());summary=[['区间',`${seconds(start)} – ${seconds(end)}`],['图片',`${count} 帧 · ${width} × ${height} px`],['接触表',`${pages} 页`]];}
      catch(e){confirm.disabled=true;error.hidden=false;error.textContent=e.message;}
    }
    if(sheet){
      const {frameCount,capped,step,frameWidth,frameHeight,columns,rows}=spriteSheetLayout(scene,chosen,+fps.value);
      summary=[['范围',`0 – ${seconds(chosen.duration)} · ${frameCount} 帧`],['单帧',`${frameWidth} × ${frameHeight} px`],['整图',`${frameWidth*columns} × ${frameHeight*rows} px`]];
      if(capped)summary.push(['帧数上限',`96 帧，实际 ${(1/step).toFixed(2)} fps`]);
    }
    if(format.id==='layers')summary=[['图层',layerCount],['外观',Object.keys(scene.appearances||{}).length]];
    if(collection)summary=[['项目',workspace.name],['已保存',`${assets.length} 个场景 · ${assets.reduce((n,a)=>n+a.scene.animations.length,0)} 个动作`]];
    if(maintenance()){
      const restore=$('bankMode').value==='restore';
      $('exportDesc').textContent=restore?'从 .kuro-bank-recovery 批次中选择 archive.json，仅复制缺少的对象，保留恢复副本。':'选择 bank.json 预览占用及保留原因。检查当前入口和 previous.json 的全部依赖，确认前不会移动文件。';
      summary=[];confirm.textContent=restore?'选择恢复批次…':'选择 Bank…';
    }
    $('exportSummary').innerHTML=summary.map(([key,value])=>`<dt>${key}</dt><dd>${esc(value)}</dd>`).join('');
  }
  for(const button of box.querySelectorAll('[data-export]'))button.onclick=()=>{format=formats.find(f=>f.id===button.dataset.export);refresh();};
  action.onchange=selectAction;position.oninput=fps.onchange=$('sequenceRange').onchange=$('bankMode').onchange=$('bankScope').onchange=refresh;
  $('exportCancel').onclick=()=>running?running.abort():closeDialog();
  confirm.onclick=async()=>{
    if(confirm.disabled)return;
    const label=confirm.innerHTML;
    box.dataset.exporting='true';options.inert=true;error.hidden=true;
    confirm.disabled=$('exportCancel').disabled=$('closeDialogBtn').disabled=true;
    if(format.id==='sequence'){running=new AbortController();$('exportCancel').disabled=false;}
    confirm.textContent=maintenance()?'正在处理 Bank…':'正在导出…';
    let file;
    try{
      if(maintenance()){
        const mode=preview?.unusedCount?'archive':$('bankMode').value;
        const result=await globalThis.atelierHost.maintainBank(mode,preview?.token);
        if(mode==='preview'&&result)preview=result;
        else if(result)file={maintenance:true,...result};
      }else file=await format.save();
    }
    catch(e){if(e.name!=='AbortError'){if(maintenance()){preview=null;refresh();}
      error.textContent=(maintenance()?'Bank 操作失败 · ':'导出失败 · ')+e.message.replace(/^Error invoking remote method 'kuro:(?:export|bank|bank-maintenance)': Error: /,'');error.hidden=false;}}
    finally{
      running=null;delete box.dataset.exporting;options.inert=false;
      confirm.disabled=$('exportCancel').disabled=$('closeDialogBtn').disabled=false;confirm.innerHTML=label;
    }
    if(maintenance()){
      if(file){
        closeDialog();
        const message=file.moved?'已移入恢复目录 · '+file.moved+' 项 · '+file.path:'已恢复 '+file.restored+' 个 Bank 对象';
        toast(file.interrupted?'上次中断于 '+file.interrupted+' · '+message:message);
      }else if(preview)reportObjects();
      else confirm.textContent=$('bankMode').value==='restore'?'选择恢复批次…':'选择 Bank…';
      return;
    }
    if(!file||file.canceled){confirm.focus();return;}
    closeDialog();toast(file.bank?`${file.interrupted?'已重建 · 上次中断于 '+file.interrupted+' · ':''}Bank 已更新 · 写入 ${file.written} 项，复用 ${file.reused} 项`:file.path?'文件已保存 · '+file.path:'已开始下载 · '+file.filename);
  };
  selectAction();box.querySelector('[aria-pressed=true]').focus();
}

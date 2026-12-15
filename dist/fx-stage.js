import {bindResourcePicker} from './resource-picker.js';
import {collectBounds,getBoneWorld,inverseMatrix,multiplyMatrices,renderCharacter,sampleEffects,transformPoint} from './engine.js';
import {sampleEditorPose} from './node-transform.js';
import {isSpatialNode} from './scene-guards.js';

const identity=[1,0,0,1,0,0];
const translate=(x,y)=>[1,0,0,1,x,y];
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
const epsilon=1e-9;
const finite=(value,fallback=0)=>Number.isFinite(value)?value:fallback;
const origin={x:0,y:0};
const stageWidth=1920,stageHeight=1080;
const previewFields=['character','characterClip','effect','effectClip','anchor','effectAnchor','material','mode',
  'event','offset','seed','point','scenario','comparisonSample','comparison','background','cameraX','cameraY'];
const backgroundOptions=[['dark','深底'],['light','浅底'],['image','实景图']];

const clipAt=(clip,t)=>clamp(t,0,clip.duration);
const isContact=event=>/contact|hit|impact|clash|block|命中|接触|格挡/i.test(event.name);
const modes=[['fixed','固定触点',14],['follow','持续跟随',15],['locked','接触时锁定',16],['detach','跟随后脱离',17]];
const comparisonSamples=[['','当前场景'],['sweep','流光 · 横扫'],['heavy','沉月 · 重劈']];
const comparisonModes=[['none','无附加'],['body','仅主体'],['gold','完整金白'],['azure','完整蓝白']];
const scenarioNames=[
  ['combo1','1 击'],['combo2','2 击'],['combo3','3 击'],['combo5','5 击'],['combo8','8 击'],
  ['interrupt','8 击 · 第三击终止'],['counter','格挡后反击'],['clash','同攻拼刀']
];

function previewConfig(projectId,config){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('atelier-motion-stage',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('previews');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      const tx=db.transaction('previews',config?'readwrite':'readonly');
      const store=tx.objectStore('previews');
      const entry=config?store.put(config,projectId):store.get(projectId);
      tx.onerror=tx.onabort=()=>{db.close();reject(tx.error);};
      tx.oncomplete=()=>{db.close();resolve(entry.result);};
    };
  });
}

async function decodeBackground(file){
  const url=URL.createObjectURL(file);
  try{
    const image=new Image();image.src=url;await image.decode();return image;
  }finally{URL.revokeObjectURL(url);}
}

export function stageAnchor(scene,pose,id){
  const anchor=getBoneWorld(scene,pose,id);
  return anchor?[...anchor.matrix.slice(0,4),anchor.x,anchor.y]:null;
}

export function fxStageMatrix(cue,time,anchorAt){
  const contact=cue.contact??Infinity;
  const atContact=['fixed','locked'].includes(cue.mode)||cue.mode==='detach'&&time>=contact;
  if(atContact&&cue.frozen)return cue.frozen;
  const sampleTime=atContact?contact:time;
  const attachment=Number.isFinite(sampleTime)?anchorAt(sampleTime,cue.anchor)||identity:identity;
  const offset=cue.offset||origin;
  const followed=multiplyMatrices(attachment,translate(offset.x,offset.y));
  const oriented=cue.mirror?multiplyMatrices(followed,[-1,0,0,1,0,0]):followed;
  if(atContact&&['fixed','locked'].includes(cue.mode)&&cue.point){
    oriented[4]=cue.point.x;oriented[5]=cue.point.y;
  }
  return oriented;
}

// Times are absolute seconds on one presentation clock. The same fixture table
// is used by the Godot stage sample. Each row owns a visual contact, not a hit.
export function fxStageScenario(kind){
  if(kind==='counter')return [
    {time:.2,x:36,y:-12,kind:'block',span:.28,mirror:true},
    {time:.34,x:98,y:-28,kind:'counter',span:.62}
  ];
  if(kind==='clash')return [{time:.24,x:78,y:-24,kind:'clash',span:.52}];
  const count=kind==='interrupt'?8:Number(String(kind).match(/^combo([12358])$/)?.[1]??0);
  return Array.from({length:count},(_,index)=>({
    time:.2+index*.17,x:82+(index%3)*28,y:-22-((index*11)%41),kind:'strike',span:.72,
    ...(kind==='interrupt'&&index>=3?{clear:.54}:{})
  }));
}

export function activeFxStageCues(cues,time){
  return cues.filter(cue=>time+epsilon>=cue.start&&time<Math.min(cue.clear??Infinity,cue.start+cue.duration)-epsilon
    &&(cue.mode!=='locked'||Number.isFinite(cue.contact)));
}

export function fxStageBody(scene){
  return {...scene,layers:scene.layers.filter(layer=>layer.fxArc&&layer.name.endsWith(' · 主体'))};
}

function stageMaterial(scene,id){
  if(!id||!Object.hasOwn(scene.fxMaterials||{},id))return scene;
  const primary=[...scene.layers,...scene.bones].find(entry=>entry.fxMaterial)?.fxMaterial.id;
  const bind=entry=>{
    if(primary?entry.fxMaterial?.id!==primary:!entry.fxArc)return entry;
    // Change the preview palette without losing per-layer blend or opacity.
    const overrides={...entry.fxMaterial?.overrides};
    delete overrides.color;
    return {...entry,fxMaterial:{id,overrides}};
  };
  return {...scene,layers:scene.layers.map(bind),bones:scene.bones.map(bind)};
}

const stageCSS=`
  .fx-stage{display:grid;gap:9px}
  .fx-stage canvas{width:100%;display:block;background:#19191b;border:1px solid #494340;border-radius:4px;touch-action:none;cursor:crosshair}
  .fx-stage-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
  .fx-stage label{display:grid;gap:3px;min-width:0;color:#bdb1a6;font-size:12px}
  .fx-stage .input{min-width:0;width:100%;padding:4px 6px}
  .fx-stage-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
  .fx-stage-row output{margin-inline-start:auto;color:#d8bcab;font-variant-numeric:tabular-nums}
  .fx-stage table{width:100%;border-collapse:collapse;text-align:right;font-variant-numeric:tabular-nums}
  .fx-stage :is(th,td){padding:2px 6px;border-bottom:1px solid #494340}
  .fx-stage :is(th,td):first-child{text-align:left}
  .fx-stage input[type=range]{width:100%;accent-color:#df9b76}
  .fx-stage-row .input{width:auto}
  .fx-stage [data-role=status]{min-height:1.3em;color:#c7b8ad}
  @media(max-width:640px){.fx-stage-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;
const select=(role,title)=>`<label>${title}<select class="input" data-role="${role}"></select></label>`;
const input=(role,title,min,max,step,value)=>`<label>${title}<input class="input" data-role="${role}" type="number" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
const button=(role,title)=>`<button type="button" class="btn secondary" data-role="${role}">${title}</button>`;

export function openFxStage({level=23,modal,root,scenes,prepare,characterId,effectId,characterClip,effectClip,projectId=characterId??'stage'}){
  modal('角色与特效联合预览',`<style>${stageCSS}</style><div class="fx-stage">
    <div class="fx-stage-grid">
      ${select('character','角色场景')}${select('characterClip','角色动作')}${select('effect','独立特效')}${select('effectClip','特效动作')}
      ${select('anchor','角色挂点')}${select('effectAnchor','特效原点')}${select('material','预览材质')}${select('mode','挂接方式')}
      ${select('event','接触／脱离事件')}${input('offset','起播偏移（帧，60 fps）',-600,600,1,0)}
      ${select('point','画布拖动目标')}${level>=19?input('seed','粒子种子',0,2147483647,1,51):''}
    </div>
    <div class="fx-stage-grid">
      ${select('comparisonSample','对照样例')}${select('comparison','效果对照')}${select('solo','独显')}
    </div>
    <div class="fx-stage-grid">
      ${select('background','背景')}${input('cameraX','机位 X',-32768,32768,1,0)}${input('cameraY','机位 Y',-32768,32768,1,0)}
      <label>导入实景图<input data-role="backgroundFile" type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/bmp"></label>
    </div>
    <canvas width="${stageWidth}" height="${stageHeight}" tabindex="0" aria-label="联合预览画布（1920 × 1080，1:1）"></canvas>
    <input type="range" data-role="seek" min="0" max="1" step="any" value="0" aria-label="联合预览时间">
    <div class="fx-stage-row">
      ${button('play','播放')}${button('reset','重开')}${level>=19?`${button('back','−1 帧')}${button('frame','+1 帧')}
      <select class="input" data-role="speed" aria-label="播放速度"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select>`:''}
      ${button('saveConfig','保存预览配置')}
      <output data-role="configStatus" aria-live="polite"></output><output data-role="time"></output>
    </div>
    ${level>=18?`<div class="fx-stage-row">${button('start','起播')}${button('contact','接触')}${button('stop','停发')}${button('clear','强制清空')}</div>`:''}
    ${level>=23?`<div class="fx-stage-row"><select class="input" data-role="scenario" aria-label="事件回放样例"></select>${button('simulate','回放事件样例')}</div>`:''}
    <div data-role="status" role="status"></div>
    <div class="fx-stage-row">
      ${button('measure','记录事件回放')}${button('report','下载回放记录')}
      <output data-role="measurement" aria-live="polite"></output>
    </div>
    <details data-role="usage"><summary>特效用量</summary><table>
      <thead><tr><th scope="col">图层／节点</th><th scope="col">存活粒子</th><th scope="col">三角形</th><th scope="col">材质实例</th></tr></thead>
      <tbody data-role="usageRows"></tbody>
    </table><small>当前 / 峰值 · 记录已绘制帧，重开时清零。</small></details>
  </div>`);
  const panel=root?.querySelector('.fx-stage');
  if(!panel)return ()=>{};
  panel.closest('.modal')?.classList.add('wide');
  const fields=Object.fromEntries([...panel.querySelectorAll('[data-role]')].map(node=>[node.dataset.role,node]));
  const canvas=panel.querySelector('canvas'),ctx=canvas.getContext('2d');
  const entries=new Map(scenes.map(item=>[String(item.id),item])),cache=new Map(),materials=new Map();
  const setOptions=(role,options,value)=>{
    const node=fields[role];
    if(!node)return;
    node.replaceChildren(...options.map(([id,label])=>new Option(label,id)));
    if(options.some(([id])=>String(id)===String(value)))node.value=value;
  };
  const list=[...entries].map(([id,entry])=>[id,entry.name??entry.scene?.name??id]);
  setOptions('character',list,characterId);
  setOptions('effect',list,effectId??list.find(([id])=>id!==fields.character.value)?.[0]);
  for(const field of [fields.character,fields.effect]){
    bindResourcePicker(field,{kind:'preset',stop,items:()=>[...entries].map(([id,item])=>({
      id,kind:'preset',name:item.name??item.scene?.name??id,path:item.path
    }))});
  }
  bindResourcePicker(fields.material,{kind:'material',stop,items:()=>Object.entries(fx?.scene.fxMaterials||{})
    .filter(([id])=>!fx.scene.fxEmbedded?.[id]).map(([id,m])=>({id,kind:'material',name:m.name||id,color:m.color}))});
  setOptions('mode',modes.filter(([, ,since])=>level>=since));
  setOptions('point',[['auto','就近拖动'],['contact','触点'],['anchor','挂点偏移'],['time','起播偏移'],['camera','机位']]);
  setOptions('background',backgroundOptions);fields.background.options[2].disabled=true;
  setOptions('scenario',scenarioNames);
  setOptions('comparisonSample',comparisonSamples);
  setOptions('comparison',comparisonModes,'gold');
  fields.comparison.disabled=true;fields.report.disabled=true;
  let role,fx,bounds,view,time=0,duration=1,frame=0,last=0,playing=false,disposed=false,revision=0;
  let clips=[],cues=[],manual=false,scenario=null,drag=null,point=null,offset=origin,start=0,peak=0;
  let contacts=0,lastStatus='',offsetEdited=false,comparison=null,comparisonRevision=0,comparisonPending=false;
  const sampleAssets=new Map(),usageNames=new WeakMap(),usagePeaks=new Map();
  let usageRows=[],recording=null,report=null;
  const frameIntervalsAvailable=!navigator.webdriver&&!/HeadlessChrome/i.test(navigator.userAgent);

  function finishRecord(completed){
    if(!recording)return;
    const frames=recording.frames;
    report={...recording,completed,ending:frames.at(-1)?.alive??null};
    recording=null;fields.report.disabled=false;
    fields.measurement.value=`${completed?'记录完成':'记录已停止'} · ${frames.length} 帧 · GPU 未测${frameIntervalsAvailable?'':' · 无头／自动化实际帧间隔未测'}`;
  }

  function measure(){
    if(!role||!fx)return;
    if(!simulate(false))return;
    const {platform,userAgent,hardwareConcurrency}=navigator;
    recording={scenario,seed:fields.seed?.valueAsNumber,speed:Number(fields.speed?.value??1),
      device:{platform,userAgent,hardwareConcurrency,pixelRatio:globalThis.devicePixelRatio},
      backend:'Canvas 2D',resolution:[canvas.width,canvas.height],gpu:'未测',
      frameInterval:frameIntervalsAvailable?'requestAnimationFrame 间隔':'未测（无头或自动化环境）',
      frames:[]};
    fields.measurement.value='正在记录调度采样和绘制提交…';fields.report.disabled=true;
    play();
  }

  function downloadReport(){
    if(!report)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;link.download='fx-stage-'+report.scenario+'.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),0);
  }

  const usageSum=(count,[particles,triangles,materials])=>{
    count[0]+=particles;count[1]+=triangles;count[2]+=materials;return count;
  };

  function usageCounter(rows,asset,label){
    let names=usageNames.get(asset.scene);
    if(!names){
      names=new Map([...asset.scene.layers.map(layer=>['layer:'+layer.id,layer.name||layer.id]),
        ...asset.scene.bones.map(node=>['node:'+node.id,node.name||node.id])]);
      usageNames.set(asset.scene,names);
    }
    const instances=new Set();
    return (id,particles,triangles,material,isLayer)=>{
      const subject=(isLayer?'layer:':'node:')+id;
      const key=label+'/'+subject;
      let row=rows.get(key);
      if(!row)rows.set(key,row={label:label+' · '+names.get(subject),current:[0,0,0]});
      usageSum(row.current,[particles,triangles,material&&!instances.has(subject)?1:0]);
      if(material)instances.add(subject);
    };
  }

  function updateUsage(rows){
    rows.set('',{label:'合计',current:[...rows.values()].map(row=>row.current).reduce(usageSum,[0,0,0])});
    for(const [key,row] of rows){
      const peak=usagePeaks.get(key)?.peak??[0,0,0];
      usagePeaks.set(key,{label:row.label,peak:peak.map((value,index)=>Math.max(value,row.current[index]))});
    }
    usageRows=[...usagePeaks].map(([key,peak])=>({...peak,current:rows.get(key)?.current??[0,0,0]}));
    renderUsage();
  }

  function renderUsage(){
    if(!fields.usage.open)return;
    fields.usageRows.replaceChildren(...[...usageRows].reverse().map(row=>{
      const tr=document.createElement('tr'),label=document.createElement('th');
      label.scope='row';label.textContent=row.label;tr.append(label);
      for(let i=0;i<row.current.length;i++){
        const td=document.createElement('td');td.textContent=row.current[i]+' / '+row.peak[i];tr.append(td);
      }
      return tr;
    }));
  }

  function configureSolo(){
    const scene=(comparison?.gold??fx)?.scene;
    if(!scene)return;
    const nodes=new Set([...scene.layers.map(layer=>layer.bone),...scene.bones.filter(node=>node.emitter||node.trail).map(node=>node.id)]);
    setOptions('solo',[['','全部效果'],...scene.bones.filter(node=>nodes.has(node.id)).map(node=>[node.id,node.name||node.id])],fields.solo.value);
  }

  let background=null,backgroundFile=null,backgroundRevision=0;
  function restoreField(name,value){
    const field=fields[name];
    if(typeof value==='string'&&field&&(field.tagName!=='SELECT'||[...field.options].some(opt=>opt.value===value)))field.value=value;
  }

  async function importBackground(file){
    if(!file)return;
    const request=++backgroundRevision;
    try{
      const image=await decodeBackground(file);
      if(disposed||request!==backgroundRevision)return;
      background=image;backgroundFile=file;
      fields.background.options[2].disabled=false;fields.background.value='image';
      fields.configStatus.value='';draw();
    }catch(_){
      if(!disposed&&request===backgroundRevision)fields.configStatus.value='无法读取实景图';
    }
  }

  async function saveConfig(){
    if(!role)return;
    const values=Object.fromEntries(previewFields.filter(name=>fields[name]).map(name=>[name,fields[name].value]));
    try{
      await previewConfig(projectId,{values,point,offset,frame:Math.round(time*60),scenario,background:backgroundFile});
      if(!disposed)fields.configStatus.value='预览配置已保存';
    }catch(_){
      if(!disposed)fields.configStatus.value='无法保存预览配置';
    }
  }

  async function restoreConfig(){
    let config;
    try{config=await previewConfig(projectId);}catch(_){
      if(!disposed)fields.configStatus.value='无法读取预览配置';
    }
    if(disposed)return;
    if(!config)return chooseScenes(true);
    for(const name of previewFields)restoreField(name,config.values[name]);
    if(config.background)await importBackground(config.background);
    if(disposed)return;
    restoreField('background',config.values.background==='image'&&!background?'dark':config.values.background);
    await chooseScenes(true,config);
    if(disposed||!role)return;
    if(fields.comparisonSample.value)await chooseComparison();
    if(disposed)return;
    if(config.scenario)simulate(false);
    seek(config.frame/60);
  }

  function loadSample(sample,palette){
    const key=sample+'-'+palette;
    if(!sampleAssets.has(key))sampleAssets.set(key,Promise.resolve().then(async()=>{
      const response=await fetch(new URL('./assets/fx81/'+key+'.json',import.meta.url));
      if(!response.ok)throw Error('对照样例加载失败');
      const scene=await response.json();
      return {scene,resources:await prepare(scene)};
    }).catch(error=>{sampleAssets.delete(key);throw error;}));
    return sampleAssets.get(key);
  }

  async function chooseComparison(){
    const request=++comparisonRevision,sample=fields.comparisonSample.value;
    lastStatus='';
    if(!sample){
      comparison=null;comparisonPending=false;
      fields.material.disabled=false;fields.comparison.disabled=true;
      configureSolo();draw();return;
    }
    fields.comparison.disabled=true;
    comparisonPending=true;fields.status.textContent='正在读取对照样例…';
    try{
      const [gold,azure]=await Promise.all([loadSample(sample,'gold'),loadSample(sample,'azure')]);
      if(disposed||request!==comparisonRevision)return;
      comparison={sample,gold,azure,body:{...gold,scene:fxStageBody(gold.scene)}};
      fields.material.disabled=true;fields.comparison.disabled=false;
      comparisonPending=false;
      configureSolo();fitDuration();draw();
    }catch(error){
      if(disposed||request!==comparisonRevision)return;
      comparisonPending=false;
      fields.comparisonSample.value=comparison?.sample??'';
      fields.comparison.disabled=!comparison;
      fields.status.textContent=error.message;
    }
  }

  function comparisonCue(cue){
    const asset=comparison.gold;
    const clip=asset.scene.animations.find(clip=>clip.id===cue.clip.id)??asset.scene.animations[0];
    const lead=cue.clip.events?.find(isContact)?.time??0,comparisonLead=clip.events?.find(isContact)?.time??0;
    return {...cue,clip,fxAnchor:'contact',start:cue.start+lead-comparisonLead,duration:clip.duration};
  }

  function fitDuration(){
    if(comparison&&cues.length)duration=Math.max(duration,...cues.map(cue=>{
      const compared=comparisonCue(cue);
      return compared.start+compared.duration;
    }));
  }

  function load(id){
    if(!cache.has(id)){
      const entry=entries.get(id);
      if(!entry)throw Error('请选择场景。');
      cache.set(id,Promise.resolve().then(()=>entry.scene??entry.load()).then(async scene=>{
        if(!scene.animations?.length)throw Error(`场景「${scene.name}」没有可用动作。`);
        return {scene,resources:await prepare(scene)};
      }).catch(error=>{cache.delete(id);throw error;}));
    }
    return cache.get(id);
  }
  function configureClip(roleName,asset,chosen){
    setOptions(roleName,asset.scene.animations.map(a=>[a.id,a.name]),chosen);
    return asset.scene.animations.find(a=>a.id===fields[roleName].value);
  }
  function anchors(roleName,asset,preferred){
    const nodes=asset.scene.bones.filter(b=>isSpatialNode(b)&&!b.hidden);
    const named=nodes.find(b=>b.kind==='anchor'),rootNode=nodes.find(b=>!b.parent)||nodes[0];
    setOptions(roleName,[['','场景原点'],...nodes.map(b=>[b.id,b.name??b.id])],preferred??(named||rootNode)?.id);
  }
  async function chooseScenes(initial=false,config){
    const request=++revision;
    stop();
    fields.status.textContent='正在读取场景…';
    fields.play.disabled=true;
    role=fx=null;
    try{
      const [actor,effect]=await Promise.all([load(fields.character.value),load(fields.effect.value)]);
      if(disposed||request!==revision)return;
      role={...actor,clip:configureClip('characterClip',actor,config?.values.characterClip??(initial?characterClip:fields.characterClip.value))};
      fx={...effect,clip:configureClip('effectClip',effect,config?.values.effectClip??(initial?effectClip:fields.effectClip.value))};
      if(config)offsetEdited=true;
      if(!offsetEdited)resetStartOffset();
      anchors('anchor',role,config?.values.anchor??(initial?undefined:fields.anchor.value));
      anchors('effectAnchor',fx,config?.values.effectAnchor??(initial?undefined:fields.effectAnchor.value));
      setOptions('material',[['','场景原材质'],...Object.entries(fx.scene.fxMaterials||{}).filter(([id])=>!fx.scene.fxEmbedded?.[id]).map(([id,m])=>[id,m.name??id])],config?.values.material??fields.material.value);
      fields.play.disabled=false;
      bounds=collectBounds(role.scene,sampleEditorPose(role.scene,role.clip,0));
      configureSolo();point=config?.point??null;offset=config?.offset??origin;
      restart(config?.values.event);
    }catch(error){
      if(!disposed&&request===revision)fields.status.textContent=error.message;
    }
  }
  function useEvents(){
    const events=role.clip.events??[];
    const match=events.findIndex(isContact);
    setOptions('event',[['','动作中点'],...events.map((event,index)=>[String(index),event.name+' · '+event.time.toFixed(3)+' s'])],
      match<0?(events.length?'0':''):String(match));
  }
  function resetStartOffset(){
    fields.offset.value=String(-Math.round(60*(fx.clip.events?.find(isContact)?.time??0)));
  }
  function anchorAt(t,id){
    const lane=clips.findLast(item=>item.start<=t+epsilon)??clips[0];
    const actorTime=clipAt(lane.clip,t-lane.start);
    return stageAnchor(role.scene,sampleEditorPose(role.scene,lane.clip,actorTime),id);
  }
  function positionContact(t){
    return point??transformPoint(anchorAt(t,fields.anchor.value)??identity,offset);
  }
  function selectedOptions(){
    return {mode:fields.mode.value,anchor:fields.anchor.value,fxAnchor:fields.effectAnchor.value,
      material:fields.material.value,offset,point,seed:fields.seed?clamp(Math.round(finite(fields.seed.valueAsNumber,51)),0,2147483647):undefined,
      clip:fx.clip,duration:fx.clip.duration};
  }
  function buildAuto(){
    if(!role||manual||scenario)return;
    const lane=clips.at(-1),base=selectedOptions();
    const marker=fields.event.value===''?null:role.clip.events?.[Number(fields.event.value)];
    const contact=lane.start+(marker?.time??role.clip.duration/2);
    start=contact+clamp(finite(fields.offset.valueAsNumber),-600,600)/60;
    cues=cues.filter(cue=>!cue.automatic);
    cues.push({...base,start,contact,automatic:true,point:base.mode==='fixed'?positionContact(contact):base.point});
    duration=Math.max(lane.start+role.clip.duration,start+base.duration,...cues.map(cue=>cue.start+cue.duration));
    fitDuration();
  }
  function restart(event){
    if(!role)return;
    stop();time=0;peak=0;lastStatus='';manual=false;scenario=null;contacts=0;cues=[];usagePeaks.clear();
    clips=[{clip:role.clip,start:0}];useEvents();restoreField('event',event);buildAuto();draw();
  }
  function getEffectView(asset,cue,at,compared=false){
    const materialKey=compared?'':cue.material;
    if(!materials.has(asset.scene))materials.set(asset.scene,new Map());
    const variants=materials.get(asset.scene);
    if(!variants.has(materialKey))variants.set(materialKey,stageMaterial(asset.scene,materialKey));
    const project=variants.get(materialKey), clip=cue.clip;
    const base=stageAnchor(project,sampleEditorPose(project,null,0),cue.fxAnchor);
    const zero=base?translate(-base[4],-base[5]):identity;
    const place=t=>multiplyMatrices(fxStageMatrix(cue,t,anchorAt),zero);
    const matrix=place(at),toLocal=inverseMatrix(matrix),local=at-cue.start;
    const pose=sampleEditorPose(project,clip,local);
    const fxFrame=compared&&fields.comparison.value==='body'?{particles:[],ribbons:[]}:sampleEffects(project,clip,local,{
      effectTransformAt:effectTime=>multiplyMatrices(toLocal,place(cue.start+effectTime)),
      effectEmissionEnd:cue.stop===undefined?undefined:cue.stop-cue.start,effectSeed:cue.seed
    });
    return {project,clip,local,matrix,pose,fxFrame};
  }
  function render(asset,project,clip,pose,at,fxFrame,fxUsage,fxSolo){
    return renderCharacter(ctx,project,pose,asset.resources.image,{
      time:at,animationId:clip.id,textureImages:asset.resources.textures,appearanceImages:asset.resources.appearances,fxFrame,fxUsage,fxSolo
    });
  }
  function screen(p){return transformPoint(view,p);}
  function mark(p,label,color){
    const {x,y}=screen(p);
    ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.moveTo(x-11,y);ctx.lineTo(x+11,y);
    ctx.moveTo(x,y-11);ctx.lineTo(x,y+11);ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.stroke();
    ctx.fillStyle=color;ctx.font='13px sans-serif';ctx.fillText(label,x+13,y-8);
  }
  function handles(){
    const matrix=anchorAt(time,fields.anchor.value)??identity;
    const current=cues.at(-1);
    return {matrix,anchor:transformPoint(matrix,offset),contact:positionContact(current?.contact??time)};
  }
  function draw(rafDelta){
    if(!role||!fx)return;
    const measuring=recording&&Number.isFinite(rafDelta);
    const now=measuring?()=>performance.now():()=>0;
    const frameStart=now();
    let totalSample=0,totalSubmit=0,phaseStart=frameStart;

    view=translate(canvas.width*.42-(bounds.x+bounds.width/2)+finite(fields.cameraX.valueAsNumber),
      canvas.height/2-(bounds.y+bounds.height/2)+finite(fields.cameraY.valueAsNumber));
    phaseStart=now();
    ctx.resetTransform();ctx.fillStyle=fields.background.value==='light'?'#e6e2db':'#19191b';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    if(fields.background.value==='image'&&background){
      const scale=Math.max(canvas.width/background.width,canvas.height/background.height);
      const width=background.width*scale,height=background.height*scale;
      ctx.drawImage(background,(canvas.width-width)/2,(canvas.height-height)/2,width,height);
    }
    ctx.save();ctx.transform(...view);
    totalSubmit+=now()-phaseStart;phaseStart=now();
    const lane=clips.findLast(item=>item.start<=time+epsilon)??clips[0],actorTime=clipAt(lane.clip,time-lane.start);
    const rolePose=sampleEditorPose(role.scene,lane.clip,actorTime);
    const roleFx=sampleEffects(role.scene,lane.clip.id,actorTime);
    totalSample+=now()-phaseStart;phaseStart=now();
    const usage=new Map();
    const roleResult=render(role,role.scene,lane.clip,rolePose,actorTime,roleFx,usageCounter(usage,role,'角色'));
    totalSubmit+=now()-phaseStart;phaseStart=now();
    const solo=fields.solo.value?new Set([fields.solo.value]):undefined;
    let particles=0,ribbons=0,missing=roleResult.missingTextures.length;
    const variant=comparison?fields.comparison.value:'';
    const asset=comparison?.[variant]??fx;
    const alive=variant==='none'?[]:activeFxStageCues(comparison?cues.map(comparisonCue):cues,time);
    totalSample+=now()-phaseStart;
    for(const cue of alive){
      phaseStart=now();
      const {project,clip,local,matrix,pose,fxFrame}=getEffectView(asset,cue,time,Boolean(comparison));
      totalSample+=now()-phaseStart;phaseStart=now();
      ctx.save();ctx.transform(...matrix);
      const result=render(asset,project,clip,pose,local,fxFrame,usageCounter(usage,asset,'特效'),solo);ctx.restore();
      totalSubmit+=now()-phaseStart;
      particles+=result.particlesDrawn;ribbons+=result.ribbonsDrawn;missing+=result.missingTextures.length;
    }
    ctx.restore();
    phaseStart=now();
    const positions=handles();
    if(!scenario){mark(positions.anchor,'挂点','#96cfcd');mark(positions.contact,'触点','#f7a67e');}
    else for(const cue of cues)if(time+epsilon>=cue.contact&&cue.contact<(cue.clear??Infinity))mark(cue.point,cue.label,'#f7a67e');
    totalSubmit+=now()-phaseStart;
    updateUsage(usage);
    if(measuring)recording.frames.push({
      time,sampleMs:totalSample,submitMs:totalSubmit,cpuFrameMs:now()-frameStart,
      rafIntervalMs:frameIntervalsAvailable?rafDelta:null,
      alive:{instances:alive.length,particles,ribbons}
    });
    fields.seek.max=String(duration);fields.seek.value=String(time);
    fields.time.value=`${time.toFixed(3)} s / ${duration.toFixed(3)} s · F${Math.round(time*60)}`;
    fields.play.textContent=playing?'暂停':'播放';
    const scheduled=scenario?cues.filter(cue=>cue.contact<(cue.clear??Infinity)):[];
    peak=scenario?Math.max(0,...scheduled.filter(cue=>cue.start<=time).map(cue=>activeFxStageCues(scheduled,cue.start).length)):
      Math.max(peak,alive.length);
    const occurrences=scenario?scheduled.filter(cue=>time+epsilon>=cue.contact).length:contacts;
    const status=missing?`缺少 ${missing} 张已用贴图`:`
      实例 ${alive.length} · 粒子 ${particles} · 拖尾 ${ribbons} · 接触 ${occurrences}${scenario?` / ${scheduled.length} · 峰值 ${peak} · 回收 ${scheduled.filter(cue=>time>=cue.start+cue.duration-epsilon).length}`:` · 起播 ${start.toFixed(3)} s`}`.trim();
    if(!comparisonPending&&status!==lastStatus){fields.status.textContent=status;lastStatus=status;}
  }
  function stop(){
    playing=false;cancelAnimationFrame(frame);finishRecord(false);
    fields.play.textContent='播放';
  }
  function seek(to){
    stop();time=clamp(to,0,duration);draw();
  }
  function tick(now){
    if(!panel.isConnected||!playing)return stop();
    const speed=Number(fields.speed?.value??1);
    const delta=Math.max(0,now-last);
    time=Math.min(duration,time+delta*.001*speed);last=now;
    if(time>=duration)playing=false;
    draw(delta);
    if(playing)frame=requestAnimationFrame(tick);else finishRecord(true);
  }
  function play(){
    if(!role)return;
    if(playing){stop();draw();return;}
    if(time>=duration){time=0;peak=0;usagePeaks.clear();}
    playing=true;last=performance.now();draw();frame=requestAnimationFrame(tick);
  }
  function record(command){
    if(!role)return;
    if(scenario)restart();
    manual=true;
    const base=selectedOptions();
    if(command==='start'){
      const fixed=base.mode==='fixed'?positionContact(time):base.point;
      cues.push({...base,start:time,contact:base.mode==='locked'||base.mode==='detach'?null:time,point:fixed});
      start=time;duration=Math.max(duration,time+base.duration);
    }else if(command==='contact'){
      contacts++;
      const waiting=cues.findLast(cue=>cue.contact===null&&cue.clear===undefined);
      if(waiting){
        waiting.contact=time;
        waiting.frozen=fxStageMatrix(waiting,time,anchorAt);
        if(waiting.mode==='locked'){
          waiting.start=time;duration=Math.max(duration,time+waiting.duration);
        }
      }else{
        cues.push({...base,start:time,contact:time,point:base.mode==='fixed'?positionContact(time):base.point});
        duration=Math.max(duration,time+base.duration);
      }
    }else for(const cue of cues){
      if(command==='stop'&&time>=cue.start&&cue.stop===undefined)cue.stop=time;
      if(command==='clear'&&cue.clear===undefined)cue.clear=time;
    }
    fitDuration();draw();
  }
  function simulate(autoplay=true){
    if(!role)return;
    stop();
    const kind=fields.scenario.value;
    const required=kind==='counter'?['block','sweep']:kind==='clash'?['clash']:[];
    const missing=required.filter(id=>!fx.scene.animations.some(clip=>clip.id===id));
    if(missing.length||(!required.length&&['heavy','block','clash'].includes(fx.clip.id))){
      lastStatus=missing.length?'样例缺少动作 '+missing.join('、')+'，请选用流光样例。':'连击请选普通横扫，独立动作可直接播放。';
      fields.status.textContent=lastStatus;
      return;
    }
    restart();scenario=kind;
    const base=selectedOptions(),p=positionContact(0);
    cues=fxStageScenario(scenario).filter(row=>row.time<(row.clear??Infinity)).map((entry,index)=>{
      const wanted={block:'block',clash:'clash',counter:'sweep'}[entry.kind]
        ??(base.clip.id==='sweep'?['sweep','diagonal','reverse'][index%3]:base.clip.id);
      const clip=fx.scene.animations.find(clip=>clip.id===wanted)??base.clip;
      const lead=clip.events?.find(isContact)?.time??0;
      return {...base,clip,mode:'fixed',contact:entry.time,start:entry.time-lead,duration:Math.min(clip.duration,entry.span+lead),
        point:{x:p.x+entry.x,y:p.y+entry.y},label:String(index+1),mirror:entry.mirror,
        stop:entry.kind==='block'?entry.time+.06:undefined,clear:entry.clear};
    });
    duration=Math.max(role.clip.duration,...cues.map(cue=>cue.start+cue.duration))+.18;
    fitDuration();if(autoplay)play();else draw();
    return true;
  }
  fields.character.onchange=fields.effect.onchange=()=>chooseScenes();
  fields.characterClip.onchange=()=>{
    if(!role)return;
    stop();scenario=null;
    const selected=role.scene.animations.find(a=>a.id===fields.characterClip.value);
    // Preserve an already registered lock/detach and its old animation lane.
    const preserve=level>=16&&cues.some(cue=>cue.contact!==null&&cue.contact<=time&&
      ['locked','detach'].includes(cue.mode)&&activeFxStageCues([cue],time).length);
    role.clip=selected;
    if(!preserve){restart();return;}
    cues=cues.map(cue=>cue.automatic&&cue.contact<=time?{...cue,automatic:false,
      frozen:fxStageMatrix(cue,cue.contact,anchorAt)}:cue);
    clips=clips.filter(lane=>lane.start<time);clips.push({clip:selected,start:time});
    manual=false;useEvents();buildAuto();draw();
  };
  fields.effectClip.onchange=()=>{
    if(!fx)return;
    fx.clip=fx.scene.animations.find(a=>a.id===fields.effectClip.value);
    if(!offsetEdited)resetStartOffset();
    restart();
  };
  for(const field of ['anchor','effectAnchor','material','mode','event','offset','seed']){
    if(fields[field])fields[field].onchange=()=>{
      if(!role)return;
      if(field==='offset')offsetEdited=true;
      if(scenario){restart();return;}
      if(field==='mode')manual=false;
      buildAuto();draw();
    };
  }
  fields.comparisonSample.onchange=chooseComparison;
  fields.comparison.onchange=fields.solo.onchange=draw;
  fields.usage.ontoggle=renderUsage;
  fields.background.onchange=fields.cameraX.oninput=fields.cameraY.oninput=draw;
  fields.backgroundFile.onchange=e=>{importBackground(e.target.files[0]);e.target.value='';};
  fields.saveConfig.onclick=saveConfig;
  fields.measure.onclick=measure;fields.report.onclick=downloadReport;
  fields.play.onclick=play;fields.reset.onclick=()=>restart();
  fields.seek.oninput=()=>seek(fields.seek.valueAsNumber);
  if(fields.frame)fields.frame.onclick=()=>seek(time+1/60);
  if(fields.back)fields.back.onclick=()=>seek(time-1/60);
  if(fields.simulate)fields.simulate.onclick=()=>simulate();
  for(const command of ['start','contact','stop','clear'])if(fields[command])fields[command].onclick=()=>record(command);

  function pointer(e){
    const box=canvas.getBoundingClientRect();
    return {x:(e.clientX-box.left)*canvas.width/box.width,y:(e.clientY-box.top)*canvas.height/box.height};
  }
  canvas.onpointerdown=e=>{
    if(!role||drag||e.button!==0||scenario&&fields.point.value!=='camera')return;
    stop();
    const p=pointer(e),{anchor,contact}=handles();
    const distance=target=>{const a=screen(target);return Math.hypot(a.x-p.x,a.y-p.y);};
    const type=fields.point.value==='auto'?(distance(anchor)<distance(contact)?'anchor':'contact'):fields.point.value;
    drag={id:e.pointerId,type,start:p,point,offset,frames:fields.offset.value,
      cameraX:finite(fields.cameraX.valueAsNumber),cameraY:finite(fields.cameraY.valueAsNumber)};
    canvas.focus({preventScroll:true});
    if(canvas.setPointerCapture)canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  canvas.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const p=pointer(e),world=transformPoint(inverseMatrix(view),p);
    if(drag.type==='anchor')offset=transformPoint(inverseMatrix(handles().matrix),world);
    else if(drag.type==='contact')point=world;
    else if(drag.type==='camera'){
      fields.cameraX.value=String(clamp(Math.round(drag.cameraX+p.x-drag.start.x),-32768,32768));
      fields.cameraY.value=String(clamp(Math.round(drag.cameraY+p.y-drag.start.y),-32768,32768));
    }else fields.offset.value=String(clamp(Number(drag.frames)+Math.round((p.x-drag.start.x)/4),-600,600));
    buildAuto();draw();
  };
  function endDrag(e,commit){
    if(!drag||e.pointerId!==drag.id)return;
    if(!commit){
      point=drag.point;offset=drag.offset;fields.offset.value=drag.frames;
      fields.cameraX.value=String(drag.cameraX);fields.cameraY.value=String(drag.cameraY);
      buildAuto();draw();
    }
    if(commit&&drag.type==='time'&&fields.offset.value!==drag.frames)offsetEdited=true;
    drag=null;
  }
  canvas.onpointerup=e=>endDrag(e,true);
  canvas.onpointercancel=canvas.onlostpointercapture=e=>endDrag(e,false);
  panel.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&drag){e.stopPropagation();endDrag({pointerId:drag.id},false);}
  });
  restoreConfig();
  return ()=>{disposed=true;revision++;stop();cues=[];clips=[];cache.clear();materials.clear();sampleAssets.clear();};
}

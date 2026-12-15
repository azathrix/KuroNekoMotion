import {bindLifeCurve} from './fx-life-curve.js';
import {icon} from './icons.js';
import {nodeOf,nodeCreationSupport,sceneOrigin} from './asset-model.js';
import {nodeClassName} from './scene-guards.js';
import {emitterDefaults,trailDefaults,fxImageRanges,trailImageRanges,particleLifeChannels,effectLimits} from './fx.js';
import {fxPresets,attachFx} from './fx-presets.js';
import {getPropertyDescriptor} from './property-registry.js';
import {getPropertyTrack,sampleProperty,upsertPropertyKey} from './property-animation.js';

const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>Number.isFinite(n)?String(+n.toFixed(4)):'';
const option=(id,label,current)=>`<option value="${esc(id)}" ${id===current?'selected':''}>${esc(label)}</option>`;
const isFx=b=>b?.kind==='emitter'||b?.kind==='trail';
const titleAttr=title=>title?` title="${esc(title)}"`:'';
const number=(id,label,value,min,max,step=.1,{title,aria=label}={})=>`<label class="field"${titleAttr(title)}><span>${label}</span><input id="${id}" aria-label="${aria}"${titleAttr(title)} class="input" type="number" value="${Number.isFinite(value)?value:''}" min="${min}" max="${max}" step="${step}"></label>`;
const choose=(id,label,items,value,title)=>`<label class="field"${titleAttr(title)}><span>${label}</span><select id="${id}" aria-label="${label}" class="input">${items.map(([k,v])=>option(k,v,value)).join('')}</select></label>`;
const ranges={seed:[0,2147483647,1],rate:[0,240,1],burst:[0,512,1],life:[.01,10,.05],speed:[0,5000,5],speedRandom:[0,1,.05],direction:[-360,360,5],spread:[0,360,5],gravityX:[-10000,10000,5],gravityY:[-10000,10000,5],radius:[0,2000,1],size:[0,2000,1],endSize:[0,2000,1],width:[0,2000,1],endWidth:[0,2000,1],samples:[2,64,1],opacity:[0,1,.05],offsetX:[-100000,100000,1],offsetY:[-100000,100000,1],z:[-100000,100000,1]};
const integerFields=new Set(['seed','burst','samples','columns','rows']);
const rangeFor=(kind,key)=>kind==='trail'&&key==='life'?[.01,5,.01]:ranges[key]||fxImageRanges[key]||trailImageRanges[key];
const defaultsFor=kind=>kind==='emitter'?{...emitterDefaults,columns:1,rows:1,fps:0,spin:0}:{...trailDefaults,tileLength:0,scroll:0};
const windowLabel={start:'开始',end:'停止',cutoff:'截断'};
// Match the timeline labels without quantizing stored frame times. Round
// the HTML bounds too, so a one-frame burst remains a valid input pair.
const shownTime=t=>+t.toFixed(5);
const windowRange=(w,key,duration)=>key==='start'?[0,w.end]:key==='end'?[w.start,w.cutoff??duration]:[w.end,duration];

export function createFxDesk(api){
  const {project,state,animation,commit,refresh,modal,closeDialog,toast,stop,focus,openLegacy,onAnimateProperty}=api;
  const sections=new Set(['basic','emission']);
  const locked=b=>{if(b.instanceOwner)throw Error('请打开源场景修改特效。');if(b.locked)throw Error('请先解锁这个特效节点。');};
  const recording=()=>state?.autoKey&&state.stage!=='rig';
  const previewClip=(clip,time)=>clip.loop&&time===clip.duration?{...clip,loop:false}:clip;
  const baseTitle='修改节点基础值，所有动作共用。';
  function edit(label,fn,hostEl){
    const panel=hostEl||$('rightContent'),scroll=panel?.scrollTop||0;
    const ok=commit(label,fn);if(!ok)refresh();
    if(panel)panel.scrollTop=scroll;return ok;
  }
  function panelHTML(b,a,hidden=false){
    if(!isFx(b))return '';
    const kind=b.kind,c={...defaultsFor(kind),...b[kind]},windows=a.effects?.[b.id]||[];
    const textures=[['','无 · 程序形状'],...Object.entries(project?.()?.textures||{}).filter(([id,t])=>id===c.texture||!t.placeholder&&!t.instanceOwner).map(([id,t])=>[id,t.name||id])];
    const curve=(id,label)=>`<label class="field" title="用空格分隔 2–32 个等时采样值，范围 0–1。留空恢复默认。"><span>${label}</span><input class="input" type="text" data-life="${id}" value="${esc(c[id]?.join(' ')||'')}" placeholder="0 0.5 1"></label>`;
    const particleLife=Object.entries(particleLifeChannels).map(([key,[label,min,max]])=>{
      const binding=c.particleLife?.[key],limits=binding?.random??[1,1];
      return `<label class="field" title="用空格分隔 2–32 个等时采样值。留空解除绑定。"><span>${label} ${min}–${max}</span><input class="input" type="text" data-particle-life="${key}" value="${esc(binding?.curve.join(' ')||'')}"></label>
        <label class="field" title="出生时在两个 0–1 值之间随机采样，乘到整条曲线上。"><span>${label}随机倍率</span><input class="input" type="text" data-particle-random="${key}" value="${esc(limits.join(' '))}" ${binding?'':'disabled'}></label>`;
    }).join('');
    const meshes=(project?.()?.layers||[]).filter(layer=>layer.fxMesh&&!layer.instanceOwner);
    const particleMesh=choose('fx-particle-mesh','网格来源',[
      [c.mesh?'':'none',c.mesh?'已复制的网格':'无 · 程序形状或贴图'],
      ...(c.mesh?[['none','移除网格']]:[]),...meshes.map(layer=>['layer:'+layer.id,layer.name||layer.id])
    ],c.mesh?'':'none','复制自由网格的形状、两套 UV 和贴图。粒子以速度方向为正 X 轴。');
    const children=(project?.()?.bones||[]).filter(node=>node.kind==='emitter'&&node.id!==b.id&&(node.instanceOwner??null)===(b.instanceOwner??null));
    const subEmitter=choose('fx-sub-emitter','消亡时触发',[['','无'],...children.map(node=>[node.id,node.name||node.id])],
      c.subEmitter?.target??'','从父粒子的消亡位置发射，使用所选发射器的基础运动和外观。')
      +number('fx-sub-count','每次产生数量',c.subEmitter?.count??3,1,effectLimits.childBurst,1);
    const trail=c.particleTrail;
    const particleTrail=choose('fx-particle-trail','每颗粒子保留轨迹',[['off','关闭'],['on','开启']],trail?'on':'off',
      '每颗粒子记录自己的路径，停止发射后沿原轨迹逐渐消散。')
      +(trail?number('fx-particle-trail-life','保留 s',trail.life,.01,2)
        +number('fx-particle-trail-width','头部宽度 px',trail.width,.01,2000)
        +number('fx-particle-trail-samples','采样点数',trail.samples,2,16,1):'');
    const editable=!b.instanceOwner&&!b.locked;
    const param=(key,label,help='')=>{
      const id=kind+'.'+key,property=getPropertyDescriptor(id,b),recorded=editable&&recording()&&property;
      const [min,max]=rangeFor(kind,key);
      const title=(recorded?(hidden?'显示节点后可在当前帧录制。':'写入当前帧的关键帧。'):baseTitle)+help;
      const value=recorded&&!hidden?+fmt(sampleProperty(project(),previewClip(a,state.time),b,id,state.time)):c[key];
      let field=number('fx-param-'+key,label,value,min,max,integerFields.has(key)?1:'any',{title});
      if(recorded)field=field.replace('<input ',hidden?'<input disabled ':`<input data-fx-record="${id}" `);
      else if(!hidden&&['animate','preview','states'].includes(state?.stage)&&property&&(b.instanceOwner||getPropertyTrack(a,b.id,id).length)){
        field=field.replace('</label>',`<output class="fx-preview-value" data-fx-preview="${id}"></output></label>`);
      }
      if(!editable||!onAnimateProperty||!property)return field;
      const keys=getPropertyTrack(a,b.id,id);
      return '<div class="fx-property-with-key">'+field+'<button type="button" class="fx-property-key'+(keys.length?' has-track':'')+'" data-fx-animate="'+id+'" aria-label="编辑'+label+'属性动画" title="'+(keys.length?'已有 '+keys.length+' 个关键帧':'为'+label+'制作关键帧')+'">'+(keys.length?'◆':'◇')+'</button></div>';
    };
    const color=(key,label)=>`<label class="field fx-color" title="${baseTitle}"><span>${label}</span><input id="fx-param-${key}" class="input" aria-label="${label}" type="color" value="${esc(c[key])}"></label>`;
    const select=(key,label,items,help='')=>choose('fx-param-'+key,label,items,c[key],baseTitle+help);
    const details=(key,title,body)=>`<details class="fx-details" data-fx-section="${key}" ${sections.has(key)?'open':''}><summary>${title}${icon('chevron-down',14)}</summary><div class="property-grid">${body}</div></details>`;
    const windowInput=(w,key,i,help)=>number('fx-'+key+'-'+i,windowLabel[key],shownTime(w[key]),...windowRange(w,key,a.duration).map(shownTime),'any',
      {title:help,aria:windowLabel[key]+'时段 '+(i+1)+'（秒）'});
    const emitter=kind==='emitter',schedule=emitter?'发射时段':'拖尾采样时段';
    const scheduleHelp=emitter?'启动发射的区间。停止后粒子按寿命消散。':'记录挂点路径的区间。停止后光带按保留时间消散。';
    const windowBody=`<div class="fx-schedule"><div class="fx-schedule-heading"><span title="${esc(a.name)} · ${scheduleHelp}">${schedule} <small>(s)</small></span>
      ${windows.length?'':'<small class="fx-empty">暂无</small>'}<button type="button" class="icon-btn" id="fxAddWindow" aria-label="添加${schedule}" title="从播放头添加${schedule}">${icon('plus',14)}</button></div>
      ${windows.map((w,i)=>`<div class="fx-window">${windowInput(w,'start',i,emitter?'开始发射。':'开始采样挂点轨迹。')}${windowInput(w,'end',i,scheduleHelp)}
      <button type="button" class="icon-btn" data-fx-remove="${i}" aria-label="删除时段 ${i+1}" title="删除时段">${icon('x',14)}</button>
      ${w.cutoff!==undefined?windowInput(w,'cutoff',i,'强制清除仍在消散的特效。'):''}</div>`).join('')}</div>`;
    const render=select('blend','混合方式',[['normal','普通透明'],['add','发光叠加']])+param('z','绘制层级 Z');
    return `<section class="panel-section fx-panel" data-fx-owner="${esc(b.id)}" aria-label="特效参数"><h3 class="section-title">${nodeClassName(b)}<span class="fx-live badge" ${hidden?'':'id="fxLive"'}>${hidden?'已隐藏':''}</span></h3><fieldset ${editable?'':'disabled'}>
      ${b.instanceOwner?'':windowBody}
      ${emitter?details('basic','模拟',param('life','粒子寿命 s')+param('seed','随机种子','相同种子在同一时刻得到相同结果。')+select('space','模拟空间',[['asset','预设空间 · 跟随预设'],['local','节点空间 · 跟随发射器'],['world','世界空间 · 锁定出生变换']],'世界空间会保留粒子出生时的预设变换。'))+
        details('emission','发射',param('rate','每秒发射数')+param('burst','瞬时发射数','开始与停止时间相同可制作一次爆发。速率设为 0 可只保留瞬时发射。')+param('radius','发射半径 px'))+details('sub-emitter','子发射器',subEmitter)+
        details('motion','运动',param('speed','初速度 px/s')+param('speedRandom','速度随机 0–1')+param('direction','方向 °')+param('spread','散射角 °')+param('gravityX','水平加速度 px/s²')+param('gravityY','竖直加速度 px/s²'))+
        details('appearance','外观',param('size','出生尺寸 px')+param('endSize','结束尺寸 px')+color('color','出生颜色')+color('endColor','结束颜色')+param('opacity','不透明度 0–1')+select('shape','粒子形状',[['circle','圆点'],['glow','柔光'],['spark','菱形']])+render)+
        details('atlas','贴图与曲线',select('texture','粒子贴图',textures)+param('columns','图集列数')+param('rows','图集行数')+param('fps','帧率','设为 0 时在粒子寿命内播放一遍。')+param('spin','旋转 °/s')+curve('sizeCurve','尺寸进度')+curve('alphaCurve','透明度倍率')+particleMesh)+details('particle-life','逐粒子生命周期',particleLife)+details('particle-trail','逐粒子拖尾',particleTrail):
        details('basic','轨迹',param('life','保留时间 s','光带停止采样后可按此时长逐渐消散。')+param('samples','采样点数','采样点影响轨迹的细节和密度。')+select('point','挂点位置',[['pivot','当前节点轴心'],['tip','当前节点末端']],'拖尾采样预设内部的挂点运动。')+param('offsetX','偏移 X px')+param('offsetY','偏移 Y px'))+
        details('appearance','外观',param('width','头部宽度 px')+param('endWidth','尾部宽度 px')+color('color','头部颜色')+color('endColor','尾部颜色')+param('opacity','不透明度 0–1')+render)+
        details('atlas','贴图',select('texture','拖尾纹理',textures)+param('tileLength','平铺长度 px','设为 0 时铺满整条轨迹。')+param('scroll','滚动 周/s','正负速度改变纹理流动方向。'))}
      </fieldset></section>`;
  }
  function bindPanel(host,b,a){
    if(!isFx(b))return;
    for(const el of host.querySelectorAll('[data-fx-section]')){
      // A fast edit can rebuild the panel before the queued toggle event.
      const remember=()=>{
        if(el.isConnected===false)return;
        if(el.open)sections.add(el.dataset.fxSection);else sections.delete(el.dataset.fxSection);
      };
      el.ontoggle=remember;
      el.addEventListener?.('change',remember,true);
    }
    if(b.instanceOwner||b.locked)return;
    const editableNode=doc=>{
      const n=nodeOf(doc,b.id);
      if(!n||n.kind!==b.kind)throw Error('特效节点已改变，请重新选择。');
      locked(n);
      return n;
    };
    const findClip=doc=>{
      const clip=doc.animations.find(item=>item.id===a.id);
      if(!clip)throw Error('当前动作已改变，请重新选择。');
      return clip;
    };
    const bindNumber=(input,spec,integer=false)=>{
      if(api.bindNumeric)api.bindNumeric(input,{pixelsPerStep:4,...spec});
      else input.onchange=()=>edit(spec.label,doc=>spec.apply(doc,input.valueAsNumber),host);
      // Continuous values may sit between two drag increments. Browser form
      // validation must accept those values when the preset is saved.
      if(!integer)input.step='any';
      const label=input.closest?.('label.field')?.querySelector?.(':scope > span');
      if(label&&input.title)label.title=input.title+' 拖动调整 · Shift 精调 · Esc 取消 · 单击输入';
    };
    for(const input of host.querySelectorAll('[data-particle-life], [data-particle-random]'))input.onchange=()=>edit('调整逐粒子生命周期',doc=>{
      const config=editableNode(doc).emitter,bindings=config.particleLife??={};
      const {particleLife,particleRandom}=input.dataset,text=input.value.trim(),values=text?text.split(/[\s,，]+/).map(Number):[];
      if(particleLife){
        if(values.length)bindings[particleLife]={...bindings[particleLife],curve:values};
        else delete bindings[particleLife];
      }else bindings[particleRandom].random=values;
      if(!Object.keys(bindings).length)delete config.particleLife;
    },host);
    for(const input of host.querySelectorAll('[data-life]'))input.onchange=()=>edit('调整生命周期曲线',doc=>{
      const n=editableNode(doc),text=input.value.trim();
      if(text)n.emitter[input.dataset.life]=text.split(/[\s,，]+/).map(Number);else delete n.emitter[input.dataset.life];
    },host);
    for(const input of host.querySelectorAll('[data-life]'))bindLifeCurve(input);
    for(const input of host.querySelectorAll('[data-particle-life]')){
      const [,min,max]=particleLifeChannels[input.dataset.particleLife];
      bindLifeCurve(input,min,max);
    }
    for(const input of host.querySelectorAll('[id^="fx-param-"]')){
      if(input.disabled)continue;
      const key=input.id.slice(9),kind=b.kind,id=b.id,propertyId=kind+'.'+key;
      const property=getPropertyDescriptor(propertyId,b),recorded=recording()&&!!property;
      const label=recorded?'记录'+property.label:'调整'+(kind==='emitter'?'粒子':'拖尾')+'参数';
      const integer=integerFields.has(key);
      const apply=(doc,value)=>{
        const n=editableNode(doc);
        if(integer&&!Number.isInteger(value))throw Error('请输入整数。');
        if(recorded){
          upsertPropertyKey(findClip(doc),id,propertyId,{time:state.time,value});
        }else{
          if(kind==='emitter'&&key==='texture'&&value!==n.emitter.texture&&n.emitter.mesh)delete n.emitter.mesh.rect;
          n[kind]={...n[kind],[key]:value};
        }
      };
      if(input.type==='number'){
        const [min,max,increment]=rangeFor(kind,key),defaults=defaultsFor(kind),step=property?.step??increment;
        bindNumber(input,{label,min,max,step,dragStep:step,apply,
          defaultValue:()=>recorded?(nodeOf(project(),id)?.[kind]?.[key]??defaults[key]):defaults[key]},integer);
      }else input.onchange=()=>edit(label,doc=>apply(doc,input.value),host);
    }
    const find=id=>host?.querySelector?.('#'+id)||$(id);
    const trailSwitch=host?.querySelector?.('#fx-particle-trail');
    if(trailSwitch)trailSwitch.onchange=()=>edit('设置逐粒子拖尾',doc=>{
      const config=editableNode(doc).emitter;
      if(trailSwitch.value==='on')config.particleTrail??={life:.2,width:4,samples:8};
      else delete config.particleTrail;
    },host);
    for(const [key,min,max,step] of [['life',.01,2,.01],['width',.01,2000,.1],['samples',2,16,1]]){
      const input=host?.querySelector?.('#fx-particle-trail-'+key);
      if(input)bindNumber(input,{label:'调整逐粒子拖尾',min,max,step,apply(doc,value){
        editableNode(doc).emitter.particleTrail[key]=value;
      }},key==='samples');
    }
    const targetPicker=host?.querySelector?.('#fx-sub-emitter'),childCount=host?.querySelector?.('#fx-sub-count');
    if(targetPicker)targetPicker.onchange=()=>edit('设置子发射器',doc=>{
      const config=editableNode(doc).emitter;
      if(targetPicker.value)config.subEmitter={target:targetPicker.value,count:config.subEmitter?.count??3};
      else delete config.subEmitter;
    },host);
    if(childCount&&b.emitter?.subEmitter)bindNumber(childCount,{label:'调整子粒子数量',min:1,max:effectLimits.childBurst,step:1,apply(doc,value){
      editableNode(doc).emitter.subEmitter.count=value;
    }},true);
    else if(childCount)childCount.disabled=true;
    const meshPicker=host?.querySelector?.('#fx-particle-mesh');
    if(meshPicker)meshPicker.onchange=()=>edit('调整粒子网格',doc=>{
      const config=editableNode(doc).emitter;
      if(meshPicker.value==='none'){delete config.mesh;return;}
      const layer=doc.layers.find(item=>'layer:'+item.id===meshPicker.value&&item.fxMesh&&!item.instanceOwner);
      if(!layer)throw Error('请选择自由网格图层。');
      config.mesh=structuredClone(layer.fxMesh);
      if(layer.rect)config.mesh.rect={...layer.rect};
      Object.assign(config,{texture:layer.texture||'',columns:1,rows:1,fps:0});
    },host);
    (a.effects?.[b.id]||[]).forEach((w,i)=>{
      for(const key of Object.keys(windowLabel)){
        if(w[key]===undefined)continue;
        const input=find('fx-'+key+'-'+i);
        if(!input)continue;
        const [min,max]=windowRange(w,key,a.duration).map(shownTime);
        let liveList,liveWindow;
        bindNumber(input,{label:'调整特效时段',min,max,step:.01,dragStep:.01,apply:(doc,value)=>{
          editableNode(doc);
          const clip=findClip(doc),windows=clip.effects?.[b.id];
          // When a scrub crosses another interval, follow the edited window
          // across the sort. A keyboard commit receives its own cloned list.
          if(windows!==liveList){liveList=windows;liveWindow=windows?.[i];}
          if(!liveWindow)throw Error('特效时段已改变，请重新选择。');
          const [low,high]=windowRange(liveWindow,key,clip.duration);
          if(value===shownTime(low))value=low;
          else if(value===shownTime(high))value=high;
          if(!Number.isFinite(value)||value<low||value>high)throw Error('时段须满足开始 ≤ 停止 ≤ 截断。');
          liveWindow[key]=value;
          windows.sort((l,r)=>l.start-r.start);
        }});
      }
    });
    host.querySelectorAll('[data-fx-remove]').forEach(el=>el.onclick=()=>edit('删除特效时段',doc=>{
      editableNode(doc);
      findClip(doc).effects[b.id].splice(Number(el.dataset.fxRemove),1);
    },host));
    const addWinBtn=find('fxAddWindow');
    if(addWinBtn)addWinBtn.onclick=()=>edit('添加特效时段',doc=>{
      editableNode(doc);
      const clip=findClip(doc),start=Math.min(state.time,clip.duration);
      const windows=((clip.effects??={})[b.id]??=[]);
      windows.push({start,end:Math.min(clip.duration,start+(b.kind==='trail'?.3:Math.max(.3,clip.duration*.5)))});
      windows.sort((l,r)=>l.start-r.start);
    },host);
    if(onAnimateProperty){
      host.querySelectorAll('[data-fx-animate]').forEach(button=>button.onclick=()=>onAnimateProperty(button.dataset.fxAnimate));
    }
  }
  function updateStats(frame){
    const el=$('fxLive');if(!el)return;
    // Scrubbing another row changes selection before the Inspector remounts.
    // Never sample a trail using the previous emitter's controls (or vice versa).
    const panel=el.closest('.fx-panel');
    if(panel.dataset.fxOwner!==state.selected)return;
    const b=nodeOf(project(),state.selected);if(!isFx(b))return;
    const sample=previewClip(animation(),state.time);
    for(const input of panel.querySelectorAll('[data-fx-record]')){
      if(input===document.activeElement||input.classList.contains('numeric-scrubbing'))continue;
      const value=fmt(sampleProperty(project(),sample,b,input.dataset.fxRecord,state.time));
      if(input.value!==value)input.value=value;
    }
    for(const output of panel.querySelectorAll('[data-fx-preview]')){
      const value='预览 '+fmt(sampleProperty(project(),sample,b,output.dataset.fxPreview,state.time));
      if(output.textContent!==value)output.textContent=value;
    }
    const particles=(frame?.particles||[]).filter(v=>(v.nodeId??v.node)===b.id).length;
    const ribbons=(frame?.ribbons||[]).filter(v=>(v.nodeId??v.node)===b.id);
    const status=(b.kind==='emitter'?particles+' 个粒子':ribbons.length?'轨迹已生成':'无轨迹')+(frame?.truncated?' · 已限量':'');
    if(el.textContent!==status)el.textContent=status;
  }
  function addDialog(initial='emitter'){
    if(project().version!==2){toast('请先打开分层资产或新建画布。');return;}
    stop();
    const p=project(),a=animation(),revision=state.revision,origin=sceneOrigin(p);
    let chosen=fxPresets[initial]?initial:'emitter',kind=fxPresets[chosen].kind,endTouched=false,positionTouched=false;
    const chosenNode=nodeOf(p,state.selected)||p.bones[0],selected=chosenNode.instanceOwner?nodeOf(p,chosenNode.instanceOwner):chosenNode,base=isFx(selected)?nodeOf(p,selected.parent)||p.bones[0]:selected;
    const types=[['emitter','粒子发射器','发射、运动、寿命与外观'],['trail','拖尾','沿挂点轨迹生成光带']];
    modal('添加特效',`<div class="fx-create"><p class="fx-intro">先选择通用节点，再按需要选用参数模板。创建后可在检查器逐项调整。</p>
      <div class="fx-types" role="group" aria-label="特效节点类型">${types.map(([id,name,note])=>`<button type="button" class="fx-type ${id===kind?'selected':''}" data-fx-kind="${id}" aria-pressed="${id===kind}">${icon(id==='emitter'?'sparkles':'curve',22)}<span><strong>${name}</strong><small>${note}</small></span></button>`).join('')}</div>
      <div class="fx-template-field"><label class="field"><span>参数模板 · 可选</span><select id="fxTemplate" class="input" aria-label="参数模板"></select></label><p class="help-text" id="fxTemplateNote"></p></div>
      <div class="fx-create-fields">${choose('fxParent','附着节点',p.bones.filter(b=>!b.instanceOwner).map(b=>[b.id,b.name]),base.id)}<div class="property-grid">${number('fxX','绑定位置 X',base.x??origin.x,-10000,10000,1)+number('fxY','绑定位置 Y',base.y??origin.y,-10000,10000,1)+number('fxStart','开始时间 s',state.time>=a.duration?0:state.time,0,a.duration,.01)+number('fxEnd','停止时间 s',a.duration,0,a.duration,.01)}</div><p class="help-text" id="fxCreateNote"></p><p class="fx-create-error" id="fxCreateError" role="alert" hidden></p></div>
      <div class="fx-create-links"><button class="btn ghost small" id="fxLegacy">${icon('scene',14)}插入特效工程…</button></div></div>`,
      '<button class="btn ghost" id="fxCancel">取消</button><button class="btn primary" id="fxCreate">添加到当前动作</button>');
    const host=$('fxCreate').closest('.modal');host.classList.add('fx-create-modal');
    function parentState(){
      const support=nodeCreationSupport(p,kind,$('fxParent').value);
      $('fxCreateError').hidden=support.allowed;$('fxCreateError').textContent=support.reason;$('fxCreate').disabled=!support.allowed;
      return support.allowed;
    }
    function templates(){
      $('fxTemplate').innerHTML=Object.entries(fxPresets).filter(([,v])=>v.kind===kind).map(([id,v])=>option(id,v.generic?'通用参数':v.name,chosen)).join('');
      $('fxTemplate').value=chosen;
      host.querySelectorAll('[data-fx-kind]').forEach(el=>{const yes=el.dataset.fxKind===kind;el.classList.toggle('selected',yes);el.setAttribute('aria-pressed',String(yes));});
    }
    function defaults(resetPosition=false){
      const preset=fxPresets[chosen],parent=nodeOf(p,$('fxParent').value),trail=kind==='trail';
      if(resetPosition||!positionTouched){$('fxX').value=fmt((trail?parent.tipX:parent.x)??origin.x);$('fxY').value=fmt((trail?parent.tipY:parent.y)??origin.y);}
      if(!endTouched)$('fxEnd').value=fmt(chosen==='spark'?$('fxStart').valueAsNumber:a.duration);
      $('fxTemplateNote').textContent=preset.note+'。模板只初始化数值，不限制后续编辑。';
      $('fxCreateNote').textContent=trail?'拖尾跟随预设内部的挂点动画。创建后给它或父节点制作位移、旋转关键帧，即可查看轨迹。':'默认使用预设空间：粒子出生后脱离发射点，仍随整个预设移动。可在检查器改为跟随挂点的节点空间。';
      parentState();
    }
    host.querySelectorAll('[data-fx-kind]').forEach(el=>el.onclick=()=>{kind=el.dataset.fxKind;chosen=kind;templates();defaults();});
    $('fxTemplate').onchange=()=>{chosen=$('fxTemplate').value;defaults();};
    $('fxParent').onchange=()=>{positionTouched=false;defaults(true);};
    for(const id of ['fxX','fxY'])$(id).onchange=()=>{positionTouched=true;};
    $('fxEnd').onchange=()=>{endTouched=true;};
    $('fxStart').onchange=()=>{if(chosen==='spark'&&!endTouched)$('fxEnd').value=$('fxStart').value;};
    $('fxCancel').onclick=closeDialog;$('fxLegacy').onclick=openLegacy;
    $('fxCreate').onclick=()=>{
      if(!host.isConnected||project()!==p||animation().id!==a.id||state.revision!==revision){toast('当前工程或动作已改变，请重新打开添加特效。',true);return;}
      if(!parentState())return;
      const parent=$('fxParent').value,x=$('fxX').valueAsNumber,y=$('fxY').valueAsNumber,start=$('fxStart').valueAsNumber,end=$('fxEnd').valueAsNumber;
      let id;
      if(commit('添加'+fxPresets[chosen].name,doc=>{
        const support=nodeCreationSupport(doc,kind,parent);if(!support.allowed)throw Error(support.reason);
        const b=attachFx(doc,a.id,chosen,parent,x,y);id=b.id;
        const clip=doc.animations.find(v=>v.id===a.id);(clip.effects??={})[id]=[{start,end}];
      })){closeDialog();state.time=Math.min(a.duration,start+(chosen==='spark'?.15:.2));focus(id);toast('特效已添加，可在右侧细调参数和时段');}
    };
    templates();defaults();
  }
  return {panelHTML,bindPanel,updateStats,addDialog,isFx};
}

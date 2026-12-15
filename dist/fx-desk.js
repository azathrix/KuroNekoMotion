import {icon} from './icons.js';
import {nodeOf,nodeCreationSupport,sceneOrigin} from './asset-model.js';
import {nodeClassName} from './scene-guards.js';
import {emitterDefaults,trailDefaults,fxImageRanges,trailImageRanges} from './fx.js';
import {fxPresets,attachFx} from './fx-presets.js';
import {getPropertyDescriptor} from './property-registry.js';
import {getPropertyTrack,sampleProperty,upsertPropertyKey} from './property-animation.js';

const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>Number.isFinite(n)?String(+n.toFixed(4)):'';
const option=(id,label,current)=>`<option value="${esc(id)}" ${id===current?'selected':''}>${esc(label)}</option>`;
const isFx=b=>b?.kind==='emitter'||b?.kind==='trail';
const number=(id,label,value,min,max,step=.1)=>`<label class="field"><span>${label}</span><input id="${id}" aria-label="${label}" class="input" type="number" value="${fmt(value)}" min="${min}" max="${max}" step="${step}"></label>`;
const choose=(id,label,items,value)=>`<label class="field"><span>${label}</span><select id="${id}" aria-label="${label}" class="input">${items.map(([k,v])=>option(k,v,value)).join('')}</select></label>`;
const ranges={seed:[0,2147483647,1],rate:[0,240,1],burst:[0,512,1],life:[.01,10,.05],speed:[0,5000,5],speedRandom:[0,1,.05],direction:[-360,360,5],spread:[0,360,5],gravityX:[-10000,10000,5],gravityY:[-10000,10000,5],radius:[0,2000,1],size:[0,2000,1],endSize:[0,2000,1],width:[0,2000,1],endWidth:[0,2000,1],samples:[2,64,1],opacity:[0,1,.05],offsetX:[-100000,100000,1],offsetY:[-100000,100000,1],z:[-100000,100000,1]};

export function createFxDesk(api){
  const {project,state,animation,commit,refresh,modal,closeDialog,toast,stop,focus,openLegacy,onAnimateProperty}=api;
  const sections=new Set(['basic','emission','schedule']);
  const locked=b=>{if(b.instanceOwner)throw Error('请打开源场景修改特效。');if(b.locked)throw Error('请先解锁这个特效节点。');};
  function edit(label,fn,hostEl){
    const panel=hostEl||$('rightContent'),scroll=panel?.scrollTop||0;
    const ok=commit(label,fn);if(!ok)refresh();
    if(panel)panel.scrollTop=scroll;return ok;
  }
  function panelHTML(b,a,hidden=false){
    if(!isFx(b))return '';
    const kind=b.kind,c={columns:1,rows:1,fps:0,spin:0,tileLength:0,scroll:0,...(kind==='emitter'?emitterDefaults:trailDefaults),...b[kind]},windows=a.effects?.[b.id]||[];
    const textures=[['','无 · 程序形状'],...Object.entries(project?.()?.textures||{}).filter(([id,t])=>id===c.texture||!t.placeholder&&!t.instanceOwner).map(([id,t])=>[id,t.name||id])];
    const curve=(id,label)=>`<label class="field"><span>${label}</span><input class="input" type="text" data-life="${id}" value="${esc(c[id]?.join(' ')||'')}" placeholder="0 0.5 1"></label>`;
    const editable=!b.instanceOwner&&!b.locked;
    const param=(key,label)=>{
      let field=number('fx-param-'+key,label,c[key],...(kind==='trail'&&key==='life'?[.01,5,.01]:ranges[key]||fxImageRanges[key]||trailImageRanges[key]));
      const id=kind+'.'+key;
      if(state?.autoKey&&getPropertyDescriptor(id,b))field=field.replace('<input ',hidden?'<input disabled ':`<input data-fx-record="${id}" `);
      else if(!hidden&&['animate','preview','states'].includes(state?.stage)&&getPropertyDescriptor(id,b)&&(b.instanceOwner||getPropertyTrack(a,b.id,id).length)){
        field=field.replace('</label>',`<output class="fx-preview-value" data-fx-preview="${id}"></output></label>`);
      }
      if(!editable||!onAnimateProperty||!getPropertyDescriptor(id,b))return field;
      const keys=getPropertyTrack(a,b.id,id);
      return '<div class="fx-property-with-key">'+field+'<button type="button" class="fx-property-key'+(keys.length?' has-track':'')+'" data-fx-animate="'+id+'" aria-label="编辑'+label+'属性动画" title="'+(keys.length?'已有 '+keys.length+' 个关键帧':'为'+label+'制作关键帧')+'">'+(keys.length?'◆':'◇')+'</button></div>';
    };
    const color=(key,label)=>`<label class="field fx-color"><span>${label}</span><input id="fx-param-${key}" class="input" aria-label="${label}" type="color" value="${esc(c[key])}"></label>`;
    const select=(key,label,items)=>choose('fx-param-'+key,label,items,c[key]);
    const details=(key,title,body,note='')=>`<details class="fx-details" data-fx-section="${key}" ${sections.has(key)?'open':''}><summary>${title}${icon('chevron-down',14)}</summary><div class="property-grid">${body}</div>${note?`<p class="fx-module-note">${note}</p>`:''}</details>`;
    const windowBody=`<div class="fx-window-heading"><span>当前动作</span><strong>${esc(a.name)}</strong></div><div class="fx-windows">${windows.map((w,i)=>`<div class="fx-window"><span class="fx-window-index">${String(i+1).padStart(2,'0')}</span><div>${number('fx-start-'+i,'开始 '+(i+1)+' s',w.start,0,a.duration,.01)+number('fx-end-'+i,'停止 '+(i+1)+' s',w.end,0,a.duration,.01)+(w.cutoff!==undefined?number('fx-cutoff-'+i,'截断 '+(i+1)+' s',w.cutoff,w.end,a.duration,.01):'')}</div><button class="icon-btn" data-fx-remove="${i}" aria-label="删除时段 ${i+1}" title="删除这个时段">${icon('x',14)}</button></div>`).join('')||'<p class="fx-empty">当前动作尚未启用这个特效。</p>'}</div><button class="btn secondary small full" id="fxAddWindow">${icon('plus',14)}${windows.length?'从播放头添加时段':'在当前动作启用'}</button><p class="help-text">停止发射后，已有${kind==='emitter'?'粒子按寿命消散':'光带按保留时间消散'}。循环播放时从片段开头重新计算。</p>`;
    return `<section class="panel-section fx-panel" aria-label="特效参数"><h3 class="section-title">${nodeClassName(b)}<span class="fx-live badge" ${hidden?'':'id="fxLive"'}>${hidden?'已隐藏':'可随时回放'}</span></h3>
      ${editable&&state?.autoKey?'<p class="fx-note">带菱形的字段自动录制，其他字段修改基础值。</p>':''}<fieldset ${editable?'':'disabled'}>
      ${kind==='emitter'?details('basic','基础',param('life','粒子寿命 s')+param('seed','随机种子')+select('space','模拟空间',[['asset','预设空间 · 脱离发射点'],['local','节点空间 · 跟随挂点']]),'预设空间中的粒子脱离发射点，但仍随整个预设移动；当前不提供游戏世界空间模拟。随机种子固定时，同一时刻的结果一致。')+
        details('emission','发射',param('rate','每秒发射数')+param('burst','瞬时发射数')+param('radius','发射半径 px'),'开始与停止时间相同可制作一次爆发；将每秒发射数设为 0，只保留瞬时发射。')+
        details('motion','运动',param('speed','初速度 px/s')+param('speedRandom','速度随机 0–1')+param('direction','方向 °')+param('spread','散射角 °')+param('gravityX','水平加速度 px/s²')+param('gravityY','竖直加速度 px/s²'))+
        details('appearance','生命周期外观',param('size','出生尺寸 px')+param('endSize','结束尺寸 px')+color('color','出生颜色')+color('endColor','结束颜色')+param('opacity','不透明度 0–1'),'尺寸和颜色随粒子寿命从起始值变化到结束值。')+
        details('atlas','贴图与曲线',select('texture','粒子贴图',textures)+param('columns','图集列数')+param('rows','图集行数')+param('fps','帧率')+param('spin','旋转 °/s')+curve('sizeCurve','尺寸进度')+curve('alphaCurve','透明度倍率'),'帧率为 0 时在寿命内播放一遍。曲线用空格分隔 2–32 个等时采样值，范围 0–1，留空恢复默认。')+
        details('render','渲染',select('shape','粒子形状',[['circle','圆点'],['glow','柔光'],['spark','菱形']])+select('blend','混合方式',[['normal','普通透明'],['add','发光叠加']])+param('z','绘制层级 Z')):
        details('basic','基础',param('life','保留时间 s')+param('samples','采样点数'), '拖尾记录预设内部已编排的挂点运动。游戏移动整个预设时，尚不会自动留下世界空间轨迹。')+
        details('motion','跟随位置',select('point','挂点位置',[['pivot','当前节点轴心'],['tip','当前节点末端']])+param('offsetX','偏移 X px')+param('offsetY','偏移 Y px'))+
        details('appearance','生命周期外观',param('width','头部宽度 px')+param('endWidth','尾部宽度 px')+color('color','头部颜色')+color('endColor','尾部颜色')+param('opacity','不透明度 0–1'))+
        details('atlas','拖尾贴图',select('texture','拖尾纹理',textures)+param('tileLength','平铺长度 px')+param('scroll','滚动 周/s'),'长度为 0 时铺满整条轨迹。正负速度改变 UV 流动方向。')+
        details('render','渲染',select('blend','混合方式',[['normal','普通透明'],['add','发光叠加']])+param('z','绘制层级 Z'))}
      ${b.instanceOwner?'':`<details class="fx-details fx-schedule" data-fx-section="schedule" ${sections.has('schedule')?'open':''}><summary>动作时段${icon('chevron-down',14)}</summary>${windowBody}</details>`}
      </fieldset>${editable&&onAnimateProperty?'<button class="btn secondary small full fx-animation-open" id="fxOpenProperties">'+icon('key',14)+'打开属性动画</button>':''}</section>`;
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
    for(const input of host.querySelectorAll('[data-life]'))input.onchange=()=>edit('调整生命周期曲线',doc=>{
      const n=nodeOf(doc,b.id),text=input.value.trim();locked(n);
      if(text)n.emitter[input.dataset.life]=text.split(/[\s,，]+/).map(Number);else delete n.emitter[input.dataset.life];
    },host);
    for(const input of host.querySelectorAll('[id^="fx-param-"]')){
      const key=input.id.slice(9),kind=b.kind,id=b.id,label='调整'+(kind==='emitter'?'粒子':'拖尾')+'参数';
      const apply=(doc,value)=>{
        const n=nodeOf(doc,id);if(!n||n.kind!==kind)throw Error('特效节点已改变，请重新选择。');
        locked(n);
        const property=kind+'.'+key;
        if(state?.autoKey&&getPropertyDescriptor(property,n)){
          const clip=doc.animations.find(item=>item.id===a.id);
          upsertPropertyKey(clip,id,property,{time:state.time,value});
        }else n[kind]={...n[kind],[key]:value};
      };
      if(input.type==='number'&&api.bindNumeric){
        const [min,max,step]=kind==='trail'&&key==='life'?[.01,5,.01]:ranges[key]||fxImageRanges[key]||trailImageRanges[key];
        const property=getPropertyDescriptor(kind+'.'+key,b);
        const defaults={columns:1,rows:1,fps:0,spin:0,tileLength:0,scroll:0,...(kind==='emitter'?emitterDefaults:trailDefaults)};
        api.bindNumeric(input,{label:state?.autoKey&&property?'记录'+property.label:label,min,max,step:property?.step??step,apply,
          defaultValue:Number.isFinite(defaults[key])?()=>state?.autoKey&&property?(b[kind]?.[key]??defaults[key]):defaults[key]:null});
      }else input.onchange=()=>edit(label,doc=>apply(doc,input.type==='number'?input.valueAsNumber:input.value));
    }
    const find=id=>host?.querySelector?.('#'+id)||$(id);
    const changeWindow=(i,key,value)=>edit('调整特效时段',doc=>{
      locked(nodeOf(doc,b.id));const windows=doc.animations.find(v=>v.id===a.id).effects[b.id];
      windows[i][key]=value;windows.sort((l,r)=>l.start-r.start);
    },host);
    (a.effects?.[b.id]||[]).forEach((w,i)=>{for(const k of ['start','end','cutoff']){const input=find('fx-'+k+'-'+i);if(input)input.onchange=()=>changeWindow(i,k,input.valueAsNumber);}});
    host.querySelectorAll('[data-fx-remove]').forEach(el=>el.onclick=()=>edit('删除特效时段',doc=>{locked(nodeOf(doc,b.id));doc.animations.find(v=>v.id===a.id).effects[b.id].splice(Number(el.dataset.fxRemove),1);},host));
    const addWinBtn=find('fxAddWindow');
    if(addWinBtn)addWinBtn.onclick=()=>edit('添加特效时段',doc=>{
      locked(nodeOf(doc,b.id));const clip=doc.animations.find(v=>v.id===a.id),start=state.time>=clip.duration?0:state.time;
      const windows=((clip.effects??={})[b.id]??=[]);
      windows.push({start,end:Math.min(clip.duration,start+(b.kind==='trail'?.3:Math.max(.3,clip.duration*.5)))});
      windows.sort((l,r)=>l.start-r.start);
    },host);
    if(onAnimateProperty){
      host.querySelectorAll('[data-fx-animate]').forEach(button=>button.onclick=()=>onAnimateProperty(button.dataset.fxAnimate));
      host.querySelector('#fxOpenProperties')?.addEventListener('click',()=>onAnimateProperty(b.kind+'.'+(b.kind==='emitter'?'rate':'width')));
    }
  }
  function updateStats(frame){
    const el=$('fxLive');if(!el)return;
    const b=nodeOf(project(),state.selected);if(!isFx(b))return;
    const clip=animation(),sample=clip.loop&&state.time===clip.duration?{...clip,loop:false}:clip;
    for(const input of el.closest('.fx-panel').querySelectorAll('[data-fx-record]')){
      if(input!==document.activeElement&&!input.classList.contains('numeric-scrubbing'))input.value=fmt(sampleProperty(project(),sample,b,input.dataset.fxRecord,state.time));
    }
    for(const output of el.closest('.fx-panel').querySelectorAll('[data-fx-preview]')){
      const value='预览 '+fmt(sampleProperty(project(),sample,b,output.dataset.fxPreview,state.time));
      if(output.textContent!==value)output.textContent=value;
    }
    const particles=(frame?.particles||[]).filter(v=>(v.nodeId??v.node)===b.id).length;
    const ribbons=(frame?.ribbons||[]).filter(v=>(v.nodeId??v.node)===b.id);
    el.textContent=(b.kind==='emitter'?particles+' 个粒子':ribbons.length?'轨迹已生成':'等待节点移动')+(frame?.truncated?' · 已限量':'');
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

import {DEFAULT_CURVE,EASING_TYPES,evaluateEasing,validCurve} from './easing.js';

const $=id=>document.getElementById(id);
const clamp=value=>Math.max(0,Math.min(1,value));
const round=value=>Math.round(value*10000)/10000;
export const easingNames={linear:'线性',smooth:'平滑',step:'保持',bezier:'自定义缓动'};
export const easingPresets=Object.freeze({
  ease_in:{name:'缓入',curve:[.42,0,1,1]},
  ease_out:{name:'缓出',curve:[0,0,.58,1]},
  ease_in_out:{name:'缓入缓出',curve:[.42,0,.58,1]},
  swift:{name:'快速进入',curve:[.15,.65,.25,1]}
});

// Draw the actual time-to-progress function, including a vertical hold boundary.
export function easingPreviewPoints(easing,curve=DEFAULT_CURVE,steps=80){
  if(easing==='step')return [[0,0],[1,0],[1,1]];
  return Array.from({length:steps+1},(_,i)=>[i/steps,evaluateEasing({easing,curve},i/steps)]);
}

/** Draft-only editor. The caller owns a single undoable onApply transaction. */
export function openEasingEditor({easing='smooth',curve,modal,closeModal,onApply,toast=()=>{},canEdit=()=>true,description='作用于当前关键帧到下一关键帧之间的所有变换通道。'}={}){
  const unavailable='当前工程、动作或编辑状态已改变，请关闭后重新选择关键帧。';
  if(!canEdit()){toast(unavailable,true);return false;}
  let mode=EASING_TYPES.includes(easing)?easing:'smooth';
  let draft=validCurve(curve)?curve.slice():[...DEFAULT_CURVE],drag=null,busy=false;
  const input=(index,name)=>`<label>${name}<input id="easeValue${index}" type="number" class="input" min="0" max="1" step="0.01" value="${draft[index]}" aria-label="${name}"></label>`;
  modal('关键帧插值',`<div id="easeEditor" class="ease-editor">
    <p id="easeScope" class="ease-scope"></p>
    <label class="ease-type">插值方式<select id="easeMode" class="input" aria-label="插值方式">${['step','linear','smooth','bezier'].map(value=>`<option value="${value}" ${mode===value?'selected':''}>${easingNames[value]}</option>`).join('')}</select></label>
    <div class="ease-layout"><div class="ease-chart">
      <span class="ease-axis-y">动作进度</span><div class="ease-plot" id="easePlot">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="ease-grid" d="M25 0V100 M50 0V100 M75 0V100 M0 25H100 M0 50H100 M0 75H100"/><path class="ease-diagonal" d="M0 100L100 0"/><path id="easeArm0" class="ease-arm ease-arm-start"/><path id="easeArm1" class="ease-arm ease-arm-end"/><polyline id="easeCurve" class="ease-curve"/><circle class="ease-endpoint" cx="0" cy="100" r="1.4"/><circle class="ease-endpoint" cx="100" cy="0" r="1.4"/></svg>
        <button id="easeHandle0" class="ease-handle ease-handle-start" type="button" aria-label="起始控制点，使用方向键微调" title="拖动起始控制点 · 方向键微调 · Shift 加大步长">1</button>
        <button id="easeHandle1" class="ease-handle ease-handle-end" type="button" aria-label="结束控制点，使用方向键微调" title="拖动结束控制点 · 方向键微调 · Shift 加大步长">2</button>
      </div><div class="ease-axis-x"><span>0%</span><span>经过时间</span><span>100%</span></div></div>
      <div class="ease-settings"><p id="easeExplanation"></p><fieldset id="easeControls"><legend>贝塞尔控制点</legend><div class="ease-point-inputs"><h3><i class="ease-dot-start"></i>起始控制点</h3>${input(0,'起始时间 X1')}${input(1,'起始进度 Y1')}<h3><i class="ease-dot-end"></i>结束控制点</h3>${input(2,'结束时间 X2')}${input(3,'结束进度 Y2')}</div><div class="ease-presets">${Object.entries(easingPresets).map(([id,preset])=>`<button type="button" class="btn secondary small" id="easePreset_${id}">${preset.name}</button>`).join('')}</div></fieldset><p class="ease-instructions">拖动圆点调整曲线，也可输入 0–1 的数值。方向键微调；按住 Shift 每次调整 0.1。</p></div>
    </div><p id="easeError" class="ease-error" role="alert" hidden></p>
  </div>`,`<button id="easeCancel" class="btn secondary" type="button">取消</button><button id="easeApply" class="btn primary" type="button">应用插值</button>`);
  const host=$('easeEditor'),plot=$('easePlot');
  host.closest('.modal')?.classList.add('ease-modal');
  $('easeScope').textContent=description;
  function available(){return host.isConnected&&canEdit();}
  function error(message=''){$('easeError').textContent=message;$('easeError').hidden=!message;}
  function fields(){for(let i=0;i<4;i++){$('easeValue'+i).value=String(draft[i]);$('easeValue'+i).setAttribute('aria-invalid','false');}}
  function invalid(){return mode==='bezier'&&[0,1,2,3].some(i=>!Number.isFinite($('easeValue'+i).valueAsNumber)||$('easeValue'+i).valueAsNumber<0||$('easeValue'+i).valueAsNumber>1);}
  function render(){
    $('easeMode').value=mode;$('easeMode').disabled=busy;
    const custom=mode==='bezier';
    $('easeControls').disabled=!custom||busy;
    $('easeExplanation').textContent={step:'保持当前姿势，直到下一关键帧时切换。适合停顿、蓄力和逐帧变化。',linear:'按固定速度完成这一段变化。',smooth:'起止速度较低，中间较快的平滑变化。',bezier:'横轴是经过的时间，纵轴是已完成的变化。曲线越陡，变化越快。'}[mode];
    const points=easingPreviewPoints(mode,draft);
    $('easeCurve').setAttribute('points',points.map(([x,y])=>`${x*100},${(1-y)*100}`).join(' '));
    for(let i=0;i<2;i++){
      const handle=$('easeHandle'+i),x=draft[i*2]*100,y=(1-draft[i*2+1])*100;
      handle.hidden=!custom;handle.disabled=busy;handle.style.left=x+'%';handle.style.top=y+'%';
      handle.setAttribute('aria-description',`时间 ${round(draft[i*2])}，进度 ${round(draft[i*2+1])}`);
      $('easeArm'+i).setAttribute('d',custom?`M${i?100:0} ${i?0:100}L${x} ${y}`:'');
    }
    $('easeApply').disabled=busy||invalid();
  }
  function cancelDrag(){if(!drag)return;draft=drag.before;drag=null;fields();render();}
  $('easeMode').onchange=e=>{cancelDrag();mode=e.target.value;error();fields();render();};
  for(let i=0;i<4;i++)$('easeValue'+i).oninput=()=>{
    const values=[0,1,2,3].map(n=>$('easeValue'+n).valueAsNumber);
    for(let n=0;n<4;n++)$('easeValue'+n).setAttribute('aria-invalid',String(!Number.isFinite(values[n])||values[n]<0||values[n]>1));
    if(validCurve(values)){draft=values;error();}else error('控制点的时间与进度都需要是 0 到 1 之间的数值。');
    render();
  };
  for(const [id,preset] of Object.entries(easingPresets))$('easePreset_'+id).onclick=()=>{cancelDrag();mode='bezier';draft=preset.curve.slice();error();fields();render();};
  for(let i=0;i<2;i++){
    const handle=$('easeHandle'+i);
    handle.onpointerdown=e=>{
      if(e.button!==0||mode!=='bezier'||busy)return;
      if(!available()){error(unavailable);return;}
      e.preventDefault();handle.focus();drag={index:i,pointerId:e.pointerId,before:draft.slice()};handle.setPointerCapture?.(e.pointerId);
    };
    handle.onpointermove=e=>{
      if(!drag||drag.index!==i||e.pointerId!==drag.pointerId)return;
      if(!available()){cancelDrag();error(unavailable);return;}
      const r=plot.getBoundingClientRect();
      draft[i*2]=round(clamp((e.clientX-r.left)/Math.max(1,r.width)));
      draft[i*2+1]=round(clamp(1-(e.clientY-r.top)/Math.max(1,r.height)));
      error();fields();render();
    };
    handle.onpointerup=e=>{if(drag?.pointerId===e.pointerId){drag=null;handle.releasePointerCapture?.(e.pointerId);}};
    handle.onpointercancel=()=>cancelDrag();
    handle.onlostpointercapture=()=>cancelDrag();
    handle.onkeydown=e=>{
      if(e.key==='Escape'&&drag){e.preventDefault();e.stopPropagation();cancelDrag();return;}
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)||mode!=='bezier'||busy)return;
      e.preventDefault();e.stopPropagation();if(!available()){error(unavailable);return;}
      const horizontal=e.key==='ArrowLeft'||e.key==='ArrowRight',axis=i*2+(horizontal?0:1),direction=e.key==='ArrowRight'||e.key==='ArrowUp'?1:-1;
      draft[axis]=round(clamp(draft[axis]+direction*(e.shiftKey?.1:.01)));error();fields();render();
    };
  }
  $('easeCancel').onclick=()=>closeModal();
  $('easeApply').onclick=async()=>{
    if(busy)return;
    if(!available()){error(unavailable);return;}
    if(invalid()){error('请检查控制点数值。');return;}
    busy=true;render();
    try{const result=await onApply(mode==='bezier'?{easing:mode,curve:draft.slice()}:{easing:mode});if(result!==false&&host.isConnected)closeModal();}
    catch(e){error(e.message||'插值没有应用，请重试。');}
    finally{busy=false;if(host.isConnected)render();}
  };
  render();return true;
}

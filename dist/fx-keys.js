import {EASING_TYPES,DEFAULT_CURVE,validCurve} from './easing.js';
import {arcChannels,fxDefaults,sampleFxMaterial} from './fx-render.js';

const animatable=key=>Object.hasOwn(fxDefaults,key)&&(typeof fxDefaults[key]==='number'||['color','edgeColor'].includes(key));
export function writeFxKey(clip,target,key,time,value,options={}){
  if(!(animatable(key)||Object.hasOwn(arcChannels,key))||!Number.isFinite(time)||time<0||time>clip.duration)throw Error('参数或打键位置无效。');
  const lane=clip.fxKeys?.[target]?.[key]||[],index=lane.findIndex(k=>Math.abs(k.time-time)<1e-6);
  if(value===null){
    if(index<0)return;
    lane.splice(index,1);
    const fields=clip.fxKeys[target];
    if(!lane.length)delete fields[key];
    if(!Object.keys(fields).length)delete clip.fxKeys[target];
    if(!Object.keys(clip.fxKeys).length)delete clip.fxKeys;
    return;
  }
  if((typeof fxDefaults[key]==='number'||Object.hasOwn(arcChannels,key))?!Number.isFinite(value):!/^#[0-9a-f]{6}$/i.test(value))throw Error('参数值无效。');
  const old=lane[index],easing=options.easing??old?.easing??'linear';
  const next={time:old?.time??time,value,easing};
  if(!EASING_TYPES.includes(easing))throw Error('未知缓动类型。');
  if(easing==='bezier'){
    const curve=options.curve??old?.curve??DEFAULT_CURVE;
    if(!validCurve(curve))throw Error('请输入 4 个介于 0 与 1 的控制点数值。');
    next.curve=[...curve];
  }
  if(index>=0)lane[index]=next;
  else lane.push(next);
  lane.sort((a,b)=>a.time-b.time);
  ((clip.fxKeys??={})[target]??={})[key]=lane;
}

export function keyPanel(api,host,item,target,groups,blocked){
  const {state,animation,commit,seek,stop}=api,ref=item.fxMaterial;
  const controls=new Map();
  const panel=document.createElement('details');panel.className='fxm-group';
  panel.open=state.autoKey||!!animation().fxKeys?.[target];
  panel.innerHTML='<summary>材质动画</summary><div class="field"><span>参数</span><div class="fx-key-controls"><select class="input" data-fx-track aria-label="材质参数轨"></select><button data-key-now title="打键" aria-label="打键">◇</button><button data-key-remove title="删键" aria-label="删键">−</button></div></div>'+
    '<label class="field"><span>出段缓动</span><select class="input" data-fx-ease aria-label="出段缓动"><option value="linear">线性</option><option value="smooth">平滑</option><option value="step">保持</option><option value="bezier">贝塞尔</option></select></label>'+
    '<input type="text" class="input" aria-label="贝塞尔控制点" data-fx-curve><div data-fx-stops></div>';
  host.append(panel);
  const el=name=>panel.querySelector('[data-'+name+']'),track=el('fx-track'),ease=el('fx-ease'),curve=el('fx-curve');
  const lane=()=>animation().fxKeys?.[target]?.[track.value]||[];
  const current=()=>lane().find(k=>Math.abs(k.time-state.time)<1e-6);
  for(const [group,fields] of groups)for(const [key,label] of fields){
    if(!animatable(key))continue;
    const input=host.querySelector('#fxm-'+key);controls.set(key,input);
    const keyed=animation().fxKeys?.[target]?.[key]?.length;
    track.add(new Option((keyed?'◆ ':'')+group+' · '+label,key));
    input.onfocus=()=>{stop();track.value=key;show();};
  }
  track.value=api.lastFxKey&&controls.has(api.lastFxKey)?api.lastFxKey:'alpha';
  const getValues=()=>sampleFxMaterial(api.project(),ref,animation(),target,state.time);
  function edit(key,value,options){
    if(blocked||!host.isConnected)return;
    const {time}=state,clip=animation().id;
    api.lastFxKey=key;stop();
    if(!commit(value===null?'删除材质键':'记录材质键',p=>writeFxKey(p.animations.find(a=>a.id===clip),target,key,time,value,options)))show();
  }
  function show(){
    api.lastFxKey=track.value;
    const stops=el('fx-stops');stops.replaceChildren();
    for(const k of lane()){
      const button=document.createElement('button');
      button.className='btn small secondary';button.textContent=k.time.toFixed(3)+' s';
      button.onclick=()=>seek(k.time);stops.append(button);
    }
    refreshTime();
  }
  function refreshTime(){
    const key=current();
    el('key-now').disabled=blocked;el('key-remove').disabled=blocked||!key;
    ease.disabled=blocked||!key;ease.value=key?.easing??'linear';
    curve.hidden=ease.value!=='bezier';
    if(curve!==document.activeElement)curve.value=(key?.curve||DEFAULT_CURVE).join(' ');
  }
  el('key-now').onclick=()=>edit(track.value,getValues()[track.value]);
  el('key-remove').onclick=()=>edit(track.value,null);
  ease.onchange=()=>edit(track.value,current().value,{easing:ease.value});
  curve.onchange=()=>edit(track.value,current().value,{easing:'bezier',curve:curve.value.trim().split(/[ ,]+/).map(Number)});
  track.onchange=show;show();
  return {edit,tick(){
    if(!host.isConnected)return;
    refreshTime();
    if(!state.autoKey)return;
    const values=getValues();
    for(const [key,input] of controls){
      if(input===document.activeElement||input.classList.contains('numeric-scrubbing'))continue;
      const v=values[key],shown=typeof v==='number'?String(+v.toFixed(5)):v;
      if(input.value!==shown)input.value=shown;
    }
  }};
}

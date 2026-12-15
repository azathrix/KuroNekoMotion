import {keyedFields} from './engine.js';
import {getNodeLocalTransform,sampleEditorPose,setNodeLocalTransform,setOpacityKey} from './node-transform.js';
import {assertCanTransformNodes} from './scene-authoring.js';
import {hiddenNodeIds,isSpatialNode} from './scene-guards.js';

const transformFields=[
  {key:'x',label:'位置 X',scale:1},
  {key:'y',label:'位置 Y',scale:1},
  {key:'rotation',label:'旋转 °',scale:1},
  {key:'sx',label:'缩放 X %',scale:100},
  {key:'sy',label:'缩放 Y %',scale:100},
  {key:'opacity',label:'动画透明度 %',scale:100},
];

const sameNumber=(a,b)=>a===b||Math.abs(a-b)<=Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b))*8;

function namedError(project,id,error){
  return Error(`${project.bones.find(node=>node.id===id)?.name??id}：${error.message}`);
}

function assertSelection({project,ids,canEdit=true,recording=false,animationId,time,hasAutomaticContact},key){
  if(!canEdit)throw Error('当前工作区只读或正在保存。');
  if(new Set(ids).size<2)throw Error('请至少选择两个节点。');
  const clip=recording?project.animations.find(clip=>clip.id===animationId):null;
  if(recording&&(!clip||!Number.isFinite(time)||time<0||time>clip.duration))throw Error('动画或当前时间已改变。');
  const hidden=recording?hiddenNodeIds(project):null;
  // Check each selected node, including a selected child of another selected node.
  // The scene-drag guard normally collapses those paths to move a branch once.
  for(const id of ids){
    try{
      assertCanTransformNodes(project,[id]);
      if(hidden?.has(id))throw Error('节点或上级已隐藏，无法记录属性。');
      if(recording&&hasAutomaticContact?.(id))throw Error('腿脚由接地约束控制，请先关闭「保持脚底接触」。');
      if(recording&&(key==='x'||key==='y')){
        const rotation=project.bones.find(node=>node.id===id).setupTransform?.rotation??0;
        // In the existing transform writer, a rotated setup couples the two
        // authored position axes. Batch channel recording may change only one.
        if(Math.abs(Math.sin(rotation*Math.PI/180))>1e-9)throw Error('基础旋转会耦合两个位移通道，无法单独记录此轴。');
      }
    }catch(error){throw namedError(project,id,error);}
  }
}

function blockReason(context,key){
  try{assertSelection(context,key);return '';}
  catch(error){return error.message;}
}

// The editor's commit owns the draft and only publishes it after every write
// and project validation succeeds. A failure discards this whole transaction.
export function writeMultiTransformDraft(project,ids,key,value,options={}){
  const {recording=false,animationId,time}=options;
  const uniqueIds=[...new Set(ids)];
  assertSelection({...options,project,ids:uniqueIds},key);
  const spec=transformFields.find(spec=>spec.key===key&&(recording||key!=='opacity'));
  const entries=Array.isArray(value)?value:uniqueIds.map(()=>value);
  if(!spec||entries.length!==uniqueIds.length||!entries.every(Number.isFinite))throw Error('请输入有效的变换数值。');
  for(const [index,id] of uniqueIds.entries()){
    const amount=entries[index]/spec.scale;
    try{
      if(key==='opacity')setOpacityKey(project,id,animationId,time,amount);
      else setNodeLocalTransform(project,id,{[key]:amount},{recording,animationId,time});
    }
    catch(error){throw namedError(project,id,error);}
  }
}

function resetValues({project,ids,recording},spec){
  const {key,scale}=spec;
  if(key==='opacity')return 100;
  if(recording)return ids.map(id=>getNodeLocalTransform(project,id)[key]*scale);
  if(key!=='x'&&key!=='y')return scale===100?100:0;
  // Instance wrappers reset to the insertion pivot in parent space.
  const nodes=new Map(project.bones.map(node=>[node.id,node]));
  return ids.map(id=>{
    const node=nodes.get(id),parent=nodes.get(node.parent);
    return node.sceneInstance?node[key]-(isSpatialNode(parent)?parent[key]:0):0;
  });
}

export function commonNodeTransforms(project,ids,{displayPose}={}){
  const nodes=new Map(project.bones.map(node=>[node.id,node]));
  if(ids.length<2||!ids.every(id=>isSpatialNode(nodes.get(id))))return [];
  const values=ids.map(id=>({
    ...getNodeLocalTransform(project,id,{displayPose}),
    opacity:displayPose?.[id]?.opacity??1
  }));
  return transformFields.filter(({key})=>key!=='opacity'||displayPose).map(spec=>{
    const entries=values.map(value=>value[spec.key]*spec.scale);
    const mixed=entries.some(value=>!sameNumber(value,entries[0]));
    return {...spec,value:mixed?null:entries[0],mixed,entries};
  });
}

export function createMultiInspector({root,field,esc,getContext,setLocked,
  commit,prepare,stop,toast,openContextMenu,readClipboard,writeClipboard}){
  let displayedFrame;

  function values(context,frame=displayedFrame){
    const {project,ids,animationId,time,preview,recording}=context;
    const drawMatches=frame?.project===project&&frame.animation?.id===animationId&&frame.time===time;
    const displayPose=preview||recording?(drawMatches?frame.pose:sampleEditorPose(project,animationId,time)):undefined;
    return commonNodeTransforms(project,ids,{displayPose});
  }

  function display(input,spec){
    input.dataset.mixed=String(spec.mixed);
    input.placeholder=spec.mixed?'混合值':'';
    const value=spec.mixed?'':String(spec.value);
    if(input.value!==value)input.value=value;
  }

  function keyStatus(input,key,{project,ids,animationId,time}){
    const clip=project.animations.find(clip=>clip.id===animationId);
    let current=0,animated=0;
    for(const id of ids){
      const track=clip?.tracks[id]||[],matches=point=>keyedFields(point).includes(key);
      if(track.some(matches))animated++;
      if(track.some(point=>Math.abs(point.time-time)<1e-5&&matches(point)))current++;
    }
    input.dataset.keyState=current===ids.length?'current':animated?'animated':'base';
    input.title=current?`当前帧 ${current}/${ids.length} 个节点有键`:
      animated?`${animated}/${ids.length} 个节点已有属性键`:'无属性键';
  }

  function tick(frame){
    if(frame!==undefined)displayedFrame=frame;
    if(frame===null)return;
    const section=root.querySelector('[data-multi-transform]');
    if(!section)return;
    const context=getContext();
    const stamp=section.querySelector('[data-multi-time]');
    if(stamp)stamp.textContent=context.time.toFixed(2)+' s';
    for(const spec of values(context,frame)){
      const input=section.querySelector('#multiNode_'+spec.key);
      if(!input)continue;
      if(context.preview||context.recording)keyStatus(input,spec.key,context);
      if(input!==root.ownerDocument.activeElement)display(input,spec);
    }
  }

  function sameSelection(before,after){
    return before.ids.length===after.ids.length&&before.ids.every((id,index)=>id===after.ids[index]);
  }

  function sameEditContext(before,after){
    return before.project===after.project&&sameSelection(before,after)&&before.recording===after.recording&&
      before.animationId===after.animationId&&(!before.recording||before.time===after.time);
  }

  function bind(input,key,selection,reason){
    const row=input.closest('.field');
    let editing;
    input.disabled=!!reason;
    row.title=reason||'右键编辑属性';
    if(!reason)row.querySelector(':scope > span').classList.add('numeric-label');

    function restore(){
      const spec=values(getContext()).find(spec=>spec.key===key);
      if(spec)display(input,spec);
    }
    function write(value,started){
      const context=getContext();
      if(!input.isConnected||!sameSelection(selection,context))return;
      if(started&&!sameEditContext(started,context)){restore();return;}
      const reason=blockReason(context,key);
      if(reason){toast(reason,true);restore();return;}
      commit(context.recording?'批量记录属性':'批量修改基础值',doc=>{
        writeMultiTransformDraft(doc,context.ids,key,value,context);
        prepare();
      },context.recording);
      if(input.isConnected)restore();
    }

    input.onfocus=stop;
    input.oninput=()=>{editing??=getContext();};
    input.onchange=()=>{const started=editing;editing=null;write(input.valueAsNumber,started);};
    input.onkeydown=event=>{
      if(event.isComposing)return;
      if(event.key==='Enter'){event.preventDefault();input.blur();}
      if(event.key==='Escape'){event.preventDefault();editing=null;restore();}
    };
    row.oncontextmenu=event=>{
      if(event.target===input&&root.ownerDocument.activeElement===input)return;
      event.preventDefault();event.stopPropagation();stop();
      const context=getContext(),spec=values(context).find(spec=>spec.key===key),clipboard=readClipboard();
      if(!spec)return;
      openContextMenu({x:event.clientX,y:event.clientY,label:spec.label,items:[
        {label:'复制数值',disabled:spec.mixed,action:()=>writeClipboard(spec.value)},
        {label:'粘贴数值',disabled:input.disabled||!Number.isFinite(clipboard),reason,action:()=>write(clipboard,context)},
        {label:context.recording?'重置当前键':'重置基础值',disabled:input.disabled,reason,action:()=>write(resetValues(context,spec),context)},
        ...(context.recording?[{separator:true},
          {label:'记录此属性',disabled:input.disabled,reason,action:()=>write(spec.entries,context)}]:[])
      ]});
    };
  }

  function render(){
    const context=getContext(),names=new Map(context.project.bones.map(node=>[node.id,node.name]));
    const mode=context.recording?'录制':context.preview?'预览':'基础值';
    const shown=context.ids.slice(0,10);
    if(context.primary&&context.ids.includes(context.primary)&&!shown.includes(context.primary))shown[9]=context.primary;
    const specs=values(context);
    const blocked=specs.length?blockReason(context):'';
    root.innerHTML=`<section class="panel-section"><h2>已选择 ${context.ids.length} 个节点</h2>
      <div class="batch-selection-list">${shown.map(id=>`<span${id===context.primary?' data-batch-primary="'+esc(id)+'" title="主选节点"':''}>${esc(names.get(id)??id)}</span>`).join('')}</div></section>
      ${specs.length?`<section class="panel-section node-transform-section" data-dcc-key="Node2D" data-multi-transform data-recording="${context.recording}">
        <h3 class="section-title">Node2D<span class="badge">${mode}${context.preview||context.recording?' <span data-multi-time></span>':''}</span></h3>
        <div class="property-grid setup-transform-grid">${specs.map(spec=>field(spec.label,'multiNode_'+spec.key,spec.value??0,.1)).join('')}</div>
        ${blocked?`<p class="help-text" data-multi-blocked>${esc(blocked)}</p>`:''}</section>`:
        '<section class="panel-section"><p class="help-text">所选节点没有共同的变换属性。</p></section>'}
      <section class="panel-section stack"><button class="btn secondary" id="lockSelection">锁定选中节点</button>
      <button class="btn secondary" id="unlockSelection">解锁选中节点</button></section>`;
    for(const {key} of specs){
      const specific=!blocked&&context.recording&&(key==='x'||key==='y')?blockReason(context,key):'';
      const reason=blocked||specific||(!context.recording&&key==='opacity'?'开启录制后可修改动画透明度。':'');
      bind(root.querySelector('#multiNode_'+key),key,context,reason);
    }
    root.querySelector('#lockSelection').onclick=()=>setLocked(true);
    root.querySelector('#unlockSelection').onclick=()=>setLocked(false);
    tick();
  }

  return {render,tick};
}

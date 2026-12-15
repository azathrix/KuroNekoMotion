import {getNodeLocalTransform,sampleEditorPose,setNodeLocalTransform} from './node-transform.js';
import {assertCanTransformNodes} from './scene-authoring.js';
import {isSpatialNode} from './scene-guards.js';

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

function assertSelection({project,ids,canEdit=true}){
  if(!canEdit)throw Error('当前工作区只读或正在保存。');
  if(new Set(ids).size<2)throw Error('请至少选择两个节点。');
  // Check each selected node, including a selected child of another selected node.
  // The scene-drag guard normally collapses those paths to move a branch once.
  for(const id of ids){
    try{assertCanTransformNodes(project,[id]);}
    catch(error){throw namedError(project,id,error);}
  }
}

function blockReason(context){
  try{assertSelection(context);return '';}
  catch(error){return error.message;}
}

// The editor's commit owns the draft and only publishes it after every write
// and project validation succeeds. A failure discards this whole transaction.
export function writeMultiTransformDraft(project,ids,key,value){
  assertSelection({project,ids});
  const spec=transformFields.find(spec=>spec.key===key&&key!=='opacity');
  if(!spec||!Number.isFinite(value))throw Error('请输入有效的变换数值。');
  for(const id of new Set(ids)){
    try{setNodeLocalTransform(project,id,{[key]:value/spec.scale});}
    catch(error){throw namedError(project,id,error);}
  }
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
  function values(context,frame){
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

  function tick(frame){
    if(frame===null)return;
    const section=root.querySelector('[data-multi-transform]');
    if(!section)return;
    const context=getContext();
    if(frame&&!context.preview&&!context.recording)return;
    const stamp=section.querySelector('[data-multi-time]');
    if(stamp)stamp.textContent=context.time.toFixed(2)+' s';
    for(const spec of values(context,frame)){
      const input=section.querySelector('#multiNode_'+spec.key);
      if(!input||input===root.ownerDocument.activeElement)continue;
      display(input,spec);
    }
  }

  function sameSelection(before,after){
    return before.ids.length===after.ids.length&&before.ids.every((id,index)=>id===after.ids[index]);
  }

  function bind(input,key,selection,reason){
    const row=input.closest('.field');
    input.disabled=!!reason;
    row.title=reason||'右键编辑属性';
    if(!reason)row.querySelector(':scope > span').classList.add('numeric-label');

    function restore(){
      const spec=values(getContext()).find(spec=>spec.key===key);
      if(spec)display(input,spec);
    }
    function write(value){
      const context=getContext();
      if(!input.isConnected||!sameSelection(selection,context)||context.recording)return;
      const reason=blockReason(context);
      if(reason){toast(reason,true);restore();return;}
      if(!commit('批量修改基础值',doc=>{
        writeMultiTransformDraft(doc,context.ids,key,value);
        prepare();
      }))restore();
    }

    input.onfocus=stop;
    input.onchange=()=>write(input.valueAsNumber);
    input.onkeydown=event=>{
      if(event.isComposing)return;
      if(event.key==='Enter'){event.preventDefault();input.blur();}
      if(event.key==='Escape'){event.preventDefault();restore();}
    };
    row.oncontextmenu=event=>{
      if(event.target===input&&root.ownerDocument.activeElement===input)return;
      event.preventDefault();event.stopPropagation();stop();
      const context=getContext(),spec=values(context).find(spec=>spec.key===key),clipboard=readClipboard();
      if(!spec)return;
      openContextMenu({x:event.clientX,y:event.clientY,label:spec.label,items:[
        {label:'复制数值',disabled:spec.mixed,action:()=>writeClipboard(spec.value)},
        {label:'粘贴数值',disabled:input.disabled||!Number.isFinite(clipboard),reason,action:()=>write(clipboard)},
        {label:'重置',disabled:input.disabled,reason,action:()=>write(spec.scale===100?100:0)}
      ]});
    };
  }

  function render(){
    const context=getContext(),names=new Map(context.project.bones.map(node=>[node.id,node.name]));
    const mode=context.recording?'录制':context.preview?'预览':'基础值';
    const specs=values(context);
    const blocked=specs.length?blockReason(context):'';
    root.innerHTML=`<section class="panel-section"><h2>已选择 ${context.ids.length} 个节点</h2>
      <div class="batch-selection-list">${context.ids.slice(0,10).map(id=>`<span>${esc(names.get(id)??id)}</span>`).join('')}</div></section>
      ${specs.length?`<section class="panel-section node-transform-section" data-dcc-key="Node2D" data-multi-transform data-recording="${context.recording}">
        <h3 class="section-title">Node2D<span class="badge">${mode}${context.preview||context.recording?' <span data-multi-time></span>':''}</span></h3>
        <div class="property-grid setup-transform-grid">${specs.map(spec=>field(spec.label,'multiNode_'+spec.key,spec.value??0,.1)).join('')}</div>
        ${blocked?`<p class="help-text" data-multi-blocked>${esc(blocked)}</p>`:''}</section>`:
        '<section class="panel-section"><p class="help-text">所选节点没有共同的变换属性。</p></section>'}
      <section class="panel-section stack"><button class="btn secondary" id="lockSelection">锁定选中节点</button>
      <button class="btn secondary" id="unlockSelection">解锁选中节点</button></section>`;
    for(const spec of specs)bind(root.querySelector('#multiNode_'+spec.key),spec.key,context,
      blocked||(context.recording||spec.key==='opacity'?'此处仅可修改基础变换。':''));
    root.querySelector('#lockSelection').onclick=()=>setLocked(true);
    root.querySelector('#unlockSelection').onclick=()=>setLocked(false);
    tick();
  }

  return {render,tick};
}

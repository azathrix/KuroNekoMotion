import {getNodeLocalTransform,sampleEditorPose} from './node-transform.js';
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

export function createMultiInspector({root,field,esc,getContext,setLocked}){
  function values(context,frame){
    const {project,ids,animationId,time,preview,recording}=context;
    const drawMatches=frame?.project===project&&frame.animation?.id===animationId&&frame.time===time;
    const displayPose=preview||recording?(drawMatches?frame.pose:sampleEditorPose(project,animationId,time)):undefined;
    return commonNodeTransforms(project,ids,{displayPose});
  }

  function tick(frame){
    if(frame===null)return;
    const section=root.querySelector('[data-multi-transform]');
    if(!section)return;
    const context=getContext();
    const stamp=section.querySelector('[data-multi-time]');
    if(stamp)stamp.textContent=context.time.toFixed(2)+' s';
    for(const spec of values(context,frame)){
      const input=section.querySelector('#multiNode_'+spec.key);
      if(!input||input===root.ownerDocument.activeElement)continue;
      input.dataset.mixed=String(spec.mixed);
      input.placeholder=spec.mixed?'混合值':'';
      input.value=spec.mixed?'':String(spec.value);
    }
  }

  function render(){
    const context=getContext(),names=new Map(context.project.bones.map(node=>[node.id,node.name]));
    const mode=context.recording?'录制':context.preview?'预览':'基础值';
    const specs=values(context);
    root.innerHTML=`<section class="panel-section"><h2>已选择 ${context.ids.length} 个节点</h2>
      <div class="batch-selection-list">${context.ids.slice(0,10).map(id=>`<span>${esc(names.get(id)??id)}</span>`).join('')}</div></section>
      ${specs.length?`<section class="panel-section node-transform-section" data-dcc-key="Node2D" data-multi-transform data-recording="${context.recording}">
        <h3 class="section-title">Node2D<span class="badge">${mode}${context.preview||context.recording?' <span data-multi-time></span>':''}</span></h3>
        <div class="property-grid setup-transform-grid">${specs.map(spec=>field(spec.label,'multiNode_'+spec.key,spec.value??0,.1)).join('')}</div></section>`:
        '<section class="panel-section"><p class="help-text">所选节点没有共同的变换属性。</p></section>'}
      <section class="panel-section stack"><button class="btn secondary" id="lockSelection">锁定选中节点</button>
      <button class="btn secondary" id="unlockSelection">解锁选中节点</button></section>`;
    for(const spec of specs)root.querySelector('#multiNode_'+spec.key).disabled=true;
    root.querySelector('#lockSelection').onclick=()=>setLocked(true);
    root.querySelector('#unlockSelection').onclick=()=>setLocked(false);
    tick();
  }

  return {render,tick};
}

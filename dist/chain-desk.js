import {bakePoseConstraints} from './chain-bake.js';
import {applyPoseConstraints} from './pose-constraints.js';
import {sampleEditorPose} from './node-transform.js';
import {computeBoneMatrices,getBoneWorld,renderCharacter,collectBounds} from './engine.js';
import {getIKChain,solveChainIK} from './chain-ik.js';
import {isSpatialNode,hiddenNodeIds} from './scene-guards.js';

const $=id=>document.getElementById(id);
const number=id=>$(id).valueAsNumber;
const signed=n=>Math.round(n*1000)/1000;
export function openChainDesk({project:p,clip,time,id,modal,close,field,esc,resources,apply,bake}){
  const source=sampleEditorPose(p,clip,time),hidden=hiddenNodeIds(p);
  const nodes=p.bones.filter(n=>isSpatialNode(n)&&!hidden.has(n.id));
  const options=nodes.map(n=>`<option value="${esc(n.id)}">${esc(n.name)} · ${esc(n.id)}</option>`).join('');
  const selected=nodes.find(n=>n.id===id)??nodes[0];
  if(!selected)throw Error('请先显示要控制的骨骼。');
  const select=(title,name,html)=>`<label class="field"><span>${title}</span><select class="input" id="${name}">${html}</select></label>`;
  const world=getBoneWorld(p,source,selected.id);
  modal('多关节 IK 与约束 · '+clip.name,`<div class="chain-desk">
    <div class="chain-view"><canvas id="chainView" width="640" height="480" aria-label="骨链预览，点击或拖动设置场景目标"></canvas>
      <p class="help-text">虚线为原姿势，橙色为求解结果。拖动圆环设置场景目标。</p>
      <div id="chainStatus" role="status"></div></div>
    <div class="chain-fields">
      <label><input type="checkbox" id="useChain" checked> 多关节 IK</label>
      <div id="chainSetup"><div class="property-grid">
      ${select('末骨','chainEnd',options)}${field('骨链节数','chainCount',2)}
      ${select('目标','chainTarget','<option value="">场景坐标</option>'+options)}
      ${select('弯曲侧','chainSide','<option value="1">正向</option><option value="-1">反向</option>')}
      ${field('目标 X','chainX',signed(world.tipX),.1)}${field('目标 Y','chainY',signed(world.tipY),.1)}
      ${field('权重 %','chainWeight',100,.1)}
    </div><details><summary>各关节局部角度限制</summary><div id="chainLimits"></div></details></div>
      <h4>按顺序执行约束</h4><div id="chainRules"></div>
      <div class="chain-actions"><button class="btn secondary small" data-rule="follow">＋ 跟随</button>
        <button class="btn secondary small" data-rule="aim">＋ 朝向</button>
        <button class="btn secondary small" data-rule="limit">＋ 限角</button></div>
      <details><summary>区间烘焙为新动作</summary>
        <div class="property-grid">${field('起始秒','chainFrom',0,.001)}${field('结束秒','chainTo',clip.duration,.001)}
          ${field('采样帧率','chainFps',60)}<label class="field"><span>新动作名</span><input class="input" id="chainName" maxlength="80" value="${esc(clip.name)} · 约束"></label></div>
        <p class="help-text">按当前顺序逐帧计算，保留源动作。约束设置仅在本次窗口中有效。</p>
        <button class="btn secondary" id="chainBake">烘焙副本</button>
      </details></div></div>`,
    '<button id="chainApply" class="btn primary">写入当前帧</button>');
  const canvas=$('chainView'),ctx=canvas.getContext('2d'),root=canvas.closest('.modal');
  root.classList.add('chain-window');
  $('chainTo').value=clip.duration;
  $('chainEnd').value=selected.id;
  let frame,chain=[],drag=null;
  const base=computeBoneMatrices(p,source);
  function rebuild(){
    chain=[];$('chainLimits').replaceChildren();
    chain=getIKChain(p,$('chainEnd').value,number('chainCount'));
    $('chainLimits').innerHTML=chain.map((node,i)=>`<div class="chain-row"><span>${esc(nodes.find(n=>n.id===node).name)}</span>
      ${field('下限 °','minJoint'+i,-180)}${field('上限 °','maxJoint'+i,180)}</div>`).join('');
  }
  function config(){
    const limits=Object.fromEntries(chain.flatMap((node,i)=>{
      const min=number('minJoint'+i),max=number('maxJoint'+i);
      return min===-180&&max===180?[]:[[node,[min,max]]];
    }));
    return {endId:$('chainEnd').value,count:number('chainCount'),target:$('chainTarget').value||{x:number('chainX'),y:number('chainY')},
      bend:+$('chainSide').value,weight:number('chainWeight')/100,limits};
  }
  function paint(pose,ids,target){
    const next=computeBoneMatrices(p,pose);
    const points=(values,mats)=>ids.map(node=>getBoneWorld(p,values,node,mats));
    const before=points(source,base),after=points(pose,next);
    if(!drag){
      const box=collectBounds([...before,...after].flatMap(w=>[w,{x:w.tipX,y:w.tipY}]).concat(target?[target]:[]),null,24);
      const scale=Math.min(580/Math.max(1,box.width),420/Math.max(1,box.height));
      frame={scale,x:320-scale*(box.minX+box.maxX)/2,y:240-scale*(box.minY+box.maxY)/2};
    }
    const {scale:s,x,y}=frame;
    ctx.save();
    try{
      ctx.clearRect(0,0,640,480);ctx.translate(x,y);ctx.scale(s,s);
      ctx.globalAlpha=.7;
      renderCharacter(ctx,p,pose,resources.image,{...resources,animationId:clip.id,time,effects:false});
      ctx.globalAlpha=1;
      for(const [list,color,dash] of [[before,'#a1b1c6',[5/s,5/s]],[after,'#ffb673',[]]]){
        ctx.setLineDash(dash);ctx.strokeStyle=color;ctx.lineWidth=3/s;
        for(const w of list){
          ctx.beginPath();ctx.moveTo(w.x,w.y);ctx.lineTo(w.tipX,w.tipY);ctx.stroke();
          ctx.beginPath();ctx.arc(w.x,w.y,4/s,0,Math.PI*2);ctx.stroke();
        }
      }
      if(target){ctx.strokeStyle='#82e7da';ctx.beginPath();ctx.arc(target.x,target.y,10/s,0,Math.PI*2);ctx.stroke();}
    }finally{ctx.restore();}
  }
  let serial=0;
  const rules=$('chainRules');
  function addRule(type){
    const n=++serial,box=document.createElement('div');
    box.className='chain-rule';box.dataset.kind=type;box.dataset.index=n;
    const title={follow:'位置跟随',aim:'朝向',limit:'局部限角'}[type];
    box.innerHTML=`<div class="chain-actions"><b>${title}</b>
      <button class="btn ghost small" aria-label="上移" data-move="up">↑</button>
      <button class="btn ghost small" aria-label="下移" data-move="down">↓</button>
      <button class="btn ghost small" data-move="remove">移除</button></div>
      <div class="property-grid">${select('作用节点','ruleNode'+n,options)}
      ${field('权重 %','ruleWeight'+n,100,.1)}
      ${type==='limit'?field('下限 °','ruleMin'+n,-90)+field('上限 °','ruleMax'+n,90):select('目标节点','ruleGoal'+n,options)}</div>`;
    rules.append(box);$('ruleNode'+n).value=$('chainEnd').value;
    if(type!=='limit')$('ruleGoal'+n).value=$('chainTarget').value||nodes.find(n=>n.id!==$('chainEnd').value)?.id||'';
    box.onclick=e=>{
      const op=e.target.dataset.move;
      if(op==='remove')box.remove();
      else if(op==='up'&&box.previousElementSibling)box.previousElementSibling.before(box);
      else if(op==='down'&&box.nextElementSibling)box.nextElementSibling.after(box);
      else return;
      update();
    };
    update();
  }
  root.querySelectorAll('[data-rule]').forEach(b=>b.onclick=()=>addRule(b.dataset.rule));
  function readRules(){
    return [...rules.children].map(box=>{
      const {index:n,kind:type}=box.dataset;
      return {type,nodeId:$('ruleNode'+n).value,weight:number('ruleWeight'+n)/100,
        ...(type==='limit'?{min:number('ruleMin'+n),max:number('ruleMax'+n)}:{target:$('ruleGoal'+n).value})};
    });
  }
  function update(reset=false){
    const status=$('chainStatus');
    $('chainX').disabled=$('chainY').disabled=!!$('chainTarget').value;
    $('chainApply').disabled=true;
    try{
      const enabled=$('useChain').checked;
      $('chainSetup').hidden=!enabled;
      if(reset&&enabled)rebuild();
      const ik=enabled?config():null,constraints=readRules();
      const solved=ik?solveChainIK(p,source,{...ik,clip}):{pose:source,chain:[]};
      const goal=!ik?null:typeof ik.target==='string'?getBoneWorld(p,source,ik.target,base):ik.target;
      const applied=applyPoseConstraints(p,solved.pose,constraints,{clip});
      const values=applied.pose,channels=new Map(ik?.weight?solved.chain.map(node=>[node,['rotation']]):[]);
      for(const [node,fields] of Object.entries(applied.channels))channels.set(node,[...new Set([...(channels.get(node)||[]),...fields])]);
      const ids=new Set([...solved.chain,...constraints.map(rule=>rule.nodeId)]);
      paint(values,ids.size?[...ids]:[selected.id],goal);
      let info=signed(time)+' s · '+channels.size+' 个受控节点';
      if(ik){
        const tip=getBoneWorld(p,values,ik.endId);
        info+=' · 末端偏差 '+signed(Math.hypot(tip.tipX-goal.x,tip.tipY-goal.y))+' px';
      }
      status.textContent=info;
      $('chainApply').disabled=!channels.size;
      return {ik,constraints,values,channels};
    }catch(e){ctx.clearRect(0,0,640,480);status.textContent=e.message;return null;}
  }
  function locate(e){
    const r=canvas.getBoundingClientRect(),{scale,x,y}=frame;
    $('chainTarget').value='';
    $('chainX').value=signed(((e.clientX-r.left)*640/r.width-x)/scale);
    $('chainY').value=signed(((e.clientY-r.top)*480/r.height-y)/scale);
    update();
  }
  canvas.onpointerdown=e=>{
    if(e.button||drag||!frame||!$('useChain').checked)return;
    drag={id:e.pointerId,x:$('chainX').value,y:$('chainY').value,target:$('chainTarget').value};
    canvas.setPointerCapture(e.pointerId);locate(e);
  };
  canvas.onpointermove=e=>{if(drag?.id===e.pointerId)locate(e);};
  canvas.onpointerup=e=>{if(drag?.id===e.pointerId){locate(e);drag=null;update();}};
  canvas.onlostpointercapture=canvas.onpointercancel=e=>{
    if(drag?.id!==e.pointerId)return;
    $('chainX').value=drag.x;$('chainY').value=drag.y;$('chainTarget').value=drag.target;drag=null;update();
  };
  root.oninput=e=>update(['chainCount','chainEnd','useChain'].includes(e.target.id));
  $('chainBake').onclick=()=>{
    const config=update();if(!config)return;
    try{
      const {ik,constraints}=config;
      const result=bakePoseConstraints(p,clip,{ik,constraints,start:number('chainFrom'),end:number('chainTo'),fps:number('chainFps')});
      bake(result,$('chainName').value);
    }catch(e){$('chainStatus').textContent=e.message;}
  };
  $('chainApply').onclick=()=>{
    const result=update();if(!result||!result.channels.size)return;
    const edits=[...result.channels].map(([boneId,channels])=>({type:'set_key',animationId:clip.id,boneId,time,
      key:{...Object.fromEntries(channels.map(k=>[k,result.values[boneId][k]])),channels}}));
    if(apply(edits))close();
  };
  if(!nodes.some(n=>n.id===selected.parent&&(n.kind||'bone')==='bone')||(selected.kind||'bone')!=='bone')$('useChain').checked=false;
  update(true);
}

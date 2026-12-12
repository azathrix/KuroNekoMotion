import {samplePose,collectBounds,renderCharacter} from './engine.js';

const roles = {body:'胸腔 / 身体',head:'头部',hair:'发丝 / 头纱',arm:'上臂',forearm:'前臂',hem:'衣摆'};
const templates = {
  idle:{title:'待机',duration:3.2,loop:true,labels:['呼气','吸气','回落'],times:[0,.45,1],
    body:[-.55,.85,-.55],head:[.62,-.8,.62],hair:[-1.75,1.9,-1.75],arm:[.85,-.85,.85],forearm:[-.7,.8,-.7],hem:[-1.5,1.35,-1.5]},
  hit:{title:'受击',duration:.72,loop:false,labels:['起始','后仰','缓冲','回正','稳定'],times:[0,.14,.37,.7,1],
    body:[0,-8,-4,1,0],head:[0,-5,3,-1,0],hair:[0,10,-7,2,0],arm:[0,7,-4,1,0],forearm:[0,-8,3,-1,0],hem:[0,5,-4,1,0]},
  injured_idle:{title:'战损待机',duration:2.4,loop:true,labels:['俯身','短吸','缓呼','停顿'],times:[0,.28,.79,1],
    body:[6,3.5,6.3,6],head:[3,1.5,3.4,3],hair:[-5,-2,-5.2,-5],arm:[-4,-2,-4.4,-4],forearm:[3,2,3.4,3],hem:[1,-1.6,1.3,1]}
};
const lag={body:0,head:.031,hair:.088,arm:.035,forearm:.064,hem:.101};
const esc=value=>String(value??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));

function guess(name){
  if(/头部|头颅|脑袋|脸|面部|head|face/i.test(name))return 'head';
  if(/发丝|头发|前发|后发|刘海|发尾|头纱|长发|马尾|hair|veil|bangs/i.test(name))return 'hair';
  if(/前臂|小臂|袖口|forearm|lower.?arm/i.test(name))return 'forearm';
  if(/手臂|大臂|上臂|胳膊|袖子|arm|sleeve/i.test(name))return 'arm';
  if(/裙|衣摆|披风|skirt|cape|hem/i.test(name))return 'hem';
  if(/躯干|胸|上身|身体|上半身|torso|body|chest/i.test(name))return 'body';
  return '';
}

// Never rotate a static whole-character card. Protected chains and their
// ancestors stay fixed, including unlabelled end bones of custom foot rigs.
export function motionSeedBones(project){
  if(project.renderMode!=='layers')return [];
  const layers=project.layers.filter(l=>l.visible!==false&&(l.opacity??1)>0);
  const bones=new Map(project.bones.map(b=>[b.id,b]));
  const protectedIds=new Set(['root']);
  const protect=id=>{
    while(id&&!protectedIds.has(id)){protectedIds.add(id);id=bones.get(id)?.parent;}
  };
  for(const chain of Object.values(project.rig?.chains||{})){
    if(chain.end){protect(chain.upper);protect(chain.lower);protect(chain.end);}
  }
  for(const a of project.animations)for(const c of a.contactConstraints||[])protect(c.bone);
  for(const b of project.bones)if(/足部|脚部|脚掌|小腿|大腿|foot|thigh|shin|calf/i.test(b.name+' '+b.id))protect(b.id);
  const links=new Map();
  for(const layer of layers){
    let id=layer.bone;
    while(id&&bones.has(id)){
      if(!links.has(id))links.set(id,[]);
      links.get(id).push(layer);
      id=bones.get(id).parent;
    }
  }
  const result=[];
  for(const b of project.bones){
    const affected=links.get(b.id)||[],direct=affected.filter(l=>l.bone===b.id);
    if((b.kind??'bone')!=='bone'||!affected.length||affected.length===layers.length||protectedIds.has(b.id)||!b.parent||b.locked||direct.some(l=>l.locked))continue;
    const name=b.name||b.id;
    const label=name+' '+direct.map(l=>l.name).join(' ')+' '+b.id;
    const role=guess(label);
    const side=/右|right|_r\b/i.test(label)?-1:1;
    result.push({id:b.id,name,role,sign:side});
  }
  return result;
}

function unique(base, used) {
  let candidate=base,index=2;
  while(used.has(candidate))candidate=base+'_'+index++;
  used.add(candidate);
  return candidate;
}

export function createMotionSeeds(project,{mappings=motionSeedBones(project),gain=1,kinds=Object.keys(templates)}={}){
  const allowed=new Set(motionSeedBones(project).map(b=>b.id));
  const active=mappings.filter(m=>m.role);
  if(!active.length)throw new Error('请为至少一根独立骨骼指定部位。');
  for(const m of active){
    if(!allowed.delete(m.id)||!Object.hasOwn(roles,m.role))throw new Error('映射重复或骨骼不可用，请检查锁定和接地约束。');
  }
  if(!Number.isFinite(gain)||gain<.1||gain>2)throw new Error('摆幅应在 10% 至 200% 之间。');
  if(!kinds.length||kinds.some(k=>!Object.hasOwn(templates,k)))throw new Error('请至少选择一个动作。');
  const ids=new Set(project.animations.map(a=>a.id)),names=new Set(project.animations.map(a=>a.name));
  return [...new Set(kinds)].map(kind=>{
    const t=templates[kind],at=f=>+(t.duration*f).toFixed(5);
    const tracks=Object.fromEntries(active.map(m=>{
      const side=['arm','forearm','hem'].includes(m.role)&&m.sign===-1?-1:1;
      return [m.id,t.times.map((f,i)=>({
        time:at(f>0&&f<1?f+lag[m.role]:f),
        rotation:+(gain*side*t[m.role][i]).toFixed(4),x:0,y:0,
        easing:kind==='hit'&&i===0?'linear':'smooth'
      }))];
    }));
    return {id:unique('draft_'+kind,ids),name:unique(t.title+' · 草稿',names),
      duration:t.duration,loop:t.loop,tracks,events:[],
      phases:t.labels.map((name,i)=>({name,time:at(t.times[i])}))};
  });
}

export function openMotionSeeds({project,textureImages,modal,closeDialog,toast,commit,onReady}){
  const mappings=motionSeedBones(project);
  if(!mappings.length){
    toast('先将头、头发或手臂等拆成独立图层并绑定子骨骼。整体根骨骼、锁定部件和接地骨链不参与起稿。',true);
    return;
  }
  const kinds=Object.keys(templates);
  const rows=mappings.map((m,i)=>'<label class="ms-row"><span title="'+esc(m.name)+'">'+esc(m.name)+'</span><select class="input" data-ms-index="'+i+'"><option value="">跳过</option>'+
    Object.entries(roles).map(([v,title])=>'<option value="'+v+'" '+(v===m.role?'selected':'')+'>'+title+'</option>').join('')+'</select></label>').join('');
  modal('动作起稿','<div id="ms-shell"><section class="ms-stage">'+
    '<div class="ms-tabs">'+kinds.map(k=>'<button data-ms-kind="'+k+'">'+templates[k].title+'</button>').join('')+'</div>'+
    '<canvas id="ms-view" width="720" height="780" aria-label="草稿动作预览"></canvas>'+
    '<div class="ms-strip"><button class="btn secondary small" id="ms-play">暂停</button><input id="ms-time" aria-label="动作进度" type="range" min="0" max="1" step="any" value="0"><output id="ms-clock"></output></div>'+
    '<p id="ms-status" role="status"></p></section>'+
    '<aside><div class="ms-head"><strong>骨骼映射</strong><button class="btn ghost small" id="ms-guess">按名称重置</button></div>'+
    '<div class="ms-list">'+rows+'</div>'+
    '<div class="ms-head"><label for="ms-gain">摆幅</label><output id="ms-value"></output></div>'+
    '<input id="ms-gain" type="range" min="10" max="200" step="5" value="100">'+
    '<strong>添加到动作列表</strong><div class="ms-choices">'+kinds.map(k=>'<label><input type="checkbox" data-ms-add="'+k+'" checked>'+templates[k].title+'</label>').join('')+'</div>'+
    '<p>本地模板按名称匹配，请核对关节和部位。战损待机只生成姿势，使用当前外观。旧动作保持原样。</p></aside></div>',
    '<span class="ms-note">本地计算 · 无需 AI 接口</span><button id="ms-back" class="btn secondary">取消</button><button id="ms-apply" class="btn primary">添加草稿</button>');
  const shell=document.getElementById('ms-shell'),dialog=shell.closest('.modal');
  dialog.classList.add('ms-dialog');
  const get=id=>dialog.querySelector('#ms-'+id),view=get('view'),ctx=view.getContext('2d');
  const choices=[...shell.querySelectorAll('[data-ms-add]')],selects=[...shell.querySelectorAll('[data-ms-index]')];
  const tabs=[...shell.querySelectorAll('[data-ms-kind]')];
  let selected='idle',clip=null,position=0,playing=true,last=0,frame=0;
  const bounds=collectBounds(project,{}),s=Math.min(630/Math.max(1,bounds.width),680/Math.max(1,bounds.height));
  const requested=()=>choices.filter(c=>c.checked).map(c=>c.dataset.msAdd);
  function build(kinds){
    const current=mappings.map((m,i)=>({...m,role:selects[i].value}));
    return createMotionSeeds(project,{mappings:current,gain:Number(get('gain').value)/100,kinds});
  }
  function draw(){
    ctx.clearRect(0,0,view.width,view.height);
    ctx.save();ctx.translate(360,390);ctx.scale(s,s);ctx.translate(-(bounds.minX+bounds.maxX)/2,-(bounds.minY+bounds.maxY)/2);
    const time=position*(clip?.duration||0);
    const result=renderCharacter(ctx,project,clip?samplePose(project,clip,time):{},null,{textureImages,drawBones:false,fallback:false});
    ctx.restore();
    get('time').value=position;
    get('clock').textContent=time.toFixed(2)+' s';
    if(!result.ready){get('status').textContent='贴图尚未加载完成，请检查原图。';get('apply').disabled=true;}
  }
  function tick(now){
    if(!view.isConnected||!playing||!clip)return;
    position=(position+Math.max(0,now-last)/1000/clip.duration)%1;last=now;
    draw();frame=requestAnimationFrame(tick);
  }
  function update(){
    cancelAnimationFrame(frame);
    const count=requested().length;
    get('value').textContent=get('gain').value+'%';
    for(const tab of tabs)tab.setAttribute('aria-pressed',String(tab.dataset.msKind===selected));
    get('apply').textContent=count?'添加 '+count+' 个草稿':'请选择动作';
    try{
      clip=build([selected])[0];
      const n=Object.keys(clip.tracks).length;
      get('status').textContent=n+' 条可动轨道 · '+(n<3?'当前只能演示局部摆动，建议补充分层。':clip.loop?'循环预览':'反复预览，动作本身只播放一次');
    }catch(e){clip=null;get('status').textContent=e.message;}
    get('apply').disabled=!clip||!count;
    get('play').disabled=get('time').disabled=!clip;
    get('play').textContent=playing&&clip?'暂停':'播放';
    draw();
    if(playing&&clip){last=performance.now();frame=requestAnimationFrame(tick);}
  }
  for(const element of [...choices,...selects])element.onchange=update;
  for(const tab of tabs)tab.onclick=()=>{selected=tab.dataset.msKind;position=0;update();};
  get('guess').onclick=()=>{selects.forEach((select,i)=>select.value=mappings[i].role);update();};
  get('gain').oninput=update;
  get('play').onclick=()=>{playing=!playing;update();};
  get('time').oninput=e=>{playing=false;position=+e.target.value;update();};
  get('back').onclick=closeDialog;
  get('apply').onclick=()=>{
    try{
      const clips=build(requested());
      if(commit('添加动作草稿',p=>{p.animations.push(...clips);})){
        closeDialog();onReady(clips[0].id);toast('已新增 '+clips.length+' 个可编辑动作草稿');
      }
    }catch(e){toast(e.message,true);}
  };
  update();
}

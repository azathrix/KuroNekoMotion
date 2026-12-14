import {getBoneWorld, samplePose} from './engine.js';
import {rebakeContacts, solveTwoBoneDetailed} from './kinematics.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => Number(n.toFixed(3));
const joints = c => [c.upper, c.lower, c.end];
const windows = a => a.contactConstraints || [];
const findBone = (p, id) => p.bones.find(b => b.id === id);
const clipById = (p, id) => p.animations.find(a => a.id === id);
const legs = p => Object.values(p.rig?.chains || {}).filter(c => c.end);

export function contactChainFromEnd(p, end) {
  const lower = findBone(p, end)?.parent;
  return {end, lower:lower || '', upper:findBone(p, lower)?.parent || ''};
}

function checkChain(p, c, changing = true) {
  const bones = joints(c).map(id => findBone(p,id));
  if (bones.some(b => !b) || new Set(joints(c)).size !== 3)
    throw new Error('请选择三个不同的关节。在绑定面板中先将脚设为小腿的子级，小腿设为大腿的子级。');
  if (bones[1].parent !== c.upper || bones[2].parent !== c.lower)
    throw new Error('这三根骨骼没有直接相连。请先在绑定面板调整父级，或选择脚后自动匹配。');
  if (changing && bones.some(b => b.locked))
    throw new Error('请先解锁骨链上的骨骼，再重新计算接地。');
}

export function captureContact(p, animationId, chain, time, bind = false) {
  checkChain(p, chain, false);
  const pose = bind ? {} : samplePose(p, animationId, time);
  const [hip,knee,ankle] = joints(chain).map(id => getBoneWorld(p,pose,id));
  if(!hip||!knee||!ankle)throw Error('请先显示接触链上的所有节点。');
  const cross = (ankle.x-hip.x)*(knee.y-hip.y) - (ankle.y-hip.y)*(knee.x-hip.x);
  const rotation = Math.atan2(ankle.matrix[1], ankle.matrix[0]) * 180 / Math.PI;
  return {target:{x:ankle.x,y:ankle.y}, rotation, bendSign:cross>1e-6 ? 1 : -1};
}

function checkWindow(p, a, chain, w, index) {
  checkChain(p,chain);
  if (![w.start, w.end].every(Number.isFinite) || w.start < 0 || w.end > a.duration || w.end-w.start < 1e-5)
    throw new Error('时段必须在 0 至 '+fmt(a.duration)+' 秒内，结束时间应晚于开始时间。');
  if (![w.target?.x, w.target?.y, w.rotation].every(Number.isFinite) || ![1,-1].includes(w.bendSign))
    throw new Error('请填写有效的脚踝坐标、角度和膝盖方向。');
  for (const [i,old] of windows(a).entries()) {
    if(i===index || old.bone!==chain.end) continue;
    if (old.start <= w.end+1e-7 && old.end >= w.start-1e-7)
      throw new Error('同一只脚已有 '+fmt(old.start)+' 至 '+fmt(old.end)+' 秒的接地时段，请留出间隔或直接编辑已有时段。');
    if(a.loop && ((old.start===0 && w.end===a.duration) || (w.start===0 && old.end===a.duration))) {
      const da = (((old.rotation || 0)-w.rotation)%360+540)%360-180;
      const oldBend=old.bendSign ?? legs(p).find(c=>c.end===old.bone)?.bendSign;
      if (Math.hypot(w.target.x-old.target.x,w.target.y-old.target.y)>1e-4 || Math.abs(da)>1e-4 ||
        (oldBend && oldBend!==w.bendSign))
        throw new Error('循环动作的首尾接地点、旋转和膝盖方向必须一致。');
    }
  }
  for(const other of legs(p)){
    if(other.end===chain.end) {
      if(other.upper!==chain.upper || other.lower!==chain.lower)
        throw new Error('此脚已关联其他骨链。请先移除原骨链在各个动作中的接地时段。');
    }else if (joints(other).some(id=>joints(chain).includes(id))){
      throw new Error('另一条接地骨链正在使用所选关节，请分别指定两条独立腿链。');
    }
  }
}

// Returns a replacement rig and clip. No shared bone/clip objects are mutated.
// Each window owns its bend direction. Other moves reuse the bone mapping only.
export function planContactChange(p, animationId, change) {
  const source = clipById(p, animationId);
  if (!source) throw new Error('当前动作已不存在，请重新打开。');
  const index = change.index ?? -1;
  const a = structuredClone(source);
  a.contactConstraints ??= [];
  if(!Number.isInteger(index) || index < -1 || (index !== -1 && !windows(a)[index]))
    throw new Error('找不到所选接地时段，请重新打开。');
  const rig = structuredClone(p.rig || {version:1,bakeFps:60});
  rig.chains ??= {};
  if (change.remove) {
    if(index < 0) throw new Error('请选择要移除的接地时段。');
    a.contactConstraints.splice(index,1);
  } else {
    const {chain, start, end, target, rotation, bendSign} = change;
    const w = {bone:chain.end, start,end,target:{...target},rotation,bendSign};
    checkWindow(p,a,chain,w,index);
    if(!legs({rig}).some(c=>c.end===chain.end)){
      let i=1;
      while(Object.hasOwn(rig.chains,'support_'+i)) i++;
      rig.chains['support_'+i]={upper:chain.upper,lower:chain.lower,end:chain.end,bendSign,customContact:true};
    }
    if(index < 0) a.contactConstraints.push(w); else a.contactConstraints[index]=w;
    a.contactConstraintsEnabled=true;
  }
  // Removing a constraint keeps the last baked pose track for manual edits.
  for (const [key,c] of Object.entries(rig.chains)){
    if(!c.customContact)continue;
    const inUse=p.animations.some(b=>windows(b===source?a:b).some(w=>w.bone===c.end));
    if(!inUse)delete rig.chains[key];
  }
  const chains=legs({rig}).filter(c=>windows(a).some(w=>w.bone===c.end));
  a.derivedTracks=[...new Set(chains.flatMap(joints))];
  if(!windows(a).length){
    delete a.contactBake;
    return {rig, clip:a};
  }
  if(!change.remove){
    for(const w of windows(a)){
      const chain=chains.find(c=>c.end===w.bone);
      if(!chain)throw new Error('现有接地时段缺少骨链，请先移除失效的时段。');
      checkChain(p,chain,false);
    }
  }
  if(change.remove)return {rig,clip:a};
  // Avoid repeated cloning of textures, references, and unrelated animations.
  const subset={bones:p.bones, rig, animations:[a]};
  const clip=rebakeContacts(subset,animationId).animations[0];
  return {rig,clip};
}

function preview(p,a,chain,change,time){
  checkChain(p,chain,false);
  const pose=samplePose(p,a.id,time);
  const solved=solveTwoBoneDetailed(p,pose,chain.upper,chain.lower,change.target,change.bendSign,chain.end);
  const {origin,elbow,reached}=solved;
  const pts=[origin,elbow,reached,change.target];
  const xs=pts.map(v=>v.x),ys=pts.map(v=>v.y);
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
  const scale=Math.min(136/Math.max(1,right-left),104/Math.max(1,bottom-top));
  const x=v=>fmt(82+(v.x-(left+right)/2)*scale),y=v=>fmt(64+(v.y-(top+bottom)/2)*scale);
  const color=solved.error>1?'#ea9086':'#a6c9ae';
  const nodes=[origin,elbow,reached].map((v,i)=>'<circle cx="'+x(v)+'" cy="'+y(v)+'" r="4.5" fill="'+(i===2?color:'#f2a386')+'" stroke="#262528" stroke-width="2"/>').join('');
  return '<svg viewBox="0 0 164 128" aria-label="接地骨链示意图" role="img"><path d="M0 '+y(change.target)+' H164" stroke="#57565b" stroke-dasharray="4 4"/>'+
    '<polyline points="'+[origin,elbow,reached].map(v=>x(v)+','+y(v)).join(' ')+'" fill="none" stroke="#edb091" stroke-width="3.5" stroke-linejoin="round"/>'+nodes+
    '<circle cx="'+x(change.target)+'" cy="'+y(change.target)+'" r="7.5" fill="none" stroke="'+color+'" stroke-width="1.5"/></svg>';
}

export function openRigTools({project:p,animationId,selectedBone,time,modal,closeDialog,toast,commit}) {
  const a=clipById(p,animationId);
  if(!a){toast('请先选择一个动作。',true);return;}
  const now=Math.min(Math.max(time || 0,0),a.duration);
  const list=windows(a), chainFor=end=>legs(p).find(c=>c.end===end);
  const selected=typeof selectedBone==='object'?selectedBone?.id:selectedBone;
  const current=legs(p).find(c=>joints(c).includes(selected));
  const preferred=current?.end || selected;
  const name=id=>esc(findBone(p,id)?.name || id);
  const rows=list.map((w,i)=>
    '<button class="rt-window" data-rt-index="'+i+'"><strong>'+name(w.bone)+'</strong><span>'+fmt(w.start)+' – '+fmt(w.end)+' s</span>'+
    '<i><b style="left:'+(100*w.start/a.duration)+'%;width:'+(100*(w.end-w.start)/a.duration)+'%"></b></i></button>').join('');
  const boneSelect=(id,label)=>'<label class="field"><span>'+label+'</span><select id="rt-'+id+'" class="input"><option value="">选择骨骼</option>'+
    p.bones.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.name || b.id)+(b.locked?' · 锁定':'')+'</option>').join('')+'</select></label>';
  const input=(id,label)=>'<label class="field"><span>'+label+'</span><input class="input" type="number" step="any" id="rt-'+id+'"></label>';
  modal('脚底接触 · '+a.name,
    '<div id="rt-editor">'+
    '<aside><div class="rt-count">接地时段 <span>'+list.length+'</span></div>'+
    '<button class="rt-add" data-rt-index="-1">＋ 新建时段</button>'+rows+
    (!rows?'<p>先将脚、小腿、大腿逐级绑定，再选择脚来匹配整条腿。</p>':'')+'</aside>'+
    '<div class="rt-form">'+
    '<div class="rt-line"><strong>腿部骨链</strong><button id="rt-match">按脚骨匹配父级</button></div>'+
    '<div class="rt-three">'+boneSelect('upper','大腿')+boneSelect('lower','小腿')+boneSelect('foot','脚')+'</div>'+
    '<div class="rt-line"><strong>接地时间</strong><span class="rt-clock">当前 '+fmt(now)+' / '+fmt(a.duration)+' s</span></div>'+
    '<div class="rt-time">'+input('start','开始（秒）')+input('finish','结束（秒）')+'<button class="btn secondary small" id="rt-full">整个动作</button></div>'+
    '<div class="rt-from"><button id="rt-from">当前帧作起点</button><button id="rt-until">当前帧作终点</button></div>'+
    '<div class="rt-line"><strong>脚踝目标</strong><div><button id="rt-live">取当前姿势</button><button id="rt-bind">取绑定姿势</button></div></div>'+
    '<div class="rt-target"><div class="rt-pairs">'+input('x','X（px）')+input('y','Y（px）')+input('rotation','相对绑定旋转 °')+
    '<label class="field"><span>膝盖弯曲</span><select id="rt-bend" class="input"><option value="-1">朝右</option><option value="1">朝左</option></select></label></div>'+
    '<div id="rt-preview"></div></div>'+
    '<p id="rt-note"></p><div id="rt-error" role="alert"></div></div></div>',
    '<button class="btn ghost" id="rt-delete">移除时段</button><button class="btn secondary" id="rt-cancel">取消</button><button class="btn primary" id="rt-save">应用并烘焙</button>');
  const get=id=>document.getElementById('rt-'+id);
  get('editor').closest('.modal').classList.add('rt-modal');
  const say=msg=>{get('error').textContent=msg||'';};
  // Keep internally exact timestamps and fractional pivot coordinates when
  // the user edits a different field after retiming an entire clip.
  const originals=new Map();
  const read=id=>{
    const previous=originals.get(id);
    return previous && get(id).value===previous.display ? previous.exact : get(id).valueAsNumber;
  };
  const value=(id,v)=>{
    if(typeof v==='number' && Number.isFinite(v)){
      get(id).value=fmt(v);
      originals.set(id,{display:get(id).value,exact:v});
    }else{originals.delete(id);get(id).value=v??'';}
  };
  const chain=()=>({upper:get('upper').value,lower:get('lower').value,end:get('foot').value});
  let index=-1;
  const draft=()=>({index,chain:chain(),start:read('start'),end:read('finish'),target:{x:read('x'),y:read('y')},rotation:read('rotation'),bendSign:Number(get('bend').value)});
  const match=()=>{
    const inferred=contactChainFromEnd(p,get('foot').value);
    value('upper',inferred.upper);value('lower',inferred.lower);
  };
  function update(){
    const w=draft();
    get('preview').innerHTML='';
    get('save').disabled=true;
    say('');
    try{
      if([w.start,w.end,w.target.x,w.target.y].every(Number.isFinite)){
        get('preview').innerHTML=preview(p,a,w.chain,w,Math.max(0,Math.min(a.duration,w.start)));
      }
      checkWindow(p,a,w.chain,w,index);
      get('save').disabled=false;
    }catch(error){say(error.message);}
  }
  function capture(bind){
    try {
      const c=captureContact(p,a.id,chain(),now,bind);
      value('x',c.target.x);value('y',c.target.y);
      value('rotation',c.rotation);value('bend',c.bendSign);
      update();
    }catch(error){
      get('preview').innerHTML='';
      get('save').disabled=true;
      say(error.message);
    }
  }
  function choose(i){
    const priorEnd=get('foot').value;
    index=i;
    const w=list[index];
    get('editor').querySelectorAll('[data-rt-index]').forEach(el=>el.setAttribute('aria-pressed',String(Number(el.dataset.rtIndex)===i)));
    get('delete').hidden=!w;
    get('save').textContent=w?'更新并烘焙':'添加并烘焙';
    get('note').textContent='示意图显示起始帧。应用后会开启当前动作的脚底接触，并重新计算腿脚轨道。'+(w?'移除时保留现有关键帧。':'');
    value('foot',w?.bone || priorEnd || preferred);
    match();
    if(w){
      value('start',w.start);value('finish',w.end);
      value('x',w.target.x);value('y',w.target.y);value('rotation',w.rotation??0);
      value('bend',w.bendSign ?? chainFor(w.bone)?.bendSign ?? -1);
      update();
    }else{
      value('start',now<a.duration?now:0);value('finish',a.duration);
      ['x','y','rotation'].forEach(id=>value(id,0));value('bend',-1);
      capture(false);
    }
  }
  get('editor').querySelectorAll('[data-rt-index]').forEach(el=>el.onclick=()=>choose(Number(el.dataset.rtIndex)));
  function matchAndCapture(){match();capture(false);}
  get('match').onclick=matchAndCapture;
  get('foot').onchange=matchAndCapture;
  get('editor').querySelectorAll('input,select:not(#rt-foot)').forEach(el=>el.oninput=update);
  get('full').onclick=()=>{value('start',0);value('finish',a.duration);update();};
  get('from').onclick=()=>{value('start',now);update();};
  get('until').onclick=()=>{value('finish',now);update();};
  get('live').onclick=()=>capture(false);
  get('bind').onclick=()=>capture(true);
  get('cancel').onclick=closeDialog;
  function apply(remove){
    try{
      const plan=planContactChange(p,a.id,remove?{index,remove:true}:draft());
      const label=remove?'移除接地时段':index<0?'添加接地时段':'更新接地时段';
      const ok=commit(label,next=>{
        const clipIndex=next.animations.findIndex(item=>item.id===a.id);
        if(clipIndex<0 || JSON.stringify(next.animations[clipIndex])!==JSON.stringify(a) ||
          JSON.stringify(next.rig)!==JSON.stringify(p.rig) || JSON.stringify(next.bones)!==JSON.stringify(p.bones))
          throw new Error('当前动作或骨架已改变，请重新打开接地设置。');
        next.animations[clipIndex]=plan.clip;
        next.rig=plan.rig;
      });
      if(ok){closeDialog();toast(remove?'已移除时段，保留烘焙关键帧':'已烘焙脚底接触，可撤销');}
      else say('修改未写入，请检查工程提示。');
    }catch(error){say(error.message);}
  }
  get('save').onclick=()=>apply(false);
  get('delete').onclick=()=>apply(true);
  const atTime=list.findIndex(w=>w.bone===preferred && w.start<=now && w.end>=now);
  const first=list.findIndex(w=>w.bone===preferred);
  const any=list.findIndex(w=>w.start<=now && w.end>=now);
  choose(atTime>=0?atTime:first>=0?first:any>=0?any:list.length?0:-1);
}

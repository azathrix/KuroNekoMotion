import {validateProject,poseFields,keyedFields} from './engine.js';
import {copyScene} from './scene-copy.js';
import {sampleTarget} from './kinematics.js';
import {rebakeContacts} from './kinematics.js';
import {assertEditableNode,assertEditableLayer,assertCanRetime} from './scene-guards.js';
import {EASING_TYPES,validCurve,sliceEasing} from './easing.js';
import {writeFxKey} from './fx-keys.js';
import {mixFxValue} from './fx-render.js';
import {guardCuts as splitValues,retimePropertyTracks} from './property-timing.js';
import {retimeMeshMotion} from './mesh-motion.js';
import {retimeClipTracks,rebuildTimedInstances} from './clip-track.js';

// Match keys using engine precision, never the rounded time shown in the UI.
export const TIMING_EPS = 1e-5;
const sameTime = (a,b) => Math.abs(a-b) < TIMING_EPS;
const clean = t => Math.round(t*1e12)/1e12;
const byTime = (a,b) => a.time-b.time;
const nodeChannels=['sx','sy','opacity'];
const check = (ok,message) => { if (!ok) throw new Error(message); };
const easingOK = value => EASING_TYPES.includes(value);

/** Map a time in the original clip to the stretched clip. All units are seconds.
 * duration is the new length of [start,end], not the new length of the clip.
 */
export function mapTime(time,start,end,duration) {
  if (time<=start || Math.abs(duration-(end-start))<1e-12) return time;
  return clean(time>=end ? time+(duration-(end-start)) : start+(time-start)*duration/(end-start));
}

function boundedTime(time,length) {
  check(Number.isFinite(time) && time>=-1e-9 && time<=length+1e-9,'关键帧超出动作范围，请调整时间。');
  return Math.max(0,Math.min(length,time));
}

export function automaticBones(project,clip) {
  const automated = new Set();
  if (clip.contactConstraintsEnabled===false) return automated;
  for (const window of clip.contactConstraints||[]) {
    automated.add(window.bone);
    for (const chain of Object.values(project.rig?.chains||{})) {
      if (chain.end===window.bone) {
        automated.add(chain.upper);
        automated.add(chain.lower);
      }
    }
  }
  return automated;
}

export function evenTimes(keys){
  const times=[...new Set(keys.map(k=>k.time))].sort((a,b)=>a-b);
  check(times.length>=3,'请选中至少三个不同时间的关键帧。');
  const step=(times.at(-1)-times[0])/(times.length-1);
  check(Number.isFinite(step)&&step>=TIMING_EPS,'时间间隔过小。');
  return new Map(times.map((t,i)=>[t,i&&i<times.length-1?clean(times[0]+i*step):t]));
}

// Remove all sources first so a selection can move through its own keys.
// Only coalesce arithmetic roundoff, never distinct samples in one display frame.
function changeFields(track,refs,cmd,duration,spacing,id){
  function groupKeys(keys,stamp){
    const groups=new Map();
    for(const key of keys){
      const t=stamp(key.time);
      if(!groups.has(t))groups.set(t,[]);
      groups.get(t).push(key);
    }
    return groups;
  }
  const source=groupKeys(track,t=>t),pending=[];
  const authored=new Set(track.flatMap(keyedFields));
  function split(key){
    if(key.channels)return;
    // Old poses supply neutral samples for missing values between other poses.
    key.channels=poseFields.filter(field=>authored.has(field));
    for(const f of key.channels)key[f]??=nodeChannels.includes(f)?1:0;
  }
  for(const ref of refs){
    const matches=(source.get(ref.time)||[]).filter(key=>!ref.field||keyedFields(key).includes(ref.field));
    if(cmd.type!=='paste')check(matches.length<=1,'同一时间存在多个匹配键，请按单独通道选择。');
    const key=cmd.type==='paste'?ref:matches[0];
    check(key,'所选通道的关键帧已改变，请重新选择。');
    const fields=ref.field?[ref.field]:[...keyedFields(key)];
    check(fields.every(f=>poseFields.includes(f)&&keyedFields(key).includes(f)),'选中帧没有此属性。');
    if(cmd.type!=='paste')split(key);
    for(const field of fields){
      if(cmd.type==='ease'){
        (key.fieldEasing??={})[field]={easing:cmd.easing,...(cmd.curve?{curve:[...cmd.curve]}:{})};
        continue;
      }
      if(cmd.type!=='delete'){
        const time=cmd.type==='paste'?ref.time:boundedTime(spacing?spacing.get(ref.time):ref.time+cmd.delta,duration);
        const mode=key.fieldEasing?.[field]||key;
        pending.push({time,field,value:key[field],ease:{easing:mode.easing??'linear',...(mode.easing==='bezier'?{curve:[...mode.curve]}:{})}});
      }
      if(cmd.type!=='paste'){
        key.channels=key.channels.filter(f=>f!==field);
        delete key[field];
        if(key.fieldEasing)delete key.fieldEasing[field];
      }
    }
  }
  const result=track.filter(k=>k.channels?.length!==0);
  const byTimeKey=groupKeys(result,clean);
  for(const {time,field,value,ease} of pending){
    const at=byTimeKey.get(clean(time))||[];
    let dest=at[0];
    if(!dest){
      dest={time,channels:[]};result.push(dest);at.push(dest);byTimeKey.set(clean(time),at);
    }
    check(!at.some(k=>keyedFields(k).includes(field)),`「${id}」在 ${+time.toFixed(8)} s 已有 ${field} 键，未移动或覆盖任何键。`);
    split(dest);
    if(!dest.channels.includes(field))dest.channels.push(field);
    dest[field]=value;(dest.fieldEasing??={})[field]=ease;
  }
  return result.sort(byTime);
}

// Detailed lanes identify their owner and property/layer separately. Never
// resolve an arbitrary user-provided path into the document.
export function detailKeys(clip,{kind,boneId,target}){
  switch(kind){
    case 'fx':{
      const [scope,field]=JSON.parse(target);
      return clip.fxKeys?.[scope]?.[field];
    }
    case 'ik':return clip.ikTargets?.[boneId]?.keys;
    case 'property':return clip.propertyTracks?.[boneId]?.[target];
    case 'material':return clip.materials?.[target];
    case 'deform':return clip.meshMotion?.deform?.[target];
    case 'wardrobe':return clip.wardrobe;
    case 'order':return clip.meshMotion?.order;
    case 'event':return clip.events;
  }
}

function assertFxOwner(project,{boneId,target}){
  const [scope,field]=JSON.parse(target);
  const node=assertEditableNode(project,boneId);
  const item=scope.startsWith('layer:')?assertEditableLayer(project,scope.slice(6)):scope==='node:'+boneId?node:null;
  check(node&&item&&(item===node||item.bone===boneId)&&!item.locked&&!node.locked,'材质所属节点已改变或被锁定。');
  return {scope,field};
}

function moveDetails(project,clip,refs,delta,bones){
  const edits=new Map();
  for(const ref of refs){
    const {boneId,kind,target}=ref,keys=detailKeys(clip,ref);
    check(Array.isArray(keys),'子轨道已改变，请重新选择。');
    if(kind==='fx')assertFxOwner(project,ref);
    if(kind==='material'||kind==='deform'){
      const layer=assertEditableLayer(project,target);
      check(layer&&layer.bone===boneId&&!layer.locked,'图片已锁定或所属节点已改变。');
    }
    if(!['wardrobe','order','event'].includes(kind)){
      const node=assertEditableNode(project,bones.get(boneId));
      check(node&&!node.locked,'该节点已锁定或不存在。');
      if(kind==='ik')check(!bones.get(clip.ikTargets[boneId].upper)?.locked,'IK 上级骨骼已锁定。');
    }
    if(!edits.has(keys))edits.set(keys,{kind,byTime:new Map(),moving:new Set()});
    const edit=edits.get(keys);
    if(!edit.byTime.size)for(const k of keys){
      const timeKey=kind==='event'?JSON.stringify([k.time,k.name]):k.time;
      edit.byTime.set(timeKey,edit.byTime.has(timeKey)?null:k);
    }
    const key=edit.byTime.get(kind==='event'?JSON.stringify([ref.time,target]):ref.time);
    check(key,'键不存在或同名事件重叠，请重新选择。');
    edit.moving.add(key);
  }
  for(const [keys,{kind,moving}] of edits){
    const occupied=new Map();
    for(const key of keys){
      if(moving.has(key))key.time=boundedTime(key.time+delta,clip.duration);
      const name=kind==='event'?key.name:'';
      if(!occupied.has(name))occupied.set(name,new Map());
      const times=occupied.get(name),at=clean(key.time),old=times.get(at);
      check(!old||!moving.has(old)&&!moving.has(key),`目标 ${+at.toFixed(8)} s 已有关键帧，整组选区保留原位。`);
      times.set(at,key);
    }
    keys.sort(byTime);
  }
}

function changeKeys(project,clip,cmd,bones,automated) {
  check(Array.isArray(cmd.keys) && cmd.keys.length,'请先选择关键帧。');
  const spacing=cmd.type==='space'?evenTimes(cmd.keys):null;
  if(cmd.type==='move') check(Number.isFinite(cmd.delta),'移动时间无效。');
  if(cmd.type==='ease') {
    check(easingOK(cmd.easing),'请选择有效的关键帧插值。');
    check(cmd.easing==='bezier'?validCurve(cmd.curve):cmd.curve===undefined,'贝塞尔曲线需要四个 0 到 1 之间的控制点值。');
  }
  const groups=new Map(),details=cmd.keys.filter(ref=>ref?.kind&&ref.layerId===undefined);
  if(details.length){
    if(cmd.type==='move')moveDetails(project,clip,details,cmd.delta,bones);
    else for(const ref of details){
      check(ref.kind==='fx'&&['delete','paste','ease'].includes(cmd.type),'所选子轨道只支持移帧。');
      const {scope,field}=assertFxOwner(project,ref);
      const time=boundedTime(ref.time,clip.duration);
      const key=detailKeys(clip,ref)?.find(k=>Math.abs(k.time-time)<1e-6);
      if(cmd.type==='paste'){
        check(!key,'目标已有材质键，已取消整组粘贴。');
        writeFxKey(clip,scope,field,time,ref.value,ref);
      }else{
        check(key,'材质键已改变，请重新选择。');
        writeFxKey(clip,scope,field,time,cmd.type==='delete'?null:key.value,cmd);
      }
    }
  }
  for(const ref of cmd.keys) {
    if(ref?.kind&&ref.layerId===undefined)continue;
    if(ref?.layerId!==undefined){
      const layer=typeof ref.layerId==='string'&&assertEditableLayer(project,ref.layerId);
      check(layer&&!layer.skin&&!layer.surface&&!layer.carrier,'请选择普通图片图层。');
      check(ref.boneId===undefined||ref.boneId===layer.bone,'图片所属节点已改变，请重新选择。');
      check(!layer.locked&&!bones.get(layer.bone)?.locked,'所选图片或节点已锁定。');
      check(cmd.type!=='ease','图片关键帧会保持到下一帧，不支持连续插值。');
      // Layer IDs and bone IDs may be identical. Keep separate groups so a
      // mixed selection never overwrites transform data with a texture ID.
      if(!groups.has(layer))groups.set(layer,[]);
      groups.get(layer).push({...ref,time:boundedTime(ref.time,clip.duration)});
      continue;
    }
    const id=ref?.boneId, bone=bones.get(id);
    check(bone,'选中的骨骼不存在。');
    assertEditableNode(project,bone);
    check(!bone.locked,'所选骨骼已锁定，无法批量修改。');
    check(!automated.has(id),'所选腿脚由接地约束控制，请先关闭“保持脚底接触”。');
    const time=boundedTime(ref.time,clip.duration);
    if(!groups.has(id)) groups.set(id,[]);
    groups.get(id).push({...ref,time});
  }
  clip.tracks??={};
  for(const [target,refs] of groups) {
    const image=typeof target==='object',id=image?target.id:target;
    const tracks=image?(clip.imageTracks??={}):clip.tracks;
    const track=Object.hasOwn(tracks,id)?tracks[id]:[];
    if(!image&&refs.some(ref=>ref.field)){
      const result=changeFields(track,refs,cmd,clip.duration,spacing,id);
      if(result.length)tracks[id]=result;else delete tracks[id];
      continue;
    }
    const selected=new Set(), additions=[],destinations=new Map();
    const byTimeExact=refs.length>1?new Map(track.map(k=>[k.time,k])):null;
    for(const ref of refs) {
      const existing=(byTimeExact?byTimeExact.get(ref.time):track.find(k=>k.time===ref.time)) || track.find(k=>sameTime(k.time,ref.time));
      if(cmd.type==='paste') {
        if(image){
          const {layerId,boneId,kind,...key}=ref;
          const time=existing?.time??key.time;
          check(!additions.some(k=>sameTime(k.time,time)),'同一条轨道有重复的粘贴时间。');
          if(existing)selected.add(existing);
          additions.push({...copyScene(key),time});
          continue;
        }
        const {rotation=0,x=0,y=0,easing='smooth'}=ref;
        check([rotation,x,y].every(Number.isFinite) && easingOK(easing),'粘贴数据中有无效的位移、旋转或插值。');
        check(easing==='bezier'?validCurve(ref.curve):ref.curve===undefined,'粘贴数据中有无效的贝塞尔曲线。');
        const time=existing?.time??ref.time;
        check(!additions.some(k=>sameTime(k.time,time)),'同一条轨道有重复的粘贴时间。');
        if(existing) selected.add(existing);
        const next={time,rotation,x,y,easing};
        if(ref.channels)next.channels=[...ref.channels];
        if(ref.fieldEasing)next.fieldEasing=copyScene(ref.fieldEasing);
        if(easing==='bezier')next.curve=[...ref.curve];
        for(const channel of nodeChannels) {
          if(ref[channel]!==undefined) next[channel]=ref[channel];
          else if(existing?.[channel]!==undefined) next[channel]=existing[channel];
        }
        additions.push(next);
      } else {
        check(existing,'所选的关键帧已改变，请重新选择。');
        if(spacing)destinations.set(existing,spacing.get(ref.time));
        selected.add(existing);
      }
    }
    if(cmd.type==='ease') {
      for(const key of selected) {
        if(cmd.field){
          check(keyedFields(key).includes(cmd.field),'选中帧没有此属性。');
          key.channels??=keyedFields(key);
          (key.fieldEasing??={})[cmd.field]={easing:cmd.easing,...(cmd.curve?{curve:[...cmd.curve]}:{})};
          continue;
        }
        delete key.fieldEasing;
        key.easing=cmd.easing;
        if(cmd.easing==='bezier')key.curve=[...cmd.curve];else delete key.curve;
      }
      continue;
    }
    const others=track.filter(key=>!selected.has(key));
    if(cmd.type==='move'||spacing) {
      // Both lists are in time order. Advance once even for a large marquee.
      let cursor=0;
      for(const key of track) {
        if(!selected.has(key))continue;
        const time=boundedTime(spacing?destinations.get(key):clean(key.time+cmd.delta),clip.duration);
        while(cursor<others.length&&others[cursor].time<time&&!sameTime(others[cursor].time,time))cursor++;
        check(cursor===others.length||!sameTime(others[cursor].time,time),`「${id}」在 ${+time.toFixed(5)} s 已有未选中的关键帧，请换一个时间。`);
        additions.push({...key,time});
      }
    }
    const result=others.concat(additions).sort(byTime);
    if(result.length) Object.defineProperty(tracks,id,{value:result,writable:true,enumerable:true,configurable:true});
    else delete tracks[id];
  }
  if(clip.imageTracks&&!Object.keys(clip.imageTracks).length)delete clip.imageTracks;
  // Authored arm edits do not change leg placement. Avoid rewriting unrelated
  // baked tracks or adding new samples there when no leg ancestor was touched.
  for(const id of automated) {
    let cursor=bones.get(id)?.parent;
    while(cursor) {
      if(groups.has(cursor)) return true;
      cursor=bones.get(cursor)?.parent;
    }
  }
  return false;
}

// Insert exact guards where a retimed interval cuts an interpolation span.
// Smoothstep restrictions become equivalent cubic curves. Step spans remain
// discontinuous; bezier spans are split with de Casteljau, never sampled away.
export function guardCuts(track,clip,start,end) {
  if(track.length<2 || (start===0 && end===clip.duration)) return;
  if(track.some(k=>k.channels)){
    const merged=new Map();
    for(const f of poseFields){
      if(!track.some(k=>keyedFields(k).includes(f)))continue;
      const lane=track.filter(k=>!k.channels||k.channels.includes(f)).map(k=>{
        const e=k.fieldEasing?.[f]||k;
        return {time:k.time,[f]:k[f]??(nodeChannels.includes(f)?1:0),easing:e.easing||'linear',...(e.curve?{curve:e.curve}:{})};
      });
      guardCuts(lane,clip,start,end);
      for(const k of lane){
        const time=clean(k.time),point=merged.get(time)||{time,channels:[],fieldEasing:{}};
        point.channels.push(f);point[f]=k[f];point.fieldEasing[f]={easing:k.easing,...(k.curve?{curve:k.curve}:{})};merged.set(time,point);
      }
    }
    track.length=0;for(const point of [...merged.values()].sort(byTime))track.push(point);return;
  }
  const extra=[], D=clip.duration;
  for(let i=0;i<track.length;i++) {
    const left=track[i], wraps=i===track.length-1;
    if(wraps && !clip.loop) break;
    const right=wraps?track[0]:track[i+1], stop=right.time+(wraps?D:0), span=stop-left.time;
    if(span<2*TIMING_EPS) continue;
    const cuts=[...new Set((wraps?[start,end,start+D,end+D]:[start,end])
      .filter(t=>t>left.time+TIMING_EPS && t<stop-TIMING_EPS))].sort((a,b)=>a-b);
    if(!cuts.length) continue;
    const x=left.x??0, y=left.y??0, r=left.rotation??0;
    const dx=(right.x??0)-x, dy=(right.y??0)-y;
    const dr=((((right.rotation??0)-r+180)%360)+360)%360-180;
    const extraChannels=nodeChannels.filter(k=>left[k]!==undefined || right[k]!==undefined);
    const range=extraChannels.reduce((v,k)=>Math.max(v,Math.abs((left[k]??1)-(right[k]??1))),0);
    if(!dx && !dy && !dr && !range) continue;
    const original={...left,...(left.curve?{curve:[...left.curve]}:{})};
    const bounds=[left.time,...cuts,stop];
    for(let j=0;j<bounds.length-1;j++) {
      const pieces=sliceEasing(original,(bounds[j]-left.time)/span,(bounds[j+1]-left.time)/span);
      for(const piece of pieces) {
        const t=left.time+span*piece.start;
        const key=j===0&&piece===pieces[0]?left:{time:t>D?t-D:t,rotation:r+dr*piece.from,x:x+dx*piece.from,y:y+dy*piece.from};
        if(key!==left)for(const k of extraChannels) {
          const from=original[k]??1,to=right[k]??1;
          key[k]=from+(to-from)*piece.from;
        }
        key.easing=piece.easing;
        if(piece.curve)key.curve=[...piece.curve];else delete key.curve;
        if(key!==left)extra.push(key);
      }
    }
  }
  if(extra.length) {track.push(...extra);track.sort(byTime);}
}

function stretch(project,clip,cmd,bones) {
  const {start,end,duration}=cmd;
  check([start,end,duration].every(Number.isFinite) && start>=0 && end<=clip.duration+1e-9
    && end-start>=TIMING_EPS && duration>=TIMING_EPS,'请设置有效区间，起点应早于终点，区间新时长必须大于零。');
  const remap=t=>mapTime(t,start,end,duration), length=remap(clip.duration);
  check(length>=.1 && length<=30,'调整后的动作总时长必须在 0.1 到 30 秒之间。');
  if(Math.abs(length-clip.duration)<1e-12) return false;
  retimeClipTracks(project,clip,remap,cmd);
  const propertyTracks=retimePropertyTracks(clip,{start,end,mapTime:remap},bones);
  for(const target of Object.values(clip.ikTargets||{})){
    const times=[...new Set([...target.keys.map(k=>k.time),start,end])].sort((a,b)=>a-b);
    target.keys=times.map(t=>({...sampleTarget(target.keys,t),time:remap(t)}));
  }
  for(const layer of project.layers){
    const keys=clip.imageTracks?.[layer.id];
    if(!keys?.length||layer.instanceOwner)continue;
    if(layer.locked||bones.get(layer.bone)?.locked)check(!keys.some(k=>k.time>start),'区间涉及锁定的图片关键帧，请先解锁对应图层和节点。');
    for(const key of keys)key.time=remap(key.time);
  }
  for(const [target,fields] of Object.entries(clip.fxKeys||{})){
    const layer=target.startsWith('layer:')?project.layers.find(l=>l.id===target.slice(6)):null;
    const node=bones.get(layer?.bone??target.slice(5));
    for(const lane of Object.values(fields)){
      if(!lane.some(k=>k.time>start))continue;
      check(!layer?.locked&&!node?.locked,'区间涉及锁定的特效材质关键帧，请先解锁。');
      // Material sampling holds the endpoints even when the action loops.
      splitValues(lane,{duration:clip.duration,loop:false},start,end,mixFxValue);
      for(const key of lane)key.time=remap(key.time);
    }
  }
  retimeMeshMotion(clip,remap,[start,end]);
  for(const [id,windows] of Object.entries(clip.effects||{})) {
    if(bones.get(id)?.locked)check(!windows.some(w=>w.start>start||w.end>start||(w.cutoff??clip.duration)>start),'区间涉及锁定的特效时段，请先解锁对应节点。');
    for(const window of windows){
      window.start=remap(window.start);window.end=remap(window.end);
      if(window.cutoff!==undefined)window.cutoff=remap(window.cutoff);
    }
  }
  for(const [id,track] of Object.entries(clip.tracks||{})) {
    if (bones.get(id)?.locked) {
      check(!track.some(key=>key.time>start) && !(clip.loop&&track.length>1),'区间涉及锁定的关键帧，请先解锁对应轨道。');
      continue;
    }
    guardCuts(track,clip,start,end);
    for(const key of track) key.time=remap(key.time);
    for(let i=1;i<track.length;i++) {
      check(track[i].time>track[i-1].time,'区间压缩造成关键帧重叠，请增加时长。');
    }
  }
  for(const marker of [...(clip.events||[]),...(clip.phases||[])]) marker.time=remap(marker.time);
  for(const contact of clip.contactConstraints||[]) {
    contact.start=remap(contact.start);
    contact.end=remap(contact.end);
  }
  clip.duration=length;
  if(propertyTracks!==undefined)clip.propertyTracks=propertyTracks;
  return true;
}

/** Atomic multi-track edit. Only the requested animation is affected. */
// The controller owns a validated revision and validates the detached clip
// during prepareRecording. Do not reuse it for retiming or linked scenes.
export function moveRecordedKeys(project,animationId,cmd,controller){
  if(cmd.type!=='move'||!cmd.keys?.length||cmd.keys.some(k=>k.kind||k.layerId!=null)||
     !controller?.historySnapshot?.())return null;
  const source=project.animations.find(a=>a.id===animationId);
  if(!source||automaticBones(project,source).size)return null;
  const clip=copyScene(source);
  const next={...project,animations:project.animations.map(a=>a===source?clip:a)};
  changeKeys(next,clip,cmd,new Map(next.bones.map(b=>[b.id,b])),new Set());
  return controller.prepareRecording(next,animationId)?next:null;
}

export function editTiming(project,animationId,cmd) {
  const result=copyScene(project);
  const clip=result?.animations?.find(a=>a.id===animationId);
  check(clip,'找不到要编辑的动作。');
  check(!validateProject(result).length,'原工程数据不完整，请先检查动作和骨骼。');
  check(['stretch','move','space','delete','paste','ease'].includes(cmd?.type),'不支持该时间轴操作。');
  const bones=new Map(result.bones.map(b=>[b.id,b])), automated=automaticBones(result,clip);
  if(cmd.type==='stretch'&&Math.abs(cmd.duration-(cmd.end-cmd.start))>1e-12)assertCanRetime(result);
  const needsBake=cmd.type==='stretch'?stretch(result,clip,cmd,bones):changeKeys(result,clip,cmd,bones,automated);
  if(cmd.type==='stretch'&&needsBake)rebuildTimedInstances(result);
  const output=needsBake && automated.size?rebakeContacts(result,animationId):result;
  check(!validateProject(output).length,'时间轴修改未通过工程校验，已保留原动作。');
  return output;
}

export function requiresContactBake(p,clip,edits){
  if(!clip?.contactConstraints?.length||clip.contactConstraintsEnabled===false)return false;
  const affected=new Set(),nodes=new Map(p.bones.map(n=>[n.id,n]));
  for(const end of automaticBones(p,clip)){
    for(let n=nodes.get(end);n&&!affected.has(n.id);n=nodes.get(n.parent))affected.add(n.id);
  }
  return edits.some(e=>e.animationId===clip.id&&(e.type!=='set_key'||!(e.key??e).channels||
    affected.has(e.boneId)&&(e.key??e).channels.some(field=>field!=='opacity')));
}

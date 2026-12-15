import {arcChannels} from './fx-render.js';
import {getPropertyDescriptor} from './property-registry.js';
import {groups as fxFields} from './fx-material-desk.js';
import {orderedNodes} from './asset-model.js';

// The timeline uses scene order, but never shares selection or fold state with
// the scene tree. A pinned node moves its own lanes, not its entire subtree.
export function timelineRows(project,eligible,{folded,fixed,searching=false,revealId=null}){
  const rows=orderedNodes(project),matches=new Set(eligible.map(n=>n.id));
  if(revealId)matches.add(revealId);
  const ancestors=new Set(),forceOpen=new Set();
  for(let i=rows.length-1;i>=0;i--){
    const {node:{id},parentId}=rows[i];
    if(!parentId)continue;
    if(matches.has(id)||ancestors.has(id))ancestors.add(parentId);
    if(id===revealId||forceOpen.has(id))forceOpen.add(parentId);
  }
  const hidden=new Set(),head=new Map(),body=[];
  for(const {node,depth,parentId} of rows){
    const id=node.id,folder=ancestors.has(id),contextOnly=!matches.has(id);
    if(contextOnly&&!folder)continue;
    const closed=folder&&folded.has(id)&&!searching&&!forceOpen.has(id);
    if(closed||hidden.has(parentId))hidden.add(id);
    const item={node,depth,folder,closed,contextOnly};
    if(!contextOnly&&fixed.has(id))head.set(id,{...item,fixed:true,depth:0});
    else if(!hidden.has(parentId))body.push(item);
  }
  return [...Array.from(fixed,id=>head.get(id)).filter(Boolean),...body];
}

export function trackPreferences(grid){
  const ids=value=>new Set(Array.isArray(value)?value.filter(id=>typeof id==='string'):[]);
  return {fixed:ids(grid?.fixed),folded:ids(grid?.folded),keyed:grid?.keyed===true};
}

// The range is in seconds and includes the endpoints. Lanes are data rows,
// including rows outside the window where there are no key buttons.
export function laneRef(lane,time){
  const {boneId,layerId,kind,target,field}=lane;
  if(field)return {boneId,time,field};
  if(kind)return {boneId,time,kind,target};
  return layerId?{boneId,layerId,time}:{boneId,time};
}
export function rangeKeys(lanes,range){
  const result=[];
  for(const lane of lanes){
    const {keys,locked,field}=lane;
    if(locked||field)continue;
    for(const {time} of keys){
      if(range&&(time<range.start-1e-9||time>range.end+1e-9))continue;
      result.push(laneRef(lane,time));
    }
  }
  return result;
}

// Authored key arrays are sorted. Preserve original indices and distinguish
// subframes when rendering or hit testing a small slice of a dense lane.
export function firstKeyAt(keys,time){
  let lo=0,hi=keys.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(keys[mid].time<time)lo=mid+1;else hi=mid;
  }
  return lo;
}

export function keySlice(keys,view,exposure=false){
  if(!view)return keys.map((key,i)=>[key,i]);
  function indices(start,end){
    return [Math.max(0,firstKeyAt(keys,start)-(exposure?1:0)),firstKeyAt(keys,end)];
  }
  const [first,last]=indices(view.start,view.end);
  if(!view.shift)return keys.slice(first,last).map((key,i)=>[key,i+first]);
  // A selected key can be visible at its preview time after its original
  // time has scrolled away. Keep both local slices without mounting the gap.
  const [from,to]=indices(view.start-view.shift,view.end-view.shift);
  const result=[];
  function add(start,end){for(let i=start;i<end;i++)result.push([keys[i],i]);}
  if(from<first)add(from,Math.min(first,to));
  add(first,last);
  if(to>last)add(Math.max(from,last),to);
  return result;
}

// Screen positions are recomputed from the pointer and the scroll offsets.
// Test the thumbnail near its start, never the far end of a long exposure.
export function boxKeys(rows,{left,right,top,bottom,width,duration},add){
  const px=width/duration;
  for(const {lane,y,height} of rows){
    if(y>bottom)break;
    if(lane.locked||y+height<top)continue;
    const {keys,layerId}=lane;
    // Use the same time order as drawing, even if no buttons are mounted
    // for this lane or interval.
    for(let i=firstKeyAt(keys,(left-14)/px);i<keys.length;i++){
      const key=keys[i],x=key.time*px;
      if(x>right+3)break;
      if(x<left-14)continue;
      const cx=layerId?x+(key.time===duration?-2.5:Math.min(14,((keys[i+1]?.time??duration)-key.time)*px/2)):x;
      if(cx<left-1e-8||cx>right+1e-8)continue;
      const cy=y+height*(lane.keyY?.(key)??.5);
      if(cy>=top&&cy<=bottom)add(lane,key.time);
    }
  }
}

const fxNames=new Map(fxFields.flatMap(([group,fields])=>fields.map(([id,name])=>[id,group+' · '+name])));
export function fxTrackName(field){return Object.hasOwn(arcChannels,field)?'弧面 · '+arcChannels[field][0]:fxNames.get(field)??field;}

// Node tracks and clip-wide tracks share one index for filtering and navigation.
// Keep references to authored arrays so nearby subframes remain distinguishable.
export function detailTracks(scene,clip){
  const groups=new Map(),starts=new Map();
  function add(boneId,kind,label,keys,target=''){
    if(!keys?.length)return;
    if(!groups.has(boneId))groups.set(boneId,[]);
    groups.get(boneId).push({boneId,kind,label,keys,target});
  }
  function materialTracks(owner,scope,name){
    for(const [field,keys] of Object.entries(clip.fxKeys?.[scope]||{})){
      add(owner,'fx',fxTrackName(field)+(name?' · '+name:''),keys,JSON.stringify([scope,field]));
    }
  }
  for(const node of scene.bones){
    materialTracks(node.id,'node:'+node.id);
    const id=node.id;
    add(id,'ik','IK 目标',clip.ikTargets?.[id]?.keys);
    for(const [field,keys] of Object.entries(clip.propertyTracks?.[id]||{})){
      add(id,'property',getPropertyDescriptor(field,node)?.label||field,keys,field);
    }
    const times=clip.clipTracks?.[id]?.map(s=>s.start)||[];
    const binding=node.sceneInstance?.bindings?.[clip.id];
    if(!times.length&&binding)times.push(binding.at);
    if(times.length)starts.set(id,times);
  }
  for(const {id,bone,name} of scene.layers||[]){
    materialTracks(bone,'layer:'+id,name);
    add(bone,'material','材质 · '+(name||id),clip.materials?.[id],id);
    add(bone,'deform','变形 · '+(name||id),clip.meshMotion?.deform?.[id],id);
  }
  add('','wardrobe','动作 · 换装',clip.wardrobe);
  add('','order','动作 · 层序',clip.meshMotion?.order);
  return {groups,starts};
}

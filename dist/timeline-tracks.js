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
export function rangeKeys(lanes,range){
  const result=[];
  for(const {keys,locked,boneId,layerId} of lanes){
    if(locked)continue;
    for(const {time} of keys){
      if(range&&(time<range.start-1e-9||time>range.end+1e-9))continue;
      result.push(layerId?{boneId,layerId,time}:{boneId,time});
    }
  }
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
    for(let i=0;i<keys.length;i++){
      const key=keys[i],x=key.time*px;
      if(x>right+3)break;
      if(x<left-14)continue;
      const cx=layerId?x+(key.time===duration?-2.5:Math.min(14,((keys[i+1]?.time??duration)-key.time)*px/2)):x;
      if(cx<left||cx>right)continue;
      const cy=y+height*(lane.keyY?.(key)??.5);
      if(cy>=top&&cy<=bottom)add(lane,key.time);
    }
  }
}

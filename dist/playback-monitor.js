import {instanceSource,playbackTracks,resolveInstanceClipState} from './clip-track.js';

// Read the renderer's clocks. A scrub or a repaint must never emit markers.
export function inspectClips(scene,clip,time,runtime=null){
  const rows=[];
  function visit(p,a,t,clock,path,owner){
    if(path.length>=8)return;
    for(const [id,segments] of Object.entries(playbackTracks(p,a,true)||{})){
      if(!segments.length)continue;
      const child=instanceSource(p,id),node=p.bones.find(n=>n.id===id);
      const state=resolveInstanceClipState(segments,child,t,{runtime:clock,instanceId:id});
      const seg=state?.segment||segments[0],route=[...path,node?.name||id];
      const target=owner||{nodeId:id,clipId:a.id,segmentId:seg.fixed?undefined:seg.id,time:seg.start};
      rows.push({target,path:route.join(' / '),id,action:state?.childClip?.name||seg.sourceClip,time:state?.childTime??0,
        mode:seg.mode,live:!!state?.independentLive,cycle:state?.cycle||0,speed:seg.speed,offset:seg.offset||0,
        status:!child?'缺少来源':!state?.segment?'未开始':state.active?'播放中':state.visible?'保持':'已结束'});
      if(state?.visible&&child)visit(child,state.childClip,state.childTime,clock?.child(id),route,target);
    }
  }
  visit(scene,clip,time,runtime,[],null);return rows;
}

export function createPlaybackMonitor(host,jump){
  let project,events=[],last,scheduled;
  const summary=document.createElement('p'),tracks=document.createElement('div'),markers=document.createElement('div');
  const title=document.createElement('h4');title.textContent='最近事件';
  const clear=document.createElement('button');clear.className='btn ghost small';clear.textContent='清空';
  title.append(clear);host.append(summary,tracks,title,markers);
  const format=t=>t.toFixed(3)+' s';
  function nodes(container,items,text){
    while(container.children.length>items.length)container.lastChild.remove();
    items.forEach((item,i)=>{
      let el=container.children[i];
      if(!el){el=document.createElement('button');el.className='monitor-item';container.append(el);}
      el.textContent=text(item);el.onclick=()=>jump(item.target);
    });
  }
  function render(){
    clearTimeout(scheduled);scheduled=null;if(host.hidden||!last)return;
    const {scene,clip,time,runtime,particles,ribbons}=last;
    summary.textContent=`${clip.name} · ${format(time)}　粒子 ${particles}　拖尾 ${ribbons}`;
    nodes(tracks,inspectClips(scene,clip,time,runtime),r=>`${r.path} [${r.id}] · ${r.action}\n${format(r.time)} · ${r.mode==='independent'?r.live?'独立':'独立预览':'同步'} · ${r.speed}× · 偏移 ${r.offset} s · 第 ${r.cycle+1} 轮 · ${r.status}`);
    nodes(markers,events,e=>`${e.name} · ${format(e.time)} · ${e.animationId}\n${e.path.map(x=>x.instanceId+' / '+x.segmentId).join(' › ')||'父动作'} · 第 ${e.cycle+1} 轮`);
  }
  clear.onclick=()=>{events=[];render();};
  function bind(scene){if(scene!==project){project=scene;events=[];}}
  return {render,event(scene,clip,event){
    bind(scene);const first=event.path[0];
    events.unshift({...event,target:{clipId:clip.id,time:event.time,nodeId:first?.instanceId,segmentId:first?.segmentId==='binding'?undefined:first?.segmentId}});
    if(events.length>50)events.pop();
  },update(scene,clip,time,runtime,result){
    bind(scene);last={scene,clip,time,runtime,particles:result.particlesDrawn??result.effects?.particles?.length??0,ribbons:result.ribbonsDrawn??result.effects?.ribbons?.length??0};
    if(!host.hidden&&!scheduled)scheduled=setTimeout(render,70);
  }};
}

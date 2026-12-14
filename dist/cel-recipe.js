// Read only the controls that the built-in graph knows. Neither paths nor
// arbitrary ComfyUI nodes from a shared recipe are executed.
export function readRecipe({graph,config}){
  function require(ok){if(!ok)throw Error('不是受支持的 H3 配方。请核对画幅、种子、首尾帧和姿势图。');}
  require(graph&&Array.isArray(config)&&config.length>=6);
  const [w,h,x,y,frames,seed]=config;
  const video=graph[7]?.inputs;
  require([w,h,x,y,frames,seed].every(Number.isInteger)&&[w,h].every(v=>v>=32&&v<=2048&&v%32===0)
    &&x>=0&&x<=w&&y>=0&&y<=h&&seed>=0&&seed<=2147483647&&frames>=22&&frames<=124&&(frames-5)%17===0);
  require(graph[7]?.class_type==='MiniMaxH3ImageToVideo'&&video?.width===w&&video.height===h&&video.length===frames
    &&graph[12]?.inputs?.noise_seed===seed&&typeof video.prompt==='string'&&video.prompt.length<=10000&&video.prompt.trim());
  function image(link){
    const node=graph[link?.[0]],name=node?.inputs?.image;
    require(node?.class_type==='LoadImage'&&typeof name==='string'&&/^[\p{L}\p{N} _.-]{1,150}\.png$/iu.test(name));
    return name;
  }
  const first=image(video.first_frame),last=video.last_frame?image(video.last_frame):null;
  const guides=[];
  let node=graph[9]?.inputs?.conditioning?.[0];
  while(String(node)!=='7'){
    const item=graph[node],pose=item?.inputs;
    require(item?.class_type==='MiniMaxH3AddGuide'&&guides.length<8&&Number.isInteger(pose?.frame_idx)
      &&pose.frame_idx>0&&pose.frame_idx<frames-1&&!guides.some(g=>g.at===pose.frame_idx));
    guides.push({at:pose.frame_idx,name:image(pose.image)});
    node=pose.positive?.[0];
  }
  return {width:w,height:h,foot:[x,y],frames,seed,prompt:video.prompt,first,last,guides:guides.sort((a,b)=>a.at-b.at)};
}

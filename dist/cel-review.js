import {clipInfo,examine,canAppend,canAppendEffect,toScene} from './cel-frames.js';
import {download,makeZip} from './io.js';

export function surface(width,height){
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  return canvas;
}
export const png=canvas=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('无法编码 PNG。')),'image/png'));

export async function picture(file){
  if(!file||file.size>24*1024*1024)throw Error('请选取 24 MiB 以内的 PNG。');
  const header=new DataView(await file.slice(0,24).arrayBuffer());
  if(header.byteLength<24||header.getUint32(0)!==0x89504e47||header.getUint32(4)!==0x0d0a1a0a
    ||header.getUint32(16)>4096||header.getUint32(20)>4096)throw Error('只支持宽高不超过 4096 的 PNG。');
  return createImageBitmap(file);
}

export function review({root,get,num,note,bind,api,onPick}){
  let source,index=0,serial=0,timer,playId=0,playing=false,busy=false;
  const screen=get('screen'),ctx=screen.getContext('2d');
  const cache=new Map(),replacements=new Map();let baseline;
  const opts=()=>({key:get('key').checked,color:get('color').value,threshold:num('threshold')});
  const buttons=['play','prev','next','pick','seek','mark','mark-hold','mark-loop','zip','append','create','scan','replace','revert','resetFoot'];
  function controls(){
    for(const id of buttons){const el=get(id);if(el)el.disabled=!source||busy;}
    const kind=get('kind')?.value||'character';
    const proj=api.captureContext().project;
    get('append').disabled||=!(kind==='effect'?canAppendEffect(proj):canAppend(proj));
    get('append').title=get('append').disabled?(kind==='effect'?'先打开工坊创建的独立特效预设':'先打开工坊创建的整身角色'):'向当前预设追加动作';
    get('create').textContent=kind==='effect'?'新建独立特效':'新建角色';
  }
  controls();
  function stop(){
    clearTimeout(timer);playId++;playing=false;get('play').textContent='播放';
  }
  function clear(){
    stop();serial++;cache.clear();
  }
  async function decode(src,i,options){
    const bitmap=await picture(replacements.get(i)??await src.read(i));
    try{
      if(bitmap.width!==src.width||bitmap.height!==src.height)throw Error('F'+i+' 画幅与首帧不符，已中止。');
      const plane=surface(src.width,src.height),c=plane.getContext('2d',{willReadFrequently:true});
      c.drawImage(bitmap,0,0);
      const pixels=c.getImageData(0,0,src.width,src.height);
      const meta=examine(pixels.data,src.width,src.height,options);
      if(options.key)c.putImageData(pixels,0,0);
      return {plane,meta};
    }finally{bitmap.close();}
  }
  function frame(n){
    if(!cache.has(n)){
      const entry=decode(source,n,opts());
      cache.set(n,entry);
      entry.catch(()=>{if(cache.get(n)===entry)cache.delete(n);});
      if(cache.size>5)cache.delete(cache.keys().next().value);
    }
    return cache.get(n);
  }
  async function show(n){
    if(!source||busy)return;
    const token=++serial;
    const i=Math.max(0,Math.min(source.frames-1,n));
    const flags=get('flags');
    if(flags.value&&Number(flags.value)!==i)flags.selectedIndex=0;
    index=i;get('seek').value=i;get('frame').textContent='F'+i+' / '+(source.frames-1);
    const {plane,meta}=await frame(i);
    if(token!==serial||!root.isConnected)return;
    if(replacements.has(i))get('frame').textContent+=' · 替换';
    get('revert').disabled=!replacements.has(i);
    const prev=get('onion').checked&&i>0?await frame(i-1):null;
    const next=get('nextGhost').checked&&i+1<source.frames?await frame(i+1):null;
    if(token!==serial||!root.isConnected)return;
    const {width:w,height:h}=source;
    ctx.clearRect(0,0,w,h);ctx.drawImage(plane,0,0);
    if(prev){ctx.globalAlpha=.38;ctx.drawImage(prev.plane,0,0);ctx.globalAlpha=1;}
    if(next){ctx.globalAlpha=.28;ctx.drawImage(next.plane,0,0);ctx.globalAlpha=1;}
    if(get('cross').checked){
      const x=num('x'),y=num('y'),s=Math.max(1,Math.round(w/680));
      ctx.save();ctx.strokeStyle='#ffac62';ctx.lineWidth=s;ctx.setLineDash([4*s,4*s]);ctx.beginPath();
      ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();
      ctx.setLineDash([]);ctx.beginPath();ctx.arc(x,y,5*s,0,Math.PI*2);ctx.stroke();ctx.restore();
    }
    get('edge').hidden=!!meta.box&&!meta.touch;
    get('edge').textContent=meta.box?'触边 · 检查裁切或底色':'空画格';
    if(playing&&i+1<source.frames)void frame(i+1);
  }
  async function load(src){
    if(busy)return;
    clear();resetFlags();get('skip').value='';source=src;screen.width=src.width;screen.height=src.height;
    replacements.clear();get('holds').value='';
    screen.hidden=false;get('empty').hidden=true;
    get('badge').hidden=false;get('badge').textContent=src.width+' × '+src.height+'   /   '+src.frames+' F';
    get('fps').value=src.fps;get('fps').readOnly=!!src.locked;
    get('in').value=0;get('out').value=get('seek').max=src.frames-1;get('hit').value='';
    get('key').checked=src.key===true;
    if(src.foot){get('x').value=src.foot[0];get('y').value=src.foot[1];}
    if(num('x')>src.width||num('y')>src.height){
      get('x').value=Math.floor(src.width/2);get('y').value=Math.floor(src.height*.9);
    }
    baseline=[num('x'),num('y')];duration();controls();await show(0);note('已载入 '+src.frames+' 帧。请核对脚底和色键，起止帧均包含。');
  }
  function resetFlags(){
    get('flags').disabled=true;get('flags').replaceChildren(new Option('定位触边与空帧',''));
  }
  function duration(){
    if(!source)return;
    try{const info=settings();get('duration').textContent=`${info.frameCount} 张 · ${info.totalFrames} 帧 · ${(info.totalFrames/info.fps).toFixed(3)} s`;}
    catch(error){get('duration').textContent=error.message;}
  }
  for(const id of ['in','out','skip','holds','fps','hit','recovery-hold','loop-hold']){const el=get(id);if(el)el.oninput=()=>{stop();resetFlags();duration();};}
  if(get('kind'))get('kind').addEventListener('change',()=>controls());
  bind('resetFoot',()=>{get('x').value=baseline[0];get('y').value=baseline[1];duration();redraw();});
  bind('replace',()=>{stop();get('replacement').click();});
  get('replacement').onchange=async e=>{
    const file=e.target.files[0],i=index,src=source;e.target.value='';if(!file||!src)return;
    try{
      const bitmap=await picture(file),valid=bitmap.width===src.width&&bitmap.height===src.height;bitmap.close();
      if(src!==source||busy)return;
      if(!valid)throw Error('替换帧须与原片画幅一致。');
      replacements.set(i,file);cache.delete(i);resetFlags();await show(i);note('已替换原片 F'+i+'，可还原。');
    }catch(error){note(error.message,true);}
  };
  bind('revert',async()=>{stop();replacements.delete(index);cache.delete(index);resetFlags();await show(index);note('已还原原片 F'+index);});
  const redraw=()=>show(index).catch(e=>note(e.message,true));
  for(const id of ['key','color','threshold','cross','onion','nextGhost','x','y'])get(id).oninput=()=>{
    if(['key','color','threshold'].includes(id)){cache.clear();resetFlags();}
    redraw();
  };
  screen.onclick=e=>{
    const b=screen.getBoundingClientRect();
    get('x').value=Math.round((e.clientX-b.left)*screen.width/b.width);
    get('y').value=Math.round((e.clientY-b.top)*screen.height/b.height);redraw();
  };
  get('background').onchange=e=>screen.dataset.base=e.target.value;
  get('seek').oninput=()=>{stop();index=num('seek');redraw();};
  bind('prev',()=>{stop();return show(index-1);});
  bind('next',()=>{stop();return show(index+1);});
  get('flags').onchange=()=>{
    const id=get('flags').value;
    if(id==='')return;
    stop();index=Number(id);redraw();
  };
  bind('scan',async()=>{
    if(!source||busy)return;
    stop();
    const {sourceFrames}=settings(),options=opts(),flags=[];
    busy=true;controls();root.inert=true;
    try{
      for(const n of sourceFrames){
        if(!root.isConnected)return;
        note('检查原片 F'+n+'…');
        const {meta,plane}=await decode(source,n,options);
        plane.width=1;
        if(!meta.box||meta.touch)flags.push(new Option('F'+n+' · '+(!meta.box?'空画格':'触边'),String(n)));
      }
      const label=flags.length?'有 '+flags.length+' 帧需复查':'未发现触边或空帧';
      get('flags').replaceChildren(new Option(label,''),...flags);get('flags').disabled=!flags.length;
      note('检查了 '+sourceFrames.length+' 帧。'+label+'。'+(flags.length?'点击列表定位，注意区分角色与特效。':''),!!flags.length);
    }finally{busy=false;controls();root.inert=false;}
  });
  bind('mark',()=>{stop();get('hit').value=index;duration();note('选段内的接触帧会写入 hit_frame 事件。');});
  if(get('mark-hold'))bind('mark-hold',()=>{stop();get('recovery-hold').value=index;duration();note('已标记收势定格 recovery_hold = F'+index+'（供溢出快播期间保持姿态）。');});
  if(get('mark-loop'))bind('mark-loop',()=>{stop();get('loop-hold').value=index;duration();note('已标记循环保持 loop_hold = F'+index+'。');});
  bind('play',async()=>{
    if(playing)return stop();
    const {sourceFrames:sequence,fps,exposures}=settings();
    const id=++playId;
    playing=true;get('play').textContent='暂停';
    let step=sequence.findIndex(f=>f>=index),deadline=performance.now();
    if(step<0||step===sequence.length-1)step=0;
    async function tick(){
      if(!playing||id!==playId||!root.isConnected)return;
      try{await show(sequence[step]);}catch(error){stop();throw error;}
      if(!playing||id!==playId)return;
      deadline+=exposures[step]*1000/fps/num('speed');
      if(++step===sequence.length){if(!get('loop').checked){timer=setTimeout(stop,Math.max(0,deadline-performance.now()));return;}step=0;}
      timer=setTimeout(()=>tick().catch(e=>{stop();note(e.message,true);}),Math.max(0,deadline-performance.now()));
    }
    await tick();
  });
  bind('pick',async()=>{
    stop();const {plane}=await frame(index);await onPick(await png(plane),index);
    note('已用当前整身帧作下一段首帧。叠影和辅助线不会写入。');
  });
  bind('load',()=>get('sequence').click());
  get('sequence').onchange=async e=>{
    const files=[...e.target.files].sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}));
    e.target.value='';
    try{
      if(!files.length)return;
      if(new Set(files.map(f=>f.name)).size!==files.length)throw Error('检测到同名画格，请只选取一个动作。');
      if(files.length>240)throw Error('每段最多导入 240 帧。');
      const first=await picture(files[0]),{width,height}=first;first.close();
      await load({width,height,frames:files.length,fps:24,read:i=>files[i]});
      note('已载入 '+files.length+' 帧，按文件名自然排序。请填写原帧率并核对脚底。');
    }catch(error){note(error.message,true);}
  };
  function settings(){
    const events={};
    const rh=get('recovery-hold')?.value;
    const lh=get('loop-hold')?.value;
    if(rh!==undefined&&rh!=='')events.recovery_hold=Number(rh);
    if(lh!==undefined&&lh!=='')events.loop_hold=Number(lh);
    const kind=get('kind')?.value||'character';
    const hasMainLight=get('main-light')?get('main-light').checked:true;
    const actorProfileRevision=Number.isInteger(source?.profileRevision)?source.profileRevision:null;
    return clipInfo({...source,kind,events,hasMainLight,actorProfileRevision,action:get('motion').value,name:get('title').value,loop:get('loop').checked,
      holds:get('holds').value,replacements:[...replacements.keys()],first:num('in'),last:num('out'),omit:get('skip').value,contact:get('hit').value===''?null:num('hit'),fps:num('fps'),foot:[num('x'),num('y')]});
  }
  async function apply(mode){
    if(!source||busy)return;
    stop();
    const context=api.captureContext(),src=source,info=settings(),options=opts(),character=get('character').value.trim()||'整身角色';
    const images=[],entries=[],frames=[];
    if(mode!=='zip'&&src.width*src.height*info.frameCount>160e6)throw Error('当前片段解码后过大，请缩短选段，或导出序列。');
    busy=true;controls();root.dataset.exporting='true';root.inert=true;
    try{
      let bytes=0;
      for(const [i,n] of info.sourceFrames.entries()){
        if(!root.isConnected)return;
        note('正在处理 '+(i+1)+' / '+info.frameCount+' 帧…');
        const {plane,meta}=await decode(src,n,options);
        if(!meta.box)throw Error('F'+n+' 为空，请检查色键和选段。');
        const name=String(i).padStart(4,'0')+'.png';
        frames.push({i,source:n,start:info.starts[i],hold:info.exposures[i],replaced:replacements.has(n),...meta});
        if(mode==='zip'){
          const data=await png(plane);
          entries.push({name,data});bytes+=data.size;
        }else{
          const url=plane.toDataURL('image/png');
          images.push({name,src:url,width:src.width,height:src.height});bytes+=url.length;
        }
        plane.width=1;
        if(bytes>256*1024*1024)throw Error('选段超过 256 MiB，请分段处理。');
      }
      const edges=frames.filter(f=>f.touch);
      const warning=edges.length?'有 '+edges.length+' 帧触边，从 F'+edges[0].source+' 开始。':'';
      if(mode==='zip'){
        entries.push({name:'manifest.json',data:JSON.stringify({...info,character,matte:options,frames},null,2)});
        const result=await download(await makeZip(entries),info.action+'-frames.zip');
        note(result.canceled?'已取消导出。':'已导出 '+frames.length+' 张原尺寸 PNG 与清单。'+warning,!!warning);
        return;
      }
      if(!api.canEdit()||!api.contextIsCurrent(context))throw Error('工程已改变，请重新导入。');
      const result=toScene(info,images,character,mode==='append'?context.project:null);
      const ok=mode==='append'?await api.append(result,context):await api.add(result.next);
      if(!ok)throw Error('预设未写入，请检查当前工程。');
      delete root.dataset.exporting;api.closeDialog();
      api.toast((mode==='append'?'已追加动作':'已新建角色')+' · '+frames.length+' 帧。'+warning,!!warning);
    }finally{busy=false;delete root.dataset.exporting;root.inert=false;controls();}
  }
  for(const mode of ['zip','create','append'])bind(mode,()=>apply(mode));
  return {load,clear};
}

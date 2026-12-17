import {readRecipe} from './cel-recipe.js';
import {createLocalPoll} from './cel-poll.js';
import {panel} from './cel-panel.js';
import {motions,suggestion} from './cel-frames.js';
import {review,surface,png,picture} from './cel-review.js';
import {validateActorProfile,detectProfileImpact} from './cel-workflows.js';

const hints={
  workflow:'读取外部 ComfyUI 工作流与参数槽清单，修改节点或增减参考图后点刷新即可生效，无需重新打包黑猫。',
  h3:'常规动作与衔接优先。用上一段末姿起步，必要时补中间姿势。',
  wan3:'连续演出与弧光。远端 4 秒，原片通常为 30 fps。',
  seedance:'单次发力与重击。远端 4 秒，给动作上方和前方多留空间。',
  art:'透明整身原画，1024 × 1536。请在提示词里补充角色特征和画风。'
};
const states={running:'待取回',queued:'排队中',pending_check:'待核对',pending_fetch:'待取回原格',done:'完成',failed:'失败',submitting:'提交中',unknown:'需核对'};
const candLabels={pending:'待选',backup:'备选',reference:'仅参考',adopted:'采用',discarded:'淘汰'};
const credentials={none:'未设置',saved:'已保存',env:'环境变量',locked:'已锁定'};

export function openWorkshop(api){
  const {host}=api;
  api.modal('整身动画工坊',panel);
  const root=document.getElementById('celWorkshop');
  if(!root)return;
  const get=id=>root.querySelector('#cel-'+id),num=id=>get(id).value===''?NaN:Number(get(id).value);
  const value=id=>get(id).value;
  function note(text,warn=false){
    get('note').textContent=text;get('note').dataset.warn=warn;
  }
  const report=e=>note(e.message||'操作失败。',true);
  function bind(id,fn){
    get(id).onclick=async()=>{try{await fn();}catch(e){report(e);}};
  }
  const player=review({api,root,get,num,note,bind,onPick:async(blob,n)=>{
    const transfer=new DataTransfer();
    transfer.items.add(new File([blob],'F'+n+'.png',{type:'image/png'}));
    get('first').files=transfer.files;
    get('end').value='no';get('end').onchange();get('poses').replaceChildren();get('recipe').value='';get('plates-import').value='';get('plates-import').disabled=true;recipe=null;
    get('dx').value=get('dy').value=0;
    if(value('model')==='art'){get('model').value='h3';changeModel();get('end').value='same';}
  }});
  const observer=new MutationObserver(()=>{
    if(root.isConnected)return;
    observer.disconnect();watch.stop();player.clear();void host.cancel().catch(()=>{});
  });
  observer.observe(document.getElementById('dialogRoot'),{childList:true,subtree:true});

  function motion(){
    const action=value('motion');
    get('title').value=motions[action][0];get('loop').checked=action==='idle';
    get('end').value=action==='idle'?'same':'no';
    get('last-row').hidden=true;
    if(!value('prompt')||Object.keys(motions).some(key=>suggestion(key)===value('prompt')))get('prompt').value=suggestion(action);
  }
  let loadedProfile=null;
  let workflowSnap={templates:[],diagnostics:[]};
  const slotUploads=new Map();

  function renderWorkflowSlots(){
    const box=get('workflow-slots');
    if(!box)return;
    box.replaceChildren();
    slotUploads.clear();
    const key=get('workflow-select')?.value||'';
    const tpl=workflowSnap.templates.find(t=>t.key===key);
    if(!tpl)return;
    for(const slot of tpl.slots){
      const row=document.createElement('div');
      row.className='cel-row';
      const label=document.createElement('label');
      label.textContent=(slot.label||slot.id)+(slot.required?' *':'');
      let ctrl;
      if(slot.type==='text'){
        ctrl=document.createElement('textarea');ctrl.rows=2;ctrl.dataset.slotId=slot.id;ctrl.dataset.slotType='text';
      }else if(slot.type==='image'||slot.type==='video'){
        ctrl=document.createElement('input');ctrl.type='file';ctrl.accept=slot.type==='video'?'video/mp4,.mp4':'.png,image/png';
        ctrl.dataset.slotId=slot.id;ctrl.dataset.slotType=slot.type;
        ctrl.onchange=async()=>{const f=ctrl.files[0];if(f)slotUploads.set(slot.id,await f.arrayBuffer());else slotUploads.delete(slot.id);};
      }else if(slot.type==='bool'){
        ctrl=document.createElement('input');ctrl.type='checkbox';ctrl.dataset.slotId=slot.id;ctrl.dataset.slotType='bool';
      }else if(slot.type==='enum'||slot.type==='model'){
        ctrl=document.createElement('select');ctrl.dataset.slotId=slot.id;ctrl.dataset.slotType=slot.type;
        for(const ch of (slot.choices||[]))ctrl.add(new Option(ch,ch));
      }else{
        ctrl=document.createElement('input');ctrl.type='number';ctrl.dataset.slotId=slot.id;ctrl.dataset.slotType=slot.type;
        if(slot.min!==undefined)ctrl.min=slot.min;
        if(slot.max!==undefined)ctrl.max=slot.max;
        if(slot.step!==undefined)ctrl.step=slot.step;
        if(slot.type==='seed')ctrl.value=value('seed')||'321106';
      }
      label.append(ctrl);row.append(label);box.append(row);
    }
  }

  async function refreshWorkflowList(){
    if(!host.refreshWorkflows)return;
    workflowSnap=await host.refreshWorkflows();
    const kind=get('kind')?.value||'character';
    const sel=get('workflow-select');
    if(!sel)return;
    const filtered=workflowSnap.templates.filter(t=>t.kind===kind);
    sel.replaceChildren(...(filtered.length?filtered.map(t=>new Option(`${t.title} (r${t.revision})`,t.key)):[new Option('未发现匹配外置模板','')]));
    const errs=workflowSnap.diagnostics.filter(d=>!d.ok);
    const diag=get('workflow-diag');
    if(diag)diag.textContent=errs.length?'模板告警：'+errs.map(e=>e.errors[0]).join('；'):`已热加载 ${workflowSnap.templates.length} 份外置模板`;
    renderWorkflowSlots();
  }

  if(get('workflow-refresh'))bind('workflow-refresh',async()=>{await refreshWorkflowList();note('外置工作流模板已热刷新，无需重启或重新打包。');});
  if(get('workflow-select'))get('workflow-select').onchange=renderWorkflowSlots;
  if(get('kind'))get('kind').addEventListener('change',()=>refreshWorkflowList().catch(report));
  if(get('profile'))get('profile').onchange=async e=>{
    const f=e.target.files[0];e.target.value='';if(!f)return;
    try{
      const parsed=JSON.parse(await f.text());
      const checked=validateActorProfile(parsed);
      if(!checked.ok)throw Error(checked.errors.join(' '));
      loadedProfile=parsed;
      get('character').value=parsed.character_id;
      get('x').value=Math.round(parsed.foot[0]);get('y').value=Math.round(parsed.foot[1]);
      const affected=detectProfileImpact(api.captureContext().project,parsed);
      const pnote=get('profile-note');
      if(pnote)pnote.textContent=`档案 ${parsed.character_id}/${parsed.appearance_id} r${parsed.revision} · ${parsed.size[0]}×${parsed.size[1]} · 脚底 (${parsed.foot[0]},${parsed.foot[1]})`+(affected.length?` · 原稿修订变更影响 ${affected.length} 条已有动画`:'');
      note(affected.length?`已导入角色档案 r${parsed.revision}，检测到 ${affected.length} 条旧稿动画，不自动覆盖。`:`已导入角色档案 ${parsed.character_id} r${parsed.revision}。`,affected.length>0);
    }catch(error){report(error);}
  };

  function changeModel(){
    const id=value('model'),wf=id==='workflow',local=id==='h3',art=id==='art';
    if(get('workflow-box'))get('workflow-box').hidden=!wf;
    get('plates').hidden=art||wf;get('length').hidden=get('guides').hidden=!local;
    get('seed-wrap').hidden=!(local||id==='wan3'||wf);
    get('hint').textContent=hints[id];get('send').textContent=wf?'按外置模板生成':(local?'本地生成':'确认付费生成…');
    if(wf){void refreshWorkflowList().catch(report);return;}
    const sizes=local?['1280×672','960×704','640×640','1280×736','1280×768','1152×736','1728×800','1024×1536','1536×1024']:['1280×720','640×640'];
    get('dim').replaceChildren(...sizes.map(s=>new Option(s,s)));
    if(art||value('motion')==='art'){
      get('motion').value=art?'art':'idle';get('prompt').value='';motion();
      if(art){get('x').value=512;get('y').value=1440;}
      else get('dim').value='1024×1536';
    }
  }
  get('motion').onchange=()=>{
    if(value('motion')==='art'){get('model').value='art';changeModel();}
    else if(value('model')==='art'){get('model').value='h3';changeModel();}
    motion();
  };
  get('model').onchange=changeModel;changeModel();motion();
  get('end').onchange=()=>{get('last-row').hidden=value('end')!=='own';};
  get('dim').onchange=()=>{
    const [w,h]=value('dim').split('×').map(Number);
    if(num('x')>w||num('y')>h){get('x').value=Math.round(w/2);get('y').value=Math.floor(h*.9);}
  };
  bind('template',()=>{get('prompt').value=suggestion(value('motion'));});
  function addGuide(){
    if(get('poses').childElementCount>=8)throw Error('最多添加 8 张中间姿势。');
    const row=document.createElement('div');row.className='cel-row';
    row.innerHTML='<label style="max-width:64px">帧号<input type="number" min="1" placeholder="F"></label><label>姿势 PNG<input type="file" accept=".png,image/png"></label><button>移除</button>';
    row.querySelector('button').onclick=()=>row.remove();get('poses').append(row);return row;
  }
  bind('guide',addGuide);
  let recipe;
  get('recipe').onchange=async e=>{
    recipe=null;get('plates-import').disabled=true;get('plates-import').value='';
    try{
      const file=e.target.files[0];
      if(!file||file.size>512*1024)throw Error('请选择 512 KiB 以内的 H3 参数 JSON。');
      recipe=readRecipe(JSON.parse(await file.text()));
      get('plates-import').disabled=false;
      note('请选择配套输入板，可一起选择 input 下所有 PNG。首图 '+recipe.first);
    }catch(error){report(error);}
  };
  get('plates-import').onchange=async e=>{
    const config=recipe,files=[...e.target.files];
    if(!config||!files.length)return;
    const {width,height,first,last,guides,frames,seed,foot,prompt}=config;
    const byName=new Map(files.map(file=>[file.name,file]));
    function fill(input,name){
      const transfer=new DataTransfer();transfer.items.add(byName.get(name));input.files=transfer.files;
    }
    try{
      for(const name of new Set([first,last,...guides.map(g=>g.name)].filter(Boolean))){
        if(!byName.has(name))throw Error('缺少输入板 '+name);
        const image=await picture(byName.get(name));
        const match=image.width===width&&image.height===height;image.close();
        if(!match)throw Error(name+' 与配方画幅不同。');
      }
      if(recipe!==config||!root.isConnected)return;
      get('model').value='h3';changeModel();
      const dim=width+'×'+height;
      if(![...get('dim').options].some(o=>o.value===dim))get('dim').add(new Option(dim,dim));
      get('dim').value=dim;get('seed').value=seed;get('frames').value=frames;
      get('end').value=!last?'no':last===first?'same':'own';get('end').onchange();
      get('prompt').value=prompt;get('dx').value=get('dy').value=0;
      fill(get('first'),first);
      if(last)fill(get('last'),last);
      get('poses').replaceChildren();
      for(const pose of guides){
        const [n,file]=addGuide().querySelectorAll('input');n.value=pose.at;fill(file,pose.name);
      }
      await player.load({width,height,frames:1,foot,fps:24,key:true,read:()=>byName.get(first)});
      note('已读取 '+frames+' 帧配方和 '+guides.length+' 张中间姿势。请核对动作名及提示词，尚未提交。');
    }catch(error){report(error);}
  };
  let aiPort=8000;
  async function syncComfyPort(){
    try{
      const saved=await globalThis.atelierHost?.ai?.get?.();
      if(saved?.comfyui?.url){
        const u=new URL(saved.comfyui.url);
        aiPort=Number(u.port)||(u.protocol==='https:'?443:80);
      }
    }catch{}
    return aiPort;
  }
  function spec(){
    const provider=value('model'),art=provider==='art';
    const [width,height]=art?[1024,1536]:value('dim').split('×').map(Number);
    return {provider,width,height,character:value('character'),action:value('motion'),prompt:value('prompt'),
      frames:art?1:provider==='h3'?num('frames'):provider==='wan3'?120:96,fps:provider==='wan3'?30:24,
      foot:[num('x'),num('y')],port:aiPort,seed:['seedance','art'].includes(provider)?0:num('seed'),color:value('color'),
      end:!art&&value('end')!=='no',guides:[],poses:[]};
  }
  async function board(file,job,dx,dy){
    const image=await picture(file);
    try{
      if(!Number.isInteger(dx)||!Number.isInteger(dy)||dx<0||dy<0||dx+image.width>job.width||dy+image.height>job.height)
        throw Error('参考图 '+image.width+' × '+image.height+' 超出输入板。请扩大画幅或调整平移，工坊不会压缩或裁掉参考图。');
      const canvas=surface(job.width,job.height),c=canvas.getContext('2d');
      c.fillStyle=job.color;c.fillRect(0,0,job.width,job.height);c.drawImage(image,dx,dy);
      return await png(canvas);
    }finally{image.close();}
  }
  bind('board',async()=>{
    const job=spec(),data=await board(get('first').files[0],job,num('dx'),num('dy'));
    await player.load({...job,frames:1,key:true,read:()=>data});
    note('已按 1∶1 放置首帧。单击画面设置脚底，十字线不参与生成。');
  });
  async function status(){
    const [info, aiSaved, cliInfo] = await Promise.all([
      host.status(),
      globalThis.atelierHost?.ai?.get?.().catch(() => null),
      globalThis.atelierHost?.ai?.scanClis?.().catch(() => null),
    ]);
    await syncComfyPort();
    const clis = (cliInfo?.clis || []).filter(c => c.installed).map(c => `${c.name} ${c.version}`);
    get('environment').textContent=[
      clis.length ? clis.join(' / ') : (info.codex ? 'Codex '+info.version : '未检测到本机 CLI'),
      info.decoder ? 'FFmpeg 就绪' : '缺 FFmpeg',
      'ComfyUI :' + aiPort,
      aiSaved?.video?.model ? '视频 ' + aiSaved.video.model : '视频模型未配置',
      aiSaved?.image?.model ? '生图 ' + aiSaved.image.model : '生图模型未配置',
    ].join(' · ');
  }
  if(get('open-ai-settings'))bind('open-ai-settings',()=>{ api.closeDialog?.(); api.openAISettings?.(); });
  bind('probe',async()=>{
    const port=await syncComfyPort();
    const result=await host.probe(port);
    get('server').textContent=result.ready?(result.busy?'本机队列正忙':'本机模型与节点就绪'):(result.error||'缺少 '+(result.missing||[]).join('、'));
  });
  let planning=false,proposal='';
  bind('plan',async()=>{
    if(planning){await host.cancel();return;}
    planning=true;get('plan').textContent='取消分镜';get('advice').hidden=true;
    const {width,height,frames,fps,provider,character,action,prompt}=spec();
    try{
      const result=await host.plan({width,height,frames,fps,character,action:motions[action][0],prompt,model:provider});
      proposal=result.prompt;get('advice').hidden=false;
      get('advice').querySelector('p').textContent=[result.plan,result.prompt,result.advice].join('\n\n');
      note('分镜已返回，请核对后采用。');
    }finally{planning=false;get('plan').textContent='用本机 CLI 写分镜';}
  });
  bind('use',()=>{get('prompt').value=proposal;});
  let jobs=[];
  const jobLabel=j=>[new Date(j.created).toLocaleString(),j.character,j.action,j.templateId||j.provider,states[j.status]||j.status,j.candidateState?candLabels[j.candidateState]:''].filter(Boolean).join('  ');
  const showResult=job=>player.load({...job,locked:true,key:job.provider!=='art',
    read:async i=>new Blob([await host.frame(job.localId,i)],{type:'image/png'})});
  const cancel=document.createElement('button');
  cancel.id='cel-stop-wait';cancel.textContent='停止等待';cancel.hidden=true;
  cancel.title='只停止自动取回，ComfyUI 仍会继续生成。';
  get('poll').after(cancel);
  const watch=createLocalPoll({
    poll:id=>host.poll(id),waiting:active=>{cancel.hidden=!active;},
    fail:error=>{if(root.isConnected)note(error.message+' 请从生成记录手动取回。',true);},
    async finish(job,untouched){
      if(!root.isConnected||value('library')!==job.localId)return;
      const entry=jobs.find(item=>item.localId===job.localId);
      if(!entry)return;
      Object.assign(entry,job);
      get('library').selectedOptions[0].textContent=jobLabel(job);
      select();
      if(job.status!=='done')return;
      if(!untouched||root.inert)return note('本地 H3 已取回。当前编辑已保留，需要时点「载入结果」。');
      // Preview the new frames without clearing the current input plates or prompt.
      root.inert=true;
      try{await showResult(job);}finally{root.inert=false;}
    }
  });
  cancel.onclick=()=>{watch.stop();note('已停止自动取回，生成仍在继续。稍后可手动取回。');};
  root.addEventListener('input',watch.edited,true);
  root.addEventListener('change',watch.edited,true);
  root.addEventListener('click',e=>{if(e.target.closest('button,canvas'))watch.edited();},true);
  function select(){
    const job=jobs.find(j=>j.localId===value('library'));
    get('poll').disabled=!job||!['running','queued','pending_check','pending_fetch','done'].includes(job.status);get('open').disabled=!job;
    if(get('candidate-state')){
      get('candidate-state').disabled=!job;
      get('candidate-state').value=job?.candidateState||'pending';
    }
    get('poll').textContent=job?.status==='done'?'载入结果':'取回结果';
    if(job)note(job.error||(states[job.status]||job.status)+' · '+(job.id||job.localId)+(job.lossy?' · 有损 MP4 来源':''),!!job.error);
    return job;
  }
  if(get('candidate-state'))get('candidate-state').onchange=async()=>{
    const id=value('library');if(!id||!host.setCandidateState)return;
    try{
      await host.setCandidateState(id,get('candidate-state').value,'');
      await library(id);
      note('候选状态已更新为「'+(candLabels[get('candidate-state').value]||get('candidate-state').value)+'」。');
    }catch(error){report(error);}
  };
  if(get('cleanup'))bind('cleanup',async()=>{
    if(!host.planCleanup||!host.confirmCleanup)return;
    const discarded=jobs.filter(j=>j.candidateState==='discarded').map(j=>j.localId);
    if(!discarded.length)return note('没有标记为「淘汰」的候选记录。');
    const plan=await host.planCleanup(discarded);
    const kb=Math.round(plan.totalBytes/1024);
    if(!plan.removable.length)return note('待清理项均受保护（已采用或运行中），未删除任何文件。');
    if(!window.confirm(`确认清理 ${plan.removable.length} 条已淘汰候选（约 ${kb} KiB）？已采用版本与共享原稿受保护。`))return;
    const res=await host.confirmCleanup(discarded,true);
    await library();
    note(`已清理 ${res.deleted.length} 条淘汰候选，释放 ${Math.round(res.freedBytes/1024)} KiB。`);
  });
  async function library(selected){
    jobs=await host.list();
    get('library').replaceChildren(new Option('生成记录 · '+jobs.length,''),
      ...jobs.map(j=>new Option(jobLabel(j),j.localId)));
    get('library').value=selected||jobs[0]?.localId||'';
    return select();
  }
  get('library').onchange=()=>{watch.stop();select();};
  bind('send',async()=>{
    if(value('model')==='workflow'){
      const key=get('workflow-select')?.value||'';
      const tpl=workflowSnap.templates.find(t=>t.key===key);
      if(!tpl)throw Error('请先选择有效的外置 ComfyUI 工作流模板。');
      const values={};
      for(const ctrl of get('workflow-slots').querySelectorAll('[data-slot-id]')){
        const sid=ctrl.dataset.slotId,stype=ctrl.dataset.slotType;
        if(stype==='image'||stype==='video')continue;
        if(stype==='bool')values[sid]=ctrl.checked;
        else if(stype==='int'||stype==='float'||stype==='seed'){if(ctrl.value!=='')values[sid]=Number(ctrl.value);}
        else if(ctrl.value!=='')values[sid]=ctrl.value;
      }
      const uploads=Object.fromEntries(slotUploads.entries());
      watch.stop();root.inert=true;
      try{
        note('正在按外置模板预检并提交任务，勿重复点击。');
        const port=await syncComfyPort();
        const created=await host.submitWorkflow({
          templateId:tpl.template_id,revision:tpl.revision,port,values,uploads,
          character:value('character'),action:value('motion'),foot:[num('x'),num('y')],color:value('color'),
          profileRevision:loadedProfile?.revision??null
        });
        await library(created.localId);
        if(watch.start(created))note('已按外置模板提交，完成后自动取回。');
      }finally{root.inert=false;}
      return;
    }
    const job=spec(),dx=num('dx'),dy=num('dy');
    if(!job.prompt.trim())throw Error('请先填写提示词。');
    if(!job.character.trim()&&job.provider==='art')throw Error('请填写角色名并在提示词里描述造型。');
    if(job.provider==='art'&&job.prompt===suggestion('art'))throw Error('请补充角色的外貌、服饰和画风。');
    const rows=job.provider!=='h3'?[]:[...get('poses').children].map(row=>{
      const [number,file]=row.querySelectorAll('input');return {n:Number(number.value),file:file.files[0]};
    }).sort((a,b)=>a.n-b.n);
    const head=get('first').files[0],tail=get('last').files[0],same=value('end')==='same';
    watch.stop();
    root.inert=true;
    try{
      if(job.provider!=='art'){
        const plate=async file=>(await board(file,job,dx,dy)).arrayBuffer();
        job.first=await plate(head);
        if(job.end)job.last=same?job.first:await plate(tail);
        for(const row of rows){job.guides.push(row.n);job.poses.push(await plate(row.file));}
      }
      if(!root.isConnected)return;
      note('正在检查并提交任务，勿重复点击。');
      const created=await host.submit(job);
      if(!created)return note('已取消。');
      await library(created.localId);
      if(!root.isConnected)return;
      if(watch.start(created))note('本地 H3 已提交，完成后自动取回。关闭工坊后可从生成记录继续。');
      else if(created.status==='running')note('已提交。稍后点「取回结果」，关闭工坊后仍可从生成记录继续。');
    }finally{root.inert=false;}
  });
  bind('poll',async()=>{
    const id=value('library');if(!id||root.inert)return;
    root.inert=true;
    try{
      note('正在检查任务并读取原片…');
      const job=await watch.manual(id);await library(id);
      if(job.status!=='done'||!root.isConnected)return;
      get('model').value=job.provider;get('motion').value=job.action;changeModel();motion();
      get('character').value=job.character;get('prompt').value=job.prompt;get('color').value=job.color;
      get('seed').value=job.seed;get('port').value=job.port;
      get('poses').replaceChildren();get('first').value='';get('last').value='';
      get('end').value='no';get('end').onchange();
      if(job.provider!=='art'){
        const dim=job.width+'×'+job.height;
        if(![...get('dim').options].some(o=>o.value===dim))get('dim').add(new Option(dim,dim));
        get('dim').value=dim;
      }
      if(job.provider==='h3')get('frames').value=job.frames;
      await showResult(job);
    }finally{root.inert=false;}
  });
  bind('open',()=>host.reveal(value('library')));
  select();library().catch(report);status().catch(report);
}

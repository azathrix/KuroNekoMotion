import {createLayeredProject} from './layered.js';
import {validateProject} from './engine.js';
import {icon} from './icons.js';

export const PART_IDS=['head','hair_back','torso','pelvis','upper_arm_l','forearm_l','upper_arm_r','forearm_r','thigh_l','shin_l','thigh_r','shin_r','skirt_l','skirt_r','veil','sword'];
export const PART_NAMES=['头部与前发','后发','完整躯干','腰胯衣片','左上臂','左前臂与手','右上臂','右前臂与手','左大腿','左小腿与鞋','右大腿','右小腿与鞋','左衣摆','右衣摆','头纱','长剑'];
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const copy=value=>structuredClone(value);
const blobData=blob=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(new Error('无法读取图片'));r.readAsDataURL(blob);});
const imageFrom=src=>new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('图片无法解码'));im.src=src;});

export const loadLayeredDemo=()=>loadExample('layered','分层角色');
export const loadMoonbellDemo=()=>loadExample('moonbell','月铃');
export const loadWindbellDemo=()=>loadExample('windbell','风铃');
async function loadExample(folder,name){
  const response=await fetch(`./assets/${folder}/project.json`,{cache:'no-cache'});
  if(!response.ok)throw new Error(`${name}示例资源暂时不可用，请刷新重试`);
  const project=await response.json(),errors=validateProject(project);
  if(errors.length)throw new Error(errors[0]);
  return project;
}

export function analyseAtlas(image){
  const canvas=document.createElement('canvas');canvas.width=image.naturalWidth||image.width;canvas.height=image.naturalHeight||image.height;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);
  const {data}=ctx.getImageData(0,0,canvas.width,canvas.height),rects={};
  let clear=0,total=0;
  for(let y=0;y<canvas.height;y+=4)for(let x=0;x<canvas.width;x+=4){total++;if(data[(y*canvas.width+x)*4+3]<16)clear++;}
  if(clear/total<.08)throw new Error('图集没有足够的透明背景。请让图像服务返回真实透明 PNG，再继续拆层。');
  PART_IDS.forEach((id,i)=>{
    const left=Math.floor(i%4*canvas.width/4),right=Math.floor((i%4+1)*canvas.width/4);
    const top=Math.floor(Math.floor(i/4)*canvas.height/4),bottom=Math.floor((Math.floor(i/4)+1)*canvas.height/4);
    let x0=right,y0=bottom,x1=left,y1=top,count=0;
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){if(data[(y*canvas.width+x)*4+3]>30){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);count++;}}
    if(count<50||x1-x0<5||y1-y0<5)throw new Error('没有找到「'+PART_NAMES[i]+'」：图集需要按 4×4 布局保留全部 16 个部件。');
    const pad=3;x0=Math.max(left,x0-pad);y0=Math.max(top,y0-pad);x1=Math.min(right-1,x1+pad);y1=Math.min(bottom-1,y1+pad);
    rects[id]={x:x0,y:y0,width:x1-x0+1,height:y1-y0+1};
  });
  return {rects,width:canvas.width,height:canvas.height,transparentRatio:clear/total};
}

const atlasPrompt=[
  'Create a production 2D skeletal puppet sprite atlas by decomposing and reconstructing the adult character in the reference.',
  'Preserve the same adult identity, face, hair, outfit design, colors, shading style and accessories. Use a true transparent RGBA background.',
  'The output is ONE square atlas with EXACTLY 4 columns and 4 rows of equally sized cells. One detached part per cell, centered with transparent padding. No text, no labels, no borders, no full character.',
  'Read cells left to right, top to bottom:',
  'Row 1: head with face and front bangs only; full long back hair without face; complete clothed torso from neck to waist without arms or hair; pelvis/hip cloth piece with complete covered hip silhouette.',
  'Row 2: screen-left upper arm; screen-left forearm including a hand gripping an invisible weapon; screen-right upper arm; screen-right forearm including hand.',
  'Row 3: screen-left thigh; screen-left lower leg including shoe; screen-right thigh; screen-right lower leg including shoe.',
  'Row 4: separate screen-left skirt panel; separate screen-right skirt panel; separate long veil; full straight sword with hilt at the top and point down.',
  'Each limb is a clean upright cutout with the proximal joint at the top, distal joint below. Reconstruct the hidden surfaces and rounded covered joint caps so the puppet can move without holes. Do not leave adjacent body parts stuck to a cutout.',
  'Torso and pelvis remain fully clothed. No nudity or gore. Head and torso share a coherent slight three-quarter orientation. Keep the entire part in its own cell. Sword is a separate rigid part, not attached to any hand.',
  'Fill every cell with useful detail at consistent line quality; scale each detached part to fit its own cell. This is a technical character asset atlas, not a collage of full characters.'
].join('\n');
function damagePrompt(level){
  return [
    'Edit ONLY the cloth and surface wear in this existing 4 by 4 character part atlas.',
    'Keep every cell, every part position, crop, scale, rotation, skeleton attachment point, skin coverage, face, anatomy and outline registration exactly unchanged.',
    level==='light'?'Light battle damage: restrained dusty fabric, small frayed edges and a few shallow tears on skirt/veil; lightly scuffed gloves and shoes.':'Heavy battle damage: clearly torn and frayed skirt/veil fabric, missing small cloth-edge fragments, dusty fabric and scratched trim. Keep torso and pelvis fully covered by intact underlayers.',
    'Preserve the same adult character and original painting style. Do not redesign the costume. Do not add wounds, blood, nudity, new objects, labels or background.',
    'The head/face/hair remain registered and recognizable. Sword stays straight and the hand attachment is unchanged.',
    'Output the same square RGBA transparent atlas with the same 16 cells and exact part alignment. Only damage the existing artwork. Do not rearrange the atlas.'
  ].join('\n');
}

function imageEndpoint(base){
  const url=new URL(base);
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw new Error('请填写有效的 HTTP(S) 图像接口地址');
  if(url.search||url.hash)throw new Error('接口地址不要包含密钥或查询参数');
  if(!/\/images\/edits\/?$/.test(url.pathname))url.pathname=url.pathname.replace(/\/$/,'')+'/images/edits';
  return url.href;
}

export function createWorkflowController({getProject,replaceProject,modal,closeModal,toast}){
  let config={url:'',model:'',key:'',transparent:true},source=null,sourceName='',busy=false,controller=null,outputs={},candidate=null;
  let status='上传角色参考，由图像模型重绘独立部件。结果需要检查设计一致性和绑定。',error='',stage=-1,scopeDamage=true,extraPrompt='',open=false;
  const labels=['重绘部件图集','检查透明部件','绑定与动作','轻度战损','重度战损','完成角色包'];
  function cleanError(e){
    let message=String(e?.message||e);if(config.key)message=message.split(config.key).join('[已隐藏]');
    if(/Failed to fetch|NetworkError|Load failed/.test(message))message='无法连接图像服务。请检查地址、CORS，以及 HTTPS 页面访问本地 HTTP 的限制。';
    return message.slice(0,700);
  }
  function settingsHTML(){
    return '<section data-image-settings class="image-settings"><p class="help-text">图像创作用于拆层、补齐遮挡区域和生成战损。请求直接发送到你填写的兼容 Images Edits 接口。</p>'+
      '<label class="field"><span>图像 API 地址</span><input name="image-api-url" class="input" value="'+escape(config.url)+'" placeholder="https://你的服务/v1" autocomplete="off"></label>'+
      '<label class="field"><span>图像模型 ID</span><input name="image-api-model" class="input" value="'+escape(config.model)+'" placeholder="服务商提供的图像编辑模型 ID" autocomplete="off"></label>'+
      '<label class="field"><span>API Key · 仅本次会话</span><input type="password" name="image-api-key" class="input" placeholder="'+(config.key?'已保存；留空保留':'本地服务可留空')+'" autocomplete="off"></label>'+
      '<label class="checkbox-row"><input type="checkbox" name="image-transparent"'+(config.transparent?' checked':'')+'>发送透明背景参数 background=transparent</label>'+
      '<button class="btn secondary full" data-save-image-settings>保存图像连接</button><p class="help-text tiny" data-image-setting-status>图片与提示词会发送给所选服务；密钥不保存到工程或浏览器缓存。</p></section>';
  }
  function bindSettings(container){
    const host=container.querySelector('[data-image-settings]');if(!host)return;
    host.querySelector('[data-save-image-settings]').onclick=()=>{
      try{
        if(busy)throw new Error('当前任务结束后再修改连接');
        const url=host.querySelector('[name="image-api-url"]').value.trim(),model=host.querySelector('[name="image-api-model"]').value.trim();
        const target=imageEndpoint(url);if(!model)throw new Error('请填写图像模型 ID');
        const same=config.url&&new URL(config.url).origin===new URL(target).origin;
        config={url,model,key:host.querySelector('[name="image-api-key"]').value.trim()||(same?config.key:''),transparent:host.querySelector('[name="image-transparent"]').checked};
        host.querySelector('[name="image-api-key"]').value='';host.querySelector('[data-image-setting-status]').textContent='连接已配置；实际图像请求尚未验证。';
        const start=document.getElementById('startPipelineBtn');if(start)start.disabled=!source||busy;
        toast('图像连接已保存，仅本次页面会话有效');
      }catch(e){host.querySelector('[data-image-setting-status]').textContent=cleanError(e);}
    };
  }
  function ensureActive(){if(controller?.signal.aborted)throw new DOMException('请求已取消','AbortError');}
  async function imageRequest(input,prompt){
    ensureActive();
    const endpoint=imageEndpoint(config.url),inputResponse=await fetch(input,{signal:controller.signal});
    if(!inputResponse.ok)throw new Error('输入角色图片无法读取');
    const blob=await inputResponse.blob(),form=new FormData();ensureActive();
    form.append('image',blob,'reference.png');form.append('model',config.model);form.append('prompt',prompt);form.append('n','1');
    if(config.transparent)form.append('background','transparent');
    const headers={};if(config.key)headers.Authorization='Bearer '+config.key;
    const timeout=setTimeout(()=>controller?.abort('timeout'),240000);
    try{
      const response=await fetch(endpoint,{method:'POST',headers,body:form,signal:controller.signal});
      if(response.ok&&response.headers.get('content-type')?.startsWith('image/'))return await blobData(await response.blob());
      const raw=await response.text();let result;try{result=JSON.parse(raw);}catch{throw new Error('图像接口返回的不是 JSON 或图片（HTTP '+response.status+'）');}
      if(!response.ok)throw new Error('图像服务 HTTP '+response.status+'：'+String(result.error?.message||result.message||'请求失败'));
      const value=result.data?.[0]||result.images?.[0];
      if(value?.b64_json)return 'data:image/png;base64,'+value.b64_json;
      if(typeof value==='string'&&value.startsWith('data:image/'))return value;
      if(value?.url){const remote=await fetch(value.url,{signal:controller.signal});if(!remote.ok)throw new Error('生成图片的下载地址无法访问');return await blobData(await remote.blob());}
      throw new Error('图像服务未返回 data[0].b64_json 或 data[0].url');
    }finally{clearTimeout(timeout);}
  }
  function progress(index,text){stage=index;status=text;render();}
  async function normalizeVariant(src,width,height){
    const image=await imageFrom(src);ensureActive();analyseAtlas(image);
    if(image.width===width&&image.height===height)return src;
    if(Math.abs(image.width/image.height-width/height)>.03)throw new Error('战损图集比例改变，无法保持部件对齐，请重新生成');
    const c=document.createElement('canvas');c.width=width;c.height=height;c.getContext('2d').drawImage(image,0,0,width,height);return c.toDataURL('image/png');
  }
  function compose(){
    if(!outputs.normal||!outputs.info)return null;
    const textures={normal:{src:outputs.normal,width:outputs.info.width,height:outputs.info.height}};
    for(const id of ['light','heavy'])if(outputs[id])textures[id]={src:outputs[id],width:outputs.info.width,height:outputs.info.height};
    const p=createLayeredProject({textures,rects:outputs.info.rects,name:(sourceName||getProject().name)+' · 分层',sourceSrc:source});
    p.creation={method:'image_api_atlas',generatedAt:new Date().toISOString(),model:config.model,steps:labels.filter((_,i)=>i<=stage),motions:'editable_templates'};
    return p;
  }
  async function start(){
    if(busy)return;
    try{imageEndpoint(config.url);if(!config.model)throw new Error('先保存图像服务连接');if(!source)throw new Error('请先选择角色图');}
    catch(e){error=cleanError(e);render();return;}
    busy=true;error='';controller=new AbortController();candidate=null;
    try{
      if(!outputs.normal){progress(0,'正在拆分角色并补齐隐藏表面。这一步会调用图像模型。');outputs.normal=await imageRequest(source,atlasPrompt+(extraPrompt?'\nAdditional character requirements: '+extraPrompt:''));}
      ensureActive();progress(1,'检查 16 个透明部件与图集布局…');
      try{const decoded=await imageFrom(outputs.normal);ensureActive();outputs.info=analyseAtlas(decoded);}
      catch(e){if(!controller.signal.aborted)outputs={};throw e;}
      progress(2,'正在组装独立图层、建立绑定，并载入可编辑动作模板…');candidate=compose();
      if(scopeDamage){
        if(!outputs.light){progress(3,'生成轻度战损，保持每个部件与绑定位置一致…');outputs.light=await normalizeVariant(await imageRequest(outputs.normal,damagePrompt('light')),outputs.info.width,outputs.info.height);}
        if(!outputs.heavy){progress(4,'生成重度战损，保留完整遮盖与同一套骨骼…');outputs.heavy=await normalizeVariant(await imageRequest(outputs.normal,damagePrompt('heavy')),outputs.info.width,outputs.info.height);}
      }
      ensureActive();const completed=compose();
      const errors=validateProject(completed);if(errors.length)throw new Error(errors[0]);
      stage=5;candidate=completed;candidate.creation.steps=[...labels];status='分层角色包已准备好。应用后可逐层修正位置、遮挡顺序和动作。';
    }catch(e){
      error=controller.signal.aborted?(controller.signal.reason==='timeout'?'图像请求超时。已完成的步骤会保留，可继续重试。':'已取消请求。已完成的步骤保留在本次会话。'):cleanError(e);
      stage=Math.min(stage,4);candidate=null;
      try{const partial=compose();if(partial&&!validateProject(partial).length)candidate=partial;}catch{}
      status=outputs.normal?'任务暂停；原工程保持不变。可检查连接后从未完成步骤继续。':'任务暂停；未通过检查的图集已丢弃，下次会重新生成。原工程保持不变。';
    }finally{busy=false;controller=null;render();}
  }
  function render(){
    if(!open)return;
    modal('AI 重绘部件图集 · 实验流程',
      '<div class="workflow-lead"><span class="eyebrow">IMAGE TO LAYERS</span><h2>生成部件，再校准动作。</h2><p>模型会重新绘制图片，可能改变服装、比例和细节。需要保留原画时，请返回“创建角色 → 保留原画 · 圈选拆层”。</p></div>'+
      '<div class="workflow-source"><div class="workflow-source-image">'+(source?'<img alt="输入角色" src="'+escape(source)+'">':icon('image',32))+'</div><div><strong>'+escape(sourceName||'当前角色')+'</strong><p>一张完整角色图</p><button class="btn secondary small" id="workflowChooseImage"'+(busy?' disabled':'')+'>选择图片</button> <button class="btn ghost small" id="workflowCurrentImage"'+(busy?' disabled':'')+'>使用当前角色</button></div></div>'+
      '<div class="workflow-steps">'+labels.map((label,i)=>'<div class="workflow-step '+(stage===i?'current':stage>i?'done':'')+'"><span>'+icon(stage>i?'check':i===0?'scissors':i===2?'bone':i===5?'folder':'image',15)+'</span><strong>'+label+'</strong><small>'+(i===0?'AI 图像编辑':i===1?'透明度与布局':i===2?'绑定 + 动作模板':i<5?'AI 图像编辑':'可编辑工程')+'</small></div>').join('')+'</div>'+
      '<div class="workflow-status" aria-live="polite">'+(busy?'<span class="loading-dot"></span>':'')+escape(status)+'</div>'+
      (error?'<div class="workflow-error" role="alert">'+escape(error)+'</div>':'')+
      (outputs.normal?'<div class="workflow-outputs">'+['normal','light','heavy'].filter(id=>outputs[id]).map(id=>'<div><img alt="'+id+' 图集" src="'+escape(outputs[id])+'"><span>'+({normal:'常态 · 16 部件',light:'轻度战损',heavy:'重度战损'}[id])+'</span></div>').join('')+'</div>':'')+
      '<details class="workflow-connection"'+(!config.url?' open':'')+'><summary>图像服务连接 '+(config.url?'· 已配置':'· 尚未配置')+'</summary>'+settingsHTML()+'</details>'+
      '<details class="workflow-options"><summary>生成选项与补充要求</summary><label class="checkbox-row"><input type="checkbox" id="workflowDamage"'+(scopeDamage?' checked':'')+(busy?' disabled':'')+'>同时生成轻度与重度战损</label><label class="field"><span>补充要求</span><textarea id="workflowExtra" class="input" rows="3"'+(busy?' disabled':'')+' placeholder="保留角色设计、服装颜色、武器形状等">'+escape(extraPrompt)+'</textarea></label><p class="help-text">绑定使用可调整的双足角色模板；模型的关节补绘和部件比例仍需在画布中检查。动作由可编辑模板初始化，可继续用动作 AI 修改。</p></details>'+
      '<div class="workflow-demo"><span>也可以查看手工校准的动作示例。</span><button id="workflowDemoBtn" class="btn ghost small"'+(busy?' disabled':'')+'>打开改进的动作示例</button></div>',
      (busy?'<button class="btn secondary" id="cancelPipelineBtn">取消当前请求</button>':
      (outputs.normal?'<button class="btn ghost" id="resetPipelineBtn">重新生成全部</button>':'')+'<button class="btn secondary" id="startPipelineBtn"'+(!source||!config.url?' disabled':'')+'>'+icon('sparkles',16)+(outputs.normal?'继续未完成步骤':'开始生成部件')+'</button>')+
      (candidate&&!busy?'<button class="btn primary" id="applyPipelineBtn">'+(stage===5?'应用完整角色包':'保留已完成部分')+'</button>':''));
    document.querySelector('.modal')?.classList.add('workflow-modal');
    bindSettings(document.getElementById('dialogRoot'));
    document.getElementById('workflowChooseImage').onclick=()=>{
      const input=document.createElement('input');input.type='file';input.accept='image/*';input.onchange=async()=>{if(!input.files[0])return;try{source=await blobData(input.files[0]);sourceName=input.files[0].name.replace(/\.[^.]+$/,'');outputs={};candidate=null;stage=-1;error='';render();}catch(e){toast(cleanError(e),true);}};input.click();
    };
    document.getElementById('workflowCurrentImage').disabled=!getProject().asset?.src;
    document.getElementById('workflowCurrentImage').onclick=()=>{source=getProject().asset?.src||'';sourceName=getProject().name;outputs={};candidate=null;stage=-1;error='';render();};
    document.getElementById('workflowDamage').onchange=e=>{scopeDamage=e.target.checked;};
    document.getElementById('workflowExtra').oninput=e=>{extraPrompt=e.target.value;};
    document.getElementById('startPipelineBtn')?.addEventListener('click',start);
    document.getElementById('resetPipelineBtn')?.addEventListener('click',()=>{outputs={};candidate=null;stage=-1;error='';status='已清空创作候选；点击开始后重新生成全部部件与战损。';render();});
    document.getElementById('cancelPipelineBtn')?.addEventListener('click',()=>controller?.abort('cancel'));
    document.getElementById('applyPipelineBtn')?.addEventListener('click',async()=>{try{if(!candidate)throw new Error('尚无可应用的角色包');const errors=validateProject(candidate);if(errors.length)throw new Error(errors[0]);await replaceProject(copy(candidate),'应用分层角色包');open=false;closeModal();toast('图层、动作与外观已载入，可以继续手工编辑');}catch(e){toast(cleanError(e),true);}});
    document.getElementById('workflowDemoBtn').onclick=async()=>{try{await replaceProject(await loadLayeredDemo(),'打开改进的动作示例');open=false;closeModal();toast('动作示例已打开');}catch(e){toast(cleanError(e),true);}};
    const close=document.getElementById('closeDialogBtn');close?.addEventListener('click',()=>{open=false;});
  }
  return {
    open(){open=true;if(!source){source=getProject().asset?.src||'';sourceName=getProject().name;}render();},
    settingsHTML,bindSettings,
    notifyClosed(){open=false;},
    hasConnection:()=>Boolean(config.url&&config.model),
    isBusy:()=>busy
  };
}

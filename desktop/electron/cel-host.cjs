'use strict';

const {randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const {join} = require('node:path');
const {createCelAssistant} = require('./cel-assistant.cjs');
const {createWorkflowStore} = require('./cel-workflows.cjs');

const providers = new Map([['art','GRSai · GPT Image 2.6'], ['h3','本地 H3'], ['wan3','GRSai · Wan 3'], ['seedance','EVA · Seedance 2.5'], ['workflow','外置 ComfyUI 工作流']]);
const CANDIDATE_STATES = new Set(['pending', 'backup', 'reference', 'adopted', 'discarded']);
const validId = id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const fail = publicMessage => { throw Object.assign(Error(publicMessage), {publicMessage}); };
const message = error => error?.publicMessage || '无法处理本次请求，请检查本机环境及工作目录。';
const integer = (n, a, b) => Number.isInteger(n) && n >= a && n <= b;
const label = str => typeof str === 'string' ? str.trim().slice(0, 80) : '';
const video = job => ['wan3','seedance'].includes(job.provider);
const serial = i => String(i).padStart(4,'0') + '.png';
const hasFile = async path => (await fs.lstat(path).catch(()=>null))?.isFile() === true;

function png(buffer, job) {
  if (!(buffer instanceof ArrayBuffer || Buffer.isBuffer(buffer)) || buffer.byteLength > 24*1024*1024) fail('PNG 过大或无效。');
  const bytes = Buffer.from(buffer);
  if (bytes.length < 33 || bytes.toString('hex',0,8) !== '89504e470d0a1a0a' || bytes.toString('ascii',12,16) !== 'IHDR'
      || bytes.readUInt32BE(16) !== job.width || bytes.readUInt32BE(20) !== job.height) fail('画格与输入板尺寸不符。');
  return bytes;
}

function spec(data) {
  const {provider, width, height, frames, seed, port, prompt, guides, foot, color} = data;
  if (!providers.has(provider) || !integer(width,32,2048) || !integer(height,32,2048) || !integer(frames,1,175)
      || !integer(seed,0,2147483647) || !integer(port,1,65535) || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 10000
      || !Array.isArray(guides) || guides.length > 8 || guides.some((n,i)=>!integer(n,1,frames-2) || i && n <= guides[i-1])
      || !Array.isArray(foot) || foot.length !== 2 || !integer(foot[0],0,width) || !integer(foot[1],0,height)
      || typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) fail('请检查画幅、帧数、脚底、姿势帧号和提示词。');
  if (provider !== 'h3' && guides.length) fail('中间姿势只适用于 H3。');
  return {provider, width, height, frames, seed, port, prompt, guides, foot, color,
    end:data.end === true, character:label(data.character), action:label(data.action),
    fps:provider === 'wan3' ? 30 : 24, created:Date.now(), localId:randomUUID(), status:'submitting'};
}

async function write(dir, job) {
  const tmp = join(dir,randomUUID()+'.tmp');
  await fs.writeFile(tmp, JSON.stringify(job,null,2), {flag:'wx',flush:true});
  await fs.rename(tmp,join(dir,'job.json'));
}

function createWorkshop({root,assistant,confirm,open,models=require('./cel-models.cjs'),decoder=require('./cel-decode.cjs'),workflowDirs=[]}) {
  let sending = false, current;
  const reading = new Set();
  const workflowStore = createWorkflowStore({ dirs: workflowDirs });
  const keyFor = job => (job.provider === 'h3' || job.provider === 'workflow') ? undefined : assistant.key(job.provider === 'seedance' ? 'eva' : 'grsai');
  async function read(localId) {
    if (!validId(localId)) fail('无效任务。');
    const dir = join(root,localId);
    if (!(await fs.lstat(dir)).isDirectory()) fail('无效目录。');
    const meta = join(dir,'job.json');
    const info = await fs.lstat(meta);
    if (!info.isFile() || info.size > 128*1024) fail('任务记录无效。');
    const job = JSON.parse(await fs.readFile(meta,'utf8'));
    if (job.localId !== localId || !providers.has(job.provider)) fail('任务记录无效。');
    if (job.status === 'submitting' && current !== localId) {
      job.status = 'unknown';
      job.error = '上次提交未收到回执，请在服务端核对，避免重复计费。';
    }
    return {job,dir};
  }
  async function submit(data) {
    if (sending) fail('正在提交，请勿重复点击。');
    sending = true;
    try {
      const job = spec(data);
      current = job.localId;
      const dir = join(root,job.localId);
      const inputs = new Map();
      if (job.provider !== 'art') {
        inputs.set('first',png(data.first,job));
        if (job.end) inputs.set('last',png(data.last,job));
        job.guides.forEach((n,i)=>inputs.set('guide-'+n,png(data.poses[i],job)));
      }
      if (video(job) && !await decoder.hasDecoder()) fail('请先将 FFmpeg 和 ffprobe 加入 PATH，再启动编辑器。');
      const key = await keyFor(job);
      if (job.provider !== 'h3' && !await confirm(job,providers.get(job.provider))) return null;
      await fs.mkdir(root,{recursive:true});
      await fs.mkdir(dir);
      await write(dir,job);
      try {
        for (const [name,bytes] of inputs) await fs.writeFile(join(dir,name+'.png'),bytes,{flag:'wx'});
        job.id = (await models.submit(job,{dir,key})).id;
        job.status = 'running';
      } catch (error) {
        const sent = await hasFile(join(dir,'.cel-submitted'));
        job.status = sent ? 'unknown' : 'failed';
        job.error = message(error) + (sent ? ' 请核对服务记录，勿重复提交。' : '');
      }
      await write(dir,job);
      return job;
    } finally { sending = false; current = undefined; }
  }
  async function poll(localId) {
    if (reading.has(localId)) fail('正在读取此任务。');
    reading.add(localId);
    try {
      const {job,dir} = await read(localId);
      if (!['running', 'queued', 'pending_check', 'pending_fetch'].includes(job.status)) return job;
      if (job.provider === 'workflow') {
        const entry = workflowStore.get(job.templateId, job.templateRevision);
        const result = await models.pollWorkflow(job, entry, {dir});
        Object.assign(job, result);
        if (result.status === 'done' && result.lossy && await hasFile(join(dir, 'video.mp4')) && await decoder.hasDecoder()) {
          Object.assign(job, await decoder.decode(dir, job));
        }
        await write(dir, job);
        return job;
      }
      const downloaded = video(job) && await hasFile(join(dir,'video.mp4'));
      const result = downloaded ? {status:'done'} : await models.poll(job,{dir,key:await keyFor(job)});
      if (result.status === 'done' && video(job)) Object.assign(job,await decoder.decode(dir,job));
      job.status = result.status;
      if (result.status === 'failed') job.error = result.error;
      if (result.status !== 'running') await write(dir,job);
      return job;
    } finally { reading.delete(localId); }
  }
  async function refreshWorkflows(dirs) {
    return workflowStore.refresh(dirs);
  }
  async function probeWorkflow(port, templateId, revision, options = {}) {
    const entry = workflowStore.get(templateId, revision);
    if (!entry) fail(`未找到工作流模板 ${templateId}@${revision}。`);
    return models.probeWorkflow(port, entry, options);
  }
  async function submitWorkflow(data) {
    if (sending) fail('正在提交，请勿重复点击。');
    sending = true;
    try {
      const { templateId, revision, port = 18826, values = {}, uploads = {}, requireLossless = false } = data || {};
      const entry = workflowStore.get(templateId, revision);
      if (!entry) fail(`未找到已加载的工作流模板 ${templateId}@${revision}。`);
      if (!integer(port, 1, 65535)) fail('ComfyUI 端口无效。');
      const localId = randomUUID();
      const dir = join(root, localId);
      const job = {
        provider: 'workflow',
        templateId: entry.manifest.template_id,
        templateRevision: entry.manifest.revision,
        templateTitle: entry.manifest.title,
        kind: entry.manifest.kind,
        slotsSha256: entry.slotsSha256,
        graphSha256: entry.graphSha256,
        outputs: entry.manifest.outputs,
        port,
        width: Number(values.width || 1280),
        height: Number(values.height || 768),
        frames: Number(values.length || 39),
        fps: entry.manifest.fps || 24,
        seed: Number(values.seed || 0),
        prompt: String(values.action || values.effect || values.prompt || ''),
        character: label(data.character),
        action: label(data.action || entry.manifest.kind),
        batchId: label(data.batchId),
        profileRevision: Number.isInteger(data.profileRevision) ? data.profileRevision : null,
        foot: Array.isArray(data.foot) && data.foot.length === 2 ? data.foot : [640, 680],
        color: typeof data.color === 'string' && /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : '#17b58c',
        candidateState: 'pending',
        candidateNote: '',
        created: Date.now(),
        localId,
        status: 'submitting',
      };
      current = localId;
      await fs.mkdir(root, { recursive: true });
      await fs.mkdir(dir);
      await write(dir, job);
      try {
        const res = await models.submitWorkflow(job, entry, values, { dir, uploads, requireLossless });
        job.id = res.id;
        job.resolvedValues = res.resolved;
        job.status = 'running';
      } catch (error) {
        const sent = await hasFile(join(dir, '.cel-submitted'));
        job.status = sent ? 'pending_check' : 'failed';
        job.error = message(error) + (sent ? ' 请核对服务记录，勿重复提交。' : '');
      }
      await write(dir, job);
      return job;
    } finally { sending = false; current = undefined; }
  }
  async function setCandidateState(localId, state, note = '') {
    if (!CANDIDATE_STATES.has(state)) fail('无效的候选状态。');
    const { job, dir } = await read(localId);
    if (state === 'adopted' && job.status !== 'done') fail('请先取回完整原片后再标记采用。');
    job.candidateState = state;
    job.candidateNote = typeof note === 'string' ? note.trim().slice(0, 300) : '';
    job.updated = Date.now();
    await write(dir, job);
    return job;
  }
  async function dirBytes(dir) {
    let total = 0;
    const files = [];
    async function walk(cur) {
      const items = await fs.readdir(cur, { withFileTypes: true }).catch(() => []);
      for (const it of items) {
        const full = join(cur, it.name);
        if (it.isDirectory()) await walk(full);
        else if (it.isFile()) {
          const st = await fs.lstat(full);
          total += st.size;
          files.push(full);
        }
      }
    }
    await walk(dir);
    return { total, files };
  }
  async function planCleanup(localIds = []) {
    const removable = [];
    const protectedItems = [];
    let totalBytes = 0;
    for (const id of [...new Set(localIds)]) {
      try {
        const { job, dir } = await read(id);
        if (job.candidateState === 'adopted') {
          protectedItems.push({ localId: id, reason: '已采用版本受保护，禁止删除。' });
          continue;
        }
        if (['submitting', 'running', 'queued', 'pending_check', 'pending_fetch'].includes(job.status)) {
          protectedItems.push({ localId: id, reason: '未完成或待查任务受保护，禁止删除。' });
          continue;
        }
        const info = await dirBytes(dir);
        totalBytes += info.total;
        removable.push({ localId: id, dir, bytes: info.total, files: info.files, character: job.character, action: job.action });
      } catch {
        protectedItems.push({ localId: id, reason: '任务目录无效或已不存在。' });
      }
    }
    return { removable, protected: protectedItems, totalBytes };
  }
  async function confirmCleanup(localIds = [], confirmed = false) {
    if (confirmed !== true) fail('淘汰清理必须经用户明确确认后才可执行。');
    const plan = await planCleanup(localIds);
    const deleted = [];
    for (const item of plan.removable) {
      await fs.rm(item.dir, { recursive: true, force: true });
      deleted.push(item.localId);
    }
    return { deleted, protected: plan.protected, freedBytes: plan.totalBytes };
  }
  return {
    async status() {return {...await assistant.status(), decoder:await decoder.hasDecoder()};},
    save:assistant.save, clear:assistant.clear, plan:assistant.plan, cancel:assistant.cancel,
    probe:port=>models.probe(port), submit, poll,
    workflows:()=>workflowStore.snapshot(), refreshWorkflows, probeWorkflow, submitWorkflow,
    setCandidateState, planCleanup, confirmCleanup,
    async list() {
      const jobs = [];
      const files = await fs.readdir(root).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
      for (const id of files.filter(validId)) {
        try { jobs.push((await read(id)).job); }
        catch { /* A damaged entry must not hide the other takes. */ }
      }
      return jobs.sort((a,b)=>b.created-a.created);
    },
    async frame(localId,n) {
      const {job,dir} = await read(localId);
      if (job.status !== 'done' || !integer(n,0,job.frames-1)) fail('请先取回完整的原片。');
      if (!(await fs.lstat(join(dir,'raw'))).isDirectory()) fail('画格目录无效。');
      const file = join(dir,'raw',serial(n));
      const info = await fs.lstat(file);
      if (!info.isFile() || info.size > 24*1024*1024) fail('画格无效。');
      const bytes = png(await fs.readFile(file),job);
      return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
    },
    async reveal(id) {if (await open((await read(id)).dir)) fail('无法打开工作目录。');}
  };
}

function registerCelHost({app,ipcMain,safeStorage,dialog,shell,aiStore},window) {
  const userData = app.getPath('userData');
  const assistant = createCelAssistant({safeStorage,userData});
  const defaultWorkflowDirs = [
    process.env.PORTABLE_EXECUTABLE_DIR ? join(process.env.PORTABLE_EXECUTABLE_DIR, 'workflows') : '',
    join(userData, 'workflows'),
    process.resourcesPath ? join(process.resourcesPath, 'workflows') : '',
    join(__dirname, '..', '..', 'workflows'),
  ].filter(Boolean);
  const api = createWorkshop({root:join(userData,'cel-workshop'),assistant,workflowDirs:defaultWorkflowDirs,open:dir=>shell.openPath(dir),
    async confirm(job,name) {
      const media = job.provider === 'art' ? '仅发送提示词，生成一张透明原画' :
        '发送提示词和首' + (job.end ? '尾' : '') + '帧，生成 4 秒视频';
      const choice = await dialog.showMessageBox(window(),{type:'question',title:'确认付费生成',
        message:name+' · '+job.width+' × '+job.height,detail:media+'。素材将交给该服务商，按其账户规则计费。请确认素材可上传。若已有任务，请取消并刷新原任务。',
        buttons:['取消','上传并生成一次'],defaultId:0,cancelId:0});
      return choice.response === 1;
    }});
  const origRefresh = api.refreshWorkflows;
  api.refreshWorkflows = async extraDirs => {
    const customDir = aiStore ? (await aiStore.get().catch(() => null))?.comfyui?.workflowDir : '';
    const dirs = Array.isArray(extraDirs) && extraDirs.length ? extraDirs : [customDir, ...defaultWorkflowDirs].filter(Boolean);
    return origRefresh(dirs);
  };
  for (const [name,handler] of Object.entries(api)) {
    ipcMain.handle('kuro:cel:'+name,async (event,...args)=>{
      const contents = window()?.webContents;
      if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame
          || !contents.getURL().startsWith('app://atelier-motion/')) return {error:'无效的工作区。'};
      try {return {value:await handler(...args)};}
      catch (error) {return {error:message(error)};}
    });
  }
  app.on('before-quit',assistant.cancel);
  app.on('window-all-closed',assistant.cancel);
}

module.exports = {registerCelHost,createWorkshop};

'use strict';

// Only the main process supplies the job directory and transient API key.
const { createHash, randomUUID } = require('node:crypto');
const { lookup } = require('node:dns');
const fs = require('node:fs/promises');
const https = require('node:https');
const { join } = require('node:path');

const GRS = 'https://grsai.dakka.com.cn';
const ART = 'https://grsaiapi.com';
const EVA = 'https://api.eveapis.com';
const MB = 1024 * 1024;
const weights = {
  unet: ['UNETLoader', 'unet_name', 'minimax_h3_fl2va_pruned_int8_convrot.safetensors'],
  lora: ['LoraLoaderModelOnly', 'lora_name', 'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors'],
  clip: ['CLIPLoader', 'clip_name', 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'],
  vae: ['VAELoader', 'vae_name', 'minimax_h3_video_vae_int8_convrot.safetensors']
};

function fail(publicMessage) {
  throw Object.assign(Error(publicMessage), { publicMessage });
}
function server(port = 18826) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail('ComfyUI 端口无效。');
  return 'http://127.0.0.1:' + port;
}
function ticket(id) {
  if (typeof id !== 'string' || !/^[\w-]{1,256}$/.test(id)) fail('服务没有返回有效的任务编号，请在服务端核对，勿重复提交。');
  return id;
}
function authorize(key) {
  if (typeof key !== 'string' || !/^[!-~]{1,1024}$/.test(key)) fail('请先配置对应的视频服务密钥。');
  return { Authorization: 'Bearer ' + key };
}
function timeout(signal, ms = 60000) {
  const limit = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, limit]) : limit;
}
async function bytes(stream, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > max) fail('服务返回的内容超过大小限制。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
async function request(url, options = {}) {
  let reply;
  try {
    reply = await fetch(url, { ...options, redirect: 'manual', signal: timeout(options.signal, options.ms) });
  } catch {
    fail('连接中断或超时。已请求生成的任务请先核对服务记录，勿重复提交。');
  }
  if (options.content && [301, 302, 303, 307, 308].includes(reply.status)) {
    await reply.body?.cancel();
    return download(reply.headers.get('location'), options.signal);
  }
  if (!reply.ok) {
    await reply.body?.cancel();
    fail('服务请求失败（HTTP ' + reply.status + '）。请检查密钥、可用额度或模型配置。');
  }
  if (options.method === 'PUT') {
    await reply.body?.cancel();
    return;
  }
  const data = await bytes(reply.body, options.content ? 160 * MB : 24 * MB);
  if (options.content || options.png) return data;
  try { return JSON.parse(data.toString()); }
  catch { fail('服务未返回有效的 JSON，请先核对服务记录。'); }
}
function post(url, data, headers, signal) {
  return request(url, { method: 'POST', body: JSON.stringify(data), headers: { ...headers, 'Content-Type': 'application/json' }, signal, ms: 110000 });
}

async function probe(port, overrides = {}, signal) {
  const result = { ready: false, busy: false, models: {}, missing: [] };
  for (const [role, [, , name]] of Object.entries(weights)) {
    const value = overrides[role] || name;
    if (typeof value !== 'string' || !/^[\p{L}\p{N} ._()-]{1,180}\.safetensors$/u.test(value)) fail('请仅填写本地模型文件名。');
    result.models[role] = value;
  }
  const base = server(port);
  try {
    const get = suffix => request(base + suffix, { signal, ms: 4500 });
    const queue = await get('/queue');
    result.busy = Boolean(queue.queue_running.length || queue.queue_pending.length);
    const nodes = [...Object.values(weights).map(([node]) => node), 'MiniMaxH3ImageToVideo', 'MiniMaxH3AddGuide'];
    const info = await Promise.all(nodes.map(name => get('/object_info/' + name)));
    nodes.forEach((node, index) => {
      const detail = info[index]?.[node];
      if (!detail) result.missing.push(node);
      else if (index < 4) {
        const role = Object.keys(weights)[index];
        const choices = detail.input?.required?.[weights[role][1]]?.[0];
        if (!Array.isArray(choices) || !choices.includes(result.models[role])) result.missing.push(result.models[role]);
      }
    });
    result.ready = result.missing.length === 0;
  } catch {
    result.error = '无法读取本地 ComfyUI 队列或节点信息，请检查端口和服务。';
  }
  return result;
}

function png(data, job) {
  if (data.length < 33 || data.toString('hex', 0, 8) !== '89504e470d0a1a0a' || data.toString('ascii', 12, 16) !== 'IHDR'
      || data.readUInt32BE(16) !== job.width || data.readUInt32BE(20) !== job.height) fail('画格必须是同一画幅的 PNG。');
  return data;
}
async function board(dir, name, job) {
  const path = join(dir, name + '.png');
  const info = await fs.lstat(path);
  if (!info.isFile() || info.size > 24 * MB) fail('输入图必须是小于 24 MiB 的普通 PNG 文件。');
  return png(await fs.readFile(path), job);
}

// Rebuild the fixed FL2VA graph instead of accepting executable workflow JSON.
async function localGraph(job, boards, base, models, signal) {
  const { width, height, frames: length, prompt, seed } = job;
  const folder = 'kuro-' + randomUUID();
  const graph = {};
  const node = (index, class_type, inputs) => { graph[index] = { class_type, inputs }; };
  node(1, 'UNETLoader', { unet_name: models.unet, weight_dtype: 'default' });
  node(2, 'LoraLoaderModelOnly', { model: ['1', 0], lora_name: models.lora, strength_model: 1 });
  node(3, 'CLIPLoader', { clip_name: models.clip, type: 'minimax', device: 'default' });
  node(4, 'VAELoader', { vae_name: models.vae });
  const store = async (index, name) => {
    const body = new FormData();
    const image = folder + '-' + name + '.png';
    body.append('image', new Blob([boards[name]], { type: 'image/png' }), image);
    const up = await request(base + '/upload/image', { method: 'POST', body, signal });
    if (up.name !== image || up.subfolder || up.type !== 'input') fail('ComfyUI 未接收预期的输入图。');
    node(index, 'LoadImage', { image });
    return [String(index), 0];
  };
  const inputs = { width, height, length, prompt, clip: ['3', 0], vae: ['4', 0], first_frame: await store(5, 'first') };
  if (job.end) inputs.last_frame = boards.first.equals(boards.last) ? inputs.first_frame : await store(6, 'last');
  node(7, 'MiniMaxH3ImageToVideo', inputs);
  let conditioning = ['7', 0];
  for (const [i, frame_idx] of (job.guides || []).entries()) {
    const image = await store(20 + 2 * i, 'guide-' + frame_idx);
    const id = String(21 + 2 * i);
    node(id, 'MiniMaxH3AddGuide', { positive: conditioning, vae: ['4', 0], latent: ['7', 1], frame_idx, image });
    conditioning = [id, 0];
  }
  node(9, 'BasicGuider', { model: ['2', 0], conditioning });
  node(10, 'KSamplerSelect', { sampler_name: 'res_multistep' });
  node(11, 'BasicScheduler', { model: ['2', 0], scheduler: 'simple', steps: 8, denoise: 1 });
  node(12, 'RandomNoise', { noise_seed: seed });
  node(13, 'SamplerCustomAdvanced', { noise: ['12', 0], guider: ['9', 0], sampler: ['10', 0], sigmas: ['11', 0], latent_image: ['7', 1] });
  node(14, 'VAEDecode', { samples: ['13', 0], vae: ['4', 0] });
  node(15, 'SaveImage', { images: ['14', 0], filename_prefix: folder + '/src' });
  return { prompt: graph };
}

const digest = data => createHash('sha256').update(data).digest('hex');
async function uploadEva(name, data, headers, signal) {
  const up = await post(EVA + '/v1/video/uploads', {
    name: name + '.png', media_type: 'image', mime_type: 'image/png', size: data.length, sha256: digest(data)
  }, headers, signal);
  const host = new URL(up.upload_endpoint || EVA);
  if (host.protocol !== 'https:' || host.port || host.username || host.password || !host.hostname.endsWith('.eveapis.com')) {
    fail('拒绝向非 Eva 上传地址发送文件。');
  }
  const url = host.origin + '/v1/video/uploads/' + ticket(up.upload?.id);
  const size = Number(up.chunk_size);
  if (!Number.isSafeInteger(size) || size <= 0 || Math.ceil(data.length / size) > 512) fail('Eva 返回的上传分块大小无效。');
  for (let start = 0; start < data.length; start += size) {
    const body = data.subarray(start, start + size);
    await request(url + '/chunks/' + start / size, {
      method: 'PUT', body, signal,
      headers: { ...headers, 'Content-Type': 'application/octet-stream', 'X-Chunk-SHA256': digest(body) }
    });
  }
  const file = await post(url + '/complete', undefined, headers, signal);
  if (typeof file.url !== 'string' || !file.url) fail('Eva 未返回可用的上传结果。');
  return file.url;
}

async function submit(job, { key, dir, signal } = {}) {
  const { provider, prompt, width, height, frames, seed, guides = [] } = job;
  const local = provider === 'h3', eva = provider === 'seedance';
  const art = provider === 'art';
  if (!local && !eva && !art && provider !== 'wan3') fail('未支持的生成模型。');
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 10000) fail('请填写动作提示词，限一万字。');
  if (!art && !eva && (!Number.isSafeInteger(seed) || seed < 0)) fail('随机种子必须是非负整数。');
  if (!Array.isArray(guides) || guides.length > 16 || (!local && guides.length)) fail('仅本地 H3 支持中间姿势，最多 16 张。');
  if (local) {
    if (![width, height].every(v => Number.isInteger(v) && v >= 32 && v <= 16384 && !(v % 32))) fail('H3 画幅宽高必须是 32 的倍数。');
    if (!Number.isInteger(frames) || frames < 5 || frames > 3600 || (frames - 5) % 17) fail('H3 帧数请选择 22、39、56、73 等 17n+5 的值。');
    if (guides.some((n, i) => !Number.isInteger(n) || n <= (guides[i - 1] || 0) || n >= frames - 1)) fail('中间姿势帧号须递增，且不得占用首尾帧。');
  } else if (art) {
    if (width !== 1024 || height !== 1536 || frames !== 1 || job.end) fail('角色参考使用 1024×1536 单张透明图。');
  } else if (!(width === 640 && height === 640 || width === 1280 && height === 720)) fail('远端使用 640×640 或 1280×720 输入板。');

  const headers = local ? {} : authorize(key);
  const boards = art ? {} : { first: await board(dir, 'first', job) };
  if (job.end) boards.last = await board(dir, 'last', job);
  for (const n of guides) boards['guide-' + n] = await board(dir, 'guide-' + n, job);
  let url, body;
  if (local) {
    const info = await probe(job.port, job.models, signal);
    if (!info.ready) fail(info.error || '本地 H3 缺少节点或模型，请先检查本机环境。');
    if (info.busy) fail('ComfyUI 仍有任务，请待其完成后再生成。');
    const base = server(job.port);
    url = base + '/prompt';
    body = await localGraph(job, boards, base, info.models, signal);
  } else if (art) {
    url = ART + '/v1/api/generate';
    body = { model: 'gpt-image-2.6', prompt, images: [], aspectRatio: '1024x1536', quality: 'auto',
      replyType: 'async', outputFormat: 'png', background: 'transparent' };
  } else {
    const ratio = width === height ? '1:1' : '16:9';
    const resolution = width === height ? '480p' : '720p';
    if (eva) {
      url = EVA + '/v1/videos';
      const first = await uploadEva('first', boards.first, headers, signal);
      body = { model: 'seedance-2-5-second-line-u', seconds: 4, resolution, aspect_ratio: ratio, prompt, first_frame_image: first };
      if (job.end) body.last_frame_image = boards.first.equals(boards.last) ? first : await uploadEva('last', boards.last, headers, signal);
      headers['Idempotency-Key'] = randomUUID();
    } else {
      url = GRS + '/v1/api/generate';
      const image = data => 'data:image/png;base64,' + data.toString('base64');
      body = { model: 'wan-3.0', replyType: 'async', duration: 4, resolution, aspectRatio: ratio, prompt, seed, audio: false, firstFrame: image(boards.first) };
      if (job.end) body.lastFrame = image(boards.last);
    }
  }
  // A lost acknowledgement can still mean a charge. Never retry the submit on poll or restart.
  try {
    await fs.writeFile(join(dir, '.cel-submitted'), JSON.stringify({ provider, request: headers['Idempotency-Key'] }), { flag: 'wx', flush: true });
  } catch (error) {
    if (error.code === 'EEXIST') fail('该任务已请求生成，请核对服务记录，不要重复提交。');
    throw error;
  }
  const result = await post(url, body, headers, signal);
  if (result.status === 'violation') fail('服务商拒绝了本次内容请求。');
  return { id: ticket(local ? result.prompt_id : result.id) };
}

// Only follow media URLs from an authenticated provider response. No credentials,
// redirects or connection reuse on CDN requests. Pin the checked IPv4 at connect.
function publicAddress(host, options, callback) {
  lookup(host, { family: 4 }, (error, ip) => {
    if (error) return callback(error);
    const [a, b] = ip.split('.').map(Number);
    if (!a || a >= 224 || [10, 127].includes(a) || (a === 100 && b >= 64 && b < 128)
        || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32)
        || (a === 192 && [0, 168].includes(b)) || (a === 198 && [18, 19].includes(b))) {
      return callback(Error('Invalid media host'));
    }
    callback(null, ip, 4);
  });
}
async function download(source, signal) {
  let url;
  try { url = new URL(source); }
  catch { fail('未收到有效的素材下载地址。'); }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !/\.[a-z]{2,}$/i.test(url.hostname)) {
    fail('素材下载地址不符合安全要求。');
  }
  try {
    const res = await new Promise((resolve, reject) => {
      https.get(url, { agent: false, family: 4, lookup: publicAddress, signal: timeout(signal, 120000) }, resolve)
        .on('error', reject);
    });
    if (res.statusCode !== 200) {
      res.destroy();
      fail('视频服务尚未提供可下载的完整视频。');
    }
    return await bytes(res, 160 * MB);
  } catch {
    fail('素材下载失败，请刷新原任务，无需重新生成。');
  }
}

async function save(path, data) {
  const temp = path + '-' + randomUUID() + '.part';
  await fs.writeFile(temp, data, { flag: 'wx' });
  try { await fs.rename(temp, path); }
  finally { await fs.rm(temp, { force: true }); }
}

async function frameFolder(dir) {
  const raw = join(dir, 'raw');
  await fs.mkdir(raw, { recursive: true });
  if (!(await fs.lstat(raw)).isDirectory()) fail('原始画格目录无效。');
  return raw;
}

async function localResult(job, id, dir, signal) {
  const base = server(job.port);
  const task = (await request(base + '/history/' + id, { signal }))[id];
  if (!task) {
    const q = await request(base + '/queue', { signal });
    if ([...q.queue_pending, ...q.queue_running].some(row => row[1] === id)) return { status: 'running' };
    fail('本地队列和历史暂未找到任务，请确认端口及编号后刷新。');
  }
  if (task.status?.status_str === 'error') return { status: 'failed', error: '本地 H3 执行失败，请检查 ComfyUI 控制台。' };
  if (!task.status?.completed) return { status: 'running' };
  const images = task.outputs?.['15']?.images;
  if (!Array.isArray(images) || images.length !== job.frames) return { status: 'failed', error: '本地 H3 返回的原画格数量不符。' };
  const raw = await frameFolder(dir);
  for (const [index, image] of images.entries()) {
    const { filename, subfolder, type } = image;
    if (type !== 'output' || !/^[\w-]+\.png$/i.test(filename) || !/^[\w-]*$/.test(subfolder)) fail('本地画格路径无效。');
    const file = join(raw, String(index).padStart(4, '0') + '.png');
    // Downloads are atomic. Resume any interrupted sequence at its first missing frame.
    try {
      const info = await fs.lstat(file);
      if (!info.isFile() || info.size > 24 * MB) fail('本地画格文件无效。');
      png(await fs.readFile(file), job);
      continue;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    const query = new URLSearchParams({ filename, subfolder, type });
    await save(file, png(await request(base + '/view?' + query, { signal, png: true }), job));
  }
  return { status: 'done' };
}

async function poll(job, { key, dir, signal } = {}) {
  const id = ticket(job.id);
  if (job.provider === 'h3') return localResult(job, id, dir, signal);
  const eva = job.provider === 'seedance';
  const art = job.provider === 'art';
  if (!eva && !art && job.provider !== 'wan3') fail('未支持的生成模型。');
  const url = eva ? EVA + '/v1/videos/' + id : (art ? ART : GRS) + '/v1/api/result?id=' + id;
  const headers = authorize(key);
  const data = await request(url, { headers, signal });
  const status = data.status;
  if (['failed', 'cancelled', 'canceled', 'error', 'failure', 'violation'].includes(status)) {
    return { status: 'failed', error: '远端未生成素材，请在服务端核对任务。' };
  }
  if (!status) fail('服务未提供任务状态，请核对任务编号。');
  if (!['succeeded', 'completed', 'success'].includes(status)) return { status: 'running' };
  const source = eva ? data.url : data.results?.[0]?.url;
  const result = eva && !source
    ? await request(url + '/content', { headers, signal, content: true, ms: 120000 })
    : await download(source, signal);
  if (art) {
    await save(join(await frameFolder(dir), '0000.png'), png(result, job));
  } else {
    if (result.length < 16 || result.toString('ascii', 4, 8) !== 'ftyp') fail('下载结果不是 MP4，请核对原任务。');
    await save(join(dir, 'video.mp4'), result);
  }
  return { status: 'done' };
}

async function probeWorkflow(port, entry, { signal, requireLossless = false } = {}) {
  const result = { ready: false, busy: false, missing: [], unsupportedOutputs: [], choicesBySlot: {} };
  if (!entry?.manifest || !entry?.graph) {
    result.error = '缺少有效的工作流模板。';
    return result;
  }
  if (requireLossless && !entry.manifest.outputs.some(o => o.role === 'frames' && o.media === 'png_sequence')) {
    result.unsupportedOutputs.push('frames/png_sequence');
  }
  const base = server(port);
  try {
    const get = suffix => request(base + suffix, { signal, ms: 4500 });
    const queue = await get('/queue');
    result.busy = Boolean(queue.queue_running.length || queue.queue_pending.length);
    const nodeTypes = [...new Set(Object.values(entry.graph).map(n => n?.class_type).filter(Boolean))];
    const infos = await Promise.all(nodeTypes.map(type => get('/object_info/' + encodeURIComponent(type))));
    const infoMap = new Map();
    nodeTypes.forEach((type, i) => {
      const detail = infos[i]?.[type];
      if (!detail) result.missing.push(type);
      else infoMap.set(type, detail);
    });
    // Check declared model/weight filenames on loader nodes & enum/model slots
    for (const [nid, node] of Object.entries(entry.graph)) {
      const detail = infoMap.get(node.class_type);
      if (!detail) continue;
      for (const [key, val] of Object.entries(node.inputs || {})) {
        if (Array.isArray(val) || typeof val !== 'string') continue;
        const spec = detail.input?.required?.[key] || detail.input?.optional?.[key];
        const choices = Array.isArray(spec?.[0]) ? spec[0] : null;
        if (choices && (key.endsWith('_name') || key === 'ckpt_name') && !choices.includes(val)) {
          result.missing.push(`${node.class_type}(${nid}).${key}:${val}`);
        }
      }
    }
    for (const slot of entry.manifest.slots) {
      if (slot.type !== 'enum' && slot.type !== 'model') continue;
      const detail = infoMap.get(slot.class_type);
      const spec = detail?.input?.required?.[slot.input] || detail?.input?.optional?.[slot.input];
      if (Array.isArray(spec?.[0])) {
        result.choicesBySlot[slot.id] = spec[0];
      }
    }
    result.ready = result.missing.length === 0 && result.unsupportedOutputs.length === 0;
  } catch {
    result.error = '无法读取本地 ComfyUI 队列或工作流节点信息，请检查端口和服务。';
  }
  return result;
}

async function submitWorkflow(job, entry, values, { dir, uploads = {}, signal, requireLossless = false } = {}) {
  const { createWorkflowStore } = require('./cel-workflows.cjs');
  const base = server(job.port);
  const info = await probeWorkflow(job.port, entry, { signal, requireLossless });
  if (!info.ready) {
    const reasons = [...info.missing, ...info.unsupportedOutputs.map(o => '缺少输出能力 ' + o)];
    fail(info.error || '工作流预检未通过：' + reasons.join('、'));
  }
  if (info.busy) fail('ComfyUI 仍有任务，请待其完成后再生成。');

  const resolvedValues = { ...values };
  const folder = 'kuro-' + randomUUID();
  for (const slot of entry.manifest.slots) {
    if (slot.type !== 'image' && slot.type !== 'video') continue;
    const rawBuf = uploads[slot.id];
    if (!rawBuf) continue;
    const ext = slot.type === 'video' ? 'mp4' : 'png';
    const fileName = `${folder}-${slot.id}.${ext}`;
    const body = new FormData();
    body.append('image', new Blob([Buffer.from(rawBuf)], { type: slot.type === 'video' ? 'video/mp4' : 'image/png' }), fileName);
    const up = await request(base + '/upload/image', { method: 'POST', body, signal });
    if (up.name !== fileName || up.subfolder || up.type !== 'input') fail(`ComfyUI 未接收预期的素材 ${slot.id}。`);
    resolvedValues[slot.id] = fileName;
  }

  const coreUrl = require('node:url').pathToFileURL(join(__dirname, '..', '..', 'dist', 'cel-workflows.js')).href;
  const core = await import(coreUrl);
  const bound = core.bindWorkflowGraph(entry.manifest, entry.graph, resolvedValues, {
    choicesBySlot: info.choicesBySlot,
    requireLossless,
  });

  // Ensure unique filename_prefix on SaveImage/SaveVideo outputs to avoid cross-job collisions
  for (const out of entry.manifest.outputs) {
    const outNode = bound.graph[String(out.node)];
    if (outNode?.inputs && typeof outNode.inputs.filename_prefix === 'string') {
      outNode.inputs.filename_prefix = `${folder}/${out.role}`;
    }
  }

  try {
    await fs.writeFile(
      join(dir, '.cel-submitted'),
      JSON.stringify({
        provider: 'comfyui-workflow',
        template_id: entry.manifest.template_id,
        revision: entry.manifest.revision,
        slotsSha256: entry.slotsSha256,
        graphSha256: entry.graphSha256,
      }),
      { flag: 'wx', flush: true }
    );
  } catch (error) {
    if (error.code === 'EEXIST') fail('该任务已请求生成，请核对服务记录，不要重复提交。');
    throw error;
  }

  const result = await post(base + '/prompt', { prompt: bound.graph }, {}, signal);
  if (result.status === 'violation') fail('服务拒绝了本次工作流请求。');
  return { id: ticket(result.prompt_id), graph: bound.graph, resolved: bound.resolved };
}

async function pollWorkflow(job, entry, { dir, signal } = {}) {
  const id = ticket(job.id);
  const base = server(job.port);
  const task = (await request(base + '/history/' + id, { signal }))[id];
  if (!task) {
    const q = await request(base + '/queue', { signal });
    if (q.queue_running.some(row => row[1] === id)) return { status: 'running' };
    if (q.queue_pending.some(row => row[1] === id)) return { status: 'queued' };
    return { status: 'pending_check', error: '队列和历史暂未查到该任务，请先核对服务端记录，不要自动重发。' };
  }
  if (task.status?.status_str === 'error') return { status: 'failed', error: '本地工作流执行失败，请检查 ComfyUI 控制台。' };
  if (!task.status?.completed) return { status: 'running' };

  const outputs = entry?.manifest?.outputs || job.outputs || [];
  const framesOut = outputs.find(o => o.role === 'frames' && o.media === 'png_sequence');
  const previewOut = outputs.find(o => o.role === 'preview' && o.media === 'mp4');

  if (framesOut) {
    const images = task.outputs?.[String(framesOut.node)]?.images;
    if (!Array.isArray(images) || images.length === 0) {
      return { status: 'failed', error: '工作流未返回预期的 PNG 原格序列。' };
    }
    const raw = await frameFolder(dir);
    let width = job.width || 0;
    let height = job.height || 0;
    for (const [index, image] of images.entries()) {
      const { filename, subfolder = '', type = 'output' } = image;
      if (type !== 'output' || !/^[\w.-]+\.png$/i.test(filename) || !/^[\w/-]*$/.test(subfolder) || subfolder.includes('..')) {
        fail('工作流返回了非法的画格路径。');
      }
      const file = join(raw, String(index).padStart(4, '0') + '.png');
      let data;
      try {
        const stat = await fs.lstat(file);
        if (stat.isFile() && stat.size <= 24 * MB) {
          data = await fs.readFile(file);
        }
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      if (!data) {
        const query = new URLSearchParams({ filename, subfolder, type });
        data = await request(base + '/view?' + query, { signal, png: true });
        await save(file, data);
      }
      if (data.length < 33 || data.toString('hex', 0, 8) !== '89504e470d0a1a0a') fail('返回的原格不是有效 PNG。');
      const w = data.readUInt32BE(16), h = data.readUInt32BE(20);
      if (!width) { width = w; height = h; }
      else if (w !== width || h !== height) fail('返回原格尺寸不一致。');
    }
    return {
      status: 'done',
      frames: images.length,
      width,
      height,
      lossy: false,
      background: framesOut.background || 'chroma',
    };
  }

  if (previewOut) {
    const vids = task.outputs?.[String(previewOut.node)]?.videos || task.outputs?.[String(previewOut.node)]?.gifs || [];
    const firstVid = vids[0];
    if (!firstVid) return { status: 'failed', error: '工作流未返回预览视频。' };
    const { filename, subfolder = '', type = 'output' } = firstVid;
    const query = new URLSearchParams({ filename, subfolder, type });
    const data = await request(base + '/view?' + query, { signal, content: true, ms: 120000 });
    await save(join(dir, 'video.mp4'), data);
    return { status: 'done', lossy: true, background: previewOut.background || 'chroma' };
  }

  return { status: 'failed', error: '模板未声明可取回的输出介质。' };
}

module.exports = { submit, poll, probe, probeWorkflow, submitWorkflow, pollWorkflow };

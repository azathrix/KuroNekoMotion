import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createCanvas } from '@napi-rs/canvas';
import models from '../desktop/electron/cel-models.cjs';

const secret = 'test-fixture-secret';
const local = { provider: 'h3', width: 640, height: 640, frames: 22, seed: 47, guides: [5, 12], prompt: '静止镜头，整身。', end: true };
const wan = { ...local, provider: 'wan3', width: 1280, height: 720, guides: [] };
const eva = { ...local, provider: 'seedance', guides: [] };
const art = { provider: 'art', width: 1024, height: 1536, frames: 1, prompt: '整身参考' };
const video = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');
const hash = data => createHash('sha256').update(data).digest('hex');
const json = value => Response.json(value);

function cel({ width, height }) {
  return createCanvas(width, height).toBuffer('image/png');
}

async function fixture(t, job) {
  const dir = await mkdtemp(join(tmpdir(), 'kuro-cels-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  if (job.provider !== 'art') {
    const names = ['first', 'last', ...job.guides.map(n => 'guide-' + n)];
    for (const name of names) await writeFile(join(dir, name + '.png'), cel(job));
  }
  return { dir, key: secret };
}

function network(t, handler) {
  return t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'manual');
    return handler(url, options);
  });
}

function cdn(t, media) {
  return t.mock.method(https, 'get', (url, options, resolve) => {
    assert.equal(url.hostname, 'media.example.org');
    assert.equal(options.headers, undefined);
    assert.equal(options.agent, false);
    assert.equal(typeof options.lookup, 'function');
    const stream = Readable.from([media]);
    stream.statusCode = 200;
    resolve(stream);
    return stream;
  });
}

function comfy(url, queue = { queue_running: [], queue_pending: [] }) {
  const files = {
    UNETLoader: ['unet_name', 'minimax_h3_fl2va_pruned_int8_convrot.safetensors'],
    LoraLoaderModelOnly: ['lora_name', 'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors'],
    CLIPLoader: ['clip_name', 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'],
    VAELoader: ['vae_name', 'minimax_h3_video_vae_int8_convrot.safetensors']
  };
  if (url.endsWith('/queue')) return json(queue);
  const name = url.split('/').at(-1);
  const [key, model] = files[name] || [];
  return json({ [name]: { input: { required: key ? { [key]: [[model]] } : {} } } });
}

test('H3 probe is local, checks installed files and rejects injection or a busy queue', async t => {
  const config = await fixture(t, local);
  const net = network(t, url => comfy(url, { queue_running: [[0, 'existing']], queue_pending: [] }));
  assert.equal((await models.probe(18826)).busy, true);
  const info = await models.probe(18826, { clip: 'alternate.safetensors' });
  assert.equal(info.ready, false);
  assert.deepEqual(info.missing, ['alternate.safetensors']);
  await assert.rejects(models.probe(18826, { unet: '../external.safetensors' }), /文件名/);
  await assert.rejects(models.probe('1000@example.org'), /端口/);
  await assert.rejects(models.submit(local, config), /仍有任务/);
  await assert.rejects(models.submit({ ...local, frames: 38 }, config), /帧数/);
  await assert.rejects(models.submit({ ...local, guides: [12, 12] }, config), /递增/);
  assert(net.mock.calls.every(({ arguments: [url, options] }) => !options.method && !options.headers && url.startsWith('http://127.0.0.1:18826/')));
});

test('H3 pins full-size first/last PNG and chains all guide frames on the same latent', async t => {
  const config = await fixture(t, local);
  const alt = createCanvas(local.width, local.height);
  alt.getContext('2d').fillRect(0, 0, 10, 10);
  await writeFile(join(config.dir, 'last.png'), alt.toBuffer('image/png'));
  let graph;
  const uploads = [];
  network(t, (url, { body }) => {
    if (url.endsWith('/upload/image')) {
      const name = body.get('image').name;
      uploads.push(name);
      return json({ name, type: 'input', subfolder: '' });
    }
    if (url.endsWith('/prompt')) {
      graph = JSON.parse(body).prompt;
      return json({ prompt_id: 'test-local' });
    }
    return comfy(url);
  });
  assert.deepEqual(await models.submit(local, config), { id: 'test-local' });
  assert.equal(uploads.length, 4);
  assert.deepEqual(graph[7].inputs.first_frame, ['5', 0]);
  assert.deepEqual(graph[7].inputs.last_frame, ['6', 0]);
  assert.equal(graph[7].inputs.length, 22);
  assert.equal(graph[21].inputs.frame_idx, 5);
  assert.equal(graph[23].inputs.frame_idx, 12);
  assert.deepEqual(graph[21].inputs.positive, ['7', 0]);
  assert.deepEqual(graph[23].inputs.positive, ['21', 0]);
  assert.deepEqual(graph[23].inputs.latent, ['7', 1]);
  assert.deepEqual(graph[9].inputs.conditioning, ['23', 0]);
  assert.equal(graph[11].inputs.steps, 8);
  assert.equal(graph[12].inputs.noise_seed, local.seed);
  assert.match(graph[15].inputs.filename_prefix, /^kuro-[\w-]+\/src$/);
  assert.equal(JSON.stringify(graph).includes(secret), false);
});

test('H3 downloads only the matching history, resumes complete frames and refuses missing frames', async t => {
  const job = { ...local, id: 'test-local', frames: 5 };
  const config = await fixture(t, job);
  const image = cel(job);
  let count = 0;
  const images = Array.from({ length: 5 }, (_, i) => ({ type: 'output', subfolder: 'test', filename: 'src_' + i + '.png' }));
  let complete = false;
  network(t, url => {
    if (url.endsWith('/queue')) return json({ queue_pending: [[1, job.id]], queue_running: [] });
    if (url.endsWith('/history/test-local')) return json(complete ? { [job.id]: { status: { completed: true }, outputs: { 15: { images } } } } : {});
    if (++count === 3) throw Error('network');
    return new Response(image);
  });
  assert.equal((await models.poll(job, config)).status, 'running');
  complete = true;
  await assert.rejects(models.poll(job, config), /连接中断/);
  assert.equal((await models.poll(job, config)).status, 'done');
  assert.equal(count, 6);
  assert.equal((await readdir(join(config.dir, 'raw'))).length, 5);
  assert.deepEqual(await readFile(join(config.dir, 'raw', '0004.png')), image);
  images.pop();
  assert.equal((await models.poll(job, config)).status, 'failed');
});

test('Wan3 uses inline PNG, no audio, and never sends the key to the media host', async t => {
  const config = await fixture(t, wan);
  const get = cdn(t, video);
  const net = network(t, url => url.endsWith('/generate') ? json({ id: 'wan-test' }) :
    json({ status: 'succeeded', results: [{ url: 'https://media.example.org/sample' }] }));
  const { id } = await models.submit(wan, config);
  const [addr, opts] = net.mock.calls[0].arguments;
  assert.equal(addr, 'https://grsai.dakka.com.cn/v1/api/generate');
  const body = JSON.parse(opts.body);
  assert.equal(body.aspectRatio, '16:9');
  assert.equal(body.duration, 4);
  assert.equal(body.resolution, '720p');
  assert.equal(body.audio, false);
  assert.equal(body.model, 'wan-3.0');
  assert.equal(body.firstFrame, body.lastFrame);
  assert.equal(body.firstFrame, 'data:image/png;base64,' + cel(wan).toString('base64'));
  assert.equal((await models.poll({ ...wan, id }, config)).status, 'done');
  assert.equal(get.mock.callCount(), 1);
  assert.deepEqual(await readFile(join(config.dir, 'video.mp4')), video);
});

test('Eva uses SHA256 chunks, deduplicates identical inputs, and reads authenticated content', async t => {
  const config = await fixture(t, eva);
  const net = network(t, url => {
    if (url.endsWith('/uploads')) return json({ upload_endpoint: 'https://upload.eveapis.com', upload: { id: 'up-1' }, chunk_size: 850 });
    if (url.includes('/chunks/')) return new Response(null, { status: 204 });
    if (url.endsWith('/complete')) return json({ url: 'https://media.example.org/input' });
    if (url.endsWith('/videos')) return json({ id: 'eva-test' });
    if (url.endsWith('/content')) return new Response(video);
    return json({ status: 'completed' });
  });
  const { id } = await models.submit(eva, config);
  const requests = net.mock.calls.map(call => call.arguments);
  assert.equal(JSON.parse(requests[0][1].body).sha256, hash(cel(eva)));
  const chunks = requests.filter(([, o]) => o.method === 'PUT');
  assert.equal(chunks.length, Math.ceil(cel(eva).length / 850));
  for (const [, o] of chunks) assert.equal(o.headers['X-Chunk-SHA256'], hash(o.body));
  const [url, opts] = requests.at(-1);
  const body = JSON.parse(opts.body);
  assert.equal(url, 'https://api.eveapis.com/v1/videos');
  assert.equal(body.first_frame_image, body.last_frame_image);
  assert.equal(body.seconds, 4);
  assert.equal(body.resolution, '480p');
  assert.equal(body.aspect_ratio, '1:1');
  assert.equal(body.model, 'seedance-2-5-second-line-u');
  assert(opts.headers['Idempotency-Key']);
  assert.equal((await models.poll({ ...eva, id }, config)).status, 'done');
  assert.deepEqual(await readFile(join(config.dir, 'video.mp4')), video);
});

test('prompt-only character art uses the base model transparent preset without image uploads', async t => {
  const config = await fixture(t, art);
  const data = cel(art);
  cdn(t, data);
  const net = network(t, url => url.endsWith('/generate') ? json({ id: 'art-test' }) :
    json({ status: 'succeeded', results: [{ url: 'https://media.example.org/result' }] }));
  const { id } = await models.submit(art, config);
  const [url, opts] = net.mock.calls[0].arguments;
  assert.equal(url, 'https://grsaiapi.com/v1/api/generate');
  assert.deepEqual(JSON.parse(opts.body), {
    model: 'gpt-image-2.6', prompt: art.prompt, images: [], aspectRatio: '1024x1536', quality: 'auto',
    replyType: 'async', outputFormat: 'png', background: 'transparent'
  });
  assert.equal((await models.poll({ ...art, id }, config)).status, 'done');
  assert.deepEqual(await readFile(join(config.dir, 'raw', '0000.png')), data);
});

test('paid submission timeouts cannot be resubmitted and do not leak request details', async t => {
  const config = await fixture(t, wan);
  const net = network(t, () => { throw Error('private detail ' + secret); });
  await assert.rejects(models.submit(wan, config), error => error.publicMessage && !error.message.includes(secret));
  await assert.rejects(models.submit(wan, config), /不要重复提交/);
  assert.equal(net.mock.callCount(), 1);
  assert(!(await readFile(join(config.dir, '.cel-submitted'), 'utf8')).includes(secret));
});

test('reject credential redirects, unsafe file paths, invalid media hosts and provider errors', async t => {
  const config = await fixture(t, eva);
  const net = network(t, () => json({ upload_endpoint: 'https://eveapis.com.evil.test' }));
  await assert.rejects(models.submit(eva, config), /非 Eva/);
  await assert.rejects(models.poll({ ...wan, id: '../x' }, config), /有效的任务编号/);
  assert.equal(net.mock.callCount(), 1);
  net.mock.mockImplementation(() => json({ status: 'succeeded', results: [{ url: 'https://127.0.0.1/test' }] }));
  await assert.rejects(models.poll({ ...wan, id: 'wan-test' }, config), /安全要求/);
  net.mock.mockImplementation(() => new Response('sensitive ' + secret, { status: 401 }));
  await assert.rejects(models.poll({ ...wan, id: 'wan-test' }, config), e => e.publicMessage && !e.message.includes(secret));
  net.mock.mockImplementation(() => json({ status: 'violation' }));
  assert.equal((await models.poll({ ...art, id: 'missing' }, config)).status, 'failed');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { createWorkshop, registerCelHost } from '../desktop/electron/cel-host.cjs';

function image(width, height) {
  return createCanvas(width, height).toBuffer('image/png');
}

const first = image(640, 640);
const local = { provider:'h3', character:'蕾娜', action:'待机', width:640, height:640,
  frames:22, seed:12, prompt:'原地待机', port:18826, color:'#12ddbb', foot:[320,592],
  first, end:true, last:first, guides:[8], poses:[first] };
const cloud = { ...local, provider:'wan3', guides:[], poses:[], frames:120 };
const art = { ...cloud, provider:'art', width:1024, height:1536, frames:1, first:undefined, last:undefined, end:false };

async function fixture(t) {
  const root = await fs.mkdtemp(join(tmpdir(), 'kuro-cel-host-'));
  t.after(() => fs.rm(root, { recursive:true, force:true }));
  const services = {
    root,
    assistant:{ key:t.mock.fn(async name => 'fake-secret-' + name) },
    confirm:t.mock.fn(async () => true),
    open:t.mock.fn(async () => ''),
    models:{
      submit:t.mock.fn(async () => ({ id:'server-ticket' })),
      poll:t.mock.fn(async () => ({ status:'running' }))
    },
    decoder:{
      hasDecoder:t.mock.fn(async () => true),
      // The existing Seedance clips include the closing pose at t = 4 s.
      decode:t.mock.fn(async () => ({ frames:97, fps:24 }))
    }
  };
  const restart = () => createWorkshop(services);
  const load = async id => JSON.parse(await fs.readFile(join(root,id,'job.json'),'utf8'));
  return { ...services, restart, load, api:restart() };
}

test('H3 persists only the requested boards and metadata, then resumes by server ticket', async t => {
  const { root, api, assistant, confirm, decoder, models, open, restart, load } = await fixture(t);
  const job = await api.submit({ ...local, key:'renderer-secret', command:'ignored', id:'invalid', dir:'../external' });
  assert.equal(job.status, 'running');
  assert.equal(job.id, 'server-ticket');
  assert.equal(assistant.key.mock.callCount(), 0);
  assert.equal(confirm.mock.callCount(), 0);
  assert.equal(decoder.hasDecoder.mock.callCount(), 0);
  const dir = join(root, job.localId);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['first.png','guide-8.png','job.json','last.png']);
  assert.deepEqual(await fs.readFile(join(dir,'guide-8.png')), first);
  assert.deepEqual(await load(job.localId), job);
  assert.doesNotMatch(JSON.stringify(job), /secret|ignored|external|Buffer/);
  const next = restart();
  assert.deepEqual(await next.list(), [job]);
  await assert.rejects(next.frame(job.localId, 0));
  assert.equal((await next.poll(job.localId)).status, 'running');
  assert.equal(models.poll.mock.calls[0].arguments[0].id, job.id);
  assert.equal(models.submit.mock.callCount(), 1);
  await next.reveal(job.localId);
  assert.deepEqual(open.mock.calls[0].arguments, [dir]);
});

test('cancel and missing decoder both prevent any remote submission or disk record', async t => {
  const { root, api, confirm, decoder, models } = await fixture(t);
  decoder.hasDecoder.mock.mockImplementation(async () => false);
  await assert.rejects(api.submit(cloud), /FFmpeg/);
  assert.equal(confirm.mock.callCount(), 0);
  decoder.hasDecoder.mock.mockImplementation(async () => true);
  confirm.mock.mockImplementation(async () => false);
  for (const data of [cloud, { ...cloud, provider:'seedance' }, art]) {
    assert.equal(await api.submit(data), null);
  }
  assert.equal(confirm.mock.callCount(), 3);
  assert.equal(models.submit.mock.callCount(), 0);
  assert.deepEqual(await fs.readdir(root), []);
});

test('reject malformed boards, guide paths and service selection before confirmation', async t => {
  const { root, api, models, confirm } = await fixture(t);
  for (const bad of [
    { ...local, guides:['../8'] }, { ...local, guides:[8,8] }, { ...local, poses:[] },
    { ...local, foot:[-1,600] }, { ...local, port:'127.0.0.1' }, { ...cloud, guides:[8] },
    { ...cloud, provider:'__proto__' }, { ...cloud, first:image(320,640) }, { ...cloud, last:Buffer.alloc(32) }
  ]) await assert.rejects(api.submit(bad));
  assert.equal(confirm.mock.callCount(), 0);
  assert.equal(models.submit.mock.callCount(), 0);
  assert.deepEqual(await fs.readdir(root), []);
});

test('paid confirmation, submit and poll each remain single-flight during overlapping clicks', async t => {
  const { api, confirm, models, restart, load } = await fixture(t);
  const approval = Promise.withResolvers(), query = Promise.withResolvers();
  confirm.mock.mockImplementation(() => approval.promise);
  models.poll.mock.mockImplementation(() => query.promise);
  const sending = api.submit(cloud);
  await assert.rejects(api.submit(cloud), /提交/);
  assert.equal(models.submit.mock.callCount(), 0);
  approval.resolve(true);
  const job = await sending;
  const pending = api.poll(job.localId);
  await assert.rejects(api.poll(job.localId), /读取/);
  query.resolve({ status:'failed', error:'生成失败' });
  const failed = await pending;
  assert.equal(failed.status, 'failed');
  assert.deepEqual(await load(job.localId), failed);
  assert.deepEqual(await restart().poll(job.localId), failed);
  assert.equal(confirm.mock.callCount(), 1);
  assert.equal(models.submit.mock.callCount(), 1);
  assert.equal(models.submit.mock.calls[0].arguments[1].key, 'fake-secret-grsai');
  assert.equal(models.poll.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(failed), /fake-secret/);
});

test('completed cloud download survives decoder failure without another request after restart', async t => {
  const { api, models, decoder, restart, load } = await fixture(t);
  models.poll.mock.mockImplementation(async (job, { dir, key }) => {
    assert.equal(key, 'fake-secret-eva');
    await fs.writeFile(join(dir,'video.mp4'), 'mock video');
    return { status:'done' };
  });
  const job = await api.submit({ ...cloud, provider:'seedance', frames:96 });
  assert.equal(models.submit.mock.calls[0].arguments[1].key, 'fake-secret-eva');
  decoder.decode.mock.mockImplementationOnce(async () => { throw Error('interrupted'); });
  await assert.rejects(api.poll(job.localId), /interrupted/);
  assert.equal((await load(job.localId)).status, 'running');
  const done = await restart().poll(job.localId);
  assert.equal(done.status, 'done');
  assert.equal(done.frames, 97);
  assert.equal(done.fps, 24);
  assert.deepEqual(await restart().poll(job.localId), done);
  assert.equal(decoder.decode.mock.callCount(), 2);
  assert.equal(models.poll.mock.callCount(), 1);
  assert.equal(models.submit.mock.callCount(), 1);
});

test('lost acknowledgement and a crash while submitting never trigger automatic resubmission', async t => {
  const { root, api, models, restart, load } = await fixture(t);
  models.submit.mock.mockImplementation(async (_job, { dir, key }) => {
    await fs.writeFile(join(dir,'.cel-submitted'), 'sent');
    throw Error('private error ' + key);
  });
  const job = await api.submit(cloud);
  assert.equal(job.status, 'unknown');
  assert.doesNotMatch(JSON.stringify(await load(job.localId)), /private|fake-secret/);
  assert.deepEqual(await restart().poll(job.localId), job);
  const file = join(root,job.localId,'job.json');
  await fs.writeFile(file, JSON.stringify({ ...job, status:'submitting' }));
  assert.equal((await restart().poll(job.localId)).status, 'unknown');
  assert.equal(models.submit.mock.callCount(), 1);
  assert.equal(models.poll.mock.callCount(), 0);
});

test('active submissions stay visible in this process and report a safe pre-submit error', async t => {
  const { api, models, restart, load } = await fixture(t);
  const entered = Promise.withResolvers(), pending = Promise.withResolvers();
  models.submit.mock.mockImplementation(async () => {
    entered.resolve();
    return pending.promise;
  });
  const submitting = api.submit(local);
  await entered.promise;
  const [active] = await api.list();
  assert.equal(active.status, 'submitting');
  assert.equal((await restart().poll(active.localId)).status, 'unknown');
  pending.reject(Object.assign(Error('private details'), { publicMessage:'未找到 H3 模型' }));
  const job = await submitting;
  assert.equal(job.status, 'failed');
  assert.equal(job.error, '未找到 H3 模型');
  assert.deepEqual(await load(active.localId), job);
  assert.equal(models.poll.mock.callCount(), 0);
});

test('individual artwork is prompt-only, returns a bounded raw frame and rejects unsafe paths', async t => {
  const { root, api, models, decoder, restart } = await fixture(t);
  const frame = image(art.width, art.height);
  models.poll.mock.mockImplementation(async (_job, { dir }) => {
    await fs.mkdir(join(dir,'raw'));
    await fs.writeFile(join(dir,'raw','0000.png'), frame);
    return { status:'done' };
  });
  const { localId } = await api.submit(art);
  const dir = join(root,localId);
  assert.deepEqual(await fs.readdir(dir), ['job.json']);
  assert.equal((await api.poll(localId)).status, 'done');
  assert.equal(decoder.hasDecoder.mock.callCount(), 0);
  assert.equal(decoder.decode.mock.callCount(), 0);
  const next = restart();
  assert.deepEqual(Buffer.from(await next.frame(localId, 0)), frame);
  for (const n of [-1, 0.5, 1, '0', '../0']) await assert.rejects(next.frame(localId, n));
  for (const id of ['../' + localId, localId + '/..', 'job.json']) {
    await assert.rejects(next.frame(id, 0));
    await assert.rejects(next.poll(id));
    await assert.rejects(next.reveal(id));
  }
  await fs.writeFile(join(dir,'raw','0000.png'), first);
  await assert.rejects(next.frame(localId, 0));
  const bad = join(root, randomUUID());
  await fs.mkdir(bad);
  await fs.writeFile(join(bad,'job.json'), '{');
  assert.equal((await next.list()).length, 1);
});

test('refuse a linked frame directory even if its target contains a matching PNG', async t => {
  const { root, api, models } = await fixture(t);
  const sibling = join(root, 'unrelated');
  await fs.mkdir(sibling);
  await fs.writeFile(join(sibling, '0000.png'), first);
  models.poll.mock.mockImplementation(async () => ({ status:'done' }));
  const { localId } = await api.submit(local);
  await api.poll(localId);
  await fs.symlink(sibling, join(root,localId,'raw'), 'junction');
  await assert.rejects(api.frame(localId, 0), /目录/);
});

test('desktop IPC accepts only the owning editor and its main frame', async t => {
  const { root } = await fixture(t);
  const handlers = new Map();
  const app = Object.assign(new EventEmitter(), { getPath:() => root });
  const ipcMain = { handle:(key,fn) => handlers.set(key,fn) };
  const contents = { mainFrame:{}, getURL:() => 'app://atelier-motion/index.html' };
  registerCelHost({ app, ipcMain }, () => ({ webContents:contents }));
  const list = handlers.get('kuro:cel:list');
  const event = { sender:contents, senderFrame:contents.mainFrame };
  assert.deepEqual(await list(event), { value:[] });
  assert.ok((await list({ ...event, sender:{} })).error);
  assert.ok((await list({ ...event, senderFrame:{} })).error);
  contents.getURL = () => 'app://atelier-motion.fake/index.html';
  assert.ok((await list(event)).error);
});

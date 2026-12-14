import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { decode, hasDecoder } from '../desktop/electron/cel-decode.cjs';

const job = { provider:'seedance', width:640, height:640 };
const exec = promisify(execFile);

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kuro cel decode-'));
  t.after(() => fs.rm(dir, { recursive:true, force:true, maxRetries:3 }));
  return dir;
}

test('cel decoder only accepts local video jobs, even when tools are unavailable', async t => {
  const dir = await temp(t);
  const prior = process.env.PATH;
  process.env.PATH = dir;
  try {
    assert.equal(await hasDecoder(), false);
    await assert.rejects(decode('.',job), /本地目录/);
    await assert.rejects(decode('//storage/work',job), /本地目录/);
    await assert.rejects(decode(dir,{...job,provider:'h3'}), /远端视频任务/);
    await assert.rejects(decode(dir,{...job,height:9000}), /原始画幅/);
    const src = path.join(dir,'video.mp4');
    await fs.writeFile(src, '');
    await assert.rejects(decode(dir,job), /MP4 文件无效/);
    await fs.writeFile(src, 'not a real movie file');
    await assert.rejects(decode(dir,job), error => error.publicMessage.includes('PATH') && !error.message.includes(dir));
    assert.deepEqual(await fs.readdir(dir), ['video.mp4']);
  } finally {
    if (prior !== undefined) process.env.PATH = prior;
    else delete process.env.PATH;
  }
});

test('cel decoder checks a local MP4 and preserves every source frame including an extra end pose', async t => {
  if (!await hasDecoder()) return t.skip('FFmpeg / ffprobe unavailable');
  const dir = await temp(t);
  const src = path.join(dir,'video.mp4');
  await fs.writeFile(src, 'not a real movie file');
  await assert.rejects(decode(dir,job), error => error.publicMessage === error.message && !error.message.includes(dir));
  assert.deepEqual(await fs.readdir(dir), ['video.mp4']);

  const ffmpeg = async args => (await exec('ffmpeg',['-nostdin','-v','error',...args],{
    cwd:dir, windowsHide:true, timeout:30000
  })).stdout;
  if (!/\blibx264\b/.test(await ffmpeg(['-encoders']))) return t.skip('H.264 fixture encoder unavailable');
  const video = frames => ffmpeg(['-y','-f','lavfi','-i','testsrc2=size=640x640:rate=24',
    '-frames:v',String(frames),'-c:v','libx264','-threads','2','-preset','veryfast','video.mp4']);
  await video(12);
  await assert.rejects(decode(dir,job), /四秒任务/);
  await video(97);
  await assert.rejects(decode(dir,{provider:'wan3',width:1280,height:720}), /画幅或方向/);
  assert.deepEqual(await fs.readdir(dir), ['video.mp4']);

  const info = { fps:24, frames:97 };
  assert.deepEqual(await decode(dir,job), info);
  const raw = path.join(dir,'raw');
  assert.deepEqual((await fs.readdir(raw)).sort(), Array.from({length:97},(_,i)=>String(i).padStart(4,'0')+'.png'));
  const hashes = async name => (await ffmpeg(['-i',name,'-map','0:v:0','-pix_fmt','rgb24',
    '-fps_mode','passthrough','-f','framemd5','-'])).match(/[a-f0-9]{32}$/gm);
  const original = await hashes('video.mp4');
  assert.equal(original.length, info.frames);
  assert.deepEqual(await hashes('raw/%04d.png'), original);

  assert.deepEqual(await decode(dir,job), info);
  const first = path.join(raw, '0000.png');
  await fs.writeFile(first, 'edited');
  await assert.rejects(decode(dir,job), /保留原件/);
  assert.equal(await fs.readFile(first,'utf8'), 'edited');
  assert.deepEqual((await fs.readdir(dir)).sort(), ['raw','video.mp4']);
});

'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const INPUT = ['-max_alloc', '134217728', '-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0'];
const MISSING = '需要 PATH 中的 FFmpeg 和 FFprobe。配置后重新打开黑猫，使用已有 MP4 即可。';
const CONFLICT = '原画格目录与本次视频不一致，已保留原件。请另选任务目录。';

function fail(publicMessage) {
  throw Object.assign(Error(publicMessage), { publicMessage });
}

async function binary(name) {
  for (const entry of (process.env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(entry) || path.resolve(entry) === process.cwd()) continue;
    const file = path.join(entry, process.platform === 'win32' ? name + '.exe' : name);
    const stat = await fs.stat(file).catch(() => null);
    if (stat?.isFile()) return file;
  }
  fail(MISSING);
}

async function run(file, args, cwd, timeout) {
  const env = { PATH:path.dirname(file) };
  for (const k of ['SystemRoot','WINDIR','LANG']) if (process.env[k]) env[k] = process.env[k];
  const { stdout } = await exec(file, args, {
    cwd, timeout, env, windowsHide:true, shell:false, maxBuffer:256 * 1024
  });
  return stdout;
}

async function tools() {
  return Promise.all(['ffprobe', 'ffmpeg'].map(async name => {
    const file = await binary(name);
    const version = await run(file, ['-version'], path.dirname(file), 5000);
    if (!version.startsWith(name + ' version ')) fail(MISSING);
    return file;
  }));
}

async function hasDecoder() {
  try { await tools(); return true; }
  catch { return false; }
}

function ratio(value) {
  const [n, d] = String(value).split('/').map(Number);
  return n > 0 && d > 0 ? n / d : NaN;
}

async function probe(dir, file, job) {
  const json = await run(file, ['-v', 'error', ...INPUT, '-select_streams', 'v:0', '-show_entries',
    'stream=width,height,codec_name,time_base,nb_frames,avg_frame_rate,duration:stream_side_data=rotation:packet=pts',
    '-of', 'json', '-i', 'video.mp4'], dir, 20000);
  const { streams, packets } = JSON.parse(json);
  const stream = streams?.[0];
  if (!stream || !['h264','hevc','av1','vp9'].includes(stream.codec_name)) fail('没有可解码的 MP4 视频轨。');
  if (stream.width !== job.width || stream.height !== job.height || stream.side_data_list?.some(x => x.rotation))
    fail('视频画幅或方向与输入板不符。已保留原片，请检查构图，不能直接拉伸。');

  // A four-second clip can include the end pose as an extra source frame.
  // Sort by presentation timestamp because B frames can be decoded out of order.
  const fps = ratio(stream.avg_frame_rate);
  const step = ratio(stream.time_base);
  const frames = Number(stream.nb_frames);
  const duration = Number(stream.duration);
  if (!(fps >= 1 && fps <= 60 && duration >= 3.9 && duration <= 4.1 &&
      Number.isSafeInteger(frames) && frames >= 4 && frames <= 242 && packets?.length === frames &&
      Math.abs(frames - 4 * fps) <= 2.01 && Math.abs(frames - duration * fps) < .01 && Number.isFinite(step)))
    fail('视频时长、帧率或帧数与四秒任务不符。请核对原片。');
  const pts = packets.map(p => Number(p.pts)).sort((a, b) => a - b);
  if (pts.some((p, i) => !Number.isSafeInteger(p) || (i && p <= pts[i - 1]) ||
      Math.abs((p - pts[0]) * step - i / fps) > step + 1e-6))
    fail('视频的时间戳不连续或帧率不固定，已保留原片。');
  return { fps, frames };
}

async function publish(staging, raw, frames, job) {
  const previous = await fs.lstat(raw).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (previous && (!previous.isDirectory() || (await fs.readdir(raw)).length !== frames)) fail(CONFLICT);
  if ((await fs.readdir(staging)).length !== frames) fail('解码帧数与原片不符，未发布画格。');
  for (let n = 0; n < frames; n++) {
    const name = String(n).padStart(4, '0') + '.png';
    const image = await fs.readFile(path.join(staging, name));
    if (image.length < 32 || image.readUInt32BE(0) !== 0x89504e47 ||
        image.readUInt32BE(16) !== job.width || image.readUInt32BE(20) !== job.height)
      fail('画格像素尺寸发生变化，未发布画格。');
    // A previous import may have completed just before the editor closed.
    if (previous) {
      const dest = path.join(raw, name);
      const stat = await fs.lstat(dest).catch(() => null);
      if (!stat?.isFile() || stat.size !== image.length || !image.equals(await fs.readFile(dest))) fail(CONFLICT);
    }
  }
  if (!previous) await fs.rename(staging, raw);
}

async function decode(dir, job) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || /^[\\/]{2}/.test(dir) ||
      !['seedance','wan3'].includes(job?.provider) ||
      !(job.width === 640 && job.height === 640 || job.width === 1280 && job.height === 720))
    fail('请使用远端视频任务的本地目录和原始画幅。');
  let staging;
  try {
    const root = await fs.realpath(dir);
    if (/^[\\/]{2}/.test(root) || !(await fs.lstat(dir)).isDirectory()) fail('任务目录无效。');
    const source = await fs.lstat(path.join(root, 'video.mp4'));
    if (!source.isFile() || source.size < 16 || source.size > 160 * 1024 * 1024) fail('原始 MP4 文件无效。');
    const [ffprobe, ffmpeg] = await tools().catch(() => fail(MISSING));
    const info = await probe(root, ffprobe, job);
    staging = await fs.mkdtemp(path.join(root, '.cel-png-'));
    // One extra slot detects an inconsistent frame count instead of silently truncating.
    await run(ffmpeg, ['-v', 'error', '-nostdin', '-n', '-xerror', ...INPUT, '-max_pixels', '1048576',
      '-noautorotate', '-threads', '2', '-i', 'video.mp4', '-map', '0:v:0', '-an', '-sn', '-dn',
      '-noautoscale', '-fps_mode', 'passthrough', '-frames:v', String(info.frames + 1),
      '-threads:v', '2', '-pix_fmt', 'rgb24', '-compression_level', '2', '-start_number', '0',
      path.basename(staging) + '/%04d.png'], root, 120000);
    await publish(staging, path.join(root, 'raw'), info.frames, job);
    return info;
  } catch (error) {
    if (error?.publicMessage) throw error;
    fail('无法解码原片，请核对本地视频、磁盘空间及 FFmpeg 版本。无需再次付费生成。');
  } finally {
    // Only the directory created by mkdtemp above, never raw or a caller-supplied path.
    if (staging) await fs.rm(staging, { force:true, recursive:true, maxRetries:3 })
      .catch(() => fail('临时画格仍被占用，请关闭相关程序后再试。'));
  }
}

module.exports = { decode, hasDecoder };

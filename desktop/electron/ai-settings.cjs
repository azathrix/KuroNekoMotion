'use strict';

// Unified, protocol-based AI & local service settings for Atelier Motion.
// Persisted exclusively inside Atelier Motion's own userData directory.

const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const SLOTS = ['text', 'image', 'video'];
const PROTOCOLS = {
  text: ['openai-compatible', 'anthropic', 'cli'],
  image: ['openai-compatible', 'async-task', 'comfyui'],
  video: ['async-task', 'openai-compatible', 'comfyui'],
};
const CLI_CHOICES = ['auto', 'codex', 'opencode'];

function fail(publicMessage) {
  throw Object.assign(Error(publicMessage), { publicMessage });
}

function normalizeUrl(raw, { allowEmpty = true } = {}) {
  const s = String(raw || '').trim();
  if (!s) {
    if (allowEmpty) return '';
    fail('请填写有效的 HTTP(S) 服务地址。');
  }
  let parsed;
  try { parsed = new URL(s); } catch { fail('服务地址格式无效，须为完整 HTTP(S) URL。'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    fail('服务地址仅支持 HTTP(S)，不能包含账号密码或查询参数。');
  }
  return parsed.href.replace(/\/+$/, '');
}

function defaultSettings() {
  return {
    schemaVersion: 1,
    text: { protocol: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: '' },
    image: { protocol: 'openai-compatible', baseUrl: '', model: '' },
    video: { protocol: 'async-task', baseUrl: '', model: '' },
    comfyui: { url: 'http://127.0.0.1:8000', workflowDir: '' },
    cli: { preferred: 'auto' },
  };
}

async function atomicWrite(file, content, mode = 0o600) {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tmp, content, { mode, flag: 'wx' });
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

async function findExecutable(names, env, extraCandidates = []) {
  const pathDirs = (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    if (!path.isAbsolute(dir) || path.resolve(dir) === process.cwd()) continue;
    const candidates = [];
    for (const name of names) {
      candidates.push(path.join(dir, process.platform === 'win32' ? `${name}.exe` : name));
      if (process.platform === 'win32') {
        candidates.push(path.join(dir, `${name}.cmd`));
      }
    }
    for (const extra of extraCandidates(dir)) candidates.push(extra);
    for (const file of candidates) {
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile()) return file;
    }
  }
  return '';
}

async function probeVersion(exe, launch) {
  if (!exe) return '';
  return new Promise(resolve => {
    const isCmd = process.platform === 'win32' && exe.toLowerCase().endsWith('.cmd');
    const cmd = isCmd ? 'cmd.exe' : exe;
    const args = isCmd ? ['/d', '/s', '/c', `"${exe}" --version`] : ['--version'];
    let out = '';
    let settled = false;
    const done = val => { if (!settled) { settled = true; resolve(val); } };
    let proc;
    try {
      proc = launch(cmd, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch { return done(''); }
    const timer = setTimeout(() => { try { proc.kill(); } catch {} done(''); }, 4000);
    proc.stdout?.on('data', c => { out = (out + c.toString('utf8')).slice(0, 200); });
    proc.stderr?.on('data', c => { out = (out + c.toString('utf8')).slice(0, 200); });
    proc.on('error', () => { clearTimeout(timer); done(''); });
    proc.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return done('');
      const m = /(\d+\.\d+\.\d+[\w.-]*)/.exec(out);
      done(m ? m[1] : out.trim().split(/\r?\n/)[0] || 'installed');
    });
  });
}

function createAISettingsStore({ userData, safeStorage, env = process.env, launch = spawn, fetchImpl = globalThis.fetch } = {}) {
  const settingsFile = path.join(userData, 'ai-settings.json');
  const secretFile = slot => path.join(userData, `ai-secret-${slot}.bin`);
  const plainFallbackFile = slot => path.join(userData, `ai-secret-${slot}.txt`);

  async function canEncrypt() {
    try {
      if (!safeStorage || !await safeStorage.isAsyncEncryptionAvailable()) return false;
      return process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend());
    } catch { return false; }
  }

  async function readSecret(slot) {
    if (!SLOTS.includes(slot)) return '';
    try {
      const bin = await fs.readFile(secretFile(slot));
      if (await canEncrypt()) {
        const res = await safeStorage.decryptStringAsync(bin);
        return typeof res === 'string' ? res : (res?.result || '');
      }
    } catch {}
    try {
      const txt = await fs.readFile(plainFallbackFile(slot), 'utf8');
      return txt.trim();
    } catch {}
    return '';
  }

  async function writeSecret(slot, value) {
    if (!SLOTS.includes(slot)) fail('未知模型槽位。');
    const trimmed = String(value || '').trim();
    if (!trimmed) return;
    if (trimmed.length > 2048 || /[\r\n\0]/.test(trimmed)) fail('API Key 格式无效。');
    if (await canEncrypt()) {
      const bytes = await safeStorage.encryptStringAsync(trimmed);
      await atomicWrite(secretFile(slot), bytes);
      await fs.rm(plainFallbackFile(slot), { force: true }).catch(() => {});
    } else {
      await atomicWrite(plainFallbackFile(slot), trimmed);
      await fs.rm(secretFile(slot), { force: true }).catch(() => {});
    }
  }

  async function clearSecret(slot) {
    if (!SLOTS.includes(slot)) fail('未知模型槽位。');
    await fs.rm(secretFile(slot), { force: true }).catch(() => {});
    await fs.rm(plainFallbackFile(slot), { force: true }).catch(() => {});
  }

  async function readRaw() {
    const base = defaultSettings();
    try {
      const parsed = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        for (const slot of SLOTS) {
          if (parsed[slot] && typeof parsed[slot] === 'object') {
            base[slot] = { ...base[slot], ...parsed[slot] };
          }
        }
        if (parsed.comfyui && typeof parsed.comfyui === 'object') {
          base.comfyui = { ...base.comfyui, ...parsed.comfyui };
        }
        if (parsed.cli && typeof parsed.cli === 'object') {
          base.cli = { ...base.cli, ...parsed.cli };
        }
      }
    } catch {}
    return base;
  }

  async function get() {
    const raw = await readRaw();
    const out = structuredClone(raw);
    for (const slot of SLOTS) {
      out[slot].hasKey = Boolean(await readSecret(slot));
    }
    out.encrypted = await canEncrypt();
    return out;
  }

  async function save(patch) {
    if (!patch || typeof patch !== 'object') fail('设置数据无效。');
    const next = await readRaw();
    for (const slot of SLOTS) {
      if (!patch[slot] || typeof patch[slot] !== 'object') continue;
      const incoming = patch[slot];
      const protocol = String(incoming.protocol || next[slot].protocol);
      if (!PROTOCOLS[slot].includes(protocol)) fail(`${slot} 协议不支持：${protocol}`);
      const baseUrl = normalizeUrl(incoming.baseUrl ?? next[slot].baseUrl, { allowEmpty: true });
      const model = String(incoming.model ?? next[slot].model).trim().slice(0, 200);
      next[slot] = { protocol, baseUrl, model };
      if (typeof incoming.apiKey === 'string' && incoming.apiKey.trim()) {
        await writeSecret(slot, incoming.apiKey.trim());
      } else if (incoming.clearKey === true) {
        await clearSecret(slot);
      }
    }
    if (patch.comfyui && typeof patch.comfyui === 'object') {
      const url = normalizeUrl(patch.comfyui.url ?? next.comfyui.url, { allowEmpty: false });
      const workflowDir = String(patch.comfyui.workflowDir ?? next.comfyui.workflowDir).trim().slice(0, 500);
      next.comfyui = { url, workflowDir };
    }
    if (patch.cli && typeof patch.cli === 'object') {
      const preferred = String(patch.cli.preferred || 'auto');
      if (!CLI_CHOICES.includes(preferred)) fail('不支持的 CLI 选项。');
      next.cli = { preferred };
    }
    await atomicWrite(settingsFile, JSON.stringify(next, null, 2) + '\n');
    return get();
  }

  async function scanModels({ slot = 'text', baseUrl, protocol = 'openai-compatible', apiKey } = {}) {
    const raw = await readRaw();
    const effectiveUrl = normalizeUrl(baseUrl || raw[slot]?.baseUrl || '', { allowEmpty: false });
    const key = String(apiKey || '').trim() || (SLOTS.includes(slot) ? await readSecret(slot) : '');
    let target = effectiveUrl;
    if (target.endsWith('/chat/completions')) target = target.slice(0, -'/chat/completions'.length);
    if (target.endsWith('/images/generations')) target = target.slice(0, -'/images/generations'.length);
    if (!target.endsWith('/models')) target = `${target}/models`;

    const headers = { Accept: 'application/json' };
    if (key) {
      if (protocol === 'anthropic') {
        headers['x-api-key'] = key;
        headers['anthropic-version'] = '2023-06-01';
      } else {
        headers.Authorization = `Bearer ${key}`;
      }
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetchImpl(target, { method: 'GET', headers, signal: ctrl.signal });
      const text = await res.text();
      if (!res.ok) fail(`模型扫描失败（HTTP ${res.status}）：${text.slice(0, 200)}`);
      let json;
      try { json = JSON.parse(text); } catch { fail('服务端未返回有效 JSON 模型列表。'); }
      const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : Array.isArray(json) ? json : [];
      const ids = [...new Set(list.map(item => typeof item === 'string' ? item : String(item?.id || item?.name || '')).filter(Boolean))].sort();
      return { ok: true, endpoint: target, models: ids };
    } catch (err) {
      if (err?.publicMessage) throw err;
      fail(err?.name === 'AbortError' ? '扫描模型超时，请检查服务地址。' : `无法连接模型列表接口：${err?.message || err}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async function scanClis() {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const vendor = (arch === 'arm64' ? 'aarch64' : 'x86_64') + '-pc-windows-msvc';
    const codexPath = await findExecutable(['codex'], env, dir => process.platform !== 'win32' ? [] : [
      path.join(dir, 'node_modules', '@openai', 'codex', 'node_modules', `@openai/codex-win32-${arch}`, 'vendor', vendor, 'bin', 'codex.exe'),
      path.join(dir, 'node_modules', `@openai/codex-win32-${arch}`, 'vendor', vendor, 'bin', 'codex.exe'),
    ]);
    const opencodePath = await findExecutable(['opencode'], env, () => []);
    const [codexVer, opencodeVer] = await Promise.all([
      probeVersion(codexPath, launch),
      probeVersion(opencodePath, launch),
    ]);
    const clis = [
      { id: 'codex', name: 'Codex CLI', installed: Boolean(codexPath), version: codexVer, path: codexPath },
      { id: 'opencode', name: 'OpenCode CLI', installed: Boolean(opencodePath), version: opencodeVer, path: opencodePath },
    ];
    const defaultCli = clis.find(c => c.installed)?.id || '';
    return { clis, defaultCli };
  }

  async function probeComfyui(url) {
    const raw = await readRaw();
    const base = normalizeUrl(url || raw.comfyui.url, { allowEmpty: false });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const [statsRes, queueRes] = await Promise.all([
        fetchImpl(`${base}/system_stats`, { signal: ctrl.signal }),
        fetchImpl(`${base}/queue`, { signal: ctrl.signal }),
      ]);
      if (!statsRes.ok) return { ok: false, url: base, error: `HTTP ${statsRes.status}` };
      const queue = queueRes.ok ? await queueRes.json().catch(() => ({})) : {};
      const running = Array.isArray(queue.queue_running) ? queue.queue_running.length : 0;
      const pending = Array.isArray(queue.queue_pending) ? queue.queue_pending.length : 0;
      return { ok: true, url: base, busy: running + pending > 0, running, pending };
    } catch (err) {
      return { ok: false, url: base, error: err?.name === 'AbortError' ? '连接超时' : '无法连接到本地 ComfyUI 服务' };
    } finally {
      clearTimeout(timer);
    }
  }

  return { get, save, clearSecret, readSecret, scanModels, scanClis, probeComfyui, PROTOCOLS };
}

function registerAISettingsHost({ app, ipcMain, safeStorage }, getWindow, storeRef) {
  const store = storeRef || createAISettingsStore({ userData: app.getPath('userData'), safeStorage });
  const handlers = {
    get: () => store.get(),
    save: patch => store.save(patch),
    clearSecret: slot => store.clearSecret(slot),
    scanModels: params => store.scanModels(params),
    scanClis: () => store.scanClis(),
    probeComfyui: url => store.probeComfyui(url),
  };
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle('kuro:ai:' + name, async (event, ...args) => {
      const contents = getWindow()?.webContents;
      if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame || !contents.getURL().startsWith('app://atelier-motion/')) {
        return { error: '无效的工作区。' };
      }
      try { return { value: await fn(...args) }; }
      catch (err) { return { error: err?.publicMessage || err?.message || 'AI 设置操作失败。' }; }
    });
  }
  return store;
}

module.exports = { createAISettingsStore, registerAISettingsHost, PROTOCOLS, SLOTS };

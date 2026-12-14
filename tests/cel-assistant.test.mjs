import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createCelAssistant } from '../desktop/electron/cel-assistant.cjs';

const result = { plan: '准备、前伸、收势。', prompt: 'Full body, fixed camera.', advice: '看落地边界。' };
async function fixture(t, overrides = {}) {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'kuro-assistant-test-'));
  t.after(() => fs.rm(userData, { recursive:true, force:true }));
  const env = { PATH:userData, GrsaiKey:'test-grsai', EvaKey:'test-eva', PRIVATE:'personal', NODE_OPTIONS:'unexpected' };
  const safeStorage = {
    async isAsyncEncryptionAvailable() { return true; },
    getSelectedStorageBackend() { return 'gnome_libsecret'; },
    async encryptStringAsync(value) { return Buffer.from([...value].reverse().join('')); },
    async decryptStringAsync(bytes) { return {result:[...bytes.toString()].reverse().join('')}; }
  };
  const executable = path.join(userData, process.platform === 'win32' ? 'codex.exe' : 'codex');
  // Fake the native package path, then stub process creation. No real model or network.
  await fs.writeFile(executable, '');
  const calls = [];
  function launch(file, args, options) {
    const proc = new EventEmitter();
    const call = {file,args,options,text:''};
    calls.push(call);
    proc.kill = () => proc.emit('close', 1);
    options.signal?.addEventListener('abort', proc.kill, {once:true});
    proc.stdout = new PassThrough();
    proc.stdin = new PassThrough();
    proc.stdin.on('data', chunk => call.text += chunk.toString());
    proc.stdin.on('end', async () => {
      if (args[0] === '--version') proc.stdout.end('codex-cli 0.177.4\n');
      else if (overrides.hang) { overrides.hang(); return; }
      else {
        call.schema = JSON.parse(await fs.readFile(path.join(options.cwd, 'schema.json'), 'utf8'));
        if (overrides.fail) { proc.emit('error', Error(env.PRIVATE)); return; }
        await fs.writeFile(path.join(options.cwd, 'result.json'), JSON.stringify(overrides.answer ?? result));
      }
      proc.emit('close', 0);
    });
    return proc;
  }
  const create = () => createCelAssistant({ safeStorage, userData }, { env, launch });
  return { assistant:create(), create, userData, env, executable, calls, safeStorage };
}

test('cel assistant probes installation only, persists encrypted keys and clears separately', async t => {
  const {assistant, create, calls, userData, env} = await fixture(t);
  assert.deepEqual(await assistant.status(), { codex:true, version:'0.177.4', encrypted:true, grsai:'env', eva:'env' });
  assert.deepEqual(calls[0].args, ['--version']);
  assert.equal(await assistant.key('eva'), env.EvaKey);
  await assistant.save('eva', 'editor-test');
  const file = path.join(userData, 'cel-eva.bin');
  assert.ok(!(await fs.readFile(file)).includes('editor-test'));
  assert.equal(await create().key('eva'), 'editor-test');
  assert.equal((await assistant.status()).eva, 'saved');
  await assistant.save('grsai', 'team-test');
  await assistant.clear('eva');
  assert.equal(await assistant.key('eva'), env.EvaKey);
  assert.equal(await assistant.key('grsai'), 'team-test');
  delete env.EvaKey;
  assert.equal((await assistant.status()).eva, 'none');
  await assert.rejects(assistant.key('eva'), /请先填写/);
  await assert.rejects(assistant.save('../path', 'test'), /未知/);
  await assert.rejects(assistant.clear('__proto__'), /未知/);
  await assert.rejects(assistant.save('eva', 'data\nextra'), /格式/);
});

test('cel assistant fails closed when OS encryption is unavailable or ciphertext no longer decrypts', async t => {
  const {assistant, safeStorage} = await fixture(t);
  await assistant.save('eva', 'editor-test');
  safeStorage.decryptStringAsync = async () => { throw Error('sensitive'); };
  assert.equal((await assistant.status()).eva, 'locked');
  await assert.rejects(assistant.key('eva'), /无法解密/);
  safeStorage.isAsyncEncryptionAvailable = async () => false;
  await assert.rejects(assistant.save('eva', 'test'), /系统加密不可用/);
  safeStorage.isAsyncEncryptionAvailable = async () => true;
  safeStorage.encryptStringAsync = async () => { throw Error('sensitive'); };
  await assert.rejects(assistant.save('eva','new'), error => error.publicMessage === error.message && !error.message.includes('sensitive'));
});

test('cel assistant sends a text allowlist via stdin to one isolated read-only call', async t => {
  const {assistant, calls, executable, env} = await fixture(t, { answer:{...result, extra:'unexpected'} });
  const data = {action:'撤步 --cloud', character:'蕾娜', frames:39, file:'secret.png', key:env.EvaKey, command:'exit'};
  assert.deepEqual(await assistant.plan(data), result);
  assert.equal(calls.length, 1);
  const {file,args,options,text,schema} = calls[0];
  assert.equal(file, executable);
  assert.equal(options.shell, false);
  assert.equal(options.windowsHide, true);
  assert.equal(options.env.PRIVATE, undefined);
  assert.equal(options.env.NODE_OPTIONS, undefined);
  assert.equal(options.env.EvaKey, undefined);
  assert.equal(options.env.GrsaiKey, undefined);
  assert.equal(args.at(-1), '-');
  for (const flag of ['--no-daemon','never','read-only','--ephemeral','--ignore-user-config','--ignore-rules','mcp_servers={}','shell_tool','plugins','hooks','--output-schema']) {
    assert.ok(args.includes(flag), flag);
  }
  assert.ok(!args.includes('--cloud') && !args.includes('--image'));
  assert.ok(text.includes(data.action));
  assert.doesNotMatch(text, /secret\.png|test-eva|"command"/);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['plan','prompt','advice']);
  await assert.rejects(fs.access(options.cwd));
});

test('cel assistant rejects secrets and attachments before launch and never echoes failed tool output', async t => {
  const {assistant, calls} = await fixture(t, { fail:true });
  for (const action of ['','Bearer example','https://invalid/','data:image/png;base64,abc','C:\\Private\\file.png']) {
    await assert.rejects(assistant.plan({action}));
  }
  assert.equal(calls.length, 0);
  await assert.rejects(assistant.plan({action:'前扑'}), e => e.message.includes('手动') && !e.message.includes('personal'));
  assert.equal(calls.length, 1);
  await assert.rejects(fs.access(calls[0].options.cwd));
});

test('cel assistant rejects invalid output, never falls back to command files when the CLI is missing', async t => {
  const {assistant, executable, calls} = await fixture(t, { answer:{plan:'fake'} });
  await assert.rejects(assistant.plan({action:'回位'}), /未获得/);
  await fs.unlink(executable);
  await fs.writeFile(path.join(path.dirname(executable),'codex.cmd'), '');
  assert.equal((await assistant.status()).codex, false);
  await assert.rejects(assistant.plan({action:'回位'}), /找不到/);
  assert.equal(calls.length, 1);
});

test('cel assistant cancels without overlapping requests or leaving a plan on disk', async t => {
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const {assistant, calls} = await fixture(t, { hang:started });
  const p = assistant.plan({action:'出场'});
  await ready;
  await assert.rejects(assistant.plan({action:'退场'}), /正在等待/);
  assistant.cancel();
  await assert.rejects(p, /已取消/);
  await assert.rejects(fs.access(calls[0].options.cwd));
});

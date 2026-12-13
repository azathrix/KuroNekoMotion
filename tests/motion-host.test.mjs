import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import hostModule from '../desktop/electron/motion-host.cjs';
import transport from '../scripts/kuro-mcp.cjs';

const { sessionPath, pipePath, lines } = transport;
const { registerMotionHost, createMotionHost } = hostModule;
const script = fileURLToPath(new URL('../scripts/kuro-mcp.cjs', import.meta.url));

function fixture(t, render) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kuro-mcp-'));
  const dir = path.join(profile, '.kuroneko-motion');
  const requests = [];
  const hosts = [], clients = [];
  t.after(async () => {
    for (const client of clients) await client.close();
    for (const host of hosts) host.close();
    fs.rmSync(profile, { recursive: true, force: true });
  });
  async function start() {
    const host = createMotionHost(request => {
      requests.push(request);
      host.finish({ id: 'stale', result: 'invalid' });
      host.finish({ id: request.id, result: render(request) });
    }, dir);
    hosts.push(host);
    await host.start();
    return host;
  }
  function connect() {
    const child = spawn(process.execPath, [script], {
      env: { ...process.env, LOCALAPPDATA: profile }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
    });
    const out = lines(child.stdout, 1024 * 1024);
    const exit = once(child, 'close');
    let stderr = '', id = 0;
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    function send(message) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    }
    async function rpc(method, params) {
      send({ method, params, id: ++id });
      const response = JSON.parse((await out.next()).value);
      assert.equal(response.id, id);
      return response;
    }
    const client = {
      send, rpc,
      call: (name, args) => rpc('tools/call', { name, arguments: args }),
      async close() {
        if (!child.stdin.writableEnded) child.stdin.end();
        const [code] = await exit;
        assert.equal(code, 0, stderr);
        assert.equal(stderr, '');
      }
    };
    clients.push(client);
    return client;
  }
  return { start, connect, requests, dir };
}

test('MCP stdio negotiates while disconnected, forwards only known tools and returns PNG separately', { timeout: 10000 }, async t => {
  // Larger than a pipe buffer so both transport directions exercise framing.
  const image = 'iVBORw0KGgo' + 'A'.repeat(160000) + '=';
  const { start, connect, requests, dir } = fixture(t, ({ method, params }) => {
    if (method === 'capture_frame') return { image: 'data:image/png;base64,' + image, frame: params.frame };
    if (method === 'undo') throw Error('没有可撤销的操作。');
    return { name: '黑猫 🐈' };
  });
  const client = connect();
  const init = await client.rpc('initialize', { protocolVersion: '2025-06-18' });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  client.send({ method: 'notifications/initialized' });
  assert.deepEqual((await client.rpc('ping')).result, {});
  const meta = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } };
  assert.equal((await client.rpc('server/discover', meta)).result.resultType, 'complete');
  const { tools } = (await client.rpc('tools/list', meta)).result;
  assert.equal(tools.length, 18);
  assert.ok(tools.every(t => t.inputSchema.type === 'object' && !t.inputSchema.additionalProperties));
  assert.equal((await client.call('get_project')).result.isError, true);
  assert.equal(fs.existsSync(sessionPath(dir)), false);
  const host = await start();
  assert.equal((await client.call('eval', { code: '1' })).error.code, -32602);
  assert.equal((await client.call('seek', { frame: -1 })).result.isError, true);
  assert.equal((await client.call('seek', { frame: 1, path: '..' })).result.isError, true);
  assert.equal(requests.length, 0);
  for (let i = 0; i < 12; i++) {
    const result = (await client.call('get_project')).result;
    assert.deepEqual(JSON.parse(result.content[0].text), { name: '黑猫 🐈' });
  }
  const png = (await client.call('capture_frame', { frame: 4 })).result;
  assert.deepEqual(png.content, [
    { type: 'text', text: '{"frame":4}' }, { type: 'image', data: image, mimeType: 'image/png' }
  ]);
  assert.equal(requests.at(-1).params.frame, 4);
  assert.equal((await client.call('undo')).result.content[0].text, '没有可撤销的操作。');
  host.close();
  assert.equal(fs.existsSync(sessionPath(dir)), false);
  assert.equal((await client.call('get_project')).result.isError, true);
  await start();
  assert.equal((await client.call('get_project')).result.isError, false);
});

test('MCP pipe rejects wrong tokens and unknown direct calls before renderer dispatch', { timeout: 10000 }, async t => {
  const { start, requests, dir } = fixture(t, () => ({}));
  await start();
  const { id, token } = JSON.parse(fs.readFileSync(sessionPath(dir)));
  const connect = () => net.createConnection(pipePath(id, dir));
  assert.throws(() => pipePath('hostname:9999', dir));
  const bad = connect();
  const closed = once(bad, 'close');
  bad.write(JSON.stringify({ token: 'invalid', method: 'get_project', params: {} }) + '\n');
  await closed;
  const direct = connect();
  direct.write(JSON.stringify({ token, method: 'run_script', params: {} }) + '\n');
  const [chunk] = await once(direct, 'data');
  assert.ok(JSON.parse(chunk).error);
  direct.destroy();
  assert.equal(requests.length, 0);
});

test('MCP transaction excludes other clients and rolls back on stdio EOF', { timeout: 10000 }, async t => {
  const rolledBack = Promise.withResolvers();
  const { start, connect, requests } = fixture(t, ({ method }) => {
    if (method === 'rollback_transaction') rolledBack.resolve();
    return { ok: true };
  });
  await start();
  const first = connect(), other = connect();
  assert.equal((await first.call('begin_transaction')).result.isError, false);
  assert.equal((await other.call('commit_transaction')).result.isError, true);
  await first.close();
  await rolledBack.promise;
  assert.equal((await other.call('begin_transaction')).result.isError, false);
  assert.equal((await other.call('commit_transaction')).result.isError, false);
  await other.close();
  assert.deepEqual(requests.map(r => r.method), ['begin_transaction', 'rollback_transaction', 'begin_transaction', 'commit_transaction']);
});

test('MCP activation is restricted to the editor main frame and a boolean toggle', async () => {
  const app = new EventEmitter(), ipcMain = new EventEmitter();
  let enable;
  ipcMain.handle = (name, callback) => { if (name === 'kuro:motion:enable') enable = callback; };
  const win = new EventEmitter();
  win.isDestroyed = () => false;
  win.webContents = Object.assign(new EventEmitter(), {
    mainFrame: {}, isDestroyed: () => false, getURL: () => 'app://atelier-motion/index.html'
  });
  registerMotionHost({ app, ipcMain }, () => win);
  app.emit('browser-window-created', {}, win);
  const trusted = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  assert.equal(await enable(trusted, false), false);
  await assert.rejects(enable({ ...trusted, senderFrame: {} }, true));
  await assert.rejects(enable({ ...trusted, sender: {} }, true));
  await assert.rejects(enable(trusted, 'true'));
  win.webContents.getURL = () => 'app://atelier-motion/untrusted.html';
  await assert.rejects(enable(trusted, true));
  win.isDestroyed = () => true;
  Object.defineProperty(win, 'webContents', { get() { throw Error('Object has been destroyed'); } });
  trusted.sender.emit('destroyed');
  win.emit('closed');
  await assert.rejects(enable(trusted, true), /工作区/);
});

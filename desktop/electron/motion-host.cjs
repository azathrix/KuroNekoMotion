'use strict';

const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { sessionPath, pipePath, lines, validateTool, REQUEST_LIMIT, REPLY_LIMIT } = require('../../scripts/kuro-mcp.cjs');

// The desktop grants a fresh capability on every opt-in. Never pass the pipe
// name, token, or arbitrary Electron channels into the renderer.
function createMotionHost(send, directory) {
  const file = sessionPath(directory);
  const session = { id: randomUUID(), token: randomUUID() };
  const sockets = new Set();
  const server = net.createServer(serve);
  server.maxConnections = 8;
  let closed = false, pending, transaction, opening;
  let queue = Promise.resolve();

  function dispatch(method, params) {
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => finish({ id, error: '编辑器响应超时，请检查当前状态。' }), 30000);
      pending = { id, resolve, reject, timer };
      try { send({ id, method, params }); }
      catch (error) { finish({ id, error: error.message }); }
    });
  }

  function finish(reply) {
    if (!pending || reply?.id !== pending.id) return;
    const { timer, resolve, reject } = pending;
    pending = undefined;
    clearTimeout(timer);
    if (reply.error) reject(Error(reply.error));
    else resolve(reply.result);
  }

  // Serialize commands across clients. A transaction belongs to its pipe,
  // including the very first edit, until commit, rollback, or disconnect.
  function run(socket, request) {
    const operation = queue.then(async () => {
      if (closed) throw Error('MCP 已关闭。');
      if (!request) {
        if (transaction === socket) {
          transaction = undefined;
          await dispatch('rollback_transaction', {});
        }
        return;
      }
      if (transaction && transaction !== socket) throw Error('另一个客户端正在编辑事务。');
      if (socket.destroyed) throw Error('客户端已断开。');
      const { method, params } = request;
      const result = await dispatch(method, params);
      if (method === 'begin_transaction') transaction = socket;
      if (method === 'commit_transaction' || method === 'rollback_transaction') transaction = undefined;
      return result;
    });
    queue = operation.catch(() => {});
    return operation;
  }

  async function serve(socket) {
    sockets.add(socket);
    socket.setTimeout(5000, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      sockets.delete(socket);
      if (!closed) run(socket, null).catch(error => console.warn('MCP 事务恢复失败', error.message));
    });
    try {
      for await (const line of lines(socket, REQUEST_LIMIT)) {
        const request = JSON.parse(line);
        if (request?.token !== session.token) break;
        socket.setTimeout(0);
        let reply;
        try {
          validateTool(request.method, request.params);
          const result = await run(socket, request);
          reply = JSON.stringify({ result: result ?? null });
          if (reply.length > REPLY_LIMIT) throw Error('结果过大，请减少采样帧数或缩小截图。');
        } catch (error) {
          reply = JSON.stringify({ error: error.message });
        }
        if (!socket.write(reply + '\n')) await once(socket, 'drain');
      }
    } catch {
      // Drop malformed, oversized, and interrupted streams without disclosing session details.
    } finally {
      socket.destroy();
    }
  }

  function start() {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      server.once('error', reject);
      server.once('close', () => reject(Error('工作区已关闭。')));
      server.listen(pipePath(session.id, directory), () => {
        if (closed) return;
        const temp = file + '.' + session.id;
        try {
          fs.writeFileSync(temp, JSON.stringify(session), { mode: 0o600, flag: 'wx' });
          fs.renameSync(temp, file);
          resolve(true);
        } catch (error) {
          fs.rmSync(temp, { force: true });
          reject(error);
        }
      });
    });
    return opening;
  }

  function close() {
    if (closed) return;
    closed = true;
    if (pending) finish({ id: pending.id, error: 'MCP 已关闭。' });
    for (const socket of sockets) socket.destroy();
    server.close();
    try {
      if (JSON.parse(fs.readFileSync(file, 'utf8')).id === session.id) fs.unlinkSync(file);
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('MCP 会话文件清理失败', error.message);
    }
  }

  return { start, finish, close };
}

function registerMotionHost({ app, ipcMain }, getWindow) {
  let host;
  function trusted(event) {
    const win = getWindow();
    if (!win || win.isDestroyed()) return false;
    const contents = win.webContents;
    return contents && !contents.isDestroyed() && event.sender === contents &&
      event.senderFrame === contents.mainFrame && contents.getURL() === 'app://atelier-motion/index.html';
  }
  function disable() {
    host?.close();
    host = undefined;
    return false;
  }
  ipcMain.handle('kuro:motion:enable', async (event, enabled) => {
    if (!trusted(event) || typeof enabled !== 'boolean') throw Error('无效的工作区。');
    if (!enabled) return disable();
    const current = host ??= createMotionHost(request => {
      if (!trusted(event)) throw Error('工作区已改变。');
      event.sender.send('kuro:motion:request', request);
    });
    try { return await current.start(); }
    catch (error) {
      if (host === current) disable();
      throw error;
    }
  });
  ipcMain.on('kuro:motion:response', (event, reply) => {
    if (trusted(event)) host?.finish(reply);
  });
  app.on('browser-window-created', (_event, win) => {
    const contents = win.webContents;
    // On Windows accessing win.webContents during destruction can throw.
    const reset = () => { if (win === getWindow()) disable(); };
    contents.on('did-start-navigation', event => {
      if (event.isMainFrame && !event.isSameDocument) reset();
    });
    contents.on('render-process-gone', reset);
    contents.once('destroyed', reset);
    win.once('closed', reset);
  });
  app.on('will-quit', disable);
}

module.exports = { registerMotionHost, createMotionHost };

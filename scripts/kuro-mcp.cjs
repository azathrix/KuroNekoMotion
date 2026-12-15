#!/usr/bin/env node
'use strict';

// Standalone stdio adapter. It can be copied next to the portable executable.
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const REQUEST_LIMIT = 256 * 1024;
const REPLY_LIMIT = 24 * 1024 * 1024;
const local = path.join(process.env.LOCALAPPDATA || process.env.XDG_RUNTIME_DIR || os.homedir(), '.kuroneko-motion');
const sessionPath = (directory = local) => path.join(directory, 'mcp-session.json');
function pipePath(id, directory = local) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('会话无效。');
  return process.platform === 'win32' ? '\\\\.\\pipe\\kuroneko-motion-' + id : path.join(directory, id + '.sock');
}

// Bound even unterminated messages. setEncoding preserves split UTF-8 codepoints.
async function* lines(stream, limit) {
  let rest = '';
  stream.setEncoding('utf8');
  for await (const chunk of stream) {
    const parts = chunk.split('\n');
    for (let i = 0; i < parts.length; i++) {
      rest += parts[i];
      if (rest.length > limit) throw Error('消息过大。');
      if (i < parts.length - 1) {
        yield rest;
        rest = '';
      }
    }
  }
  if (rest) yield rest;
}

const text = { type: 'string' }, number = { type: 'number' };
const frame = { type: 'integer', minimum: 0 }, positive = { type: 'integer', minimum: 1 };
const nodeId = { type: 'string', description: 'get_hierarchy 返回的节点 ID' };
const layerId = { type: 'string', description: 'get_hierarchy 返回的图片图层 ID' };
const size = { type: 'integer', minimum: 32, maximum: 1536, description: '每格的像素边长' };
const channels = ['x', 'y', 'rotation', 'sx', 'sy', 'opacity'];
const fields = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const values = fields(Object.fromEntries(channels.map(key => [key, number])));
const poses = { type: 'array', items: fields({ nodeId, values }, ['nodeId', 'values']) };
const weights = { type: 'array', minItems: 1, maxItems: 4, items: fields({ bone: nodeId, weight: number }, ['bone', 'weight']) };
const rect = fields({ x: number, y: number, width: number, height: number }, ['x', 'y', 'width', 'height']);
function tool(name, description, properties = {}, required = []) {
  return {
    name, description,
    inputSchema: fields(properties, required),
    annotations: { readOnlyHint: /^(get_|capture_)/.test(name), openWorldHint: false }
  };
}

const tools = [
  tool('get_project', '读取当前工程、场景和动作。'),
  tool('get_hierarchy', '读取当前场景的节点层级和标识。'),
  tool('get_pose', '读取帧姿势和世界坐标。指定节点时包括姿势关键帧，指定图层时包括网格、权重和图片关键帧。', { nodeId, layerId, frame }),
  tool('seek', '定位到指定帧。', { frame }, ['frame']),
  tool('play_range', '播放指定范围。', { start: frame, end: frame }, ['start', 'end']),
  tool('capture_frame', '截取单帧透明 PNG，默认当前时间和 1024 像素。', { frame, size }),
  tool('capture_sheet', '截取共用取景的动画拼图 PNG，最多 36 格，每格默认 256 像素。', { start: frame, end: frame, step: positive, columns: positive, size }, ['start', 'end']),
  tool('begin_transaction', '开始事务。提交前断开连接将回滚。', { label: text }),
  tool('commit_transaction', '提交当前事务，合并为一次撤销。'),
  tool('rollback_transaction', '放弃当前事务的全部改动。'),
  tool('set_pose', '写入姿势关键帧，默认当前时间。传 nodeId 和 values，或批量传 poses。位移单位为像素，顺时针旋转单位为度。', { nodeId, frame, values, poses }),
  tool('set_key', '插入或修改一个姿势通道的关键帧。', { nodeId, frame, property: { type: 'string', enum: channels }, value: number }, ['nodeId', 'frame', 'property', 'value']),
  tool('set_curve', '修改已有姿势关键帧的后续插值，影响全部通道。bezier 需要 points 为四个 0 到 1 的控制点分量。', {
    nodeId, frame, curve: { type: 'string', enum: ['linear', 'smooth', 'step', 'bezier'] },
    points: { type: 'array', minItems: 4, maxItems: 4, items: { type: 'number', minimum: 0, maximum: 1 } }
  }, ['nodeId', 'frame', 'curve']),
  tool('set_attachment', '替换普通图片图层在指定帧的整条换图记录。texture 使用 get_project 返回的纹理 ID。', {
    layerId, frame, texture: text, rect, x: number, y: number, width: number, height: number,
    textureOverrides: { type: 'object', additionalProperties: text }
  }, ['layerId', 'frame', 'texture']),
  tool('set_weight', '替换普通 skin 网格一个顶点的全部权重，影响所有动作。顶点由 0 起按行编号，权重和应为 1。', { layerId, vertex: frame, weights }, ['layerId', 'vertex', 'weights']),
  tool('set_deform', '写入三角网格 surface 的逐帧顶点偏移。顶点与影响编号从 0 开始，省略 influence 时写入此顶点全部影响。', {
    layerId, frame, vertex: frame, x: number, y: number, influence: frame
  }, ['layerId', 'frame', 'vertex', 'x', 'y']),
  tool('undo', '撤销上次编辑。'),
  tool('redo', '重做上次编辑。')
];

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Validate the envelope and primitive arguments again on the desktop. The
// renderer validates editor-specific ranges against the actual active document.
function validateTool(name, params) {
  const schema = tools.find(tool => tool.name === name)?.inputSchema;
  if (!schema || !object(params)) throw Error('工具名称或参数无效。');
  checkField(schema, params, name);
}

function checkField(schema, value, path) {
  const { type, minimum, maximum, enum: choices } = schema;
  if (type === 'object' && object(value)) {
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) throw Error('缺少参数 ' + path + '.' + key);
    for (const [key, child] of Object.entries(value)) {
      const spec = Object.hasOwn(schema.properties || {}, key) ? schema.properties[key] : schema.additionalProperties;
      if (!spec) throw Error('未知参数 ' + path + '.' + key);
      checkField(spec, child, path + '.' + key);
    }
    return;
  }
  if (type === 'array' && Array.isArray(value)) {
    if (value.length < schema.minItems || value.length > schema.maxItems) throw Error('参数长度无效 ' + path);
    value.forEach((item, i) => checkField(schema.items, item, path + '[' + i + ']'));
    return;
  }
  const valid = type === 'integer' ? Number.isSafeInteger(value)
    : type === 'number' ? Number.isFinite(value) : type === 'string' && typeof value === 'string';
  if (!valid || value < minimum || value > maximum || choices && !choices.includes(value)) throw Error('参数无效 ' + path);
}

const offline = '无法连接黑猫动画编辑器，请打开工程并启用 MCP。';
function desktopClient() {
  let socket, replies, sessionId;
  function close() {
    socket?.destroy();
    socket = replies = sessionId = undefined;
  }
  async function invoke(method, params) {
    let reply;
    try {
      const { id, token } = JSON.parse(fs.readFileSync(sessionPath(), 'utf8'));
      if (sessionId !== id || !socket || socket.destroyed) {
        close();
        const connection = net.createConnection(pipePath(id));
        connection.on('error', () => connection.destroy());
        connection.on('timeout', () => connection.destroy());
        socket = connection;
        replies = lines(socket, REPLY_LIMIT);
        sessionId = id;
      }
      const request = JSON.stringify({ token, method, params });
      if (request.length > REQUEST_LIMIT) throw Error('消息过大。');
      socket.setTimeout(35000);
      socket.write(request + '\n');
      const { value, done } = await replies.next();
      if (done) throw Error(offline);
      socket.setTimeout(0);
      reply = JSON.parse(value);
    } catch {
      close();
      throw Error(offline);
    }
    if (reply.error) throw Error(reply.error);
    return reply.result;
  }
  return { invoke, close };
}

function toolContent(value) {
  const prefix = 'data:image/png;base64,';
  if (typeof value?.image !== 'string' || !value.image.startsWith(prefix)) {
    return [{ type: 'text', text: JSON.stringify(value) }];
  }
  const { image, ...metadata } = value;
  return [
    { type: 'text', text: JSON.stringify(metadata) },
    { type: 'image', mimeType: 'image/png', data: image.slice(prefix.length) }
  ];
}

const serverInfo = { name: 'kuroneko-motion', version: '0.81.11' };
const instructions = '在桌面编辑器中开启 MCP。先检查当前工程和节点标识。修改前开始事务，核对截图后提交或回滚。';
const capabilities = { tools: {} };
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const modern = '2026-07-28';
const supportedVersions = [modern, ...legacy];
const cache = { ttlMs: 0, cacheScope: 'private' };

async function handle(line, client) {
  let message;
  const response = { jsonrpc: '2.0', id: null };
  const error = (code, message, data) => ({ ...response, error: { code, message, data } });
  try { message = JSON.parse(line); }
  catch { return error(-32700, 'Parse error'); }
  if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return error(-32600, 'Invalid Request');
  const { id, method, params = {} } = message;
  if (id === undefined) return;
  if (typeof id !== 'string' && !Number.isSafeInteger(id)) return error(-32600, 'Invalid Request');
  response.id = id;
  if (!object(params)) return error(-32602, 'Invalid params');
  const version = params._meta?.['io.modelcontextprotocol/protocolVersion'];
  if (version !== undefined && version !== modern) {
    return error(-32022, 'Unsupported protocol version', { requested: version, supported: supportedVersions });
  }
  const ok = result => ({ ...response, result: version || method === 'server/discover' ? { resultType: 'complete', ...result } : result });
  switch (method) {
    case 'initialize': {
      const protocolVersion = legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0];
      return ok({ protocolVersion, serverInfo, capabilities, instructions });
    }
    case 'server/discover':
      return ok({ supportedVersions, capabilities, instructions, ...cache, _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo } });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok(version ? { tools, ...cache } : { tools });
    case 'tools/call': {
      const { name, arguments: args = {} } = params;
      if (!tools.some(tool => tool.name === name) || !object(args)) return error(-32602, 'Unknown tool or invalid arguments');
      try {
        validateTool(name, args);
        return ok({ content: toolContent(await client.invoke(name, args)), isError: false });
      } catch (failure) {
        return ok({ content: [{ type: 'text', text: failure.message }], isError: true });
      }
    }
    default:
      return error(-32601, 'Method not found');
  }
}

async function main() {
  const client = desktopClient();
  try {
    for await (const line of lines(process.stdin, REQUEST_LIMIT)) {
      const response = await handle(line, client);
      if (response && !process.stdout.write(JSON.stringify(response) + '\n')) await once(process.stdout, 'drain');
    }
  } finally {
    client.close();
  }
}

module.exports = { sessionPath, pipePath, lines, validateTool, REQUEST_LIMIT, REPLY_LIMIT };
if (require.main === module) main().catch(error => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
});

'use strict';

// Main-process external ComfyUI workflow loader & hot-refresh store.
// Reads workflows/<template_id>/<revision>/slots.json + API graph JSON outside the packaged app.

const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { join, resolve, relative } = require('node:path');
const { pathToFileURL } = require('node:url');

let _corePromise;
function loadCore() {
  if (!_corePromise) {
    _corePromise = import(pathToFileURL(join(__dirname, '..', '..', 'dist', 'cel-workflows.js')).href);
  }
  return _corePromise;
}

const sha256 = buf => createHash('sha256').update(buf).digest('hex');

async function readFileSafe(rootDir, relPath, maxBytes = 2 * 1024 * 1024) {
  const resolvedRoot = resolve(rootDir);
  const full = resolve(resolvedRoot, relPath);
  const rel = relative(resolvedRoot, full);
  if (!rel || rel.startsWith('..') || rel.includes('\0')) {
    throw Error('路径越出工作流目录范围。');
  }
  const stat = await fs.lstat(full);
  if (!stat.isFile() || stat.size > maxBytes) {
    throw Error('工作流文件无效或超过大小限制。');
  }
  return fs.readFile(full);
}

async function discoverManifests(baseDir) {
  const found = [];
  async function walk(dir, depth) {
    if (depth > 4) return;
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); }
    catch (err) { if (err.code === 'ENOENT') return; throw err; }
    for (const ent of entries) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(full, depth + 1);
      } else if (ent.isFile() && ent.name === 'slots.json') {
        found.push(full);
      }
    }
  }
  await walk(baseDir, 0);
  return found.sort();
}

function createWorkflowStore({ dirs = [] } = {}) {
  let active = new Map(); // key: `${template_id}@${revision}` -> entry
  let lastDiagnostics = [];
  let knownDigests = new Map(); // key -> { slotsSha256, graphSha256 }

  async function refresh(extraDirs) {
    const core = await loadCore();
    const searchDirs = (Array.isArray(extraDirs) && extraDirs.length ? extraDirs : dirs).filter(Boolean);
    const staged = new Map();
    const diagnostics = [];

    for (const dir of searchDirs) {
      const files = await discoverManifests(dir);
      for (const slotFile of files) {
        const tplDir = resolve(slotFile, '..');
        const label = relative(dir, tplDir) || tplDir;
        try {
          const slotBuf = await fs.readFile(slotFile);
          const manifest = JSON.parse(slotBuf.toString('utf8'));
          const graphRel = manifest?.graph;
          if (!core.isSafeRelativePath(graphRel)) {
            diagnostics.push({ origin: label, ok: false, errors: ['graph 路径非法或越出模板目录。'] });
            continue;
          }
          const graphBuf = await readFileSafe(tplDir, graphRel);
          const graph = JSON.parse(graphBuf.toString('utf8'));
          const checked = core.validateWorkflowTemplate(manifest, graph, { origin: label });
          if (!checked.ok) {
            diagnostics.push({ origin: label, ok: false, errors: checked.errors });
            continue;
          }
          const key = `${manifest.template_id}@${manifest.revision}`;
          const slotsSha256 = sha256(slotBuf);
          const graphSha256 = sha256(graphBuf);
          const prevDigest = knownDigests.get(key);
          if (prevDigest && (prevDigest.slotsSha256 !== slotsSha256 || prevDigest.graphSha256 !== graphSha256)) {
            diagnostics.push({
              origin: label,
              ok: false,
              key,
              errors: [`模板 ${key} 内容已变化但修订号未递增，请另存新 revision（已保留上次可用版本）。`],
            });
            // Keep previously active valid version intact
            if (active.has(key)) staged.set(key, active.get(key));
            continue;
          }
          if (staged.has(key)) {
            const existing = staged.get(key);
            if (existing.slotsSha256 === slotsSha256 && existing.graphSha256 === graphSha256) {
              continue;
            }
            diagnostics.push({ origin: label, ok: false, key, errors: [`发现重复的模板修订 ${key}，已忽略后者。`] });
            continue;
          }
          const entry = Object.freeze({
            key,
            dir: tplDir,
            manifest: Object.freeze(structuredClone(manifest)),
            graph: Object.freeze(structuredClone(graph)),
            slotsSha256,
            graphSha256,
            reachableNodes: checked.reachableNodes,
          });
          staged.set(key, entry);
          diagnostics.push({ origin: label, ok: true, key, errors: [] });
        } catch (error) {
          diagnostics.push({
            origin: label,
            ok: false,
            errors: [error?.message || '无法读取或解析工作流模板。'],
          });
        }
      }
    }

    // Preserve previous valid versions for any key that failed or went missing due to partial write
    for (const [key, prev] of active.entries()) {
      if (!staged.has(key)) {
        const failedForSameKey = diagnostics.some(d => !d.ok && (d.key === key || d.origin.includes(prev.manifest.template_id)));
        if (failedForSameKey) staged.set(key, prev);
      }
    }

    // Atomic swap
    active = staged;
    for (const [key, entry] of active.entries()) {
      knownDigests.set(key, { slotsSha256: entry.slotsSha256, graphSha256: entry.graphSha256 });
    }
    lastDiagnostics = diagnostics;
    return snapshot();
  }

  function snapshot() {
    return {
      templates: [...active.values()].map(item => ({
        key: item.key,
        template_id: item.manifest.template_id,
        revision: item.manifest.revision,
        title: item.manifest.title,
        kind: item.manifest.kind,
        profile: item.manifest.profile,
        fps: item.manifest.fps,
        slots: item.manifest.slots,
        outputs: item.manifest.outputs,
        slotsSha256: item.slotsSha256,
        graphSha256: item.graphSha256,
      })),
      diagnostics: lastDiagnostics,
    };
  }

  function get(templateId, revision) {
    const key = `${templateId}@${revision}`;
    return active.get(key) || null;
  }

  async function bind(templateId, revision, values, options) {
    const entry = get(templateId, revision);
    if (!entry) {
      throw Object.assign(Error(`找不到已加载的工作流模板 ${templateId}@${revision}。`), {
        publicMessage: `找不到已加载的工作流模板 ${templateId}@${revision}。`,
      });
    }
    const core = await loadCore();
    const bound = core.bindWorkflowGraph(entry.manifest, entry.graph, values, options);
    return {
      entry,
      ...bound,
    };
  }

  return { refresh, snapshot, get, bind };
}

module.exports = { createWorkflowStore };

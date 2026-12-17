import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createAISettingsStore } = require('../desktop/electron/ai-settings.cjs');

test('Unified protocol-based AI settings persist independently in userData, mask secrets, and scan /models', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kuro-ai-settings-'));
  try {
    const fakeSafeStorage = {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => 'dpapi',
      encryptStringAsync: async s => Buffer.from('ENC:' + s, 'utf8'),
      decryptStringAsync: async b => ({ result: b.toString('utf8').replace(/^ENC:/, '') }),
    };
    let fetchedUrl = '';
    let fetchedAuth = '';
    const fakeFetch = async (url, init) => {
      fetchedUrl = url;
      fetchedAuth = init?.headers?.Authorization || '';
      if (url.endsWith('/models')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ data: [{ id: 'gpt-4.1-mini' }, { id: 'claude-3-7-sonnet' }] }),
        };
      }
      if (url.endsWith('/system_stats')) {
        return { ok: true, status: 200, json: async () => ({ system: {} }) };
      }
      if (url.endsWith('/queue')) {
        return { ok: true, status: 200, json: async () => ({ queue_running: [], queue_pending: [] }) };
      }
      return { ok: false, status: 404, text: async () => 'not found' };
    };

    const store = createAISettingsStore({ userData: dir, safeStorage: fakeSafeStorage, fetchImpl: fakeFetch });
    const saved = await store.save({
      text: { protocol: 'openai-compatible', baseUrl: 'https://relay.example.com/v1', model: 'gpt-4.1-mini', apiKey: 'sk-relay-secret-123' },
      image: { protocol: 'openai-compatible', baseUrl: 'https://img.example.com/v1', model: 'img-gen-1', apiKey: 'sk-img-456' },
      video: { protocol: 'async-task', baseUrl: 'https://vid.example.com/v1', model: 'vid-gen-2' },
      comfyui: { url: 'http://127.0.0.1:8188', workflowDir: 'D:/custom/workflows' },
      cli: { preferred: 'opencode' },
    });

    // Secrets are NEVER leaked in get()
    assert.equal(saved.text.hasKey, true);
    assert.equal('apiKey' in saved.text, false);
    assert.equal(saved.image.hasKey, true);
    assert.equal(saved.video.hasKey, false);
    assert.equal(saved.comfyui.url, 'http://127.0.0.1:8188');
    assert.equal(saved.cli.preferred, 'opencode');

    // Persisted independently in userData
    const diskJson = JSON.parse(await fs.readFile(path.join(dir, 'ai-settings.json'), 'utf8'));
    assert.equal(diskJson.text.model, 'gpt-4.1-mini');
    assert.equal(JSON.stringify(diskJson).includes('sk-relay-secret-123'), false);

    // Model auto-scan uses saved encrypted key automatically
    const scanned = await store.scanModels({ slot: 'text' });
    assert.equal(fetchedUrl, 'https://relay.example.com/v1/models');
    assert.equal(fetchedAuth, 'Bearer sk-relay-secret-123');
    assert.deepEqual(scanned.models, ['claude-3-7-sonnet', 'gpt-4.1-mini']);

    // ComfyUI probe works
    const probe = await store.probeComfyui();
    assert.equal(probe.ok, true);
    assert.equal(probe.busy, false);

    // Clear secret works
    await store.clearSecret('text');
    const afterClear = await store.get();
    assert.equal(afterClear.text.hasKey, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

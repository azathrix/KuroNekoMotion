'use strict';

const { app, BrowserWindow, Menu, protocol, shell } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const APP_SCHEME = 'app';
const APP_HOST = 'atelier-motion';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const DIST_ROOT = path.resolve(__dirname, '../../dist');
const ICON_PATH = path.resolve(__dirname, 'icon.png');
const SMOKE_TEST = process.argv.includes('--smoke-test');
const SMOKE_LAUNCHER = process.argv.includes('--smoke-launcher');

if (SMOKE_TEST || SMOKE_LAUNCHER) {
  const tempData = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-motion-smoke-'));
  app.setPath('userData', tempData);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.md': 'text/plain; charset=utf-8',
  '.gd': 'text/plain; charset=utf-8',
  '.tscn': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip'
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

const gotLock = (SMOKE_TEST || SMOKE_LAUNCHER) ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;

function resolveDistFile(urlString) {
  const parsed = new URL(urlString);
  if (parsed.hostname !== APP_HOST) return null;
  let pathname = decodeURIComponent(parsed.pathname || '/');
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  const relative = pathname.replace(/^\/+/, '');
  const resolved = path.resolve(DIST_ROOT, relative);
  if (resolved !== DIST_ROOT && !resolved.startsWith(DIST_ROOT + path.sep)) {
    return null;
  }
  return resolved;
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const target = resolveDistFile(request.url);
      if (!target) {
        return new Response('Forbidden', { status: 403 });
      }
      const stat = await fsp.stat(target);
      const filePath = stat.isDirectory() ? path.join(target, 'index.html') : target;
      const body = await fsp.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-cache'
        }
      });
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  });
}

function createWindow() {
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'KuroNeko Motion · 黑猫动画编辑器 · 预览版',
    backgroundColor: '#1c1c1f',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    autoHideMenuBar: true,
    show: !(SMOKE_TEST || SMOKE_LAUNCHER),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: SMOKE_TEST ? ['--atelier-smoke-test'] : [],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(APP_ORIGIN + '/')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) {
        void shell.openExternal(url);
      }
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  if (SMOKE_TEST || SMOKE_LAUNCHER) {
    const errors = [];
    win.webContents.on('console-message', (event, level, message) => {
      const sev = typeof event?.level === 'number' ? event.level : level;
      const msg = typeof event?.message === 'string' ? event.message : message;
      if (sev >= 3) errors.push(msg);
    });
    win.webContents.on('did-finish-load', async () => {
      try {
        const script = SMOKE_LAUNCHER ? `
          (async () => {
            const deadline = Date.now() + 15000;
            while (!document.getElementById('projectStartupScreen') || document.getElementById('projectStartupScreen').hidden) {
              if (Date.now() > deadline) throw new Error('Timed out waiting for startup project manager');
              await new Promise(r => setTimeout(r, 60));
            }
            const appHiddenOnLaunch = document.getElementById('app').hidden;
            const hasCloseOnLaunch = !!document.querySelector('#projectStartupScreen #pmClose, #projectStartupScreen .modal-close');
            const initialProjects = document.querySelectorAll('#projectStartupScreen .pm-row').length;
            // Create a new project from the startup screen and enter editor
            document.getElementById('pmNewToggle').click();
            await new Promise(r => setTimeout(r, 50));
            document.getElementById('pmNewName').value = 'Desktop Test Project';
            document.getElementById('pmCreateConfirm').click();
            while (!document.querySelector('#canvasWrap.is-ready') || !document.getElementById('projectStartupScreen').hidden) {
              if (Date.now() > deadline) throw new Error('Timed out entering editor after creating project');
              await new Promise(r => setTimeout(r, 80));
            }
            await new Promise(r => setTimeout(r, 300));
            const notice = document.getElementById('persistenceNotice');
            const saveState = document.getElementById('saveState');
            return {
              mode: 'launcher',
              appHiddenOnLaunch,
              hasCloseOnLaunch,
              initialProjects,
              appVisibleAfterCreate: !document.getElementById('app').hidden,
              startupHiddenAfterCreate: document.getElementById('projectStartupScreen').hidden,
              saveStatus: saveState?.dataset.status || '',
              persistenceNoticeHidden: notice ? notice.hidden : true,
              treeRows: document.querySelectorAll('#treeList .tree-row').length
            };
          })()
        ` : `
          new Promise((resolve, reject) => {
            const deadline = Date.now() + 15000;
            const poll = () => {
              const ready = document.querySelector('#canvasWrap.is-ready');
              const saveState = document.getElementById('saveState');
              const notice = document.getElementById('persistenceNotice');
              if (ready && saveState && !/正在保存|正在处理/.test(saveState.textContent || '')) {
                const style = getComputedStyle(document.documentElement);
                resolve({
                  mode: 'demo-save',
                  title: document.title,
                  origin: location.origin,
                  isSecureContext: window.isSecureContext,
                  hasLocks: Boolean(navigator.locks),
                  hasIndexedDB: Boolean(window.indexedDB),
                  host: window.atelierHost || null,
                  accent: style.getPropertyValue('--accent').trim(),
                  treeRows: document.querySelectorAll('#treeList .tree-row').length,
                  saveStatus: saveState.dataset.status || '',
                  saveText: saveState.textContent.trim(),
                  persistenceNoticeHidden: notice ? notice.hidden : true
                });
              } else if (Date.now() > deadline) {
                reject(new Error('Timed out waiting for #canvasWrap.is-ready'));
              } else {
                setTimeout(poll, 100);
              }
            };
            poll();
          })
        `;
        const result = await win.webContents.executeJavaScript(script);
        result.layout = await win.webContents.executeJavaScript(`
          Object.fromEntries(['canvasWrap', 'treeList', 'rightContent', 'projectPanel', 'timelineTracks'].map(id => {
            const { width, height } = document.getElementById(id).getBoundingClientRect();
            return [id, { width, height }];
          }))
        `);
        const reportArg = process.argv.find((arg) => arg.startsWith('--smoke-report='));
        const ok = errors.length === 0 && result.persistenceNoticeHidden === true && result.saveStatus !== 'error' &&
          Object.values(result.layout).every(({ width, height }) => width > 0 && height > 0) &&
          (!SMOKE_LAUNCHER || (result.appHiddenOnLaunch && !result.hasCloseOnLaunch && result.appVisibleAfterCreate && result.startupHiddenAfterCreate));
        const payload = JSON.stringify({ ok, errors, result }, null, 2);
        if (reportArg) {
          fs.writeFileSync(reportArg.slice('--smoke-report='.length), payload, 'utf8');
        }
        process.stdout.write(payload + '\n');
        app.exit(ok ? 0 : 1);
      } catch (error) {
        process.stderr.write(String(error?.stack || error) + '\n');
        app.exit(1);
      }
    });
  }

  void win.loadURL(`${APP_ORIGIN}/index.html`);
  mainWindow = win;
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(() => {
  registerAppProtocol();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

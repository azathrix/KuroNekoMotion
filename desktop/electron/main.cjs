'use strict';

const { app, BrowserWindow, Menu, protocol, shell, dialog, ipcMain, safeStorage } = require('electron');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { registerCelHost } = require('./cel-host.cjs');
const { registerMotionHost } = require('./motion-host.cjs');
const { registerAISettingsHost } = require('./ai-settings.cjs');

const APP_SCHEME = 'app';
const APP_HOST = 'atelier-motion';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const DIST_ROOT = path.resolve(__dirname, '../../dist');
const ICON_PATH = path.resolve(__dirname, 'icon.png');
const SMOKE_TEST = process.argv.includes('--smoke-test');
const SMOKE_LAUNCHER = process.argv.includes('--smoke-launcher');
// Playwright supplies a separate profile so restart tests can reopen their projects.
const OFFSCREEN = process.argv.includes('--kuro-headless');
const HIDDEN = OFFSCREEN || SMOKE_TEST || SMOKE_LAUNCHER;

if (SMOKE_TEST || SMOKE_LAUNCHER || (OFFSCREEN && !app.commandLine.getSwitchValue('user-data-dir'))) {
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

function parseLaunchTarget(argv) {
  let projectDir = '';
  let assetId = '';
  const list = Array.isArray(argv) ? argv.slice(1) : [];
  for (const raw of list) {
    const arg = String(raw || '').trim();
    if (!arg) continue;
    if (arg.startsWith('--project=')) {
      projectDir = arg.slice('--project='.length).replace(/^"+|"+$/g, '').trim();
    } else if (arg.startsWith('--asset=')) {
      assetId = arg.slice('--asset='.length).replace(/^"+|"+$/g, '').trim();
    } else if (!arg.startsWith('-') && !projectDir) {
      const cleaned = arg.replace(/^"+|"+$/g, '').trim();
      try {
        if (cleaned && fs.existsSync(cleaned)) {
          const st = fs.statSync(cleaned);
          const dir = st.isDirectory() ? cleaned : path.dirname(cleaned);
          if (fs.existsSync(path.join(dir, 'project.kuro'))) {
            projectDir = dir;
          }
        }
      } catch {}
    }
  }
  if (projectDir) {
    try {
      const resolved = path.resolve(projectDir);
      if (fs.existsSync(path.join(resolved, 'project.kuro'))) {
        return { projectDir: resolved, assetId };
      }
    } catch {}
  }
  return null;
}

let pendingLaunchTarget = (SMOKE_TEST || SMOKE_LAUNCHER) ? null : parseLaunchTarget(process.argv);
let activeLaunchTarget = pendingLaunchTarget;

ipcMain.handle('kuro:launch-target:take', (event) => {
  const contents = mainWindow?.webContents;
  if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame || !contents.getURL().startsWith(APP_ORIGIN + '/')) return null;
  const target = pendingLaunchTarget;
  pendingLaunchTarget = null;
  return target;
});

ipcMain.handle('kuro:bank', async (event, runtime) => {
  const contents = mainWindow?.webContents;
  if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame || !contents.getURL().startsWith(APP_ORIGIN + '/')) throw Error('无效的工作区。');
  const {canceled,filePaths} = await dialog.showOpenDialog(mainWindow, {
    title:'更新 Bank · 选择同一来源的 motion_bank/bank.json',properties:['openFile'],filters:[{name:'bank.json',extensions:['json']}]
  });
  if(canceled||!filePaths[0])return null;
  const {writeMotionBank}=await import('./folder-bank.mjs');
  return writeMotionBank(filePaths[0],runtime);
});

// Only the native chooser grants access. A renderer may refer to the last
// preview by its token but cannot nominate an arbitrary destination.
let bankPreview;
ipcMain.handle('kuro:bank-maintenance', async (event, mode, token) => {
  const contents = mainWindow?.webContents;
  if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame || !contents.getURL().startsWith(APP_ORIGIN + '/')) throw Error('无效的工作区。');
  const {previewBank, archiveBank, restoreBank} = await import('./folder-bank.mjs');
  if (mode === 'archive') {
    const preview = bankPreview;
    if (!preview || preview.token !== token) throw Error('请重新选择 Bank 预览。');
    const answer = await dialog.showMessageBox(mainWindow, {
      type:'question', title:'整理 Bank', message:`将 ${preview.count} 个未引用对象移入恢复目录？`,
      detail:preview.path + '\n可通过「恢复 Bank 对象」选择批次内的 archive.json 复制回原目录。',
      buttons:['取消','移入恢复目录'], defaultId:0, cancelId:0
    });
    if (answer.response !== 1) return null;
    bankPreview = null;
    return archiveBank(preview.path, preview.digest);
  }
  if (mode !== 'preview' && mode !== 'restore') throw Error('不支持的 Bank 操作。');
  const restore = mode === 'restore';
  const {canceled,filePaths} = await dialog.showOpenDialog(mainWindow,{
    title:restore?'恢复 Bank 对象 · 选择 .kuro-bank-recovery 批次中的 archive.json':'预览 Bank 对象 · 选择 bank.json',
    properties:['openFile'], filters:[{name:'JSON',extensions:['json']}]
  });
  if (canceled || !filePaths[0]) return null;
  const file = filePaths[0];
  if (restore) {
    const batch = path.dirname(file), root = path.dirname(batch);
    if (path.basename(file) !== 'archive.json' || path.basename(root) !== '.kuro-bank-recovery') throw Error('请选择有效的恢复批次。');
    return restoreBank(path.join(path.dirname(root),'bank.json'),path.basename(batch));
  }
  const report = await previewBank(file);
  bankPreview = {token:randomUUID(),path:file,digest:report.digest,count:report.unusedCount};
  return {...report,token:bankPreview.token};
});

ipcMain.handle('kuro:export', async (event, filename, bytes) => {
  const contents = mainWindow?.webContents;
  if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame || !contents.getURL().startsWith(APP_ORIGIN + '/')) throw Error('无效的工作区。');
  const ext = path.extname(filename).slice(1).toLowerCase();
  if (!['png','json','zip'].includes(ext) || path.basename(filename) !== filename || /[:\\/]/.test(filename) || !(bytes instanceof ArrayBuffer)) throw Error('导出格式无效。');
  const {canceled, filePath} = await dialog.showSaveDialog(mainWindow, {
    title:'导出文件', defaultPath:filename, filters:[{name:ext.toUpperCase(), extensions:[ext]}]
  });
  if (canceled || !filePath) return null;
  if (path.extname(filePath).toLowerCase() !== '.' + ext) throw Error('请使用 .' + ext + ' 扩展名。');
  const temp = path.join(path.dirname(filePath), '.kuro-export-' + randomUUID());
  try {
    await fsp.writeFile(temp, new Uint8Array(bytes), {flag:'wx', flush:true});
    await fsp.rename(temp, filePath);
  } catch (error) {
    await fsp.unlink(temp).catch(()=>{});
    throw error;
  }
  return filePath;
});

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
    title: `KuroNeko Motion · 黑猫动画编辑器 · ${app.getVersion()}`,
    backgroundColor: '#1c1c1f',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    autoHideMenuBar: true,
    show: !HIDDEN,
    skipTaskbar: HIDDEN,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: SMOKE_TEST ? ['--atelier-smoke-test'] : [],
      offscreen: OFFSCREEN,
      backgroundThrottling: !HIDDEN,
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
        const script = `
          (async () => {
            const deadline = Date.now() + 15000;
            while (!document.getElementById('pmNewToggle') || document.getElementById('projectStartupScreen').hidden) {
              if (Date.now() > deadline) throw new Error('Timed out waiting for startup project manager');
              await new Promise(r => setTimeout(r, 60));
            }
            const appHiddenOnLaunch = document.getElementById('app').hidden;
            const hasCloseOnLaunch = !!document.querySelector('#projectStartupScreen #pmClose, #projectStartupScreen .modal-close');
            const initialProjects = document.querySelectorAll('#projectStartupScreen .pm-row').length;
            const version = document.getElementById('pmHistory').firstChild.textContent;
            const title = document.title;
            if (${SMOKE_LAUNCHER}) document.getElementById('pmNewToggle').click();
            else {
              document.getElementById('pmExamples').click();
              document.getElementById('pmOpenDemo').click();
            }
            document.getElementById('pmNewName').value = 'Desktop Test Project';
            if (!document.getElementById('pmCreateConfirm').disabled) throw Error('Missing path guard');
            document.getElementById('pmChooseParent').click();
            while (document.getElementById('pmCreateConfirm').disabled) {
              if (Date.now() > deadline) throw Error('Timed out choosing project path');
              await new Promise(r => setTimeout(r, 50));
            }
            const destination = document.getElementById('pmDestination').value;
            document.getElementById('pmCreateConfirm').click();
            while (!document.querySelector('#canvasWrap.is-ready') || !document.getElementById('projectStartupScreen').hidden) {
              if (Date.now() > deadline) throw new Error('Timed out entering editor after creating project');
              await new Promise(r => setTimeout(r, 80));
            }
            await new Promise(r => setTimeout(r, 300));
            const notice = document.getElementById('persistenceNotice');
            const saveState = document.getElementById('saveState');
            return {
              mode: ${SMOKE_LAUNCHER} ? 'launcher' : 'demo-save',
              title, version, destination, origin: location.origin,
              isSecureContext: window.isSecureContext, hasLocks: Boolean(navigator.locks), hasIndexedDB: Boolean(window.indexedDB),
              host: {platform:window.atelierHost?.platform, os:window.atelierHost?.os, smokeTest:window.atelierHost?.smokeTest},
              accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
              saveText: saveState?.textContent.trim(),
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
        `;
        const result = await win.webContents.executeJavaScript(script);
        result.layout = await win.webContents.executeJavaScript(`
          Object.fromEntries(['canvasWrap', 'treeList', 'rightContent', 'projectPanel', 'timelineTracks'].map(id => {
            const { width, height } = document.getElementById(id).getBoundingClientRect();
            return [id, { width, height }];
          }))
        `);
        const reportArg = process.argv.find((arg) => arg.startsWith('--smoke-report='));
        const expected = path.join(app.getPath('userData'), 'Desktop Test Project');
        const ok = errors.length === 0 && result.persistenceNoticeHidden === true && result.saveStatus === 'ok' &&
          result.title.endsWith(' · ' + app.getVersion()) && result.version === app.getVersion() && result.destination === expected &&
          fs.existsSync(path.join(expected,'project.kuro')) && result.treeRows > 0 &&
          Object.values(result.layout).every(({ width, height }) => width > 0 && height > 0) &&
          result.appHiddenOnLaunch && !result.hasCloseOnLaunch && result.appVisibleAfterCreate && result.startupHiddenAfterCreate;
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

app.on('second-instance', (_event, commandLine) => {
  if (!mainWindow || HIDDEN) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
  const next = parseLaunchTarget(commandLine);
  if (next) {
    pendingLaunchTarget = next;
    activeLaunchTarget = next;
    mainWindow.webContents.send('kuro:launch-target', next);
  }
});

app.whenReady().then(async () => {
  const {registerFolderHost} = await import('./folder-host.mjs');
  const picker = SMOKE_TEST || SMOKE_LAUNCHER ? {showOpenDialog:async()=>({canceled:false,filePaths:[app.getPath('userData')]})} : dialog;
  registerFolderHost({app, dialog:picker, ipcMain, shell, getLaunchDir: () => activeLaunchTarget?.projectDir || ''}, () => mainWindow);
  registerMotionHost({ app, ipcMain }, () => mainWindow);
  const aiStore = registerAISettingsHost({ app, ipcMain, safeStorage }, () => mainWindow);
  registerCelHost({ app, ipcMain, safeStorage, dialog, shell, aiStore }, () => mainWindow);
  registerAppProtocol();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

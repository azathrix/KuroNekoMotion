'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const folders = Object.fromEntries(['list','forget','open','create','save','hydrate','close','path','reveal','revealRecent','chooseParent'].map(name =>
  [name, async (...args) => {
    const result = await ipcRenderer.invoke('kuro:folder:' + name, ...args);
    if (result.error) throw Error(result.error);
    return result.value;
  }]));

contextBridge.exposeInMainWorld('atelierHost', Object.freeze({
  platform: 'electron',
  saveOutput: (name,bytes) => ipcRenderer.invoke('kuro:export',name,bytes),
  maintainBank: (mode,token) => ipcRenderer.invoke('kuro:bank-maintenance',mode,token),
  updateBank: runtime => ipcRenderer.invoke('kuro:bank',runtime),
  folders: Object.freeze(folders),
  cel: Object.freeze(Object.fromEntries(['status','save','clear','plan','cancel','probe','submit','poll','list','frame','reveal','workflows','refreshWorkflows','probeWorkflow','submitWorkflow','setCandidateState','planCleanup','confirmCleanup'].map(name =>
    [name,async (...args) => {
      const result = await ipcRenderer.invoke('kuro:cel:'+name,...args);
      if (result.error) throw Error(result.error);
      return result.value;
    }]))),
  ai: Object.freeze(Object.fromEntries(['get','save','clearSecret','scanModels','scanClis','probeComfyui'].map(name =>
    [name,async (...args) => {
      const result = await ipcRenderer.invoke('kuro:ai:'+name,...args);
      if (result.error) throw Error(result.error);
      return result.value;
    }]))),
  os: process.platform,
  smokeTest: process.argv.includes('--atelier-smoke-test'),
  launchTarget: Object.freeze({
    take: () => ipcRenderer.invoke('kuro:launch-target:take'),
    onRequest: callback => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, payload) => { void callback(payload); };
      ipcRenderer.on('kuro:launch-target', listener);
      return () => ipcRenderer.removeListener('kuro:launch-target', listener);
    }
  })
}));

let handleMotion;
ipcRenderer.on('kuro:motion:request', async (_event, request) => {
  const { id } = request;
  try {
    if (!handleMotion) throw Error('动画编辑器尚未就绪。');
    const result = await handleMotion(request);
    ipcRenderer.send('kuro:motion:response', { id, result });
  } catch (error) {
    ipcRenderer.send('kuro:motion:response', { id, error: error?.message || '动画操作失败。' });
  }
});

contextBridge.exposeInMainWorld('kuroMotion', Object.freeze({
  setEnabled: enabled => ipcRenderer.invoke('kuro:motion:enable', enabled),
  onRequest: callback => {
    if (typeof callback !== 'function') throw TypeError('需要动画操作处理函数。');
    handleMotion = callback;
    return () => { if (handleMotion === callback) handleMotion = undefined; };
  }
}));

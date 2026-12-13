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
  folders: Object.freeze(folders),
  os: process.platform,
  smokeTest: process.argv.includes('--atelier-smoke-test')
}));

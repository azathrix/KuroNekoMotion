'use strict';

const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('atelierHost', Object.freeze({
  platform: 'electron',
  os: process.platform,
  smokeTest: process.argv.includes('--atelier-smoke-test')
}));

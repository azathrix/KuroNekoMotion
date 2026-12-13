import test from 'node:test';
import assert from 'node:assert/strict';
import {validateHistory,beforePack,afterAllArtifactBuild} from '../scripts/version.mjs';
import {currentRelease} from '../dist/releases.js';
import {readFileSync} from 'node:fs';

test('levels must match the version increment and include release notes',()=>{
  const older={...currentRelease,version:'1.3.5'};
  for(const [version,level] of [['2.0.0','大版本'],['1.4.0','中版本'],['1.3.6','小版本']]){
    const next={...currentRelease,version,level};
    validateHistory([next,older]);
    assert.throws(()=>validateHistory([{...next,changes:[]},older]));
    assert.throws(()=>validateHistory([{...next,version:'1.4.1'},older]));
  }
  assert.throws(()=>validateHistory([older,older]));
  assert.throws(()=>validateHistory([]));
});

test('desktop overrides cannot silently remove the version or mislabel the executable',()=>{
  const config=JSON.parse(readFileSync(new URL('../desktop/electron/electron-builder.json',import.meta.url)));
  const packager={config,appInfo:{version:'99.0.0'}};
  assert.throws(()=>beforePack({packager}),/应用版本号/);
  packager.appInfo.version=currentRelease.version;
  config.portable.artifactName='custom.exe';
  assert.throws(()=>beforePack({packager}),/portable/);
  assert.throws(()=>afterAllArtifactBuild({artifactPaths:['custom.exe']}),/便携版文件名/);
});

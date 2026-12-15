import test from 'node:test';
import assert from 'node:assert/strict';
import {validateHistory,beforePack,afterAllArtifactBuild} from '../scripts/version.mjs';
import {currentRelease,releaseHistoryHTML,releases,versionLabel} from '../dist/releases.js';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('fixes, features and official releases advance only the intended version component',()=>{
  const older={...currentRelease,version:'0.27.5'};
  for(const [version,kind] of [['1.0.0','release'],['0.28.0','feature'],['0.27.6','fix']]){
    const next={...currentRelease,version,kind};
    validateHistory([next,older]);
    assert.throws(()=>validateHistory([{...next,changes:[]},older]));
    assert.throws(()=>validateHistory([{...next,version:'0.28.1'},older]));
    assert.throws(()=>validateHistory([{...next,version:version+'-beta'},older]));
    assert.throws(()=>validateHistory([{...next,kind:kind==='fix'?'feature':'fix'},older]));
  }
  assert.throws(()=>validateHistory([{...older,kind:undefined}]));
  assert.throws(()=>validateHistory([{...older,compatibility:''}]));
  assert.throws(()=>validateHistory([older,older]));
  assert.throws(()=>validateHistory([]));
});

test('the editor, history and changelog use plain numeric versions',()=>{
  assert.equal(versionLabel,currentRelease.version);
  const history=releaseHistoryHTML(String);
  const changelog=readFileSync(new URL('../CHANGELOG.md',import.meta.url),'utf8');
  for(const {version,title} of releases){
    assert(history.includes(`<strong>${version}</strong>`));
    assert(changelog.includes(`## ${version} · ${title}\n`));
  }
  assert.match(changelog,/## 0\.25\.1 [^\n]+\n\n\*\*更新类型\*\*\s+问题修复/);
  assert.match(changelog,/## 0\.30\.0 [^\n]+\n\n\*\*更新类型\*\*\s+功能更新/);
  assert.doesNotMatch(history,/Preview|预览版|[大中小]版本/);
});

test('the portable build writes notes beside the executable using the same version',t=>{
  const directory=mkdtempSync(join(tmpdir(),'kuro-version-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const base=join(directory,'KuroNekoMotion-'+currentRelease.version);
  afterAllArtifactBuild({artifactPaths:[base+'-Portable.exe']});
  const notes=readFileSync(base+'-Changes.md','utf8');
  assert(notes.includes(`## ${currentRelease.version} · ${currentRelease.title}\n`));
  assert(notes.includes(currentRelease.compatibility));
  const cli=readFileSync(join(directory,'kuro-mcp.cjs'),'utf8');
  assert(cli.includes("version: '"+currentRelease.version+"'"));
  for(const guide of ['MCP_TOOLS.md','IMAGE_KEYS.md','TIMING.md'])assert(readFileSync(join(directory,guide),'utf8').trim());
  assert.doesNotMatch(notes,/Preview|预览版|[大中小]版本/);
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

test('explicit milestones separate stage changes from ordinary features and fixes',()=>{
  const record=(version,kind='feature',stageStart=false)=>({title:'test',changes:['change'],compatibility:'v2',version,kind,stageStart});
  const start=record('0.80.0','feature',true),feature=record('0.80.1'),fix=record('0.80.2','fix');
  validateHistory([record('0.81.0','feature',true),fix,feature,start,record('0.79.0')]);
  for(const invalid of [record('0.81.0'),record('0.80.1','feature',true),record('0.80.2'),record('0.80.0'),record('0.81.0','fix',true)])
    assert.throws(()=>validateHistory([invalid,start]));
  validateHistory([record('0.100.0','feature',true),record('0.99.35')]);
  validateHistory([record('1.0.0','release'),fix]);
});

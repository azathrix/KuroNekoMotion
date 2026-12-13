import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {releases,currentRelease} from '../dist/releases.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=file=>fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r\n','\n');
const {version,level}=currentRelease;
const template='KuroNekoMotion-${version}-Preview-Portable.exe';
const portable=template.replace('${version}',version);
const builder='desktop/electron/electron-builder.json';

export function validateHistory(entries){
  assert(entries.length,'缺少版本记录');
  const levels=['大版本','中版本','小版本'];
  for(const [i,item] of entries.entries()){
    assert.match(item.version,/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    assert(levels.includes(item.level)&&item.title?.trim(),`${item.version} 缺少更新级别或标题`);
    assert(Array.isArray(item.changes)&&item.changes.length&&item.changes.every(s=>s.trim()),`${item.version} 缺少改动说明`);
    if(!i)assert(item.compatibility?.trim(),'请写明本版的工程兼容性');
    if(!entries[i+1])continue;
    const previous=entries[i+1].version.split('.').map(Number),part=levels.indexOf(item.level);
    const expected=previous.map((n,j)=>j<part?n:j===part?n+1:0).join('.');
    assert.equal(item.version,expected,`${entries[i+1].version} 之后的${item.level}应为 ${expected}`);
  }
}

function notes({version,level,title,changes,compatibility}){
  return `## ${version} Preview · ${level} · ${title}\n\n${changes.map(text=>'- '+text).join('\n')}\n`+
    (compatibility?`\n**工程兼容性**　${compatibility}\n`:'');
}
function checkNames(config){
  for(const key of ['win','portable'])assert.equal(config[key].artifactName,template,`请保留 ${key} 构建的版本号与预览标识`);
  for(const key of ['beforePack','afterAllArtifactBuild'])assert.equal(config[key],'./scripts/version.mjs',`缺少 ${key} 版本检查`);
}

function verify(sync=false){
  validateHistory(releases);
  checkNames(JSON.parse(read(builder)));
  const manifest=JSON.parse(read('package.json')),lock=JSON.parse(read('package-lock.json'));
  manifest.version=lock.version=lock.packages[''].version=version;
  function expected(file,body){
    const target=path.join(root,file);
    if(fs.existsSync(target)&&read(file)===body)return;
    if(!sync)throw Error(`${file} 与 ${version} 不一致，请检查 dist/releases.js 并运行 npm run version:sync`);
    fs.writeFileSync(target,body);
  }
  expected('package.json',JSON.stringify(manifest,null,2)+'\n');
  expected('package-lock.json',JSON.stringify(lock,null,2)+'\n');
  expected('CHANGELOG.md',`# KuroNeko Motion 更新记录\n\n版本号按「大版本.中版本.小版本」递增。详见[版本规则与后续计划](docs/VERSIONING.md)。\n\n${releases.map(notes).join('\n')}`);
  function stamp(file,pattern,value){
    const text=read(file);
    assert.match(text,pattern,`${file} 缺少版本标记`);
    expected(file,text.replace(pattern,value));
  }
  stamp('dist/index.html',/(KuroNeko Motion · (?:黑猫动画编辑器|くろねこモーション) · )(?:[\d.]+ )?预览版(?: · [大中小]版本)?/g,`$1${version} 预览版 · ${level}`);
  stamp('dist/sw.js',/^const CACHE='atelier-motion-[^']+';/,`const CACHE='atelier-motion-v${version}';`);
  assert(read('dist/sw.js').includes("'./releases.js'"),'离线缓存缺少更新记录');
  stamp('SOURCE_PACKAGE.txt',/^KuroNeko Motion [\d.]+ preview source/,`KuroNeko Motion ${version} preview source`);
  stamp('README.md',/\*\*[\d.]+ 预览版(?: · [大中小]版本)?\*\*/,`**${version} 预览版 · ${level}**`);
  stamp('docs/PREVIEW.md',/^# KuroNeko Motion [\d.]+ 预览版验收/,`# KuroNeko Motion ${version} 预览版验收`);
  stamp('.github/ISSUE_TEMPLATE/bug.yml',/placeholder: [\d.]+ Preview/,`placeholder: ${version} Preview`);
  console.log(`KuroNeko Motion ${version} Preview · ${level} · ${currentRelease.title}`);
}

// Electron Builder passes the effective configuration, including CLI overrides.
export function beforePack({packager}){
  verify();
  checkNames(packager.config);
  assert.equal(packager.appInfo.version,version,'应用版本号与更新记录不一致');
}
export function afterAllArtifactBuild({artifactPaths}){
  for(const exe of artifactPaths.filter(file=>file.endsWith('.exe'))){
    assert.equal(path.basename(exe),portable,'便携版文件名与应用版本不一致');
    fs.writeFileSync(exe.replace(/-Portable\.exe$/,'-Changes.md'),'# KuroNeko Motion\n\n'+notes(currentRelease));
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))verify(process.argv.includes('--sync'));

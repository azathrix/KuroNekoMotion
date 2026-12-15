import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {releases,currentRelease} from '../dist/releases.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=file=>fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r\n','\n');
const {version}=currentRelease;
const template='KuroNekoMotion-${version}-Portable.exe';
const portable=template.replace('${version}',version);
const builder='desktop/electron/electron-builder.json';

export function validateHistory(entries){
  assert(entries.length,'缺少版本记录');
  const kinds=['release','feature','fix'];
  for(const [i,item] of entries.entries()){
    assert.match(item.version,/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    const part=kinds.indexOf(item.kind);
    assert(part!==-1&&item.title?.trim(),`${item.version} 缺少有效的改动类型或标题`);
    assert(Array.isArray(item.changes)&&item.changes.length&&item.changes.every(s=>s.trim()),`${item.version} 缺少改动说明`);
    if(!i)assert(item.compatibility?.trim(),'请写明本版的工程兼容性');
    if(!entries[i+1])continue;
    const previous=entries[i+1].version.split('.').map(Number);
    // Preserve historical feature numbering through 0.79.0. New stages
    // must be explicit, so a feature cannot silently advance the milestone.
    const staged=previous[0]>0||previous[1]>=79;
    if(staged&&item.stageStart)assert.equal(item.kind,'feature','阶段起点需要功能说明');
    const increment=staged&&item.kind==='feature'&&!item.stageStart?2:part;
    const expected=previous.map((n,j)=>j<increment?n:j===increment?n+1:0).join('.');
    assert.equal(item.version,expected,`${entries[i+1].version} 之后的 ${item.kind} 版本应为 ${expected}`);
  }
}

function notes({version,kind,title,changes,compatibility}){
  const type={fix:'问题修复',feature:'功能更新',release:'正式发布'}[kind];
  return `## ${version} · ${title}\n\n**更新类型**　${type}\n\n${changes.map(text=>'- '+text).join('\n')}\n`+
    (compatibility?`\n**工程兼容性**　${compatibility}\n`:'');
}
function checkNames(config){
  for(const key of ['win','portable'])assert.equal(config[key].artifactName,template,`${key} 构建文件名应为 ${template}`);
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
  expected('CHANGELOG.md',`# KuroNeko Motion 更新记录\n\n[版本规则与后续计划](docs/VERSIONING.md)\n\n${releases.map(notes).join('\n')}`);
  function stamp(file,pattern,value,count=1){
    const text=read(file);
    assert.equal(text.match(pattern)?.length,count,`${file} 应包含 ${count} 处版本标记`);
    expected(file,text.replace(pattern,value));
  }
  stamp('dist/index.html',/(KuroNeko Motion · (?:黑猫动画编辑器|くろねこモーション) · )[\d.]+[^"<\n]*/g,`$1${version}`,2);
  stamp('dist/sw.js',/^const CACHE='atelier-motion-[^']+';/,`const CACHE='atelier-motion-v${version}';`);
  stamp('scripts/kuro-mcp.cjs',/(const serverInfo = \{ name: 'kuroneko-motion', version: ')[\d.]+/g,`$1${version}`);
  assert(read('dist/sw.js').includes("'./releases.js'"),'离线缓存缺少更新记录');
  stamp('SOURCE_PACKAGE.txt',/^KuroNeko Motion [\d.]+ .*source/,`KuroNeko Motion ${version} source`);
  stamp('README.md',/^\*\*[\d.]+[^*\n]*\*\*/m,`**${version}**`);
  stamp('docs/PREVIEW.md',/^# KuroNeko Motion [\d.]+ .+/,`# KuroNeko Motion ${version} 验收范围`);
  for(const name of ['runtime/godot/bank/plugin.cfg','dist/runtime/godot/bank/plugin.cfg'])stamp(name,/^version="[\d.]+"/m,`version="${version}"`);
  for(const file of ['motion_player.gd','fx_stage.gd','README.md','GODOT_RUNTIME.md','bank/plugin.gd','bank/bank_player.gd','bank/README.md']){
    assert.equal(read('runtime/godot/'+file),read('dist/runtime/godot/'+file),'Godot 分发副本需要同步 · '+file);
  }
  const player=read('runtime/godot/motion_player.gd');
  for(const example of ['moonbell','windbell'])expected(`examples/${example}/motion_player.gd`,player);
  stamp('.github/ISSUE_TEMPLATE/bug.yml',/placeholder: [\d.]+[^，\n]*/,`placeholder: ${version}`);
  console.log(`KuroNeko Motion ${version} · ${currentRelease.title}`);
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
    for(const source of ['scripts/kuro-mcp.cjs','docs/PRODUCTION.md','docs/MCP_TOOLS.md','docs/USER_GUIDE.md','docs/IMAGE_KEYS.md','docs/PARTICLES.md','docs/CEL_WORKSHOP.md','docs/TIMING.md','docs/ROADMAP.md','docs/EDITOR_031_038.md','docs/GODOT_BANK.md','docs/GODOT_RUNTIME.md']){
      fs.copyFileSync(path.join(root,source),path.join(path.dirname(exe),path.basename(source)));
    }
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))verify(process.argv.includes('--sync'));

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';

export async function nativeCheck(t,files,script,verify){
  const dir=await mkdtemp(join(tmpdir(),'kuro-native-'));
  try{
    for(const name of ['motion_player.gd','project.godot'])files[name]??=await readFile(new URL('../../dist/runtime/godot/'+name,import.meta.url));
    files['probe.gd']='extends SceneTree\nconst Player = preload("res://motion_player.gd")\n'+script;
    for(const [name,data] of Object.entries(files)){
      const path=join(dir,name);await mkdir(dirname(path),{recursive:true});
      await writeFile(path,typeof data==='string'||data instanceof Uint8Array?data:JSON.stringify(data));
    }
    const run=spawnSync(process.env.GODOT_BIN||'godot',['--headless','--path',dir,'--script','res://probe.gd','--quit-after','200'],{windowsHide:true,timeout:20000,encoding:'utf8'});
    if(run.error?.code==='ENOENT'&&!process.env.GODOT_BIN){t.skip('Godot unavailable');return;}
    const log=run.stdout+'\n'+run.stderr;
    assert.equal(run.status,0,run.error?.message||log);assert.doesNotMatch(log,/SCRIPT ERROR|Parse Error/);
    const report=run.stdout.split(/\r?\n/).find(line=>line.startsWith('RESULT '));assert.ok(report,log);
    verify(JSON.parse(report.slice(7)));
  }finally{await rm(dir,{recursive:true,force:true});}
}

export function compare(actual,expected,path='',epsilon=.0002){
  if(typeof expected==='number')assert.ok(Math.abs(actual-expected)<epsilon,`${path} ${actual} ≠ ${expected}`);
  else if(expected&&typeof expected==='object'){
    if(Array.isArray(expected))assert.equal(actual?.length,expected.length,path);
    for(const [k,v] of Object.entries(expected))compare(actual?.[k],v,path+'.'+k,epsilon);
  }else assert.equal(actual,expected,path);
}

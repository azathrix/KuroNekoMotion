// Aggregate matched runs. Keep per-gesture frame gaps separate from wall time.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

function summarize(rows){
  const median=values=>{
    const sorted=values.toSorted((a,b)=>a-b),mid=Math.floor(values.length/2);
    return (sorted[mid]+sorted[Math.floor((values.length-1)/2)])/2;
  };
  assert(rows.length&&rows.every(r=>[r.ms,r.gap].every(v=>Number.isFinite(v)&&v>=0)),'缺少操作或帧间隔数据');
  return {runs:rows.length,ms:median(rows.map(r=>r.ms)),gap:Math.max(...rows.map(r=>r.gap))};
}

export function compareTimeline(before,after){
  assert(before.length&&after.length,'需要两组测量');
  const first=before[0],result={width:first.width,height:first.height,operations:{}};
  for(const run of [...before,...after]){
    assert.deepEqual([run.width,run.height,run.environment],[first.width,first.height,first.environment],'窗口或测量环境不同');
    assert(run.environment?.electron&&run.environment.offscreen,'需要离屏桌面环境记录');
  }
  for(const op of ['import','importSelect','importEdit','importUndo','save','back','restore','restoreSelect','restoreEdit','restoreUndo']){
    const group=runs=>summarize(runs.flatMap(r=>{assert(Array.isArray(r[op])&&r[op].length,op);return r[op];}));
    const a=group(before),b=group(after);
    assert.equal(a.runs,b.runs,'两组轮数不同');
    result.operations[op]={before:a,after:b,deltaMS:b.ms-a.ms};
  }
  return result;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [a,b]=process.argv.slice(2);
  const load=(root,width)=>fs.readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory()&&d.name.startsWith('kuro-timeline-'))
    .map(d=>JSON.parse(fs.readFileSync(path.join(root,d.name,width+'.json'),'utf8')));
  console.log(JSON.stringify([1024,1440].map(w=>compareTimeline(load(a,w),load(b,w))),null,2));
}

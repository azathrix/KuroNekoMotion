import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

// experiment.json identifies the three runs independently, for example
// {"files":{"timeline":{"baseline":["a/1024.json"],"control":["b/1024.json"],
// "candidate":["c/1024.json"]}},"required":{"timeline":["import","back","restore"]}}.
// Wardrobe takes the individual metrics.json files for both window sizes.
// Effects accepts the same per-window shape as timeline. Paths are relative
// to the experiment manifest and are not included in the report.
const phases=['baseline','control','candidate'];
const fields=['ms','gap','peakHeap','processKB'];
const environmentKeys=['platform','release','arch','cpu','cores','memBytes','electron','chrome','offscreen'];
const datasets=['timeline','wardrobe','effects'];
const finite=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const array=value=>Array.isArray(value)?value:[];
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const median=values=>{
  const sorted=values.toSorted((a,b)=>a-b),center=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[center]:(sorted[center-1]+sorted[center])/2;
};

function sampleMetrics(sample){
  const row={};
  for(const key of ['ms','gap','peakHeap','heap']){
    if(finite(sample[key])&&(!['peakHeap','heap'].includes(key)||sample[key]>0))row[key]=sample[key];
  }
  const process=array(sample.processKB);
  if(process.length&&process.every(finite))row.processKB=process.reduce((sum,n)=>sum+n,0);
  for(const entry of array(sample.stages)){
    if(!Array.isArray(entry)||entry.length!==2)continue;
    const [name,ms]=entry;
    if(typeof name!=='string'||!/^kuro\.[a-z0-9._-]+$/i.test(name)||!finite(ms))continue;
    const key=name==='kuro.imageDecode'?'decodedImages':name;
    row[key]=(row[key]??0)+(name==='kuro.imageDecode'?1:ms);
  }
  return row;
}

function groups(reports){
  const windows=new Map();
  for(const report of reports){
    assert(Number.isInteger(report.width)&&report.width>0&&Number.isInteger(report.height)&&report.height>0,
      'A benchmark report must identify a positive window size');
    const key=report.width+'x'+report.height;
    if(!windows.has(key))windows.set(key,{environment:[],operations:new Map()});
    const group=windows.get(key);
    group.environment.push(Object.fromEntries(environmentKeys.map(k=>[k,report.environment?.[k]??null])));
    for(const [operation,data] of Object.entries(report)){
      if(!/^[a-z][a-z0-9_-]*$/i.test(operation))continue;
      const candidates=Array.isArray(data)?data:[data];
      const samples=candidates.filter(value=>object(value)&&(finite(value.ms)||finite(value.gap)));
      if(!samples.length)continue;
      if(!group.operations.has(operation))group.operations.set(operation,[]);
      group.operations.get(operation).push(...samples.map(sampleMetrics));
    }
  }
  return windows;
}

function environmentDifference(groups){
  const environments=groups.flatMap(group=>group?.environment??[]);
  if(!environments.length)return [];
  return environmentKeys.flatMap(key=>{
    const options=[...new Set(environments.map(e=>e[key]))];
    return options.length>1||options[0]===null?[{field:key,values:options}]:[];
  });
}

function summarize(values,metric){
  if(!values.length)return null;
  const mid=median(values),max=Math.max(...values);
  return {n:values.length,median:mid,max,value:metric==='gap'?max:mid};
}

function compare(samples,metric,minRuns,differences){
  const metrics=samples.map(input=>input.map(row=>row[metric]??null));
  const numeric=metrics.map(input=>input.filter(n=>n!==null));
  const details=Object.fromEntries(phases.map((phase,i)=>[phase,{...summarize(numeric[i],metric),samples:metrics[i]}]));
  const summaries=numeric.map(values=>summarize(values,metric));
  if(summaries.some(v=>!v||v.n<minRuns))return {...details,status:'unmeasured'};
  if(differences.length)return {...details,status:'environment-differs'};
  const [baseline,control,candidate]=summaries;
  const delta=candidate.value-baseline.value;
  // Same-version repetitions set the scale. Keep the timing threshold above
  // the effective precision of the source clock, even for identical controls.
  const deviation=metric==='gap'?0:Math.max(...numeric.slice(0,2).map(values=>{
    const mid=median(values);
    return median(values.map(n=>Math.abs(n-mid)));
  }));
  const tolerance=Math.max(deviation,Math.abs(control.value-baseline.value),1);
  const status=delta>tolerance?'regressed':delta < -tolerance?'improved':'within-variation';
  return {...details,delta,tolerance,status};
}

export function buildReport({sources={},required={},minRuns=10,sizes=['1024x680','1440x900']}={}){
  assert(Number.isInteger(minRuns)&&minRuns>0,'minRuns must be a positive integer');
  assert(Array.isArray(sizes)&&sizes.length&&sizes.every(v=>/^\d+x\d+$/.test(v)),'sizes must identify benchmark windows');
  const result={version:1,minRuns,regressions:0,examined:0,datasets:{}};
  for(const name of datasets){
    const sets=phases.map(phase=>groups(array(sources[name]?.[phase])));
    const expected=array(required[name]);
    const windows={};
    for(const size of new Set([...sizes,...sets.flatMap(set=>[...set.keys()])])){
      const sizeGroups=sets.map(set=>set.get(size));
      const differences=environmentDifference(sizeGroups);
      const operations={};
      const names=new Set([...expected,...sizeGroups.flatMap(group=>group?[...group.operations.keys()]:[])]);
      for(const operation of names){
        assert(typeof operation==='string'&&/^[a-z][a-z0-9_-]*$/i.test(operation),'Invalid operation name');
        const samples=sizeGroups.map(group=>group?.operations.get(operation)??[]);
        const metricNames=new Set([...fields,...samples.flat(1).flatMap(Object.keys)]);
        const metrics={};
        for(const metric of metricNames){
          const decision=compare(samples,metric,minRuns,differences);
          metrics[metric]=decision;
          if(decision.status==='regressed')result.regressions++;
          if(!['unmeasured','environment-differs'].includes(decision.status))result.examined++;
        }
        operations[operation]=metrics;
      }
      const hasSamples=sizeGroups.some(group=>group?.operations.size);
      windows[size]={environmentDifferences:differences,status:hasSamples?'reported':'unmeasured',operations};
    }
    result.datasets[name]=windows;
  }
  return result;
}

function readExperiment(file){
  const config=JSON.parse(fs.readFileSync(file,'utf8')),dir=path.dirname(path.resolve(file));
  const sources={};
  for(const [dataset,sets] of Object.entries(config.files??{})){
    assert(datasets.includes(dataset),'Unknown benchmark dataset');
    sources[dataset]={};
    for(const phase of phases){
      sources[dataset][phase]=array(sets[phase]).map(file=>JSON.parse(fs.readFileSync(path.resolve(dir,file),'utf8')));
    }
  }
  return {sources,required:config.required,minRuns:config.minRuns,sizes:config.sizes};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [file,output]=process.argv.slice(2);
  if(!file){
    console.error('Usage: node scripts/perf82-report.mjs experiment.json [report.json]');
    process.exitCode=1;
  }else {
    const report=buildReport(readExperiment(file));
    const json=JSON.stringify(report,null,2)+'\n';
    if(output)fs.writeFileSync(output,json,{flag:'wx'});else process.stdout.write(json);
    process.exitCode=report.regressions?2:report.examined?0:3;
  }
}

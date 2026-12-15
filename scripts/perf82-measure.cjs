const assert=require('node:assert/strict');
const os=require('node:os');

async function electronEnvironment(app){
  const {electron,chrome}=await app.evaluate(()=>process.versions);
  const cpus=os.cpus();
  return {platform:os.platform(),release:os.release(),arch:os.arch(),cpu:cpus[0]?.model,
    cores:cpus.length,memBytes:os.totalmem(),electron,chrome,offscreen:true};
}

function repetitions(){
  const count=Number(process.env.KURO_RUNS||10);
  assert(Number.isInteger(count)&&count>0,'KURO_RUNS must be a positive integer');
  return count;
}

// Keep browser timings and User Timing entries within the same gesture.
async function measure(page,work){
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(t=>{
    const m=window.measurement={start:performance.now(),prev:t,gap:0,peakHeap:0};
    requestAnimationFrame(function frame(now){
      if(window.measurement!==m)return;
      m.gap=Math.max(m.gap,now-m.prev);
      m.prev=now;
      m.peakHeap=Math.max(m.peakHeap,performance.memory?.usedJSHeapSize||0);
      requestAnimationFrame(frame);
    });
    resolve();
  })));
  try {
    await work();
    return await page.evaluate(async()=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const {start,gap,peakHeap}=window.measurement,end=performance.now();
      const stages=performance.getEntriesByType('measure')
        .filter(e=>e.name.startsWith('kuro.')&&e.startTime>=start&&e.startTime+e.duration<=end)
        .map(e=>[e.name,e.duration]);
      return {ms:Math.round(end-start),gap:Math.round(gap),peakHeap,stages};
    });
  } finally {
    await page.evaluate(()=>{window.measurement=null;}).catch(()=>{});
  }
}

async function workingSet(app){
  return app.evaluate(({app})=>app.getAppMetrics().map(m=>m.memory.workingSetSize));
}

module.exports={electronEnvironment,measure,repetitions,workingSet};

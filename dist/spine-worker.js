import {importSpineFiles} from './spine-files.js';

// A worker belongs to one import. Terminating it also cancels the current bake.
let resume;
self.onmessage=async({data})=>{
  if(resume){const answer=resume;resume=null;answer(data.index);return;}
  try{
    const scene=await importSpineFiles(data.entries,{
      choose:(label,items)=>new Promise(resolve=>{resume=resolve;self.postMessage({label,items});}),
      progress:(i,total,name)=>self.postMessage({i,total,name})
    });
    self.postMessage({scene});
  }catch(error){self.postMessage({error:error.message||String(error)});}
};

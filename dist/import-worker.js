self.onmessage=async({data:file})=>{
  try{
    const text=await file.text(),start=performance.now(),value=JSON.parse(text);
    self.postMessage({value,parseMs:performance.now()-start});
  }
  catch(error){self.postMessage({error:'无法读取 '+file.name+' · '+error.message});}
};

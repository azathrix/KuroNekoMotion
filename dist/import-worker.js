self.onmessage=async({data:file})=>{
  try{self.postMessage({value:JSON.parse(await file.text())});}
  catch(error){self.postMessage({error:'无法读取 '+file.name+' · '+error.message});}
};

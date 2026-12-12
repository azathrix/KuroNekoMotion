// Test data construction only. This is not an importer or a runtime migration.
// Preserve existing IDs, array order, authored tracks and skin weights. A bone
// root receives an identity group parent; a group root only gains its purpose.
export function presetFixture(project,type='generic'){
  const next=structuredClone(project);
  delete next.assetType;
  for(const node of next.bones||[])node.kind??='bone';
  const roots=(next.bones||[]).filter(node=>!node.parent);
  if(roots.length===1&&roots[0].kind==='group'){
    roots[0].preset={...(roots[0].preset||{}),type};
    return next;
  }
  if(!next.bones?.length)throw Error('Preset fixture needs authored nodes.');
  let id='preset_root';
  for(let n=2;next.bones.some(node=>node.id===id);n++)id='preset_root_'+n;
  for(const node of roots)node.parent=id;
  next.bones.push({id,name:'预设根',kind:'group',preset:{type},parent:null,x:0,y:0,tipX:0,tipY:1});
  return next;
}

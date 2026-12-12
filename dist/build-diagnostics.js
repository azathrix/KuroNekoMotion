// Target capability checks are separate from document validity. Authoring and
// native JSON backups support these tracks before the Godot adapter does.
export function godotExportDiagnostics(project){
  const diagnostics=[],seen=new Set();
  function visit(value,path){
    if(!value||seen.has(value))return;seen.add(value);
    for(const animation of value.animations||[])for(const [nodeId,properties] of Object.entries(animation.propertyTracks||{})){
      for(const [propertyId,keys] of Object.entries(properties||{}))if(Array.isArray(keys)&&keys.length){
        const node=value.bones?.find(item=>item.id===nodeId);
        diagnostics.push({code:'unsupported-property-animation',path,animationId:animation.id,nodeId,propertyId,message:`${path} / ${animation.name||animation.id} / ${node?.name||nodeId} / ${propertyId}`});
      }
    }
    for(const entry of Object.values(value.sceneLibrary||{}))visit(entry.scene,path+' / '+(entry.name||entry.scene?.name||'引用预设'));
  }
  visit(project,project?.name||'预设');return diagnostics;
}

export function assertGodotExportSupported(project){
  const diagnostics=godotExportDiagnostics(project);
  if(diagnostics.length)throw Error('当前 Godot 播放器尚未接入属性动画：'+diagnostics[0].message+'。请先保存工程，或使用图片 / 序列帧导出；属性轨道会完整保存在工程中。');
}

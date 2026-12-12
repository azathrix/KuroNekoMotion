import {validateProject} from './engine.js';

export const templateFiles=['project.godot','demo.tscn','demo.gd','mio.tscn','mio.gd','README.md'];

// Both players keep the scene root so its setup and animation are applied
// equally to the scenery and the character. Only Mio dispatches markers.
export function splitWindbell(runtime){
  const fail=reason=>{throw Error(`风铃交互示例${reason}。可用「Godot 运行包」导出整个场景。`);};
  const root=runtime.bones.find(b=>!b.parent);
  if(root?.id!=='windbell'||root.kind!=='group')fail('需要保留原始场景根');
  for(const id of ['terrace','mio']){
    if(!runtime.bones.some(b=>b.id===id&&b.parent===root.id&&b.kind==='group'))fail(`需要顶层分支 ${id}`);
  }
  for(const id of ['idle','showcase','summon','strike','leap']){
    if(!runtime.animations.some(a=>a.id===id))fail(`缺少动作 ${id}`);
  }
  const scenery=new Set(['terrace']);
  for(const id of scenery)for(const b of runtime.bones)if(b.parent===id)scenery.add(b.id);
  function part(background){
    const type=background?'scene':'character';
    const bones=runtime.bones.filter(b=>b===root||scenery.has(b.id)===background)
      .map(b=>b===root?{...b,preset:{...b.preset,type}}:b);
    const ids=new Set(bones.map(b=>b.id));
    if(!background){
      for(const socket of ['root','palm_l','palm_r','sole_l','sole_r'])if(!ids.has(socket))fail(`需要角色挂点 ${socket}`);
    }
    const retain=map=>Object.fromEntries(Object.entries(map||{}).filter(([id])=>ids.has(id)));
    const layers=runtime.layers.filter(l=>ids.has(l.bone)&&(!background||l.bone!==root.id));
    const used=new Set(layers.flatMap(l=>[l.texture,...Object.values(l.textureOverrides||{})]));
    for(const palette of [runtime.appearances,...bones.map(b=>b.preset?.appearances)]){
      for(const entry of Object.values(palette||{}))if(entry.texture)used.add(entry.texture);
    }
    const textures=Object.fromEntries(Object.entries(runtime.textures).filter(([id])=>used.has(id)));
    const animations=runtime.animations.map(source=>{
      const a={...source,tracks:retain(source.tracks),effects:retain(source.effects)};
      if(background){a.events=[];delete a.contactConstraints;delete a.contactBake;}
      return a;
    });
    const data={...runtime,bones,layers,textures,animations};
    if(background)delete data.rig;
    const issues=validateProject({...data,format:'atelier-motion'});
    if(issues.length)fail(`无法拆分${background?'云台':'角色'}，${issues[0]}`);
    return data;
  }
  return {mio:part(false),terrace:part(true)};
}

export async function windbellPackage(runtime){
  const split=splitWindbell(runtime);
  const [template,player]=await Promise.all([
    fetch(new URL('./assets/windbell/demo.json',import.meta.url)),
    fetch(new URL('./runtime/godot/motion_player.gd',import.meta.url))
  ]);
  if(!template.ok||!player.ok)throw Error('风铃 Godot 项目文件不可用，请重新载入。');
  const files=await template.json();
  return [
    {name:'motion_player.gd',data:await player.text()},
    ...templateFiles.map(name=>({name,data:files[name]})),
    ...Object.entries(split).map(([id,part])=>({name:id+'.motion.json',data:JSON.stringify(part)}))
  ];
}

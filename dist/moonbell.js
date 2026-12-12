import {validateProject} from './engine.js';

// The same animation IDs are used by duel.gd. Each player owns its own clock
// and atlas subset. Only the caster dispatches events to game code.
const attacks=['attack_01','attack_02','attack_03','combo'];
const damage=['hit_01','hit_02','hit_03'];
const parts={garden:['scene',['idle']],mio:['character',['idle',...attacks]],
  lantern:['character',['idle',...damage]],bloom:['effect',damage]};
export const templateFiles=['project.godot','duel.tscn','duel.gd','demo.tscn','demo.gd','sound.gd','README.md'];

export function splitMoonbell(runtime){
  const result={};
  const fail=reason=>{throw Error(`月铃交互示例${reason}。可用「Godot 运行包」导出整个场景。`);};
  const root=runtime.bones.find(b=>!b.parent);
  if(root?.id!=='moonbell'||root.kind!=='node')fail('需要保留原始场景根');
  if(!runtime.bones.some(b=>b.id==='target'&&b.kind==='anchor'))fail('缺少命中挂点 target');
  if(runtime.bones.some(b=>b.parent===root.id&&!Object.hasOwn(parts,b.id)))fail('仅导出四个指定分支，请将新增节点放到对应分支下');
  for(const [id,[type,actions]] of Object.entries(parts)){
    const group=runtime.bones.find(b=>b.id===id&&b.parent===root.id);
    if(group?.kind!=='group')fail(`缺少顶层节点 ${id}`);
    const include=new Set([id]);
    for(const parent of include)for(const bone of runtime.bones)if(bone.parent===parent)include.add(bone.id);
    if(id==='lantern'&&!include.has('target'))fail('需要在灯灵下保留命中点');
    const bones=runtime.bones.filter(b=>include.has(b.id)).map(b=>b.id===id?{...b,parent:null,preset:{type}}:b);
    const layers=runtime.layers.filter(l=>include.has(l.bone));
    const resources=new Set(layers.flatMap(l=>[l.texture,...Object.values(l.textureOverrides||{})]));
    const textures=Object.fromEntries(Object.entries(runtime.textures).filter(([key])=>resources.has(key)));
    const select=map=>Object.fromEntries(Object.entries(map??{}).filter(([key])=>include.has(key)));
    const animations=actions.map(action=>{
      const a=runtime.animations.find(item=>item.id===action);
      if(!a)fail(`缺少动作 ${action}`);
      if(a.loop!==(action==='idle'))fail(`需要${action==='idle'?'循环待机':'关闭 '+action+' 的循环'}`);
      return {...a,tracks:select(a.tracks),effects:select(a.effects),events:id==='mio'?a.events:[]};
    });
    const part={...runtime,id,name:group.name,bones,layers,textures,animations};
    const issues=validateProject({...part,format:'atelier-motion'});
    if(issues.length)fail(`无法拆分 ${group.name}，${issues[0]}`);
    result[id]=part;
  }
  return result;
}

export async function moonbellPackage(runtime){
  const split=splitMoonbell(runtime);
  const [template,player]=await Promise.all([
    fetch(new URL('./assets/moonbell/duel.json',import.meta.url)),
    fetch(new URL('./runtime/godot/motion_player.gd',import.meta.url))
  ]);
  if(!template.ok||!player.ok)throw Error('月铃 Godot 项目文件不可用，请重新载入。');
  const scripts=await template.json();
  return [
    {name:'motion_player.gd',data:await player.text()},
    ...templateFiles.map(name=>({name,data:scripts[name]})),
    ...Object.entries(split).map(([id,part])=>({name:id+'.motion.json',data:JSON.stringify(part)}))
  ];
}

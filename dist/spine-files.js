import {readSpineBinary} from './spine-binary.js';
import {readSpineJSON} from './spine-json.js';
import {parseAtlas} from './spine-atlas.js';
import {convertSpine} from './spine-sample.js';

const isAtlas=path=>/\.atlas(?:\.txt)?$/i.test(path);
const stem=path=>path.replace(/\.(?:atlas(?:\.txt)?|skel|json)$/i,'');
const directory=path=>path.slice(0,path.lastIndexOf('/')+1);
const normalize=s=>s.replaceAll('\\','/').replace(/^\.\//,'').toLowerCase();
const digest=async buffer=>globalThis.crypto?.subtle?
  [...new Uint8Array(await crypto.subtle.digest('SHA-256',buffer))].map(v=>v.toString(16).padStart(2,'0')).join(''):null;
async function uniqueSkeletons(candidates){
  // A number of download managers leave a second copy with a numbered suffix.
  // A matching filename alone isn't proof two authored skeletons are equal.
  const result=[];
  for(const item of candidates){
    const base=item.path.replace(/\s*\(\d+\)(?=\.(?:skel|json)$)/i,'');
    if(base!==item.path){
      const other=candidates.find(a=>a.path===base&&a.file.size===item.file.size);
      if(other&&other.file.size<33554432){
        const a=new Uint8Array(await item.file.arrayBuffer()),b=new Uint8Array(await other.file.arrayBuffer());
        if(a.every((v,i)=>v===b[i]))continue;
      }
    }
    result.push(item);
  }
  return result;
}

async function png(file,page){
  if(file.size>64*1024*1024)throw Error(`图集页面 ${page.name} 超过 64 MB。`);
  const buffer=await file.arrayBuffer(),bytes=new Uint8Array(buffer),view=new DataView(buffer);
  if(bytes.length<33||view.getUint32(0)!==0x89504e47||view.getUint32(4)!==0x0d0a1a0a||view.getUint32(12)!==0x49484452)
    throw Error(`「${page.name}」不是有效的 PNG。`);
  const width=view.getUint32(16),height=view.getUint32(20);
  if(!width||!height||width*height>67108864)throw Error(`「${page.name}」的图片尺寸超出范围。`);
  if(page.size&&(page.size[0]!==width||page.size[1]!==height))throw Error(`图集「${page.name}」需要 ${page.size.join(' × ')}，所选图片为 ${width} × ${height}。`);
  page.size=[width,height];
  if(typeof createImageBitmap==='function'){
    try{const image=await createImageBitmap(file);image.close();}
    catch{throw Error(`无法解码图集「${page.name}」，请检查 PNG 文件。`);}
  }
  const chunks=[];
  for(let i=0;i<bytes.length;i+=24576)chunks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))));
  return {name:page.name,width,height,src:'data:image/png;base64,'+chunks.join('')};
}

export async function importSpineFiles(entries,{choose,progress}={}){
  const files=entries.map(({file,path})=>({file,path:path||file.name}));
  const select=async (label,choices)=>{
    if(choices.length===1)return choices[0];
    const labels=choices.map(item=>item.path||item.name);
    if(!choose)throw Error(`请选择${label}：${labels.join('、')}`);
    const answer=await choose(label,labels);
    if(!choices[answer])throw Error(`未选择${label}。`);
    return choices[answer];
  };
  const binaries=files.filter(item=>/\.skel$/i.test(item.path));
  const sources=await uniqueSkeletons(binaries.length?binaries:files.filter(item=>/\.json$/i.test(item.path)));
  if(!sources.length){
    if(files.some(item=>/\.spine$/i.test(item.path)))throw Error('.spine 是 Spine 源工程。请从 Spine 3.6 导出 .skel 或 JSON，再连同 .atlas 和图集 PNG 一起拖入。');
    throw Error('缺少 Spine 骨架。请一起选择 .skel 或 Spine JSON、.atlas 和图集 PNG。');
  }
  const {file,path}=await select('骨架',sources);
  if(file.size>33554432)throw Error('骨架数据超过 32 MB，请分批导出动作。');
  const bytes=await file.arrayBuffer();
  let rig;
  try{rig=/\.skel$/i.test(path)?readSpineBinary(bytes):readSpineJSON(JSON.parse(new TextDecoder().decode(bytes)));}
  catch(error){
    if(error instanceof SyntaxError||error instanceof TypeError||error instanceof RangeError)throw Error(`无法读取「${file.name}」，请确认是完整的 Spine 3.6 导出文件。`);
    throw error;
  }
  const siblings=files.filter(item=>directory(item.path)===directory(path)&&isAtlas(item.path));
  const exact=siblings.filter(item=>normalize(stem(item.path))===normalize(stem(path)));
  const candidates=exact.length?exact:siblings.length?siblings:files.filter(item=>isAtlas(item.path));
  if(!candidates.length)throw Error(`缺少 ${stem(file.name)}.atlas。请直接拖入角色文件夹，或同时选择骨架、图集和 PNG。`);
  const atlasFile=await select('图集',candidates);
  if(atlasFile.file.size>8388608)throw Error('图集清单超过 8 MB。');
  const atlas=parseAtlas(await atlasFile.file.text()),textures=new Map(),loosePages=[];
  const images=new Map();
  for(const entry of files.filter(f=>/\.png$/i.test(f.path))){
    const key=normalize(entry.path);
    images.set(key,images.has(key)?null:entry.file);
  }
  function image(name){
    const result=images.get(normalize(directory(atlasFile.path)+name));
    if(result===null)throw Error(`选中了多张「${name}」，请仅拖入一个角色文件夹。`);
    return result;
  }
  for(const page of atlas.pages){
    const packed=image(page.name);
    if(packed){textures.set(page.name,await png(packed,page));continue;}
    // A folder may contain the original region PNGs instead of a packed page.
    // Require a complete set and retain trim offsets for the original vertices.
    const regions=[...atlas.regions.values()].filter(r=>r.page===page);
    if(!regions.length||regions.some(r=>!image(r.name+'.png')))
      throw Error(`缺少图集页面「${page.name}」。请连同 ${file.name}、${atlasFile.file.name} 一起选择。`);
    for(const region of regions){
      const name=region.name+'.png',entry={name},texture=await png(image(name),entry);
      const [w,h]=region.size,[x,y]=region.offset||[0,0];
      if(w===texture.width&&h===texture.height)region.xy=[0,0];
      else if(region.orig?.[0]===texture.width&&region.orig[1]===texture.height)region.xy=[x,texture.height-y-h];
      else throw Error(`拆件「${name}」的尺寸与 ${page.name} 中的记录不符。`);
      region.rotated=false;region.page=entry;textures.set(name,texture);
    }
    loosePages.push(page.name);
  }
  const skins=rig.skins.filter(s=>s.name!=='default');
  const skinName=skins.length?(await select('皮肤',skins)).name:'default';
  const suffix=skins.length>1?' · '+skinName.slice(0,48):'';
  const name=stem(file.name).slice(0,110-suffix.length)+suffix;
  const scene=convertSpine(rig,atlas,textures,{name,skinName,progress});
  if(skinName!=='default')scene.appearances.normal.name=skinName;
  scene.id='spine_'+crypto.randomUUID();
  if(loosePages.length)scene.sourceRig.loosePages=loosePages;
  scene.sourceRig.file=file.name;scene.sourceRig.sha256=await digest(bytes);
  return scene;
}

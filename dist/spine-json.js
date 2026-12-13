// Normalize Spine 3.6 JSON to the same index-based tracks as binary exports.
import {checkVersion,drawOrder} from './spine-binary.js';

const pairs=object=>Object.entries(object||{});
const fields=(record,defaults)=>pairs(defaults).map(([key,value])=>record[key]??value);
const names=(list,name)=>{
  const i=list.findIndex(item=>item.name===name);
  if(i===-1)throw Error(`骨架中找不到「${name}」。`);
  return i;
};
function rgba(s='ffffffff'){
  if(!/^[\da-f]{6}([\da-f]{2})?$/i.test(s))throw Error(`Spine 颜色无效：${s}`);
  return s.padEnd(8,'f').match(/../g).map(hex=>parseInt(hex,16)/255);
}
function vertices(p,count,bones){
  const values=p.vertices;
  if(!Array.isArray(values)||!Number.isInteger(count)||count<1||count>65535)throw Error('Spine 网格顶点无效。');
  if(values.length===count*2)return {vertices:values};
  const indices=[],coords=[];
  let k=0;
  for(let i=0;i<count;i++){
    const n=values[k++];
    if(!Number.isInteger(n)||n<1||n>bones.length)throw Error('Spine 网格权重数量无效。');
    indices.push(n);
    for(let j=0;j<n;j++){
      const bone=values[k++];if(!bones[bone])throw Error('Spine 网格引用了不存在的骨骼。');
      indices.push(bone);coords.push(values[k++],values[k++],values[k++]);
    }
  }
  if(k!==values.length)throw Error('Spine 网格权重数据不完整。');
  return {bones:indices,vertices:coords};
}

export function readSpineJSON(data){
  const {spine:version,width,height}=data.skeleton||{};
  checkVersion(version);
  const bones=[];
  for(const b of data.bones){
    const mode=['normal','onlytranslation','norotationorreflection','noscale','noscaleorreflection'].indexOf((b.transform||'normal').toLowerCase());
    if(mode<0||!b.name||bones.length>=4096)throw Error(`骨骼设置无效：${b.name}`);
    bones.push({name:b.name,parent:b.parent?names(bones,b.parent):null,mode,length:b.length??0,
      base:fields(b,{rotation:0,x:0,y:0,scaleX:1,scaleY:1,shearX:0,shearY:0})});
  }
  const slots=(data.slots||[]).map(s=>{
    const blend=s.blend||'normal';
    return {name:s.name,bone:names(bones,s.bone),attachment:s.attachment,blend:blend[0].toUpperCase()+blend.slice(1),
      light:rgba(s.color),dark:s.dark?rgba(s.dark).slice(0,3):null};
  });
  const ik=c=>[c.mix??1,c.bendPositive===false?-1:1];
  const transforms=c=>fields(c,{rotateMix:1,translateMix:1,scaleMix:1,shearMix:1});
  const constraints={};
  for(const type of ['ik','transform','path'])constraints[type]=(data[type]||[]).map(c=>{
    const common={name:c.name,type,order:c.order??0,chain:c.bones.map(b=>names(bones,b)),target:names(type==='path'?slots:bones,c.target)};
    if(type==='ik')return {...common,base:ik(c)};
    if(type==='transform')return {...common,local:c.local,relative:c.relative,base:transforms(c),offset:fields(c,{rotation:0,x:0,y:0,scaleX:0,scaleY:0,shearY:0})};
    return {...common,positionMode:c.positionMode==='fixed'?0:1,spacingMode:['length','fixed','percent'].indexOf(c.spacingMode||'length'),
      rotateMode:['tangent','chain','chainscale'].indexOf((c.rotateMode||'tangent').toLowerCase()),rotation:c.rotation??0,base:fields(c,{position:0,spacing:0,rotateMix:1,translateMix:1})};
  });
  const skins=pairs(data.skins).map(([name,entries])=>{
    const parts=[];
    for(const [slotName,items] of pairs(entries))for(const [key,p] of pairs(items)){
      const slot=names(slots,slotName),type=p.type||'region';
      const part={slot,name:key,path:p.path||p.name||key,color:rgba(p.color)};
      if(type==='region')parts.push({...part,kind:0,region:fields(p,{rotation:0,x:0,y:0,scaleX:1,scaleY:1,width:32,height:32})});
      else if(type==='linkedmesh'||p.parent)parts.push({...part,kind:3,parent:p.parent,skin:p.skin||'default',inherit:p.deform!==false});
      else if(type==='mesh')parts.push({...part,kind:2,uv:p.uvs,triangles:p.triangles,hull:p.hull||p.uvs.length/2,...vertices(p,p.uvs.length/2,bones)});
      else if(type==='path')parts.push({...part,kind:4,closed:!!p.closed,constantSpeed:p.constantSpeed!==false,lengths:p.lengths,...vertices(p,p.vertexCount,bones)});
      else if(type==='clipping')parts.push({...part,kind:6,end:p.end?names(slots,p.end):slots.length-1,...vertices(p,p.vertexCount,bones)});
      else if(!['boundingbox','point'].includes(type))throw Error(`不支持的附件类型「${type}」。`);
    }
    return {name,parts};
  });
  const clips=pairs(data.animations).map(([name,anim])=>{
    let duration=0;
    function at(k){
      const t=k.time??0;
      if(!Number.isFinite(t)||t<0||t>3600)throw Error(`动作「${name}」的时间无效。`);
      duration=Math.max(duration,t);return t;
    }
    const tracks=[];
    function track(type,target,items,read,extra={}){
      if(!items?.length)return;
      const keys=items.map(k=>({time:at(k),value:read(k),curve:k.curve==='stepped'||type==='attachment'||type==='order'?1:Array.isArray(k.curve)?k.curve:0}));
      tracks.push({type,target,keys:keys.sort((a,b)=>a.time-b.time),...extra});
    }
    for(const [id,group] of pairs(anim.slots)){
      const i=names(slots,id);
      track('attachment',i,group.attachment,k=>k.name??null);
      track('color',i,group.color,k=>rgba(k.color));
      track('color',i,group.twoColor,k=>[...rgba(k.light),...rgba(k.dark).slice(0,3)]);
    }
    for(const [id,group] of pairs(anim.bones)){
      const i=names(bones,id);
      track('rotate',i,group.rotate,k=>[k.angle??0]);
      for(const type of ['translate','shear','scale'])track(type,i,group[type],k=>fields(k,type==='scale'?{x:1,y:1}:{x:0,y:0}));
    }
    for(const [id,keys] of pairs(anim.ik))track('ik',names(constraints.ik,id),keys,ik);
    for(const [id,keys] of pairs(anim.transform))track('transform',names(constraints.transform,id),keys,transforms);
    for(const [id,group] of pairs(anim.paths)){
      const i=names(constraints.path,id);
      for(const key of ['position','spacing'])track(key,i,group[key],k=>[k[key]??0]);
      track('mix',i,group.mix,k=>fields(k,{rotateMix:1,translateMix:1}));
    }
    for(const [skin,group] of pairs(anim.deform))for(const [id,items] of pairs(group))for(const [attachment,keys] of pairs(items))
      track('deform',names(slots,id),keys,k=>({start:k.offset??0,data:k.vertices||[]}),{skin,attachment});
    track('order',0,anim.drawOrder||anim.draworder,k=>drawOrder(slots.length,(k.offsets||[]).map(o=>[names(slots,o.slot),o.offset??0])));
    const events=(anim.events||[]).map(k=>{
      const e=data.events?.[k.name]||{};
      return {name:k.name,time:at(k),intValue:k.int??e.int??0,floatValue:k.float??e.float??0,stringValue:k.string??e.string??''};
    });
    return {name,duration,tracks,events};
  });
  return {version,width,height,bones,slots,constraints,skins,clips};
}

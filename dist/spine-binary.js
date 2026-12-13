// Spine 3.6 export reader. Keep source indices until baking so slot aliases,
// draw-order offsets and per-influence deformations refer to the same objects.
const utf8=new TextDecoder('utf-8',{fatal:true});
export function checkVersion(version){
  if(!/^3\.6\.\d+$/.test(version))throw Error(`骨架版本 ${String(version||'未知').slice(0,32)} 暂不支持。请选择 Spine 3.6 的导出文件。`);
}
export function drawOrder(count,changes){
  const order=new Array(count),stationary=[];
  let cursor=0;
  for(const [slot,offset] of changes){
    const to=slot+offset;
    if(slot<cursor||slot>=count||to<0||to>=count||order[to]!=null)throw Error('Spine 插槽顺序无效。');
    while(cursor<slot)stationary.push(cursor++);
    order[to]=cursor++;
  }
  while(cursor<count)stationary.push(cursor++);
  let j=0;
  for(let i=0;i<count;i++)order[i]??=stationary[j++];
  return order;
}

export function readSpineBinary(buffer){
  const data=new DataView(buffer);
  let pos=0;
  const fail=()=>{throw Error(`Spine 3.6 骨架内容有误或不完整（字节 ${pos}）。`);};
  function skip(n){
    const start=pos;
    if(n<0||(pos+=n)>data.byteLength)fail();
    return start;
  }
  const byte=()=>data.getUint8(skip(1));
  const flag=()=>{const v=byte();return v<2?!!v:fail();};
  function uint(){
    let v=0;
    for(let shift=0;shift<=28;shift+=7){
      const b=byte();v|=(b&127)<<shift;
      if(b<128)return v>>>0;
    }
    fail();
  }
  function signed(){const n=uint();return (n>>>1)^-(n&1);}
  function count(limit=200000){const n=uint();return n<=limit&&n<=data.byteLength-pos?n:fail();}
  function many(fn,limit){
    const n=count(limit),out=[];
    for(let i=0;i<n;i++)out.push(fn(i));
    return out;
  }
  function text(){
    const n=uint();if(!n)return null;
    return utf8.decode(new Uint8Array(buffer,skip(n-1),n-1));
  }
  function number(){const v=data.getFloat32(skip(4));return Number.isFinite(v)?v:fail();}
  function floats(n){if(n*4>data.byteLength-pos)fail();return Array.from({length:n},number);}
  const index=list=>{const i=uint();return i<list.length?i:fail();};
  const color=()=>[byte()/255,byte()/255,byte()/255,byte()/255];
  const bend=()=>byte()===255?-1:1;
  text();const version=text();checkVersion(version);
  const [width,height]=floats(2),extra=flag();
  if(extra){number();text();}
  const bones=many(i=>{
    const name=text(),parent=i?uint():null,base=floats(7),length=number(),mode=uint();
    if(!name||i&&parent>=i||mode>4)fail();
    if(extra)skip(4);
    return {name,parent,base,length,mode};
  },4096);
  if(!bones.length)fail();
  const slots=many(()=>{
    const name=text(),bone=index(bones),light=color(),dark=color(),attachment=text();
    const blend=['Normal','Additive','Multiply','Screen'][uint()];
    if(!blend||!name)fail();
    return {name,bone,light,dark:dark.every(v=>v===1)?null:dark.slice(1),attachment,blend};
  },8192);
  const constraints={};
  for(const type of ['ik','transform','path']){
    constraints[type]=many(()=>{
      const name=text(),order=uint(),chain=many(()=>index(bones),bones.length);
      const target=index(type==='path'?slots:bones),c={type,name,order,chain,target};
      if(type==='ik')return {...c,base:[number(),bend()]};
      if(type==='transform')return {...c,local:flag(),relative:flag(),offset:floats(6),base:floats(4)};
      return {...c,positionMode:uint(),spacingMode:uint(),rotateMode:uint(),rotation:number(),base:floats(4)};
    },4096);
  }
  function attachment(slot){
    const name=text(),key=text()||name,kind=byte(),part={name,kind,slot};
    if(!name||kind>6)fail();
    if(kind===0||kind===2||kind===3)part.path=text()||key;
    if(kind===0)return {...part,region:floats(7),color:color()};
    if(kind===3){
      const link={...part,color:color(),skin:text()||'default',parent:text(),inherit:flag()};
      if(extra)skip(8);
      return link;
    }
    if(kind===5){skip(extra?16:12);return part;}
    if(kind===6)part.end=index(slots);
    if(kind===2)part.color=color();
    if(kind===4){part.closed=flag();part.constantSpeed=flag();}
    const n=count(65535);
    if(kind===2){
      part.uv=floats(n*2);
      part.triangles=many(()=>data.getUint16(skip(2)),400000);
      if(part.triangles.length%3||part.triangles.some(i=>i>=n))fail();
    }
    if(flag()){
      part.bones=[];part.vertices=[];
      for(let i=0;i<n;i++){
        const size=count(bones.length);if(!size)fail();
        part.bones.push(size);
        for(let j=0;j<size;j++){
          part.bones.push(index(bones));part.vertices.push(number(),number(),number());
        }
      }
    }else part.vertices=floats(n*2);
    if(kind===2){part.hull=uint();if(extra)skip(count(400000)*2+8);}
    else{
      if(kind===4)part.lengths=floats(Math.floor(n/3));
      if(extra)skip(4);
    }
    return part;
  }
  function skin(name){
    const parts=[];
    many(()=>{const slot=index(slots);many(()=>{parts.push(attachment(slot));});});
    return {name,parts};
  }
  const setup=skin('default'),skins=[...(setup.parts.length?[setup]:[]),...many(()=>skin(text()),512)];
  const events=many(()=>({name:text(),intValue:signed(),floatValue:number(),stringValue:text()}));
  function clip(){
    const name=text(),tracks=[];
    let duration=0;
    function time(){const t=number();if(t<0||t>3600)fail();duration=Math.max(duration,t);return t;}
    function track(type,target,values,discrete=false,properties={}){
      if(!type)fail();
      const n=count(),keys=[];
      for(let i=0;i<n;i++){
        const t=time(),value=values();
        const mode=discrete?1:i+1<n?byte():0;
        if(mode>2)fail();
        keys.push({time:t,value,curve:mode===2?floats(4):mode});
      }
      // Some older exports contain out-of-order attachment keys.
      if(n)tracks.push({type,target,keys:keys.sort((a,b)=>a.time-b.time),...properties});
    }
    many(()=>{
      const slot=index(slots);
      many(()=>{
        const type=byte();
        if(type===0)track('attachment',slot,text,true);
        else if(type===1||type===2)track('color',slot,()=>type===1?color():[...color(),...color().slice(1)]);
        else fail();
      });
    });
    many(()=>{
      const bone=index(bones);
      many(()=>{const type=byte();track(['rotate','translate','scale','shear'][type],bone,()=>floats(type?2:1));});
    });
    many(()=>track('ik',index(constraints.ik),()=>[number(),bend()]));
    many(()=>track('transform',index(constraints.transform),()=>floats(4)));
    many(()=>{
      const path=index(constraints.path);
      many(()=>{const type=byte();track(['position','spacing','mix'][type],path,()=>floats(type===2?2:1));});
    });
    many(()=>{
      const skin=skins[index(skins)].name;
      many(()=>{
        const slot=index(slots);
        many(()=>{
          const attachment=text();
          track('deform',slot,()=>{
            const n=count();return n?{start:uint(),data:floats(n)}:{start:0,data:[]};
          },false,{skin,attachment});
        });
      });
    });
    track('order',0,()=>drawOrder(slots.length,many(()=>[index(slots),uint()|0],slots.length)),true);
    const cues=many(()=>{
      const t=time(),e=events[index(events)];
      return {time:t,name:e.name,intValue:signed(),floatValue:number(),stringValue:flag()?text():e.stringValue};
    });
    return {name,tracks,duration,events:cues};
  }
  const clips=many(clip,4096);
  if(pos!==data.byteLength)fail();
  return {version,width,height,bones,slots,constraints,skins,clips};
}

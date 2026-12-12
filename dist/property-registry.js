// Stable, engine-independent property IDs. A descriptor is also the contract
// used by inspectors and timeline tools; labels never become serialized keys.
const define=(kind,name,label,group,value,min,max,step,unit,scope='birth')=>Object.freeze({
  id:`${kind}.${name}`,label,group,default:value,min,max,step,unit,scope,
  kinds:Object.freeze([kind]),path:Object.freeze([kind,name]),type:'number'
});

export const propertyRegistry=Object.freeze([
  define('emitter','rate','发射速率','发射',30,0,240,1,'个/秒','rate'),
  define('emitter','opacity','不透明度','外观',.9,0,1,.01,'','current'),
  define('emitter','size','初始大小','外观',10,0,2000,1,'px'),
  define('emitter','endSize','结束大小','外观',0,0,2000,1,'px'),
  define('emitter','speed','初始速度','运动',80,0,5000,1,'px/s'),
  define('emitter','speedRandom','速度随机度','运动',.35,0,1,.01,''),
  define('emitter','direction','发射方向','发射',-90,-360,360,1,'°'),
  define('emitter','spread','发射角度','发射',40,0,360,1,'°'),
  define('emitter','radius','发射半径','发射',10,0,2000,1,'px'),
  define('emitter','gravityX','水平加速度','运动',0,-10000,10000,1,'px/s²'),
  define('emitter','gravityY','垂直加速度','运动',-10,-10000,10000,1,'px/s²'),
  define('trail','width','初始宽度','外观',42,0,2000,1,'px'),
  define('trail','endWidth','结束宽度','外观',0,0,2000,1,'px'),
  define('trail','opacity','不透明度','外观',.8,0,1,.01,'','current'),
  define('trail','offsetX','水平偏移','采样位置',0,-100000,100000,1,'px'),
  define('trail','offsetY','垂直偏移','采样位置',0,-100000,100000,1,'px')
]);

const byId=new Map(propertyRegistry.map(property=>[property.id,property]));

export function getPropertyDescriptor(id,node){
  const property=byId.get(id);
  return property&&(!node||property.kinds.includes(node.kind))?property:undefined;
}

export function listNodeProperties(node){
  return node?propertyRegistry.filter(property=>property.kinds.includes(node.kind)):[];
}

export function readPropertyValue(node,id){
  const property=getPropertyDescriptor(id,node);
  if(!node||!property)throw Error(`节点不支持属性：${id}`);
  const [section,name]=property.path,value=node[section]?.[name];
  return value===undefined?property.default:value;
}

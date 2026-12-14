import {addNode,nodeCreationSupport,nodeOf} from './asset-model.js';
import {getBoneWorld} from './engine.js';
import {getSceneBindPose} from './scene-model.js';
import {hiddenNodeIds,assertEditableNode} from './scene-guards.js';
import {canvasDropPlacement} from './node-transform.js';
import {localSetupVector,localAttachmentDelta} from './editor-interaction.js';

export function drawBone(project,parent,start,end){
  const support=nodeCreationSupport(project,'bone',parent);
  if(!support.allowed)throw Error(support.reason);
  if(hiddenNodeIds(project).has(parent))throw Error('请先显示父节点。');
  const pose=getSceneBindPose(project),toBind=point=>canvasDropPlacement(project,pose,parent,point);
  const a=toBind(start),b=toBind(end);
  if(!(Math.hypot(b.x-a.x,b.y-a.y)>.001))throw Error('请拖出一段骨骼。');
  const n=addNode(project,'bone',parent,'骨骼 '+(project.bones.filter(b=>b.kind==='bone').length+1),'',a.x,a.y);
  n.tipX=b.x;n.tipY=b.y;return n;
}

export function boneCoords(project,id,space){
  const node=nodeOf(project,id),parent=nodeOf(project,node.parent);
  if(space==='world')return getBoneWorld(project,getSceneBindPose(project),id)||node;
  if(space!=='local')return node;
  const x=parent?.x??0,y=parent?.y??0;
  return {x:node.x-x,y:node.y-y,tipX:node.tipX-x,tipY:node.tipY-y};
}
export function setBoneCoord(p,id,space,key,value){
  const n=assertEditableNode(p,id);
  if(n.locked||!Number.isFinite(value)||!['x','y','tipX','tipY'].includes(key))throw Error('关节已锁定或坐标无效。');
  const change=value-boneCoords(p,id,space)[key];
  if(space!=='world'){n[key]+=change;return;}
  if(hiddenNodeIds(p).has(id))throw Error('请先显示骨骼。');
  const tip=key.startsWith('tip'),dx=key.toLowerCase().endsWith('x')?change:0;
  const delta=(tip?localAttachmentDelta:localSetupVector)(p,getSceneBindPose(p),id,dx,change-dx);
  if(tip){n.tipX+=delta.x;n.tipY+=delta.y;}else{n.x+=delta.x;n.y+=delta.y;}
}

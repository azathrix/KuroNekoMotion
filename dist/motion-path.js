import {getBoneWorld} from './engine.js';
import {sampleEditorPose} from './node-transform.js';
import {isSpatialNode,hiddenNodeIds} from './scene-guards.js';

export function createMotionPath(){
  // Keep a single path in scene units. Panning and zooming do not resample.
  let last;
  return {
    clear(){last=null;},
    points(p,clip,id,revision,mode='tip'){
      if(last?.p===p&&last.clip===clip&&last.id===id&&last.revision===revision&&last.mode===mode)return last.points;
      const node=p.bones.find(n=>n.id===id);
      if(!isSpatialNode(node)||hiddenNodeIds(p).has(id))return [];
      const points=[];
      for(let i=0;i<=80;i++){
        const t=i===80?clip.duration:clip.duration*i/80;
        const world=getBoneWorld(p,sampleEditorPose(p,clip,t),id);
        if(!world)return [];
        const useTip=mode==='tip'&&Number.isFinite(world.tipX)&&Number.isFinite(world.tipY);
        points.push({x:useTip?world.tipX:world.x,y:useTip?world.tipY:world.y});
      }
      last={p,clip,id,revision,mode,points};
      return points;
    }
  };
}

// Contact sheet of actual sampled frames. Use 30 fps frame numbers.
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {readFileSync,writeFileSync} from 'node:fs';
import {renderCharacter,samplePose} from '../../dist/engine.js';
import {getSceneBindPose} from '../../dist/scene-model.js';

const doc=JSON.parse(readFileSync('dist/assets/windbell/project.json','utf8'));
const textureImages={};
for(const [id,t] of Object.entries(doc.textures))textureImages[id]=await loadImage('dist/'+t.src);
const [action='showcase',...times]=process.argv.slice(2);
const clip=doc.animations.find(a=>a.id===action);
const frames=times.length?times.map(Number):clip.phases.map(p=>Math.round(p.time*30));
const cols=Math.min(3,frames.length),width=frames.length>1?600:1600,height=frames.length>1?540:900;
const sheet=createCanvas(width*cols,height*Math.ceil(frames.length/cols)),g=sheet.getContext('2d');
for(const [i,frame] of frames.entries()){
  const img=createCanvas(1600,900),ctx=img.getContext('2d'),time=frame/30;
  const pose=action==='bind'?getSceneBindPose(doc):samplePose(doc,action,time);
  renderCharacter(ctx,doc,pose,null,{textureImages,animationId:action,time});
  const x=i%cols*width,y=Math.floor(i/cols)*height;
  if(frames.length>1){
    g.drawImage(img,190,0,1000,900,x,y,width,height);g.fillStyle='white';g.font='bold 16px Arial';g.fillText(String(frame),x+12,y+24);
  }else g.drawImage(img,0,0);
}
writeFileSync(`release/windbell-${action}.png`,sheet.toBuffer('image/png'));

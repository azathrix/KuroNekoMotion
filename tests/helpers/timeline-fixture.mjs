import {createCanvas} from '@napi-rs/canvas';
import {newAsset} from '../../dist/asset-model.js';
import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

function arrow(name,color){
  const canvas=createCanvas(40,40),c=canvas.getContext('2d');
  c.strokeStyle=color;c.fillStyle=color;c.lineWidth=3;c.lineJoin='round';
  c.beginPath();c.arc(20,20,17,0,Math.PI*2);c.stroke();
  c.beginPath();c.moveTo(8,17);c.lineTo(22,17);c.lineTo(22,11);c.lineTo(32,20);
  c.lineTo(22,29);c.lineTo(22,23);c.lineTo(8,23);c.closePath();c.fill();
  return {src:canvas.toDataURL('image/png'),name:name+'.png',width:40,height:40};
}

export function timelineFixture(){
  const p=newAsset('generic','百轨节拍',640,640);
  p.id='timeline_100';p.bones[0].id='root';p.bones[0].name=p.name;
  p.textures={amber:arrow('amber','#ffae62'),mint:arrow('mint','#6ce2bc')};
  const action=(id,name)=>({id,name,duration:6,loop:false,events:[{name:'beat',time:2}],tracks:{}});
  const dense=action('dense','百轨同步'),mixed=action('mixed','混合换图');
  p.animations=[dense,mixed];mixed.imageTracks={};
  for(let i=0;i<100;i++){
    const col=i%10,row=Math.floor(i/10),x=50+60*col,y=50+60*row;
    const parent='G'+String(row+1).padStart(2,'0'),id='T'+String(i+1).padStart(3,'0');
    if(!col)p.bones.push({id:parent,name:`第 ${row+1} 组`,kind:'node',parent:'root',visible:true,locked:false});
    p.bones.push({id,name:id,kind:'sprite',parent,visible:true,locked:false,x,y,tipX:x,tipY:y+44.8});
    p.layers.push({id,bone:id,name:id,z:i,texture:'amber',visible:true,locked:false,appearanceLinked:false,
      rotation:0,opacity:1,x:x-20,y:y-20,width:40,height:40,rect:{x:0,y:0,width:40,height:40}});
    dense.tracks[id]=Array.from({length:60},(_,j)=>({time:j/10,x:0,y:0,rotation:+(70*Math.sin((j-i)*Math.PI/10)).toFixed(5),easing:'smooth'}));
    if(i===0||i===2)mixed.imageTracks[id]=[{time:2,texture:'mint'},{time:3,texture:'amber'}];
    if(i===1||i===2)mixed.tracks[id]=[{time:2,x:0,y:0,rotation:30,opacity:.7234567,easing:'bezier',curve:[.25,.1,.25,1]},
      {time:3,x:0,y:0,rotation:0,opacity:1,easing:'linear'}];
  }
  return p;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  writeFileSync(process.argv[2]||'Timeline-100.atelier.json',JSON.stringify(timelineFixture()),{flag:'wx'});
}

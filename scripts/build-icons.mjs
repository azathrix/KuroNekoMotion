// Render each size from the vector paths so the smallest ICO frames stay legible.
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {readFile,writeFile} from 'node:fs/promises';

const target=name=>new URL('../desktop/electron/'+name,import.meta.url);
const source=name=>readFile(new URL('../dist/assets/'+name+'.svg',import.meta.url),'utf8');
const [icon,wordmark]=await Promise.all([source('app-icon'),source('wordmark')]);
function rasterize(svg,width,height=width){
  const sized=svg.replace(/width="\d+" height="\d+"/,`width="${width}" height="${height}"`);
  return loadImage(Buffer.from(sized));
}
async function render(size){
  const canvas=createCanvas(size,size);
  canvas.getContext('2d').drawImage(await rasterize(icon,size),0,0);
  return canvas.toBuffer('image/png');
}

const sizes=[16,20,24,32,40,48,64,96,128,256];
const header=Buffer.alloc(6+16*sizes.length);
header.writeUInt16LE(1,2);
header.writeUInt16LE(sizes.length,4);
let offset=header.length;
const frames=await Promise.all(sizes.map(render));
frames.forEach((frame,i)=>{
  const size=sizes[i],at=6+16*i;
  header[at]=header[at+1]=size===256?0:size;
  header.writeUInt16LE(1,at+4);
  header.writeUInt16LE(32,at+6);
  header.writeUInt32LE(frame.length,at+8);
  header.writeUInt32LE(offset,at+12);
  offset+=frame.length;
});

// The README uses the same artwork on a fixed background in both GitHub themes.
const logo=createCanvas(1080,336),ctx=logo.getContext('2d');
ctx.fillStyle='#292638';ctx.beginPath();ctx.roundRect(0,0,1080,336,52);ctx.fill();
ctx.drawImage(await rasterize(icon,248),44,44);
ctx.drawImage(await rasterize(wordmark,712,216),332,60);
await Promise.all([
  writeFile(target('icon.png'),await render(512)),
  writeFile(target('icon.ico'),Buffer.concat([header,...frames])),
  writeFile(new URL('../docs/preview/logo.png',import.meta.url),logo.toBuffer('image/png')),
]);

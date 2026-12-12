// Render the web icon and pack PNG frames into a Windows Vista+ ICO file.
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {readFile,writeFile} from 'node:fs/promises';

const target=name=>new URL('../desktop/electron/'+name,import.meta.url);
const image=await loadImage(await readFile(new URL('../dist/assets/app-icon.svg',import.meta.url)));
function render(size){
  const canvas=createCanvas(size,size),ctx=canvas.getContext('2d');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(image,0,0,size,size);
  return canvas.toBuffer('image/png');
}

const sizes=[16,20,24,32,40,48,64,96,128,256];
const header=Buffer.alloc(6+16*sizes.length);
header.writeUInt16LE(1,2);
header.writeUInt16LE(sizes.length,4);
let offset=header.length;
const frames=sizes.map((size,i)=>{
  const frame=render(size),at=6+16*i;
  header[at]=header[at+1]=size===256?0:size;
  header.writeUInt16LE(1,at+4);
  header.writeUInt16LE(32,at+6);
  header.writeUInt32LE(frame.length,at+8);
  header.writeUInt32LE(offset,at+12);
  offset+=frame.length;
  return frame;
});
await Promise.all([writeFile(target('icon.png'),render(512)),writeFile(target('icon.ico'),Buffer.concat([header,...frames]))]);

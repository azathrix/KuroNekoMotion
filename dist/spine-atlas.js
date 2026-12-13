// Read only the pages explicitly named by the atlas. All lookups stay within
// the user-selected set of files, including when a page has a subdirectory.
export function parseAtlas(text){
  const pages=[],regions=new Map();
  for(const block of text.trim().split(/\r?\n[ \t]*\r?\n+/)){
    const lines=block.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    const page={name:lines.shift()};
    if(!/\.png$/i.test(page.name))throw Error(`图集需要 PNG 页面，请检查「${page.name||'空图集'}」。`);
    pages.push(page);
    let record=page;
    for(const line of lines){
      const sep=line.indexOf(':');
      if(sep<0){
        record={page,name:line};
        if(!regions.has(line))regions.set(line,record);
        continue;
      }
      const k=line.slice(0,sep).trim(),v=line.slice(sep+1).trim();
      if(k==='rotate'){
        if(!['true','false','90','0'].includes(v))throw Error(`不支持图集旋转角度 ${v}。`);
        record.rotated=v==='true'||v==='90';
      }else if(['size','xy','orig','offset'].includes(k)){
        const pair=v.split(',').map(Number);
        if(pair.length!==2||!pair.every(Number.isInteger))throw Error(`图集字段有误：${line}`);
        record[k]=pair;
      }else if(k==='pma'&&v==='true')throw Error('请使用直通透明度导出 PNG 图集，关闭预乘 Alpha。');
    }
  }
  if(!regions.size)throw Error('图集里没有可用区域。请检查 .atlas 文件。');
  return {pages,regions};
}

export function packPart(part,atlas){
  const region=atlas.regions.get(part.path);
  if(!region)throw Error(`图集里找不到「${part.path}」，请检查骨架与 .atlas 是否配套。`);
  const {page,rotated,xy,size,orig=size,offset=[0,0]}=region;
  if(!size||!xy||!size.every(v=>v>0)||!orig.every(v=>v>0))throw Error(`图集区域「${part.path}」缺少尺寸或坐标。`);
  const [x,y]=xy,[w,h]=size,[pw,ph]=page.size;
  const rect={x,y,width:rotated?h:w,height:rotated?w:h};
  if(x<0||y<0||x+rect.width>pw||y+rect.height>ph)throw Error(`区域「${part.path}」超出 ${page.name}。`);
  const mesh=part.kind!==0;
  let {vertices,triangles,hull,uv}=part;
  if(!mesh){
    // The crop offset is measured from the lower left of the untrimmed art.
    const [angle,tx,ty,sx,sy,width,height]=part.region;
    const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180);
    vertices=[];
    for(const [i,j] of [[1,0],[0,0],[0,1],[1,1]]){
      const u=((offset[0]+w*i)/orig[0]-.5)*sx*width;
      const v=((offset[1]+h*j)/orig[1]-.5)*sy*height;
      vertices.push(tx+c*u-s*v,ty+s*u+c*v);
    }
    triangles=[0,1,2,2,3,0];hull=4;uv=[1,1,0,1,0,0,1,0];
  }
  const mapped=[];
  for(let i=0;i<uv.length;i+=2){
    const u=uv[i],v=uv[i+1];
    mapped.push((x+(rotated?v*h:u*w))/pw,(y+(rotated?(1-u)*w:v*h))/ph);
  }
  return {slot:part.slot,name:part.name,page:page.name,mesh,vertices,bones:part.bones,triangles,hull,rect,uv:mapped,color:part.color};
}

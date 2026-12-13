import {getBoneWorld,getLayerOutline,getLayerVertices,collectBounds,computeBoneMatrices,renderCharacter,sampleEffects} from './engine.js';
import {drawEffect,emitterDefaults} from './fx.js';
import {layerDepth} from './mesh-motion.js';

const MAX_GLOW_PIXELS=2097152,MAX_GLOW_SIDE=2048;

function selectedBranches(project,ids){
  const selected=new Set(ids||[]),groups=new Set((project.bones||[]).filter(node=>selected.has(node.id)&&['node','group'].includes(node.kind)).map(node=>node.id));
  for(const parent of groups)for(const node of project.bones||[])if(node.parent===parent){groups.add(node.id);selected.add(node.id);}
  return selected;
}

function canvasFactory(ctx,width,height){
  if(typeof OffscreenCanvas!=='undefined')return new OffscreenCanvas(width,height);
  if(typeof document!=='undefined'){
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;return canvas;
  }
  return new ctx.canvas.constructor(width,height);
}

// This is an editor-only pass. It renders the actual alpha of the current skin
// through the same transforms and mesh rasterizer as the asset, rather than
// outlining its rectangular atlas crop. Three bounded viewport buffers are
// reused, and a stable selection/frame reuses the final outline unchanged.
export function createSelectionGlow({createCanvas}={}){
  let mask=null,ink=null,halo=null,last=null;
  function surface(ctx,existing,width,height){
    if(!existing)existing=(createCanvas||((w,h)=>canvasFactory(ctx,w,h)))(width,height);
    if(existing.width!==width)existing.width=width;
    if(existing.height!==height)existing.height=height;
    return existing;
  }
  function clearSurface(canvas){
    const g=canvas.getContext('2d');g.setTransform(1,0,0,1,0,0);g.globalAlpha=1;g.globalCompositeOperation='source-over';g.shadowBlur=0;g.shadowColor='transparent';g.clearRect(0,0,canvas.width,canvas.height);return g;
  }
  return {
    clear(){mask=null;ink=null;halo=null;last=null;},
    draw(ctx,opts={}){
      const {project,pose={},textureImages,selectedIds=[],layerIds=null}=opts;
      if(project?.version!==2||project.renderMode!=='layers'||!Array.isArray(project.layers)||(!selectedIds.length&&!layerIds?.length)||!ctx.canvas.width||!ctx.canvas.height)return{drawn:false,cacheHit:false};
      const width=ctx.canvas.width,height=ctx.canvas.height,view=ctx.getTransform();
      const scale=Math.min(1,MAX_GLOW_SIDE/Math.max(width,height),Math.sqrt(MAX_GLOW_PIXELS/(width*height)));
      const w=Math.max(1,Math.floor(width*scale)),h=Math.max(1,Math.floor(height*scale));
      const selected=selectedBranches(project,selectedIds),exactLayers=layerIds===null?null:new Set(layerIds);
      const nodes=(project.bones||[]).filter(node=>selected.has(node.id));
      const color=opts.color||(nodes.length&&nodes.every(node=>node.locked||node.instanceOwner)?'#aaa196':'#efa45e');
      // A cel sheet can have dozens of hidden poses. Resolve their inherited
      // opacity once per frame instead of traversing the tree for each sprite.
      const opacity=Object.create(null),matrices=computeBoneMatrices(project,pose,opacity);
      const items=project.layers.map((layer,index)=>({kind:'layer',layer,index,z:layerDepth(layer,pose,opts.appearance||project.appearance),
        selected:!layer.carrier&&(exactLayers?exactLayers.has(layer.id):selected.has(layer.bone))}))
        .filter(item=>item.z!==null&&item.layer.visible!==false&&(opacity[item.layer.bone]??1)*(item.layer.opacity??1)>.005);
      const selectedLayers=items.filter(item=>item.selected).map(item=>item.layer.id);
      // A particle effect is selected through its emitter guide. Outlining all
      // live particles changes the effect's appearance and costs a raster pass
      // every frame even when no image is selected.
      if(!selectedLayers.length){last=null;return{drawn:false,cacheHit:false,width:w,height:h,paintedPixels:0,selectedLayers:[]};}
      const signature=JSON.stringify([opts.revision,project.appearance,opts.appearance,selectedIds,layerIds,pose,opts.animationId,opts.time,opts.effects!==false,opts.pixelRatio,opts.smoothing,color,width,height,w,h,view.a,view.b,view.c,view.d,view.e,view.f]);
      const cacheable=opts.cache!==false&&Number.isFinite(opts.revision);
      const cacheHit=!!(cacheable&&last?.project===project&&last.textureImages===textureImages&&last.signature===signature);
      if(!cacheHit){
        mask=surface(ctx,mask,w,h);ink=surface(ctx,ink,w,h);
        const g=clearSurface(mask),i=clearSurface(ink);
        const setView=target=>target.setTransform(view.a*scale,view.b*scale,view.c*scale,view.d*scale,view.e*scale,view.f*scale);
        const renderOptions={textureImages,appearance:opts.appearance,effects:false,smoothing:opts.smoothing!==false};
        let drawn=false;const selectedPoints=[];
          for(const item of items)if(item.selected)selectedPoints.push(...getLayerVertices(project,pose,item.layer,matrices));
          const frame=opts.effects===false?null:opts.fxFrame||(opts.animationId!==undefined?sampleEffects(project,opts.animationId,opts.time??0):null);
          const boneOrder=new Map((project.bones||[]).map((node,index)=>[node.id,index]));
          if(frame)for(const effect of [...(frame.particles||[]),...(frame.ribbons||[])])items.push({kind:'effect',effect,z:effect.z,index:boneOrder.get(effect.node)||0,selected:false});
          // Equal-depth images precede effects; their array order is the exact
          // tie-breaker used by renderCharacter(). Later ink occludes selection.
          items.sort((a,b)=>a.z-b.z||(a.kind===b.kind?a.index-b.index:a.kind==='layer'?-1:1));
          for(let at=0;at<items.length;){
            const item=items[at];
            if(item.kind==='layer'){
              const layers=[];let end=at;
              while(end<items.length&&items[end].kind==='layer'&&items[end].selected===item.selected){
                const {layer}=items[end++];
                if(item.selected||!layer.surface?.additive)layers.push(layer);
              }
              if(item.selected||drawn){
                setView(g);g.globalCompositeOperation=item.selected?'source-over':'destination-out';
                renderCharacter(g,{...project,layers},pose,null,renderOptions);
                if(item.selected)drawn=true;
              }
              at=end;continue;
            }
            if(drawn&&item.effect.blend!=='add'){
              clearSurface(ink);setView(i);drawEffect(i,item.effect);
              g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='destination-out';g.drawImage(ink,0,0);
            }
            at++;
          }
        const unit=Math.max(.45,(Number(opts.pixelRatio)||1)*scale),radius=1*unit;
        const transformed=selectedPoints.map(p=>({x:(view.a*p.x+view.c*p.y+view.e)*scale,y:(view.b*p.x+view.d*p.y+view.f)*scale}));
        const bounds=transformed.length?collectBounds(transformed,null,7*unit):{minX:0,minY:0,maxX:0,maxY:0};
        const left=Math.max(0,Math.floor(bounds.minX)),top=Math.max(0,Math.floor(bounds.minY));
        const region={x:left,y:top,width:Math.max(0,Math.min(w,Math.ceil(bounds.maxX))-left),height:Math.max(0,Math.min(h,Math.ceil(bounds.maxY))-top)};
        // Keep the blur target itself cropped. A clipped draw on a viewport
        // canvas can still make the browser allocate a viewport-sized shadow.
        halo=surface(ctx,halo,Math.max(1,region.width),Math.max(1,region.height));
        const o=clearSurface(halo);
        const copyRegion=(target,source,dx=0,dy=0)=>{if(region.width&&region.height)target.drawImage(source,region.x,region.y,region.width,region.height,dx,dy,region.width,region.height);};
        g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='source-in';g.fillStyle=color;g.fillRect(0,0,w,h);g.globalCompositeOperation='source-over';
        // The soft pass and the narrow outer rim are independent of zoom.
        // destination-out leaves original opaque pixels completely untouched.
        o.shadowColor=color;o.shadowBlur=2.5*unit;o.globalAlpha=.2;copyRegion(o,mask);o.shadowBlur=0;o.globalAlpha=.9;
        for(let angle=0;angle<Math.PI*2;angle+=Math.PI/4)copyRegion(o,mask,Math.cos(angle)*radius,Math.sin(angle)*radius);
        o.globalAlpha=1;o.globalCompositeOperation='destination-out';copyRegion(o,mask);o.globalCompositeOperation='source-over';
        last={signature,project,textureImages,drawn:drawn&&!!region.width&&!!region.height,selectedLayers,region};
      }
      if(last?.drawn){const r=last.region;ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.shadowBlur=0;ctx.drawImage(halo,0,0,r.width,r.height,r.x*width/w,r.y*height/h,r.width*width/w,r.height*height/h);ctx.restore();}
      return{drawn:!!last?.drawn,cacheHit,width:w,height:h,paintedPixels:(last?.region?.width||0)*(last?.region?.height||0),selectedLayers:last?.selectedLayers||selectedLayers};
    }
  };
}

export function selectionGeometry(project, pose, id, layerId, {layerIds=null, opacity=Object.create(null), matrices=null} = {}) {
  if(project?.version!==2||project.renderMode!=='layers'||!Array.isArray(project.layers))return null;
  const node = project.bones.find(item => item.id === id);
  if (!node) return null;
  matrices??=computeBoneMatrices(project,pose,opacity);
  const world = getBoneWorld(project, pose, id, matrices);
  if(!world)return null; // Logical Node is selected in the tree, with no spatial gizmo.
  const branch = new Set([id]);
  if (node.kind === 'group') for (const parent of branch)
    for (const child of project.bones) if (child.parent === parent) branch.add(child.id);
  const layers = project.layers.filter(item => !item.carrier && item.visible !== false && layerDepth(item,pose,project.appearance)!==null && (!layerIds || layerIds.includes(item.id)) &&
    (opacity[item.bone]??1) * (item.opacity ?? 1) > .005 &&
    (branch.has(item.bone) || item.id === layerId && item.skin?.weights.some(row => row.some(w => w.bone === id && w.weight > .01))));
  const outlines = layers.map(item => ({id:item.id,points:getLayerOutline(project,pose,item,matrices)}));
  const points = [...outlines.flatMap(item => item.points),{x:world.x,y:world.y}];
  if(!node.kind||node.kind==='bone')points.push({x:world.tipX,y:world.tipY});
  if(node.kind==='emitter')points.push(...emitterRange(world,{...emitterDefaults,...node.emitter}));
  return {node,world,outlines,bounds:collectBounds(points)};
}

function emitterRange(world,config){
  const m=world.matrix||[1,0,0,1,0,0],radius=Math.max(0,Number(config.radius)||0),points=[];
  for(let i=0;i<48;i++){
    const angle=i*Math.PI/24,x=Math.cos(angle)*radius,y=Math.sin(angle)*radius;
    points.push({x:world.x+m[0]*x+m[2]*y,y:world.y+m[1]*x+m[3]*y});
  }
  return points;
}

function drawEmitterGuide(ctx,world,config,unit,color){
  const points=emitterRange(world,config),matrix=world.matrix||[1,0,0,1,0,0];
  ctx.strokeStyle=color;ctx.lineWidth=unit;ctx.globalAlpha=.6;ctx.setLineDash([3*unit,3*unit]);
  if(config.radius>0){ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.stroke();}
  ctx.setLineDash([]);
  const direction=(Number(config.direction)||0)*Math.PI/180,spread=Math.min(360,Math.max(0,Number(config.spread)||0))*Math.PI/180;
  const vector=angle=>{
    const x=matrix[0]*Math.cos(angle)+matrix[2]*Math.sin(angle),y=matrix[1]*Math.cos(angle)+matrix[3]*Math.sin(angle),length=Math.hypot(x,y)||1;
    return{x:x/length,y:y/length};
  };
  const axis=vector(direction),length=34*unit,end={x:world.x+axis.x*length,y:world.y+axis.y*length};
  if(spread>0&&spread<Math.PI*2){
    ctx.globalAlpha=.3;ctx.beginPath();
    for(const angle of [direction-spread/2,direction+spread/2]){const v=vector(angle);ctx.moveTo(world.x+v.x*9*unit,world.y+v.y*9*unit);ctx.lineTo(world.x+v.x*length,world.y+v.y*length);}ctx.stroke();
  }
  ctx.globalAlpha=.8;ctx.beginPath();ctx.moveTo(world.x+axis.x*10*unit,world.y+axis.y*10*unit);ctx.lineTo(end.x,end.y);
  for(const side of [-1,1]){ctx.moveTo(end.x,end.y);ctx.lineTo(end.x-axis.x*5*unit-axis.y*side*3*unit,end.y-axis.y*5*unit+axis.x*side*3*unit);}ctx.stroke();ctx.globalAlpha=1;
}

export function drawSelectionOverlay(ctx, geometry, {zoom = 1, tool = 'select', stage = 'animate',primary=true,showBones=false,showLabel=false,showOrigin=true,emitter=null} = {}) {
  if (!geometry) return;
  const {node,world} = geometry;
  const scale = 1 / Math.max(.001,zoom), locked = node.locked || node.instanceOwner;
  const color = locked ? '#aaa196' : '#efa45e';
  const boneTools=showBones||stage==='rig'||tool==='weights';
  if(stage==='states')return;
  ctx.save();
  // Real alpha edges are drawn by createSelectionGlow(). This pass contains
  // only bone endpoints, emitter guides and an optional small origin marker.
  // W/E/R handles are drawn once by transform-gizmo.js, above these guides.
  if(node.kind==='emitter')drawEmitterGuide(ctx,world,{...emitterDefaults,...node.emitter,...emitter},scale,color);
  if (boneTools&&(!node.kind || node.kind === 'bone')) {
    ctx.beginPath(); ctx.moveTo(world.x,world.y); ctx.lineTo(world.tipX,world.tipY);
    ctx.strokeStyle = '#151822dd'; ctx.lineWidth = 5 * scale; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = 2 * scale; ctx.stroke();
    ctx.beginPath(); ctx.arc(world.tipX,world.tipY,4 * scale,0,Math.PI * 2);
    ctx.fillStyle = '#252631'; ctx.fill(); ctx.lineWidth = 1.5 * scale; ctx.stroke();
  }
  if(showOrigin){
    ctx.beginPath();ctx.arc(world.x,world.y,4.5*scale,0,Math.PI*2);
    ctx.fillStyle='#282624';ctx.fill();ctx.strokeStyle=color;ctx.lineWidth=1.2*scale;ctx.stroke();
    ctx.beginPath();ctx.arc(world.x,world.y,1.4*scale,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
  }
  if(primary&&(showLabel||boneTools)){
    const label = node.name || node.id;
    ctx.font = `${11 * scale}px sans-serif`; ctx.textBaseline = 'middle';
    const width = ctx.measureText(label).width + 12 * scale;
    ctx.fillStyle = '#20232eee'; ctx.fillRect(world.x + 10 * scale,world.y - 27 * scale,width,19 * scale);
    ctx.fillStyle = color; ctx.fillText(label,world.x + 16 * scale,world.y - 17 * scale);
  }
  ctx.restore();
}

import {getBoneWorld,getLayerOutline,getLayerVertices,collectBounds,nodeOpacity,renderCharacter,sampleEffects} from './engine.js';
import {drawEffect} from './fx.js';

const MAX_GLOW_PIXELS=2097152,MAX_GLOW_SIDE=2048;

function selectedBranches(project,ids){
  const selected=new Set(ids||[]),groups=new Set((project.bones||[]).filter(node=>selected.has(node.id)&&(['node','group'].includes(node.kind)||!node.parent)).map(node=>node.id));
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
      const color=opts.color||(nodes.length&&nodes.every(node=>node.locked||node.instanceOwner)?'#b3c9ed':'#ffbf88');
      const signature=JSON.stringify([opts.revision,project.appearance,opts.appearance,selectedIds,layerIds,pose,opts.animationId,opts.time,opts.effects!==false,opts.pixelRatio,opts.smoothing,color,width,height,w,h,view.a,view.b,view.c,view.d,view.e,view.f]);
      const cacheable=opts.cache!==false&&Number.isFinite(opts.revision);
      const cacheHit=!!(cacheable&&last?.project===project&&last.textureImages===textureImages&&last.signature===signature);
      let selectedLayers=[];
      if(!cacheHit){
        mask=surface(ctx,mask,w,h);ink=surface(ctx,ink,w,h);
        const g=clearSurface(mask),i=clearSurface(ink);
        const setView=target=>target.setTransform(view.a*scale,view.b*scale,view.c*scale,view.d*scale,view.e*scale,view.f*scale);
        const renderOptions={textureImages,appearance:opts.appearance,effects:false,smoothing:opts.smoothing!==false};
        let drawn=false;const selectedPoints=[];
          const items=project.layers.map((layer,index)=>({kind:'layer',layer,index,z:Number(layer.z)||0,
            selected:!layer.carrier&&(exactLayers?exactLayers.has(layer.id):selected.has(layer.bone))}))
            .filter(item=>item.layer.visible!==false&&nodeOpacity(project,pose,item.layer.bone)*(item.layer.opacity??1)>.005);
          selectedLayers=items.filter(item=>item.selected).map(item=>item.layer.id);
          for(const item of items)if(item.selected)selectedPoints.push(...getLayerVertices(project,pose,item.layer));
          const frame=opts.effects===false?null:opts.fxFrame||(opts.animationId!==undefined?sampleEffects(project,opts.animationId,opts.time??0):null);
          const boneOrder=new Map((project.bones||[]).map((node,index)=>[node.id,index]));
          if(frame)for(const effect of [...(frame.particles||[]),...(frame.ribbons||[])])items.push({kind:'effect',effect,z:effect.z,index:boneOrder.get(effect.node)||0,selected:exactLayers===null&&selected.has(effect.node)});
          // Equal-depth images precede effects; their array order is the exact
          // tie-breaker used by renderCharacter(). Later ink occludes selection.
          items.sort((a,b)=>a.z-b.z||(a.kind===b.kind?a.index-b.index:a.kind==='layer'?-1:1));
          for(let at=0;at<items.length;){
            const item=items[at];
            if(item.kind==='layer'){
              const layers=[];let end=at;
              while(end<items.length&&items[end].kind==='layer'&&items[end].selected===item.selected)layers.push(items[end++].layer);
              if(item.selected||drawn){
                setView(g);g.globalCompositeOperation=item.selected?'source-over':'destination-out';
                renderCharacter(g,{...project,layers},pose,null,renderOptions);
                if(item.selected)drawn=true;
              }
              at=end;continue;
            }
            if(item.selected){
              setView(g);drawEffect(g,{...item.effect,blend:'normal'});drawn=true;
              const effect=item.effect;
              if(effect.quads)for(const quad of effect.quads)selectedPoints.push(...quad.points);
              else{
                const radius=effect.size/2;
                for(const x of [-radius,radius])for(const y of [-radius,radius])selectedPoints.push({x:effect.a*x+effect.c*y+effect.x,y:effect.b*x+effect.d*y+effect.y});
              }
            }
            else if(drawn&&item.effect.blend!=='add'){
              clearSurface(ink);setView(i);drawEffect(i,item.effect);
              g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='destination-out';g.drawImage(ink,0,0);
            }
            at++;
          }
        const unit=Math.max(.45,(Number(opts.pixelRatio)||1)*scale),radius=1.25*unit;
        const transformed=selectedPoints.map(p=>({x:(view.a*p.x+view.c*p.y+view.e)*scale,y:(view.b*p.x+view.d*p.y+view.f)*scale}));
        const bounds=transformed.length?collectBounds(transformed,null,20*unit):{minX:0,minY:0,maxX:0,maxY:0};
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
        o.shadowColor=color;o.shadowBlur=9*unit;o.globalAlpha=.7;copyRegion(o,mask);o.shadowBlur=0;o.globalAlpha=.92;
        for(let angle=0;angle<Math.PI*2;angle+=Math.PI/4)copyRegion(o,mask,Math.cos(angle)*radius,Math.sin(angle)*radius);
        o.globalAlpha=1;o.globalCompositeOperation='destination-out';copyRegion(o,mask);o.globalCompositeOperation='source-over';
        last={signature,project,textureImages,drawn:drawn&&!!region.width&&!!region.height,selectedLayers,region};
      }
      if(last?.drawn){const r=last.region;ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.shadowBlur=0;ctx.drawImage(halo,0,0,r.width,r.height,r.x*width/w,r.y*height/h,r.width*width/w,r.height*height/h);ctx.restore();}
      return{drawn:!!last?.drawn,cacheHit,width:w,height:h,paintedPixels:(last?.region?.width||0)*(last?.region?.height||0),selectedLayers:last?.selectedLayers||selectedLayers};
    }
  };
}

export function selectionGeometry(project, pose, id, layerId, {layerIds=null} = {}) {
  if(project?.version!==2||project.renderMode!=='layers'||!Array.isArray(project.layers))return null;
  const node = project.bones.find(item => item.id === id);
  if (!node) return null;
  const world = getBoneWorld(project, pose, id);
  if(!world)return null; // Logical Node is selected in the tree, with no spatial gizmo.
  const branch = new Set([id]);
  if (node.kind === 'group') for (const parent of branch)
    for (const child of project.bones) if (child.parent === parent) branch.add(child.id);
  const layers = project.layers.filter(item => !item.carrier && item.visible !== false && (!layerIds || layerIds.includes(item.id)) &&
    nodeOpacity(project,pose,item.bone) * (item.opacity ?? 1) > .005 &&
    (branch.has(item.bone) || item.id === layerId && item.skin?.weights.some(row => row.some(w => w.bone === id && w.weight > .01))));
  const outlines = layers.map(item => ({id:item.id,points:getLayerOutline(project,pose,item)}));
  const points = [...outlines.flatMap(item => item.points),
    {x:world.x,y:world.y},{x:world.tipX,y:world.tipY}];
  return {node,world,outlines,bounds:collectBounds(points)};
}

export function drawSelectionOverlay(ctx, geometry, {zoom = 1, tool = 'select', stage = 'animate',primary=true,showBones=false,showLabel=false} = {}) {
  if (!geometry) return;
  const {node,world} = geometry;
  const scale = 1 / Math.max(.001,zoom), locked = node.locked || node.instanceOwner;
  const color = locked ? '#aebfe0' : '#ffc69f';
  const boneTools=showBones||stage==='rig'||tool==='weights';
  if(stage==='states')return;
  ctx.save();
  // Real alpha edges are drawn by createSelectionGlow(). This pass contains
  // only manipulation controls, never atlas rectangles or influence fills.
  if (boneTools&&(!node.kind || node.kind === 'bone')) {
    ctx.beginPath(); ctx.moveTo(world.x,world.y); ctx.lineTo(world.tipX,world.tipY);
    ctx.strokeStyle = '#151822dd'; ctx.lineWidth = 5 * scale; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = 2 * scale; ctx.stroke();
    ctx.beginPath(); ctx.arc(world.tipX,world.tipY,4 * scale,0,Math.PI * 2);
    ctx.fillStyle = '#252631'; ctx.fill(); ctx.lineWidth = 1.5 * scale; ctx.stroke();
  }
  if (tool === 'rotate' && !locked && ['animate','assets'].includes(stage)&&primary) {
    ctx.beginPath(); ctx.arc(world.x,world.y,32 * scale,0,Math.PI * 2);
    ctx.strokeStyle='#17191ddd';ctx.lineWidth=4*scale;ctx.stroke();
    ctx.strokeStyle=color;ctx.lineWidth=1.5*scale;ctx.stroke();
    ctx.beginPath();ctx.arc(world.x+32*scale,world.y,3.5*scale,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
  }
  if (tool === 'scale' && !locked && ['animate','assets'].includes(stage)&&primary) {
    const x=world.x+32*scale,y=world.y-32*scale;
    ctx.beginPath();ctx.moveTo(world.x,world.y);ctx.lineTo(x,y);ctx.strokeStyle='#ffc69f99';ctx.lineWidth=1.5*scale;ctx.stroke();
    ctx.fillStyle='#292b31';ctx.fillRect(x-4*scale,y-4*scale,8*scale,8*scale);ctx.strokeStyle=color;ctx.strokeRect(x-4*scale,y-4*scale,8*scale,8*scale);
  }
  ctx.beginPath(); ctx.arc(world.x,world.y,6 * scale,0,Math.PI * 2);
  ctx.fillStyle = '#252631'; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 2 * scale; ctx.stroke();
  ctx.beginPath(); ctx.arc(world.x,world.y,2 * scale,0,Math.PI * 2); ctx.fillStyle = color; ctx.fill();
  if(primary&&(showLabel||boneTools)){
    const label = node.name || node.id;
    ctx.font = `${11 * scale}px sans-serif`; ctx.textBaseline = 'middle';
    const width = ctx.measureText(label).width + 12 * scale;
    ctx.fillStyle = '#20232eee'; ctx.fillRect(world.x + 10 * scale,world.y - 27 * scale,width,19 * scale);
    ctx.fillStyle = color; ctx.fillText(label,world.x + 16 * scale,world.y - 17 * scale);
  }
  ctx.restore();
}

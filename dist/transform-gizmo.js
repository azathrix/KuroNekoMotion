/* Editor-only transform handles. All points are in asset/world coordinates;
 * drawGizmo expects a context already transformed by the viewport. `zoom` is
 * CSS pixels per world unit, so drawing and hit targets keep their screen size.
 *
 * Move uses world axes. Scale uses the transformed local axes in world.matrix.
 * gesture results are TOTAL deltas from pointer-down, not incremental edits:
 * {dx,dy} in world units, rotation in degrees, and positive local sx/sy factors.
 * A host with non-uniformly scaled ancestors can pass an `angle` calculated in
 * parent coordinates; otherwise rotation is measured around the world pivot.
 */
const TAU=Math.PI*2,DEG=180/Math.PI,EPS=1e-8;
const finitePoint=p=>!!p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const normalized=(x,y)=>{const length=Math.hypot(x,y);return length>EPS?{x:x/length,y:y/length}:null;};
const pointAt=(origin,axis,distance)=>({x:origin.x+axis.x*distance,y:origin.y+axis.y*distance});
const distanceToSegment=(p,a,b)=>{
  const dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy;
  const t=l>EPS?clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/l,0,1):0;
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
};
const identity=()=>({dx:0,dy:0,rotation:0,sx:1,sy:1});

export function getGizmo({tool='move',world,zoom=1,locked=false}={}){
  if(locked||!['move','rotate','scale'].includes(tool)||!finitePoint(world)||!Number.isFinite(zoom)||zoom<=0)return null;
  const origin={x:world.x,y:world.y},unit=1/zoom,axisPixels=64;
  let x={x:1,y:0},y={x:0,y:1};
  if(tool==='scale'&&world.matrix){
    const m=world.matrix;
    if(m.length<4||![m[0],m[1],m[2],m[3]].every(Number.isFinite))return null;
    x=normalized(m[0],m[1]);y=normalized(m[2],m[3]);
    if(!x||!y)return null;
  }
  const axes={};
  for(const [name,axis] of [['x',x],['y',y]])axes[name]={...axis,start:pointAt(origin,axis,11*unit),end:pointAt(origin,axis,axisPixels*unit)};
  return {tool,origin,zoom,unit,axes,axisPixels,length:axisPixels*unit,radius:48*unit,center:6*unit,hitPadding:7*unit};
}

export function hitGizmo(gizmo,point){
  if(!gizmo||!finitePoint(point))return null;
  const {tool,origin,axes,center,hitPadding,radius}=gizmo;
  if(tool==='rotate')return Math.abs(Math.hypot(point.x-origin.x,point.y-origin.y)-radius)<=hitPadding?'rotate':null;
  if(Math.abs(point.x-origin.x)<=center+2*gizmo.unit&&Math.abs(point.y-origin.y)<=center+2*gizmo.unit)return 'xy';
  const hits=['x','y'].map(handle=>({handle,distance:distanceToSegment(point,axes[handle].start,axes[handle].end)}))
    .filter(hit=>hit.distance<=hitPadding).sort((a,b)=>a.distance-b.distance);
  return hits[0]?.handle||null;
}

export function drawGizmo(ctx,gizmo,{hover=null,active=null}={}){
  if(!gizmo)return;
  const {tool,origin,axes,unit,radius,center}=gizmo;
  const colors={x:'#df9974',y:'#a6bc87',xy:'#e1b67a',rotate:'#e9ae72'};
  const color=handle=>active===handle||hover===handle?'#ffda9b':colors[handle];
  const line=(from,to,stroke,width)=>{
    ctx.beginPath();ctx.moveTo(from.x,from.y);ctx.lineTo(to.x,to.y);ctx.strokeStyle=stroke;ctx.lineWidth=width*unit;ctx.stroke();
  };
  ctx.save();ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.shadowBlur=0;ctx.lineCap='round';ctx.lineJoin='round';ctx.setLineDash([]);
  if(tool==='rotate'){
    ctx.beginPath();ctx.arc(origin.x,origin.y,radius,0,TAU);ctx.strokeStyle='#161719d9';ctx.lineWidth=4.5*unit;ctx.stroke();
    ctx.strokeStyle=color('rotate');ctx.lineWidth=(active==='rotate'||hover==='rotate'?2.3:1.6)*unit;ctx.stroke();
    for(let n=0;n<4;n++){
      const axis={x:Math.cos(n*Math.PI/2),y:Math.sin(n*Math.PI/2)};
      line(pointAt(origin,axis,radius-3*unit),pointAt(origin,axis,radius+3*unit),color('rotate'),1.2);
    }
    ctx.beginPath();ctx.arc(origin.x,origin.y,2.5*unit,0,TAU);ctx.fillStyle=color('rotate');ctx.fill();
  }else{
    for(const handle of ['x','y']){
      const axis=axes[handle],end=axis.end,c=color(handle);
      line(axis.start,end,'#161719e6',4.5);line(axis.start,end,c,active===handle||hover===handle?2.5:1.7);
      if(tool==='move'){
        const base=pointAt(end,axis,-8*unit),side={x:-axis.y*4.5*unit,y:axis.x*4.5*unit};
        ctx.beginPath();ctx.moveTo(end.x+axis.x*2*unit,end.y+axis.y*2*unit);ctx.lineTo(base.x+side.x,base.y+side.y);ctx.lineTo(base.x-side.x,base.y-side.y);ctx.closePath();
        ctx.fillStyle=c;ctx.strokeStyle='#161719';ctx.lineWidth=unit;ctx.stroke();ctx.fill();
      }else{
        ctx.fillStyle='#242322';ctx.fillRect(end.x-4*unit,end.y-4*unit,8*unit,8*unit);
        ctx.strokeStyle=c;ctx.lineWidth=1.8*unit;ctx.strokeRect(end.x-4*unit,end.y-4*unit,8*unit,8*unit);
      }
      const label=pointAt(end,axis,13*unit);
      ctx.font=`${10*unit}px sans-serif`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineWidth=3*unit;ctx.strokeStyle='#171717';ctx.strokeText(handle.toUpperCase(),label.x,label.y);ctx.fillStyle=c;ctx.fillText(handle.toUpperCase(),label.x,label.y);
    }
    ctx.fillStyle=active==='xy'||hover==='xy'?'#5b4631':'#292725';ctx.fillRect(origin.x-center,origin.y-center,center*2,center*2);
    ctx.strokeStyle=color('xy');ctx.lineWidth=1.3*unit;ctx.strokeRect(origin.x-center,origin.y-center,center*2,center*2);
    if(tool==='scale'){
      const d=2.5*unit;line({x:origin.x-d,y:origin.y+d},{x:origin.x+d,y:origin.y-d},color('xy'),1.2);
    }
  }
  ctx.restore();
}

export function gizmoGesture(gizmo,handle,start,current,options={}){
  const result=identity();
  if(!gizmo||!finitePoint(start)||!finitePoint(current))return result;
  const {snap=false,moveStep=10,angleStep=15,scaleStep=.1,fine=false,constrain=false,previousRotation,angle}=options;
  const sensitivity=fine ? .1 : 1,dx=(current.x-start.x)*sensitivity,dy=(current.y-start.y)*sensitivity;
  const quantize=(n,step)=>snap&&Number.isFinite(step)&&step>0?Math.round(n/step)*step:n;
  if(gizmo.tool==='move'&&['x','y','xy'].includes(handle)){
    result.dx=handle==='y'?0:dx;result.dy=handle==='x'?0:dy;
    if(handle==='xy'&&constrain){if(Math.abs(dx)>=Math.abs(dy))result.dy=0;else result.dx=0;}
    result.dx=quantize(result.dx,moveStep);result.dy=quantize(result.dy,moveStep);
  }else if(gizmo.tool==='rotate'&&handle==='rotate'){
    let degrees;
    if(Number.isFinite(angle))degrees=angle;
    else{
      const origin=gizmo.origin;
      if(Math.hypot(start.x-origin.x,start.y-origin.y)<EPS||Math.hypot(current.x-origin.x,current.y-origin.y)<EPS)return result;
      degrees=(Math.atan2(current.y-origin.y,current.x-origin.x)-Math.atan2(start.y-origin.y,start.x-origin.x))*DEG;
    }
    degrees=((degrees+180)%360+360)%360-180;
    if(Number.isFinite(previousRotation))degrees+=Math.round((previousRotation/sensitivity-degrees)/360)*360;
    result.rotation=quantize(degrees*sensitivity,angleStep);
  }else if(gizmo.tool==='scale'&&['x','y','xy'].includes(handle)){
    let factor;
    if(handle==='xy')factor=Math.exp(clamp((dx-dy)*gizmo.zoom/160,-20,20));
    else{const axis=gizmo.axes[handle];factor=1+(dx*axis.x+dy*axis.y)*gizmo.zoom/gizmo.axisPixels;}
    factor=clamp(quantize(factor,scaleStep),.001,100);
    if(handle!=='y')result.sx=factor;
    if(handle!=='x')result.sy=factor;
  }
  return result;
}

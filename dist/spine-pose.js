// Import-time pose solver. All math in this module is Y-up. The editor only
// sees baked deltas, in the ordinary Y-down coordinate system of its canvas.
import {transformPoint,inverseMatrix} from './engine.js';

const rad=Math.PI/180;
const turn=a=>a-360*Math.floor((a+180)/360);
const f=Math.fround;
// Bone transform constraints in 3.6 use a rational approximation to atan2.
// IK, in contrast, uses the exact angle. Long offset attachments amplify this.
function direction(x,y){
  if(!x&&!y)return 0;
  const steep=Math.abs(y)>=Math.abs(x),r=steep?x/y:y/x;
  const a=r/(1+.28*r*r)/rad;
  return steep?Math.sign(y)*90-a:x<0?(y<0?-180:180)+a:a;
}
const determinant=([a,b,c,d])=>a*d-b*c;
const map=(m,x,y)=>transformPoint(m,{x,y});
const identity=[1,0,0,1,0,0];
const atan=m=>direction(m[0],m[1]);

// Match the angular resolution of 3.6 pose sampling. Tiny changes to the
// reach of a straightened limb can otherwise flip the elbow near full reach.
const steps=16384;
const sine=Float32Array.from({length:steps},(_,i)=>Math.sin(f((i+.5)*f(2*Math.PI)/steps)));
for(let i=0;i<4;i++)sine[i*steps/4]=Math.sin(f(i*Math.PI/2));
const sin=a=>sine[Math.trunc(f(a*(steps/360)))&(steps-1)];
const cos=a=>sin(f(a+90));

function world(bone,values,parent){
  let [rotation,x,y,sx,sy,hx,hy]=values;
  const {x:wx,y:wy}=map(parent,x,y);
  let [a,b,c,d]=parent;
  if(bone.mode===1){a=d=1;b=c=0;}
  if(bone.mode===2){
    // Strip the parent's rotation and reflection while retaining stretch.
    const len=a*a+b*b,ratio=len>1e-8?Math.abs(a*d-b*c)/len:0;
    rotation-=len>1e-8?direction(a,b):direction(d,-c);
    if(len>1e-8){c=-b*ratio;d=a*ratio;}
  }
  if(bone.mode===3||bone.mode===4){
    const ux=a*cos(rotation)+c*sin(rotation),uy=b*cos(rotation)+d*sin(rotation);
    const length=Math.hypot(ux,uy)||1;
    const sign=bone.mode===3&&determinant(parent)<0?-1:1;
    a=ux/length;b=uy/length;
    const normal=direction(a,b)+90;
    c=sign*cos(normal);d=sign*sin(normal);rotation=0;
  }
  const ax=f(rotation+hx),ay=f(rotation+90+hy);
  const u=f(sx*cos(ax)),v=f(sx*sin(ax)),r=f(sy*cos(ay)),s=f(sy*sin(ay));
  return [f(f(a*u)+f(c*v)),f(f(b*u)+f(d*v)),f(f(a*r)+f(c*s)),f(f(b*r)+f(d*s)),f(wx),f(wy)];
}

// Solve the triangle in the space above the first joint. With unequal scales
// the second endpoint sweeps an ellipse. Intersect it with the reach circle.
function elbow(px,py,rx,ry,distance,bend){
  const l=Math.hypot(px,py);
  if(Math.abs(rx-ry)<1e-4){
    const cosAngle=(distance*distance-l*l-rx*rx)/(2*l*rx||1);
    const angle=bend*Math.acos(Math.max(-1,Math.min(1,cosAngle)));
    return [angle+Math.atan2(py,px),Math.atan2(py,px)+Math.atan2(rx*Math.sin(angle),l+rx*Math.cos(angle))];
  }
  const a=rx*rx-ry*ry,b=2*px*rx,c=px*px+ry*ry-distance*distance;
  const root=Math.sqrt(Math.max(0,b*b-4*a*c));
  let best=Infinity,pick=0;
  for(const v of [1,-1,(-b+root)/(2*a),(-b-root)/(2*a)]){
    if(Math.abs(v)>1)continue;
    const error=Math.abs((a*v+b)*v+c);
    if(error<best){best=error;pick=v;}
  }
  const angle=bend*Math.acos(pick);
  return [angle,Math.atan2(ry*Math.sin(angle),px+rx*pick)];
}

function applyIK(constraint,params,rig,local,get,put){
  const [mix,bend]=params;if(!mix)return;
  const [upper,lower]=constraint.chain;
  const target=get(constraint.target),parent=get(rig.bones[upper].parent);
  if(Math.abs(determinant(parent))<1e-9)return;
  const goal=map(inverseMatrix(parent),target[4],target[5]);
  const u=local[upper].slice();
  const dx=goal.x-u[1],dy=goal.y-u[2],heading=Math.atan2(dy,dx)/rad;
  if(lower==null){
    u[0]+=turn(heading-u[0]-u[5]+(u[3]<0?180:0))*mix;
    put(upper,world(rig.bones[upper],u,parent));return;
  }
  const l=local[lower].slice();
  const sx=Math.abs(u[3]),sy=Math.abs(u[4]),length=rig.bones[lower].length*Math.abs(l[3]);
  if(Math.abs(sx-sy)>=1e-4)l[2]=0;
  const sign=u[3]*u[4]<0?-1:1;
  const [joint,base]=elbow(l[1]*sx,l[2]*sy*sign,length*sx,length*sy,Math.hypot(dx,dy),bend);
  const a=heading-base/rad+(u[3]<0?180:0);
  // joint already includes the off-axis angle of the child's local origin.
  const b=sign*(joint/rad-l[5])+(l[3]<0?180:0);
  u[0]+=turn(a-u[0])*mix;u[5]=u[6]=0;
  l[0]+=turn(b-l[0])*mix;
  const m=world(rig.bones[upper],u,parent);
  put(upper,m);put(lower,world(rig.bones[lower],l,m));
}

function applyTransform(c,params,rig,local,get,put){
  const [rot,pos,scale,skew]=params;
  if(!params.some(Boolean))return;
  const [angle,x,y,sx,sy,shear]=c.offset,rel=c.relative,target=get(c.target);
  const offset=map(target,x,y),sign=determinant(target)<0?-1:1;
  for(const id of c.chain){
    if(c.local){
      const v=local[id].slice(),t=local[c.target];
      v[0]+=rot*turn(t[0]+angle-(rel?0:v[0]));
      v[1]+=pos*(t[1]+x-(rel?0:v[1]));v[2]+=pos*(t[2]+y-(rel?0:v[2]));
      v[3]+=scale*(t[3]+sx-(rel?1:v[3]))*(rel?v[3]:1);
      v[4]+=scale*(t[4]+sy-(rel?1:v[4]))*(rel?v[4]:1);
      v[6]+=skew*turn(t[6]+shear-(rel?0:v[6]));
      put(id,world(rig.bones[id],v,get(rig.bones[id].parent)));continue;
    }
    const m=get(id).slice();
    if(rot){
      const r=turn(atan(target)+sign*angle-(rel?0:atan(m)))*rot;
      const cs=cos(r),sn=sin(r);
      for(const j of [0,2]){
        const a=m[j],b=m[j+1];m[j]=a*cs-b*sn;m[j+1]=a*sn+b*cs;
      }
    }
    if(pos){m[4]+=pos*(offset.x-(rel?0:m[4]));m[5]+=pos*(offset.y-(rel?0:m[5]));}
    if(scale)for(const j of [0,2]){
      const size=Math.hypot(m[j],m[j+1]);if(size<1e-8)continue;
      const ratio=Math.hypot(target[j],target[j+1])+(j?sy:sx);
      const factor=1+scale*((rel?ratio:ratio/size)-1);
      m[j]*=factor;m[j+1]*=factor;
    }
    if(skew){
      const axis=direction(m[2],m[3]),length=Math.hypot(m[2],m[3]);
      const delta=direction(target[2],target[3])-atan(target)-(rel?90:axis-atan(m));
      const r=axis+skew*turn(delta+sign*shear);
      m[2]=length*cos(r);m[3]=length*sin(r);
    }
    put(id,m);
  }
}

function pathPoints(path,offsets,owner,get){
  const points=[];
  if(!path.bones){
    const m=get(owner),xy=offsets||path.vertices;
    for(let i=0;i<xy.length;i+=2){
      const axis=j=>f(f(f(m[j]*xy[i])+f(m[j+2]*xy[i+1]))+m[j+4]);
      points.push({x:axis(0),y:axis(1)});
    }
  }else{
    let j=0,d=0;
    for(let i=0;i<path.bones.length;){
      const count=path.bones[i++];let x=0,y=0;
      for(let n=0;n<count;n++){
        const m=get(path.bones[i++]);
        const point=map(m,path.vertices[j]+(offsets?.[d]??0),path.vertices[j+1]+(offsets?.[d+1]??0));
        x+=point.x*path.vertices[j+2];y+=point.y*path.vertices[j+2];j+=3;d+=2;
      }
      points.push({x,y});
    }
  }
  // First and last points are external handles on an open path. On a loop
  // the incoming handle of the first knot belongs to the last cubic.
  if(points.length<6||points.length%3)throw Error(`路径「${path.name}」的控制点无效。`);
  return path.closed?[...points.slice(1),points[0],points[1]]:points.slice(1,-1);
}

function cubic(points,i,t){
  const a=points[i],b=points[i+1],c=points[i+2],d=points[i+3],u=1-t;
  const component=k=>u*u*u*a[k]+3*u*t*(u*b[k]+t*c[k])+t*t*t*d[k];
  const slope=k=>u*u*(b[k]-a[k])+2*u*t*(c[k]-b[k])+t*t*(d[k]-c[k]);
  return {x:component('x'),y:component('y'),angle:Math.atan2(slope('y'),slope('x'))/rad};
}
// At a knot, 3.6 measures the tangent a tiny step into the curve in float32.
// The rounded difference matters for small paths far from the origin.
function pathStart(points,i){
  const t=f(1e-5),u=f(1-t),p=f(u*u),q=f(t*t),v=f(t*u);
  const blend=weights=>['x','y'].map(k=>weights.reduce((total,w,j)=>f(total+f(points[i+j][k]*w)),0));
  const [x,y]=blend([f(u*p),f(u*f(3*v)),f(t*f(3*v)),f(t*q)]);
  const [hx,hy]=blend([p,2*v,q]);
  return {x,y,angle:Math.atan2(y-hy,x-hx)/rad};
}
function arcTable(points,i,count){
  const table=[0];let previous=points[i];
  for(let k=1;k<=count;k++){
    const p=cubic(points,i,k/count);
    table.push(table[k-1]+Math.hypot(p.x-previous.x,p.y-previous.y));previous=p;
  }
  return table;
}
function applyPath(c,params,rig,get,put,path,offsets){
  const [position,spacing,rotation,translation]=params;
  if(path?.kind!==4||!rotation&&!translation)return;
  const owner=rig.slots[c.target].bone,points=pathPoints(path,offsets.get(path),owner,get);
  const curves=(points.length-1)/3,ends=[0],tables=[];
  for(let i=0;i<curves;i++){
    const length=path.constantSpeed?ends[i]+arcTable(points,i*3,4).at(-1):path.lengths?.[i];
    if(!Number.isFinite(length))throw Error(`路径「${path.name}」缺少有效长度。`);
    ends.push(length);
  }
  const total=ends.at(-1);if(total<1e-7)return;
  function at(distance){
    if(path.closed)distance=((distance%total)+total)%total;
    if(distance<0||distance>total){
      const last=distance>0,p=cubic(points,last?points.length-4:0,last?1:0),extra=distance-(last?total:0);
      return {x:p.x+extra*cos(p.angle),y:p.y+extra*sin(p.angle),angle:p.angle};
    }
    let i=0;while(i+1<curves&&distance>ends[i+1])i++;
    let t=(distance-ends[i])/(ends[i+1]-ends[i]||1);
    if(path.constantSpeed){
      const table=tables[i]??=arcTable(points,i*3,10),length=t*table[10];
      let j=0;while(j<9&&length>table[j+1])j++;
      t=(j+(length-table[j])/(table[j+1]-table[j]||1))/10;
    }
    return t<1e-5?pathStart(points,i*3):cubic(points,i*3,t);
  }
  let distance=position*(c.positionMode?total:1),point=at(distance);
  const offset=c.rotation*(determinant(get(owner))<0?-1:1);
  const chain=c.chain.map(id=>get(id).slice());
  for(let i=0;i<c.chain.length;i++){
    const id=c.chain[i],m=chain[i],length=rig.bones[id].length,scale=Math.hypot(m[0],m[1]);
    const scaled=c.spacingMode===0||c.rotateMode===2;
    const units=c.spacingMode===2?total:1;
    const gap=scaled&&length<1e-5?0:((c.spacingMode===0?length:0)+spacing)*(scaled?scale:1)*units;
    distance+=gap;
    const next=at(distance),dx=next.x-point.x,dy=next.y-point.y;
    m[4]+=(point.x-m[4])*translation;m[5]+=(point.y-m[5])*translation;
    if(c.rotateMode===2&&length*scale>1e-7){
      const gain=1+rotation*(Math.hypot(dx,dy)/(length*scale)-1);m[0]*=gain;m[1]*=gain;
    }
    const target=c.rotateMode===0?point.angle:gap<1e-5?next.angle:direction(dx,dy);
    const delta=turn(target-atan(m)+offset),angle=delta*rotation;
    if(c.rotateMode===1&&!offset&&rotation){
      const u=cos(delta),v=sin(delta);
      next.x+=rotation*(length*(u*m[0]-v*m[1])-dx);
      next.y+=rotation*(length*(v*m[0]+u*m[1])-dy);
    }
    if(angle){
      const u=cos(angle),v=sin(angle);
      for(const j of [0,2]){const x=m[j],y=m[j+1];m[j]=x*u-y*v;m[j+1]=x*v+y*u;}
    }
    put(id,m);point=next;
  }
}

export function prepareSolver(rig){
  const children=rig.bones.map(()=>[]);
  rig.bones.forEach(({parent},i)=>{if(parent!=null)children[parent].push(i);});
  const sorted=Object.values(rig.constraints).flatMap(group=>group.map((c,i)=>({...c,i}))).sort((a,b)=>a.order-b.order);
  for(const c of sorted){
    if(!c.chain.length||c.type==='ik'&&c.chain.length>2)throw Error(`约束「${c.name}」的骨链无效。`);
  }
  return (local,settings,attachments,offsets)=>{
    const matrices=new Array(local.length);
    function get(i){
      if(i==null)return identity;
      if(matrices[i])return matrices[i];
      const bone=rig.bones[i];
      return matrices[i]=world(bone,local[i],get(bone.parent));
    }
    function put(i,m){
      matrices[i]=m;
      for(const j of children[i])if(matrices[j])put(j,null);
    }
    for(const c of sorted){
      const params=settings[c.type][c.i];
      if(c.type==='path')applyPath(c,params,rig,get,put,attachments[c.target],offsets);
      else if(c.type==='ik')applyIK(c,params,rig,local,get,put);
      else applyTransform(c,params,rig,local,get,put);
    }
    for(let i=0;i<local.length;i++)get(i);
    return matrices;
  };
}

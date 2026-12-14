import test from 'node:test';
import assert from 'node:assert/strict';
import {addImageNode,newAsset} from '../dist/asset-model.js';
import {editableSurface,splitFace,dissolvePoint,movePoint,brushSurface,paintInfluence} from '../dist/mesh-editor.js';
import {getLayerVertices,validateProject} from '../dist/engine.js';
import {deformDraft,writeDeform} from '../dist/mesh-editor.js';
import {addNode} from '../dist/asset-model.js';
import {recordCostume,layerDepth,wardrobeFrame} from '../dist/mesh-motion.js';
import {samplePose} from '../dist/engine.js';
import {renderCharacter} from '../dist/engine.js';
import {createCanvas} from '@napi-rs/canvas';

function fixture(){
  const p=newAsset('generic','网格',300,300,'',{rootKind:'group'});
  const n=addImageNode(p,'root',{name:'布',width:120,height:80,src:'cloth.png'},100,70,1),l=p.layers[0];
  l.rotation=22;n.setupTransform={sx:1.4,rotation:10};
  return {p,n,l};
}
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,`${x} != ${y}`);
test('animated material shades only the attachment, including UV dissolution on a free mesh',()=>{
  const {p,n,l}=fixture(),a=p.animations[0];l.rotation=0;delete n.setupTransform;
  const texture=createCanvas(120,80),g=texture.getContext('2d');g.fillStyle='#ff0000';g.fillRect(0,0,120,80);
  a.materials={[l.id]:[{time:0,values:[1,1,1,0,0,0]},{time:1,values:[1,1,1,0,1,0]},{time:1.5,values:[1,1,1,0,1,1]}]};
  const at=t=>{const ctx=createCanvas(300,300).getContext('2d');renderCharacter(ctx,p,samplePose(p,a,t),null,{textureImages:{[l.texture]:texture}});return [...ctx.getImageData(100,70,1,1).data];};
  assert.deepEqual(at(.5),[255,128,128,255]);l.surface=editableSurface(p,l.id);assert.deepEqual(at(1),[255,255,255,255]);assert.equal(at(1.5)[3],0);
  assert.deepEqual(validateProject(p),[]);
});
test('costume keys switch mutually exclusive slots without changing events or bind state',()=>{
  const {p,l}=fixture(),a=p.animations[0];l.surface=editableSurface(p,l.id);
  const alt=structuredClone(l);alt.id='alt';alt.surface.active=false;p.layers.push(alt);
  p.appearances.alt={name:'替换'};const events=structuredClone(a.events);
  recordCostume(a,.5,{appearance:'alt',layers:{alt:{show:true,z:9}}});assert.ok(validateProject(p).length);
  recordCostume(a,.5,{appearance:'alt',layers:{alt:{show:true,z:9},[l.id]:{show:false}}});
  const pose=samplePose(p,a,.5);assert.equal(pose[wardrobeFrame].appearance,'alt');
  assert.equal(layerDepth(alt,samplePose(p,a,.499)),null);assert.equal(layerDepth(alt,pose),9);assert.equal(layerDepth(l,pose),null);
  assert.deepEqual(a.events,events);assert.equal(alt.surface.active,false);assert.deepEqual(validateProject(p),[]);
});
test('dragged vertex follows the pointer exactly across mixed rotated axes and at half frames',()=>{
  const {p,n,l}=fixture(),a=p.animations[0],s=l.surface=editableSurface(p,l.id);
  const elbow=addNode(p,'bone','root','肘','elbow',40,70);
  elbow.setupTransform={rotation:65,sx:1.2,sy:.5};paintInfluence(s.weights[1],elbow.id,.7);
  const d=deformDraft(p,l,a,0),before=d.points();writeDeform(a,l.id,0,d.values);
  d.begin(1)(34,-11);writeDeform(a,l.id,1,d.values);
  for(const t of [0,.5,1]){
    const pts=deformDraft(p,l,a,t).points();near(pts[1].x,before[1].x+34*t);near(pts[1].y,before[1].y-11*t);near(pts[2].x,before[2].x);
  }
  assert.deepEqual(validateProject(p),[]);writeDeform(a,l.id,1,null);assert.equal(a.meshMotion.deform[l.id].length,1);
});
test('the brush preserves bind coordinates and deform layout while redistributing weight',()=>{
  const {p,l}=fixture(),s=editableSurface(p,l.id),i=splitFace(s,{x:.8,y:.1});
  assert.equal(brushSurface(s,'elbow',s.uv[i],12,.75,false),1);
  const row=s.weights[i];near(row[0].weight,.25);near(row[1].x,row[0].x);
  assert.equal(paintInfluence(row,'arm',.5,true),false);
  paintInfluence(row,'root',1,true);assert.equal(row.length,2);near(row[1].weight,0);
  paintInfluence(row,'root',.3,true);near(row[1].weight,.7);
  brushSurface(s,'elbow',s.uv[i],20,1,true,true);near(row[1].weight,.175);
});
test('cutting a rigid attachment into indexed faces preserves its animated corners under slot transforms',()=>{
  const {p,n,l}=fixture(),pose={root:{sx:.8,rotation:19},[n.id]:{x:15,rotation:23}};
  const before=getLayerVertices(p,pose,l),s=l.surface=editableSurface(p,l.id);
  const i=splitFace(s,{x:.7,y:.4});assert.equal(i,4);assert.equal(s.triangles.length,4);
  const after=getLayerVertices(p,pose,l);
  for(const f of ['x','y']){
    before.forEach((v,i)=>near(after[i][f],v[f]));
    near(after[i][f],.3*before[0][f]+.3*before[1][f]+.4*before[2][f]);
  }
  assert.throws(()=>movePoint(s,i,{x:.2,y:.9}),/折叠/);
  movePoint(s,i,{x:.8,y:.35});near(s.weights[i][0].x,96);
  dissolvePoint(s,i);assert.equal(s.uv.length,4);assert.deepEqual(validateProject(p),[]);
  l.locked=true;assert.throws(()=>editableSurface(p,l.id),/编辑/);
});

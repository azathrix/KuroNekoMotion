import test from 'node:test';
import assert from 'node:assert/strict';
import {addImageNode,newAsset} from '../dist/asset-model.js';
import {editableSurface,splitFace,dissolvePoint,movePoint,brushSurface,paintInfluence} from '../dist/mesh-editor.js';
import {getLayerVertices,validateProject} from '../dist/engine.js';

function fixture(){
  const p=newAsset('generic','网格',300,300,'',{rootKind:'group'});
  const n=addImageNode(p,'root',{name:'布',width:120,height:80,src:'cloth.png'},100,70,1),l=p.layers[0];
  l.rotation=22;n.setupTransform={sx:1.4,rotation:10};
  return {p,n,l};
}
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,`${x} != ${y}`);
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

import test from 'node:test';
import assert from 'node:assert/strict';
import {addNode,newPreset} from '../dist/asset-model.js';
import {commonNodeTransforms,writeMultiTransformDraft} from '../dist/multi-inspector.js';
import {getNodeLocalTransform} from '../dist/node-transform.js';

function fixture(){
  const p=newPreset('generic','多选检查器',512,512,null,{rootKind:'group',rootOrigin:{x:0,y:0}});
  addNode(p,'sprite','root','甲图','left',10,20);
  addNode(p,'sprite','root','乙图','right',40,20);
  addNode(p,'node','root','逻辑节点','logic',0,0);
  return p;
}

const values=(p,ids,options)=>Object.fromEntries(commonNodeTransforms(p,ids,options).map(entry=>[entry.key,entry]));

test('common transforms distinguish mixed X from shared Y and exclude non-spatial selections',()=>{
  const p=fixture(),fields=values(p,['left','right']);
  assert.deepEqual([fields.x.mixed,fields.x.value],[true,null]);
  assert.deepEqual([fields.y.mixed,fields.y.value],[false,20]);
  assert.equal(fields.sx.value,100);
  assert.deepEqual(commonNodeTransforms(p,['left','right','logic']),[]);
  assert.deepEqual(commonNodeTransforms(p,['left','right','nonexistent']),[]);
});

test('preview can turn different setup coordinates into common visible values',()=>{
  const p=fixture(),fields=values(p,['left','right'],{displayPose:{left:{x:30,opacity:.5},right:{opacity:.5}}});
  assert.deepEqual([fields.x.mixed,fields.x.value],[false,40]);
  assert.equal(fields.opacity.value,50);
});

test('batch setup edit changes the designated parent-space field only',()=>{
  const p=fixture(),ids=['left','right'];
  p.animations[0].tracks={left:[{time:0,x:18,rotation:21,channels:['x','rotation']}],right:[{time:.5,y:23}]};
  const tracks=structuredClone(p.animations[0].tracks);
  const prior=ids.map(id=>getNodeLocalTransform(p,id));
  writeMultiTransformDraft(p,ids,'x',143);
  assert.deepEqual(ids.map(id=>getNodeLocalTransform(p,id)),prior.map(value=>({...value,x:143})));
  assert.deepEqual(p.animations[0].tracks,tracks);
});

test('a locked selected descendant or locked ancestor prevents the whole setup edit',()=>{
  const p=fixture();
  const parent=addNode(p,'group','root','锁住的组','locked_parent',0,0);
  const child=addNode(p,'sprite',parent.id,'选中的子节点','child',5,12);
  for(const locked of [child,parent]){
    locked.locked=true;
    const snapshot=structuredClone(p);
    assert.throws(()=>writeMultiTransformDraft(p,['left',child.id],'x',90),/选中的子节点.*锁定/);
    assert.deepEqual(p,snapshot);
    locked.locked=false;
  }
  child.locked=true;
  assert.throws(()=>writeMultiTransformDraft(p,[parent.id,child.id],'x',90),/选中的子节点.*锁定/);
  assert.equal(getNodeLocalTransform(p,parent.id).x,0);
});

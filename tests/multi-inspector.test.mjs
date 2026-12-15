import test from 'node:test';
import assert from 'node:assert/strict';
import {addNode,newPreset} from '../dist/asset-model.js';
import {commonNodeTransforms} from '../dist/multi-inspector.js';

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

import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveInspectorImage} from '../dist/image-desk.js';
import {imageFrame} from '../dist/image-tracks.js';
import {surfaceFrame,wardrobeFrame} from '../dist/mesh-motion.js';

function fixture(){
  const layer={id:'sleeve',texture:'ink',x:10,y:20,width:70,height:55,rect:{x:3,y:8,width:42,height:36}};
  const textures=Object.fromEntries(['ink','linen','silk','gold'].map(name=>[name,{name,width:100,height:120}]));
  const appearances={normal:{texture:'ink'},formal:{texture:'linen'}};
  return {layer,doc:{textures,appearance:'normal',appearances,layers:[layer],bones:[{id:'root'}]}};
}

test('current image follows appearance, action swap and discrete keys with identical crop and display dimensions',()=>{
  const {doc,layer}=fixture();
  const first={time:1,texture:'silk',textureOverrides:{formal:'gold'},rect:{x:2,y:5,width:32,height:24},x:4,width:44,height:48};
  const second={time:2,texture:'linen'};
  const action={layerSwaps:{sleeve:{texture:'silk'}},wardrobe:[{time:.5,appearance:'formal'}],imageTracks:{sleeve:[first,second]}};
  const original=structuredClone({doc,action});
  const expectFrame=(time,textureId,rect,size)=>{
    const result=resolveInspectorImage(doc,layer,{action,time,preview:true});
    assert.equal(result.textureId,textureId);
    assert.deepEqual(result.frame.rect,rect);
    assert.deepEqual([result.frame.width,result.frame.height],size);
  };
  expectFrame(.99,'silk',layer.rect,[70,55]);
  expectFrame(1,'gold',first.rect,[44,48]);
  expectFrame(1.99,'gold',first.rect,[44,48]);
  expectFrame(2,'linen',{x:0,y:0,width:100,height:120},[70,55]);
  assert.equal(resolveInspectorImage(doc,layer,{action,time:1}).textureId,'ink');
  assert.deepEqual({doc,action},original);
});

test('linked preview resolves remapped textures and scoped appearance from the displayed pose',()=>{
  const {doc,layer}=fixture();
  doc.bones.push({id:'linked',parent:'root',preset:{appearance:'normal',appearances:doc.appearances}});
  Object.assign(layer,{instanceOwner:'linked',appearanceRoot:'linked'});
  const key={time:.25,texture:'ink',textureOverrides:{formal:'gold'}};
  const pose={
    [wardrobeFrame]:{appearance:'normal'},
    [surfaceFrame]:{linked:new Map([[layer.id,{appearance:'formal',texture:'silk',visible:true}]])},
    [imageFrame]:new Map([[layer.id,key]])
  };
  const frame=resolveInspectorImage(doc,layer,{preview:true,displayed:{renderProject:doc,pose}});
  assert.equal(frame.key,key);
  assert.equal(frame.textureId,'gold');
  assert.equal(frame.context.id,'formal');
  const withoutKey=resolveInspectorImage(doc,layer,{preview:true,displayed:{renderProject:doc,pose:{[surfaceFrame]:pose[surfaceFrame]}}});
  assert.equal(withoutKey.textureId,'silk');
});

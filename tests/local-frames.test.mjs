import test from 'node:test';
import assert from 'node:assert/strict';
import {actionMatches} from '../dist/action-search.js';

test('search uses live draft and tab order, keeping subframe event times',()=>{
  const scene={name:'动作',animations:[{id:'Walk01',name:'走路',events:[{name:'step',time:.501},{name:'step',time:.5}]}]};
  const workspace={assets:{},openTabIds:['a','b'],activeDocumentId:'a',documents:{a:{scene:null},b:{scene}}};
  for(const term of ['walk01','走路'])assert.equal(actionMatches(workspace,scene,term).length,1);
  const hits=actionMatches(workspace,scene,'STEP',true);
  assert.deepEqual(hits.map(h=>[h.documentId,h.time]),[['a',.5],['a',.501],['b',.5],['b',.501]]);
  assert.equal(scene.animations[0].events[0].time,.501);
});

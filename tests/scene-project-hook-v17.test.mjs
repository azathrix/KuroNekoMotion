import test from 'node:test';
import assert from 'node:assert/strict';
import {newAsset,addImageNode} from '../dist/asset-model.js';
import {addSceneResource,instantiateScene} from '../dist/scene-model.js';
import {createSceneDesk} from '../dist/scene-desk.js';

test('source editing from the scene desk API and its inspector button both delegate to the project document hook',async()=>{
  const source=newAsset('character','Hero',100,100,undefined,{rootKind:'group'});
  addImageNode(source,'root',{src:'data:image/png;base64,art',width:20,height:30,name:'Art'},50,50);
  const parent=newAsset('scene','Room',400,300),resourceId=addSceneResource(parent,source,{id:'hero'});
  const instanceId=instantiateScene(parent,resourceId,{parent:'root',x:200,y:150});
  const child=parent.bones.find(node=>node.instanceOwner===instanceId),before=structuredClone(parent),calls=[],handlers=new Map();
  assert.ok(child);
  const unreachable=()=>assert.fail('Project source editing must not enter the old nested-navigation or draft workflow.');
  const desk=createSceneDesk({project:()=>parent,state:{selected:child.id},
    openProjectSource:async id=>{calls.push(id);return 'opened-project-document';},
    stop:unreachable,modal:unreachable,replaceProject:unreachable,captureContext:unreachable,
    sceneDraftStorage:{load:unreachable,save:unreachable,remove:unreachable}});
  assert.equal(await desk.openSource(resourceId),'opened-project-document');
  const openControl={addEventListener(type,handler){handlers.set(type,handler);}};
  desk.bindPanel({querySelector:selector=>selector==='#sc-open-source'?openControl:null},child);
  assert.equal(typeof handlers.get('click'),'function');
  assert.equal(await handlers.get('click')(),'opened-project-document');
  assert.deepEqual(calls,[resourceId,resourceId]);assert.deepEqual(parent,before);assert.deepEqual(desk.captureNavigation(),[]);
});

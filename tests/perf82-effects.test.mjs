import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {sampleEffects,samplePose} from '../dist/engine.js';
import {slashDemo} from '../dist/fx-presets.js';

test('effect history agrees with full pose evaluation on seek, reverse, stop and loop',t=>{
  const original=globalThis.document;
  globalThis.document={createElement:()=>createCanvas(1,1)};
  t.after(()=>{globalThis.document=original;});
  const scene=slashDemo(),clip=scene.animations[0];
  const parent=scene.bones.find(b=>b.id==='swing');
  parent.setupTransform={rotation:25,x:7,y:1,sx:.8,sy:1.2};
  clip.tracks.swing[1].channels=['rotation'];
  const emitter=scene.bones.find(b=>b.kind==='emitter');
  emitter.emitter.particleTrail={samples:7,width:4,life:.18};
  for(const time of [.25,.49,.57,.75,.49,.49,2.32]){
    const options={effectSeed:377,effectEmissionEnd:.52,effectTransformAt:t=>[1,0,0,1,t*5,0]};
    const full=sampleEffects(scene,clip,time,{...options,effectPoseAt:t=>samplePose(scene,clip,t)});
    assert.deepEqual(sampleEffects(scene,clip,time,options),full);
  }
  parent.hidden=true;
  assert.deepEqual(sampleEffects(scene,clip,.49),sampleEffects(scene,clip,.49,{effectPoseAt:t=>samplePose(scene,clip,t)}));
});

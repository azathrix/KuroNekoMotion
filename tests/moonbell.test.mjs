import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadImage} from '@napi-rs/canvas';
import {computeBoneMatrices,exportRuntime,getBoneWorld,sampleEffects,samplePose,validateProject} from '../dist/engine.js';
import {getSceneBindPose,flattenScene} from '../dist/scene-model.js';
import {splitMoonbell,templateFiles} from '../dist/moonbell.js';

const file=path=>new URL('../'+path,import.meta.url);
const read=path=>readFileSync(file(path),'utf8').replaceAll('\r\n','\n');
const doc=JSON.parse(read('dist/assets/moonbell/project.json'));
const colors=pose=>{
  const opacity=Object.create(null);
  computeBoneMatrices(doc,pose,opacity);
  return opacity;
};

test('Moonbell has one fully visible actor and one spirit throughout each clip and in the editor bind view',()=>{
  assert.deepEqual(validateProject(doc),[]);
  function check(pose,when){
    const alpha=colors(pose);
    const visible=texture=>doc.layers.filter(l=>l.texture===texture&&alpha[l.bone]>0).map(l=>l.id);
    for(const id of ['mio','lantern']){
      const cels=visible(id);
      assert.equal(cels.length,1,`${when} ${id} ${cels}`);
      assert.equal(alpha[cels[0]],1,when);
    }
    const cloth=doc.layers.filter(l=>l.id.startsWith('silk')&&alpha[l.bone]>0);
    assert.equal(cloth.length,alpha.cel_idle+alpha.cel_blink,when);
    return visible('mio')[0];
  }
  assert.equal(check(getSceneBindPose(doc),'bind'),'cel_idle');
  const drawings=new Set();
  for(const clip of doc.animations){
    for(let frame=0;frame<=Math.round(clip.duration*60);frame++){
      const cel=check(samplePose(doc,clip,frame/60),`${clip.id} ${frame}`);
      if(clip.id==='showcase')drawings.add(cel);
    }
  }
  assert.equal(drawings.size,24);
});

test('Moonbell hit markers agree with the exposure, flash and spirit, with no early light between hits',()=>{
  const expected={hit_01:'cel_palm',hit_02:'cel_rise',hit_03:'cel_dive'};
  for(const clip of doc.animations.filter(a=>a.events.length)){
    const hits=clip.events.filter(e=>e.name.startsWith('hit_'));
    assert.deepEqual(hits.map(e=>e.name),clip.id.startsWith('attack_')?[clip.id.replace('attack','hit')]:Object.keys(expected));
    for(const {name,time} of hits){
      const pose=samplePose(doc,clip,time),now=colors(pose),before=colors(samplePose(doc,clip,time-1/60));
      assert.equal(now[expected[name]],1,`${clip.id} ${name}`);
      assert.equal(now.cel_hurt,1);
      assert.equal(now.core,1);
      for(const id of ['core','floorGlow','echo','crest'])assert.equal(before[id],0,id);
      const point=getBoneWorld(doc,pose,'target'),flash=getBoneWorld(doc,pose,'core');
      assert.ok(Math.hypot(flash.x-point.x,flash.y-point.y)<1e-6,`${clip.id} ${name} missed the anchor`);
      assert.ok(sampleEffects(doc,clip,time+.02).particles.some(p=>p.node==='sparks'));
    }
    const land=clip.events.find(e=>e.name==='land');
    if(land){
      const pose=samplePose(doc,clip,land.time);
      assert.equal(colors(pose).cel_land,1);
      assert.equal(getBoneWorld(doc,pose,'heel').y,getBoneWorld(doc,{},'heel').y);
    }
  }
});

test('Moonbell atlas regions decode and the standalone Godot files match the editor export',async()=>{
  const portable=structuredClone(doc);
  for(const [id,texture] of Object.entries(portable.textures)){
    const bytes=readFileSync(file('dist/'+texture.src)),im=await loadImage(bytes);
    assert.equal(im.width,texture.width);assert.equal(im.height,texture.height);
    for(const layer of doc.layers.filter(l=>l.texture===id)){
      const {x,y,width,height}=layer.rect;
      assert.ok(x>=0&&y>=0&&x+width<=im.width&&y+height<=im.height,layer.id);
    }
    texture.src='data:image/webp;base64,'+bytes.toString('base64');
  }
  const runtime=exportRuntime(flattenScene(portable)),split=splitMoonbell(runtime);
  for(const [id,source] of Object.entries(split)){
    const actual=JSON.parse(read(`examples/moonbell/${id}.motion.json`));
    assert.ok(JSON.stringify(actual)===JSON.stringify(source),`Regenerate ${id} with node scripts/moonbell/build.mjs`);
    assert.equal(source.bones[0].parent,null);
    if(id!=='mio')assert.ok(source.animations.every(a=>!a.events.length));
  }
  const template=JSON.parse(read('dist/assets/moonbell/duel.json'));
  for(const name of templateFiles)assert.equal(template[name],read('examples/moonbell/'+name));
  assert.equal(read('runtime/godot/motion_player.gd'),read('examples/moonbell/motion_player.gd'));
  runtime.bones.find(b=>b.id==='target').parent='mio';
  assert.throws(()=>splitMoonbell(runtime),/命中点/);
});

test('Godot plays the four standalone Moonbell resources and dispatches hits once',t=>{
  const godot=process.env.GODOT_BIN||'godot';
  const run=spawnSync(godot,['--headless','--path',fileURLToPath(file('examples/moonbell')),'--script',fileURLToPath(file('tests/moonbell.gd')),'--quit-after','500'],{encoding:'utf8',timeout:30000});
  if(run.error?.code==='ENOENT'&&!process.env.GODOT_BIN){t.skip('Godot executable unavailable');return;}
  const log=run.stdout+'\n'+run.stderr;
  assert.equal(run.status,0,log);assert.doesNotMatch(log,/ERROR:/);
  assert.match(log,/Moonbell: .* 0 failed/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {getLayerTriangles,getLayerVertices,getBoneWorld,computeBoneMatrices,samplePose,sampleEffects,validateProject,exportRuntime} from '../dist/engine.js';
import {getSceneBindPose,flattenScene} from '../dist/scene-model.js';
import {splitWindbell,templateFiles} from '../dist/windbell.js';
import {contactError,rebakeContacts} from '../dist/kinematics.js';

const path=p=>fileURLToPath(new URL('../'+p,import.meta.url));
const read=p=>readFileSync(path(p),'utf8').replaceAll('\r\n','\n');
const doc=JSON.parse(read('dist/assets/windbell/project.json'));
const layers=doc.layers.filter(l=>l.texture==='mio');
const skins=layers.filter(l=>l.skin);
const main=doc.animations.find(a=>a.id==='showcase');

test('Windbell keeps the same weighted body visible through every action and blink',()=>{
  assert.deepEqual(validateProject(doc),[]);
  const bind=getSceneBindPose(doc),opacity={};
  computeBoneMatrices(doc,bind,opacity);
  for(const id of ['blink','effects','glow','flash','haze'])assert.equal(opacity[id],0);
  assert.ok(skins.length>=15);
  for(const id of ['forearm_l','shin_r','silk','hair','skirt','train','tassel']){
    const {skin}=skins.find(l=>l.id===id);
    assert.ok(skin.weights.some(w=>w.length>1),id);
  }
  const body=layers.filter(l=>l.id!=='blink');
  for(const l of body)assert.ok(l.height<260&&l.width<320,l.id);
  for(const action of doc.animations){
    const start=samplePose(doc,action,0),end=samplePose(doc,{...action,loop:false},action.duration);
    for(const {id,kind} of doc.bones)if(kind==='bone')assert.deepEqual(end[id],start[id],`join ${action.id} ${id}`);
    for(let frame=0;frame<=Math.round(action.duration*60);frame++){
      const pose=samplePose(doc,action,frame/60);
      computeBoneMatrices(doc,pose,opacity);
      for(const l of body)assert.equal(opacity[l.bone],1,`${action.id} ${frame} ${l.id}`);
    }
  }
  // Rotating only the last bone should deflect the tip without pulling the knot.
  const rest=getLayerVertices(doc,bind,'silk'),edit=getLayerVertices(doc,{silk_end:{rotation:30}},'silk');
  assert.deepEqual(rest[16],edit[16]);
  assert.ok(Math.abs(rest[0].y-edit[0].y)>40);
});

test('Windbell meshes do not turn inside out at full speed or between authored poses',()=>{
  for(let n=0;n<=main.duration*60;n++){
    const pose=samplePose(doc,main,n/60);
    for(const l of skins){
      const v=getLayerVertices(doc,pose,l),area=l.width*l.height/(l.skin.cols*l.skin.rows);
      for(const [i,j,k] of getLayerTriangles(l.skin)){
        const a=v[i],b=v[j],c=v[k],ratio=((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))/area;
        if(!(ratio>.025))assert.fail(`${l.id} frame ${n/2} area ${ratio}`);
      }
    }
  }
});

test('Windbell heel pins survive subframe sampling and an edited hip curve',()=>{
  for(let n=0;n<=main.duration*120;n++){
    for(const {position,rotation} of contactError(doc,main.id,n/120)){
      assert.ok(position<.25&&rotation<.01,`frame ${n/4} drift ${position} twist ${rotation}`);
    }
  }
  const peak=samplePose(doc,'leap',28/30);
  for(const id of ['sole_l','sole_r'])assert.ok(getBoneWorld(doc,peak,id).y<690);
  const copy=structuredClone(doc);
  copy.animations.find(a=>a.id==='idle').tracks.root[2].y+=14;
  const edited=rebakeContacts(copy,'idle');
  for(const error of contactError(edited,'idle',34/30))assert.ok(error.position<.001);
  const fx=sampleEffects(doc,'strike',25/30),palm=getBoneWorld(doc,samplePose(doc,'strike',25/30),'palm_l');
  assert.ok(fx.particles.some(p=>p.node==='spray'&&Math.hypot(p.x-palm.x,p.y-palm.y)<33));
  assert.ok(fx.ribbons.some(r=>r.node==='ribbon_l'));
});

test('Windbell standalone player uses the editor poses, meshes and textures without a stage dependency',()=>{
  assert.equal(read('runtime/godot/motion_player.gd'),read('examples/windbell/motion_player.gd'));
  const template=JSON.parse(read('dist/assets/windbell/demo.json'));
  for(const file of templateFiles)assert.equal(template[file],read('examples/windbell/'+file));
  const portable=structuredClone(doc);
  for(const texture of Object.values(portable.textures)){
    texture.src='data:image/webp;base64,'+readFileSync(path('dist/'+texture.src)).toString('base64');
  }
  const split=splitWindbell(exportRuntime(flattenScene(portable)));
  for(const name of ['mio','terrace']){
    const game=split[name];
    assert.ok(JSON.stringify(game)===read(`examples/windbell/${name}.motion.json`),`rebuild ${name} with node scripts/windbell/build.mjs`);
    assert.equal(game.format,'atelier-motion-runtime');
    assert.deepEqual(validateProject({...game,format:'atelier-motion'}),[]);
    for(const a of game.animations){
      const src=doc.animations.find(s=>s.id===a.id);
      for(const b of game.bones)assert.deepEqual(a.tracks[b.id],src.tracks[b.id]);
      assert.deepEqual(a.events,name==='mio'?src.events:[]);
    }
    if(name==='mio'){
      assert.ok(!game.textures.terrace);
      for(const l of skins)assert.deepEqual(game.layers.find(x=>x.id===l.id).skin,l.skin);
    }
  }
});

test('Windbell interactive export rejects detached sockets, missing clips and cross-player weights',()=>{
  const runtime=exportRuntime(flattenScene(doc));
  const detached=structuredClone(runtime);
  detached.bones.find(b=>b.id==='palm_r').parent='terrace';
  assert.throws(()=>splitWindbell(detached),/palm_r/);
  const missing=structuredClone(runtime);
  missing.animations=missing.animations.filter(a=>a.id!=='leap');
  assert.throws(()=>splitWindbell(missing),/leap/);
  const crossed=structuredClone(runtime);
  crossed.layers.find(l=>l.id==='silk').skin.weights[0]=[{bone:'terrace',weight:1}];
  assert.throws(()=>splitWindbell(crossed),/silk/);
});

test('Godot samples independent Windbell instances and gives world-space cues',t=>{
  const run=spawnSync(process.env.GODOT_BIN||'godot',['--headless','--path',path('examples/windbell'),'--script',path('tests/windbell.gd'),'--quit-after','400'],{encoding:'utf8',timeout:30000});
  if(run.error?.code==='ENOENT'&&!process.env.GODOT_BIN){t.skip('Godot executable unavailable');return;}
  const log=run.stdout+'\n'+run.stderr;
  assert.equal(run.status,0,log);assert.doesNotMatch(log,/ERROR:/);assert.match(log,/Windbell: .* 0 failed/);
});

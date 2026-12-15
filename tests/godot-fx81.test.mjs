import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {nativeCheck,compare} from './helpers/godot-run.mjs';

const player=await readFile(new URL('../runtime/godot/motion_player.gd',import.meta.url));
const transparent='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
const arc={radius:48,thickness:24,angle:145,direction:-90,color:'#ba4a32',cx:7,cy:12,bias:.35,tail:1.2,tip:.55,segments:64,tile:17,reverse:true};
const texture=(width,height,paint)=>{
  const canvas=createCanvas(width,height);
  paint(canvas.getContext('2d'));
  return {src:canvas.toDataURL('image/png'),width,height};
};

function asset(){
  return {format:'atelier-motion-runtime',version:2,renderMode:'layers',canvas:{width:160,height:140},
    bones:[{id:'root',kind:'group',x:64,y:70,tipX:64,tipY:70,preset:{type:'effect'}},{id:'sprite',kind:'sprite',parent:'root',x:64,y:70,tipX:64,tipY:70}],
    textures:{texel:{src:transparent,width:1,height:1}},
    layers:[{id:'cut',bone:'sprite',x:16,y:22,width:96,height:96,texture:'texel',rect:{x:0,y:0,width:1,height:1},fxArc:{...arc}}],
    animations:[{id:'move',duration:1,loop:false,tracks:{sprite:[{time:0,x:0},{time:1,x:12,y:4,rotation:25}]}}]};
}

test('Godot submits a tapered arc strip, retains phase UV under movement and rejects malformed geometry',async t=>{
  const motion=asset(),bad=asset();
  bad.layers[0].fxArc.segments=1;
  await nativeCheck(t,{'motion_player.gd':player,'motion.json':motion,'bad.json':bad},`
func vectors(values):
 var result = []
 for v in values:
  result.append([v.x, v.y])
 return result
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 var layer = p._layer_nodes.cut
 var report = {"initial":vectors(p.get_layer_vertices().cut), "uv":vectors(layer.uv),
  "triangles":layer.polygons.size(), "tiles":layer.material.get_shader_parameter("arc_tiles"),
  "reverse":layer.material.get_shader_parameter("arc_reverse"), "texture_size":vectors([layer.texture.get_size()])[0]}
 assert(p.play_animation("move") == OK)
 p.seek_time(1.0)
 report.final = vectors(p.get_layer_vertices().cut)
 report.final_uv = vectors(layer.uv)
 assert(p.load_asset("res://bad.json") != OK and layer == p._layer_nodes.cut)
 print("RESULT ",JSON.stringify(report))
 p.free()
 quit()
`,result=>{
    const vertices=[],uv=[];
    for(let i=0;i<=arc.segments;i++){
      const t=i/arc.segments,a=(arc.direction+(t-.5)*arc.angle)*Math.PI/180;
      const width=i===0||i===arc.segments?0:Math.min(arc.radius*.98,arc.thickness*Math.sin(Math.PI*t)**(arc.tail+(arc.tip-arc.tail)*t)*(1+arc.bias*(2*t-1)));
      for(const r of [arc.radius,arc.radius-width])vertices.push([64+Math.cos(a)*r,70+Math.sin(a)*r]);
      uv.push([t,0],[t,1]);
    }
    compare(result.initial,vertices);
    compare(result.uv,uv);
    compare(result.final_uv,uv);
    const a=25*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
    compare(result.final,vertices.map(([x,y])=>[76+c*(x-64)-s*(y-70),74+s*(x-64)+c*(y-70)]));
    assert.equal(result.triangles,2*arc.segments-2);
    assert.deepEqual(result.texture_size,[1,1]);
    assert.equal(result.reverse,true);
    compare(result.tiles,arc.radius*arc.angle*Math.PI/180/arc.tile);
  });
});

async function renderCheck(motion,script,verify){
  const dir=await mkdtemp(join(tmpdir(),'kuro-render-'));
  try{
    const probe=`extends SceneTree\nconst Player = preload("res://motion_player.gd")\n${script}`;
    const project='config_version=5\n[rendering]\nrenderer/rendering_method="gl_compatibility"\n';
    await Promise.all(Object.entries({'motion_player.gd':player,'motion.json':JSON.stringify(motion),'project.godot':project,'probe.gd':probe})
      .map(([name,data])=>writeFile(join(dir,name),data)));
    const run=spawnSync(process.env.GODOT_BIN||'godot',['--path',dir,'--resolution','160x140','--position','-32000,-32000','--audio-driver','Dummy','--script','res://probe.gd','--quit-after','200'],
      {timeout:25000,encoding:'utf8',windowsHide:true});
    const log=run.stdout+'\n'+run.stderr;
    assert.equal(run.status,0,run.error?.message||log);
    assert.doesNotMatch(log,/SCRIPT ERROR|Parse Error|Shader compilation failed|SHADER ERROR/);
    const report=run.stdout.split(/\r?\n/).find(line=>line.startsWith('RESULT '));
    assert.ok(report,log);
    verify(JSON.parse(report.slice(7)));
  }finally{await rm(dir,{recursive:true,force:true});}
}

test('Godot renders the arc and its width gradient over a transparent viewport',{skip:!process.env.GODOT_RENDER},async()=>{
  await renderCheck(asset(),`
func pixel(image, x, y):
 var c = image.get_pixel(x,y)
 return [c.r, c.g, c.b, c.a]
func _initialize():
 probe.call_deferred()
func probe():
 var view := SubViewport.new()
 view.size = Vector2i(160,140)
 view.transparent_bg = true
 view.render_target_update_mode = SubViewport.UPDATE_ALWAYS
 root.add_child(view)
 var p = Player.new()
 view.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 await process_frame
 await RenderingServer.frame_post_draw
 var image = view.get_texture().get_image()
 print("RESULT ",JSON.stringify({"outer":pixel(image,64,23),"body":pixel(image,64,30),
  "inner":pixel(image,64,41),"inside":pixel(image,64,49),"outside":pixel(image,64,19),"side":pixel(image,37,35)}))
 view.free()
 quit()
`,result=>{
    assert.ok(result.outer[3]>.85&&result.outer[1]>.5,JSON.stringify(result));
    assert.ok(result.body[0]>result.body[1]*1.4&&result.body[3]>.4,JSON.stringify(result));
    assert.ok(result.inner[3]<.25&&result.inner[3]>0,JSON.stringify(result));
    assert.equal(result.inside[3],0);
    assert.equal(result.outside[3],0);
    assert.ok(result.side[3]>.3);
  });
});

function materialAsset(){
  const p=asset(),a=p.animations[0];
  p.textures.atlas=texture(8,4,ctx=>{
    ctx.fillStyle='#ff0000'; ctx.fillRect(0,0,2,4);
    ctx.fillStyle='#ffff00'; ctx.fillRect(2,0,2,4);
    ctx.fillStyle='#0000ff'; ctx.fillRect(4,0,4,4);
  });
  p.textures.white=texture(1,1,ctx=>{ctx.fillStyle='#ffffff';ctx.fillRect(0,0,1,1);});
  p.textures.mask=texture(2,1,ctx=>{
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,1,1);
    ctx.fillStyle='#000000';ctx.fillRect(1,0,1,1);
  });
  p.fxMaterials={shared:{name:'Shared',color:'#ffebc0',mainSpeedX:.5},ribbon:{name:'Ribbon',color:'#ff40c0',mainTexture:'white'}};
  p.layers[0].fxMaterial={id:'shared',overrides:{dissolve:'direction',softness:0,edgeWidth:0,color:'#35b6ff'}};
  const image={bone:'root',x:10,y:80,width:44,height:24,texture:'atlas',rect:{x:0,y:0,width:4,height:4}};
  p.layers.push({...image,id:'image',fxMaterial:{id:'shared',overrides:{color:'#ffffff'}}},
    {...image,id:'fixed',x:65,fxMaterial:{id:'shared',overrides:{color:'#ffffff',mainClock:'fixed',maskTexture:'mask',maskClock:'fixed',maskWrap:'clamp',blend:'premul',alpha:.6}}},
    {...image,id:'keyonly',x:113,y:40,texture:'white',rect:{x:0,y:0,width:1,height:1}});
  p.bones.push({id:'spray',kind:'emitter',x:120,y:96,tipX:120,tipY:96,parent:'root',fxMaterial:{id:'shared',overrides:{color:'#ffffff'}},
    emitter:{texture:'atlas',columns:2,rows:1,fps:2,burst:1,rate:0,life:1,speed:0,radius:0,gravityY:0,size:24,endSize:24,color:'#b0ffff',endColor:'#b0ffff',alphaCurve:[1,1]}},
  {id:'ribbon',kind:'trail',x:18,y:120,tipX:18,tipY:120,parent:'root',fxMaterial:{id:'ribbon'},trail:{life:.4,width:10,endWidth:8,color:'#ffffff',endColor:'#ffffff',tileLength:17,scroll:-.2}});
  a.tracks.ribbon=[{time:0,x:0},{time:1,x:100}];
  a.imageTracks={image:[{time:.5,texture:'atlas',rect:{x:4,y:0,width:4,height:4}}]};
  a.effects={spray:[{start:0,end:0}],ribbon:[{start:0,end:.5},{start:.75,end:.85}]};
  a.fxKeys={
    'layer:cut':{progress:[{time:0,value:0,easing:'linear'},{time:.4,value:1,easing:'step'}],edgeColor:[{time:.1,value:'#123456'},{time:.3,value:'#90abcd'}]},
    'layer:keyonly':{color:[{time:.2,value:'#ff00ff',easing:'smooth'},{time:.6,value:'#0000ff'}]},
  };
  return p;
}

test('Godot validates material links and reads a full nested anchor basis and pivot',async t=>{
  const motion=materialAsset(),bad=materialAsset();
  motion.bones[0].setupTransform={x:6,y:-7,rotation:-18,sx:2,sy:.55};
  motion.bones[1].setupTransform={rotation:35,sx:1.5,sy:1.2};
  motion.animations[0].meshMotion={version:1,order:[],basis:{sprite:[{time:0,values:[0,-1]}]}};
  motion.bones.push({id:'socket',kind:'anchor',x:70,y:76,tipX:70,tipY:76,parent:'sprite'});
  bad.layers[0].fxMaterial.overrides.noiseTexture='missing';
  await nativeCheck(t,{'motion_player.gd':player,'motion.json':motion,'bad.json':bad},`
func v(p): return [p.x,p.y]
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 assert(p.play_animation("move") == OK)
 p.pause()
 assert(p.has_anchor("socket") and not p.has_anchor("missing"))
 assert(p.get_anchor_transform("missing") == Transform2D.IDENTITY)
 var m = p.get_anchor_transform("socket")
 var pivot = p.get_anchor("socket")
 var ok = p.load_asset("res://bad.json") != OK
 var report = {"basis":[v(m.x), v(m.y)], "pivot":v(pivot), "origin":v(m.origin), "invalid":ok}
 print("RESULT ",JSON.stringify(report))
 p.free()
 quit()
`,result=>{
    const rad=Math.PI/180,ca=Math.cos(-18*rad),sa=Math.sin(-18*rad),cb=Math.cos(35*rad),sb=Math.sin(35*rad);
    const x=[2*ca,2*sa],y=[-.55*sa,.55*ca];
    const apply=(a,b)=>[a*x[0]+b*y[0],a*x[1]+b*y[1]];
    const basis=[apply(1.5*cb,1.5*sb),apply(1.2*sb,-1.2*cb)];
    compare(result.basis,basis);
    compare(result.pivot,[70+6*(basis[0][0]+basis[1][0]),63+6*(basis[0][1]+basis[1][1])]);
    compare(result.origin,result.pivot);
    assert.equal(result.invalid,true);
  });
});

test('Godot samples material keys, atlas frames, ribbon UVs and interrupted particle clocks deterministically',async t=>{
  const motion=materialAsset();
  motion.animations.push({id:'next',duration:1,tracks:{},fxKeys:{'node:spray':{color:[{time:0,value:'#ff0000'}]}}});
  await nativeCheck(t,{'motion_player.gd':player,'motion.json':motion},`
func vec4(v): return [v.x,v.y,v.z,v.w]
func material(p, id, name): return p._layer_nodes[id].material.get_shader_parameter(name)
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 assert(p.play_animation("move") == OK)
 p.pause()
 var frames := []
 for t in [0.1, 0.4, 0.6, 0.8, 0.1]:
  p.seek_time(t)
  var frame = p.get_effect_frame()
  var ribbon = frame.ribbons[0]
  frames.append({"crop":vec4(material(p,"image","region")),
   "clock":material(p,"image","main_uv_transform").z, "fixed":material(p,"fixed","main_uv_transform").z,
   "dissolve":material(p,"cut","dissolve_settings").x, "arc":vec4(material(p,"cut","tint")), "independent":vec4(material(p,"keyonly","tint")),
   "frame":frame.particles[0].frame, "particle_clock":frame.particles[0].fx.time,
   "ribbons":frame.ribbons.size(), "last_base":ribbon.quads[-1].base1, "offset":ribbon.fx_length.y, "length":ribbon.fx_length.x})
 assert(p.play_animation("next", 0.0, true) == OK)
 p._advance(0.15)
 var tail = p.get_effect_frame().particles[0]
 print("RESULT ",JSON.stringify({"frames":frames,"tail":[tail.fx.time,tail.fx.params.color,tail.age]}))
 p.free()
 quit()
`,result=>{
    const [early,atKey,swapped,overlap,repeated]=result.frames;
    compare(early,repeated);
    compare(early.crop,[0,0,.5,1]);
    compare(swapped.crop,[.5,0,.5,1]);
    compare(swapped.clock,.3);
    compare(swapped.fixed,0);
    compare(early.dissolve,.25);
    compare(atKey.dissolve,1);
    compare(early.arc,[53/255,182/255,1,1]);
    compare(early.independent,[1,0,1,1]);
    compare(atKey.independent,[128/255,0,1,1]);
    compare(swapped.independent,[0,0,1,1]);
    assert.equal(early.frame,0);
    assert.equal(swapped.frame,1);
    compare(swapped.particle_clock,.6);
    compare(swapped.last_base,1);
    compare(swapped.offset,-.12);
    compare(swapped.length,30/17);
    assert.equal(overlap.ribbons,2);
    compare(result.tail,[.25,'#ffffff',.25]);
  });
});

test('Godot renders keyed shared materials, isolated atlas cells and separate trail windows',{skip:!process.env.GODOT_RENDER},async()=>{
  await renderCheck(materialAsset(),`
func pixel(image, x, y):
 var c = image.get_pixel(x,y)
 return [c.r, c.g, c.b, c.a]
func _initialize():
 probe.call_deferred()
func probe():
 var view := SubViewport.new()
 view.size = Vector2i(160,140)
 view.transparent_bg = true
 view.render_target_update_mode = SubViewport.UPDATE_ALWAYS
 root.add_child(view)
 var p = Player.new()
 view.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 assert(p.play_animation("move") == OK)
 p.pause()
 var report := []
 for time in [0.1,0.3,0.6,0.8,0.1]:
  p.seek_time(time)
  await process_frame
  await RenderingServer.frame_post_draw
  var image = view.get_texture().get_image()
  var strip = p._layer_nodes.image.material.get_shader_parameter("main_uv_transform")
  var fixed = p._layer_nodes.fixed.material.get_shader_parameter("main_uv_transform")
  report.append({"strip":pixel(image,28,92), "fixed":pixel(image,72,92), "masked":pixel(image,106,92),
   "spark":pixel(image,120,96), "keyonly":pixel(image,136,52), "trail":pixel(image,56,120),
   "gap":pixel(image,82,120), "new_tail":pixel(image,96,120), "arc":pixel(image,64,31),
   "time":[strip.z,fixed.z], "ribbons":p.get_effect_frame().ribbons.size()})
 print("RESULT ",JSON.stringify(report))
 view.free()
 quit()
`,report=>{
    const [first,flow,swapped,separate,repeated]=report;
    compare(first,repeated);
    compare(first.time,[.05,0]);
    compare(swapped.time,[.3,0]);
    compare(first.fixed,swapped.fixed);
    assert.ok(first.fixed[0]>.5&&first.fixed[3]>.5&&first.fixed[3]<.7);
    assert.equal(first.masked[3],0);
    assert.ok(flow.strip[1]>first.strip[1]+.1);
    assert.ok(swapped.strip[2]>.95&&swapped.strip[0]<.01);
    assert.ok(first.spark[0]>.6&&first.spark[0]<.75&&first.spark[2]<.01);
    assert.ok(swapped.spark[2]>.95&&swapped.spark[0]<.01);
    assert.ok(first.keyonly[0]>.95&&first.keyonly[2]>.95&&swapped.keyonly[0]<.01);
    assert.ok(first.arc[3]>.25);
    assert.equal(swapped.arc[3],0);
    assert.ok(swapped.trail[0]>.1&&swapped.trail[1]<swapped.trail[0]*.4);
    assert.equal(separate.ribbons,2);
    assert.equal(separate.gap[3],0);
    assert.ok(separate.new_tail[3]>.5);
  });
});

test('Godot loads gradient stops and submits instance-specific alpha and disabled state',async t=>{
  const motion=materialAsset();
  motion.fxMaterials.shared.gradientEnabled=true;
  motion.fxMaterials.shared.gradientStops=[
    {position:0,color:'#ff0000',alpha:.5},{position:.375,color:'#00ff00',alpha:.25},{position:1,color:'#0000ff',alpha:1}
  ];
  motion.layers.find(l=>l.id==='fixed').fxMaterial.overrides.gradientEnabled=false;
  const bad=structuredClone(motion);bad.fxMaterials.shared.gradientStops[1].position=0;
  await nativeCheck(t,{'motion_player.gd':player,'motion.json':motion,'bad.json':bad},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 var active = p._layer_nodes.cut.material
 var inactive = p._layer_nodes.fixed.material
 var stop = active.get_shader_parameter("gradient_colors")[1]
 print("RESULT ",JSON.stringify({"enabled":active.get_shader_parameter("gradient_count"),
  "disabled":inactive.get_shader_parameter("gradient_count"),
  "position":active.get_shader_parameter("gradient_positions")[1],
  "rgba":[stop.x,stop.y,stop.z,stop.w],"rejected":p.load_asset("res://bad.json") != OK}))
 p.free()
 quit()
`,result=>compare(result,{enabled:3,disabled:0,position:.375,rgba:[0,1,0,.25],rejected:true}));
});

test('Godot retains independent texture transforms and fixed masking on the combined layer',async t=>{
  const motion=materialAsset(),ref=motion.layers.find(l=>l.id==='image').fxMaterial;
  Object.assign(ref.overrides,{mainSpeedX:.125,detailEnabled:true,detailTexture:'white',detailSpeedX:.75,detailRotation:90,
    detailBlend:'add',detailAlpha:.5,maskTexture:'mask',maskClock:'fixed',maskX:.25,maskSpeedX:10});
  await nativeCheck(t,{'motion_player.gd':player,'motion.json':motion},`
func _initialize():
 var p = Player.new()
 root.add_child(p)
 assert(p.load_asset("res://motion.json") == OK)
 assert(p.play_animation("move") == OK)
 p.seek_time(0.5)
 var mat = p._layer_nodes.image.material
 var q = mat.get_shader_parameter("detail_uv_options")
 print("RESULT ",JSON.stringify({"active":mat.get_shader_parameter("has_detail"),
  "texture":mat.get_shader_parameter("detail_image") != null,"rotation":[q.x,q.y],
  "main":mat.get_shader_parameter("main_uv_transform").z,"detail":mat.get_shader_parameter("detail_uv_transform").z,
  "mask":mat.get_shader_parameter("mask_uv_transform").z,"alpha":mat.get_shader_parameter("detail_alpha"),
  "add":mat.get_shader_parameter("detail_add")}))
 p.free()
 quit()
`,result=>compare(result,{active:true,texture:true,rotation:[0,1],main:.0625,detail:.375,mask:.25,alpha:.5,add:true}));
});

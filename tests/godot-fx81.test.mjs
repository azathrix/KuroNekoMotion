import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeCheck,compare} from './helpers/godot-run.mjs';

const player=await readFile(new URL('../runtime/godot/motion_player.gd',import.meta.url));
const transparent='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
const arc={radius:48,thickness:24,angle:145,direction:-90,color:'#ba4a32',cx:7,cy:12,bias:.35,tail:1.2,tip:.55,segments:64,tile:17,reverse:true};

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

extends SceneTree
var checks: int = 0
var failures: Array[String] = []
func check(condition: bool, label: String) -> void:
 checks += 1
 if not condition:
  failures.append(label)
  push_error(label)
func _initialize() -> void:
 run.call_deferred()
func run() -> void:
 var data = JSON.parse_string(FileAccess.get_file_as_string("res://browser-export-expected.json"))
 var player = load("res://motion_player.gd").new()
 player.autoplay_animation = ""
 root.add_child(player)
 player.set_process(false)
 check(player.load_asset("res://asset.motion.json") == OK, "Load supplied runtime")
 check(player.get_preset_type() == data.preset_type, "Root purpose")
 check(player.get_animation_names().size() == data.clips, "Authored animation count")
 check(player.get_layer_vertices().size() == data.layers, "Actual image layer count")
 var max_vertex_error: float = 0.0
 var max_particle_error: float = 0.0
 var vertex_checks: int = 0
 var anchor_checks: int = 0
 var particle_checks: int = 0
 var ribbon_point_checks: int = 0
 for sample in data.samples:
  if sample.clip != null:
   check(player.play_animation(sample.clip) == OK, "Select authored action")
  player.seek_time(sample.time)
  check(absf(player.get_current_time() - float(sample.normalized_time)) < 0.000001, "Sample exact authored time")
  var actual = player.get_layer_vertices()
  for id in sample.layers:
   check(actual.has(id) and actual[id].size() == sample.layers[id].size(), "Layer vertex count " + id)
   if not actual.has(id): continue
   for i in range(actual[id].size()):
    var expected = sample.layers[id][i]
    max_vertex_error = maxf(max_vertex_error, actual[id][i].distance_to(Vector2(expected.x, expected.y)))
    vertex_checks += 1
  for id in sample.anchors:
   var expected = sample.anchors[id]
   check(player.has_anchor(id) and player.get_anchor(id).distance_to(Vector2(expected.x, expected.y)) < 0.001, "Anchor parity " + id)
   anchor_checks += 1
  var effect = player.get_effect_frame()
  check(effect.particles.size() == sample.effects.particles.size(), "Authored particle count")
  check(effect.ribbons.size() == sample.effects.ribbons.size(), "Authored ribbon count")
  for i in range(mini(effect.particles.size(), sample.effects.particles.size())):
   var actual_particle = effect.particles[i]
   var expected_particle = sample.effects.particles[i]
   max_particle_error = maxf(max_particle_error, Vector2(actual_particle.x, actual_particle.y).distance_to(Vector2(expected_particle.x, expected_particle.y)))
   check(absf(float(actual_particle.size) - float(expected_particle.size)) < 0.001, "Particle lifetime size")
   particle_checks += 1
  for i in range(mini(effect.ribbons.size(), sample.effects.ribbons.size())):
   var actual_ribbon = effect.ribbons[i]
   var expected_ribbon = sample.effects.ribbons[i]
   check(actual_ribbon.points.size() == expected_ribbon.points.size(), "Ribbon point count")
   for j in range(mini(actual_ribbon.points.size(), expected_ribbon.points.size())):
    var a = actual_ribbon.points[j]
    var b = expected_ribbon.points[j]
    check(Vector2(a.x, a.y).distance_to(Vector2(b.x, b.y)) < 0.001 and absf(float(a.width)-float(b.width)) < 0.001, "Ribbon geometry")
    ribbon_point_checks += 1
 check(max_vertex_error < 0.001, "Image geometry matches editor")
 check(max_particle_error < 0.001, "Particle positions match editor")
 var appearance_time: float = player.get_current_time()
 for appearance in data.appearances:
  check(player.set_appearance(appearance) == OK, "Select authored appearance")
  check(absf(player.get_current_time() - appearance_time) < 0.000001, "Appearance preserves time")
  check(player.get_layer_texture_ids() == data.textures[appearance], "Actual appearance texture mapping")
 var local_anchor: Vector2 = player.get_anchor(data.root_id)
 var world_anchor: Vector2 = player.to_global(local_anchor)
 player.position += Vector2(37, -19)
 check(player.to_global(local_anchor).distance_to(world_anchor + Vector2(37, -19)) < 0.001, "External game translation")
 check(player.get_anchor(data.root_id) == local_anchor and is_equal_approx(player.get_current_time(), appearance_time), "External movement preserves local authored state")
 if data.clips > 0:
  player.play_animation(data.first_clip.id)
  player.seek_time(data.first_clip.duration * 0.25)
  player.pause()
  var paused: float = player.get_current_time()
  player._process(0.05)
  check(not player.is_playing() and absf(player.get_current_time() - paused) < 0.000001, "Pause")
  player.play()
  var delta: float = data.first_clip.duration * 0.05
  player._process(delta)
  check(player.is_playing() and absf(player.get_current_time() - paused - delta) < 0.000001, "Resume")
 var result = {"passed":failures.is_empty(),"checks":checks,"failures":failures,"samples":data.samples.size(),"vertex_checks":vertex_checks,"anchor_checks":anchor_checks,"particle_checks":particle_checks,"ribbon_point_checks":ribbon_point_checks,"max_vertex_error_px":max_vertex_error,"max_particle_error_px":max_particle_error,"preset_type":player.get_preset_type(),"appearance_count":data.appearances.size(),"external_movement":true,"pause_resume":data.clips>0}
 var file = FileAccess.open("res://browser-export-native-report.json", FileAccess.WRITE)
 file.store_string(JSON.stringify(result, "  "))
 file.close()
 print(JSON.stringify(result))
 player.queue_free()
 quit(0 if failures.is_empty() else 1)

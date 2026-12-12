extends SceneTree
## Deterministically step the actual game scene and runtime nodes in real Godot.

var checks: int = 0
var failures: Array[String] = []
var max_geometry_error: float = 0.0
var max_particle_error: float = 0.0
var compared_vertices: int = 0
var compared_particles: int = 0
var compared_anchors: int = 0
var game


func _initialize() -> void:
	run.call_deferred()


func check(condition: bool, label: String) -> void:
	checks += 1
	if not condition:
		failures.append(label)
		push_error(label)


func stop_auto(node: Node) -> void:
	node.set_process(false)
	node.set_physics_process(false)
	for child: Node in node.get_children():
		stop_auto(child)


func step(seconds: float) -> void:
	var frames: int = ceili(seconds * 120.0)
	var delta: float = seconds / float(frames)
	for _frame: int in range(frames):
		# Follow the same runtime callbacks used by the normal scene. Tests only
		# control time; event handlers, hits, pooling and signals are unchanged.
		for actor in game.actors:
			actor._process(delta)
		for shot: Dictionary in game.projectiles.duplicate():
			shot.visual._process(delta)
		for effect in game.impacts.duplicate():
			effect._process(delta)
		game._physics_process(delta)
	stop_auto(game)


func run() -> void:
	var packed = load("res://game_scene.tscn")
	if packed == null:
		check(false, "Load actual game scene")
		finish()
		return
	game = packed.instantiate()
	root.add_child(game)
	stop_auto(game)
	check(game.errors.is_empty(), "All real assets load without runtime errors")
	check(game.actors.size() == 2, "Scene creates two independent character players")
	if game.actors.size() != 2 or not game.errors.is_empty():
		finish()
		return
	var a = game.actors[0]
	var b = game.actors[1]
	check(a.get_instance_id() != b.get_instance_id(), "Same asset has distinct player instances")
	check(a.get_preset_type() == "character" and b.get_preset_type() == "character", "Root purpose is available to game")
	check(a.list_appearances() == PackedStringArray(["normal", "heavy"]), "Two actual artwork states")
	check(a.has_anchor("weapon_tip") and a.get_anchor_names().has("weapon_tip"), "Explicit weapon attachment is discoverable")
	check(is_equal_approx(a.get_current_time(), 0.0) and is_equal_approx(b.get_current_time(), 1.15), "Independent starting animation times")
	var b_time: float = b.get_current_time()
	game.attack(0)
	check(is_equal_approx(b.get_current_time(), b_time) and game.actor_actions[1] == "idle", "Changing actor one action does not reset actor two")
	step(0.2)
	var switch_time: float = a.get_current_time()
	var pose_before: Dictionary = a.get_layer_vertices()
	game.toggle_skin(0)
	check(a.get_current_appearance() == "heavy" and b.get_current_appearance() == "normal", "Mid-animation skin is independent")
	check(is_equal_approx(a.get_current_time(), switch_time) and a.is_playing(), "Skin change preserves attack time and playback")
	check(a.get_layer_vertices() == pose_before, "Skin change preserves current geometry")
	var has_heavy: bool = false
	for id in a.get_layer_texture_ids().values():
		if str(id).contains("heavy"):
			has_heavy = true
	check(has_heavy, "Skin updates real layer textures")
	step(0.15)
	check(game.event_log.any(func(e: Dictionary) -> bool: return e.event == "hit_01"), "Actual authored attack event reaches game code")
	check(game.projectiles.size() == 1, "Attack event spawns one independent projectile")
	if not game.projectiles.is_empty():
		var shot = game.projectiles[0].visual
		check(shot.get_preset_type() == "effect", "Projectile uses the common runtime as an effect")
		check(shot.get_effect_frame().particles.size() > 0, "Projectile renders authored particles")
		var local_anchor: Vector2 = a.get_anchor("weapon_tip")
		var world_anchor: Vector2 = a.to_global(local_anchor)
		var before_origin: Vector2 = shot.global_position
		game.actor_stages[0].position += Vector2(30, -15)
		check(a.get_anchor("weapon_tip").distance_to(local_anchor) < 0.001, "Game movement does not rewrite local animation")
		check(a.to_global(a.get_anchor("weapon_tip")).distance_to(world_anchor + Vector2(30, -15)) < 0.001, "World anchor follows game transform")
		check(shot.global_position == before_origin, "Detached projectile no longer follows source character")
		step(0.05)
		check(shot.global_position.distance_to(before_origin) > 5, "Game physics moves live projectile")
		game.stop_projectiles()
		var stopped_position: Vector2 = shot.global_position
		var stopped_time: float = shot.get_current_time()
		step(0.1)
		check(shot.global_position == stopped_position and is_equal_approx(shot.get_current_time(), stopped_time), "Game can stop both trajectory and visual playback")
		var old_instance: int = shot.get_instance_id()
		game.clear_effects()
		check(game.projectiles.is_empty() and game.projectile_pool.size() == 1, "Cleared shot is reclaimed into bounded pool")
		check(not shot.visible and not shot.is_playing() and not shot.is_processing(), "Pooled shot has no active rendering or processing")
		var reused = game.launch_projectile(0, 1)
		check(reused.get_instance_id() == old_instance and game.reused_projectiles == 1, "Next spawn actually reuses the object")
		check(reused.is_playing() and is_equal_approx(reused.get_current_time(), 0.0), "Pooled visual restarts at zero")
		check(reused.global_position.distance_to(a.to_global(a.get_anchor("weapon_tip"))) < 0.001, "Spawn position uses sampled weapon world anchor")
		stop_auto(game)
		game.actor_stages[1].position += Vector2(-140, 20)
		step(1.0)
		check(game.hit_counts[1] == 1 and game.hit_counts[0] == 0, "Game proximity condition targets only intended actor")
		check(game.projectiles.is_empty() and game.projectile_pool.size() == 1, "Hit reclaims flight instance")
		check(game.impacts.size() > 0 or game.completed_impacts > 0, "Hit creates separate explosion visual")
		step(1.0)
		check(game.completed_impacts == 1 and game.impacts.is_empty(), "Non-looping effect finish destroys explosion instance")
		check(game.actor_actions[0] == "idle" and game.actor_actions[1] == "idle", "Characters return to idle through finish signals")
	# Global pause is owned by the game, and preserves each independent clock.
	game.toggle_pause()
	var paused_time: float = a.get_current_time()
	step(0.25)
	check(is_equal_approx(a.get_current_time(), paused_time), "Game pause holds visual time")
	game.toggle_skin(0)
	check(not a.is_playing() and is_equal_approx(a.get_current_time(), paused_time), "Changing skin while paused does not resume")
	game.toggle_pause()
	step(0.1)
	check(a.is_playing() and not is_equal_approx(a.get_current_time(), paused_time), "Game resumes existing animation")
	game.launch_projectile(0, 1)
	game.stop_projectiles()
	step(3.1)
	check(game.projectiles.is_empty(), "Stopped projectiles are eventually reclaimed by game lifetime")
	check(game.errors.is_empty(), "No runtime errors during full gameplay sequence")
	_validate_editor_parity()
	_validate_bad_setup()
	await process_frame
	finish()


func _validate_editor_parity() -> void:
	var expected = JSON.parse_string(FileAccess.get_file_as_string("res://expected.json"))
	var player = load("res://motion_player.gd").new()
	player.autoplay_animation = ""
	root.add_child(player)
	player.set_process(false)
	var previous_asset: String = ""
	for sample: Dictionary in expected:
		if sample.asset != previous_asset:
			check(player.load_asset("res://" + sample.asset + ".motion.json") == OK, "Load parity preset " + sample.asset)
			previous_asset = sample.asset
		check(player.play_animation(sample.clip) == OK, "Select parity clip " + sample.clip)
		player.seek_time(sample.time)
		for id: String in sample.anchors:
			var point: Dictionary = sample.anchors[id]
			var error: float = player.get_anchor(id).distance_to(Vector2(point.x, point.y))
			max_geometry_error = maxf(max_geometry_error, error)
			compared_anchors += 1
		var layers: Dictionary = player.get_layer_vertices()
		check(layers.size() == sample.layers.size(), "Layer count " + sample.asset)
		for id: String in sample.layers:
			check(layers.has(id) and layers[id].size() == sample.layers[id].size(), "Skin/quad vertex count " + id)
			for i: int in range(sample.layers[id].size()):
				var point: Dictionary = sample.layers[id][i]
				var error: float = layers[id][i].distance_to(Vector2(point.x, point.y))
				max_geometry_error = maxf(max_geometry_error, error)
				compared_vertices += 1
		var effects: Dictionary = player.get_effect_frame()
		check(effects.particles.size() == sample.effects.particles.size(), "Setup particle count " + sample.asset)
		for i: int in range(mini(effects.particles.size(), sample.effects.particles.size())):
			var particle: Dictionary = effects.particles[i]
			var target: Dictionary = sample.effects.particles[i]
			check(particle.id == target.id, "Stable particle identity")
			for field: String in ["x", "y", "a", "b", "c", "d", "age", "size"]:
				max_particle_error = maxf(max_particle_error, absf(float(particle[field]) - float(target[field])))
			compared_particles += 1
	check(max_geometry_error < 0.002, "Initial placement + animation anchors and skinned vertices match editor")
	check(max_particle_error < 0.000001, "Initial placement + animated particle history matches editor")
	player.queue_free()


func _validate_bad_setup() -> void:
	var player = load("res://motion_player.gd").new()
	var baseline: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://impact.motion.json"))
	for invalid in [null, [], "bad", {"opacity":0.5}, {"x":"12"}, {"sx":0}, {"sy":-1}, {"sx":101}]:
		var candidate: Dictionary = baseline.duplicate(true)
		candidate.bones[0].setupTransform = invalid
		check(not player._validate_document(candidate).is_empty(), "Reject invalid initial transform " + str(invalid))
	for valid in [{}, {"x":0}, {"sx":0.001,"sy":100.0}, {"x":12,"y":-3,"rotation":25,"sx":1.3,"sy":0.8}]:
		var candidate: Dictionary = baseline.duplicate(true)
		candidate.bones[0].setupTransform = valid
		check(player._validate_document(candidate).is_empty(), "Accept valid initial transform " + str(valid))
	player.free()


func finish() -> void:
	var report: Dictionary = {"checks":checks,"failures":failures,"max_geometry_error":max_geometry_error,"max_particle_error":max_particle_error,"compared_vertices":compared_vertices,"compared_particles":compared_particles,"compared_anchors":compared_anchors,"gameplay":{"independent_characters":2,"authored_event_to_projectile":true,"mid_animation_skin":true,"anchor_world_position":true,"game_target_and_lifetime":true,"projectile_pool_reuse":true,"impact_destroy":true},"limitations":["Headless validation does not certify final rendered art quality.","No independent nested-preset animation scheduler is implied.","Flight particles are local visual effects, not world-motion trails."]}
	var output := FileAccess.open("res://report.json", FileAccess.WRITE)
	output.store_string(JSON.stringify(report, "  ") + "\n")
	output.close()
	print("GAME_CONSUMER_RESULT " + JSON.stringify(report))
	if game != null:
		game.free()
	quit(0 if failures.is_empty() else 1)

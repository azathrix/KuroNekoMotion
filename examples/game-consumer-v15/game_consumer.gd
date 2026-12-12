extends Node2D
## Real game-side calls: one player per independently controlled object.
## The JSON presets contain visual animation; this script owns targets and lifetime.

const MotionPlayer = preload("res://motion_player.gd")
const CHARACTER_PATH: String = "res://character.motion.json"
const PROJECTILE_PATH: String = "res://projectile.motion.json"
const IMPACT_PATH: String = "res://impact.motion.json"
const PROJECTILE_SPEED: float = 780.0
const PROJECTILE_LIFETIME: float = 3.0
const POOL_LIMIT: int = 8

var actors: Array[Node2D] = []
var projectiles: Array[Dictionary] = []
var projectile_pool: Array[Node2D] = []
var impacts: Array[Node2D] = []
var actor_actions: Array[String] = ["idle", "idle"]
var actor_stages: Array[Node2D] = []
var hit_counts: Array[int] = [0, 0]
var errors: Array[String] = []
var event_log: Array[Dictionary] = []
var spawned_projectiles: int = 0
var reused_projectiles: int = 0
var completed_impacts: int = 0
var halted_projectiles: int = 0
var _status: Label
var _actor_status: Array[Label] = []
var _paused: bool = false


func _ready() -> void:
	_build_ui()
	for index: int in range(2):
		var stage := Node2D.new()
		stage.name = "Actor%d" % (index + 1)
		stage.position = Vector2(320.0 if index == 0 else 960.0, 665.0)
		add_child(stage)
		actor_stages.append(stage)
		var player = MotionPlayer.new()
		player.autoplay_animation = ""
		player.name = "Motion"
		stage.add_child(player)
		player.runtime_error.connect(_on_runtime_error)
		actors.append(player)
		if player.load_asset(CHARACTER_PATH) != OK:
			continue
		var visual_scale := Vector2(0.38 if index == 0 else -0.38, 0.38)
		player.scale = visual_scale
		# Bind the art's foot origin to the game character's origin.
		player.position = -Vector2(550.0, 1300.0) * visual_scale
		player.animation_event.connect(_on_actor_event.bind(index))
		player.animation_finished.connect(_on_actor_finished.bind(index))
		player.play_animation("idle")
		if index == 1:
			player.seek_time(1.15) # Independent animation clock, same exported asset.
	_update_status("Ready. Each character is a separate runtime instance.")
	queue_redraw()


func _draw() -> void:
	draw_line(Vector2(80, 670), Vector2(1200, 670), Color("344154"), 2.0)
	for x: float in [320.0, 960.0]:
		_draw_ground_shadow(Vector2(x, 672), Vector2(100, 10), Color(0.04, 0.06, 0.09, 0.75))


func _draw_ground_shadow(center: Vector2, radius: Vector2, color: Color) -> void:
	var points := PackedVector2Array()
	for i: int in range(48):
		var angle: float = TAU * float(i) / 48.0
		points.append(center + Vector2(cos(angle), sin(angle)) * radius)
	draw_colored_polygon(points, color)


func attack(index: int) -> void:
	if index < 0 or index >= actors.size() or _paused:
		return
	actor_actions[index] = "attack_01"
	actors[index].play_animation("attack_01")
	_update_status("Actor %d attacks; the authored hit event will launch a game-owned projectile." % (index + 1))


func take_hit(index: int) -> void:
	if index < 0 or index >= actors.size():
		return
	hit_counts[index] += 1
	actor_actions[index] = "hit"
	actors[index].play_animation("hit")
	if _paused:
		actors[index].pause()
	_update_status("Actor %d receives a game hit. Damage logic stays in the game." % (index + 1))


func toggle_skin(index: int) -> void:
	if index < 0 or index >= actors.size():
		return
	var player = actors[index]
	var appearance: String = "heavy" if player.get_current_appearance() == "normal" else "normal"
	player.set_appearance(appearance)
	_update_status("Actor %d skin: %s. Its current animation time is preserved." % [index + 1, appearance])


func _on_actor_event(event_name: String, animation_name: String, clip_time: float, index: int) -> void:
	event_log.append({"actor":index, "event":event_name, "animation":animation_name, "time":clip_time})
	if event_name == "hit_01":
		launch_projectile(index, 1 - index)


func _on_actor_finished(_animation_name: String, index: int) -> void:
	actor_actions[index] = "idle"
	actors[index].play_animation("idle")
	if _paused:
		actors[index].pause()


func launch_projectile(source_index: int, target_index: int) -> Node2D:
	if source_index < 0 or source_index >= actors.size() or target_index < 0 or target_index >= actors.size():
		return null
	var source = actors[source_index]
	if not source.has_anchor("weapon_tip"):
		_on_runtime_error("The character preset has no weapon_tip anchor.")
		return null
	var visual: Node2D
	if not projectile_pool.is_empty():
		visual = projectile_pool.pop_back()
		reused_projectiles += 1
	else:
		visual = _create_effect(PROJECTILE_PATH)
		if visual == null:
			return null
		spawned_projectiles += 1
	visual.visible = true
	visual.set_process(not _paused)
	visual.scale = Vector2.ONE
	visual.rotation = 0.0
	visual.global_position = source.to_global(source.get_anchor("weapon_tip"))
	visual.play_animation("flight") # Also resets pooled instances to time zero.
	if _paused:
		visual.pause()
	projectiles.append({"visual":visual, "target":target_index, "age":0.0, "moving":true})
	_update_status("Projectile launched from weapon_tip. Godot controls trajectory and impact.")
	return visual


func _create_effect(asset_path: String) -> Node2D:
	var player = MotionPlayer.new()
	player.autoplay_animation = ""
	player.runtime_error.connect(_on_runtime_error)
	add_child(player)
	if player.load_asset(asset_path) != OK:
		player.queue_free()
		return null
	return player


func _physics_process(delta: float) -> void:
	if _paused:
		return
	for index: int in range(projectiles.size() - 1, -1, -1):
		var shot: Dictionary = projectiles[index]
		var visual: Node2D = shot.visual
		shot.age = float(shot.age) + delta
		if shot.age >= PROJECTILE_LIFETIME:
			_recycle_projectile(index)
			continue
		if not shot.moving:
			continue
		var target = actors[int(shot.target)]
		var destination: Vector2 = target.to_global(target.get_anchor("target_point"))
		var step: float = PROJECTILE_SPEED * delta
		if visual.global_position.distance_to(destination) <= step + 12.0:
			visual.global_position = destination
			# This simple proximity condition belongs to this sample game.
			# A production game can replace it with its own collision/target rules.
			take_hit(int(shot.target))
			_spawn_impact(destination)
			_recycle_projectile(index)
		else:
			visual.rotation = visual.global_position.angle_to_point(destination)
			visual.global_position = visual.global_position.move_toward(destination, step)
	_update_actor_status()


func stop_projectiles() -> void:
	for shot: Dictionary in projectiles:
		shot.moving = false
		shot.visual.pause()
		halted_projectiles += 1
	_update_status("Flights stopped by the game; the three-second lifetime still reclaims them.")


func clear_effects() -> void:
	for index: int in range(projectiles.size() - 1, -1, -1):
		_recycle_projectile(index)
	for effect: Node2D in impacts:
		if is_instance_valid(effect):
			effect.queue_free()
	impacts.clear()
	_update_status("Active effects cleared. Hidden projectile instances are available for reuse.")


func _recycle_projectile(index: int) -> void:
	var visual: Node2D = projectiles[index].visual
	projectiles.remove_at(index)
	visual.pause()
	visual.seek_time(0.0)
	visual.visible = false
	visual.set_process(false)
	if projectile_pool.size() < POOL_LIMIT:
		projectile_pool.append(visual)
	else:
		visual.queue_free()


func _spawn_impact(at: Vector2) -> Node2D:
	var visual: Node2D = _create_effect(IMPACT_PATH)
	if visual == null:
		return null
	visual.global_position = at
	impacts.append(visual)
	visual.animation_finished.connect(_on_impact_finished.bind(visual), CONNECT_ONE_SHOT)
	visual.play_animation("burst")
	return visual


func _on_impact_finished(_animation_name: String, visual: Node2D) -> void:
	impacts.erase(visual)
	completed_impacts += 1
	visual.queue_free() # One-shot effects are actually freed, not just hidden.
	_update_status("Impact animation completed; its game instance was destroyed.")


func toggle_pause() -> void:
	_paused = not _paused
	for player: Node2D in actors:
		if _paused:
			player.pause()
		else:
			player.play()
	for shot: Dictionary in projectiles:
		if _paused or not shot.moving:
			shot.visual.pause()
		else:
			shot.visual.play()
	for effect: Node2D in impacts:
		if _paused:
			effect.pause()
		else:
			effect.play()
	_update_status("Game and playback paused." if _paused else "Game and playback resumed.")


func _on_runtime_error(message: String) -> void:
	errors.append(message)
	_update_status("Error: " + message)


func _build_ui() -> void:
	var ui := CanvasLayer.new()
	add_child(ui)
	var margin := MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	margin.add_theme_constant_override("margin_left", 28)
	margin.add_theme_constant_override("margin_right", 28)
	margin.add_theme_constant_override("margin_top", 20)
	margin.add_theme_constant_override("margin_bottom", 18)
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	ui.add_child(margin)
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 10)
	column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(column)
	var title := Label.new()
	title.text = "ATELIER MOTION  /  GAME CONSUMER"
	title.add_theme_font_size_override("font_size", 23)
	column.add_child(title)
	var note := Label.new()
	note.text = "Authored animation + live game control  |  Two independent characters, one reusable asset"
	note.add_theme_color_override("font_color", Color("9baabd"))
	column.add_child(note)
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 24)
	column.add_child(row)
	for index: int in range(2):
		var panel := VBoxContainer.new()
		panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(panel)
		var heading := Label.new()
		heading.text = "ACTOR %d" % (index + 1)
		panel.add_child(heading)
		var buttons := HBoxContainer.new()
		panel.add_child(buttons)
		_button(buttons, "Attack", attack.bind(index))
		_button(buttons, "Take hit", take_hit.bind(index))
		_button(buttons, "Change skin", toggle_skin.bind(index))
		var state := Label.new()
		state.add_theme_color_override("font_color", Color("a9b6c9"))
		panel.add_child(state)
		_actor_status.append(state)
	var spacer := Control.new()
	spacer.size_flags_vertical = Control.SIZE_EXPAND_FILL
	spacer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_child(spacer)
	var controls := HBoxContainer.new()
	column.add_child(controls)
	_button(controls, "Pause / resume", toggle_pause)
	_button(controls, "Stop flights", stop_projectiles)
	_button(controls, "Clear effects", clear_effects)
	_status = Label.new()
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_status.custom_minimum_size.y = 40
	column.add_child(_status)


func _button(parent: HBoxContainer, label: String, action: Callable) -> void:
	var button := Button.new()
	button.text = label
	button.custom_minimum_size.y = 36
	button.pressed.connect(action)
	parent.add_child(button)


func _update_status(message: String) -> void:
	if _status != null:
		_status.text = message
	_update_actor_status()


func _update_actor_status() -> void:
	for index: int in range(mini(actors.size(), _actor_status.size())):
		var player = actors[index]
		_actor_status[index].text = "%s  |  %.2fs  |  %s  |  hits %d" % [actor_actions[index], player.get_current_time(), player.get_current_appearance(), hit_counts[index]]

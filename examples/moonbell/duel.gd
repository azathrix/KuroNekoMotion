extends Node2D
## Drop this scene into a game. The optional demo owns camera, keys and audio.

signal contact(stage: int, world_position: Vector2)
signal cue(marker: String)
signal finished(action: String)

const Player = preload("motion_player.gd")
const ACTIONS := ["attack_01", "attack_02", "attack_03", "combo"]
@onready var garden: Player = $Garden
@onready var enemy: Player = $Lantern
@onready var hero: Player = $Mio
@onready var bloom: Player = $Bloom
var active := "idle"
var loaded := false
var _seen := {}


func _ready() -> void:
	var directory: String = get_script().resource_path.get_base_dir()
	for player: Player in [garden, enemy, hero, bloom]:
		var filename := player.name.to_lower() + ".motion.json"
		if player.load_asset(directory.path_join(filename)) != OK:
			return
	# Sample the reaction before Mio in each frame so a new hit starts at t=0.
	hero.process_priority = 1
	hero.animation_event.connect(_on_marker)
	hero.animation_finished.connect(_on_finished)
	enemy.animation_finished.connect(func(_id): enemy.play_animation("idle"))
	bloom.animation_finished.connect(func(_id): bloom.hide())
	loaded = true
	garden.play_animation("idle")
	reset()


func reset() -> void:
	if not loaded:
		return
	active = "idle"
	_seen.clear()
	hero.play_animation("idle")
	enemy.play_animation("idle")
	bloom.pause()
	bloom.hide()


func play_action(action: String) -> bool:
	if not loaded or not ACTIONS.has(action) or active != "idle":
		return false
	_seen.clear()
	active = action
	if hero.play_animation(action) != OK:
		active = "idle"
		return false
	return true


func set_speed(speed: float) -> void:
	for player: Player in [garden, enemy, hero, bloom]:
		player.playback_speed = clampf(speed, 0.0, 2.0)


func _on_marker(marker: String, _animation: String, _seconds: float) -> void:
	if active == "idle" or _seen.has(marker):
		return
	_seen[marker] = true
	if marker in ["hit_01", "hit_02", "hit_03"]:
		var point := enemy.to_global(enemy.get_anchor("target"))
		enemy.play_animation(marker)
		bloom.play_animation(marker)
		# Resolve once in world space. Recoil must not drag the flash away.
		bloom.position = to_local(point) - bloom.get_anchor("bloom")
		bloom.show()
		contact.emit(int(marker.right(1)), point)
	cue.emit(marker)


func _on_finished(_animation: String) -> void:
	var completed := active
	active = "idle"
	hero.play_animation("idle")
	finished.emit(completed)

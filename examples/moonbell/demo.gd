extends Node2D

const Sound = preload("sound.gd")
@onready var duel := $Duel
@onready var camera: Camera2D = $Camera
var auto := true
var slow := false
var frozen := false
var rest := 1.2
var kick := 0.0
var push := 0.0
var shake_time := 0.0
var sounds := {}


func _ready() -> void:
	if not duel.loaded:
		$HUD/Keys.text = "Could not load the motion files. Check the project folder."
		set_process(false)
		set_process_unhandled_key_input(false)
		return
	$HUD.visible = not OS.get_cmdline_user_args().has("--clean")
	duel.contact.connect(_on_contact)
	duel.finished.connect(func(_action): rest = 1.97)
	if not OS.get_cmdline_user_args().has("--mute"):
		sounds = Sound.bank()
		duel.cue.connect(_on_cue)
	_update_controls()


func _update_controls() -> void:
	duel.set_speed(0.0 if frozen else (0.35 if slow else 1.0))
	var mode := "PAUSED" if frozen else ("AUTO" if auto else "MANUAL")
	$HUD/Keys.text = "%s   /   %s       ·       1  2  3   Spells      SPACE   Combo      A   Auto      P   Pause      S   Slow      R   Reset      H   Hide" % [mode, "0.35×" if slow else "1×"]


func _on_cue(marker: String) -> void:
	if not sounds.has(marker):
		return
	var voice := AudioStreamPlayer.new()
	voice.stream = sounds[marker]
	voice.finished.connect(voice.queue_free)
	add_child(voice)
	voice.play()


func _on_contact(stage: int, _where: Vector2) -> void:
	kick = [0.0, 5.0, 7.0, 12.0][stage]
	shake_time = 0.0


func _process(delta: float) -> void:
	if frozen:
		return
	var dt := delta * (0.35 if slow else 1.0)
	if auto and duel.active == "idle":
		rest -= dt
		if rest <= 0:
			duel.play_action("combo")
	shake_time += dt
	kick *= exp(-17.0 * dt)
	var goal := 0.0 if duel.active == "idle" else 1.0
	push = lerpf(push, goal, 1.0 - exp(-3.5 * dt))
	camera.zoom = Vector2.ONE * (1.0 + 0.105 * push)
	camera.offset = Vector2(44, 24) * push + Vector2(sin(shake_time * 104), cos(shake_time * 89)) * kick


func _unhandled_key_input(event: InputEvent) -> void:
	if not event is InputEventKey or not event.pressed or event.echo:
		return
	match event.keycode:
		KEY_SPACE, KEY_1, KEY_2, KEY_3:
			auto = false
			frozen = false
			if duel.active != "idle":
				duel.reset()
			duel.play_action("combo" if event.keycode == KEY_SPACE else "attack_0%d" % (event.keycode - KEY_0))
		KEY_A:
			auto = not auto
			rest = 0.15
		KEY_S:
			slow = not slow
		KEY_P:
			frozen = not frozen
		KEY_R:
			duel.reset()
			auto = false
			frozen = false
			kick = 0.0
		KEY_H:
			$HUD.visible = not $HUD.visible
		_:
			return
	_update_controls()

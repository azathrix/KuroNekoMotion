extends Node2D

@onready var mio := $Mio
@onready var terrace := $Terrace
var active := "showcase"
var paused := false
var slow := false
var sounds := {}


func _ready() -> void:
	if not mio.loaded:
		$HUD/Keys.text = "Unable to load mio.motion.json"
		set_process_unhandled_key_input(false)
		return
	$HUD.visible = not OS.get_cmdline_user_args().has("--clean")
	for item in [["summon", 880.0], ["step", 0.0], ["release", 1320.0], ["lift", 660.0], ["crest", 1174.66], ["land", 0.0]]:
		sounds[item[0]] = _bell(item[1])
	mio.cue.connect(_on_cue)
	mio.animation_finished.connect(func(_clip): play_action("idle"))
	play_action("showcase")


func play_action(id: String) -> void:
	active = id
	paused = false
	mio.play_animation(id)
	terrace.play_animation(id)
	_update_controls()


func _update_controls() -> void:
	mio.playback_speed = 0.0 if paused else (0.32 if slow else 1.0)
	terrace.playback_speed = mio.playback_speed
	$HUD/Keys.text = "%s  ·  %s       1 / 2 / 3   Actions      SPACE   Show      B   Bones      M   Mesh      S   Slow      P   Pause      R   Idle      H   Hide" % [active.to_upper(), "PAUSED" if paused else ("0.32×" if slow else "1×")]


func _unhandled_key_input(event: InputEvent) -> void:
	if not event is InputEventKey or not event.pressed or event.echo:
		return
	match event.keycode:
		KEY_1: play_action("summon")
		KEY_2: play_action("strike")
		KEY_3: play_action("leap")
		KEY_R: play_action("idle")
		KEY_SPACE: play_action("showcase")
		KEY_P: paused = not paused
		KEY_S: slow = not slow
		KEY_B: mio.set_overlay(not mio.show_bones, mio.show_mesh)
		KEY_M: mio.set_overlay(mio.show_bones, not mio.show_mesh)
		KEY_H: $HUD.visible = not $HUD.visible
		_: return
	_update_controls()


func _on_cue(marker: String, _position: Vector2) -> void:
	if not sounds.has(marker):
		return
	var audio := AudioStreamPlayer.new()
	audio.stream = sounds[marker]
	audio.finished.connect(audio.queue_free)
	add_child(audio)
	audio.play()


func _bell(hz: float) -> AudioStreamWAV:
	var sound := AudioStreamWAV.new()
	sound.mix_rate = 24000
	sound.format = AudioStreamWAV.FORMAT_16_BITS
	var bytes := PackedByteArray()
	bytes.resize(2 * sound.mix_rate * 2)
	var rng := RandomNumberGenerator.new()
	rng.seed = 819
	var noise := 0.0
	for i in range(sound.mix_rate * 2):
		var t := float(i) / sound.mix_rate
		noise = lerpf(noise, rng.randf_range(-1, 1), 0.18)
		var note := t * TAU * hz
		var value := (sin(note) + 0.44 * sin(note * 2.67) + 0.12 * sin(note * 4.16)) * 0.28 * exp(-3.6 * t)
		if hz == 0 or hz == 1320:
			value += 0.45 * sin(TAU * (54 * t + 3.7 * (1 - exp(-37 * t)))) * exp(-16 * t)
		value += noise * minf(1, t * 14) * exp(-7 * t)
		bytes.encode_s16(2 * i, int(clampf(value, -1, 1) * minf(1, t * 440) * 23300))
	sound.data = bytes
	return sound

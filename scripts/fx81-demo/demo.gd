extends Node2D

const Stage = preload("res://fx_stage.gd")
const CASES := ["combo1", "combo2", "combo3", "combo5", "combo8", "interrupt", "counter", "clash", "heavy"]
const ORIGIN := Vector2(1030, 650)
var stage := Stage.new()
var current := 0
var palette := "gold"


func _ready() -> void:
	add_child(stage)
	replay()


func replay() -> void:
	var mode: String = CASES[current]
	var options := {"fx_anchor":"contact", "seed":51}
	if mode == "heavy":
		stage.reset()
		options.world = Transform2D(0.0, ORIGIN)
		options.contact_time = 0.6
		stage.start_fx("res://heavy-%s.motion.json" % palette, mode, options)
		stage.play()
	else:
		options.strike_clips = ["sweep", "diagonal", "reverse"]
		stage.play_fixture(mode, "res://sweep-%s.motion.json" % palette, "sweep", ORIGIN, options)


func _process(_delta: float) -> void:
	if stage.playing and stage.time_seconds > 2.45:
		replay()
	$Status.text = "KURO NEKO    /    %s    /    %s       %.3f s     %.1fx     %s" % [
		CASES[current].to_upper(), palette.to_upper(), stage.time_seconds, stage.speed,
		"PLAY" if stage.playing else "PAUSED"]


func _unhandled_key_input(event: InputEvent) -> void:
	if not event is InputEventKey or not event.pressed or event.echo:
		return
	match event.keycode:
		KEY_LEFT, KEY_RIGHT:
			current = posmod(current + (1 if event.keycode == KEY_RIGHT else -1), CASES.size())
			replay()
		KEY_C:
			palette = "azure" if palette == "gold" else "gold"
			replay()
		KEY_SPACE:
			if stage.playing:
				stage.pause()
			else:
				stage.play()
		KEY_R:
			replay()
		KEY_H:
			stage.speed = 0.5 if stage.speed == 1.0 else 1.0
		KEY_PERIOD:
			stage.step_frame()
		KEY_COMMA:
			stage.pause()
			stage.seek_time(stage.time_seconds - 1.0 / 60.0)

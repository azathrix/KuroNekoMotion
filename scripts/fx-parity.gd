extends SceneTree
## Run inside an exported Godot package after fx-parity.mjs generates its fixture.

var failures: int = 0
var values: int = 0
var max_error: float = 0.0
var worst: String = ""

func _initialize() -> void:
	run.call_deferred()

func compare(actual: Variant, expected: Variant, at: String = "") -> void:
	if expected is Dictionary:
		if not actual is Dictionary or actual.size() != expected.size():
			mismatch(at + " dictionary shape")
			return
		for key: String in expected:
			if not actual.has(key):
				mismatch(at + "." + key + " missing")
			else:
				compare(actual[key], expected[key], at + "." + key)
	elif expected is Array:
		if not actual is Array or actual.size() != expected.size():
			mismatch(at + " array shape, expected %d" % expected.size())
			return
		for i: int in range(expected.size()):
			compare(actual[i], expected[i], at + "[%d]" % i)
	elif expected is float or expected is int:
		if not (actual is float or actual is int):
			mismatch(at + " numeric type")
			return
		var delta: float = absf(float(actual) - float(expected))
		values += 1
		if delta > max_error:
			max_error = delta
			worst = at
		if not is_finite(delta) or delta > 0.001:
			mismatch(at + " numeric delta %f" % delta)
	elif actual != expected:
		mismatch(at + " value")

func mismatch(message: String) -> void:
	failures += 1
	if failures <= 8:
		push_error(message)

func run() -> void:
	var source: String = "res://asset.motion.json"
	var script = load("res://motion_player.gd")
	var player = script.new()
	root.add_child(player)
	player.set_process(false)
	if player.load_asset(source) != OK:
		quit(1)
		return
	var data = JSON.parse_string(FileAccess.get_file_as_string("res://fx-parity.json"))
	for sample: Dictionary in data["samples"]:
		if player.play_animation(sample["id"]) != OK:
			quit(2)
			return
		player.pause()
		player.seek_time(sample["time"])
		compare(player.get_effect_frame(), sample["frame"], str(sample["id"]) + "@" + str(sample["time"]))
	var report: Dictionary = {"passed":failures == 0, "samples":data["samples"].size(), "values":values,
		"max_numeric_error":max_error, "worst":worst, "failures":failures}
	var file := FileAccess.open("res://fx-parity-report.json", FileAccess.WRITE)
	file.store_string(JSON.stringify(report, "  "))
	file.close()
	print(JSON.stringify(report))
	quit(0 if failures == 0 else 3)

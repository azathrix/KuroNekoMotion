extends SceneTree
## Executed by scripts/check-easing-v15.mjs in a generated, isolated project.
## Expectations are produced by the editor's actual sampler and renderer model.

var checks: int = 0
var failures: Array[String] = []
var max_easing_error: float = 0.0
var max_pose_error: float = 0.0
var max_geometry_error: float = 0.0
var max_opacity_error: float = 0.0
var max_effect_error: float = 0.0
var vertices_compared: int = 0
var anchors_compared: int = 0
var particles_compared: int = 0
var ribbon_points_compared: int = 0


func _initialize() -> void:
	run.call_deferred()


func check(value: bool, label: String) -> void:
	checks += 1
	if not value:
		failures.append(label)
		push_error(label)


func point_error(actual: Vector2, expected: Dictionary) -> float:
	# Compare against doubles instead of first quantizing the JS expectation to
	# a Vector2, so the report includes native coordinate storage roundoff.
	return sqrt(pow(float(actual.x) - float(expected["x"]), 2.0) + pow(float(actual.y) - float(expected["y"]), 2.0))


func numeric_effect(actual: Variant, expected: Variant, label: String) -> void:
	if expected is int or expected is float:
		check(actual is int or actual is float, label + " numeric type")
		if actual is int or actual is float:
			var error: float = absf(float(actual) - float(expected))
			max_effect_error = maxf(max_effect_error, error)
			check(error < 0.000001, label + " parity")
	elif expected is Array:
		check(actual is Array and actual.size() == expected.size(), label + " array size")
		if actual is Array and actual.size() == expected.size():
			for index: int in range(expected.size()):
				numeric_effect(actual[index], expected[index], label + "/" + str(index))
	elif expected is Dictionary:
		check(actual is Dictionary, label + " object")
		if actual is Dictionary:
			for field: String in expected:
				check(actual.has(field), label + "/" + field + " exists")
				if actual.has(field):
					numeric_effect(actual[field], expected[field], label + "/" + field)
	else:
		check(actual == expected, label + " value")


func run() -> void:
	var expected: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://expected.json"))
	var document: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://asset.motion.json"))
	var player = load("res://motion_player.gd").new()
	root.add_child(player)
	player.set_process(false)
	check(player.load_asset("res://asset.motion.json") == OK, "load mixed interpolation asset")
	for entry: Dictionary in expected["easing_cases"]:
		var error: float = absf(player._easing_progress(entry["key"], float(entry["u"])) - float(entry["expected"]))
		max_easing_error = maxf(max_easing_error, error)
		check(error < 0.000000000001, "easing " + entry["id"] + " at " + str(entry["u"]))
	# Independent endpoint/hold assertions complement comparison with JS.
	check(player._easing_progress({"easing":"step"}, 0.999999999) == 0.0, "step holds before exact endpoint")
	check(player._easing_progress({"easing":"step"}, 1.0) == 1.0, "step switches at exact endpoint")
	check(player._easing_progress({"easing":"bezier", "curve":[0.0,1.0,0.0,1.0]}, 0.0) == 0.0, "vertical-start curve begins exactly at zero")
	check(player._easing_progress({"easing":"bezier", "curve":[1.0,0.0,1.0,0.0]}, 1.0) == 1.0, "vertical-end curve reaches exactly one")
	for sample: Dictionary in expected["samples"]:
		check(player.play_animation(sample["clip"]) == OK, "select " + sample["clip"])
		player.seek_time(float(sample["time"]))
		var animation: Dictionary = player._active_animation
		for id: String in sample["poses"]:
			var value: Dictionary = sample["poses"][id]
			var actual = player._sample_node(player._tracks.get(id, []), float(sample["time"]), float(animation["duration"]), bool(animation.get("loop", false)))
			var components: Dictionary = {"x":actual.offset.x, "y":actual.offset.y, "rotation":actual.rotation, "sx":actual.scale.x, "sy":actual.scale.y, "opacity":actual.opacity}
			for channel: String in components:
				var error: float = absf(float(components[channel]) - float(value.get(channel, 1.0 if channel in ["sx","sy","opacity"] else 0.0)))
				max_pose_error = maxf(max_pose_error, error)
				check(error < 0.00001, sample["clip"] + "/" + id + "/" + channel)
		var layers: Dictionary = player.get_layer_vertices()
		for id: String in sample["layers"]:
			check(layers.has(id) and layers[id].size() == sample["layers"][id].size(), "layer topology " + id)
			if not layers.has(id): continue
			for index: int in range(layers[id].size()):
				var error: float = point_error(layers[id][index], sample["layers"][id][index])
				max_geometry_error = maxf(max_geometry_error, error)
				vertices_compared += 1
				check(error < 0.001, "deformed layer " + id)
		for id: String in sample["anchors"]:
			var error: float = point_error(player.get_anchor(id), sample["anchors"][id])
			max_geometry_error = maxf(max_geometry_error, error)
			anchors_compared += 1
			check(error < 0.001, "public anchor " + id)
		var opacities: Dictionary = player.get_layer_opacities()
		for id: String in sample["opacities"]:
			var error: float = absf(float(opacities[id]) - float(sample["opacities"][id]))
			max_opacity_error = maxf(max_opacity_error, error)
			check(error < 0.000001, "renderer opacity " + id)
		var frame: Dictionary = player.get_effect_frame()
		var reference: Dictionary = sample["effects"]
		check(frame["particles"].size() == reference["particles"].size(), "particle history count")
		check(frame["ribbons"].size() == reference["ribbons"].size(), "trail history count")
		for index: int in range(mini(frame["particles"].size(), reference["particles"].size())):
			var particle: Dictionary = frame["particles"][index]
			var wanted: Dictionary = reference["particles"][index]
			check(particle["node"] == wanted["node"], "particle emitter identity")
			for field: String in ["x","y","size","a","b","c","d","color"]:
				numeric_effect(particle[field], wanted[field], "particle " + field)
			particles_compared += 1
		for index: int in range(mini(frame["ribbons"].size(), reference["ribbons"].size())):
			var ribbon: Dictionary = frame["ribbons"][index]
			var wanted: Dictionary = reference["ribbons"][index]
			check(ribbon["node"] == wanted["node"], "ribbon emitter identity")
			numeric_effect(ribbon["points"], wanted["points"], "ribbon points")
			numeric_effect(ribbon["quads"], wanted["quads"], "ribbon quads")
			ribbon_points_compared += wanted["points"].size()
	# Loading failures must never partially replace an active preset.
	player.play_animation("ease_in_out")
	player.seek_time(0.37)
	player.pause()
	var before_vertices: Dictionary = player.get_layer_vertices()
	var before_time: float = player.get_current_time()
	var invalid_cases: Array = [
		{"easing":"unknown"}, {"easing":null}, {"easing":2}, {"easing":"bezier"},
		{"easing":"bezier","curve":null}, {"easing":"bezier","curve":[0,0,1]},
		{"easing":"bezier","curve":[0,0,1,1,1]}, {"easing":"bezier","curve":[0,0,-0.1,1]},
		{"easing":"bezier","curve":[0,1.1,1,1]}, {"easing":"bezier","curve":[0,"0",1,1]},
		{"easing":"bezier","curve":[0,true,1,1]}, {"easing":"bezier","curve":[0,NAN,1,1]},
		{"easing":"bezier","curve":[0,INF,1,1]}, {"easing":"linear","curve":[0,0,1,1]},
		{"easing":"step","curve":[0,0,1,1]}, {"curve":[0,0,1,1]}
	]
	for bad: Dictionary in invalid_cases:
		var invalid: Dictionary = document.duplicate(true)
		invalid["animations"][0]["tracks"]["root"][0] = {"time":0.0}
		invalid["animations"][0]["tracks"]["root"][0].merge(bad, true)
		check(not player._validate_document(invalid).is_empty(), "reject invalid easing " + str(bad))
	var invalid_load: Dictionary = document.duplicate(true)
	invalid_load["animations"][0]["tracks"]["root"][0] = {"time":0.0,"easing":"bezier"}
	var invalid_file: FileAccess = FileAccess.open("res://invalid.motion.json", FileAccess.WRITE)
	invalid_file.store_string(JSON.stringify(invalid_load))
	invalid_file.close()
	check(player.load_asset("res://invalid.motion.json") == ERR_INVALID_DATA, "invalid curve rejected by actual loader")
	check(player.get_layer_vertices() == before_vertices and player.get_current_time() == before_time and not player.is_playing(), "failed load preserves geometry time and pause")
	var events: Array[String] = []
	player.animation_event.connect(func(name: String, _clip: String, _time: float) -> void: events.append(name))
	player.play_animation("step")
	player._advance(0.8)
	check(events == ["windup","hit"], "held poses do not delay authored game events")
	var report: Dictionary = {
		"passed":failures.is_empty(), "checks":checks, "failures":failures,
		"easing_cases":expected["easing_cases"].size(), "samples":expected["samples"].size(),
		"vertices_compared":vertices_compared,"anchors_compared":anchors_compared,
		"particles_compared":particles_compared,"ribbon_points_compared":ribbon_points_compared,
		"invalid_data_cases":invalid_cases.size(), "atomic_load_rejection":true,
		"max_easing_error":max_easing_error,"max_pose_channel_error":max_pose_error,
		"max_geometry_error_px":max_geometry_error,"max_opacity_error":max_opacity_error,
		"max_effect_numeric_error":max_effect_error,
		"expected_error":"Atelier Motion: Bezier keyframes require four curve values."
	}
	var output: FileAccess = FileAccess.open("res://native-report.json", FileAccess.WRITE)
	output.store_string(JSON.stringify(report, "\t"))
	output.close()
	player.queue_free()
	print("Atelier interpolation checks: %d passed, %d failed" % [checks - failures.size(), failures.size()])
	quit(0 if failures.is_empty() else 1)

extends SceneTree
## Headless integration checks for the browser/Godot playback contract.

const MotionPlayer = preload("res://motion_player.gd")

var failures: int = 0
var checks: int = 0
var events: Array[String] = []
var finished: Array[String] = []


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var player = MotionPlayer.new()
	root.add_child(player)
	player.set_process(false)
	player.animation_event.connect(_record_event)
	player.animation_finished.connect(func(animation_name: String): finished.append(animation_name))
	var image := Image.create(4, 4, false, Image.FORMAT_RGBA8)
	image.fill(Color(0.3, 0.7, 0.9, 1.0))
	var data_url: String = "data:image/png;base64," + Marshalls.raw_to_base64(image.save_png_to_buffer())
	var document: Dictionary = _fixture(data_url)
	var test_directory: String = "user://atelier_runtime_tests"
	DirAccess.make_dir_recursive_absolute(test_directory)
	var fixture_path: String = test_directory.path_join("asset.motion.json")
	_write_json(fixture_path, document)
	_check(player.load_asset(fixture_path) == OK, "base64 PNG loads")
	_check(player.get_animation_names().size() == 5, "animation list loads")
	_check(player.play_animation("pivot") == OK, "animation ID selects a clip")
	var positions: PackedVector2Array = player.get_vertex_positions()
	_near(positions[0], Vector2(0, 30), "parent plus child global-bind rotations")
	_near(positions[1], Vector2(-10, 30), "rigid top-right follows both parents")
	_near(positions[2], Vector2(-10, 20), "rigid bottom-right follows both parents")
	var polygon: Polygon2D = player._layer_nodes["body"]
	_near(polygon.uv[0], Vector2(3, 2), "UVs scale from canvas to base texture pixels")
	_check(polygon.polygon.size() == 4, "quad topology reaches Polygon2D")
	_check(player.set_appearance("heavy") == OK, "declared heavy appearance uses the normal texture")
	_check(polygon.texture.get_width() == 4, "appearance selection does not synthesize artwork")
	var larger_image := Image.create(8, 4, false, Image.FORMAT_RGBA8)
	larger_image.fill(Color(0.8, 0.2, 0.2, 1.0))
	document["textures"]["light"] = {"src":"data:image/webp;base64," + Marshalls.raw_to_base64(larger_image.save_webp_to_buffer(true)),"width":4,"height":4}
	_write_json(fixture_path, document)
	_check(player.load_asset(fixture_path) == OK, "replacement package reloads")
	polygon = player._layer_nodes["body"]
	_check(player.set_appearance("light") == OK, "base64 WebP appearance loads")
	_near(polygon.uv[0], Vector2(6, 2), "different-resolution appearance keeps canvas alignment")
	var keys: Array = [
		{"time": 0.5, "x": 0.0, "rotation": 170.0, "easing": "smooth"},
		{"time": 1.5, "x": 10.0, "rotation": -170.0, "easing": "linear"}
	]
	_near_pose(player._sample_track(keys, 1.0, 2.0, false), Vector3(5, 0, 180), "rotation takes the shortest arc")
	_near_pose(player._sample_track(keys, 0.75, 2.0, false), Vector3(1.5625, 0, 173.125), "left key owns smoothstep easing")
	_near_pose(player._sample_track(keys, 0.0, 2.0, true), Vector3(5, 0, -180), "loop interpolates across the seam")
	_near_pose(player._sample_track(keys, -2.0, 2.0, true), Vector3(5, 0, -180), "loop supports positive modulo for negative seek")
	_near_pose(player._sample_track(keys, 0.0, 2.0, false), Vector3(0, 0, 170), "nonloop clamps before the first key")
	_near_pose(player._sample_track(keys, 2.0, 2.0, false), Vector3(10, 0, -170), "nonloop clamps after the last key")
	_near_pose(player._sample_track([], 0.5, 1.0, true), Vector3.ZERO, "missing track is identity")
	events.clear()
	player.play_animation("loop")
	_check(events == ["start"], "time-zero event fires on animation start")
	player._process(0.8)
	player._process(0.5)
	_check(events == ["start", "hit", "recover", "start", "hit"], "events preserve order across a loop boundary")
	player.pause()
	var paused_time: float = player.get_current_time()
	player._process(0.2)
	_check(is_equal_approx(paused_time, player.get_current_time()), "pause stops advancement")
	player.seek_time(0.6)
	_check(events.size() == 5 and not player.is_playing(), "seek emits no gameplay events and retains pause")
	player.play()
	player._process(0.2)
	_check(events[-1] == "recover", "play resumes after seek")
	events.clear()
	player.play_animation("once")
	player._process(2.0)
	player._process(2.0)
	_check(events == ["end"] and finished == ["Once"] and not player.is_playing(), "nonloop emits completion exactly once")
	player.play()
	_check(player.is_playing() and is_zero_approx(player.get_current_time()), "play restarts a completed nonloop")
	for fps: int in [24, 30, 60, 120, 144]:
		events.clear()
		finished.clear()
		player.play_animation("combo")
		for frame in range(fps * 2):
			player._process(1.0 / float(fps))
		_check(events == ["h1", "window", "h2", "window", "h3", "end"] and finished == ["Combo"], "retimed events fire once each at %d Hz" % fps)
		events.clear()
		player.play_animation("loop")
		for frame in range(2 * fps + 1):
			player._process(1.0 / float(fps))
		_check(events == ["start","hit","recover","start","hit","recover","start"], "loop events fire once at %d Hz" % fps)
	events.clear()
	finished.clear()
	player.animation_event.connect(func(event_name: String, _animation_name: String, _time: float):
		if event_name == "switch":
			player.play_animation("pivot")
	)
	player.play_animation("switcher")
	player._process(0.5)
	_check(events == ["switch"] and player.is_playing(), "an event can switch clips without stale events or completion")
	image.save_png(test_directory.path_join("base.png"))
	document["textures"]["normal"]["src"] = "base.png"
	_write_json(fixture_path, document)
	_check(player.load_asset(fixture_path) == OK, "image path resolves relative to JSON")
	var invalid: Dictionary = document.duplicate(true)
	invalid["bones"][0]["parent"] = "child"
	_check(not player._validate_document(invalid).is_empty(), "cyclic hierarchy is rejected before evaluation")
	player.queue_free()
	print("Atelier runtime checks: %d passed, %d failed" % [checks - failures, failures])
	quit(0 if failures == 0 else 1)


func _fixture(source: String) -> Dictionary:
	return {
		"format": "atelier-motion-runtime", "version": 2, "renderMode":"layers", "name": "Contract fixture",
		"canvas": {"width": 40, "height": 40},
		"textures": {"normal":{"src":source,"width":4,"height":4},"light":{"src":source,"width":4,"height":4}},
		"bones": [
			{"id": "child", "kind":"bone", "name": "Child", "parent": "root", "x": 20, "y": 20, "tipX": 30, "tipY": 20},
			{"id": "root", "kind":"group", "preset":{"type":"generic"}, "name": "Root", "parent": null, "x": 10, "y": 20, "tipX": 20, "tipY": 20}
		],
		"layers":[{"id":"body","bone":"child","texture":"normal","x":30,"y":20,"width":10,"height":10,"rotation":0,"z":0,"rect":{"x":3,"y":2,"width":1,"height":1}}],
		"animations": [
			{"id": "pivot", "name": "Pivot", "duration": 2, "loop": false, "tracks": {
				"root": [{"time": 0, "rotation": 90}], "child": [{"time": 0, "rotation": 90}]
			}, "events": []},
			{"id": "loop", "name": "Loop", "duration": 1, "loop": true, "tracks": {}, "events": [
				{"time": 0, "name": "start"}, {"time": 0.25, "name": "hit"}, {"time": 0.75, "name": "recover"}
			]},
			{"id": "once", "name": "Once", "duration": 1, "loop": false, "tracks": {}, "events": [{"time": 1, "name": "end"}]},
			{"id": "combo", "name": "Combo", "duration": 1.91, "loop": false, "tracks": {}, "events": [
				{"time": 0.26, "name": "h1"}, {"time": 0.46, "name": "window"}, {"time": 0.76, "name": "h2"},
				{"time": 0.92, "name": "window"}, {"time": 1.25, "name": "h3"}, {"time": 1.45, "name": "end"}
			]},
			{"id": "switcher", "name": "Switcher", "duration": 0.5, "loop": false, "tracks": {}, "events": [
				{"time": 0.1, "name": "switch"}, {"time": 0.2, "name": "stale"}
			]}
		],
		"appearances": {"normal": {"name": "Normal", "texture":"normal"}, "light": {"name": "Light", "texture":"light"}, "heavy": {"name": "Heavy", "texture":"normal"}}
	}


func _record_event(event_name: String, _animation_name: String, _time_seconds: float) -> void:
	events.append(event_name)


func _write_json(path: String, document: Dictionary) -> void:
	var file: FileAccess = FileAccess.open(path, FileAccess.WRITE)
	file.store_string(JSON.stringify(document))
	file.close()


func _near(actual: Vector2, expected: Vector2, label: String) -> void:
	_check(actual.distance_to(expected) < 0.0001, label + " | %s" % str(actual))


func _near_pose(actual: Vector3, expected: Vector3, label: String) -> void:
	_check(actual.distance_to(expected) < 0.0001, label + " | %s" % str(actual))


func _check(condition: bool, label: String) -> void:
	checks += 1
	if not condition:
		failures += 1
		printerr("FAIL: " + label)

extends SceneTree
## Loads the actual JS runtime export and compares numeric consumer output.
const MotionPlayer = preload("res://motion_player.gd")
var checks := 0
var failures := 0

func _initialize() -> void:
	run.call_deferred()

func check(condition: bool, message: String) -> void:
	checks += 1
	if not condition:
		failures += 1
		push_error(message)

func near(actual: Vector2, expected: Vector2, message: String) -> void:
	check(actual.distance_to(expected) < 0.0002, message + " " + str(actual) + " vs " + str(expected))

func run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.is_empty():
		push_error("Pass the JS-generated fixture path after --")
		quit(1)
		return
	var bundle: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	var document: Dictionary = bundle["document"]
	var file := FileAccess.open("user://atelier_node_v17.motion.json", FileAccess.WRITE)
	file.store_string(JSON.stringify(document))
	file.close()
	var player := MotionPlayer.new()
	root.add_child(player)
	player.set_process(false)
	var loaded: Error = player.load_asset("user://atelier_node_v17.motion.json")
	check(loaded == OK, "Node root exports load")
	if loaded != OK:
		quit(1)
		return
	check(player.get_preset_type() == "generic", "logical root still declares the preset purpose")
	check(not player.has_anchor("root") and not player.has_anchor("barrier"), "Node has no pivot")
	check(player.get_anchor("root") == Vector2.ZERO, "querying a nonspatial Node is predictable")
	check(player.play_animation("idle") == OK, "spatial animation plays")
	for frame: Dictionary in bundle["frames"]:
		player.seek_time(float(frame["time"]))
		var vertices: PackedVector2Array = player.get_layer_vertices()[document["layers"][0]["id"]]
		check(vertices.size() == frame["vertices"].size(), "skin topology count")
		for i: int in vertices.size():
			near(vertices[i], Vector2(frame["vertices"][i]["x"], frame["vertices"][i]["y"]), "skin matches JS")
		check(absf(player.get_layer_opacities()[document["layers"][0]["id"]] - frame["alpha"]) < 0.000001, "opacity restarts below Node")
		var effects: Dictionary = player.get_effect_frame()
		check(effects["particles"].size() == frame["effects"]["particles"].size(), "particle count")
		for i: int in effects["particles"].size():
			var actual: Dictionary = effects["particles"][i]
			var expected: Dictionary = frame["effects"]["particles"][i]
			near(Vector2(actual["x"], actual["y"]), Vector2(expected["x"], expected["y"]), "FX historical transform matches JS")
		check(player._world_transforms["barrier"] == Transform2D.IDENTITY, "Node world transform stays identity")
		check(player._world_opacities["barrier"] == 1.0, "Node has no inherited modulation")
	# Check the break against real Godot nodes, independently of our renderer.
	var outer := Node2D.new()
	var barrier := Node.new()
	var inner := Node2D.new()
	var direct := Node2D.new()
	root.add_child(outer)
	outer.add_child(barrier)
	barrier.add_child(inner)
	outer.add_child(direct)
	outer.position = Vector2(107,13)
	outer.rotation_degrees = 90
	outer.scale = Vector2(2,1)
	direct.position = Vector2(10,20)
	inner.position = Vector2(37,49)
	player.seek_time(0)
	near(player.get_anchor("direct"), direct.global_position, "direct CanvasItem chain matches Godot")
	near(player.get_anchor(str(document["layers"][0]["bone"])), inner.global_position, "Node break matches Godot")
	for field: String in ["x", "setupTransform", "mesh"]:
		var invalid: Dictionary = document.duplicate(true)
		invalid["bones"][0][field] = 0 if field == "x" else {}
		check(not player._validate_document(invalid).is_empty(), "Node rejects " + field)
	var invalid: Dictionary = document.duplicate(true)
	invalid["animations"][0]["tracks"]["root"] = []
	check(not player._validate_document(invalid).is_empty(), "Node track rejected")
	invalid = document.duplicate(true)
	invalid["layers"][0]["bone"] = "root"
	check(not player._validate_document(invalid).is_empty(), "Node attachment rejected")
	invalid = document.duplicate(true)
	invalid["layers"][0]["skin"]["weights"][0] = [{"bone":"root", "weight":1.0}]
	check(not player._validate_document(invalid).is_empty(), "Node skin influence rejected")
	outer.queue_free()
	player.queue_free()
	print("Node v17 checks: %d passed, %d failed" % [checks-failures,failures])
	quit(0 if failures == 0 else 1)

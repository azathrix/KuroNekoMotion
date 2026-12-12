extends SceneTree
## Canonical preset layer geometry, atlas selection, and retired-format rejection.

const MotionPlayer = preload("res://motion_player.gd")

var checks: int = 0
var failures: int = 0


func _initialize() -> void:
	run.call_deferred()


func run() -> void:
	var player = MotionPlayer.new()
	root.add_child(player)
	player.set_process(false)
	var document: Dictionary = fixture()
	var path: String = "user://atelier_layers_test.motion.json"
	write_json(path, document)
	if player.load_asset(path) != OK:
		check(false, "v2 layer file loads without an asset or mesh")
		quit(1)
		return
	check(player.get_render_mode() == "layers", "v2 selects layer renderer")
	check(not player.has_node("CharacterMesh"), "no whole-image mesh renderer exists")
	check(player._layer_nodes.size() == 4, "one Polygon2D exists per layer")
	check(player._layers.map(func(layer: Dictionary): return layer["id"]) == ["part", "body", "hidden", "transparent"], "z sorting is stable for equal z")
	check(not player._layer_nodes["hidden"].visible, "hidden layer is not drawn")
	check(not player._layer_nodes["transparent"].visible, "zero-opacity layer is not drawn")
	check(is_equal_approx(player._layer_nodes["body"].self_modulate.a, 0.5), "layer opacity reaches Polygon2D")
	check(player.get_layer_texture_ids()["body"] == "normal", "normal appearance selects normal atlas")
	check(player.get_layer_texture_ids()["part"] == "part", "independent layer selects its own image")
	near(player._layer_nodes["body"].uv[0], Vector2(2, 2), "UV uses descriptor-to-actual texture scaling")
	check(player.play_animation("pivot") == OK, "layer animation starts")
	var corners: PackedVector2Array = player.get_layer_corners()["body"]
	near(corners[0], Vector2(-2, 34), "static center rotation plus two bone rotations, corner 0")
	near(corners[1], Vector2(-2, 26), "static center rotation plus two bone rotations, corner 1")
	near(corners[2], Vector2(2, 26), "static center rotation plus two bone rotations, corner 2")
	near(corners[3], Vector2(2, 34), "static center rotation plus two bone rotations, corner 3")
	player.seek_time(0.5)
	check(player.set_appearance("light") == OK, "light appearance switches")
	check(is_equal_approx(player.get_current_time(), 0.5), "appearance preserves animation time")
	check(player.get_layer_texture_ids()["body"] == "light", "linked layer uses light atlas")
	check(player.get_layer_texture_ids()["part"] == "part", "unlinked layer ignores global light atlas")
	near(player._layer_nodes["body"].uv[0], Vector2(8, 8), "UV updates for a differently sized appearance atlas")
	near(player._layer_nodes["body"].uv[2], Vector2(24, 16), "atlas source rect keeps its metadata coordinates")
	near(player.get_layer_corners()["body"][0], corners[0], "appearance leaves geometry unchanged")
	check(player._layer_nodes["body"].texture.get_image().get_pixel(0, 0).g > 0.9, "light state reads actual green test artwork")
	check(player.set_appearance("heavy") == OK, "heavy appearance switches")
	check(player.get_layer_texture_ids()["body"] == "heavy", "linked layer uses heavy atlas")
	check(player.get_layer_texture_ids()["part"] == "part_heavy", "per-layer override precedes unlinked base texture")
	check(player._layer_nodes["body"].texture.get_image().get_pixel(0, 0).b > 0.9, "heavy state reads actual blue test artwork")
	var invalid: Dictionary = document.duplicate(true)
	invalid["layers"][0]["rect"]["width"] = 100
	check(not player._validate_document(invalid).is_empty(), "out-of-bounds atlas rectangle is rejected")
	invalid = document.duplicate(true)
	invalid["layers"][0]["textureOverrides"] = {"heavy": "missing"}
	check(not player._validate_document(invalid).is_empty(), "missing override texture is rejected")
	var mesh_document: Dictionary = {
		"format": "atelier-motion-runtime", "version": 1, "name": "Legacy",
		"canvas": {"width": 40, "height": 40}, "asset": {"src": document["textures"]["normal"]["src"]},
		"bones": document["bones"], "animations": [], "appearances": {},
		"mesh": {"vertices": [{"x": 0, "y": 0, "weights": []}, {"x": 40, "y": 0, "weights": []}, {"x": 0, "y": 40, "weights": []}], "triangles": [[0, 1, 2]]}
	}
	write_json(path, mesh_document)
	check(player.load_asset(path) == ERR_INVALID_DATA, "v1 mesh is rejected")
	check(player._layer_nodes.size() == 4 and player.get_current_appearance() == "heavy", "rejected v1 load preserves the valid preset")
	write_json(path, document)
	check(player.load_asset(path) == OK and player._layer_nodes.size() == 4, "same player can return to a v2 layer package")
	player.queue_free()
	print("Atelier layer checks: %d passed, %d failed" % [checks - failures, failures])
	quit(0 if failures == 0 else 1)


func fixture() -> Dictionary:
	var normal: String = image_source(8, Color.RED)
	var light: String = image_source(32, Color.GREEN)
	var heavy: String = image_source(16, Color.BLUE)
	var body: Dictionary = {
		"id": "body", "name": "Body", "bone": "child", "z": 2, "visible": true, "locked": false,
		"texture": "normal", "appearanceLinked": true, "rect": {"x": 4, "y": 4, "width": 8, "height": 4},
		"x": 26, "y": 18, "width": 8, "height": 4, "rotation": 90, "opacity": 0.5
	}
	var part: Dictionary = body.duplicate(true)
	part.merge({"id": "part", "name": "Independent", "z": -1, "texture": "part", "appearanceLinked": false, "textureOverrides": {"heavy": "part_heavy"}, "rect": {"x": 0, "y": 0, "width": 8, "height": 4}}, true)
	var hidden: Dictionary = body.duplicate(true)
	hidden.merge({"id": "hidden", "visible": false}, true)
	var transparent: Dictionary = body.duplicate(true)
	transparent.merge({"id": "transparent", "opacity": 0}, true)
	return {
		"format": "atelier-motion-runtime", "version": 2, "renderMode": "layers", "name": "Layer fixture",
		"canvas": {"width": 40, "height": 40},
		"bones": [
			{"id": "child", "kind":"bone", "parent": "root", "x": 20, "y": 20, "tipX": 30, "tipY": 20},
			{"id": "root", "kind":"group", "preset":{"type":"character"}, "parent": null, "x": 10, "y": 20, "tipX": 20, "tipY": 20}
		],
		"textures": {
			"normal": {"src": normal, "width": 16, "height": 16},
			"light": {"src": light, "width": 16, "height": 16},
			"heavy": {"src": heavy, "width": 16, "height": 16},
			"part": {"src": normal, "width": 8, "height": 8},
			"part_heavy": {"src": heavy, "width": 8, "height": 8}
		},
		"appearance": "normal",
		"appearances": {"normal": {"texture": "normal"}, "light": {"texture": "light"}, "heavy": {"texture": "heavy"}},
		"layers": [body, part, hidden, transparent],
		"animations": [{"id": "pivot", "name": "Pivot", "duration": 2, "loop": false,
			"tracks": {"root": [{"time": 0, "rotation": 90}], "child": [{"time": 0, "rotation": 90}]}, "events": []}]
	}


func image_source(size: int, color: Color) -> String:
	var image := Image.create(size, size, false, Image.FORMAT_RGBA8)
	image.fill(color)
	return "data:image/png;base64," + Marshalls.raw_to_base64(image.save_png_to_buffer())


func write_json(path: String, document: Dictionary) -> void:
	var file: FileAccess = FileAccess.open(path, FileAccess.WRITE)
	file.store_string(JSON.stringify(document))
	file.close()


func near(actual: Vector2, expected: Vector2, label: String) -> void:
	check(actual.distance_to(expected) < 0.0001, label + " | %s" % str(actual))


func check(condition: bool, label: String) -> void:
	checks += 1
	if not condition:
		failures += 1
		printerr("FAIL: " + label)

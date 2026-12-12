extends "res://tests/layers_test.gd"
## Tests use the same asymmetric, rotated layer and differently sized atlases as layers_test.

func grid(cols: int, rows: int) -> Dictionary:
	var weights: Array = []
	for row: int in range(rows + 1):
		for col: int in range(cols + 1):
			if row == 0:
				weights.append([{"bone": "root", "weight": 1.0}])
			elif row == rows:
				weights.append([{"bone": "child", "weight": 1.0}])
			else:
				weights.append([{"bone": "root", "weight": 0.25}, {"bone": "child", "weight": 0.75}])
	return {"cols": cols, "rows": rows, "weights": weights}


func run() -> void:
	var player = MotionPlayer.new()
	root.add_child(player)
	player.set_process(false)
	var document: Dictionary = fixture()
	var path: String = "user://atelier_skin_test.motion.json"
	var body: Dictionary = document["layers"][0]
	body["skin"] = grid(4, 2)
	write_json(path, document)
	if player.load_asset(path) != OK:
		check(false, "mixed skin/rigid file loads")
		quit(1)
		return
	var node: Polygon2D = player._layer_nodes["body"]
	var points: PackedVector2Array = player.get_layer_vertices()["body"]
	check(points.size() == 15 and node.polygon == points, "row-major skin positions reach Polygon2D")
	check(player.get_layer_vertices()["part"].size() == 4, "a neighboring rigid layer stays a quad")
	check(node.polygons.size() == 16, "two triangles per cell")
	check(node.polygons[0] == PackedInt32Array([0,1,6]) and node.polygons[1] == PackedInt32Array([0,6,5]), "top-left to bottom-right diagonal")
	check(node.polygons[15] == PackedInt32Array([8,14,13]), "last row and column included")
	near(points[0], Vector2(32,16), "bind rotation before skin")
	near(points[7], Vector2(30,20), "bind center")
	near(points[14], Vector2(28,24), "bind bottom right")
	near(node.uv[0], Vector2(2,2), "UV starts at scaled origin")
	near(node.uv[7], Vector2(4,3), "UV center")
	near(node.uv[14], Vector2(6,4), "UV ends at scaled extent")
	check(player.play_animation("pivot") == OK, "starts animated skin")
	points = player.get_layer_vertices()["body"]
	near(points[0], Vector2(14,42), "root-only top left")
	near(points[4], Vector2(6,42), "root-only top right")
	near(points[7], Vector2(2.5,32.5), "blended center, two rotation origins")
	near(points[14], Vector2(2,26), "child-only bottom right")
	near(points[10], Vector2(2,34), "child-only bottom left")
	check(player.get_layer_corners()["body"] == PackedVector2Array([points[0], points[4], points[14], points[10]]), "deformed corners in quad order")
	check(player.get_vertex_positions().size() == 16, "existing flattened corners API stays compatible")
	check(node.transform == Transform2D.IDENTITY and node.polygon == points, "no second transformation by layer bone")
	player.seek_time(0.5)
	check(player.set_appearance("light") == OK, "appearance switch")
	check(player.get_layer_vertices()["body"] == points and is_equal_approx(player.get_current_time(), 0.5), "same geometry and time")
	near(node.uv[7], Vector2(16,12), "center UV tracks light atlas resolution")
	check(player.set_appearance("heavy") == OK, "heavy appearance switch")
	near(node.uv[14], Vector2(12,8), "corner UV tracks heavy atlas resolution")
	var snapshot: Dictionary = player.get_layer_vertices()
	snapshot["body"][0] = Vector2.ZERO
	near(player.get_layer_vertices()["body"][0], Vector2(14,42), "snapshots are detached")
	body["skin"] = grid(16,16)
	write_json(path, document)
	check(player.load_asset(path) == OK and player.get_layer_vertices()["body"].size() == 289, "maximum valid grid")
	body["skin"] = grid(2,2)
	body["skin"]["weights"][0] = [{"bone":"root","weight":0.99995}]
	check(player._validate_document(document).is_empty(), "sum tolerance")
	for bad: Variant in [null, [], {}, {"cols": 1, "rows": 2, "weights": []}, {"cols": 2.5, "rows": 2, "weights": []}, grid(17,2), grid(2,17), {"cols": 2,"rows": 2,"weights": []}]:
		body["skin"] = bad
		check(not player._validate_document(document).is_empty(), "bad skin topology rejected")
	for bad: Variant in [null, {}, [], [null], [{"bone":"none","weight":1.0}], [{"bone":"root","weight":0.5},{"bone":"root","weight":0.5}], [{"bone":"root","weight":1.0},{"bone":"child","weight":0.0}], [{"bone":"root","weight":1.00001}], [{"bone":"root","weight":0.999}], [{"bone":"root","weight":NAN}], [{"bone":"root","weight":"1.0"}]]:
		body["skin"] = grid(2,2)
		body["skin"]["weights"][0] = bad
		check(not player._validate_document(document).is_empty(), "bad skin influences rejected")
	for id: String in ["a", "b", "c"]:
		document["bones"].append({"id": id, "kind":"bone", "parent":"root", "x": 1, "y": 2, "tipX":1, "tipY":3})
	body["skin"] = grid(2,2)
	body["skin"]["weights"][0] = [{"bone":"root","weight":0.4},{"bone":"a","weight":0.2},{"bone":"b","weight":0.2},{"bone":"c","weight":0.2}]
	check(player._validate_document(document).is_empty(), "four unique influences accepted")
	body["skin"]["weights"][0][0]["weight"] = 0.2
	body["skin"]["weights"][0].append({"bone":"child","weight":0.2})
	check(not player._validate_document(document).is_empty(), "five unique influences rejected")
	body.erase("skin")
	write_json(path, document)
	check(player.load_asset(path) == OK and player.get_layer_vertices()["body"].size() == 4, "rigid reload drops skin")
	player.queue_free()
	var demo = load("res://demo_scene.tscn").instantiate()
	root.add_child(demo)
	document["appearance"] = "heavy"
	body["skin"] = grid(3,3)
	write_json(path, document)
	demo._load_file(path)
	demo.player.seek_time(0.75)
	demo.player.pause()
	var picker: OptionButton = demo.appearance_picker
	check(not picker.disabled and picker.item_count == 3 and picker.text == "heavy", "demo reflects loaded appearance")
	for choice: int in range(picker.item_count):
		if picker.get_item_text(choice) == "light":
			picker.select(choice)
			picker.item_selected.emit(choice)
	check(demo.player.get_current_appearance() == "light" and demo.player.get_layer_texture_ids()["body"] == "light", "demo switches skin artwork")
	check(not demo.player.is_playing() and is_equal_approx(demo.player.get_current_time(), 0.75), "demo preserves pause state and time")
	demo.queue_free()
	print("Atelier layer skin checks: %d passed, %d failed" % [checks - failures, failures])
	quit(0 if failures == 0 else 1)

extends "res://tests/skin_test.gd"
## Unified visual assets. Geometry below was calculated independently of the player.

func run() -> void:
	var player := MotionPlayer.new()
	root.add_child(player)
	player.set_process(false)
	player.position = Vector2(10, 42)
	player.scale = Vector2(2, 3)
	var document: Dictionary = fixture()
	var path := "user://atelier_unified_test.motion.json"
	write_json(path, document)
	check(player.load_asset(path) == OK and player.get_preset_type() == "character", "root-declared character preset loads")
	check(player.get_anchor_names().is_empty(), "no invented anchors on image presets")
	check(player.has_anchor("child"), "any existing pivot can be queried")
	check(not player.has_anchor("missing") and player.get_anchor("missing") == Vector2.ZERO, "missing pivot is predictable")
	document["bones"][0]["kind"] = "sprite"
	document["bones"][1]["kind"] = "group"
	var preset_root: Dictionary = document["bones"][1]
	document["bones"].insert(0, {"id":"attach", "parent":"child", "kind":"anchor", "x":24, "y":18})
	document["layers"][0]["skin"] = grid(2, 2)
	var main_track := [
		{"time":0, "sx":2, "sy":3, "x":2, "y":-3, "rotation":90, "opacity":0.5},
		{"time":2, "opacity":0}
	]
	var child_track := [
		{"time":0, "sx":0.5, "sy":1.5, "x":1, "y":2, "rotation":-90, "opacity":0.4, "easing":"smooth"},
		{"time":2}
	]
	document["animations"][0]["tracks"] = {"root":main_track, "child":child_track}
	document["animations"].append({"id":"single", "duration":1, "tracks":{"root":[{"time":0.5,"opacity":0.3}]}})
	document["animations"].append({"id":"looped","duration":2,"loop":true,"tracks":{"root":[{"time":0.5, "sx":2, "opacity":0.8},{"time":1.5, "sx":1, "opacity":0.2}]}})
	for kind: String in ["scene", "effect", "generic", "character"]:
		preset_root["preset"]["type"] = kind
		write_json(path, document)
		check(player.load_asset(path) == OK and player.get_preset_type() == kind, "common loader for "+kind)
	check(player.get_anchor_names() == PackedStringArray(["attach"]), "anchor list includes only explicit anchors")
	near(player.get_anchor("attach"), Vector2(24,18), "bind position before playback")
	check(player.play_animation("pivot") == OK, "sample nested pivots")
	# root maps (x,y) to (12-3*(y-20),17+2*(x-10)).
	# child followed by root maps (x,y) to (6+1.5*(x-20),39+3*(y-20)).
	near(player.get_anchor("root"), Vector2(12,17), "group offsets before parenting")
	near(player.get_anchor("child"), Vector2(6,39), "sprite pivot with inherited non-uniform scale and rotation")
	near(player.get_anchor("attach"), Vector2(12,33), "anchor output is asset local")
	near(player.to_global(player.get_anchor("attach")), Vector2(34,141), "external game placement composes once")
	var body: Polygon2D = player._layer_nodes["body"]
	var part: Polygon2D = player._layer_nodes["part"]
	near(part.transform * part.polygon[0], Vector2(24,27), "rotated rigid image reaches Node2D")
	near(player.get_layer_vertices()["part"][0], Vector2(24,27), "rigid quad coordinates")
	near(body.polygon[0], Vector2(24,61), "skin root-weighted vertex")
	near(body.polygon[4], Vector2(18.75,43.5), "skin mixed weights")
	near(body.polygon[8], Vector2(18,51), "skin child-weighted vertex")
	check(is_equal_approx(body.self_modulate.a, 0.1), "skin alpha uses owning node, not per-vertex influences")
	check(is_equal_approx(player.get_layer_opacities()["part"], 0.1), "rigid inherits node and parent opacity")
	check(not player._layer_nodes["hidden"].visible, "nonzero alpha cannot re-enable hidden layers")
	player.seek_time(0.5)
	var eased := 0.4 + (1.0 - 0.4) * 0.15625
	check(is_equal_approx(body.self_modulate.a, 0.5 * 0.375 * eased), "linear by default and smooth when chosen")
	var pose = player._sample_node(main_track, 0.5, 2.0, false)
	near(pose.scale, Vector2(1.75, 2.5), "missing scale defaults to one and interpolates linearly")
	pose = player._sample_node(child_track, 0.5, 2.0, false)
	near(pose.scale, Vector2(0.578125, 1.421875), "smooth per-axis scale")
	player.seek_time(2.0)
	check(not body.visible and not part.visible and body.self_modulate.a == 0.0, "parent opacity fully hides descendants")
	player.seek_time(0.0)
	check(body.visible and part.visible, "scrubbing backward restores inherited visibility")
	check(player.set_appearance("heavy") == OK and is_equal_approx(body.self_modulate.a, 0.1), "appearance swap preserves current opacity")
	check(player.play_animation("single") == OK and is_equal_approx(body.self_modulate.a, 0.15), "single key and unkeyed child")
	near(player.get_anchor("attach"), Vector2(24,18), "missing channels on next clip reset to bind values")
	check(player.play_animation("looped") == OK, "looped clip")
	near(player.get_anchor("attach"), Vector2(31,18), "interpolation across loop seam scales inherited position")
	check(is_equal_approx(body.self_modulate.a, 0.25), "opacity interpolation across loop seam")
	player.seek_time(-0.5)
	check(is_equal_approx(body.self_modulate.a, 0.1), "negative seek wraps all channels")
	var invalid: Dictionary = document.duplicate(true)
	invalid["assetType"] = "game"
	check(not player._validate_document(invalid).is_empty(), "invalid asset classification rejected")
	invalid = document.duplicate(true)
	invalid["bones"][0]["kind"] = "physics"
	check(not player._validate_document(invalid).is_empty(), "invalid node kind rejected")
	for field: String in ["sx","sy","opacity"]:
		invalid = document.duplicate(true)
		var key: Dictionary = invalid["animations"][0]["tracks"]["root"][0]
		for bad: Variant in [false,null,"0.5",NAN,INF,-0.1,1.0001 if field == "opacity" else 100.001]:
			key[field] = bad
			check(not player._validate_document(invalid).is_empty(), "invalid "+field+" value")
		if field != "opacity":
			key[field] = 0.00099
			check(not player._validate_document(invalid).is_empty(), "tiny scale rejected")
		for good: float in ([0.0,1.0] if field == "opacity" else [0.001,100.0]):
			key[field] = good
			check(player._validate_document(invalid).is_empty(), "inclusive "+field+" boundary")
	write_json(path, fixture())
	check(player.load_asset(path) == OK and not player.has_anchor("attach"), "canonical reload removes prior anchors")
	check(is_equal_approx(player.get_layer_opacities()["body"], 0.5), "canonical reload resets opacity")
	player.queue_free()
	print("Atelier unified asset checks: %d passed, %d failed" % [checks - failures, failures])
	quit(0 if failures == 0 else 1)

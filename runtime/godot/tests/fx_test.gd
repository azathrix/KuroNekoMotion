extends "res://tests/skin_test.gd"
## End-to-end runtime checks using independently calculated motion and life values.

func fx_fixture() -> Dictionary:
	var data: Dictionary = fixture()
	data["bones"][1]["preset"]["type"] = "effect"
	data["bones"].append({"id":"emit", "kind":"emitter", "parent":"root", "x":10.0, "y":20.0, "tipX":10.0, "tipY":40.0,
		"emitter":{"rate":0.0, "burst":1, "life":2.0, "speed":100.0, "speedRandom":0.0, "direction":0.0, "spread":0.0,
		"gravityX":0.0, "gravityY":20.0, "radius":0.0, "size":10.0, "endSize":0.0, "opacity":1.0, "color":"#ffffff", "endColor":"#000000", "space":"asset", "shape":"glow", "z":-1.0}})
	data["bones"].append({"id":"trail", "kind":"trail", "parent":"root", "x":10.0, "y":20.0, "tipX":10.0, "tipY":40.0,
		"trail":{"life":0.5, "width":20.0, "endWidth":0.0, "samples":3, "opacity":1.0, "color":"#ffffff", "endColor":"#000000", "z":100.0}})
	data["animations"] = [{"id":"move", "name":"Move", "duration":3.0, "loop":false,
		"tracks":{"root":[{"time":0.0,"opacity":0.5}], "emit":[{"time":0.0,"x":0.0},{"time":1.0,"x":100.0}],
			"trail":[{"time":0.0,"x":0.0},{"time":1.0,"x":100.0}]},
		"effects":{"emit":[{"start":0.0,"end":0.0}],"trail":[{"start":0.0,"end":1.0}]}, "events":[]},
		{"id":"empty", "duration":3.0, "tracks":{}, "effects":{}}]
	return data


func run() -> void:
	var player := MotionPlayer.new()
	root.add_child(player)
	player.set_process(false)
	var data: Dictionary = fx_fixture()
	var path: String = "user://atelier_fx_test.motion.json"
	write_json(path, data)
	check(player.load_asset(path) == OK, "real effect asset loads")
	check(player.get_effect_frame()["particles"].is_empty(), "loading without an action shows no particles")
	check(player._effect_nodes.size() == 2, "one batched CanvasItem per effect")
	check(player._effect_nodes["emit"].get_index() < player._layer_nodes["body"].get_index(), "effect z can render behind images")
	check(player._effect_nodes["trail"].get_index() > player._layer_nodes["body"].get_index(), "trail z can render above images")
	check(player.play_animation("move") == OK, "effect clip starts")
	check(player.get_effect_frame()["particles"].size() == 1, "zero-length window emits an initial burst")
	player.seek_time(1.0)
	await process_frame
	await process_frame
	var frame: Dictionary = player.get_effect_frame()
	var particle: Dictionary = frame["particles"][0]
	near(Vector2(particle["x"], particle["y"]), Vector2(110.0, 30.0), "asset particle stays at birth transform with analytic gravity")
	check(is_equal_approx(particle["size"], 5.0), "size follows lifetime rather than elapsed frame count")
	check(is_equal_approx(particle["color"][0], 0.5), "color interpolates along lifetime")
	check(is_equal_approx(particle["color"][3], 0.125), "squared fade includes parent alpha exactly once")
	check(frame["ribbons"].size() == 1, "authored motion creates a ribbon")
	var ribbon: Dictionary = frame["ribbons"][0]
	near(Vector2(ribbon["points"].back()["x"], ribbon["points"].back()["y"]), Vector2(110.0,20.0), "ribbon head follows current animation")
	check(is_equal_approx(ribbon["points"].back()["width"],20.0), "current ribbon width")
	check(is_equal_approx(ribbon["points"][0]["width"],0.0), "ribbon tail tapers to zero")
	check(ribbon["quads"].size() == 2, "sample points generate actual ribbon geometry")
	particle["x"] = 9999.0
	check(player.get_effect_frame()["particles"][0]["x"] != 9999.0, "inspection API returns independent deep copies")
	var saved: Dictionary = player.get_effect_frame()
	player.seek_time(0.1)
	player.seek_time(1.0)
	check(player.get_effect_frame() == saved, "reverse scrubbing reconstructs exact particles and ribbons")
	player.play_animation("move")
	for i: int in range(4):
		player._advance(0.25)
	check(player.get_effect_frame() == saved, "playback step size does not affect sampled effects")
	player.seek_time(1.25)
	check(player.get_effect_frame()["ribbons"].size() == 1, "emission end lets an existing ribbon fade")
	player.seek_time(2.1)
	check(player.get_effect_frame()["particles"].is_empty() and player.get_effect_frame()["ribbons"].is_empty(), "expired effects are empty")
	player.play_animation("empty")
	check(player.get_effect_frame()["particles"].is_empty() and not player._effect_nodes["emit"].visible, "unscheduled clips do not reuse prior particles")
	data["bones"][-2]["emitter"]["space"] = "local"
	write_json(path, data)
	check(player.load_asset(path) == OK, "local simulation reload")
	player.play_animation("move")
	player.seek_time(1.0)
	particle = player.get_effect_frame()["particles"][0]
	near(Vector2(particle["x"], particle["y"]), Vector2(210.0,30.0), "local particles follow current emitter transform")
	data["bones"][-2]["emitter"]["space"] = "asset"
	data["animations"][0]["tracks"]["root"] = [{"time":0.0, "rotation":90.0, "sx":2.0, "sy":3.0, "opacity":0.5}]
	write_json(path, data)
	player.load_asset(path)
	player.play_animation("move")
	player.seek_time(1.0)
	frame = player.get_effect_frame()
	particle = frame["particles"][0]
	near(Vector2(particle["x"], particle["y"]), Vector2(-20.0,220.0), "birth velocity and gravity inherit rotated nonuniform scale")
	check(is_equal_approx(particle["b"],2.0) and is_equal_approx(particle["c"],-3.0), "particle draw basis inherits parent scale")
	check(is_equal_approx(frame["ribbons"][0]["points"].back()["width"],20.0 * sqrt(6.0)), "ribbon width uses determinant scale")
	data["animations"][0]["tracks"]["root"] = [{"time":0.0,"opacity":0.5}]
	data["animations"][0]["effects"]["emit"][0]["cutoff"] = 0.5
	write_json(path, data)
	player.load_asset(path)
	player.play_animation("move")
	player.seek_time(0.5)
	check(player.get_effect_frame()["particles"].is_empty(), "explicit cutoff is exclusive")
	data["animations"][0]["effects"]["emit"] = [{"start":0.0, "end":1.0}]
	data["bones"][-2]["emitter"].merge({"rate":240.0,"life":10.0,"burst":512},true)
	write_json(path, data)
	player.load_asset(path)
	player.play_animation("move")
	player.seek_time(1.0)
	check(player.get_effect_frame()["particles"].size() == 512 and player.get_effect_frame()["truncated"], "bounded node budget reports discarded births")
	check(player._effect_nodes.size() == 2, "hundreds of particles do not allocate scene nodes")
	var invisible: Dictionary = data.duplicate(true)
	invisible["bones"][-2]["emitter"].merge({"rate":0.0, "burst":512, "size":0.0, "endSize":0.0},true)
	invisible["animations"][0]["effects"] = {"emit":[{"start":0.0,"end":0.0},{"start":0.1,"end":0.1}]}
	write_json(path,invisible)
	player.load_asset(path)
	player.play_animation("move")
	player.seek_time(0.2)
	check(player.get_effect_frame()["particles"].is_empty() and player.get_effect_frame()["truncated"], "invisible particles still consume bounded sampling work")
	invisible["animations"][0]["effects"] = {"trail":[]}
	invisible["animations"][0]["tracks"]["trail"] = []
	invisible["bones"][-1]["trail"]["samples"] = 64
	for i: int in range(5):
		invisible["animations"][0]["effects"]["trail"].append({"start":0.0,"end":2.0})
	write_json(path,invisible)
	player.load_asset(path)
	player.play_animation("move")
	player.seek_time(1.0)
	check(player.get_effect_frame()["ribbons"].is_empty() and player.get_effect_frame()["truncated"], "stationary ribbons cannot bypass the work budget")
	var invalid: Dictionary = data.duplicate(true)
	for pair: Array in [["rate",241.0],["seed",-1.0],["burst",1.5],["life",0.0],["space","world"],["color","red"],["unknown",1.0]]:
		invalid = data.duplicate(true)
		invalid["bones"][-2]["emitter"][pair[0]] = pair[1]
		check(not player._validate_document(invalid).is_empty(), "invalid emitter "+str(pair[0])+" rejected")
	invalid = data.duplicate(true)
	invalid["animations"][0]["effects"]["missing"] = []
	check(not player._validate_document(invalid).is_empty(), "schedule cannot reference an unknown node")
	invalid = data.duplicate(true)
	invalid["animations"][0]["effects"]["emit"] = [{"start":1.0,"end":0.0}]
	check(not player._validate_document(invalid).is_empty(), "backwards windows rejected")
	invalid = data.duplicate(true)
	invalid["bones"][-1]["trail"]["samples"] = 65
	check(not player._validate_document(invalid).is_empty(), "ribbon sample cap validated")
	write_json(path, fixture())
	check(player.load_asset(path) == OK and player._effect_nodes.is_empty(), "canonical reload removes all effect draw nodes")
	check(player.get_effect_frame()["particles"].is_empty(), "canonical reload clears old particle data")
	player.queue_free()
	print("Atelier particle and ribbon checks: %d passed, %d failed" % [checks - failures, failures])
	quit(0 if failures == 0 else 1)

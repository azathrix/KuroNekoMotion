extends SceneTree
func _initialize():
	run.call_deferred()
func run():
	var actor=preload("res://motion_player.gd").new()
	root.add_child(actor)
	if actor.load_asset("res://asset.motion.json") != OK:
		quit(2)
		return
	var samples = JSON.parse_string(FileAccess.get_file_as_string("res://parity.json"))
	var peak = 0.0
	var count = 0
	for sample in samples:
		if actor.play_animation(sample.id) != OK:
			quit(3)
			return
		actor.seek_time(sample.time)
		var pts = actor.get_layer_vertices()
		for id in sample.layers:
			if pts[id].size() != sample.layers[id].size():
				quit(4)
				return
			for i in range(pts[id].size()):
				var expected = sample.layers[id][i]
				var actual = pts[id][i]
				peak = maxf(peak, sqrt(pow(actual.x - expected.x, 2) + pow(actual.y - expected.y, 2)))
				count += 1
	print("Skin samples ", samples.size(), ", vertices ", count, ", max Euclidean error ", peak)
	quit(0 if count > 0 and peak < 0.001 else 5)

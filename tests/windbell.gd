extends SceneTree

var failures := 0
var events := []


func check(ok: bool, what: String) -> void:
	if not ok:
		failures += 1
		push_error(what)


func _initialize() -> void:
	run.call_deferred()


func press_key(demo: Node, key: Key) -> void:
	var input := InputEventKey.new()
	input.keycode = key
	input.pressed = true
	demo._unhandled_key_input(input)


func run() -> void:
	var scene = load("res://mio.tscn")
	var a = scene.instantiate()
	var b = scene.instantiate()
	a.position = Vector2(230, 39)
	a.scale = Vector2(0.7, 0.7)
	root.add_child(a)
	root.add_child(b)
	a.set_process(false)
	b.set_process(false)
	check(a.loaded and b.loaded, "independent players")
	var rest: Vector2 = b.get_anchor("palm_l")
	a.cue.connect(func(marker, where):
		events.append(marker)
		if marker == "release":
			check(where.distance_to(a.to_global(a.get_anchor("palm_l"))) < 0.01, "world-space palm")
	)
	check(a.play_animation("showcase") == OK, "showcase")
	a.set_overlay(true, true)
	for i in range(540):
		a._advance(1.0 / 60.0)
	check(events == ["summon", "step", "release", "lift", "crest", "land"], "one cue per marker")
	check(a.play_animation("strike") == OK, "strike")
	a.seek_time(25.0 / 30.0)
	check(a.get_anchor("sole_l").distance_to(Vector2(560, 799)) < 0.25, "rear foot pin")
	check(a.get_anchor("sole_r").distance_to(Vector2(937, 799)) < 0.25, "front foot pin")
	check(a.get_anchor("palm_l").x > 1000, "extended arm")
	check(b.get_anchor("palm_l") == rest and b.get_current_time() == 0, "second actor kept its pose")
	var cloth: PackedVector2Array = a.get_layer_vertices()["silk"]
	check(cloth.size() == 102, "scarf grid")
	a.play_animation("leap")
	a.seek_time(28.0 / 30.0)
	check(a.get_anchor("sole_l").y < 690 and a.get_anchor("sole_r").y < 690, "both feet off the ground")
	check(a.get_layer_vertices()["silk"][0].distance_to(cloth[0]) > 60, "cloth deformation")
	check(events.size() == 6, "silent scrubbing")
	await process_frame
	var demo = load("res://demo.tscn").instantiate()
	root.add_child(demo)
	check(demo.active == "showcase" and demo.mio.loaded, "start full show")
	press_key(demo, KEY_B)
	press_key(demo, KEY_M)
	check(demo.mio.show_bones and demo.mio.show_mesh, "both overlays")
	press_key(demo, KEY_S)
	press_key(demo, KEY_2)
	demo.mio._process(0.5)
	demo.terrace._process(0.5)
	check(is_equal_approx(demo.mio.get_current_time(), 0.16) and demo.terrace.get_current_time() == demo.mio.get_current_time(), "matching slow clocks")
	press_key(demo, KEY_P)
	demo.mio._process(1.0)
	demo.terrace._process(1.0)
	check(is_equal_approx(demo.mio.get_current_time(), 0.16) and demo.terrace.get_current_time() == demo.mio.get_current_time(), "pause both clocks")
	press_key(demo, KEY_P)
	demo.mio._advance(2.0)
	check(demo.active == "idle" and demo.terrace.get_current_time() == 0, "return to idle")
	press_key(demo, KEY_SPACE)
	check(demo.active == "showcase" and demo.mio.get_current_time() == 0, "restart")
	print("Windbell: two actors, cloth, contacts, flight, controls and six cues, %d failed" % failures)
	quit(1 if failures else 0)

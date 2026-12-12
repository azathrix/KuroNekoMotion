extends SceneTree

var failures := 0
var contacts: Array[int] = []
var completed: Array[String] = []
var cues: Array[String] = []
var duel


func check(condition: bool, description: String) -> void:
	if not condition:
		failures += 1
		push_error(description)


func _initialize() -> void:
	run.call_deferred()


func on_contact(stage: int, point: Vector2) -> void:
	contacts.append(stage)
	check(duel.bloom.visible, "missing contact burst")
	check(point.is_equal_approx(duel.bloom.to_global(duel.bloom.get_anchor("bloom"))), "effect lost its target in world space")
	check(duel.enemy.get_layer_opacities().get("cel_hurt") == 1.0, "missing recoil cel")
	check(duel.bloom.get_layer_opacities().get("core") == 1.0, "missing contact light")


func advance(players: Array, dt: float) -> void:
	for player in players:
		player._process(dt)


func run() -> void:
	duel = load("res://duel.tscn").instantiate()
	duel.position = Vector2(73, -62)
	duel.scale = Vector2(0.7, 0.7)
	duel.rotation = 0.13
	root.add_child(duel)
	if not duel.loaded:
		quit(1)
		return
	var players := [duel.garden, duel.enemy, duel.bloom, duel.hero]
	for player in players:
		player.set_process(false)
	duel.contact.connect(on_contact)
	duel.finished.connect(func(id): completed.append(id))
	duel.cue.connect(func(marker): cues.append(marker))
	check(not duel.play_action("invalid"), "unknown action accepted")
	check(duel.play_action("combo"), "combo failed to start")
	duel.hero.seek_time(1.05)
	check(contacts.is_empty() and cues.is_empty(), "seek emitted an event")
	duel.set_speed(0)
	advance(players, 0.9)
	check(is_equal_approx(duel.hero.get_current_time(), 1.05), "pause advanced the actor")
	check(duel.garden.get_current_time() == 0.0, "pause advanced the garden")
	duel.set_speed(1)
	duel.reset()
	advance(players, 2.0)
	check(contacts.is_empty() and completed.is_empty(), "interrupted combo leaked events")
	var cases := {"attack_01": [1], "attack_02": [2], "attack_03": [3], "combo": [1, 2, 3]}
	for action: String in cases:
		contacts.clear()
		completed.clear()
		cues.clear()
		check(duel.play_action(action), "cannot start " + action)
		check(not duel.play_action("combo"), "busy actor restarted")
		var anchor := Vector2.ZERO
		for i in 212:
			var previous := contacts.size()
			advance(players, 1.0 / 60.0)
			if contacts.size() != previous:
				anchor = duel.bloom.global_position
			elif duel.bloom.visible:
				check(anchor.is_equal_approx(duel.bloom.global_position), "flash followed recoil")
			if i % 4 == 0:
				await process_frame
		check(contacts == cases[action], "wrong contact order for " + action)
		check(completed == [action] and duel.active == "idle", "completion failed for " + action)
		check(not duel.bloom.visible, "burst still visible at rest")
		check(duel.hero.get_layer_opacities().get("cel_idle") + duel.hero.get_layer_opacities().get("cel_blink") == 1, "missing idle")
		if action == "combo":
			check(cues == ["cast_01", "hit_01", "cast_02", "hit_02", "cast_03", "hit_03", "land"], "wrong combo sound cues")
	# A long frame can cross several markers, each of which belongs to one play.
	contacts.clear()
	duel.play_action("combo")
	advance(players, 2.0)
	check(contacts == [1, 2, 3], "dropped contact during a long frame")
	duel.reset()
	check(not duel.bloom.visible and duel.active == "idle", "reset retained the effect")
	print("Moonbell: 3 spells, combo, world anchors, seek and interruption, %d failed" % failures)
	quit(1 if failures else 0)

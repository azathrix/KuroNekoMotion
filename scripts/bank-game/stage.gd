extends Node2D

const Player = preload("res://addons/kuro_motion/bank_player.gd")
const LOOKS := ["normal", "light", "heavy"]
const COUNT := 8
var actors: Array = []
var active := 0
var label := Label.new()
var events := []
var testing := false
var external := ""


func spawn(id: String, location: Vector2, size: Vector2) -> Node2D:
	var unit = Player.new()
	unit.asset_id = id
	if not external.is_empty(): unit.bank_path = external
	unit.hot_reload = (OS.has_feature("editor") or not external.is_empty()) and not testing
	unit.position = location
	unit.scale = size
	add_child(unit)
	return unit


func _ready() -> void:
	testing = "--verify-game" in OS.get_cmdline_user_args()
	for argument in OS.get_cmdline_user_args():
		if argument.begins_with("--bank="):
			external = argument.trim_prefix("--bank=")
	var started := Time.get_ticks_usec()
	var stage = spawn("chapel",Vector2.ZERO,Vector2.ONE)
	for i in 2:
		var actor = spawn("selene",Vector2(155 if i==0 else 1445,90),Vector2(0.46 if i==0 else -0.46,0.46))
		actors.append(actor)
		actor.animation_event.connect(marker.bind(i))
		actor.animation_finished.connect(rest.bind(actor))
	actors[1].set_appearance("light")
	actors[1].seek_time(0.65)
	if testing:
		verify.call_deferred(stage,(Time.get_ticks_usec()-started)/1000.0)
		return
	var shade := ColorRect.new()
	shade.color = Color(0.04,0.045,0.07,0.82)
	shade.position = Vector2(0,822)
	shade.size = Vector2(1600,78)
	add_child(shade)
	label.position = Vector2(48,843)
	label.add_theme_font_size_override("font_size",24)
	label.add_theme_color_override("font_color",Color("ffd8a5"))
	add_child(label)
	update_caption()
	if "--verify-controls" in OS.get_cmdline_user_args():
		verify_controls.call_deferred()


func rest(_name: String, actor: Node2D) -> void:
	actor.play_animation("idle",0.18,true)


func marker(event: String, _action: String, _seconds: float, who: int) -> void:
	if testing:
		events.append([who,event])
	elif event == "skill_release":
		var ring := Line2D.new()
		ring.name = "Pulse"
		ring.closed = true
		ring.default_color = Color("ffe3ae")
		ring.width = 4
		for i in 80:
			ring.add_point(Vector2.from_angle(i*TAU/80)*80)
		ring.position = actors[who].to_global(actors[who].get_anchor("hand_l"))
		add_child(ring)
		var tween := create_tween().set_parallel()
		tween.tween_property(ring,"scale",Vector2.ONE*2.4,0.48).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
		tween.tween_property(ring,"modulate:a",0.0,0.48)
		tween.chain().tween_callback(ring.queue_free)


func update_caption() -> void:
	label.text = "KURO NEKO    /    %02d    ·    %s        TAB   Switch       A / D   Move       SPACE   Cast       C   Outfit       P   Pause" % [active+1,actors[active].get_current_appearance().to_upper()]


func _unhandled_key_input(e: InputEvent) -> void:
	if testing or not e is InputEventKey or not e.pressed or e.echo:
		return
	var actor = actors[active]
	match e.keycode:
		KEY_TAB: active = 1-active
		KEY_SPACE: actor.play_animation("cast",0.15,true)
		KEY_C: actor.set_appearance(LOOKS[(LOOKS.find(actor.get_current_appearance())+1)%LOOKS.size()])
		KEY_P:
			if actor.is_playing(): actor.pause()
			else: actor.play()
		KEY_ESCAPE: get_tree().quit()
	update_caption()


func _process(delta: float) -> void:
	if testing or actors.size()<2:
		return
	var actor = actors[active]
	var axis := int(Input.is_key_pressed(KEY_D))-int(Input.is_key_pressed(KEY_A))
	actor.position.x = clampf(actor.position.x+axis*delta*330,0 if active==0 else 500,1100 if active==0 else 1600)


func send_key(code: Key) -> void:
	var key := InputEventKey.new()
	key.keycode = code
	key.pressed = true
	get_viewport().push_input(key)
	key.pressed = false
	get_viewport().push_input(key)


func verify_controls() -> void:
	var errors := []
	var target = actors[1]
	var other = actors[0]
	send_key(KEY_TAB)
	send_key(KEY_C)
	send_key(KEY_SPACE)
	if active!=1 or target.current_action()!="cast" or target.get_current_appearance()!="heavy" or other.current_action()!="idle":
		errors.append("Input or appearance selection failed")
	target._advance(0.95)
	var pulse := get_node_or_null("Pulse")
	if not pulse or pulse.position.distance_to(target.to_global(target.get_anchor("hand_l")))>0.01:
		errors.append("Event did not create a pulse at the transformed hand")
	send_key(KEY_P)
	var seconds: float = target.get_current_time()
	var original: String = target.scene_revision
	var other_node = other._layer_nodes.torso
	var args := OS.get_cmdline_user_args()
	var path := args[args.find("--verify-controls")+1]
	target.hot_reload = true
	target.bank_path = path
	target._process(0.6)
	if target.scene_revision==original or target.list_actions().idle.name!="External" or target.current_action()!="cast" or target.is_playing() or target.get_current_time()!=seconds or target.get_current_appearance()!="heavy":
		errors.append("External Bank did not preserve the paused action and outfit")
	if other._layer_nodes.torso!=other_node or other.scene_revision!=original:
		errors.append("An unrelated actor was replaced")
	target.bank_path = "res://motion_bank/previous.json"
	target._process(0.6)
	if target.list_actions().idle.name!="Previous": errors.append("Missing previous revision in PCK")
	target.bank_path = "res://motion_bank/bank.json"
	target._process(0.6)
	if target.scene_revision!=original or target.bank_status().rejected: errors.append("PCK restore failed")
	if target.select_asset("chapel")!=OK or target.current_asset!="chapel" or target.select_asset("selene")!=OK or target.current_asset!="selene":
		errors.append("Scene selection failed")
	await get_tree().create_timer(0.55).timeout
	if is_instance_valid(pulse): errors.append("Pulse not reclaimed")
	var output := FileAccess.open(args[-1],FileAccess.WRITE)
	output.store_string(JSON.stringify({"errors":errors,"exported":not OS.has_feature("editor"),"controls":true,"external_reload":true},"  "))
	output.close()
	get_tree().quit(0 if errors.is_empty() else 1)


func verify(stage: Node2D, load_ms: float) -> void:
	var report := {"godot":Engine.get_version_info().string,"exported":not OS.has_feature("editor"),"actors":COUNT,"load_ms":load_ms,"errors":[]}
	var problems: Array = report.errors
	var first = actors[0]
	var second = actors[1]
	if stage.current_asset!="chapel" or first.current_asset!="selene" or second.current_asset!="selene" or first.list_assets().size()!=2:
		problems.append("Missing Bank scenes")
	else:
		for actor in [stage,first,second]:
			actor.set_process(false)
		first.play_animation("cast",0.15,true)
		second.pause()
		for i in 112:
			first._advance(1.0/60.0)
		if events!=[[0,"cast_start"],[0,"skill_release"],[0,"cast_end"]] or first.current_action()!="idle":
			problems.append("Unexpected event order or transition")
		if absf(second.get_current_time()-0.65)>0.00001 or second.is_playing() or first.get_current_appearance()==second.get_current_appearance():
			problems.append("Clocks or appearance leaked between actors")
		if first.get_layer_vertices().get("torso",[]).size()!=5:
			problems.append("Indexed mesh did not load")
		report.events = events.duplicate(true)
		report.nodes_before = get_tree().get_node_count()
		report.static_before = OS.get_static_memory_usage()
		var extra := []
		var load_times := []
		for i in COUNT-2:
			var start := Time.get_ticks_usec()
			var other = spawn("selene",Vector2.ZERO,Vector2.ONE)
			other.set_process(false)
			other.seek_time(i*0.17)
			extra.append(other)
			load_times.append((Time.get_ticks_usec()-start)/1000.0)
			if other._atlas_textures.get("normal")!=first._atlas_textures.normal:
				problems.append("Decoded atlas was copied")
			if other._source!=first._source or other._source==null or other._layer_nodes.torso==first._layer_nodes.torso:
				problems.append("Scene data or live nodes have the wrong ownership")
		report.extra_load_ms = load_times
		report.static_loaded = OS.get_static_memory_usage()
		report.nodes_loaded = get_tree().get_node_count()
		second.play()
		var samples := []
		var all := actors+extra
		for i in 600:
			var start := Time.get_ticks_usec()
			for actor in all:
				actor._advance(1.0/60.0)
			samples.append((Time.get_ticks_usec()-start)/1000.0)
		samples.sort()
		report.steps = samples.size()
		report.median_ms = samples[299]
		report.p95_ms = samples[569]
		report.max_ms = samples.back()
		all.clear()
		for other in extra: other.queue_free()
		extra.clear()
		await get_tree().process_frame
		await get_tree().process_frame
		report.nodes_after = get_tree().get_node_count()
		report.static_after = OS.get_static_memory_usage()
		if report.nodes_after!=report.nodes_before: problems.append("Nodes retained after removal")
	var output := FileAccess.open(OS.get_cmdline_user_args()[-1],FileAccess.WRITE)
	output.store_string(JSON.stringify(report,"  "))
	output.close()
	get_tree().quit(0 if problems.is_empty() else 1)

const Stage = preload("res://fx_stage.gd")
const ASSET := "res://stage.motion.json"
var failures: Array[String] = []
var contacts: Array[Array] = []


func check(condition: bool, label: String) -> void:
	if not condition:
		failures.append(label)


func _initialize() -> void:
	run.call_deferred()


func run() -> void:
	var stage := Stage.new()
	stage.autoplay = false
	root.add_child(stage)
	stage.set_process(false)
	stage.visual_contact.connect(func(_id: int, _label: String, at: float, world: Transform2D) -> void:
		contacts.append([at, world.origin.x, world.origin.y]))

	var actor := Player.new()
	root.add_child(actor)
	actor.process_mode = Node.PROCESS_MODE_DISABLED
	check(actor.load_asset(ASSET) == OK, "actor load")
	check(actor.select_animation_silent("strike") == OK, "silent selection")
	actor.transform = Transform2D(Vector2(-2.5, 0.3), Vector2(0.4, 0.7), Vector2(30, 42))
	var anchor_at := func(at: float) -> Transform2D:
		actor.seek_time(at)
		return stage.actor_anchor(actor, "socket")
	var offset := Transform2D(0.0, Vector2(5, -2))
	var options := {"anchor_at":anchor_at, "offset":offset, "seed":31}
	var follow := stage.start_fx(ASSET, "strike", options.merged({"mode":"follow"}))
	var locked := stage.start_fx(ASSET, "strike", options.merged({"mode":"locked","contact_time":0.217}))
	var detach := stage.start_fx(ASSET, "strike", options.merged({"mode":"detach","contact_time":0.217}))
	check(follow > 0 and locked > 0 and detach > 0, "three independent live handles")
	stage.seek_time(0.217)
	var crossing: Transform2D = anchor_at.call(0.217) * offset
	stage.seek_time(0.53)
	var snap := stage.get_instances()
	check(snap[follow].transform.is_equal_approx(anchor_at.call(0.53) * offset), "follow complete non-uniform mirrored basis")
	check(snap[locked].transform.is_equal_approx(crossing), "locked exact contact transform")
	check(snap[detach].transform.is_equal_approx(crossing), "detached exact subframe")
	var trail: Array = snap[detach].effects.ribbons
	check(not trail.is_empty() and trail[0].points.size() > 2, "detached historical ribbon")
	stage.seek_time(0.16)
	check(stage.get_instances()[detach].transform.is_equal_approx(anchor_at.call(0.16) * offset), "seeking before detachment follows")
	stage.seek_time(0.53)
	check(stage.get_instances()[detach].effects == snap[detach].effects, "deterministic world births and trails")
	check(contacts.is_empty(), "silent seek emits no event")

	stage.reset()
	var events: Array[String] = []
	actor.animation_event.connect(func(name: String, _clip: String, _time: float) -> void: events.append(name))
	actor.select_animation_silent("strike")
	check(events.is_empty(), "silent action selection emits no time-zero marker")
	var first := stage.start_fx(ASSET, "strike", {"seed":13})
	var pending := stage.start_fx(ASSET, "strike", options.merged({"mode":"locked"}))
	check(stage.get_instances().size() == 1, "armed lock waits for contact")
	stage.seek_time(0.15)
	stage.contact(pending)
	stage.contact(pending)
	check(contacts.size() == 1 and stage.get_instances().size() == 2, "contact once and simultaneous cues")
	check(is_zero_approx(stage.get_instances()[pending].time), "contact has an independent local clock")
	stage.stop_emission(first)
	stage.seek_time(0.27)
	var stopped: Dictionary = stage.get_instances()[first].effects
	check(stopped.particles.size() == 7, "stop excluded same-time and later births")
	check(not stopped.ribbons.is_empty(), "stop preserved ribbon history")
	stage.pause()
	stage.advance(1.0)
	check(stage.get_instances()[first].effects == stopped, "pause froze state")
	stage.play()
	stage.speed = 0.5
	stage.advance(0.2)
	check(is_equal_approx(stage.time_seconds, 0.37), "shared clock respected playback speed")
	stage.clear_instance(first)
	check(not stage.get_instances().has(first), "force clear immediately hides and releases")
	stage.clear_all()
	check(stage.get_instances().is_empty(), "clear all")
	stage.reset()
	var recycled := stage.start_fx(ASSET, "strike")
	stage.seek_time(0.27)
	check(stage.get_instances()[recycled].effects.particles.size() > stopped.particles.size(), "pooled player did not inherit stop")
	check(stage.get_instances()[recycled].effects.particles[0].x != stopped.particles[0].x, "pooled player did not inherit seed")

	var reports: Array[Dictionary] = []
	for name: String in ["combo1", "combo2", "combo3", "combo5", "combo8", "interrupt", "counter", "clash"]:
		contacts.clear()
		stage.speed = 1.0
		stage.play_fixture(name, ASSET, "strike")
		for i: int in 120:
			stage.advance(0.024)
		var number := contacts.size()
		stage.seek_time(0)
		stage.advance(2.88)
		check(contacts.size() == number, "replaying from seek did not redeliver " + name)
		reports.append({"name":name,"contacts":contacts.duplicate(),"peak":stage.peak_instances,"live":stage.get_instances().size()})
	stage.reset()
	print("RESULT " + JSON.stringify({"failures":failures,"cases":reports,"resetLive":stage.get_instances().size()}))
	quit()

class_name AtelierFxStage
extends Node2D
## Drives independent visual instances with a shared presentation clock.
## A sampled visual contact is never a gameplay hit.

signal visual_contact(instance_id: int, label: String, time_seconds: float, world: Transform2D)
signal asset_failed(path: String, message: String)

const Player = preload("motion_player.gd")
const EPS := 1e-9
const MAX_POOL := 16
const MAX_CUES := 256

@export var autoplay: bool = true
@export_range(0.0, 4.0, 0.05) var speed: float = 1.0
var time_seconds: float = 0.0
var playing: bool = false
var peak_instances: int = 0
var _next_id: int = 0
var _revision: int = 0
var _cues: Dictionary = {}
var _live: Dictionary = {}
var _pool: Array[Dictionary] = []
var _delivered: Dictionary = {}
var _fixture_ids: Array[int] = []


func _ready() -> void:
	playing = autoplay


func _process(delta: float) -> void:
	advance(delta)


func advance(delta: float) -> void:
	if not playing or not is_finite(delta) or delta <= 0.0 or not is_finite(speed) or speed <= 0.0:
		return
	var before: float = time_seconds
	time_seconds += delta * speed
	_sample()
	var revision := _revision
	for id: int in _fixture_ids.duplicate():
		if revision != _revision:
			return
		var cue: Dictionary = _cues.get(id, {})
		if not cue.is_empty() and float(cue.contact) > before + EPS and float(cue.contact) <= time_seconds + EPS:
			_deliver(id, cue)


func seek_time(value: float) -> void:
	## Pure reconstruction. Previewing or seeking never delivers past contacts.
	if not is_finite(value):
		return
	time_seconds = maxf(0.0, value)
	for id: int in _fixture_ids:
		if float(_cues[id].contact) <= time_seconds + EPS:
			_delivered[id] = true
	_sample()


func pause() -> void:
	playing = false


func play() -> void:
	playing = true


func step_frame(fps: float = 60.0) -> void:
	if is_finite(fps) and fps > 0.0:
		pause()
		seek_time(time_seconds + 1.0 / fps)


func reset() -> void:
	_revision += 1
	for id: int in _live.keys():
		_retire(id)
	_cues.clear()
	_fixture_ids.clear()
	_delivered.clear()
	time_seconds = 0.0
	peak_instances = 0


func _exit_tree() -> void:
	# The stage can be removed and attached again by a game-side pool.
	reset()
	playing = false


func actor_anchor(player: Node2D, anchor_id: String) -> Transform2D:
	## Use a timestamped provider for exact subframe event/particle history.
	if not is_instance_valid(player) or not player.has_method("has_anchor") or not player.has_anchor(anchor_id):
		return Transform2D.IDENTITY
	return player.global_transform * player.get_anchor_transform(anchor_id)


func start_fx(path: String, clip: String, options: Dictionary = {}) -> int:
	## Modes: fixed, follow, locked, detach. A locked cue without a world or
	## contact_time waits for contact(). An anchor_at callback takes stage seconds.
	var start: float = float(options.get("start_time", time_seconds))
	var contact_at: float = float(options.get("contact_time", INF))
	var mode: String = str(options.get("mode", "fixed"))
	if path.is_empty() or clip.is_empty() or not is_finite(start) or mode not in ["fixed", "follow", "locked", "detach"]:
		return -1
	var world: Variant = options.get("world")
	var frozen: Variant = world if mode in ["fixed", "locked"] else null
	if mode == "fixed" and frozen == null:
		frozen = Transform2D.IDENTITY
	if mode == "locked" and frozen != null and not is_finite(contact_at):
		contact_at = start
	var handle: Dictionary = _acquire(path)
	if handle.is_empty():
		return -1
	var player: Player = handle.player
	var clip_duration: float = player.get_animation_duration(clip)
	if clip_duration <= 0.0:
		_recycle(handle)
		asset_failed.emit(path, "Unknown FX animation %s" % clip)
		return -1
	var appearance: String = str(options.get("appearance", ""))
	if not appearance.is_empty() and appearance not in player.list_appearances():
		_recycle(handle)
		asset_failed.emit(path, "Unknown FX appearance %s" % appearance)
		return -1
	var lead := 0.0
	if options.get("sync_marker", false) and is_finite(contact_at):
		lead = player.get_effect_contact_time(clip)
		start = contact_at - lead
	var span: float = float(options.get("duration", clip_duration))
	if not is_finite(span) or span <= 0.0:
		_recycle(handle)
		return -1
	# Bound seek history for a stage kept alive across many combat rounds.
	if _cues.size() >= MAX_CUES:
		var old: int = _cues.keys()[0]
		if _live.has(old):
			_recycle(handle)
			return -1
		_cues.erase(old)
		_fixture_ids.erase(old)
		_delivered.erase(old)
	_next_id += 1
	var id := _next_id
	var cue := {"path":path, "clip":clip, "start":start, "contact":contact_at, "stop":INF, "clear":INF,
		"duration":minf(span + lead, clip_duration), "mode":mode, "world":frozen,
		"anchor_at":options.get("anchor_at", Callable()), "offset":options.get("offset", Transform2D.IDENTITY),
		"fx_anchor":str(options.get("fx_anchor", "")), "appearance":appearance,
		"seed":int(options.get("seed", -1)), "label":str(options.get("label", ""))}
	_cues[id] = cue
	# Retain a just-loaded player if it will draw now. Future cues are data only.
	if _visible(cue):
		var active := _activate(handle, cue)
		if active.is_empty():
			_cues.erase(id)
			return -1
		_live[id] = active
	else:
		_recycle(handle)
	_sample()
	return id


func contact(id: int, world: Variant = null) -> void:
	var cue: Dictionary = _cues.get(id, {})
	if cue.is_empty() or _delivered.has(id) or cue.clear <= time_seconds:
		return
	var captured: Variant = world if world is Transform2D else _anchor_at(cue, time_seconds)
	if cue.mode == "locked" and not is_finite(cue.contact):
		cue.start = time_seconds
	if cue.mode in ["locked", "detach"] and not is_finite(cue.contact):
		cue.world = captured
	cue.contact = time_seconds
	_sample()
	_deliver(id, cue)


func stop_emission(id: int) -> void:
	var cue: Dictionary = _cues.get(id, {})
	if not cue.is_empty():
		cue.stop = minf(cue.stop, time_seconds)
		_sample()


func clear_instance(id: int) -> void:
	var cue: Dictionary = _cues.get(id, {})
	if not cue.is_empty():
		cue.clear = minf(cue.clear, time_seconds)
		_retire(id)


func clear_all() -> void:
	for id: int in _cues.keys():
		clear_instance(id)


func get_instances() -> Dictionary:
	## Read-only diagnostics and a convenient host acceptance probe.
	var instances: Dictionary = {}
	for id: int in _live:
		var player: Player = _live[id].player
		instances[id] = {"transform":player.global_transform, "time":player.get_current_time(),
			"appearance":player.get_current_appearance(), "effects":player.get_effect_frame()}
	return instances


func get_cues() -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	for id: int in _cues:
		var cue: Dictionary = _cues[id]
		var canceled: bool = cue.clear < INF and cue.clear <= cue.contact
		result.append({"id":id,"label":cue.label,"start":cue.start,"contact":cue.contact,"canceled":canceled,
			"world":_transform_at(cue, cue.contact) if is_finite(cue.contact) and not canceled else null})
	return result


static func fixture(kind: String) -> Array[Dictionary]:
	if kind == "counter":
		return [{"time":0.2,"point":Vector2(36,-12),"label":"block","span":0.28,"mirror":true},
			{"time":0.34,"point":Vector2(98,-28),"label":"counter","span":0.62}]
	if kind == "clash":
		return [{"time":0.24,"point":Vector2(78,-24),"label":"clash","span":0.52}]
	var count: int = 8 if kind == "interrupt" else int(kind.trim_prefix("combo"))
	var rows: Array[Dictionary] = []
	if count not in [1, 2, 3, 5, 8] or (kind != "interrupt" and kind != "combo%d" % count):
		return rows
	for i: int in range(count):
		var row := {"time":0.2+i*0.17,"point":Vector2(82+(i%3)*28,-22-((i*11)%41)),"label":"strike","span":0.72}
		if kind == "interrupt" and i >= 3:
			row.clear = 0.54
		rows.append(row)
	return rows


func play_fixture(kind: String, path: String, clip: String, origin: Vector2 = Vector2.ZERO, options: Dictionary = {}) -> void:
	reset()
	# Expose clip overrides so a game can supply its own guard/counter/clash art.
	var clips: Dictionary = options.get("clips", {"block":"block", "clash":"clash"})
	var assets: Dictionary = options.get("assets", {})
	var strikes: Array = options.get("strike_clips", [])
	for row: Dictionary in fixture(kind):
		# A canceled strike can otherwise start its anticipation before the cutoff.
		if row.get("clear", INF) <= row.time:
			continue
		var world := Transform2D.IDENTITY
		world.origin = origin + row.point
		if row.get("mirror", false):
			world.x = -world.x
		var settings := options.merged({"mode":"fixed","world":world,"start_time":row.time,"sync_marker":true,
			"contact_time":row.time,"duration":row.span,"label":row.label}, true)
		var action := str(clips.get(row.label, clip))
		if row.label == "strike" and not strikes.is_empty():
			action = str(strikes[_fixture_ids.size() % strikes.size()])
		var id := start_fx(str(assets.get(row.label, path)), action, settings)
		if id != -1:
			_fixture_ids.append(id)
			if row.has("clear"):
				_cues[id].clear = row.clear
			if row.label == "block":
				_cues[id].stop = float(row.time) + 0.06
	play()


func _visible(cue: Dictionary) -> bool:
	return (
		time_seconds >= cue.start - EPS
		and time_seconds < minf(cue.clear, cue.start + cue.duration) - EPS
		and (cue.mode != "locked" or is_finite(cue.contact))
	)


func _anchor_at(cue: Dictionary, at: float) -> Transform2D:
	var provider: Callable = cue.anchor_at
	var world: Transform2D = provider.call(at) if provider.is_valid() else Transform2D.IDENTITY
	return world * cue.offset


func _transform_at(cue: Dictionary, at: float) -> Transform2D:
	match cue.mode:
		"fixed":
			return cue.world
		"locked":
			return cue.world if cue.world != null else _anchor_at(cue, cue.contact)
		"detach":
			if at >= cue.contact:
				return cue.world if cue.world != null else _anchor_at(cue, cue.contact)
	return _anchor_at(cue, at)


func _deliver(id: int, cue: Dictionary) -> void:
	if not _delivered.has(id) and cue.contact < cue.clear:
		_delivered[id] = true
		visual_contact.emit(id, cue.label, cue.contact, _transform_at(cue, cue.contact))


func _sample() -> void:
	for id: int in _live.keys():
		if not _visible(_cues[id]):
			_retire(id)
	for id: int in _cues:
		var cue: Dictionary = _cues[id]
		if cue.mode in ["locked", "detach"] and cue.world == null and is_finite(cue.contact) and cue.contact < cue.clear and time_seconds >= cue.contact:
			cue.world = _anchor_at(cue, cue.contact)
		if not _visible(cue):
			continue
		if not _live.has(id):
			var handle := _acquire(cue.path)
			if handle.is_empty():
				continue
			var active := _activate(handle, cue)
			if active.is_empty():
				cue.clear = -INF
				continue
			_live[id] = active
		var entry: Dictionary = _live[id]
		var player: Player = entry.player
		var source: Transform2D = entry.source
		var current: Transform2D = _transform_at(cue, time_seconds) * source
		player.global_transform = current
		var inverse: Transform2D = current.affine_inverse()
		var history := func(local: float) -> Transform2D: return inverse * _transform_at(cue, float(cue.start) + local) * source
		player.sample_effect_time(maxf(0.0,time_seconds - cue.start), cue.stop - cue.start, cue.seed, history)
	peak_instances = maxi(peak_instances, _live.size())


func _acquire(path: String) -> Dictionary:
	for i: int in range(_pool.size() - 1, -1, -1):
		if _pool[i].path == path:
			var reused: Dictionary = _pool.pop_at(i)
			return reused
	var player := Player.new()
	player.process_mode = Node.PROCESS_MODE_DISABLED
	player.hide()
	add_child(player)
	if player.load_asset(path) != OK:
		player.queue_free()
		asset_failed.emit(path, "Could not load FX asset")
		return {}
	var pivots: Dictionary = {}
	for id: String in player.get_anchor_names():
		pivots[id] = player.get_anchor_transform(id).origin
	return {"player":player,"path":path,"pivots":pivots,"appearance":player.get_current_appearance()}


func _activate(entry: Dictionary, cue: Dictionary) -> Dictionary:
	var player: Player = entry.player
	if player.select_animation_silent(cue.clip) != OK:
		_recycle(entry)
		asset_failed.emit(cue.path, "Could not select FX animation %s" % cue.clip)
		return {}
	var appearance: String = entry.appearance if cue.appearance.is_empty() else cue.appearance
	if appearance != player.get_current_appearance() and player.set_appearance(appearance) != OK:
		_recycle(entry)
		asset_failed.emit(cue.path, "Could not apply FX appearance %s" % appearance)
		return {}
	entry.source = Transform2D(0.0, -Vector2(entry.pivots.get(cue.fx_anchor, Vector2.ZERO)))
	player.show()
	return entry


func _retire(id: int) -> void:
	if _live.has(id):
		var entry: Dictionary = _live[id]
		_live.erase(id)
		_recycle(entry)


func _recycle(entry: Dictionary) -> void:
	var player: Player = entry.player
	player.hide()
	if player.get_current_appearance() != entry.appearance and player.set_appearance(entry.appearance) != OK:
		player.queue_free()
		return
	player.reset_effect_sample()
	player.transform = Transform2D.IDENTITY
	entry.erase("source")
	if _pool.size() < MAX_POOL:
		_pool.append(entry)
	else:
		player.queue_free()

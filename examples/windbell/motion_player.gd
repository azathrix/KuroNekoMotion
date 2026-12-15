class_name AtelierMotionPlayer
extends Node2D
## Playback-only runtime for canonical Atelier Motion version 2 presets.
## The web editor owns authoring; this node only loads, samples, and renders.

signal preset_loaded(preset_name: String)
signal animation_event(event_name: String, animation_name: String, time_seconds: float)
signal child_event(event_name: String, animation_id: String, time_seconds: float, path: Array)
signal animation_finished(animation_name: String)
signal runtime_error(message: String)

@export_file("*.json") var preset_path: String = ""
@export var autoplay_animation: String = "idle"
@export_range(0.0, 4.0, 0.05) var playback_speed: float = 1.0

var _document: Dictionary = {}
var _bones: Dictionary = {}
var _bone_order: Array[String] = []
var _world_transforms: Dictionary = {}
var _skin_world_transforms: Dictionary = {}
var _world_opacities: Dictionary = {}
var _animations: Array = []
var _active_animation: Dictionary = {}
var _tracks: Dictionary = {}
var _appearances: Dictionary = {}
var _appearance_name: String = "normal"
var _root_id: String = ""
var _preset_appearances: Dictionary = {}
var _appearance_overrides: Dictionary = {}
var _positions := PackedVector2Array()
var _canvas_size := Vector2.ONE
var _playhead: float = 0.0
var _playing: bool = false
var _state_revision: int = 0
var _layers: Array = []
var _atlas_textures: Dictionary = {}
var _arc_texel: Texture2D
# Only immutable image content is shared. A cache entry never keeps a GPU
# texture alive after the last player and its CanvasItems release it.
static var _shared_atlases: Dictionary = {}
var _layer_nodes: Dictionary = {}
var _layer_corners: Dictionary = {}
var _layer_vertices: Dictionary = {}
var _effect_frame: Dictionary = {}
var _effect_nodes: Dictionary = {}
var _effect_cache: Dictionary = {}
var _effect_glow: Texture2D
var _effect_particle_work: int = 0
var _effect_mesh_work: int = 0
var _effect_child_work: int = 0
var _effect_point_work: int = 0
var _particle_trail_points: Dictionary = {}
var _particle_meshes: Dictionary = {}
var _clocks: Dictionary = {}
var _linked: Dictionary = {}
var _blend: Dictionary = {}
var _main_scope: Dictionary = {}
var _shaders: Dictionary = {}
var _live_births: Array = []
var _tails: Array = []
var _fx_scope: Dictionary = {}
var _stage_emission_end: float = INF
var _stage_seed: int = -1
var _stage_transform_at: Callable
var _has_world_particles := false
var _effect_host_history: Array = []
var _effect_host_transform := Transform2D.IDENTITY
const EPS := 1e-9



func _ready() -> void:
	if not preset_path.is_empty():
		var error: Error = load_asset(preset_path)
		if error == OK and not autoplay_animation.is_empty():
			play_animation(autoplay_animation)


func _process(delta: float) -> void:
	if _playing:
		_advance(delta * maxf(playback_speed, 0.0), delta)
	elif not _tails.is_empty() and not _active_animation.is_empty() and not _active_animation.get("loop", false) and _playhead >= _active_animation.duration:
		_age_tails(delta)
		_apply_effect_pose()
	elif _has_world_particles and not _effect_host_transform.is_equal_approx(global_transform):
		_apply_effect_pose()


func get_preset_type(preset_root_id: String = "") -> String:
	## Omit the ID for the main preset; nested preset roots expose the same contract.
	var node: Dictionary = _bones.get(_root_id if preset_root_id.is_empty() else preset_root_id, {})
	return str(node.get("preset", {}).get("type", ""))


func get_preset_roots() -> Array[Dictionary]:
	## Main and nested preset roots, with stable exported IDs for game-side calls.
	var roots: Array[Dictionary] = []
	for id: String in _bone_order:
		var node: Dictionary = _bones[id]
		if node.has("preset"):
			roots.append({"id":id, "type":str(node["preset"]["type"]), "name":str(node.get("name", id))})
	return roots


func _appearance_palette(preset_root_id: String) -> Dictionary:
	if preset_root_id.is_empty() or preset_root_id == _root_id:
		return _appearances
	return _bones.get(preset_root_id, {}).get("preset", {}).get("appearances", {})


func has_anchor(id: String) -> bool:
	## Named anchor nodes and existing bone/sprite pivots are valid attachment points.
	return _bones.has(id) and _bones[id].get("kind", "bone") != "node"


func get_anchor_names() -> PackedStringArray:
	## Returns the author-defined anchor IDs, in parent-first order.
	var names := PackedStringArray()
	for id: String in _bone_order:
		if _bones[id].get("kind", "bone") == "anchor":
			names.append(id)
	return names


func get_anchor(id: String) -> Vector2:
	## Current pivot in this player's local canvas. For scene space use to_global(...).
	return get_anchor_transform(id).origin


func get_anchor_transform(id: String) -> Transform2D:
	## Full affine attachment in the player's local canvas, including shear and reflection.
	if not has_anchor(id):
		return Transform2D.IDENTITY
	var node: Dictionary = _bones[id]
	var delta: Transform2D = _world_transforms[id]
	delta.origin = delta * Vector2(float(node["x"]), float(node["y"]))
	return delta


func get_layer_opacities() -> Dictionary:
	## Blended alpha before visibility and the game scene's external CanvasItem modulate.
	var values: Dictionary = {}
	for id: String in _layer_nodes:
		var node: Polygon2D = _layer_nodes[id]
		values[id] = node.self_modulate.a
	return values


func get_effect_frame() -> Dictionary:
	## Deterministic authored particles and trails in asset-local canvas coordinates.
	## A deep copy prevents gameplay code from mutating the loaded asset or renderer.
	if _effect_frame.is_empty():
		return {"time":get_current_time(), "particles":[], "ribbons":[], "bounds":null, "truncated":false}
	return _effect_frame.duplicate(true)


func load_asset(path: String) -> Error:
	## Loads one canonical preset. Relative image paths are relative to this file.
	var file: FileAccess = FileAccess.open(path, FileAccess.READ)
	if file == null:
		return _fail("Cannot open asset: %s" % path, FileAccess.get_open_error())
	var parser := JSON.new()
	var parse_error: Error = parser.parse(file.get_as_text())
	if parse_error != OK:
		return _fail("JSON line %d: %s" % [parser.get_error_line(), parser.get_error_message()], parse_error)
	if not parser.data is Dictionary:
		return _fail("Asset root must be an object.", ERR_INVALID_DATA)
	return _install_document(parser.data, path)


func _install_document(candidate: Dictionary, path: String) -> Error:
	var validation_error: String = _validate_document(candidate)
	if not validation_error.is_empty():
		return _fail(validation_error, ERR_INVALID_DATA)
	var atlas_textures: Dictionary = {}
	var loaded_sources: Dictionary = {}
	for key: String in _shared_atlases.keys():
		if _shared_atlases[key].get_ref() == null:
			_shared_atlases.erase(key)
	for texture_id: String in candidate["textures"]:
		var source: String = str(candidate["textures"][texture_id]["src"])
		var atlas: Texture2D = loaded_sources.get(source)
		var digest := source.sha256_text() if atlas == null and source.begins_with("data:image/") else ""
		if not digest.is_empty() and _shared_atlases.has(digest):
			atlas = _shared_atlases[digest].get_ref()
		if atlas == null:
			atlas = _read_texture(source, path.get_base_dir())
			if atlas == null:
				return ERR_CANT_OPEN
			if not digest.is_empty():
				_shared_atlases[digest] = weakref(atlas)
		loaded_sources[source] = atlas
		atlas_textures[texture_id] = atlas
	_mount_document(candidate,atlas_textures,path,false)
	return OK


func _mount_document(candidate: Dictionary, atlas_textures: Dictionary, path: String, prepared: bool) -> void:
	# Commit only after the complete preset and every texture were successfully read.
	_state_revision += 1
	_document = candidate
	_reset_clocks()
	_atlas_textures = atlas_textures
	_clear_layer_nodes()
	_clear_effect_nodes()
	_bones.clear()
	_root_id = ""
	_preset_appearances.clear()
	_appearance_overrides.clear()
	_bone_order.clear()
	_world_transforms.clear()
	_world_opacities.clear()
	for bone: Dictionary in _document["bones"]:
		_bones[str(bone["id"])] = bone
		if bone.get("parent", null) == null or str(bone.get("parent", "")).is_empty():
			_root_id = str(bone["id"])
		elif bone.has("preset"):
			_preset_appearances[str(bone["id"])] = str(bone["preset"]["appearance"])
	for bone_id: String in _bones:
		_append_bone_in_parent_order(bone_id)
	var canvas: Dictionary = _document["canvas"]
	_canvas_size = Vector2(float(canvas["width"]), float(canvas["height"]))
	_positions.clear()
	_animations = _document.animations
	if not prepared:
		_prepare_animation_tracks()
	_appearances = _document.get("appearances", {})
	_appearance_name = "normal"
	if _appearances.has(str(_document.get("appearance", "normal"))):
		_appearance_name = str(_document.get("appearance", "normal"))
	_active_animation = {}
	_main_scope = {"wardrobe":{}}
	_linked = {"layers":{}}
	_last_order = ""
	_tracks = {}
	_playhead = 0.0
	_playing = false
	_create_layer_nodes()
	_create_effect_nodes()
	_apply_layer_textures(_appearance_name)
	_apply_pose()
	preset_loaded.emit(str(_document.get("name", path.get_file())))


func _prepare_animation_tracks() -> void:
	for animation: Dictionary in _animations + _document.get("subClips", {}).values():
		# Consecutive speed pieces share particle ownership and nested clocks.
		# Segment IDs and reported loop numbers still belong to each piece.
		for track: Dictionary in animation.get("childTracks", []):
			var previous: Dictionary = {}
			for i: int in range(track.segments.size()):
				var segment: Dictionary = track.segments[i]
				segment._run = i
				segment._cycles = 0
				if segment.get("continues", false):
					var duration: float = _document.subClips[segment.clip].duration
					var end: float = previous.offset + _segment_limit(previous, duration) * previous.speed
					segment._run = previous._run
					segment._cycles = previous._cycles + floori((end + EPS) / duration)
				previous = segment
		for properties: Dictionary in animation.get("propertyTracks", {}).values():
			for curve: Array in properties.values():
				curve.sort_custom(_key_before)
		var animation_tracks: Dictionary = animation.get("tracks", {})
		for bone_id: String in animation_tracks:
			var keys: Array = animation_tracks[bone_id]
			keys.sort_custom(_key_before)
			if keys.any(func(k: Dictionary) -> bool: return k.has("channels")):
				# Prepare independent curves once. Each entry is a shallow copy,
				# so the index never references itself or the caller's document.
				var fields: Array = []
				for channel: String in ["x", "y", "rotation", "sx", "sy", "opacity"]:
					var lane: Array = []
					for point: Dictionary in keys:
						if not point.has("channels") or channel in point.channels:
							var entry := point.duplicate()
							entry.merge(point.get("fieldEasing", {}).get(channel, {}), true)
							lane.append(entry)
					fields.append(lane)
				keys[0]._field_lanes = fields
		var events: Array = animation.get("events", [])
		events.sort_custom(_key_before)


func play_animation(animation_name: String, blend_seconds: float = 0.0, keep_particles: bool = false, emit_events: bool = true) -> Error:
	## Accepts either an animation ID or its display name. Starts at time zero.
	for animation: Dictionary in _animations:
		if str(animation.get("id", "")) == animation_name or str(animation.get("name", "")) == animation_name:
			if not is_finite(blend_seconds) or blend_seconds < 0.0:
				return _fail("Invalid blend duration.", ERR_INVALID_PARAMETER)
			var frozen: Dictionary = {}
			if blend_seconds > 0 and not _active_animation.is_empty():
				frozen = _freeze_pose(blend_seconds)
			var particles: Array = _tails + _live_births if keep_particles else []
			_reset_clocks()
			_tails = particles.slice(-4096)
			_blend = frozen
			_state_revision += 1
			_active_animation = animation
			_tracks = animation.get("tracks", {})
			if not _blend.is_empty():
				for id: String in _tracks:
					var authored: Dictionary = {}
					for key: Dictionary in _tracks[id]:
						if key.has("channels"):
							for field: String in key.channels:
								authored[field] = true
						else:
							authored.merge(key)
					_blend.authored[id] = authored
			_playhead = 0.0
			_playing = emit_events
			_apply_pose()
			if emit_events:
				_emit_start_events()
			return OK
	return _fail("Unknown animation: %s" % animation_name, ERR_DOES_NOT_EXIST)


func set_appearance(appearance_name: String, preset_root_id: String = "") -> Error:
	## A nested root owns independent skin state. Every change preserves the clock.
	var id: String = _root_id if preset_root_id.is_empty() else preset_root_id
	if get_preset_type(id).is_empty():
		return _fail("Unknown preset root: %s" % id, ERR_DOES_NOT_EXIST)
	if not _appearance_palette(id).has(appearance_name):
		return _fail("Unknown appearance %s for preset %s." % [appearance_name, id], ERR_DOES_NOT_EXIST)
	var error: Error = _apply_layer_textures(appearance_name, id)
	if error == OK:
		if id == _root_id:
			_appearance_name = appearance_name
		else:
			_preset_appearances[id] = appearance_name
			_appearance_overrides[id] = true
		_apply_layer_pose()
	return error


func get_animation_duration(animation_name: String) -> float:
	for animation: Dictionary in _animations:
		if animation_name == str(animation.get("id", "")) or animation_name == str(animation.get("name", "")):
			return float(animation.duration)
	return 0.0


func select_animation_silent(animation_name: String) -> Error:
	## An externally driven FX instance never emits the preset's own markers.
	reset_effect_sample()
	return play_animation(animation_name, 0.0, false, false)


func get_effect_contact_time(animation_name: String) -> float:
	for animation: Dictionary in _animations:
		if animation_name != str(animation.get("id", "")) and animation_name != str(animation.get("name", "")):
			continue
		for event: Dictionary in animation.get("events", []):
			var name: String = str(event.get("name", "")).to_lower()
			if ["contact", "hit", "impact", "clash", "block", "命中", "接触", "格挡"].any(func(word: String) -> bool: return word in name):
				return float(event.time)
		break
	return 0.0


func sample_effect_time(time_seconds: float, emission_end: float = INF, seed: int = -1, transform_at: Callable = Callable()) -> void:
	## Pipeline-local transform sampled in the stage's current instance space.
	_stage_emission_end = emission_end
	_stage_seed = seed
	_stage_transform_at = transform_at
	seek_time(time_seconds)
	_stage_transform_at = Callable()


func reset_effect_sample() -> void:
	_stage_emission_end = INF
	_stage_seed = -1
	_stage_transform_at = Callable()
	pause()
	_reset_clocks()
	_effect_frame.clear()
	for node: EffectCanvas in _effect_nodes.values():
		node.particles.clear()
		node.ribbons.clear()
		node.hide()
		node.queue_redraw()


func seek_time(time_seconds: float) -> void:
	## Scrubbing never emits gameplay events. It does not change play/pause state.
	if not is_finite(time_seconds):
		return
	_reset_clocks()
	_state_revision += 1
	if _active_animation.is_empty():
		_playhead = 0.0
	else:
		var duration: float = float(_active_animation["duration"])
		_playhead = fposmod(time_seconds, duration) if bool(_active_animation.get("loop", false)) else clampf(time_seconds, 0.0, duration)
	_apply_pose()


func pause() -> void:
	_state_revision += 1
	_playing = false


func play() -> void:
	## Resumes the current animation, or starts the first one if none is selected.
	if _active_animation.is_empty():
		if not _animations.is_empty():
			play_animation(str(_animations[0].get("id", _animations[0].get("name", ""))))
		return
	_state_revision += 1
	_playing = true
	if not bool(_active_animation.get("loop", false)) and _playhead >= float(_active_animation["duration"]):
		_playhead = 0.0
		_reset_clocks()
		_apply_pose()
		_emit_start_events()


func is_playing() -> bool:
	return _playing


func get_animation_names() -> PackedStringArray:
	var names := PackedStringArray()
	for animation: Dictionary in _animations:
		names.append(str(animation.get("name", animation.get("id", ""))))
	return names


func list_appearances(preset_root_id: String = "") -> PackedStringArray:
	return PackedStringArray(_appearance_palette(preset_root_id).keys())


func get_current_appearance(preset_root_id: String = "") -> String:
	if preset_root_id.is_empty() or preset_root_id == _root_id:
		return _appearance_name
	return str(_preset_appearances.get(preset_root_id, ""))


func get_current_time() -> float:
	if _active_animation.is_empty():
		return 0.0
	var duration: float = float(_active_animation["duration"])
	return fposmod(_playhead, duration) if bool(_active_animation.get("loop", false)) else clampf(_playhead, 0.0, duration)


func get_canvas_size() -> Vector2:
	return _canvas_size


func get_vertex_positions() -> PackedVector2Array:
	## Read-only snapshot, useful for integration checks.
	return _positions.duplicate()


func get_render_mode() -> String:
	return "layers"


func get_layer_corners() -> Dictionary:
	## Read-only, global character-space quad corners keyed by layer ID.
	return _layer_corners.duplicate(true)


func get_layer_vertices() -> Dictionary:
	## Character-space vertices by layer. Skins use row-major order, quads TL, TR, BR, BL.
	return _layer_vertices.duplicate(true)


func get_layer_texture_ids() -> Dictionary:
	var selected: Dictionary = {}
	for layer: Dictionary in _layers:
		selected[str(layer["id"])] = _layer_texture_id(layer, _appearance_name)
	return selected


func _advance(delta: float, wall: float = -1.0) -> void:
	if wall < 0.0:
		wall = delta
	if _active_animation.is_empty() or wall <= 0.0 or delta < 0.0:
		return
	var previous_time: float = _playhead
	var revision: int = _state_revision
	var duration: float = float(_active_animation["duration"])
	var looping: bool = bool(_active_animation.get("loop", false))
	_playhead += delta
	if not looping:
		_playhead = minf(_playhead, duration)
		if delta > 0.0:
			wall *= (_playhead - previous_time) / delta
	var events: Array = _step_links(previous_time, _playhead, wall, false)
	_age_tails(wall)
	if not _blend.is_empty() and _playhead >= _blend.duration:
		_blend = {}
	for birth: Dictionary in _live_births:
		if (not looping and _playhead >= duration) or (birth.has("owner") and _clock_ended(birth.owner)):
			birth.age += wall * birth.rate
			if birth.age < birth.limit and _tails.size() < 4096:
				_tails.append(birth)
	_apply_pose()
	_emit_crossed_events(previous_time, _playhead, duration, looping, events)
	# Gameplay handlers may change animation, seek, or pause in an event callback.
	if revision != _state_revision:
		return
	if not looping and _playhead >= duration:
		_playing = false
		animation_finished.emit(str(_active_animation.get("name", _active_animation.get("id", ""))))


func _reset_clocks() -> void:
	_clocks = {}
	_linked = {}
	_blend = {}
	_tails = []
	_live_births = []
	_fx_scope = {}
	_effect_host_history.clear()


func get_clip_states() -> Dictionary:
	return _linked.get("states", {}).duplicate(true)


func _segment_limit(seg: Dictionary, duration: float) -> float:
	var span: float = duration - seg.offset
	if seg.loop:
		span = duration * seg.repetitions if seg.repetitions > 0 else INF
	return minf(seg.duration, span / seg.speed)


func _clock_ended(owner: Array) -> bool:
	for token: Dictionary in owner:
		if not _clocks.has(token.id) or _clocks[token.id].epoch != token.epoch or _clocks[token.id].finished:
			return true
	return false


func _step_links(start: float, finish: float, wall: float, entering: bool) -> Array:
	var pending: Array = []
	if not _active_animation.has("childTracks"):
		return pending
	var duration: float = _active_animation.duration
	var cycle: int = floori(start / duration) if _active_animation.get("loop", false) else 0
	var last: int = floori(finish / duration) if _active_animation.get("loop", false) else 0
	var budget := [16384]
	for i: int in range(cycle, last + 1):
		if budget[0] <= 0:
			break
		var a: float = maxf(i * duration, start)
		var b: float = minf((i + 1) * duration, finish)
		var elapsed: float = wall * (b - a) / (finish - start) if finish > start else wall
		_visit_links(_active_animation, a - i * duration, b - i * duration, a, b, elapsed, entering or i > cycle, [], str(i), pending, budget, b >= (i + 1) * duration - EPS)
	return pending


# Each interval owns its right boundary. A speed cut restarts local elapsed
# time while keeping the same child clock for the continuous source interval.
func _visit_links(anim: Dictionary, start: float, finish: float, outer_a: float, outer_b: float, wall: float, entering: bool, path: Array, epoch: String, pending: Array, budget: Array, ending: bool) -> void:
	budget[0] -= 1
	if budget[0] < 0:
		return
	var span: float = finish - start
	if not path.is_empty():
		for event: Dictionary in anim.get("events", []):
			if event.time > finish + EPS or (event.time < start - EPS if entering else event.time <= start + EPS):
				continue
			var at: float = lerpf(outer_a, outer_b, clampf((event.time - start) / span, 0, 1)) if span > 0 else outer_a
			pending.append({"event":event, "clip":anim.id, "time":at, "path":path.duplicate(true)})
	for track: Dictionary in anim.get("childTracks", []):
		for i: int in range(track.segments.size()):
			var seg: Dictionary = track.segments[i]
			var next: float = track.segments[i + 1].start if i + 1 < track.segments.size() else INF
			if seg.start > finish + EPS or next <= start + EPS:
				continue
			var clip: Dictionary = _document.subClips[seg.clip]
			var a: float = maxf(start, seg.start)
			var b: float = minf(finish, next)
			var ta: float = clampf((a - start) / span, 0, 1) if span > 0 else 0.0
			var tb: float = clampf((b - start) / span, 0, 1) if span > 0 else 1.0
			var token: String = epoch + "/" + str(seg._run)
			var state: Dictionary = _clocks.get(track.placement, {})
			var initial: bool = state.get("epoch", "") != token or state.index != i
			if initial:
				state = {"epoch":token, "index":i, "elapsed":maxf(0.0, a - seg.start), "history":[[a, a - seg.start]]}
				_clocks[track.placement] = state
			var before: float = state.elapsed
			var dt: float = wall * (tb - ta) if seg.mode == "independent" else b - a
			var limit: float = _segment_limit(seg, clip.duration)
			state.elapsed = before + maxf(0.0, dt)
			state.finished = state.elapsed >= limit - EPS
			if seg.mode == "independent" and dt > 0:
				var history: Array = state.history
				if history.size() >= 2 and absf((history[-1][0] - history[-2][0]) * dt - (history[-1][1] - history[-2][1]) * (b - a)) < 1e-12:
					history.pop_back()
				history.append([b, state.elapsed])
			if before >= limit - EPS:
				continue
			var first: float = seg.offset + before * seg.speed
			var last: float = seg.offset + minf(limit, state.elapsed) * seg.speed
			var cycle: int = floori((first + EPS) / clip.duration)
			var pos: float = first
			var enter: bool = initial and not seg.get("continues", false) and (entering or seg.start > start + EPS) and before < EPS
			var continues: bool = i + 1 < track.segments.size() and track.segments[i + 1].get("continues", false)
			var interrupted: bool = (ending and b >= finish - EPS) or ((next <= finish + EPS or state.finished) and not continues)
			while budget[0] > 0:
				var end: float = minf(last, (cycle + 1) * clip.duration)
				var route: Array = path + [{"instanceId":track.localId,"segmentId":seg.id,"cycle":cycle}]
				var u: float = lerpf(ta, tb, (pos - first) / (dt * seg.speed)) if dt > 0 else ta
				var v: float = lerpf(ta, tb, (end - first) / (dt * seg.speed)) if dt > 0 else tb
				var final: bool = end >= last - EPS
				_visit_links(clip, maxf(0, pos - cycle * clip.duration), end - cycle * clip.duration, lerpf(outer_a, outer_b, u), lerpf(outer_a, outer_b, v), wall * (v - u), enter, route, token + ":" + str(cycle + seg._cycles), pending, budget, not final or interrupted)
				if not seg.loop or last < (cycle + 1) * clip.duration - EPS or (final and interrupted):
					break
				cycle += 1
				pos = cycle * clip.duration
				enter = true


func _clock_value(history: Array, time: float, axis: int) -> float:
	for i: int in range(history.size() - 1, 0, -1):
		var a: Array = history[i - 1]
		var b: Array = history[i]
		if time >= a[axis] - EPS and b[axis] > a[axis]:
			return lerpf(a[1-axis], b[1-axis], (time - a[axis]) / (b[axis] - a[axis]))
	return history[0][1-axis] + time - history[0][axis]


# Resolve order and mask indices in the same clock domain as their deforms.
func _motion_scope(clip: Dictionary, time: float) -> Dictionary:
	var costumes: Array = clip.get("wardrobe", [])
	var index := _upper_key(costumes, time + EPS) - 1
	var mesh: Dictionary = clip.get("meshMotion", {})
	var orders: Array = mesh.get("order", [])
	var cursor := _upper_key(orders, time + EPS) - 1
	var order: Dictionary = orders[cursor] if cursor >= 0 else {}
	var slots := {}
	for i in order.get("ids", []).size():
		slots[order.ids[i]] = i
	return {"clip":clip,"time":time,"wardrobe":costumes[index] if index >= 0 else {},"mesh":mesh,"order":order,"slots":slots}


func _frame_at(time: float) -> Dictionary:
	var frame := {"poses":{}, "images":{}, "effects":{}, "states":{}, "nodes":{}, "layers":{}, "signature":[]}
	if _active_animation.has("childTracks"):
		var cycle: int = floori(_playhead / _active_animation.duration) if _active_animation.get("loop", false) else 0
		_resolve_tracks(_active_animation, time, frame, [], str(cycle), 1.0, true)
	return frame


func _resolve_tracks(anim: Dictionary, time: float, frame: Dictionary, chain: Array, epoch: String, rate: float, active: bool) -> void:
	for track: Dictionary in anim.get("childTracks", []):
		var index: int = track.segments.size() - 1
		while index >= 0 and time < track.segments[index].start - EPS:
			index -= 1
		var placement := [track.x, track.y, 0.0, track.scale, track.scale, 0.0]
		if not track.segments[0].get("fixed", false):
			frame.poses[track.placement] = placement
		if index < 0:
			continue
		var seg: Dictionary = track.segments[index]
		var clip: Dictionary = _document.subClips[seg.clip]
		var token: String = epoch + "/" + str(seg._run)
		var clock: Dictionary = _clocks.get(track.placement, {})
		var independent: bool = seg.mode == "independent"
		var history: Array = clock.history if independent and clock.get("epoch") == token else []
		var elapsed: float = maxf(0.0, time - seg.start)
		if not history.is_empty():
			elapsed = clock.elapsed if time >= history[-1][0] - EPS else _clock_value(history, time, 0)
		var limit: float = _segment_limit(seg, clip.duration)
		var finished: bool = elapsed >= limit - EPS
		var raw: float = seg.offset + (limit if finished else elapsed) * seg.speed
		var cycle: int = maxi(0, floori((raw + (-EPS if finished else EPS)) / clip.duration)) if seg.loop else 0
		var local: float = clampf(raw - cycle * clip.duration, 0.0, clip.duration)
		var alpha := 0.0 if finished and seg.stopMode != "hold" else 1.0
		if seg.fadeIn > EPS:
			alpha *= clampf(elapsed / seg.fadeIn, 0, 1)
		if seg.fadeOut > EPS:
			alpha *= clampf((seg.duration - elapsed) / seg.fadeOut, 0, 1)
		frame.states[track.id] = {"time":local,"cycle":cycle,"segmentId":seg.id,"animationId":clip.id,"active":not finished,"alpha":alpha,"mode":seg.mode}
		if alpha <= EPS:
			continue
		placement[5] = alpha
		if track.has("scope"):
			var scope := _motion_scope(clip, local)
			scope.layout = track.scope
			for id: String in track.scope.nodes:
				if id != track.placement:
					frame.nodes[id] = scope
			for id: String in track.scope.depths:
				frame.layers[id] = scope
			frame.signature.append([track.id, clip.id, scope.order.get("time",-1), scope.wardrobe.get("time",-1)])
		var child_rate: float = (1.0 if independent else rate) * seg.speed
		var route: Array = chain + [{"id":track.placement,"epoch":token,"time":local,"elapsed":elapsed,"pieces":track.segments,"index":index,"parent":time,"history":history}]
		for id: String in clip.tracks:
			frame.poses[id] = _fx_pose(clip.tracks[id], local, clip.duration, clip.loop and local != clip.duration)
		for id: String in clip.get("imageTracks", {}):
			frame.images[id] = {"keys":clip.imageTracks[id],"time":local}
		if active and not finished:
			for id: String in clip.get("effects", {}):
				frame.effects[id] = {"clip":clip, "time":local, "chain":route, "rate":child_rate}
		_resolve_tracks(clip, local, frame, route, token + ":" + str(cycle + seg._cycles), child_rate, active and not finished)


func _numeric_pose(id: String, time: float, frame: Dictionary) -> Array:
	var pose: Array
	if frame.poses.has(id):
		pose = frame.poses[id]
	else:
		pose = _fx_pose(_tracks.get(id, []), time, _active_animation.get("duration", 1.0), _active_animation.get("loop", false))
	if _blend.is_empty() or time >= _blend.duration:
		return pose
	var weight: float = smoothstep(0.0, _blend.duration, time)
	var old: Array = _blend.poses[id]
	var mixed: Array = []
	var channels: Array = ["x", "y", "rotation", "sx", "sy", "opacity"]
	for i: int in range(6):
		var value: float = pose[i]
		var mask: Dictionary = _active_animation.get("blendMask", {})
		var child_mask: Dictionary = frame.nodes.get(id, {}).get("clip", {}).get("blendMask", {})
		if (not mask.is_empty() and (id not in mask.bones or channels[i] not in mask.channels)) \
				or (not child_mask.is_empty() and (id not in child_mask.bones or channels[i] not in child_mask.channels)) \
				or (not frame.poses.has(id) and not _blend.authored.get(id, {}).has(channels[i])):
			value = old[i]
		if i == 2:
			value = old[i] + fposmod(value - old[i] + 180.0, 360.0) - 180.0
		mixed.append(lerpf(old[i], value, weight))
	return mixed


func _freeze_pose(seconds: float) -> Dictionary:
	var frozen := {"duration":seconds, "poses":{}, "images":{}, "authored":{}, "layers":_linked.layers, "signature":_linked.signature}
	for id: String in _bone_order:
		if _bones[id].get("hidden", false):
			continue
		frozen.poses[id] = _numeric_pose(id, get_current_time(), _linked)
	for layer: Dictionary in _layers:
		if layer.has("_image"):
			frozen.images[layer.id] = [layer._image]
	return frozen


func _current_pose(id: String, duration: float, looping: bool) -> NodeSample:
	if _blend.is_empty() and not _linked.poses.has(id):
		return _sample_node(_tracks.get(id, []), _playhead, duration, looping)
	var v: Array = _numeric_pose(id, get_current_time(), _linked)
	var result := NodeSample.new()
	result.offset = Vector2(v[0], v[1])
	result.rotation = v[2]
	result.scale = Vector2(v[3], v[4])
	result.opacity = v[5]
	return result


func _apply_pose() -> void:
	if _document.is_empty():
		return
	_skin_world_transforms.clear()
	_linked = _frame_at(get_current_time())
	# Discrete attachment choices switch at the same midpoint as image keys.
	# The target clock and events still start at the interruption, not halfway.
	if not _blend.is_empty() and _playhead < _blend.duration * 0.5:
		_linked.layers = _blend.layers
		_linked.signature = _blend.signature
	_main_scope = _motion_scope(_active_animation, get_current_time())
	var duration: float = float(_active_animation.get("duration", 1.0))
	var looping: bool = bool(_active_animation.get("loop", false))
	for bone_id: String in _bone_order:
		var bone: Dictionary = _bones[bone_id]
		if bone.get("hidden", false):
			_world_transforms[bone_id] = Transform2D.IDENTITY
			_world_opacities[bone_id] = 0.0
			continue
		# Node has no CanvasItem transform or modulation. A logical parent starts
		# a new spatial chain, exactly like Node between two Godot CanvasItems.
		if bone.get("kind", "bone") == "node":
			_world_transforms[bone_id] = Transform2D.IDENTITY
			_world_opacities[bone_id] = 1.0
			continue
		var pose: NodeSample = _current_pose(bone_id, duration, looping)
		var local_delta: Transform2D = _animation_delta(bone, pose)
		var parent_id: String = str(bone.get("parent", "")) if bone.get("parent", null) != null else ""
		var parent_transform: Transform2D = _world_transforms.get(parent_id, Transform2D.IDENTITY)
		if bone.get("rigidParent", false):
			var pivot := Vector2(bone.x,bone.y)
			var rotation_angle := parent_transform.x.angle() if parent_transform.x.length() > 1e-7 else parent_transform.y.angle()-PI/2
			var rigid := Transform2D(rotation_angle, Vector2.ZERO)
			rigid.origin = parent_transform * pivot - rigid * pivot
			parent_transform = rigid
		# Initial placement stays separate from animation channels. Keeping both
		# complete affine matrices preserves non-uniform parent scaling and shear.
		_world_transforms[bone_id] = parent_transform * _setup_delta(bone) * local_delta
		_world_opacities[bone_id] = float(_world_opacities.get(parent_id, 1.0)) * pose.opacity
	_apply_layer_pose()
	_apply_effect_pose()


func _animation_delta(bone: Dictionary, pose: NodeSample) -> Transform2D:
	var pivot := Vector2(float(bone["x"]), float(bone["y"]))
	var scope: Dictionary = _linked.nodes.get(bone.id, _main_scope)
	var basis := _track_values(scope.mesh.get("basis", {}).get(bone.id, []), scope.time, true)
	if not basis.is_empty():
		var axis := Vector2.from_angle(deg_to_rad(pose.rotation))
		var scale_x: float = pose.scale.x * (basis[2] if basis.size()==4 else 1.0)
		var scale_y: float = pose.scale.y * basis[1] * (basis[3] if basis.size()==4 else 1.0)
		return Transform2D(axis * scale_x, axis*basis[0]+Vector2(-axis.y,axis.x)*scale_y,pivot+pose.offset) * Transform2D(0.0,-pivot)
	return Transform2D(deg_to_rad(pose.rotation), pose.scale, 0.0, pivot + pose.offset) * Transform2D(0.0, -pivot)


func _setup_delta(bone: Dictionary) -> Transform2D:
	var setup: Dictionary = bone.get("setupTransform", {})
	if setup.is_empty():
		return Transform2D.IDENTITY
	var pivot := Vector2(float(bone["x"]), float(bone["y"]))
	var offset := Vector2(float(setup.get("x", 0.0)), float(setup.get("y", 0.0)))
	var size := Vector2(float(setup.get("sx", 1.0)), float(setup.get("sy", 1.0)))
	return Transform2D(deg_to_rad(float(setup.get("rotation", 0.0))), size, 0.0, pivot + offset) * Transform2D(0.0, -pivot)


func _skin_transforms(owner: String) -> Dictionary:
	# A skinned image can be weighted to bones outside its display parent branch.
	# Its initial placement must still move the complete attachment. Remove the
	# owner's setup path once, then restore the owner-space correction on every
	# influence. Cache per owner and pose, never per vertex.
	if _skin_world_transforms.has(owner):
		return _skin_world_transforms[owner]
	var setup_path: Dictionary = {}
	var cursor: String = owner
	while not cursor.is_empty():
		var ancestor: Dictionary = _bones[cursor]
		if ancestor.get("kind", "bone") == "node":
			break
		if ancestor.has("setupTransform"):
			setup_path[cursor] = true
		cursor = "" if ancestor.get("parent", null) == null else str(ancestor["parent"])
	if setup_path.is_empty():
		_skin_world_transforms[owner] = _world_transforms
		return _world_transforms
	var neutral: Dictionary = {}
	var duration: float = float(_active_animation.get("duration", 1.0))
	var looping: bool = bool(_active_animation.get("loop", false))
	for id: String in _bone_order:
		var bone: Dictionary = _bones[id]
		if bone.get("hidden", false) or bone.get("kind", "bone") == "node":
			neutral[id] = Transform2D.IDENTITY
			continue
		var pose: NodeSample = _current_pose(id, duration, looping)
		var parent: String = "" if bone.get("parent", null) == null else str(bone["parent"])
		var setup: Transform2D = Transform2D.IDENTITY if setup_path.has(id) else _setup_delta(bone)
		neutral[id] = neutral.get(parent, Transform2D.IDENTITY) * setup * _animation_delta(bone, pose)
	var correction: Transform2D = _world_transforms[owner] * neutral[owner].affine_inverse()
	var transforms: Dictionary = {}
	for id: String in _bone_order:
		transforms[id] = correction * neutral[id]
	_skin_world_transforms[owner] = transforms
	return transforms


class NodeSample:
	var offset := Vector2.ZERO
	var rotation: float = 0.0
	var scale := Vector2.ONE
	var opacity: float = 1.0

	func _init(key: Dictionary = {}) -> void:
		offset = Vector2(float(key.get("x", 0.0)), float(key.get("y", 0.0)))
		rotation = float(key.get("rotation", 0.0))
		scale = Vector2(float(key.get("sx", 1.0)), float(key.get("sy", 1.0)))
		opacity = float(key.get("opacity", 1.0))


func _sample_track(keys: Array, time_seconds: float, duration: float, looping: bool) -> Vector3:
	# Legacy callers expect the original three motion channels.
	var result := _sample_node(keys, time_seconds, duration, looping)
	return Vector3(result.offset.x, result.offset.y, result.rotation)


func _sample_node(keys: Array, time_seconds: float, duration: float, looping: bool) -> NodeSample:
	if keys.is_empty():
		return NodeSample.new()
	if keys[0].has("_field_lanes"):
		var values := _fx_pose(keys, time_seconds, duration, looping)
		return NodeSample.new({"x": values[0], "y": values[1], "rotation": values[2], "sx": values[3], "sy": values[4], "opacity": values[5]})
	if keys.size() == 1:
		return NodeSample.new(keys[0])
	var time: float = fposmod(time_seconds, duration) if looping else clampf(time_seconds, 0.0, duration)
	var first: Dictionary = keys[0]
	var last: Dictionary = keys[keys.size() - 1]
	var first_time: float = float(first["time"])
	var last_time: float = float(last["time"])
	if time < first_time:
		if looping:
			return _interpolate(last, first, time, last_time - duration, first_time)
		return NodeSample.new(first)
	if time >= last_time:
		if looping and time > last_time:
			return _interpolate(last, first, time, last_time, first_time + duration)
		return NodeSample.new(last)
	# Search the sorted track once for all channels, including dense baked clips.
	var lo := 0
	var hi: int = keys.size() - 1
	while hi - lo > 1:
		var mid: int = (lo + hi) >> 1
		if float(keys[mid]["time"]) <= time:
			lo = mid
		else:
			hi = mid
	return _interpolate(keys[lo], keys[hi], time, float(keys[lo]["time"]), float(keys[hi]["time"]))


func _interpolate(left: Dictionary, right: Dictionary, time: float, start: float, end: float) -> NodeSample:
	var amount: float = clampf((time - start) / (end - start), 0.0, 1.0) if end - start > 0.00000001 else 0.0
	amount = _easing_progress(left, amount)
	var result := NodeSample.new(left)
	var target := NodeSample.new(right)
	result.offset = result.offset.lerp(target.offset, amount)
	result.scale = result.scale.lerp(target.scale, amount)
	result.opacity = lerpf(result.opacity, target.opacity, amount)
	var rotation_delta: float = fposmod(target.rotation - result.rotation + 180.0, 360.0) - 180.0
	result.rotation += rotation_delta * amount
	return result


func _bezier_component(t: float, first: float, second: float) -> float:
	var inverse: float = 1.0 - t
	return 3.0 * inverse * inverse * t * first + 3.0 * inverse * t * t * second + t * t * t


func _easing_progress(key: Dictionary, progress: float) -> float:
	# The document is validated before loading. Keep the same fixed 40-step
	# inverse-time solver as the web sampler, including exact interval endpoints.
	var amount: float = clampf(progress, 0.0, 1.0)
	if amount == 0.0 or amount == 1.0:
		return amount
	match key.get("easing", "linear"):
		"step":
			return 0.0
		"smooth":
			return amount * amount * (3.0 - 2.0 * amount)
		"bezier":
			var curve: Array = key["curve"]
			var lo: float = 0.0
			var hi: float = 1.0
			for _iteration: int in range(40):
				var middle: float = (lo + hi) * 0.5
				if _bezier_component(middle, float(curve[0]), float(curve[2])) < amount:
					lo = middle
				else:
					hi = middle
			return _bezier_component((lo + hi) * 0.5, float(curve[1]), float(curve[3]))
	return amount


func _emit_start_events() -> void:
	var animation_name: String = str(_active_animation.get("name", _active_animation.get("id", "")))
	var revision: int = _state_revision
	var children: Array = _step_links(0.0, 0.0, 0.0, true)
	if Engine.is_editor_hint():
		return
	for event: Dictionary in _active_animation.get("events", []):
		if float(event["time"]) == 0.0:
			animation_event.emit(str(event["name"]), animation_name, 0.0)
			if revision != _state_revision:
				return
	for item: Dictionary in children:
		child_event.emit(item.event.name, item.clip, item.event.time, item.path)
		if revision != _state_revision:
			return


func _emit_crossed_events(from_time: float, to_time: float, duration: float, looping: bool, children: Array = []) -> void:
	if Engine.is_editor_hint():
		return
	# Count boundaries with the same predicate at each end. A frame's upper
	# bound becomes the next frame's lower bound, including across loops.
	var occurrences: Array = []
	for event: Dictionary in _active_animation.get("events", []):
		var event_time: float = float(event["time"])
		if looping:
			var first: int = maxi(0, floori((from_time - event_time) / duration) + 1)
			var last: int = floori((to_time - event_time) / duration)
			for cycle in range(first, last + 1):
				occurrences.append({"time": event_time + cycle * duration, "event": event})
		elif event_time > from_time and event_time <= to_time:
			occurrences.append({"time": event_time, "event": event})
	occurrences.append_array(children)
	for i: int in range(occurrences.size()):
		occurrences[i].order = i
	occurrences.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a.order < b.order if a.time == b.time else a.time < b.time)
	var animation_name: String = str(_active_animation.get("name", _active_animation.get("id", "")))
	var revision: int = _state_revision
	for occurrence: Dictionary in occurrences:
		var event: Dictionary = occurrence["event"]
		if occurrence.has("path"):
			child_event.emit(event.name, occurrence.clip, event.time, occurrence.path)
		else:
			animation_event.emit(str(event["name"]), animation_name, float(event["time"]))
		if revision != _state_revision:
			return


func _clear_layer_nodes() -> void:
	for node: Polygon2D in _layer_nodes.values():
		remove_child(node)
		node.queue_free()
	_layer_nodes.clear()
	_layer_corners.clear()
	_layer_vertices.clear()
	_layers.clear()


func _create_layer_nodes() -> void:
	for index: int in range(_document["layers"].size()):
		var layer: Dictionary = _document["layers"][index].duplicate(true)
		layer["_source_order"] = index
		_layers.append(layer)
	_layers.sort_custom(_layer_before)
	for index: int in range(_layers.size()):
		var layer: Dictionary = _layers[index]
		var size := Vector2(float(layer["width"]), float(layer["height"]))
		var node := Polygon2D.new()
		node.name = "Layer_%03d" % index
		node.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
		var half_size: Vector2 = size * 0.5
		var center := Vector2(float(layer["x"]), float(layer["y"])) + half_size
		layer["_static_transform"] = Transform2D(0.0, center) * Transform2D(deg_to_rad(float(layer.get("rotation", 0.0))), Vector2.ZERO) * Transform2D(0.0, -half_size)
		if layer.has("fxArc"):
			_create_arc_layer(layer, node, half_size)
		elif layer.has("fxMesh"):
			var mesh: Dictionary = layer.fxMesh
			var positions := PackedVector2Array()
			var uv := PackedVector2Array()
			var faces: Array = []
			for point: Dictionary in mesh.vertices:
				positions.append(Vector2(point.x, point.y))
				uv.append(Vector2(point.u, point.v))
			for i in range(0, mesh.triangles.size(), 3):
				faces.append(PackedInt32Array(mesh.triangles.slice(i, i + 3)))
			layer._grid = uv
			if mesh.vertices[0].has("u2"):
				var coordinates := Image.create(mesh.vertices.size(), 1, false, Image.FORMAT_RGBAF)
				for i in range(mesh.vertices.size()):
					var uv2: Dictionary = mesh.vertices[i]
					coordinates.set_pixel(i, 0, Color(uv2.u2, uv2.v2, 0, 1))
				layer._uv2_texture = ImageTexture.create_from_image(coordinates)
			node.polygon = positions
			node.polygons = faces
		elif layer.has("surface"):
			var grid := PackedVector2Array()
			for coord: Dictionary in layer.surface.uv:
				grid.append(Vector2(coord.x,coord.y))
			layer._grid = grid
			node.polygon = grid
			var faces: Array = []
			for tri: Array in layer.surface.triangles:
				faces.append(PackedInt32Array(tri))
			node.polygons = faces
		elif layer.has("skin"):
			_create_layer_skin(layer, node, size)
		else:
			node.polygon = PackedVector2Array([Vector2.ZERO, Vector2(size.x, 0), size, Vector2(0, size.y)])
		node.visible = bool(layer.get("visible", true)) and float(layer.get("opacity", 1.0)) > 0.0
		node.self_modulate = Color(1.0, 1.0, 1.0, clampf(float(layer.get("opacity", 1.0)), 0.0, 1.0))
		add_child(node)
		_layer_nodes[str(layer["id"])] = node


func _create_arc_layer(layer: Dictionary, node: Polygon2D, center: Vector2, sample: Dictionary = {}) -> void:
	var arc: Dictionary = layer.fxArc if sample.is_empty() else sample
	var segments := int(arc.segments)
	var radius := float(arc.radius)
	var points := PackedVector2Array()
	var uv := PackedVector2Array()
	var triangles: Array = []
	for i in range(segments + 1):
		var t := float(i) / segments
		var angle := deg_to_rad(arc.direction + (t - 0.5) * arc.angle)
		var direction := Vector2(cos(angle), sin(angle))
		var thickness := 0.0
		if i > 0 and i < segments:
			var profile := pow(maxf(0.0, sin(PI * t)), lerpf(arc.tail, arc.tip, t))
			thickness = minf(radius * 0.98, arc.thickness * profile * (1.0 + arc.bias * (2.0 * t - 1.0)))
		points.append(center + direction * radius)
		points.append(center + direction * (radius - thickness))
		uv.append(Vector2(t, 0.0))
		uv.append(Vector2(t, 1.0))
		# Each tip shares its position with both sides, so it needs only one triangle.
		var outer := 2 * i
		if i > 0 and i < segments:
			triangles.append(PackedInt32Array([outer, outer + 1, outer + 2]))
		if i < segments - 1:
			triangles.append(PackedInt32Array([outer + 1, outer + 3, outer + 2]))
	node.polygon = points
	node.uv = uv
	node.polygons = triangles
	node.texture = _fx_white_texel()


func _fx_white_texel() -> Texture2D:
	if _arc_texel == null:
		var texel := Image.create(1, 1, false, Image.FORMAT_RGBA8)
		texel.fill(Color.WHITE)
		_arc_texel = ImageTexture.create_from_image(texel)
	return _arc_texel


func _create_layer_skin(layer: Dictionary, node: Polygon2D, size: Vector2) -> void:
	# Bind coordinates and topology stay constant when the appearance changes.
	var skin: Dictionary = layer["skin"]
	var cols := int(skin["cols"])
	var rows := int(skin["rows"])
	var stride: int = cols + 1
	var grid := PackedVector2Array()
	var bind := PackedVector2Array()
	var triangles: Array = []
	var placement: Transform2D = layer["_static_transform"]
	for row: int in range(rows + 1):
		for col: int in range(cols + 1):
			var uv := Vector2(float(col) / cols, float(row) / rows)
			grid.append(uv)
			bind.append(placement * (uv * size))
			if row < rows and col < cols:
				var tl: int = row * stride + col
				var br: int = tl + stride + 1
				triangles.append(PackedInt32Array([tl, tl + 1, br]))
				triangles.append(PackedInt32Array([tl, br, tl + stride]))
	layer["_grid"] = grid
	layer["_bind"] = bind
	node.polygon = bind
	node.polygons = triangles


func _layer_before(left: Dictionary, right: Dictionary) -> bool:
	var left_z: float = float(left.get("z", 0.0))
	var right_z: float = float(right.get("z", 0.0))
	return int(left["_source_order"]) < int(right["_source_order"]) if left_z == right_z else left_z < right_z


func _layer_appearance(layer: Dictionary, base: String) -> String:
	var owner: String = layer.get("appearanceRoot", _root_id)
	if owner == _root_id:
		return _effective_appearance(base)
	var scope: Dictionary = _linked.get("layers", {}).get(layer.id, {})
	if scope.is_empty() or _appearance_overrides.has(owner) or scope.layout.has("appearance"):
		return base
	return scope.wardrobe.appearance if not scope.wardrobe.get("appearance", "").is_empty() else scope.clip.get("appearance", base)


func _layer_texture_id(layer: Dictionary, proposed_appearance: String, proposed_root_id: String = "") -> String:
	var owner: String = str(layer.get("appearanceRoot", _root_id))
	var target: String = _root_id if proposed_root_id.is_empty() else proposed_root_id
	var appearance_name: String = proposed_appearance if owner == target else get_current_appearance(owner)
	if target != owner or proposed_root_id.is_empty() or owner == _root_id:
		appearance_name = _layer_appearance(layer, appearance_name)
	if layer.has("_image"):
		var key: Dictionary = layer["_image"]
		return key.get("textureOverrides", {}).get(appearance_name, key["texture"])
	var overrides: Dictionary = layer.get("textureOverrides", {})
	if overrides.has(appearance_name) and not str(overrides[appearance_name]).is_empty():
		return str(overrides[appearance_name])
	var clip: Dictionary = _linked.get("layers", {}).get(layer.id, {}).get("clip", _active_animation)
	var swap: Dictionary = clip.get("layerSwaps", {}).get(layer.id, {})
	if swap.has("texture"):
		return swap.texture
	var appearance: Dictionary = _appearance_palette(owner).get(appearance_name, {})
	var global_texture: Variant = appearance.get("texture", null)
	if bool(layer.get("appearanceLinked", true)) and global_texture is String and not global_texture.is_empty():
		return global_texture
	return str(layer.get("texture", "normal"))


func _apply_layer_textures(appearance_name: String, preset_root_id: String = "", subset: Array = _layers) -> Error:
	var selected: Dictionary = {}
	for layer: Dictionary in subset:
		var texture_id: String = _layer_texture_id(layer, appearance_name, preset_root_id)
		if not _atlas_textures.has(texture_id):
			return _fail("Layer %s refers to missing texture %s." % [layer["id"], texture_id], ERR_INVALID_DATA)
		selected[str(layer["id"])] = texture_id
	for layer: Dictionary in subset:
		var texture_id: String = selected[str(layer["id"])]
		layer._texture_id = texture_id
		if layer.has("fxArc"):
			continue
		var texture: Texture2D = _atlas_textures[texture_id]
		var descriptor: Dictionary = _document["textures"][texture_id]
		var ratio := Vector2(float(texture.get_width()) / float(descriptor["width"]), float(texture.get_height()) / float(descriptor["height"]))
		var rect: Dictionary = layer["rect"]
		if layer.has("_image"):
			rect = layer["_image"].get("rect", {"x":0, "y":0, "width":descriptor["width"], "height":descriptor["height"]})
		var start := Vector2(float(rect["x"]), float(rect["y"])) * ratio
		var size := Vector2(float(rect["width"]), float(rect["height"])) * ratio
		var node: Polygon2D = _layer_nodes[str(layer["id"])]
		node.texture = texture
		var dimensions := texture.get_size()
		layer._fx_region = Vector4(start.x / dimensions.x, start.y / dimensions.y, size.x / dimensions.x, size.y / dimensions.y)
		if layer.has("_grid"):
			var uv := PackedVector2Array()
			for point: Vector2 in layer["_grid"]:
				uv.append(start + size * point)
			node.uv = uv
		else:
			node.uv = PackedVector2Array([start, start + Vector2(size.x, 0), start + size, start + Vector2(0, size.y)])
	return OK


func get_layer_uvs() -> Dictionary:
	var coordinates: Dictionary = {}
	for id: String in _layer_nodes:
		coordinates[id] = _layer_nodes[id].uv
	return coordinates


func _upper_key(keys: Array, time: float) -> int:
	var lo := 0
	var hi := keys.size()
	while lo < hi:
		var mid: int = (lo + hi) >> 1
		if keys[mid]["time"] <= time:
			lo = mid + 1
		else:
			hi = mid
	return lo


func _refresh_image(layer: Dictionary, node: Polygon2D, keys: Array, time: float) -> void:
	if layer.has("fxArc"):
		return
	var index: int = _upper_key(keys, time + 1e-9) - 1
	var key: Dictionary = keys[index] if index >= 0 else {}
	if key == layer.get("_image", {}):
		return
	if index < 0:
		layer.erase("_image")
	else:
		layer["_image"] = key
	var size := Vector2(key.get("width", layer["width"]), key.get("height", layer["height"]))
	var center := Vector2(layer["x"] + key.get("x", 0), layer["y"] + key.get("y", 0)) + size * 0.5
	layer["_static_transform"] = Transform2D(deg_to_rad(layer.get("rotation", 0.0)), center) * Transform2D(0.0, -size * 0.5)
	node.polygon = PackedVector2Array([Vector2.ZERO, Vector2(size.x, 0), size, Vector2(0, size.y)])
	_apply_layer_textures(_appearance_name, "", [layer])


func _effective_appearance(base: String) -> String:
	return _main_scope.wardrobe.appearance if not _main_scope.wardrobe.get("appearance", "").is_empty() else _active_animation.get("appearance", base)


func _track_values(keys: Array, time: float, basis: bool = false) -> Array:
	if keys.is_empty():
		return []
	var i := _upper_key(keys, time+EPS)-1
	if i < 0:
		return []
	var left: Dictionary = keys[i]
	if i+1 == keys.size() or time <= left.time+EPS or left.get("step",false):
		return left.values
	var right: Dictionary = keys[i+1]
	var t: float = (time-left.time)/(right.time-left.time)
	var values := []
	for k in left.values.size():
		values.append(left.values[k] if basis and k==1 else lerpf(left.values[k],right.values[k],t))
	return values


func _indexed_vertices(layer: Dictionary, scope: Dictionary) -> PackedVector2Array:
	var surf: Dictionary = layer.surface
	var bind: Array = surf.bind
	var origin: Array = surf.get("origin",[0.0,0.0])
	var offsets := _track_values(scope.mesh.get("deform",{}).get(layer.id,[]),scope.time)
	var slot: Transform2D = _world_transforms[layer.bone]
	var parent: Transform2D = _world_transforms[_bones[layer.bone].parent]
	var correction := Transform2D.IDENTITY if slot == parent or absf(parent.determinant())<1e-12 else slot * parent.affine_inverse()
	var placement: Transform2D = layer._static_transform
	var dx: float = layer.width/bind[2]
	var dy: float = layer.height/bind[3]
	var result := PackedVector2Array()
	var k := 0
	for row: Array in surf.weights:
		var x: float = origin[0]
		var y: float = origin[1]
		for w: Dictionary in row:
			var u: float = (w.x - bind[0] + (offsets[k] if not offsets.is_empty() else 0.0))*dx
			var v: float = (w.y - bind[1] + (offsets[k+1] if not offsets.is_empty() else 0.0))*dy
			k += 2
			var m: Transform2D = _world_transforms[w.bone]
			var p := m * (placement * Vector2(u,v))
			x += (p.x-origin[0])*w.weight
			y += (p.y-origin[1])*w.weight
		result.append(correction * Vector2(x,y))
	return result


const LAYER_SHADER := """shader_type canvas_item;
render_mode unshaded, blend_mix;
uniform vec3 light_tint = vec3(1.0);
uniform vec3 dark_tint = vec3(0.0);
uniform vec3 rgb = vec3(1.0);
uniform vec3 effects = vec3(0.0);
uniform vec4 region = vec4(0.0,0.0,1.0,1.0);
uniform int mask_size = 0;
uniform vec2 boundary[128];
varying vec2 local_vertex;
void vertex(){ local_vertex = VERTEX; }
void fragment(){
    if (mask_size > 0) {
        bool inside = false;
        vec2 b = boundary[mask_size-1];
        for(int i=0;i<mask_size;i++){
            vec2 a = boundary[i];
            if ((a.y > local_vertex.y) != (b.y > local_vertex.y) && local_vertex.x < (b.x-a.x)*(local_vertex.y-a.y)/(b.y-a.y)+a.x) inside = !inside;
            b = a;
        }
        if(!inside) discard;
    }
    vec2 cell = floor((UV-region.xy)/region.zw*128.0);
    if(mod(cell.x*37.0+cell.y*73.0+cell.x*cell.y*17.0,251.0)<effects.z*251.0) discard;
    vec3 value = COLOR.rgb*light_tint+(vec3(1.0)-COLOR.rgb)*dark_tint;
    float gray = dot(value,vec3(0.2126,0.7152,0.0722));
    COLOR.rgb = mix(mix(value,vec3(gray),effects.x)*rgb,vec3(1.0),effects.y);
}"""


const FX_SPRITE := 0
const FX_ARC := 1
const FX_RIBBON := 2
const FX_PARTICLE := 3

const FX_DEFAULTS := {
	"gradientEnabled":false, "gradientStops":[],
	"detailTexture":"", "detailEnabled":false, "detailAlpha":1.0, "detailBlend":"over",
	"detailUV":"length", "detailClock":"local", "detailScaleX":1.0, "detailScaleY":1.0,
	"detailX":0.0, "detailY":0.0, "detailRotation":0.0, "detailSpeedX":0.0, "detailSpeedY":0.0, "detailWrap":"repeat",
	"color":"#ffffff", "alpha":1.0, "intensity":1.0, "blend":"normal",
	"mainTexture":"", "mainChannel":"rgba", "maskTexture":"", "maskChannel":"r", "maskInvert":false,
	"maskStrength":1.0, "maskSoftness":0.0, "dissolve":"off", "progress":0.0, "softness":0.04,
	"edgeWidth":0.06, "edgeColor":"#fff9df", "edgeIntensity":1.0,
	"noiseTexture":"", "distort":0.0, "dirX":1.0, "dirY":0.0, "affect":"main",
	"mainUV":"length", "mainClock":"local", "mainScaleX":1.0, "mainScaleY":1.0, "mainX":0.0,
	"mainY":0.0, "mainRotation":0.0, "mainSpeedX":0.0, "mainSpeedY":0.0, "mainWrap":"repeat",
	"maskUV":"length", "maskClock":"local", "maskScaleX":1.0, "maskScaleY":1.0, "maskX":0.0,
	"maskY":0.0, "maskRotation":0.0, "maskSpeedX":0.0, "maskSpeedY":0.0, "maskWrap":"repeat",
	"noiseUV":"length", "noiseClock":"local", "noiseScaleX":1.0, "noiseScaleY":1.0, "noiseX":0.0,
	"noiseY":0.0, "noiseRotation":0.0, "noiseSpeedX":0.0, "noiseSpeedY":0.0, "noiseWrap":"repeat",
}

const FX_SHADER := """shader_type canvas_item;
render_mode unshaded, blend_mix;
uniform int geometry = 0;
uniform vec4 region = vec4(0.0, 0.0, 1.0, 1.0);
uniform float arc_tiles = 1.0;
uniform bool arc_reverse = false;
uniform vec2 trail_length = vec2(1.0, 0.0);
uniform vec2 atlas_grid = vec2(1.0);
uniform int particle_shape = 0;
uniform bool has_particle_controls = false;
uniform sampler2D particle_controls : filter_nearest, repeat_disable;
uniform bool has_particle_mesh = false;
uniform bool use_particle_region = false;
uniform sampler2D particle_mesh_coordinates : filter_nearest, repeat_disable;
uniform bool use_crop = false;
uniform bool has_main = false;
uniform bool has_mask = false;
uniform bool has_noise = false;
uniform bool has_detail = false;
uniform sampler2D detail_image : source_color, filter_linear, repeat_disable;
uniform vec4 detail_uv_transform;
uniform vec4 detail_uv_options;
uniform float detail_alpha = 1.0;
uniform bool detail_add = false;
uniform int gradient_count = 0;
uniform float gradient_positions[8];
uniform vec4 gradient_colors[8];
uniform sampler2D main_image : source_color, filter_linear, repeat_disable;
uniform sampler2D mask_image : filter_linear, repeat_disable;
uniform sampler2D noise_image : filter_linear, repeat_disable;
uniform vec4 main_uv_transform;
uniform vec4 mask_uv_transform;
uniform vec4 noise_uv_transform;
uniform vec4 main_uv_options;
uniform vec4 mask_uv_options;
uniform vec4 noise_uv_options;
uniform vec4 tint;
uniform float intensity = 1.0;
uniform int main_channel = 0;
uniform int mask_channel = 0;
uniform vec3 mask_settings;
uniform vec3 warp;
uniform int affect = 0;
uniform int dissolve_mode = 0;
uniform vec3 dissolve_settings;
uniform vec3 edge;
uniform bool use_mesh_uv2 = false;
uniform sampler2D mesh_uv2 : filter_nearest;
varying vec2 secondary_uv;
varying vec4 vertex_tint;
varying vec2 effect_input_uv;
varying flat int particle_index;
void vertex() {
	secondary_uv = use_mesh_uv2 ? texelFetch(mesh_uv2, ivec2(VERTEX_ID, 0), 0).rg : UV;
	vertex_tint = COLOR;
	effect_input_uv = UV;
	particle_index = 0;
	if (geometry == 3 && has_particle_controls) {
		// Independent from both the base/atlas UV and a mesh's UV2.
		particle_index = int(floor(UV.x / 128.0));
		effect_input_uv.x -= float(particle_index) * 128.0;
	}
	if (geometry == 3) {
		if (has_particle_mesh) {
			int vertex_index = int(floor(effect_input_uv.y / 128.0));
			vec4 coordinates = texelFetch(particle_mesh_coordinates, ivec2(vertex_index, 0), 0);
			effect_input_uv.y -= float(vertex_index) * 128.0;
			effect_input_uv += coordinates.xy;
			secondary_uv = coordinates.zw;
		} else {
			secondary_uv = effect_input_uv - floor(effect_input_uv * 0.5) * 2.0;
		}
	}
}
vec2 effect_uv(vec2 base, vec2 length_uv, vec4 placement, vec4 options) {
	vec2 relative = ((options.z > 1.5 ? secondary_uv : options.z > 0.5 ? length_uv : base) - 0.5) * placement.xy;
	return mat2(vec2(options.x, -options.y), vec2(options.y, options.x)) * relative + 0.5 + placement.zw;
}
vec4 premultiplied_pixel(sampler2D image, ivec2 at) {
	vec4 value = texelFetch(image, at, 0);
	return vec4(value.rgb * value.a, value.a);
}
vec4 sample_input(sampler2D image, vec2 uv, vec4 crop, bool repeat_uv) {
	vec2 size = vec2(textureSize(image, 0));
	// Select texel centers in the cell before sampling translucent edges.
	vec2 first = clamp(ceil(crop.xy * size - 0.50001), vec2(0.0), size - 1.0);
	vec2 stop = clamp(ceil((crop.xy + crop.zw) * size - 0.50001), first + 1.0, size);
	vec2 last = stop - 1.0;
	vec2 position = repeat_uv ? fract(uv) : clamp(uv, vec2(0.0), vec2(1.0));
	vec2 at = clamp(first + position * (stop - first) - 0.5, first, last);
	ivec2 a = ivec2(floor(at));
	ivec2 b = ivec2(min(vec2(a) + 1.0, last));
	vec2 phase = fract(at);
	vec4 top = mix(premultiplied_pixel(image, a), premultiplied_pixel(image, ivec2(b.x, a.y)), phase.x);
	vec4 bottom = mix(premultiplied_pixel(image, ivec2(a.x, b.y)), premultiplied_pixel(image, b), phase.x);
	vec4 color = mix(top, bottom, phase.y);
	return vec4(color.a > 0.0 ? color.rgb / color.a : vec3(0.0), color.a);
}
void fragment() {
	vec2 base = effect_input_uv;
	vec4 controls = vec4(0.0, 0.0, 0.0, 1.0);
	if (geometry == 3 && has_particle_controls) {
		controls = texelFetch(particle_controls, ivec2(particle_index, 0), 0);
	}
	vec4 crop = vec4(0.0, 0.0, 1.0, 1.0);
	if (geometry == 0) {
		crop = region;
		base = (UV - crop.xy) / crop.zw;
	} else if (geometry == 3) {
		// Each draw command carries its frame index as an integer UV offset.
		vec2 cell = floor(base * 0.5);
		crop = use_particle_region ? region : vec4(cell / atlas_grid, 1.0 / atlas_grid);
		base -= 2.0 * cell;
	}
	vec2 length_uv = base;
	if (geometry == 1) {
		length_uv.x = (arc_reverse ? 1.0 - base.x : base.x) * arc_tiles;
	} else if (geometry == 2) {
		length_uv.x = base.x * trail_length.x + trail_length.y;
	}
	vec2 nuv = effect_uv(base, length_uv, noise_uv_transform, noise_uv_options);
	float n;
	if (has_noise) {
		n = sample_input(noise_image, nuv, vec4(0.0, 0.0, 1.0, 1.0), noise_uv_options.w > 0.5).r;
	} else {
		nuv = noise_uv_options.w > 0.5 ? fract(nuv) : clamp(nuv, vec2(0.0), vec2(1.0));
		n = fract(dot(floor(nuv * 47.0), vec2(0.754877666, 0.569840296)));
	}
	vec2 offset = (n - 0.5) * warp.x * warp.yz;
	vec2 muv = effect_uv(base, length_uv, main_uv_transform, main_uv_options) + controls.xy;
	if (affect != 1) {
		muv += offset;
	}
	vec4 input_color = vec4(1.0);
	if (has_main) {
		input_color = sample_input(main_image, muv, use_crop ? crop : vec4(0.0, 0.0, 1.0, 1.0), main_uv_options.w > 0.5);
	}
	if (gradient_count >= 2) {
		float value = main_channel > 0 ? input_color[main_channel - 1] : dot(input_color.rgb, vec3(0.2126, 0.7152, 0.0722));
		vec4 mapped = gradient_colors[0];
		for (int i = 1; i < gradient_count; i++) {
			float t = clamp((value - gradient_positions[i - 1]) / (gradient_positions[i] - gradient_positions[i - 1]), 0.0, 1.0);
			mapped = mix(gradient_colors[i - 1], gradient_colors[i], t);
			if (value <= gradient_positions[i]) break;
		}
		float opacity = main_channel > 0 ? value : input_color.a;
		input_color = vec4(mapped.rgb, mapped.a * opacity);
	} else if (main_channel > 0) {
		input_color = vec4(vec3(1.0), input_color[main_channel - 1]);
	}
	if (has_detail && detail_alpha > 0.0) {
		vec2 uv = effect_uv(base, length_uv, detail_uv_transform, detail_uv_options);
		vec4 over = sample_input(detail_image, uv, vec4(0.0, 0.0, 1.0, 1.0), detail_uv_options.w > 0.5);
		float coverage = over.a * detail_alpha;
		if (coverage > 0.0) {
			float opacity = coverage + input_color.a * (1.0 - coverage);
			float base_weight = detail_add ? input_color.a : input_color.a * (1.0 - coverage);
			input_color = vec4((input_color.rgb * base_weight + over.rgb * coverage) / opacity, opacity);
		}
	}
	vec4 result = vertex_tint * input_color;
	if (geometry == 3 && particle_shape > 0) {
		vec2 point = 2.0 * base - 1.0;
		float radial = length(point);
		if (particle_shape == 2 ? abs(point.x) + abs(point.y) / 0.24 > 1.0 : radial > 1.0) discard;
		if (particle_shape == 3) {
			if (radial < 0.2) result.a *= mix(1.0, 0.82, radial / 0.2);
			else if (radial < 0.55) result.a *= mix(0.82, 0.26, (radial - 0.2) / 0.35);
			else result.a *= mix(0.26, 0.0, (radial - 0.55) / 0.45);
		}
	}
	vec3 fx_tint = tint.rgb;
	if (geometry == 1) {
		result.a *= pow(1.0 - clamp(base.y, 0.0, 1.0), 1.3);
		fx_tint = mix(fx_tint, vec3(1.0), 0.7 * (1.0 - smoothstep(0.0, 0.18, base.y)));
	}
	result.rgb *= fx_tint * intensity * controls.w;
	result.a *= tint.a;
	if (has_mask) {
		vec2 uv = effect_uv(base, length_uv, mask_uv_transform, mask_uv_options);
		if (affect != 0) {
			uv += offset;
		}
		vec4 sample_mask = sample_input(mask_image, uv, vec4(0.0, 0.0, 1.0, 1.0), mask_uv_options.w > 0.5);
		float m = mask_channel == 0 ? sample_mask.r : sample_mask.a;
		if (mask_settings.z > 0.5) {
			m = 1.0 - m;
		}
		if (mask_settings.y > 0.0) {
			m = smoothstep(0.5 - mask_settings.y, 0.5 + mask_settings.y, m);
		}
		result.a *= mix(1.0, m, mask_settings.x);
	}
	float progress = clamp(dissolve_settings.x + controls.z, 0.0, 1.0);
	int active_dissolve = dissolve_mode == 0 && controls.z > 0.0 ? 1 : dissolve_mode;
	if (active_dissolve != 0 && progress >= 1.0) {
		discard;
	}
	if (active_dissolve != 0 && progress > 0.0) {
		float softness = dissolve_settings.y;
		float delta = (active_dissolve == 1 ? base.x : n) - mix(-softness, 1.0 + softness, progress);
		result.a *= smoothstep(-max(0.00001, softness), max(0.00001, softness), delta);
		float width = dissolve_settings.z;
		if (width > 0.0) {
			result.rgb += edge * (1.0 - smoothstep(0.0, max(0.00001, width), abs(delta)));
		}
	}
	COLOR = result;
}"""


func _fx_parameters(reference: Dictionary, target: String, clip: Dictionary, time: float, color: String = "#ffffff", instance: Dictionary = {}) -> Dictionary:
	var params := FX_DEFAULTS.duplicate()
	if reference.is_empty():
		params.color = color
	else:
		params.merge(_document.fxMaterials[reference.id], true)
		params.merge(reference.get("overrides", {}), true)
	var lanes: Dictionary = clip.get("fxKeys", {}).get(target, {})
	for name: String in lanes:
		var keys: Array = lanes[name]
		var index := _upper_key(keys, time)
		if index == 0 or index == keys.size():
			params[name] = keys[maxi(0, index - 1)].value
			continue
		var left: Dictionary = keys[index - 1]
		var right: Dictionary = keys[index]
		var amount := _easing_progress(left, (time - left.time) / (right.time - left.time))
		if left.value is String:
			var tint := Color.html(left.value).lerp(Color.html(right.value), amount)
			params[name] = Color8(roundi(tint.r * 255.0), roundi(tint.g * 255.0), roundi(tint.b * 255.0))
		else:
			params[name] = lerpf(left.value, right.value, amount)
	if instance.has("color"):
		var filter := Color.html(instance.color)
		for field: String in ["color", "edgeColor"]:
			var shade: Color = Color.html(params[field]) if params[field] is String else params[field]
			params[field] = Color8(roundi(shade.r * filter.r * 255.0), roundi(shade.g * filter.g * 255.0), roundi(shade.b * filter.b * 255.0))
	if instance.has("intensity"):
		params.intensity *= instance.intensity
		params.edgeIntensity *= instance.intensity
	return params


func _fx_canvas_material(node: CanvasItem, params: Dictionary, time: float, input: Texture2D = null) -> ShaderMaterial:
	var blend: String = params.blend
	var shader_id := "fx_" + blend
	if not _shaders.has(shader_id):
		var shader := Shader.new()
		var code := FX_SHADER
		if blend == "add":
			code = code.replace("blend_mix", "blend_add")
		elif blend == "premul":
			code = code.replace("blend_mix", "blend_premul_alpha").replace("COLOR = result;", "COLOR = vec4(result.rgb * result.a, result.a);")
		shader.code = code
		_shaders[shader_id] = shader
	if not node.material is ShaderMaterial:
		node.material = ShaderMaterial.new()
	var mat: ShaderMaterial = node.material
	if mat.shader != _shaders[shader_id]:
		mat.shader = _shaders[shader_id]
	var tint: Color = Color.html(params.color) if params.color is String else params.color
	mat.set_shader_parameter("tint", Vector4(tint.r, tint.g, tint.b, params.alpha))
	mat.set_shader_parameter("intensity", params.intensity)
	mat.set_shader_parameter("main_channel", ["rgba", "r", "g", "b", "a"].find(params.mainChannel))
	var gradient_count: int = params.gradientStops.size() if params.gradientEnabled else 0
	mat.set_shader_parameter("gradient_count", gradient_count)
	if gradient_count >= 2:
		var positions := PackedFloat32Array()
		var colors := PackedVector4Array()
		positions.resize(8)
		colors.resize(8)
		for i in gradient_count:
			var stop: Dictionary = params.gradientStops[i]
			var shade := Color.html(stop.color)
			positions[i] = stop.position
			colors[i] = Vector4(shade.r, shade.g, shade.b, stop.alpha)
		mat.set_shader_parameter("gradient_positions", positions)
		mat.set_shader_parameter("gradient_colors", colors)
	mat.set_shader_parameter("mask_channel", int(params.maskChannel == "a"))
	mat.set_shader_parameter("mask_settings", Vector3(params.maskStrength, params.maskSoftness, float(params.maskInvert)))
	mat.set_shader_parameter("warp", Vector3(params.distort, params.dirX, params.dirY))
	mat.set_shader_parameter("affect", ["main", "mask", "both"].find(params.affect))
	mat.set_shader_parameter("dissolve_mode", ["off", "direction", "noise"].find(params.dissolve))
	mat.set_shader_parameter("dissolve_settings", Vector3(params.progress, params.softness, params.edgeWidth))
	var edge: Color = Color.html(params.edgeColor) if params.edgeColor is String else params.edgeColor
	mat.set_shader_parameter("edge", Vector3(edge.r, edge.g, edge.b) * params.edgeIntensity)
	mat.set_shader_parameter("use_crop", params.mainTexture.is_empty())
	mat.set_shader_parameter("detail_alpha", params.detailAlpha)
	mat.set_shader_parameter("detail_add", params.detailBlend == "add")
	for channel: String in ["main", "mask", "noise", "detail"]:
		var texture: Texture2D = _atlas_textures.get(params[channel + "Texture"])
		if channel == "detail" and not params.detailEnabled:
			texture = null
		if channel == "main" and texture == null:
			texture = input
		mat.set_shader_parameter("has_" + channel, texture != null)
		mat.set_shader_parameter(channel + "_image", texture)
		var rotation := deg_to_rad(params[channel + "Rotation"])
		var phase := time if params[channel + "Clock"] == "local" else 0.0
		var x: float = params[channel + "X"] + params[channel + "SpeedX"] * phase
		var y: float = params[channel + "Y"] + params[channel + "SpeedY"] * phase
		mat.set_shader_parameter(channel + "_uv_transform", Vector4(params[channel + "ScaleX"], params[channel + "ScaleY"], x, y))
		mat.set_shader_parameter(channel + "_uv_options", Vector4(cos(rotation), sin(rotation), 2.0 if params[channel + "UV"] == "uv2" else float(params[channel + "UV"] == "length"), float(params[channel + "Wrap"] == "repeat")))
	return mat


func _has_fx_material(item: Dictionary, clip: Dictionary, target: String) -> bool:
	return item.has("fxMaterial") or clip.get("fxKeys", {}).has(target)


func _layer_material(layer: Dictionary, node: Polygon2D, scope: Dictionary) -> void:
	var target: String = "layer:" + layer.id
	if layer.has("fxArc") or layer.has("fxMesh") or _has_fx_material(layer, scope.clip, target):
		var arc: Dictionary = layer.get("fxArc", {})
		var params := _fx_parameters(layer.get("fxMaterial", {}), target, scope.clip, scope.time, arc.get("color", "#ffffff"), layer.get("fxInstance", {}))
		if not arc.is_empty():
			var shape := arc.duplicate()
			for field: String in ARC_CHANNELS:
				if params.has(field):
					shape[field.substr(4)] = params[field]
			if shape != layer.get("_last_arc", arc):
				_create_arc_layer(layer, node, Vector2.ONE * float(arc.radius), shape)
				layer._last_arc = shape
			arc = shape
		var mat := _fx_canvas_material(node, params, scope.time, node.texture if arc.is_empty() else null)
		mat.set_shader_parameter("geometry", FX_SPRITE if arc.is_empty() else FX_ARC)
		mat.set_shader_parameter("use_mesh_uv2", layer.has("_uv2_texture"))
		if layer.has("_uv2_texture"):
			mat.set_shader_parameter("mesh_uv2", layer._uv2_texture)
		mat.set_shader_parameter("region", layer.get("_fx_region", Vector4(0, 0, 1, 1)))
		if not arc.is_empty():
			mat.set_shader_parameter("arc_tiles", arc.radius * deg_to_rad(arc.angle) / arc.tile if arc.tile > 0.0 else 1.0)
			mat.set_shader_parameter("arc_reverse", arc.reverse)
		return
	var time: float = scope.time
	var surface: Dictionary = layer.get("surface", {})
	var values := _track_values(scope.clip.get("materials",{}).get(layer.id,[]),time)
	if values.is_empty():
		values = layer.get("material", [])
	var tint := _track_values(scope.mesh.get("tint",{}).get(layer.bone,[]),time)
	var mask: Dictionary = surface.get("mask",{}) if scope.order.is_empty() else {}
	var index: int = scope.slots.get(layer.id,-1)
	for span: Dictionary in scope.order.get("ranges",[]):
		if index >= span.from and index < span.to:
			var shape: Dictionary = scope.mesh.masks[int(span.mask)]
			mask = {"bone":shape.bone,"points":_track_values(shape.keys,time)}
	var mode: String = "add" if surface.get("additive",false) else surface.get("blend","mix")
	if mode=="mix" and values.is_empty() and tint.is_empty() and not surface.has("tint") and mask.is_empty():
		node.material = null
		return
	if not _shaders.has(mode):
		var shader := Shader.new()
		var code := LAYER_SHADER.replace("blend_mix", "blend_mul" if mode=="multiply" else "blend_add" if mode=="add" else "blend_mix")
		if mode=="screen":
			code = code.replace("void fragment()", "uniform sampler2D scene_tex : hint_screen_texture, filter_nearest;\nvoid fragment()").replace("effects.y);", "effects.y);\n    COLOR.rgb = vec3(1.0)-(vec3(1.0)-texture(scene_tex,SCREEN_UV).rgb)*(vec3(1.0)-COLOR.rgb);")
		shader.code = code
		_shaders[mode] = shader
	if not node.material:
		node.material = ShaderMaterial.new()
	var mat: ShaderMaterial = node.material
	mat.shader = _shaders[mode]
	if values.is_empty(): values = [1,1,1,0,0,0]
	if tint.is_empty(): tint = [1,1,1,0,0,0]
	var color: Array = surface.get("tint",[1,1,1])
	var rgb := Vector3(color[0],color[1],color[2])
	mat.set_shader_parameter("light_tint",Vector3(tint[0],tint[1],tint[2])*rgb)
	mat.set_shader_parameter("dark_tint",Vector3(tint[3],tint[4],tint[5])*rgb)
	mat.set_shader_parameter("rgb",Vector3(values[0],values[1],values[2]))
	mat.set_shader_parameter("effects",Vector3(values[3],values[4],values[5]))
	var meta: Dictionary = _document.textures[layer._texture_id]
	var rect: Dictionary = layer._image.get("rect", {"x":0,"y":0,"width":meta.width,"height":meta.height}) if layer.has("_image") else layer.rect
	mat.set_shader_parameter("region",Vector4(rect.x/meta.width,rect.y/meta.height,rect.width/meta.width,rect.height/meta.height))
	var boundary := PackedVector2Array()
	if not mask.is_empty() and not _bones[mask.bone].get("hidden",false):
		for i in range(0,mask.points.size(),2):
			boundary.append(_world_transforms[mask.bone] * Vector2(mask.points[i],mask.points[i+1]))
	mat.set_shader_parameter("mask_size",boundary.size())
	if not boundary.is_empty():
		boundary.resize(128)
		mat.set_shader_parameter("boundary",boundary)


func _apply_layer_pose() -> void:
	_positions.clear()
	var images: Dictionary = _active_animation.get("imageTracks", {})
	var time: float = get_current_time()
	for layer: Dictionary in _layers:
		var layer_id: String = layer["id"]
		var node: Polygon2D = _layer_nodes[layer_id]
		if _bones[layer["bone"]].get("hidden", false):
			node.visible = false
			continue
		if not _blend.is_empty() and _playhead < _blend.duration * 0.5:
			_refresh_image(layer, node, _blend.images.get(layer_id, []), INF)
		elif _linked.images.has(layer_id):
			var picture: Dictionary = _linked.images[layer_id]
			_refresh_image(layer, node, picture.keys, picture.time)
		elif images.has(layer_id) or layer.has("_image"):
			_refresh_image(layer, node, images.get(layer_id, []), time)
		var alpha: float = float(layer.get("opacity", 1.0)) * float(_world_opacities[layer["bone"]])
		node.self_modulate.a = alpha
		if layer.get("_texture_id") != _layer_texture_id(layer, _appearance_name):
			_apply_layer_textures(_appearance_name, "", [layer])
		var scope: Dictionary = _linked.layers.get(layer_id, _main_scope)
		var swap: Dictionary = scope.clip.get("layerSwaps", {}).get(layer_id, {})
		var exposure: Dictionary = scope.wardrobe.get("layers", {}).get(layer_id, {})
		node.visible = not layer.get("_image", {}).get("empty", false) and swap.get("visible", layer.get("visible", true)) and alpha > 0 and exposure.get("show", true) and (not layer.has("appearanceIds") or _layer_appearance(layer, get_current_appearance(layer.get("appearanceRoot", ""))) in layer.appearanceIds)
		var depth: float = scope.layout.depths[layer_id] if scope.has("layout") else layer.get("z",0)
		layer._depth = exposure.get("z",depth if exposure.get("show",false) else scope.slots.get(layer_id,depth))
		_layer_material(layer,node,scope)
		var corners := PackedVector2Array()
		if layer.has("surface"):
			var show: bool = layer.surface.active if scope.order.is_empty() else scope.slots.has(layer_id)
			node.visible = node.visible and exposure.get("show",show)
			var vertices := _indexed_vertices(layer,scope)
			node.polygon = vertices
			_layer_vertices[layer_id] = vertices
			corners = vertices.slice(0,int(layer.surface.hull))
		elif layer.has("skin"):
			# Skin points are already in character space. Leave the node transform at identity.
			var skin: Dictionary = layer["skin"]
			var vertices: PackedVector2Array = _deform_layer(layer["_bind"], skin["weights"], str(layer["bone"]))
			node.polygon = vertices
			_layer_vertices[layer_id] = vertices
			var cols := int(skin["cols"])
			var last: int = vertices.size() - 1
			corners = PackedVector2Array([vertices[0], vertices[cols], vertices[last], vertices[last - cols]])
		else:
			var bone_transform: Transform2D = _world_transforms[layer["bone"]]
			var placement: Transform2D = bone_transform * layer["_static_transform"]
			node.transform = placement
			corners = placement * node.polygon
			_layer_vertices[layer_id] = corners
		_layer_corners[layer_id] = corners
		if node.visible:
			_positions.append_array(corners)
	if not _main_scope.order.is_empty() or not _main_scope.wardrobe.is_empty() or not _linked.signature.is_empty() or _last_order != "":
		_sort_exposures()


var _last_order := ""
func _sort_exposures() -> void:
	var signature := str(_active_animation.get("id", "")) + "/" + str(_main_scope.wardrobe.get("time", -1)) + "/" + str(_main_scope.order.get("time",-1)) + "/" + str(_linked.signature)
	if signature == _last_order:
		return
	_last_order = signature if not _main_scope.wardrobe.is_empty() or not _main_scope.order.is_empty() or not _linked.signature.is_empty() else ""
	var order := []
	var bands := {}
	for layer: Dictionary in _layers:
		var item := {"node":_layer_nodes[layer.id], "depth":layer.get("_depth", layer.get("z",0)), "index":layer._source_order}
		if _linked.layers.has(layer.id):
			var z: float = _linked.layers[layer.id].layout.z
			if not bands.has(z):
				bands[z] = []
			bands[z].append(item)
		order.append(item)
	for z: float in bands:
		var group: Array = bands[z]
		group.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a.index < b.index if a.depth == b.depth else a.depth < b.depth)
		for i in group.size():
			group[i].depth = z + (i+1.0)/(group.size()+1.0)
	for id: String in _effect_nodes:
		var bone: Dictionary = _bones[id]
		order.append({"node":_effect_nodes[id],"depth":_fx_config(bone,bone.kind).z,"index":order.size()})
	order.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a.index < b.index if a.depth == b.depth else a.depth < b.depth)
	for i in order.size():
		move_child(order[i].node, i)


func _deform_layer(bind: PackedVector2Array, weights: Array, owner: String) -> PackedVector2Array:
	var vertices := PackedVector2Array()
	var transforms: Dictionary = _skin_transforms(owner)
	vertices.resize(bind.size())
	for i: int in range(bind.size()):
		var point: Vector2 = bind[i]
		var deformed := Vector2.ZERO
		for influence: Dictionary in weights[i]:
			var delta: Transform2D = transforms[influence["bone"]]
			deformed += (delta * point) * float(influence["weight"])
		vertices[i] = deformed
	return vertices


func _read_texture(source: String, base_directory: String) -> Texture2D:
	var image := Image.new()
	var error: Error = OK
	if source.begins_with("data:"):
		var separator: int = source.find(",")
		if separator < 0 or not source.left(separator).ends_with(";base64"):
			_fail("Only base64 PNG, JPEG, and WebP image data URLs are supported.", ERR_INVALID_DATA)
			return null
		var header: String = source.left(separator).to_lower()
		var bytes: PackedByteArray = Marshalls.base64_to_raw(source.substr(separator + 1))
		if header.begins_with("data:image/png;"):
			error = image.load_png_from_buffer(bytes)
		elif header.begins_with("data:image/webp;"):
			error = image.load_webp_from_buffer(bytes)
		elif header.begins_with("data:image/jpeg;") or header.begins_with("data:image/jpg;"):
			error = image.load_jpg_from_buffer(bytes)
		else:
			_fail("Unsupported image data URL type. Export as PNG, JPEG, or WebP.", ERR_FILE_UNRECOGNIZED)
			return null
	else:
		var image_path: String = source
		if not source.is_absolute_path() and not source.begins_with("res://") and not source.begins_with("user://"):
			image_path = base_directory.path_join(source)
		# Imported res:// images can be remapped in a packaged game.
		if image_path.begins_with("res://") and ResourceLoader.exists(image_path, "Texture2D"):
			var imported_texture: Resource = ResourceLoader.load(image_path, "Texture2D")
			if imported_texture is Texture2D:
				return imported_texture
		error = image.load(image_path)
	if error != OK or image.is_empty():
		_fail("Could not decode the asset image (error %d)." % error, ERR_FILE_CORRUPT)
		return null
	return ImageTexture.create_from_image(image)


func _append_bone_in_parent_order(bone_id: String) -> void:
	if _bone_order.has(bone_id):
		return
	var bone: Dictionary = _bones[bone_id]
	var parent: Variant = bone.get("parent", null)
	if parent != null and str(parent) != "":
		_append_bone_in_parent_order(str(parent))
	_bone_order.append(bone_id)


func _validate_document(data: Dictionary) -> String:
	if data.get("format", "") != "atelier-motion-runtime" or data.get("version", 0) != 2 or data.get("renderMode", "") != "layers":
		return "Expected a canonical Atelier Motion version 2 preset (layers). Legacy mesh packages are not supported."
	if data.has("assetType"):
		return "Preset purpose belongs to root.preset.type; assetType is not supported."
	if not data.get("canvas", null) is Dictionary:
		return "Preset must contain a canvas object."
	for dimension: String in ["width", "height"]:
		if not _finite_number(data["canvas"].get(dimension)) or float(data["canvas"][dimension]) <= 0.0:
			return "Canvas dimensions must be positive numbers."
	if not data.get("bones", null) is Array:
		return "Preset must contain a bones array."
	var ids: Dictionary = {}
	var roots: Array = []
	for bone: Variant in data["bones"]:
		if not bone is Dictionary or not bone.get("id", null) is String or bone["id"].is_empty():
			return "Every bone needs a nonempty string ID."
		if not bone.get("kind", "") in ["node", "bone", "sprite", "group", "anchor", "emitter", "trail"]:
			return "Node %s has an invalid kind." % bone["id"]
		if bone.has("preset"):
			var declaration: Variant = bone["preset"]
			if not bone.get("kind") in ["node", "group"] or not declaration is Dictionary or not declaration.get("type", "") in ["character", "effect", "scene", "generic"]:
				return "A preset declaration requires Node or Node2D and one of the four valid purposes."
		if ids.has(bone["id"]):
			return "Duplicate bone ID: %s" % bone["id"]
		if bone.get("kind") == "node":
			for field: String in ["x", "y", "tipX", "tipY", "rotation", "sx", "sy", "opacity", "setupTransform", "editorPlacement", "emitter", "trail", "skin", "mesh"]:
				if bone.has(field):
					return "Node %s cannot contain spatial, mesh or effect fields." % bone["id"]
		elif not _finite_number(bone.get("x")) or not _finite_number(bone.get("y")):
			return "Spatial node %s needs finite bind coordinates." % bone["id"]
		if bone.has("setupTransform"):
			var setup: Variant = bone["setupTransform"]
			if not setup is Dictionary:
				return "Node %s setupTransform must be an object." % bone["id"]
			for field: Variant in setup:
				if not field in ["x", "y", "rotation", "sx", "sy"]:
					return "Unknown setupTransform field: %s." % str(field)
				if not _finite_number(setup[field]):
					return "Initial transform values must be finite numbers."
				if field in ["sx", "sy"] and (setup[field] < 0.001 or setup[field] > 100.0):
					return "Initial transform scale must be between 0.001 and 100."
		ids[bone["id"]] = bone
		if bone.get("parent", null) == null or str(bone.get("parent", "")).is_empty():
			roots.append(bone)
	if roots.size() != 1 or not roots[0].get("kind") in ["node", "group"]:
		return "A preset requires exactly one Node or Node2D root."
	var preset: Variant = roots[0].get("preset", null)
	if not preset is Dictionary or not preset.get("type", "") in ["character", "effect", "scene", "generic"]:
		return "The root must declare preset.type as character, effect, scene, or generic. Old documents are not migrated."
	var mesh: Variant = data.get("mesh", {})
	if mesh is Dictionary and (not mesh.get("vertices", []).is_empty() or not mesh.get("triangles", []).is_empty()):
		return "Whole-image meshes are not supported. Skin weights belong to image layers."
	for bone_id: String in ids:
		var visited: Dictionary = {}
		var cursor: String = bone_id
		while cursor != "":
			if visited.has(cursor):
				return "Bone hierarchy contains a cycle at %s." % cursor
			if not ids.has(cursor):
				return "Unknown parent bone: %s" % cursor
			visited[cursor] = true
			var parent: Variant = ids[cursor].get("parent", null)
			cursor = "" if parent == null else str(parent)
	var geometry_error: String = _validate_layers(data, ids)
	if not geometry_error.is_empty():
		return geometry_error
	if not data.get("animations") is Array or data["animations"].is_empty():
		return "Presets require at least one animation. A static preset uses an empty clip."
	if not data.get("subClips", {}) is Dictionary:
		return "Invalid sub-clip library."
	var children: Dictionary = data.get("subClips", {})
	var layer_bones := {}
	for layer: Dictionary in data.layers:
		layer_bones[layer.id] = layer.bone
	var fx_error := _validate_fx_materials(data, ids)
	if not fx_error.is_empty():
		return fx_error
	for animation: Variant in data.animations + children.values():
		if not animation is Dictionary or not _finite_number(animation.get("duration")) or float(animation["duration"]) <= 0.0:
			return "Every animation needs a positive duration."
		if not animation.get("childTracks", []) is Array:
			return "Malformed clip track list."
		for track: Variant in animation.get("childTracks", []):
			if not track is Dictionary or not track.get("localId") is String or not ids.has(track.get("id")) or not ids.has(track.get("placement")) or not track.get("segments") is Array or track.segments.is_empty() or track.segments.size() > 128:
				return "Invalid clip placement or segments."
			if not _finite_number(track.get("x")) or not _finite_number(track.get("y")) or not _finite_number(track.get("scale")) or track.scale <= 0:
				return "Invalid clip transform."
			if track.has("scope"):
				var layout: Variant = track.scope
				if not layout is Dictionary or not layout.get("nodes") is Array or not layout.get("depths") is Dictionary or not _finite_number(layout.get("z")):
					return "Malformed child drawing scope."
				if layout.has("appearance") and not ids[track.id].get("preset", {}).get("appearances", {}).has(layout.appearance):
					return "Unknown child appearance."
				for id: Variant in layout.nodes:
					var ancestor: Variant = id
					while ids.has(ancestor) and ancestor != track.placement:
						ancestor = ids[ancestor].get("parent")
					if ancestor != track.placement:
						return "Unknown child motion bone."
				for id: Variant in layout.depths:
					if not _finite_number(layout.depths[id]) or not layer_bones.has(id) or layer_bones[id] not in layout.nodes:
						return "Unknown child motion layer."
			var previous := -1.0
			var segment_ids := {}
			for seg: Variant in track.segments:
				if not seg is Dictionary or not children.has(seg.get("clip")) or not seg.get("id") is String or not seg.get("loop") is bool or seg.get("mode") not in ["sync", "independent"] or seg.get("stopMode") not in ["hide", "hold"]:
					return "Invalid clip reference or mode."
				for field: String in ["start", "offset", "speed", "duration", "fadeIn", "fadeOut", "repetitions"]:
					if not _finite_number(seg.get(field)) or seg[field] < 0:
						return "Invalid clip field: " + field
				if seg.id.is_empty() or segment_ids.has(seg.id) or not seg.get("continues", false) is bool or not seg.get("fixed", false) is bool:
					return "Invalid clip identity or flags."
				segment_ids[seg.id] = true
				if seg.start <= previous or seg.start >= animation.duration or seg.speed < 0.05 or seg.speed > 20 or seg.duration <= 0 or seg.repetitions > 500 or floorf(seg.repetitions) != seg.repetitions or seg.fadeIn + seg.fadeOut > seg.duration + 0.000001:
					return "Invalid clip timing."
				previous = seg.start
		if not animation.get("tracks", {}) is Dictionary or not animation.get("events", []) is Array:
			return "Animation tracks must be an object and events an array."
		var channel_error: String = _validate_channels(animation, data, ids)
		if not channel_error.is_empty():
			return channel_error
		for bone_id: Variant in animation.get("tracks", {}):
			if not ids.has(bone_id) or not animation["tracks"][bone_id] is Array:
				return "Animation track refers to an unknown bone or invalid keys."
			if ids[bone_id].get("kind") == "node":
				return "Node %s cannot have pose tracks." % bone_id
			for key: Variant in animation["tracks"][bone_id]:
				if not key is Dictionary or not _valid_key_time(key, float(animation["duration"])):
					return "Keyframe time must be inside the animation duration."
				if key.has("_field_lanes") or (key.has("channels") and (not key.channels is Array or key.channels.is_empty())):
					return "Invalid independent key channels."
				for channel: Variant in key.get("channels", []):
					if channel not in ["x", "y", "rotation", "sx", "sy", "opacity"] or not key.has(channel):
						return "Invalid independent key channel."
				if not key.get("fieldEasing", {}) is Dictionary:
					return "Invalid independent interpolation."
				for field in key.get("fieldEasing", {}):
					var timing: Variant = key.fieldEasing[field]
					if field not in key.get("channels", []) or not timing is Dictionary or timing.get("easing") not in ["linear", "smooth", "step", "bezier"]:
						return "Invalid field easing."
					for name in timing:
						if name not in ["easing", "curve"]:
							return "Invalid field metadata."
					if timing.easing == "bezier":
						if not timing.get("curve") is Array or timing.curve.size() != 4:
							return "Invalid field curve."
						for control in timing.curve:
							if not _finite_number(control) or control < 0 or control > 1:
								return "Invalid field control."
				var easing: Variant = key.get("easing", "linear")
				if not easing is String or not easing in ["linear", "smooth", "step", "bezier"]:
					return "Unknown keyframe easing for %s." % bone_id
				if easing == "bezier":
					var curve: Variant = key.get("curve")
					if not curve is Array or curve.size() != 4:
						return "Bezier keyframes require four curve values."
					for control: Variant in curve:
						if not _finite_number(control) or control < 0.0 or control > 1.0:
							return "Bezier curve values must be finite numbers from 0 to 1."
				elif key.has("curve"):
					return "Curve values require bezier interpolation."
				for field: String in ["x", "y", "rotation"]:
					if not _finite_number(key.get(field, 0.0)):
						return "Keyframe values must be finite numbers."
				for field: String in ["sx", "sy", "opacity"]:
					var value: Variant = key.get(field, 1.0)
					var is_alpha: bool = field == "opacity"
					if not _finite_number(value) or value < (0.0 if is_alpha else 0.001) or value > (1.0 if is_alpha else 100.0):
						return "Invalid node keyframe %s for %s." % [field, bone_id]
		for event: Variant in animation.get("events", []):
			if not event is Dictionary or not _valid_key_time(event, float(animation["duration"])) or not event.get("name", null) is String:
				return "Events need a name and a time inside the animation."
	for animation: Dictionary in data.animations + children.values():
		if not _valid_clip_path(animation, children, 0):
			return "Cyclic, expired or overly deep child clip."
	var effect_error: String = _validate_effects(data, ids)
	if not effect_error.is_empty():
		return effect_error
	if not data.get("appearances", {}) is Dictionary:
		return "Appearances must be an object."
	for appearance: Variant in data.get("appearances", {}).values():
		if not appearance is Dictionary:
			return "Every appearance must be an object."
		if appearance.get("src", null) != null and not appearance["src"] is String:
			return "Appearance image must be a data URL, local path, or null."
	return ""


func _valid_child_scope(clip: Dictionary, track: Dictionary) -> bool:
	if not track.has("scope"):
		return not clip.has("appearanceRoot") and not clip.has("meshMotion") and not clip.has("fxKeys")
	if clip.get("appearanceRoot", track.id) != track.id:
		return false
	var nodes: Array = track.scope.nodes
	var layers: Dictionary = track.scope.depths
	var motion: Dictionary = clip.get("meshMotion", {})
	for lane: Dictionary in [clip.get("tracks",{}), motion.get("basis",{}), motion.get("tint",{})]:
		for id: String in lane:
			if id not in nodes:
				return false
	for id: Variant in clip.get("blendMask", {}).get("bones", []):
		if id not in nodes:
			return false
	for shape: Dictionary in motion.get("masks", []):
		if shape.bone not in nodes:
			return false
	for lane: Dictionary in [clip.get("materials",{}), clip.get("layerSwaps",{}), motion.get("deform",{})]:
		for id: String in lane:
			if not layers.has(id):
				return false
	for target: String in clip.get("fxKeys", {}):
		var id := target.substr(target.find(":") + 1)
		if (target.begins_with("layer:") and not layers.has(id)) or (target.begins_with("node:") and id not in nodes):
			return false
	for key: Dictionary in motion.get("order", []):
		for id: String in key.ids:
			if not layers.has(id):
				return false
	for key: Dictionary in clip.get("wardrobe", []):
		for id: String in key.layers:
			if not layers.has(id):
				return false
	return true


func _valid_clip_path(clip: Dictionary, library: Dictionary, depth: int) -> bool:
	if depth > 8:
		return false
	var checked: Dictionary = {}
	for track: Dictionary in clip.get("childTracks", []):
		var prior: Dictionary = {}
		for seg: Dictionary in track.segments:
			var child: Dictionary = library[seg.clip]
			if not _valid_child_scope(child, track):
				return false
			if seg.offset >= child.duration or child.get("id") != seg.get("sourceClip") or not child.get("loop") is bool:
				return false
			if seg.get("continues", false):
				if prior.is_empty() or prior.clip != seg.clip or prior.mode != "sync" or seg.mode != "sync" or seg.offset <= 0:
					return false
				var span: float = _segment_limit(prior, child.duration)
				var end: float = prior.offset + span * prior.speed
				if absf(prior.start + span - seg.start) > EPS or absf((fposmod(end, child.duration) if prior.loop else end) - seg.offset) > EPS:
					return false
			prior = seg
			if not checked.has(seg.clip) and not _valid_clip_path(child, library, depth + 1):
				return false
			checked[seg.clip] = true
	return true


const PROPERTY_LIMITS := {
	"emitter.rate":[0,240],
	"emitter.opacity":[0,1], "emitter.size":[0,2000], "emitter.endSize":[0,2000], "emitter.speed":[0,5000],
	"emitter.speedRandom":[0,1], "emitter.direction":[-360,360], "emitter.spread":[0,360], "emitter.radius":[0,2000],
	"emitter.gravityX":[-10000,10000], "emitter.gravityY":[-10000,10000], "trail.width":[0,2000], "trail.endWidth":[0,2000],
	"trail.opacity":[0,1], "trail.offsetX":[-100000,100000], "trail.offsetY":[-100000,100000]
}


func _validate_channels(clip: Dictionary, data: Dictionary, ids: Dictionary) -> String:
	var span: float = clip["duration"]
	if not _valid_mesh_tracks(clip, data.layers, ids):
		return "Invalid mesh animation or material keys."
	var palette: Dictionary = data.get("appearances", {})
	if clip.has("appearanceRoot"):
		if not ids.has(clip.appearanceRoot):
			return "Unknown child appearance root."
		palette = ids[clip.appearanceRoot].get("preset", {}).get("appearances", {})
	if clip.has("appearance") and not palette.has(clip.appearance):
		return "Unknown animation appearance."
	if not clip.get("layerSwaps", {}) is Dictionary or not clip.get("wardrobe", []) is Array or not clip.get("rateSchedule", {}) is Dictionary:
		return "Invalid animation overrides."
	if clip.has("blendMask") and (not clip.blendMask is Dictionary or not clip.blendMask.get("bones") is Array or not clip.blendMask.get("channels") is Array):
		return "Invalid animation mask."
	for swap: Variant in clip.get("layerSwaps", {}).values():
		if not swap is Dictionary or (swap.has("texture") and not data.textures.has(swap.texture)) or not swap.get("visible", true) is bool:
			return "Invalid animation attachment."
	var prior := -1.0
	for entry: Variant in clip.get("wardrobe", []):
		if not entry is Dictionary or not _valid_key_time(entry, span) or entry.time <= prior or not entry.get("layers") is Dictionary or not entry.get("appearance", "") is String:
			return "Invalid wardrobe key."
		if not entry.get("appearance", "").is_empty() and not palette.has(entry.appearance):
			return "Unknown wardrobe appearance."
		prior = entry.time
		for item: Variant in entry.layers.values():
			if not item is Dictionary or not _finite_number(item.get("z", 0)) or not item.get("show", true) is bool:
				return "Invalid wardrobe exposure."
	for id: String in clip.get("rateSchedule", {}):
		if not clip.rateSchedule[id] is Array or not ids.has(id) or not clip.get("effects", {}) is Dictionary or not clip.effects.get(id) is Array or clip.effects[id].size() != clip.rateSchedule[id].size():
			return "Invalid rate schedule."
		for window: Variant in clip.rateSchedule[id]:
			if not window is Dictionary or (window.get("first") != 0 and window.get("first") != 1) or not window.get("times") is Array:
				return "Invalid birth table."
			var last := -1.0
			for t: Variant in window.times:
				if not _finite_number(t) or t < 0 or t <= last or t > span:
					return "Invalid particle birth."
				last = t
	if not clip.get("imageTracks", {}) is Dictionary or not clip.get("propertyTracks", {}) is Dictionary:
		return "Invalid image or property tracks."
	for id: String in clip.get("imageTracks", {}):
		var layers: Array = data["layers"].filter(func(item: Dictionary) -> bool: return item["id"] == id)
		if layers.is_empty() or layers[0].has("skin") or layers[0].has("surface") or layers[0].get("carrier", false) or not clip.imageTracks[id] is Array:
			return "Image keys require a plain picture layer: " + id
		var previous := -1.0
		for key: Variant in clip.imageTracks[id]:
			if not key is Dictionary or not _valid_key_time(key, span) or key.time <= previous or not key.get("textureOverrides", {}) is Dictionary or not key.get("empty", false) is bool:
				return "Invalid image key: " + id
			previous = key.time
			for field: String in ["x", "y", "width", "height"]:
				if not _finite_number(key.get(field, 1)) or (field in ["width", "height"] and key.get(field, 1) <= 0):
					return "Invalid image geometry: " + id
			for texture: Variant in [key.get("texture")] + key.get("textureOverrides", {}).values():
				if not texture is String or not data.textures.has(texture):
					return "Missing image texture: " + id
				if key.has("rect"):
					var rect: Variant = key.rect
					for field: String in ["x", "y", "width", "height"]:
						if not rect is Dictionary or not _finite_number(rect.get(field)):
							return "Invalid image crop: " + id
					if rect.x < 0 or rect.y < 0 or rect.width <= 0 or rect.height <= 0 or rect.x + rect.width > data.textures[texture].width + 1e-6 or rect.y + rect.height > data.textures[texture].height + 1e-6:
						return "Image crop exceeds texture: " + id
	for id: String in clip.get("propertyTracks", {}):
		if not ids.has(id) or not clip.propertyTracks[id] is Dictionary:
			return "Unknown property target: " + id
		for prop: String in clip.propertyTracks[id]:
			var keys: Variant = clip.propertyTracks[id][prop]
			if not keys is Array or (not keys.is_empty() and (not PROPERTY_LIMITS.has(prop) or ids[id].get("kind") != prop.get_slice(".", 0))):
				return "Unsupported property: " + id + " / " + prop
			for key: Variant in keys:
				if not key is Dictionary or not _valid_key_time(key, span) or not _finite_number(key.get("value")) or key.value < PROPERTY_LIMITS[prop][0] or key.value > PROPERTY_LIMITS[prop][1]:
					return "Invalid property key: " + id + " / " + prop
				if key.get("easing", "linear") not in ["linear", "smooth", "step", "bezier"]:
					return "Invalid interpolation: " + prop
				if key.get("easing") == "bezier":
					if not key.get("curve") is Array or key.curve.size() != 4:
						return "Invalid curve: " + prop
					for control: Variant in key.curve:
						if not _finite_number(control) or control < 0 or control > 1:
							return "Invalid curve: " + prop
	return ""


func _validate_layers(data: Dictionary, bone_ids: Dictionary) -> String:
	if not data.get("textures") is Dictionary:
		return "Layer playback requires texture descriptors."
	var textures: Dictionary = data["textures"]
	for texture_id: Variant in textures:
		var texture: Variant = textures[texture_id]
		if not texture_id is String or texture_id.is_empty() or not texture is Dictionary:
			return "Every texture needs a unique nonempty ID and a descriptor."
		if not texture.get("src") is String or texture["src"].is_empty():
			return "Texture %s needs a local image path or data URL." % texture_id
		for dimension: String in ["width", "height"]:
			if not _finite_number(texture.get(dimension)) or float(texture[dimension]) <= 0.0:
				return "Texture dimensions must be positive numbers."
	if not data.get("appearances", {}) is Dictionary:
		return "Appearances must be an object."
	var root_id: String = ""
	var palettes: Dictionary = {}
	for id: String in bone_ids:
		var node: Dictionary = bone_ids[id]
		if node.get("parent", null) == null or str(node.get("parent", "")).is_empty():
			root_id = id
			palettes[id] = data.get("appearances", {})
		elif node.has("preset"):
			var preset: Dictionary = node["preset"]
			if not preset.get("appearances") is Dictionary or not preset.get("appearance") is String or not preset["appearances"].has(preset["appearance"]):
				return "Nested preset %s needs its own appearances and selected appearance." % id
			palettes[id] = preset["appearances"]
	for palette: Dictionary in palettes.values():
		for appearance: Variant in palette.values():
			if not appearance is Dictionary:
				return "Every appearance must be an object."
			var texture_id: Variant = appearance.get("texture")
			if texture_id != null and (not texture_id is String or not textures.has(texture_id)):
				return "Appearance refers to an unknown texture."
	if data.has("appearance") and (not data["appearance"] is String or not palettes[root_id].has(data["appearance"])):
		return "The main preset selects an unknown appearance."
	if not data.get("layers") is Array:
		return "Layer playback requires a layers array; it may be empty for procedural or blank presets."
	var layer_ids: Dictionary = {}
	for layer: Variant in data["layers"]:
		if not layer is Dictionary or not layer.get("id") is String or layer["id"].is_empty() or layer_ids.has(layer["id"]):
			return "Every layer needs a unique nonempty string ID."
		layer_ids[layer["id"]] = true
		if not layer.get("bone") is String or not bone_ids.has(layer["bone"]):
			return "Layer %s refers to an unknown bone." % layer["id"]
		if bone_ids[layer["bone"]].get("kind") == "node":
			return "Node cannot own image or mesh attachments."
		if layer.has("material") and not _numbers(layer.material,6,true):
			return "Invalid layer material."
		if layer.has("surface") and not _valid_surface(layer,bone_ids):
			return "Invalid indexed surface: " + layer.id
		if not layer.get("appearanceIds",[]) is Array:
			return "Invalid layer appearance IDs."
		var owner: Variant = layer.get("appearanceRoot", root_id)
		if not owner is String or not palettes.has(owner):
			return "Layer %s refers to an unknown preset appearance root." % layer["id"]
		if layer.has("appearanceRoot"):
			var cursor: String = str(layer["bone"])
			while not cursor.is_empty() and cursor != owner:
				var parent: Variant = bone_ids[cursor].get("parent", null)
				cursor = "" if parent == null else str(parent)
			if cursor != owner:
				return "Layer %s is outside its preset appearance root." % layer["id"]
		if layer.has("skin"):
			var skin_error: String = _validate_layer_skin(layer["skin"], bone_ids)
			if not skin_error.is_empty():
				return "Layer %s skin: %s" % [layer["id"], skin_error]
		for field: String in ["x", "y", "width", "height"]:
			if not _finite_number(layer.get(field)):
				return "Layer placement and dimensions must be finite numbers."
		if float(layer["width"]) <= 0.0 or float(layer["height"]) <= 0.0:
			return "Layer width and height must be positive."
		if layer.has("fxMesh") and not _valid_fx_geometry(layer):
			return "Invalid FX mesh on layer " + str(layer.id)
		if layer.has("fxArc") and not _valid_arc_layer(layer):
			return "Invalid FX arc: " + layer.id
		for field: String in ["rotation", "z", "opacity"]:
			if not _finite_number(layer.get(field, 1.0 if field == "opacity" else 0.0)):
				return "Layer rotation, order, and opacity must be finite numbers."
		if float(layer.get("opacity", 1.0)) < 0.0 or float(layer.get("opacity", 1.0)) > 1.0:
			return "Layer opacity must be between zero and one."
		for field: String in ["visible", "locked", "appearanceLinked"]:
			if layer.has(field) and not layer[field] is bool:
				return "Layer visibility, lock, and appearance link flags must be boolean."
		if not layer.get("rect") is Dictionary:
			return "Every layer needs an atlas rectangle."
		var rect: Dictionary = layer["rect"]
		for field: String in ["x", "y", "width", "height"]:
			if not _finite_number(rect.get(field)):
				return "Atlas rectangle coordinates must be finite numbers."
		if float(rect["x"]) < 0.0 or float(rect["y"]) < 0.0 or float(rect["width"]) <= 0.0 or float(rect["height"]) <= 0.0:
			return "Atlas rectangles need nonnegative positions and positive dimensions."
		var texture_id: Variant = layer.get("texture", "normal")
		if not texture_id is String or not textures.has(texture_id):
			return "Layer %s refers to an unknown texture." % layer["id"]
		if not layer.get("textureOverrides", {}) is Dictionary:
			return "Layer textureOverrides must be an appearance-to-texture object."
		var used_textures: Dictionary = {texture_id: true}
		for override: Variant in layer.get("textureOverrides", {}).values():
			if not override is String or not textures.has(override):
				return "Layer texture override refers to an unknown texture."
			used_textures[override] = true
		if bool(layer.get("appearanceLinked", true)):
			for appearance: Dictionary in palettes[owner].values():
				if appearance.get("texture") is String:
					used_textures[str(appearance["texture"])] = true
		for used_id: String in used_textures:
			var descriptor: Dictionary = textures[used_id]
			if float(rect["x"]) + float(rect["width"]) > float(descriptor["width"]) + 0.0001 or float(rect["y"]) + float(rect["height"]) > float(descriptor["height"]) + 0.0001:
				return "Layer %s rectangle exceeds texture %s." % [layer["id"], used_id]
	return ""


func _valid_fx_geometry(layer: Dictionary) -> bool:
	var mesh: Variant = layer.fxMesh
	if layer.has("fxArc") or layer.has("skin") or layer.has("surface") or not mesh is Dictionary:
		return false
	var points: Variant = mesh.get("vertices")
	var indices: Variant = mesh.get("triangles")
	if not points is Array or points.size() < 3 or points.size() > 512 or not indices is Array or indices.is_empty() or indices.size() > 3072 or indices.size() % 3 != 0:
		return false
	var positions := PackedVector2Array()
	for point: Variant in points:
		if not point is Dictionary or not _numbers([point.get("x"), point.get("y")], 2) or not _numbers([point.get("u"), point.get("v")], 2, true):
			return false
		if points[0].has("u2") != point.has("u2") or point.has("u2") != point.has("v2") or (point.has("u2") and not _numbers([point.u2, point.v2], 2, true)):
			return false
		positions.append(Vector2(point.x, point.y))
	for index: Variant in indices:
		if not _integer_in(index, 0, points.size() - 1):
			return false
	for i in range(0, indices.size(), 3):
		var a := positions[int(indices[i])]
		if absf((positions[int(indices[i+1])] - a).cross(positions[int(indices[i+2])] - a)) < 0.000001:
			return false
	return true


const ARC_CHANNELS := {"arc.radius":[4,4096],"arc.angle":[1,359],"arc.thickness":[0.1,4096],"arc.direction":[-360,360]}

func _valid_arc_value(field: String, value: Variant) -> bool:
	return _finite_number(value) and value >= ARC_CHANNELS[field][0] and value <= ARC_CHANNELS[field][1]


func _valid_arc_layer(layer: Dictionary) -> bool:
	var arc: Variant = layer.fxArc
	if not arc is Dictionary or layer.has("surface") or layer.has("skin"):
		return false
	for field: String in ["radius", "thickness", "angle", "direction", "cx", "cy", "bias", "tail", "tip", "tile"]:
		if not _finite_number(arc.get(field)):
			return false
	return arc.radius > 0 and arc.thickness > 0 and arc.angle > 0 and arc.angle <= 360 \
		and is_equal_approx(layer.width, arc.radius * 2) and is_equal_approx(layer.height, arc.radius * 2) \
		and absf(arc.bias) <= 1 and arc.tail > 0 and arc.tip > 0 and arc.tile >= 0 \
		and _integer_in(arc.get("segments"), 3, 512) and arc.get("reverse") is bool \
		and _fx_hex(arc.get("color"))


func _fx_hex(value: Variant) -> bool:
	return value is String and value.length() == 7 and value.begins_with("#") and Color.html_is_valid(value)


func _valid_fx_value(name: String, value: Variant, textures: Dictionary) -> bool:
	if name == "gradientStops":
		if not value is Array or value.size() < 2 or value.size() > 8:
			return false
		var previous := -1.0
		for stop: Variant in value:
			if not stop is Dictionary or stop.size() != 3 or not _finite_number(stop.get("position")) or not _finite_number(stop.get("alpha")):
				return false
			if stop.position <= previous or stop.position < 0.0 or stop.position > 1.0 or stop.alpha < 0.0 or stop.alpha > 1.0 or not _fx_hex(stop.get("color")):
				return false
			previous = stop.position
		return true
	if not FX_DEFAULTS.has(name):
		return false
	var fallback: Variant = FX_DEFAULTS[name]
	if fallback is float:
		if not _finite_number(value):
			return false
		if name in ["alpha", "progress", "maskStrength", "detailAlpha"]:
			return value >= 0.0 and value <= 1.0
		if name in ["softness", "edgeWidth", "edgeIntensity", "intensity", "maskSoftness"]:
			return value >= 0.0
		return true
	if fallback is bool:
		return value is bool
	if not value is String:
		return false
	if name.ends_with("Texture"):
		return value.is_empty() or textures.has(value)
	if name in ["color", "edgeColor"]:
		return _fx_hex(value)
	if name.ends_with("UV"):
		return value in ["base", "length", "uv2"]
	if name.ends_with("Clock"):
		return value in ["local", "fixed"]
	if name.ends_with("Wrap"):
		return value in ["repeat", "clamp"]
	match name:
		"blend": return value in ["normal", "add", "premul"]
		"detailBlend": return value in ["over", "add"]
		"mainChannel": return value in ["rgba", "r", "g", "b", "a"]
		"maskChannel": return value in ["r", "a"]
		"dissolve": return value in ["off", "direction", "noise"]
		"affect": return value in ["main", "mask", "both"]
	return false


func _validate_fx_materials(data: Dictionary, ids: Dictionary) -> String:
	var library: Variant = data.get("fxMaterials", {})
	if not library is Dictionary:
		return "Invalid FX material library."
	var textures: Dictionary = data.textures
	for id: Variant in library:
		var entry: Variant = library[id]
		if not id is String or id.is_empty() or not entry is Dictionary or not entry.get("name", id) is String:
			return "Invalid FX material definition."
		for name: Variant in entry:
			if name != "name" and (not name is String or not _valid_fx_value(name, entry[name], textures)):
				return "Invalid FX material field %s in %s." % [name, id]
	var targets := {}
	for item: Dictionary in data.layers + ids.values():
		var layer: bool = item.has("bone")
		var target: String = ("layer:" if layer else "node:") + item.id
		var supported: bool = not item.has("skin") and not item.has("surface") if layer else item.kind in ["emitter", "trail"]
		if supported:
			targets[target] = item
		if item.has("fxInstance"):
			var override: Variant = item.fxInstance
			if not supported or not override is Dictionary or not (item.has("fxMaterial") or item.has("fxArc") or item.has("fxMesh")):
				return "Invalid FX instance target: " + target
			for name: Variant in override:
				if name not in ["color", "intensity"] or not _valid_fx_value(name, override[name], textures) or (name == "intensity" and override[name] > 16.0):
					return "Invalid FX instance override for " + target
		if not item.has("fxMaterial"):
			continue
		if not supported:
			return "Unsupported FX material target: " + target
		var ref: Variant = item.fxMaterial
		if not ref is Dictionary or not ref.get("id") is String or not library.has(ref.id) or not ref.get("overrides", {}) is Dictionary:
			return "Missing or invalid FX material reference for " + target
		for name: Variant in ref.get("overrides", {}):
			if not name is String or not _valid_fx_value(name, ref.overrides[name], textures):
				return "Invalid FX material override %s for %s." % [name, target]
	for clip: Variant in data.animations + data.get("subClips", {}).values():
		if not clip is Dictionary or not _finite_number(clip.get("duration")):
			return "Every animation needs a positive duration."
		var keyed: Variant = clip.get("fxKeys", {})
		if not keyed is Dictionary:
			return "Invalid FX material key groups."
		for target: Variant in keyed:
			if not targets.has(target) or not keyed[target] is Dictionary:
				return "Unknown FX material key target: " + str(target)
			for name: Variant in keyed[target]:
				var lane: Variant = keyed[target][name]
				var shape: bool = targets[target].has("fxArc") and ARC_CHANNELS.has(name)
				if not name is String or not (shape or FX_DEFAULTS.get(name) is float or name in ["color", "edgeColor"]) or not lane is Array or lane.is_empty():
					return "Invalid FX material lane %s for %s." % [name, target]
				var previous := -1.0
				for point: Variant in lane:
					if not point is Dictionary or not _valid_key_time(point, clip.duration) or point.time <= previous or not (_valid_arc_value(name, point.get("value")) if shape else _valid_fx_value(name, point.get("value"), textures)):
						return "Invalid FX material key for %s in %s." % [name, target]
					var easing: Variant = point.get("easing", "linear")
					if easing not in ["linear", "smooth", "step", "bezier"] or (easing == "bezier" and not _numbers(point.get("curve"), 4, true)):
						return "Invalid FX material key easing for %s in %s." % [name, target]
					previous = point.time
	return ""


func _numbers(values: Variant, count: int, unit: bool = false) -> bool:
	if not values is Array or values.size() != count:
		return false
	for v: Variant in values:
		if not _finite_number(v) or (unit and (v < 0 or v > 1)):
			return false
	return true


func _integer_in(value: Variant, low: int, high: int) -> bool:
	return _finite_number(value) and value >= low and value <= high and value == floorf(value)


func _spatial(ids: Dictionary, id: Variant) -> bool:
	return ids.has(id) and ids[id].get("kind") != "node"


func _valid_surface(layer: Dictionary, ids: Dictionary) -> bool:
	var s: Variant = layer.surface
	if layer.has("skin") or not _spatial(ids,ids[layer.bone].get("parent")) or not s is Dictionary or s.get("version") != 1 or not s.get("active") is bool:
		return false
	if not _numbers(s.get("bind"),4) or s.bind[2] <= 0 or s.bind[3] <= 0 or not _numbers(s.get("origin",[0,0]),2):
		return false
	if not s.get("uv") is Array or not _integer_in(s.get("hull"),3,s.uv.size()) or not s.get("triangles") is Array or s.triangles.is_empty():
		return false
	if not s.get("weights") is Array or s.weights.size()!=s.uv.size() or not _numbers(s.get("tint",[1,1,1]),3,true) or s.get("blend","mix") not in ["mix","multiply","screen"]:
		return false
	if s.has("mask"):
		if not s.mask is Dictionary or not _spatial(ids,s.mask.get("bone")) or not s.mask.get("points") is Array:
			return false
		var n: int = s.mask.points.size()
		if n < 6 or n > 256 or n%2 or not _numbers(s.mask.points,n):
			return false
	for point: Variant in s.uv:
		if not point is Dictionary or not _finite_number(point.get("x")) or not _finite_number(point.get("y")):
			return false
	for tri: Variant in s.triangles:
		if not _numbers(tri,3) or tri[0]==tri[1] or tri[1]==tri[2] or tri[0]==tri[2]:
			return false
		for index in tri:
			if not _integer_in(index,0,s.uv.size()-1):
				return false
	for influences: Variant in s.weights:
		if not influences is Array:
			return false
		var total := 0.0
		for w: Variant in influences:
			if not w is Dictionary or not _spatial(ids,w.get("bone")) or not _finite_number(w.get("x")) or not _finite_number(w.get("y")) or not _finite_number(w.get("weight")) or w.weight < 0:
				return false
			total += w.weight
		if absf(total-1.0) >= 0.001:
			return false
	return true


func _valid_lane(keys: Variant, span: float, count: int, kind: String) -> bool:
	if not keys is Array or (kind=="mask" and keys.is_empty()):
		return false
	var last := -1.0
	for key: Variant in keys:
		if not key is Dictionary or not _valid_key_time(key,span) or key.time <= last or not key.get("step",false) is bool or not key.get("values") is Array:
			return false
		last = key.time
		if count < 0:
			count = key.values.size()
		if not _numbers(key.values,count,kind in ["material","tint"]):
			return false
		if kind=="mask" and (count < 6 or count > 256 or count%2):
			return false
		if kind=="basis" and (count not in [2,4] or absf(key.values[1])!=1 or (count==4 and (key.values[2]<=0 or key.values[3]<=0))):
			return false
	return true


func _valid_mesh_tracks(clip: Dictionary, layers: Array, ids: Dictionary) -> bool:
	if not clip.has("meshMotion") and not clip.has("materials"):
		return true
	var index := {}
	for layer: Dictionary in layers:
		index[layer.id] = layer
	if not clip.get("materials",{}) is Dictionary:
		return false
	for id: String in clip.get("materials",{}):
		if not index.has(id) or not _valid_lane(clip.materials[id],clip.duration,6,"material"):
			return false
	if not clip.has("meshMotion"):
		return true
	var motion: Variant = clip.meshMotion
	if not motion is Dictionary or motion.get("version") != 1 or not motion.get("order") is Array or not motion.get("masks",[]) is Array:
		return false
	for kind: String in ["basis","deform","tint"]:
		if not motion.get(kind,{}) is Dictionary:
			return false
		for id: String in motion.get(kind,{}):
			var size := -1 if kind=="basis" else 6
			if kind=="deform":
				if not index.get(id,{}).has("surface"):
					return false
				size = 0
				for row: Array in index[id].surface.weights:
					size += row.size()*2
			elif not _spatial(ids,id):
				return false
			if not _valid_lane(motion[kind][id],clip.duration,size,kind):
				return false
	for shape: Variant in motion.get("masks",[]):
		if not shape is Dictionary or not _spatial(ids,shape.get("bone")) or not _valid_lane(shape.get("keys"),clip.duration,-1,"mask"):
			return false
	var last := -1.0
	for key: Variant in motion.order:
		if not key is Dictionary or not _valid_key_time(key,clip.duration) or key.time<=last or not key.get("ids") is Array or not key.get("ranges",[]) is Array:
			return false
		last = key.time
		var seen := {}
		for id: Variant in key.ids:
			if not index.get(id,{}).has("surface") or seen.has(index[id].bone):
				return false
			seen[index[id].bone] = true
		for part: Variant in key.get("ranges",[]):
			if not part is Dictionary or not _integer_in(part.get("mask"),0,motion.get("masks",[]).size()-1) or not _integer_in(part.get("from"),0,key.ids.size()-1) or not _integer_in(part.get("to"),int(part.from)+1,key.ids.size()):
				return false
	return true


func _validate_layer_skin(skin: Variant, bone_ids: Dictionary) -> String:
	if not skin is Dictionary:
		return "expected an object."
	for dimension: String in ["cols", "rows"]:
		var value: Variant = skin.get(dimension)
		if not _finite_number(value) or float(value) != floor(float(value)) or value < 2 or value > 16:
			return "cols and rows must be integers from 2 through 16."
	var count: int = (int(skin["cols"]) + 1) * (int(skin["rows"]) + 1)
	if not skin.get("weights") is Array or skin["weights"].size() != count:
		return "expected one influence list for each of %d vertices." % count
	for influences: Variant in skin["weights"]:
		if not influences is Array or influences.is_empty() or influences.size() > 4:
			return "every vertex needs 1 to 4 influences."
		var seen: Dictionary = {}
		var total: float = 0.0
		for influence: Variant in influences:
			if not influence is Dictionary or not influence.get("bone") is String:
				return "expected an influence object with a bone ID."
			var id: String = influence["bone"]
			if not bone_ids.has(id) or seen.has(id):
				return "unknown or repeated bone ID %s." % id
			if bone_ids[id].get("kind") == "node":
				return "Node cannot be a skin influence."
			seen[id] = true
			var weight: Variant = influence.get("weight")
			if not _finite_number(weight) or weight <= 0.0 or weight > 1.0:
				return "weights must be positive and no greater than 1."
			total += float(weight)
		if absf(total - 1.0) > 0.0001:
			return "vertex weights must sum to 1."
	return ""


func _finite_number(value: Variant) -> bool:
	return (value is int or value is float) and is_finite(float(value))


func _valid_key_time(key: Dictionary, duration: float) -> bool:
	return _finite_number(key.get("time")) and float(key["time"]) >= 0.0 and float(key["time"]) <= duration + 0.0000001


func _key_before(left: Dictionary, right: Dictionary) -> bool:
	return float(left.get("time", 0.0)) < float(right.get("time", 0.0))


func _fail(message: String, error: Error) -> Error:
	runtime_error.emit(message)
	push_error("Atelier Motion: " + message)
	return error

# One CanvasItem per authored effect. Each batches particles / ribbon quads, so
# particle count does not create or destroy scene nodes during playback.
class EffectCanvas:
	extends Node2D
	var particles: Array = []
	var ribbons: Array = []
	var glow_texture: Texture2D
	var artwork: Texture2D
	var uv_texel: Texture2D
	var base_material: CanvasItemMaterial
	var fx := false
	var fx_windows: Array[EffectCanvas] = []

	func _rgba(values: Array) -> Color:
		return Color(float(values[0]), float(values[1]), float(values[2]), float(values[3]))

	func _draw() -> void:
		if fx:
			_draw_material_fx()
			return
		for particle: Dictionary in particles:
			var color: Color = _rgba(particle["color"])
			var radius: float = float(particle["size"]) * 0.5
			if color.a <= 0.0 or radius <= 0.0:
				continue
			draw_set_transform_matrix(Transform2D(Vector2(particle["a"], particle["b"]), Vector2(particle["c"], particle["d"]), Vector2(particle["x"], particle["y"])))
			if artwork != null:
				var cell := artwork.get_size() / Vector2(particle.columns, particle.rows)
				var start := Vector2(int(particle.frame) % int(particle.columns), floorf(float(particle.frame) / particle.columns)) * cell
				draw_texture_rect_region(artwork, Rect2(-radius, -radius, radius*2, radius*2), Rect2(start, cell), Color(1,1,1,color.a))
			elif particle["shape"] == "spark":
				var diamond := PackedVector2Array([Vector2(-radius, 0.0), Vector2(0.0, -radius * 0.24), Vector2(radius, 0.0), Vector2(0.0, radius * 0.24)])
				draw_colored_polygon(diamond, color)
			elif particle["shape"] == "glow":
				draw_texture_rect(glow_texture, Rect2(-radius, -radius, radius * 2.0, radius * 2.0), false, color)
			else:
				draw_circle(Vector2.ZERO, radius, color)
		draw_set_transform_matrix(Transform2D.IDENTITY)
		for ribbon: Dictionary in ribbons:
			for quad: Dictionary in ribbon["quads"]:
				var points := PackedVector2Array()
				var colors := PackedColorArray()
				for point: Dictionary in quad["points"]:
					points.append(Vector2(point["x"], point["y"]))
				for color: Array in quad["colors"]:
					colors.append(_rgba(color))
				# Explicit triangles tolerate taper-to-zero and reversal quads.
				for indices: Array in [[0, 1, 2], [0, 2, 3]]:
					var a: Vector2 = points[indices[0]]
					var b: Vector2 = points[indices[1]]
					var c: Vector2 = points[indices[2]]
					# Compute winding near zero. At a distant canvas position a
					# thin tip's signed area can round to zero in the triangulator.
					var ab := b - a
					var ac := c - a
					if absf(ab.cross(ac)) > 0.00001:
						draw_set_transform(a)
						var positions := PackedVector2Array([Vector2.ZERO, ab, ac])
						if artwork != null:
							var uvs := PackedVector2Array()
							for idx: int in indices:
								uvs.append(Vector2(quad.u0 if idx < 2 else quad.u1, 1 if idx in [1,2] else 0))
							draw_polygon(positions, PackedColorArray([Color(1,1,1,(colors[0].a+colors[2].a)*0.5)]), uvs, artwork)
						else:
							draw_polygon(positions, PackedColorArray([colors[indices[0]], colors[indices[1]], colors[indices[2]]]))

	var particle_control_texture: ImageTexture
	var particle_mesh_texture: ImageTexture
	var particle_mesh: Dictionary = {}
	var particle_trail_canvas: EffectCanvas

	func _draw_material_fx() -> void:
		for index: int in range(particles.size()):
			var particle: Dictionary = particles[index]
			var radius: float = particle.size * 0.5
			var color := _rgba(particle.color)
			draw_set_transform_matrix(Transform2D(Vector2(particle.a, particle.b), Vector2(particle.c, particle.d), Vector2(particle.x, particle.y)))
			var points := PackedVector2Array()
			var uv := PackedVector2Array()
			var cell := Vector2.ZERO
			if artwork != null:
				cell = Vector2(int(particle.frame) % int(particle.columns), floorf(float(particle.frame) / particle.columns))
			var encoded := cell * 2.0
			if particle_control_texture != null:
				encoded.x += float(index * 128)
			if particle.has("mesh"):
				var mesh: Dictionary = particle.mesh
				for triangle: Array in mesh.triangles:
					points.clear()
					uv.clear()
					for m: int in triangle:
						var v: Dictionary = mesh.vertices[m]
						points.append(Vector2(v.x, v.y) * particle.size)
						uv.append(encoded + Vector2(0.0, float(m * 128)))
					draw_polygon(points, PackedColorArray([color]), uv, uv_texel)
			else:
				for corner: Vector2 in [Vector2.ZERO, Vector2.RIGHT, Vector2.ONE, Vector2.DOWN]:
					uv.append(encoded + corner)
					points.append((2.0 * corner - Vector2.ONE) * radius)
				draw_polygon(points, PackedColorArray([color]), uv, uv_texel)
		draw_set_transform_matrix(Transform2D.IDENTITY)
		for ribbon: Dictionary in ribbons:
			for quad: Dictionary in ribbon.quads:
				var a := Vector2(quad.points[0].x, quad.points[0].y)
				var points := PackedVector2Array()
				for point: Dictionary in quad.points:
					points.append(Vector2(point.x, point.y) - a)
				draw_set_transform(a)
				for indices: Array in [[0, 1, 3], [1, 2, 3]]:
					var p: Vector2 = points[indices[0]]
					var q: Vector2 = points[indices[1]]
					var r: Vector2 = points[indices[2]]
					if absf((q - p).cross(r - p)) <= 0.00001:
						continue
					var uv := PackedVector2Array()
					var colors := PackedColorArray()
					for i: int in indices:
						uv.append(Vector2(quad.base0 if i < 2 else quad.base1, 1 if i in [1, 2] else 0))
						colors.append(_rgba(quad.colors[i]))
					draw_polygon(PackedVector2Array([p, q, r]), colors, uv, uv_texel)


func _clear_effect_nodes() -> void:
	for node: EffectCanvas in _effect_nodes.values():
		remove_child(node)
		node.queue_free()
	_effect_nodes.clear()
	_particle_meshes.clear()
	_has_world_particles = false
	_effect_frame.clear()
	_effect_cache.clear()


func _create_effect_nodes() -> void:
	if _effect_glow == null:
		_effect_glow = _make_effect_glow()
	var order: Array = []
	for layer: Dictionary in _layers:
		order.append({"item":_layer_nodes[layer["id"]], "z":float(layer.get("z",0)), "order":int(layer["_source_order"])})
	for index: int in range(_document["bones"].size()):
		var bone: Dictionary = _document["bones"][index]
		var kind: String = str(bone.get("kind", "bone"))
		if kind != "emitter" and kind != "trail":
			continue
		var config: Dictionary = bone.get(kind, {})
		_has_world_particles = _has_world_particles or kind == "emitter" and config.get("space", "asset") == "world"
		var node := EffectCanvas.new()
		if kind == "emitter" and config.has("mesh"):
			_particle_meshes[bone.id] = _prepare_particle_mesh(config.mesh)
		node.glow_texture = _effect_glow
		node.artwork = _atlas_textures.get(config.get("texture", ""))
		if kind == "trail":
			node.texture_repeat = CanvasItem.TEXTURE_REPEAT_ENABLED
		node.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
		node.name = "Effect_%03d" % index
		var material := CanvasItemMaterial.new()
		material.blend_mode = CanvasItemMaterial.BLEND_MODE_ADD if config.get("blend", "add") == "add" else CanvasItemMaterial.BLEND_MODE_MIX
		node.base_material = material
		node.material = material
		add_child(node)
		_effect_nodes[bone["id"]] = node
		order.append({"item":node, "z":float(config.get("z", 20.0 if kind == "emitter" else 19.0)), "order":_layers.size()+index})
	order.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a["order"] < b["order"] if a["z"] == b["z"] else a["z"] < b["z"])
	for i: int in range(order.size()):
		move_child(order[i]["item"], i)


func _apply_effect_pose() -> void:
	_effect_frame = _sample_effects()
	for node: EffectCanvas in _effect_nodes.values():
		node.particles = []
		node.ribbons = []
	for particle: Dictionary in _effect_frame.get("particles", []):
		_effect_nodes[particle["node"]].particles.append(particle)
	for ribbon: Dictionary in _effect_frame.get("ribbons", []):
		_effect_nodes[ribbon["node"]].ribbons.append(ribbon)
	for id: String in _effect_nodes:
		var node: EffectCanvas = _effect_nodes[id]
		node.visible = not node.particles.is_empty() or not node.ribbons.is_empty()
		if node.visible or node.fx:
			_update_fx_effect(id, node)
		node.queue_redraw()


func _update_fx_effect(id: String, node: EffectCanvas) -> void:
	var bone: Dictionary = _bones[id]
	for extra: EffectCanvas in node.fx_windows:
		extra.visible = false
	if bone.kind == "emitter":
		_apply_particle_trails(node)
		_apply_particle_fx(node)
		return
	var scope: Dictionary = _linked.effects.get(id, _main_scope)
	var target_id := "node:" + id
	if not _has_fx_material(bone, scope.clip, target_id):
		if node.fx:
			node.fx = false
			node.material = node.base_material
		return
	node.fx = true
	if not node.visible:
		return
	node.uv_texel = _fx_white_texel()
	var time: float = scope.time
	var params := _fx_parameters(bone.get("fxMaterial", {}), target_id, scope.clip, time, "#ffffff", bone.get("fxInstance", {}))
	# A window's length multiplier depends on its own samples. Reuse one child
	# item per additional visible window to keep that multiplier independent.
	var ribbons := node.ribbons
	node.ribbons = [ribbons[0]]
	for i in ribbons.size():
		var target := _fx_draw_batch(node, i)
		target.fx = true
		target.ribbons = [ribbons[i]]
		target.visible = true
		target.queue_redraw()
		var material := _fx_canvas_material(target, params, time, node.artwork)
		material.set_shader_parameter("geometry", FX_RIBBON)
		material.set_shader_parameter("trail_length", ribbons[i].fx_length)


func _fx_draw_batch(node: EffectCanvas, index: int) -> EffectCanvas:
	if index == 0:
		return node
	if index > node.fx_windows.size():
		var extra := EffectCanvas.new()
		extra.artwork = node.artwork
		extra.glow_texture = node.glow_texture
		extra.uv_texel = _fx_white_texel()
		extra.base_material = node.base_material
		node.add_child(extra)
		node.fx_windows.append(extra)
	return node.fx_windows[index - 1]


func _apply_particle_trails(node: EffectCanvas) -> void:
	var target: EffectCanvas = node.particle_trail_canvas
	if node.ribbons.is_empty():
		if target != null:
			target.ribbons = []
			target.hide()
		return
	if target == null:
		target = EffectCanvas.new()
		target.show_behind_parent = true
		target.material = node.base_material
		node.add_child(target)
		node.particle_trail_canvas = target
	target.ribbons = node.ribbons
	node.ribbons = []
	target.show()
	target.queue_redraw()


func _apply_particle_fx(node: EffectCanvas) -> void:
	if node.particles.is_empty():
		return
	var batches: Array = []
	for particle: Dictionary in node.particles:
		var style: Dictionary = particle.get("fx", {})
		if batches.is_empty() or batches[-1].style != style:
			batches.append({"style":style, "particles":[]})
		batches[-1].particles.append(particle)
	for i in batches.size():
		var batch: Dictionary = batches[i]
		var target := _fx_draw_batch(node, i)
		target.particles = batch.particles
		target.visible = true
		target.queue_redraw()
		target.fx = not batch.style.is_empty()
		if not target.fx:
			target.material = target.base_material
			continue
		target.uv_texel = _fx_white_texel()
		var params: Dictionary = batch.style.params
		var particle: Dictionary = batch.particles[0]
		var material := _fx_canvas_material(target, params, batch.style.time, node.artwork)
		material.set_shader_parameter("geometry", FX_PARTICLE)
		var mesh: Dictionary = particle.get("mesh", {})
		var shape := 0 if not mesh.is_empty() or node.artwork != null or not params.mainTexture.is_empty() else ["", "circle", "spark", "glow"].find(particle.shape)
		material.set_shader_parameter("has_particle_mesh", not mesh.is_empty())
		if not mesh.is_empty():
			if target.particle_mesh_texture == null or target.particle_mesh != mesh:
				var uv := Image.create_empty(mesh.vertices.size(), 1, false, Image.FORMAT_RGBAF)
				for index: int in range(mesh.vertices.size()):
					var v: Dictionary = mesh.vertices[index]
					uv.set_pixel(index, 0, Color(v.u, v.v, v.u2, v.v2))
				target.particle_mesh_texture = ImageTexture.create_from_image(uv)
				target.particle_mesh = mesh
			material.set_shader_parameter("particle_mesh_coordinates", target.particle_mesh_texture)
		var has_region: bool = mesh.has("rect") and node.artwork != null
		material.set_shader_parameter("use_particle_region", has_region)
		if has_region:
			var rect: Dictionary = mesh.rect
			var size: Vector2 = node.artwork.get_size()
			material.set_shader_parameter("region", Vector4(rect.x / size.x, rect.y / size.y, rect.width / size.x, rect.height / size.y))
		material.set_shader_parameter("particle_shape", shape)
		material.set_shader_parameter("atlas_grid", Vector2(particle.get("columns", 1), particle.get("rows", 1)))
		var has_controls: bool = batch.particles.any(func(item: Dictionary) -> bool: return item.has("controls"))
		material.set_shader_parameter("has_particle_controls", has_controls)
		if has_controls:
			var values := Image.create_empty(batch.particles.size(), 1, false, Image.FORMAT_RGBAF)
			for index: int in range(batch.particles.size()):
				var controls: Dictionary = batch.particles[index].get("controls", {})
				values.set_pixel(index, 0, Color(controls.get("mainX", 0.0), controls.get("mainY", 0.0), controls.get("progress", 0.0), controls.get("intensity", 1.0)))
			if target.particle_control_texture == null or target.particle_control_texture.get_width() != values.get_width():
				target.particle_control_texture = ImageTexture.create_from_image(values)
			else:
				target.particle_control_texture.update(values)
			material.set_shader_parameter("particle_controls", target.particle_control_texture)
		else:
			target.particle_control_texture = null
			material.set_shader_parameter("particle_controls", null)

# The channel ids are stable across authored edits and match the web sampler.
const PARTICLE_LIFE: Dictionary = {
	"mainX":[-4.0, 4.0, 4], "mainY":[-4.0, 4.0, 5], "progress":[-1.0, 1.0, 6],
	"color":[0.0, 1.0, 7], "intensity":[0.0, 8.0, 8]
}
const EMITTER_DEFAULTS: Dictionary = {
	"seed":51, "rate":30.0, "burst":0, "life":1.2, "speed":80.0, "speedRandom":0.35,
	"direction":-90.0, "spread":40.0, "gravityX":0.0, "gravityY":-10.0, "radius":10.0,
	"size":10.0, "endSize":0.0, "opacity":0.9, "color":"#ffc778", "endColor":"#ee6e42",
	"blend":"add", "shape":"glow", "space":"asset", "z":20.0, "texture":"", "columns":1, "rows":1, "fps":0, "spin":0
}
const TRAIL_DEFAULTS: Dictionary = {
	"life":0.22, "width":42.0, "endWidth":0.0, "samples":24, "opacity":0.8,
	"color":"#ffdf9b", "endColor":"#b96dff", "blend":"add", "point":"pivot",
	"offsetX":0.0, "offsetY":0.0, "z":19.0, "texture":"", "scroll":0, "tileLength":0
}


func _fx_config(bone: Dictionary, kind: String) -> Dictionary:
	var config: Dictionary = (EMITTER_DEFAULTS if kind == "emitter" else TRAIL_DEFAULTS).duplicate()
	config.merge(bone.get(kind, {}), true)
	return config


func _sample_properties(config: Dictionary, node_id: String, time: float, current: bool) -> Dictionary:
	var clip: Dictionary = _fx_scope.get("clip", _active_animation)
	var tracks: Dictionary = clip.get("propertyTracks", {}).get(node_id, {})
	if tracks.is_empty():
		return config
	var result: Dictionary = config.duplicate()
	var duration: float = clip.duration
	var looping: bool = clip.get("loop", false)
	for id: String in tracks:
		var keys: Array = tracks[id]
		var field: String = id.get_slice(".", 1)
		if keys.is_empty() or (field == "opacity") != current:
			continue
		var i: int = _upper_key(keys, time)
		if keys.size() == 1 or (not looping and (i == 0 or i == keys.size())):
			result[field] = keys[0 if i == 0 else -1].value
			continue
		var left: Dictionary = keys[i - 1]
		var right: Dictionary = keys[i % keys.size()]
		var start: float = left.time - (duration if i == 0 else 0.0)
		var end: float = right.time + (duration if i == keys.size() else 0.0)
		result[field] = lerpf(left.value, right.value, _easing_progress(left, (time - start) / maxf(1e-12, end - start)))
	return result


func _fx_random(seed: int, index: int, channel: int) -> float:
	# Every product remains within signed 64-bit range before the low 32 bits are kept.
	var h: int = (seed ^ (((index + 1) & 0xffffffff) * 0x45d9f3b) ^ (((channel + 1) & 0xffffffff) * 0x27d4eb2d)) & 0xffffffff
	h = ((h ^ (h >> 16)) * 0x7feb352d) & 0xffffffff
	h = ((h ^ (h >> 15)) * 0x5bd1e995) & 0xffffffff
	h = (h ^ (h >> 16)) & 0xffffffff
	return float(h) / 4294967296.0


func _fx_key(key: Dictionary) -> Array:
	return [float(key.get("x", 0.0)), float(key.get("y", 0.0)), float(key.get("rotation", 0.0)),
		float(key.get("sx", 1.0)), float(key.get("sy", 1.0)), float(key.get("opacity", 1.0))]


func _fx_interpolate(left: Dictionary, right: Dictionary, time: float, start: float, end: float) -> Array:
	var amount: float = clampf((time - start) / (end - start), 0.0, 1.0) if end - start > 0.00000001 else 0.0
	amount = _easing_progress(left, amount)
	var a: Array = _fx_key(left)
	var b: Array = _fx_key(right)
	var delta: float = fposmod(b[2] - a[2] + 180.0, 360.0) - 180.0
	return [lerpf(a[0], b[0], amount), lerpf(a[1], b[1], amount), a[2] + delta * amount,
		lerpf(a[3], b[3], amount), lerpf(a[4], b[4], amount), lerpf(a[5], b[5], amount)]


func _fx_pose(keys: Array, time_seconds: float, duration: float, looping: bool) -> Array:
	if keys.is_empty():
		return [0.0, 0.0, 0.0, 1.0, 1.0, 1.0]
	if keys[0].has("_field_lanes"):
		var result: Array = []
		for i in range(6):
			result.append(_fx_pose(keys[0]._field_lanes[i], time_seconds, duration, looping)[i])
		return result
	if keys.size() == 1:
		return _fx_key(keys[0])
	var time: float = fposmod(time_seconds, duration) if looping else clampf(time_seconds, 0.0, duration)
	var first: Dictionary = keys[0]
	var last: Dictionary = keys.back()
	var first_time: float = float(first["time"])
	var last_time: float = float(last["time"])
	if time < first_time:
		return _fx_interpolate(last, first, time, last_time - duration, first_time) if looping else _fx_key(first)
	if time >= last_time:
		return _fx_interpolate(last, first, time, last_time, first_time + duration) if looping and time > last_time else _fx_key(last)
	var lo: int = 0
	var hi: int = keys.size() - 1
	while hi - lo > 1:
		var mid: int = (lo + hi) >> 1
		if float(keys[mid]["time"]) <= time:
			lo = mid
		else:
			hi = mid
	return _fx_interpolate(keys[lo], keys[hi], time, float(keys[lo]["time"]), float(keys[hi]["time"]))


func _fx_multiply(a: Array, b: Array) -> Array:
	return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
		a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
		a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]


func _fx_parent_time(time: float) -> float:
	var chain: Array = _fx_scope.get("chain", [])
	for i: int in range(chain.size() - 1, -1, -1):
		var clock: Dictionary = chain[i]
		var index: int = clock.index
		var piece: Dictionary = clock.pieces[index]
		var remaining: float = clock.time - time - clock.elapsed * piece.speed
		while remaining > EPS and index > piece._run:
			var boundary: float = piece.start
			index -= 1
			piece = clock.pieces[index]
			remaining -= (boundary - piece.start) * piece.speed
		var local: float = maxf(0, -remaining / piece.speed)
		var parent: float = piece.start + local if clock.history.is_empty() else _clock_value(clock.history, local, 1)
		time = clampf(parent, piece.start, clock.parent)
	return time


func _fx_snapshot(time: float) -> Dictionary:
	if _effect_cache.has(time):
		return _effect_cache[time]
	# Ribbon normals are sensitive when an animation slows nearly to a stop.
	# Keep historical poses in float64 until the final CanvasItem draw instead
	# of rounding each intermediate transform to Vector2's float32 components.
	var transforms: Dictionary = {}
	var opacities: Dictionary = {}
	var frame: Dictionary = _linked if time == get_current_time() else _frame_at(time)
	for id: String in _bone_order:
		var bone: Dictionary = _bones[id]
		if bone.get("hidden", false) or bone.get("kind", "bone") == "node":
			transforms[id] = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
			opacities[id] = 0.0 if bone.get("hidden", false) else 1.0
			continue
		var pose: Array = _numeric_pose(id, time, frame)
		var x: float = float(bone["x"])
		var y: float = float(bone["y"])
		var angle: float = float(pose[2]) * PI / 180.0
		var c: float = cos(angle)
		var s: float = sin(angle)
		var sx: float = pose[3]
		var sy: float = pose[4]
		var scope: Dictionary = frame.nodes.get(id, {})
		var basis := _track_values(scope.get("mesh",_main_scope.mesh).get("basis",{}).get(id,[]),scope.get("time",time),true)
		var shear := 0.0
		if not basis.is_empty():
			shear = basis[0]
			sx *= basis[2] if basis.size()==4 else 1.0
			sy *= basis[1] * (basis[3] if basis.size()==4 else 1.0)
		var bx := c*shear-s*sy
		var by := s*shear+c*sy
		var local: Array = [c * sx, s * sx, bx, by,
			x + pose[0] - c * sx * x - bx * y, y + pose[1] - s * sx * x - by * y]
		var setup: Dictionary = bone.get("setupTransform", {})
		var setup_angle: float = float(setup.get("rotation", 0.0)) * PI / 180.0
		var setup_c: float = cos(setup_angle)
		var setup_s: float = sin(setup_angle)
		var setup_sx: float = float(setup.get("sx", 1.0))
		var setup_sy: float = float(setup.get("sy", 1.0))
		var setup_local: Array = [setup_c * setup_sx, setup_s * setup_sx, -setup_s * setup_sy, setup_c * setup_sy,
			x + float(setup.get("x", 0.0)) - setup_c * setup_sx * x + setup_s * setup_sy * y,
			y + float(setup.get("y", 0.0)) - setup_s * setup_sx * x - setup_c * setup_sy * y]
		local = _fx_multiply(setup_local, local)
		var parent: String = "" if bone.get("parent", null) == null else str(bone["parent"])
		var m: Array = transforms.get(parent, [1.0, 0.0, 0.0, 1.0, 0.0, 0.0])
		if bone.get("rigidParent",false):
			var r := atan2(m[1],m[0]) if m[0]*m[0]+m[1]*m[1]>1e-14 else atan2(-m[2],m[3])
			var u := cos(r)
			var v := sin(r)
			m = [u,v,-v,u,m[4]+(m[0]-u)*x+(m[2]+v)*y,m[5]+(m[1]-v)*x+(m[3]-u)*y]
		transforms[id] = _fx_multiply(m, local)
		opacities[id] = float(opacities.get(parent, 1.0)) * pose[5]
	if _stage_transform_at.is_valid():
		var transform: Transform2D = _stage_transform_at.call(time)
		var basis: Array = [transform.x.x, transform.x.y, transform.y.x, transform.y.y, transform.origin.x, transform.origin.y]
		for id: String in transforms:
			transforms[id] = _fx_multiply(basis, transforms[id])
	var snapshot: Dictionary = {"matrices":transforms, "opacity":opacities}
	_effect_cache[time] = snapshot
	return snapshot


func _fx_color(start: String, end: String, amount: float, alpha: float) -> Array:
	var a := Color.from_string(start, Color.WHITE)
	var b := Color.from_string(end, Color.WHITE)
	return [lerpf(a.r, b.r, amount), lerpf(a.g, b.g, amount), lerpf(a.b, b.b, amount), alpha]

func _validate_effects(data: Dictionary, ids: Dictionary) -> String:
	var effects: Dictionary = {}
	for bone: Dictionary in data["bones"]:
		var kind: String = str(bone.get("kind", "bone"))
		if kind != "emitter" and kind != "trail":
			continue
		if int(data.get("version", 1)) != 2:
			return "Particle and trail nodes require a layered version 2 asset."
		if not bone.get(kind, null) is Dictionary:
			return "Effect %s needs a %s configuration." % [bone["id"], kind]
		var config_error: String = _validate_effect_config(kind, bone[kind])
		if bone[kind].get("texture", "") != "" and not data.textures.has(bone[kind].texture):
			return "Unknown effect texture."
		if not config_error.is_empty():
			return "Effect %s: %s" % [bone["id"], config_error]
		if kind == "trail" and bone[kind].get("point", "pivot") == "tip" and (not _finite_number(bone.get("tipX")) or not _finite_number(bone.get("tipY"))):
			return "A tip-following trail requires finite tip coordinates."
		effects[bone["id"]] = bone
	if effects.size() > 64:
		return "An asset supports at most 64 particle or trail nodes."
	for node: Dictionary in effects.values():
		var visited: Dictionary = {node.id:true}
		var next: String = node.get("emitter", {}).get("subEmitter", {}).get("target", "")
		while not next.is_empty():
			if not effects.has(next) or effects[next].kind != "emitter":
				return "Unknown child emitter."
			if visited.has(next) or visited.size() > 3:
				return "Child emitters contain a cycle or exceed three levels."
			visited[next] = true
			next = effects[next].emitter.get("subEmitter", {}).get("target", "")
	for animation: Dictionary in data.animations + data.get("subClips", {}).values():
		if not animation.get("effects", {}) is Dictionary:
			return "Animation effects must be an object."
		var schedule: Dictionary = animation.get("effects", {})
		for id: Variant in schedule:
			if not ids.has(id) or not effects.has(id):
				return "Effect schedule refers to an unknown particle or trail node."
			if not schedule[id] is Array or schedule[id].size() > 512:
				return "Effect schedules need an array of at most 512 windows."
			var previous: float = -1.0
			var duration: float = float(animation["duration"])
			for window: Variant in schedule[id]:
				if not window is Dictionary:
					return "Effect window must be an object."
				for key: Variant in window:
					if not key in ["start", "end", "cutoff"]:
						return "Unknown effect window field: %s" % str(key)
				if not _finite_number(window.get("start")) or not _finite_number(window.get("end")) or not _finite_number(window.get("cutoff", duration)):
					return "Effect window times must be finite numbers."
				var start: float = float(window["start"])
				var end: float = float(window["end"])
				var cutoff: float = float(window.get("cutoff", duration))
				if start < previous or start < 0.0 or end < start or cutoff < end or cutoff > duration + 0.000000001:
					return "Effect windows must be ordered and fit inside their animation."
				previous = start
	return ""


func _validate_effect_config(kind: String, values: Dictionary) -> String:
	var defaults: Dictionary = EMITTER_DEFAULTS if kind == "emitter" else TRAIL_DEFAULTS
	var ranges: Dictionary = {
		"columns":[1,64], "rows":[1,64], "fps":[0,240], "spin":[-3600,3600], "scroll":[-100,100], "tileLength":[0,8192],
		"opacity":[0.0,1.0], "z":[-100000.0,100000.0],
		"life":[0.01,10.0 if kind == "emitter" else 5.0],
		"seed":[0.0,2147483647.0], "rate":[0.0,240.0], "burst":[0.0,512.0],
		"speed":[0.0,5000.0], "speedRandom":[0.0,1.0], "direction":[-360.0,360.0],
		"spread":[0.0,360.0], "gravityX":[-10000.0,10000.0], "gravityY":[-10000.0,10000.0],
		"radius":[0.0,2000.0], "size":[0.0,2000.0], "endSize":[0.0,2000.0],
		"width":[0.0,2000.0], "endWidth":[0.0,2000.0], "samples":[2.0,64.0],
		"offsetX":[-100000.0,100000.0], "offsetY":[-100000.0,100000.0]
	}
	var choices: Dictionary = {"blend":["normal","add"], "shape":["circle","glow","spark"], "space":["asset","local","world"], "point":["pivot","tip"]}
	var hex := RegEx.new()
	hex.compile("^#[0-9a-fA-F]{6}$")
	for key: Variant in values:
		if kind == "emitter" and key == "particleTrail":
			var trail: Variant = values[key]
			if not trail is Dictionary or trail.size() != 3:
				return "Invalid particle trail."
			var life: Variant = trail.get("life")
			var width: Variant = trail.get("width")
			var samples: Variant = trail.get("samples")
			if not _finite_number(life) or life < 0.01 or life > 2.0 or not _finite_number(width) or width <= 0.0 or width > 2000.0:
				return "Invalid particle trail duration or width."
			if not _finite_number(samples) or floorf(samples) != samples or samples < 2 or samples > 16:
				return "Invalid particle trail samples."
			continue
		if kind == "emitter" and key == "subEmitter":
			var binding: Variant = values[key]
			if not binding is Dictionary or not binding.get("target") is String:
				return "Invalid child emitter target."
			var count: Variant = binding.get("count")
			if binding.size() != 2 or not _finite_number(count) or count < 1 or count > 16 or floorf(count) != count or binding.target.is_empty():
				return "Invalid child emitter count."
			continue
		if kind == "emitter" and key == "mesh":
			if not _valid_particle_mesh(values[key]):
				return "Invalid particle mesh."
			continue
		if kind == "emitter" and key == "particleLife":
			if not values[key] is Dictionary:
				return "Invalid particle life controls."
			for channel: Variant in values[key]:
				var binding: Variant = values[key][channel]
				if not PARTICLE_LIFE.has(channel) or not binding is Dictionary:
					return "Invalid particle life channel."
				for field: Variant in binding:
					if field not in ["random", "curve"]:
						return "Unknown particle life field."
				var random: Variant = binding.get("random", [1.0, 1.0])
				var curve: Variant = binding.get("curve")
				if not random is Array or random.size() != 2 or not random.all(func(v: Variant) -> bool: return _finite_number(v) and v >= 0.0 and v <= 1.0) or random[0] > random[1]:
					return "Invalid particle random multiplier."
				var limits: Array = PARTICLE_LIFE[channel]
				if not curve is Array or curve.size() < 2 or curve.size() > 32 or not curve.all(func(v: Variant) -> bool: return _finite_number(v) and v >= limits[0] and v <= limits[1]):
					return "Invalid particle life curve."
			continue
		if kind == "emitter" and key in ["alphaCurve","sizeCurve"]:
			if not values[key] is Array or values[key].size() < 2 or values[key].size() > 32:
				return "Invalid lifetime curve."
			for value in values[key]:
				if not _finite_number(value) or value < 0 or value > 1:
					return "Invalid lifetime curve point."
			continue
		if not defaults.has(key):
			return "Unknown configuration field: %s" % str(key)
		var value: Variant = values[key]
		if ranges.has(key):
			var limits: Array = ranges[key]
			if not _finite_number(value) or value < limits[0] or value > limits[1]:
				return "Out-of-range effect value: %s" % str(key)
			if key in ["seed", "burst", "samples", "columns", "rows"] and floorf(float(value)) != float(value):
				return "Effect %s must be an integer." % str(key)
		elif choices.has(key):
			if not value is String or not value in choices[key]:
				return "Invalid effect option: %s" % str(key)
		elif key in ["color", "endColor"]:
			if not value is String or hex.search(value) == null:
				return "Effect colors must use six-digit hex values."
	return ""

func _valid_particle_mesh(mesh: Variant) -> bool:
	if not mesh is Dictionary or not mesh.get("vertices") is Array or not mesh.get("triangles") is Array:
		return false
	var vertices: Array = mesh.vertices
	var triangles: Array = mesh.triangles
	if vertices.size() < 3 or vertices.size() > 128 or triangles.is_empty() or triangles.size() > 384 or triangles.size() % 3 != 0:
		return false
	for vertex: Variant in vertices:
		if not vertex is Dictionary:
			return false
		for field: String in ["x", "y", "u", "v", "u2", "v2"]:
			var value: Variant = vertex.get(field)
			if not _finite_number(value):
				return false
			if field in ["x", "y"]:
				if absf(value) > 100000.0:
					return false
			elif value < 0.0 or value > 1.0:
				return false
	if mesh.has("rect"):
		if not mesh.rect is Dictionary:
			return false
		for field: String in ["x", "y", "width", "height"]:
			var value: Variant = mesh.rect.get(field)
			if not _finite_number(value) or value < 0.0 or field in ["width", "height"] and value == 0:
				return false
	for index: Variant in triangles:
		if not _finite_number(index) or floorf(index) != index or index < 0 or index >= vertices.size():
			return false
	for i: int in range(0, triangles.size(), 3):
		var a: Dictionary = vertices[int(triangles[i])]
		var b: Dictionary = vertices[int(triangles[i + 1])]
		var c: Dictionary = vertices[int(triangles[i + 2])]
		if absf((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) < EPS:
			return false
	return true


func _prepare_particle_mesh(mesh: Dictionary) -> Dictionary:
	var vertices: Array = mesh.vertices.duplicate(true)
	var minimum: Array = [INF, INF]
	var maximum: Array = [-INF, -INF]
	for vertex: Dictionary in vertices:
		minimum = [minf(minimum[0], vertex.x), minf(minimum[1], vertex.y)]
		maximum = [maxf(maximum[0], vertex.x), maxf(maximum[1], vertex.y)]
	var center: Array = [(minimum[0] + maximum[0]) * 0.5, (minimum[1] + maximum[1]) * 0.5]
	var span := maxf(maximum[0] - minimum[0], maximum[1] - minimum[1])
	for vertex: Dictionary in vertices:
		vertex.x = (vertex.x - center[0]) / span
		vertex.y = (vertex.y - center[1]) / span
	var triangles: Array = []
	for i: int in range(0, mesh.triangles.size(), 3):
		triangles.append([int(mesh.triangles[i]), int(mesh.triangles[i + 1]), int(mesh.triangles[i + 2])])
	var result := {"vertices":vertices, "triangles":triangles}
	if mesh.has("rect"):
		result.rect = mesh.rect
	return result


func _fx_bound(box: Array, x: float, y: float) -> void:
	box[0] = minf(box[0], x)
	box[1] = minf(box[1], y)
	box[2] = maxf(box[2], x)
	box[3] = maxf(box[3], y)


func _fx_capacity(_frame: Dictionary, node_particles: int, triangles: int) -> int:
	var capacity := mini(512 - node_particles, 4096 - _effect_particle_work)
	if triangles > 0:
		capacity = mini(capacity, floori(float(16384 - _effect_mesh_work) / triangles))
	return maxi(0, capacity)


func _age_tails(wall: float) -> void:
	for birth: Dictionary in _tails:
		birth.age += wall * birth.rate
		if birth.has("fx") or not birth.sub.is_empty():
			birth.fx_elapsed = birth.get("fx_elapsed", 0.0) + wall * birth.rate
	_tails = _tails.filter(func(birth: Dictionary) -> bool: return birth.age < birth.limit - EPS)


func _life_value(values: Array, u: float, fallback: float) -> float:
	if values.is_empty():
		return fallback
	var t := u * (values.size()-1)
	var i := floori(t)
	return lerpf(values[i], values[mini(i+1,values.size()-1)], t-i)


func _record_effect_host(time: float) -> void:
	_effect_host_transform = global_transform
	if not _has_world_particles or _stage_transform_at.is_valid():
		return
	if not _effect_host_history.is_empty():
		var previous: Array = _effect_host_history.back()
		if time < float(previous[0]) - EPS:
			_effect_host_history.clear()
		elif time <= float(previous[0]) + EPS:
			return
	_effect_host_history.append([time, _effect_host_transform])
	# Bound history even when a child plays much slower than the host.
	if _effect_host_history.size() > 4096:
		_effect_host_history.pop_front()


func _effect_host_at(time: float) -> Transform2D:
	if _effect_host_history.is_empty():
		return _effect_host_transform
	var lo := 0
	var hi := _effect_host_history.size() - 1
	while lo < hi:
		var middle := (lo + hi) >> 1
		if float(_effect_host_history[middle][0]) < time:
			lo = middle + 1
		else:
			hi = middle
	var right: Array = _effect_host_history[lo]
	var left: Array = _effect_host_history[maxi(0, lo - 1)]
	if right[0] == left[0]:
		return right[1]
	var before: Transform2D = left[1]
	return before.interpolate_with(right[1], clampf((time - left[0]) / (right[0] - left[0]), 0.0, 1.0))


func _effect_transform_array(m: Transform2D) -> Array:
	return [m.x.x, m.x.y, m.y.x, m.y.y, m.origin.x, m.origin.y]


func _particle_horizon(config: Dictionary, sub: Dictionary) -> float:
	return float(config.life) + maxf(float(config.get("particleTrail", {}).get("life", 0.0)), float(sub.get("horizon", 0.0)))


func _particle_path(frame: Dictionary, box: Array, node: Dictionary, id: String, config: Dictionary, age: float,
		birth: float, motion: Dictionary, inherited: float, follows_node: bool, frozen: Array) -> Array:
	var trail: Dictionary = config.get("particleTrail", {})
	if trail.is_empty():
		return []
	var start := maxf(0.0, age - trail.life)
	var end := minf(age, config.life)
	if end - start <= EPS:
		return []
	var samples: int = int(trail.samples)
	var used: int = _particle_trail_points.get(node.id, 0)
	if used + samples > 256 or _effect_point_work + samples > 4096:
		frame.truncated = true
		return []
	_particle_trail_points[node.id] = used + samples
	_effect_point_work += samples
	var points: Array = []
	var history: Array = []
	for i: int in range(samples):
		var at := lerpf(start, end, float(i) / float(samples - 1))
		var matrix: Array = motion.matrix
		if follows_node:
			matrix = _fx_snapshot(_fx_parent_time(birth + at)).matrices.get(node.id, matrix)
		var x0: float = motion.x + motion.vx * at + 0.5 * motion.gx * at * at
		var y0: float = motion.y + motion.vy * at + 0.5 * motion.gy * at * at
		var x: float = matrix[0] * x0 + matrix[2] * y0 + matrix[4]
		var y: float = matrix[1] * x0 + matrix[3] * y0 + matrix[5]
		var scale := sqrt(absf(matrix[0] * matrix[3] - matrix[1] * matrix[2]))
		if not frozen.is_empty() and at <= frozen.back().age:
			var upper := 0
			while frozen[upper].age < at:
				upper += 1
			var left: Dictionary = frozen[maxi(0, upper - 1)]
			var right: Dictionary = frozen[upper]
			var u: float = 0.0 if right.age == left.age else (at - left.age) / (right.age - left.age)
			x = lerpf(left.x, right.x, u)
			y = lerpf(left.y, right.y, u)
			scale = lerpf(left.scale, right.scale, u)
		if follows_node:
			history.append({"x":x, "y":y, "age":at, "scale":scale})
		var fade := clampf(1.0 - (age - at) / trail.life, 0.0, 1.0)
		var color := _fx_color(config.color, config.endColor, at / config.life, config.opacity * inherited * fade * fade)
		if not points.is_empty() and Vector2(x - points.back().x, y - points.back().y).length() < 0.000001:
			points.pop_back()
		points.append({"x":x, "y":y, "width":trail.width * scale * fade, "color":color})
	var geometry := _fx_ribbon_geometry(node.id, id + "/trail", config.blend, config.z - 0.01, points, box)
	if not geometry.is_empty():
		frame.ribbons.append(geometry)
	return history


func _fx_child_config(config: Dictionary, depth: int = 0) -> Dictionary:
	if depth >= 3 or not config.has("subEmitter"):
		return {}
	var node: Dictionary = _bones.get(config.subEmitter.target, {})
	if node.is_empty() or node.get("hidden", false):
		return {}
	var child := _fx_config(node, "emitter")
	var sub := _fx_child_config(child, depth + 1)
	return {"node":node, "config":child, "count":int(config.subEmitter.count),
		"sub":sub, "horizon":_particle_horizon(child, sub)}


func _fx_emit_children(frame: Dictionary, box: Array, sub: Dictionary, age: float, matrix: Array,
		world_matrix: Array, seed: int, index: int, id: String, inherited: float, time: float, current: Dictionary) -> void:
	if sub.is_empty() or age >= sub.horizon - EPS:
		return
	var node: Dictionary = sub.node
	var config: Dictionary = sub.config
	var clip: Dictionary = _fx_scope.get("sub_clip", _fx_scope.get("clip", _active_animation))
	var style: Dictionary = _fx_scope.get("material_style", {})
	var target: String = "node:" + node.id
	_fx_scope.material_style = {"params":_fx_parameters(node.get("fxMaterial", {}), target, clip, time, "#ffffff", node.get("fxInstance", {})), "time":time} if _has_fx_material(node, clip, target) else {}
	var derived_seed := floori(_fx_random(seed ^ int(config.seed), index, 9) * 2147483648.0)
	var snapshot: Dictionary = {"matrices":{node.id:matrix}, "opacity":current.get("opacity", {})}
	for n: int in range(sub.count):
		if _effect_child_work >= 512 or _effect_particle_work >= 4096:
			frame.truncated = true
			break
		_effect_child_work += 1
		_effect_particle_work += 1
		_fx_emit(frame, box, node, config, "death", n, time - age, time, 0, snapshot, inherited, true, derived_seed,
			world_matrix, sub.sub, "%s/death:%d" % [id, n])
	_fx_scope.material_style = style


func _fx_emit(frame: Dictionary, box: Array, node: Dictionary, config: Dictionary, kind: String, n: int,
		birth: float, time: float, window_index: int, current: Dictionary, inherited: float, tail: bool = false, saved_seed: int = -1, world_matrix: Array = [], sub: Dictionary = {}, id_override: String = "", trail_history: Array = []) -> bool:
	var mesh: Dictionary = _particle_meshes.get(node.id, {})
	if not mesh.is_empty():
		var triangles: int = mesh.triangles.size()
		if _effect_mesh_work + triangles > 16384:
			frame.truncated = true
			return false
		_effect_mesh_work += triangles
	var age: float = time - birth
	var life: float = float(config["life"])
	var horizon: float = _particle_horizon(config, sub)
	if age < -EPS or age >= horizon - EPS:
		return false
	age = maxf(0.0, age)
	var id := id_override if not id_override.is_empty() else "%s:%d:%s:%d" % [node.id, window_index, kind, n]
	if not tail:
		config = _sample_properties(config, node.id, birth, false)
	var index: int = n + 1048576 if kind == "burst" else n
	var seed: int = saved_seed if saved_seed >= 0 else (_stage_seed if _stage_seed >= 0 else int(config["seed"]))
	var disk: float = _fx_random(seed, index, 0) * TAU
	var radius: float = float(config["radius"]) * sqrt(_fx_random(seed, index, 1))
	var angle: float = deg_to_rad(float(config["direction"]) + (_fx_random(seed, index, 2) - 0.5) * float(config["spread"]))
	var speed: float = float(config["speed"]) * (1.0 - float(config["speedRandom"]) + 2.0 * float(config["speedRandom"]) * _fx_random(seed, index, 3))
	var vx: float = cos(angle) * speed
	var vy: float = sin(angle) * speed
	var snapshot: Dictionary = current
	if not tail:
		if config.space != "local":
			snapshot = _fx_snapshot(_fx_parent_time(birth))
		elif age >= life - EPS:
			snapshot = _fx_snapshot(_fx_parent_time(birth + life))
	if not snapshot["matrices"].has(node["id"]):
		return false
	var matrix: Array = snapshot["matrices"][node["id"]]
	if config.space == "world" and not tail and not _stage_transform_at.is_valid():
		world_matrix = _fx_multiply(_effect_transform_array(_effect_host_at(_fx_parent_time(birth))), matrix)
	if not world_matrix.is_empty() and absf(_effect_host_transform.determinant()) > EPS:
		matrix = _fx_multiply(_effect_transform_array(_effect_host_transform.affine_inverse()), world_matrix)
	var gravity_x: float = float(config["gravityX"])
	var gravity_y: float = float(config["gravityY"])
	var motion_age := minf(age, life)
	var x0: float = (0.0 if kind == "death" else float(node.x)) + cos(disk) * radius
	var y0: float = (0.0 if kind == "death" else float(node.y)) + sin(disk) * radius
	var bind_x: float = x0 + vx * motion_age + 0.5 * gravity_x * motion_age * motion_age
	var bind_y: float = y0 + vy * motion_age + 0.5 * gravity_y * motion_age * motion_age
	var motion := {"matrix":matrix, "x":x0, "y":y0, "vx":vx, "vy":vy, "gx":gravity_x, "gy":gravity_y}
	var history := _particle_path(frame, box, node, id, config, age, birth, motion, inherited,
		not tail and config.space == "local", trail_history)
	# Keep history geometry in float64 until the final draw call.
	var x: float = matrix[0] * bind_x + matrix[2] * bind_y + matrix[4]
	var y: float = matrix[1] * bind_x + matrix[3] * bind_y + matrix[5]
	var style: Dictionary = _fx_scope.get("material_style", {})
	var u: float = motion_age / life
	var alpha: float = float(config["opacity"]) * _life_value(config.get("alphaCurve",[]),u,(1.0-u)*(1.0-u)) * inherited
	var size: float = lerpf(float(config["size"]), float(config["endSize"]), _life_value(config.get("sizeCurve",[]),u,u))
	if not tail and (not sub.is_empty() or config.has("particleTrail") or alpha > 0.0 and size > 0.0):
		var record := {"age":age,"node":node,"config":config,"kind":kind,"n":n,"wi":window_index,"matrix":matrix,
			"inherited":inherited,"rate":_fx_scope.get("rate", 1.0),"limit":minf(horizon, _fx_scope.get("cutoff", INF) - birth),
			"seed":seed,"sub":sub,"sub_clip":_fx_scope.get("clip", _active_animation),"sample_time":time,"trail_history":history}
		if _fx_scope.has("chain"):
			record.owner = _fx_scope.chain
		if not world_matrix.is_empty():
			record.world_matrix = world_matrix
		if not style.is_empty():
			record.fx = style
		_live_births.append(record)
	if age >= life - EPS:
		var death: Array = [matrix[0],matrix[1],matrix[2],matrix[3],x,y]
		var world_death: Array = [] if world_matrix.is_empty() else _fx_multiply(world_matrix, [1.0,0.0,0.0,1.0,bind_x,bind_y])
		_fx_emit_children(frame, box, sub, maxf(0.0, age - life), death, world_death, seed, index, id, inherited, time, current)
		return false
	if alpha <= 0.0 or size <= 0.0:
		return false
	var controls: Dictionary = {}
	for channel: String in config.get("particleLife", {}):
		var binding: Dictionary = config.particleLife[channel]
		var random: Array = binding.get("random", [1.0, 1.0])
		controls[channel] = _life_value(binding.curve, u, 0.0) * lerpf(random[0], random[1], _fx_random(seed, index, PARTICLE_LIFE[channel][2]))
	if (not controls.is_empty() or not mesh.is_empty()) and style.is_empty():
		var params := FX_DEFAULTS.duplicate()
		params.blend = config.blend
		style = {"params":params, "time":0.0}
	var rotation: float = atan2(vy + gravity_y * age, vx + gravity_x * age) if config["shape"] == "spark" or not mesh.is_empty() else 0.0
	rotation += deg_to_rad(config.spin * age)
	var cosine: float = cos(rotation)
	var sine: float = sin(rotation)
	var a: float = matrix[0] * cosine + matrix[2] * sine
	var b: float = matrix[1] * cosine + matrix[3] * sine
	var c: float = -matrix[0] * sine + matrix[2] * cosine
	var d: float = -matrix[1] * sine + matrix[3] * cosine
	var color := _fx_color(config["color"], config["endColor"], u, alpha)
	if controls.has("color"):
		for i: int in range(3):
			color[i] = lerpf(1.0, color[i], controls.color)
	frame["particles"].append({"node":node["id"], "id":id, "age":age,
		"x":x, "y":y, "a":a, "b":b, "c":c, "d":d, "size":size,
		"color":color, "shape":config["shape"], "blend":config["blend"], "z":config["z"]})
	if not style.is_empty():
		frame.particles.back().fx = style
	if not controls.is_empty():
		frame.particles.back().controls = controls
	if config.texture != "":
		var count := int(config.columns * config.rows)
		var cell := floori(age * config.fps + 1e-9) % count if config.fps > 0 else mini(count-1, floori(u * count))
		frame.particles.back().merge({"texture":config.texture,"frame":cell,"columns":config.columns,"rows":config.rows})
	if not mesh.is_empty():
		frame.particles.back().mesh = mesh
		for vertex: Dictionary in mesh.vertices:
			_fx_bound(box, x + size * (a * vertex.x + c * vertex.y), y + size * (b * vertex.x + d * vertex.y))
	elif config.texture != "" or not style.is_empty() and not style.params.mainTexture.is_empty():
		for sign_x in [-1,1]:
			for sign_y in [-1,1]:
				_fx_bound(box,x+(a*sign_x+c*sign_y)*size/2,y+(b*sign_x+d*sign_y)*size/2)
	elif config["shape"] == "spark":
		for point: Array in [[-size / 2.0, 0.0], [0.0, -size * 0.12], [size / 2.0, 0.0], [0.0, size * 0.12]]:
			_fx_bound(box, x + a * point[0] + c * point[1], y + b * point[0] + d * point[1])
	else:
		var rx: float = size * 0.5 * sqrt(a * a + c * c)
		var ry: float = size * 0.5 * sqrt(b * b + d * d)
		_fx_bound(box, x - rx, y - ry)
		_fx_bound(box, x + rx, y + ry)
	return true


func _fx_ribbon(node: Dictionary, config: Dictionary, start: float, end: float, time: float, inherited: float, wi: int, box: Array) -> Dictionary:
	var points: Array = []
	var samples: int = int(config["samples"])
	for i: int in range(samples):
		var at: float = lerpf(start, end, float(i) / float(samples - 1))
		var snapshot: Dictionary = _fx_snapshot(_fx_parent_time(at))
		if not snapshot["matrices"].has(node["id"]):
			continue
		var matrix: Array = snapshot["matrices"][node["id"]]
		var initial: Dictionary = _sample_properties(config, node.id, at, false)
		var base_x: float = float(node["tipX"] if config["point"] == "tip" else node["x"]) + float(initial["offsetX"])
		var base_y: float = float(node["tipY"] if config["point"] == "tip" else node["y"]) + float(initial["offsetY"])
		var x: float = matrix[0] * base_x + matrix[2] * base_y + matrix[4]
		var y: float = matrix[1] * base_x + matrix[3] * base_y + matrix[5]
		var u: float = clampf((time - at) / float(config["life"]), 0.0, 1.0)
		var alpha: float = float(config["opacity"]) * (1.0 - u) * (1.0 - u) * inherited
		var determinant: float = float(matrix[0]) * float(matrix[3]) - float(matrix[1]) * float(matrix[2])
		var width: float = lerpf(float(initial["width"]), float(initial["endWidth"]), u) * sqrt(absf(determinant))
		var next: Dictionary = {"x":x, "y":y, "width":width, "color":_fx_color(config["color"], config["endColor"], u, alpha)}
		if not points.is_empty():
			var old: Dictionary = points.back()
			var dx: float = old["x"] - x
			var dy: float = old["y"] - y
			if sqrt(dx * dx + dy * dy) < 0.000001:
				points[points.size() - 1] = next
				continue
		points.append(next)
	var result := _fx_ribbon_geometry(node.id, "%s:%d" % [node.id, wi], config.blend, config.z, points, box)
	if result.is_empty():
		return result
	var quads: Array = result.quads
	var has_material := _has_fx_material(node, _fx_scope.get("clip", _active_animation), "node:" + node.id)
	if config.texture != "" or has_material:
		var distance := 0.0
		var distances := PackedFloat64Array()
		for i in points.size():
			if i > 0:
				distance += sqrt(pow(points[i].x-points[i-1].x,2)+pow(points[i].y-points[i-1].y,2))
			distances.append(distance)
		var tile: float = config.tileLength if config.tileLength > 0 else distance
		var offset: float = fmod(time * config.scroll, 1.0)
		if config.texture != "":
			result.texture = config.texture
			for i in points.size():
				points[i].u = distances[i] / tile + offset
			for i in quads.size():
				quads[i].u0 = points[i].u
				quads[i].u1 = points[i+1].u
		if has_material:
			result.fx_length = Vector2(distance / tile, offset)
			for i in quads.size():
				quads[i].base0 = distances[i] / distance
				quads[i].base1 = distances[i+1] / distance
	return result


func _fx_ribbon_geometry(node_id: String, id: String, blend: String, z: float, points: Array, box: Array) -> Dictionary:
	var visible_points: bool = false
	for point: Dictionary in points:
		if point["width"] > 0.0 and point["color"][3] > 0.0:
			visible_points = true
			break
	if points.size() < 2 or not visible_points:
		return {}
	var sides: Array = []
	for i: int in range(points.size()):
		var point: Dictionary = points[i]
		var left: Dictionary = points[maxi(0, i - 1)]
		var right: Dictionary = points[mini(points.size() - 1, i + 1)]
		var dx: float = right["x"] - left["x"]
		var dy: float = right["y"] - left["y"]
		var length: float = sqrt(dx * dx + dy * dy)
		if length < 0.000001:
			var next: Dictionary = points[i + 1] if i + 1 < points.size() else points[i - 1]
			dx = next["x"] - point["x"]
			dy = next["y"] - point["y"]
			length = sqrt(dx * dx + dy * dy)
		var nx: float = -dy / length * point["width"] / 2.0
		var ny: float = dx / length * point["width"] / 2.0
		sides.append([{"x":point["x"] + nx, "y":point["y"] + ny}, {"x":point["x"] - nx, "y":point["y"] - ny}])
	var quads: Array = []
	for i: int in range(1, points.size()):
		var quad: Dictionary = {"points":[sides[i - 1][0], sides[i - 1][1], sides[i][1], sides[i][0]],
			"colors":[points[i - 1]["color"], points[i - 1]["color"], points[i]["color"], points[i]["color"]]}
		for point: Dictionary in quad["points"]:
			_fx_bound(box, point["x"], point["y"])
		quads.append(quad)
	return {"node":node_id, "id":id, "blend":blend, "z":z, "points":points, "quads":quads}


func _stage_fx_end(start: float, end: float) -> float:
	if _fx_scope.get("chain", []).is_empty():
		return minf(end, _stage_emission_end)
	# Resolve a root clock cutoff on a nested clip's monotonic clock.
	if _fx_parent_time(start) >= _stage_emission_end - EPS:
		return start
	if _fx_parent_time(end) < _stage_emission_end - EPS:
		return end
	var low := start
	var high := end
	for i: int in 40:
		var middle := (low + high) * 0.5
		if _fx_parent_time(middle) < _stage_emission_end - EPS:
			low = middle
		else:
			high = middle
	return high


func _sample_effects() -> Dictionary:
	_effect_cache.clear()
	_live_births = []
	_fx_scope = {}
	_effect_particle_work = 0
	_effect_mesh_work = 0
	_effect_child_work = 0
	_effect_point_work = 0
	_particle_trail_points.clear()
	var time: float = get_current_time() if not _active_animation.is_empty() else 0.0
	var frame: Dictionary = {"time":time, "particles":[], "ribbons":[], "bounds":null, "truncated":false}
	if _active_animation.is_empty() or _effect_nodes.is_empty():
		return frame
	_record_effect_host(time)
	var box: Array = [INF, INF, -INF, -INF]
	var current: Dictionary = _fx_snapshot(time)
	for node: Dictionary in _document["bones"]:
		var kind: String = str(node.get("kind", "bone"))
		if node.get("hidden", false) or (kind != "emitter" and kind != "trail"):
			continue
		_fx_scope = _linked.effects.get(node.id, {}).duplicate()
		var clip: Dictionary = _fx_scope.get("clip", _active_animation)
		time = _fx_scope.get("time", frame.time)
		var windows: Array = clip.get("effects", {}).get(node["id"], [])
		if windows.is_empty():
			continue
		var inherited: float = float(current["opacity"].get(node["id"], 1.0))
		if inherited <= 0.0:
			continue
		var config: Dictionary = _sample_properties(_fx_config(node, kind), node.id, time, true)
		if config["opacity"] <= 0.0:
			continue
		var target_id: String = "node:" + node.id
		if kind == "emitter" and _has_fx_material(node, clip, target_id):
			_fx_scope.material_style = {"params":_fx_parameters(node.get("fxMaterial", {}), target_id, clip, time, "#ffffff", node.get("fxInstance", {})), "time":time}
		var node_particles: int = 0
		var node_points: int = 0
		var triangles: int = _particle_meshes.get(node.id, {}).get("triangles", []).size()
		var sub: Dictionary = _fx_child_config(config) if kind == "emitter" else {}
		var horizon: float = _particle_horizon(config, sub)
		for wi: int in range(windows.size()):
			var window: Dictionary = windows[wi]
			var start: float = float(window["start"])
			var end: float = float(window["end"])
			var cutoff: float = float(window.get("cutoff", clip.duration))
			var stage_stopped: bool = _stage_emission_end <= float(frame.time) + EPS
			if stage_stopped:
				if _fx_parent_time(start) >= _stage_emission_end - EPS:
					continue
				end = _stage_fx_end(start, end)
			_fx_scope.cutoff = window.get("cutoff", INF)
			if time < start - 0.000000001 or time >= cutoff - 0.000000001:
				continue
			if kind == "emitter":
				if time - start < horizon - EPS:
					var count: int = mini(int(config["burst"]), _fx_capacity(frame, node_particles, triangles))
					if count < int(config["burst"]):
						frame["truncated"] = true
					for n: int in range(count):
						node_particles += 1
						_effect_particle_work += 1
						_fx_emit(frame, box, node, config, "burst", n, start, time, wi, current, inherited, false, -1, [], sub)
				if clip.get("rateSchedule", {}).has(node.id):
					var table: Dictionary = clip.rateSchedule[node.id][wi]
					var births: Array = table.times
					var first: int = births.bsearch(time - horizon + 1e-9, false)
					var stop: int = mini(births.bsearch(time + 1e-9, false), births.bsearch(end - EPS)) if stage_stopped else births.bsearch(time + 1e-9, false)
					var take := mini(stop-first,_fx_capacity(frame,node_particles,triangles))
					if take < stop-first:
						frame.truncated = true
					for n in range(stop-take,stop):
						node_particles += 1
						_effect_particle_work += 1
						_fx_emit(frame,box,node,config,"rate",n+int(table.first),births[n],time,wi,current,inherited,false,-1,[],sub)
				elif config["rate"] > 0.0 and end > start:
					var rate: float = float(config["rate"])
					var first: int = maxi(0, int(floor((time - horizon - start + EPS) * rate)) + 1)
					var last: int = mini(int(floor((time - start + 0.000000001) * rate)), int(ceil((end - start - 0.000000001) * rate)) - 1)
					var count: int = maxi(0, last - first + 1)
					var take: int = mini(count, _fx_capacity(frame, node_particles, triangles))
					if take < count:
						frame["truncated"] = true
					for n: int in range(last - take + 1, last + 1):
						node_particles += 1
						_effect_particle_work += 1
						_fx_emit(frame, box, node, config, "rate", n, start + float(n) / rate, time, wi, current, inherited, false, -1, [], sub)
			else:
				var begin: float = maxf(start, time - float(config["life"]))
				var finish: float = minf(end, time)
				if finish - begin <= 0.000000001:
					continue
				var available: int = mini(256 - node_points, 4096 - _effect_point_work)
				if available < int(config["samples"]):
					frame["truncated"] = true
					continue
				node_points += int(config["samples"])
				_effect_point_work += int(config["samples"])
				var ribbon: Dictionary = _fx_ribbon(node, config, begin, finish, time, inherited, wi, box)
				if ribbon.is_empty():
					continue
				frame["ribbons"].append(ribbon)
	_fx_scope = {}
	for birth: Dictionary in _tails:
		if _effect_particle_work >= 4096:
			frame.truncated = true
			break
		_effect_particle_work += 1
		var snapshot := {"matrices":{birth.node.id:birth.matrix}}
		_fx_scope.material_style = {"params":birth.fx.params, "time":birth.fx.time + birth.get("fx_elapsed", 0.0)} if birth.has("fx") else {}
		_fx_scope.sub_clip = birth.sub_clip
		var time_now: float = birth.sample_time + birth.get("fx_elapsed", 0.0)
		_fx_emit(frame, box, birth.node, birth.config, birth.kind, birth.n, time_now - birth.age, time_now, birth.wi,
			snapshot, birth.inherited, true, birth.seed, birth.get("world_matrix", []), birth.sub, "", birth.trail_history)
	_fx_scope = {}
	if box[0] != INF:
		frame["bounds"] = {"x":box[0], "y":box[1], "width":box[2] - box[0], "height":box[3] - box[1], "minX":box[0], "minY":box[1], "maxX":box[2], "maxY":box[3]}
	return frame


func _make_effect_glow() -> Texture2D:
	# Cache one white radial gradient and color it per particle. The browser uses
	# the same stops; filtering differs slightly across Canvas and native GPUs.
	var image := Image.create(128, 128, false, Image.FORMAT_RGBA8)
	for y: int in range(128):
		for x: int in range(128):
			var dx: float = (float(x) + 0.5 - 64.0) / 64.0
			var dy: float = (float(y) + 0.5 - 64.0) / 64.0
			var radius: float = sqrt(dx * dx + dy * dy)
			var alpha: float = 0.0
			if radius < 0.2:
				alpha = lerpf(1.0, 0.82, radius / 0.2)
			elif radius < 0.55:
				alpha = lerpf(0.82, 0.26, (radius - 0.2) / 0.35)
			elif radius < 1.0:
				alpha = lerpf(0.26, 0.0, (radius - 0.55) / 0.45)
			image.set_pixel(x, y, Color(1.0, 1.0, 1.0, alpha))
	return ImageTexture.create_from_image(image)

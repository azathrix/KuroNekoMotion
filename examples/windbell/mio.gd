extends "motion_player.gd"
## One player, no stage, keys or camera. The optional overlay uses the very
## same evaluated transforms and grid vertices as the rendered character.

signal cue(marker: String, world_position: Vector2)

@onready var overlay: Node2D = $Bones
var show_bones := false
var show_mesh := false
var loaded := false


func _ready() -> void:
	var folder: String = get_script().resource_path.get_base_dir()
	if load_asset(folder.path_join("mio.motion.json")) != OK:
		return
	overlay.draw.connect(_draw_rig)
	animation_event.connect(_cue)
	loaded = play_animation("idle") == OK


func _cue(marker: String, _animation: String, _time: float) -> void:
	var socket := "root"
	match marker:
		"summon": socket = "palm_r"
		"release", "crest": socket = "palm_l"
		"step": socket = "sole_r"
		"lift", "land": socket = "sole_l"
	cue.emit(marker, to_global(get_anchor(socket)))


func set_overlay(bones: bool, mesh: bool) -> void:
	show_bones = bones
	show_mesh = mesh
	overlay.queue_redraw()


func _apply_pose() -> void:
	super._apply_pose()
	if show_bones or show_mesh:
		overlay.queue_redraw()


func _draw_rig() -> void:
	if show_mesh:
		for layer: Dictionary in _layers:
			if not layer.has("skin"):
				continue
			var points: PackedVector2Array = _layer_vertices[layer.id]
			var edges := PackedVector2Array()
			var cols := int(layer.skin.cols)
			var rows := int(layer.skin.rows)
			for y in range(rows + 1):
				for x in range(cols + 1):
					var i := y * (cols + 1) + x
					if x < cols:
						edges.append(points[i])
						edges.append(points[i + 1])
					if y < rows:
						edges.append(points[i])
						edges.append(points[i + cols + 1])
						if x < cols:
							edges.append(points[i])
							edges.append(points[i + cols + 2])
			overlay.draw_multiline(edges, Color(0.42, 1.0, 0.96, 0.52), 1.05, true)
	if not show_bones:
		return
	for id: String in _bone_order:
		var b: Dictionary = _bones[id]
		if b.kind != "bone":
			continue
		var a := get_anchor(id)
		var tip: Vector2 = _world_transforms[id] * Vector2(b.tipX, b.tipY)
		var side := a.direction_to(tip).orthogonal() * clampf(a.distance_to(tip) * 0.075, 2.5, 7.0)
		var center := a.lerp(tip, 0.24)
		var color := Color("ffbb66")
		if id.begins_with("silk") or id.begins_with("hair") or id.begins_with("train") or id.begins_with("hem") or id.begins_with("sleeve"):
			color = Color("62f9eb")
		var shape := PackedVector2Array([a, center + side, tip, center - side])
		overlay.draw_colored_polygon(shape, Color(color, 0.88))
		shape.append(a)
		overlay.draw_polyline(shape, Color("122035"), 1.65, true)
		overlay.draw_circle(a, 5.5, Color("17233b"), true, -1, true)
		overlay.draw_circle(a, 3.7, color, true, -1, true)
	for id in ["palm_l", "palm_r", "sole_l", "sole_r"]:
		var anchor := get_anchor(id)
		overlay.draw_circle(anchor, 9, Color.WHITE, false, 2, true)
		overlay.draw_circle(anchor, 4, Color("44ffff"))

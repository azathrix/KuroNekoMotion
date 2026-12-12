extends Node2D
## Playback-only viewer for any exported visual asset.

const MotionPlayer = preload("res://motion_player.gd")

@onready var player: MotionPlayer = $Character
@onready var status: Label = $UI/Panel/Column/Status
@onready var animation_picker: OptionButton = $UI/Panel/Column/Controls/Animation
@onready var appearance_picker: OptionButton = $UI/Panel/Column/Controls/Appearance
@onready var file_dialog: FileDialog = $FileDialog


func _ready() -> void:
	$UI/Panel/Column/Controls/Open.pressed.connect(func() -> void: file_dialog.popup_centered_ratio(0.75))
	$UI/Panel/Column/Controls/Play.pressed.connect(player.play)
	$UI/Panel/Column/Controls/Pause.pressed.connect(player.pause)
	animation_picker.item_selected.connect(_select_animation)
	appearance_picker.item_selected.connect(_select_appearance)
	file_dialog.file_selected.connect(_load_file)
	player.runtime_error.connect(func(message: String) -> void: status.text = message)
	player.animation_event.connect(_on_animation_event)
	get_viewport().size_changed.connect(_fit_character)
	for argument: String in OS.get_cmdline_user_args():
		if argument.begins_with("--asset="):
			_load_file(argument.split("=", true, 1)[1])
			return
	for path: String in ["res://asset.motion.json"]:
		if FileAccess.file_exists(path):
			_load_file(path)
			return


func _load_file(path: String) -> void:
	if player.load_asset(path) != OK:
		return
	animation_picker.clear()
	for animation_name: String in player.get_animation_names():
		animation_picker.add_item(animation_name)
	appearance_picker.clear()
	var names: PackedStringArray = player.list_appearances()
	if not names.has("normal"):
		names.insert(0, "normal")
	for appearance_name: String in names:
		appearance_picker.add_item(appearance_name)
	appearance_picker.select(names.find(player.get_current_appearance()))
	appearance_picker.disabled = names.size() <= 1
	_fit_character()
	status.text = "%s  ·  %s" % [player.get_preset_type().capitalize(), path.get_file()]
	if animation_picker.item_count > 0:
		_select_animation(0)


func _select_animation(index: int) -> void:
	if index >= 0 and index < animation_picker.item_count:
		player.play_animation(animation_picker.get_item_text(index))


func _select_appearance(index: int) -> void:
	if index < 0 or index >= appearance_picker.item_count:
		return
	if player.set_appearance(appearance_picker.get_item_text(index)) != OK:
		for previous: int in range(appearance_picker.item_count):
			if appearance_picker.get_item_text(previous) == player.get_current_appearance():
				appearance_picker.select(previous)
				break


func _fit_character() -> void:
	var viewport_size: Vector2 = get_viewport_rect().size
	var canvas: Vector2 = player.get_canvas_size()
	var available := Vector2(maxf(viewport_size.x - 96.0, 1.0), maxf(viewport_size.y - 190.0, 1.0))
	var fit: float = minf(available.x / canvas.x, available.y / canvas.y)
	player.scale = Vector2.ONE * fit
	player.position = Vector2((viewport_size.x - canvas.x * fit) * 0.5, 150.0)


func _on_animation_event(event_name: String, animation_name: String, time_seconds: float) -> void:
	status.text = "%s · %s @ %.2fs" % [animation_name, event_name, time_seconds]

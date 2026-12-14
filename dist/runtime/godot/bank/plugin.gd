@tool
extends EditorPlugin

const Bank = preload("bank_player.gd")
var inspector: BankInspector
var exporter: BankExporter


class Preview extends VBoxContainer:
	var actor: Bank
	var history: EditorUndoRedoManager
	var scenes := OptionButton.new()
	var actions := OptionButton.new()
	var looks := OptionButton.new()
	var clock := HSlider.new()
	var status := Label.new()
	var toggle := Button.new()
	var pin := Button.new()
	var stamp := ""

	func _init(target: Bank, undo: EditorUndoRedoManager) -> void:
		actor = target
		history = undo
		name = "KuroBankPreview"
		for field: OptionButton in [scenes,actions,looks]:
			field.fit_to_longest_item = false
			field.clip_text = true
			add_child(field)
		scenes.tooltip_text = "场景 · 保存到节点。空值跟随 Bank 默认入口"
		actions.tooltip_text = "预览动作 · 拖动时间不会派发事件"
		looks.tooltip_text = "临时外观 · 仅用于预览"
		clock.step = 0.001
		add_child(clock)
		var row := HBoxContainer.new()
		add_child(row)
		var reload := Button.new()
		reload.text = "重载"
		pin.text = "设为默认"
		for button: Button in [toggle,pin,reload]:
			button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			row.add_child(button)
		status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		add_child(status)
		reload.pressed.connect(func(): actor.reload_bank(); refresh())
		toggle.pressed.connect(func():
			if actor.is_playing(): actor.pause()
			else: actor.play())
		pin.pressed.connect(func():
			history.create_action("设置默认动作",UndoRedo.MERGE_DISABLE,actor)
			history.add_do_property(actor,"autoplay_animation",actor.current_action())
			history.add_undo_property(actor,"autoplay_animation",actor.autoplay_animation)
			history.commit_action())
		scenes.item_selected.connect(func(i: int):
			history.create_action("选择 Bank 场景",UndoRedo.MERGE_DISABLE,actor)
			history.add_do_method(actor,"select_asset",scenes.get_item_metadata(i))
			history.add_undo_method(actor,"select_asset",actor.asset_id)
			history.commit_action()
			refresh())
		actions.item_selected.connect(func(i: int): actor.preview_action(actions.get_item_metadata(i)); refresh())
		looks.item_selected.connect(func(i: int): actor.set_appearance(looks.get_item_metadata(i)))
		clock.value_changed.connect(func(t: float): actor.pause(); actor.seek_time(t))
		refresh()

	func option(field: OptionButton, title: String, id: String, chosen: String) -> void:
		field.add_item(title)
		field.set_item_metadata(field.item_count-1,id)
		field.set_item_tooltip(field.item_count-1,title+"  "+id)
		if id==chosen:
			field.select(field.item_count-1)

	func refresh() -> void:
		var assets := actor.list_assets()
		var clips := actor.list_actions()
		scenes.clear()
		actions.clear()
		looks.clear()
		option(scenes,"跟随默认场景","",actor.asset_id)
		for id: String in assets:
			option(scenes,assets[id].get("path",assets[id].name),id,actor.asset_id)
		for id: String in clips:
			option(actions,clips[id].name,id,actor.current_action())
		for id: String in actor.list_appearances():
			option(looks,"外观 · "+id,id,actor.get_current_appearance())
		looks.visible = looks.item_count > 1
		clock.max_value = clips.get(actor.current_action(),{}).get("duration",1.0)
		clock.editable = not clips.is_empty()
		toggle.disabled = clips.is_empty()
		stamp = actor.bank_revision + "|" + actor.asset_id + "|" + actor.current_action()

	func _process(_delta: float) -> void:
		if not is_instance_valid(actor):
			return
		if stamp != actor.bank_revision + "|" + actor.asset_id + "|" + actor.current_action():
			refresh()
		clock.set_value_no_signal(actor.get_current_time())
		toggle.text = "暂停" if actor.is_playing() else "播放"
		pin.disabled = actor.current_action().is_empty() or actor.current_action() == actor.autoplay_animation
		var info := actor.bank_status()
		var state: String = "重载失败" if info.rejected else "已回退" if info.fallback else "未载入" if info.revision.is_empty() else info.revision.left(8)
		status.text = "%.3f / %.3f s · %s" % [clock.value,clock.max_value,state]
		status.tooltip_text = actor.bank_path + "\n" + actor.current_asset + "\n" + actor.bank_revision


class BankInspector extends EditorInspectorPlugin:
	var history: EditorUndoRedoManager

	func _can_handle(object: Object) -> bool:
		return object is Bank

	func _parse_begin(object: Object) -> void:
		add_custom_control(Preview.new(object,history))

	func _parse_property(_object: Object, _type: Variant.Type, key: String, _hint: PropertyHint, _hint_text: String, _usage: int, _wide: bool) -> bool:
		return key == "preset_path"


class BankExporter extends EditorExportPlugin:
	const FOLDER := "res://motion_bank/"
	var included := {}

	func _get_name() -> String:
		return "KuroMotionBank"

	func report_error(message: String) -> void:
		get_export_platform().add_message(EditorExportPlatform.EXPORT_MESSAGE_ERROR,"Bank",message)

	func include_object(hash_id: Variant, depth: int) -> void:
		if not hash_id is String or hash_id.length()!=64 or not hash_id.is_valid_hex_number(false):
			report_error("Invalid Bank object ID")
			return
		if included.has(hash_id) and included[hash_id] >= depth:
			return
		var path: String = FOLDER+"objects/"+hash_id+".kmo"
		if not FileAccess.file_exists(path) or FileAccess.get_sha256(path) != hash_id:
			report_error("Missing or invalid Bank object: "+path)
			return
		var data := FileAccess.get_file_as_bytes(path)
		if not included.has(hash_id):
			add_file(path,data,false)
		included[hash_id] = depth
		if depth == 0:
			return
		var manifest: Variant = JSON.parse_string(data.get_string_from_utf8())
		if not manifest is Dictionary or manifest.get("format") != "kuro-motion-bank" or manifest.get("version") != depth:
			report_error("Invalid manifest: "+path)
			return
		if depth == 2:
			for scene: Dictionary in manifest.scenes:
				include_object(scene.revision,1)
		else:
			include_object(manifest.layout,0)
			for item: Dictionary in manifest.textures + manifest.animations + manifest.subClips:
				include_object(item.hash,0)

	func _export_begin(_features: PackedStringArray, _debug: bool, _path: String, _flags: int) -> void:
		included.clear()
		if not FileAccess.file_exists(FOLDER+"bank.json"):
			return
		for entry: String in ["bank.json","previous.json"]:
			if not FileAccess.file_exists(FOLDER+entry):
				continue
			var data := FileAccess.get_file_as_bytes(FOLDER+entry)
			var pointer: Variant = JSON.parse_string(data.get_string_from_utf8())
			if not pointer is Dictionary or pointer.get("format") != "kuro-motion-bank" or (pointer.get("version") != 1 and pointer.get("version") != 2):
				report_error("Invalid Bank pointer: "+entry)
				continue
			add_file(FOLDER+entry,data,false)
			include_object(pointer.get("revision"),int(pointer.version))


func _enter_tree() -> void:
	add_custom_type("KuroBankPlayer", "Node2D", Bank, EditorInterface.get_base_control().get_theme_icon("AnimationPlayer", "EditorIcons"))
	inspector = BankInspector.new()
	inspector.history = get_undo_redo()
	add_inspector_plugin(inspector)
	exporter = BankExporter.new()
	add_export_plugin(exporter)


func _exit_tree() -> void:
	remove_export_plugin(exporter)
	remove_inspector_plugin(inspector)
	remove_custom_type("KuroBankPlayer")

@tool
extends "../motion_player.gd"
## Bank v1 and v2. Read a shared catalogue and load only the selected scene.

signal bank_loaded(revision: String, fallback: bool)
signal bank_rejected(message: String)

@export_file("*.json") var bank_path := "res://motion_bank/bank.json"
@export var asset_id := ""
@export var hot_reload := true
@export_range(0.2, 10.0, 0.1) var refresh_seconds := 0.5
var bank_revision := ""
var current_asset := ""
var scene_revision := ""
var _catalogue := {}
var using_fallback := false
var _observed := ""
var _elapsed := 0.0
var _bank_problem := ""
var _retry := 0.0


func _ready() -> void:
	if not bank_path.is_empty():
		reload_bank()


func _process(delta: float) -> void:
	if hot_reload and not bank_path.is_empty():
		_elapsed += delta
		_retry -= delta
		if _elapsed >= refresh_seconds:
			_elapsed = 0.0
			var marker: String = _marker()
			if marker != _observed or ((using_fallback or not _bank_problem.is_empty()) and _retry <= 0):
				reload_bank()
	super._process(delta)


func _marker() -> String:
	return bank_path + "|" + asset_id + "|" + (FileAccess.get_sha256(bank_path) if FileAccess.file_exists(bank_path) else "missing")


func list_assets() -> Dictionary:
	return _catalogue.duplicate(true)


func select_asset(id: String) -> Error:
	var previous := asset_id
	asset_id = id
	var result := reload_bank()
	if result != OK:
		asset_id = previous
		_observed = _marker()
		_bank_problem = ""
	return result


func _dictionary(text: String) -> Dictionary:
	var parser := JSON.new()
	if parser.parse(text) != OK or not parser.data is Dictionary:
		return {}
	return parser.data


func _object(hash_id: Variant) -> String:
	if not hash_id is String or hash_id.length() != 64 or not hash_id.is_valid_hex_number(false):
		return ""
	var file := FileAccess.open(bank_path.get_base_dir().path_join("objects/" + hash_id + ".kmo"), FileAccess.READ)
	if file == null:
		return ""
	var bytes := file.get_buffer(file.get_length())
	var digest := HashingContext.new()
	digest.start(HashingContext.HASH_SHA256)
	digest.update(bytes)
	if digest.finish().hex_encode() != hash_id:
		return ""
	return bytes.get_string_from_utf8()


func _read_version(path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		return {}
	var pointer := _dictionary(FileAccess.get_file_as_string(path))
	if pointer.get("format") != "kuro-motion-bank" or (pointer.get("version") != 1 and pointer.get("version") != 2) or not pointer.get("asset") is String or pointer.asset.is_empty():
		return {}
	var manifest := _dictionary(_object(pointer.get("revision")))
	if manifest.get("format") != pointer.format or manifest.get("version") != pointer.version or manifest.get("asset") != pointer.asset:
		return {}
	var catalogue := {}
	var selected: String = pointer.asset
	var source: String = pointer.asset
	var revision: String = pointer.revision
	if pointer.version == 2:
		if not manifest.get("scenes") is Array or not manifest.get("entry") is String:
			return {}
		for item: Variant in manifest.scenes:
			if not item is Dictionary or not item.get("id") is String or item.id.is_empty() or catalogue.has(item.id) or not item.get("source") is String or not item.get("revision") is String or not item.get("dependencies") is Array:
				return {}
			catalogue[item.id] = item
		for item: Dictionary in catalogue.values():
			for dependency: Variant in item.dependencies:
				if not catalogue.has(dependency):
					return {}
		selected = manifest.entry if asset_id.is_empty() else asset_id
		if not catalogue.has(selected) or not catalogue.has(manifest.entry):
			return {}
		source = catalogue[selected].source
		revision = catalogue[selected].revision
		manifest = _dictionary(_object(revision))
		if manifest.get("format") != pointer.format or manifest.get("version") != 1 or manifest.get("asset") != source:
			return {}
	elif not asset_id.is_empty() and asset_id != selected:
		return {}
	var document := _dictionary(_object(manifest.get("layout")))
	if document.get("id") != source or not document.get("textures") is Dictionary:
		return {}
	if pointer.version == 1:
		catalogue[selected] = {"id":selected,"name":document.get("name",selected),"revision":revision,"dependencies":[]}
	document.animations = []
	document.subClips = {}
	var cache := {}
	for section: String in ["textures", "animations", "subClips"]:
		if not manifest.get(section) is Array:
			return {}
		if section == "textures" and manifest.textures.size() != document.textures.size():
			return {}
		var seen := {}
		for entry: Variant in manifest[section]:
			if not entry is Dictionary or not entry.get("id") is String or entry.id.is_empty() or not entry.get("hash") is String or seen.has(entry.id):
				return {}
			seen[entry.id] = true
			if not cache.has(entry.hash):
				cache[entry.hash] = _object(entry.hash)
			var data: String = cache[entry.hash]
			if data.is_empty():
				return {}
			if section == "textures":
				if not document.textures.get(entry.id) is Dictionary or not data.begins_with("data:image/"):
					return {}
				document.textures[entry.id].src = data
			else:
				var clip := _dictionary(data)
				if clip.is_empty():
					return {}
				if section == "animations":
					if clip.get("id") != entry.id:
						return {}
					document.animations.append(clip)
				else:
					document.subClips[entry.id] = clip
	return {"revision":pointer.revision, "document":document,"scene_revision":revision,"catalogue":catalogue,"selected":selected}


func reload_bank() -> Error:
	_observed = _marker()
	_retry = 5.0
	var cold: bool = bank_revision.is_empty()
	var previous_time := get_current_time()
	var resume := is_playing()
	var has_action := not _active_animation.is_empty()
	var action: String = _active_animation.get("id", autoplay_animation)
	var looks := _preset_appearances.duplicate()
	looks[_root_id] = _appearance_name
	var candidates: Array = [bank_path]
	if cold:
		candidates.append(bank_path.get_base_dir().path_join("previous.json"))
	for path: String in candidates:
		var version := _read_version(path)
		if version.is_empty():
			continue
		var switching: bool = current_asset != version.selected
		if not switching and version.scene_revision == scene_revision:
			var changed: bool = bank_revision != version.revision or using_fallback != (path != bank_path)
			_catalogue = version.catalogue
			bank_revision = version.revision
			using_fallback = path != bank_path
			_bank_problem = ""
			if changed:
				bank_loaded.emit(bank_revision, using_fallback)
			return OK
		if _install_document(version.document, path) != OK:
			continue
		bank_revision = version.revision
		scene_revision = version.scene_revision
		_catalogue = version.catalogue
		current_asset = version.selected
		using_fallback = path != bank_path
		_bank_problem = ""
		if not switching:
			for id: String in looks:
				if _bones.has(id) and _appearance_palette(id).has(looks[id]):
					set_appearance(looks[id], id)
		if switching:
			action = autoplay_animation
		var matches := _animations.filter(func(clip: Dictionary) -> bool: return clip.get("id") == action or clip.get("name") == action)
		var chosen: Dictionary = matches[0] if not matches.is_empty() else _animations[0]
		if switching:
			if not autoplay_animation.is_empty():
				play_animation(chosen.id)
		elif has_action:
			# Resume silently. Replaying the initial event during hot reload would
			# deliver the same gameplay marker twice.
			_active_animation = chosen
			_tracks = chosen.get("tracks", {})
			_playing = resume
			seek_time(previous_time if not matches.is_empty() else 0.0)
		bank_loaded.emit(bank_revision, using_fallback)
		return OK
	if _bank_problem != _observed:
		_bank_problem = _observed
		bank_rejected.emit("Cannot verify motion bank: " + bank_path)
		push_warning("Cannot verify motion bank: " + bank_path)
	return ERR_FILE_CORRUPT

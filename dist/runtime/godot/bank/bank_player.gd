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
class Source extends RefCounted:
	var document: Dictionary
	var atlases: Dictionary

static var _sources := {}
var _source: Source
var using_fallback := false
var _observed := ""
var _elapsed := 0.0
var _bank_problem := ""
var _retry := 0.0


func _ready() -> void:
	if not bank_path.is_empty():
		reload_bank()


func list_actions() -> Dictionary:
	var result := {}
	for clip: Dictionary in _animations:
		result[clip.id] = {"name":clip.get("name",clip.id), "duration":clip.duration, "loop":clip.get("loop",false)}
	return result


func current_action() -> String:
	return _active_animation.get("id", "")


func preview_action(id: String, seconds: float = 0.0) -> Error:
	## Silent selection and seek. No event at time zero, no edit to autoplay.
	for clip: Dictionary in _animations:
		if clip.id == id and is_finite(seconds):
			_active_animation = clip
			_tracks = clip.get("tracks", {})
			_playing = false
			seek_time(seconds)
			return OK
	return ERR_INVALID_PARAMETER


func bank_status() -> Dictionary:
	return {"asset":current_asset,"revision":bank_revision,"scene_revision":scene_revision,
		"fallback":using_fallback,"rejected":not _bank_problem.is_empty(),"action":current_action(),
		"time":get_current_time(),"playing":is_playing(),"textures":_atlas_textures.size()}


func _get_configuration_warnings() -> PackedStringArray:
	if bank_path.is_empty() or not FileAccess.file_exists(bank_path):
		return PackedStringArray(["请选择 motion_bank/bank.json。"])
	if not _bank_problem.is_empty():
		return PackedStringArray(["无法读取指定场景，请检查资源 ID 和 Bank 完整性。"])
	if using_fallback:
		return PackedStringArray(["入口损坏，正在使用 previous.json。"])
	return PackedStringArray()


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
	# New actors in a fixed Bank share the already verified scene. Explicit
	# reloads still read and verify the entire dependency set from disk.
	var cache_key := bank_path + "|" + revision
	if not hot_reload and bank_revision.is_empty() and _sources.has(cache_key):
		var cached: Source = _sources[cache_key].get_ref()
		if cached != null:
			if pointer.version == 1:
				catalogue[selected] = {"id":selected,"name":cached.document.get("name",selected),"revision":revision,"dependencies":[]}
			return {"revision":pointer.revision,"cached":cached,"scene_revision":revision,"catalogue":catalogue,"selected":selected}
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
			update_configuration_warnings()
			if changed:
				bank_loaded.emit(bank_revision, using_fallback)
			return OK
		if version.has("cached"):
			_source = version.cached
			_mount_document(_source.document,_source.atlases,path,true)
		else:
			if _install_document(version.document, path) != OK:
				continue
			# Retain UV descriptors, not per-actor copies of the encoded images.
			for texture: Dictionary in _document.textures.values():
				texture.erase("src")
			_source = null
			if not hot_reload:
				for key: String in _sources.keys():
					if _sources[key].get_ref() == null:
						_sources.erase(key)
				_source = Source.new()
				_source.document = _document
				_source.atlases = _atlas_textures
				_sources[bank_path + "|" + version.scene_revision] = weakref(_source)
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
			if Engine.is_editor_hint():
				preview_action(chosen.id)
			elif not autoplay_animation.is_empty():
				play_animation(chosen.id)
		elif has_action:
			# Resume silently. Replaying the initial event during hot reload would
			# deliver the same gameplay marker twice.
			_active_animation = chosen
			_tracks = chosen.get("tracks", {})
			_playing = resume
			seek_time(previous_time if not matches.is_empty() else 0.0)
		update_configuration_warnings()
		bank_loaded.emit(bank_revision, using_fallback)
		return OK
	if _bank_problem != _observed:
		_bank_problem = _observed
		update_configuration_warnings()
		bank_rejected.emit("Cannot verify motion bank: " + bank_path)
		push_warning("Cannot verify motion bank: " + bank_path)
	return ERR_FILE_CORRUPT

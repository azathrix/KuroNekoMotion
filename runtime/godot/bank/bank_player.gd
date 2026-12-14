@tool
extends "../motion_player.gd"
## Bank v1. Read the small pointer on a timer, then validate every dependency
## of a new version before replacing the currently displayed animation.

signal bank_loaded(revision: String, fallback: bool)
signal bank_rejected(message: String)

@export_file("*.json") var bank_path := "res://motion_bank/bank.json"
@export var hot_reload := true
@export_range(0.2, 10.0, 0.1) var refresh_seconds := 0.5
var bank_revision := ""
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
	return bank_path + "|" + FileAccess.get_sha256(bank_path) if FileAccess.file_exists(bank_path) else bank_path + "|missing"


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
	if pointer.get("format") != "kuro-motion-bank" or pointer.get("version") != 1 or not pointer.get("asset") is String or pointer.asset.is_empty():
		return {}
	var manifest := _dictionary(_object(pointer.get("revision")))
	if manifest.get("format") != pointer.format or manifest.get("version") != 1 or manifest.get("asset") != pointer.get("asset"):
		return {}
	var document := _dictionary(_object(manifest.get("layout")))
	if document.get("id") != pointer.get("asset") or not document.get("textures") is Dictionary:
		return {}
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
	return {"revision":pointer.revision, "document":document}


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
		if version.revision == bank_revision:
			using_fallback = false
			_bank_problem = ""
			return OK
		if _install_document(version.document, path) != OK:
			continue
		bank_revision = version.revision
		using_fallback = path != bank_path
		_bank_problem = ""
		if not cold:
			for id: String in looks:
				if _bones.has(id) and _appearance_palette(id).has(looks[id]):
					set_appearance(looks[id], id)
		var matches := _animations.filter(func(clip: Dictionary) -> bool: return clip.get("id") == action or clip.get("name") == action)
		var chosen: Dictionary = matches[0] if not matches.is_empty() else _animations[0]
		if cold:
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

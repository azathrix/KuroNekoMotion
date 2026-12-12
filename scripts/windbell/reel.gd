extends SceneTree
## First pass clean, then repeat the same motion with the live rig overlay.

var demo
var frame := 0
var cues := []


func _initialize() -> void:
	demo = load("res://demo.tscn").instantiate()
	root.add_child(demo)
	demo.get_node("Mio").cue.connect(func(marker, _where): cues.append(marker))


func _process(_delta: float) -> bool:
	match frame:
		540: demo.get_node("Mio").set_overlay(true, false)
		684: demo.get_node("Mio").set_overlay(true, true)
		936: demo.get_node("Mio").set_overlay(true, false)
		1080:
			# Hold after the 18-second cut. Let Godot's audio mixer release the
			# last three tails before shutting down the recording process.
			demo.get_node("Mio").playback_speed = 0.0
			demo.get_node("Terrace").playback_speed = 0.0
		1152:
			print("Recorded cues ", cues)
			var expected := ["summon", "step", "release", "lift", "crest", "land"]
			quit(0 if cues == expected + expected else 1)
			return true
	frame += 1
	return false

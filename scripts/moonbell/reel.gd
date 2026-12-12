extends SceneTree
## A deterministic input sequence for Godot Movie Maker at 60 fps. Run against
## the exported demo, with --write-movie and -- --clean. No visuals are added.

var demo
var frame := 0
var contacts: Array[int] = []


func _initialize() -> void:
	demo = load("res://demo.tscn").instantiate()
	root.add_child(demo)
	demo.auto = false
	demo.get_node("Duel").contact.connect(func(stage, _point): contacts.append(stage))


func _process(_delta: float) -> bool:
	var button: Key = KEY_NONE
	match frame:
		72: button = KEY_SPACE
		312: button = KEY_1
		432: button = KEY_2
		552: button = KEY_3
		720: button = KEY_SPACE
		960:
			print("Recorded contacts ", contacts)
			if contacts != [1, 2, 3, 1, 2, 3, 1, 2, 3]:
				push_error("Unexpected sequence")
				quit(1)
			return true
	if button != KEY_NONE:
		var input := InputEventKey.new()
		input.pressed = true
		input.keycode = button
		demo._unhandled_key_input(input)
	frame += 1
	return false

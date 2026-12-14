@tool
extends EditorPlugin

func _enter_tree() -> void:
	add_custom_type("KuroBankPlayer", "Node2D", preload("bank_player.gd"), get_editor_interface().get_base_control().get_theme_icon("AnimationPlayer", "EditorIcons"))


func _exit_tree() -> void:
	remove_custom_type("KuroBankPlayer")

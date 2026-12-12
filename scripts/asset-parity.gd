extends SceneTree
func _initialize():
	run.call_deferred()
func run():
	var demo=load("res://demo_scene.tscn").instantiate()
	root.add_child(demo)
	var p=demo.player
	var data=JSON.parse_string(FileAccess.get_file_as_string("res://parity.json"))
	var clips=p.get_animation_names()
	var anchors=p.get_anchor_names()
	if p.get_preset_type()!=data.type or clips.size()!=data.clipIds.size() or anchors.size()!=data.anchors.size():
		push_error("Automatic asset loading metadata mismatch")
		quit(1)
		return
	for id in data.clipNames:
		if not clips.has(id):
			quit(2)
			return
	for id in data.anchors:
		if not anchors.has(id):
			quit(3)
			return
	var report={"type":p.get_preset_type(),"automatic_asset_load":true,"clips":data.clipIds,"nodes":data.nodes,"layers":data.layers,
		"explicit_anchors":data.anchors,"samples":data.samples.size(),"vertex_checks":0,"opacity_checks":0,"node_pivot_checks":0,
		"max_vertex_error_px":0.0,"max_opacity_error":0.0,"max_node_pivot_error_px":0.0,"per_clip":{}}
	for sample in data.samples:
		if p.play_animation(sample.id)!=OK:
			quit(4)
			return
		p.seek_time(sample.time)
		var geometry=p.get_layer_vertices()
		var opacities=p.get_layer_opacities()
		report.per_clip[sample.id]=report.per_clip.get(sample.id,0)+1
		for k in sample.layers:
			if not geometry.has(k) or geometry[k].size()!=sample.layers[k].size() or not opacities.has(k):
				quit(5)
				return
			for i in range(geometry[k].size()):
				var actual=geometry[k][i]
				var expected=sample.layers[k][i]
				var delta=sqrt(pow(actual.x-expected.x,2)+pow(actual.y-expected.y,2))
				if delta>report.max_vertex_error_px:
					report.max_vertex_error_px=delta
					report.worst_vertex={"clip":sample.id,"time":sample.time,"layer":k,"vertex":i}
				report.vertex_checks+=1
			var alpha_error=abs(opacities[k]-sample.alpha[k])
			if alpha_error>report.max_opacity_error:
				report.max_opacity_error=alpha_error
				report.worst_opacity={"clip":sample.id,"time":sample.time,"layer":k}
			report.opacity_checks+=1
		for k in sample.anchors:
			if not p.has_anchor(k):
				quit(6)
				return
			var pivot=p.get_anchor(k)
			var expected=sample.anchors[k]
			var delta=sqrt(pow(pivot.x-expected.x,2)+pow(pivot.y-expected.y,2))
			if delta>report.max_node_pivot_error_px:
				report.max_node_pivot_error_px=delta
				report.worst_pivot={"clip":sample.id,"time":sample.time,"node":k}
			report.node_pivot_checks+=1
	report.passed=report.vertex_checks>0 and report.max_vertex_error_px<0.001 and report.max_opacity_error<0.000001 and report.max_node_pivot_error_px<0.001
	var file=FileAccess.open("res://parity-report.json",FileAccess.WRITE)
	file.store_string(JSON.stringify(report,"  "))
	file.close()
	print(JSON.stringify(report))
	quit(0 if report.passed else 7)

extends RefCounted
## Small original PCM cues. Noise, a pitch envelope and bell partials are
## rendered once at startup. The reusable duel scene does not require audio.

const RATE := 24000


static func bank() -> Dictionary:
	var sounds := {}
	for i in range(1, 4):
		sounds["cast_0%d" % i] = _voice(i, false, 0.42 if i < 3 else 0.78)
		sounds["hit_0%d" % i] = _voice(i, true, 1.18)
	sounds["land"] = _voice(0, true, 0.35)
	return sounds


static func _voice(stage: int, hit: bool, duration: float) -> AudioStreamWAV:
	var stream := AudioStreamWAV.new()
	stream.format = AudioStreamWAV.FORMAT_16_BITS
	stream.mix_rate = RATE
	var samples := int(duration * RATE)
	var bytes := PackedByteArray()
	bytes.resize(samples * 2)
	var rng := RandomNumberGenerator.new()
	rng.seed = 4390 + stage
	var low := 0.0
	var slow := 0.0
	var note: float = [0.0, 659.26, 987.77, 1318.51][stage]
	for i in samples:
		var t := float(i) / RATE
		var u := t / duration
		low += (rng.randf_range(-1.0, 1.0) - low) * (0.16 + 0.43 * sin(PI * u))
		slow += (low - slow) * 0.062
		var sample := 0.0
		if hit:
			var bell := TAU * note * t
			sample = (sin(bell) + 0.36 * sin(bell * 2.64) + 0.19 * sin(bell * 4.13)) * 0.19 * exp(-5 * t)
			sample += (0.43 + 0.043 * stage) * sin(TAU * (61 * t + 3 * (1 - exp(-56 * t)))) * exp(-19 * t)
			sample += low * 0.52 * exp(-27 * t)
		else:
			var rush := sin(PI * pow(u, 0.66))
			sample = (low - slow) * 0.63 * rush * rush
			sample += 0.088 * sin(TAU * note * t * (0.43 + u * 0.25)) * rush
		var envelope := minf(1, t * 630) * minf(1, (duration - t) * 50)
		bytes.encode_s16(i * 2, int(clampf(sample, -1, 1) * envelope * 23800))
	stream.data = bytes
	return stream

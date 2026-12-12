# Current preset browser export check

The editable JSON and Godot ZIP in this directory were downloaded from the real editor during v0.13 browser QA, then copied byte for byte. They declare **effect** on the unique group root and contain 2 nodes, 0 image layers, 0 texture resources and 1 authored animation(s).

Validation used Godot **4.7.2.stable.official.ed1daf0bf**: **184 native checks**, 7 time samples, 14 anchor comparisons, 0 image vertex comparisons and 129 particle comparisons. Maximum particle position error: 0 px. The 9-member ZIP has verified CRCs; its runtime data exactly equals the editable document's flattened export, and all 8 runtime files match the current distribution.

The checker does not create substitute animation keys or exports. Native files under `godot/` are extracted from the supplied ZIP; the expected data, probe and report are additional validation files. GPU pixel comparison, animation quality, gameplay targeting and physical simulation are outside this check.

Re-run from the repository root with the two archived source files:

```sh
node scripts/browser-export-check.mjs --project=examples/browser-preset-v13/atelier-preset-v13.atelier.json --zip=examples/browser-preset-v13/atelier-preset-godot-v13.zip --output=examples/browser-preset-v13 --report=docs/validation-v13-browser-export.json
```

## Browser actions and scope

The operator created an empty generic preset, changed its root purpose to effect, added one emitter, and authored root X offsets 0 → 120 → 0 at 0 / 1 / 2 seconds. The 0.5-second offset is X = 60. There are no image layers, no texture resources and no compatibility carrier layer. This check does not claim character animation or nested appearance coverage.

# shape organ: lab notes

2026-12-19

- Worktree cut from trunk dd33c67. Earcut ported first; node differential green (seeds 1 to 4).
- No host imports without slab.js: trig, acos, pow done in JS and passed as tables.
- No sqrt in stable core: one-lane SIMD sqrt (SCAFFOLD).
- Curves, frames, toShapes classification, Shape / Extrude / Tube buffers. Node smoke bit-identical.
- Browser differential first run passed vacuously on Earcut (THREE.Earcut undefined, both sides
  threw). Added thrown-case counting. Real result: 50,423 cases, 0 failed.
- Bench with no minimum sizes (bench-min0.json): earcut only x0.95 to x1.2. Cause: node links were
  indices off a static base. Changed links to addresses: x1.24 to x1.65.
- Minimum sizes set from bench-min0; final numbers in bench-final.json, tiny shapes in
  bench-tiny.json. Tiny single shapes exit before staging.
- Final on the Mac: unit 1978 / 4 / 1, differential 0 failed with and without minimum sizes.
  Oracle replay on hearth: 4,985 cases bit-exact.
- Report: 3rs/reports/shape.md.

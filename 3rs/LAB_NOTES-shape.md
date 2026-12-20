# shape: finishing round (2026-12-19 evening)

Earlier notes: 3rs/shape-test/LAB_NOTES.md.

- 21:09 Found the worktree mid-merge of trunk 7558fce (lib.rs resolved in the tree, kernel.wasm.js conflicted,
  build.sh / Cargo.toml already given a `shape` feature and window 4). Rebuilt all wasm.js; shape.js switched from
  `slab.kernel.shape_*` to its own module via slab.loadOrgan. Node earcut differential seed 1: 640 cases, 0 bad.
  Committed 9b2e691. Merged trunk 8a7f8c0 cleanly: 7b37627.
- 21:09 Bundle rules: shape.js read __3RS, captured prototypes, allocated its staging buffer and wrote Curve's
  `_3rs` hooks on import. Now: pure-annotated reads, staging buffer made on first use, doors pure-annotated, curve hooks
  handed to Curve.js on the first call through any door. recover() re-instantiates the module after a trap again
  (forced tiny node buffer, seed 2: 1280 traps, 1280 resets, 0 bad). Rollup, curve-only app: 292,479 B with SHAPE
  before, 179,913 B without it after. The four shake-report entries unchanged (shape was already dropped there).
- 21:13 Gate run 1 (tree mid-edit): FAIL, all from one dangling `CP` alias left by the capture rewrite (TubeGeometry threw). Fixed by capturing Curve.prototype.computeFrenetFrames at load (the old code compared against the live prototype, so a patched computeFrenetFrames would have been bypassed). Oracle worker: 4985 / 0 wrong.
- 21:50 hearth Chrome 156 bench (full, minus the 100k rows; box load ~9 on 8 cores, other agents benching): big cases x1.5 to x8; slower: curve getSpacedPoints 5-12 (x0.44-0.97), LineCurve sampling, Path of 1-2 curves (x0.95), tiny ShapeGeometry (x0.86, its stock fallback crossed in CurvePath.getPoints), declined earcut x0.88-0.95. Sweep with alwaysWasm in a fresh page (bench-hearth-sweep.json): lines lose up to ~1000 samples. Per-kind minimum tables added; MIN_PATH bound 24; Earcut size check moved ahead of shapeOn. LineCurve3 tube below 16 vertices declines (node: x0.81 to x1.18, noise level).
- 22:14 Gate 3 on the code of adab06c: PASS (oracle 4985 x 3 bit-exact, unit +0 -0, diff 0 mismatches, trace 20/20). Report section 10 and State written.

# Lab notes: retain (fix/retain, 2026-12-23)

- Reproduced with first-touch's retain.mjs: 200 of 200 meshes kept for material.onBeforeCompile, material.userData, geometry.userData and a
  dispose listener; 0 for no back-reference and in r187.
- SG / SM / ST and their registry removed; geometries and materials by order position on the scene's cache; shadow.js reads the object. 0 of 200.
- Audit of every module-level container in src/wasm: seven more holds (report). Orders of trees that changed are dropped in a microtask.
- Wider test 3rs/test/retain: 291 cases against r187. Base: 167 cases keep more (168 of 292 with the final test). After: 0. About one run in ten one case needs more collections (both
  trees do this); those are looked at again with 40, and 18 runs of 18 are then clean.
- drawitems.mjs failed 10,612 of 124,717 on the base too: its expectation predates the kernel's rows for sprites and material arrays. Updated.
- Mutants, one fix undone at a time: 13 of 13 caught. Two were missed at first: the fake GL gave depth programs a normalMatrix and a modelMatrix,
  so no shadow run was ever drawn, and no case put a group in a removed mesh's place.
- Frame after a lapse (after.mjs): 60 seeded programs, 230,378 GL calls equal to r187's. A mutant that keeps a stale material list differs in all 60.
- 23:37 UTC Mac, 6 pages a side, mds 4.4: moving:10000 1.001, shadow 0.997, unique-moving:10000 1.023 with vis 4.386 -> 5.466 in every page.
- 23:41 Why: same reads per frame. Guess: heap layout, since the old table was where the collector first met each geometry. Four trees, 4 pages: base vis 4.362,
  branch 5.576, with bind-time arrays that are only written 4.361, with the same arrays dropped in a microtask 4.450. Adopted the last, as a ring of 4,096.
- 23:45 Mac, 6 pages, mds 1.3: unique-moving:10000 0.997 (vis 4.521 against 4.471), moving:10000 1.012 (ranges overlap; 1.001 in the first run).
- Trunk moved twice (6622479, cce2c49). The second one conflicted in anim.js; mixerAfterEvent would have read .mixer of a WeakRef without an error. Fixed in the merge.

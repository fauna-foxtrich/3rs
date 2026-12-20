# 3rs spike 1: world-matrix update in Rust/wasm (2026-12-19)

Layout: `master` = stock three r187 (trimmed copy) + `spike/` (Rust kernel, bench). Branches/worktrees:
`wt/a` (design-a, views onto a wasm slab), `wt/b` (design-b, mirror). node_modules is a symlink to ../3rs-three-r187.

Rerun:
- kernel: `spike/build.sh` then copy `spike/kernel.wasm.js` into `wt/{a,b}/src/wasm/`
- unit tests (per tree): `PORT=4312 PUPPETEER_SKIP_DOWNLOAD=1 PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome npm run test-unit`
  (UnitTests.html in a/b sets `__3RS.alwaysWasm` so even childless nodes go through wasm)
- exactness: `node spike/bench/run.mjs exact`; speed: `node spike/bench/run.mjs speed 3 && node spike/bench/summarize.mjs`

Results (Chrome 156, min of 3 per-run medians): `spike/bench/results-base.json`; simd128 build of A: `results-simd.json`.
- unit: stock 1981/1983 pass (1 fail ImageLoader = trimmed assets, 1 todo). B identical. A 1977: fails
  Object3D translateOnAxis (propEqual on position own props), updateMatrix / updateMatrixWorld / updateWorldMatrix
  (deepEqual of matrix.elements against Array literals; all pass once Float64Array is normalised to Array).
- bit-exact vs stock for A, B-skip, B-full on seeded 10k-node trees (6 snapshots, local+world), incl. cameras,
  pivots, manual matrices, flag toggles, reparenting. A deliberately reassociated kernel is detected (9e-13).
- 100k nodes, ms/update: stock 8.1-8.9, A 3.2-3.4 (simd 2.8-3.2), B-full 15.6-16.2, B-skip 5.2-5.4 / 8.7-13.6 / 15.8-17.0 at 0/10/100% moved.

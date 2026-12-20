# 3rs organ "cull": lab notes (2026-12-19)

Worktree `3rs-wt/cull`, branch `organ/cull`, cut from trunk a9cb78b. Report: `3rs/reports/cull.md`.

Rerun (port 8302, Chrome at /usr/bin/google-chrome on hearth; there is no /opt/pw-browsers here):
- kernel: `sh 3rs/build.sh`
- unit: `PORT=8302 PUPPETEER_SKIP_DOWNLOAD=1 PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome npm run test-unit`
- differential: `node 3rs/bench/cull/diff.mjs` (full, ~8 min), `... quick` (~1.5 min), `... odd` (fallback paths)
- speed: `node 3rs/bench/cull/speed.mjs 5` (writes `3rs/bench/cull/results-speed.json`)
- tuning without a browser: `node 3rs/bench/cull/micro.mjs` (min over frames, WebGLObjects stubbed)

Breadcrumbs, in order:
- 16:10 trunk unit baseline on this box: 1978 pass / 4 fail / 1 todo of 1983 (the four Object3D tests listed in TEST-DEVIATIONS).
- The slab's memory is sized exactly and never grows, so §10 ("allocate columns in your own glue module") had
  nowhere to allocate: added `organAlloc()` + `MEMORY` + `topologyVersion()` to slab.js (23 lines, core layout untouched).
- Stable no_std Rust has no f64 sqrt (`core::arch::wasm32::f64_sqrt` is unstable, `f64::sqrt` is std). Rather than
  flip RUSTC_BOOTSTRAP, the frustum test compares squares and only answers outside a 1e-14 guard band; inside it the
  object goes to stock JS. Edge scenes sit objects within a few ulp and at the band edge.
- First version sorted 40-byte keys with `sort_unstable`: 4.8 ms for 45k items. u128 keys: no better in wasm.
  Now a byte/11-bit radix sort that skips uniform digits: ~1.6 ms.
- First version pushed render items in sorted order: 12 ms of JS at 50k, all cache misses on the Object3Ds.
  Now one pass in traversal order (as stock) and a permutation of the list arrays: 2.4 ms. Not touching the object at
  all (id / renderOrder from columns, geometry / material cached by position, `WebGLRenderList.pushItem`) took the
  pass itself from 3.5 to 2.0 ms.
- `WebGLObjects.update()` is skipped for all but the first user of a geometry per render (kernel flags it).
- Kernel walk is memory-bound: ~3 ns/object for the walk, ~25 ns with the frustum test, about half of that is
  streaming the 128-byte world matrix. A world-sphere column written by the matrix organ would remove it.
- Scratchpad is shared with sibling agents (a log of mine was overwritten); logs now live in `scratchpad/cull/`.
- The unique-geometry speed rows first ran with the geometry slot table exhausted (earlier scenes not yet
  finalized): slots are now N/2, collect() retries, and the bench calls gc() between scenes.
- Unique geometry + unique material is the worst case: 35 of stock's ~50 ms there is WebGLObjects.update (not
  this organ), stock's sort sees one pre-sorted run (material ids ascend), and this organ pays a per-geometry and
  per-material sync. Parity, not a win.

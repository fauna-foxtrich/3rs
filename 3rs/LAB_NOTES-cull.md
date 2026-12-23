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

## Adoption round (seam), 2026-12-19 evening

Rerun: unit `PORT=8302 node 3rs/diff/unit.mjs --cfg='{}' --page=UnitTests.html` (and `UnitTestsAddons.html`, and
`--cfg='{"off":true}'`); differential as before, plus the gate's copy `PORT=8302 node 3rs/diff/gate-check.mjs
3rs/diff/cull.scenario.mjs`; gate `GATE_PORT=8420 PUPPETEER_EXECUTABLE_PATH=/opt/google/chrome/chrome node
3rs/gate/run.mjs --quick --base trunk`; all-handed-out cost in node: see the `exposed` rows of speed.mjs.

- Merged trunk three times as it moved under me: 770f938 (seam + gate), de3ca33 (raycast, geom), 23dfdf0 (anim).
  Conflicts each time only in Object3D.js (imports, registration line), lib.rs (`mod` lines) and the generated kernel.
- slab.js: my edits dropped, the seam's file taken whole.
- Per-object state is one seam column `cull` of 32-byte records; the object keeps the byte address of its record.
  Geometry and material tables are gone: one `slab.mallocFor` record each, and the object's record holds the
  address. Orders: built in a JS scratch array, copied to a `mallocFor` block. Scratch/output: one `malloc` block
  sized by the largest order.
- `crate::exact::sqrt`: guard band and verdict 2 removed, the frustum test is now a transcription.
- First speed run after the port was 3x slower than before: every rendered object had its `matrixWorld` handed
  out (renderObject, Frustum.intersectsObject), and my exactness check for handed-out matrices cost 120-160 ns per
  object. Moved those read sites to `worldOf`; the check now only bites for objects user code touched.
- The check's bookkeeping: Map keyed by position 158 ns/object, flat arrays 90 ns/object (50k, machine loaded).
  Memory-bound: one scattered JS array and one slab record per object.
- Mutation check: with the CF_STALE store removed, 3 of the 4 `hand` scenarios fail.
- Gate scenario: both sides share one page, so three's id counters run on and the Sprite geometry (module-level in
  three) is older than the second side's first id. Ids are recorded relative to the run's first id, older ones as -1.

## Round two (finishing), 2026-12-19 evening / 2026-12-20 UTC

Worktree head 5c731fe had five uncommitted files from an interrupted attempt (shared order, slot-keyed
geometry/material, world-sphere column). Kept all of it; `world_sphere_of` moved from lib.rs into cull.rs (it
reaches the seam's private `SphereRec` / `G` as a child module), so lib.rs is trunk's again.
Rerun: `PORT=8431 TREES='stock=<r187>,before=<snapshot of 8a7f8c0>,after=.' node 3rs/bench/cull/speed-ab.mjs 5`;
a path ending in `|off` is the same tree with `off: ['cull']`.

- 21:00 PST trunk 8a7f8c0 merged: a fast-forward (5c731fe was already in trunk); stash popped, conflicts only in
  lib.rs (taken from trunk), cull.js (`_v4` PURE), kernel.wasm.js (rebuilt). "before" = `git archive 8a7f8c0` in
  the scratchpad, so trunk moving cannot change the baseline.
- node micro, 50k: kernel at 10% in frustum 1.93 -> 1.30 ms (world sphere instead of the matrix); order rebuilt
  every frame 14.9 -> 9.2 ms (that 9.2 includes the seam's own rebuild, which a real render does in
  updateMatrixWorld before the timed span).
- z from the world sphere: for an affine world matrix (seen at the slot's world version, cached in the record)
  and a finite center, stock's Vector4 product equals the world sphere's center bit for bit and w is 1, so the
  matrix is not read for objects that did not move.
- unique-material regression: opaque material ids ascend in traversal order there, so material.id alone decides
  the order; the kernel now notices (strictly ascending ids) and skips the z/id and material passes. Kernel
  4.15 -> 2.4 ms. Browser: unique rows went from 0.78-0.96x to 1.10-1.41x of stock.
- New bench scenes: unique with shuffled materials, material arrays (25/50/75/100%), all sprites. All-escape
  scenes were 0.62-0.85x of this tree's own stock path (off) -> decline when more than 7/8 of the drawable
  objects go to stock per object (75% measured 1.1-1.5x, 100% 0.8x).
- Lazy init (bundle rule): column, params block, cull_init now on the first cullInit.
- Shadow handover kept: cullShared / cullLast / cullValid exported, c.stamp is still the render stamp (the order
  stamp moved to c.ordStamp); posGeometry / posMaterial replaced by cullShared.geometryAt / materialAt.
- Differential: odd 16 scen. 26,475 items 0 fail; full 105 scen. 981,548 items 0 fail, both against stock r187.
- 22:10 PST maintainer's bug (mv-draw shadowuser): stock runs user code from inside projectObject (attribute onUpload in objects.update) and it flips frustumCulled / visible of objects later in the walk, which stock then sees; the kernel had decided them all already. Now fill() watches a write counter (cull setters), slab.crossings and the seam's ANY byte around every call into three's code; on a change it finishes that object as stock does and hands the rest of the traversal to stock (resume, list returned unsorted). Second finding on the way (vsm, also on trunk): stock items merged into the kernel's sorted run with a NaN z: stock's comparator then depends on input order; such lists now stay in traversal order. mv-draw: BIT-EXACT, 2 seeds.
- 23:30 PST final speed run (4 trees, 5 rounds) -> 3rs/bench/cull/results-speed-round2.json; decline threshold moved from 7/8 to 3/4 escaping (75% rows were parity, one cell 0.96x of off). Fresh-page rerun of the declined sprite rows: 0.98x / 1.01x of off (the in-run 0.78x / 0.89x was page history). shake: Object3D only 298,093 B (+1,480).

## Coverage (branch cull/coverage), 2026-12-23

- 08:32 Survey profiles drilled (Mac). skin:50: every drawable escapes, so `mostlyStock` sends the whole scene (about 2,600
  nodes, bones included) to stock, and the shadow walk with it. mixed:10000: projectStock, account, addStock and a JS sort.
- 08:50 First version: records per render for Sprites, own spheres, material arrays (cullkinds.js); full-table kernel sort.
- 08:55 base0 died half way: Chrome on the Mac was updating itself on disk (dyld: framework 159.0.8154.113 not there yet).
  drive.mjs now retries a launch once. Its skin:50 rows (6 pages): stock 2.686, trunk 2.309.
- 09:02 wip1, 6 fresh pages a side, mds 9.7: skin:50 2.728 / 2.276 / 1.679 (stock / trunk / wip), mixed 9.085 / 7.592 / 6.654.
- 09:05 Differential for the kinds written. Findings on the way:
  - sortObjects = false: stock leaves in item.z whatever its scratch vector held last, from any scene. Not compared.
  - a user LOD.update runs up front, before the walk, and a LOD hidden by user code inside the walk has already chosen
    its level. Trunk does the same. Kept, documented.
  - real bug, fixed: a user Skeleton.update can change spheres already read without leaving a trace (no write, no
    crossing). It now ends the kernel's verdicts for the rest of that walk, on both the record and the escape path.
  - on a resumed walk a user LOD.update ran twice (trunk too): now once.
- 09:14 Profile of the new mixed frame: LOD.update was 0.5-0.65 of the 1.08 ms left (setVisible 0.33, worldOf 0.19), against
  almost nothing visible in stock: level flags written through accessors, two or three per LOD, every frame, unchanged.
  Built updateLods: flags read in the records, stored only when they change.
- 09:25 Hearth is overloaded: gates and mutants moved to Thor (3rs-thor-run). Trunk 152fbdf merged (dc90b4c).
- 09:30 My mistake: synced a new build into ~/3rs/cull2/rc while its mixed:10000 row was running. That row is void; rerun.
- 10:10 Scenes with 25/50% material arrays had become slower in the phase bench (1.60 -> 1.76, 2.15 -> 2.45 ms). Pair records (one per
  distinct geometry + material array) bring them back: 1.62, and 2.18 / 2.25.
- 10:40 Scenes without any of these kinds pay +0.04 to +0.18 ms at 50k objects (4-6% of the phase). Reordering the hot walk did not help.
- 11:00 bloom:1 looked slower than trunk (0.125 against 0.120). 10 pages a side, mds 11.5, trunk / without / with "4 nodes or fewer
  go to stock": 0.120 / 0.124 / 0.100. Adopted (TINY). skin:1 0.090 / 0.085 / 0.085, gltf:1 0.449 / 0.396 / 0.400.
- 11:20 New Mac rules (one queued job, no pristine timings). Growth-hazards (929feaa) merged: syncInputs kept, params 17-21 pass in it.
- 11:43 TINY committed (b5a2c97); gate and mutants restarted on Thor on that commit.
- 12:15 Gate passes at b5a2c97. Mutants there: 35 of 37. "Custom sort functions not called" did not apply (the line is in two places since
  the growth merge; the mutant now changes both). "LOD: more levels than the cache has" survived: levels past the cache land in the next
  LOD's cells, which repair themselves, or a resumed walk runs update() again. The code is right, the scenes were weak: new
  'levels' scenes (one LOD of 11 levels, no user code, moved far and near) catch it at 4 seeds of 4.
- 12:40 Gate passes at b11f37b. The new scenes shifted the seeds and three other mutants slipped through 4 rounds, so the runner now tries two
  more blocks of seeds before it calls one missed; the scene for a NaN key on stock-built items has 8 of them, not 2 (3 seeds of 3).
- 12:45 Spotlight was indexing Chrome's profiles during Mac runs until 12:27 (fixed in tools/env.sh, which mac.sh sources). My rows from
  before that hold for differences well over 5%. Rerun queued, clean, final build against trunk 929feaa: static:50000, unique:10000, skin:50.
- 13:15 Clean run 1 (mds 114 at start): static:50000 1.01, unique:10000 0.99, skin:50 2.056 / 1.737. Run 2 (mds 7.3), old trunk / trunk / this:
  skin:50 2.449 / 2.429 / 1.711, mixed:10000 7.551 / 7.528 / 6.489. Trunk's skin:50 pages are bimodal (2.06 and 2.45).
- 13:16 Trunk 5b64a53 (wasm-uploads) merged without conflicts, kernel rebuilt.
- 13:35 Trunk 2dee3e8 (override-first-touch) merged the same way; final gate on that merge.
- 13:50 Gate passes at 7676101 (749 s on Thor). Done.

# LAB NOTES: render seam S1 (resource spaces, frame context, hooks)

Branch `render/s1-spaces`, worktree /home/giblfiz/hearth/3rs-wt/s1, GATE_PORT 8490 (bench 8491).

- 2026-12-19 23:00 Read RENDER-SEAM.md, SEAM.md, cull round two, mv. Merged trunk 6bfbbd6 (gate2) before coding.
- 23:05 Finding: `seam_reset` (lib.rs) zeroes slot i of EVERY column c >= 2. With resource columns in the same
  directory, recycling an Object3D slot would have zeroed geometry/material slot i. Added `Globals.res_mask`
  (u64, bit per resource column) that seam_reset skips; ABI 4 -> 5.
- 23:08 Finding: a nested render from scene.onBeforeRender runs at the SAME depth (renderStateStack is pushed after
  the hook). With "stamp per render() per depth", the outer cull would reuse the nested render's stamp, and the
  kernel's G_SEEN (objects.update once per geometry per render) would skip objects.update the outer render needs.
  Fix: renderSync() takes a fresh stamp when the depth's stamp was already used by a sync.
- 23:10 mv's epoch and its five in-body hook lines replaced by the render seam's top-line hooks; mv re-exports the
  seam's counter as mvEpoch / mvUserCode (shadow branch imports those names).
- 23:15 Unit test 3rs/test/render/spaces.mjs caught a real bug at once: Space.claim compared `next === blocks *
  4096` with next starting at 1, so the first block was never allocated and every column of the space resolved to
  address 0 (writes into core statics). Fixed (`>=`). 523/523 after.
- 23:18 gate run 1 (working tree) started.
- (later entries summarised; see the report for the speed work, the gate2 merge, coverage counters and the
  shadow merge 185194f.) GATE_PORT 8490/8495 collided with a foreign household service on 8495: gate runs used
  GATE_PORT=8690, benches 8691/8692.
- 2026-12-20 gate 4 on 185194f: everything PASS but churn: forced-gc slab memory 19.3 -> 24.2 MB after warm-up.
  Scratch driver (copy of lib/churn.mjs printing per-cycle memory/slots/slack, space live/free/next):
  slots flat; geometry space next = 6014 at cycle 2 (3 bursts: a geometry dies one collection after its mesh,
  via cull's SG); second 4096-slot block + 82 KB material block = ~175 KB over trunk's exact-size records;
  heap slack at cycle 2 630 KB vs trunk 787 KB; cycle 3's transient needs more -> heap +25%.
  Tried: one shared registry for spaces (no change); space blocks via arena malloc (lag pattern changed, still
  fail); space slots through the slab's owner registry (kept, harmless). Fix: 1024-slot space blocks
  (SPACE_SHIFT 10 in slab.js and render.rs): slack 790-800 KB, no growth, both reclaim patterns pass.
  Side finding, unexplained: with space finalize doing its zeroing+GEN bump, the page's gc;tick;gc often leaves
  cycle 0's *objects* unreclaimed until cycle 2 (trunk: cycle 1); finalize as a bare free-list push, or timing
  instrumentation, restores cycle 1. No exception thrown (checked pageerror). V8 cleanup scheduling; not pinned.
- 2026-12-20 01:30 gate on 2b0583c PASS (churn 19.3 = 19.3 MB). Speed after the fix vs trunk 76512fb: shared
  level, unique 1.16/1.17/1.36x (9 rounds).
- 01:40 merged trunk 939eac4 (seam-async). RES_MASK from KERNEL_MAP.resMask (build.sh records it); render.js
  frames() no longer caches "no kernel"; space column ids via slab.onKernel. Gate on 89a350f PASS (335 s; diff
  12 scenarios incl. async).

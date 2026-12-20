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

# Lab notes: render seam S2 (DrawItem table)

Branch `render/s2-drawitems`, worktree /home/giblfiz/hearth/3rs-wt/s2, off trunk 8bc567a. Ports 8521-8529
(8520 was already listening when I started; not mine).

- 01:20 Read RENDER-SEAM (all), SEAM, render-s1, cull.rs, cull.js, shadow.js (cullShared use), WebGLRenderLists.
  Plan: per-list table header (fixed, 96 B, Rust struct render::DrawItems) + SoA column block (55 B/row) grown
  by doubling. The kernel writes rows straight into it; if it runs out of rows (or sort keys) it returns with a
  status and the position to continue from; JS grows and calls again (crossings: 1 in steady state). So the
  table and the sort keys are sized by rows (what is visible), not by order positions: cull's per-position
  scratch drops from 84 B (GOS, VIS, VZ, VGO, SORTED, KEYS) to 8 B (GOS). Shadow's walk output (it used cull's
  VIS as scratch) moves to GOS, dead once cullProject returns. PERM written by the kernel sort, or after the JS
  sort by a `sort` wrapper reading each item's row (symbol on the RenderItem), or from push order when unsorted.
  Background's `unshift` (after the sort) gets a wrapper too, so the table stays complete.

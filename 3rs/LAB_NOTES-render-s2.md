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
- 01:33 commit 80cfe21; drawitems.mjs PASS 124717; node micro total parity with trunk (fill +0.1 ms at 50k; a symbol store per RenderItem cost +1.6 ms, replaced by push-order row arrays). Gate run 1 started (port 8521).
- 01:45 gate 1 on 80cfe21: all PASS (churn 30.3 = 30.3 MB, trace 25/25, diff 0) except bundle: WebGLRenderer app +2,655 B (budget 2,048). Speed A/B started.
- 01:50 speed-ab (7 rounds, load avg 17: other agents' gates) shared 100% x0.86-0.92, churn x0.88. prof-ab 50k/100%:
  kernel level (5.67 vs 5.56), fill JS 4.61 -> 6.27 ms. Chrome punished the per-item bookkeeping that node did not
  (node: +0.1 ms): two u8 reads (LIST, FL), a push-order row store per item, a _seen counter.
- 02:03 fix: LIST and FL packed into one byte column LF (54 B/row); the push order of rows is no longer recorded
  per kernel item: it is rebuilt only when needed (unsorted list, JS sort) from the kernel rows in row order plus,
  for each stock row, how many kernel items of its list were pushed before it. Also found: t.nk was never set in
  JS (the kernel-PERM fast path was never taken; the push-order path gave the same answer, so the test passed).
  prof-ab 50k/100% (load 5-8): trunk 8.48 / S2 7.11 ms median; JS 4.66 -> 3.89, kernel 4.24 -> 4.50.
- 02:20 speed-ab 9 rounds (load 6-8) vs trunk 2f8eb2b: 0.68x-1.36x cell to cell, most cells faster; the two low
  cells re-run with prof-ab 9 rounds: shared 10k/50% 0.865 vs 0.890 (0.97x), 50k/50% 4.225 vs 4.180 (1.01x): parity.
- Bundle: WebGLRenderer app +2,875 B min+gzip (budget 2,048): declared in BUNDLE-CHANGES.md (the table is the seam's).
- 02:33 merged trunk 2f8eb2b (4a808e8). Final gate on 4a808e8: PASS (446 s), churn 19.3 = 19.3 MB, bundle declared. Report written.

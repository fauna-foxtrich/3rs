# Lab notes: held matrices in real libraries; S7 batched mutants

Report: reports/held-libs.md. Branch fix/held-libs from integ/r4 53bf4c8.

- **2026-12-23. Setup.**
  - Pinned libraries installed by install.sh (`--ignore-scripts`) into a scratch folder.
  - A before tree (fecff7f, r4 without the held-matrix merge) as a detached worktree; scenes run from this branch through ECO_TREE.
- **Scale knobs.** The library scenes are small (17 to 60 meshes), so I added knobs to the scale scenes: touch=fit, with=ray, with=rapier, mat=geo.
  - First drei <Bvh> run: only 1 of 3,000 held. <Bvh> skips meshes whose geometry already has a boundsTree, so with a shared geometry only the first gets acceleratedRaycast. Fixed with mat=geo.
- **Counters.** Every library: 0 FAST before, n-1 FAST now, at 3k and 10k.
- **Comparison.** scale-plain differed: `left` showed the whole scene alive after the run, on r4 only, even with no touch (main.js's world dump reads every matrixWorld at the end).
  - Cause: cull's `_heldOrd`, a strong reference to the order until the next cullProject.
  - Fix: kept only when a user sort will run, as a WeakRef, and cleared at cullSorted. Then ALL SAME.
- **Thor.** The first job failed because no Chrome path was set (SUBMIT_CHROME=$GATE_CHROME is needed). With the old f1 job script: run.mjs ALL IDENTICAL, unit exit 0.
- **Mutants on hearth.** The first try failed: puppeteer was missing because the new worktree had no node_modules (I symlinked trunk's). The harness counts a crash as "killed", so read the reason column.
- **S7 batched survivors.**
  - Unmutated and mutant counters were equal (shadow FAST 282, batched hooks 2): the kernel never reached B2.
  - B3 (a subclass, the stock handover) sat at n/4, before B2, and the nudge target was past B3.
  - Tried flipping castShadow first: no use, the walk sees it live. The moved matrix is what shows, because the kernel computes mv at the walk's start.
  - Fix: moved B3 to 3n/4 and put the nudge targets between each hook and B3. 5 of 5 batched mutants killed.
- **Ecosystem, once, all 31 scenes on 66ced7d:** ALL SAME.
- **Cleanup.** The scratch libraries folder and the before worktree were removed.

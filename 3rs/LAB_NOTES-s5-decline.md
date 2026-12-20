# LAB NOTES: s5-decline (cov-submit, worktree 3rs-wt/covsub, ports 8560-8569)

- 2026-12-20 10:31 Merged trunk 00834af (fix/robust, clean) and f526cb3 (Mac whole-frame report). build.sh OK
  (anim.wasm rebuilt differently from the merged copy; committed as built).
- 10:33 Hearth A/B (3rs/bench/submit, same page trunk vs s5, --mid, 3 pages): unique 10k s5/trunk 1.010 render,
  1.020 frame (load 4-6, noisy).
- 10:38 Cause found by reading submit.js: `sub.want` started [true,true,true]; three never calls renderObjects for
  an empty list, so want[1], want[2] never cleared and `t.facts` stayed true while the opaque list declined.
  Cull therefore ran materialFlags + geometryFacts for every distinct material and geometry every render
  (10k + 10k in unique 10k, about 1 ms). Second, smaller: setProgram looked up map.normalMatrix twice per draw
  (S5 added one for mvSync's nm argument).
- 10:40 Fix: want starts false, set only by a planned list, cleared by a list not taken; probe = one plan, wait
  doubles per low probe (60 -> 480). setProgram: one lookup feeds mvSync and the upload.
- 10:41-10:48 Hearth A/B after fix (4 pages): unique 10k 1.004 render / 1.000 frame; unique-moving 10k 0.965 / 0.961.
- 10:45 Commit 67ff617. Gate started (port 8560). Mac bench started 18:46 UTC (~/3rs/wfdec-bench, drive.sh,
  9 scenes x 3 builds x 6 fresh pages, port 8563).

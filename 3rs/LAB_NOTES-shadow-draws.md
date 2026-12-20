# Lab notes: shadow-draws (why trunk's shadow pass is slower than stock r187 on the M1 Max, with draws)

All times UTC, 2026-12-20. Worktree `/home/giblfiz/hearth/3rs-wt/shadow-draws`, branch `fix/shadow-draws` off trunk 2f8eb2b.
Mac copy: `~/3rs/wt-shadow-draws` (rsync of the worktree), before-tree `~/3rs/wt-shadow-draws-before` (git archive 2f8eb2b).

- 09:00 Wrote `3rs/bench/shadow-draws/prof.mjs`: one build per browser (no shared ICs), the whole-frame bench's
  scenes, 80 warm frames, 3 x 120 timed frames, then a CPU profile (50 us sampling) of 120 frames.
  `under.cjs` = self time under an ancestor (the shadow pass), `lines.cjs` = line ticks of matching functions.
- 09:05 Baseline static 10k +shadow: stock render 13.05 ms, shadow pass 4.17; trunk 14.43, 5.49 (reproduces the
  report's ~35%). Shadow organ takes every walk (coverage 560 handled, 0 declined; 1 escape per walk).
  No `matrixWorld` getter in the profile: nothing is handed out.
- 09:07 Line ticks: `worldOf` self 0.79 ms/frame + the two lines that call it, renderBufferDirect's frontFaceCW
  (0.79) and setProgram's modelMatrix (0.77): 2.35 ms per frame for 20k draws (main + shadow), about 60 ns per
  call. Stock's `object.matrixWorld` lines do not show. worldOf is called from ~40 sites with every class
  (lights, cameras, bones, groups, scenes), so its symbol-keyed loads are megamorphic.
- 09:10 Fix A: `worldOfDraw`, a byte-identical copy of worldOf with its own feedback vector, used only at the two
  per-draw sites. static 10k +shadow trunk: render 12.35 (stock 13.05), shadow 4.54 (stock 4.17).
  moving 10k +shadow: render 13.82 -> 12.93 vs stock 13.82; shadow 4.58 vs 4.03. multi: render 17.25 vs 19.42.
- 09:12 Left in the shadow pass (moving 10k, ms/frame, trunk - stock): setProgram self +0.18, useProgram +0.11,
  countLightProbeGrids +0.06 (spread over the needsProgramChange chain, no single line: reads as cache misses on
  bigger objects, not a code path), worldOfDraw +0.13; kernel + shadowWalk 0.68 vs stock's walk 0.76.
  Not done: passing the matrix from renderBufferDirect into setProgram (would save about half of worldOfDraw,
  0.05 ms at 10k, but stock re-reads matrixWorld after getProgram, which can run user code: not exact for free).
- 09:15 gate --quick (port 8540) started on ddb35ac. 09:33 Mac whole-frame run started (go.sh: full after,
  full before, then fresh pages for 5 scenes x {after, before}); Mac load average 5.6 to 6.9 at start (others).
- 09:24 gate --quick on ddb35ac: PASS (diff 0 mismatches, trace 25/25 identical, coverage shadow 100%).
- 09:56 full-after done; 10:20 full-before done (Mac load briefly 21: Spotlight indexing my copies + a scraper);
  10:30 fresh pages done. Long run geomean whole frame x1.059 -> x1.092; static 10k +shadow 0.91 -> 1.01,
  moving 10k +shadow 0.97 -> 1.07, moving 50k +shadow 1.01 -> 1.09. Fresh: 0.88 -> 1.05, 0.92 -> 1.07, 0.99 -> 1.15.
- 10:35 Page-history profile (PRE=mixed,multi,unique-moving+shadow,static): stock shadow 6.37, trunk 7.79 ms.
  Extra is mostly self time on the setProgram call line in renderBufferDirect (2.07 vs 1.15). trace-opt/deopt:
  same deopt kinds and counts for both builds. Stopped here; the residual and the structural lever are in the report.
- 10:40 Killed my two orphan chrome_crashpad_handler processes on the Mac, removed ~/3rs/wt-shadow-draws-before.
  ~/3rs/wt-shadow-draws stays (results copied back into 3rs/bench/shadow-draws/wf-results).

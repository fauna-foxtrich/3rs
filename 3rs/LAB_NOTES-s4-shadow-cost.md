# Lab notes: s4-shadow-cost (shadow pass slower after S4 on the M1)

Times UTC, 2026-12-20. Worktree `/home/giblfiz/hearth/3rs-wt/s4fix`, branch `fix/s4-shadow-cost` off trunk 1e7f397.
Mac scratch: `~/3rs/s4fix/` (git-archive trees t1bc = 1bc09ee, t1e7 = 1e7f397, variants; node_modules symlinked from
~/3rs/wt-shadow-draws). Harness: `3rs/bench/shadow-draws/prof.mjs` (pristine r187 in its own page), port 8580.

- 11:37 Reproduced on the Mac, static 10k + shadow: 1bc09ee shadow 4.54, render 12.33; 1e7f397 shadow 5.87, render 13.40; pristine 4.06 / 12.83.
- 11:38 --trace-deopt on both: ~15k bailouts each, all but ~70 `needsUpdate` (WebGLBindingStates) MAGLEV wrong map, the same on
  both trees. Not a deopt loop; not S4's.
- 11:39 A1 (shadow publication copies into kMV eagerly, so setProgram's mvSync stays on its fast path): shadow 5.85-5.92. ~0.1 ms.
- 11:41 B1 (A1 + kMV/kNM made in the Object3D constructor instead of lazily at first draw): shadow 4.61-4.70, render 12.0-12.2.
  B2 (A1 + setProgram reads object[kMV] directly): 5.81-5.91 (no help). B1b (constructor only, no A1): shadow 4.75-4.78.
  The regression is the lazy allocation: matrices made at the first draw lie away from their objects (cache/TLB per draw).
- 11:45 fix 1 (constructor + eager shadow copy), 3 rounds: shadow 4.59-4.65 (1bc 4.49-4.56), render 11.95-12.08 (stock 12.86-13.08).
- 11:48 fix 2: the shadow kernel writes each caster's modelView into the walk's own block (sequential, as before S4), not the `mv`
  column; publication copies from the block. shadowWalk no longer registers the column. 3 rounds: shadow 4.54-4.62
  (1bc 4.50-4.61), render 11.84-12.07.
- 11:50 mirrors 35/35; organ/mv differential (sync build) 14/14 IDENTICAL default and --dump-last; mutants 17/18 (the
  same miss S3 recorded: upload callbacks / shadowuser). s4pair construct vs 1bc09ee x0.93, construct3d x0.91 (quartiles cross 1).
- 11:52 Matrix (8 scenes x t1bc/t1e7/fix2, stock in each pair, 2 rounds) running on the Mac under nohup (matrix.sh).
- 11:55 Merged trunk 1ab2cf5 (gate-pristine-speed; clean). Rebuilt (no change). Quick gate on 406f78d: PASS (churn 19.3 = 19.3 MB,
  down from S4's 30.3: the shadow walk no longer registers the `mv` column).
- 12:12 Mac matrix done (s4fix-results/matrix.log, msum.py): fix >= 1bc09ee on every scene; shadowed frames x1.08-1.18 of pristine.
  Mac cleaned (~/3rs/s4fix removed, no processes, muted true).
- 12:30 hearth static 10k + shadow, 1 round (load 3 -> 12): unresolved (pristine moved 31.6 -> 36.0 ms). multi abandoned
  (>10 min per pair); killed my run.

# LAB NOTES: render seam S4 (modelViewMatrix / normalMatrix mirrors)

Branch `render/s4-mv-mirrors`, worktree /home/giblfiz/hearth/3rs-wt/s4, off trunk 8bc567a. Ports 8530..8539.
S2 (cull.js, WebGLRenderLists, DrawItem table) runs in parallel: those files are not touched here.

- 2026-12-20 01:20 Read RENDER-SEAM.md, SEAM.md, reports mv / shadow / render-s1, mv.js, shadow.js, mv.rs,
  shadow.rs, Object3D, slab mirrors. Findings before coding:
  - RENDER-SEAM §2.2 reserves `render`+28 for the hand-out bits, but on trunk that column is still cull's `cull`
    column and +28 is cull's AFF (u32). S2 is rewriting it. Use the seam's Meta.spare byte (meta +15, flags
    address + 3; zeroed by seam_reset and seam_init_block) instead: same cache line as the matrixWorld hand-out
    byte, no file of S2's touched.
  - Exactness hazard: both Rust writers (mv runs, shadow walk) compute AHEAD of the draws, and three can run
    user code inside a draw (getProgram, upload callbacks). A column overwritten ahead would show a later
    object's future value to such code. Design: the column is the truth only while a "column current" bit is
    set; Rust writes ahead into the column only where that bit is clear (the JS Matrix4 holds the public value),
    else into the run scratch (flag); publication at the stock moment sets the bit (one byte) or, if handed
    out, copies into the Matrix4.
- 01:40 Kernel: Meta.spare -> Meta.mv (state byte); mv.rs writes the column `mv` (f64 x25) through `target()`
  (column if the parts are not current there, else the run scratch with ALT in the list word); shadow.rs's
  caster modelView goes through mv::model_view (same column; E_MVS = scratch). JS: mv.js accessors mvHand /
  nmHand (public), mvW / nmW (three's own writes), mvR / nmR (setProgram's upload), publishColumn / publishCopy.
  Object3D: accessors on the prototype (not enumerable, no setter), kMV / kNM null until first need.
  slab.js takeOver keeps byte +3. Renderer: renderObject's stock math, setProgram's two uploads; shadow map:
  the three modelView multiplies (renderCasters x2, stock renderObject); shadow.js: stockOne + publication.
- 01:50 3rs/test/mv harness: the bundle it loads must embed the wasm (the fetched form runs every page stock:
  "crossings 0"). Added 3rs/bench/rollup.sync.config.js. Full run: 14/14 IDENTICAL.
  Added --dump-last (the per-frame dump of every matrix hands everything out after frame 0, so only frame 0
  tested the column path): 14/14 IDENTICAL; raw NaN sign bit differs in one normal-matrix upload (element 0,
  0x7ff8 vs 0xfff8) in flat:10000, vsm, shadows. Same class as the mv report's NaN note: V8 canonicalizes a NaN
  stored into a double array on its unoptimized path; my copy happens at the first upload instead of at
  publication. Trunk with --dump-last: no raw difference. Tried restoring the pre-S4 Rust arithmetic verbatim
  (in case LLVM commuted NaN operands): no change, so it is the JS copy. ECMAScript leaves NaN bits open; noted.
- 02:25 commit 7519520 (WIP). mirrors.mjs 29/29; mv differential 14/14 (and --dump-last 14/14); mutate 18/18 caught after updating patterns that S1 had left stale (hook sites renamed, bundle renames userEpoch) and dropping two that S4 makes harmless or unreachable (see report). Gate 1 started.
- (clock check: the times above are about 40 minutes ahead; hearth said 01:42 when gate 1 ran.)
- 01:45 Gate 1 on 7519520 (+ lab notes): PASS, 673 s (scoreboard in 3rs/gate/out). oracle, size (kernel 18,182 B),
  bundle (largest +494 B), unit +0 -0, diff 12 scenarios 0 mismatches, trace 25/25, coverage, churn 30.3 = 30.3 MB.
  Note: the scratchpad directory is shared with sibling agents of the same parent; another gate wrote into my log
  file name (its tail said "failing: bundle"). Logs now under scratchpad/s4/.
- 01:55 Node micro-benchmarks, trunk vs this tree interleaved (3rs/bench-render-seam/s4run.mjs), load ~14.
- 01:50 Micro, separate processes interleaved (s4run.mjs, load 14-17): too noisy (drawJS x1.09..1.16, ranges
  0.65..1.73). Wrote s4pair.mjs: both trees in ONE process (two module graphs, two slabs), alternated per rep.
  First version called the S4 functions through the module namespace (MV.mvNormal etc.): drawJS x1.22 with tight
  quartiles. That was the bench, not the code: namespace reads of exported `let` bindings are slow; the renderer
  uses import bindings. Loops now generated per tree as modules with static imports, written as the renderer
  writes them: drawJS x0.965, drawRust x1.010, drawShadow x0.860 (60 rep pairs, load 10).
- Renderer now calls mvBoth (renderObject: one state read for both matrices, normal in the `mvNormal` binding) and
  mvSync (setProgram: both brought up to date, `mvCurrent` / `nmCurrent`) instead of mvW+nmW / mvR+nmR.
  mirrors.mjs 31/31. Differential 14/14 in both modes (full dump: raw NaN only in shadows, as trunk).
- shake-report (unminified) trunk 8bc567a -> here: Object3D only 331,374 -> 334,686 (+3,312), Scene+Mesh 681,508
  -> 684,824, +Raycaster 721,835 -> 725,151, +AnimationMixer 496,660 -> 499,976; no new wasm module. Gate bundle
  (min+gzip): +418 B Object3D only, largest +494 B.
- trunk moved to 2f8eb2b (a report only); merge before the final gate.
- 2026-12-20 02:03 report draft written (placeholders for micro/whole/state); vs-trunk at static:50000 of 9 scenes, waiting
- 02:13 vs-trunk 9 scenes done: mv page x0.96..x1.11 of trunk, 8/9 medians >1 (load 6-17). Bundle verified current (cmp). Rerun static:10000,50000 reps 20 (tag s4b) to resolve
- 02:28 vs2 (reps 20) mv x1.05 both; added --null/--rotate/--ship to vs-trunk.mjs. Null control (trunkB = same trunk page) x0.935/x0.946: harness resolves ~±6% here. mv x0.970/x1.046, mvAll x1.015/x1.044. Running --ship --null --rotate
- 02:34 --ship --null --rotate: static10k mv x0.932 (null x1.008), moving10k x1.055 (null x1.107), static50k x1.038 (null x1.009). Not resolvable. Starting s4pair final
- 02:42 Maintainer note: trunk has fix/shadow-draws (worldOfDraw) and S2. Merged 1bc09ee (wasm conflicts rebuilt; renderer setProgram conflict resolved: mvSync + worldOfDraw). renderObject's JS path now uses worldOfDraw too (it is a per-draw site). "Single lookup on the slot handle" for worldOf: left as proposal.
- s4pair after merge: drawJS x1.13..1.16 (first-case bias, and real). Ablation (scratch abl.mjs, B tree only, paired): symbol reads o[kMV]/o[kNM] = baseline; mvBoth with module-let for the normal +7..20%; mvBoth returning only modelView, normal read as object[kNM], ~= baseline. Changed: mvBoth / mvSync return the modelView; renderer reads object[ kNM ]; newMV/newNM make both (o[kMV] !== null implies o[kNM] !== null); no-slot objects carry kMV/kNM = own matrices; mvSync's column copy out of line (syncSlow). Lets mvNormal/mvCurrent/nmCurrent removed.
- s4pair (80 reps, load 6-7): drawJS x1.055 (0.965..1.136) and repeated last x1.078 (0.971..1.211); drawRust x0.992; drawShadow x0.897; construct x0.933; construct3d x0.883.
- mirrors 34/34; mv diff 14/14 IDENTICAL both modes (NaN bits as before); mutants 18/18.
- 02:50 final gate on 30e10dc: PASS (431 s). Report written with State.

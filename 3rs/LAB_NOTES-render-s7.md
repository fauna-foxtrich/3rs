# LAB NOTES: render seam S7 (shadow draws through the replay)

Branch `render/s7-shadow` off trunk 8d69c82, worktree `/home/giblfiz/hearth/3rs-wt/s7`. Report: `3rs/reports/render-s7.md`.

- 2026-12-20 21:35 (local) worktree made (it did not exist yet). Read brief, RENDER-SEAM §5/§6/§7, render-s6 (not merged:
  hearth ceiling, Mac gained nothing).
- 21:45 hookbits test (S6 3f7c67d: scenes-s6.js, page.html receiveShadow record, run.mjs) checked out onto the branch;
  `node 3rs/test/render/submit/run.mjs` on trunk code: 15/15 IDENTICAL, hookbits:2000 9,979 FAST. Commit 2143c65.
- 21:50 Ceiling tree (unsafe, measurement only, scratchpad `ideal/`): in the shadow walk, after the first drawn caster,
  every later non-array caster with the same `side` skips mvPublishShadowAt, getDepthMaterial and renderBufferDirect and
  does f64->f32 16 stores, `uniformMatrix4fv(modelViewMatrix)`, `bindingStates.setup` if the geometry changed, the draw.
  No info counts, no cache sync. This is cheaper than any correct S7 (upper bound on the saving).
- 22:00 hearth sanity (quick, one page; trunk vs ideal): static 10k+shadow render 23.98 -> 14.86 ms, shadow pass 14.01 -> 3.58;
  unique-moving 10k+shadow 123.9 -> 112.6, shadow 35.3 -> 28.9. Runs, no errors.
- 22:05 Mac ceiling run started: `~/3rs/s7/bench/drive-ceil.sh` (4 shadowed scenes x 2 builds x 3 fresh pages), out `~/3rs/s7/bench/ceil/`.
- 22:20 Mac ceiling (3 pages of 4 shadowed scenes, ideal / trunk render CPU, paired by page): static 10k+sh 0.850 / 0.833,
  moving 10k+sh 0.763 / 0.788, moving 50k+sh 0.765 / 0.769; unique-moving 10k+sh 1.023 (ideal slower: its shadow pass
  -1.6 ms, the main pass +2.7 ms; the ideal skips publication, so likely its own artifact). Shadow pass alone: 4.4 -> 1.3 ms
  (static 10k). Ceiling far above 3 % on the shared-material scenes: build S7.
- 22:40 S7 built. Kernel (shadow.rs): FL_SFAST 64 / FL_CW 128 per caster row, draw start/count in the row block (stride 18).
  Glue (shadow.js): continuation in the walk loop, getDepthMaterial skipped while the source material is the run's,
  renderer internals by shadowRegisterRenderer (one line in WebGLRenderer's constructor next to mvRegisterRenderer).
- 22:50 differential: 15/15 + new scenes-s7.js (shadowruns:3000, shadowvsm:1500) IDENTICAL; shadowruns 11,028 shadow FAST.
- 23:00 mutants-s7.mjs first round: 11/14 killed. Survivors: version check (recorder did not see program binds), upload callback
  (callback fired in cull, not the shadow pass; and moved another object), point-light program check (redundant with the walk's
  isPointLight test). Fixes: page.html records useProgram / bindVertexArray by first-seen order; the late mesh is on layer 1
  (sun's shadow camera only) and mirrors itself in the callback; the point-light mutant removes both guards.
  All 17 scenes still IDENTICAL with program / VAO binds recorded.
- 23:10 commit 9e007d3 (S7 v1). Gate quick on 9e007d3: PASS.
- 23:20 Mac quick (2 pages, s7 / trunk render): static 10k+sh 0.885 / 0.839, moving 10k+sh 0.826 / 0.849, moving 50k+sh
  0.876 / 0.883, unique-moving 10k+sh 1.004 / 0.999, multi 10k 0.970 / 1.009, static 10k (no shadow) 1.053 / 1.004.
- 23:30 Mac CPU profile (prof.mjs, ideal vs s7 v1, moving 10k+sh): walk self 1.43 ms vs 0.35 ms; hearth --trace-opt shows the
  walk churning Maglev <-> OSR Turbofan with deopts ("insufficient type feedback") on its cold paths. Moved the run loop into
  its own small function cont() with the run state in locals; FL_UPDATE rows now end a run.
- 23:45 v2 (8ca6c19): 17/17 IDENTICAL; mutants 15/15 (new: an index upload callback inside a run's setup; the scene's callback
  moves every caster so the stale-matrix mutant shows). Profile v2: cont self 0.37 ms (ideal walk 0.33), but
  uniformMatrix4fv self 3.39 vs 2.19 (attribution moves between the JS caller and the native call; shadow pass 3.3 vs 1.35 ms,
  render 7.75 vs 6.85: the ideal's skipped work partly reappears in its main pass).
- 23:50 Gate quick on 8ca6c19: PASS (bundle +1,827 B min+gzip WebGLRenderer app, within 2 KB). shake-report: Object3D only
  346,796 -> 347,732 B, wasm kinds unchanged.
- 00:00 Mac full run started (drive-full.sh: pristine / trunk 8d69c82 / s7 8ca6c19, 15 scenes x 6 fresh pages, ~30 min a page).
- 00:10 hearth decline check (3rs/bench/submit/run.mjs, three trees interleaved, 2 pages; prof.mjs): unique-moving 10k+sh
  s7/trunk 0.980 / 1.037 (scene noise on hearth); prof: shadowStats fast 0, runs 0 (no facts: main lists declined), walk self
  2.54 vs 2.47 ms, shadow pass 18.2-18.8 vs 18.6-19.2 ms: the declined path costs what trunk pays. static 10k+sh 0.553 / 0.577
  (shadow pass 11.6 -> 3.4 ms). multi 0.989 / 1.017 (shadow pass 15.5 -> 11.6 ms, main pass absorbs it: GPU-bound).

09:45 Mac full run done (6 pages): shadowed shared-material 0.845-0.883 of trunk, rest within noise, geomean 0.973. Results in 3rs-bench-wholeframe/results/s7-mac/. Mac cleaned (orphan crashpad handlers killed). Report written.
